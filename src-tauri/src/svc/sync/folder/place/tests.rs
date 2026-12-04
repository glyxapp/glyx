//! What every place does the same (a folder on the disk and one in memory here; a WebDAV share
//! and an S3 bucket in remote_tests.rs), and the little of HTTP the places across a network read.

use std::io;

use serde_json::json;

use super::http::{self, amz_date, element, elements, http_date, iso_date, percent_decode, unescape, uri_encode};
use super::testing::Spot;
use super::*;

/// What any place does: a file read, written over whole, listed one folder at a time, taken
/// out. `folders`: the place has folders of its own (a bucket has none, and lists a folder that
/// is not there as an empty one).
pub(in crate::svc::sync) fn contract(p: &dyn Place, folders: bool) {
    p.make_dir("").unwrap();
    assert!(p.is_empty().unwrap(), "{}", p.describe());
    assert_eq!((p.read("a.json").unwrap(), p.stat("a.json").unwrap()), (None, None));
    p.remove("a.json").unwrap();
    p.write("a.json", br#"{"x":1}"#, "dev").unwrap();
    assert!(!p.is_empty().unwrap());
    assert_eq!(p.read("a.json").unwrap().as_deref(), Some(&br#"{"x":1}"#[..]));
    let stat = p.stat("a.json").unwrap().unwrap();
    assert!(stat.size == 7 && stat.modified_ms.abs_diff(p.now_ms()) < 120_000, "{stat:?} now {}", p.now_ms());
    // Written over whole; the body and what it is, together.
    p.write("a.json", b"[2]", "dev").unwrap();
    let (body, stat) = p.read_stat("a.json").unwrap().unwrap();
    assert_eq!((body.as_slice(), stat.size), (&b"[2]"[..], 3));

    // One folder at a time, files only.
    match p.list("d") {
        Err(e) => assert!(folders && e.kind() == io::ErrorKind::NotFound, "{e}"),
        Ok(none) => assert!(!folders && none.is_empty()),
    }
    p.make_dir("d").unwrap();
    p.make_dir("d").unwrap();
    p.write("d/one.json", b"1", "dev").unwrap();
    p.write("d/two.json", b"22", "dev").unwrap();
    p.make_dir("d/inner").unwrap();
    p.write("d/inner/deep.json", b"333", "dev").unwrap();
    let names = |dir: &str| {
        let mut n: Vec<(String, u64)> = p.list(dir).unwrap().into_iter().map(|(n, s)| (n, s.size)).collect();
        n.sort();
        n
    };
    assert_eq!(names("d"), [("one.json".to_string(), 1), ("two.json".to_string(), 2)]);
    assert_eq!(names(""), [("a.json".to_string(), 3)], "nothing of a write is left beside it");
    // A name a sync program gives its copies, which a URL has to write another way.
    p.write("d/two (copy #2).json", b"x", "dev").unwrap();
    assert!(names("d").iter().any(|(n, _)| n == "two (copy #2).json"));
    assert_eq!(p.read("d/two (copy #2).json").unwrap().as_deref(), Some(&b"x"[..]));
    // Taken out, once and again.
    p.remove("d/one.json").unwrap();
    p.remove("d/one.json").unwrap();
    assert_eq!(p.stat("d/one.json").unwrap(), None);
    // A folder is no file.
    assert_eq!(p.stat("d").unwrap(), None);
}

#[test]
fn a_place_on_the_disk_or_in_memory_reads_writes_and_lists_the_same() {
    for s in Spot::both("place-contract") {
        contract(&*s.place("p"), true);
    }
}

#[test]
fn a_folder_on_the_disk_is_written_through_a_file_named_for_the_computer() {
    let s = Spot::new("place-local", "disk", super::testing::Kind::Disk);
    let dir = s.path("p").unwrap();
    let p = Local::new(&dir);
    p.make_dir("o").unwrap();
    // The write beside it, as the folder had it before (a sync program skips `.tmp`): a file
    // left by a write that did not end is not listed as a block, and is written over.
    std::fs::write(dir.join("o").join("0123456789abcdef.me.tmp"), b"half").unwrap();
    assert_eq!(p.write("o/0123456789abcdef", b"whole", "me").unwrap().map(|s| s.size), Some(5));
    assert_eq!(std::fs::read(dir.join("o").join("0123456789abcdef")).unwrap(), b"whole");
    assert!(!dir.join("o").join("0123456789abcdef.me.tmp").exists());
    assert_eq!((p.local(), p.to_json().0["kind"].as_str()), (Some(dir.as_path()), Some("folder")));
    // A path that is a file where a folder should be: an error, not "not there".
    assert!(p.list("o/0123456789abcdef").is_err());
    assert!(Local::new(&dir.join("o").join("0123456789abcdef")).make_dir("").is_err());
}

#[test]
fn http_dates_and_s3_times_read_and_write_as_ms() {
    assert_eq!(http_date("Sun, 06 Nov 1994 08:49:37 GMT"), Some(784_111_777_000));
    assert_eq!(http_date("Mon, 30 Nov 2026 23:59:60 GMT").map(|t| t % 1000), Some(0));
    assert_eq!(http_date("yesterday"), None);
    assert_eq!(iso_date("1994-11-06T08:49:37.250Z"), Some(784_111_777_250));
    assert_eq!(iso_date("1994-11-06T08:49:37Z"), Some(784_111_777_000));
    assert_eq!(amz_date(784_111_777_250), ("19941106T084937Z".to_string(), "19941106".to_string()));
    assert_eq!(amz_date(951_782_400_000).1, "20000229", "a leap day");
    for t in [0u64, 951_782_400_000, 1_700_000_000_123, 4_102_444_800_000] {
        let (amz, _) = amz_date(t);
        let iso = format!("{}-{}-{}T{}:{}:{}Z", &amz[..4], &amz[4..6], &amz[6..8], &amz[9..11], &amz[11..13], &amz[13..15]);
        assert_eq!(iso_date(&iso), Some(t / 1000 * 1000));
    }
}

#[test]
fn the_little_xml_read_finds_elements_whatever_their_prefix() {
    let xml = r#"<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/g/o/a%20b</D:href><D:propstat><D:prop><D:getcontentlength/></D:prop></D:propstat><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>12</D:getcontentlength><D:getlastmodified>Sun, 06 Nov 1994 08:49:37 GMT</D:getlastmodified></D:prop></D:propstat></D:response><D:response><D:href>http://host/dav/g/o/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response></D:multistatus>"#;
    assert_eq!(elements(xml, "response").len(), 2);
    assert_eq!(element(xml, "href").as_deref(), Some("/dav/g/o/a%20b"));
    let found = super::webdav::entries_of(xml);
    assert_eq!(found, [("/dav/g/o/a b".to_string(), false, Stat { size: 12, modified_ms: 784_111_777_000 }), ("/dav/g/o".to_string(), true, Stat { size: 0, modified_ms: 0 })]);
    // Without a prefix, as S3 writes it, and with entities.
    let list = "<ListBucketResult><Contents><Key>g/o/a&amp;b</Key><Size>3</Size></Contents><IsTruncated>false</IsTruncated></ListBucketResult>";
    assert_eq!(element(list, "Key").as_deref(), Some("g/o/a&b"));
    assert_eq!(unescape("&lt;&#47;&#x41;&gt; &amp;amp; & alone"), "</A> &amp; & alone");
    assert_eq!(percent_decode("a%20b%2Fc%zz%"), "a b/c%zz%");
    assert_eq!(uri_encode("a b/c~d+e", true), "a%20b/c~d%2Be");
    assert_eq!(uri_encode("a/b", false), "a%2Fb");
}

/// The example of Amazon's own documentation of Signature Version 4: a listing of
/// `examplebucket` (GET Bucket, `max-keys=2&prefix=J`).
#[test]
fn an_s3_call_is_signed_as_amazons_example_is() {
    let empty = crate::svc::sync::crypto::sha256_hex(b"");
    let auth = super::s3::sign(&super::s3::Signed {
        method: "GET", uri: "/", query: "max-keys=2&prefix=J", host: "examplebucket.s3.amazonaws.com", amz: "20130524T000000Z", day: "20130524", payload: &empty,
        region: "us-east-1", access_key: "AKIAIOSFODNN7EXAMPLE", secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    });
    assert!(auth.ends_with("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"), "{auth}");
    assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, "));
}

#[test]
fn a_place_across_a_network_is_reached_by_https_unless_it_is_near_and_keeps_its_password_apart() {
    assert!(http::address("http://192.168.1.10:8080/dav").is_ok() && http::address("http://localhost/dav").is_ok() && http::address("http://[::1]:9000").is_ok());
    assert!(http::address("http://dav.example.com/").unwrap_err().contains("https"));
    assert_eq!(http::address("dav.example.com/remote.php/dav").unwrap().scheme(), "https");
    assert!(http::address("https://me:pw@dav.example.com/").unwrap_err().contains("own boxes"));
    assert!(WebDav::new("ftp://x", "u", "p").is_err());

    let dav = WebDav::new("https://cloud.example.com/remote.php/dav/files/me/Glyx", "me", "s3cret pass").unwrap();
    let (public, secret) = dav.to_json();
    assert_eq!((public, secret.clone()), (json!({ "kind": "webdav", "url": "https://cloud.example.com/remote.php/dav/files/me/Glyx/" }), json!({ "user": "me", "password": "s3cret pass" })));
    let again = from_json(&dav.to_json().0, &secret).unwrap();
    assert_eq!((again.describe(), again.to_json().1), (dav.describe(), secret));
    assert!(!dav.describe().contains("s3cret"));

    let s3 = S3::new("https://s3.eu-central-1.amazonaws.com/", "eu-central-1", "my-bucket", "/glyx//home/", "AKIA1", "SECRET/KEY").unwrap();
    let (public, secret) = s3.to_json();
    assert_eq!(public, json!({ "kind": "s3", "endpoint": "https://s3.eu-central-1.amazonaws.com", "region": "eu-central-1", "bucket": "my-bucket", "prefix": "glyx/home/" }));
    assert_eq!(secret, json!({ "access_key": "AKIA1", "secret_key": "SECRET/KEY" }));
    assert_eq!(from_json(&public, &secret).unwrap().to_json(), (public, secret));
    assert!(S3::new("https://s3.example.com", "", "a/b", "", "k", "s").is_err());
    assert!(from_json(&json!({ "kind": "ftp" }), &json!({})).is_err());
}
