//! Share by link (docs/lan-drop.md §5.3): files for someone with nothing installed. The user picks
//! them; Glyx opens a plain HTTP port of its own on this computer's LAN address and shows a link
//! and a QR code; a browser on the same network opens a small page and downloads.
//!
//! - **Plain HTTP**: a browser refuses a self-signed certificate. So a 6-digit PIN guards it (in
//!   the QR's link, typed otherwise); 10 wrong ones end the share.
//! - **Only those files, only for a while**: 15 minutes, or until *Stop sharing*; then the port
//!   closes. Only devices of this LAN are answered (as the node, `near`).
//! - The page is the host's own, no script: a form for the PIN, then a list of links. Names are
//!   escaped; a file goes as an attachment, never shown in the page.
//!
//! LocalSend's own download (`prepare-download`, `download`) answers too, so its app can fetch.

use std::collections::BTreeMap;
use std::convert::Infallible;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::{combinators::BoxBody, BodyExt as _, Full};
use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

use super::node::FileBody;
use super::proto::{self, FileMeta};
use super::store;

/// The port tried first; another free one when it is taken.
pub const PORT: u16 = 53318;
pub const FOR_MS: u64 = 15 * 60 * 1000;
const MAX_WRONG: u32 = 10;
pub const PREPARE_DOWNLOAD: &str = "/api/localsend/v2/prepare-download";
pub const DOWNLOAD: &str = "/api/localsend/v2/download";

type Body = BoxBody<Bytes, io::Error>;
type Resp = Response<Body>;

pub type Near = Arc<dyn Fn(IpAddr) -> bool + Send + Sync>;

#[derive(Debug, Clone)]
pub struct SharedFile {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub path: PathBuf,
    pub downloads: u32,
}

#[derive(Debug)]
struct St {
    files: Vec<SharedFile>,
    wrong: u32,
    /// Ended: by time, Stop, or too many wrong PINs ("time", "stopped", "pin").
    ended: Option<&'static str>,
}

pub struct Share {
    pub pin: String,
    /// What a browser opens; with `?pin=` in the QR's.
    pub url: String,
    pub until: u64,
    /// The download's session, given with the list once the PIN is right.
    session: String,
    st: Mutex<St>,
    task: Mutex<Option<JoinHandle<()>>>,
    /// The connections being served, each a task of its own: Stop ends them too.
    conns: Mutex<Vec<tokio::task::AbortHandle>>,
    /// A device of this LAN (node.rs `near`).
    near: Near,
    name: String,
}

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

fn pin() -> String {
    let mut b = [0u8; 4];
    getrandom::fill(&mut b).expect("random");
    format!("{:06}", u32::from_le_bytes(b) % 1_000_000)
}

fn full(b: impl Into<Bytes>) -> Body {
    Full::new(b.into()).map_err(|e| match e {}).boxed()
}

fn page(status: StatusCode, title: &str, body: &str) -> Resp {
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <meta name=\"referrer\" content=\"no-referrer\"><title>{t}</title><style>{CSS}</style></head><body><main><h1>{t}</h1>{body}</main></body></html>",
        t = esc(title)
    );
    let mut r = Response::new(full(html));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert(hyper::header::CONTENT_TYPE, hyper::header::HeaderValue::from_static("text/html; charset=utf-8"));
    // No script, no frame, nothing from elsewhere.
    h.insert(hyper::header::CONTENT_SECURITY_POLICY, hyper::header::HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"));
    h.insert(hyper::header::CACHE_CONTROL, hyper::header::HeaderValue::from_static("no-store"));
    r
}

