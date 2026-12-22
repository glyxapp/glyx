//! One endpoint of LocalSend on this computer (docs/lan-drop.md §4, §5): the HTTPS server other
//! devices send to, the multicast that finds them, and the client that sends to them. It knows
//! nothing of plugins or settings (mod.rs does): tests start two on loopback and send between them.
//!
//! - The server answers `register`, `info`, `prepare-upload`, `upload` and `cancel`. A
//!   prepare-upload is put to the user (`Config::ask`, the shell's dialog in the app) before any
//!   byte is taken; a refusal is 403, a device already sending 409, too many asks 429.
//! - Discovery listens to LocalSend's group and answers an announce with a `register` to the
//!   device (UDP back when that fails). It sends nothing on a schedule: one announce when it
//!   starts, and when asked again (`announce`), and a /24 sweep of `register`s only when asked.
//! - Sending checks, before any byte goes, that the device answering has the certificate whose
//!   SHA-256 it announced: the file goes to the device the user picked, not one that took its
//!   address. An announcement is no proof of who sent it (anyone can write a fingerprint in one):
//!   it cannot turn a device known over HTTPS into one reached over plain HTTP, where no
//!   certificate is checked, and a device this computer trusts (paired, or let in without asking)
//!   is only ever reached over HTTPS with its certificate checked (`add_peer`, `to`).

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::convert::Infallible;
use std::future::Future;
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http_body::{Body, Frame, SizeHint};
use http_body_util::{combinators::BoxBody, BodyExt as _, Full, Limited};
use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{json, Value};
use tokio::io::{AsyncRead, ReadBuf};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::Notify;
use tokio::task::JoinHandle;

use super::cert::{self, Identity};
use super::proto::{self, FileMeta, Info, PrepareUpload, PrepareUploadAnswer};
use super::store::{self, Incoming as InFile};

/// How long the user has to answer an incoming ask.
pub(super) const ASK_FOR: Duration = Duration::from_secs(60);
/// Asks from unknown devices: at most this many a minute in all (§7.4).
const ASKS_PER_MIN: usize = 5;
/// What a device the user lets in without asking sends: at most this many a minute in all. Not
/// counted against the asks, which it never makes.
const QUIET_PER_MIN: usize = 60;
/// A file coming in that sends nothing for this long is given up (a phone that left the Wi-Fi).
const IDLE_BODY: Duration = Duration::from_secs(60);
/// A session no file of which has moved for this long ends: its device may send again.
const SESSION_IDLE_MS: u64 = 5 * 60_000;
/// Devices kept in the table at most; one not seen for `PEER_GONE_MS` goes, unless paired.
const MAX_PEERS: usize = 256;
const PEER_GONE_MS: u64 = 30 * 60_000;
/// An announce is answered with a `register` at most once in this long per device and address.
const ANSWER_EVERY_MS: u64 = 10_000;
/// Connections served at once (§7.4); more wait for one to end.
const MAX_CONNS: usize = 32;
/// Pairings started a minute at most, by all devices (chat.rs `pair_start`).
pub(super) const PAIRS_PER_MIN: usize = 3;
/// Files sent at once.
const PARALLEL: usize = 3;
/// Progress events at most this often per transfer.
const PROGRESS_MS: u64 = 250;
/// Kept in memory for the page: the last events and transfers.
const MAX_EVENTS: usize = 500;
const MAX_TRANSFERS: usize = 200;
/// A file's SHA-256 is worked out before sending up to this size; larger go without (optional
/// in LocalSend), rather than make the user wait a minute before the other side is even asked.
const HASH_UP_TO: u64 = 1 << 30;

pub type Asker = Arc<dyn Fn(Ask) -> Pin<Box<dyn Future<Output = Answer> + Send>> + Send + Sync>;
/// The user compares a pairing code (chat.rs): whether they say it matches.
pub type Confirmer = Arc<dyn Fn(PairAsk) -> Pin<Box<dyn Future<Output = bool> + Send>> + Send + Sync>;
/// Whether a plugin of this id here takes messages (installed, the `messages` scope declared and on).
pub type Accepts = Arc<dyn Fn(&str) -> bool + Send + Sync>;
/// The LAN key of this computer's sync group, when it syncs (svc/sync `lan_key`): read each time,
/// since the group and its key change.
pub type GroupKey = Arc<dyn Fn() -> Option<[u8; 32]> + Send + Sync>;
/// What came, said to the user while Glyx is not in front (mod.rs: a Windows notification).
pub type Newsy = Arc<dyn Fn(News) + Send + Sync>;

/// Something that came from a device, for the user who may not be looking.
#[derive(Debug, Clone, PartialEq)]
pub enum News {
    /// A message for the built-in app: who, and its text.
    Message { from: String, text: String },
    /// Files received whole: who, their names, how many bytes.
    Files { from: String, names: Vec<String>, total: u64 },
}

/// What the user is asked when pairing: the other's name, the code, and whether this side asked.
#[derive(Debug, Clone)]
pub struct PairAsk {
    pub name: String,
    pub code: String,
    pub asking: bool,
}

/// What the user is asked when a device wants to send.
#[derive(Debug, Clone)]
pub struct Ask {
    pub from: String,
    pub model: Option<String>,
    pub files: Vec<(String, u64)>,
    pub total: u64,
    /// A LocalSend text instead of files: its words.
    pub text: Option<String>,
    /// The device's fingerprint when its certificate proved it: the user may then say to take
    /// its texts (or its files) from now on without asking (`Answer::Always`). None: only yes or no.
    pub proven: Option<String>,
}

/// What the user said to an `Ask`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    No,
    Yes,
    /// Yes, and this device's texts (or files, as the ask was) from now on without asking (only
    /// offered when `Ask::proven`).
    Always,
}

impl From<bool> for Answer {
    fn from(yes: bool) -> Self {
        if yes { Answer::Yes } else { Answer::No }
    }
}

impl Answer {
    pub fn yes(self) -> bool {
        self != Answer::No
    }
}

pub struct Config {
    pub name: String,
    /// `<data>\state\lan-drop`: the certificate.
    pub state_dir: PathBuf,
    pub downloads: PathBuf,
    /// The address to serve on: this computer's on the LAN (never every adapter), loopback in tests.
    pub bind: IpAddr,
    pub port: u16,
    /// The prefix of `bind`'s subnet: devices on it are of this LAN even when its addresses are
    /// not of a private range (§7.2).
    pub prefix: Option<u8>,
    /// Whether others may send to this computer; without, there is no TCP server at all.
    pub receive: bool,
    /// LocalSend's multicast; off in tests (they `register` each other directly).
    pub multicast: bool,
    pub ask: Asker,
    pub confirm: Confirmer,
    pub accepts: Accepts,
    pub news: Newsy,
    pub group: GroupKey,
    /// The paired devices and the messages on their way (chat.rs); outlives the node.
    pub chat: Arc<super::chat::Chat>,
}

