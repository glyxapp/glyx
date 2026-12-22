//! This computer's side of the server (crates/sync-server, docs/sync.md §9): calls signed by
//! the device's key, the blocks' transport over them, and what makes a computer a member of a
//! group: making one, coming in by an invite, the recovery key or an account, inviting,
//! removing a computer and moving the space's key on.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::crypto::{self, b64, unb64, AgreeKey, Kdf, SignKey, SpaceKey, SpaceKeys};
use super::transport::{Change, Failure, Many, PutError, Transport};

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// Runs a call to its end on the host's async runtime. Never from one of its own threads: the
/// sync service calls from a thread of its own, and commands from a blocking one.
fn wait<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

/// How long the server may stay silent in a call before the line is taken for dead: a
/// connection that hangs (a router that drops packets, a laptop that woke on another network)
/// answers nothing and closes nothing, and a round holds the service while it waits.
const SILENT: Duration = Duration::from_secs(if cfg!(test) { 5 } else { 20 });
/// The slowest line a block is still sent over, in bytes a second: what a large block's time
/// limit is worked out from.
const SLOWEST: u64 = 16 * 1024;

/// A server, by its address.
pub struct Server {
    base: String,
    /// For calls the server answers at once: gives up after `SILENT` without a byte.
    http: reqwest::Client,
    /// For calls that take their time by design (a wait for the next change, a large block
    /// sent): each with a limit of its own.
    patient: reqwest::Client,
    /// The server's clock less this computer's, in ms, as last measured: a call's time is the
    /// server's, so a computer whose clock is off still signs calls the server takes.
    offset: AtomicI64,
    /// Whether the server's clock was read at all (before the first signed call).
    measured: AtomicBool,
    /// How long the server said to wait before it takes signed calls (it has just started).
    settle: AtomicI64,
    /// What the server last said of the group beside its blocks: the count of the changes of
    /// who is in it, and whether its key is to move on (a computer was removed from the web).
    news: std::sync::Mutex<(Option<u64>, bool)>,
    /// The server said this computer was removed and asked to erase what it synced (`ERASE`):
    /// the proof of that order it gave with it, Null when it gave none. The server's word alone
    /// erases nothing: the member checks the proof (`Member::erase_asked`).
    erase: std::sync::Mutex<Option<Value>>,
}

/// What signs this computer's calls.
pub struct Signer {
    pub device: String,
    pub key: SignKey,
}

/// A reply: its status, the number of the block it carries (`x-glyx-seq`), how many seconds
/// the server said to wait before asking again (`Retry-After`), and its body.
struct Reply {
    status: u16,
    seq: Option<u64>,
    retry: Option<u64>,
    /// `Content-Length`, which a HEAD's answer has with no body.
    size: Option<u64>,
    body: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }

    /// The body of a call that went through, or why it did not, in the server's words.
    fn ok(self) -> Result<Value, Failure> {
        if (200..300).contains(&self.status) {
            return Ok(self.json());
        }
        Err(refusal(&self))
    }
}

fn refusal(r: &Reply) -> Failure {
    let v = r.json();
    match v.get("code").and_then(Value::as_str) {
        Some("REMOVED") => Failure::Removed,
        // Removed, and asked to erase what it synced: `Server::erase` says the second part.
        Some("ERASE") => Failure::Removed,
        Some("QUOTA") => Failure::Full(v.get("message").and_then(Value::as_str).unwrap_or("the group is full").to_string()),
        // A login tried with too many wrong passwords lately: the server checks none for it until
        // the time it gives, which grows with each wrong one, a minute at most.
        _ if r.status == 429 && r.retry.is_some() => {
            let secs = r.retry.unwrap_or(1).max(1);
            // Two whole sentences, so the shell can say each in its language (src/locales/vi/host.js).
            Failure::Refused(match secs {
                1 => "Too many wrong passwords were tried for this login lately. Try again in a second.".into(),
                _ => format!("Too many wrong passwords were tried for this login lately. Try again in {secs} seconds."),
            })
        }
        _ => Failure::Refused(v.get("message").and_then(Value::as_str).map_or_else(|| format!("the server answered {}", r.status), String::from)),
    }
}

/// A debug build takes one more certificate authority from the file `GLYX_SYNC_CA` names (PEM):
/// what lets a smoke run reach a test proxy with a certificate of its own making without
/// touching the certificates Windows trusts. A release build trusts what Windows trusts, no more.
fn trusting(builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    #[cfg(debug_assertions)]
    if let Some(cert) = std::env::var_os("GLYX_SYNC_CA").and_then(|p| std::fs::read(p).ok()).and_then(|pem| reqwest::Certificate::from_pem(&pem).ok()) {
        return builder.tls_certs_merge([cert]);
    }
    builder
}

/// An address as typed, made one the server is called at: `https://` unless it says otherwise,
/// no slash at its end. Plain `http://` only for this computer and private networks.
pub fn address(typed: &str) -> Result<String, String> {
    let t = typed.trim().trim_end_matches('/');
    if t.is_empty() {
        return Err("Type the address of a sync server.".into());
    }
    let url = if t.contains("://") { t.to_string() } else { format!("https://{t}") };
    let parsed = reqwest::Url::parse(&url).map_err(|_| format!("{typed} is not an address."))?;
    let host = parsed.host_str().unwrap_or("");
    let private = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|ip| match ip {
        std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        std::net::IpAddr::V6(v6) => v6.is_loopback(),
    });
    match parsed.scheme() {
        "https" => Ok(url),
        "http" if private => Ok(url),
        "http" => Err("A sync server on the Internet is reached by https. Plain http is for this computer and your own network.".into()),
        _ => Err(format!("{typed} is not an address.")),
    }
}

