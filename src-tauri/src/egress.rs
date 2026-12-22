//! The WebView's way out to the network (docs/DESIGN.md §12, "resource hint").
//!
//! A page's CSP governs the requests it makes, not every connection the browser opens for it:
//! `<link rel="preconnect">` opens one to any host, and `<link rel="prerender">` has the browser
//! send a whole request there, from a hidden page of its own. So the WebView is given a proxy on
//! this computer (`--proxy-server`, in `browser_args`), run here, and that proxy opens a
//! connection only to a host a request was just made to. WebView2 tells of every request a page
//! of ours makes (`watch`, WebResourceRequested), after the page's CSP let it through; a
//! connection nothing asked for that way is refused before the host's name is looked up, so
//! nothing of it leaves this computer. With a proxy the WebView looks no name up itself either.
//!
//! WebView2 does not tell of the request a prerender makes, so the proxy alone would let one
//! through to a host a page did ask for in the last minutes. The browser is told not to
//! prerender at all (`--enable-features=NoStatePrefetchHoldback`, tauri.conf.json).
//! tools/smoke/egress.mjs tries both in the app.
//!
//! The proxy tunnels (CONNECT) and reads nothing of what goes through: TLS is between the WebView
//! and the site, as before. It serves the WebView only; the host's own requests (`svc/net.rs`,
//! the updater, sync) never come here.
//!
//! The WebView no longer reads Windows' proxy settings (it is told of this proxy alone), so this
//! proxy reads them (`upstream.rs`) and opens a tunnel it let through by way of the proxy they
//! name, when they name one (`tunnel_through`): on a network that lets only its proxy out, what pages
//! show from the web still loads.

mod upstream;

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// How long after a request a connection to its host may still be opened: a page with many
/// pictures from one slow site queues them, and the browser opens a connection for the last one
/// long after it was asked for.
const ASKED_FOR: Duration = Duration::from_secs(300);
/// The hosts remembered at once; past it the oldest go.
const MAX_ASKED: usize = 4096;
/// How long the WebView has to say where it wants to go.
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_HEAD: usize = 8 * 1024;
/// The most of an answer's head taken from the proxy Windows names (`tunnel_through`), and of what it
/// says with a refusal; and how many times the WebView may ask it again on one connection (a
/// sign-in to a proxy takes two or three).
const MAX_UPSTREAM_HEAD: usize = 64 * 1024;
const MAX_UPSTREAM_BODY: usize = 1024 * 1024;
const UPSTREAM_ROUNDS: usize = 6;
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(8);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// The next address of a host is tried this long after the one before, if that one has not
/// answered: a computer with an IPv6 address and no IPv6 route still connects at once.
const NEXT_ADDRESS_AFTER: Duration = Duration::from_millis(250);
/// Where the first port is looked for: under Windows' own range for outgoing connections
/// (49152 up), so the port kept for the next start is not one a connection happens to hold.
const PORTS: std::ops::Range<u16> = 20000..45000;

#[derive(Default)]
pub struct Egress {
    /// The proxy's port on 127.0.0.1; 0 until `start`.
    port: AtomicU16,
    /// `host:port` of each https request the WebView told of, and when.
    asked: Mutex<HashMap<String, Instant>>,
    /// Dev builds started with `GLYX_EGRESS_TRACE`: what was asked for, opened and refused goes
    /// to the log.
    tracing: AtomicBool,
    /// The proxy Windows is set to use, which a tunnel goes through when there is one.
    upstream: upstream::Upstream,
}