#[derive(Debug, Clone)]
pub struct Peer {
    pub info: Info,
    pub ip: IpAddr,
    pub seen: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Dir {
    In,
    Out,
}

#[derive(Debug, Clone)]
pub struct TFile {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub done: u64,
    /// Where a received file is now (never told to a plugin: `received` has an id).
    pub path: Option<PathBuf>,
    pub received_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Transfer {
    pub id: String,
    pub dir: Dir,
    pub peer: String,
    pub peer_name: String,
    pub files: Vec<TFile>,
    /// asking, sending, receiving, done, declined, failed, cancelled
    pub state: &'static str,
    pub error: Option<String>,
    pub at: u64,
    cancel: Arc<AtomicBool>,
}

impl Transfer {
    pub fn json(&self, peer_id: &dyn Fn(&str) -> String) -> Value {
        let size: u64 = self.files.iter().map(|f| f.size).sum();
        let done: u64 = self.files.iter().map(|f| f.done).sum();
        json!({
            "id": self.id,
            "dir": if self.dir == Dir::In { "in" } else { "out" },
            "peer": peer_id(&self.peer),
            "peerName": self.peer_name,
            "state": self.state,
            "error": self.error,
            "at": self.at,
            "size": size,
            "done": done,
            "files": self.files.iter().map(|f| json!({ "name": f.name, "size": f.size, "done": f.done, "fileId": f.received_id })).collect::<Vec<_>>(),
        })
    }
}

#[derive(Debug, Clone)]
pub struct Event {
    pub seq: u64,
    pub kind: &'static str,
    /// The transfer's id for `transfer`; the received file's id for `received`; the message's for
    /// `message` and `sent`.
    pub id: String,
    /// For `message` and `sent`: the plugin it is for (only that one hears it).
    pub plugin: Option<String>,
    /// For `sent`: "delivered" or "failed: why".
    pub detail: Option<String>,
}

struct InSession {
    peer: String,
    ip: IpAddr,
    transfer: String,
    files: HashMap<String, (FileMeta, String, bool)>,
    /// When a file of it last moved (or it was made): one idle past `SESSION_IDLE_MS` ends.
    touched: u64,
}

#[derive(Default)]
pub(super) struct St {
    peers: BTreeMap<String, Peer>,
    sessions: HashMap<String, InSession>,
    transfers: VecDeque<Transfer>,
    events: VecDeque<Event>,
    seq: u64,
    asks: VecDeque<u64>,
    /// When each text or file of a device let in without asking came, the last minute's.
    quiet: VecDeque<u64>,
    asking: HashSet<IpAddr>,
    /// When an announce of a device (fingerprint and address) was last answered.
    answered: HashMap<String, u64>,
    /// When each pairing was asked for, the last minute's (chat.rs `pair_start`).
    pub(super) pair_asks: VecDeque<u64>,
    /// A pairing's question is on screen (chat.rs `pair_reveal`): one at a time.
    pub(super) pair_shown: bool,
    pub(super) blocked: HashSet<String>,
    /// Devices whose texts go in without asking (Settings › Local network), by fingerprint: only
    /// ever matched against the certificate a device showed.
    pub(super) texts_from: HashSet<String>,
    /// Devices whose files come in without asking, the same way.
    pub(super) files_from: HashSet<String>,
    pub(super) pairing: HashMap<String, super::chat::PendingPair>,
    /// Devices tried for pairing by group, and when (once in a while each).
    pub(super) group_tried: HashMap<String, u64>,
    received: HashMap<String, PathBuf>,
    progress_at: HashMap<String, u64>,
}

pub struct Node {
    pub me: Info,
    identity: Identity,
    pub(super) cfg: Config,
    pub(super) st: Mutex<St>,
    pub changed: Notify,
    tasks: Mutex<Vec<JoinHandle<()>>>,
    udp: Mutex<Option<Arc<UdpSocket>>>,
    /// Devices whose waiting messages go now (chat.rs `flush`), one run each.
    pub(super) flushing: Mutex<HashSet<String>>,
    /// This node, for the work a call starts that outlives it.
    pub(super) self_ref: std::sync::OnceLock<std::sync::Weak<Node>>,
    /// Told when the node stops: every connection it serves ends then, not only the listener.
    stopping: tokio::sync::watch::Sender<bool>,
}

/// An incoming ask, while it waits for the user: its device's address is let go however the
/// ask ends, the device closing the connection included (the handler is dropped then, and what
/// came after the await never ran: that address got 429 until the node stopped, and the transfer
/// stayed "asking").
struct Asking<'a> {
    node: &'a Node,
    ip: IpAddr,
    transfer: Option<String>,
}

impl Drop for Asking<'_> {
    fn drop(&mut self) {
        self.node.st.lock().unwrap().asking.remove(&self.ip);
        if let Some(tid) = self.transfer.take() {
            self.node.set_state(&tid, "cancelled", Some("the other device stopped asking".into()));
        }
    }
}

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

pub(super) type Resp = Response<Full<Bytes>>;

pub(super) fn reply(status: StatusCode, body: Value) -> Resp {
    let mut r = Response::new(Full::new(Bytes::from(if body.is_null() { Vec::new() } else { serde_json::to_vec(&body).unwrap_or_default() })));
    *r.status_mut() = status;
    if !body.is_null() {
        r.headers_mut().insert(hyper::header::CONTENT_TYPE, hyper::header::HeaderValue::from_static("application/json"));
    }
    r
}

pub(super) fn say(status: StatusCode, message: &str) -> Resp {
    reply(status, json!({ "message": message }))
}

impl Node {
    /// Starts the endpoint: its certificate, the server when it receives, the multicast. Fails
    /// when the port is taken.
    pub async fn start(cfg: Config) -> Result<Arc<Node>, String> {
        let identity = cert::load_or_make(&cfg.state_dir)?;
        let me = Info {
            alias: proto::clean_text(&cfg.name, proto::MAX_ALIAS),
            version: proto::VERSION.into(),
            device_model: Some(proto::GLYX_MODEL.into()),
            device_type: Some("desktop".into()),
            fingerprint: identity.fingerprint.clone(),
            port: cfg.port,
            protocol: "https".into(),
            download: false,
            announce: None,
        };
        let node = Arc::new(Node { me, identity, cfg, st: Mutex::default(), changed: Notify::new(), tasks: Mutex::default(), udp: Mutex::default(), flushing: Mutex::default(), self_ref: Default::default(), stopping: tokio::sync::watch::channel(false).0 });
        let _ = node.self_ref.set(Arc::downgrade(&node));
        if node.cfg.receive {
            let listener = TcpListener::bind((node.cfg.bind, node.cfg.port)).await.map_err(|e| format!("port {}: {e}", node.cfg.port))?;
            let n = node.clone();
            node.tasks.lock().unwrap().push(tokio::spawn(async move { n.serve(listener).await }));
        }
        if node.cfg.multicast {
            match multicast_socket(node.cfg.bind) {
                Ok(sock) => {
                    let sock = Arc::new(sock);
                    *node.udp.lock().unwrap() = Some(sock.clone());
                    let n = node.clone();
                    node.tasks.lock().unwrap().push(tokio::spawn(async move { n.listen(sock).await }));
                    node.announce().await;
                }
                Err(e) => log::warn!("lan: no multicast ({e}); devices are found by a sweep only"),
            }
        }
        Ok(node)
    }

