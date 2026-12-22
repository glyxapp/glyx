//! `lan.*`: send on the LAN (svc/lan_drop, docs/lan-drop.md §6), for any plugin that declares
//! `permissions.lan`. Every call checks the scope it needs against what the user granted
//! (perm.rs `check_lan`, access.rs) and is written to the access log, done or refused.
//!
//! What a page never gets: an address, a fingerprint, a path. Devices are ids made for that
//! plugin alone (`peer_id`), a received file is an id, and files to send come from the picker of
//! Windows the host opens, not from the page. Nothing here turns receiving on, accepts a file,
//! says a pairing code matches or changes where files go: Settings and the host's own dialogs do
//! (§6.1). A page may start a pairing on a click; the user confirms the code in the host's dialog.
//! It may ask, on a click, that others can send here (`askReceive`): the user answers in the
//! host's dialog, and only that answer turns receiving on.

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
        // One turned off is said in the log; a call of what the manifest never declared is the
        // plugin's own mistake, and any plugin could fill the log with them (call.rs `logged`).
        if e.code == Code::Revoked {
            a.record(&Did { plugin: c.pid(), perm: "lan", action, refused: Some("turned off in Settings"), ..Default::default() });
        }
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
        CallError::new(Code::Offline, "not on a private network now (Settings › Permissions › Local network says why)")
    })
}

/// A device found now within this long is online.
const ONLINE_MS: u64 = 5 * 60 * 1000;

/// The device a page names by its id.
/// Whether the plugin of `c` may reach the device `fp` (Allowed devices, Settings ›
/// Permissions): one it may not is not there for it at all.
fn may_reach(c: &Call<'_>, fp: &str) -> bool {
    access(c).device_allowed(c.pid(), "lan", fp)
}

fn find_peer(c: &Call<'_>, node: &Node, id: &str) -> CallResult<lan_drop::node::Peer> {
    node.peers()
        .into_iter()
        .find(|p| peer_id(c.pid(), &p.info.fingerprint) == id && may_reach(c, &p.info.fingerprint))
        .ok_or_else(|| CallError::new(Code::NotFound, "that device is not around any more"))
}

/// The fingerprint of a device a page names, found now or paired (a paired one away still takes
/// messages, which wait for it).
fn find_fp(c: &Call<'_>, node: &Node, id: &str) -> CallResult<(String, String)> {
    if let Ok(p) = find_peer(c, node, id) {
        return Ok((p.info.fingerprint, p.info.alias));
    }
    node.chat().paired().into_iter().find(|(fp, _)| peer_id(c.pid(), fp) == id && may_reach(c, fp)).map(|(fp, p)| (fp, p.name)).ok_or_else(|| CallError::new(Code::NotFound, "that device is not around any more"))
}

