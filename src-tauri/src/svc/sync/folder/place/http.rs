//! What the places reached over HTTP share (webdav.rs, s3.rs): the address check, the client and
//! its time limits, the server's clock, and the little of XML and dates they read.

use std::io;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

/// How long a server may stay silent in a call before the line is taken for dead, as for a
/// sync server (client.rs `SILENT`): a round holds the service while it waits.
pub(super) const SILENT: Duration = Duration::from_secs(20);

/// How often a wait for a change looks at a place across a network again (`Place::look_every`).
pub(super) const LOOK_EVERY: Duration = Duration::from_secs(10);

/// An address as typed, made one a place is called at: `https://` unless it says otherwise.
/// Plain `http://` only for this computer and private networks, where nobody else is on the
/// line to read the password (client.rs `address`).
pub fn address(typed: &str) -> Result<reqwest::Url, String> {
    let t = typed.trim();
    if t.is_empty() {
        return Err("Type the address.".into());
    }
    let full = if t.contains("://") { t.to_string() } else { format!("https://{t}") };
    let url = reqwest::Url::parse(&full).map_err(|_| format!("{typed} is not an address."))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Type the user name and password in their own boxes, not in the address.".into());
    }
    let host = url.host_str().unwrap_or("").trim_start_matches('[').trim_end_matches(']');
    let private = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|ip| match ip {
        std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        std::net::IpAddr::V6(v6) => v6.is_loopback(),
    });
    match url.scheme() {
        "https" => Ok(url),
        "http" if private => Ok(url),
        "http" => Err("A place on the Internet is reached by https: plain http would show the password to the line. Plain http is for this computer and your own network.".into()),
        _ => Err(format!("{typed} is not an address.")),
    }
}

pub(super) fn client() -> Result<reqwest::Client, String> {
    crate::svc::net::client_builder().connect_timeout(Duration::from_secs(10)).read_timeout(SILENT).build().map_err(|e| e.to_string())
}

/// A reply, read whole.
pub(super) struct Reply {
    pub status: u16,
    pub headers: reqwest::header::HeaderMap,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    /// What the file a GET or HEAD answered for is: its size, and its time (`Last-Modified`).
    pub fn stat(&self, size: u64) -> super::Stat {
        super::Stat { size, modified_ms: self.header("last-modified").and_then(http_date).unwrap_or(0) }
    }
}

/// Sends a call and reads its answer to the end, on the host's async runtime, as client.rs
/// does: never from one of the runtime's own threads (the sync service calls from a thread of
/// its own, and commands from a blocking one).
pub(super) fn send(req: reqwest::RequestBuilder, clock: &Clock) -> io::Result<Reply> {
    let reply = tauri::async_runtime::block_on(async move {
        let res = req.send().await.map_err(gone)?;
        let (status, headers) = (res.status().as_u16(), res.headers().clone());
        let body = res.bytes().await.map_err(gone)?.to_vec();
        Ok::<_, io::Error>(Reply { status, headers, body })
    })?;
    clock.note(reply.header("date"));
    Ok(reply)
}

fn gone(e: reqwest::Error) -> io::Error {
    let kind = if e.is_timeout() { io::ErrorKind::TimedOut } else { io::ErrorKind::NotConnected };
    io::Error::new(kind, e.to_string())
}

/// The server's clock less this computer's, as its answers' `Date` says. Taken low (a `Date`
/// is to the second, and was written before the answer travelled), so a file never looks older
/// than it is: a block read a moment after it was written is read again (folder.rs `settled`).
#[derive(Default)]
pub(super) struct Clock(AtomicI64);

impl Clock {
    fn note(&self, date: Option<&str>) {
        if let Some(at) = date.and_then(http_date) {
            self.0.store(at as i64 - crate::svc::storage::now_ms() as i64, Ordering::Relaxed);
        }
    }

    /// The server's clock less this computer's, in ms, as last read.
    pub fn off_ms(&self) -> i64 {
        self.0.load(Ordering::Relaxed)
    }

    pub fn now_ms(&self) -> u64 {
        (crate::svc::storage::now_ms() as i64 + self.0.load(Ordering::Relaxed)).max(0) as u64
    }
}

/// Days since 1970-01-01 of a date of the Gregorian calendar.
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (i64::from(m) + 9) % 12;
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The date of a day counted from 1970-01-01: (year, month, day).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn ms_of(y: i64, mo: u32, d: u32, h: u64, mi: u64, s: u64) -> Option<u64> {
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 {
        return None;
    }
    let days = u64::try_from(days_from_civil(y, mo, d)).ok()?;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + s * 1000)
}

