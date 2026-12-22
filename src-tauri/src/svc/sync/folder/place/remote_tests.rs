//! The places across a network, for real: a WebDAV share and an S3 bucket, each a server in a
//! container of its own (tools/test-places.mjs starts them, runs these, and takes them away).
//! Ignored unless asked for, and they say where the servers are:
//!
//! ```text
//! GLYX_TEST_WEBDAV=http://<user>:<password>@127.0.0.1:<port>/
//! GLYX_TEST_S3=http://<access key>:<secret key>@127.0.0.1:<port>/<bucket>
//! cargo test --bin glyx places_remote -- --ignored
//! ```
//!
//! Each run writes under a folder (a prefix) of its own, so a run again on the same servers
//! starts empty. What needs a sync program between two copies of a folder is not run here.

use std::sync::Arc;

use super::http::percent_decode;
use super::testing::{Kind, Spot};
use super::tests::contract;
use super::{Place, WebDav, S3};
use crate::svc::sync::folder::member::tests as group;
use crate::svc::sync::folder::tests as blocks;

/// A folder of this run's own: tests run again, or at once, do not meet.
fn run() -> String {
    static SPOTS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    format!("run-{}-{}-{}", std::process::id(), crate::svc::storage::now_ms(), SPOTS.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// The address in `var`, and the user and password written in it.
fn server(var: &str) -> (reqwest::Url, String, String) {
    let typed = std::env::var(var).unwrap_or_else(|_| panic!("{var} is not set: run tools/test-places.mjs"));
    let mut url = reqwest::Url::parse(&typed).unwrap_or_else(|e| panic!("{var}: {e}"));
    let (user, password) = (percent_decode(url.username()), percent_decode(url.password().unwrap_or("")));
    url.set_username("").unwrap();
    url.set_password(None).unwrap();
    (url, user, password)
}

fn webdav(test: &str) -> Spot {
    let (url, user, password) = server("GLYX_TEST_WEBDAV");
    let base = format!("{}/{}", url.as_str().trim_end_matches('/'), run());
    let make = move |name: &str| Arc::new(WebDav::new(&format!("{base}/{name}"), &user, &password).unwrap()) as Arc<dyn Place>;
    Spot::new(test, "webdav", Kind::Remote(Box::new(make)))
}

fn s3(test: &str) -> Spot {
    let (url, access, secret) = server("GLYX_TEST_S3");
    let bucket = url.path().trim_matches('/').to_string();
    let endpoint = format!("{}://{}", url.scheme(), url.host_str().unwrap()) + &url.port().map(|p| format!(":{p}")).unwrap_or_default();
    // The bucket is made by the S3 calls themselves (a signed PUT on it), once there is none.
    S3::new(&endpoint, "us-east-1", &bucket, "", &access, &secret).unwrap().make_bucket().unwrap();
    let prefix = run();
    let make = move |name: &str| Arc::new(S3::new(&endpoint, "us-east-1", &bucket, &format!("{prefix}/{name}"), &access, &secret).unwrap()) as Arc<dyn Place>;
    Spot::new(test, "s3", Kind::Remote(Box::new(make)))
}

#[test]
#[ignore]
fn places_remote_webdav_reads_writes_and_lists() {
    let s = webdav("contract");
    contract(&*s.place("p"), true);
}

#[test]
#[ignore]
fn places_remote_webdav_keeps_blocks() {
    blocks::numbering(&webdav("numbering"));
    blocks::two_on_one(&webdav("two-on-one"));
    blocks::parts_look(&webdav("parts-look"));
    blocks::deletes(&webdav("deletes"));
}

/// Two computers (and a third) on one WebDAV share: started, joined by the code and an invite,
/// a write that reaches the other, a computer removed and every block sealed again, and the
/// removed one stops; and the group's code changed.
#[test]
#[ignore]
fn places_remote_webdav_holds_a_group() {
    let s = webdav("join");
    assert!(s.is_remote());
    group::join(&s);
    group::removed(&webdav("removed"));
    group::removed_forger(&webdav("removed-forger"));
    group::new_code(&webdav("new-code"));
}

#[test]
#[ignore]
fn places_remote_s3_reads_writes_and_lists() {
    let s = s3("contract");
    contract(&*s.place("p"), false);
}

#[test]
#[ignore]
fn places_remote_s3_keeps_blocks() {
    blocks::numbering(&s3("numbering"));
    blocks::two_on_one(&s3("two-on-one"));
    blocks::parts_look(&s3("parts-look"));
    blocks::deletes(&s3("deletes"));
}

/// As `places_remote_webdav_holds_a_group`, in an S3 bucket.
#[test]
#[ignore]
fn places_remote_s3_holds_a_group() {
    group::join(&s3("join"));
    group::removed(&s3("removed"));
    group::removed_forger(&s3("removed-forger"));
    group::new_code(&s3("new-code"));
}

/// Who signs with the wrong secret is refused, and told so, not taken for an empty bucket.
#[test]
#[ignore]
fn places_remote_refuse_a_wrong_password() {
    let (url, user, _) = server("GLYX_TEST_WEBDAV");
    let dav = WebDav::new(url.as_str(), &user, "not the password").unwrap();
    assert_eq!(dav.list("").unwrap_err().kind(), std::io::ErrorKind::PermissionDenied);
    let (url, access, _) = server("GLYX_TEST_S3");
    let endpoint = format!("{}://{}:{}", url.scheme(), url.host_str().unwrap(), url.port().unwrap_or(80));
    let bucket = S3::new(&endpoint, "us-east-1", url.path().trim_matches('/'), "", &access, "not the secret").unwrap();
    let e = bucket.is_empty().unwrap_err();
    assert_eq!(e.kind(), std::io::ErrorKind::PermissionDenied, "{e}");
}
