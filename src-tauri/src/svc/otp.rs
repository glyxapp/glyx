//! Authenticator (glyx.authenticator, docs/authenticator.md): time-based one-time passwords
//! (TOTP, RFC 6238) for two-step sign-in. Each account is one record in Credential Manager
//! (svc/secret.rs `record_*`), its secret and its name together, so nothing of it is in glyx.yml,
//! in the plugin's storage or in a backup. The host makes the codes: the plugin's page asks for
//! them (`otp.codes`) and never gets a secret back.
//!
//! A new account comes as an `otpauth://totp/…` link (what a site's QR code holds), a secret typed
//! in, or Google Authenticator's export (`otpauth-migration://offline?data=…`, many accounts in
//! one QR). A QR code is read here, from grey pixels a page hands over (a picture pasted or
//! dropped) or from the screen itself (`capture_screens`): the QR a site shows in the browser
//! never goes through the page.

use std::collections::HashMap;

use sha2::Digest;

/// Accounts one plugin may keep.
pub const MAX_ACCOUNTS: usize = 200;
/// Longest issuer or account name kept.
const MAX_NAME: usize = 120;
/// Secrets are 10 to 64 bytes in practice (RFC 4226 asks for at least 16); more is a mistake.
const MIN_SECRET: usize = 5;
const MAX_SECRET: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Algo {
    Sha1,
    Sha256,
    Sha512,
}

impl Algo {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s.to_ascii_uppercase().replace('-', "").as_str() {
            "SHA1" => Algo::Sha1,
            "SHA256" => Algo::Sha256,
            "SHA512" => Algo::Sha512,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Algo::Sha1 => "SHA1",
            Algo::Sha256 => "SHA256",
            Algo::Sha512 => "SHA512",
        }
    }
}

/// An account before it is saved: what a link, a QR code or the form gives.
#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    pub issuer: String,
    pub label: String,
    /// The secret in base32 as RFC 4648 writes it: upper case, no spaces, no padding.
    pub secret: String,
    pub algo: Algo,
    pub digits: u32,
    pub period: u64,
}

/// A saved account.
#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub id: String,
    pub draft: Draft,
    /// Where it stands in the list, smallest first.
    pub order: i64,
    /// When it was added, ms since the epoch.
    pub added: u64,
    /// Its key sealed with the locks' vault key (svc/lock): while the app's lock is on, or under
    /// a lock of its own. Its `draft.secret` is then empty; the key is opened only to make a code.
    pub sealed: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Base32 (RFC 4648), as otpauth links write secrets.

const B32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// The bytes of a base32 secret, as people paste them: any case, with spaces, dashes or `=`
/// padding. None when a character is not base32 or the length cannot be one.
pub fn base32_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 5 / 8);
    let (mut buf, mut bits) = (0u32, 0u32);
    let mut count = 0usize;
    for c in s.chars() {
        if c.is_whitespace() || c == '-' || c == '=' {
            continue;
        }
        // Not a letter of another alphabet cut down to a byte: `Ł` (U+0141) would read as `A`.
        if !c.is_ascii() {
            return None;
        }
        let v = B32.iter().position(|&b| b == c.to_ascii_uppercase() as u8)? as u32;
        count += 1;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    // 1, 3 and 6 characters past a group of 8 cannot end a whole byte.
    if count == 0 || matches!(count % 8, 1 | 3 | 6) {
        return None;
    }
    Some(out)
}