/// A time as HTTP gives one (RFC 1123, `Sun, 06 Nov 1994 08:49:37 GMT`), in ms since 1970.
pub(super) fn http_date(s: &str) -> Option<u64> {
    let parts: Vec<&str> = s.split_whitespace().collect();
    let [_, day, month, year, time, ..] = parts.as_slice() else { return None };
    let mo = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].iter().position(|m| m.eq_ignore_ascii_case(month))? as u32 + 1;
    let mut hms = time.split(':').map(|n| n.parse::<u64>().ok());
    let (h, mi, sec) = (hms.next()??, hms.next()??, hms.next()??);
    ms_of(year.parse().ok()?, mo, day.parse().ok()?, h, mi, sec)
}

/// A time as S3 lists one (ISO 8601, `2024-01-02T03:04:05.678Z`), in ms since 1970.
pub(super) fn iso_date(s: &str) -> Option<u64> {
    let (date, time) = s.trim().trim_end_matches('Z').split_once('T')?;
    let mut ymd = date.split('-');
    let (y, mo, d) = (ymd.next()?.parse().ok()?, ymd.next()?.parse().ok()?, ymd.next()?.parse().ok()?);
    let (whole, frac) = time.split_once('.').unwrap_or((time, ""));
    let mut hms = whole.split(':').map(|n| n.parse::<u64>().ok());
    let (h, mi, sec) = (hms.next()??, hms.next()??, hms.next()??);
    let ms = format!("{frac:0<3}").get(..3).and_then(|f| f.parse::<u64>().ok()).unwrap_or(0);
    Some(ms_of(y, mo, d, h, mi, sec)? + ms)
}

/// `20130524T000000Z` and `20130524`, for a time in ms since 1970 (S3's signature).
pub(super) fn amz_date(ms: u64) -> (String, String) {
    let secs = ms / 1000;
    let (y, m, d) = civil_from_days((secs / 86_400) as i64);
    let rest = secs % 86_400;
    let day = format!("{y:04}{m:02}{d:02}");
    (format!("{day}T{:02}{:02}{:02}Z", rest / 3600, rest / 60 % 60, rest % 60), day)
}

/// The text inside each element named `tag` (whatever its namespace prefix), in order; an empty
/// one for `<tag/>`. Enough for the answers of a WebDAV share and an S3 bucket, which nest no
/// element in one of the same name; not a reader of any XML.
pub(super) fn elements<'a>(xml: &'a str, tag: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = xml[at..].find('<') {
        let start = at + i + 1;
        at = start;
        let rest = &xml[start..];
        let name = &rest[..rest.find(|c: char| c.is_whitespace() || c == '>' || c == '/').unwrap_or(rest.len())];
        if name.is_empty() || name.starts_with(['?', '!']) || name.rsplit(':').next() != Some(tag) {
            continue;
        }
        let Some(gt) = rest.find('>') else { break };
        if rest[..gt].ends_with('/') {
            out.push("");
            at = start + gt + 1;
            continue;
        }
        let inner = start + gt + 1;
        let close = format!("</{name}");
        let Some(j) = xml[inner..].find(&close) else { break };
        out.push(&xml[inner..inner + j]);
        at = inner + j + close.len();
    }
    out
}

/// The text of the first `tag` in `xml`, its entities read.
pub(super) fn element(xml: &str, tag: &str) -> Option<String> {
    elements(xml, tag).first().map(|t| unescape(t.trim()))
}

/// Text of XML with its entities read (`&amp;`, `&#47;`, ...).
pub(super) fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let entity = rest.find(';').filter(|e| *e <= 10).map(|end| (&rest[1..end], end));
        let c = entity.and_then(|(e, _)| match e {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => {
                let n = match e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")) {
                    Some(h) => u32::from_str_radix(h, 16).ok(),
                    None => e.strip_prefix('#').and_then(|d| d.parse().ok()),
                };
                n.and_then(char::from_u32)
            }
        });
        match (c, entity) {
            (Some(c), Some((_, end))) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// `%41` and the like read back into their bytes.
pub(super) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let hex = |c: u8| (c as char).to_digit(16);
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Every byte but letters, digits and `-_.~` as `%XX` (and `/`, when `slash`): how S3 wants a
/// key and a query written for its signature, and safe in any URL.
pub(super) fn uri_encode(s: &str, slash: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') || (slash && b == b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// An answer that is not one a call expects, as an error; a refused sign-in said as one.
pub(super) fn refused(what: &str, method: &str, reply: &Reply) -> io::Error {
    let text = reply.text();
    if reply.status == 401 || reply.status == 403 {
        let why = element(&text, "Message").map(|m| format!(": {m}")).unwrap_or_default();
        return io::Error::new(io::ErrorKind::PermissionDenied, format!("{what} refused the sign-in ({}{why})", reply.status));
    }
    let code = element(&text, "Code").map(|c| format!(", {c}")).unwrap_or_default();
    io::Error::other(format!("{what} answered {}{code} to {method}", reply.status))
}
