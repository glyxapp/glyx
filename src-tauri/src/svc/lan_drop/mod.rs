//! Send on the LAN (docs/lan-drop.md): chat and files with the devices of this network, over
//! LocalSend's protocol. `node.rs` is the endpoint; this is when it runs and with what.
//!
//! - **When**: never while *Let others send to me* is `off` and no page uses it. A page of a
//!   plugin with `lan` keeps it running while it asks (`touch`, every call); LIVE_FOR_MS after the
//!   last, it stops, unless the setting is `always` (§7.1). With `off` it runs without a server:
//!   it finds devices and sends, and nothing can send to it.
//! - **Where**: on this computer's address of the default route only, and not at all while
//!   Windows calls the network Public (§7.2).
//! - **Asking**: an incoming file is put to the user in a dialog of Windows the host opens itself,
//!   never a plugin's page, so no plugin can say yes for the user (§6.1).
//!
//! Settings live in this computer's prefs (`lanDrop`): `{ receive, name, folder, blocked, textsFrom,
//! filesFrom }`, the last two the devices whose texts, or files, come in without asking, by the
//! fingerprint their certificate proves.

pub mod cert;
pub mod chat;
pub mod node;
pub mod proto;
pub mod share;
pub mod store;
#[cfg(test)]
mod tests;

use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use node::{Accepts, Answer, Ask, Asker, Config, Confirmer, News, Newsy, Node, PairAsk};

const PREF: &str = "lanDrop";
/// A page asked within this long: it is still open.
const LIVE_FOR_MS: u64 = 45_000;

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Receive {
    Off,
    Open,
    Always,
}

impl Receive {
    pub fn as_str(self) -> &'static str {
        match self {
            Receive::Off => "off",
            Receive::Open => "open",
            Receive::Always => "always",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "off" => Some(Receive::Off),
            "open" => Some(Receive::Open),
            "always" => Some(Receive::Always),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    pub receive: Receive,
    pub name: String,
    pub folder: Option<PathBuf>,
    pub blocked: Vec<String>,
    /// Devices whose texts go in without asking (*Always from this device*), by fingerprint.
    pub texts_from: Vec<String>,
    /// Devices whose files come in without asking, the same way.
    pub files_from: Vec<String>,
}

pub fn default_name() -> String {
    std::env::var("COMPUTERNAME").ok().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Glyx".into())
}

pub fn settings(root: &Path) -> Settings {
    let prefs = crate::prefs::read(root);
    let v = prefs.get(PREF).cloned().unwrap_or(Value::Null);
    Settings {
        receive: v.get("receive").and_then(Value::as_str).and_then(Receive::parse).unwrap_or(Receive::Off),
        name: v.get("name").and_then(Value::as_str).map(|s| proto::clean_text(s, proto::MAX_ALIAS)).filter(|s| !s.is_empty()).unwrap_or_else(default_name),
        folder: v.get("folder").and_then(Value::as_str).filter(|s| !s.trim().is_empty()).map(PathBuf::from),
        blocked: v.get("blocked").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default(),
        texts_from: v.get("textsFrom").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default(),
        files_from: v.get("filesFrom").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default(),
    }
}

/// Changes the keys of `patch` that are given (`receive`, `name`, `folder`, `blocked`, `textsFrom`,
/// `filesFrom`).
pub fn set_settings(root: &Path, patch: &Map<String, Value>) {
    crate::prefs::update(root, |prefs| {
        let mut cur = prefs.get(PREF).and_then(Value::as_object).cloned().unwrap_or_default();
        for (k, v) in patch {
            if matches!(k.as_str(), "receive" | "name" | "folder" | "blocked" | "textsFrom" | "filesFrom") {
                cur.insert(k.clone(), v.clone());
            }
        }
        prefs.insert(PREF.into(), Value::Object(cur));
    });
}

/// Where received files go: the chosen folder, or `Downloads\Glyx`.
pub fn downloads(app: &AppHandle, s: &Settings) -> PathBuf {
    s.folder.clone().unwrap_or_else(|| app.path().download_dir().unwrap_or_else(|_| std::env::temp_dir()).join("Glyx"))
}

/// What the network is to Windows: "private" (private or a domain's), "public", or "none".
pub fn network() -> &'static str {
    #[cfg(windows)]
    {
        use windows::Win32::Networking::NetworkListManager::{INetwork, INetworkListManager, NetworkListManager, NLM_ENUM_NETWORK_CONNECTED, NLM_NETWORK_CATEGORY_PUBLIC};
        use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
        // SAFETY: COM is set up for this thread first (a second call only adds a count); every
        // interface is used while held and released when dropped; Next writes at most one item
        // into a slice of one, and `fetched` is a valid u32.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let Ok(nlm) = CoCreateInstance::<_, INetworkListManager>(&NetworkListManager, None, CLSCTX_ALL) else { return "private" };
            let Ok(list) = nlm.GetNetworks(NLM_ENUM_NETWORK_CONNECTED) else { return "private" };
            let mut any = false;
            loop {
                let mut one: [Option<INetwork>; 1] = [None];
                let mut fetched = 0u32;
                if list.Next(&mut one, Some(&mut fetched)).is_err() || fetched == 0 {
                    break;
                }
                any = true;
                if let Some(net) = &one[0] {
                    if net.GetCategory().is_ok_and(|c| c == NLM_NETWORK_CATEGORY_PUBLIC) {
                        // Any network Windows calls Public that is connected: not here (§7.2).
                        return "public";
                    }
                }
            }
            if any {
                "private"
            } else {
                "none"
            }
        }
    }
    #[cfg(not(windows))]
    {
        "private"
    }
}