impl Server {
    pub fn new(base: &str) -> Result<Arc<Self>, String> {
        let builder = || trusting(crate::svc::net::client_builder().connect_timeout(Duration::from_secs(10)));
        let http = builder().read_timeout(SILENT).build().map_err(|e| e.to_string())?;
        let patient = builder().build().map_err(|e| e.to_string())?;
        Ok(Arc::new(Server { base: address(base)?, http, patient, offset: AtomicI64::new(0), measured: AtomicBool::new(false), settle: AtomicI64::new(0), news: std::sync::Mutex::default(), erase: std::sync::Mutex::default() }))
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    fn call(&self, method: &str, path: &str, body: Option<Vec<u8>>, signer: Option<&Signer>, extra: &[(&str, String)]) -> Result<Reply, Failure> {
        let body = body.unwrap_or_default();
        // How long the server holds the call on purpose (`changes?wait=`), and how long the
        // body takes on a slow line: past `SILENT`, the call gets a limit of its own.
        let held = path.split_once("wait=").and_then(|(_, w)| w.split('&').next()?.parse::<u64>().ok()).unwrap_or(0);
        let sending = body.len() as u64 / SLOWEST;
        let patient = held + sending > 0;
        let client = if patient { &self.patient } else { &self.http };
        let mut req = client.request(reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| Failure::Refused(e.to_string()))?, format!("{}{path}", self.base));
        if patient {
            req = req.timeout(SILENT + Duration::from_secs(held + sending));
        }
        if let Some(s) = signer {
            // Signed with the server's time, so read once before the first call that needs it.
            if !self.measured.load(Ordering::Relaxed) {
                self.info()?;
            }
            let time = (now_ms() as i64 + self.offset.load(Ordering::Relaxed)).max(0) as u64;
            let nonce = crypto::hex(&crypto::random::<16>());
            let input = format!("{method}\n{path}\n{}\n{time}\n{nonce}", crypto::sha256_hex(&body));
            req = req.header("x-glyx-device", &s.device).header("x-glyx-time", time.to_string()).header("x-glyx-nonce", nonce).header("x-glyx-sig", b64(&s.key.sign(input.as_bytes())));
        }
        for (k, v) in extra {
            req = req.header(*k, v);
        }
        if !body.is_empty() {
            req = req.body(body);
        }
        wait(async move {
            let res = req.send().await.map_err(|e| Failure::Offline(e.to_string()))?;
            let status = res.status().as_u16();
            let header = |k: &str| res.headers().get(k).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse().ok());
            let (seq, retry, size) = (header("x-glyx-seq"), header("retry-after"), header("content-length"));
            let body = res.bytes().await.map_err(|e| Failure::Offline(e.to_string()))?.to_vec();
            Ok(Reply { status, seq, retry, size, body })
        })
    }

    /// A signed call; when the server says this computer's clock is off, its clock is read and
    /// the call made once more.
    fn signed(&self, method: &str, path: &str, body: Option<Vec<u8>>, signer: &Signer, extra: &[(&str, String)]) -> Result<Reply, Failure> {
        let first = self.call(method, path, body.clone(), Some(signer), extra)?;
        if first.status == 403 && first.json().get("code").and_then(Value::as_str) == Some("ERASE") {
            *self.erase.lock().unwrap() = Some(first.json().get("proof").cloned().unwrap_or(Value::Null));
        }
        if first.status == 401 && first.json().get("code").and_then(Value::as_str) == Some("CLOCK") {
            self.info()?;
            // A server that has just started takes signed calls a moment later (its `settle`).
            let settle = self.settle.swap(0, Ordering::Relaxed).clamp(0, 5000) as u64;
            if settle > 0 {
                std::thread::sleep(Duration::from_millis(settle + 50));
                self.info()?;
            }
            return self.call(method, path, body, Some(signer), extra);
        }
        Ok(first)
    }

    fn open(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, Failure> {
        self.call(method, path, body.map(|b| b.to_string().into_bytes()), None, &[])?.ok()
    }

    /// What the server says of itself; its clock is noted.
    pub fn info(&self) -> Result<Value, Failure> {
        let v = self.open("GET", "/v1/info", None)?;
        if v.get("name").and_then(Value::as_str) != Some("glyx-sync") {
            return Err(Failure::Refused(format!("{} is not a Glyx sync server.", self.base)));
        }
        if let Some(t) = v.get("time").and_then(Value::as_u64) {
            self.offset.store(t as i64 - now_ms() as i64, Ordering::Relaxed);
            self.measured.store(true, Ordering::Relaxed);
        }
        self.settle.store(v.get("settle").and_then(Value::as_i64).unwrap_or(0), Ordering::Relaxed);
        Ok(v)
    }

    /// What the server last said of who is in the group (`news`).
    pub fn news(&self) -> (Option<u64>, bool) {
        *self.news.lock().unwrap()
    }

    /// What the server gave as the proof of an order to erase what this computer synced, if it
    /// said there was one (Null: it gave none).
    fn erase_said(&self) -> Option<Value> {
        self.erase.lock().unwrap().clone()
    }

    fn note_news(&self, v: &Value) {
        if let Some(members) = v.get("members").and_then(Value::as_u64) {
            *self.news.lock().unwrap() = (Some(members), v.get("rotate").and_then(Value::as_bool).unwrap_or(false));
        }
    }

    /// How far this computer's clock is from the server's, in ms (positive: behind).
    pub fn clock_offset(&self) -> i64 {
        self.offset.load(Ordering::Relaxed)
    }
}

/// How many of the newest generations of the key a proof of an order to erase is made with
/// (`Member::erase_proof`): it travels in the call's address, and the computer it is for holds
/// one of the newest, unless it missed this many changes of key.
const ERASE_TAGS: usize = 32;

/// The blocks of a group, over signed calls.
pub struct HttpTransport {
    pub server: Arc<Server>,
    pub group: String,
    pub signer: Arc<Signer>,
}

impl Transport for HttpTransport {
    fn changes(&self, since: u64, wait: Duration) -> Result<(Vec<Change>, u64), Failure> {
        let mut path = format!("/v1/g/{}/changes?since={since}&wait={}", self.group, wait.as_secs());
        // A wait ends too when a computer came in or went: said with the count last seen.
        if let (true, (Some(members), _)) = (!wait.is_zero(), self.server.news()) {
            path.push_str(&format!("&m={members}"));
        }
        let v = self.server.signed("GET", &path, None, &self.signer, &[])?.ok()?;
        self.server.note_news(&v);
        let changes = v.get("changes").and_then(Value::as_array).into_iter().flatten().filter_map(|c| {
            Some(Change { name: c.get("name")?.as_str()?.to_string(), seq: c.get("seq")?.as_u64()?, by: c.get("by").and_then(Value::as_str).unwrap_or("").to_string() })
        });
        Ok((changes.collect(), v.get("next").and_then(Value::as_u64).unwrap_or(since)))
    }

    fn get(&self, name: &str) -> Result<Option<(Vec<u8>, u64)>, Failure> {
        let r = self.server.signed("GET", &format!("/v1/g/{}/o/{name}", self.group), None, &self.signer, &[])?;
        match (r.status, r.seq) {
            (200, Some(seq)) => Ok(Some((r.body, seq))),
            (404, _) => Ok(None),
            _ => Err(refusal(&r)),
        }
    }

    fn ack(&self, cursor: u64, sums: &[super::transport::Sum]) -> Result<super::transport::Acked, Failure> {
        let body = json!({ "cursor": cursor, "sums": sums });
        let v = self.server.signed("PUT", &format!("/v1/g/{}/ack", self.group), Some(body.to_string().into_bytes()), &self.signer, &[])?.ok()?;
        let differ = v.get("differ").and_then(Value::as_array).into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect();
        Ok(super::transport::Acked { differ, floor: v.get("floor").and_then(Value::as_u64).unwrap_or(0) })
    }

    fn versions(&self, name: &str) -> Result<Vec<super::transport::Version>, Failure> {
        let r = self.server.signed("GET", &format!("/v1/g/{}/o/{name}/versions", self.group), None, &self.signer, &[])?;
        if r.status == 404 {
            return Ok(Vec::new());
        }
        let v = r.ok()?;
        Ok(v.get("versions").and_then(Value::as_array).into_iter().flatten().filter_map(|o| {
            Some(super::transport::Version { seq: o.get("seq")?.as_u64()?, at: o.get("at").and_then(Value::as_u64).unwrap_or(0), by: o.get("by").and_then(Value::as_str).unwrap_or("").to_string() })
        }).collect())
    }

