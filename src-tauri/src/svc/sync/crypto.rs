//! The keys of sync, and what they seal (docs/sync.md §4.5). Nothing here invents a cipher: X25519
//! (x25519-dalek), Ed25519, HKDF-SHA256, ChaCha20-Poly1305 and PBKDF2 (ring), Argon2id (argon2).
//!
//! - A **space key** seals every block of a space and hashes its names. It has generations
//!   (`epoch`): a new one each time a computer is removed.
//! - A **device** has a key that signs each of its calls (Ed25519) and one a space key is wrapped
//!   to (X25519). Both are made on the computer and never leave it.
//! - The **root** of a group is an X25519 key every space key is wrapped to. Its private half is
//!   kept only wrapped: by the recovery key, and by the account's password.
//! - A **code** (an invite, a recovery key) is Crockford base32 in groups, with a check character.

use base64::Engine as _;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use ring::signature::{Ed25519KeyPair, KeyPair as _};
use sha2::{Digest, Sha256};

pub fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

pub fn unb64(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD.decode(s.trim()).ok()
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    // The system's randomness; without it nothing here can be made, and nothing is.
    getrandom::fill(&mut b).expect("the system gives no random bytes");
    b
}

/// HKDF-SHA256 of `key` for one purpose (`info`), 32 bytes.
fn derive(key: &[u8], info: &[u8]) -> [u8; 32] {
    struct Len;
    impl ring::hkdf::KeyType for Len {
        fn len(&self) -> usize {
            32
        }
    }
    let mut out = [0u8; 32];
    let prk = ring::hkdf::Salt::new(ring::hkdf::HKDF_SHA256, b"glyx-sync-1").extract(key);
    prk.expand(&[info], Len).and_then(|okm| okm.fill(&mut out)).expect("32 bytes is a length HKDF gives");
    out
}

fn hmac(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let k = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, key);
    ring::hmac::sign(&k, msg).as_ref().try_into().unwrap_or([0; 32])
}

/// Send on the LAN (docs/lan-drop.md §3.4): the key two computers of this group prove they hold,
/// to pair without a code. From the newest generation's key, so a computer removed from the group
/// (the key moved on without it) no longer pairs this way.
pub fn lan_key(k: &SpaceKey) -> [u8; 32] {
    derive(&k.0, b"glyx-lan-pair")
}

/// HMAC-SHA256 under a LAN key: a proof bound to both certificates (svc/lan_drop/chat.rs).
pub fn lan_proof(key: &[u8; 32], msg: &[u8]) -> [u8; 32] {
    hmac(key, msg)
}

/// `plain` sealed with `key`: a random nonce (12 bytes), then ChaCha20-Poly1305 of it, bound to
/// `aad` (what it is: a block's name, a purpose), so one sealed thing cannot stand in for another.
pub fn seal(key: &[u8; 32], aad: &[u8], plain: &[u8]) -> Vec<u8> {
    let nonce = random::<12>();
    let k = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key).expect("a 32-byte key"));
    let mut body = plain.to_vec();
    k.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(aad), &mut body).expect("sealing in memory");
    [&nonce[..], &body].concat()
}

/// What `sealed` holds; None when it was not sealed with `key` for `aad`, or was changed.
pub fn open(key: &[u8; 32], aad: &[u8], sealed: &[u8]) -> Option<Vec<u8>> {
    if sealed.len() < 12 + 16 {
        return None;
    }
    let (nonce, body) = sealed.split_at(12);
    let k = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key).ok()?);
    let mut body = body.to_vec();
    let plain = k.open_in_place(Nonce::try_assume_unique_for_key(nonce).ok()?, Aad::from(aad), &mut body).ok()?;
    Some(plain.to_vec())
}

// ---- Space keys ----

/// One generation of a space's key.
#[derive(Clone, PartialEq, Eq)]
pub struct SpaceKey(pub [u8; 32]);

impl std::fmt::Debug for SpaceKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SpaceKey(…)")
    }
}

