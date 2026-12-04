//! A group kept on a WebDAV share (Nextcloud, ownCloud, a NAS, `rclone serve webdav`): the same
//! files as in a folder, over PROPFIND, GET, PUT, DELETE and MKCOL, signed in with a user and
//! password (Basic, so over https unless the share is on this computer or its network).

use std::io;

use serde_json::{json, Value};

use super::http::{self, element, elements, percent_decode, refused, send, uri_encode, Clock, Reply};
use super::{Place, Stat};

const WHAT: &str = "The WebDAV share";

/// What a PROPFIND asks of each file: whether it is a folder, its size, its time.
const PROPFIND: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>"#;

pub struct WebDav {
    /// The group's root, ending in `/`.
    url: reqwest::Url,
    user: String,
    password: String,
    http: reqwest::Client,
    clock: Clock,
}

/// One answer of a PROPFIND.
struct Entry {
    /// Its path on the server, its `%XX` read, with no `/` at its end.
    path: String,
    collection: bool,
    stat: Stat,
}

/// The first value of `tag` in a PROPFIND's answer for one file that is not empty: a server
/// may answer a property it lacks in a `propstat` of its own, as `<tag/>`.
fn prop(response: &str, tag: &str) -> Option<String> {
    elements(response, tag).into_iter().map(str::trim).find(|t| !t.is_empty()).map(http::unescape)
}

fn path_of(href: &str) -> String {
    let path = if href.contains("://") { reqwest::Url::parse(href).map(|u| u.path().to_string()).unwrap_or_default() } else { href.to_string() };
    percent_decode(&path).trim_end_matches('/').to_string()
}

fn entries(xml: &str) -> Vec<Entry> {
    elements(xml, "response").into_iter().filter_map(|r| {
        let path = path_of(&element(r, "href")?);
        let collection = elements(r, "resourcetype").iter().any(|t| !elements(t, "collection").is_empty());
        let size = prop(r, "getcontentlength").and_then(|s| s.parse().ok()).unwrap_or(0);
        let modified_ms = prop(r, "getlastmodified").as_deref().and_then(http::http_date).unwrap_or(0);
        Some(Entry { path, collection, stat: Stat { size, modified_ms } })
    }).collect()
}

impl WebDav {
    /// The share at `url` (the folder the group is kept in), signed in as `user`.
    pub fn new(url: &str, user: &str, password: &str) -> Result<WebDav, String> {
        let mut url = http::address(url)?;
        url.set_query(None);
        url.set_fragment(None);
        if !url.path().ends_with('/') {
            let path = format!("{}/", url.path());
            url.set_path(&path);
        }
        Ok(WebDav { url, user: user.to_string(), password: password.to_string(), http: http::client()?, clock: Clock::default() })
    }

    pub fn from_json(public: &Value, secret: &Value) -> Result<WebDav, String> {
        let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        WebDav::new(&text(public, "url"), &text(secret, "user"), &text(secret, "password"))
    }

    /// The address of `path`, `/` at its end for a folder.
    fn at(&self, path: &str, dir: bool) -> String {
        let parts: Vec<String> = path.split('/').filter(|p| !p.is_empty()).map(|p| uri_encode(p, false)).collect();
        let mut url = format!("{}{}", self.url, parts.join("/"));
        if dir && !url.ends_with('/') {
            url.push('/');
        }
        url
    }

    fn call(&self, method: &str, url: &str, depth: Option<&str>, body: Option<Vec<u8>>) -> io::Result<Reply> {
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(io::Error::other)?;
        let mut req = self.http.request(method, url);
        if !self.user.is_empty() || !self.password.is_empty() {
            req = req.basic_auth(&self.user, Some(&self.password));
        }
        if let Some(depth) = depth {
            req = req.header("Depth", depth).header("Content-Type", "application/xml; charset=utf-8");
        }
        if let Some(body) = body {
            req = req.body(body);
        }
        send(req, &self.clock)
    }

    /// None when nothing is at `url`.
    fn propfind(&self, url: &str, depth: &str) -> io::Result<Option<Vec<Entry>>> {
        let reply = self.call("PROPFIND", url, Some(depth), Some(PROPFIND.as_bytes().to_vec()))?;
        match reply.status {
            404 => Ok(None),
            200 | 207 => Ok(Some(entries(&reply.text()))),
            _ => Err(refused(WHAT, "PROPFIND", &reply)),
        }
    }