impl Egress {
    /// Starts the proxy. `kept`: the file that keeps its port from one start to the next. Every
    /// window of one WebView2 profile must have the same browser arguments, and the browser of a
    /// Glyx that just closed may still be there when the next one starts (a restart), so the port
    /// in them stays the same. None: any free port (a copy on its own profile, tools/smoke).
    pub fn start(self: &Arc<Self>, kept: Option<PathBuf>) {
        self.tracing.store(cfg!(debug_assertions) && std::env::var_os("GLYX_EGRESS_TRACE").is_some(), Ordering::Relaxed);
        // Dev builds started with `GLYX_EGRESS_UPSTREAM=host:port` (or `direct`): that proxy in
        // place of the one Windows names, for tools/smoke/egress.mjs.
        if let Some(way) = std::env::var("GLYX_EGRESS_UPSTREAM").ok().filter(|_| cfg!(debug_assertions)) {
            self.upstream.fix((way != "direct").then_some(way));
        }
        let listener = match bind(kept.as_deref()) {
            Ok(l) => l,
            Err(e) => {
                // No proxy: the WebView is still told of one (port 1, nothing listens there), so
                // its pages reach no site rather than every site.
                log::error!("cannot start the WebView's proxy: {e}; pictures and videos from the web will not load");
                self.port.store(1, Ordering::Relaxed);
                return;
            }
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(1);
        self.port.store(port, Ordering::Relaxed);
        if let Some(file) = kept {
            if std::fs::read_to_string(&file).ok().and_then(|s| s.trim().parse::<u16>().ok()) != Some(port) {
                if let Some(dir) = file.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                if let Err(e) = std::fs::write(&file, port.to_string()) {
                    log::warn!("cannot keep the WebView's proxy port in {}: {e}", file.display());
                }
            }
        }
        let gate = self.clone();
        tauri::async_runtime::spawn(async move {
            // Whether this network has a setup script is asked now, not when the first picture
            // waits for the answer (seconds, on a network that has none).
            let ahead = gate.clone();
            tokio::spawn(async move { ahead.upstream.of("glyx.org:443").await });
            let listener = match TcpListener::from_std(listener) {
                Ok(l) => l,
                Err(e) => return log::error!("the WebView's proxy cannot listen: {e}"),
            };
            loop {
                match listener.accept().await {
                    Ok((client, _)) => {
                        let gate = gate.clone();
                        tokio::spawn(async move { gate.serve(client).await });
                    }
                    // Out of handles for a moment: not a busy loop.
                    Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                }
            }
        });
    }

    /// The browser arguments that send the WebView through the proxy. `<-loopback>`: also what
    /// it would reach on this computer and the local link without one. `direct`: the one address
    /// it reaches itself (the dev server of `tauri dev`, where the shell's own pages come from).
    pub fn browser_args(&self, direct: Option<&str>) -> String {
        let direct = direct.map(|d| format!(";{d}")).unwrap_or_default();
        format!("--proxy-server=http://127.0.0.1:{} --proxy-bypass-list=<-loopback>{direct}", self.port.load(Ordering::Relaxed))
    }

    /// A page of ours asked for `url` (WebView2, after the page's CSP): a connection to its host
    /// may be opened for a while.
    pub fn asked(&self, url: &str) {
        let Some(target) = target_of(url) else { return };
        self.trace(format_args!("asked {target}"));
        let now = Instant::now();
        let mut asked = self.asked.lock().unwrap();
        if asked.len() >= MAX_ASKED && !asked.contains_key(&target) {
            asked.retain(|_, at| now.duration_since(*at) < ASKED_FOR);
            if asked.len() >= MAX_ASKED {
                if let Some(oldest) = asked.iter().min_by_key(|(_, at)| **at).map(|(k, _)| k.clone()) {
                    asked.remove(&oldest);
                }
            }
        }
        asked.insert(target, now);
    }

    /// Whether a connection to `target` ("host:port", as CONNECT names it) may be opened.
    fn may_reach(&self, target: &str) -> bool {
        self.asked.lock().unwrap().get(&target.to_ascii_lowercase()).is_some_and(|at| at.elapsed() < ASKED_FOR)
    }

    async fn serve(self: Arc<Self>, mut client: TcpStream) {
        let _ = client.set_nodelay(true);
        let (target, head) = match tokio::time::timeout(HEAD_TIMEOUT, read_connect(&mut client)).await {
            Ok(Some(t)) => t,
            // Not a CONNECT (a plain http:// request among them: no page of ours may make one).
            _ => return refuse(&mut client, "403 Forbidden").await,
        };
        if !self.may_reach(&target) {
            self.trace(format_args!("refused {target}"));
            return refuse(&mut client, "403 Forbidden").await;
        }
        // Asked only now: a setup script may look the host's name up to choose.
        if let Some(proxy) = self.upstream.of(&target).await {
            self.trace(format_args!("opened {target} through {proxy}"));
            return tunnel_through(client, head, &target, &proxy).await;
        }
        self.trace(format_args!("opened {target}"));
        let mut site = match tokio::time::timeout(CONNECT_TIMEOUT, connect(&target)).await {
            Ok(Ok(s)) => s,
            _ => return refuse(&mut client, "502 Bad Gateway").await,
        };
        if client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n").await.is_err() {
            return;
        }
        let _ = tokio::io::copy_bidirectional(&mut client, &mut site).await;
    }

