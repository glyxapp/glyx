//! Pairing and messages (docs/lan-drop.md §3.3, §5.2): what Glyx computers say to each other on
//! top of LocalSend's files, and text to and from LocalSend devices.
//!
//! - **Who**: a request on Glyx's routes is from the certificate the device showed in TLS (its
//!   SHA-256), never from what a body says. A message is taken only from a paired one.
//! - **Pairing**: both screens show 6 digits made from both certificates and a random value of
//!   each side (proto.rs `pair_code`); each user says they match in a dialog of Windows the host
//!   opens (`Config::confirm`), and each side keeps the other only when both did.
//! - **Kept** in `<state>\chat.json`: the paired devices, messages that came for a plugin whose
//!   page has not taken them yet, and messages waiting for their device to be seen again. At most
//!   7 days and 200 a plugin each way; a page keeps the conversation in its own data.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::{BodyExt as _, Full};
use hyper::body::Incoming;
use hyper::{Method, Request, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::node::{read_json, reply, say, Node, PairAsk, Peer, Resp, PAIRS_PER_MIN};
use super::proto::{self, FileMeta, Info, Message, PairGroup, PairNonce, PairStart, PrepareUpload};

const FILE: &str = "chat.json";
const KEEP_MS: u64 = 7 * 24 * 3600 * 1000;
const MAX_PER_PLUGIN: usize = 200;
/// Received files remembered (so a page opens them after a restart), and pairings in the history.
const MAX_RECEIVED: usize = 1000;
const MAX_HISTORY: usize = 200;
/// How long a user has to compare the codes.
const CONFIRM_FOR: Duration = Duration::from_secs(120);
/// A pairing started and not revealed within this long is dropped.
const PAIR_PENDING_MS: u64 = 150_000;
/// A device is tried for pairing by group at most this often.
const GROUP_RETRY_MS: u64 = 10 * 60 * 1000;
/// How many devices pairing by group is tried with within that time.
const GROUP_TRIES: usize = 64;

/// The proofs of the group's key, bound to both certificates (the asker's first) and the side.
fn group_proof(key: &[u8; 32], side: &str, asker: &str, other: &str) -> String {
    let p = crate::svc::sync::crypto::lan_proof(key, format!("glyx-lan-group\0{side}\0{asker}\0{other}").as_bytes());
    p.iter().map(|b| format!("{b:02x}")).collect()
}

/// Equal, in a time that does not tell where they differ.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
/// The plugin a LocalSend device's text goes to: the built-in app, the only one it can mean.
pub const TEXT_PLUGIN: &str = "glyx.drop";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Paired {
    pub name: String,
    #[serde(default)]
    pub model: Option<String>,
    pub at: u64,
}

/// A message that came, for `plugin`, from the device `from` (its fingerprint).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InMsg {
    pub id: String,
    pub plugin: String,
    pub from: String,
    pub data: Value,
    pub at: u64,
}

/// A message waiting for its device `to`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OutMsg {
    pub id: String,
    pub plugin: String,
    pub to: String,
    pub data: Value,
    pub at: u64,
}

/// A file received whole: where it is now, for `lan.open` after a restart.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Received {
    pub path: PathBuf,
    pub at: u64,
}

/// A pairing made or undone, for Settings › Permissions › Local network.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairEvent {
    pub fp: String,
    pub name: String,
    pub at: u64,
    /// "paired" (by code), "group" (same sync group), "unpaired".
    pub what: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Book {
    #[serde(default)]
    paired: BTreeMap<String, Paired>,
    #[serde(default)]
    inbox: Vec<InMsg>,
    #[serde(default)]
    outbox: Vec<OutMsg>,
    #[serde(default)]
    received: BTreeMap<String, Received>,
    #[serde(default)]
    history: Vec<PairEvent>,
}

/// The paired devices and the messages on their way, of one data folder. Outlives the node
/// (which starts again with each change of the settings).
pub struct Chat {
    dir: PathBuf,
    book: Mutex<Book>,
}

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

