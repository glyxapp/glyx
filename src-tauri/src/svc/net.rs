//! Network proxy for plugins (DESIGN.md §2.1 "Fetch"): allowlist + private-address
//! check on every hop, timeouts, body size limit, TTL cache and request coalescing.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{header, Method};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use crate::config::parse_duration;
use crate::error::{CallError, Code, CallResult};

const MAX_BODY: usize = 5 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const MAX_TIMEOUT: Duration = Duration::from_secs(110);
/// How long a request may take when the plugin names no `timeout`: the whole chain of
/// redirects, the name lookups and the body included.
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);
/// How long the permission check waits for a name to resolve, like the connect timeout: a name
/// server that never answers must not hold the request (and its cache slot) for good.
const DNS_TIMEOUT: Duration = Duration::from_secs(8);
const DEFAULT_TTL: Duration = Duration::from_secs(60);
/// On a manual refresh (`fresh`), a cached response is used only this young: widgets refreshed
/// together still share one request, but nothing older is shown as new.
const FRESH_AGE: Duration = Duration::from_secs(5);
/// How often the cache lets go of expired responses, besides when it holds over `MAX_SLOTS`: a
/// few large pages (a search's results) would otherwise stay in memory for the whole session.
const SWEEP_EVERY: Duration = Duration::from_secs(60);
const MAX_SLOTS: usize = 512;
/// The bodies the cache keeps, all plugins together: past it the oldest responses go, whatever
/// their `cacheTtl`. A widget asking a long TTL for addresses that keep changing (a search, a
/// page number, a time in the query) would otherwise grow the host by up to `MAX_BODY` a request.
const MAX_CACHE_BYTES: usize = 48 * 1024 * 1024;
const KEPT_HEADERS: [&str; 5] = ["content-type", "etag", "last-modified", "date", "cache-control"];
/// Headers a plugin may not set: `Host` would reach other sites behind an allowed host
/// (domain fronting); the rest belong to the connection, which the proxy owns.
const FORBIDDEN_HEADERS: [&str; 10] =
    ["host", "connection", "content-length", "transfer-encoding", "te", "trailer", "upgrade", "keep-alive", "proxy-authorization", "proxy-connection"];
/// The only plugin headers still sent after a redirect to another host.
const SAFE_HEADERS: [&str; 3] = ["accept", "accept-language", "content-type"];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchArgs {
    pub url: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    /// Cache lifetime such as "10m"; "0" disables caching. Default 60s for GET/HEAD.
    #[serde(default)]
    pub cache_ttl: Option<String>,
    /// "manual" returns a redirect as it is instead of following it, e.g. for an uptime check
    /// where `http://a` sending the browser to `https://www.a` means the site is up.
    #[serde(default)]
    pub redirect: Option<String>,
    /// Sent by the SDK during a manual refresh: the cache is skipped (see `FRESH_AGE`).
    #[serde(default)]
    pub fresh: bool,
    /// How long to wait for the answer, such as "90s", instead of 15 s: for a service that thinks
    /// before it answers (an AI model, docs/extension-kinds.md §4.5). At most `MAX_TIMEOUT`, under
    /// the SDK's own 120 s for any call.
    #[serde(default)]
    pub timeout: Option<String>,
    /// Credentials the host encodes itself, since the page holds only the stand-ins of secrets and
    /// could only encode those (docs/settings.md §6.1). Taken out by the bridge before the request.
    #[serde(default)]
    pub auth: Option<FetchAuth>,
}

#[derive(Debug, Deserialize)]
pub struct FetchAuth {
    /// HTTP Basic: user and password (or API token), sent as `Authorization: Basic …`.
    #[serde(default)]
    pub basic: Option<[String; 2]>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResponse {
    pub status: u16,
    pub url: String,
    pub headers: HashMap<String, String>,
    pub text: String,
    pub elapsed_ms: u64,
    pub cached: bool,
}

impl FetchResponse {
    /// What a page gets, as `Serialize` writes it, with the body moved rather than copied.
    pub fn into_value(self) -> serde_json::Value {
        serde_json::json!({
            "status": self.status,
            "url": self.url,
            "headers": self.headers,
            "text": serde_json::Value::String(self.text),
            "elapsedMs": self.elapsed_ms,
            "cached": self.cached,
        })
    }
}

/// The value of an `Authorization` header for HTTP Basic (RFC 7617: UTF-8, `user:password`).
pub fn basic_auth(user: &str, password: &str) -> String {
    use base64::Engine;
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}")))
}

/// One hop of a request chain: its address and whether its host resolved to a private address.
type Hops = Vec<(Url, bool)>;

struct Entry {
    at: Instant,
    ttl: Duration,
    hops: Hops,
    resp: FetchResponse,
}

type Slot = Arc<tokio::sync::Mutex<Option<Entry>>>;