    fn trace(&self, what: std::fmt::Arguments) {
        if self.tracing.load(Ordering::Relaxed) {
            log::info!("egress: {what}");
        }
    }
}

/// The proxy's listener: on the port kept from the last start when there is one and it is free,
/// on a new one otherwise.
fn bind(kept: Option<&std::path::Path>) -> std::io::Result<std::net::TcpListener> {
    let listen = |port: u16| -> std::io::Result<std::net::TcpListener> {
        let l = std::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))?;
        l.set_nonblocking(true)?;
        Ok(l)
    };
    let Some(file) = kept else { return listen(0) };
    if let Some(port) = std::fs::read_to_string(file).ok().and_then(|s| s.trim().parse::<u16>().ok()).filter(|p| *p != 0) {
        // The Glyx that is restarting this one may hold it for a moment more.
        for _ in 0..30 {
            match listen(port) {
                Ok(l) => return Ok(l),
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
        log::warn!("the WebView's proxy port {port} is taken; choosing another");
    }
    // A port of its own to keep, started from the clock so two computers do not share a habit.
    let span = u32::from(PORTS.end - PORTS.start);
    let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0) ^ std::process::id();
    for i in 0..200u32 {
        let port = PORTS.start + (seed.wrapping_add(i.wrapping_mul(7919)) % span) as u16;
        if let Ok(l) = listen(port) {
            return Ok(l);
        }
    }
    listen(0)
}

/// "host:port" of an https address, as a CONNECT for it names it; None for any other address.
fn target_of(url: &str) -> Option<String> {
    let url = url::Url::parse(url).ok()?;
    if url.scheme() != "https" {
        return None;
    }
    Some(format!("{}:{}", url.host_str()?.to_ascii_lowercase(), url.port_or_known_default()?))
}

/// Reads from `from` up to the empty line that ends a head (`most` bytes at most): the head with
/// that line, and what was read past it.
async fn read_head(from: &mut TcpStream, most: usize) -> Option<(Vec<u8>, Vec<u8>)> {
    let mut head = Vec::with_capacity(512);
    let mut buf = [0u8; 512];
    loop {
        if let Some(end) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = head.split_off(end + 4);
            return Some((head, rest));
        }
        let n = from.read(&mut buf).await.ok()?;
        if n == 0 || head.len() + n > most {
            return None;
        }
        head.extend_from_slice(&buf[..n]);
    }
}

/// Reads the head of a proxy request: the target of its CONNECT ("host:port"), and the head as
/// it came, for the proxy it may be passed on to.
async fn read_connect(client: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    let (head, _) = read_head(client, MAX_HEAD).await?;
    let line = std::str::from_utf8(&head).ok()?.lines().next()?;
    let mut parts = line.split(' ');
    let (method, target, version) = (parts.next()?, parts.next()?, parts.next()?);
    let target = (method == "CONNECT" && version.starts_with("HTTP/1.") && parts.next().is_none() && split_target(target).is_some()).then(|| target.to_owned())?;
    Some((target, head))
}