/// How many of the questions a device of the network puts to the user (take a file or a text;
/// pair) may be on screen at once, of each kind.
const ASKS_ON_SCREEN: usize = 3;

/// A place among the questions on screen, held until the dialog itself is answered or closed
/// (it goes into the dialog's callback), not until the wait for its answer ends. The wait ends
/// after a minute, or as the sender hangs up, while Windows' dialog stays: a device that asked
/// and hung up over and over left one more dialog on screen each time, none ever closing.
struct OnScreen(Arc<std::sync::atomic::AtomicUsize>);

impl OnScreen {
    fn take(open: &Arc<std::sync::atomic::AtomicUsize>) -> Option<Self> {
        use std::sync::atomic::Ordering::SeqCst;
        let mut n = open.load(SeqCst);
        while n < ASKS_ON_SCREEN {
            match open.compare_exchange(n, n + 1, SeqCst, SeqCst) {
                Ok(_) => return Some(OnScreen(open.clone())),
                Err(now) => n = now,
            }
        }
        None
    }
}

impl Drop for OnScreen {
    fn drop(&mut self) {
        self.0.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Said when a question was answered with a yes that nobody waits for any more: the dialog
/// stayed, its button did nothing, and nothing said why.
fn too_late(app: &AppHandle) {
    use tauri_plugin_dialog::DialogExt as _;
    let text = crate::lang::say(
        "The other device is no longer waiting for this answer: it stopped asking, or the time to answer ran out. Ask for it to be sent again.",
        "Máy kia không còn chờ câu trả lời này: nó đã thôi hỏi, hoặc đã hết thời gian trả lời. Hãy nhờ gửi lại.",
    );
    app.dialog().message(text).title("Glyx").show(|_| {});
}

/// The question an incoming file is, in a dialog of Windows the host opens (never a page's).
fn asker(app: AppHandle) -> Asker {
    let open = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    Arc::new(move |ask: Ask| {
        let app = app.clone();
        let open = open.clone();
        Box::pin(async move {
            use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons, MessageDialogKind};
            // As many as fit on screen are asked; one more is declined, as when nobody answers.
            let Some(slot) = OnScreen::take(&open) else { return Answer::No };
            let late = app.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            if let Some(words) = &ask.text {
                let from = ask.from.clone();
                let shown: String = words.chars().take(600).collect();
                let more = if words.chars().count() > 600 { "…" } else { "" };
                let mut text = crate::lang::say("{from} on your local network sends you a text:", "{from} trong mạng nội bộ gửi cho bạn một tin nhắn:").replace("{from}", &from) + &format!("

{shown}{more}");
                let take = crate::lang::say("Take", "Nhận").to_string();
                let decline = crate::lang::say("Decline", "Từ chối").to_string();
                let title = crate::lang::say("Glyx: take this text?", "Glyx: nhận tin nhắn?");
                // A device that proved who it is may be taken from without asking again.
                let Some(fp) = ask.proven.clone() else {
                    app.dialog().message(text).title(title).kind(MessageDialogKind::Info).buttons(MessageDialogButtons::OkCancelCustom(take, decline)).show(move |ok| {
                        drop(slot);
                        if tx.send(ok).is_err() && ok {
                            too_late(&late);
                        }
                    });
                    return rx.await.unwrap_or(false).into();
                };
                text.push_str(crate::lang::say("\n\nAlways from this device: its texts go straight into the chat from now on. You can stop that in Settings › Local network.", "\n\nLuôn nhận từ máy này: từ nay tin nhắn của máy này vào thẳng khung chat. Tắt được trong Cài đặt › Mạng nội bộ."));
                drop((tx, rx));
                let answer = ask_three(&app, text, title, take, decline, slot).await;
                if answer == Answer::Always {
                    remember(&app, "textsFrom", fp);
                }
                return answer;
            }
            let size = human(ask.total);
            let what = match ask.files.as_slice() {
                [(name, _)] => format!("\u{201C}{name}\u{201D} ({size})"),
                list => crate::lang::say("{n} files ({size})", "{n} tệp ({size})").replace("{n}", &list.len().to_string()).replace("{size}", &size),
            };
            let from = match &ask.model {
                Some(m) if *m != ask.from => format!("{} ({m})", ask.from),
                _ => ask.from.clone(),
            };
            let mut text = crate::lang::say("{from} on your local network wants to send you {what}.", "{from} trong mạng nội bộ muốn gửi cho bạn {what}.").replace("{from}", &from).replace("{what}", &what);
            if ask.files.len() > 1 {
                let names: Vec<String> = ask.files.iter().take(6).map(|(n, s)| format!("• {n} ({})", human(*s))).collect();
                text.push_str("\n\n");
                text.push_str(&names.join("\n"));
                if ask.files.len() > 6 {
                    text.push_str(&format!("\n…+{}", ask.files.len() - 6));
                }
            }
            text.push_str(crate::lang::say("\n\nFiles go to your Glyx downloads folder. Accept only from devices you know.", "\n\nTệp sẽ được lưu vào thư mục tải về của Glyx. Chỉ nhận từ máy bạn biết."));
            let title = crate::lang::say("Glyx: receive files?", "Glyx: nhận tệp?");
            let accept = crate::lang::say("Accept", "Nhận").to_string();
            let decline = crate::lang::say("Decline", "Từ chối").to_string();
            // A device that proved who it is may be taken from without asking again.
            let Some(fp) = ask.proven.clone() else {
                app.dialog().message(text).title(title).kind(MessageDialogKind::Info).buttons(MessageDialogButtons::OkCancelCustom(accept, decline)).show(move |ok| {
                    drop(slot);
                    if tx.send(ok).is_err() && ok {
                        too_late(&late);
                    }
                });
                return rx.await.unwrap_or(false).into();
            };
            drop((tx, rx));
            text.push_str(crate::lang::say("\n\nAlways from this device: its files come in from now on without asking. You can stop that in Settings › Local network.", "\n\nLuôn nhận từ máy này: từ nay tệp của máy này được nhận luôn, không hỏi. Tắt được trong Cài đặt › Mạng nội bộ."));
            let answer = ask_three(&app, text, title, accept, decline, slot).await;
            if answer == Answer::Always {
                remember(&app, "filesFrom", fp);
            }
            answer
        })
    })
}

/// Glyx's dialog with `yes`, *Always from this device* and `no`, for a device that proved who it is.
async fn ask_three(app: &AppHandle, text: String, title: &str, yes: String, no: String, slot: OnScreen) -> Answer {
    use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons, MessageDialogKind, MessageDialogResult as R};
    let always = crate::lang::say("Always from this device", "Luôn nhận từ máy này").to_string();
    let (y, a) = (yes.clone(), always.clone());
    let late = app.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(text)
        .title(title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNoCancelCustom(yes, always, no))
        .show_with_result(move |r| {
            let answer = match r {
                R::Yes => Answer::Yes,
                R::No => Answer::Always,
                R::Custom(s) if s == y => Answer::Yes,
                R::Custom(s) if s == a => Answer::Always,
                _ => Answer::No,
            };
            drop(slot);
            if tx.send(answer).is_err() && answer != Answer::No {
                too_late(&late);
            }
        });
    rx.await.unwrap_or(Answer::No)
}

/// `fp` added to the list `key` of the settings (`textsFrom`, `filesFrom`).
fn remember(app: &AppHandle, key: &str, fp: String) {
    let root = app.state::<crate::state::AppState>().paths.data_root.clone();
    let s = settings(&root);
    let mut list = if key == "filesFrom" { s.files_from } else { s.texts_from };
    if !list.iter().any(|f| f.eq_ignore_ascii_case(&fp)) {
        list.push(fp);
    }
    let mut patch = Map::new();
    patch.insert(key.into(), json!(list));
    set_settings(&root, &patch);
}

/// The pairing code, put to the user in a dialog of Windows the host opens: a plugin's page
/// cannot say it matches for them (§3.3).
fn confirmer(app: AppHandle) -> Confirmer {
    let open = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    Arc::new(move |ask: PairAsk| {
        let app = app.clone();
        let open = open.clone();
        Box::pin(async move {
            use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons, MessageDialogKind};
            let Some(slot) = OnScreen::take(&open) else { return false };
            let late = app.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let text = if ask.asking {
                crate::lang::say(
                    "Pairing with {name}.

Code: {code}

{name} shows a code too. Click Match only if it is the same.",
                    "Đang ghép đôi với {name}.

Mã: {code}

{name} cũng hiện một mã. Chỉ bấm Khớp nếu hai mã giống nhau.",
                )
            } else {
                crate::lang::say(
                    "{name} on your local network wants to pair with this computer, to message it.

Code: {code}

Click Match only if {name} shows the same code.",
                    "{name} trong mạng nội bộ muốn ghép đôi với máy này để nhắn tin.

Mã: {code}

Chỉ bấm Khớp nếu {name} hiện đúng mã này.",
                )
            }
            .replace("{name}", &ask.name)
            .replace("{code}", &ask.code);
            app.dialog()
                .message(text)
                .title(crate::lang::say("Glyx: pair?", "Glyx: ghép đôi?"))
                .kind(MessageDialogKind::Info)
                .buttons(MessageDialogButtons::OkCancelCustom(crate::lang::say("Match", "Khớp").into(), crate::lang::say("Cancel", "Huỷ").into()))
                .show(move |ok| {
                    drop(slot);
                    if tx.send(ok).is_err() && ok {
                        too_late(&late);
                    }
                });
            rx.await.unwrap_or(false)
        })
    })
}

