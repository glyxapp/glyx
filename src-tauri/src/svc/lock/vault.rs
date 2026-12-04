//! The vault of an app's locks (docs/app-lock.md): one random key per app, which seals what the
//! host keeps of the app while a lock is on (the Authenticator's account keys), so a program
//! running as the same Windows user, which can read Credential Manager, finds only sealed blobs.
//!
//! The vault key is wrapped (sealed) once for each way of opening it: with Windows Hello, the key
//! of its signature of a fixed challenge (`from_signature`; that key is RSA with PKCS#1 v1.5,
//! whose signatures of the same message are always the same, and setting it up signs twice and
//! refuses when they differ); with Glyx's PIN, PBKDF2-HMAC-SHA256 of the PIN (`from_pin`). Either
//! opens the same vault key, so a way can be added or taken away without sealing anything again.
//!
//! Sealing is encrypt-then-MAC with HMAC-SHA256 alone: the keystream is HMAC(k_enc, nonce ‖ n)
//! for block n, the tag HMAC(k_mac, version ‖ nonce ‖ ciphertext), both keys derived from the
//! key. A blob is `1 ‖ nonce (16) ‖ ciphertext ‖ tag (32)`, base64.

use base64::Engine as _;

/// What Windows Hello's key signs to make the vault key.
pub const CHALLENGE: &[u8] = b"Glyx Authenticator vault, v1";
/// Sealed with the vault key when the lock is set, to tell the right key from a wrong one.
const CHECK: &[u8] = b"glyx-otp-vault-check";
const VERSION: u8 = 1;

#[derive(Clone, PartialEq, Eq)]
pub struct Key([u8; 32]);

impl std::fmt::Debug for Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Key(…)")
    }
}

impl Drop for Key {
    fn drop(&mut self) {
        // Best effort: the key does not linger in freed memory (black_box keeps the write).
        self.0 = [0; 32];
        std::hint::black_box(&self.0);
    }
}

fn mac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let msg: Vec<u8> = parts.concat();
    let out = crate::svc::otp::hmac::<sha2::Sha256>(64, key, &msg);
    out.try_into().unwrap_or([0; 32])
}

/// PBKDF2's rounds for a PIN (OWASP's figure for PBKDF2-HMAC-SHA256): each guess costs this many.
pub const PIN_ROUNDS: u32 = 600_000;

/// PBKDF2-HMAC-SHA256 (RFC 8018), 32 bytes out: Windows' own (CNG), which runs at full speed in
/// any build of Glyx (a debug one took 1.4 s a PIN here, CNG a fraction of that); the same in
/// Rust where CNG is not there or refuses. Both give the same bytes, which the tests hold to.
pub fn pbkdf2(pw: &[u8], salt: &[u8], rounds: u32) -> [u8; 32] {
    #[cfg(windows)]
    if let Some(out) = pbkdf2_cng(pw, salt, rounds) {
        return out;
    }
    pbkdf2_rust(pw, salt, rounds)
}

#[cfg(windows)]
fn pbkdf2_cng(pw: &[u8], salt: &[u8], rounds: u32) -> Option<[u8; 32]> {
    use windows::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptDeriveKeyPBKDF2, BCryptOpenAlgorithmProvider, BCRYPT_ALG_HANDLE, BCRYPT_ALG_HANDLE_HMAC_FLAG, BCRYPT_SHA256_ALGORITHM,
    };
    let mut alg = BCRYPT_ALG_HANDLE::default();
    let mut out = [0u8; 32];
    // SAFETY: the provider is opened here and closed on every path after; the password, salt and
    // output are slices that live through the call, which writes only `out.len()` bytes.
    unsafe {
        BCryptOpenAlgorithmProvider(&mut alg, BCRYPT_SHA256_ALGORITHM, None, BCRYPT_ALG_HANDLE_HMAC_FLAG).ok().ok()?;
        let r = BCryptDeriveKeyPBKDF2(alg, Some(pw), Some(salt), rounds as u64, &mut out, 0);
        let _ = BCryptCloseAlgorithmProvider(alg, 0);
        r.ok().ok()?;
    }
    Some(out)
}