pub fn base32_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let (mut buf, mut bits) = (0u32, 0u32);
    for &b in bytes {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(B32[((buf >> bits) & 31) as usize] as char);
        }
        buf &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(B32[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// A secret as it is kept: decoded and written again, so the same secret pasted two ways is the
/// same string (for duplicates) and a bad one is refused when it is added, not when it is used.
pub fn normalize_secret(s: &str) -> Result<String, String> {
    let bytes = base32_decode(s).ok_or("the secret is not base32 (letters A to Z and digits 2 to 7)")?;
    if bytes.len() < MIN_SECRET {
        return Err("the secret is too short".into());
    }
    if bytes.len() > MAX_SECRET {
        return Err("the secret is too long".into());
    }
    Ok(base32_encode(&bytes))
}

// ---------------------------------------------------------------------------------------------
// HMAC (RFC 2104) and TOTP (RFC 6238).

pub fn hmac<D: Digest>(block: usize, key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut k = if key.len() > block { D::digest(key).to_vec() } else { key.to_vec() };
    k.resize(block, 0);
    let mut inner = D::new();
    inner.update(k.iter().map(|b| b ^ 0x36).collect::<Vec<u8>>());
    inner.update(msg);
    let inner = inner.finalize();
    let mut outer = D::new();
    outer.update(k.iter().map(|b| b ^ 0x5c).collect::<Vec<u8>>());
    outer.update(inner);
    outer.finalize().to_vec()
}

/// The HOTP value of `counter` (RFC 4226 §5.3), `digits` long with leading zeros.
pub fn hotp(key: &[u8], algo: Algo, digits: u32, counter: u64) -> String {
    let msg = counter.to_be_bytes();
    let h = match algo {
        Algo::Sha1 => hmac::<sha1::Sha1>(64, key, &msg),
        Algo::Sha256 => hmac::<sha2::Sha256>(64, key, &msg),
        Algo::Sha512 => hmac::<sha2::Sha512>(128, key, &msg),
    };
    let o = (h[h.len() - 1] & 0x0f) as usize;
    let bin = u32::from_be_bytes([h[o] & 0x7f, h[o + 1], h[o + 2], h[o + 3]]);
    let code = bin as u64 % 10u64.pow(digits);
    format!("{code:0width$}", width = digits as usize)
}

/// The code of `d` at `unix` seconds.
pub fn totp(d: &Draft, unix: u64) -> String {
    let key = base32_decode(&d.secret).unwrap_or_default();
    hotp(&key, d.algo, d.digits, unix / d.period.max(1))
}

// ---------------------------------------------------------------------------------------------
// Links: otpauth://totp/… and Google Authenticator's otpauth-migration://offline?data=…

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(hi), Some(lo)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn clip(s: &str) -> String {
    s.trim().chars().take(MAX_NAME).collect()
}

/// The accounts a link holds: one for `otpauth://totp/…`, any number for an export of Google
/// Authenticator. Links of counter-based codes (`otpauth://hotp/…`) are refused.
pub fn parse_link(text: &str) -> Result<Vec<Draft>, String> {
    let text = text.trim();
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("otpauth-migration://") {
        return parse_migration(text);
    }
    if lower.starts_with("otpauth://hotp/") {
        return Err("counter-based codes (HOTP) are not supported, only time-based ones".into());
    }
    if !lower.starts_with("otpauth://totp/") {
        return Err("not an otpauth://totp/ link".into());
    }
    let rest = &text["otpauth://totp/".len()..];
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let mut params: HashMap<String, String> = HashMap::new();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        params.insert(k.to_ascii_lowercase(), percent_decode(v));
    }
    let name = percent_decode(path);
    let (prefix, label) = match name.split_once(':') {
        Some((i, l)) => (Some(i.trim().to_string()), l.trim().to_string()),
        None => (None, name.trim().to_string()),
    };
    let issuer = params.get("issuer").filter(|s| !s.trim().is_empty()).cloned().or(prefix).unwrap_or_default();
    let secret = normalize_secret(params.get("secret").map(String::as_str).unwrap_or(""))?;
    let algo = match params.get("algorithm") {
        Some(a) => Algo::parse(a).ok_or_else(|| format!("the algorithm {a} is not supported"))?,
        None => Algo::Sha1,
    };
    let digits = match params.get("digits") {
        Some(d) => d.parse::<u32>().ok().filter(|d| (6..=8).contains(d)).ok_or("codes of 6, 7 or 8 digits only")?,
        None => 6,
    };
    let period = match params.get("period") {
        Some(p) => p.parse::<u64>().ok().filter(|p| (1..=300).contains(p)).ok_or("the period is 1 to 300 seconds")?,
        None => 30,
    };
    Ok(vec![Draft { issuer: clip(&issuer), label: clip(&label), secret, algo, digits, period }])
}

/// A protobuf varint at `*i`.
fn varint(b: &[u8], i: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = *b.get(*i)?;
        *i += 1;
        v |= ((byte & 0x7f) as u64) << shift;
        if byte & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

/// The fields of one protobuf message: (field number, varint) or (field number, bytes).
enum Field<'a> {
    Int(u64, u64),
    Bytes(u64, &'a [u8]),
}

fn fields(b: &[u8]) -> Option<Vec<Field<'_>>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let tag = varint(b, &mut i)?;
        let (num, wire) = (tag >> 3, tag & 7);
        match wire {
            0 => out.push(Field::Int(num, varint(b, &mut i)?)),
            2 => {
                let len = varint(b, &mut i)? as usize;
                let end = i.checked_add(len).filter(|e| *e <= b.len())?;
                out.push(Field::Bytes(num, &b[i..end]));
                i = end;
            }
            1 => i = i.checked_add(8).filter(|e| *e <= b.len())?,
            5 => i = i.checked_add(4).filter(|e| *e <= b.len())?,
            _ => return None,
        }
    }
    Some(out)
}