    pub fn stop(&self) {
        for t in self.tasks.lock().unwrap().drain(..) {
            t.abort();
        }
        // The connections it serves too: a device that kept one open was still answered, asked
        // about and let in after receiving was turned off.
        self.stopping.send_replace(true);
        *self.udp.lock().unwrap() = None;
        let mut st = self.st.lock().unwrap();
        for t in st.transfers.iter_mut() {
            t.cancel.store(true, Ordering::Relaxed);
            // Its task was aborted above, before it could say how it ended: a transfer still
            // going would stay "sending" for good, and what waits on its end (the staged copies
            // of a dropped file, bridge/lan.rs send_staged) would wait for good too.
            if !matches!(t.state, "done" | "declined" | "cancelled" | "failed") {
                t.state = "cancelled";
            }
        }
    }

    /// A device of this LAN (§7.2): of this computer's own subnet when it is known, not every
    /// private address of a routed company network; else an address of a private range.
    pub fn near(&self, ip: IpAddr) -> bool {
        match self.cfg.prefix {
            Some(p) => ip.is_loopback() || proto::same_subnet(ip, self.cfg.bind, p),
            None => proto::is_lan(ip),
        }
    }

    pub fn receives(&self) -> bool {
        self.cfg.receive
    }

    // ---- What the page reads ----

    pub fn peers(&self) -> Vec<Peer> {
        self.st.lock().unwrap().peers.values().cloned().collect()
    }

    pub fn peer(&self, fp: &str) -> Option<Peer> {
        self.st.lock().unwrap().peers.get(fp).cloned()
    }

    pub fn transfers(&self) -> Vec<Transfer> {
        self.st.lock().unwrap().transfers.iter().cloned().collect()
    }

    pub fn transfer(&self, id: &str) -> Option<Transfer> {
        self.st.lock().unwrap().transfers.iter().find(|t| t.id == id).cloned()
    }

    /// Where a received file is: this run's, or one kept from before (chat.rs).
    pub fn received_path(&self, id: &str) -> Option<PathBuf> {
        let now = self.st.lock().unwrap().received.get(id).cloned();
        now.or_else(|| self.cfg.chat.received_path(id))
    }

    /// Events after `seq`, and the last seq.
    pub fn events_after(&self, seq: u64) -> (Vec<Event>, u64) {
        let st = self.st.lock().unwrap();
        (st.events.iter().filter(|e| e.seq > seq).cloned().collect(), st.seq)
    }

    /// Devices by fingerprint, in small letters as `Info::cleaned` makes them (a list saved by an
    /// earlier Glyx may have LocalSend's capitals).
    pub fn set_blocked(&self, fps: impl IntoIterator<Item = String>) {
        self.st.lock().unwrap().blocked = fps.into_iter().map(|f| f.to_ascii_lowercase()).collect();
    }

    pub fn set_texts_from(&self, fps: impl IntoIterator<Item = String>) {
        self.st.lock().unwrap().texts_from = fps.into_iter().map(|f| f.to_ascii_lowercase()).collect();
    }

    pub fn set_files_from(&self, fps: impl IntoIterator<Item = String>) {
        self.st.lock().unwrap().files_from = fps.into_iter().map(|f| f.to_ascii_lowercase()).collect();
    }

    pub(super) fn event(&self, st: &mut St, kind: &'static str, id: &str) {
        self.push_event(st, Event { seq: 0, kind, id: id.to_string(), plugin: None, detail: None });
    }

    pub(super) fn event_for(&self, kind: &'static str, id: &str, plugin: Option<&str>, detail: Option<&str>) {
        let mut st = self.st.lock().unwrap();
        self.push_event(&mut st, Event { seq: 0, kind, id: id.to_string(), plugin: plugin.map(String::from), detail: detail.map(String::from) });
    }

    fn push_event(&self, st: &mut St, mut e: Event) {
        st.seq += 1;
        e.seq = st.seq;
        st.events.push_back(e);
        while st.events.len() > MAX_EVENTS {
            st.events.pop_front();
        }
        self.changed.notify_waiters();
    }

    /// A device this computer trusts by its fingerprint: paired, or let in without asking. Each
    /// of these was its certificate when the user chose it, so it speaks HTTPS.
    pub(super) fn trusted(&self, fp: &str) -> bool {
        let st = self.st.lock().unwrap();
        let listed = st.texts_from.contains(fp) || st.files_from.contains(fp);
        drop(st);
        listed || self.cfg.chat.is_paired(fp)
    }

