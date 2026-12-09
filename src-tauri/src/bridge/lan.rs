//! `lan.*`: send on the LAN (svc/lan_drop, docs/lan-drop.md §6), for any plugin that declares
//! `permissions.lan`. Every call checks the scope it needs against what the user granted
//! (perm.rs `check_lan`, access.rs) and is written to the access log, done or refused.
//!
//! What a page never gets: an address, a fingerprint, a path. Devices are ids made for that
//! plugin alone (`peer_id`), a received file is an id, and files to send come from the picker of
//! Windows the host opens, not from the page. Nothing here turns receiving on, pairs, accepts a
//! file or changes where files go: Settings and the host's own dialog do (§6.1).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use sha2::{Digest, Sha256};

use super::call::Call;
use super::*;
use crate::access::{Access, Did};
use crate::svc::lan_drop::{self, node::Node};

/// How long `lan.wait` holds a call when nothing happens.
const WAIT_FOR: Duration = Duration::from_secs(25);

fn access(c: &Call<'_>) -> Arc<Access> {
    crate::access::shared(&c.state.paths.data_root)
}

/// A device's id as one plugin sees it: the same for that plugin every time, different for
/// every other, so two plugins cannot tell they talk of the same device (§6.2).
pub fn peer_id(plugin: &str, fp: &str) -> String {
    let h = Sha256::digest(format!("{plugin}\0{fp}").as_bytes());
    h.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// Which plugin started each transfer this computer sends: a plugin sees its own, and every one
/// received (it asked for `files`, "see files you received").
fn origins() -> &'static Mutex<HashMap<String, String>> {
    static O: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    O.get_or_init(Default::default)
}

fn mine(pid: &str, t: &lan_drop::node::Transfer) -> bool {
    t.dir == lan_drop::node::Dir::In || origins().lock().unwrap().get(&t.id).is_some_and(|p| p == pid)
}

/// Checks the scope; a refusal is logged with why.
fn check(c: &Call<'_>, scope: Option<&str>, action: &str) -> CallResult<Arc<Access>> {
    let a = access(c);
    if let Err(e) = perm::check_lan(c.plugin, &a, scope) {
        let reason = if e.code == Code::Revoked { "turned off in Settings" } else { "not declared" };
        a.record(&Did { plugin: c.pid(), perm: "lan", action, refused: Some(reason), ..Default::default() });
        return Err(e);
    }
    Ok(a)
}

fn no_preview(c: &Call<'_>) -> CallResult<()> {
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "a preview does not reach the local network"));
    }
    Ok(())
}

async fn node(c: &Call<'_>) -> CallResult<Arc<Node>> {
    lan_drop::lan().touch(c.app, &c.state.paths.data_root).await.ok_or_else(|| {
        CallError::new(Code::Offline, "not on a private network now (Settings › Local network says why)")
    })
}

/// The device a page names by its id.
fn find_peer(c: &Call<'_>, node: &Node, id: &str) -> CallResult<lan_drop::node::Peer> {
    node.peers().into_iter().find(|p| peer_id(c.pid(), &p.info.fingerprint) == id).ok_or_else(|| CallError::new(Code::NotFound, "that device is not around any more"))
}

fn peer_json(pid: &str, p: &lan_drop::node::Peer) -> Value {
    json!({
        "id": peer_id(pid, &p.info.fingerprint),
        "name": p.info.alias,
        "model": p.info.device_model,
        "kind": lan_drop::proto::kind(p.info.device_type.as_deref()),
        "paired": false,
        "seen": p.seen,
    })
}

/// `lan.status`: `{ running, receiving, receive, network, name, error, scopes }`; never an address.
/// Any scope; it keeps the service running while the page asks.
pub async fn status(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, None, "status")?;
    if c.lab.is_none() {
        let _ = lan_drop::lan().touch(c.app, &c.state.paths.data_root).await;
    }
    let mut v = lan_drop::lan().status(&c.state.paths.data_root).await;
    v["scopes"] = json!(a.granted(c.pid(), "lan", &c.plugin.manifest.permissions.lan));
    Ok(v)
}