/// The response cache: one slot per request, when expired slots were last let go of, and the
/// bytes of the bodies stored since (`grew`).
struct Cache {
    slots: HashMap<String, Slot>,
    swept: Instant,
    grown: usize,
}

impl Cache {
    fn new() -> Self {
        Self { slots: HashMap::new(), swept: Instant::now(), grown: 0 }
    }

    /// The slot of `key`, after a sweep when there are too many slots, `every` has passed, or
    /// the bodies stored since the last one could have filled a good part of the budget.
    fn slot(&mut self, key: &str, every: Duration) -> Slot {
        if self.slots.len() > MAX_SLOTS || self.swept.elapsed() >= every || self.grown >= MAX_CACHE_BYTES / 4 {
            self.sweep(MAX_SLOTS, MAX_CACHE_BYTES);
        }
        self.slots.entry(key.to_string()).or_default().clone()
    }

    /// A response of `bytes` was stored in a slot.
    fn grew(&mut self, bytes: usize) {
        self.grown = self.grown.saturating_add(bytes);
    }

    /// Lets go of the expired responses, then of the oldest ones while more than `max_slots`
    /// are kept or their bodies are over `max_bytes`. A slot in use (held by a request, or
    /// locked) is kept, so coalescing still works.
    fn sweep(&mut self, max_slots: usize, max_bytes: usize) {
        let mut kept: Vec<(Instant, usize, String)> = Vec::new();
        self.slots.retain(|key, s| {
            if Arc::strong_count(s) > 1 {
                return true;
            }
            let Ok(entry) = s.try_lock() else { return true };
            match entry.as_ref().filter(|e| e.at.elapsed() < e.ttl) {
                Some(e) => {
                    kept.push((e.at, e.resp.text.len(), key.clone()));
                    true
                }
                None => false,
            }
        });
        let mut bytes: usize = kept.iter().map(|(_, len, _)| len).sum();
        let mut over = self.slots.len().saturating_sub(max_slots);
        if over > 0 || bytes > max_bytes {
            kept.sort_by_key(|(at, _, _)| *at);
            for (_, len, key) in kept {
                if over == 0 && bytes <= max_bytes {
                    break;
                }
                self.slots.remove(&key);
                over = over.saturating_sub(1);
                bytes -= len;
            }
        }
        self.swept = Instant::now();
        self.grown = 0;
    }
}