const CSS: &str = "body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f4f5f8;color:#1b1d23}main{max-width:520px;margin:0 auto;padding:28px 18px}\
h1{font-size:22px;margin:0 0 4px}p{color:#555}form{display:flex;gap:8px;margin-top:16px}input{flex:1;font:inherit;font-size:22px;letter-spacing:.2em;padding:10px 12px;border:1px solid #c9ccd6;border-radius:10px}\
button,a.btn{font:inherit;font-weight:600;padding:10px 16px;border:0;border-radius:10px;background:#3b6cf6;color:#fff;text-decoration:none;white-space:nowrap}\
ul{list-style:none;padding:0;margin:18px 0 0}li{display:flex;align-items:center;gap:12px;padding:12px 14px;margin-bottom:8px;background:#fff;border-radius:12px;box-shadow:0 1px 2px #0001}\
li span{flex:1;min-width:0;overflow-wrap:anywhere}small{color:#777;display:block}.bad{color:#c62828}@media (prefers-color-scheme:dark){body{background:#15171c;color:#e8eaf0}li{background:#20232b}input{background:#20232b;color:#e8eaf0;border-color:#3a3e4a}p,small{color:#9aa0ad}}";

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn json_resp(status: StatusCode, v: Value) -> Resp {
    let mut r = Response::new(full(serde_json::to_vec(&v).unwrap_or_default()));
    *r.status_mut() = status;
    r.headers_mut().insert(hyper::header::CONTENT_TYPE, hyper::header::HeaderValue::from_static("application/json"));
    r
}

fn human(b: u64) -> String {
    super::human(b)
}

impl Share {
    /// Opens the port on `bind` and shares `paths` (files only). Fails when none is a file or no
    /// port opens.
    pub async fn start(bind: IpAddr, port: u16, name: &str, paths: Vec<PathBuf>, near: Near) -> Result<Arc<Share>, String> {
        let mut files = Vec::new();
        for (n, p) in paths.into_iter().enumerate() {
            let Ok(m) = std::fs::metadata(&p) else { continue };
            if !m.is_file() {
                continue;
            }
            let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
            files.push(SharedFile { id: format!("f{n}"), name, size: m.len(), path: p, downloads: 0 });
        }
        if files.is_empty() {
            return Err("no file to share".into());
        }
        let listener = match TcpListener::bind((bind, port)).await {
            Ok(l) => l,
            Err(_) if port != 0 => TcpListener::bind((bind, 0)).await.map_err(|e| e.to_string())?,
            Err(e) => return Err(e.to_string()),
        };
        let at = listener.local_addr().map_err(|e| e.to_string())?;
        let share = Arc::new(Share {
            pin: pin(),
            url: format!("http://{}:{}/", at.ip(), at.port()),
            until: now_ms() + FOR_MS,
            session: proto::random_hex(16),
            st: Mutex::new(St { files, wrong: 0, ended: None }),
            task: Mutex::new(None),
            conns: Mutex::default(),
            near,
            name: name.to_string(),
        });
        let s = share.clone();
        let task = tokio::spawn(async move {
            let until = Duration::from_millis(FOR_MS);
            let serve = s.clone().serve(listener);
            if tokio::time::timeout(until, serve).await.is_err() {
                s.st.lock().unwrap().ended.get_or_insert("time");
            }
        });
        *share.task.lock().unwrap() = Some(task);
        Ok(share)
    }

    /// The QR's link: the page with the PIN in it.
    pub fn link(&self) -> String {
        format!("{}?pin={}", self.url, self.pin)
    }

    /// Ends the share: no new connection, and the ones being served are cut. Only the accepting
    /// was stopped before, so a file being downloaded went on to its end after Stop sharing (the
    /// wrong file, the wrong device, noticed at 5 %), the page saying the share had stopped.
    pub fn stop(&self, why: &'static str) {
        self.st.lock().unwrap().ended.get_or_insert(why);
        if let Some(t) = self.task.lock().unwrap().take() {
            t.abort();
        }
        for c in self.conns.lock().unwrap().drain(..) {
            c.abort();
        }
    }