/// Opens the tunnel to `target` by way of `proxy` ("host:port"), the one Windows names: the
/// WebView's CONNECT goes to it as it came, and its answer back as it comes. A proxy that asks
/// who is there (407) is answered by the WebView itself, on the same connection where the proxy
/// keeps it (NTLM and Negotiate sign in to a connection): each further request on it is read
/// here first and goes on only if it is a CONNECT to the same `target`, so the way through the
/// gate is never one to another host.
async fn tunnel_through(mut client: TcpStream, mut head: Vec<u8>, target: &str, proxy: &str) {
    let mut up = match tokio::time::timeout(CONNECT_TIMEOUT, connect(proxy)).await {
        Ok(Ok(s)) => s,
        _ => return refuse(&mut client, "502 Bad Gateway").await,
    };
    for _ in 0..UPSTREAM_ROUNDS {
        if up.write_all(&head).await.is_err() {
            return refuse(&mut client, "502 Bad Gateway").await;
        }
        let Ok(Some((answer, mut body))) = tokio::time::timeout(CONNECT_TIMEOUT, read_head(&mut up, MAX_UPSTREAM_HEAD)).await else {
            return refuse(&mut client, "502 Bad Gateway").await;
        };
        let text = String::from_utf8_lossy(&answer).to_ascii_lowercase();
        let opened = text.split(' ').nth(1).is_some_and(|code| code.starts_with('2'));
        if client.write_all(&answer).await.is_err() || client.write_all(&body).await.is_err() {
            return;
        }
        if opened {
            let _ = tokio::io::copy_bidirectional(&mut client, &mut up).await;
            return;
        }
        // Not opened. What the proxy says with it goes to the WebView; then, where the proxy
        // keeps the connection and says how long its answer is, the WebView may ask again.
        let header = |name: &str| text.lines().skip(1).find_map(|l| l.split_once(':').filter(|(n, _)| n.trim() == name).map(|(_, v)| v.trim().to_owned()));
        let closes = ["connection", "proxy-connection"].iter().any(|h| header(h).is_some_and(|v| v.contains("close")));
        let Some(length) = header("content-length").and_then(|v| v.parse::<usize>().ok()).filter(|n| !closes && *n <= MAX_UPSTREAM_BODY) else {
            let _ = tokio::io::copy(&mut up, &mut client).await;
            let _ = client.shutdown().await;
            return;
        };
        let mut left = length.saturating_sub(body.len());
        body.resize(4096, 0);
        while left > 0 {
            match up.read(&mut body[..left.min(4096)]).await {
                Ok(n) if n > 0 && client.write_all(&body[..n]).await.is_ok() => left -= n,
                _ => return,
            }
        }
        match tokio::time::timeout(HEAD_TIMEOUT, read_connect(&mut client)).await {
            Ok(Some((again, next))) if again.eq_ignore_ascii_case(target) => head = next,
            _ => return,
        }
    }
}

/// The host (an IPv6 address without its brackets) and port of "host:port".
fn split_target(target: &str) -> Option<(&str, u16)> {
    let (host, port) = target.rsplit_once(':')?;
    let host = host.strip_prefix('[').and_then(|h| h.strip_suffix(']')).unwrap_or(host);
    (!host.is_empty()).then_some(())?;
    Some((host, port.parse().ok().filter(|p| *p != 0)?))
}

/// Connects to `target`, trying each address the name has, the next one a moment after the one
/// before rather than at its failure.
async fn connect(target: &str) -> std::io::Result<TcpStream> {
    let none = || std::io::Error::new(std::io::ErrorKind::NotFound, "no address");
    let (host, port) = split_target(target).ok_or_else(none)?;
    let addrs: Vec<SocketAddr> = tokio::time::timeout(LOOKUP_TIMEOUT, tokio::net::lookup_host((host, port))).await.map_err(|_| none())??.collect();
    let mut tries = tokio::task::JoinSet::new();
    let mut left = addrs.into_iter();
    let mut last = none();
    loop {
        let next = left.next();
        let more = next.is_some();
        if let Some(addr) = next {
            tries.spawn(TcpStream::connect(addr));
        }
        if tries.is_empty() {
            return Err(last);
        }
        let wait = if more { NEXT_ADDRESS_AFTER } else { CONNECT_TIMEOUT };
        match tokio::time::timeout(wait, tries.join_next()).await {
            Ok(Some(Ok(Ok(site)))) => {
                let _ = site.set_nodelay(true);
                return Ok(site);
            }
            Ok(Some(Ok(Err(e)))) => last = e,
            // A try that was cancelled or panicked, or none left; or time for the next address.
            Ok(_) | Err(_) => {}
        }
    }
}

async fn refuse(client: &mut TcpStream, status: &str) {
    let _ = client.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
    let _ = client.shutdown().await;
}