/// Resolves names to their public addresses only, at the moment of connecting. The permission
/// check resolves the name too, but a name with a short TTL can answer a public address there
/// and a private one here (DNS rebinding); dropping private addresses here closes that gap.
pub struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found = tokio::time::timeout(DNS_TIMEOUT, tokio::net::lookup_host((host.as_str(), 0)))
                .await
                .map_err(|_| format!("{host} did not resolve in time"))??;
            let addrs: Vec<SocketAddr> = found.filter(|a| !is_private(a.ip())).collect();
            if addrs.is_empty() {
                return Err(format!("{host} resolves only to private addresses").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// A builder for an HTTP client, which every client of the host starts from (the proxy here,
/// imports, the usage APIs): rustls is told its crypto (`ring`) once, before the first client is
/// built, since reqwest brings none of its own (Cargo.toml). The updater sets the same one if it
/// comes first.
pub fn client_builder() -> reqwest::ClientBuilder {
    static CRYPTO: std::sync::Once = std::sync::Once::new();
    CRYPTO.call_once(|| {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            // Err: another thread set one meanwhile, which is as good. *ring* is deprecated in
            // rustls 0.23.48 only for having no post-quantum key exchange; aws-lc-rs, which has
            // one, needs a C and assembler toolchain to build (lan_drop/cert.rs says the same).
            #[allow(deprecated)]
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
    });
    reqwest::Client::builder()
}

pub struct Net {
    /// For hosts that resolved to public addresses only; it connects to public addresses only.
    public: reqwest::Client,
    /// For hosts that resolved to a private address, used once the plugin's `net.lan` allowed it.
    lan: reqwest::Client,
    cache: Mutex<Cache>,
}

impl Net {
    pub fn new() -> Self {
        // No proxy from HTTP_PROXY / HTTPS_PROXY: a proxy would resolve and connect in our
        // place, past `PublicOnly`, and could reach the private addresses the check keeps out.
        let builder = || {
            client_builder()
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .timeout(DEFAULT_TIMEOUT)
                .connect_timeout(Duration::from_secs(8))
                .user_agent(concat!("Glyx/", env!("CARGO_PKG_VERSION")))
        };
        let public = builder().dns_resolver(Arc::new(PublicOnly)).build().expect("http client");
        let lan = builder().build().expect("http client");
        Self { public, lan, cache: Mutex::new(Cache::new()) }
    }

    /// `allow(url, is_private)` is the permission gate of the calling plugin. It runs for every
    /// redirect hop, first with `false` before the hop's name is looked up, then with `true` if
    /// it resolved to a private address; and again on cache hits, so plugins cannot read each
    /// other's cache. The whole call (waiting for the same request of another page, every hop,
    /// the lookups and the body) ends at the request's timeout.
    pub async fn fetch<F>(&self, args: FetchArgs, allow: F) -> CallResult<FetchResponse>
    where
        F: Fn(&Url, bool) -> CallResult<()>,
    {
        let limit = match &args.timeout {
            Some(t) => {
                let d = parse_duration(t).ok_or_else(|| CallError::bad_args(format!("invalid timeout \"{t}\"")))?;
                if d.is_zero() || d > MAX_TIMEOUT {
                    return Err(CallError::bad_args(format!("timeout must be between 1s and {}s", MAX_TIMEOUT.as_secs())));
                }
                d
            }
            None => DEFAULT_TIMEOUT,
        };
        let deadline = tokio::time::Instant::now() + limit;
        let method = args.method.as_deref().unwrap_or("GET").to_ascii_uppercase();
        let method = match method.as_str() {
            "GET" => Method::GET,
            "HEAD" => Method::HEAD,
            "POST" => Method::POST,
            other => return Err(CallError::bad_args(format!("method {other} is not allowed"))),
        };
        let ttl = match args.cache_ttl.as_deref() {
            Some(s) => parse_duration(s).ok_or_else(|| CallError::bad_args(format!("invalid cacheTtl \"{s}\"")))?,
            None => DEFAULT_TTL,
        };
        if method == Method::POST || ttl.is_zero() {
            return self.send_until(deadline, method, &args, &allow).await.map(|(r, _)| r);
        }

        let slot = self.slot(&cache_key(&method, &args));
        // Another page may be loading the same request: it is waited for, but only until this
        // request's own deadline.
        let mut entry = tokio::time::timeout_at(deadline, slot.lock()).await.map_err(|_| timed_out())?;
        let max_age = if args.fresh { FRESH_AGE } else { Duration::MAX };
        if let Some(e) = entry.as_ref().filter(|e| e.at.elapsed() < e.ttl.min(max_age)) {
            for (url, private) in &e.hops {
                allow(url, *private)?;
            }
            return Ok(FetchResponse { cached: true, ..e.resp.clone() });
        }
        let (resp, hops) = self.send_until(deadline, method, &args, &allow).await?;
        if resp.status < 400 {
            self.cache.lock().unwrap().grew(resp.text.len());
            *entry = Some(Entry { at: Instant::now(), ttl, hops, resp: resp.clone() });
        }
        Ok(resp)
    }

    fn slot(&self, key: &str) -> Slot {
        self.cache.lock().unwrap().slot(key, SWEEP_EVERY)
    }

    /// `send`, ended with TIMEOUT at `deadline` wherever it is: a slow name server, a chain of
    /// slow redirects or a body that trickles in.
    async fn send_until<F>(&self, deadline: tokio::time::Instant, method: Method, args: &FetchArgs, allow: &F) -> CallResult<(FetchResponse, Hops)>
    where
        F: Fn(&Url, bool) -> CallResult<()>,
    {
        tokio::time::timeout_at(deadline, self.send(method, args, allow)).await.map_err(|_| timed_out())?
    }

    async fn send<F>(&self, mut method: Method, args: &FetchArgs, allow: &F) -> CallResult<(FetchResponse, Hops)>
    where
        F: Fn(&Url, bool) -> CallResult<()>,
    {
        let start = Instant::now();
        let mut url = Url::parse(&args.url).map_err(|_| CallError::bad_args("invalid URL"))?;
        if let Some(k) = args.headers.keys().find(|k| FORBIDDEN_HEADERS.contains(&k.to_ascii_lowercase().as_str())) {
            return Err(CallError::bad_args(format!("the {k} header cannot be set")));
        }
        let mut hops: Hops = Vec::new();
        for _ in 0..=MAX_REDIRECTS {
            if !matches!(url.scheme(), "http" | "https") {
                return Err(CallError::bad_args("only http and https URLs are allowed"));
            }
            let host = url.host_str().ok_or_else(|| CallError::bad_args("URL has no host"))?.to_ascii_lowercase();
            // The name is checked against the plugin's rules before it is looked up: the lookup
            // of a name the plugin may not reach would already carry what is in the name (data
            // the page read, a revealed secret) to that domain's name server.
            allow(&url, false)?;
            let private = resolves_private(&url).await?;
            if private {
                allow(&url, true)?;
            }
            // Like a browser, a redirect to another host does not take the plugin's keys along.
            let first = hops.first().map_or(host.clone(), |(u, _)| u.host_str().unwrap_or_default().to_ascii_lowercase());
            let same_host = first == host;
            hops.push((url.clone(), private));

            let client = if private { &self.lan } else { &self.public };
            let mut req = client.request(method.clone(), url.clone());
            if let Some(d) = args.timeout.as_deref().and_then(parse_duration) {
                req = req.timeout(d);
            }
            for (k, v) in args.headers.iter().filter(|(k, _)| same_host || SAFE_HEADERS.contains(&k.to_ascii_lowercase().as_str())) {
                req = req.header(k.as_str(), v.as_str());
            }
            if method == Method::POST {
                if let Some(body) = &args.body {
                    req = req.body(body.clone());
                }
            }
            let mut resp = req.send().await.map_err(net_error)?;
            let status = resp.status();
            if status.is_redirection() && args.redirect.as_deref() != Some("manual") {
                if let Some(loc) = resp.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()) {
                    let next = url.join(loc).map_err(|_| CallError::new(Code::NetError, "invalid redirect location"))?;
                    // A 307 or 308 sends the same request on, body and all; the body may carry
                    // revealed secrets, which go only to the host the plugin named.
                    let next_host = next.host_str().unwrap_or_default().to_ascii_lowercase();
                    if method == Method::POST && args.body.is_some() && matches!(status.as_u16(), 307 | 308) && next_host != first {
                        return Err(CallError::new(Code::NetError, format!("a POST redirected to another host ({next_host}) is not followed")));
                    }
                    url = next;
                    if status.as_u16() == 303 || (method == Method::POST && matches!(status.as_u16(), 301 | 302)) {
                        method = Method::GET;
                    }
                    continue;
                }
            }
            let headers = resp
                .headers()
                .iter()
                .filter(|(k, _)| KEPT_HEADERS.contains(&k.as_str()))
                .filter_map(|(k, v)| Some((k.as_str().to_string(), v.to_str().ok()?.to_string())))
                .collect();
            let content_type = resp.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(str::to_string);
            let mut body = Vec::new();
            while let Some(chunk) = resp.chunk().await.map_err(net_error)? {
                if body.len() + chunk.len() > MAX_BODY {
                    return Err(CallError::new(Code::TooLarge, "response is larger than 5 MB"));
                }
                body.extend_from_slice(&chunk);
            }
            let resp = FetchResponse {
                status: status.as_u16(),
                url: url.to_string(),
                headers,
                text: decode_body(body, content_type.as_deref()),
                elapsed_ms: start.elapsed().as_millis() as u64,
                cached: false,
            };
            return Ok((resp, hops));
        }
        Err(CallError::new(Code::NetError, "too many redirects"))
    }
}

/// The text of a response body. Valid UTF-8 is taken as it is, whatever the label says (servers
/// often send `charset=ISO-8859-1` by default for UTF-8 feeds); a byte-order mark gives UTF-8 or
/// UTF-16. Otherwise the charset of the Content-Type, or of the XML prolog or an HTML `<meta>`,
/// decides: ISO-8859-1 and windows-1252 (the same in browsers), or none at all, are decoded as
/// windows-1252, the fallback browsers use for old Western pages; any other charset (Shift_JIS,
/// GBK…) would need its tables, so it stays lossy UTF-8 as before.
fn decode_body(body: Vec<u8>, content_type: Option<&str>) -> String {
    // What nearly every response is: UTF-8 with no mark, taken as it is, without a copy (a
    // body may be 5 MB).
    let body = match String::from_utf8(body) {
        Ok(text) if !text.starts_with('\u{FEFF}') => return text,
        Ok(text) => text.into_bytes(),
        Err(e) => e.into_bytes(),
    };
    let body = body.as_slice();
    if let Some(rest) = body.strip_prefix(b"\xEF\xBB\xBF") {
        return String::from_utf8_lossy(rest).into_owned();
    }
    let utf16 = |rest: &[u8], le: bool| {
        let units: Vec<u16> = rest.as_chunks::<2>().0.iter().map(|&c| if le { u16::from_le_bytes(c) } else { u16::from_be_bytes(c) }).collect();
        String::from_utf16_lossy(&units)
    };
    if let Some(rest) = body.strip_prefix(b"\xFF\xFE") {
        return utf16(rest, true);
    }
    if let Some(rest) = body.strip_prefix(b"\xFE\xFF") {
        return utf16(rest, false);
    }
    if let Ok(text) = std::str::from_utf8(body) {
        return text.to_string();
    }
    match content_type.and_then(charset_param).or_else(|| declared_charset(body)).as_deref() {
        None | Some("iso-8859-1" | "latin1" | "l1" | "iso8859-1" | "iso_8859-1" | "windows-1252" | "cp1252" | "x-cp1252" | "us-ascii" | "ascii") => windows_1252(body),
        Some(_) => String::from_utf8_lossy(body).into_owned(),
    }
}

/// `charset=` of a Content-Type, lowercase and unquoted.
fn charset_param(content_type: &str) -> Option<String> {
    content_type.split(';').skip(1).find_map(|p| {
        let (k, v) = p.split_once('=')?;
        k.trim().eq_ignore_ascii_case("charset").then(|| v.trim().trim_matches(['"', '\'']).to_ascii_lowercase())
    })
}

/// The charset a document names in its first kilobyte: `<?xml … encoding="…"?>` or an HTML
/// `<meta charset="…">` / `content="…; charset=…"`.
fn declared_charset(body: &[u8]) -> Option<String> {
    let head: String = body.iter().take(1024).map(|&b| if b.is_ascii() { b.to_ascii_lowercase() as char } else { ' ' }).collect();
    let at = head.find("encoding=").map(|i| i + 9).or_else(|| head.find("charset=").map(|i| i + 8))?;
    let value: String = head[at..].trim_start_matches(['"', '\'']).chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':')).collect();
    (!value.is_empty()).then_some(value)
}