    fn version(&self, name: &str, seq: u64) -> Result<Option<Vec<u8>>, Failure> {
        let r = self.server.signed("GET", &format!("/v1/g/{}/o/{name}/versions/{seq}", self.group), None, &self.signer, &[])?;
        match r.status {
            200 => Ok(Some(r.body)),
            404 => Ok(None),
            _ => Err(refusal(&r)),
        }
    }

    fn news(&self) -> (Option<u64>, bool) {
        self.server.news()
    }

    fn put(&self, name: &str, body: &[u8], expect: Option<u64>) -> Result<u64, PutError> {
        // In the address, which is signed: what the write is conditional on cannot be changed
        // on the way.
        let expect = expect.map_or_else(|| "none".to_string(), |n| n.to_string());
        let r = self.server.signed("PUT", &format!("/v1/g/{}/o/{name}?expect={expect}", self.group), Some(body.to_vec()), &self.signer, &[])?;
        match r.status {
            200 => r.json().get("seq").and_then(Value::as_u64).ok_or_else(|| PutError::Failed(Failure::Refused("the server gave the block no number".into()))),
            409 => Err(PutError::Conflict(r.json().get("message").and_then(Value::as_str).and_then(|m| m.parse().ok()).unwrap_or(0))),
            _ => Err(PutError::Failed(refusal(&r))),
        }
    }

    fn delete(&self, name: &str, expect: u64) -> Result<bool, PutError> {
        let r = self.server.signed("DELETE", &format!("/v1/g/{}/o/{name}?expect={expect}", self.group), None, &self.signer, &[])?;
        match r.status {
            200 => Ok(true),
            404 => Err(PutError::Conflict(0)),
            409 => Err(PutError::Conflict(r.json().get("message").and_then(Value::as_str).and_then(|m| m.parse().ok()).unwrap_or(0))),
            // A server from before blocks could be deleted.
            405 => Ok(false),
            _ => Err(PutError::Failed(refusal(&r))),
        }
    }

    fn has(&self, name: &str) -> Result<Option<bool>, Failure> {
        let r = self.server.signed("HEAD", &format!("/v1/g/{}/o/{name}", self.group), None, &self.signer, &[])?;
        match r.status {
            // A part of the smallest size may be one written over as unused, on a server that
            // deletes no block (`collect_parts`): said not to be there, so it is sent again,
            // which costs a kilobyte when it was a small part after all. Any other block (a
            // snapshot's list) is there at any size.
            200 => Ok(Some(!name.starts_with('p') || r.size.is_none_or(|s| s > crate::svc::sync::engine::EMPTIED_MOST))),
            404 => Ok(Some(false)),
            _ => Ok(None),
        }
    }

    /// One call, which the server keeps all or none of; a server from before batches is
    /// written to one block after another.
    fn put_many(&self, writes: &[(String, Vec<u8>, Option<u64>)]) -> Result<Vec<Many>, Failure> {
        use base64::Engine as _;
        let list: Vec<Value> = writes.iter().map(|(name, body, expect)| json!({ "name": name, "body": base64::engine::general_purpose::STANDARD.encode(body), "expect": expect })).collect();
        let r = self.server.signed("POST", &format!("/v1/g/{}/batch", self.group), Some(json!({ "writes": list }).to_string().into_bytes()), &self.signer, &[])?;
        match r.status {
            200 => {
                let seqs: Vec<u64> = r.json().get("seqs").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64).collect();
                if seqs.len() != writes.len() {
                    return Err(Failure::Refused("the server gave the batch's blocks no numbers".into()));
                }
                Ok(seqs.into_iter().map(Many::Done).collect())
            }
            409 => {
                let v = r.json();
                let at = |name: &str| v.get("conflicts").and_then(|c| c.get(name)).and_then(Value::as_u64);
                Ok(writes.iter().map(|(name, _, _)| at(name).map_or(Many::NotWritten, Many::Conflict)).collect())
            }
            404 | 405 => {
                let mut out = Vec::with_capacity(writes.len());
                for (name, body, expect) in writes {
                    out.push(match self.put(name, body, *expect) {
                        Ok(seq) => Many::Done(seq),
                        Err(PutError::Conflict(seq)) => Many::Conflict(seq),
                        Err(PutError::Failed(f)) => return Err(f),
                    });
                }
                Ok(out)
            }
            _ => Err(refusal(&r)),
        }
    }
}

// ---- Being a member of a group ----

/// What makes this computer a member: where, which group, who it is there, and its keys.
pub struct Member {
    pub server: Arc<Server>,
    pub group: String,
    pub signer: Arc<Signer>,
    pub name: String,
    pub agree: AgreeKey,
    pub keys: SpaceKeys,
    pub root_pub: [u8; 32],
    pub login: Option<String>,
    /// The account's session while Settings changes its second step or email, and until when
    /// it is taken to be good (client/account.rs). Never kept on disk.
    pub session: Option<(String, u64)>,
    /// This computer has seen its group's keyring mark its members (`members_of`), or marked
    /// them itself: from then on a new generation of the key goes only to marked computers,
    /// whatever the keyring the server gives says. Kept with the membership.
    pub marked: bool,
    /// This membership was read from a state file of a Glyx before marks (it says nothing of
    /// `marked`): such a computer, and no other, takes a keyring that marks nobody with the
    /// computers the server lists as the group, once (`mark`, `rotate`). A computer that comes
    /// in now marks itself alone, whatever keyring the server shows it.
    pub from_before_marks: bool,
}

impl std::fmt::Debug for Member {
    /// Where and who, never a key.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Member({} of {} on {})", self.signer.device, self.group, self.server.base())
    }
}

fn say(f: Failure) -> String {
    match f {
        Failure::Offline(e) => format!("The sync server cannot be reached ({e})."),
        Failure::Removed => "This computer was removed from the group.".into(),
        Failure::Refused(e) => e,
        Failure::Full(e) => format!("The sync server is full: {e}. Your changes wait on this computer."),
    }
}

/// One generation of the space's key as the keyring carries it, wrapped to whoever may read it.
pub(super) fn wrapped(epoch: u32, key: &SpaceKey, names: &[u8; 32], to: &[u8; 32]) -> String {
    b64(&crypto::wrap_to(to, json!({ "epoch": epoch, "key": b64(&key.0), "names": b64(names) }).to_string().as_bytes()))
}

