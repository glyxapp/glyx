//! The second step at sign-in (docs/sync.md §4.4, §4.7): a code from an authenticator app (TOTP,
//! RFC 6238: HMAC-SHA1, steps of 30 seconds, 6 digits), ten backup codes for when the app is
//! lost, and a code sent by email (mail.rs). What an account keeps of them is `Second`; codes on
//! their way (one sent by email, an authenticator being set up) are kept in memory only
//! (`Pending`): after a restart a new one is asked for.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// A TOTP step, in ms.
pub const STEP_MS: u64 = 30_000;
/// How long a code sent by email, or an authenticator being set up, stays good.
pub const CODE_MS: u64 = 10 * 60 * 1000;
/// A code sent by email is sent again no sooner than this after the last one.
pub const RESEND_MS: u64 = 60 * 1000;
/// Wrong tries one code sent by email takes before it is dropped (a new one goes at the next ask).
pub const CODE_TRIES: u32 = 5;
/// Backup codes given when the second step is turned on.
pub const BACKUP_CODES: usize = 10;

/// What an account keeps of its second step and its email. All empty on an account made before
/// them, and on one that never turned them on.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Second {
    /// The authenticator's secret, sealed with a key made from the server's secret
    /// (`Store::seal`); none: the second step is off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub totp: Option<String>,
    /// The last step a code was taken at: a code is taken once, and none from before it.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub step: u64,
    /// SHA-256 of each backup code not used yet, in hex.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub backup: Vec<String>,
    /// The account's email address, once a code sent to it was typed back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

impl Second {
    pub fn is_empty(&self) -> bool {
        *self == Second::default()
    }
}

/// A code sent by email, waiting to be typed back.
#[derive(Debug, Clone)]
pub struct Mailed {
    /// Where it was sent.
    pub to: String,
    /// SHA-256 of the code, in hex.
    pub hash: String,
    pub sent: u64,
    pub until: u64,
    pub tries: u32,
}

/// What waits in memory: codes sent by email, by what they are for (`"sign-in <login>"`,
/// `"verify <login>"`), and authenticators being set up, by login (the secret, and when it was made).
#[derive(Default)]
pub struct Pending {
    pub mailed: Mutex<HashMap<String, Mailed>>,
    pub setups: Mutex<HashMap<String, (Vec<u8>, u64)>>,
}

pub fn sha256_hex(b: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect()
}

fn random(n: usize) -> Vec<u8> {
    use ring::rand::SecureRandom as _;
    let mut b = vec![0u8; n];
    ring::rand::SystemRandom::new().fill(&mut b).expect("the system gives no random bytes");
    b
}

/// Equal, in a time that does not depend on where they differ.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// The HOTP code (RFC 4226) of `counter`: HMAC-SHA1, cut to 6 digits.
pub fn hotp(key: &[u8], counter: u64) -> String {
    let tag = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key), &counter.to_be_bytes());
    let t = tag.as_ref();
    let at = (t[t.len() - 1] & 0x0f) as usize;
    let n = u32::from_be_bytes([t[at] & 0x7f, t[at + 1], t[at + 2], t[at + 3]]) % 1_000_000;
    format!("{n:06}")
}

/// The 6 digits of what was typed (spaces aside), or none when it is not 6 digits.
pub fn six_digits(typed: &str) -> Option<String> {
    let d: String = typed.chars().filter(|c| !c.is_whitespace()).collect();
    (d.len() == 6 && d.bytes().all(|b| b.is_ascii_digit())).then_some(d)
}

/// The step `typed` is the code of, among the one of `now_ms` and one either side (a clock a
/// little off, a code typed as it turned), and only after `after`: a code is taken once.
pub fn totp_match(key: &[u8], typed: &str, now_ms: u64, after: u64) -> Option<u64> {
    let code = six_digits(typed)?;
    let now = now_ms / STEP_MS;
    (now.saturating_sub(1)..=now + 1).filter(|s| *s > after).find(|s| same(hotp(key, *s).as_bytes(), code.as_bytes()))
}

/// A new authenticator's secret: 160 bits, the length RFC 4226 asks for.
pub fn new_secret() -> Vec<u8> {
    random(20)
}