/// What came, told in a Windows notification while no Glyx window is in front (§7.1: with
/// `always`, Glyx in the tray still hears it). In front, the app and its card show it.
fn newsy(app: AppHandle) -> Newsy {
    Arc::new(move |n: News| {
        let in_front = app.webview_windows().values().any(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
        if in_front {
            return;
        }
        let (title, body) = match n {
            News::Message { from, text } => {
                let mut t: String = text.chars().take(200).collect();
                if text.chars().count() > 200 {
                    t.push('…');
                }
                (from, t)
            }
            News::Files { from, names, total } => {
                let what = match names.as_slice() {
                    [one] => format!("{one} ({})", human(total)),
                    list => crate::lang::say("{n} files ({size})", "{n} tệp ({size})").replace("{n}", &list.len().to_string()).replace("{size}", &human(total)),
                };
                (crate::lang::say("Received from {from}", "Đã nhận từ {from}").replace("{from}", &from), what)
            }
        };
        use tauri_plugin_notification::NotificationExt;
        let _ = app.notification().builder().title(format!("Glyx · {title}")).body(body).show();
    })
}

/// Changes *Let others send to me* (Settings and the tray's switch): kept, the service started or
/// stopped as it says, the tray's switch told.
pub async fn set_receive(app: &AppHandle, root: &Path, r: Receive) {
    let mut patch = Map::new();
    patch.insert("receive".into(), json!(r.as_str()));
    set_settings(root, &patch);
    applied(app, root).await;
}

/// After a change of the settings: running or not as they say now, and the tray's switch.
pub async fn applied(app: &AppHandle, root: &Path) {
    let l = lan();
    let s = settings(root);
    if l.node().await.is_some() || s.receive == Receive::Always {
        let _ = l.ensure(app, root).await;
    }
    crate::window::receive_changed(s.receive == Receive::Always);
}

/// The LAN key of this computer's sync group, read when needed (§3.4).
fn group_key(app: AppHandle) -> node::GroupKey {
    Arc::new(move || app.state::<crate::state::AppState>().sync.lan_key())
}

/// Whether a plugin here takes messages: installed, `messages` declared and not turned off.
fn accepts(app: AppHandle, root: PathBuf) -> Accepts {
    Arc::new(move |pid: &str| {
        use crate::state::AppState;
        let declared = {
            let state = app.state::<AppState>();
            let rt = state.runtime.read().unwrap();
            match rt.plugins.get(pid) {
                Some(p) => p.manifest.permissions.lan.clone(),
                None => return false,
            }
        };
        crate::access::shared(&root).allowed(pid, "lan", "messages", &declared)
    })
}

/// Files dropped on a page, put to the user before they go: the page chose them, not a picker
/// of Windows, so Glyx asks in a dialog of its own (§6.8).
pub async fn ask_send(app: &AppHandle, to: &str, names: &[String], total: u64) -> bool {
    use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons, MessageDialogKind};
    let (tx, rx) = tokio::sync::oneshot::channel();
    let what = match names {
        [one] => format!("\u{201C}{one}\u{201D} ({})", human(total)),
        list => crate::lang::say("{n} files ({size})", "{n} tệp ({size})").replace("{n}", &list.len().to_string()).replace("{size}", &human(total)),
    };
    let text = crate::lang::say("Send {what} to {to}?", "Gửi {what} tới {to}?").replace("{what}", &what).replace("{to}", to);
    app.dialog()
        .message(text)
        .title(crate::lang::say("Glyx: send dropped files?", "Glyx: gửi các tệp vừa thả?"))
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(crate::lang::say("Send", "Gửi").into(), crate::lang::say("Cancel", "Huỷ").into()))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx.await.unwrap_or(false)
}