/// Every device a page may know: the ones found, and the paired ones away. `chat`: whether it
/// takes messages (a paired Glyx computer) or text (a LocalSend device); `pair`: whether it can pair.
fn peer_list(pid: &str, node: &Node, may: &dyn Fn(&str) -> bool) -> Vec<Value> {
    let paired = node.chat().paired();
    let now = crate::svc::storage::now_ms();
    let mut list: Vec<Value> = node
        .peers()
        .iter()
        .filter(|p| may(&p.info.fingerprint))
        .map(|p| {
            let fp = &p.info.fingerprint;
            let glyx = Node::is_glyx(p);
            let is_paired = paired.contains_key(fp);
            let paired_at = paired.get(fp).map(|p| p.at);
            json!({
                "id": peer_id(pid, fp),
                "name": p.info.alias,
                "model": p.info.device_model,
                "kind": lan_drop::proto::kind(p.info.device_type.as_deref()),
                "glyx": glyx,
                "paired": is_paired,
                "online": now.saturating_sub(p.seen) < ONLINE_MS,
                "chat": if glyx { if is_paired { "messages" } else { "pair" } } else { "text" },
                "pairedAt": paired_at,
                "seen": p.seen,
            })
        })
        .collect();
    for (fp, p) in paired.iter().filter(|(fp, _)| node.peer(fp).is_none() && may(fp)) {
        list.push(json!({
            "id": peer_id(pid, fp), "name": p.name, "model": p.model, "kind": "desktop", "glyx": true,
            "paired": true, "online": false, "chat": "messages", "pairedAt": p.at, "seen": p.at,
        }));
    }
    list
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

/// `lan.askReceive`: on a click (frame-calls.js), Glyx asks its user in its own dialog whether
/// others on this network may send to this computer: while a page of the local network is open
/// (`open`), always (`always`), or not. `{ receive }`, what it is now: the page never sets it, the
/// user's answer does, as Settings › Permissions › Local network would. Asked only while it is off; OFFLINE on a
/// network Windows calls Public, where nothing is received whatever is chosen. Any scope (§6.1).
pub async fn ask_receive(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, None, "askReceive")?;
    no_preview(c)?;
    let root = c.state.paths.data_root.clone();
    let now = lan_drop::settings(&root).receive;
    if now != lan_drop::Receive::Off {
        return Ok(json!({ "receive": now.as_str() }));
    }
    if lan_drop::lan().status(&root).await.get("network").and_then(Value::as_str) == Some("public") {
        return Err(CallError::new(Code::Offline, "Windows calls this network Public: Glyx receives nothing on it"));
    }
    let name = lan_drop::settings(&root).name;
    // One question of a plugin at a time (access.rs `asking`).
    let Some(_asking) = a.asking(c.pid()) else { return Err(CallError::new(Code::Busy, "Glyx is already asking about this")) };
    let chosen = lan_drop::ask_receive(c.app, &c.plugin.manifest.name, &name).await;
    let Some(receive) = chosen else {
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "askReceive", refused: Some("the user said no"), ..Default::default() });
        return Ok(json!({ "receive": "off" }));
    };
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "askReceive", detail: Some(receive.as_str()), ..Default::default() });
    let mut patch = serde_json::Map::new();
    patch.insert("receive".into(), json!(receive.as_str()));
    lan_drop::set_settings(&root, &patch);
    lan_drop::applied(c.app, &root).await;
    Ok(json!({ "receive": receive.as_str() }))
}

/// `lan.stopReceiving`: others may no longer send here (`off`, as Settings and the tray say it);
/// sending goes on. No question: it only takes away. On a click. `{ receive: "off" }`. Any scope.
pub async fn stop_receiving(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, None, "stopReceiving")?;
    no_preview(c)?;
    let root = c.state.paths.data_root.clone();
    if lan_drop::settings(&root).receive != lan_drop::Receive::Off {
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "stopReceiving", ..Default::default() });
        let mut patch = serde_json::Map::new();
        patch.insert("receive".into(), json!("off"));
        lan_drop::set_settings(&root, &patch);
        lan_drop::applied(c.app, &root).await;
    }
    Ok(json!({ "receive": "off" }))
}

/// `lan.peers`: the devices found on this network. `peers`.
pub async fn peers(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, Some("peers"), "peers")?;
    no_preview(c)?;
    let node = node(c).await?;
    let list = peer_list(c.pid(), &node, &|fp| may_reach(c, fp));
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

/// `lan.pair`: `{ peer }`, a Glyx computer found now. Both users see a code in the host's dialog
/// and say it matches; `{ paired }`. On a click only (frame-calls.js). `messages`.
pub async fn pair(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("messages"), "pair")?;
    no_preview(c)?;
    let id = args.get("peer").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("peer: a device's id from lan.peers()"))?;
    let node = node(c).await?;
    let peer = find_peer(c, &node, id)?;
    let r = node.pair(&peer.info.fingerprint).await;
    let refused = match &r {
        Ok(true) => None,
        Ok(false) => Some("the codes were not confirmed here".to_string()),
        Err(e) => Some(e.clone()),
    };
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "pair", target: Some(&peer.info.alias), refused: refused.as_deref(), ..Default::default() });
    match r {
        Ok(paired) => Ok(json!({ "paired": paired })),
        Err(e) => Err(CallError::new(Code::Conflict, e)),
    }
}

/// `lan.unpair`: `{ peer }`; this computer forgets it (the other then refuses its messages too).
/// On a click only. `messages`.
pub async fn unpair(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("messages"), "unpair")?;
    no_preview(c)?;
    let id = args.get("peer").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("peer: a device's id from lan.peers()"))?;
    let node = node(c).await?;
    let (fp, name) = find_fp(c, &node, id)?;
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "unpair", target: Some(&name), ..Default::default() });
    a.forget_device(&fp);
    Ok(json!(node.unpair(&fp)))
}