    pub fn ended(&self) -> Option<&'static str> {
        let mut st = self.st.lock().unwrap();
        if st.ended.is_none() && now_ms() >= self.until {
            st.ended = Some("time");
        }
        st.ended
    }

    pub fn files(&self) -> Vec<SharedFile> {
        self.st.lock().unwrap().files.clone()
    }

    async fn serve(self: Arc<Self>, listener: TcpListener) {
        loop {
            let Ok((tcp, addr)) = listener.accept().await else { continue };
            if !(self.near)(addr.ip()) {
                continue;
            }
            // Ended: this one is told so (410), and the port closes.
            let done = self.ended().is_some();
            let me = self.clone();
            let conn = tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |req| {
                    let me = me.clone();
                    async move { Ok::<_, Infallible>(me.route(req, addr).await) }
                });
                let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(15)).serve_connection(TokioIo::new(tcp), svc).await;
            });
            let mut conns = self.conns.lock().unwrap();
            conns.retain(|c| !c.is_finished());
            conns.push(conn.abort_handle());
            drop(conns);
            if done {
                return;
            }
        }
    }

    /// Whether `pin` is right; a wrong one counts, and the tenth ends the share.
    fn check_pin(&self, pin: Option<&String>) -> Result<(), Box<Resp>> {
        let Some(p) = pin else { return Err(Box::new(self.pin_page(false))) };
        if *p == self.pin {
            return Ok(());
        }
        let mut st = self.st.lock().unwrap();
        st.wrong += 1;
        if st.wrong >= MAX_WRONG {
            st.ended.get_or_insert("pin");
            return Err(Box::new(page(StatusCode::FORBIDDEN, "Share ended", "<p>Too many wrong PINs. Ask for a new link.</p>")));
        }
        drop(st);
        Err(Box::new(self.pin_page(true)))
    }

    fn pin_page(&self, wrong: bool) -> Resp {
        let note = if wrong { "<p class=\"bad\">That PIN is not right.</p>" } else { "" };
        let body = format!(
            "<p>{} shares files with you. Type the 6-digit PIN shown on its screen.</p>{note}<form method=\"get\" action=\"/\"><input name=\"pin\" inputmode=\"numeric\" autocomplete=\"one-time-code\" maxlength=\"6\" pattern=\"[0-9]{{6}}\" required autofocus><button>Open</button></form>",
            esc(&self.name)
        );
        page(if wrong { StatusCode::FORBIDDEN } else { StatusCode::OK }, "Files from Glyx", &body)
    }

    async fn route(&self, req: Request<Incoming>, _addr: SocketAddr) -> Resp {
        if self.ended().is_some() {
            return page(StatusCode::GONE, "Share ended", "<p>This link no longer works. Ask for a new one.</p>");
        }
        let q = proto::query(req.uri().query());
        match (req.method().clone(), req.uri().path()) {
            (Method::GET, "/") => match self.check_pin(q.get("pin")) {
                Err(r) => *r,
                Ok(()) => self.list_page(),
            },
            (Method::POST, PREPARE_DOWNLOAD) => match self.check_pin(q.get("pin")) {
                Err(_) => json_resp(StatusCode::UNAUTHORIZED, json!({ "message": "PIN required" })),
                Ok(()) => {
                    let files: BTreeMap<String, FileMeta> = self
                        .files()
                        .into_iter()
                        .map(|f| (f.id.clone(), FileMeta { id: f.id, file_type: store::mime_of(&f.name).into(), file_name: f.name, size: f.size, sha256: None, preview: None, metadata: None }))
                        .collect();
                    let info = json!({ "alias": self.name, "version": proto::VERSION, "deviceModel": proto::GLYX_MODEL, "deviceType": "desktop", "fingerprint": self.session, "download": true });
                    json_resp(StatusCode::OK, json!({ "info": info, "sessionId": self.session, "files": files }))
                }
            },
            (Method::GET, DOWNLOAD) => self.download(&q).await,
            (Method::GET, "/favicon.ico") => {
                let mut r = Response::new(full(Bytes::new()));
                *r.status_mut() = StatusCode::NO_CONTENT;
                r
            }
            _ => page(StatusCode::NOT_FOUND, "Not here", "<p>Nothing at this address.</p>"),
        }
    }

    fn list_page(&self) -> Resp {
        let items: String = self
            .files()
            .iter()
            .map(|f| {
                format!(
                    "<li><span>{}<small>{}</small></span><a class=\"btn\" href=\"{DOWNLOAD}?sessionId={}&amp;fileId={}\" download>Download</a></li>",
                    esc(&f.name),
                    human(f.size),
                    enc(&self.session),
                    enc(&f.id)
                )
            })
            .collect();
        let body = format!("<p>From {}. The link works for a few minutes only.</p><ul>{items}</ul>", esc(&self.name));
        page(StatusCode::OK, "Files from Glyx", &body)
    }

    async fn download(&self, q: &BTreeMap<String, String>) -> Resp {
        if q.get("sessionId") != Some(&self.session) {
            return page(StatusCode::FORBIDDEN, "Not allowed", "<p>Open the link again.</p>");
        }
        let id = q.get("fileId").cloned().unwrap_or_default();
        let Some(f) = self.files().into_iter().find(|f| f.id == id) else { return page(StatusCode::NOT_FOUND, "Not here", "<p>No such file.</p>") };
        let Ok(file) = tokio::fs::File::open(&f.path).await else { return page(StatusCode::GONE, "Gone", "<p>That file is not there any more.</p>") };
        // The size now, not when it was shared: a file that changed goes as it is.
        let size = file.metadata().await.map(|m| m.len()).unwrap_or(f.size);
        if let Some(x) = self.st.lock().unwrap().files.iter_mut().find(|x| x.id == id) {
            x.downloads += 1;
        }
        let mut r = Response::new(FileBody::whole(file, size).boxed());
        let h = r.headers_mut();
        h.insert(hyper::header::CONTENT_TYPE, hyper::header::HeaderValue::from_static(store::mime_of(&f.name)));
        h.insert(hyper::header::CONTENT_LENGTH, size.into());
        let ascii: String = f.name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' { c } else { '_' }).collect();
        let cd = format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{}", enc(&f.name).replace('+', "%20"));
        if let Ok(v) = hyper::header::HeaderValue::from_str(&cd) {
            h.insert(hyper::header::CONTENT_DISPOSITION, v);
        }
        h.insert(hyper::header::X_CONTENT_TYPE_OPTIONS, hyper::header::HeaderValue::from_static("nosniff"));
        r
    }

    /// What the page shows: never the paths. `{ url, link, pin, until, files, ended }`.
    pub fn json(&self) -> Value {
        json!({
            "url": self.url,
            "link": self.link(),
            "pin": self.pin,
            "until": self.until,
            "ended": self.ended(),
            "files": self.files().iter().map(|f| json!({ "name": f.name, "size": f.size, "downloads": f.downloads })).collect::<Vec<_>>(),
        })
    }
}