fn push_history(b: &mut Book, e: PairEvent) {
    b.history.push(e);
    let over = b.history.len().saturating_sub(MAX_HISTORY);
    b.history.drain(..over);
}

impl Chat {
    pub fn open(dir: &Path) -> Arc<Chat> {
        let book = std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Arc::new(Chat { dir: dir.to_path_buf(), book: Mutex::new(book) })
    }

    fn save(&self, b: &Book) {
        let _ = std::fs::create_dir_all(&self.dir);
        if let Err(e) = crate::files::write_replace(&self.dir.join(FILE), &serde_json::to_vec(b).unwrap_or_default()) {
            log::warn!("lan: chat not saved: {e}");
        }
    }

    fn change<R>(&self, f: impl FnOnce(&mut Book) -> R) -> R {
        let mut b = self.book.lock().unwrap();
        let now = now_ms();
        b.inbox.retain(|m| now.saturating_sub(m.at) < KEEP_MS);
        b.outbox.retain(|m| now.saturating_sub(m.at) < KEEP_MS);
        let r = f(&mut b);
        self.save(&b);
        r
    }

    pub fn paired(&self) -> BTreeMap<String, Paired> {
        self.book.lock().unwrap().paired.clone()
    }

    pub fn is_paired(&self, fp: &str) -> bool {
        self.book.lock().unwrap().paired.contains_key(fp)
    }

    pub fn pair(&self, fp: &str, info: &Info) {
        self.pair_as(fp, info, "paired");
    }

    /// Paired, and how (`PairEvent::what`): kept in the history.
    pub fn pair_as(&self, fp: &str, info: &Info, what: &str) {
        self.change(|b| {
            b.paired.insert(fp.to_string(), Paired { name: info.alias.clone(), model: info.device_model.clone(), at: now_ms() });
            push_history(b, PairEvent { fp: fp.to_string(), name: info.alias.clone(), at: now_ms(), what: what.into() });
        });
    }

    /// Forgets a device, and what waited for it. Whether it was paired.
    pub fn unpair(&self, fp: &str) -> bool {
        self.change(|b| {
            b.outbox.retain(|m| m.to != fp);
            let gone = b.paired.remove(fp);
            if let Some(p) = &gone {
                push_history(b, PairEvent { fp: fp.to_string(), name: p.name.clone(), at: now_ms(), what: "unpaired".into() });
            }
            gone.is_some()
        })
    }

    /// The pairings made and undone, newest first.
    pub fn history(&self) -> Vec<PairEvent> {
        self.book.lock().unwrap().history.iter().rev().cloned().collect()
    }

    /// A file received whole, under the id pages know it by.
    pub fn keep_received(&self, id: &str, path: &Path) {
        self.change(|b| {
            b.received.insert(id.to_string(), Received { path: path.to_path_buf(), at: now_ms() });
            while b.received.len() > MAX_RECEIVED {
                let oldest = b.received.iter().min_by_key(|(_, r)| r.at).map(|(k, _)| k.clone()).unwrap_or_default();
                b.received.remove(&oldest);
            }
        });
    }

    pub fn received_path(&self, id: &str) -> Option<PathBuf> {
        self.book.lock().unwrap().received.get(id).map(|r| r.path.clone())
    }

    /// The name a paired device is kept under.
    pub fn paired_name(&self, fp: &str) -> Option<String> {
        self.book.lock().unwrap().paired.get(fp).map(|p| p.name.clone())
    }

    /// A paired device seen under a new name: the name it has now.
    pub fn rename(&self, fp: &str, name: &str) {
        if self.book.lock().unwrap().paired.get(fp).is_some_and(|p| p.name != name) {
            self.change(|b| {
                if let Some(p) = b.paired.get_mut(fp) {
                    p.name = name.to_string();
                }
            });
        }
    }

