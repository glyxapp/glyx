//! A group kept in an S3 bucket (Amazon S3, MinIO, Backblaze B2, Cloudflare R2, Wasabi, ...): the
//! same files as in a folder, as objects under a prefix, addressed path-style
//! (`<endpoint>/<bucket>/<key>`, which every one of them takes), each call signed with the keys
//! (Signature Version 4, made here with ring: no SDK for five calls).

use std::io;

use ring::hmac;
use serde_json::{json, Value};

use super::http::{self, amz_date, element, elements, iso_date, refused, send, uri_encode, Clock, Reply};
use super::{Place, Stat};
use crate::svc::sync::crypto::{hex, sha256_hex};

const WHAT: &str = "The S3 bucket";
const SIGNED: &str = "host;x-amz-content-sha256;x-amz-date";
/// How far the service's clock is from the time a refused HEAD was signed with for it to be
/// signed again with the service's time: S3 takes a call up to fifteen minutes off.
const SKEW_MS: u64 = 5 * 60_000;

pub struct S3 {
    /// Where the service is, with no `/` at its end (a path of its own kept: some sit behind one).
    endpoint: reqwest::Url,
    /// The endpoint's own path, with no `/` at its end: "" for most.
    base: String,
    region: String,
    bucket: String,
    /// The keys of the group's files start with it: empty, or ending in `/`.
    prefix: String,
    access_key: String,
    secret_key: String,
    http: reqwest::Client,
    clock: Clock,
}

/// What a call's signature covers, and with which keys (`sign`).
#[derive(Clone, Copy)]
pub(super) struct Signed<'a> {
    pub method: &'a str,
    pub uri: &'a str,
    pub query: &'a str,
    pub host: &'a str,
    pub amz: &'a str,
    pub day: &'a str,
    pub payload: &'a str,
    pub region: &'a str,
    pub access_key: &'a str,
    pub secret_key: &'a str,
}

/// The `Authorization` of a call (Signature Version 4, with the payload's digest signed and the
/// headers `host`, `x-amz-content-sha256`, `x-amz-date`). `uri` and `query` as they are sent:
/// each part `%XX`-written as S3 wants (`uri_encode`), the query's pairs in order.
pub(super) fn sign(c: &Signed<'_>) -> String {
    let Signed { method, uri, query, host, amz, day, payload, region, access_key, secret_key } = *c;
    let canonical = format!("{method}\n{uri}\n{query}\nhost:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{amz}\n\n{SIGNED}\n{payload}");
    let scope = format!("{day}/{region}/s3/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz}\n{scope}\n{}", sha256_hex(canonical.as_bytes()));
    let mac = |key: &[u8], data: &str| hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data.as_bytes()).as_ref().to_vec();
    let mut key = mac(format!("AWS4{secret_key}").as_bytes(), day);
    for part in [region, "s3", "aws4_request"] {
        key = mac(&key, part);
    }
    format!("AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={SIGNED}, Signature={}", hex(&mac(&key, &to_sign)))
}

impl S3 {
    pub fn new(endpoint: &str, region: &str, bucket: &str, prefix: &str, access_key: &str, secret_key: &str) -> Result<S3, String> {
        let mut url = http::address(endpoint)?;
        url.set_query(None);
        url.set_fragment(None);
        let base = url.path().trim_end_matches('/').to_string();
        let bucket = bucket.trim();
        if bucket.is_empty() || bucket.contains('/') {
            return Err("Type the bucket's name, with no slash in it.".into());
        }
        let parts: Vec<&str> = prefix.split('/').map(str::trim).filter(|p| !p.is_empty()).collect();
        let prefix = if parts.is_empty() { String::new() } else { format!("{}/", parts.join("/")) };
        let region = if region.trim().is_empty() { "us-east-1" } else { region.trim() };
        Ok(S3 { endpoint: url, base, region: region.into(), bucket: bucket.into(), prefix, access_key: access_key.trim().into(), secret_key: secret_key.into(), http: http::client()?, clock: Clock::default() })
    }

    pub fn from_json(public: &Value, secret: &Value) -> Result<S3, String> {
        let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        S3::new(&text(public, "endpoint"), &text(public, "region"), &text(public, "bucket"), &text(public, "prefix"), &text(secret, "access_key"), &text(secret, "secret_key"))
    }

    fn key(&self, path: &str) -> String {
        format!("{}{}", self.prefix, path.trim_matches('/'))
    }

    /// `host[:port]`, as the call's `Host` says it (a port only when it is not the scheme's own).
    fn host(&self) -> String {
        let host = self.endpoint.host_str().unwrap_or("");
        self.endpoint.port().map_or_else(|| host.to_string(), |p| format!("{host}:{p}"))
    }