/// Google Authenticator's export: `data` is base64 of a MigrationPayload, whose field 1 repeats
/// OtpParameters { secret 1, name 2, issuer 3, algorithm 4, digits 5, type 6 }. Counter-based
/// accounts in it are left out; none time-based is an error.
fn parse_migration(text: &str) -> Result<Vec<Draft>, String> {
    use base64::Engine as _;
    let query = text.split_once('?').map(|(_, q)| q).unwrap_or("");
    let data = query
        .split('&')
        .find_map(|p| p.strip_prefix("data="))
        .ok_or("the export link has no data")?;
    // A `+` left as it is in the link, not %2B, stands for itself in base64.
    let data = percent_decode(data).replace(' ', "+");
    let engines = [base64::engine::general_purpose::STANDARD, base64::engine::general_purpose::STANDARD_NO_PAD];
    let bytes = engines.iter().find_map(|e| e.decode(data.trim_end_matches('=')).ok().or_else(|| e.decode(&data).ok()));
    let bytes = bytes.ok_or("the export link's data is not base64")?;
    let bad = || "the export link's data cannot be read".to_string();
    let mut out = Vec::new();
    let mut skipped = 0;
    for f in fields(&bytes).ok_or_else(bad)? {
        let Field::Bytes(1, p) = f else { continue };
        let (mut secret, mut name, mut issuer) = (&[][..], String::new(), String::new());
        let (mut algo, mut digits, mut kind) = (Algo::Sha1, 6, 2);
        for g in fields(p).ok_or_else(bad)? {
            match g {
                Field::Bytes(1, s) => secret = s,
                Field::Bytes(2, s) => name = String::from_utf8_lossy(s).into_owned(),
                Field::Bytes(3, s) => issuer = String::from_utf8_lossy(s).into_owned(),
                Field::Int(4, a) => {
                    algo = match a {
                        2 => Algo::Sha256,
                        3 => Algo::Sha512,
                        _ => Algo::Sha1,
                    }
                }
                Field::Int(5, d) => digits = if d == 2 { 8 } else { 6 },
                Field::Int(6, t) => kind = t,
                _ => {}
            }
        }
        if kind == 1 || secret.len() < MIN_SECRET || secret.len() > MAX_SECRET {
            skipped += 1;
            continue;
        }
        // The name is often "Issuer:account", as in an otpauth link.
        let label = match name.split_once(':') {
            Some((i, l)) if issuer.is_empty() || i.trim() == issuer.trim() => {
                if issuer.is_empty() {
                    issuer = i.trim().to_string();
                }
                l.to_string()
            }
            _ => name,
        };
        out.push(Draft { issuer: clip(&issuer), label: clip(&label), secret: base32_encode(secret), algo, digits, period: 30 });
    }
    if out.is_empty() {
        return Err(if skipped > 0 { "the export holds only counter-based (HOTP) accounts, which are not supported".into() } else { bad() });
    }
    Ok(out)
}

/// An account typed in: a secret, a name, and the rest as sites set them unless said.
pub fn draft_of(issuer: &str, label: &str, secret: &str, algo: Option<&str>, digits: Option<u64>, period: Option<u64>) -> Result<Draft, String> {
    let secret = normalize_secret(secret)?;
    let algo = match algo {
        Some(a) if !a.is_empty() => Algo::parse(a).ok_or_else(|| format!("the algorithm {a} is not supported"))?,
        _ => Algo::Sha1,
    };
    let digits = digits.unwrap_or(6);
    if !(6..=8).contains(&digits) {
        return Err("codes of 6, 7 or 8 digits only".into());
    }
    let period = period.unwrap_or(30);
    if !(1..=300).contains(&period) {
        return Err("the period is 1 to 300 seconds".into());
    }
    if issuer.trim().is_empty() && label.trim().is_empty() {
        return Err("give the account a name".into());
    }
    Ok(Draft { issuer: clip(issuer), label: clip(label), secret, algo, digits: digits as u32, period })
}

// ---------------------------------------------------------------------------------------------
// QR codes.

/// The text of every QR code in a grey picture `w` x `h`, one byte a pixel, rows top first.
pub fn decode_qr(w: usize, h: usize, grey: &[u8]) -> Vec<String> {
    if w == 0 || h == 0 || grey.len() < w * h {
        return Vec::new();
    }
    let mut img = rqrr::PreparedImage::prepare_from_greyscale(w, h, |x, y| grey[y * w + x]);
    img.detect_grids().into_iter().filter_map(|g| g.decode().ok().map(|(_, text)| text)).collect()
}

/// Each screen as a grey picture (w, h, pixels), for `decode_qr`, as it is under Glyx's own
/// windows: the app's window that asked would often cover the QR code it is to read.
#[cfg(windows)]
pub fn capture_screens() -> Vec<(usize, usize, Vec<u8>)> {
    without_glyx(grab_screens)
}