    /// Keeps a message that came. False when it came already (the sender tried again).
    pub fn push_in(&self, m: InMsg) -> bool {
        self.change(|b| {
            if b.inbox.iter().any(|x| x.id == m.id && x.from == m.from) {
                return false;
            }
            let plugin = m.plugin.clone();
            b.inbox.push(m);
            while b.inbox.iter().filter(|x| x.plugin == plugin).count() > MAX_PER_PLUGIN {
                let i = b.inbox.iter().position(|x| x.plugin == plugin).unwrap_or(0);
                b.inbox.remove(i);
            }
            true
        })
    }

    /// What came for `plugin`, taken: its page keeps it from now on.
    pub fn take_in(&self, plugin: &str) -> Vec<InMsg> {
        if !self.book.lock().unwrap().inbox.iter().any(|m| m.plugin == plugin) {
            return Vec::new();
        }
        self.change(|b| {
            let (mine, rest) = std::mem::take(&mut b.inbox).into_iter().partition(|m| m.plugin == plugin);
            b.inbox = rest;
            mine
        })
    }

    pub fn queue_out(&self, m: OutMsg) -> Result<(), String> {
        self.change(|b| {
            if b.outbox.iter().filter(|x| x.plugin == m.plugin).count() >= MAX_PER_PLUGIN {
                return Err("too many messages wait for their devices".to_string());
            }
            b.outbox.push(m);
            Ok(())
        })
    }

    pub fn out_for(&self, fp: &str) -> Vec<OutMsg> {
        self.book.lock().unwrap().outbox.iter().filter(|m| m.to == fp).cloned().collect()
    }

    pub fn done_out(&self, id: &str) {
        self.change(|b| b.outbox.retain(|m| m.id != id));
    }
}

/// A pairing a device started here, until it shows its value.
#[derive(Debug, Clone)]
pub struct PendingPair {
    info: Info,
    commit: String,
    nonce: String,
    at: u64,
}

/// Why a message did not go.
enum Fail {
    /// The device said no: it is not sent again.
    Refused(String),
    /// Not reached: it waits.
    Unreachable,
}

fn body(v: &impl Serialize) -> http_body_util::combinators::BoxBody<Bytes, std::io::Error> {
    Full::new(Bytes::from(serde_json::to_vec(v).unwrap_or_default())).map_err(|e| match e {}).boxed()
}

impl Node {
    pub fn chat(&self) -> &Arc<Chat> {
        &self.cfg.chat
    }

    /// A Glyx computer: it speaks pairing and messages.
    pub fn is_glyx(p: &Peer) -> bool {
        p.info.device_model.as_deref() == Some(proto::GLYX_MODEL)
    }

    // ---- Server ----

    pub(super) async fn pair_start(&self, req: Request<Incoming>, ip: IpAddr, who: Option<&str>) -> Resp {
        let Some(who) = who else { return say(StatusCode::FORBIDDEN, "show your certificate") };
        let body = match read_json::<PairStart>(req).await {
            Ok(b) => b,
            Err(r) => return *r,
        };
        let Some(info) = body.info.cleaned().filter(|i| i.fingerprint == who) else { return say(StatusCode::FORBIDDEN, "not your certificate") };
        if self.st.lock().unwrap().blocked.contains(who) {
            return say(StatusCode::FORBIDDEN, "blocked");
        }
        if body.commit.len() != 64 {
            return say(StatusCode::BAD_REQUEST, "bad commit");
        }
        let nonce = proto::random_hex(16);
        {
            let mut st = self.st.lock().unwrap();
            let now = now_ms();
            st.pairing.retain(|_, p| now.saturating_sub(p.at) < PAIR_PENDING_MS);
            // At most a few pairings a minute in all, counted as they start: each can put a
            // question on screen, and a device with a new certificate each time is never blocked.
            while st.pair_asks.front().is_some_and(|t| now.saturating_sub(*t) > 60_000) {
                st.pair_asks.pop_front();
            }
            if st.pairing.len() >= 4 || st.pair_asks.len() >= PAIRS_PER_MIN {
                return say(StatusCode::TOO_MANY_REQUESTS, "too many pairings at once");
            }
            st.pair_asks.push_back(now);
            st.pairing.insert(who.to_string(), PendingPair { info: info.clone(), commit: body.commit, nonce: nonce.clone(), at: now });
        }
        let proven = who.eq_ignore_ascii_case(&info.fingerprint);
        self.add_peer(Info { announce: None, ..info }, ip, proven);
        reply(StatusCode::OK, json!(PairNonce { nonce }))
    }

