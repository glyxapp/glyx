//! Being a member of a group kept in a folder, with no server (docs/sync.md §8, §16.2): who is
//! in it, the keyring and the invites are files in the folder, beside the blocks. The folder can
//! be on this computer's disk, a WebDAV share or an S3 bucket (place.rs): the files are the same.
//!
//! ```text
//! <folder>/glyx-sync.json   the group: its id, its root's public half, the root wrapped by the group's code
//! <folder>/k/<n>.json       generation n of the space's key, wrapped to the root and to every computer
//! <folder>/d/<device>.json  a computer: its public key, its name (sealed), and a tag only a member can make
//! <folder>/r/<device>.json  a computer removed: when, and by which; never written over, never taken out
//! <folder>/i/<id>.json      an invite: the keys, sealed with a key from the code, and when it runs out
//! <folder>/o/<name>         the blocks (folder.rs)
//! ```
//!
//! Nobody stands at the door of a folder, so what a server refuses has to be told from the
//! files themselves:
//! - A computer is a member while its record carries a tag made with a generation of the key
//!   from the last removal on. Removing one marks its record and moves the key on; whoever
//!   moves the key on tags the records of those that stay, and the removed one, which is not
//!   given the new key, cannot tag its own again.
//! - Each generation is a file of its own, so two computers that move the key on before a
//!   sync program has carried the other's change both keep theirs: their numbers differ in
//!   their low bits (`next_epoch`), the higher one is the newest, and both open what was sealed
//!   with either. A newest generation that is still wrapped to a removed computer (it was made
//!   by a computer that had not seen the removal) is followed by another (`stale_ring`).
//! - What is written under a key from before the last removal is not taken (engine.rs
//!   `floor_epoch`): the computer that removes seals every block again with the new key, so a
//!   block under an old one is the removed computer's, or one written by a computer that had
//!   not heard yet, whose own next round sends it again.
//! - An invite cannot be made to work once only: it says when it runs out, and runs out soon.
//! - A removal mark is a member's word only with a tag a holder of the key made
//!   (`crypto::removal_tag`); one without, as a Glyx before tags wrote it, counts only for a
//!   computer no member has tagged the record of since (`removal`). A new root in the group's
//!   file (its code changed) is taken only with a tag a holder of the key made
//!   (`crypto::root_tag`). Who can write to the folder can then hold things up, not take a
//!   member out, have it erase what it synced, or be handed the key.
//! - A computer removed from the group can still write to the folder, and still holds the
//!   generations of the key from before its removal. So a generation from before the step of
//!   the last removal this computer knows of (`floor`) says nothing: a removal mark and a new
//!   root count only tagged with one from that step on, and a new generation is taken only
//!   from a computer this one counts a member, which says so with a key the two of them alone
//!   can make (`made`, `crypto::made_tag`), or with the word of a holder of a generation from
//!   that step on (`proof`). The floor alone would not do for a new generation: two members
//!   that move the key on at once both vouch with the generation before, as a removed computer
//!   would. With a generation its maker says who is gone from the group and which root is the
//!   group's (`said_with`), so a computer that gets the key before the removal mark, or after
//!   the floor moved again, still knows.
//!
//! Who can read the folder can still read what was written before a removal, and who can
//! write to it can still delete it all: that is the folder's own sharing to settle.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Map, Value};

use super::place::{self, Local, Place, Stat};
use super::FolderTransport;
use crate::svc::sync::client::{unwrap_all, vouched, wrapped};
use crate::svc::sync::crypto::{self, b64, unb64, AgreeKey, SpaceKey, SpaceKeys};
use crate::svc::sync::transport::{Acked, Change, Failure, PutError, Sum, Transport, Version};

const GROUP_FILE: &str = "glyx-sync.json";
/// The keyring as one file, as the first groups in a folder kept it: still read.
const KEYRING_FILE: &str = "keyring.json";
/// The keyring as a file per generation.
const KEYRING_DIR: &str = "k";
/// A file per removed computer. Not a field of its record only: a computer moving the key on
/// rewrites the records of those it takes for members (to tag them), and one that had not seen
/// a removal yet would write over the mark.
const REMOVED_DIR: &str = "r";

/// When computer `id` was removed, and whether it was asked to erase what it synced, as a member
/// said so: its mark (`r/<id>.json`) with the tag a holder of the key made for it
/// (`crypto::removal_tag`), checked with a generation this computer holds from the step of
/// `floor` on (the last removal it knows of): an earlier one is held by whoever was removed
/// then too, which could tag a mark for any member with it, and have it erase what it synced.
/// A mark without a tag (anyone who can write to the folder can write it, as a Glyx before tags
/// did) says nothing here; `records` takes one only for a computer it never knew as a member.
fn removal(id: &str, mark: Option<&Value>, keys: &SpaceKeys, floor: u32) -> Option<(u64, bool)> {
    let m = mark?;
    let (at, erase) = (m.get("at").and_then(Value::as_u64)?, m.get("erase").and_then(Value::as_bool) == Some(true));
    // Tagged with every generation the remover held, so the removed computer, whichever of them
    // it has, can check it.
    let tags = m.get("tags").and_then(Value::as_object)?;
    let said = tags.iter().any(|(n, tag)| {
        let key = n.parse::<u32>().ok().filter(|n| n >> 16 >= floor >> 16).and_then(|n| keys.epochs.get(&n));
        key.is_some_and(|k| tag.as_str().and_then(unb64).as_deref() == Some(&crypto::removal_tag(k, id, at, erase)[..]))
    });
    said.then_some((at, erase))
}
const DAY_MS: u64 = 86_400_000;

/// How long a change of key waits for a record tagged with a generation that has not arrived
/// (`Record::pending`): a sync program that has not carried it for this long will not; the
/// record is then taken as one nobody vouches for, and the key moves on without it.
const PENDING_MOST_MS: u64 = 86_400_000;

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// A file of the group, read as JSON: None when it is not there or is not JSON; an error when
/// the place could not be read, which is not taken for a file that is not there (a share that
/// does not answer must not make a member look gone).
fn read_json(place: &dyn Place, path: &str) -> io::Result<Option<Value>> {
    Ok(place.read(path)?.and_then(|b| serde_json::from_slice(&b).ok()))
}

fn unwritten(e: io::Error) -> String {
    format!("The sync folder cannot be written ({e}).")
}

fn unread(e: io::Error) -> String {
    format!("The sync folder cannot be read ({e}).")
}

/// Written whole: a reader, and a sync program, see the old file or the new one (on a disk,
/// beside itself under a name of this computer's own, then renamed over).
fn write_json(place: &dyn Place, path: &str, device: &str, doc: &Value) -> Result<(), String> {
    place.write(path, doc.to_string().as_bytes(), device).map(|_| ()).map_err(unwritten)
}

/// The files of `dir` named `<id>.json`: their ids, paths and what they are. A folder that is
/// not there has none.
fn listed(place: &dyn Place, dir: &str) -> io::Result<Vec<(String, String, Stat)>> {
    let files = match place.list(dir) {
        Ok(files) => files,
        Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e),
    };
    let mut out: Vec<(String, String, Stat)> = files.into_iter().filter_map(|(name, stat)| {
        let id = name.strip_suffix(".json")?;
        (!id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric())).then(|| (id.to_string(), format!("{dir}/{name}"), stat))
    }).collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// A number that changes when who is in the group may have: from the names, sizes and times