/// PBKDF2-HMAC-SHA256 in Rust. The pads' hashers are made once and cloned for each round: half
/// the work of hashing them again.
pub fn pbkdf2_rust(pw: &[u8], salt: &[u8], rounds: u32) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut k = if pw.len() > 64 { Sha256::digest(pw).to_vec() } else { pw.to_vec() };
    k.resize(64, 0);
    let pad = |b: u8| {
        let mut h = Sha256::new();
        h.update(k.iter().map(|x| x ^ b).collect::<Vec<u8>>());
        h
    };
    let (inner, outer) = (pad(0x36), pad(0x5c));
    let prf = |msg: &[u8]| -> [u8; 32] {
        let mut i = inner.clone();
        i.update(msg);
        let mut o = outer.clone();
        o.update(i.finalize());
        o.finalize().into()
    };
    let mut u = prf(&[salt, &1u32.to_be_bytes()].concat());
    let mut out = u;
    for _ in 1..rounds {
        u = prf(&u);
        for (o, x) in out.iter_mut().zip(u) {
            *o ^= x;
        }
    }
    k.fill(0);
    out
}

/// Fresh random bytes (a vault key, a salt, a nonce).
pub fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(b)
}

impl Key {
    /// A new vault key.
    pub fn new_random() -> Result<Self, String> {
        Ok(Key(random::<32>()?))
    }

    /// The key that wraps the vault key for a PIN.
    pub fn from_pin(pin: &str, salt: &[u8], rounds: u32) -> Self {
        Key(pbkdf2(pin.as_bytes(), salt, rounds))
    }

    /// `inner` sealed with this key: how a way of opening keeps the vault key.
    pub fn wrap(&self, inner: &Key) -> Result<String, String> {
        self.seal(&inner.0)
    }

    /// The vault key `blob` keeps, when this key opens it.
    pub fn unwrap_key(&self, blob: &str) -> Option<Key> {
        let b = self.open(blob)?;
        Some(Key(b.try_into().ok()?))
    }

    /// The key as text, for the one place a key is kept whole: Credential Manager, which holds
    /// this computer's data key (svc/seal.rs). Never written to a file or a log.
    pub fn to_text(&self) -> String {
        base64::engine::general_purpose::STANDARD.encode(self.0)
    }

    /// The key `to_text` wrote.
    pub fn from_text(text: &str) -> Option<Key> {
        let b = base64::engine::general_purpose::STANDARD.decode(text.trim()).ok()?;
        Some(Key(b.try_into().ok()?))
    }

    /// The key of a Windows Hello signature, which wraps the vault key for Windows Hello. (Before
    /// PINs, it was the vault key itself: docs/app-lock.md §3.)
    pub fn from_signature(sig: &[u8]) -> Self {
        use sha2::Digest;
        let mut h = sha2::Sha256::new();
        h.update(CHALLENGE);
        h.update(sig);
        Key(h.finalize().into())
    }

    fn sub(&self, what: &[u8]) -> [u8; 32] {
        mac(&self.0, &[b"glyx-otp ", what])
    }

    /// `plain` sealed with a fresh nonce.
    pub fn seal(&self, plain: &[u8]) -> Result<String, String> {
        Ok(self.seal_with(plain, random::<16>()?))
    }

    fn seal_with(&self, plain: &[u8], nonce: [u8; 16]) -> String {
        let ct = self.stream(plain, &nonce);
        let tag = mac(&self.sub(b"mac"), &[&[VERSION], &nonce, &ct]);
        let blob = [&[VERSION][..], &nonce, &ct, &tag].concat();
        base64::engine::general_purpose::STANDARD.encode(blob)
    }

    /// What `blob` holds, or None when it was not sealed with this key or was changed.
    pub fn open(&self, blob: &str) -> Option<Vec<u8>> {
        let b = base64::engine::general_purpose::STANDARD.decode(blob).ok()?;
        if b.len() < 1 + 16 + 32 || b[0] != VERSION {
            return None;
        }
        let (head, tag) = b.split_at(b.len() - 32);
        let (nonce, ct) = head[1..].split_at(16);
        let want = mac(&self.sub(b"mac"), &[&[VERSION], nonce, ct]);
        // In constant time: how many bytes differ, not where the first one is.
        if want.iter().zip(tag).fold(0u8, |d, (a, b)| d | (a ^ b)) != 0 {
            return None;
        }
        Some(self.stream(ct, nonce))
    }