/// The generations of `keyring` that `key` opens, taken from its `who` entries ("root", or a
/// device's id under "devices").
pub(super) fn unwrap_all(keyring: &Value, key: &AgreeKey, device: Option<&str>) -> Option<SpaceKeys> {
    let mut out = SpaceKeys::default();
    for (_, e) in keyring.get("epochs")?.as_object()? {
        let blob = match device {
            Some(id) => e.get("devices").and_then(|d| d.get(id)),
            None => e.get("root"),
        };
        let Some(plain) = blob.and_then(Value::as_str).and_then(unb64).and_then(|b| key.unwrap(&b)) else { continue };
        // One that does not read is passed over: anyone can wrap anything to a public key, and
        // one such entry must not keep the others from being read.
        let Ok(v) = serde_json::from_slice::<Value>(&plain) else { continue };
        let bytes = |k: &str| -> Option<[u8; 32]> { unb64(v.get(k)?.as_str()?)?.try_into().ok() };
        let (Some(epoch), Some(k), Some(names)) = (v.get("epoch").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()), bytes("key"), bytes("names")) else { continue };
        out.epochs.insert(epoch, SpaceKey(k));
        out.names = names;
    }
    (!out.epochs.is_empty()).then_some(out)
}

/// Whether every generation in `keys` is one the group made: the first vouched for by the
/// root (`create`; or, after a folder group's code was changed, the first wrapped to the new
/// root, `first`), each later one by a computer that held an earlier one (`rotate`).
pub(super) fn vouched(keyring: &Value, keys: &SpaceKeys, root: &AgreeKey) -> bool {
    keys.epochs.iter().all(|(n, k)| {
        let e = &keyring["epochs"][n.to_string()];
        let Some(proof) = e["proof"].as_str().and_then(unb64) else { return false };
        let mut earlier = keys.epochs.range(..*n).peekable();
        match earlier.peek() {
            None => proof == crypto::vouch_first(root, k) || e["first"].as_str().and_then(unb64).is_some_and(|f| f == crypto::vouch_first(root, k)),
            Some(_) => earlier.any(|(_, prev)| proof == crypto::vouch(prev, k)),
        }
    })
}

/// The mark that says computer `id`, with the public key `agree_pub`, is a member: made with a
/// generation of the space's key, so only a holder of it can make it (not the server, which
/// lists the computers and could list one of its own). Kept in the keyring, under the
/// generation's `members`.
fn member_mark(key: &SpaceKey, id: &str, agree_pub: &[u8; 32]) -> String {
    b64(&crypto::member_tag(key, id, agree_pub))
}

/// The computers of `listed` (id and public key) whose mark in generation `n` of `keyring` is
/// right for `key`. None when that generation marks nobody: a keyring from before marks.
fn members_of(keyring: &Value, n: u32, key: &SpaceKey, listed: &[(String, [u8; 32])]) -> Option<std::collections::HashSet<String>> {
    let marks = keyring["epochs"][n.to_string()].get("members").and_then(Value::as_object)?;
    Some(listed.iter().filter(|(id, public)| marks.get(id).and_then(Value::as_str) == Some(member_mark(key, id, public).as_str())).map(|(id, _)| id.clone()).collect())
}

/// The computers the server lists as in the group, with their public keys.
fn listed(group: &Value) -> Vec<(String, [u8; 32])> {
    group.get("devices").and_then(Value::as_array).into_iter().flatten().filter(|d| d["removed"].is_null()).filter_map(|d| {
        Some((d["id"].as_str()?.to_string(), d["agree_pub"].as_str().and_then(unb64).and_then(|b| <[u8; 32]>::try_from(b).ok())?))
    }).collect()
}

fn device_json(id: &str, name: &str, sign: &SignKey, agree: &AgreeKey) -> Value {
    json!({ "id": id, "name": name, "sign_pub": b64(&sign.public()), "agree_pub": b64(&agree.public()) })
}

/// The keys made from an account's password, with the costs the server keeps for it.
/// `new`: the account is made first.
fn password_keys(server: &Server, login: &str, password: &str, new: bool) -> Result<crypto::PasswordKeys, String> {
    if password.chars().count() < 8 {
        return Err("The password needs at least 8 characters.".into());
    }
    let kdf = if new {
        let kdf = Kdf::new_random();
        let keys = crypto::password_keys(password, &kdf)?;
        server.open("POST", "/v1/accounts", Some(&json!({ "login": login, "auth": b64(&keys.auth), "kdf": kdf }))).map_err(say)?;
        kdf
    } else {
        // An older server says a login no account has is not there (404); a newer one gives it
        // made-up costs, and the sign-in below fails instead. Either way, the same words.
        let r = server.call("GET", &format!("/v1/accounts/{login}/kdf"), None, None, &[]).map_err(say)?;
        if r.status == 404 {
            return Err("The login or the password is not right.".into());
        }
        let v = r.ok().map_err(say)?;
        serde_json::from_value(v.get("kdf").cloned().unwrap_or(Value::Null)).map_err(|_| "The account's password costs are damaged.".to_string())?
    };
    crypto::password_keys(password, &kdf)
}

/// An account's password, as the keys made from it, and the session it signs in to. `new`: the
/// account is made first. `step`: the second step's code, and the computer of the group that
/// signs the call, if any (client/account.rs).
fn sign_in(server: &Server, login: &str, password: &str, new: bool, step: account::Step) -> Result<(Value, crypto::PasswordKeys), String> {
    let login = login.trim().to_lowercase();
    let keys = password_keys(server, &login, password, new)?;
    let mut body = json!({ "login": login, "auth": b64(&keys.auth) });
    if let Some(code) = step.code.map(str::trim).filter(|c| !c.is_empty()) {
        body["code"] = json!(code);
    }
    let body = Some(body.to_string().into_bytes());
    let r = match step.by {
        Some(signer) => server.signed("POST", "/v1/sessions", body, signer, &[]),
        None => server.call("POST", "/v1/sessions", body, None, &[]),
    }
    .map_err(say)?;
    if r.status == 401 && r.json().get("code").and_then(Value::as_str) == Some("WRONG_LOGIN") {
        return Err("The login or the password is not right.".into());
    }
    if let Some(e) = account::step_refused(&r) {
        return Err(e);
    }
    let session = r.ok().map_err(say)?;
    Ok((session, keys))
}

/// What the server keeps of a new password: the key the login is checked by, its costs, and
/// the group's root wrapped by it.
fn wrapped_by(password: &str, root: &[u8]) -> Result<Value, String> {
    if password.chars().count() < 8 {
        return Err("The password needs at least 8 characters.".into());
    }
    let kdf = Kdf::new_random();
    let keys = crypto::password_keys(password, &kdf)?;
    Ok(json!({ "auth": b64(&keys.auth), "kdf": kdf, "password_wrap": b64(&crypto::seal(&keys.wrap, b"root", root)) }))
}

/// An account to make the group for, or to come in by.
pub struct Login<'a> {
    pub login: &'a str,
    pub password: &'a str,
    /// The account does not exist yet.
    pub new: bool,
    /// The second step's code, when the server asked for one (client/account.rs).
    pub code: Option<&'a str>,
}