impl SpaceKey {
    pub fn new_random() -> Self {
        SpaceKey(random())
    }

    /// A block sealed under its name.
    pub fn seal(&self, name: &str, plain: &[u8]) -> Vec<u8> {
        seal(&derive(&self.0, b"block"), name.as_bytes(), plain)
    }

    pub fn open(&self, name: &str, sealed: &[u8]) -> Option<Vec<u8>> {
        open(&derive(&self.0, b"block"), name.as_bytes(), sealed)
    }
}

/// The keys of a space a computer holds, by generation, and the key its names are hashed with:
/// the first generation's, for good, so a block keeps its name when the key moves on.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct SpaceKeys {
    pub epochs: std::collections::BTreeMap<u32, SpaceKey>,
    pub names: [u8; 32],
}

impl SpaceKeys {
    pub fn new_random() -> Self {
        let first = SpaceKey::new_random();
        let names = derive(&first.0, b"names");
        SpaceKeys { epochs: [(1, first)].into(), names }
    }

    pub fn latest(&self) -> Option<(u32, &SpaceKey)> {
        self.epochs.iter().next_back().map(|(n, k)| (*n, k))
    }

    /// The name of the block of `key` of `plugin`: nothing of either shows in it.
    pub fn name(&self, plugin: &str, key: &str) -> String {
        hex(&hmac(&self.names, [b"o\0", plugin.as_bytes(), b"\0", key.as_bytes()].concat().as_slice())[..16])
    }

    /// The name of a part of a large value (engine/parts.rs): `p`, then a keyed hash of what it
    /// holds, so two computers that cut the same bytes name the part alike.
    pub fn part_name(&self, part: &[u8]) -> String {
        format!("p{}", hex(&hmac(&self.names, [b"p\0", part].concat().as_slice())[..15]))
    }

    /// The mark of a PC in this group (docs/sync.md §5.7): a keyed hash of its own id, the same
    /// for every install on it, which tells nobody outside the group anything.
    pub fn machine_mark(&self, machine: &str) -> String {
        hex(&hmac(&self.names, [b"m\0", machine.as_bytes()].concat().as_slice())[..16])
    }

    /// The name of the block that lists a snapshot's parts (engine/snapshots.rs): `s`, then a
    /// keyed hash of the computer and the snapshot's stamp.
    pub fn snapshot_name(&self, device: &str, stamp: &str) -> String {
        format!("s{}", hex(&hmac(&self.names, [b"s\0", device.as_bytes(), b"\0", stamp.as_bytes()].concat().as_slice())[..15]))
    }

    /// A block as it travels: one byte of format, the generation (4 bytes), then the sealed body.
    pub fn seal(&self, name: &str, plain: &[u8]) -> Option<Vec<u8>> {
        let (epoch, key) = self.latest()?;
        Some([&[1u8][..], &epoch.to_be_bytes(), &key.seal(name, plain)].concat())
    }

    /// A block of space `space` (format 2): one byte of format, the space's id (8 bytes), the
    /// generation (4 bytes), then the sealed body.
    pub fn seal_as(&self, space: [u8; 8], name: &str, plain: &[u8]) -> Option<Vec<u8>> {
        let (epoch, key) = self.latest()?;
        Some([&[2u8][..], &space, &epoch.to_be_bytes(), &key.seal(name, plain)].concat())
    }

    /// What a block of format 2 holds, with these keys (its space's): `SpaceKey` for a
    /// generation not held yet.
    pub fn open_as(&self, name: &str, block: &[u8]) -> Result<Vec<u8>, Unopened> {
        let (_, epoch) = space_of(block).ok_or(Unopened::Damaged)?;
        let key = self.epochs.get(&epoch).ok_or(Unopened::SpaceKey(epoch))?;
        key.open(name, &block[13..]).ok_or(Unopened::Damaged)
    }