    /// A signed call on `key` of the bucket ("" for the bucket itself). When the service says
    /// this computer's clock is too far off its own, the call is signed again with its time
    /// (`Clock`, from the refusal's `Date`).
    fn call(&self, method: &str, key: &str, query: &[(&str, &str)], body: Vec<u8>) -> io::Result<Reply> {
        let mut pairs: Vec<(String, String)> = query.iter().map(|(k, v)| (uri_encode(k, false), uri_encode(v, false))).collect();
        pairs.sort();
        let query = pairs.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
        let mut uri = format!("{}/{}", self.base, uri_encode(&self.bucket, false));
        if !key.is_empty() {
            uri = format!("{uri}/{}", uri_encode(key, true));
        }
        let payload = sha256_hex(&body);
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(io::Error::other)?;
        let host = self.host();
        let url = format!("{}://{host}{uri}{}{query}", self.endpoint.scheme(), if query.is_empty() { "" } else { "?" });
        let mut reply = None;
        for _ in 0..2 {
            let (amz, day) = amz_date(self.clock.now_ms());
            let auth = sign(&Signed { method: method.as_str(), uri: &uri, query: &query, host: &host, amz: &amz, day: &day, payload: &payload, region: &self.region, access_key: &self.access_key, secret_key: &self.secret_key });
            let mut req = self.http.request(method.clone(), &url).header("x-amz-date", &amz).header("x-amz-content-sha256", &payload).header("authorization", auth);
            if method == reqwest::Method::PUT {
                req = req.body(body.clone());
            }
            let before = self.clock.off_ms();
            let got = send(req, &self.clock)?;
            // A HEAD's refusal has no body to say why: one whose `Date` (now in `Clock`) is far
            // off the time the call was signed with is taken for one. Not any refusal on a
            // computer whose own clock is off: its calls are signed with the service's time.
            let moved = (self.clock.off_ms() - before).unsigned_abs() > SKEW_MS;
            let skewed = got.status == 403 && (got.text().contains("RequestTimeTooSkewed") || (method == reqwest::Method::HEAD && moved));
            reply = Some(got);
            if !skewed {
                break;
            }
        }
        reply.ok_or_else(|| io::Error::other("no answer"))
    }

    /// The refusal of a call on a bucket that is not there, told as such.
    fn no_bucket(&self, reply: &Reply, method: &str) -> io::Error {
        if reply.text().contains("NoSuchBucket") {
            return io::Error::other(format!("There is no bucket {} at {}.", self.bucket, self.endpoint));
        }
        refused(WHAT, method, reply)
    }

    /// Makes the bucket; one there already is as good. (The tests start with none; a person
    /// makes theirs on the service's own page, where its rules and its costs are.)
    #[cfg(test)]
    pub fn make_bucket(&self) -> io::Result<()> {
        let reply = self.call("PUT", "", &[], Vec::new())?;
        match reply.status {
            200 | 409 => Ok(()),
            _ => Err(refused(WHAT, "PUT", &reply)),
        }
    }
}

impl Place for S3 {
    fn read(&self, path: &str) -> io::Result<Option<Vec<u8>>> {
        Ok(self.read_stat(path)?.map(|(body, _)| body))
    }

    fn read_stat(&self, path: &str) -> io::Result<Option<(Vec<u8>, Stat)>> {
        let reply = self.call("GET", &self.key(path), &[], Vec::new())?;
        match reply.status {
            200 => {
                let stat = reply.stat(reply.body.len() as u64);
                Ok(Some((reply.body, stat)))
            }
            404 if !reply.text().contains("NoSuchBucket") => Ok(None),
            _ => Err(self.no_bucket(&reply, "GET")),
        }
    }

    fn stat(&self, path: &str) -> io::Result<Option<Stat>> {
        let reply = self.call("HEAD", &self.key(path), &[], Vec::new())?;
        match reply.status {
            200 => Ok(Some(reply.stat(reply.header("content-length").and_then(|l| l.trim().parse().ok()).unwrap_or(0)))),
            404 => Ok(None),
            _ => Err(refused(WHAT, "HEAD", &reply)),
        }
    }