/// `lan.peers`: the devices found on this network. `peers`.
pub async fn peers(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, Some("peers"), "peers")?;
    no_preview(c)?;
    let node = node(c).await?;
    let list: Vec<Value> = node.peers().iter().map(|p| peer_json(c.pid(), p)).collect();
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "peers", ..Default::default() });
    Ok(json!(list))
}

/// `lan.rescan`: asks the network again (an announce, then a sweep of the /24), on a click
/// (frame-calls.js). `peers`.
pub async fn rescan(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, Some("peers"), "rescan")?;
    no_preview(c)?;
    let node = node(c).await?;
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "rescan", ..Default::default() });
    node.announce().await;
    let n = node.clone();
    tauri::async_runtime::spawn(async move { n.sweep().await });
    Ok(json!(true))
}

/// `lan.pickAndSend`: `{ peer, multiple? }`. The picker of Windows opens; what the user picks
/// goes to the device, which asks its user. `{ transferId }`, or `{ cancelled: true }` when
/// nothing was picked. On a click only (frame-calls.js). `files`.
pub async fn pick_and_send(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "send")?;
    no_preview(c)?;
    let peer_arg = args.get("peer").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("peer: a device's id from lan.peers()"))?.to_string();
    let multiple = args.get("multiple").and_then(Value::as_bool).unwrap_or(true);
    let node = node(c).await?;
    let peer = find_peer(c, &node, &peer_arg)?;
    let app = c.app.clone();
    let title = crate::lang::say("Send to {name}", "Gửi tới {name}").replace("{name}", &peer.info.alias);
    let picked: Vec<PathBuf> = blocking(move || {
        let d = app.dialog().file().set_title(title);
        let got = if multiple { d.blocking_pick_files() } else { d.blocking_pick_file().map(|f| vec![f]) };
        Ok(got.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect())
    })
    .await?;
    if picked.is_empty() {
        return Ok(json!({ "cancelled": true }));
    }
    let size: u64 = picked.iter().filter_map(|p| std::fs::metadata(p).ok()).map(|m| m.len()).sum();
    let detail = match picked.as_slice() {
        [one] => format!("{}, {}", one.file_name().unwrap_or_default().to_string_lossy(), lan_drop::human(size)),
        list => format!("{} files, {}", list.len(), lan_drop::human(size)),
    };
    match node.send(&peer.info.fingerprint, picked) {
        Ok(id) => {
            origins().lock().unwrap().insert(id.clone(), c.pid().to_string());
            a.record(&Did { plugin: c.pid(), perm: "lan", action: "send", target: Some(&peer.info.alias), detail: Some(&detail), ..Default::default() });
            Ok(json!({ "transferId": id }))
        }
        Err(e) => {
            a.record(&Did { plugin: c.pid(), perm: "lan", action: "send", target: Some(&peer.info.alias), detail: Some(&detail), refused: Some(&e) });
            Err(CallError::new(Code::NotFound, e))
        }
    }
}

/// `lan.transfers`: what this plugin sent and every file received, newest first. `files`.
pub async fn transfers(c: &Call<'_>) -> CallResult<Value> {
    check(c, Some("files"), "transfers")?;
    let Some(node) = lan_drop::lan().node().await else { return Ok(json!([])) };
    let pid = c.pid().to_string();
    let id = |fp: &str| peer_id(&pid, fp);
    let mut list: Vec<Value> = node.transfers().iter().filter(|t| mine(&pid, t)).map(|t| t.json(&id)).collect();
    list.reverse();
    Ok(json!(list))
}