/// of the computers' records and of the keyring.
fn news_of(place: &dyn Place) -> u64 {
    let mut seen = String::new();
    let mut note = |path: &str, stat: Stat| {
        seen.push_str(&format!("{}:{}:{};", path.rsplit('/').next().unwrap_or(path), stat.size, stat.modified_ms));
    };
    for (_, path, stat) in listed(place, "d").unwrap_or_default() {
        note(&path, stat);
    }
    if let Ok(Some(stat)) = place.stat(KEYRING_FILE) {
        note(KEYRING_FILE, stat);
    }
    for (_, path, stat) in listed(place, KEYRING_DIR).unwrap_or_default().into_iter().chain(listed(place, REMOVED_DIR).unwrap_or_default()) {
        note(&path, stat);
    }
    let digest = crypto::sha256_hex(seen.as_bytes());
    u64::from_str_radix(&digest[..15], 16).unwrap_or(0)
}

/// What makes this computer a member of a group kept in a folder.
pub struct FolderMember {
    /// Where the group is, as shown: the folder's path, or the address of the share or bucket.
    pub folder: PathBuf,
    /// Where the group's files are read and written.
    place: Arc<dyn Place>,
    /// The file this computer keeps its sights of the folder in (folder.rs).
    kept: PathBuf,
    pub group: String,
    pub device: String,
    pub name: String,
    pub agree: AgreeKey,
    pub keys: SpaceKeys,
    pub root_pub: [u8; 32],
    /// The generation of the key the last removal of a computer made: a block under an
    /// earlier one is not taken. Only ever raised.
    pub floor: u32,
    blocks: Arc<FolderTransport>,
    /// The computers this one found tagged by a member once (id → public key, base64): still
    /// members until marked removed, whatever generation their record is tagged with now. A
    /// sync program that carried a new generation of the key before the records it tagged
    /// would otherwise make them look gone, and the next change of key would leave them out.
    known: std::sync::Mutex<std::collections::BTreeMap<String, String>>,
    /// The keys and the floor as the line to the blocks reads them (`FolderLine::still_in`),
    /// to tell a member's removal mark from one anyone could have written.
    line: Arc<std::sync::Mutex<(SpaceKeys, u32)>>,
    /// The computers this one knows were removed by a member's word (id → when): by a mark it
    /// checked, or as the maker of a generation said with it (`heed`). For good: the floor moves
    /// on past the generations a mark was tagged with, and the mark alone then says nothing.
    gone: std::sync::Mutex<std::collections::BTreeMap<String, u64>>,
    /// The generation of the key the group's root came with (`new_code`); 0 for the root the
    /// group was made with. A root said with a generation is taken only when it is a later one.
    root_at: u32,
    /// The generations wrapped to this computer that it did not take (`refresh_keys`): made by
    /// no member it knows. They do not count as the group's newest when the key moves on.
    refused: std::collections::BTreeSet<u32>,
}

impl std::fmt::Debug for FolderMember {
    /// Where and who, never a key.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "FolderMember({} of {} in {})", self.device, self.group, self.folder.display())
    }
}

/// One computer's record, as read from the folder.
struct Record {
    id: String,
    name: String,
    agree_pub: [u8; 32],
    joined: u64,
    via: String,
    /// When it was removed, when a member marked it so.
    removed: Option<u64>,
    /// Its tag is one a holder of the newest generation of the key made.
    tagged: bool,
    /// This computer found it tagged before, with the same public key (`known`).
    known: bool,
    /// Tagged with a generation from the step of the last removal on that this computer has not
    /// got yet: a member the sync program has not carried the news of (`rotate` waits).
    pending: bool,
    /// Its computer's mark (mark.rs), as it gave it.
    mark: Value,
}

impl Record {
    fn live(&self) -> bool {
        self.removed.is_none() && (self.tagged || self.known)
    }
}

/// The keyring of the group in `place`, as `{ "epochs": { n: { root, devices, proof, cut } } }`
/// (the shape a server keeps it in, which client.rs reads): the one-file keyring of the first
/// groups, and over it a file per generation. None when there is no generation yet; an error
/// when the place could not be read whole (a keyring with a generation missing would have the
/// key moved on from the wrong one).
fn read_keyring(place: &dyn Place) -> io::Result<Option<Value>> {
    let mut epochs = read_json(place, KEYRING_FILE)?.and_then(|k| k.get("epochs").and_then(Value::as_object).cloned()).unwrap_or_default();
    for (n, path, _) in listed(place, KEYRING_DIR)? {
        if let (Ok(n), Some(entry)) = (n.parse::<u32>(), read_json(place, &path)?.filter(Value::is_object)) {
            epochs.insert(n.to_string(), entry);
        }
    }
    Ok((!epochs.is_empty()).then(|| json!({ "epochs": epochs })))
}

fn write_generation(place: &dyn Place, device: &str, epoch: u32, entry: &Value) -> Result<(), String> {
    place.make_dir(KEYRING_DIR).map_err(unwritten)?;
    write_json(place, &format!("{KEYRING_DIR}/{epoch}.json"), device, entry)
}

/// The number of the generation after `latest`, as `device` makes it: the next step in the high
/// bits, and in the low 16 bits a number of `device`'s own. Two computers that move the key on
/// at once take two numbers, not one (the same 16 bits for two computers: one time in 65,536).
fn next_epoch(latest: u32, device: &str) -> Result<u32, String> {
    let own = u32::from_str_radix(&crypto::sha256_hex(device.as_bytes())[..4], 16).unwrap_or(0) & 0xffff;
    // Never back to a low number: a generation is the newest by its number.
    if latest >> 16 >= 0xffff {
        return Err("The group's key has no later number to move on to.".into());
    }
    Ok((((latest >> 16) + 1) << 16) | own)
}

/// What the maker of a generation says with it beside the key, as its entry in the keyring
/// carries it: the computers removed from the group (`gone`: id → when), those in it (`members`:
/// id → public key, the maker's own among them), and the group's root with the generation it
/// came with (`root_pub`, `root_at`). In one fixed order, to be bound to the maker's word
/// (`crypto::made_tag`): changed by anyone else, the word no longer checks.
fn said_with(entry: &Value) -> Vec<u8> {
    let listed = |k: &str| entry.get(k).and_then(Value::as_object).into_iter().flatten();
    let mut gone: Vec<(&String, u64)> = listed("gone").map(|(id, at)| (id, at.as_u64().unwrap_or(0))).collect();
    gone.sort();
    let mut members: Vec<(&String, &str)> = listed("members").map(|(id, public)| (id, public.as_str().unwrap_or(""))).collect();
    members.sort();
    let mut out = String::new();
    for (id, at) in gone {
        out.push_str(&format!("gone\0{id}\0{at}\n"));
    }
    for (id, public) in members {
        out.push_str(&format!("in\0{id}\0{public}\n"));
    }
    out.push_str(&format!("root\0{}\0{}", entry.get("root_pub").and_then(Value::as_str).unwrap_or(""), entry.get("root_at").and_then(Value::as_u64).unwrap_or(0)));
    out.into_bytes()
}