    /// Where to reach `p`, and the certificate it must show there. A device this computer trusts
    /// is reached over HTTPS, its certificate checked, whatever its entry says (`add_peer` keeps
    /// such an entry from saying plain HTTP; this is the second lock).
    pub(super) fn to<'a>(&self, p: &'a Peer) -> To<'a> {
        let to = To::peer(p);
        if to.https || !self.trusted(&p.info.fingerprint) {
            return to;
        }
        To { https: true, expect: Some(p.info.fingerprint.as_str()), ..to }
    }

    /// Takes a device seen on the network into the table. `proven`: it said so itself, on a
    /// connection that showed the certificate it names. An announce, or a `register` or a send
    /// with no certificate, names any fingerprint it likes.
    pub(super) fn add_peer(&self, info: Info, ip: IpAddr, proven: bool) {
        if info.fingerprint == self.me.fingerprint {
            return;
        }
        let fp = info.fingerprint.clone();
        let mut info = info;
        // A device this computer trusts is known by its certificate, and its name here changes
        // on its own word only. Taken from anyone's packet, one paired computer's name could be
        // put on another (a send "to Alice" then goes to Bob's computer), and the list of
        // paired devices was written again at each such packet.
        if !proven && self.trusted(&fp) {
            let shown = self.st.lock().unwrap().peers.get(&fp).map(|p| p.info.alias.clone());
            if let Some(name) = self.cfg.chat.paired_name(&fp).or(shown) {
                info.alias = name;
            }
        }
        let name = info.alias.clone();
        // Plain HTTP checks no certificate: an announcement saying so, for a device this computer
        // trusts or knows over HTTPS, would let whoever sent it take that device's place, and its
        // messages and files with it. Not taken; the device's own HTTPS entry stays.
        if info.protocol != "https" {
            let known = self.st.lock().unwrap().peers.get(&fp).is_some_and(|p| p.info.protocol == "https");
            if known || self.trusted(&fp) {
                return;
            }
        }
        {
            let mut st = self.st.lock().unwrap();
            let now = now_ms();
            // Devices long gone, and past the most kept the one seen longest ago, unless paired:
            // a flood of made-up fingerprints does not grow the table without end.
            if !st.peers.contains_key(&fp) {
                let chat = &self.cfg.chat;
                st.peers.retain(|id, p| now.saturating_sub(p.seen) < PEER_GONE_MS || chat.is_paired(id));
                while st.peers.len() >= MAX_PEERS {
                    let Some(oldest) = st.peers.iter().filter(|(id, _)| !chat.is_paired(id)).min_by_key(|(_, p)| p.seen).map(|(id, _)| id.clone()) else { break };
                    st.peers.remove(&oldest);
                }
            }
            let new = st.peers.get(&fp).is_none_or(|p| p.info != info || p.ip != ip);
            st.peers.insert(fp.clone(), Peer { info, ip, seen: now });
            if new {
                self.event(&mut st, "peers", &fp);
            }
        }
        // A paired device seen again: its new name, and what waited for it. A Glyx computer not
        // paired: of this sync group, perhaps.
        if self.cfg.chat.is_paired(&fp) {
            if proven {
                self.cfg.chat.rename(&fp, &name);
            }
            self.flush(&fp);
        } else {
            self.try_group(&fp);
        }
    }

    #[cfg(test)]
    pub fn add_peer_for_test(&self, info: Info, ip: IpAddr) {
        self.add_peer(info, ip, false);
    }

    /// An entry as it is, past `add_peer`'s checks, to try what stands behind them.
    #[cfg(test)]
    pub fn put_peer_for_test(&self, p: Peer) {
        self.st.lock().unwrap().peers.insert(p.info.fingerprint.clone(), p);
    }

    fn new_transfer(&self, dir: Dir, peer: &Peer, files: Vec<TFile>, state: &'static str) -> (String, Arc<AtomicBool>) {
        let id = proto::random_hex(8);
        let cancel = Arc::new(AtomicBool::new(false));
        let mut st = self.st.lock().unwrap();
        st.transfers.push_back(Transfer { id: id.clone(), dir, peer: peer.info.fingerprint.clone(), peer_name: peer.info.alias.clone(), files, state, error: None, at: now_ms(), cancel: cancel.clone() });
        while st.transfers.len() > MAX_TRANSFERS {
            st.transfers.pop_front();
        }
        self.event(&mut st, "transfer", &id);
        (id, cancel)
    }

    fn set_state(&self, id: &str, state: &'static str, error: Option<String>) {
        let mut st = self.st.lock().unwrap();
        if let Some(t) = st.transfers.iter_mut().find(|t| t.id == id) {
            // An ending is final: a late "failed" after "cancelled" does not replace it.
            if matches!(t.state, "done" | "declined" | "cancelled" | "failed") {
                return;
            }
            t.state = state;
            t.error = error;
            self.event(&mut st, "transfer", id);
        }
    }

    fn progress(&self, id: &str, file: &str, done: u64) {
        let mut st = self.st.lock().unwrap();
        let now = now_ms();
        if let Some(s) = st.sessions.values_mut().find(|s| s.transfer == id) {
            s.touched = now;
        }
        let Some(t) = st.transfers.iter_mut().find(|t| t.id == id) else { return };
        if let Some(f) = t.files.iter_mut().find(|f| f.id == file) {
            f.done = done;
        }
        let now = now_ms();
        let last = st.progress_at.get(id).copied().unwrap_or(0);
        if now.saturating_sub(last) >= PROGRESS_MS {
            st.progress_at.insert(id.to_string(), now);
            self.event(&mut st, "transfer", id);
        }
    }

    // ---- Server ----

    async fn serve(self: Arc<Self>, listener: TcpListener) {
        let acceptor = tokio_rustls::TlsAcceptor::from(self.identity.server.clone());
        let conns = Arc::new(tokio::sync::Semaphore::new(MAX_CONNS));
        loop {
            let Ok((tcp, addr)) = listener.accept().await else { continue };
            // Only devices of the LAN (§7.2).
            if !self.near(addr.ip()) {
                continue;
            }
            let Ok(slot) = conns.clone().acquire_owned().await else { continue };
            let node = self.clone();
            let acceptor = acceptor.clone();
            let mut stopping = self.stopping.subscribe();
            tokio::spawn(async move {
                let _slot = slot;
                let Ok(Ok(tls)) = tokio::time::timeout(Duration::from_secs(10), acceptor.accept(tcp)).await else { return };
                // Who this is, by the certificate it showed (none: a LocalSend device may not).
                let who: Option<Arc<str>> = tls.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| cert::fingerprint(c).into());
                let svc = hyper::service::service_fn(move |req| {
                    let node = node.clone();
                    let who = who.clone();
                    async move {
                        let (method, path) = (req.method().clone(), req.uri().path().to_string());
                        let resp = node.route(req, addr, who.as_deref()).await;
                        // What came and how it was answered, never a body: why a device's send failed is in the log.
                        if path != proto::INFO {
                            let shown = if who.is_some() { " with a certificate" } else { "" };
                            log::info!("lan: {method} {path} from {}{shown}: {}", addr.ip(), resp.status().as_u16());
                        }
                        Ok::<_, Infallible>(resp)
                    }
                });
                let conn = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(15)).serve_connection(TokioIo::new(tls), svc);
                tokio::select! {
                    _ = conn => {}
                    _ = stopping.wait_for(|stop| *stop) => {}
                }
            });
        }
    }

    async fn route(self: Arc<Self>, req: Request<Incoming>, addr: SocketAddr, who: Option<&str>) -> Resp {
        let path = req.uri().path().to_string();
        let q = proto::query(req.uri().query());
        match (req.method().clone(), path.as_str()) {
            (Method::GET, proto::INFO) => reply(StatusCode::OK, json!(self.me)),
            (Method::POST, proto::REGISTER) => match read_json::<Info>(req).await {
                Ok(info) => {
                    if let Some(info) = info.cleaned() {
                        let proven = who.is_some_and(|w| w.eq_ignore_ascii_case(&info.fingerprint));
                        self.add_peer(Info { announce: None, ..info }, addr.ip(), proven);
                    }
                    reply(StatusCode::OK, json!(self.me))
                }
                Err(r) => *r,
            },
            (Method::POST, proto::PREPARE_UPLOAD) => self.prepare_upload(req, addr.ip(), &q, who).await,
            (Method::POST, proto::PAIR_START) => self.pair_start(req, addr.ip(), who).await,
            (Method::POST, proto::PAIR_REVEAL) => self.pair_reveal(req, who).await,
            (Method::POST, proto::PAIR_UNDO) => self.pair_undo(who),
            (Method::POST, proto::MESSAGE) => self.message_in(req, who).await,
            (Method::POST, proto::PAIR_GROUP) => self.pair_group_in(req, who).await,
            (Method::POST, proto::UPLOAD) => self.upload(req, addr.ip(), &q).await,
            (Method::POST, proto::CANCEL) => {
                self.cancel_session(q.get("sessionId").map(String::as_str).unwrap_or(""), addr.ip());
                reply(StatusCode::OK, Value::Null)
            }
            _ => say(StatusCode::NOT_FOUND, "not found"),
        }
    }

    async fn prepare_upload(&self, req: Request<Incoming>, ip: IpAddr, q: &BTreeMap<String, String>, who: Option<&str>) -> Resp {
        if !self.cfg.receive {
            return say(StatusCode::FORBIDDEN, "not receiving");
        }
        if q.contains_key("pin") {
            // Glyx asks the user instead of a PIN; one given is not checked against anything.
        }
        let body = match read_json::<PrepareUpload>(req).await {
            Ok(b) => b,
            Err(r) => return *r,
        };
        let total = match body.check() {
            Ok(t) => t,
            Err(_) => return say(StatusCode::BAD_REQUEST, "bad file list"),
        };
        let Some(info) = body.info.clone().cleaned() else { return say(StatusCode::BAD_REQUEST, "bad device info") };
        let peer = Peer { info: Info { announce: None, ..info }, ip, seen: now_ms() };
        let fp = peer.info.fingerprint.clone();
        // The device is proven when the certificate it showed is the one it names: only then may the
        // user let its texts or files in without asking (*Always from this device*).
        let proven = who.is_some_and(|w| w.eq_ignore_ascii_case(&fp)).then(|| fp.clone());
        // A device this computer trusts is known by its certificate: a sender that names its
        // fingerprint and shows none (or another) is someone else. Its question would carry that
        // device's name, and a text taken from it would be kept as that device's.
        if proven.is_none() && self.trusted(&fp) {
            return say(StatusCode::FORBIDDEN, "this device is known by its certificate, which was not shown");
        }
        let text = proto::text_of(&body);
        let quiet = {
            let mut st = self.st.lock().unwrap();
            if st.blocked.contains(&fp) {
                return say(StatusCode::FORBIDDEN, "blocked");
            }
            let now = now_ms();
            // A session nothing of which moved for a while ends (its device went, or never sent).
            let idle: Vec<String> = st.sessions.iter().filter(|(_, s)| now.saturating_sub(s.touched) > SESSION_IDLE_MS).map(|(k, _)| k.clone()).collect();
            for k in idle {
                if let Some(s) = st.sessions.remove(&k) {
                    if let Some(t) = st.transfers.iter_mut().find(|t| t.id == s.transfer && !matches!(t.state, "done" | "declined" | "cancelled" | "failed")) {
                        t.state = "failed";
                        t.error = Some("the other device stopped sending".into());
                    }
                }
            }
            if st.sessions.values().any(|s| s.peer == fp || s.ip == ip) {
                return say(StatusCode::CONFLICT, "a transfer from this device is going on");
            }
            // A device let in without asking has budget of its own: it asks nobody, and its sixth
            // text in a minute was refused by the asks' (and spent theirs).
            let quiet = proven.as_ref().is_some_and(|fp| if text.is_some() { st.texts_from.contains(fp) } else { st.files_from.contains(fp) });
            let (log, most) = if quiet { (&mut st.quiet, QUIET_PER_MIN) } else { (&mut st.asks, ASKS_PER_MIN) };
            while log.front().is_some_and(|t| now.saturating_sub(*t) > 60_000) {
                log.pop_front();
            }
            if log.len() >= most || (!quiet && st.asking.contains(&ip)) {
                return say(StatusCode::TOO_MANY_REQUESTS, "too many requests");
            }
            let log = if quiet { &mut st.quiet } else { &mut st.asks };
            log.push_back(now);
            st.asking.insert(ip);
            quiet
        };
        let mut asking = Asking { node: self, ip, transfer: None };
        self.add_peer(peer.info.clone(), ip, proven.is_some());
        if let Some(text) = text {
            // A text, not a file: asked, and kept as a message (chat.rs). Its sender is the
            // certificate it showed when it showed one.
            let from = who.unwrap_or(&fp).to_string();
            return self.text_in(&peer.info, &from, text, proven).await;
        }
        if let Some(free) = store::free_space(&self.cfg.downloads).or_else(|| self.cfg.downloads.parent().and_then(store::free_space)) {
            if free < total.saturating_add(64 << 20) {
                return say(StatusCode::INTERNAL_SERVER_ERROR, "not enough space on this computer");
            }
        }
        let files: Vec<TFile> = body.files.values().map(|f| TFile { id: f.id.clone(), name: store::clean_name(&f.file_name), size: f.size, done: 0, path: None, received_id: None }).collect();
        let (tid, _) = self.new_transfer(Dir::In, &peer, files.clone(), "asking");
        asking.transfer = Some(tid.clone());
        // A proven device the user said to take files from is not asked; the rest is as for any:
        // the room checked above, each file whole by its sha256, marked as from elsewhere.
        let yes = quiet || {
            let ask = Ask { from: peer.info.alias.clone(), model: peer.info.device_model.clone(), files: files.iter().map(|f| (f.name.clone(), f.size)).collect(), total, text: None, proven: proven.clone() };
            let answer = tokio::time::timeout(ASK_FOR, (self.cfg.ask)(ask)).await.unwrap_or(Answer::No);
            if let (Answer::Always, Some(fp)) = (answer, &proven) {
                self.st.lock().unwrap().files_from.insert(fp.clone());
            }
            answer.yes()
        };
        // Answered: the guard lets the address go, and no more speaks for the transfer.
        asking.transfer = None;
        drop(asking);
        if !yes {
            self.set_state(&tid, "declined", None);
            return say(StatusCode::FORBIDDEN, "declined");
        }
        let session = proto::random_hex(16);
        let mut tokens = BTreeMap::new();
        let mut map = HashMap::new();
        for (id, f) in body.files {
            let token = proto::random_hex(16);
            tokens.insert(id.clone(), token.clone());
            map.insert(id, (f, token, false));
        }
        self.st.lock().unwrap().sessions.insert(session.clone(), InSession { peer: fp, ip, transfer: tid.clone(), files: map, touched: now_ms() });
        self.set_state(&tid, "receiving", None);
        reply(StatusCode::OK, json!(PrepareUploadAnswer { session_id: session, files: tokens }))
    }

    async fn upload(&self, req: Request<Incoming>, ip: IpAddr, q: &BTreeMap<String, String>) -> Resp {
        let (Some(session), Some(file_id), Some(token)) = (q.get("sessionId"), q.get("fileId"), q.get("token")) else {
            return say(StatusCode::BAD_REQUEST, "missing parameters");
        };
        let (meta, tid, cancel) = {
            let mut st = self.st.lock().unwrap();
            let Some(s) = st.sessions.get_mut(session) else { return say(StatusCode::FORBIDDEN, "no such session") };
            if s.ip != ip {
                return say(StatusCode::FORBIDDEN, "not this session's device");
            }
            let Some((meta, tok, started)) = s.files.get_mut(file_id) else { return say(StatusCode::FORBIDDEN, "no such file") };
            if tok != token || *started {
                return say(StatusCode::FORBIDDEN, "bad token");
            }
            *started = true;
            let meta = meta.clone();
            let tid = s.transfer.clone();
            let cancel = st.transfers.iter().find(|t| t.id == tid).map(|t| t.cancel.clone()).unwrap_or_default();
            (meta, tid, cancel)
        };
        // A transfer that failed ends its session: the device may send again, rather than be
        // told 409 until Glyx restarts. Its other files are not taken.
        let failed = |why: String| {
            self.set_state(&tid, "failed", Some(why));
            self.st.lock().unwrap().sessions.remove(session);
        };
        let mut file = match InFile::create(&self.cfg.downloads, &meta.file_name).await {
            Ok(f) => f,
            Err(e) => {
                failed(e.to_string());
                return say(StatusCode::INTERNAL_SERVER_ERROR, "cannot write the file");
            }
        };
        let mut body = req.into_body();
        loop {
            // A body that stops moving is given up: a phone that left the Wi-Fi with no word.
            let frame = match tokio::time::timeout(IDLE_BODY, body.frame()).await {
                Ok(Some(frame)) => frame,
                Ok(None) => break,
                Err(_) => {
                    file.discard().await;
                    failed("the other device stopped sending".into());
                    return say(StatusCode::REQUEST_TIMEOUT, "nothing came for a minute");
                }
            };
            if cancel.load(Ordering::Relaxed) {
                file.discard().await;
                self.st.lock().unwrap().sessions.remove(session);
                return say(StatusCode::CONFLICT, "cancelled");
            }
            let Ok(frame) = frame else {
                file.discard().await;
                failed("the connection broke".into());
                return say(StatusCode::BAD_REQUEST, "body broke");
            };
            if let Ok(data) = frame.into_data() {
                if file.written + data.len() as u64 > meta.size {
                    file.discard().await;
                    failed("more bytes than announced".into());
                    return say(StatusCode::BAD_REQUEST, "too long");
                }
                if let Err(e) = file.write(&data).await {
                    file.discard().await;
                    failed(e.to_string());
                    return say(StatusCode::INTERNAL_SERVER_ERROR, "cannot write the file");
                }
                self.progress(&tid, file_id, file.written);
            }
        }
        match file.finish(meta.size, meta.sha256.as_deref()).await {
            Ok(path) => {
                let rid = proto::random_hex(8);
                let kept = path.clone();
                let mut st = self.st.lock().unwrap();
                st.received.insert(rid.clone(), path.clone());
                let mut all_done = false;
                if let Some(t) = st.transfers.iter_mut().find(|t| t.id == tid) {
                    if let Some(f) = t.files.iter_mut().find(|f| f.id == *file_id) {
                        f.done = f.size;
                        f.path = Some(path);
                        f.received_id = Some(rid.clone());
                    }
                    all_done = t.files.iter().all(|f| f.received_id.is_some());
                    if all_done {
                        t.state = "done";
                    }
                }
                let news = all_done.then(|| st.transfers.iter().find(|t| t.id == tid)).flatten().map(|t| News::Files {
                    from: t.peer_name.clone(),
                    names: t.files.iter().map(|f| f.name.clone()).collect(),
                    total: t.files.iter().map(|f| f.size).sum(),
                });
                if all_done {
                    st.sessions.remove(session);
                }
                self.event(&mut st, "received", &rid);
                self.event(&mut st, "transfer", &tid);
                drop(st);
                self.cfg.chat.keep_received(&rid, &kept);
                if let Some(n) = news {
                    (self.cfg.news)(n);
                }
                reply(StatusCode::OK, Value::Null)
            }
            Err(store::Finish::Hash) => {
                failed("the file arrived damaged (SHA-256)".into());
                say(StatusCode::UNPROCESSABLE_ENTITY, "sha256 mismatch")
            }
            Err(e) => {
                failed(format!("{e:?}"));
                say(StatusCode::BAD_REQUEST, "incomplete")
            }
        }
    }

    fn cancel_session(&self, session: &str, ip: IpAddr) {
        let tid = {
            let mut st = self.st.lock().unwrap();
            match st.sessions.get(session) {
                Some(s) if s.ip == ip => {
                    let tid = s.transfer.clone();
                    st.sessions.remove(session);
                    if let Some(t) = st.transfers.iter().find(|t| t.id == tid) {
                        t.cancel.store(true, Ordering::Relaxed);
                    }
                    tid
                }
                _ => return,
            }
        };
        self.set_state(&tid, "cancelled", None);
    }

    // ---- Discovery ----

    async fn listen(self: Arc<Self>, sock: Arc<UdpSocket>) {
        let mut buf = vec![0u8; 8192];
        loop {
            let Ok((n, from)) = sock.recv_from(&mut buf).await else { continue };
            if !self.near(from.ip()) {
                continue;
            }
            let Ok(info) = serde_json::from_slice::<Info>(&buf[..n]) else { continue };
            let Some(info) = info.cleaned() else { continue };
            if info.fingerprint == self.me.fingerprint {
                continue;
            }
            // Answered with a register at most once in a while per device and address: a flood
            // of announces (with a made-up source) does not make this computer call a host and
            // port of someone's choosing at each.
            let answer = info.announce == Some(true) && {
                let mut st = self.st.lock().unwrap();
                let (now, key) = (now_ms(), format!("{}@{}", info.fingerprint, from.ip()));
                st.answered.retain(|_, t| now.saturating_sub(*t) < ANSWER_EVERY_MS);
                st.answered.len() < MAX_PEERS && st.answered.insert(key, now).is_none()
            };
            self.add_peer(Info { announce: None, ..info.clone() }, from.ip(), false);
            if answer {
                let node = self.clone();
                let sock = sock.clone();
                tokio::spawn(async move {
                    if node.register_with(from.ip(), info.port, info.protocol == "https").await.is_err() {
                        let mut me = node.me.clone();
                        me.announce = Some(false);
                        let _ = sock.send_to(&serde_json::to_vec(&me).unwrap_or_default(), (proto::GROUP, proto::PORT)).await;
                    }
                });
            }
        }
    }

    /// Tells the group this computer is here; devices answer with a `register`.
    pub async fn announce(&self) {
        let sock = self.udp.lock().unwrap().clone();
        if let Some(sock) = sock {
            let mut me = self.me.clone();
            me.announce = Some(true);
            let bytes = serde_json::to_vec(&me).unwrap_or_default();
            let _ = sock.send_to(&bytes, (proto::GROUP, proto::PORT)).await;
        }
    }

    /// `register` with one device: it learns of this one, and this one of it.
    pub async fn register_with(&self, ip: IpAddr, port: u16, https: bool) -> Result<Info, String> {
        let body = Full::new(Bytes::from(serde_json::to_vec(&self.me).unwrap_or_default())).map_err(|e| match e {}).boxed();
        let (status, bytes) = self.request(&To { ip, port, https, expect: None }, Method::POST, proto::REGISTER, body, Duration::from_secs(3)).await?;
        if !status.is_success() {
            return Err(format!("register: {status}"));
        }
        let info: Info = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let info = info.cleaned().ok_or("register: bad device info")?;
        // Its certificate was not checked here (`expect: None`): what it answered is not proven.
        self.add_peer(info.clone(), ip, false);
        Ok(info)
    }

    /// The /24 of this computer, a `register` to each address, 32 at a time (§4: on a click).
    pub async fn sweep(self: &Arc<Self>) {
        let IpAddr::V4(own) = self.cfg.bind else { return };
        if own.is_loopback() {
            return;
        }
        let [a, b, c, _] = own.octets();
        let sem = Arc::new(tokio::sync::Semaphore::new(32));
        let mut all = Vec::new();
        for d in 1..=254u8 {
            let ip = Ipv4Addr::new(a, b, c, d);
            if ip == own {
                continue;
            }
            let node = self.clone();
            let sem = sem.clone();
            all.push(tokio::spawn(async move {
                let _permit = sem.acquire().await;
                let _ = node.register_with(IpAddr::V4(ip), proto::PORT, true).await;
            }));
        }
        for h in all {
            let _ = h.await;
        }
    }

    // ---- Client ----

    /// One request to a device (`to`), its answer read whole (small JSON only).
    pub(super) async fn request(&self, to: &To<'_>, method: Method, path: &str, body: BoxBody<Bytes, io::Error>, wait: Duration) -> Result<(StatusCode, Bytes), String> {
        let To { ip, port, https, expect: expect_fp } = *to;
        let go = async {
            let tcp = tokio::time::timeout(Duration::from_secs(3), TcpStream::connect((ip, port))).await.map_err(|_| "no answer".to_string())?.map_err(|e| e.to_string())?;
            let req = Request::builder()
                .method(method)
                .uri(path)
                .header(hyper::header::HOST, format!("{ip}:{port}"))
                .header(hyper::header::CONTENT_TYPE, "application/json")
                .body(body)
                .map_err(|e| e.to_string())?;
            let res = if https {
                let connector = tokio_rustls::TlsConnector::from(cert::client_config(&self.identity, expect_fp.map(str::to_string))?);
                let tls = connector.connect(rustls::pki_types::ServerName::IpAddress(ip.into()), tcp).await.map_err(|e| e.to_string())?;
                send_on(TokioIo::new(tls), req).await?
            } else {
                send_on(TokioIo::new(tcp), req).await?
            };
            let status = res.status();
            let bytes = Limited::new(res.into_body(), proto::MAX_JSON).collect().await.map_err(|e| e.to_string())?.to_bytes();
            Ok((status, bytes))
        };
        tokio::time::timeout(wait, go).await.map_err(|_| "timed out".to_string())?
    }

    /// Sends files to a device: asks it (prepare-upload, as long as its user takes to answer),
    /// then up to PARALLEL files at a time. Returns the transfer's id at once; how it goes is in
    /// `transfer` events.
    pub fn send(self: &Arc<Self>, fp: &str, paths: Vec<PathBuf>) -> Result<String, String> {
        let peer = self.peer(fp).ok_or("that device is not around any more")?;
        let mut files = Vec::new();
        for (n, p) in paths.iter().enumerate() {
            let meta = std::fs::metadata(p).map_err(|e| format!("{}: {e}", p.display()))?;
            if !meta.is_file() {
                return Err(format!("{} is not a file", p.display()));
            }
            files.push(TFile { id: format!("f{n}"), name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(), size: meta.len(), done: 0, path: Some(p.clone()), received_id: None });
        }
        if files.is_empty() {
            return Err("no files".into());
        }
        let (tid, cancel) = self.new_transfer(Dir::Out, &peer, files.clone(), "asking");
        let node = self.clone();
        let id = tid.clone();
        let task = tokio::spawn(async move {
            if let Err(e) = node.clone().send_run(&peer, &id, files, cancel.clone()).await {
                let state = if cancel.load(Ordering::Relaxed) { "cancelled" } else if e == "declined" { "declined" } else { "failed" };
                node.set_state(&id, state, if state == "failed" { Some(e) } else { None });
            }
        });
        self.tasks.lock().unwrap().push(task);
        Ok(tid)
    }

    async fn send_run(self: Arc<Self>, peer: &Peer, tid: &str, files: Vec<TFile>, cancel: Arc<AtomicBool>) -> Result<(), String> {
        let mut metas = BTreeMap::new();
        for f in &files {
            let path = f.path.clone().unwrap_or_default();
            let sha = if f.size <= HASH_UP_TO { store::sha256_of(&path).await.ok() } else { None };
            metas.insert(f.id.clone(), FileMeta { id: f.id.clone(), file_name: f.name.clone(), size: f.size, file_type: store::mime_of(&f.name).into(), sha256: sha, preview: None, metadata: None });
        }
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let body = serde_json::to_vec(&json!({ "info": self.me, "files": metas })).unwrap_or_default();
        let body = Full::new(Bytes::from(body)).map_err(|e| match e {}).boxed();
        // The other side's user answers: as long as LocalSend lets them, and a little more.
        let (status, bytes) = self.request(&self.to(peer), Method::POST, proto::PREPARE_UPLOAD, body, Duration::from_secs(150)).await?;
        match status {
            StatusCode::NO_CONTENT => {
                self.set_state(tid, "done", None);
                return Ok(());
            }
            StatusCode::OK => {}
            StatusCode::FORBIDDEN => return Err("declined".into()),
            StatusCode::CONFLICT => return Err("the device is busy with another transfer".into()),
            StatusCode::TOO_MANY_REQUESTS => return Err("the device asks to wait a moment".into()),
            StatusCode::UNAUTHORIZED => return Err("the device asks for a PIN, which Glyx does not send yet".into()),
            s => return Err(format!("the device answered {s}: {}", String::from_utf8_lossy(&bytes).chars().take(120).collect::<String>())),
        }
        let answer: PrepareUploadAnswer = serde_json::from_slice(&bytes).map_err(|e| format!("the device's answer: {e}"))?;
        self.set_state(tid, "sending", None);
        let sem = Arc::new(tokio::sync::Semaphore::new(PARALLEL));
        let mut runs = Vec::new();
        for f in files {
            let Some(token) = answer.files.get(&f.id).cloned() else {
                // The other side did not want this one.
                continue;
            };
            let node = self.clone();
            let sem = sem.clone();
            let session = answer.session_id.clone();
            let cancel = cancel.clone();
            let peer = peer.clone();
            let tid = tid.to_string();
            runs.push(tokio::spawn(async move {
                let _permit = sem.acquire().await;
                node.upload_one(&peer, &tid, &session, &f, &token, cancel).await
            }));
        }
        let mut err = None;
        for r in runs {
            match r.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => err = err.or(Some(e)),
                Err(e) => err = err.or(Some(e.to_string())),
            }
        }
        if cancel.load(Ordering::Relaxed) {
            let q = format!("{}?sessionId={}", proto::CANCEL, answer.session_id);
            let empty = Full::new(Bytes::new()).map_err(|e| match e {}).boxed();
            let _ = self.request(&self.to(peer), Method::POST, &q, empty, Duration::from_secs(3)).await;
            return Err("cancelled".into());
        }
        match err {
            Some(e) => Err(e),
            None => {
                self.set_state(tid, "done", None);
                Ok(())
            }
        }
    }

    async fn upload_one(self: Arc<Self>, peer: &Peer, tid: &str, session: &str, f: &TFile, token: &str, cancel: Arc<AtomicBool>) -> Result<(), String> {
        let path = f.path.clone().unwrap_or_default();
        let file = tokio::fs::File::open(&path).await.map_err(|e| e.to_string())?;
        let sent = Arc::new(AtomicU64::new(0));
        let body = FileBody { file, left: f.size, buf: vec![0u8; 256 * 1024].into_boxed_slice(), sent: sent.clone(), cancel: cancel.clone() }.boxed();
        let q = format!("{}?sessionId={}&fileId={}&token={}", proto::UPLOAD, enc(session), enc(&f.id), enc(token));
        // Progress from the bytes handed to the connection, while it goes.
        let ticker = {
            let sent = sent.clone();
            let tid = tid.to_string();
            let fid = f.id.clone();
            let node = self.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(PROGRESS_MS)).await;
                    node.progress(&tid, &fid, sent.load(Ordering::Relaxed));
                }
            })
        };
        // Large files take long: a minute per 100 MB at the least, never under 10 minutes.
        let wait = Duration::from_secs(600 + f.size / (100 << 20) * 60);
        let res = self.request(&self.to(peer), Method::POST, &q, body, wait).await;
        ticker.abort();
        let _ = ticker.await;
        self.progress(tid, &f.id, sent.load(Ordering::Relaxed));
        let (status, _) = res?;
        if !status.is_success() {
            return Err(match status {
                StatusCode::UNPROCESSABLE_ENTITY => "the file arrived damaged (SHA-256)".into(),
                s => format!("the device answered {s}"),
            });
        }
        Ok(())
    }

    /// Stops a transfer this computer sends or receives.
    pub fn cancel(&self, id: &str) -> bool {
        let found = {
            let mut st = self.st.lock().unwrap();
            let Some(t) = st.transfers.iter().find(|t| t.id == id) else { return false };
            t.cancel.store(true, Ordering::Relaxed);
            let session = st.sessions.iter().find(|(_, s)| s.transfer == id).map(|(k, _)| k.clone());
            if let Some(s) = session {
                st.sessions.remove(&s);
            }
            true
        };
        self.set_state(id, "cancelled", None);
        found
    }
}