/// windows-1252, where 0x80–0x9F are the typographic marks and the euro rather than controls.
fn windows_1252(body: &[u8]) -> String {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
    ];
    body.iter().map(|&b| if (0x80..0xA0).contains(&b) { HIGH[(b - 0x80) as usize] } else { b as char }).collect()
}

fn cache_key(method: &Method, args: &FetchArgs) -> String {
    let mut headers: Vec<_> = args.headers.iter().map(|(k, v)| format!("{}={v}", k.to_ascii_lowercase())).collect();
    headers.sort();
    // The timeout too: a request that may wait 15 s does not share a slot with one that waits 110 s.
    format!("{method} {} {} {} {}", args.url, headers.join("&"), args.redirect.as_deref().unwrap_or("follow"), args.timeout.as_deref().unwrap_or(""))
}

fn timed_out() -> CallError {
    CallError::new(Code::Timeout, "request timed out")
}

fn net_error(e: reqwest::Error) -> CallError {
    if e.is_timeout() {
        CallError::new(Code::Timeout, "request timed out")
    } else {
        CallError::new(Code::NetError, e.without_url().to_string())
    }
}

/// True when the URL's host is, or resolves to, a loopback/private/link-local address. The
/// HTTP client resolves the name again to connect; `PublicOnly` keeps that second answer honest.
async fn resolves_private(url: &Url) -> CallResult<bool> {
    let port = url.port_or_known_default().unwrap_or(80);
    match url.host() {
        Some(Host::Ipv4(ip)) => Ok(is_private(IpAddr::V4(ip))),
        Some(Host::Ipv6(ip)) => Ok(is_private(IpAddr::V6(ip))),
        Some(Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            if d == "localhost" || d.ends_with(".localhost") {
                return Ok(true);
            }
            let addrs = tokio::time::timeout(DNS_TIMEOUT, tokio::net::lookup_host(format!("{d}:{port}")))
                .await
                .map_err(|_| CallError::new(Code::Timeout, format!("{d} did not resolve in time")))?
                .map_err(|e| CallError::new(Code::NetError, format!("cannot resolve {d}: {e}")))?;
            Ok(addrs.into_iter().any(|a| is_private(a.ip())))
        }
        None => Err(CallError::bad_args("URL has no host")),
    }
}