    /// ListObjectsV2, a thousand at a time: what is right under the prefix of `dir`.
    fn list(&self, dir: &str) -> io::Result<Vec<(String, Stat)>> {
        let dir = dir.trim_matches('/');
        let prefix = if dir.is_empty() { self.prefix.clone() } else { format!("{}{dir}/", self.prefix) };
        let mut out = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let mut query = vec![("list-type", "2"), ("prefix", prefix.as_str()), ("delimiter", "/")];
            if let Some(t) = &token {
                query.push(("continuation-token", t.as_str()));
            }
            let reply = self.call("GET", "", &query, Vec::new())?;
            if reply.status != 200 {
                return Err(self.no_bucket(&reply, "a listing"));
            }
            let xml = reply.text();
            for item in elements(&xml, "Contents") {
                let Some(name) = element(item, "Key").and_then(|k| k.strip_prefix(&prefix).map(String::from)) else { continue };
                // The object a console makes for a "folder" (its name ends in `/`) is none of the group's files.
                if name.is_empty() || name.contains('/') {
                    continue;
                }
                let size = element(item, "Size").and_then(|s| s.parse().ok()).unwrap_or(0);
                let modified_ms = element(item, "LastModified").as_deref().and_then(iso_date).unwrap_or(0);
                out.push((name, Stat { size, modified_ms }));
            }
            token = element(&xml, "NextContinuationToken").filter(|_| element(&xml, "IsTruncated").as_deref() == Some("true"));
            if token.is_none() {
                return Ok(out);
            }
        }
    }

    /// One PutObject: S3 shows an object whole or not at all.
    fn write(&self, path: &str, bytes: &[u8], _by: &str) -> io::Result<Option<Stat>> {
        let reply = self.call("PUT", &self.key(path), &[], bytes.to_vec())?;
        match reply.status {
            200 => Ok(None),
            _ => Err(self.no_bucket(&reply, "PUT")),
        }
    }

    fn remove(&self, path: &str) -> io::Result<()> {
        let reply = self.call("DELETE", &self.key(path), &[], Vec::new())?;
        match reply.status {
            200 | 204 | 404 => Ok(()),
            _ => Err(refused(WHAT, "DELETE", &reply)),
        }
    }

    /// A bucket has no folders: a key with `/` in it is all it takes.
    fn make_dir(&self, _dir: &str) -> io::Result<()> {
        Ok(())
    }

    fn is_empty(&self) -> io::Result<bool> {
        let reply = self.call("GET", "", &[("list-type", "2"), ("prefix", self.prefix.as_str()), ("max-keys", "1")], Vec::new())?;
        if reply.status != 200 {
            return Err(self.no_bucket(&reply, "a listing"));
        }
        Ok(elements(&reply.text(), "Contents").is_empty())
    }

    fn now_ms(&self) -> u64 {
        self.clock.now_ms()
    }

    fn look_every(&self) -> std::time::Duration {
        http::LOOK_EVERY
    }

    fn describe(&self) -> String {
        format!("{}/{}/{}", self.endpoint.as_str().trim_end_matches('/'), self.bucket, self.prefix)
    }

    fn to_json(&self) -> (Value, Value) {
        (
            json!({ "kind": "s3", "endpoint": self.endpoint.as_str().trim_end_matches('/'), "region": self.region, "bucket": self.bucket, "prefix": self.prefix }),
            json!({ "access_key": self.access_key, "secret_key": self.secret_key }),
        )
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read as _, Write as _};

    use super::*;

    /// A service whose clock is a day behind: it refuses the first HEAD with no body, as S3 does,
    /// and takes the next. What each call's `x-amz-date` was.
    fn behind() -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            let mut dates = Vec::new();
            for (n, stream) in listener.incoming().take(2).enumerate() {
                let mut stream = stream.unwrap();
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap() == 1 {
                    head.push(byte[0]);
                }
                let head = String::from_utf8_lossy(&head).to_lowercase();
                dates.push(head.lines().find_map(|l| l.strip_prefix("x-amz-date: ")).unwrap_or("").to_string());
                let status = if n == 0 { "403 Forbidden" } else { "200 OK" };
                let _ = write!(stream, "HTTP/1.1 {status}\r\ndate: Sun, 06 Nov 1994 08:49:37 GMT\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
            }
            dates
        });
        (addr, served)
    }

    #[test]
    fn a_head_refused_by_a_service_whose_clock_is_far_off_is_signed_again_with_its_time() {
        let (addr, served) = behind();
        let s3 = S3::new(&addr, "", "bucket", "", "key", "secret").unwrap();
        assert!(s3.stat("blocks/x").unwrap().is_some(), "taken the second time");
        let dates = served.join().unwrap();
        assert_eq!(dates.len(), 2);
        assert!(dates[0].starts_with("20") && dates[1].starts_with("1994"), "{dates:?}");
    }
}