/// Glyx's own dialog when `plugin` asks that others on this network may send to this computer
/// (`lan.askReceive`): while a page of the local network is open, always, or not (None).
pub async fn ask_receive(app: &AppHandle, plugin: &str, me: &str) -> Option<Receive> {
    use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
    let (tx, rx) = tokio::sync::oneshot::channel();
    let open = crate::lang::say("While the app is open", "Khi app đang mở").to_string();
    let always = crate::lang::say("Always", "Luôn luôn").to_string();
    let no = crate::lang::say("Not now", "Không").to_string();
    let text = crate::lang::say(
        "{plugin} asks that devices on your local network can send files and messages to {me}.\n\nWhile the app is open: only while an app of the local network is open.\nAlways: also while Glyx is in the tray.\n\nThe first time, Windows asks whether Glyx may take connections: allow it on the networks you use here. You can change this in Settings › Permissions › Local network.",
        "{plugin} xin cho các máy trong mạng nội bộ gửi tệp và tin nhắn tới {me}.\n\nKhi app đang mở: chỉ nhận trong lúc một app mạng nội bộ đang mở.\nLuôn luôn: nhận cả khi Glyx ẩn xuống khay.\n\nLần đầu, Windows sẽ hỏi có cho Glyx nhận kết nối không: hãy cho phép trên các mạng bạn dùng ở đây. Đổi lại được trong Cài đặt › Quyền › Mạng nội bộ.",
    )
    .replace("{plugin}", plugin)
    .replace("{me}", me);
    let (o, al) = (open.clone(), always.clone());
    app.dialog()
        .message(text)
        .title(crate::lang::say("Glyx: let others send to this computer?", "Glyx: cho máy khác gửi tới máy này?"))
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNoCancelCustom(open, always, no))
        .show_with_result(move |r| {
            let chosen = match r {
                MessageDialogResult::Yes => Some(Receive::Open),
                MessageDialogResult::No => Some(Receive::Always),
                MessageDialogResult::Custom(s) if s == o => Some(Receive::Open),
                MessageDialogResult::Custom(s) if s == al => Some(Receive::Always),
                _ => None,
            };
            let _ = tx.send(chosen);
        });
    rx.await.ok().flatten()
}