    fn stream(&self, data: &[u8], nonce: &[u8]) -> Vec<u8> {
        let k = self.sub(b"enc");
        data.chunks(32)
            .enumerate()
            .flat_map(|(n, chunk)| {
                let pad = mac(&k, &[nonce, &(n as u32).to_be_bytes()]);
                chunk.iter().zip(pad).map(|(c, p)| c ^ p).collect::<Vec<u8>>()
            })
            .collect()
    }

    /// The check blob kept with the lock.
    pub fn check(&self) -> Result<String, String> {
        self.seal(CHECK)
    }

    /// Whether `check` was sealed with this key.
    pub fn fits(&self, check: &str) -> bool {
        self.open(check).as_deref() == Some(CHECK)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_sealed_opens_with_its_key_only() {
        let k = Key::from_signature(b"signature one");
        let other = Key::from_signature(b"signature two");
        let blob = k.seal(b"JBSWY3DPEHPK3PXP and more than one block of thirty-two bytes").unwrap();
        assert_eq!(k.open(&blob).unwrap(), b"JBSWY3DPEHPK3PXP and more than one block of thirty-two bytes");
        assert!(other.open(&blob).is_none(), "another key");
        assert!(!blob.contains("JBSW"));
        assert_ne!(k.seal(b"x").unwrap(), k.seal(b"x").unwrap(), "a fresh nonce each time");
        assert!(k.fits(&k.check().unwrap()));
        assert!(!other.fits(&k.check().unwrap()));
    }

    #[test]
    fn windows_pbkdf2_and_rusts_give_the_same_bytes() {
        for (pw, salt, n) in [(&b"123456"[..], &b"0123456789abcdef"[..], 1000), (b"m\xe1t kh\xe1u", b"s", 7), (&[b'x'; 80][..], b"long password", 3)] {
            assert_eq!(pbkdf2(pw, salt, n), pbkdf2_rust(pw, salt, n));
        }
        #[cfg(windows)]
        assert!(pbkdf2_cng(b"p", b"s", 1).is_some(), "CNG is used here");
    }

    #[test]
    fn pbkdf2_matches_the_test_vectors() {
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(hex(&pbkdf2(b"password", b"salt", 1)), "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
        assert_eq!(hex(&pbkdf2(b"password", b"salt", 2)), "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
        assert_eq!(hex(&pbkdf2(b"password", b"salt", 4096)), "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a");
        assert_eq!(hex(&pbkdf2(b"passwd", b"salt", 1)), "55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc");
    }

    /// How long one PIN try takes here (`cargo test pin_try_time -- --ignored --nocapture`).
    #[test]
    #[ignore]
    fn pin_try_time() {
        let t = std::time::Instant::now();
        let _ = pbkdf2(b"123456", b"0123456789abcdef", PIN_ROUNDS);
        println!("{PIN_ROUNDS} rounds: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let _ = pbkdf2_rust(b"123456", b"0123456789abcdef", PIN_ROUNDS);
        println!("{PIN_ROUNDS} rounds in Rust: {:?}", t.elapsed());
    }

    #[test]
    fn a_vault_key_wrapped_for_two_ways_opens_from_either() {
        let vault = Key::new_random().unwrap();
        let hello = Key::from_signature(b"sig");
        let pin = Key::from_pin("123456", b"salt", 10);
        let (wh, wp) = (hello.wrap(&vault).unwrap(), pin.wrap(&vault).unwrap());
        assert_eq!(hello.unwrap_key(&wh), Some(vault.clone()));
        assert_eq!(pin.unwrap_key(&wp), Some(vault.clone()));
        assert!(Key::from_pin("123457", b"salt", 10).unwrap_key(&wp).is_none(), "another PIN");
        assert!(pin.unwrap_key(&wh).is_none());
        assert_ne!(Key::new_random().unwrap(), vault);
    }

    #[test]
    fn a_blob_changed_anywhere_does_not_open() {
        let k = Key::from_signature(b"s");
        let blob = k.seal_with(b"secret", [7; 16]);
        let bytes = base64::engine::general_purpose::STANDARD.decode(&blob).unwrap();
        for i in 0..bytes.len() {
            let mut b = bytes.clone();
            b[i] ^= 1;
            assert!(k.open(&base64::engine::general_purpose::STANDARD.encode(&b)).is_none(), "byte {i}");
        }
        assert!(k.open("not base64!").is_none());
        assert!(k.open("").is_none());
        // The same nonce and key give the same blob: nothing else goes into it.
        assert_eq!(blob, k.seal_with(b"secret", [7; 16]));
    }
}
