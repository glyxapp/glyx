//! `otp.*`: the Authenticator's accounts and codes (svc/otp.rs). Only for the Authenticator that
//! comes with Glyx (perm.rs `check_otp`): the secrets are the keys to the user's other accounts.
//! Its lock is the app lock every app may have (`lock.*`, bridge/lock.rs, svc/lock).

use base64::Engine as _;

use super::call::Call;
use super::*;
use crate::svc::lock::locks;
use crate::svc::otp::{self, Added, Draft};

fn check(c: &Call<'_>) -> CallResult<()> {
    perm::check_otp(c.plugin, &c.state.paths.builtin_plugins)
}

/// Writes refused where the page is a preview (a Widget lab card, draft options): its data is
/// never the user's, and accounts have nowhere else to go.
fn check_write(c: &Call<'_>) -> CallResult<()> {
    check(c)?;
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "accounts are added in the Authenticator itself, not in a preview"));
    }
    Ok(())
}

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

fn added(a: Added) -> Value {
    let unix = now_ms() / 1000;
    json!({
        // Their names; codes come with the next otp.codes.
        "added": a.added.iter().map(|x| otp::view(x, unix, None, false)).collect::<Vec<_>>(),
        "duplicates": a.duplicates.iter().map(otp::draft_view).collect::<Vec<_>>(),
    })
}

fn bad(e: String) -> CallError {
    CallError::bad_args(e)
}

/// Windows Hello refused or cancelled: the page says why, as a refusal.
fn refused(e: String) -> CallError {
    CallError::denied(e)
}

/// `otp.codes`: every account with its code now and next, and when it changes; the lock's state.
pub fn codes(c: &Call<'_>) -> CallResult<Value> {
    check(c)?;
    let now = now_ms();
    let mut out = otp::book().codes(c.pid(), now, locks());
    out["lock"] = locks().status(c.pid(), now);
    Ok(out)
}

/// `otp.add`: `{ link }` (otpauth://totp/… or Google Authenticator's export), or
/// `{ secret, issuer, label, algo?, digits?, period? }` as typed.
pub async fn add(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("");
    let drafts = if !s("link").trim().is_empty() {
        otp::parse_link(s("link")).map_err(bad)?
    } else {
        let d = otp::draft_of(s("issuer"), s("label"), s("secret"), args.get("algo").and_then(Value::as_str), args.get("digits").and_then(Value::as_u64), args.get("period").and_then(Value::as_u64));
        vec![d.map_err(bad)?]
    };
    save(c, drafts).await
}

/// Adds the drafts; with the lock on and closed, Windows Hello opens it first.
async fn save(c: &Call<'_>, drafts: Vec<Draft>) -> CallResult<Value> {
    let pid = c.pid().to_string();
    let a = blocking(move || {
        let now = now_ms();
        // Locked, the page opens it first (lock.unlock, a PIN asked by the shell), then adds.
        if locks().app_on(&pid) && locks().app_key(&pid, now).is_none() {
            return Err(refused("the Authenticator is locked".into()));
        }
        otp::book().add(&pid, drafts, now_ms(), locks()).or_internal()
    })
    .await?;
    Ok(added(a))
}

/// `otp.rename`: `{ id, issuer, label }`.
pub async fn rename(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let (pid, id, issuer, label) = (c.pid().to_string(), s("id"), s("issuer"), s("label"));
    blocking(move || otp::book().rename(&pid, &id, &issuer, &label).map_err(bad)).await?;
    Ok(Value::Null)
}

/// `otp.remove`: `{ id }`; whether there was one.
pub async fn remove(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let (pid, id) = (c.pid().to_string(), args.get("id").and_then(Value::as_str).unwrap_or("").to_string());
    // Its own lock, if it had one, goes with it.
    let gone = blocking(move || {
        let gone = otp::book().remove(&pid, &id).or_internal()?;
        locks().drop_item(&pid, &id).or_internal()?;
        Ok(gone)
    })
    .await?;
    Ok(json!(gone))
}

/// `otp.reorder`: `{ ids }`, the accounts' ids in their new order.
pub async fn reorder(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let ids = args.get("ids").and_then(Value::as_array).filter(|a| a.len() <= otp::MAX_ACCOUNTS).ok_or_else(|| CallError::bad_args("ids must be a list"))?;
    let ids: Vec<String> = ids.iter().filter_map(|v| v.as_str().map(String::from)).collect();
    let pid = c.pid().to_string();
    blocking(move || otp::book().reorder(&pid, &ids).or_internal()).await?;
    Ok(Value::Null)
}

/// Largest picture a page may hand over: 4096 x 4096 grey pixels.
const MAX_PIXELS: usize = 4096 * 4096;

/// `otp.scan`: reads the QR codes of `{ from: "screen" }` (every screen, as it is now),
/// `{ from: "clipboard" }` (the picture copied last) or `{ from: "image", w, h, grey }` (a
/// picture the page read, one byte a pixel, base64), and adds the accounts they hold. The page
/// never sees what a QR code held: only the accounts' names. `found` counts the QR codes read;
/// `skipped` those that were not an Authenticator's link; `picture` is false when the clipboard
/// held no picture.
pub async fn scan(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let mut picture = true;
    let pictures: Vec<(usize, usize, Vec<u8>)> = match args.get("from").and_then(Value::as_str) {
        Some("screen") => blocking(|| Ok(otp::capture_screens())).await?,
        Some("clipboard") => {
            let p = blocking(|| Ok(crate::svc::clipboard::read_image_grey())).await?;
            picture = p.is_some();
            p.into_iter().collect()
        }
        Some("image") => {
            let n = |k: &str| args.get(k).and_then(Value::as_u64).unwrap_or(0) as usize;
            let (w, h) = (n("w"), n("h"));
            if w == 0 || h == 0 || w.saturating_mul(h) > MAX_PIXELS {
                return Err(CallError::bad_args("the picture is 1 to 4096 x 4096 pixels"));
            }
            let grey = base64::engine::general_purpose::STANDARD
                .decode(args.get("grey").and_then(Value::as_str).unwrap_or(""))
                .map_err(|_| CallError::bad_args("grey must be base64"))?;
            if grey.len() != w * h {
                return Err(CallError::bad_args("grey must be w x h bytes"));
            }
            vec![(w, h, grey)]
        }
        _ => return Err(CallError::bad_args("from must be \"screen\", \"clipboard\" or \"image\"")),
    };
    let texts: Vec<String> = blocking(move || Ok(pictures.iter().flat_map(|(w, h, g)| otp::decode_qr(*w, *h, g)).collect())).await?;
    let mut drafts = Vec::new();
    let mut skipped = 0;
    let mut why = None;
    for t in &texts {
        match otp::parse_link(t) {
            Ok(d) => drafts.extend(d),
            Err(e) => {
                skipped += 1;
                why.get_or_insert(e);
            }
        }
    }
    let mut out = if drafts.is_empty() { json!({ "added": [], "duplicates": [] }) } else { save(c, drafts).await? };
    out["found"] = json!(texts.len());
    out["skipped"] = json!(skipped);
    out["picture"] = json!(picture);
    // Why the first QR code that was not one was refused, when a QR code was read: an HOTP one, say.
    out["reason"] = json!(why);
    Ok(out)
}