    /// The asker's value: the code, put to this computer's user. 204 when they say it matches.
    pub(super) async fn pair_reveal(&self, req: Request<Incoming>, who: Option<&str>) -> Resp {
        let Some(who) = who else { return say(StatusCode::FORBIDDEN, "show your certificate") };
        let body = match read_json::<PairNonce>(req).await {
            Ok(b) => b,
            Err(r) => return *r,
        };
        let p = {
            let mut st = self.st.lock().unwrap();
            // One pairing's question on screen at a time: the next waits for a later try.
            if st.pair_shown {
                return say(StatusCode::TOO_MANY_REQUESTS, "another pairing is being answered");
            }
            let Some(p) = st.pairing.remove(who) else { return say(StatusCode::FORBIDDEN, "no pairing started") };
            if proto::commit(&body.nonce) != p.commit {
                return say(StatusCode::FORBIDDEN, "the value is not the one committed to");
            }
            st.pair_shown = true;
            p
        };
        // However the question ends, the asker gone included (this future is dropped then).
        struct Shown<'a>(&'a Node);
        impl Drop for Shown<'_> {
            fn drop(&mut self) {
                self.0.st.lock().unwrap().pair_shown = false;
            }
        }
        let _shown = Shown(self);
        let code = proto::pair_code(who, &self.me.fingerprint, &body.nonce, &p.nonce);
        let ask = PairAsk { name: p.info.alias.clone(), code, asking: false };
        let yes = tokio::time::timeout(CONFIRM_FOR, (self.cfg.confirm)(ask)).await.unwrap_or(false);
        if !yes {
            return say(StatusCode::FORBIDDEN, "declined");
        }
        self.cfg.chat.pair(who, &p.info);
        self.notify_peers(who);
        reply(StatusCode::NO_CONTENT, Value::Null)
    }

    /// The asker's user did not say the code matches (Cancel, or its time ran out) after this
    /// computer's did: this side lets go of the pairing it kept in `pair_reveal`. It answers there
    /// before the asker's user has answered, and kept the asker paired whatever came next: it
    /// took the asker's messages while its own to the asker were refused "not paired". Asked by
    /// the computer the pairing is with, by its certificate; a computer may always be forgotten
    /// at its own word.
    pub(super) fn pair_undo(&self, who: Option<&str>) -> Resp {
        let Some(who) = who else { return say(StatusCode::FORBIDDEN, "show your certificate") };
        if self.cfg.chat.unpair(who) {
            self.notify_peers(who);
        }
        reply(StatusCode::NO_CONTENT, Value::Null)
    }

    /// Pairing by group (§3.4): the asker shows it holds this group's LAN key, bound to both
    /// certificates; this side answers with its own proof and keeps it paired.
    pub(super) async fn pair_group_in(&self, req: Request<Incoming>, who: Option<&str>) -> Resp {
        let Some(who) = who else { return say(StatusCode::FORBIDDEN, "show your certificate") };
        let body = match read_json::<PairGroup>(req).await {
            Ok(b) => b,
            Err(r) => return *r,
        };
        let Some(info) = body.info.cleaned().filter(|i| i.fingerprint == who) else { return say(StatusCode::FORBIDDEN, "not your certificate") };
        if self.st.lock().unwrap().blocked.contains(who) {
            return say(StatusCode::FORBIDDEN, "blocked");
        }
        let Some(key) = (self.cfg.group)() else { return say(StatusCode::NOT_FOUND, "not in a sync group") };
        if !same(&body.proof, &group_proof(&key, "a", who, &self.me.fingerprint)) {
            return say(StatusCode::FORBIDDEN, "not of this group");
        }
        if !self.cfg.chat.is_paired(who) {
            self.cfg.chat.pair_as(who, &info, "group");
            self.notify_peers(who);
        }
        reply(StatusCode::OK, json!({ "proof": group_proof(&key, "b", who, &self.me.fingerprint) }))
    }

    /// Tries pairing by group with a Glyx computer found and not paired, now and then, while this
    /// computer syncs (§3.4). Nothing is asked of the user: both are theirs.
    pub(super) fn try_group(&self, fp: &str) {
        if (self.cfg.group)().is_none() {
            return;
        }
        let Some(p) = self.peer(fp).filter(Self::is_glyx) else { return };
        {
            let mut st = self.st.lock().unwrap();
            let now = now_ms();
            // Each try is a connection to the address and port the device announced: tried
            // once in a while per device, and for a few devices at a time. A flood of announces
            // under made-up fingerprints would otherwise open one at each, to a host of the
            // sender's choosing, and fill this list without end.
            st.group_tried.retain(|_, t| now.saturating_sub(*t) < GROUP_RETRY_MS);
            if st.blocked.contains(fp) || st.group_tried.contains_key(fp) || st.group_tried.len() >= GROUP_TRIES {
                return;
            }
            st.group_tried.insert(fp.to_string(), now);
        }
        let Some(node) = self.self_ref.get().and_then(std::sync::Weak::upgrade) else { return };
        tokio::spawn(async move {
            if let Err(e) = node.pair_group(&p).await {
                log::debug!("lan: not paired by group with {}: {e}", p.info.alias);
            }
        });
    }

    /// Pairs with `p` by the group's key; Ok(true) when both proved it.
    pub async fn pair_group(&self, p: &Peer) -> Result<bool, String> {
        let key = (self.cfg.group)().ok_or("this computer does not sync")?;
        let fp = &p.info.fingerprint;
        let ask = PairGroup { info: self.me.clone(), proof: group_proof(&key, "a", &self.me.fingerprint, fp) };
        let (status, bytes) = self.request(&self.to(p), Method::POST, proto::PAIR_GROUP, body(&ask), Duration::from_secs(8)).await?;
        if status != StatusCode::OK {
            return Err(format!("it answered {status}"));
        }
        let theirs: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let proof = theirs.get("proof").and_then(Value::as_str).unwrap_or("");
        if !same(proof, &group_proof(&key, "b", &self.me.fingerprint, fp)) {
            return Err("its answer does not prove the group's key".into());
        }
        if !self.cfg.chat.is_paired(fp) {
            self.cfg.chat.pair_as(fp, &p.info, "group");
            self.notify_peers(fp);
            self.flush(fp);
        }
        Ok(true)
    }

    pub(super) async fn message_in(&self, req: Request<Incoming>, who: Option<&str>) -> Resp {
        let Some(who) = who.filter(|w| self.cfg.chat.is_paired(w)) else { return say(StatusCode::FORBIDDEN, "not paired") };
        let m = match read_json::<Message>(req).await {
            Ok(m) => m,
            Err(r) => return *r,
        };
        if m.id.is_empty() || m.id.len() > 64 || m.plugin.len() > 128 {
            return say(StatusCode::BAD_REQUEST, "bad message");
        }
        if !(self.cfg.accepts)(&m.plugin) {
            return say(StatusCode::NOT_FOUND, "no such app here, or it may not take messages");
        }
        let plugin = m.plugin.clone();
        let id = m.id.clone();
        // The built-in app's text is said to the user; another app's message is its own to tell.
        let text = (plugin == TEXT_PLUGIN).then(|| m.data.get("text").and_then(Value::as_str).map(String::from)).flatten();
        if self.cfg.chat.push_in(InMsg { id: m.id, plugin: m.plugin, from: who.to_string(), data: m.data, at: m.at.min(now_ms()) }) {
            self.event_for("message", &id, Some(&plugin), None);
            if let Some(text) = text {
                let from = self.cfg.chat.paired().get(who).map(|p| p.name.clone()).unwrap_or_default();
                (self.cfg.news)(super::node::News::Message { from, text });
            }
        }
        reply(StatusCode::NO_CONTENT, Value::Null)
    }

    /// A LocalSend text (`proto::text_of`), put to the user like a file: kept as a message for
    /// the built-in app when they take it. 204, as LocalSend's app answers a text. `proven`: the
    /// device's fingerprint when the certificate it showed is the one it names. A proven device
    /// the user said to take texts from (*Always from this device*, Settings › Local network) is
    /// not asked: its text goes in, told as a notification while Glyx is not in front.
    pub(super) async fn text_in(&self, info: &Info, who: &str, text: String, proven: Option<String>) -> Resp {
        let quiet = proven.as_ref().is_some_and(|fp| self.st.lock().unwrap().texts_from.contains(fp));
        if !quiet {
            let ask = super::node::Ask { from: info.alias.clone(), model: info.device_model.clone(), files: Vec::new(), total: 0, text: Some(text.clone()), proven: proven.clone() };
            let answer = tokio::time::timeout(super::node::ASK_FOR, (self.cfg.ask)(ask)).await.unwrap_or(super::node::Answer::No);
            match (answer, proven) {
                (super::node::Answer::No, _) => return say(StatusCode::FORBIDDEN, "declined"),
                (super::node::Answer::Always, Some(fp)) => {
                    self.st.lock().unwrap().texts_from.insert(fp);
                }
                _ => {}
            }
        }
        let id = proto::random_hex(8);
        if self.cfg.chat.push_in(InMsg { id: id.clone(), plugin: TEXT_PLUGIN.into(), from: who.to_string(), data: json!({ "text": text.clone() }), at: now_ms() }) {
            self.event_for("message", &id, Some(TEXT_PLUGIN), None);
            if quiet {
                (self.cfg.news)(super::node::News::Message { from: info.alias.clone(), text });
            }
        }
        reply(StatusCode::NO_CONTENT, Value::Null)
    }

    // ---- Client ----

    /// Pairs with a Glyx computer: both users see the code and say it matches. Ok(true) when both
    /// did; Ok(false) when this one's user did not; Err when the other refused or was not reached.
    pub async fn pair(&self, fp: &str) -> Result<bool, String> {
        let peer = self.peer(fp).ok_or("that device is not around any more")?;
        if !Self::is_glyx(&peer) {
            return Err("only two Glyx computers pair".into());
        }
        let mine = proto::random_hex(16);
        let start = PairStart { info: self.me.clone(), commit: proto::commit(&mine) };
        let to = self.to(&peer);
        let (status, bytes) = self.request(&to, Method::POST, proto::PAIR_START, body(&start), Duration::from_secs(10)).await?;
        match status {
            StatusCode::OK => {}
            StatusCode::NOT_FOUND => return Err("that computer's Glyx does not pair yet (update it)".into()),
            StatusCode::FORBIDDEN => return Err("that computer did not take it".into()),
            StatusCode::TOO_MANY_REQUESTS => return Err("that computer is pairing with others; try again in a moment".into()),
            s => return Err(format!("that computer answered {s}")),
        }
        let theirs: PairNonce = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let code = proto::pair_code(&self.me.fingerprint, fp, &mine, &theirs.nonce);
        // The other user is asked as soon as it has the value; this one at the same time.
        let reveal = self.request(&to, Method::POST, proto::PAIR_REVEAL, body(&PairNonce { nonce: mine }), CONFIRM_FOR + Duration::from_secs(10));
        let here = tokio::time::timeout(CONFIRM_FOR, (self.cfg.confirm)(PairAsk { name: peer.info.alias.clone(), code, asking: true }));
        let (there, here) = tokio::join!(reveal, here);
        let here = here.unwrap_or(false);
        let there = match there {
            Ok((s, _)) if s.is_success() => Ok(()),
            Ok((StatusCode::FORBIDDEN, _)) => Err("the other computer did not confirm the code".to_string()),
            Ok((s, _)) => Err(format!("that computer answered {s}")),
            Err(e) => Err(e),
        };
        match (here, there) {
            (true, Ok(())) => {
                self.cfg.chat.pair(fp, &peer.info);
                self.notify_peers(fp);
                self.flush(fp);
                Ok(true)
            }
            (false, there) => {
                // The other side's user confirmed and that computer keeps this one: it is told
                // to let go, so neither keeps the other (a Glyx before this route answers 404,
                // and stays as it was).
                if there.is_ok() {
                    let _ = self.request(&to, Method::POST, proto::PAIR_UNDO, body(&json!({})), Duration::from_secs(10)).await;
                }
                Ok(false)
            }
            (true, Err(e)) => Err(e),
        }
    }

    pub fn unpair(&self, fp: &str) -> bool {
        let was = self.cfg.chat.unpair(fp);
        self.notify_peers(fp);
        was
    }

    /// Sends `data` to `plugin` on the device: `"delivered"`, or `"queued"` when the device is not
    /// reached now (it goes when the device is seen again). A LocalSend device takes `{ text }`
    /// only, as a text its user is asked to take.
    pub async fn message(&self, fp: &str, plugin: &str, data: Value) -> Result<(String, &'static str), String> {
        let id = proto::random_hex(8);
        let peer = self.peer(fp);
        if let Some(p) = peer.as_ref().filter(|p| !Self::is_glyx(p)) {
            // A LocalSend device has no pairing: a text to it is the user's, from Send on LAN, not
            // a widget's (which could push them to every phone around under this computer's name).
            if plugin != TEXT_PLUGIN {
                return Err("only Send on LAN sends texts to a device with LocalSend; pair with a Glyx computer to message it".into());
            }
            let text = data.get("text").and_then(Value::as_str).filter(|t| !t.trim().is_empty()).ok_or("this device takes text only")?;
            self.send_text(p, text).await?;
            return Ok((id, "delivered"));
        }
        if !self.cfg.chat.is_paired(fp) {
            return Err("pair with that computer first".into());
        }
        let m = Message { plugin: plugin.to_string(), id: id.clone(), data, at: now_ms() };
        if serde_json::to_vec(&m).map_or(0, |v| v.len()) > proto::MAX_JSON {
            return Err("message too large (64 KB at most)".into());
        }
        if let Some(p) = &peer {
            match self.deliver(p, &m).await {
                Ok(()) => return Ok((id, "delivered")),
                Err(Fail::Refused(why)) => return Err(why),
                Err(Fail::Unreachable) => {}
            }
        }
        self.cfg.chat.queue_out(OutMsg { id: id.clone(), plugin: m.plugin, to: fp.to_string(), data: m.data, at: m.at })?;
        Ok((id, "queued"))
    }

    async fn deliver(&self, p: &Peer, m: &Message) -> Result<(), Fail> {
        match self.request(&self.to(p), Method::POST, proto::MESSAGE, body(m), Duration::from_secs(8)).await {
            Ok((s, _)) if s.is_success() => Ok(()),
            Ok((StatusCode::FORBIDDEN, _)) => Err(Fail::Refused("that computer does not have this one as paired any more".into())),
            Ok((StatusCode::NOT_FOUND, _)) => Err(Fail::Refused("that computer does not have this app, or turned its messages off".into())),
            Ok((s, _)) if s.is_client_error() => Err(Fail::Refused(format!("that computer answered {s}"))),
            _ => Err(Fail::Unreachable),
        }
    }

    /// What waited for `fp`, sent now it is seen; each one sent or refused is told (`sent`).
    pub(super) fn flush(&self, fp: &str) {
        let waiting = self.cfg.chat.out_for(fp);
        if waiting.is_empty() || !self.flushing.lock().unwrap().insert(fp.to_string()) {
            return;
        }
        let Some(node) = self.self_ref.get().and_then(std::sync::Weak::upgrade) else { return };
        let fp = fp.to_string();
        tokio::spawn(async move {
            if let Some(p) = node.peer(&fp) {
                for o in waiting {
                    let m = Message { plugin: o.plugin.clone(), id: o.id.clone(), data: o.data, at: o.at };
                    match node.deliver(&p, &m).await {
                        Ok(()) => {
                            node.cfg.chat.done_out(&o.id);
                            node.event_for("sent", &o.id, Some(&o.plugin), Some("delivered"));
                        }
                        Err(Fail::Refused(why)) => {
                            node.cfg.chat.done_out(&o.id);
                            node.event_for("sent", &o.id, Some(&o.plugin), Some(&format!("failed: {why}")));
                        }
                        Err(Fail::Unreachable) => break,
                    }
                }
            }
            node.flushing.lock().unwrap().remove(&fp);
        });
    }

    /// Text to a LocalSend device: one text "file" with the words as its preview, as its app
    /// sends text. Its user is asked; 204 is taken. A device that wants the bytes gets them.
    async fn send_text(&self, p: &Peer, text: &str) -> Result<(), String> {
        let text: String = text.chars().take(proto::MAX_TEXT).collect();
        let meta = FileMeta { id: "t".into(), file_name: "message.txt".into(), size: text.len() as u64, file_type: "text/plain".into(), sha256: None, preview: Some(text.clone()), metadata: None };
        let prep = PrepareUpload { info: self.me.clone(), files: BTreeMap::from([("t".to_string(), meta)]) };
        let to = self.to(p);
        let (status, bytes) = self.request(&to, Method::POST, proto::PREPARE_UPLOAD, body(&prep), Duration::from_secs(150)).await?;
        match status {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::OK => {
                let a: proto::PrepareUploadAnswer = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                let token = a.files.get("t").ok_or("the device took no text")?;
                let enc = |s: &str| -> String { url::form_urlencoded::byte_serialize(s.as_bytes()).collect() };
                let q = format!("{}?sessionId={}&fileId=t&token={}", proto::UPLOAD, enc(&a.session_id), enc(token));
                let raw = Full::new(Bytes::from(text.into_bytes())).map_err(|e| match e {}).boxed();
                let (s, _) = self.request(&to, Method::POST, &q, raw, Duration::from_secs(30)).await?;
                if s.is_success() {
                    Ok(())
                } else {
                    Err(format!("the device answered {s}"))
                }
            }
            StatusCode::FORBIDDEN => Err("declined".into()),
            StatusCode::TOO_MANY_REQUESTS | StatusCode::CONFLICT => Err("the device is busy; try again in a moment".into()),
            s => Err(format!("the device answered {s}")),
        }
    }

    fn notify_peers(&self, fp: &str) {
        let mut st = self.st.lock().unwrap();
        self.event(&mut st, "peers", fp);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_book_keeps_what_it_should_and_forgets_on_unpair() {
        let d = std::env::temp_dir().join(format!("glyx-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let c = Chat::open(&d);
        let info: Info = serde_json::from_value(json!({ "alias": "B", "fingerprint": "bbbbbbbbbbbb" })).unwrap();
        c.pair("bbbbbbbbbbbb", &info);
        let msg = |id: &str| InMsg { id: id.into(), plugin: "p".into(), from: "bbbbbbbbbbbb".into(), data: json!({ "text": id }), at: now_ms() };
        assert!(c.push_in(msg("1")));
        assert!(!c.push_in(msg("1")), "the same message twice is one");
        c.queue_out(OutMsg { id: "o".into(), plugin: "p".into(), to: "bbbbbbbbbbbb".into(), data: json!(1), at: now_ms() }).unwrap();
        // Read again from the file: all there.
        let c2 = Chat::open(&d);
        assert!(c2.is_paired("bbbbbbbbbbbb"));
        assert_eq!(c2.take_in("other").len(), 0);
        assert_eq!(c2.take_in("p").len(), 1);
        assert_eq!(c2.take_in("p").len(), 0, "taken once");
        assert_eq!(c2.out_for("bbbbbbbbbbbb").len(), 1);
        assert!(c2.unpair("bbbbbbbbbbbb"));
        assert!(c2.out_for("bbbbbbbbbbbb").is_empty(), "nothing waits for a device no longer paired");
        // Old messages go.
        let old = InMsg { at: now_ms() - KEEP_MS - 1, ..msg("2") };
        c2.push_in(old);
        assert!(c2.take_in("p").is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