    /// What a block holds; Err says whether its generation is one this computer lacks (the
    /// keyring is then asked again) or it does not open at all.
    pub fn open(&self, name: &str, block: &[u8]) -> Result<Vec<u8>, Unopened> {
        if block.len() < 5 || block[0] != 1 {
            return Err(Unopened::Damaged);
        }
        let epoch = u32::from_be_bytes([block[1], block[2], block[3], block[4]]);
        let key = self.epochs.get(&epoch).ok_or(Unopened::NoKey(epoch))?;
        key.open(name, &block[5..]).ok_or(Unopened::Damaged)
    }

    /// What two computers compare to know they hold the same value of a key, without the place
    /// they compare at learning anything of it: an HMAC, with the space's names key, of the
    /// value written with its object keys in order.
    pub fn digest(&self, value: &serde_json::Value) -> String {
        fn ordered(v: &serde_json::Value, out: &mut String) {
            match v {
                serde_json::Value::Object(o) => {
                    let mut keys: Vec<&String> = o.keys().collect();
                    keys.sort();
                    out.push('{');
                    for k in keys {
                        out.push_str(&serde_json::Value::String(k.clone()).to_string());
                        out.push(':');
                        ordered(&o[k], out);
                        out.push(',');
                    }
                    out.push('}');
                }
                serde_json::Value::Array(a) => {
                    out.push('[');
                    for x in a {
                        ordered(x, out);
                        out.push(',');
                    }
                    out.push(']');
                }
                other => out.push_str(&other.to_string()),
            }
        }
        let mut text = String::new();
        ordered(value, &mut text);
        hex(&hmac(&self.names, [b"sum\0", text.as_bytes()].concat().as_slice())[..12])
    }

    pub fn to_json(&self) -> serde_json::Value {
        let epochs: serde_json::Map<String, serde_json::Value> = self.epochs.iter().map(|(n, k)| (n.to_string(), serde_json::json!(b64(&k.0)))).collect();
        serde_json::json!({ "epochs": epochs, "names": b64(&self.names) })
    }

    pub fn from_json(v: &serde_json::Value) -> Option<Self> {
        let key = |s: &serde_json::Value| -> Option<[u8; 32]> { unb64(s.as_str()?)?.try_into().ok() };
        let epochs = v.get("epochs")?.as_object()?.iter().filter_map(|(n, k)| Some((n.parse().ok()?, SpaceKey(key(k)?)))).collect::<std::collections::BTreeMap<u32, SpaceKey>>();
        (!epochs.is_empty()).then_some(SpaceKeys { epochs, names: key(v.get("names")?)? })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Unopened {
    NoKey(u32),
    Damaged,
    /// A block of a space this computer is not in (§16.7): passed over, not an error.
    Outside,
    /// A block of a space this computer is in, under a generation it has not read yet: the
    /// space's keyring is read again.
    SpaceKey(u32),
}

/// The id of a space other than Everything (§16.7) as blocks carry it: 8 bytes, written as 16
/// hex digits.
pub fn space_id(text: &str) -> Option<[u8; 8]> {
    let bytes: Vec<u8> = (0..text.len()).step_by(2).filter_map(|i| text.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok())).collect();
    (text.len() == 16).then_some(())?;
    bytes.try_into().ok()
}

/// The space (its id, as hex) and generation a block of format 2 is sealed under; None for a
/// block of Everything (format 1) or one that is not a block.
pub fn space_of(block: &[u8]) -> Option<(String, u32)> {
    (block.len() >= 13 && block[0] == 2).then(|| (hex(&block[1..9]), u32::from_be_bytes([block[9], block[10], block[11], block[12]])))
}

// ---- Keys wrapped to a public key (a device's, the root's) ----

/// An X25519 key that stays: a device's, or a group's root.
#[derive(Clone)]
pub struct AgreeKey(x25519_dalek::StaticSecret);

impl AgreeKey {
    pub fn new_random() -> Self {
        AgreeKey(x25519_dalek::StaticSecret::from(random::<32>()))
    }