impl Member {
    /// Makes a group on `server` with this computer as its first member. Returns the member and
    /// the recovery key, shown once: the one way back in when every computer is lost (and, with
    /// no account, the root of the group).
    pub fn create(server: Arc<Server>, name: &str, account: Option<Login>) -> Result<(Member, String), String> {
        server.info().map_err(say)?;
        let session = account.as_ref().map(|a| sign_in(&server, a.login, a.password, a.new, account::Step { code: a.code, by: None })).transpose()?;
        let (root, agree, sign, keys) = (AgreeKey::new_random(), AgreeKey::new_random(), SignKey::new_random(), SpaceKeys::new_random());
        let (group, device) = (crypto::hex(&crypto::random::<16>()), crypto::hex(&crypto::random::<8>()));
        let recovery = crypto::random::<{ crypto::RECOVERY_BYTES }>();
        let carried = crypto::carried(&recovery, "recovery");
        let (epoch, key) = keys.latest().ok_or("no key")?;
        let proof = b64(&crypto::vouch_first(&root, key));
        let keyring = json!({ "epochs": { epoch.to_string(): {
            "root": wrapped(epoch, key, &keys.names, &root.public()), "devices": { &device: wrapped(epoch, key, &keys.names, &agree.public()) }, "proof": proof,
            "members": { &device: member_mark(key, &device, &agree.public()) },
        } } });
        let mut body = json!({
            "group": group, "root_pub": b64(&root.public()), "recovery_id": carried.id, "recovery_wrap": b64(&crypto::seal(&carried.key, b"root", &root.to_bytes())),
            "device": device_json(&device, name, &sign, &agree), "keyring": keyring,
        });
        if let Some((s, pw)) = &session {
            body["session"] = s["session"].clone();
            body["password_wrap"] = json!(b64(&crypto::seal(&pw.wrap, b"root", &root.to_bytes())));
        }
        server.open("POST", "/v1/groups", Some(&body)).map_err(say)?;
        let login = session.and_then(|(s, _)| s["login"].as_str().map(String::from));
        let member = Member { server, group, signer: Arc::new(Signer { device, key: sign }), name: name.to_string(), agree, keys, root_pub: root.public(), login, session: None, marked: true, from_before_marks: false };
        Ok((member, crypto::code_of(&recovery, 5)))
    }

    /// Comes in by `via.0` with its proof `via.1`, with what opens the space: its keys, or
    /// the group's root, which opens them in the keyring.
    fn enroll(server: Arc<Server>, group: &str, name: &str, via: (&str, &str), root: Option<&AgreeKey>, keys: Option<(SpaceKeys, Option<[u8; 32]>)>, login: Option<String>) -> Result<Member, String> {
        let (via, proof) = via;
        let (agree, sign) = (AgreeKey::new_random(), SignKey::new_random());
        let device = crypto::hex(&crypto::random::<8>());
        let body = json!({ "device": device_json(&device, name, &sign, &agree), "via": via, "proof": proof });
        let v = server.open("POST", &format!("/v1/g/{group}/devices"), Some(&body)).map_err(say)?;
        let root_pub: [u8; 32] = v.get("root_pub").and_then(Value::as_str).and_then(unb64).and_then(|b| b.try_into().ok()).ok_or("The server gave no root key.")?;
        let keys = match (keys, root) {
            // The root an invite names is the one every new generation is wrapped to: one the
            // server gave instead would be the server's (an invite from before says none).
            (Some((_, Some(named))), _) if named != root_pub => return Err("The group's key on this server is not the one the invite names. Do not sync through this server.".into()),
            (Some((k, _)), _) => k,
            (None, Some(root)) => {
                let keys = unwrap_all(&v["keyring"], root, None).ok_or("The group's keys do not open with that code.")?;
                // The keyring and the root's public half come from the server, and anyone can
                // wrap a key to a public half: the keys are taken only as a chain from the one
                // the root vouches for, each vouched for by a holder of an earlier one.
                if root.public() != root_pub || !vouched(&v["keyring"], &keys, root) {
                    return Err("The group's keys on this server are not ones a computer of the group made. Do not sync through this server.".into());
                }
                keys
            }
            (None, None) => return Err("Nothing to open the group's keys with.".into()),
        };
        let mut member = Member { server, group: group.to_string(), signer: Arc::new(Signer { device, key: sign }), name: name.to_string(), agree, keys, root_pub, login, session: None, marked: false, from_before_marks: false };
        // Marked a member at once, so a computer that moves the key on wraps it to this one. Not
        // marked now (the line dropped), it is at its first look (service.rs). Itself alone: the
        // computers the server lists are the server's word, and a keyring it shows with no
        // marks would otherwise have this one mark them all, one of the server's own included.
        if let Err(e) = member.mark() {
            log::warn!("sync: this computer could not mark itself a member of the group yet: {e}");
        }
        Ok(member)
    }