/// Where a request goes: the device's address and port, over HTTPS or not, and over HTTPS the
/// SHA-256 its certificate must have (the one it announced), when known.
#[derive(Clone, Copy)]
pub(super) struct To<'a> {
    ip: IpAddr,
    port: u16,
    https: bool,
    expect: Option<&'a str>,
}

impl<'a> To<'a> {
    pub(super) fn peer(p: &'a Peer) -> Self {
        let https = p.info.protocol == "https";
        To { ip: p.ip, port: p.info.port, https, expect: https.then_some(p.info.fingerprint.as_str()) }
    }
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

async fn send_on<I>(io: I, req: Request<BoxBody<Bytes, io::Error>>) -> Result<Response<Incoming>, String>
where
    I: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
{
    let (mut sender, conn) = hyper::client::conn::http1::handshake(io).await.map_err(|e| e.to_string())?;
    tokio::spawn(async move {
        let _ = conn.await;
    });
    sender.send_request(req).await.map_err(|e| e.to_string())
}

/// How long a JSON body may take to come: a few kilobytes on a local network.
const JSON_WAIT: Duration = Duration::from_secs(10);

/// A JSON body of at most MAX_JSON, come within JSON_WAIT; the 400 to answer with when it is not.
/// Without the wait, a device that sent the headers of a request and never its body held one of
/// the few connections served for good, and thirty-two of them stopped the node taking any.
pub(super) async fn read_json<T: serde::de::DeserializeOwned>(req: Request<Incoming>) -> Result<T, Box<Resp>> {
    let body = tokio::time::timeout(JSON_WAIT, Limited::new(req.into_body(), proto::MAX_JSON).collect()).await.map_err(|_| Box::new(say(StatusCode::REQUEST_TIMEOUT, "the body did not come")))?;
    let bytes = body.map_err(|_| Box::new(say(StatusCode::BAD_REQUEST, "body too large or broken")))?.to_bytes();
    serde_json::from_slice(&bytes).map_err(|_| Box::new(say(StatusCode::BAD_REQUEST, "not the JSON expected")))
}

/// LocalSend's group on the port, joined on this computer's adapter (§7.2: that one only).
fn multicast_socket(bind: IpAddr) -> io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, Socket, Type};
    let IpAddr::V4(iface) = bind else { return Err(io::Error::other("IPv4 only")) };
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    s.set_reuse_address(true)?;
    s.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, proto::PORT)).into())?;
    s.join_multicast_v4(&proto::GROUP, &iface)?;
    s.set_multicast_if_v4(&iface)?;
    s.set_multicast_loop_v4(false)?;
    s.set_nonblocking(true)?;
    UdpSocket::from_std(s.into())
}