pub fn human(bytes: u64) -> String {
    const U: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut i = 0;
    while v >= 1024.0 && i < U.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    if i == 0 {
        format!("{bytes} B")
    } else {
        format!("{v:.1} {}", U[i])
    }
}

/// What the node was started with: a change starts it again.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Key {
    bind: IpAddr,
    receive: bool,
    name: String,
    folder: PathBuf,
}

pub struct Lan {
    running: tokio::sync::Mutex<Option<(Arc<Node>, Key)>>,
    live_until: AtomicU64,
    reaper: AtomicBool,
    /// Why it does not run, when it does not: "public", "none", or an error.
    why_not: Mutex<Option<String>>,
    /// The paired devices and messages of the data folder, kept across starts of the node.
    chat: Mutex<Option<(PathBuf, Arc<chat::Chat>)>>,
    /// The one share by link of the computer, while it is open (§5.3).
    share: Mutex<Option<Arc<share::Share>>>,
    /// Files dropped on a page, on their way in from it (§6.8), by ref.
    staged: Mutex<std::collections::HashMap<String, Staged>>,
}

/// A file a page hands over piece by piece (a page never has a dropped file's path): written to
/// `<state>\lan-drop\staged\<ref>\`, sent once the user says yes, removed when that ends.
#[derive(Debug, Clone)]
pub struct Staged {
    pub plugin: String,
    pub path: PathBuf,
    pub size: u64,
    pub written: u64,
    /// When a piece last came: one the page gave up on (it failed or closed) goes after STAGE_IDLE.
    pub touched: std::time::Instant,
}