/// The group a folder holds, or why it holds none that can be joined.
fn group_of(place: &dyn Place) -> Result<Value, String> {
    let doc = read_json(place, GROUP_FILE).map_err(unread)?.ok_or("No group syncs through this folder yet. Start one on the computer that has your data, then join it here with its code.")?;
    if doc.get("glyx").and_then(Value::as_str) != Some("sync-folder") || doc.get("f").and_then(Value::as_u64) != Some(1) {
        return Err("This folder was made by a Glyx this one cannot read. Update Glyx.".into());
    }
    Ok(doc)
}

fn bytes32(v: &Value, key: &str) -> Option<[u8; 32]> {
    unb64(v.get(key)?.as_str()?)?.try_into().ok()
}

/// The generation of the key the keyring says the last removal made, as far as `keys` can
/// tell: the mark of it is one only a holder of that generation can make.
fn floor_of(keyring: &Value, keys: &SpaceKeys) -> u32 {
    keys.epochs.iter().filter(|(n, k)| keyring["epochs"][n.to_string()]["cut"].as_str() == Some(b64(&crypto::cut(k)).as_str())).map(|(n, _)| *n).max().unwrap_or(0)
}

/// Where a group kept in `place` is, as shown (`FolderMember::folder`).
fn shown(place: &dyn Place) -> PathBuf {
    place.local().map_or_else(|| PathBuf::from(place.describe()), Path::to_path_buf)
}

impl FolderMember {
    fn blocks_of(place: &Arc<dyn Place>, kept: &Path, device: &str) -> Result<Arc<FolderTransport>, String> {
        FolderTransport::open_at(place.clone(), kept, device).map(Arc::new).map_err(|f| match f {
            Failure::Offline(e) | Failure::Refused(e) | Failure::Full(e) => e,
            Failure::Removed => "This computer was removed from the group.".into(),
        })
    }

    /// Starts a group in `place` (a folder on this computer, a WebDAV share, a bucket:
    /// place.rs), which must be empty, with this computer as its first member. Returns the member and the group's code, shown once: what another computer
    /// types to come in, and the one way back in when every computer is lost.
    pub fn create_at(place: Arc<dyn Place>, kept: &Path, name: &str) -> Result<(FolderMember, String), String> {
        let at: &dyn Place = &*place;
        at.make_dir("").map_err(unwritten)?;
        if at.stat(GROUP_FILE).map_err(unread)?.is_some() {
            return Err("A group syncs through this folder already. Join it with the group's code, or with an invite made on a computer that syncs.".into());
        }
        if !at.is_empty().map_err(unread)? {
            return Err("Choose an empty folder: Glyx keeps files of its own in it, and nothing else should be there.".into());
        }
        let (root, agree, keys) = (AgreeKey::new_random(), AgreeKey::new_random(), SpaceKeys::new_random());
        let (group, device) = (crypto::hex(&crypto::random::<16>()), crypto::hex(&crypto::random::<8>()));
        let secret = crypto::random::<{ crypto::RECOVERY_BYTES }>();
        let carried = crypto::carried(&secret, "recovery");
        let (epoch, key) = keys.latest().ok_or("no key")?;
        let first = json!({
            "root": wrapped(epoch, key, &keys.names, &root.public()), "devices": { &device: wrapped(epoch, key, &keys.names, &agree.public()) }, "proof": b64(&crypto::vouch_first(&root, key)),
        });
        let doc = json!({
            "glyx": "sync-folder", "f": 1, "group": group, "root_pub": b64(&root.public()), "created": now_ms(),
            "recovery_id": carried.id, "recovery_wrap": b64(&crypto::seal(&carried.key, b"root", &root.to_bytes())),
        });
        for dir in ["d", "i"] {
            at.make_dir(dir).map_err(unwritten)?;
        }
        let _ = std::fs::remove_file(kept);
        let blocks = Self::blocks_of(&place, kept, &device)?;
        write_generation(at, &device, epoch, &first)?;
        let line = Arc::new(std::sync::Mutex::new((keys.clone(), 0)));
        let me = FolderMember { folder: shown(at), place: place.clone(), kept: kept.to_path_buf(), group, device, name: name.to_string(), agree, keys, root_pub: root.public(), floor: 0, blocks, known: Default::default(), line, gone: Default::default(), root_at: 0, refused: Default::default() };
        me.write_record(&me.device, name, &me.agree.public(), ("first", now_ms()), None)?;
        // Last: with it the folder holds a group, whole.
        write_json(at, GROUP_FILE, &me.device, &doc)?;
        Ok((me, crypto::code_of(&secret, 5)))
    }