/// Runs `capture` with this process's windows out of the picture (the main window, mini apps'
/// windows, the pills, the pet). Windows 10 2004 and later leave a window out of what is
/// captured, though it stays on the screen as it was (`WDA_EXCLUDEFROMCAPTURE`): no flicker, no
/// focus taken. Where that is refused (an older Windows), the windows are hidden a moment
/// instead. Each window is put back as it was.
#[cfg(windows)]
pub fn without_glyx<T>(capture: impl FnOnce() -> T) -> T {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowDisplayAffinity, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetWindowDisplayAffinity, ShowWindow,
        SW_HIDE, SW_SHOWNA, WDA_EXCLUDEFROMCAPTURE, WINDOW_DISPLAY_AFFINITY,
    };
    use windows_core::BOOL;

    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
        let mut pid = 0u32;
        // SAFETY: `data` is the address of the Vec below, alive for the whole of EnumWindows,
        // which calls this on the same thread; `hwnd` is a window it names, read and not kept
        // past the capture but as a handle.
        unsafe {
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == std::process::id() && IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() {
                (*(data.0 as *mut Vec<HWND>)).push(hwnd);
            }
        }
        BOOL(1)
    }

    let mut ours: Vec<HWND> = Vec::new();
    // SAFETY: the callback only pushes into `ours`, which outlives the call (see `each`).
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut ours as *mut Vec<HWND> as isize));
    }
    // SAFETY: each call takes a window of this process found above; one gone since fails, which
    // is let be. Every affinity set is put back, and every window hidden is shown again without
    // being activated, whatever `capture` did.
    unsafe {
        let mut left_out: Vec<(HWND, u32)> = Vec::new();
        let mut hidden: Vec<HWND> = Vec::new();
        for &h in &ours {
            let mut was = 0u32;
            let _ = GetWindowDisplayAffinity(h, &mut was);
            if SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE).is_ok() {
                left_out.push((h, was));
            } else if ShowWindow(h, SW_HIDE).as_bool() {
                hidden.push(h);
            }
        }
        if !ours.is_empty() {
            // The compositor's next frame, which is what is captured.
            std::thread::sleep(std::time::Duration::from_millis(if hidden.is_empty() { 60 } else { 180 }));
        }
        let out = capture();
        for (h, was) in left_out {
            let _ = SetWindowDisplayAffinity(h, WINDOW_DISPLAY_AFFINITY(was));
        }
        for h in hidden {
            let _ = ShowWindow(h, SW_SHOWNA);
        }
        out
    }
}

#[cfg(windows)]
pub(crate) fn grab_screens() -> Vec<(usize, usize, Vec<u8>)> {
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::*;
    use windows_core::BOOL;

    unsafe extern "system" fn each(_: HMONITOR, _: HDC, rect: *mut RECT, data: LPARAM) -> BOOL {
        // SAFETY: `data` is the address of the Vec below, alive for the whole of
        // EnumDisplayMonitors, which calls this on the same thread; `rect` is the monitor's
        // rectangle, valid for the call.
        unsafe { (*(data.0 as *mut Vec<RECT>)).push(*rect) };
        BOOL(1)
    }

    let mut rects: Vec<RECT> = Vec::new();
    // SAFETY: the callback only pushes into `rects`, which outlives the call (see `each`).
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM(&mut rects as *mut Vec<RECT> as isize));
    }
    let mut out = Vec::new();
    for r in rects {
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w <= 0 || h <= 0 || w > 16384 || h > 16384 {
            continue;
        }
        // SAFETY: plain GDI on objects made here and let go here: the screen's DC (released), a
        // memory DC and a 32-bit top-down DIB section of w x h selected into it, deselected and
        // deleted. `bits` is the section's pixels, w * h * 4 bytes, read after BitBlt and
        // GdiFlush and before the bitmap is deleted.
        unsafe {
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            if let Ok(bmp) = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                let old = SelectObject(dc, bmp.into());
                if BitBlt(dc, 0, 0, w, h, Some(screen), r.left, r.top, SRCCOPY | CAPTUREBLT).is_ok() {
                    let _ = GdiFlush();
                    let n = (w * h) as usize;
                    let px = std::slice::from_raw_parts(bits as *const u8, n * 4);
                    let grey: Vec<u8> = px.as_chunks::<4>().0.iter().map(|p| ((p[2] as u32 * 77 + p[1] as u32 * 150 + p[0] as u32 * 29) >> 8) as u8).collect();
                    out.push((w as usize, h as usize, grey));
                }
                SelectObject(dc, old);
                let _ = DeleteObject(bmp.into());
            }
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
        }
    }
    out
}

#[cfg(not(windows))]
pub fn capture_screens() -> Vec<(usize, usize, Vec<u8>)> {
    Vec::new()
}

mod book;
pub use book::*;

#[cfg(test)]
mod tests;