/// Base32 as authenticator apps take a secret (RFC 4648): upper case, no padding.
pub fn base32(bytes: &[u8]) -> String {
    const A: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut out, mut buf, mut bits) = (String::new(), 0u32, 0u32);
    for &b in bytes {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            out.push(A[((buf >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(A[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// The link an authenticator app opens or scans (Key Uri Format): `otpauth://totp/…`.
pub fn otpauth(secret: &[u8], login: &str) -> String {
    let esc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    format!("otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits=6&period=30", esc("Glyx sync"), esc(login), base32(secret), esc("Glyx sync"))
}

/// The letters of a backup code: no I, L, O or U, so none is read for another.
const BACKUP_LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// A backup code as it is compared: letters and digits only, in upper case. None when it is not
/// one (10 of them).
pub fn backup_form(typed: &str) -> Option<String> {
    let t: String = typed.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect();
    (t.len() == 10).then_some(t)
}

/// Ten backup codes, as shown (`XXXXX-XXXXX`, 50 bits each), and their hashes, as kept.
pub fn backup_codes() -> (Vec<String>, Vec<String>) {
    (0..BACKUP_CODES)
        .map(|_| {
            let code: String = random(10).iter().map(|b| BACKUP_LETTERS[(b & 31) as usize] as char).collect();
            let hash = sha256_hex(code.as_bytes());
            (format!("{}-{}", &code[..5], &code[5..]), hash)
        })
        .unzip()
}

/// A code to send by email: 6 digits, each as likely as the others.
pub fn mail_code() -> String {
    loop {
        let b = random(4);
        let n = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        // The highest multiple of a million below 2^32: past it, the digits would lean low.
        if n < 4_294_000_000 {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

/// Whether `typed` is the code `hash` was made from.
pub fn is_code(typed: &str, hash: &str) -> bool {
    six_digits(typed).is_some_and(|c| same(sha256_hex(c.as_bytes()).as_bytes(), hash.as_bytes()))
}

/// When, in words a mail can say to anyone: `21:04 UTC on 30 Nov 2026`.
pub fn utc(ms: u64) -> String {
    let (secs, days) = (ms / 1000 % 86_400, (ms / 1000 / 86_400) as i64);
    // Days since 1970 to a date (Howard Hinnant's `civil_from_days`).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    format!("{:02}:{:02} UTC on {day} {} {year}", secs / 3600, secs / 60 % 60, MONTHS[(month - 1) as usize])
}

#[cfg(test)]
pub(crate) fn base32_decode(s: &str) -> Vec<u8> {
    let (mut out, mut buf, mut bits) = (Vec::new(), 0u32, 0u32);
    for c in s.bytes() {
        let v = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".iter().position(|a| *a == c).unwrap() as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            out.push((buf >> (bits - 8)) as u8);
            bits -= 8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_gives_the_codes_of_rfc_6238_and_takes_one_step_either_side_once() {
        // RFC 6238, appendix B, SHA-1: the last 6 of its 8 digits.
        let key = b"12345678901234567890";
        for (t, want) in [(59u64, "287082"), (1_111_111_109, "081804"), (1_111_111_111, "050471"), (1_234_567_890, "005924"), (2_000_000_000, "279037"), (20_000_000_000, "353130")] {
            assert_eq!(hotp(key, t / 30), want, "at {t}");
        }
        let now = 1_234_567_890_000;
        let s = now / STEP_MS;
        assert_eq!(totp_match(key, "005924", now, 0), Some(s));
        assert_eq!(totp_match(key, " 005 924 ", now, 0), Some(s), "spaces aside");
        assert_eq!(totp_match(key, &hotp(key, s - 1), now, 0), Some(s - 1));
        assert_eq!(totp_match(key, &hotp(key, s + 1), now, 0), Some(s + 1));
        assert_eq!(totp_match(key, &hotp(key, s + 2), now, 0), None, "two steps off");
        assert_eq!(totp_match(key, "005924", now, s), None, "taken once");
        assert_eq!(totp_match(key, &hotp(key, s - 1), now, s), None, "nor one from before");
        assert_eq!(totp_match(key, "5924", now, 0), None);
    }

    #[test]
    fn a_secret_reads_back_and_its_link_is_what_an_authenticator_takes() {
        assert_eq!(base32(b"12345678901234567890"), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(base32(b"f"), "MY");
        let s = new_secret();
        assert_eq!(base32_decode(&base32(&s)), s);
        let link = otpauth(b"12345678901234567890", "son@example.com");
        assert_eq!(link, "otpauth://totp/Glyx%20sync:son%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Glyx%20sync&algorithm=SHA1&digits=6&period=30");
    }

    #[test]
    fn backup_codes_are_ten_and_each_is_read_back_in_any_case() {
        let (shown, kept) = backup_codes();
        assert_eq!((shown.len(), kept.len()), (10, 10));
        let mine = backup_form(&shown[3].to_lowercase()).unwrap();
        assert_eq!(sha256_hex(mine.as_bytes()), kept[3]);
        assert!(backup_form("123456").is_none() && six_digits("ABCDE-FGHJK").is_none());
        let code = mail_code();
        assert!(is_code(&code, &sha256_hex(code.as_bytes())) && !is_code("12345", &sha256_hex(b"12345")));
    }

    #[test]
    fn a_time_is_said_in_utc() {
        assert_eq!(utc(0), "00:00 UTC on 1 Jan 1970");
        assert_eq!(utc(1_796_072_640_000), "21:04 UTC on 30 Nov 2026");
        assert_eq!(utc(951_782_400_000), "00:00 UTC on 29 Feb 2000");
    }
}