    pub fn public(&self) -> [u8; 32] {
        x25519_dalek::PublicKey::from(&self.0).to_bytes()
    }

    pub fn to_bytes(&self) -> [u8; 32] {
        self.0.to_bytes()
    }

    pub fn from_bytes(b: [u8; 32]) -> Self {
        AgreeKey(x25519_dalek::StaticSecret::from(b))
    }

    /// What `wrap_to` wrapped to this key's public half.
    pub fn unwrap(&self, wrapped: &[u8]) -> Option<Vec<u8>> {
        if wrapped.len() < 32 {
            return None;
        }
        let (eph, body) = wrapped.split_at(32);
        let eph: [u8; 32] = eph.try_into().ok()?;
        let shared = self.0.diffie_hellman(&x25519_dalek::PublicKey::from(eph));
        open(&derive(shared.as_bytes(), &[b"wrap", &eph[..], &self.public()[..]].concat()), b"wrap", body)
    }

    /// The key this computer and the one whose public half is `theirs` both can make, and nobody
    /// else: what one of the two says to the other with it (`made_tag`) is that computer's word,
    /// not that of whoever holds a key of the space. None for a public half that is no key
    /// (one any private half agrees with on the same thing).
    pub fn pair(&self, theirs: &[u8; 32]) -> Option<[u8; 32]> {
        let shared = self.0.diffie_hellman(&x25519_dalek::PublicKey::from(*theirs));
        let mine = self.public();
        let (low, high) = if mine <= *theirs { (mine, *theirs) } else { (*theirs, mine) };
        shared.was_contributory().then(|| derive(shared.as_bytes(), &[b"pair".as_slice(), &low, &high].concat()))
    }
}

/// `plain` for whoever holds the private half of `to`: a key used this once agrees with `to`, and
/// what they agree on seals it.
pub fn wrap_to(to: &[u8; 32], plain: &[u8]) -> Vec<u8> {
    let eph = x25519_dalek::StaticSecret::from(random::<32>());
    let eph_pub = x25519_dalek::PublicKey::from(&eph).to_bytes();
    let shared = eph.diffie_hellman(&x25519_dalek::PublicKey::from(*to));
    let sealed = seal(&derive(shared.as_bytes(), &[b"wrap", &eph_pub[..], &to[..]].concat()), b"wrap", plain);
    [&eph_pub[..], &sealed].concat()
}

// ---- A device's signature on its calls ----

/// The key a device signs its calls with, as its PKCS#8 bytes (kept in Credential Manager).
pub struct SignKey {
    pkcs8: Vec<u8>,
    pair: Ed25519KeyPair,
}

impl SignKey {
    pub fn new_random() -> Self {
        let doc = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).expect("the system gives no random bytes");
        Self::from_pkcs8(doc.as_ref()).expect("a key just made")
    }

    pub fn from_pkcs8(pkcs8: &[u8]) -> Option<Self> {
        Some(SignKey { pair: Ed25519KeyPair::from_pkcs8(pkcs8).ok()?, pkcs8: pkcs8.to_vec() })
    }

    pub fn pkcs8(&self) -> &[u8] {
        &self.pkcs8
    }

    pub fn public(&self) -> Vec<u8> {
        self.pair.public_key().as_ref().to_vec()
    }

    pub fn sign(&self, msg: &[u8]) -> Vec<u8> {
        self.pair.sign(msg).as_ref().to_vec()
    }
}

/// The names key of a space whose first generation is `first` (`SpaceKeys::new_random`).
pub fn derive_names(first: &SpaceKey) -> [u8; 32] {
    derive(&first.0, b"names")
}

/// SHA-256 of `b`.
pub fn sha256(b: &[u8]) -> [u8; 32] {
    ring::digest::digest(&ring::digest::SHA256, b).as_ref().try_into().unwrap_or([0; 32])
}

pub fn sha256_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