/// Anything that is not a plain public unicast address: private, loopback, link-local,
/// reserved and multicast ranges, also when an IPv6 address carries an IPv4 one inside.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_multicast()
                || o[0] == 0 // "this network" 0/8
                || o[0] >= 240 // reserved 240/4
                || (o[0] == 100 && (64..128).contains(&o[1])) // CGNAT 100.64/10
                || (o[0] == 198 && (o[1] & 0xfe) == 18) // benchmarking 198.18/15
                || (o[0] == 192 && o[1] == 0 && o[2] == 0) // IETF 192.0.0/24
                || (o[0] == 192 && o[1] == 0 && o[2] == 2) // documentation 192.0.2/24
                || (o[0] == 198 && o[1] == 51 && o[2] == 100) // documentation 198.51.100/24
                || (o[0] == 203 && o[1] == 0 && o[2] == 113) // documentation 203.0.113/24
                || (o[0] == 192 && o[1] == 88 && o[2] == 99) // 6to4 relay anycast 192.88.99/24 (deprecated)
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            let embedded = |hi: u16, lo: u16| is_private(IpAddr::V4(Ipv4Addr::from(((hi as u32) << 16) | lo as u32)));
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_private(IpAddr::V4(v4));
            }
            // IPv4-compatible ::a.b.c.d (deprecated, still routed by some stacks).
            if s[..6] == [0; 6] && !v6.is_loopback() && !v6.is_unspecified() {
                return embedded(s[6], s[7]);
            }
            // IPv4-translated ::ffff:0:a.b.c.d (SIIT) leads to the IPv4 address inside too.
            if s[..6] == [0, 0, 0, 0, 0xffff, 0] {
                return embedded(s[6], s[7]);
            }
            // NAT64 64:ff9b::/96 and 6to4 2002::/16 lead to the IPv4 address inside.
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return embedded(s[6], s[7]);
            }
            if s[0] == 0x2002 {
                return embedded(s[1], s[2]);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // unique local fc00::/7
                || (s[0] & 0xffc0) == 0xfe80 // link-local fe80::/10
                || (s[0] & 0xffc0) == 0xfec0 // site-local fec0::/10 (deprecated)
                // NAT64 local-use 64:ff9b:1::/48: a translator of the local network, which can
                // put any IPv4 address inside, private ones too.
                || (s[0] == 0x64 && s[1] == 0xff9b && s[2] == 1)
                // Teredo 2001::/32: a tunnel whose far end is an IPv4 address, obscured inside.
                || (s[0] == 0x2001 && s[1] == 0)
                || (s[0] == 0x2001 && s[1] == 2 && s[2] == 0) // benchmarking 2001:2::/48
                || (s[0] == 0x2001 && matches!(s[1] & 0xfff0, 0x10 | 0x20)) // ORCHID 2001:10::/28, 2001:20::/28
                || (s[0] == 0x2001 && s[1] == 0xdb8) // documentation 2001:db8::/32
                || (s[0] == 0x3fff && s[1] < 0x1000) // documentation 3fff::/20
                || s[..4] == [0x100, 0, 0, 0] // discard-only 100::/64
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_charsets() {
        let decode = |body: &[u8], content_type: Option<&str>| decode_body(body.to_vec(), content_type);
        // UTF-8 stays, even labelled Latin-1.
        assert_eq!(decode("Hà Nội".as_bytes(), Some("text/xml; charset=ISO-8859-1")), "Hà Nội");
        // Latin-1 by its header, by its XML prolog, and with no label at all.
        assert_eq!(decode(b"caf\xE9 \x93ok\x94", Some("application/rss+xml; charset=\"iso-8859-1\"")), "café “ok”");
        assert_eq!(decode(b"<?xml version=\"1.0\" encoding=\"windows-1252\"?><t>\x80 5</t>", None), "<?xml version=\"1.0\" encoding=\"windows-1252\"?><t>€ 5</t>");
        assert_eq!(decode(b"na\xEFve", None), "naïve");
        // A byte-order mark.
        assert_eq!(decode(b"\xEF\xBB\xBFok", None), "ok");
        assert_eq!(decode(b"\xFF\xFEo\0k\0", None), "ok");
        // A charset without tables here: lossy UTF-8, as before.
        assert_eq!(decode(b"\x82\xA0", Some("text/html; charset=Shift_JIS")), "\u{FFFD}\u{FFFD}");
    }

    #[test]
    fn private_ranges() {
        for ip in [
            "10.0.0.42", "192.168.1.1", "127.0.0.1", "169.254.1.1", "100.64.0.1", "0.1.2.3", "224.0.0.251", "240.0.0.1",
            "198.18.0.1", "198.19.255.1", "192.0.0.8", "::1", "fd00::1", "fe80::1", "fec0::1", "ff02::1", "::ffff:10.0.0.1",
            "::127.0.0.1", "64:ff9b::10.0.0.1", "64:ff9b::7f00:1", "2002:c0a8:0101::1",
            // NAT64 local-use, Teredo, IPv4-translated, documentation, ORCHID, benchmarking, discard.
            "64:ff9b:1::8.8.8.8", "64:ff9b:1:abcd::a00:1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::ffff:0:10.0.0.1",
            "2001:db8::1", "3fff:fff::1", "2001:10::1", "2001:2f::1", "2001:2::1", "100::1", "192.0.2.1", "198.51.100.7", "203.0.113.9",
        ] {
            assert!(is_private(ip.parse().unwrap()), "{ip} should be private");
        }
        for ip in [
            "8.8.8.8", "1.1.1.1", "198.20.0.1", "2606:4700::1111", "64:ff9b::8.8.8.8", "2002:0808:0808::1", "2001:4860:4860::8888",
            "64:ff9b:2::1", "3fff:1000::1", "::ffff:0:8.8.8.8",
        ] {
            assert!(!is_private(ip.parse().unwrap()), "{ip} should be public");
        }
    }

    #[test]
    fn public_only_resolver_drops_private_addresses() {
        use std::str::FromStr;
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let err = rt.block_on(PublicOnly.resolve(Name::from_str("localhost").unwrap())).err().unwrap();
        assert!(err.to_string().contains("private"));
    }

    #[test]
    #[ignore = "needs the network"]
    fn fetches_public_hosts_through_the_public_resolver() {
        let net = Net::new();
        let args = FetchArgs { url: "https://example.com".into(), method: None, headers: HashMap::new(), body: None, cache_ttl: Some("0".into()), redirect: None, fresh: false, auth: None, timeout: None };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let resp = rt.block_on(net.fetch(args, |_, private| if private { Err(CallError::bad_args("lan")) } else { Ok(()) })).unwrap();
        assert_eq!(resp.status, 200);
    }

    #[test]
    #[ignore = "needs the network"]
    fn returns_redirects_as_they_are_when_asked() {
        let net = Net::new();
        let args = FetchArgs {
            url: "http://github.com".into(),
            method: Some("HEAD".into()),
            headers: HashMap::new(),
            body: None,
            cache_ttl: Some("0".into()),
            redirect: Some("manual".into()),
            fresh: false,
            auth: None,
            timeout: None,
        };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let hosts = std::sync::Mutex::new(Vec::new());
        let resp = rt
            .block_on(net.fetch(args, |u, _| {
                hosts.lock().unwrap().push(u.host_str().unwrap_or_default().to_string());
                Ok(())
            }))
            .unwrap();
        assert_eq!(resp.status, 301);
        assert_eq!(*hosts.lock().unwrap(), ["github.com"]);
    }

    fn response(text: &str) -> FetchResponse {
        FetchResponse { status: 200, url: "https://example.com".into(), headers: HashMap::new(), text: text.into(), elapsed_ms: 0, cached: false }
    }

    #[test]
    fn sweeps_expired_responses_on_its_interval() {
        let mut cache = Cache::new();
        let fill = |cache: &mut Cache, key: &str, ttl: Duration| {
            *cache.slot(key, Duration::MAX).try_lock().unwrap() = Some(Entry { at: Instant::now(), ttl, hops: Vec::new(), resp: response(key) });
        };
        fill(&mut cache, "old 1", Duration::from_millis(1));
        fill(&mut cache, "old 2", Duration::from_millis(1));
        fill(&mut cache, "kept", Duration::from_secs(600));
        std::thread::sleep(Duration::from_millis(5));
        // Not due yet, and few slots: nothing goes (the new slot joins them).
        cache.slot("new", Duration::MAX);
        assert_eq!(cache.slots.len(), 4);
        // A slot a request holds stays even when expired and empty.
        let held = cache.slot("held", Duration::MAX);
        let _ = cache.slot("x", Duration::ZERO);
        let mut left: Vec<_> = cache.slots.keys().cloned().collect();
        left.sort();
        assert_eq!(left, ["held", "kept", "x"]);
        drop(held);
        // Swept just now: the next one waits for the interval.
        let _ = cache.slot("y", Duration::from_secs(60));
        assert_eq!(cache.slots.len(), 4);
    }

    #[test]
    fn the_oldest_responses_go_when_the_cache_is_over_its_budget() {
        let mut cache = Cache::new();
        let hour = Duration::from_secs(3600);
        for key in ["a", "b", "c", "d"] {
            *cache.slot(key, Duration::MAX).try_lock().unwrap() = Some(Entry { at: Instant::now(), ttl: hour, hops: Vec::new(), resp: response(&key.repeat(100)) });
            std::thread::sleep(Duration::from_millis(2));
        }
        // 400 bytes kept, 250 allowed: the two oldest go, whatever their ttl.
        cache.sweep(MAX_SLOTS, 250);
        let mut left: Vec<_> = cache.slots.keys().cloned().collect();
        left.sort();
        assert_eq!(left, ["c", "d"]);
        // Too many slots: the oldest again, down to the count.
        cache.sweep(1, usize::MAX);
        assert_eq!(cache.slots.keys().collect::<Vec<_>>(), ["d"]);
        // What was stored since the last sweep brings the next one forward.
        cache.grew(MAX_CACHE_BYTES / 4);
        *cache.slots["d"].try_lock().unwrap() = None;
        cache.slot("e", Duration::MAX);
        assert_eq!(cache.slots.keys().collect::<Vec<_>>(), ["e"]);
        assert_eq!(cache.grown, 0);
    }

    #[test]
    fn a_response_as_a_value_is_what_serialize_writes() {
        let mut r = response("body");
        r.headers.insert("etag".into(), "x".into());
        r.elapsed_ms = 12;
        r.cached = true;
        assert_eq!(r.clone().into_value(), serde_json::to_value(&r).unwrap());
    }

    #[test]
    fn basic_auth_encodes_user_and_password() {
        // RFC 7617 §2's example.
        assert_eq!(basic_auth("Aladdin", "open sesame"), "Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==");
        assert_eq!(basic_auth("ana@example.com", "tök:en"), "Basic YW5hQGV4YW1wbGUuY29tOnTDtms6ZW4=");
    }

    #[test]
    fn refuses_connection_headers() {
        let net = Net::new();
        let args = |k: &str| FetchArgs {
            url: "https://example.com".into(),
            method: None,
            headers: HashMap::from([(k.to_string(), "x".to_string())]),
            body: None,
            cache_ttl: Some("0".into()),
            redirect: None,
            fresh: false,
            auth: None,
            timeout: None,
        };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let err = rt.block_on(net.fetch(args("Host"), |_, _| Ok(()))).unwrap_err();
        assert!(err.message.contains("Host"));
    }

    fn get(url: &str) -> FetchArgs {
        FetchArgs { url: url.into(), method: None, headers: HashMap::new(), body: None, cache_ttl: Some("0".into()), redirect: None, fresh: false, auth: None, timeout: None }
    }

    #[test]
    fn a_name_the_plugin_may_not_reach_is_never_looked_up() {
        // `.invalid` never resolves: had it been looked up first, this would fail with NET_ERROR
        // ("cannot resolve"), after the resolver had sent the name on.
        let net = Net::new();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let asked = std::sync::Mutex::new(Vec::new());
        let err = rt
            .block_on(net.fetch(get("https://c2VjcmV0.leak.invalid/x"), |u, private| {
                asked.lock().unwrap().push((u.host_str().unwrap_or_default().to_string(), private));
                Err(CallError::new(Code::NetBlocked, "not in the allowlist"))
            }))
            .unwrap_err();
        assert_eq!(err.code, "NET_BLOCKED");
        assert_eq!(*asked.lock().unwrap(), [("c2vjcmv0.leak.invalid".to_string(), false)]);
        // A private address is checked again, as such, once the name resolved.
        let asked = std::sync::Mutex::new(Vec::new());
        let err = rt
            .block_on(net.fetch(get("http://127.0.0.1:9/"), |_, private| {
                asked.lock().unwrap().push(private);
                if private { Err(CallError::new(Code::NetBlocked, "no net.lan")) } else { Ok(()) }
            }))
            .unwrap_err();
        assert_eq!((err.code.as_str(), asked.into_inner().unwrap()), ("NET_BLOCKED", vec![false, true]));
    }

    /// A server on 127.0.0.1 that answers `/a` with `status` and a Location on `localhost` (another
    /// host to the allowlist, the same machine), anything else with 200; it notes each request.
    async fn redirecting_server(status: u16) -> (u16, Arc<Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let mut buf = vec![0u8; 16 * 1024];
                let mut len = 0;
                // Headers, then the body Content-Length names.
                loop {
                    let n = sock.read(&mut buf[len..]).await.unwrap_or(0);
                    len += n;
                    let text = String::from_utf8_lossy(&buf[..len]).to_string();
                    let done = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                        let want = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        body.len() >= want
                    });
                    if n == 0 || done {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&buf[..len]).to_string();
                let first = text.lines().next().unwrap_or_default().to_string();
                log.lock().unwrap().push(format!("{first} {}", text.split_once("\r\n\r\n").map_or("", |(_, b)| b)));
                let reply = if first.contains(" /a ") {
                    format!("HTTP/1.1 {status} Moved\r\nLocation: http://localhost:{port}/b\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".to_string()
                };
                let _ = sock.write_all(reply.as_bytes()).await;
            }
        });
        (port, seen)
    }

    #[test]
    fn a_post_body_does_not_follow_a_307_to_another_host() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let net = Net::new();
        let post = |port: u16| FetchArgs { method: Some("POST".into()), body: Some("token=s3cret".into()), ..get(&format!("http://127.0.0.1:{port}/a")) };
        for status in [307, 308] {
            let (port, seen) = rt.block_on(redirecting_server(status));
            let err = rt.block_on(net.fetch(post(port), |_, _| Ok(()))).unwrap_err();
            assert!(err.message.contains("another host"), "{}", err.message);
            assert_eq!(seen.lock().unwrap().len(), 1, "the body went on: {:?}", seen.lock().unwrap());
        }
        // A 302 turns the POST into a GET without its body, and is followed as before.
        let (port, seen) = rt.block_on(redirecting_server(302));
        let resp = rt.block_on(net.fetch(post(port), |_, _| Ok(()))).unwrap();
        assert_eq!((resp.status, resp.text.as_str()), (200, "ok"));
        let seen = seen.lock().unwrap();
        assert!(seen[0].starts_with("POST /a ") && seen[0].ends_with("token=s3cret"), "{seen:?}");
        assert!(seen[1].starts_with("GET /b ") && !seen[1].contains("s3cret"), "{seen:?}");
    }

    #[test]
    fn a_request_waits_for_the_same_one_only_until_its_own_timeout() {
        let net = Net::new();
        let args = FetchArgs { cache_ttl: None, timeout: Some("1s".into()), ..get("http://127.0.0.1:9/") };
        // Another page's request with the same key holds the slot.
        let slot = net.slot(&cache_key(&Method::GET, &args));
        let _held = slot.try_lock().unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let start = Instant::now();
        let err = rt.block_on(net.fetch(args, |_, _| Ok(()))).unwrap_err();
        assert_eq!(err.code, "TIMEOUT");
        assert!(start.elapsed() < Duration::from_secs(5), "{:?}", start.elapsed());
        // A request with another timeout has a slot of its own.
        let short = FetchArgs { timeout: Some("1s".into()), ..get("https://example.com/") };
        let long = FetchArgs { timeout: Some("90s".into()), ..get("https://example.com/") };
        assert_ne!(cache_key(&Method::GET, &short), cache_key(&Method::GET, &long));
    }
}
