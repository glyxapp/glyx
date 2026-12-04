//! `lock.*`: the locks of an app (svc/lock, docs/app-lock.md), apart: the app's lock (`unlock`,
//! `lock`, `setup { on }`) and items locked one by one (`guard`, `reveal`), opened with Windows
//! Hello or Glyx's PIN (`with: "hello" | "pin"`, else the lock's usual way). A PIN is never the
//! page's: the shell asks for it in a dialog of its own and adds it to the call (`pinCode`,
//! `newPinCode`; src/pin.js), having taken out any the page put there. For any of Glyx's own
//! apps that declares `lock` (perm.rs `check_lock`); what is sealed and withheld is the host's
//! part for each app (the Authenticator's keys, svc/otp).

use super::call::Call;
use super::*;
use crate::svc::lock::{locks, Change, Proof};

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

fn check(c: &Call<'_>) -> CallResult<()> {
    perm::check_lock(c.plugin, &c.state.paths.builtin_plugins)
}

/// Writes refused in a preview (a Widget lab card, draft options): its data is never the user's.
fn check_write(c: &Call<'_>) -> CallResult<()> {
    check(c)?;
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "locks are set in the app itself, not in a preview"));
    }
    Ok(())
}

/// What seals and opens the app's data as a lock changes: the Authenticator's account keys.
/// An app with nothing the host keeps for it seals nothing.
fn sealer(c: &Call<'_>) -> impl Fn(&Change) -> Result<(), String> + Send + 'static {
    let (pid, otp) = (c.pid().to_string(), c.plugin.manifest.permissions.otp);
    move |ch: &Change| if otp { crate::svc::otp::book().reseal(&pid, ch) } else { Ok(()) }
}

fn item_of(args: &Value) -> CallResult<String> {
    args.get("item").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 64).map(String::from).ok_or_else(|| CallError::bad_args("item is 1 to 64 characters"))
}

/// How the user opens it this time: `with`, else the lock's usual way; a PIN as the shell asked it.
pub fn proof_of(pid: &str, args: &Value) -> CallResult<Proof> {
    let way = args.get("with").and_then(Value::as_str).unwrap_or_else(|| locks().default_way(pid));
    match way {
        "hello" => Ok(Proof::Hello),
        "pin" => {
            let pin = args.get("pinCode").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("the PIN is asked by Glyx, not the page"))?;
            Ok(Proof::Pin(pin.to_string()))
        }
        _ => Err(CallError::bad_args("with is \"hello\" or \"pin\"")),
    }
}

fn status_now(c: &Call<'_>) -> Value {
    locks().status(c.pid(), now_ms())
}

/// `lock.status`: `{ available, on, unlocked, until, autoLock, passSeconds, items, revealed, ways, way, pinWait }`.
pub fn status(c: &Call<'_>) -> CallResult<Value> {
    check(c)?;
    Ok(status_now(c))
}

/// `lock.unlock`: `{ with? }`, opens the app's lock for its minutes.
pub async fn unlock(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let pid = c.pid().to_string();
    if !locks().app_on(&pid) {
        return Ok(status_now(c));
    }
    let proof = proof_of(&pid, args)?;
    blocking(move || locks().unlock(&pid, &proof, now_ms()).map_err(CallError::denied)).await?;
    Ok(status_now(c))
}

/// `lock.reveal`: `{ item, with? }`, one locked item shown for `passSeconds`; the app's lock stays as it is.
pub async fn reveal(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let (pid, item) = (c.pid().to_string(), item_of(args)?);
    let proof = proof_of(&pid, args)?;
    blocking(move || locks().reveal(&pid, &item, &proof, now_ms()).map_err(CallError::denied)).await?;
    Ok(status_now(c))
}

/// `lock.lock`: closes the app's lock and every revealed item now.
pub fn lock(c: &Call<'_>) -> CallResult<Value> {
    check(c)?;
    locks().lock(c.pid());
    Ok(status_now(c))
}

/// `lock.guard`: `{ item, on, with? }`, an item under a lock of its own or not; both ask the
/// user: the item is sealed with the vault key, and taking its lock off is theirs to do.
pub async fn guard(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let item = item_of(args)?;
    let on = args.get("on").and_then(Value::as_bool).ok_or_else(|| CallError::bad_args("on must be true or false"))?;
    if c.plugin.manifest.permissions.otp && !crate::svc::otp::book().has(c.pid(), &item) {
        return Err(CallError::bad_args("no such account"));
    }
    let (pid, apply) = (c.pid().to_string(), sealer(c));
    let proof = proof_of(&pid, args)?;
    blocking(move || locks().set_item(&pid, &item, on, &proof, now_ms(), apply).map_err(CallError::denied)).await?;
    Ok(status_now(c))
}

/// `lock.setup`: `{ on?, autoLock?, passSeconds?, pin?: "set" | "remove", hello?, with? }`. The
/// app's lock on or off seals or opens what the host keeps of the app; `pin: "set"` sets Glyx's
/// PIN (typed twice in the shell's dialog, `newPinCode`); `hello` adds or takes away Windows Hello
/// as a way. Each but the times is the user's to do: opened `with` a way first.
pub async fn setup(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check_write(c)?;
    let pid = c.pid().to_string();
    let n = |k: &str| args.get(k).map(|v| v.as_u64().filter(|m| *m <= 3600).map(|m| m as u32).ok_or_else(|| CallError::bad_args(format!("{k} is a number")))).transpose();
    let (auto, pass) = (n("autoLock")?, n("passSeconds")?);
    if auto.is_some() || pass.is_some() {
        locks().set_times(&pid, auto, pass, now_ms()).map_err(CallError::bad_args)?;
    }
    match args.get("pin").and_then(Value::as_str) {
        Some("set") => {
            let new = args.get("newPinCode").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("the PIN is asked by Glyx, not the page"))?.to_string();
            crate::svc::lock::pin_ok(&new).map_err(CallError::bad_args)?;
            // A first PIN needs no other way; a new one needs the lock opened.
            let proof = if args.get("with").is_some() { Some(proof_of(&pid, args)?) } else { None };
            let p = pid.clone();
            blocking(move || locks().set_pin(&p, &new, proof.as_ref(), now_ms()).map_err(CallError::denied)).await?;
        }
        Some("remove") => {
            let (p, proof) = (pid.clone(), proof_of(&pid, args)?);
            blocking(move || locks().remove_pin(&p, &proof, now_ms()).map_err(CallError::denied)).await?;
        }
        Some(_) => return Err(CallError::bad_args("pin is \"set\" or \"remove\"")),
        None => {}
    }
    if let Some(on) = args.get("hello").and_then(Value::as_bool) {
        let (p, proof) = (pid.clone(), proof_of(&pid, args)?);
        blocking(move || locks().set_hello(&p, on, &proof, now_ms()).map_err(CallError::denied)).await?;
    }
    if let Some(on) = args.get("on").and_then(Value::as_bool) {
        let (p, proof, apply) = (pid.clone(), proof_of(&pid, args)?, sealer(c));
        blocking(move || locks().set_app(&p, on, &proof, now_ms(), apply).map_err(CallError::denied)).await?;
    }
    Ok(status_now(c))
}