/// How many times each file went, by id (tests).
#[cfg(test)]
pub fn downloads(s: &Share) -> std::collections::HashMap<String, u32> {
    s.files().into_iter().map(|f| (f.id, f.downloads)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    async fn get(url: &str) -> (u16, String, Vec<u8>) {
        let u: hyper::Uri = url.parse().unwrap();
        let tcp = tokio::net::TcpStream::connect((u.host().unwrap(), u.port_u16().unwrap())).await.unwrap();
        let (mut tx, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp)).await.unwrap();
        tokio::spawn(conn);
        let req = Request::get(u.path_and_query().unwrap().as_str()).header(hyper::header::HOST, "x").body(Full::new(Bytes::new())).unwrap();
        let res = tx.send_request(req).await.unwrap();
        let status = res.status().as_u16();
        let cd = res.headers().get(hyper::header::CONTENT_DISPOSITION).map(|v| v.to_str().unwrap_or("").to_string()).unwrap_or_default();
        let body = res.into_body().collect().await.unwrap().to_bytes().to_vec();
        (status, cd, body)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_browser_with_the_pin_downloads_only_what_was_shared() {
        let d = std::env::temp_dir().join(format!("glyx-share-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let a = d.join("báo cáo & 'x'.txt");
        std::fs::write(&a, b"hello there").unwrap();
        std::fs::write(d.join("secret.txt"), b"not shared").unwrap();
        let s = Share::start(IpAddr::V4(Ipv4Addr::LOCALHOST), 0, "DEV-PC", vec![a], Arc::new(|_| true)).await.unwrap();
        assert_eq!(s.pin.len(), 6);
        // No PIN: the form, and nothing listed.
        let (st, _, body) = get(&s.url).await;
        let body = String::from_utf8(body).unwrap();
        assert_eq!(st, 200);
        assert!(body.contains("name=\"pin\"") && !body.contains("báo"), "{body}");
        // A wrong one: refused, and counted.
        assert_eq!(get(&format!("{}?pin=000000", s.url)).await.0, if s.pin == "000000" { 200 } else { 403 });
        // The right one: the list, the name escaped.
        let (st, _, body) = get(&s.link()).await;
        let body = String::from_utf8(body).unwrap();
        assert_eq!(st, 200);
        assert!(body.contains("báo cáo &amp; &#39;x&#39;.txt"), "{body}");
        let href = body.split("href=\"").nth(1).unwrap().split('"').next().unwrap().replace("&amp;", "&");
        let (st, cd, bytes) = get(&format!("{}{}", s.url.trim_end_matches('/'), href)).await;
        assert_eq!((st, bytes.as_slice()), (200, &b"hello there"[..]));
        assert!(cd.starts_with("attachment;") && cd.contains("filename*=UTF-8''b%C3%A1o"), "{cd}");
        assert_eq!(downloads(&s)["f0"], 1);
        // Another session or file id: nothing.
        assert_eq!(get(&format!("{}{DOWNLOAD}?sessionId=nope&fileId=f0", s.url.trim_end_matches('/'))).await.0, 403);
        assert_eq!(get(&format!("{}{DOWNLOAD}?sessionId={}&fileId=f9", s.url.trim_end_matches('/'), s.session)).await.0, 404);
        // Stopped: the port is gone.
        s.stop("stopped");
        tokio::time::sleep(Duration::from_millis(100)).await;
        let port: u16 = s.url.rsplit(':').next().unwrap().trim_end_matches('/').parse().unwrap();
        assert!(tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.is_err());
        assert_eq!(s.ended(), Some("stopped"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stopping_cuts_a_download_under_way() {
        use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
        let d = std::env::temp_dir().join(format!("glyx-share-stop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let a = d.join("big.bin");
        const SIZE: usize = 64 * 1024 * 1024;
        std::fs::File::create(&a).unwrap().set_len(SIZE as u64).unwrap();
        let s = Share::start(IpAddr::V4(Ipv4Addr::LOCALHOST), 0, "PC", vec![a], Arc::new(|_| true)).await.unwrap();
        let u: hyper::Uri = s.url.parse().unwrap();
        let mut tcp = tokio::net::TcpStream::connect((u.host().unwrap(), u.port_u16().unwrap())).await.unwrap();
        tcp.write_all(format!("GET {DOWNLOAD}?sessionId={}&fileId=f0 HTTP/1.1\r\nHost: x\r\n\r\n", s.session).as_bytes()).await.unwrap();
        // The first bytes came: it is under way, and the rest waits on this side reading.
        let mut buf = vec![0u8; 64 * 1024];
        let mut got = tcp.read(&mut buf).await.unwrap();
        assert!(got > 0 && buf.starts_with(b"HTTP/1.1 200"), "{}", String::from_utf8_lossy(&buf[..got.min(40)]));
        s.stop("stopped");
        // What was already on its way is read, then the connection ends, far short of the file.
        loop {
            match tokio::time::timeout(Duration::from_secs(10), tcp.read(&mut buf)).await.expect("the connection ended") {
                Ok(0) | Err(_) => break,
                Ok(n) => got += n,
            }
        }
        assert!(got < SIZE / 2, "{got} bytes came after Stop");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ten_wrong_pins_end_the_share() {
        let d = std::env::temp_dir().join(format!("glyx-share-pin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let a = d.join("a.txt");
        std::fs::write(&a, b"x").unwrap();
        let s = Share::start(IpAddr::V4(Ipv4Addr::LOCALHOST), 0, "PC", vec![a], Arc::new(|_| true)).await.unwrap();
        let wrong = if s.pin == "111111" { "222222" } else { "111111" };
        for _ in 0..MAX_WRONG {
            get(&format!("{}?pin={wrong}", s.url)).await;
        }
        assert_eq!(s.ended(), Some("pin"));
        assert_eq!(get(&s.link()).await.0, 410, "not even the right PIN now");
        s.stop("stopped");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_device_off_this_lan_is_not_answered() {
        let d = std::env::temp_dir().join(format!("glyx-share-far-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let a = d.join("a.txt");
        std::fs::write(&a, b"x").unwrap();
        let s = Share::start(IpAddr::V4(Ipv4Addr::LOCALHOST), 0, "PC", vec![a], Arc::new(|_| false)).await.unwrap();
        let u: hyper::Uri = s.url.parse().unwrap();
        let mut tcp = tokio::net::TcpStream::connect((u.host().unwrap(), u.port_u16().unwrap())).await.unwrap();
        use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
        let _ = tcp.write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").await;
        let mut buf = [0u8; 16];
        let n = tokio::time::timeout(Duration::from_secs(2), tcp.read(&mut buf)).await.map(|r| r.unwrap_or(0)).unwrap_or(0);
        assert_eq!(n, 0, "closed without an answer");
        s.stop("stopped");
        let _ = std::fs::remove_dir_all(&d);
    }
}