/// `lan.send`: `{ peer, data }`, JSON to this plugin on a paired Glyx computer (`{ text }` alone
/// to a LocalSend device, whose user is asked). `{ id, state }`: "delivered", or "queued" while
/// the device is away (a `sent` event tells how it went). `messages`.
pub async fn send(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("messages"), "message")?;
    no_preview(c)?;
    let id = args.get("peer").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("peer: a device's id from lan.peers()"))?;
    let data = args.get("data").cloned().filter(|d| !d.is_null()).ok_or_else(|| CallError::bad_args("data: what to send"))?;
    let node = node(c).await?;
    let (fp, name) = find_fp(c, &node, id)?;
    let r = node.message(&fp, c.pid(), data).await;
    let refused = r.as_ref().err().map(String::as_str);
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "message", target: Some(&name), refused, ..Default::default() });
    match r {
        Ok((mid, state)) => Ok(json!({ "id": mid, "state": state })),
        Err(e) => Err(CallError::new(Code::Conflict, e)),
    }
}

/// `lan.inbox`: the messages that came for this plugin, taken (the page keeps them from now on),
/// oldest first: `[{ id, from, data, at }]`, `from` a device's id. `messages`.
pub async fn inbox(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, Some("messages"), "inbox")?;
    no_preview(c)?;
    let chat = lan_drop::lan().chat(&c.state.paths.data_root);
    // From a device it may not reach: taken and dropped, said in the log.
    let (list, refused): (Vec<_>, Vec<_>) = chat.take_in(c.pid()).into_iter().partition(|m| a.device_allowed(c.pid(), "lan", &m.from));
    if !refused.is_empty() {
        let n = refused.len().to_string();
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "inbox", detail: Some(&n), refused: Some("not an allowed device"), ..Default::default() });
    }
    if !list.is_empty() {
        let n = list.len().to_string();
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "inbox", detail: Some(&n), ..Default::default() });
    }
    Ok(json!(list.iter().map(|m| json!({ "id": m.id, "from": peer_id(c.pid(), &m.from), "data": m.data, "at": m.at })).collect::<Vec<_>>()))
}

/// `lan.share`: `{ multiple? }`. The picker of Windows opens; what the user picks is shared by
/// link (§5.3) for 15 minutes: `{ url, link, pin, until, files, ended }` (this computer's own
/// address, to show and put in a QR), or `{ cancelled: true }`. On a click only. `files`.
pub async fn share(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "share")?;
    no_preview(c)?;
    let multiple = args.get("multiple").and_then(Value::as_bool).unwrap_or(true);
    let app = c.app.clone();
    let title = crate::lang::say("Share by link", "Chia sẻ bằng link").to_string();
    let picked: Vec<PathBuf> = blocking(move || {
        let d = app.dialog().file().set_title(title);
        let got = if multiple { d.blocking_pick_files() } else { d.blocking_pick_file().map(|f| vec![f]) };
        Ok(got.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect())
    })
    .await?;
    if picked.is_empty() {
        return Ok(json!({ "cancelled": true }));
    }
    let detail = match picked.as_slice() {
        [one] => one.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        list => format!("{} files", list.len()),
    };
    match lan_drop::lan().share(&c.state.paths.data_root, picked).await {
        Ok(s) => {
            a.record(&Did { plugin: c.pid(), perm: "lan", action: "share", detail: Some(&detail), ..Default::default() });
            Ok(s.json())
        }
        Err(e) => {
            a.record(&Did { plugin: c.pid(), perm: "lan", action: "share", detail: Some(&detail), refused: Some(&e), ..Default::default() });
            Err(CallError::new(Code::Offline, e))
        }
    }
}

/// `lan.shareStatus`: the share by link open or last ended, null when none. `files`.
pub async fn share_status(c: &Call<'_>) -> CallResult<Value> {
    check(c, Some("files"), "shareStatus")?;
    Ok(lan_drop::lan().shared().map(|s| s.json()).unwrap_or(Value::Null))
}