    /// Comes in with the keys in hand: a new computer of the group, its record written.
    /// `said`: the floor and the generation the root came with, as the computer that made the
    /// invite knew them (none by the group's code: the folder is all there is to go by).
    fn enroll(place: Arc<dyn Place>, kept: &Path, group: &Value, keys: SpaceKeys, (name, via): (&str, &str), said: Option<(u32, u32)>) -> Result<FolderMember, String> {
        let root_pub = bytes32(group, "root_pub").ok_or("The group's file in this folder is damaged.")?;
        let keyring = read_keyring(&*place).map_err(unread)?.unwrap_or(Value::Null);
        let device = crypto::hex(&crypto::random::<8>());
        let _ = std::fs::remove_file(kept);
        let blocks = Self::blocks_of(&place, kept, &device)?;
        // The floor an invite names stands whatever the folder's keyring shows now: who can
        // write to the folder can take the generation of the last removal out of it.
        let floor = floor_of(&keyring, &keys).max(said.map_or(0, |s| s.0));
        let root_at = said.map_or_else(|| group.get("root_epoch").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()).unwrap_or(0), |s| s.1);
        let mut me = FolderMember {
            folder: shown(&*place), place, kept: kept.to_path_buf(), group: group["group"].as_str().unwrap_or("").to_string(), device, name: name.to_string(),
            agree: AgreeKey::new_random(), line: Arc::new(std::sync::Mutex::new((keys.clone(), floor))), keys, root_pub, floor, blocks, known: Default::default(),
            gone: Default::default(), root_at, refused: Default::default(),
        };
        me.place.make_dir("d").map_err(unwritten)?;
        me.write_record(&me.device, name, &me.agree.public(), (via, now_ms()), None)?;
        // Who the members are as it comes in, before any change of key moves the floor, and
        // who the makers of the generations it holds said is gone.
        let _ = me.records();
        me.heed_held(&keyring);
        Ok(me)
    }

    /// Comes in by the group's code, which opens the group's root, and with it every
    /// generation of the key in the keyring.
    pub fn join_code_at(place: Arc<dyn Place>, kept: &Path, code: &str, name: &str) -> Result<FolderMember, String> {
        let group = group_of(&*place)?;
        let secret = crypto::bytes_of(code, crypto::RECOVERY_BYTES).ok_or("That is not a group's code. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "recovery");
        if group.get("recovery_id").and_then(Value::as_str) != Some(carried.id.as_str()) {
            return Err("That code is not this folder's group's.".into());
        }
        let opened = group.get("recovery_wrap").and_then(Value::as_str).and_then(unb64).and_then(|b| crypto::open(&carried.key, b"root", &b));
        let root = opened.and_then(|b| b.try_into().ok()).map(AgreeKey::from_bytes).ok_or("The code does not open the group.")?;
        let keyring = read_keyring(&*place).map_err(unread)?.ok_or("The group's keys are not in this folder yet. If a sync program carries it, wait for it to finish.")?;
        let keys = unwrap_all(&keyring, &root, None).ok_or("The group's keys do not open with that code.")?;
        // Anyone who can write to the folder can wrap a key to the root's public half: the
        // keys are taken only as a chain from the one the root vouches for.
        if Some(root.public()) != bytes32(&group, "root_pub") || !vouched(&keyring, &keys, &root) {
            return Err("The keys in this folder are not ones a computer of the group made. Do not sync through it.".into());
        }
        Self::enroll(place, kept, &group, keys, (name, "code"), None)
    }

    /// Comes in by an invite code a computer of the group made.
    pub fn join_invite_at(place: Arc<dyn Place>, kept: &Path, code: &str, name: &str) -> Result<FolderMember, String> {
        let group = group_of(&*place)?;
        let secret = crypto::bytes_of(code, crypto::INVITE_BYTES).ok_or("That is not an invite code. Check it for a mistyped character.")?;
        let carried = crypto::carried(&secret, "invite");
        let file = format!("i/{}.json", carried.id);
        let plain = read_json(&*place, &file).map_err(unread)?.and_then(|v| unb64(v.get("blob")?.as_str()?)).and_then(|b| crypto::open(&carried.key, b"invite", &b));
        let inside: Value = plain.and_then(|p| serde_json::from_slice(&p).ok()).ok_or("No invite with that code is in this folder: it was used, it ran out, or the folder has not been carried here yet.")?;
        // When it runs out is in what the code seals: nobody else can move it.
        if inside.get("expires").and_then(Value::as_u64).unwrap_or(0) <= now_ms() {
            let _ = place.remove(&file);
            return Err("That invite ran out. Make a new one on a computer that syncs.".into());
        }
        if inside.get("group") != group.get("group") {
            return Err("That invite is another group's.".into());
        }
        let keys = SpaceKeys::from_json(&inside["keys"]).ok_or("The invite holds no keys.")?;
        // The root the invite names (one from before says none) is the group's file's.
        if inside.get("root_pub").and_then(Value::as_str).is_some_and(|r| group.get("root_pub").and_then(Value::as_str) != Some(r)) {
            return Err("The group's file in this folder names another key than the invite. Do not sync through it.".into());
        }
        let number = |k: &str| inside.get(k).and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
        let me = Self::enroll(place, kept, &group, keys, (name, "invite"), Some((number("floor"), number("root_at"))))?;
        // Used: taken out, so far as a folder lets one be.
        let _ = me.place.remove(&file);
        Ok(me)
    }

    /// The blocks of the group, as this computer's engine and its watch both reach them.
    pub fn transport(&self) -> FolderLine {
        FolderLine { blocks: self.blocks.clone(), place: self.place.clone(), device: self.device.clone(), keys: self.line.clone() }
    }

    pub fn news(&self) -> u64 {
        news_of(&*self.place)
    }

    fn record_path(id: &str) -> String {
        format!("d/{id}.json")
    }

    /// Writes a computer's record, tagged with the newest generation of the key this
    /// computer holds: `came` is how and when it came in.
    fn write_record(&self, id: &str, name: &str, agree_pub: &[u8; 32], came: (&str, u64), removed: Option<u64>) -> Result<(), String> {
        let (epoch, key) = self.keys.latest().ok_or("This computer has no key of the space.")?;
        let sealed = self.keys.seal(&format!("device:{id}"), name.as_bytes()).ok_or("This computer has no key of the space.")?;
        // Its mark (mark.rs) stays as that computer gave it.
        let mark = read_json(&*self.place, &Self::record_path(id)).map_err(unread)?.and_then(|d| d.get("mark").cloned()).unwrap_or(Value::Null);
        let doc = json!({
            "id": id, "agree_pub": b64(agree_pub), "joined": came.1, "via": came.0, "removed": removed, "name": b64(&sealed),
            "epoch": epoch, "tag": b64(&crypto::member_tag(key, id, agree_pub)), "mark": mark,
        });
        write_json(&*self.place, &Self::record_path(id), &self.device, &doc)
    }

    /// The computers' records. An error when the place could not be read whole: a change of key
    /// made from part of them would leave the others out.
    fn records(&self) -> io::Result<Vec<Record>> {
        self.records_by(Some(self.floor))
    }

    /// `records`, with the removal marks judged by `marks` as the floor (`removal`); None: no
    /// mark is judged by its tags, and only who is known to be gone already counts as removed.
    fn records_by(&self, marks: Option<u32>) -> io::Result<Vec<Record>> {
        let place = &*self.place;
        let removals: std::collections::BTreeSet<String> = listed(place, REMOVED_DIR)?.into_iter().map(|(id, _, _)| id).collect();
        let mut out = Vec::new();
        for (id, path, stat) in listed(place, "d")? {
            let Some(doc) = read_json(place, &path)? else { continue };
            let Some(agree_pub) = bytes32(&doc, "agree_pub") else { continue };
            if doc.get("id").and_then(Value::as_str) != Some(id.as_str()) {
                continue;
            }
            let name = doc.get("name").and_then(Value::as_str).and_then(unb64).and_then(|b| self.keys.open(&format!("device:{id}"), &b).ok()).and_then(|b| String::from_utf8(b).ok());
            // Tagged with a generation from the step of the last removal on (`next_epoch`): by a
            // member of the group as it has been since. Not only the newest, nor only the last
            // removal's: two computers that moved the key on at once each tag the records with
            // their own, and both are of that step.
            let epoch = doc.get("epoch").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()).filter(|e| e >> 16 >= self.floor >> 16);
            let key = epoch.and_then(|e| self.keys.epochs.get(&e));
            // Not for ever: a record whose file is older than `PENDING_MOST_MS` (by the place's
            // clock) waits no more.
            let recent = place.now_ms().saturating_sub(stat.modified_ms) < PENDING_MOST_MS;
            let unheard = epoch.is_some() && key.is_none() && recent;
            let tagged = key.is_some_and(|k| doc.get("tag").and_then(Value::as_str) == Some(b64(&crypto::member_tag(k, &id, &agree_pub)).as_str()));
            let mark = if removals.contains(&id) { read_json(place, &format!("{REMOVED_DIR}/{id}.json"))? } else { None };
            // Trusted once, trusted until removed; a new public key under the same id is not.
            let mut known = self.known.lock().unwrap();
            let pubkey = b64(&agree_pub);
            // Removed by a member's word; or, with a mark or a `removed` of a Glyx before tags,
            // a computer neither tagged now nor ever known here as a member: whoever can write
            // to the folder could otherwise take its tag off and mark it.
            let unsaid = mark.as_ref().and_then(|m| m.get("at").and_then(Value::as_u64)).or(doc.get("removed").and_then(Value::as_u64));
            let was_known = known.get(&id) == Some(&pubkey);
            // A member's word once is its word for good (`gone`): the floor moves on past the
            // generations its mark was tagged with.
            let mut gone = self.gone.lock().unwrap();
            if let Some((at, _)) = marks.and_then(|floor| removal(&id, mark.as_ref(), &self.keys, floor)) {
                gone.entry(id.clone()).or_insert(at);
            }
            let removed = gone.get(&id).copied().or(unsaid.filter(|_| !tagged && !was_known));
            drop(gone);
            if removed.is_some() {
                known.remove(&id);
            } else if tagged {
                known.insert(id.clone(), pubkey.clone());
            }
            let trusted = removed.is_none() && known.get(&id) == Some(&pubkey);
            drop(known);
            out.push(Record {
                name: name.unwrap_or_default(), agree_pub, joined: doc.get("joined").and_then(Value::as_u64).unwrap_or(0), via: doc.get("via").and_then(Value::as_str).unwrap_or("").to_string(),
                removed, tagged, known: trusted, pending: unheard && removed.is_none() && !tagged && !trusted, mark: doc.get("mark").cloned().unwrap_or(Value::Null), id,
            });
        }
        Ok(out)
    }

    /// The group as its computers see it, in the shape the server gives (client.rs `devices`):
    /// the computers, the invites that wait. A computer whose record no member vouches for
    /// any more counts as removed, at a time nobody knows (1).
    pub fn devices(&mut self) -> Result<Value, Failure> {
        // With the newest key, or the others' records, tagged with it, would all look removed.
        self.refresh_keys()?;
        let now = now_ms();
        let records = self.records().map_err(|e| Failure::Offline(unread(e)))?;
        let devices: Vec<Value> = records.iter().map(|r| json!({
            "mark": r.mark,
            "id": r.id, "name": if r.name.is_empty() { r.id.clone() } else { r.name.clone() }, "joined": r.joined, "via": r.via, "agree_pub": b64(&r.agree_pub),
            "removed": r.removed.or((!(r.tagged || r.known || r.pending)).then_some(1)),
        })).collect();
        let pending: Vec<String> = records.into_iter().filter(|r| r.pending).map(|r| if r.name.is_empty() { r.id } else { r.name }).collect();
        let invites: Vec<Value> = listed(&*self.place, "i").unwrap_or_default().into_iter().filter_map(|(id, path, _)| {
            let doc = read_json(&*self.place, &path).ok()??;
            let expires = doc.get("expires")?.as_u64()?;
            if expires <= now {
                let _ = self.place.remove(&path);
                return None;
            }
            Some(json!({ "id": id, "expires": expires, "by": doc.get("by"), "made": doc.get("made") }))
        }).collect();
        let mut out = json!({ "devices": devices, "invites": invites, "members": self.news(), "rotate": false, "time": now });
        if !pending.is_empty() {
            out["error"] = json!(format!("The sync folder is still bringing a change from another computer ({}). Removing a computer waits for it, a day at most.", pending.join(", ")));
        }
        Ok(out)
    }

    /// Puts this computer's mark (mark.rs) in its record.
    pub fn set_mark(&self, mark: &str) -> Result<(), String> {
        let path = Self::record_path(&self.device);
        let mut doc = read_json(&*self.place, &path).map_err(unread)?.ok_or("This computer's record is not in the folder.")?;
        if doc.get("mark").and_then(Value::as_str) == Some(mark) {
            return Ok(());
        }
        doc["mark"] = json!(mark);
        write_json(&*self.place, &path, &self.device, &doc)
    }

    pub fn rename(&mut self, device: &str, name: &str) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err("a name of 1 to 80 characters".into());
        }
        let r = self.records().map_err(unread)?.into_iter().find(|r| r.id == device).ok_or("no such computer")?;
        self.write_record(&r.id, name, &r.agree_pub, (&r.via, r.joined), r.removed)?;
        if device == self.device {
            self.name = name.to_string();
        }
        Ok(())
    }

    /// An invite code good for `days` (a week at most; nothing can make it work once only, so
    /// it should not wait long). What the folder keeps of it opens only with the code.
    pub fn invite(&mut self, days: u64) -> Result<(String, u64), String> {
        self.refresh_keys().map_err(|_| "The sync folder cannot be read.".to_string())?;
        let secret = crypto::random::<{ crypto::INVITE_BYTES }>();
        let carried = crypto::carried(&secret, "invite");
        let expires = now_ms() + days.clamp(1, 7) * DAY_MS;
        let blob = crypto::seal(&carried.key, b"invite", json!({ "group": self.group, "keys": self.keys.to_json(), "expires": expires, "root_pub": b64(&self.root_pub), "floor": self.floor, "root_at": self.root_at }).to_string().as_bytes());
        self.place.make_dir("i").map_err(unwritten)?;
        write_json(&*self.place, &format!("i/{}.json", carried.id), &self.device, &json!({ "blob": b64(&blob), "expires": expires, "by": self.device, "made": now_ms() }))?;
        Ok((crypto::code_of(&secret, 4), expires))
    }

    pub fn cancel_invite(&self, id: &str) -> Result<(), String> {
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("no such invite".into());
        }
        let _ = self.place.remove(&format!("i/{id}.json"));
        Ok(())
    }

    /// Whether generation `n` of the key, `k`, was made by a computer this one counts a member
    /// (`known`: tagged by a member, and not removed since), as its entry in the keyring says to
    /// this computer with the key the two of them alone can make (`crypto::made_tag`), together
    /// with what the maker said with it (`said_with`). A removed computer, which holds only keys
    /// of the space, cannot say it in a member's name, and is none itself.
    fn made_by_member(&self, n: u32, k: &SpaceKey, entry: &Value) -> bool {
        let Some(by) = entry.get("by").and_then(Value::as_str) else { return false };
        let theirs = self.known.lock().unwrap().get(by).cloned();
        theirs.is_some_and(|t| self.made_with(n, k, entry, &t))
    }

    /// Whether the entry of generation `n` says to this computer that the holder of the device
    /// key whose public half is `theirs` (base64) made it, with what is said with it.
    fn made_with(&self, n: u32, k: &SpaceKey, entry: &Value, theirs: &str) -> bool {
        let Some(pair) = unb64(theirs).and_then(|b| <[u8; 32]>::try_from(b).ok()).and_then(|t| self.agree.pair(&t)) else { return false };
        let said = entry.get("made").and_then(|m| m.get(&self.device)).and_then(Value::as_str).and_then(unb64);
        said.as_deref() == Some(&crypto::made_tag(&pair, n, k, &said_with(entry))[..])
    }

    /// The maker of a generation taken on the word of a holder of a generation from the floor's
    /// step on (`refresh_keys`) is a member on that word, as a computer whose record such a
    /// holder tagged is: known from now on by the key the entry gives for it, when the maker's
    /// own word in the entry checks with that key, and it is not gone.
    fn meet_maker(&self, n: u32, k: &SpaceKey, entry: &Value) {
        let Some(by) = entry.get("by").and_then(Value::as_str) else { return };
        let Some(theirs) = entry.get("members").and_then(|m| m.get(by)).and_then(Value::as_str) else { return };
        if self.made_with(n, k, entry, theirs) && !self.gone.lock().unwrap().contains_key(by) {
            self.known.lock().unwrap().entry(by.to_string()).or_insert_with(|| theirs.to_string());
        }
    }

    /// What a member said with a generation it made (`said_with`), taken as its word: the
    /// computers gone from the group are gone here too, for good; those in it are known here
    /// (so the next generation one of them makes is taken, should its record not have come, or
    /// be tagged with a generation that has not); the group's root is the one it names, when
    /// that came with a later generation than the one this computer has.
    fn heed(&mut self, entry: &Value) {
        let (mut gone, mut known) = (self.gone.lock().unwrap(), self.known.lock().unwrap());
        for (id, at) in entry.get("gone").and_then(Value::as_object).into_iter().flatten().filter(|(id, _)| **id != self.device) {
            gone.entry(id.clone()).or_insert(at.as_u64().unwrap_or(1));
            known.remove(id);
        }
        for (id, public) in entry.get("members").and_then(Value::as_object).into_iter().flatten().filter(|(id, _)| !gone.contains_key(*id)) {
            if let Some(public) = public.as_str().filter(|p| unb64(p).is_some_and(|b| b.len() == 32)) {
                known.entry(id.clone()).or_insert_with(|| public.to_string());
            }
        }
        drop((gone, known));
        let at = entry.get("root_at").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()).unwrap_or(0);
        if let Some(root) = bytes32(entry, "root_pub").filter(|_| at > self.root_at) {
            self.root_pub = root;
            self.root_at = at;
        }
    }

    /// `heed`, for each generation this computer holds from the floor's step on that a member
    /// made: at each look, so what was said with one is not lost when Glyx closed between
    /// keeping the key and keeping the rest.
    fn heed_held(&mut self, keyring: &Value) {
        let held: Vec<(u32, SpaceKey)> = self.keys.epochs.iter().filter(|(n, _)| **n >> 16 >= self.floor >> 16).map(|(n, k)| (*n, k.clone())).collect();
        for (n, k) in held {
            let entry = &keyring["epochs"][n.to_string()];
            if self.made_by_member(n, &k, entry) {
                self.heed(entry);
            }
        }
    }

    /// The root as the group's file says now, when a Glyx before roots were said with a
    /// generation changed the group's code: taken only with the tag a holder of the key made
    /// with it (`crypto::root_tag`), under a generation from the floor's step on and later than
    /// the one this computer's root came with. Who can write to the folder could put a root of
    /// their own there, and be wrapped every generation from then on; a computer removed from
    /// the group, which can tag it with a generation from before its removal, as well.
    fn take_root(&mut self) {
        let Ok(g) = group_of(&*self.place) else { return };
        let Some(now) = bytes32(&g, "root_pub").filter(|now| *now != self.root_pub) else { return };
        let at = g.get("root_epoch").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()).filter(|e| e >> 16 >= self.floor >> 16 && *e > self.root_at);
        let tag = g.get("root_tag").and_then(Value::as_str).and_then(unb64);
        match at.filter(|e| self.keys.epochs.get(e).is_some_and(|k| tag.as_deref() == Some(&crypto::root_tag(k, &now)[..]))) {
            Some(e) => (self.root_pub, self.root_at) = (now, e),
            None => log::warn!("sync: the folder's group names a root no computer of the group vouched for; the key stays wrapped to the one this computer knows"),
        }
    }

    /// The generations of the key this computer lacks, from the keyring, each taken only from a
    /// computer it counts a member (`made_by_member`) or on the word of a holder of a generation
    /// from the floor's step on; and the generation the last removal made. True when it got one.
    pub fn refresh_keys(&mut self) -> Result<bool, Failure> {
        let Some(keyring) = read_keyring(&*self.place).map_err(|e| Failure::Offline(unread(e)))? else { return Ok(false) };
        let before = self.keys.epochs.len();
        let mine = unwrap_all(&keyring, &self.agree, Some(&self.device)).map(|m| m.epochs).unwrap_or_default();
        let new: Vec<(u32, SpaceKey)> = mine.iter().filter(|(n, _)| !self.keys.epochs.contains_key(n)).map(|(n, k)| (*n, k.clone())).collect();
        if !new.is_empty() {
            // Who is a member, as the folder says now, before a generation is taken from one.
            // No removal mark is judged yet: this computer may have been away while one was
            // removed, and a mark that one tagged with what it holds would pass by the floor
            // as it stood then.
            let _ = self.records_by(None);
            self.take_root();
        }
        self.heed_held(&keyring);
        // The floor as it moves in this look, and whether a generation that moved it was made
        // by a Glyx before makers said who is gone with one.
        let (mut floor, mut plain_cut) = (self.floor, false);
        // In order, so a generation vouched for by one taken a moment ago is taken too, and one
        // made by a computer an earlier one says is gone is not.
        for (n, k) in new {
            let entry = &keyring["epochs"][n.to_string()];
            let mut by_member = self.made_by_member(n, &k, entry);
            // Or vouched for by a holder of a generation from the floor's step on (a Glyx before
            // makers said so; a member this computer has not met). Not by one of an earlier
            // generation alone: a computer removed since holds those. (Two members that moved
            // the key on at once both vouch with the one before: those are told by their makers.)
            let proof = entry["proof"].as_str().and_then(unb64);
            let vouched = self.keys.epochs.range(..n).any(|(held, prev)| held >> 16 >= floor >> 16 && proof.as_deref() == Some(&crypto::vouch(prev, &k)[..]));
            if !by_member && !vouched {
                log::warn!("sync: generation {n} of the group's key in the folder was made by no computer this one counts a member; not taken");
                continue;
            }
            self.keys.epochs.insert(n, k.clone());
            if !by_member {
                self.meet_maker(n, &k, entry);
                by_member = self.made_by_member(n, &k, entry);
            }
            if by_member {
                self.heed(entry);
            }
            // A removal made it: the next ones in this look are judged by it, not by the floor
            // this computer came with (it may have been away since before that removal).
            if entry["cut"].as_str() == Some(b64(&crypto::cut(&k)).as_str()) && n > floor {
                (floor, plain_cut) = (n, plain_cut || !by_member);
            }
        }
        self.refused = mine.keys().filter(|n| !self.keys.epochs.contains_key(n)).copied().collect();
        // The members as they stand before the floor moves: one whose record is tagged with a
        // generation from before it is trusted (`known`) before it would stop counting. The
        // removal marks are judged by the floor as it is now: who was removed before is told by
        // the generations' makers (`heed`). But for a generation of a Glyx before makers said
        // so: its removal's mark is tagged with the generations from before it only, and is
        // read by the floor this computer came with, this once.
        let _ = self.records_by(Some(if plain_cut { self.floor } else { floor }));
        self.floor = self.floor.max(floor_of(&keyring, &self.keys));
        let got = self.keys.epochs.len() > before;
        self.share();
        // It was given the new key, so it stays: its record says so again, should whoever
        // moved the key on not have come to it.
        if let Some(mine) = self.records().unwrap_or_default().into_iter().find(|r| r.id == self.device).filter(|r| r.removed.is_none() && !r.tagged) {
            let _ = self.write_record(&mine.id, &self.name, &mine.agree_pub, (&mine.via, mine.joined), None);
        }
        Ok(got)
    }

    /// A new generation of the key for the computers that are members now, and their records
    /// tagged with it. The invites, which carry the keys from before, go.
    pub fn rotate(&mut self) -> Result<(), String> {
        self.rotate_with(None)
    }

    /// `rotate`; with `root`, the generation is wrapped to that root instead of the group's,
    /// and vouched for by it as a group's first is (`new_code`).
    fn rotate_with(&mut self, root: Option<&AgreeKey>) -> Result<(), String> {
        self.refresh_keys().map_err(|_| "The sync folder cannot be read.".to_string())?;
        // The root as the group's file says now: its code may have been changed on another
        // computer, by a Glyx that did not say so with the generation it made (`heed`).
        self.take_root();
        let keyring = read_keyring(&*self.place).map_err(unread)?.ok_or("The group's keys are not in the folder.")?;
        // The newest generation there is, but for those wrapped to this computer that it did not
        // take: made by no member, they hold nothing up and their numbers count for nothing.
        let latest = keyring["epochs"].as_object().into_iter().flatten().filter_map(|(n, _)| n.parse::<u32>().ok()).filter(|n| !self.refused.contains(n)).max().unwrap_or(0);
        let Some((held_at, held)) = self.keys.latest().map(|(n, k)| (n, k.clone())) else { return Err("This computer has no key of the space.".into()) };
        let records = self.records().map_err(unread)?;
        // A record tagged with a generation not here yet: the sync program is still carrying
        // another computer's change of key. Moved on now, the key would leave that member out;
        // it waits. (Whoever can write to the folder can hold this up, never come in by it.)
        if records.iter().any(|r| r.pending) {
            return Err("The sync folder is still bringing another computer's change. Glyx tries again once it has come.".into());
        }
        if held_at < latest {
            return Err("This computer lacks the group's newest key. Let it sync first.".into());
        }
        let (epoch, key) = (next_epoch(latest, &self.device)?, SpaceKey::new_random());
        let live: Vec<Record> = records.into_iter().filter(Record::live).collect();
        let to: Map<String, Value> = live.iter().map(|r| (r.id.clone(), json!(wrapped(epoch, &key, &self.keys.names, &r.agree_pub)))).collect();
        let root_pub = root.map_or(self.root_pub, AgreeKey::public);
        // Said with it (`said_with`): who is gone from the group as this computer knows it, the
        // one being removed now included; who is in it, with their keys; and the root, when it
        // is not the one the group was made with. A computer that takes this generation knows
        // them from it alone.
        let root_at = if root.is_some() { epoch } else { self.root_at };
        let members: Map<String, Value> = live.iter().map(|r| (r.id.clone(), json!(b64(&r.agree_pub)))).collect();
        let mut entry = json!({
            "root": wrapped(epoch, &key, &self.keys.names, &root_pub), "devices": to,
            "proof": b64(&crypto::vouch(&held, &key)), "cut": b64(&crypto::cut(&key)),
            "by": self.device, "gone": self.gone.lock().unwrap().clone(), "members": members,
        });
        if root_at > 0 {
            entry["root_pub"] = json!(b64(&root_pub));
            entry["root_at"] = json!(root_at);
        }
        if let Some(root) = root {
            entry["first"] = json!(b64(&crypto::vouch_first(root, &key)));
        }
        // And to each computer it is wrapped to, that this computer made it (`made_by_member`).
        let said = said_with(&entry);
        let made: Map<String, Value> = live.iter().filter_map(|r| Some((r.id.clone(), json!(b64(&crypto::made_tag(&self.agree.pair(&r.agree_pub)?, epoch, &key, &said)))))).collect();
        entry["made"] = json!(made);
        // A file of its own: whatever another computer wrote meanwhile stays.
        write_generation(&*self.place, &self.device, epoch, &entry)?;
        self.keys.epochs.insert(epoch, key);
        self.floor = epoch;
        self.share();
        for r in &live {
            self.write_record(&r.id, &r.name, &r.agree_pub, (&r.via, r.joined), None)?;
        }
        for (_, invite, _) in listed(&*self.place, "i").unwrap_or_default() {
            let _ = self.place.remove(&invite);
        }
        Ok(())
    }

    /// A new code for the group, for one that got out (shown once, as at `create`). The group
    /// gets a new root, which the new code opens, and the key moves on wrapped to it and to the
    /// members, as when a computer is removed: whoever holds the old code (or a copy of the old
    /// group's file) opens what was written before, and nothing after. The caller then seals
    /// every block again with the new key (engine.rs `reseal`). Invites go.
    pub fn new_code(&mut self) -> Result<String, String> {
        let root = AgreeKey::new_random();
        let secret = crypto::random::<{ crypto::RECOVERY_BYTES }>();
        let carried = crypto::carried(&secret, "recovery");
        let mut doc = group_of(&*self.place)?;
        // The key first, wrapped to the new root: until the group's file names it, the old code
        // still works and the new one, not shown yet, opens nothing.
        self.rotate_with(Some(&root))?;
        let (epoch, key) = self.keys.latest().ok_or("This computer has no key of the space.")?;
        doc["root_pub"] = json!(b64(&root.public()));
        doc["root_epoch"] = json!(epoch);
        doc["root_tag"] = json!(b64(&crypto::root_tag(key, &root.public())));
        doc["recovery_id"] = json!(carried.id);
        doc["recovery_wrap"] = json!(b64(&crypto::seal(&carried.key, b"root", &root.to_bytes())));
        doc["coded"] = json!(now_ms());
        write_json(&*self.place, GROUP_FILE, &self.device, &doc)?;
        (self.root_pub, self.root_at) = (root.public(), epoch);
        Ok(crypto::code_of(&secret, 5))
    }

    /// Whether the newest generation of the key is still wrapped to a computer marked removed:
    /// made by a computer that had not seen the removal yet (two removals at once, on two
    /// computers). It is then to be followed by another, wrapped to the members alone.
    pub fn stale_ring(&self) -> bool {
        let Ok(Some(keyring)) = read_keyring(&*self.place) else { return false };
        let Some((latest, _)) = self.keys.latest() else { return false };
        let removed: Vec<String> = self.records().unwrap_or_default().into_iter().filter(|r| r.removed.is_some()).map(|r| r.id).collect();
        let wrapped_to = &keyring["epochs"][latest.to_string()]["devices"];
        removed.iter().any(|id| wrapped_to.get(id).is_some())
    }

    /// Removes a computer: its record is marked, and the key moves on without it. The caller
    /// then seals every block again with the new key (engine.rs `reseal`), from when on what
    /// is under an old one is not taken.
    /// With `erase`, the mark also asks that computer to erase what it synced (docs/sync.md
    /// §5.3), which it reads when it finds itself removed (`erase_asked`); asked of one removed
    /// before, the mark is written again with it.
    pub fn remove(&mut self, device: &str, erase: bool) -> Result<(), String> {
        if device == self.device {
            return Err("To take this computer out, leave the group on it.".into());
        }
        self.refresh_keys().map_err(|_| "The sync folder cannot be read.".to_string())?;
        let r = self.records().map_err(unread)?.into_iter().find(|r| r.id == device).ok_or("no such computer")?;
        let mark = format!("{REMOVED_DIR}/{device}.json");
        let was = read_json(&*self.place, &mark).ok().flatten();
        let asked = removal(device, was.as_ref(), &self.keys, self.floor).is_some_and(|(_, e)| e);
        if r.removed.is_none() || (erase && !asked) {
            let at = r.removed.unwrap_or_else(now_ms);
            let erase = erase || asked;
            // Tagged with every generation this computer holds (`removal`): the removed one can
            // check it with whichever of them it has from its floor's step on. The others learn
            // of the removal for good from the generation made next (`rotate_with`, `heed`).
            let tags: Map<String, Value> = self.keys.epochs.iter().map(|(n, k)| (n.to_string(), json!(b64(&crypto::removal_tag(k, device, at, erase))))).collect();
            self.place.make_dir(REMOVED_DIR).map_err(unwritten)?;
            write_json(&*self.place, &mark, &self.device, &json!({ "at": at, "by": self.device, "erase": erase, "tags": tags }))?;
            self.write_record(&r.id, &r.name, &r.agree_pub, (&r.via, r.joined), Some(at))?;
        }
        if r.removed.is_some() {
            return Ok(());
        }
        self.rotate()
    }

    /// Whether this computer's removal mark is a member's word still, once the keyring was read
    /// again: asked before this computer stops for it (service.rs). A computer that was away
    /// while another was removed still has the floor from before, and a mark that one tagged
    /// with what it holds passes by it; the generation that removal made, read first, moves the
    /// floor past it. A place that cannot be read says nothing: not removed, until it can.
    pub fn still_removed(&mut self) -> bool {
        if self.refresh_keys().is_err() {
            return false;
        }
        let mark = read_json(&*self.place, &format!("{REMOVED_DIR}/{}.json", self.device)).ok().flatten();
        removal(&self.device, mark.as_ref(), &self.keys, self.floor).is_some()
    }

    /// Whether this computer's removal mark asks it to erase what it synced, as a member said so.
    pub fn erase_asked(&self) -> bool {
        let mark = read_json(&*self.place, &format!("{REMOVED_DIR}/{}.json", self.device)).ok().flatten();
        removal(&self.device, mark.as_ref(), &self.keys, self.floor).is_some_and(|(_, erase)| erase)
    }

    /// The keys and the floor, for the line to the blocks.
    fn share(&self) {
        *self.line.lock().unwrap() = (self.keys.clone(), self.floor);
    }

    /// What is kept of this computer's membership: `public` for the state file, `secret` for
    /// Credential Manager. A group in a folder on this computer is kept by its path
    /// (`"folder"`), as always; one on a share or in a bucket by its address (`"place"`, and
    /// `"folder"` as it is shown), its password or keys in the secret part (`"place"`).
    pub fn to_json(&self) -> (Value, Value) {
        let known = self.known.lock().unwrap().clone();
        let mut public = json!({ "folder": self.folder.to_string_lossy(), "group": self.group, "device": self.device, "name": self.name, "root_pub": b64(&self.root_pub), "floor": self.floor, "known": known, "gone": self.gone.lock().unwrap().clone(), "root_at": self.root_at });
        let mut secret = json!({ "agree": b64(&self.agree.to_bytes()), "keys": self.keys.to_json() });
        if self.place.local().is_none() {
            let (address, credentials) = self.place.to_json();
            public["place"] = address;
            secret["place"] = credentials;
        }
        (public, secret)
    }

    pub fn from_json(public: &Value, secret: &Value, kept: &Path) -> Option<FolderMember> {
        let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(String::from);
        let place: Arc<dyn Place> = match public.get("place").filter(|p| p.is_object()) {
            Some(address) => place::from_json(address, secret.get("place").unwrap_or(&Value::Null)).map_err(|e| log::warn!("sync: the place of the folder group cannot be reached again: {e}")).ok()?,
            None => Arc::new(Local::new(Path::new(&text(public, "folder")?))),
        };
        let device = text(public, "device")?;
        let blocks = Self::blocks_of(&place, kept, &device).ok()?;
        let (keys, floor) = (SpaceKeys::from_json(secret.get("keys")?)?, public.get("floor").and_then(Value::as_u64).unwrap_or(0) as u32);
        Some(FolderMember {
            kept: kept.to_path_buf(), group: text(public, "group")?, name: text(public, "name").unwrap_or_default(), agree: AgreeKey::from_bytes(bytes32(secret, "agree")?),
            line: Arc::new(std::sync::Mutex::new((keys.clone(), floor))), keys, root_pub: bytes32(public, "root_pub")?, floor, folder: shown(&*place), place, device, blocks,
            known: std::sync::Mutex::new(public.get("known").and_then(Value::as_object).into_iter().flatten().filter_map(|(id, k)| Some((id.clone(), k.as_str()?.to_string()))).collect()),
            gone: std::sync::Mutex::new(public.get("gone").and_then(Value::as_object).into_iter().flatten().filter_map(|(id, at)| Some((id.clone(), at.as_u64()?))).collect()),
            root_at: public.get("root_at").and_then(Value::as_u64).and_then(|e| u32::try_from(e).ok()).unwrap_or(0),
            refused: Default::default(),
        })
    }

    /// This computer leaves: the file of what it saw of the folder goes. Its record stays for
    /// the others to remove.
    pub fn forget(&self) {
        let _ = std::fs::remove_file(&self.kept);
    }
}