/// `lan.cancel`: `{ id }`, one of its transfers, or one being received. `files`.
pub async fn cancel(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "cancel")?;
    let id = args.get("id").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("id: a transfer's id"))?;
    let node = lan_drop::lan().node().await.ok_or_else(|| CallError::new(Code::NotFound, "no such transfer"))?;
    let t = node.transfer(id).filter(|t| mine(c.pid(), t)).ok_or_else(|| CallError::new(Code::NotFound, "no such transfer"))?;
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "cancel", target: Some(&t.peer_name), ..Default::default() });
    Ok(json!(node.cancel(id)))
}

/// `lan.open`: `{ fileId, reveal? }`, opens a received file with its app, or shows it in
/// Explorer. On a click only (frame-calls.js). `files`.
pub async fn open(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "open")?;
    no_preview(c)?;
    let id = args.get("fileId").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("fileId: from a transfer's files"))?;
    let reveal = args.get("reveal").and_then(Value::as_bool).unwrap_or(false);
    let node = lan_drop::lan().node().await.ok_or_else(|| CallError::new(Code::NotFound, "no such file"))?;
    let path = node.received_path(id).filter(|p| p.is_file()).ok_or_else(|| CallError::new(Code::NotFound, "that file is not there any more"))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    a.record(&Did { plugin: c.pid(), perm: "lan", action: if reveal { "reveal" } else { "open" }, detail: Some(&name), ..Default::default() });
    if reveal {
        tauri_plugin_opener::reveal_item_in_dir(&path).or_internal()?;
    } else {
        c.app.opener().open_path(path.to_string_lossy(), None::<&str>).or_internal()?;
    }
    Ok(json!(true))
}

/// `lan.wait`: `{ after }`, the events after that number (none given: the number now, at once), held up to WAIT_FOR when there are none
/// yet (the SDK's `lan.on` asks again and again while the page runs). `{ seq, events }`: each
/// `{ kind: "peers" }`, `{ kind: "transfer", id }` or `{ kind: "received", fileId }`, the ones
/// its scopes let it hear. Keeps the service running.
pub async fn wait(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, None, "wait")?;
    no_preview(c)?;
    // No `after`: the page starts listening now; what happened before is not its news.
    let Some(after) = args.get("after").and_then(Value::as_u64) else {
        let node = node(c).await?;
        return Ok(json!({ "seq": node.events_after(u64::MAX).1, "events": [] }));
    };
    let declared = &c.plugin.manifest.permissions.lan;
    let peers = a.allowed(c.pid(), "lan", "peers", declared);
    let files = a.allowed(c.pid(), "lan", "files", declared);
    let deadline = tokio::time::Instant::now() + WAIT_FOR;
    let pid = c.pid();
    let mut cursor = after;
    loop {
        let node = node(c).await?;
        let notified = node.changed.notified();
        let (events, seq) = node.events_after(cursor);
        let mut out = Vec::new();
        for e in &events {
            match e.kind {
                "peers" if peers => out.push(json!({ "kind": "peers" })),
                "transfer" if files => {
                    if node.transfer(&e.id).is_some_and(|t| mine(pid, &t)) {
                        out.push(json!({ "kind": "transfer", "id": e.id }));
                    }
                }
                "received" if files => out.push(json!({ "kind": "received", "fileId": e.id })),
                _ => {}
            }
        }
        // A sequence that started again (the service restarted) is told, so the page starts over.
        if !out.is_empty() || seq < cursor {
            return Ok(json!({ "seq": seq, "events": out }));
        }
        // What it may not hear is passed over, not looked at again.
        cursor = seq;
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return Ok(json!({ "seq": seq, "events": [] }));
        }
        let _ = tokio::time::timeout(left, notified).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_device_has_another_id_for_each_plugin() {
        let a = peer_id("acme.todo", "abcdef0123456789");
        assert_eq!(a, peer_id("acme.todo", "abcdef0123456789"));
        assert_ne!(a, peer_id("glyx.drop", "abcdef0123456789"));
        assert_eq!(a.len(), 16);
    }
}