/// `lan.shareStop`: closes the share by link now. `files`.
pub async fn share_stop(c: &Call<'_>) -> CallResult<Value> {
    let a = check(c, Some("files"), "shareStop")?;
    let stopped = lan_drop::lan().share_stop();
    if stopped {
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "shareStop", ..Default::default() });
    }
    Ok(json!(stopped))
}

/// `lan.stage`: `{ name, size }`, a file dropped on the page starts coming in (§6.8): `{ ref }`.
/// `files`.
pub async fn stage(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c, Some("files"), "stage")?;
    no_preview(c)?;
    let name = args.get("name").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("name: the file's name"))?;
    let size = args.get("size").and_then(Value::as_u64).ok_or_else(|| CallError::bad_args("size: its bytes"))?;
    let r = lan_drop::lan().stage(&c.state.paths.data_root, c.pid(), name, size).map_err(|e| CallError::new(Code::TooLarge, e))?;
    Ok(json!({ "ref": r }))
}

/// `lan.stageChunk`: `{ ref, offset, data }`, the next piece (base64, at most 4 MB). `{ written }`.
pub async fn stage_chunk(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c, Some("files"), "stage")?;
    use base64::Engine as _;
    let r = args.get("ref").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("ref: from lan.stage"))?;
    let offset = args.get("offset").and_then(Value::as_u64).ok_or_else(|| CallError::bad_args("offset"))?;
    let data = args.get("data").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("data: base64"))?;
    if data.len() > 6 << 20 {
        return Err(CallError::new(Code::TooLarge, "a piece is 4 MB at most"));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| CallError::bad_args("data: base64"))?;
    let (pid, r) = (c.pid().to_string(), r.to_string());
    let written = blocking(move || lan_drop::lan().stage_chunk(&pid, &r, offset, &bytes).map_err(CallError::bad_args)).await?;
    Ok(json!({ "written": written }))
}

/// `lan.sendStaged`: `{ peer, refs }`, the dropped files, whole, to a device; the user is asked
/// first in Glyx's own dialog (the page chose them). `{ transferId }` or `{ cancelled: true }`;
/// the staged copies go when the transfer ends. `files`.
pub async fn send_staged(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "sendDropped")?;
    no_preview(c)?;
    let peer_arg = args.get("peer").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("peer: a device's id from lan.peers()"))?;
    let refs: Vec<String> = args.get("refs").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
    let lan = lan_drop::lan();
    let node = node(c).await?;
    let peer = find_peer(c, &node, peer_arg)?;
    let files = lan.take_staged(c.pid(), &refs).map_err(|e| CallError::new(Code::NotFound, e))?;
    let names: Vec<String> = files.iter().map(|f| f.path.file_name().unwrap_or_default().to_string_lossy().into_owned()).collect();
    let total: u64 = files.iter().map(|f| f.size).sum();
    let detail = match names.as_slice() {
        [one] => format!("{one}, {}", lan_drop::human(total)),
        list => format!("{} files, {}", list.len(), lan_drop::human(total)),
    };
    if !lan_drop::ask_send(c.app, &peer.info.alias, &names, total).await {
        lan_drop::Lan::unstage(&files);
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "sendDropped", target: Some(&peer.info.alias), detail: Some(&detail), refused: Some("the user said no") });
        return Ok(json!({ "cancelled": true }));
    }
    match node.send(&peer.info.fingerprint, files.iter().map(|f| f.path.clone()).collect()) {
        Ok(id) => {
            origins().lock().unwrap().insert(id.clone(), c.pid().to_string());
            a.record(&Did { plugin: c.pid(), perm: "lan", action: "sendDropped", target: Some(&peer.info.alias), detail: Some(&detail), ..Default::default() });
            // The copies go once the transfer ended, however it did.
            let (n, tid) = (node.clone(), id.clone());
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if n.transfer(&tid).is_none_or(|t| matches!(t.state, "done" | "declined" | "failed" | "cancelled")) {
                        break;
                    }
                }
                lan_drop::Lan::unstage(&files);
            });
            Ok(json!({ "transferId": id }))
        }
        Err(e) => {
            lan_drop::Lan::unstage(&files);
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
    let mut list: Vec<Value> = node.transfers().iter().filter(|t| mine(&pid, t) && may_reach(c, &t.peer)).map(|t| t.json(&id)).collect();
    list.reverse();
    Ok(json!(list))
}