/// Staged at once, all pages together.
pub const MAX_STAGED: u64 = 2 << 30;
/// A staged file no piece came for in this long was given up on: it goes, so it no longer holds
/// MAX_STAGED from every page. A page sends its pieces one after another and sendStaged right after.
pub const STAGE_IDLE: Duration = Duration::from_secs(120);

/// Where dropped files wait to go.
pub fn staging(root: &Path) -> PathBuf {
    root.join("state").join("lan-drop").join("staged")
}

pub fn lan() -> &'static Lan {
    static L: OnceLock<Lan> = OnceLock::new();
    L.get_or_init(|| Lan { running: tokio::sync::Mutex::new(None), live_until: AtomicU64::new(0), reaper: AtomicBool::new(false), why_not: Mutex::new(None), chat: Mutex::new(None), share: Mutex::new(None), staged: Mutex::new(Default::default()) })
}

/// At each start of Glyx: dropped files left from before go; running already when the user chose `always`.
pub fn resume(app: AppHandle, root: PathBuf) {
    let _ = std::fs::remove_dir_all(staging(&root));
    if settings(&root).receive == Receive::Always {
        tauri::async_runtime::spawn(async move {
            let _ = lan().ensure(&app, &root).await;
        });
    }
}

impl Lan {
    /// Shares `paths` by link (§5.3), in place of any share open: its own plain HTTP port on this
    /// computer's LAN address, never on a Public network. Works whatever *Let others send to me* is.
    pub async fn share(&self, root: &Path, paths: Vec<PathBuf>) -> Result<Arc<share::Share>, String> {
        self.share_stop();
        let net = tauri::async_runtime::spawn_blocking(network).await.unwrap_or("private");
        if net == "public" {
            return Err("Windows calls this network Public: Glyx shares nothing on it".into());
        }
        let ip = tauri::async_runtime::spawn_blocking(crate::svc::netwatch::lan::own_ip).await.ok().flatten().ok_or("not on a network now")?;
        let prefix = tauri::async_runtime::spawn_blocking(move || crate::svc::netwatch::tools::adapter().filter(|a| a.ipv4.iter().any(|x| *x == ip.to_string())).and_then(|a| a.prefix)).await.ok().flatten();
        let bind = IpAddr::V4(ip);
        let near: share::Near = Arc::new(move |a: IpAddr| proto::is_lan(a) || prefix.is_some_and(|p| proto::same_subnet(a, bind, p)));
        let sh = share::Share::start(bind, share::PORT, &settings(root).name, paths, near).await?;
        *self.share.lock().unwrap() = Some(sh.clone());
        Ok(sh)
    }

    /// The share open now (one that ended is said so until another starts).
    pub fn shared(&self) -> Option<Arc<share::Share>> {
        self.share.lock().unwrap().clone()
    }