/// A file as a request body, read in chunks as the connection takes them.
pub(super) struct FileBody {
    file: tokio::fs::File,
    left: u64,
    buf: Box<[u8]>,
    sent: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
}

impl FileBody {
    /// The first `size` bytes of `file`, read as they are taken (share.rs: a download).
    pub(super) fn whole(file: tokio::fs::File, size: u64) -> Self {
        FileBody { file, left: size, buf: vec![0u8; 256 * 1024].into_boxed_slice(), sent: Arc::default(), cancel: Arc::default() }
    }
}

impl Body for FileBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        if self.left == 0 {
            return Poll::Ready(None);
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Poll::Ready(Some(Err(io::Error::other("cancelled"))));
        }
        let this = &mut *self;
        let want = this.buf.len().min(usize::try_from(this.left).unwrap_or(usize::MAX));
        let mut rb = ReadBuf::new(&mut this.buf[..want]);
        match Pin::new(&mut this.file).poll_read(cx, &mut rb) {
            Poll::Pending => Poll::Pending,
            Poll::Ready(Err(e)) => Poll::Ready(Some(Err(e))),
            Poll::Ready(Ok(())) => {
                let n = rb.filled().len();
                if n == 0 {
                    return Poll::Ready(Some(Err(io::Error::from(io::ErrorKind::UnexpectedEof))));
                }
                let data = Bytes::copy_from_slice(rb.filled());
                this.left -= n as u64;
                this.sent.fetch_add(n as u64, Ordering::Relaxed);
                Poll::Ready(Some(Ok(Frame::data(data))))
            }
        }
    }

    fn is_end_stream(&self) -> bool {
        self.left == 0
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}