/// `lan.cancel`: `{ id }`, one of its transfers, or one being received. `files`.
pub async fn cancel(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "cancel")?;
    let id = args.get("id").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("id: a transfer's id"))?;
    let node = lan_drop::lan().node().await.ok_or_else(|| CallError::new(Code::NotFound, "no such transfer"))?;
    let t = node.transfer(id).filter(|t| mine(c.pid(), t) && may_reach(c, &t.peer)).ok_or_else(|| CallError::new(Code::NotFound, "no such transfer"))?;
    a.record(&Did { plugin: c.pid(), perm: "lan", action: "cancel", target: Some(&t.peer_name), ..Default::default() });
    Ok(json!(node.cancel(id)))
}

/// Kinds of file Windows runs rather than opens: a received one is shown in Explorer, never
/// started by a page. "On a click" is the page's own word (frame-calls.js), and a device the
/// user lets files in from without asking could otherwise send a program and have it run.
const RUNS: &[&str] = &[
    "exe", "com", "scr", "pif", "cpl", "msi", "msp", "msix", "msixbundle", "appx", "appxbundle", "appinstaller", "application", "appref-ms", "bat", "cmd", "ps1", "psm1",
    "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "lnk", "url", "reg", "inf", "scf", "msc", "jar", "chm", "settingcontent-ms", "library-ms", "search-ms", "diagcab",
    "iso", "img", "vhd", "vhdx", "gadget", "xll", "sys", "dll",
    // Scripts whose program, once installed, runs them when they are opened (Git for Windows'
    // bash for `.sh`, Python's launcher for `.py`): the mark Windows puts on a file from another
    // computer does not stop those.
    "sh", "bash", "zsh", "py", "pyw", "pyz", "pyzw", "rb", "rbw", "pl", "php", "ws", "wsc", "sct", "ahk",
];

/// Whether Windows would run `path` (by its extension) rather than open it in an app.
fn runs(path: &std::path::Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| RUNS.iter().any(|r| r.eq_ignore_ascii_case(e)))
}

/// `lan.open`: `{ fileId, reveal? }`, opens a received file with its app, or shows it in
/// Explorer. On a click only (frame-calls.js). `files`. A file Windows would run (`runs`) is
/// shown in Explorer instead, for the user to start themself.
pub async fn open(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "open")?;
    no_preview(c)?;
    let id = args.get("fileId").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("fileId: from a transfer's files"))?;
    let reveal = args.get("reveal").and_then(Value::as_bool).unwrap_or(false);
    // This run's, or one kept from before: it opens after a restart, the service running or not.
    let path = match lan_drop::lan().node().await {
        Some(n) => n.received_path(id),
        None => lan_drop::lan().chat(&c.state.paths.data_root).received_path(id),
    };
    let path = path.filter(|p| p.is_file()).ok_or_else(|| CallError::new(Code::NotFound, "that file is not there any more"))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let reveal = reveal || runs(&path);
    a.record(&Did { plugin: c.pid(), perm: "lan", action: if reveal { "reveal" } else { "open" }, detail: Some(&name), ..Default::default() });
    if reveal {
        tauri_plugin_opener::reveal_item_in_dir(&path).or_internal()?;
    } else {
        c.app.opener().open_path(path.to_string_lossy(), None::<&str>).or_internal()?;
    }
    Ok(json!(true))
}

/// The largest received picture `lan.preview` hands to a page.
const PREVIEW_MAX: u64 = 8 << 20;

/// The image type of a file by its first bytes, never its name: one a page can show.
pub fn picture_type(head: &[u8]) -> Option<&'static str> {
    match head {
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        [b'B', b'M', ..] => Some("image/bmp"),
        _ => None,
    }
}

