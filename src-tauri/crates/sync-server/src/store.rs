//! What the server keeps, in memory and in its data folder: accounts, groups, each group's
//! devices, keyring, invites and blocks. One folder holds everything, so a backup of the server
//! is a copy of it:
//!
//! ```text
//! <data>/accounts.json
//! <data>/secret.key                    the server's secret, made at its first start (`made_up_kdf`)
//! <data>/groups/<group>/meta.json      devices, keyring, invites, the log: what changes rarely
//! <data>/groups/<group>/blocks.json    the blocks' numbers, writers and earlier writes, up to a write of the group
//! <data>/groups/<group>/blocks.log     each write since, one line of JSON (`put_block`)
//! <data>/groups/<group>/o/<name>       a block, as the computer that wrote it sealed it
//! <data>/groups/<group>/h/<name>/<seq>  an earlier write of it, kept for a while (`History`)
//! ```
//!
//! Every file but the journal is written beside itself and renamed over, so a crash leaves the old
//! one or the new one. The journal is only appended to: a crash may leave its last line half
//! written, and that line is cut when the folder is read again. A write of a block appends one
//! line, so its cost does not grow with the group; past a number of lines the journal is folded
//! into `blocks.json` and emptied. The server reads nothing of a block: it numbers the writes of a
//! group (`seq`).
//!
//! The journal's lines, one JSON object each:
//!
//! ```text
//! {"seq":7,"name":"a","block":{...}}                 a block's record after a write (or a trim of its history)
//! {"seq":8,"name":"a","block":null}                  the block was deleted (`delete_block`)
//! {"seq":10,"many":[{"seq":9,"name":"b","block":{...}},{"seq":10,"name":"c","block":{...}}]}
//!                                                    the writes of a batch, all or none (`put_blocks`)
//! ```
//!
//! `seq` of a line is the group's number once it is applied; a line at or below the snapshot's is
//! in the snapshot already.

use std::collections::{BTreeMap, HashMap};
use std::io::Write as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// How far the server's clock is set from the computer's, in ms: 0 but in a debug build told
/// otherwise (`--clock`), to try computers whose clock is not the server's.
pub static CLOCK_SKEW_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

pub fn now_ms() -> u64 {
    let real = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    (real + CLOCK_SKEW_MS.load(std::sync::atomic::Ordering::Relaxed)).max(0) as u64
}

/// A name the server uses as a file or folder name: letters, digits, `-` and `_`, 1 to 64.
pub fn safe(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    /// Ed25519, base64: its calls are checked against it.
    pub sign_pub: String,
    /// X25519, base64: the other devices wrap the space's keys to it.
    pub agree_pub: String,
    pub joined: u64,
    #[serde(default)]
    pub seen: u64,
    /// How it came in: "first", "invite", "recovery", "login".
    pub via: String,
    /// When it was removed; from then on its calls are refused.
    #[serde(default)]
    pub removed: Option<u64>,
    /// How far it has read the group's changes.
    #[serde(default)]
    pub cursor: u64,
    /// Its mark (a keyed hash of the PC it runs on, which the server cannot read): a PC that comes
    /// in again under another device is told it looks like this one.
    #[serde(default)]
    pub mark: Option<String>,
    /// Removed with an order to erase what it synced: told so at its next call instead of
    /// only that it was removed.
    #[serde(default)]
    pub erase: bool,
    /// What the computer that gave that order made of it with the space's key, which the server
    /// has not: the removed computer erases only when this checks (docs/sync.md §5.3). Kept and
    /// given back as it came; the server cannot read it, nor make one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub erase_proof: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Invite {
    /// What the code holder is given: the group's keys, sealed with a key from the code.
    pub blob: String,
    pub expires: u64,
    pub by: String,
    pub made: u64,
    /// The latest generation of the space's key it carries.
    #[serde(default)]
    pub epoch: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Block {
    pub seq: u64,
    pub by: String,
    pub size: u64,
    /// When it was written (ms); 0 for one written before the server noted it.
    #[serde(default)]
    pub at: u64,
    /// Its earlier writes still kept, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub old: Vec<Old>,
}

/// An earlier write of a block: what `Block` said of it then.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Old {
    pub seq: u64,
    pub by: String,
    pub size: u64,
    pub at: u64,
}

/// How long and how many of a block's earlier writes are kept (docs/sync.md §7.5).
#[derive(Debug, Clone, Copy)]
pub struct History {
    /// 0: none are kept.
    pub days: u64,
    /// The most kept of one block.
    pub most: usize,
    /// Writes of a block closer together than this are one version: the later of them. What is
    /// kept is then what is worth going back to, not every pause in typing.
    pub apart_ms: u64,
    /// The most all of a group's earlier writes may take, in bytes: past it the oldest go.
    pub bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    /// The group's root key (X25519, base64), which every space key is wrapped to.
    pub root_pub: String,
    /// The root's private half sealed with the recovery key, found by the recovery key's id.
    pub recovery_id: String,
    pub recovery_wrap: String,
    /// The account it belongs to, and the root's private half sealed with its password.
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub password_wrap: Option<String>,
    pub created: u64,
    #[serde(default)]
    pub devices: BTreeMap<String, Device>,
    /// The space keys wrapped for the root and for each device, as the devices wrote it.
    #[serde(default)]
    pub keyring: Value,
    #[serde(default)]
    pub keyring_version: u64,
    #[serde(default)]
    pub invites: HashMap<String, Invite>,
    /// The number of the group's last write, and its blocks: kept in `blocks.json` and
    /// `blocks.log`, not in `meta.json`. Read from `meta.json` only when a server from before the
    /// journal wrote them there; the group's first save moves them.
    #[serde(default, skip_serializing)]
    pub seq: u64,
    #[serde(default, skip_serializing)]
    pub blocks: HashMap<String, Block>,
    /// What happened to the group, newest last: { at, what, device, from }.
    #[serde(default)]
    pub log: Vec<Value>,
    /// Counts each change of who is in the group (a computer in, out, renamed): the computers
    /// read the list again when it moved.
    #[serde(default)]
    pub members: u64,
    /// A computer was removed with no computer of the group at hand (from the web): the space's
    /// key is to move on, which only a computer that holds it can do. The first that comes does.
    #[serde(default)]
    pub rotate_due: bool,
}

impl Group {
    pub fn bytes(&self) -> u64 {
        self.blocks.values().map(|b| b.size).sum()
    }

    /// What the earlier writes kept of its blocks take.
    pub fn old_bytes(&self) -> u64 {
        self.blocks.values().flat_map(|b| b.old.iter()).map(|o| o.size).sum()
    }

    pub fn note(&mut self, what: &str, device: &str, from: &str) {
        self.log.push(serde_json::json!({ "at": now_ms(), "what": what, "device": device, "from": from }));
        // The last few hundred say enough; the rest would only grow the file.
        if self.log.len() > 500 {
            self.log.drain(..self.log.len() - 500);
        }
    }