    /// Comes in by an invite code another computer of the group made.
    pub fn join_invite(server: Arc<Server>, code: &str, name: &str) -> Result<Member, String> {
        server.info().map_err(say)?;
        let secret = crypto::bytes_of(code, crypto::INVITE_BYTES).ok_or("That is not an invite code. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "invite");
        let v = server.open("GET", &format!("/v1/invites/{}", carried.id), None).map_err(|f| match f {
            Failure::Refused(_) => "No invite with that code waits on this server: it was used, it ran out, or it is another server's.".to_string(),
            other => say(other),
        })?;
        let plain = v.get("blob").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&carried.key, b"invite", &b)).ok_or("The invite does not open with that code.")?;
        let inside: Value = serde_json::from_slice(&plain).map_err(|_| "The invite is damaged.".to_string())?;
        let keys = SpaceKeys::from_json(&inside["keys"]).ok_or("The invite holds no keys.")?;
        let root: Option<[u8; 32]> = inside.get("root_pub").and_then(Value::as_str).and_then(unb64).and_then(|b| b.try_into().ok());
        let group = v.get("group").and_then(Value::as_str).ok_or("The invite names no group.")?;
        Self::enroll(server, group, name, ("invite", &carried.id), None, Some((keys, root)), None)
    }

    /// Comes in by the recovery key.
    pub fn join_recovery(server: Arc<Server>, recovery: &str, name: &str) -> Result<Member, String> {
        server.info().map_err(say)?;
        let secret = crypto::bytes_of(recovery, crypto::RECOVERY_BYTES).ok_or("That is not a recovery key. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "recovery");
        let v = server.open("GET", &format!("/v1/recovery/{}", carried.id), None).map_err(|f| match f {
            Failure::Refused(_) => "No group on this server has that recovery key.".to_string(),
            other => say(other),
        })?;
        let root = v.get("wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&carried.key, b"root", &b)).and_then(|b| b.try_into().ok()).map(AgreeKey::from_bytes).ok_or("The recovery key does not open the group.")?;
        let group = v.get("group").and_then(Value::as_str).ok_or("The server named no group.")?;
        Self::enroll(server, group, name, ("recovery", &carried.id), Some(&root), None, None)
    }

    /// Comes in by the account's login and password, and the second step's `code` when the
    /// server asked for one.
    pub fn join_login(server: Arc<Server>, login: &str, password: &str, code: Option<&str>, name: &str) -> Result<Member, String> {
        server.info().map_err(say)?;
        let (session, pw) = sign_in(&server, login, password, false, account::Step { code, by: None })?;
        let group = session.get("group").and_then(Value::as_str).ok_or("This account does not sync anything yet. On the computer that has your data, choose Start a new group, then With an account, and sign in with it.")?.to_string();
        let root = session.get("password_wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&pw.wrap, b"root", &b)).and_then(|b| b.try_into().ok()).map(AgreeKey::from_bytes).ok_or("The account's key does not open with that password.")?;
        let token = session["session"].as_str().unwrap_or("").to_string();
        Self::enroll(server, &group, name, ("login", &token), Some(&root), None, session["login"].as_str().map(String::from))
    }

    /// Puts a group made without an account under one (a new one, or one that syncs nothing
    /// yet): from then on a computer comes in by its login. Needs the recovery key, which opens
    /// the root the password is to wrap.
    pub fn attach(&mut self, recovery: &str, account: Login) -> Result<(), String> {
        let secret = crypto::bytes_of(recovery, crypto::RECOVERY_BYTES).ok_or("That is not a recovery key. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "recovery");
        let v = self.server.open("GET", &format!("/v1/recovery/{}", carried.id), None).map_err(say)?;
        if v.get("group").and_then(Value::as_str) != Some(self.group.as_str()) {
            return Err("That recovery key is another group's.".into());
        }
        let root = v.get("wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&carried.key, b"root", &b)).ok_or("The recovery key does not open the group.")?;
        let (session, pw) = sign_in(&self.server, account.login, account.password, account.new, account::Step { code: account.code, by: Some(&self.signer) })?;
        let body = json!({ "session": session["session"], "password_wrap": b64(&crypto::seal(&pw.wrap, b"root", &root)) });
        self.call("PUT", &format!("/v1/g/{}/account", self.group), Some(&body))?;
        self.login = session["login"].as_str().map(String::from);
        Ok(())
    }

    /// Changes the account's password: the root is opened with the old one and wrapped by the
    /// new. No block is sealed again, and the other computers notice nothing. `code`: the second
    /// step's, when the account has it on.
    pub fn change_password(&mut self, old: &str, new: &str, code: Option<&str>) -> Result<(), String> {
        let login = self.login.clone().ok_or("This group has no account.")?;
        let (session, pw) = sign_in(&self.server, &login, old, false, account::Step { code, by: Some(&self.signer) })?;
        let root = session.get("password_wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&pw.wrap, b"root", &b)).ok_or("The account's key does not open with that password.")?;
        let mut body = wrapped_by(new, &root)?;
        body["old"] = json!(b64(&pw.auth));
        let token = format!("Bearer {}", session["session"].as_str().unwrap_or(""));
        self.server.call("PUT", "/v1/account/password", Some(body.to_string().into_bytes()), None, &[("authorization", token)]).and_then(Reply::ok).map_err(say)?;
        Ok(())
    }

    /// Sets a forgotten password anew: the recovery key opens the root, which the new password
    /// then wraps. With neither the password nor the recovery key there is no way: the
    /// computers that sync go on, and no other comes in by the login.
    pub fn reset_password(&mut self, recovery: &str, new: &str) -> Result<(), String> {
        if self.login.is_none() {
            return Err("This group has no account.".into());
        }
        let secret = crypto::bytes_of(recovery, crypto::RECOVERY_BYTES).ok_or("That is not a recovery key. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "recovery");
        let v = self.server.open("GET", &format!("/v1/recovery/{}", carried.id), None).map_err(say)?;
        if v.get("group").and_then(Value::as_str) != Some(self.group.as_str()) {
            return Err("That recovery key is another group's.".into());
        }
        let root = v.get("wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&carried.key, b"root", &b)).ok_or("The recovery key does not open the group.")?;
        let mut body = wrapped_by(new, &root)?;
        body["recovery"] = json!(carried.id);
        self.call("PUT", &format!("/v1/g/{}/account/password", self.group), Some(&body)).map(|_| ())
    }

    fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        self.server.signed(method, path, body.map(|b| b.to_string().into_bytes()), &self.signer, &[]).and_then(Reply::ok).map_err(say)
    }

    pub fn transport(&self) -> HttpTransport {
        HttpTransport { server: self.server.clone(), group: self.group.clone(), signer: self.signer.clone() }
    }

    /// The group as its computers see it: the devices, the invites that wait, how full it is.
    pub fn devices(&self) -> Result<Value, Failure> {
        let v = self.server.signed("GET", &format!("/v1/g/{}/devices", self.group), None, &self.signer, &[]).and_then(Reply::ok)?;
        self.server.note_news(&v);
        Ok(v)
    }

    /// Gives the server this computer's mark (mark.rs), with its record.
    pub fn set_mark(&self, mark: &str) -> Result<(), String> {
        self.call("PATCH", &format!("/v1/g/{}/devices/{}", self.group, self.signer.device), Some(&json!({ "mark": mark }))).map(|_| ())
    }

    pub fn rename(&self, device: &str, name: &str) -> Result<(), String> {
        self.call("PATCH", &format!("/v1/g/{}/devices/{device}", self.group), Some(&json!({ "name": name }))).map(|_| ())
    }

    /// An invite code good for `days`, used up by the first computer that comes in by it. What
    /// the server keeps of it opens only with the code.
    pub fn invite(&mut self, days: u64) -> Result<(String, u64), String> {
        let secret = crypto::random::<{ crypto::INVITE_BYTES }>();
        let carried = crypto::carried(&secret, "invite");
        let expires = now_ms() + days.clamp(1, 30) * 86_400_000;
        // An invite carries every generation of the key: one this computer has not read yet
        // (another computer moved the key on a moment ago) is read first, and the server
        // refuses an invite that lacks the newest.
        for _ in 0..3 {
            self.refresh_keys().map_err(say)?;
            let epoch = self.keys.latest().map_or(0, |(n, _)| n);
            let blob = crypto::seal(&carried.key, b"invite", json!({ "group": self.group, "keys": self.keys.to_json(), "root_pub": b64(&self.root_pub) }).to_string().as_bytes());
            let body = json!({ "blob": b64(&blob), "expires": expires, "epoch": epoch });
            let put = self.server.signed("PUT", &format!("/v1/g/{}/invites/{}", self.group, carried.id), Some(body.to_string().into_bytes()), &self.signer, &[]).map_err(say)?;
            if put.status == 409 && put.json().get("code").and_then(Value::as_str) == Some("CHANGED") {
                continue;
            }
            put.ok().map_err(say)?;
            return Ok((crypto::code_of(&secret, 4), expires));
        }
        Err("The group's keys keep changing; try again in a moment.".into())
    }

    pub fn cancel_invite(&self, id: &str) -> Result<(), String> {
        self.call("DELETE", &format!("/v1/g/{}/invites/{id}", self.group), None).map(|_| ())
    }

    /// The generations of the space's key this computer lacks, from the keyring. True when it
    /// got one.
    pub fn refresh_keys(&mut self) -> Result<bool, Failure> {
        let v = self.server.signed("GET", &format!("/v1/g/{}/keyring", self.group), None, &self.signer, &[]).and_then(Reply::ok)?;
        let Some(mine) = unwrap_all(&v["keyring"], &self.agree, Some(&self.signer.device)) else { return Ok(false) };
        let before = self.keys.epochs.len();
        // In order, each taken only when a holder of the newest generation this computer has
        // vouched for it (`rotate` vouches with the newest the mover holds, and a server lets
        // one computer move the key at a time): the keyring comes from the server, and anyone
        // can wrap a key to this computer's public key. A holder of an earlier generation only
        // is not enough: a computer removed since still has those, and with the server could
        // hand the group a key of its own making.
        for (n, k) in mine.epochs {
            if self.keys.epochs.contains_key(&n) {
                continue;
            }
            let proof = v["keyring"]["epochs"][n.to_string()]["proof"].as_str().and_then(unb64);
            let vouched = self.keys.latest().is_some_and(|(newest, prev)| newest < n && proof.as_deref() == Some(&crypto::vouch(prev, &k)[..]));
            if !vouched {
                log::warn!("sync: generation {n} of the group's key came with no word of a computer that held the newest one this computer has; not taken");
                continue;
            }
            self.keys.epochs.insert(n, k);
        }
        Ok(self.keys.epochs.len() > before)
    }

    /// Removes a computer: the server refuses its calls from now on, and the space gets a new
    /// generation of its key, wrapped to the root and to every computer that stays, so nothing
    /// written from now on opens for the one that went.
    pub fn remove(&mut self, device: &str, erase: bool) -> Result<(), String> {
        if device == self.signer.device {
            return Err("To take this computer out, leave the group on it.".into());
        }
        if !erase {
            self.call("DELETE", &format!("/v1/g/{}/devices/{device}", self.group), None)?;
            return self.rotate();
        }
        // The order to erase goes with a proof the removed computer checks (`erase_asked`): the
        // server keeps it and hands it over, and can make none itself. Made with the keys as
        // they are now; should this computer learn of a generation it lacked while it moves the
        // key on (another computer moved it a moment before), the proof is said again with it.
        self.refresh_keys().map_err(say)?;
        let had = self.keys.epochs.len();
        self.call("DELETE", &format!("/v1/g/{}/devices/{device}?erase=1&proof={}", self.group, self.erase_proof(device)), None)?;
        self.rotate()?;
        if self.keys.epochs.len() > had + 1 {
            self.call("DELETE", &format!("/v1/g/{}/devices/{device}?erase=1&proof={}", self.group, self.erase_proof(device)), None)?;
        }
        Ok(())
    }

    /// The proof of an order to erase what computer `device` synced, as the address of the
    /// removal carries it: when, and for each of the newest generations of the key this
    /// computer holds, what only a holder of it can say of that order (`crypto::removal_tag`).
    /// The removed computer holds one of them, whichever it last read.
    fn erase_proof(&self, device: &str) -> String {
        use base64::Engine as _;
        let at = now_ms();
        let tags: Map<String, Value> = self.keys.epochs.iter().rev().take(ERASE_TAGS).map(|(n, k)| (n.to_string(), json!(b64(&crypto::removal_tag(k, device, at, true))))).collect();
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json!({ "at": at, "tags": tags }).to_string())
    }

    /// Whether this computer, removed, was asked to erase what it synced by a computer of its
    /// group: the server said so (`ERASE`) and gave a proof made with the newest generation of
    /// the key this computer holds. The server has no key of the space, and a computer removed
    /// before this one read that generation has not this one: neither can give the order. An
    /// order with no proof, or one that does not check, is a removal and no more: the data stays.
    pub fn erase_asked(&self) -> bool {
        let Some(proof) = self.server.erase_said() else { return false };
        let (Some(at), Some((n, key))) = (proof.get("at").and_then(Value::as_u64), self.keys.latest()) else { return false };
        let said = proof.get("tags").and_then(|t| t.get(n.to_string())).and_then(Value::as_str).and_then(unb64);
        let checks = said.as_deref() == Some(&crypto::removal_tag(key, &self.signer.device, at, true)[..]);
        if !checks {
            log::warn!("sync: the server said this computer is to erase what it synced, with no proof a computer of the group made; nothing is erased");
        }
        checks
    }

    /// A new generation of the space's key for the computers that are members now. Tried again
    /// when another computer changed the keyring meanwhile.
    ///
    /// The server lists the computers, and could list one of its own: the key goes only to those
    /// a holder of the generation before marked as members (`members_of`), this one always. A
    /// keyring from before marks (none in the newest generation this computer holds, and this
    /// computer, a member since before marks, has never seen any) still takes the list as it
    /// is, once: the new generation marks them.
    pub fn rotate(&mut self) -> Result<(), String> {
        for _ in 0..4 {
            // A generation another computer made a moment ago is read first: the new one is
            // vouched for by the newest this computer holds, which the others can then check.
            self.refresh_keys().map_err(say)?;
            let group = self.devices().map_err(say)?;
            let ring = self.call("GET", &format!("/v1/g/{}/keyring", self.group), None)?;
            let mut keyring = ring.get("keyring").cloned().filter(Value::is_object).unwrap_or_else(|| json!({ "epochs": {} }));
            let latest = keyring["epochs"].as_object().into_iter().flatten().filter_map(|(n, _)| n.parse::<u32>().ok()).max().unwrap_or(0);
            let epoch = latest.max(self.keys.latest().map_or(0, |(n, _)| n)) + 1;
            let Some((held_n, held)) = self.keys.latest() else { return Err("This computer has no key of the space.".into()) };
            let me = self.signer.device.clone();
            let mut listed = listed(&group);
            if !listed.iter().any(|(id, _)| *id == me) {
                listed.push((me.clone(), self.agree.public()));
            }
            let members = match members_of(&keyring, held_n, held, &listed) {
                Some(marked) => Some(marked),
                None if self.from_before_marks && !self.marked => None,
                None => Some(std::collections::HashSet::new()),
            };
            let key = SpaceKey::new_random();
            let (mut to, mut marks) = (Map::new(), Map::new());
            for (id, public) in &listed {
                if *id != me && members.as_ref().is_some_and(|m| !m.contains(id)) {
                    log::warn!("sync: computer {id} is listed by the server but no computer of the group marked it a member; the new key is not wrapped to it");
                    continue;
                }
                to.insert(id.clone(), json!(wrapped(epoch, &key, &self.keys.names, public)));
                marks.insert(id.clone(), json!(member_mark(&key, id, public)));
            }
            let proof = b64(&crypto::vouch(held, &key));
            keyring["epochs"][epoch.to_string()] = json!({ "root": wrapped(epoch, &key, &self.keys.names, &self.root_pub), "devices": to, "proof": proof, "members": marks });
            let put = self.server.signed("PUT", &format!("/v1/g/{}/keyring", self.group), Some(json!({ "keyring": keyring, "version": ring["version"], "rotated": true }).to_string().into_bytes()), &self.signer, &[]).map_err(say)?;
            if put.status == 409 {
                continue;
            }
            put.ok().map_err(say)?;
            self.keys.epochs.insert(epoch, key);
            self.marked = true;
            return Ok(());
        }
        Err("The group's keys keep changing; try again in a moment.".into())
    }

    /// The computers of `group` (as `devices` gives it) the newest generation of the key this
    /// computer holds marks as members, to choose from when a space is made or changed (the
    /// server lists them, and could list one of its own). None for a keyring from before marks
    /// that this computer, a member since before them, has never seen marked: every computer
    /// listed is one.
    pub fn marked_of(&mut self, group: &Value) -> Result<Option<std::collections::HashSet<String>>, String> {
        self.refresh_keys().map_err(say)?;
        let Some((n, key)) = self.keys.latest() else { return Ok(None) };
        let ring = self.call("GET", &format!("/v1/g/{}/keyring", self.group), None)?;
        let found = members_of(&ring["keyring"], n, key, &listed(group));
        Ok(match found {
            None if self.from_before_marks && !self.marked => None,
            None => Some(std::collections::HashSet::from([self.signer.device.clone()])),
            Some(mut m) => {
                m.insert(self.signer.device.clone());
                Some(m)
            }
        })
    }

    /// Marks this computer a member in the newest generation of the key it holds, so the next
    /// generation is wrapped to it (`rotate`). Itself alone, but for a computer that was a member
    /// before marks (`from_before_marks`): the first time it does it in a group whose keyring
    /// marks nobody yet, it marks every computer the group has now too, as the server lists
    /// them: the group as it is then is taken as the group. From then on (`marked`), and for
    /// any computer that came in since, a computer is marked only by itself, with the key, or by
    /// the one that moves the key on.
    pub fn mark(&mut self) -> Result<(), String> {
        for _ in 0..4 {
            self.refresh_keys().map_err(say)?;
            let Some((n, key)) = self.keys.latest() else { return Err("This computer has no key of the space.".into()) };
            let ring = self.call("GET", &format!("/v1/g/{}/keyring", self.group), None)?;
            let mut keyring = ring.get("keyring").cloned().filter(Value::is_object).ok_or("The server gave no keyring.")?;
            if keyring["epochs"].get(n.to_string()).is_none_or(|e| !e.is_object()) {
                return Err("The keyring has no generation of the key this computer holds.".into());
            }
            let me = (self.signer.device.clone(), self.agree.public());
            let marked = members_of(&keyring, n, key, std::slice::from_ref(&me));
            if marked.as_ref().is_some_and(|m| m.contains(&me.0)) {
                self.marked = true;
                return Ok(());
            }
            let mut list = vec![me];
            if marked.is_none() && self.from_before_marks && !self.marked {
                list.extend(listed(&self.devices().map_err(say)?));
            }
            let entry = &mut keyring["epochs"][n.to_string()];
            if !entry.get("members").is_some_and(Value::is_object) {
                entry["members"] = json!({});
            }
            for (id, public) in &list {
                entry["members"][id] = json!(member_mark(key, id, public));
            }
            let put = self.server.signed("PUT", &format!("/v1/g/{}/keyring", self.group), Some(json!({ "keyring": keyring, "version": ring["version"] }).to_string().into_bytes()), &self.signer, &[]).map_err(say)?;
            if put.status == 409 {
                continue;
            }
            put.ok().map_err(say)?;
            self.marked = true;
            return Ok(());
        }
        Err("The group's keys keep changing; try again in a moment.".into())
    }

    /// What is kept of this computer's membership, in two parts: `public` for the state file
    /// (where and who), `secret` for Credential Manager (the keys).
    pub fn to_json(&self) -> (Value, Value) {
        let mut public = json!({ "server": self.server.base(), "group": self.group, "device": self.signer.device, "name": self.name, "login": self.login, "root_pub": b64(&self.root_pub) });
        // Not said by a member from before marks that has not marked yet: read again, it is
        // still one from before marks (`from_json`).
        if self.marked || !self.from_before_marks {
            public["marked"] = json!(self.marked);
        }
        let secret = json!({ "sign": b64(self.signer.key.pkcs8()), "agree": b64(&self.agree.to_bytes()), "keys": self.keys.to_json() });
        (public, secret)
    }

    pub fn from_json(public: &Value, secret: &Value) -> Option<Member> {
        let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(String::from);
        let server = Server::new(&text(public, "server")?).ok()?;
        let key = SignKey::from_pkcs8(&unb64(&text(secret, "sign")?)?)?;
        let agree = AgreeKey::from_bytes(unb64(&text(secret, "agree")?)?.try_into().ok()?);
        Some(Member {
            server, group: text(public, "group")?, signer: Arc::new(Signer { device: text(public, "device")?, key }), name: text(public, "name").unwrap_or_default(), agree,
            keys: SpaceKeys::from_json(secret.get("keys")?)?, root_pub: unb64(&text(public, "root_pub")?)?.try_into().ok()?, login: text(public, "login"), session: None,
            marked: public.get("marked").and_then(Value::as_bool).unwrap_or(false),
            from_before_marks: public.get("marked").is_none(),
        })
    }
}

mod account;
pub use account::needs_code;

#[cfg(test)]
pub(super) mod tests;

#[cfg(test)]
mod waits {
    use super::tests::Host;
    use super::*;

    #[test]
    fn a_login_guessed_at_is_told_how_long_to_wait_then_signs_in() {
        // The server's proxy is this computer: each wrong guess says an address of its own, as
        // a guesser with very many addresses would be.
        let host = Host::start("login-wait", |cfg| cfg.proxies = vec!["127.0.0.1".parse().unwrap()]);
        let server = || Server::new(&host.url).unwrap();
        Member::create(server(), "A", Some(Login { login: "owner", password: "a long password", new: true, code: None })).unwrap();
        // A login no account has, and a wrong password, are said the same way.
        let no = Member::join_login(server(), "nobody", "a long password", None, "X").unwrap_err();
        let wrong = Member::join_login(server(), "owner", "another password", None, "X").unwrap_err();
        assert_eq!((no.as_str(), wrong.as_str()), ("The login or the password is not right.", "The login or the password is not right."));
        // Guessed at from 200 addresses at once: the owner, on a new computer, is told in words
        // how long to wait.
        let wrong = json!({ "login": "owner", "auth": b64(&[0u8; 32]) }).to_string().into_bytes();
        for n in 0..201 {
            let r = server().call("POST", "/v1/sessions", Some(wrong.clone()), None, &[("x-forwarded-for", format!("198.51.{}.{}", n / 200, n % 200))]).unwrap();
            assert!(r.status == 401 || r.status == 429, "{}", r.status);
        }
        let err = Member::join_login(server(), "owner", "a long password", None, "NEW").unwrap_err();
        assert!(err.starts_with("Too many wrong passwords were tried for this login lately. Try again in "), "{err}");
    }
}