    /// A dropped file starts coming in: its ref.
    pub fn stage(&self, root: &Path, plugin: &str, name: &str, size: u64) -> Result<String, String> {
        let mut st = self.staged.lock().unwrap();
        Self::expire_staged(&mut st, std::time::Instant::now());
        let held: u64 = st.values().map(|s| s.size).sum();
        if held.saturating_add(size) > MAX_STAGED {
            return Err("too much at once (2 GB): send the rest after".into());
        }
        let r = proto::random_hex(8);
        let dir = staging(root).join(&r);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let name = store::clean_name(name);
        let path = dir.join(if name.is_empty() { "file".to_string() } else { name });
        std::fs::write(&path, b"").map_err(|e| e.to_string())?;
        st.insert(r.clone(), Staged { plugin: plugin.to_string(), path, size, written: 0, touched: std::time::Instant::now() });
        Ok(r)
    }

    /// Staged files no piece came for in STAGE_IDLE, as of `now`: out of the list, their folders gone.
    fn expire_staged(st: &mut std::collections::HashMap<String, Staged>, now: std::time::Instant) {
        let idle: Vec<String> = st.iter().filter(|(_, s)| now.saturating_duration_since(s.touched) > STAGE_IDLE).map(|(r, _)| r.clone()).collect();
        let gone: Vec<Staged> = idle.iter().filter_map(|r| st.remove(r)).collect();
        Self::unstage(&gone);
    }

    #[cfg(test)]
    pub fn expire_staged_at(&self, now: std::time::Instant) {
        Self::expire_staged(&mut self.staged.lock().unwrap(), now);
    }

    /// The next piece of a staged file, at the offset it has reached (the page sends in order).
    pub fn stage_chunk(&self, plugin: &str, r: &str, offset: u64, bytes: &[u8]) -> Result<u64, String> {
        use std::io::Write as _;
        let mut st = self.staged.lock().unwrap();
        let s = st.get_mut(r).filter(|s| s.plugin == plugin).ok_or("no such staged file")?;
        if offset != s.written || s.written + bytes.len() as u64 > s.size {
            return Err(format!("expected the piece at {} of {}", s.written, s.size));
        }
        let mut f = std::fs::OpenOptions::new().append(true).open(&s.path).map_err(|e| e.to_string())?;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        s.written += bytes.len() as u64;
        s.touched = std::time::Instant::now();
        Ok(s.written)
    }

    /// The staged files of `plugin` by ref, whole; taken out of the list (the caller sends or drops them).
    pub fn take_staged(&self, plugin: &str, refs: &[String]) -> Result<Vec<Staged>, String> {
        let mut st = self.staged.lock().unwrap();
        for r in refs {
            match st.get(r) {
                Some(s) if s.plugin == plugin && s.written == s.size => {}
                Some(s) if s.plugin == plugin => return Err(format!("{} is not whole yet", s.path.file_name().unwrap_or_default().to_string_lossy())),
                _ => return Err("no such staged file".into()),
            }
        }
        Ok(refs.iter().filter_map(|r| st.remove(r)).collect())
    }