    /// A device as the others see it.
    pub fn device_view(d: &Device, seq: u64) -> Value {
        serde_json::json!({
            "id": d.id, "name": d.name, "sign_pub": d.sign_pub, "agree_pub": d.agree_pub, "joined": d.joined, "seen": d.seen,
            "via": d.via, "removed": d.removed, "behind": seq.saturating_sub(d.cursor), "mark": d.mark,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub login: String,
    /// SHA-256 of the key the computer made from the password (Argon2id there): the password
    /// itself, and the key that wraps the group's root, never come here.
    pub auth_hash: String,
    /// How the computer stretches the password (its salt and costs), given back to any computer
    /// that asks before it signs in.
    pub kdf: Value,
    #[serde(default)]
    pub group: Option<String>,
    pub created: u64,
    /// The second step at sign-in and the email (second.rs).
    #[serde(default, skip_serializing_if = "crate::second::Second::is_empty")]
    pub second: crate::second::Second,    /// The providers the account page may sign in with for it (sso.rs): never a way into the data.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sso: Vec<SsoLink>,
}

/// A provider's person, connected to an account.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SsoLink {
    /// The provider's id on this server (`google`), its issuer and the person's `sub` there.
    pub provider: String,
    pub issuer: String,
    pub sub: String,
    /// The verified email it gave, shown on the account page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub at: u64,
}

/// Everything the server keeps.
pub struct Store {
    dir: PathBuf,
    pub accounts: HashMap<String, Account>,
    pub groups: HashMap<String, Group>,
    /// How each group's blocks stand on disk.
    journals: HashMap<String, Journal>,
    /// The server's own secret (`SECRET`): what the password costs of a login no account has are
    /// made from (`made_up_kdf`).
    secret: [u8; 32],
}

/// The file the server's secret is kept in, made at its first start.
const SECRET: &str = "secret.key";

/// The password costs a login with no account is given: those Glyx asks for (crypto.rs
/// `Kdf::new_random`), so they look like a real account's.
const MADE_UP_COSTS: (u32, u32, u32) = (64 * 1024, 3, 1);

/// Reads the server's secret, or makes one when there is none yet. One that does not read is an
/// error: made anew, it would change the costs given to every login no account has, and that
/// change would tell them from the real ones.
fn read_secret(dir: &Path) -> std::io::Result<[u8; 32]> {
    let path = dir.join(SECRET);
    match std::fs::read_to_string(&path) {
        Ok(text) => {
            let text = text.trim();
            let bytes: Option<Vec<u8>> = (text.len() == 64).then(|| (0..32).map(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()).collect()).flatten();
            bytes.and_then(|b| b.try_into().ok()).ok_or_else(|| {
                std::io::Error::new(std::io::ErrorKind::InvalidData, format!("{} is not 64 hex digits: put back the one from a backup", path.display()))
            })
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            use ring::rand::SecureRandom as _;
            let mut secret = [0u8; 32];
            ring::rand::SystemRandom::new().fill(&mut secret).map_err(|_| std::io::Error::other("the system gives no random bytes"))?;
            let hex: String = secret.iter().map(|b| format!("{b:02x}")).collect();
            write(&path, format!("{hex}\n").as_bytes())?;
            Ok(secret)
        }
        Err(e) => Err(e),
    }
}

/// The snapshot of a group's blocks, `blocks.json`.
const SNAPSHOT: &str = "blocks.json";
/// The journal of the writes since, `blocks.log`.
const JOURNAL: &str = "blocks.log";
/// The journal is folded into the snapshot when it holds this many lines more than the group has
/// blocks: reading it at a start stays short, and a snapshot is written once in many writes.
const JOURNAL_SLACK: usize = 1000;

/// What `blocks.json` holds: the blocks as they were at write `seq` of the group.
#[derive(Serialize, Deserialize)]
struct Snapshot<B> {
    seq: u64,
    blocks: B,
}

/// A line of `blocks.log`: a block's whole record after a write (`null`: it was deleted), and
/// the group's number then. Also an entry of a batch's line, with the block's own number.
#[derive(Serialize, Deserialize)]
struct Line<S, B> {
    seq: u64,
    name: S,
    block: B,
}

/// The line of a batch: its writes, all of them or none, and the group's number after the last.
#[derive(Serialize)]
struct Many<'a> {
    seq: u64,
    many: Vec<Line<&'a String, Option<&'a Block>>>,
}

/// Any line of `blocks.log` as it is read: a block's (`name`, `block` or null), or a batch's
/// (`many`).
#[derive(Deserialize)]
struct Entry {
    seq: u64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    block: Option<Block>,
    #[serde(default)]
    many: Option<Vec<Line<String, Option<Block>>>>,
}

/// Blocks by name, each with its record (None: there is none, it was deleted).
type Records = Vec<(String, Option<Block>)>;

impl Entry {
    /// The line's number and what it does to each block. None when it is not a line the server
    /// writes.
    fn read(bytes: &[u8]) -> Option<(u64, Records)> {
        let e = serde_json::from_slice::<Entry>(bytes).ok()?;
        match (e.name, e.many) {
            (Some(name), None) => Some((e.seq, vec![(name, e.block)])),
            (None, Some(many)) if e.block.is_none() => Some((e.seq, many.into_iter().map(|l| (l.name, l.block)).collect())),
            _ => None,
        }
    }
}

/// One write of a batch (`put_blocks`): a block, its body, and its number the computer saw last
/// (None: it is new to it).
#[derive(Debug, Clone, Copy)]
pub struct Put<'a> {
    pub name: &'a str,
    pub body: &'a [u8],
    pub expect: Option<u64>,
}

/// How a group's blocks stand on disk.
#[derive(Debug, Default)]
struct Journal {
    /// The whole lines `blocks.log` holds.
    lines: usize,
    /// What memory holds of the blocks may not be what `blocks.json` and `blocks.log` say: they
    /// are in `meta.json` still (a server from before the journal wrote it), or a line could not
    /// be appended and may be left half written. The next save writes a snapshot and empties the
    /// journal instead of appending to it.
    pending: bool,
    /// Whether `meta.json` was written: a group's blocks are not written down without it.
    saved: bool,
}

fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::File::create(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    std::fs::rename(&tmp, path)
}

/// Adds `bytes` at the end of the file and waits for the disk. When that fails the file is cut
/// back to where it ended, so far as it can be.
fn append(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path)?;
    let len = f.metadata()?.len();
    let done = f.write_all(bytes).and_then(|()| f.sync_data());
    if done.is_err() {
        drop(f);
        let _ = cut(path, len);
    }
    done
}