/// `lan.preview`: `{ fileId }`, a received file that is a picture (JPEG, PNG, GIF, WebP or BMP by
/// its bytes, 8 MB at most), to show in the conversation: `{ type, data }`, `data` its bytes in
/// base64, for a `data:` address (the page's CSP lets one be an image). null for any other file.
/// Never its path. `files`.
pub async fn preview(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let a = check(c, Some("files"), "preview")?;
    no_preview(c)?;
    let id = args.get("fileId").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("fileId: from a transfer's files"))?;
    let path = match lan_drop::lan().node().await {
        Some(n) => n.received_path(id),
        None => lan_drop::lan().chat(&c.state.paths.data_root).received_path(id),
    };
    let path = path.filter(|p| p.is_file()).ok_or_else(|| CallError::new(Code::NotFound, "that file is not there any more"))?;
    let shown = blocking(move || {
        use base64::Engine as _;
        use std::io::Read as _;
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(u64::MAX);
        if size > PREVIEW_MAX {
            return Ok(None);
        }
        let mut bytes = Vec::with_capacity(size as usize);
        std::fs::File::open(&path).and_then(|f| f.take(PREVIEW_MAX).read_to_end(&mut bytes)).or_internal()?;
        Ok(picture_type(&bytes).map(|t| json!({ "type": t, "data": base64::engine::general_purpose::STANDARD.encode(&bytes) })))
    })
    .await?;
    if shown.is_some() {
        a.record(&Did { plugin: c.pid(), perm: "lan", action: "preview", ..Default::default() });
    }
    Ok(shown.unwrap_or(Value::Null))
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
    let messages = a.allowed(c.pid(), "lan", "messages", declared);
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
                    if node.transfer(&e.id).is_some_and(|t| mine(pid, &t) && a.device_allowed(pid, "lan", &t.peer)) {
                        out.push(json!({ "kind": "transfer", "id": e.id }));
                    }
                }
                "received" if files => {
                    let from = node.transfers().into_iter().find(|t| t.files.iter().any(|f| f.received_id.as_deref() == Some(e.id.as_str()) || f.id == e.id)).map(|t| t.peer);
                    if from.is_none_or(|fp| a.device_allowed(pid, "lan", &fp)) {
                        out.push(json!({ "kind": "received", "fileId": e.id }));
                    }
                }
                "message" if messages && e.plugin.as_deref() == Some(pid) => out.push(json!({ "kind": "message" })),
                "sent" if messages && e.plugin.as_deref() == Some(pid) => {
                    let (state, error) = match e.detail.as_deref() {
                        Some(d) if d.starts_with("failed: ") => ("failed", Some(&d[8..])),
                        _ => ("delivered", None),
                    };
                    out.push(json!({ "kind": "sent", "id": e.id, "state": state, "error": error }));
                }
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

    #[test]
    fn a_received_program_is_shown_not_run() {
        for name in ["setup.exe", "Run.BAT", "x.ps1", "a.lnk", "b.MSI", "c.js", "d.hta", "e.url", "f.iso", "install.sh", "x.PY", "y.rb"] {
            assert!(super::runs(std::path::Path::new(name)), "{name}");
        }
        for name in ["photo.jpg", "notes.txt", "book.pdf", "song.mp3", "archive.zip", "noext", "x.json"] {
            assert!(!super::runs(std::path::Path::new(name)), "{name}");
        }
    }

    use super::*;

    #[test]
    fn a_picture_is_known_by_its_bytes_not_its_name() {
        assert_eq!(picture_type(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]), Some("image/jpeg"));
        assert_eq!(picture_type(b"\x89PNG\r\n\x1a\n"), Some("image/png"));
        assert_eq!(picture_type(b"GIF89a"), Some("image/gif"));
        assert_eq!(picture_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(picture_type(b"BM\0\0"), Some("image/bmp"));
        // A page or a program named .jpg is no picture; an iPhone's HEIC is not shown either.
        assert_eq!(picture_type(b"<svg onload=x>"), None);
        assert_eq!(picture_type(b"MZ\x90\0"), None);
        assert_eq!(picture_type(b"\0\0\0\x18ftypheic"), None);
        assert_eq!(picture_type(b""), None);
    }

    #[test]
    fn a_device_has_another_id_for_each_plugin() {
        let a = peer_id("acme.todo", "abcdef0123456789");
        assert_eq!(a, peer_id("acme.todo", "abcdef0123456789"));
        assert_ne!(a, peer_id("glyx.drop", "abcdef0123456789"));
        assert_eq!(a.len(), 16);
    }
}