    /// Staged files done with: their folders go.
    pub fn unstage(files: &[Staged]) {
        for f in files {
            if let Some(dir) = f.path.parent() {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
    }

    pub fn share_stop(&self) -> bool {
        match self.share.lock().unwrap().as_ref() {
            Some(s) if s.ended().is_none() => {
                s.stop("stopped");
                true
            }
            _ => false,
        }
    }

    /// The paired devices and messages of `root`, read once.
    pub fn chat(&self, root: &Path) -> Arc<chat::Chat> {
        let mut c = self.chat.lock().unwrap();
        match c.as_ref() {
            Some((r, chat)) if r == root => chat.clone(),
            _ => {
                let chat = chat::Chat::open(&root.join("state").join("lan-drop"));
                *c = Some((root.to_path_buf(), chat.clone()));
                chat
            }
        }
    }

    /// A page uses it: it runs (if it may) for LIVE_FOR_MS more.
    pub async fn touch(&self, app: &AppHandle, root: &Path) -> Option<Arc<Node>> {
        self.live_until.store(now_ms() + LIVE_FOR_MS, Ordering::Relaxed);
        self.ensure(app, root).await
    }

    /// Starts, starts again or stops the node as the settings and the network say now.
    pub async fn ensure(&self, app: &AppHandle, root: &Path) -> Option<Arc<Node>> {
        self.start_reaper(app.clone(), root.to_path_buf());
        let s = settings(root);
        let live = now_ms() < self.live_until.load(Ordering::Relaxed);
        let mut running = self.running.lock().await;
        if !live && s.receive != Receive::Always {
            if let Some((node, _)) = running.take() {
                node.stop();
            }
            return None;
        }
        let net = tauri::async_runtime::spawn_blocking(network).await.unwrap_or("private");
        let bind = if net == "public" { None } else { tauri::async_runtime::spawn_blocking(crate::svc::netwatch::lan::own_ip).await.ok().flatten() };
        let Some(bind) = bind else {
            *self.why_not.lock().unwrap() = Some(if net == "public" { "public" } else { "none" }.into());
            if let Some((node, _)) = running.take() {
                node.stop();
            }
            return None;
        };
        let key = Key { bind: IpAddr::V4(bind), receive: s.receive != Receive::Off, name: s.name.clone(), folder: downloads(app, &s) };
        if let Some((node, k)) = running.as_ref() {
            if *k == key {
                node.set_blocked(s.blocked.clone());
                node.set_texts_from(s.texts_from.clone());
                node.set_files_from(s.files_from.clone());
                return Some(node.clone());
            }
        }
        if let Some((node, _)) = running.take() {
            node.stop();
            // The port is let go before it is taken again.
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let prefix = tauri::async_runtime::spawn_blocking(move || crate::svc::netwatch::tools::adapter().filter(|a| a.ipv4.iter().any(|ip| *ip == bind.to_string())).and_then(|a| a.prefix)).await.ok().flatten();
        let cfg = Config { prefix, name: key.name.clone(), state_dir: root.join("state").join("lan-drop"), downloads: key.folder.clone(), bind: key.bind, port: proto::PORT, receive: key.receive, multicast: true, ask: asker(app.clone()), confirm: confirmer(app.clone()), news: newsy(app.clone()), group: group_key(app.clone()), accepts: accepts(app.clone(), root.to_path_buf()), chat: self.chat(root) };
        match Node::start(cfg).await {
            Ok(node) => {
                node.set_blocked(s.blocked);
                node.set_texts_from(s.texts_from);
                node.set_files_from(s.files_from);
                *self.why_not.lock().unwrap() = None;
                log::info!("lan: running on {} (receiving: {})", key.bind, key.receive);
                *running = Some((node.clone(), key));
                Some(node)
            }
            Err(e) => {
                log::warn!("lan: not started: {e}");
                *self.why_not.lock().unwrap() = Some(e);
                None
            }
        }
    }

    /// The node now, without starting it.
    pub async fn node(&self) -> Option<Arc<Node>> {
        self.running.lock().await.as_ref().map(|(n, _)| n.clone())
    }

    pub async fn stop(&self) {
        if let Some((node, _)) = self.running.lock().await.take() {
            node.stop();
        }
    }

    /// `{ running, receiving, network, name, error }`: never an address.
    pub async fn status(&self, root: &Path) -> Value {
        let s = settings(root);
        let node = self.node().await;
        let why = self.why_not.lock().unwrap().clone();
        let network = match why.as_deref() {
            Some("public") => "public",
            Some("none") => "none",
            _ => "private",
        };
        json!({
            "running": node.is_some(),
            "receiving": node.as_ref().is_some_and(|n| n.receives()),
            "receive": s.receive.as_str(),
            "network": network,
            "name": s.name,
            "error": why.filter(|w| w != "public" && w != "none"),
        })
    }

    /// Every half minute: stops the node once no page has asked for LIVE_FOR_MS, unless `always`;
    /// and while it is to run, looks again at the network (`ensure`): Glyx started before the
    /// Wi-Fi was up, or the laptop moved to another network (another address, or one Windows
    /// calls Public, where nothing is to listen), and receiving was left as it began.
    fn start_reaper(&self, app: AppHandle, root: PathBuf) {
        if self.reaper.swap(true, Ordering::Relaxed) {
            return;
        }
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                let l = lan();
                let live = now_ms() < l.live_until.load(Ordering::Relaxed);
                if live || settings(&root).receive == Receive::Always {
                    let _ = l.ensure(&app, &root).await;
                } else if l.node().await.is_some() {
                    l.stop().await;
                    log::info!("lan: stopped, no page uses it");
                }
            }
        });
    }
}