/// Has WebView2 tell of every https request a page in `wv` makes (any frame, any worker), so the
/// proxy knows which hosts were asked for. Every webview of the app, when it is made
/// (webview_menu.rs): one that is not heard reaches no site.
#[cfg(windows)]
pub fn watch<R: tauri::Runtime>(wv: &tauri::Webview<R>) {
    use tauri::Manager;
    let label = wv.label().to_string();
    let gate = wv.state::<crate::state::AppState>().egress.clone();
    // SAFETY: `with_webview` runs this on the UI thread, the one WebView2's COM objects belong to,
    // with the live controller of this webview. Every call is a method of an interface got from
    // it or from the event's arguments (each cast checks the runtime has it); the handler is a
    // `'static` closure WebView2 keeps and calls on that same thread.
    let _ = wv.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_22, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL};
        use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
        use windows_core::{w, Interface, PWSTR};
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        // Called for the requests of wry's own filters too (the app's pages, plugin://, ipc):
        // those are not https, and `asked` passes them over. No response is set: the request goes
        // on to the network as it was.
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = PWSTR::null();
            args.Request()?.Uri(&mut uri)?;
            gate.asked(&take_pwstr(uri));
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_WebResourceRequested(&handler, &mut token) {
            return log::error!("webview {label}: cannot hear its requests ({e}); pictures and videos from the web will not load in it");
        }
        // Every frame and worker where the runtime can tell (119 on); its own pages and their
        // frames otherwise.
        let heard = match core.cast::<ICoreWebView2_22>() {
            Ok(c) => c.AddWebResourceRequestedFilterWithRequestSourceKinds(w!("https://*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL),
            Err(_) => core.AddWebResourceRequestedFilter(w!("https://*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL),
        };
        if let Err(e) = heard {
            log::error!("webview {label}: cannot hear its requests ({e}); pictures and videos from the web will not load in it");
        }
    });
}

#[cfg(not(windows))]
pub fn watch<R: tauri::Runtime>(_: &tauri::Webview<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_is_named_as_connect_names_it() {
        assert_eq!(target_of("https://Example.com/a?b").as_deref(), Some("example.com:443"));
        assert_eq!(target_of("https://example.com:8443/").as_deref(), Some("example.com:8443"));
        assert_eq!(target_of("https://[::1]:9/").as_deref(), Some("[::1]:9"));
        // Only https: no page of ours may ask for anything else from the web.
        for other in ["http://example.com/", "wss://example.com/", "data:text/plain,x", "about:blank", "not a url"] {
            assert_eq!(target_of(other), None, "{other}");
        }
        assert_eq!(split_target("example.com:443"), Some(("example.com", 443)));
        assert_eq!(split_target("[::1]:9"), Some(("::1", 9)));
        for bad in ["example.com", ":443", "example.com:0", "example.com:x", "example.com:70000"] {
            assert_eq!(split_target(bad), None, "{bad}");
        }
    }

    #[test]
    fn only_a_host_that_was_asked_for_may_be_reached() {
        let gate = Egress::default();
        assert!(!gate.may_reach("example.com:443"));
        gate.asked("https://example.com/picture.png");
        assert!(gate.may_reach("example.com:443") && gate.may_reach("EXAMPLE.com:443"));
        // Not another port, a host under it, or the host it is under.
        for other in ["example.com:8443", "a.example.com:443", "com:443", "example.org:443"] {
            assert!(!gate.may_reach(other), "{other}");
        }
        // Not for good.
        gate.asked.lock().unwrap().insert("old.example:443".into(), Instant::now() - ASKED_FOR - Duration::from_secs(1));
        assert!(!gate.may_reach("old.example:443"));
        // The list does not grow without end, and the newest stay.
        for i in 0..MAX_ASKED + 10 {
            gate.asked(&format!("https://h{i}.example/"));
        }
        assert!(gate.asked.lock().unwrap().len() <= MAX_ASKED);
        assert!(gate.may_reach(&format!("h{}.example:443", MAX_ASKED + 9)));
    }

    /// What the proxy answers to `head`, and what comes back through it after `then` is sent.
    async fn through(port: u16, head: &str, then: &[u8]) -> (String, Vec<u8>) {
        let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        c.write_all(head.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        let mut buf = [0u8; 256];
        while !answer.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = c.read(&mut buf).await.unwrap();
            if n == 0 {
                break;
            }
            answer.extend_from_slice(&buf[..n]);
        }
        let status = String::from_utf8_lossy(&answer).lines().next().unwrap_or_default().to_owned();
        let mut back = vec![0u8; then.len()];
        if !then.is_empty() && status.contains(" 200 ") {
            c.write_all(then).await.unwrap();
            c.read_exact(&mut back).await.unwrap();
        }
        (status, back)
    }

    #[tokio::test]
    async fn the_proxy_opens_a_connection_only_to_a_host_that_was_asked_for() {
        // A site that says back what it hears, and counts who came.
        let site = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let site_port = site.local_addr().unwrap().port();
        let came = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = came.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = site.accept().await {
                count.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(async move {
                    let (mut r, mut w) = s.split();
                    let _ = tokio::io::copy(&mut r, &mut w).await;
                });
            }
        });
        let gate = Arc::new(Egress::default());
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let serving = gate.clone();
        tokio::spawn(async move {
            while let Ok((c, _)) = listener.accept().await {
                tokio::spawn(serving.clone().serve(c));
            }
        });
        let connect = format!("CONNECT 127.0.0.1:{site_port} HTTP/1.1\r\nHost: 127.0.0.1:{site_port}\r\n\r\n");
        // Nothing asked for it (a preconnect, a prerender): refused, and the site hears nothing.
        assert!(through(port, &connect, b"").await.0.contains(" 403 "));
        // A request that is not a tunnel, whoever asked.
        gate.asked(&format!("https://127.0.0.1:{site_port}/x"));
        let plain = format!("GET http://127.0.0.1:{site_port}/x HTTP/1.1\r\nHost: 127.0.0.1:{site_port}\r\n\r\n");
        assert!(through(port, &plain, b"").await.0.contains(" 403 "));
        assert!(through(port, "CONNECT nowhere HTTP/1.1\r\n\r\n", b"").await.0.contains(" 403 "));
        assert_eq!(came.load(Ordering::SeqCst), 0);
        // A page asked for it: the tunnel carries both ways.
        let (status, back) = through(port, &connect, b"hello").await;
        assert!(status.contains(" 200 "), "{status}");
        assert_eq!(back, b"hello");
        assert_eq!(came.load(Ordering::SeqCst), 1);
        // A host that was asked for and is not there.
        let gone = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap().local_addr().unwrap().port();
        gate.asked(&format!("https://127.0.0.1:{gone}/"));
        assert!(through(port, &format!("CONNECT 127.0.0.1:{gone} HTTP/1.1\r\n\r\n"), b"").await.0.contains(" 502 "));
    }

    #[tokio::test]
    async fn a_tunnel_goes_through_the_proxy_windows_names_and_never_to_another_host() {
        // A site that says back what it hears.
        let site = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let target = format!("127.0.0.1:{}", site.local_addr().unwrap().port());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = site.accept().await {
                tokio::spawn(async move {
                    let (mut r, mut w) = s.split();
                    let _ = tokio::io::copy(&mut r, &mut w).await;
                });
            }
        });
        // The network's proxy: asks who is there (407, the connection kept), tunnels once told,
        // and notes every host it was asked for.
        let corp = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let corp_port = corp.local_addr().unwrap().port();
        let heard = Arc::new(Mutex::new(Vec::<String>::new()));
        let notes = heard.clone();
        tokio::spawn(async move {
            while let Ok((mut c, _)) = corp.accept().await {
                let notes = notes.clone();
                tokio::spawn(async move {
                    while let Some((head, _)) = read_head(&mut c, MAX_HEAD).await {
                        let text = String::from_utf8_lossy(&head).into_owned();
                        let to = text.split(' ').nth(1).unwrap_or_default().to_owned();
                        notes.lock().unwrap().push(to.clone());
                        if !text.to_ascii_lowercase().contains("proxy-authorization: ") {
                            let _ = c.write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"corp\"\r\nContent-Length: 5\r\n\r\nlogin").await;
                            continue;
                        }
                        let Ok(mut s) = TcpStream::connect(to.as_str()).await else { return };
                        let _ = c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await;
                        let _ = tokio::io::copy_bidirectional(&mut c, &mut s).await;
                        return;
                    }
                });
            }
        });
        let gate = Arc::new(Egress::default());
        gate.upstream.fix(Some(format!("127.0.0.1:{corp_port}")));
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let serving = gate.clone();
        tokio::spawn(async move {
            while let Ok((c, _)) = listener.accept().await {
                tokio::spawn(serving.clone().serve(c));
            }
        });
        let connect = |to: &str, with: &str| format!("CONNECT {to} HTTP/1.1\r\nHost: {to}\r\n{with}\r\n");
        // Nothing asked for it: refused here, and the network's proxy hears nothing of it.
        assert!(through(port, &connect(&target, ""), b"").await.0.contains(" 403 "));
        assert!(heard.lock().unwrap().is_empty());
        gate.asked(&format!("https://{target}/x"));
        // Asked for: the proxy's question comes back as it is, with what it says under it.
        let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        c.write_all(connect(&target, "").as_bytes()).await.unwrap();
        let (answer, mut said) = read_head(&mut c, MAX_HEAD).await.unwrap();
        assert!(String::from_utf8_lossy(&answer).starts_with("HTTP/1.1 407 ") && String::from_utf8_lossy(&answer).contains("Proxy-Authenticate: Basic"));
        let had = said.len();
        said.resize(5, 0);
        c.read_exact(&mut said[had..]).await.unwrap();
        assert_eq!(said, b"login");
        // The answer to it, on the same connection: the tunnel opens and carries both ways.
        c.write_all(connect(&target, "Proxy-Authorization: Basic eDp5\r\n").as_bytes()).await.unwrap();
        let (answer, _) = read_head(&mut c, MAX_HEAD).await.unwrap();
        assert!(String::from_utf8_lossy(&answer).starts_with("HTTP/1.1 200 "));
        c.write_all(b"hello").await.unwrap();
        let mut back = [0u8; 5];
        c.read_exact(&mut back).await.unwrap();
        assert_eq!(&back, b"hello");
        assert_eq!(*heard.lock().unwrap(), [target.clone(), target.clone()]);
        // On a connection the proxy kept after its question, a CONNECT to another host goes
        // nowhere, asked for by a page or not: only the gate's own way leads out.
        let other = "127.0.0.1:9";
        gate.asked(&format!("https://{other}/"));
        let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await.unwrap();
        c.write_all(connect(&target, "").as_bytes()).await.unwrap();
        let (_, mut said) = read_head(&mut c, MAX_HEAD).await.unwrap();
        let had = said.len();
        said.resize(5, 0);
        c.read_exact(&mut said[had..]).await.unwrap();
        c.write_all(connect(other, "Proxy-Authorization: Basic eDp5\r\n").as_bytes()).await.unwrap();
        let mut end = [0u8; 16];
        assert_eq!(c.read(&mut end).await.unwrap_or(0), 0, "the connection is closed");
        assert!(!heard.lock().unwrap().iter().any(|h| h == other));
    }

    #[test]
    fn the_port_is_kept_from_one_start_to_the_next() {
        let dir = std::env::temp_dir().join(format!("glyx-egress-{}", std::process::id()));
        let file = dir.join("webview-proxy-port");
        let _ = std::fs::remove_dir_all(&dir);
        // Nothing kept: a port of the range.
        let first = bind(Some(&file)).unwrap();
        let port = first.local_addr().unwrap().port();
        assert!(PORTS.contains(&port), "{port}");
        drop(first);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&file, port.to_string()).unwrap();
        assert_eq!(bind(Some(&file)).unwrap().local_addr().unwrap().port(), port);
        // No file to keep it in: any port.
        assert_ne!(bind(None).unwrap().local_addr().unwrap().port(), 0);
        let gate = Egress::default();
        gate.port.store(port, Ordering::Relaxed);
        assert_eq!(gate.browser_args(None), format!("--proxy-server=http://127.0.0.1:{port} --proxy-bypass-list=<-loopback>"));
        assert_eq!(gate.browser_args(Some("127.0.0.1:1430")), format!("--proxy-server=http://127.0.0.1:{port} --proxy-bypass-list=<-loopback>;127.0.0.1:1430"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