/// One computer's line to the blocks of a folder group: the same numbering for its engine and
/// its watch, and the word, when it was removed, that a server would give it.
pub struct FolderLine {
    blocks: Arc<FolderTransport>,
    place: Arc<dyn Place>,
    device: String,
    keys: Arc<std::sync::Mutex<(SpaceKeys, u32)>>,
}

impl FolderLine {
    /// Another computer marked this one removed: it stops, as one a server refuses does.
    /// Only by a member's word (`removal`): a mark anyone could write, or one a computer
    /// removed before could tag, holds nothing up. (Removed by a Glyx before tags, it goes on,
    /// lacking the new key, and says so.)
    fn still_in(&self) -> Result<(), Failure> {
        let Some(mark) = read_json(&*self.place, &format!("{REMOVED_DIR}/{}.json", self.device)).ok().flatten() else { return Ok(()) };
        let (keys, floor) = self.keys.lock().unwrap().clone();
        if removal(&self.device, Some(&mark), &keys, floor).is_some() {
            return Err(Failure::Removed);
        }
        Ok(())
    }
}

impl Transport for FolderLine {
    fn changes(&self, since: u64, wait: std::time::Duration) -> Result<(Vec<Change>, u64), Failure> {
        self.still_in()?;
        // A wait also ends when who is in the group changed: looked at between the folder's own looks.
        let (news, until) = (news_of(&*self.place), std::time::Instant::now() + wait);
        loop {
            let left = until.saturating_duration_since(std::time::Instant::now());
            let found = self.blocks.changes(since, left.min(self.place.look_every()))?;
            if !found.0.is_empty() || left.is_zero() || news_of(&*self.place) != news {
                return Ok(found);
            }
        }
    }

    fn get(&self, name: &str) -> Result<Option<(Vec<u8>, u64)>, Failure> {
        self.blocks.get(name)
    }

    fn put(&self, name: &str, body: &[u8], expect: Option<u64>) -> Result<u64, PutError> {
        self.still_in()?;
        self.blocks.put(name, body, expect)
    }

    fn ack(&self, cursor: u64, sums: &[Sum]) -> Result<Acked, Failure> {
        self.blocks.ack(cursor, sums)
    }

    fn versions(&self, _name: &str) -> Result<Vec<Version>, Failure> {
        Ok(Vec::new())
    }

    fn news(&self) -> (Option<u64>, bool) {
        (Some(news_of(&*self.place)), false)
    }
}

#[cfg(test)]
pub(in crate::svc::sync) mod tests;