    fn is_collection(&self, url: &str) -> io::Result<bool> {
        Ok(self.propfind(url, "0")?.is_some_and(|e| e.first().is_some_and(|e| e.collection)))
    }

    /// Makes the folder at `url`; when the one it is in is not there either, that one first
    /// (`tries` levels up at most).
    fn mkcol(&self, url: &str, tries: u8) -> io::Result<()> {
        let reply = self.call("MKCOL", url, None, None)?;
        if (200..300).contains(&reply.status) {
            return Ok(());
        }
        // There already: 405 from most servers, 409 or 301 from some.
        if self.is_collection(url)? {
            return Ok(());
        }
        let parent = reqwest::Url::parse(url).ok().and_then(|u| u.join("..").ok()).map(String::from).filter(|p| p.as_str() != url && p.len() < url.len());
        match parent {
            Some(parent) if reply.status == 409 && tries > 0 => {
                self.mkcol(&parent, tries - 1)?;
                self.mkcol(url, 0)
            }
            _ => Err(refused(WHAT, "MKCOL", &reply)),
        }
    }
}

impl Place for WebDav {
    fn read(&self, path: &str) -> io::Result<Option<Vec<u8>>> {
        Ok(self.read_stat(path)?.map(|(body, _)| body))
    }

    fn read_stat(&self, path: &str) -> io::Result<Option<(Vec<u8>, Stat)>> {
        let reply = self.call("GET", &self.at(path, false), None, None)?;
        match reply.status {
            404 => Ok(None),
            200 => {
                let stat = reply.stat(reply.body.len() as u64);
                Ok(Some((reply.body, stat)))
            }
            _ => Err(refused(WHAT, "GET", &reply)),
        }
    }

    fn stat(&self, path: &str) -> io::Result<Option<Stat>> {
        Ok(self.propfind(&self.at(path, false), "0")?.and_then(|e| e.into_iter().next()).filter(|e| !e.collection).map(|e| e.stat))
    }

    fn list(&self, dir: &str) -> io::Result<Vec<(String, Stat)>> {
        let Some(found) = self.propfind(&self.at(dir, true), "1")? else {
            return Err(io::Error::new(io::ErrorKind::NotFound, format!("no folder {dir} on the WebDAV share")));
        };
        Ok(found.into_iter().filter(|e| !e.collection).filter_map(|e| Some((e.path.rsplit('/').next().filter(|n| !n.is_empty())?.to_string(), e.stat))).collect())
    }

    /// One PUT: a server writes it whole before it shows it (most do; one that shows a file
    /// while it is being written shows a block that does not open yet, which is read again).
    fn write(&self, path: &str, bytes: &[u8], _by: &str) -> io::Result<Option<Stat>> {
        let reply = self.call("PUT", &self.at(path, false), None, Some(bytes.to_vec()))?;
        match reply.status {
            200 | 201 | 204 => Ok(None),
            _ => Err(refused(WHAT, "PUT", &reply)),
        }
    }

    fn remove(&self, path: &str) -> io::Result<()> {
        let reply = self.call("DELETE", &self.at(path, false), None, None)?;
        match reply.status {
            200 | 202 | 204 | 404 => Ok(()),
            _ => Err(refused(WHAT, "DELETE", &reply)),
        }
    }

    fn make_dir(&self, dir: &str) -> io::Result<()> {
        self.mkcol(&self.at(dir, true), 8)
    }

    fn is_empty(&self) -> io::Result<bool> {
        let root = percent_decode(self.url.path()).trim_end_matches('/').to_string();
        Ok(self.propfind(&self.at("", true), "1")?.is_none_or(|found| found.iter().all(|e| e.path == root)))
    }

    fn now_ms(&self) -> u64 {
        self.clock.now_ms()
    }

    fn look_every(&self) -> std::time::Duration {
        http::LOOK_EVERY
    }

    fn describe(&self) -> String {
        self.url.to_string()
    }

    fn to_json(&self) -> (Value, Value) {
        (json!({ "kind": "webdav", "url": self.url.as_str() }), json!({ "user": self.user, "password": self.password }))
    }
}

#[cfg(test)]
pub(super) fn entries_of(xml: &str) -> Vec<(String, bool, Stat)> {
    entries(xml).into_iter().map(|e| (e.path, e.collection, e.stat)).collect()
}