// ---- Codes people carry ----

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// `bytes` as Crockford base32 in groups of `group`, with one check character at the end.
pub fn code_of(bytes: &[u8], group: usize) -> String {
    let mut bits = 0u32;
    let mut have = 0;
    let mut out: Vec<u8> = Vec::new();
    for b in bytes {
        bits = (bits << 8) | *b as u32;
        have += 8;
        while have >= 5 {
            have -= 5;
            out.push(ALPHABET[((bits >> have) & 31) as usize]);
        }
    }
    if have > 0 {
        out.push(ALPHABET[((bits << (5 - have)) & 31) as usize]);
    }
    out.push(ALPHABET[(Sha256::digest(bytes)[0] & 31) as usize]);
    out.chunks(group).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("-")
}

/// The `len` bytes a code stands for, typed with or without its dashes, in either case, with the
/// letters people mistake for digits read as those (O as 0, I and L as 1). None when it is not
/// one, or a character of it was mistyped (the check character).
pub fn bytes_of(code: &str, len: usize) -> Option<Vec<u8>> {
    let digits: Vec<u8> = code
        .bytes()
        .filter(|b| !matches!(b, b'-' | b' '))
        .map(|b| match b.to_ascii_uppercase() {
            b'O' => b'0',
            b'I' | b'L' => b'1',
            b => b,
        })
        .map(|b| ALPHABET.iter().position(|a| *a == b).map(|p| p as u32))
        .collect::<Option<Vec<u32>>>()?
        .into_iter()
        .map(|d| d as u8)
        .collect();
    let (check, digits) = digits.split_last()?;
    if digits.len() != (len * 8).div_ceil(5) {
        return None;
    }
    let mut bits = 0u32;
    let mut have = 0;
    let mut out = Vec::with_capacity(len);
    for d in digits {
        bits = (bits << 5) | *d as u32;
        have += 5;
        if have >= 8 {
            have -= 8;
            out.push(((bits >> have) & 255) as u8);
        }
    }
    (out.len() == len && Sha256::digest(&out)[0] & 31 == *check).then_some(out)
}

/// A secret a person carries (an invite code, a recovery key): what the server finds its sealed
/// thing by (`id`), and the key that opens it. The key is made slow to guess by PBKDF2; the
/// secret's own randomness (60 bits or more) is what keeps it.
pub struct Carried {
    pub id: String,
    pub key: [u8; 32],
}

pub const CODE_ROUNDS: u32 = 600_000;

pub fn carried(secret: &[u8], what: &str) -> Carried {
    // Both the id the server finds it by and the key come from the stretched secret: whoever
    // holds the server's files pays the stretch for every guess of a code, as for the key.
    let mut stretched = [0u8; 32];
    let rounds = std::num::NonZeroU32::new(if cfg!(test) { 1000 } else { CODE_ROUNDS }).expect("not zero");
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, rounds, format!("glyx-sync-{what}").as_bytes(), secret, &mut stretched);
    Carried { id: hex(&derive(&stretched, format!("{what}-id").as_bytes())[..16]), key: derive(&stretched, format!("{what}-key").as_bytes()) }
}

/// What a computer that holds generation `prev` of the space's key says of the generation it
/// makes next: only a holder of `prev` can make it, so the others take `next` from the keyring
/// only with it. A server that makes up a generation of its own cannot.
/// The same for the space's first generation, by the group's root: who opens the root (by the
/// password or the recovery key) knows the first key is the one the group was made with.
pub fn vouch_first(root: &AgreeKey, first: &SpaceKey) -> [u8; 32] {
    derive(&root.to_bytes(), &[b"first:".as_slice(), &first.0].concat())
}

pub fn vouch(prev: &SpaceKey, next: &SpaceKey) -> [u8; 32] {
    derive(&prev.0, &[b"next:".as_slice(), &next.0].concat())
}

/// The mark a generation of the key made by removing a computer carries in a folder's keyring
/// (folder/member.rs): only a holder of that generation can make it, so nobody else can say
/// that what is under an earlier one is no longer to be taken.
pub fn cut(key: &SpaceKey) -> [u8; 32] {
    derive(&key.0, b"cut")
}