/// Cuts the file to `len` bytes; a file that is not there is left so.
fn cut(path: &Path, len: u64) -> std::io::Result<()> {
    match std::fs::OpenOptions::new().write(true).open(path) {
        Ok(f) => f.set_len(len).and_then(|()| f.sync_all()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// The earlier writes a block keeps once its write now (`block`, None for a new one), whose body
/// is `file`, is replaced at `at`; and the numbers of those let go of, whose copies in `kept` go
/// once the write is written down. The write replaced is copied there and kept, unless it is too
/// close to the one kept before it (then that one stands for the lot) or no history is kept.
fn keep_old(block: Option<&Block>, file: &Path, kept: &Path, at: u64, history: History) -> (Vec<Old>, Vec<u64>) {
    let mut old = block.map(|b| b.old.clone()).unwrap_or_default();
    let mut dropped: Vec<u64> = Vec::new();
    if let Some(b) = block.filter(|_| history.days > 0) {
        // Not kept when it cannot be copied (its file is gone, the disk is full): the write
        // itself still goes through, which matters more than its history.
        match std::fs::create_dir_all(kept).and_then(|()| std::fs::copy(file, kept.join(b.seq.to_string()))) {
            Ok(_) => {
                let near = old.last().is_some_and(|o| b.at.saturating_sub(o.at) < history.apart_ms);
                if near {
                    dropped.extend(old.pop().map(|o| o.seq));
                }
                old.push(Old { seq: b.seq, by: b.by.clone(), size: b.size, at: b.at });
            }
            Err(e) => log::warn!("an earlier write of a block was not kept: {e}"),
        }
    }
    let oldest = at.saturating_sub(history.days * 86_400_000);
    while old.first().is_some_and(|o| o.at < oldest) || old.len() > history.most {
        dropped.push(old.remove(0).seq);
    }
    (old, dropped)
}

/// Reads a group's folder: `meta.json`, the snapshot of its blocks, then the journal's lines
/// written after the snapshot. None when a file there is not what the server wrote.
fn read_group(dir: &Path, id: &str) -> Option<(Group, Journal)> {
    let mut g = std::fs::read(dir.join("meta.json")).ok().and_then(|b| serde_json::from_slice::<Group>(&b).ok()).filter(|g| g.id == id)?;
    let mut journal = Journal { saved: true, ..Journal::default() };
    match std::fs::read(dir.join(SNAPSHOT)) {
        // The snapshot is what counts, also over the blocks a `meta.json` from before the journal
        // still holds: a crash between writing the first snapshot and `meta.json` leaves both.
        Ok(b) => {
            let s = serde_json::from_slice::<Snapshot<HashMap<String, Block>>>(&b).ok()?;
            (g.seq, g.blocks) = (s.seq, s.blocks);
        }
        // None yet: a new group, or one a server from before the journal wrote, whose blocks are
        // in `meta.json` and go to the snapshot at its first save.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => journal.pending = g.seq > 0 || !g.blocks.is_empty(),
        Err(_) => return None,
    }
    let (lines, clean) = replay(&dir.join(JOURNAL), g.seq, &mut g).ok()?;
    journal.lines = lines;
    journal.pending |= !clean;
    Some((g, journal))
}

/// Applies the journal's lines whose number is above the snapshot's (`base`) to the group, in
/// order; those at or below it are in the snapshot already. What follows the last whole line (a
/// line a crash cut short) is cut away. How many whole lines there are, and whether the journal
/// now ends with one.
fn replay(path: &Path, base: u64, g: &mut Group) -> std::io::Result<(usize, bool)> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((0, true)),
        Err(e) => return Err(e),
    };
    let (mut lines, mut start, mut whole) = (0, 0, 0);
    while let Some(len) = bytes[start..].iter().position(|&b| b == b'\n') {
        match Entry::read(&bytes[start..start + len]) {
            Some((seq, changes)) => {
                lines += 1;
                whole = start + len + 1;
                if seq > base {
                    g.seq = g.seq.max(seq);
                    for (name, block) in changes {
                        match block {
                            Some(b) => g.blocks.insert(name, b),
                            None => g.blocks.remove(&name),
                        };
                    }
                }
            }
            None => log::warn!("a line of {} does not read; passed over", path.display()),
        }
        start += len + 1;
    }
    if whole == bytes.len() {
        return Ok((lines, true));
    }
    log::warn!("the end of {} was written only in part; cut", path.display());
    Ok((lines, cut(path, whole as u64).is_ok()))
}

impl Store {
    /// Reads the data folder; a group whose files do not read is left out, and said in the log.
    pub fn open(dir: &Path) -> std::io::Result<Self> {
        std::fs::create_dir_all(dir.join("groups"))?;
        let accounts: HashMap<String, Account> = std::fs::read(dir.join("accounts.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let (mut groups, mut journals) = (HashMap::new(), HashMap::new());
        for e in std::fs::read_dir(dir.join("groups"))?.flatten() {
            let id = e.file_name().to_string_lossy().into_owned();
            match read_group(&e.path(), &id) {
                Some((g, j)) => {
                    groups.insert(id.clone(), g);
                    journals.insert(id, j);
                }
                None => log::warn!("the group in {} does not read; left out", e.path().display()),
            }
        }
        let secret = read_secret(dir)?;
        Ok(Store { dir: dir.to_path_buf(), accounts, groups, journals, secret })
    }

    /// The password costs of a login no account has, as a real account's look: a salt that is
    /// HMAC-SHA256 of the login under the server's secret (its first 16 bytes, the length Glyx
    /// makes), and the costs Glyx asks for. The same for a login at each ask and across restarts.
    pub fn made_up_kdf(&self, login: &str) -> Value {
        use base64::Engine as _;
        let tag = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.secret), login.as_bytes());
        let salt = base64::engine::general_purpose::STANDARD.encode(&tag.as_ref()[..16]);
        let (m, t, p) = MADE_UP_COSTS;
        // The fields in the order Glyx writes them (`Kdf`).
        serde_json::json!({ "alg": "argon2id", "salt": salt, "m": m, "t": t, "p": p })
    }

    /// Seals what the server must be able to read again itself (an authenticator's secret) with a
    /// key made from its secret and `what`: `accounts.json` alone does not give it away. Whoever
    /// has the whole data folder has `secret.key` too.
    pub fn seal(&self, what: &str, plain: &[u8]) -> String {
        use base64::Engine as _;
        use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
        use ring::rand::SecureRandom as _;
        let mut nonce = [0u8; 12];
        ring::rand::SystemRandom::new().fill(&mut nonce).expect("the system gives no random bytes");
        let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, self.sealing_key(what).as_ref()).expect("a 32-byte key"));
        let mut out = plain.to_vec();
        key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(what.as_bytes()), &mut out).expect("sealed");
        base64::engine::general_purpose::STANDARD.encode([&nonce[..], &out].concat())
    }

    /// What `seal` sealed for `what`; none when it does not open (another server's secret).
    pub fn unseal(&self, what: &str, sealed: &str) -> Option<Vec<u8>> {
        use base64::Engine as _;
        use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
        let b = base64::engine::general_purpose::STANDARD.decode(sealed).ok()?;
        let (nonce, body) = (b.get(..12)?, b.get(12..)?);
        let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, self.sealing_key(what).as_ref()).ok()?);
        let mut body = body.to_vec();
        let plain = key.open_in_place(Nonce::try_assume_unique_for_key(nonce).ok()?, Aad::from(what.as_bytes()), &mut body).ok()?;
        Some(plain.to_vec())
    }

    fn sealing_key(&self, what: &str) -> ring::hmac::Tag {
        ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.secret), format!("glyx-sync seal {what}").as_bytes())
    }

    pub fn save_accounts(&self) -> std::io::Result<()> {
        write(&self.dir.join("accounts.json"), &serde_json::to_vec(&self.accounts).unwrap_or_default())
    }

    fn group_dir(&self, id: &str) -> PathBuf {
        self.dir.join("groups").join(id)
    }

    fn journal(&mut self, id: &str) -> &mut Journal {
        self.journals.entry(id.to_string()).or_default()
    }

    /// Writes what changes rarely of a group (`meta.json`). Its blocks are written as they change
    /// (`put_block`); when the disk may not have them as memory does, a snapshot goes first.
    pub fn save_group(&mut self, id: &str) -> std::io::Result<()> {
        if !self.groups.contains_key(id) {
            return Ok(());
        }
        if self.journal(id).pending {
            self.compact(id)?;
        }
        self.write_meta(id)
    }

    fn write_meta(&mut self, id: &str) -> std::io::Result<()> {
        write(&self.group_dir(id).join("meta.json"), &serde_json::to_vec(&self.groups[id]).unwrap_or_default())?;
        self.journal(id).saved = true;
        Ok(())
    }

    /// Writes down the blocks `names` of a group as memory has them now (one that memory no longer
    /// has as deleted): a line each at the end of the journal, or all on one line when they are
    /// to be read back `together` (a batch: a crash leaves all or none); or a snapshot of all
    /// when the journal cannot be trusted to take a line.
    fn journal_blocks(&mut self, id: &str, names: &[String], together: bool) -> std::io::Result<()> {
        if self.journal(id).pending {
            self.compact(id)?;
            // Once the snapshot is written the write is down, whatever comes after: an error now
            // would take back a number the snapshot gives. `meta.json` is written again as well,
            // since one from before the journal still holds the blocks; left so, it is stale but
            // does no harm, as the snapshot counts over it.
            if let Err(e) = self.write_meta(id) {
                log::warn!("meta.json of the group {id} was not written again: {e}");
            }
            return Ok(());
        }
        if !self.journal(id).saved {
            self.write_meta(id)?;
        }
        let g = &self.groups[id];
        let mut text = Vec::new();
        if together {
            let many = names.iter().map(|name| (name, g.blocks.get(name))).map(|(name, block)| Line { seq: block.map_or(g.seq, |b| b.seq), name, block }).collect();
            serde_json::to_writer(&mut text, &Many { seq: g.seq, many }).map_err(std::io::Error::other)?;
            text.push(b'\n');
        } else {
            for name in names {
                serde_json::to_writer(&mut text, &Line { seq: g.seq, name, block: g.blocks.get(name) }).map_err(std::io::Error::other)?;
                text.push(b'\n');
            }
        }
        let path = self.group_dir(id).join(JOURNAL);
        let lines = text.iter().filter(|&&b| b == b'\n').count();
        let done = append(&path, &text);
        let journal = self.journal(id);
        match done {
            Ok(()) => journal.lines += lines,
            // The line may be left there in part: nothing more is appended after it until a
            // snapshot has been written and the journal emptied.
            Err(_) => journal.pending = true,
        }
        done
    }

    /// Writes the group's blocks as a snapshot, then empties the journal. An error only when the
    /// snapshot was not written: once it is, the disk has the blocks as memory does. A journal
    /// that could not be emptied stays as it was, and is emptied at the next snapshot.
    fn compact(&mut self, id: &str) -> std::io::Result<()> {
        let (dir, g) = (self.group_dir(id), &self.groups[id]);
        write(&dir.join(SNAPSHOT), &serde_json::to_vec(&Snapshot { seq: g.seq, blocks: &g.blocks }).map_err(std::io::Error::other)?)?;
        // The snapshot first, then the journal is emptied. A crash between the two leaves lines
        // the snapshot holds already; their numbers are not above its own, so a start passes over
        // them and no write is counted twice. The other way round, a crash would lose the writes
        // that were only in the journal.
        match cut(&dir.join(JOURNAL), 0) {
            Ok(()) => {
                let journal = self.journal(id);
                (journal.lines, journal.pending) = (0, false);
            }
            Err(e) => log::warn!("the journal of the group {id} was not emptied: {e}"),
        }
        Ok(())
    }

    /// Folds the journal into a snapshot once it holds many more lines than the group has blocks.
    /// Called when every change of a write is written down, so the snapshot holds all of them.
    fn compact_when_due(&mut self, id: &str) {
        let blocks = self.groups.get(id).map_or(0, |g| g.blocks.len());
        if self.journal(id).lines > blocks + JOURNAL_SLACK {
            if let Err(e) = self.compact(id) {
                log::warn!("the journal of the group {id} was not folded into a snapshot: {e}");
            }
        }
    }

    pub fn read_block(&self, group: &str, name: &str) -> Option<Vec<u8>> {
        std::fs::read(self.group_dir(group).join("o").join(name)).ok()
    }

    pub fn read_old(&self, group: &str, name: &str, seq: u64) -> Option<Vec<u8>> {
        std::fs::read(self.group_dir(group).join("h").join(name).join(seq.to_string())).ok()
    }

    /// Writes a block when its last write is still `expect` (None: there is none): its new
    /// number, or the number it is at now. The write it replaces is kept as `history` says.
    pub fn put_block(&mut self, group: &str, name: &str, body: &[u8], expect: Option<u64>, by: &str, history: History) -> std::io::Result<Result<u64, u64>> {
        let done = self.put_blocks(group, &[Put { name, body, expect }], by, history)?;
        Ok(done.map(|seqs| seqs[0]).map_err(|now| now.into_values().next().unwrap_or(0)))
    }

    /// Writes blocks all together or none of them: each when its last write is still the one
    /// its `expect` says. Their new numbers, one after the other in the order given; or, when
    /// any of them moved on, the number each of those is at now (0: there is none, or no such
    /// group), and nothing is written. Each write a block replaces is kept as `history` says.
    /// More than one write is written down as one line of the journal, so a crash leaves all of
    /// them or none. The names are to be distinct.
    pub fn put_blocks(&mut self, group: &str, writes: &[Put], by: &str, history: History) -> std::io::Result<Result<Vec<u64>, BTreeMap<String, u64>>> {
        let dir = self.group_dir(group);
        let Some(g) = self.groups.get_mut(group) else { return Ok(Err(writes.iter().map(|w| (w.name.to_string(), 0)).collect())) };
        let moved: BTreeMap<String, u64> = writes
            .iter()
            .filter_map(|w| {
                let now = g.blocks.get(w.name).map(|b| b.seq);
                (now != w.expect).then(|| (w.name.to_string(), now.unwrap_or(0)))
            })
            .collect();
        if !moved.is_empty() {
            return Ok(Err(moved));
        }
        let (at, base) = (now_ms(), g.seq);
        // What each write replaced, to put back when they are not written down, and the earlier
        // writes they let go of, whose files go once they are.
        let mut before: Records = Vec::new();
        let mut dropped: Vec<PathBuf> = Vec::new();
        for w in writes {
            let (file, kept) = (dir.join("o").join(w.name), dir.join("h").join(w.name));
            let (old, gone) = keep_old(g.blocks.get(w.name), &file, &kept, at, history);
            dropped.extend(gone.into_iter().map(|seq| kept.join(seq.to_string())));
            // The body first: a number never names a block that is not there.
            if let Err(e) = write(&file, w.body) {
                self.put_back(group, base, before);
                return Err(e);
            }
            g.seq += 1;
            let block = Block { seq: g.seq, by: by.to_string(), size: w.body.len() as u64, at, old };
            before.push((w.name.to_string(), g.blocks.insert(w.name.to_string(), block)));
        }
        let names: Vec<String> = writes.iter().map(|w| w.name.to_string()).collect();
        if let Err(e) = self.journal_blocks(group, &names, names.len() > 1) {
            // Not written down: the numbers are not given, or after a restart they would be given
            // again to other writes, and a computer that read up to them would miss those.
            self.put_back(group, base, before);
            return Err(e);
        }
        for path in dropped {
            let _ = std::fs::remove_file(path);
        }
        self.trim_old(group, history.bytes);
        self.compact_when_due(group);
        Ok(Ok((base + 1..=base + writes.len() as u64).collect()))
    }

    /// Deletes a block when its last write is still `expect`: the group's new number; or the
    /// number it is at now, or None when there is no such block. Its file and its earlier writes
    /// go, and what they took is free again. A line of the journal says it is gone, so a restart
    /// does not bring it back.
    pub fn delete_block(&mut self, group: &str, name: &str, expect: u64) -> std::io::Result<Result<u64, Option<u64>>> {
        let dir = self.group_dir(group);
        let Some(g) = self.groups.get_mut(group) else { return Ok(Err(None)) };
        let Some(now) = g.blocks.get(name).map(|b| b.seq) else { return Ok(Err(None)) };
        if now != expect {
            return Ok(Err(Some(now)));
        }
        let base = g.seq;
        g.seq += 1;
        let before = vec![(name.to_string(), g.blocks.remove(name))];
        if let Err(e) = self.journal_blocks(group, &[name.to_string()], false) {
            self.put_back(group, base, before);
            return Err(e);
        }
        // Written down first, the files after: a crash between leaves files no record names,
        // which a later write of the name replaces, never a record whose file is gone.
        let _ = std::fs::remove_file(dir.join("o").join(name));
        let _ = std::fs::remove_dir_all(dir.join("h").join(name));
        self.compact_when_due(group);
        Ok(Ok(base + 1))
    }

    /// Takes back writes memory has and the disk was not told of: the group's number as it was,
    /// and each block as it was before them (latest first).
    fn put_back(&mut self, group: &str, seq: u64, before: Records) {
        let Some(g) = self.groups.get_mut(group) else { return };
        g.seq = seq;
        for (name, block) in before.into_iter().rev() {
            match block {
                Some(b) => g.blocks.insert(name, b),
                None => g.blocks.remove(&name),
            };
        }
    }

    /// Lets go of the oldest of a group's earlier writes while they take more than `most`, and
    /// writes down the blocks that changed. Not written down (the disk is full), the next write
    /// writes a snapshot, which holds them.
    fn trim_old(&mut self, group: &str, most: u64) {
        let dir = self.group_dir(group);
        let Some(g) = self.groups.get_mut(group) else { return };
        let mut over = g.old_bytes().saturating_sub(most);
        if over == 0 {
            return;
        }
        let mut all: Vec<(u64, String, u64, u64)> = g.blocks.iter().flat_map(|(n, b)| b.old.iter().map(move |o| (o.at, n.clone(), o.seq, o.size))).collect();
        all.sort();
        let mut changed: Vec<String> = Vec::new();
        for (_, name, seq, size) in all {
            if over == 0 {
                break;
            }
            if let Some(b) = g.blocks.get_mut(&name) {
                b.old.retain(|o| o.seq != seq);
            }
            let _ = std::fs::remove_file(dir.join("h").join(&name).join(seq.to_string()));
            over = over.saturating_sub(size);
            changed.push(name);
        }
        changed.sort();
        changed.dedup();
        if let Err(e) = self.journal_blocks(group, &changed, false) {
            log::warn!("the earlier writes let go of in the group {group} were not written down: {e}");
        }
    }

    /// The group an invite code's id or a recovery key's id belongs to.
    pub fn group_of_invite(&self, id: &str) -> Option<&Group> {
        let now = now_ms();
        self.groups.values().find(|g| g.invites.get(id).is_some_and(|i| i.expires > now))
    }

    pub fn group_of_recovery(&self, id: &str) -> Option<&Group> {
        self.groups.values().find(|g| g.recovery_id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_write_that_did_not_see_the_last_one_is_refused_and_what_is_kept_reads_back() {
        let dir = std::env::temp_dir().join(format!("glyx-sync-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut s = Store::open(&dir).unwrap();
        s.groups.insert("g1".into(), Group { id: "g1".into(), ..Group::default() });
        let none = History { days: 0, most: 0, apart_ms: 0, bytes: 0 };
        assert_eq!(s.put_block("g1", "aa", b"one", None, "d1", none).unwrap(), Ok(1));
        // Another computer that never saw it, and one that saw an older number.
        assert_eq!(s.put_block("g1", "aa", b"two", None, "d2", none).unwrap(), Err(1));
        assert_eq!(s.put_block("g1", "aa", b"two", Some(1), "d2", none).unwrap(), Ok(2));
        assert_eq!(s.put_block("g1", "aa", b"three", Some(1), "d1", none).unwrap(), Err(2));
        assert_eq!(s.put_block("g1", "bb", b"other", None, "d1", none).unwrap(), Ok(3));
        assert_eq!(s.put_block("none", "aa", b"x", None, "d1", none).unwrap(), Err(0));
        // Started again: the same blocks, numbers and writers.
        let again = Store::open(&dir).unwrap();
        let g = &again.groups["g1"];
        assert_eq!((g.seq, g.blocks["aa"].seq, g.blocks["aa"].by.as_str(), g.bytes()), (3, 2, "d2", 8));
        assert_eq!(again.read_block("g1", "aa").unwrap(), b"two");
        assert!(safe("a1-b_2") && !safe("../x") && !safe("") && !safe("a/b") && !safe(&"x".repeat(65)));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_earlier_writes_of_a_block_are_kept_a_few_and_for_a_while() {
        let dir = std::env::temp_dir().join(format!("glyx-sync-history-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut s = Store::open(&dir).unwrap();
        s.groups.insert("g1".into(), Group { id: "g1".into(), ..Group::default() });
        // Every write a version (none is "too close"), three kept at most.
        let keep = History { days: 30, most: 3, apart_ms: 0, bytes: 1 << 20 };
        let mut seq = None;
        for body in ["v1", "v2", "v3", "v4", "v5"] {
            seq = Some(s.put_block("g1", "aa", body.as_bytes(), seq, "d1", keep).unwrap().unwrap());
        }
        let old = |s: &Store| s.groups["g1"].blocks["aa"].old.iter().map(|o| o.seq).collect::<Vec<_>>();
        assert_eq!(old(&s), [2, 3, 4]);
        assert_eq!((s.read_old("g1", "aa", 2).unwrap(), s.read_old("g1", "aa", 4).unwrap(), s.read_old("g1", "aa", 1)), (b"v2".to_vec(), b"v4".to_vec(), None));
        assert_eq!(s.read_block("g1", "aa").unwrap(), b"v5");
        // Kept across a restart, with the files.
        let mut s = Store::open(&dir).unwrap();
        assert_eq!((old(&s), s.groups["g1"].old_bytes()), (vec![2, 3, 4], 6));
        // Writes close together are one version: the last of them before the next that is not.
        let typing = History { apart_ms: 3_600_000, ..keep };
        for body in ["v6", "v7"] {
            seq = Some(s.put_block("g1", "aa", body.as_bytes(), seq, "d1", typing).unwrap().unwrap());
        }
        assert_eq!(old(&s), [2, 3, 6], "4 and 5 were written within the hour of 3's successor, and 6 stands for them");
        // No more of them all together than the group may keep: the oldest go first.
        let tight = History { bytes: 4, ..keep };
        s.put_block("g1", "aa", b"v8", seq, "d1", tight).unwrap().unwrap();
        assert_eq!((old(&s), s.groups["g1"].old_bytes()), (vec![6, 7], 4));
        assert!(s.read_old("g1", "aa", 3).is_none());
        // Turned off: nothing more is kept, and what was kept runs out with its days.
        let off = History { days: 0, ..keep };
        s.put_block("g1", "aa", b"v9", Some(8), "d1", off).unwrap().unwrap();
        assert!(old(&s).is_empty() && s.read_old("g1", "aa", 6).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    const KEEP: History = History { days: 30, most: 3, apart_ms: 0, bytes: 1 << 20 };
    const NONE: History = History { days: 0, most: 0, apart_ms: 0, bytes: 0 };

    /// An empty data folder of its own for a test, with the group `g1` in it.
    fn fresh(tag: &str) -> (PathBuf, Store) {
        let dir = std::env::temp_dir().join(format!("glyx-sync-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut s = Store::open(&dir).unwrap();
        s.groups.insert("g1".into(), Group { id: "g1".into(), ..Group::default() });
        s.save_group("g1").unwrap();
        (dir, s)
    }

    /// Writes `count` blocks in turn over `names` names, by two devices, each seeing the last write.
    fn writes(s: &mut Store, count: u64, names: u64, history: History) {
        for _ in 0..count {
            let i = s.groups["g1"].seq;
            let name = format!("blk{}", i % names);
            let expect = s.groups["g1"].blocks.get(&name).map(|b| b.seq);
            let by = if i.is_multiple_of(2) { "d1" } else { "d2" };
            assert_eq!(s.put_block("g1", &name, format!("body {i}").as_bytes(), expect, by, history).unwrap(), Ok(i + 1));
        }
    }

    /// What a group's blocks are: its number and every block's record with its earlier writes.
    fn state(s: &Store) -> Value {
        serde_json::json!({ "seq": s.groups["g1"].seq, "blocks": s.groups["g1"].blocks })
    }

    fn file(dir: &Path, name: &str) -> PathBuf {
        dir.join("groups").join("g1").join(name)
    }

    fn lines(dir: &Path) -> usize {
        std::fs::read(file(dir, JOURNAL)).unwrap_or_default().iter().filter(|&&b| b == b'\n').count()
    }

    #[test]
    fn a_write_is_a_line_of_the_journal_and_meta_json_does_not_grow_with_the_writes() {
        let (dir, mut s) = fresh("journal");
        writes(&mut s, 10, 7, KEEP);
        let at_10 = std::fs::read(file(&dir, "meta.json")).unwrap();
        writes(&mut s, 490, 7, KEEP);
        let at_500 = std::fs::read(file(&dir, "meta.json")).unwrap();
        assert_eq!(at_10.len(), at_500.len());
        assert!(!String::from_utf8_lossy(&at_500).contains("blk"), "no block's name in meta.json");
        assert_eq!((lines(&dir), file(&dir, SNAPSHOT).exists()), (500, false), "a line a write, no snapshot yet");
        // Started again: the same blocks, numbers, writers and earlier writes.
        let again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        assert_eq!((again.groups["g1"].seq, again.groups["g1"].blocks["blk3"].old.len()), (500, 3));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_journal_is_folded_into_a_snapshot_past_its_slack() {
        let (dir, mut s) = fresh("compact");
        let total = JOURNAL_SLACK as u64 + 10;
        writes(&mut s, total, 5, NONE);
        let snapshot: Value = serde_json::from_slice(&std::fs::read(file(&dir, SNAPSHOT)).unwrap()).unwrap();
        let at = snapshot["seq"].as_u64().unwrap();
        assert!(at > JOURNAL_SLACK as u64 && at < total, "folded once, at write {at}");
        assert_eq!(lines(&dir) as u64, total - at, "the journal holds only the writes after the snapshot");
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        writes(&mut again, 1, 5, NONE);
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_last_line_a_crash_cut_short_is_cut_away_and_the_next_write_goes_on() {
        let (dir, mut s) = fresh("torn");
        writes(&mut s, 5, 2, KEEP);
        let before = state(&s);
        writes(&mut s, 1, 2, KEEP);
        // The sixth line written only in half.
        let log = std::fs::read(file(&dir, JOURNAL)).unwrap();
        let start = log[..log.len() - 1].iter().rposition(|&b| b == b'\n').unwrap() + 1;
        std::fs::write(file(&dir, JOURNAL), &log[..start + (log.len() - start) / 2]).unwrap();
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), before);
        assert_eq!(std::fs::metadata(file(&dir, JOURNAL)).unwrap().len(), start as u64, "the half line is gone");
        // The next write takes the number the lost one had, and is read back after it.
        writes(&mut again, 1, 2, KEEP);
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        assert_eq!(again.groups["g1"].seq, 6);
        // A whole last line that is not JSON goes the same way.
        let mut log = std::fs::read(file(&dir, JOURNAL)).unwrap();
        let whole = log.len() as u64;
        log.extend_from_slice(b"{\"seq\":7,\"na\n");
        std::fs::write(file(&dir, JOURNAL), &log).unwrap();
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        assert_eq!(std::fs::metadata(file(&dir, JOURNAL)).unwrap().len(), whole);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_crash_between_the_snapshot_and_emptying_the_journal_counts_no_write_twice() {
        let (dir, mut s) = fresh("between");
        writes(&mut s, 8, 3, KEEP);
        let log = std::fs::read(file(&dir, JOURNAL)).unwrap();
        s.compact("g1").unwrap();
        assert_eq!(lines(&dir), 0);
        // The journal left as it was before the snapshot, its lines changed so that applying any
        // of them would show: they are all in the snapshot, and passed over.
        std::fs::write(file(&dir, JOURNAL), String::from_utf8(log).unwrap().replace("\"by\":\"d1\"", "\"by\":\"zz\"")).unwrap();
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        writes(&mut again, 1, 3, KEEP);
        assert_eq!(again.groups["g1"].seq, 9, "the next write is the ninth");
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_earlier_writes_let_go_of_for_the_quota_are_written_down() {
        let (dir, mut s) = fresh("trim");
        writes(&mut s, 12, 3, KEEP);
        // Kept within 8 bytes: the oldest earlier writes of every block go, each a line.
        writes(&mut s, 1, 3, History { bytes: 8, ..KEEP });
        assert!(s.groups["g1"].old_bytes() <= 8 && lines(&dir) > 13);
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&s));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_data_folder_from_before_the_journal_opens_and_moves_to_it() {
        let dir = std::env::temp_dir().join(format!("glyx-sync-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // meta.json as the server wrote it before: the blocks and the number in it.
        let mut meta = serde_json::to_value(Group { id: "g1".into(), root_pub: "cm9vdA==".into(), created: 1, ..Group::default() }).unwrap();
        let t = now_ms() - 60_000;
        meta["seq"] = serde_json::json!(3);
        meta["blocks"] = serde_json::json!({
            "blk0": { "seq": 3, "by": "d1", "size": 3, "at": t + 30, "old": [{ "seq": 1, "by": "d2", "size": 3, "at": t + 10 }] },
            "blk1": { "seq": 2, "by": "d2", "size": 3, "at": t + 20 },
        });
        std::fs::create_dir_all(file(&dir, "o")).unwrap();
        std::fs::write(file(&dir, "meta.json"), serde_json::to_vec(&meta).unwrap()).unwrap();
        std::fs::write(file(&dir, "o").join("blk0"), b"two").unwrap();
        std::fs::write(file(&dir, "o").join("blk1"), b"one").unwrap();
        let mut s = Store::open(&dir).unwrap();
        let g = &s.groups["g1"];
        assert_eq!((g.seq, g.blocks["blk0"].seq, g.blocks["blk0"].old[0].seq, g.blocks["blk1"].by.as_str()), (3, 3, 1, "d2"));
        assert_eq!(s.read_block("g1", "blk0").unwrap(), b"two");
        // One write, and the folder is in the new form: the blocks in the snapshot and the
        // journal, none in meta.json.
        assert_eq!(s.put_block("g1", "blk1", b"three", Some(2), "d3", KEEP).unwrap(), Ok(4));
        let meta: Value = serde_json::from_slice(&std::fs::read(file(&dir, "meta.json")).unwrap()).unwrap();
        assert!(meta.get("blocks").is_none() && meta.get("seq").is_none() && file(&dir, SNAPSHOT).exists());
        let again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        assert_eq!((again.groups["g1"].blocks["blk1"].seq, again.groups["g1"].blocks["blk1"].old[0].seq, again.groups["g1"].blocks["blk0"].seq), (4, 2, 3));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The journal's lines, read as JSON.
    fn journal_lines(dir: &Path) -> Vec<Value> {
        String::from_utf8(std::fs::read(file(dir, JOURNAL)).unwrap_or_default()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    fn put<'a>(name: &'a str, body: &'a [u8], expect: Option<u64>) -> Put<'a> {
        Put { name, body, expect }
    }

    #[test]
    fn a_deleted_block_stays_deleted_after_a_restart_and_after_the_journal_is_folded() {
        let (dir, mut s) = fresh("delete");
        writes(&mut s, 6, 3, KEEP);
        let bytes = s.groups["g1"].bytes();
        assert!(!s.groups["g1"].blocks["blk1"].old.is_empty() && file(&dir, "h").join("blk1").exists());
        // Not at the number it was seen at, or no such block: nothing changes.
        assert_eq!(s.delete_block("g1", "blk1", 2).unwrap(), Err(Some(5)));
        assert_eq!(s.delete_block("g1", "nope", 5).unwrap(), Err(None));
        assert_eq!(s.delete_block("none", "blk1", 5).unwrap(), Err(None));
        assert_eq!(s.groups["g1"].seq, 6);
        // Deleted: a number of its own, its file and earlier writes gone, its bytes free.
        assert_eq!(s.delete_block("g1", "blk1", 5).unwrap(), Ok(7));
        assert!(!s.groups["g1"].blocks.contains_key("blk1") && s.read_block("g1", "blk1").is_none());
        assert!(!file(&dir, "h").join("blk1").exists() && s.groups["g1"].bytes() == bytes - 6);
        assert_eq!(journal_lines(&dir).last().unwrap(), &serde_json::json!({ "seq": 7, "name": "blk1", "block": null }));
        // Started again from the journal: still gone, the number kept.
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        assert_eq!((again.groups["g1"].seq, again.groups["g1"].blocks.len()), (7, 2));
        // Folded into a snapshot, which simply lacks it; started again from that.
        again.compact("g1").unwrap();
        assert_eq!(lines(&dir), 0);
        let snapshot: Value = serde_json::from_slice(&std::fs::read(file(&dir, SNAPSHOT)).unwrap()).unwrap();
        assert!(snapshot["blocks"].get("blk1").is_none() && snapshot["seq"] == 7);
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), state(&s));
        // The name can be written anew, as a block new to the group.
        assert_eq!(again.put_block("g1", "blk1", b"anew", None, "d1", KEEP).unwrap(), Ok(8));
        assert!(again.groups["g1"].blocks["blk1"].old.is_empty());
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_batch_is_one_line_of_the_journal_its_writes_numbered_in_order() {
        let (dir, mut s) = fresh("batch");
        writes(&mut s, 2, 2, KEEP);
        let at = lines(&dir);
        let done = s.put_blocks("g1", &[put("new", b"n", None), put("blk1", b"b1 again", Some(2)), put("blk0", b"b0 again", Some(1))], "d3", KEEP).unwrap();
        assert_eq!(done, Ok(vec![3, 4, 5]));
        assert_eq!(lines(&dir), at + 1, "one line for the three");
        let line = journal_lines(&dir).pop().unwrap();
        assert_eq!(line["seq"], 5);
        assert_eq!(line["many"].as_array().unwrap().iter().map(|e| (e["name"].as_str().unwrap(), e["seq"].as_u64().unwrap())).collect::<Vec<_>>(), [("new", 3), ("blk1", 4), ("blk0", 5)]);
        // Each block's earlier write kept, as a write of its own keeps it.
        let g = &s.groups["g1"];
        assert_eq!((g.blocks["blk1"].old[0].seq, g.blocks["blk0"].old[0].seq, g.blocks["new"].by.as_str()), (2, 1, "d3"));
        assert_eq!((s.read_block("g1", "blk0").unwrap(), s.read_old("g1", "blk0", 1).unwrap()), (b"b0 again".to_vec(), b"body 0".to_vec()));
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&s));
        // One write alone is a line of a block, as `put_block` writes.
        assert_eq!(s.put_blocks("g1", &[put("new", b"n2", Some(3))], "d3", KEEP).unwrap(), Ok(vec![6]));
        assert_eq!(journal_lines(&dir).pop().unwrap()["name"], "new");
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&s));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_batch_with_one_write_that_did_not_see_the_last_writes_nothing() {
        let (dir, mut s) = fresh("batch-moved");
        writes(&mut s, 3, 3, KEEP);
        let (before, at) = (state(&s), lines(&dir));
        let done = s.put_blocks("g1", &[put("blk0", b"x", Some(1)), put("blk1", b"y", Some(9)), put("other", b"z", None)], "d1", KEEP).unwrap();
        assert_eq!(done, Err(BTreeMap::from([("blk1".to_string(), 2)])));
        let done = s.put_blocks("g1", &[put("blk0", b"x", Some(1)), put("gone", b"y", Some(4))], "d1", KEEP).unwrap();
        assert_eq!(done, Err(BTreeMap::from([("gone".to_string(), 0)])));
        assert_eq!((state(&s), lines(&dir)), (before.clone(), at));
        assert_eq!((s.read_block("g1", "blk0").unwrap(), s.read_block("g1", "other")), (b"body 0".to_vec(), None));
        assert_eq!(state(&Store::open(&dir).unwrap()), before);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_batch_line_a_crash_cut_short_is_cut_away_whole() {
        let (dir, mut s) = fresh("batch-torn");
        writes(&mut s, 4, 2, KEEP);
        let before = state(&s);
        s.put_blocks("g1", &[put("blk0", b"b0", Some(3)), put("blk1", b"b1", Some(4)), put("new", b"n", None)], "d1", KEEP).unwrap().unwrap();
        // The batch's line written only up to the middle of its second write.
        let log = std::fs::read(file(&dir, JOURNAL)).unwrap();
        let start = log[..log.len() - 1].iter().rposition(|&b| b == b'\n').unwrap() + 1;
        let middle = start + String::from_utf8_lossy(&log[start..]).find("\"blk1\"").unwrap() + 10;
        std::fs::write(file(&dir, JOURNAL), &log[..middle]).unwrap();
        let mut again = Store::open(&dir).unwrap();
        assert_eq!(state(&again), before, "none of its writes, not even the first");
        assert_eq!(std::fs::metadata(file(&dir, JOURNAL)).unwrap().len(), start as u64, "the line is gone whole");
        assert!(!again.groups["g1"].blocks.contains_key("new"));
        // The computer sends it again: the same numbers, and they stay.
        assert_eq!(again.put_blocks("g1", &[put("blk0", b"b0", Some(3)), put("blk1", b"b1", Some(4)), put("new", b"n", None)], "d1", KEEP).unwrap(), Ok(vec![5, 6, 7]));
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&again));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_batch_that_cannot_be_written_down_leaves_memory_as_it_was() {
        let (dir, mut s) = fresh("batch-fail");
        writes(&mut s, 2, 2, KEEP);
        let before = state(&s);
        // The journal cannot be appended to: in its place, a folder.
        std::fs::remove_file(file(&dir, JOURNAL)).unwrap();
        std::fs::create_dir(file(&dir, JOURNAL)).unwrap();
        assert!(s.put_blocks("g1", &[put("blk0", b"x", Some(1)), put("new", b"y", None)], "d1", KEEP).is_err());
        assert_eq!(state(&s), before);
        // The next goes down as a snapshot instead: when that cannot be written either, a
        // deletion is taken back as well.
        std::fs::create_dir(file(&dir, SNAPSHOT)).unwrap();
        assert!(s.delete_block("g1", "blk1", 2).is_err());
        assert_eq!(state(&s), before);
        // Once it can be, the next write goes down as a snapshot, with the numbers not given.
        std::fs::remove_dir(file(&dir, JOURNAL)).unwrap();
        std::fs::remove_dir(file(&dir, SNAPSHOT)).unwrap();
        assert_eq!(s.put_blocks("g1", &[put("blk0", b"x", Some(1)), put("new", b"y", None)], "d1", KEEP).unwrap(), Ok(vec![3, 4]));
        assert_eq!(state(&Store::open(&dir).unwrap()), state(&s));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_journal_of_one_block_lines_as_an_older_server_wrote_it_still_replays() {
        let (dir, s) = fresh("old-journal");
        drop(s);
        let block = |seq: u64, by: &str| serde_json::json!({ "seq": seq, "by": by, "size": 3, "at": 10 * seq });
        // Lines as the server wrote them before deletions and batches, then one of each.
        let mut text = String::new();
        for line in [
            serde_json::json!({ "seq": 1, "name": "aa", "block": block(1, "d1") }),
            serde_json::json!({ "seq": 2, "name": "bb", "block": block(2, "d2") }),
            serde_json::json!({ "seq": 3, "name": "aa", "block": { "seq": 3, "by": "d2", "size": 4, "at": 30, "old": [{ "seq": 1, "by": "d1", "size": 3, "at": 10 }] } }),
            serde_json::json!({ "seq": 4, "name": "bb", "block": null }),
            serde_json::json!({ "seq": 6, "many": [{ "seq": 5, "name": "cc", "block": block(5, "d1") }, { "seq": 6, "name": "dd", "block": block(6, "d1") }] }),
        ] {
            text.push_str(&line.to_string());
            text.push('\n');
        }
        std::fs::write(file(&dir, JOURNAL), text).unwrap();
        let s = Store::open(&dir).unwrap();
        let g = &s.groups["g1"];
        let mut names: Vec<&str> = g.blocks.keys().map(String::as_str).collect();
        names.sort();
        assert_eq!((g.seq, names), (6, vec!["aa", "cc", "dd"]));
        assert_eq!((g.blocks["aa"].seq, g.blocks["aa"].by.as_str(), g.blocks["aa"].old[0].seq, g.blocks["dd"].seq), (3, "d2", 1, 6));
        assert_eq!(lines(&dir), 5, "every line read, none cut");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_group_from_before_the_journal_saved_for_another_reason_keeps_its_blocks() {
        let dir = std::env::temp_dir().join(format!("glyx-sync-legacy-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut meta = serde_json::to_value(Group { id: "g1".into(), ..Group::default() }).unwrap();
        (meta["seq"], meta["blocks"]) = (serde_json::json!(1), serde_json::json!({ "blk0": { "seq": 1, "by": "d1", "size": 3, "at": 10 } }));
        std::fs::create_dir_all(file(&dir, "")).unwrap();
        std::fs::write(file(&dir, "meta.json"), serde_json::to_vec(&meta).unwrap()).unwrap();
        // A computer renamed, say: meta.json is written without the blocks, which go first to the snapshot.
        let mut s = Store::open(&dir).unwrap();
        s.save_group("g1").unwrap();
        let again = Store::open(&dir).unwrap();
        assert_eq!((again.groups["g1"].seq, again.groups["g1"].blocks["blk0"].by.as_str()), (1, "d1"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