/// What a computer's record in a folder is tagged with: only a holder of generation `key` can
/// make it for that computer and its public key, so a record with it is a member's.
pub fn member_tag(key: &SpaceKey, device: &str, agree_pub: &[u8]) -> [u8; 32] {
    derive(&key.0, &[b"member:".as_slice(), device.as_bytes(), b"\0", agree_pub].concat())
}

/// What a folder group's removal mark for computer `id` carries (folder/member.rs): when, and
/// whether it is asked to erase, as only a holder of generation `key` can say. Anyone who can
/// write to the folder can write a mark; only one with this is a member's word.
pub fn removal_tag(key: &SpaceKey, id: &str, at: u64, erase: bool) -> [u8; 32] {
    derive(&key.0, format!("removed:{id}\0{at}\0{}", u8::from(erase)).as_bytes())
}

/// What a folder group's file carries with a new root (its code changed, folder/member.rs
/// `new_code`): only a holder of generation `key` can say that this is the group's root now.
pub fn root_tag(key: &SpaceKey, root_pub: &[u8]) -> [u8; 32] {
    derive(&key.0, &[b"root:".as_slice(), root_pub].concat())
}

/// What the computer that makes generation `epoch` of a folder group's key says of it to one
/// computer it wraps it to (folder/member.rs), with the key the two of them alone can make
/// (`AgreeKey::pair`): that it made this key under this number, and `said` with it (who is gone
/// from the group, the group's root). A key of the space does not make it: a computer removed
/// from the group still holds the generations from before, and no member's device key.
pub fn made_tag(pair: &[u8; 32], epoch: u32, key: &SpaceKey, said: &[u8]) -> [u8; 32] {
    derive(pair, &[b"made:".as_slice(), &epoch.to_be_bytes(), &key.0, &sha256(said)].concat())
}

/// The generation of the key a block was sealed with, read from its first bytes.
pub fn epoch_of(block: &[u8]) -> Option<u32> {
    (block.len() >= 5 && block[0] == 1).then(|| u32::from_be_bytes([block[1], block[2], block[3], block[4]]))
}

/// An invite code: 60 random bits, as `XXXX-XXXX-XXXX-X`.
pub const INVITE_BYTES: usize = 8;
/// A recovery key: 128 random bits, as five groups of five and a last one of two.
pub const RECOVERY_BYTES: usize = 16;

// ---- An account's password ----

/// How a password is stretched, kept with what it wraps so it can be raised later.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Kdf {
    pub alg: String,
    pub salt: String,
    pub m: u32,
    pub t: u32,
    pub p: u32,
}

impl Kdf {
    pub fn new_random() -> Self {
        // Argon2id, 64 MB, 3 passes: a guess costs memory, which a GPU farm has little of per core.
        let (m, t) = if cfg!(test) { (256, 1) } else { (64 * 1024, 3) };
        Kdf { alg: "argon2id".into(), salt: b64(&random::<16>()), m, t, p: 1 }
    }
}

/// From a password: the key the server checks the login by (`auth`, which it keeps a hash of),
/// and the key that wraps the group's root (`wrap`), which never leaves the computer.
pub struct PasswordKeys {
    pub auth: [u8; 32],
    pub wrap: [u8; 32],
}

pub fn password_keys(password: &str, kdf: &Kdf) -> Result<PasswordKeys, String> {
    if kdf.alg != "argon2id" || !(8..=1024 * 1024).contains(&kdf.m) || !(1..=16).contains(&kdf.t) || !(1..=8).contains(&kdf.p) {
        return Err("This account's password is stretched in a way this Glyx does not know. Update Glyx.".into());
    }
    // The costs come from the server: one that names weak ones would get a key it can guess
    // the password from. Never below what Glyx itself asks for.
    let floor = Kdf::new_random();
    if kdf.m < floor.m || kdf.t < floor.t {
        return Err("This server asks for a weaker stretching of the password than Glyx allows. It is not safe to sign in to it.".into());
    }
    let salt = unb64(&kdf.salt).filter(|s| s.len() >= 8).ok_or("The account's salt is damaged.")?;
    let params = argon2::Params::new(kdf.m, kdf.t, kdf.p, Some(32)).map_err(|e| e.to_string())?;
    let mut master = [0u8; 32];
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params).hash_password_into(password.as_bytes(), &salt, &mut master).map_err(|e| e.to_string())?;
    Ok(PasswordKeys { auth: derive(&master, b"auth"), wrap: derive(&master, b"wrap") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_block_opens_only_under_its_name_and_its_key() {
        let keys = SpaceKeys::new_random();
        let name = keys.name("glyx.notes", "note:a");
        assert_eq!((name.len(), name == keys.name("glyx.notes", "note:b"), name == keys.name("glyx.notes", "note:a")), (32, false, true));
        assert!(!name.contains("note"));
        let block = keys.seal(&name, b"{\"text\":\"milk\"}").unwrap();
        assert!(!block.windows(4).any(|w| w == b"milk"));
        assert_eq!(keys.open(&name, &block).unwrap(), b"{\"text\":\"milk\"}");
        // Another name, another computer's key, a byte changed: none opens.
        assert_eq!(keys.open(&keys.name("glyx.notes", "note:b"), &block), Err(Unopened::Damaged));
        assert_eq!(SpaceKeys::new_random().open(&name, &block), Err(Unopened::Damaged));
        let mut bent = block.clone();
        *bent.last_mut().unwrap() ^= 1;
        assert_eq!(keys.open(&name, &bent), Err(Unopened::Damaged));
        // A later generation seals new blocks; the old ones still open, the names stay.
        let mut next = keys.clone();
        next.epochs.insert(2, SpaceKey::new_random());
        let newer = next.seal(&name, b"two").unwrap();
        assert_eq!(next.open(&name, &newer).unwrap(), b"two");
        assert_eq!(next.open(&name, &block).unwrap(), b"{\"text\":\"milk\"}");
        assert_eq!(keys.open(&name, &newer), Err(Unopened::NoKey(2)));
        assert_eq!(next.name("glyx.notes", "note:a"), name);
        assert_eq!(SpaceKeys::from_json(&next.to_json()).unwrap(), next);
    }

    #[test]
    fn a_key_wrapped_to_a_device_opens_for_that_device_alone() {
        let (a, b) = (AgreeKey::new_random(), AgreeKey::new_random());
        let wrapped = wrap_to(&a.public(), b"space key");
        assert_eq!(a.unwrap(&wrapped).unwrap(), b"space key");
        assert!(b.unwrap(&wrapped).is_none());
        assert_eq!(AgreeKey::from_bytes(a.to_bytes()).unwrap(&wrapped).unwrap(), b"space key");
        assert!(a.unwrap(&wrapped[..40]).is_none());
    }

    #[test]
    fn two_devices_make_one_key_nobody_else_can_and_what_one_says_with_it_is_bound_to_what_it_said() {
        let (a, b, c) = (AgreeKey::new_random(), AgreeKey::new_random(), AgreeKey::new_random());
        let pair = a.pair(&b.public()).unwrap();
        assert_eq!(b.pair(&a.public()).unwrap(), pair);
        assert!(c.pair(&a.public()).unwrap() != pair && c.pair(&b.public()).unwrap() != pair);
        // A public half that is no key (every private half agrees with it on zero) makes none.
        assert!(a.pair(&[0u8; 32]).is_none());
        let key = SpaceKey::new_random();
        let tag = made_tag(&pair, 7, &key, b"gone: nobody");
        assert_eq!(made_tag(&b.pair(&a.public()).unwrap(), 7, &key, b"gone: nobody"), tag);
        // Another number, another key, another word said with it, another pair: another tag.
        assert_ne!(made_tag(&pair, 8, &key, b"gone: nobody"), tag);
        assert_ne!(made_tag(&pair, 7, &SpaceKey::new_random(), b"gone: nobody"), tag);
        assert_ne!(made_tag(&pair, 7, &key, b"gone: somebody"), tag);
        assert_ne!(made_tag(&c.pair(&a.public()).unwrap(), 7, &key, b"gone: nobody"), tag);
    }

    #[test]
    fn a_devices_signature_checks_with_its_public_key() {
        let key = SignKey::new_random();
        let sig = key.sign(b"GET\n/v1/g/x/changes");
        let public = ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, key.public());
        assert!(public.verify(b"GET\n/v1/g/x/changes", &sig).is_ok());
        assert!(public.verify(b"GET\n/v1/g/y/changes", &sig).is_err());
        let again = SignKey::from_pkcs8(key.pkcs8()).unwrap();
        assert_eq!(again.public(), key.public());
    }

    #[test]
    fn a_code_is_typed_back_whatever_the_case_and_a_slip_is_caught() {
        let secret: [u8; INVITE_BYTES] = [0xde, 0xad, 0xbe, 0xef, 0x01, 0x23, 0x45, 0x67];
        let code = code_of(&secret, 4);
        assert_eq!(code.len(), 13 + 1 + 3, "{code}");
        assert_eq!(bytes_of(&code, INVITE_BYTES).unwrap(), secret);
        assert_eq!(bytes_of(&code.to_lowercase().replace('-', " "), INVITE_BYTES).unwrap(), secret);
        // O for 0, l for 1.
        assert_eq!(bytes_of(&code.replace('0', "O").replace('1', "l"), INVITE_BYTES).unwrap(), secret);
        // One character wrong, one missing, another length: no code.
        let mut wrong: Vec<char> = code.chars().collect();
        wrong[0] = if wrong[0] == 'A' { 'B' } else { 'A' };
        assert!(bytes_of(&wrong.into_iter().collect::<String>(), INVITE_BYTES).is_none());
        assert!(bytes_of(&code[1..], INVITE_BYTES).is_none());
        assert!(bytes_of(&code, RECOVERY_BYTES).is_none());
        assert!(bytes_of("not a code!", INVITE_BYTES).is_none());
        let recovery = code_of(&[7u8; RECOVERY_BYTES], 5);
        assert_eq!(bytes_of(&recovery, RECOVERY_BYTES).unwrap(), [7u8; RECOVERY_BYTES]);
        // What the server finds it by says nothing of the key that opens it.
        let (c, d) = (carried(&secret, "invite"), carried(&secret, "recovery"));
        assert!(c.id != d.id && c.key != d.key && c.id.len() == 32);
        assert_eq!(carried(&secret, "invite").key, c.key);
    }

    #[test]
    fn a_password_gives_two_keys_and_another_password_others() {
        let kdf = Kdf::new_random();
        let (a, again, other) = (password_keys("correct horse", &kdf).unwrap(), password_keys("correct horse", &kdf).unwrap(), password_keys("correct horsf", &kdf).unwrap());
        assert!(a.auth == again.auth && a.wrap == again.wrap && a.auth != a.wrap);
        assert!(other.auth != a.auth && other.wrap != a.wrap);
        assert!(password_keys("x", &Kdf { alg: "md5".into(), ..kdf.clone() }).is_err());
        assert!(password_keys("x", &Kdf { m: 4_000_000, ..kdf }).is_err());
        // The key a login is checked by is the one the account page of glyx-sync makes in a
        // browser from the same password, salt and costs (crates/sync-server/web/kdf.js; the
        // same constant is in test/sync-web/kdf.test.mjs).
        let fixed = Kdf { alg: "argon2id".into(), salt: b64(&(0u8..16).collect::<Vec<u8>>()), m: 256, t: 1, p: 1 };
        assert_eq!(hex(&password_keys("correct horse battery", &fixed).unwrap().auth), "816f26387ad20aeb29710f4c2446742b5bdde4e4225a2b821f15fb1debad1bda");
    }
}
