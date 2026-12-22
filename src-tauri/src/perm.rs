//! Permission gate (DESIGN.md §4.3). Every capability a plugin uses is checked here,
//! against the manifest of the plugin the host assigned to the calling iframe.

use std::collections::HashMap;
use std::time::Duration;

use serde_json::{json, Value};

use crate::error::{CallError, Code, CallResult};
use crate::limit::Limiter;
use crate::plugins::Plugin;
use crate::state::Instance;

/// Whether the widget `inst` of `plugin` may send a request to `url`; `private`: its host
/// resolved to a private address. svc/net.rs asks first with `private` false, before the name is
/// looked up, so a name outside the rules never reaches a name server.
/// `net.lan` declared but turned off in Settings › Permissions is refused as REVOKED.
pub fn check_net(plugin: &Plugin, inst: &Instance, access: &crate::access::Access, url: &url::Url, private: bool) -> CallResult<()> {
    net_allowed(&plugin.manifest.permissions, &inst.config, url, private)?;
    if private {
        revocable(access, &plugin.manifest.id, "net.lan")?;
    }
    Ok(())
}

/// The permissions the user may take back after installing, in Settings › Permissions
/// (docs/lan-drop.md §6.3, §11): `lan` scope by scope, `commands` command by command, the others
/// whole (access.rs WHOLE). The rest (storage, net hosts, notify…) go with the plugin.
pub const REVOCABLE: [&str; 6] = ["lan", "net.lan", "clipboard", "media", "keys", "commands"];

/// What a revocable permission (one `scope` of it, WHOLE for one granted whole) lets a plugin do,
/// in the user's language, for the dialog of `host.permissions.request` (bridge/permissions.rs).
/// The words are the install dialog's (import/mod.rs describe_permissions).
pub fn revocable_label(perm: &str, scope: &str) -> String {
    use crate::lang::say;
    match (perm, scope) {
        ("lan", "peers") => say("See the names of nearby devices on your local network", "Xem tên các máy gần đây trong mạng nội bộ").into(),
        ("lan", "messages") => say("Message itself on devices you paired", "Nhắn tin với chính nó trên các máy đã ghép đôi").into(),
        ("lan", "files") => say("Send files you pick to other devices, and see files you received", "Gửi tệp bạn chọn tới máy khác, và thấy các tệp bạn đã nhận").into(),
        ("net.lan", _) => say("Reach devices on your local network", "Kết nối tới các thiết bị trong mạng nội bộ").into(),
        ("clipboard", _) => say("Put text on the clipboard", "Chép chữ vào bộ nhớ tạm").into(),
        ("media", _) => say("See what is playing in any app, and play, pause or skip it", "Xem nội dung đang phát trong mọi app, và phát, dừng hay chuyển bài").into(),
        ("keys", _) => say("Count the keys you press and words you type in any app (not which keys)", "Đếm số phím bạn bấm và số từ bạn gõ trong mọi app (không biết là phím nào)").into(),
        ("commands", entry) => say("Run the command {entry} of another plugin", "Chạy lệnh {entry} của plugin khác").replace("{entry}", entry),
        (perm, scope) => format!("{perm} {scope}"),
    }
}

/// Refused as REVOKED when the user turned `perm` of `pid` off; the caller checked it is declared.
pub fn revocable(access: &crate::access::Access, pid: &str, perm: &str) -> CallResult<()> {
    if access.on(pid, perm) { Ok(()) } else { Err(CallError::new(Code::Revoked, format!("the \"{perm}\" permission was turned off in Settings"))) }
}

fn net_allowed(perms: &crate::plugins::Permissions, config: &Value, url: &url::Url, private: bool) -> CallResult<()> {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    // "example.com." is the same name as "example.com", but no rule is written with the final
    // dot, and a rule could match it loosely: refused, so the plugin writes the name as it is.
    if host.is_empty() || host.ends_with('.') {
        return Err(CallError::new(Code::NetBlocked, format!("\"{host}\" is not a host name this plugin may reach (write it without a final dot)")));
    }
    if private && !perms.net_lan {
        return Err(CallError::new(Code::NetBlocked,
            format!("{host} resolves to a private address and this plugin has no net.lan permission"),
        ));
    }
    let allowed = perms.net.iter().any(|rule| match rule.strip_prefix("$config.") {
        // An address the user entered: its host, and its port and scheme, so a LAN device's
        // address does not open every other port of that device.
        Some(path) => config_urls(config, path).iter().any(|c| same_place(c, url)),
        None => net_rule_error(rule).is_none() && host_matches(rule, &host),
    });
    if allowed {
        Ok(())
    } else {
        Err(CallError::new(Code::NetBlocked, format!("{host} is not in this plugin's net allowlist")))
    }
}

/// Whether `url` goes where the address `configured` (from the widget's options) does: the same
/// host, and the same scheme and port when it names a port of its own. An address on its scheme's
/// usual port also lets the request go to the other web scheme on its usual port (`http://a`
/// moving to `https://a`, as sites do); `webcal://` reads as the `https://` it stands for.
fn same_place(configured: &url::Url, url: &url::Url) -> bool {
    let host = |u: &url::Url| u.host_str().map(str::to_ascii_lowercase);
    if host(configured).is_none() || host(configured) != host(url) {
        return false;
    }
    let scheme = |u: &url::Url| match u.scheme() {
        "webcal" | "webcals" => "https".to_string(),
        s => s.to_string(),
    };
    match configured.port() {
        Some(port) => scheme(configured) == url.scheme() && url.port_or_known_default() == Some(port),
        None => url.port().is_none() && matches!(url.scheme(), "http" | "https"),
    }
}

/// Why a fixed `net` rule cannot be used, or None when it is a host (`api.github.com`) or a
/// wildcard over a domain (`*.example.com`). A wildcard over a public suffix (`*.com`,
/// `*.co.uk`, `*.github.io`) would let the page name any site of that suffix, with data in the
/// name, so it is refused. Reported when the plugin is read (plugins.rs), never granted here.
pub fn net_rule_error(rule: &str) -> Option<String> {
    if !is_host_rule(rule) {
        return Some(format!("\"{rule}\" is not a host (\"example.com\", \"*.example.com\") or \"$config.<option>\""));
    }
    let suffix = rule.strip_prefix("*.")?.to_ascii_lowercase();
    if !suffix.contains('.') || PUBLIC_SUFFIXES.contains(&suffix.as_str()) {
        return Some(format!("\"{rule}\" names every site under the public suffix \"{suffix}\"; name the domain (\"*.example.{suffix}\")"));
    }
    None
}

/// Suffixes of two labels or more under which anyone can have a name, as the Public Suffix List
/// has them, the ones a `*.` rule might name; a one-label suffix (`com`) is refused anyway.
const PUBLIC_SUFFIXES: &[&str] = &[
    "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "com.au", "net.au", "org.au", "edu.au", "co.nz", "co.jp", "ne.jp", "or.jp",
    "ac.jp", "co.kr", "or.kr", "com.cn", "net.cn", "org.cn", "com.tw", "com.hk", "com.sg", "co.in", "com.br", "com.mx", "com.ar", "com.tr", "co.za",
    "com.vn", "net.vn", "org.vn", "edu.vn", "gov.vn", "co.id", "com.my", "com.ph", "co.th", "in.th", "com.ua", "co.il", "eu.org",
    "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app", "netlify.app", "herokuapp.com", "appspot.com", "web.app",
    "firebaseapp.com", "azurewebsites.net", "cloudfront.net", "blogspot.com", "ngrok.io", "ngrok-free.app", "onrender.com", "fly.dev",
    "glitch.me", "repl.co", "s3.amazonaws.com", "duckdns.org", "no-ip.org", "dyndns.org",
];

/// The hosts a widget may call with this config, for the Settings UI (`*.x` rules as written).
pub fn net_hosts(plugin: &Plugin, config: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for rule in &plugin.manifest.permissions.net {
        let hosts = match rule.strip_prefix("$config.") {
            Some(path) => config_hosts(config, path),
            None => vec![rule.to_ascii_lowercase()],
        };
        for h in hosts {
            if !out.contains(&h) {
                out.push(h);
            }
        }
    }
    out
}

pub fn check_storage(plugin: &Plugin) -> CallResult<()> {
    if plugin.manifest.permissions.storage { Ok(()) } else { Err(CallError::denied("storage permission not declared")) }
}

pub fn check_system(plugin: &Plugin) -> CallResult<()> {
    if plugin.manifest.permissions.system { Ok(()) } else { Err(CallError::denied("system permission not declared")) }
}

pub fn check_notify(plugin: &Plugin) -> CallResult<()> {
    if plugin.manifest.permissions.notify { Ok(()) } else { Err(CallError::denied("notify permission not declared")) }
}

pub fn check_media(plugin: &Plugin, access: &crate::access::Access) -> CallResult<()> {
    if !plugin.manifest.permissions.media {
        return Err(CallError::denied("media permission not declared"));
    }
    revocable(access, &plugin.manifest.id, "media")
}

pub fn check_keys(plugin: &Plugin, access: &crate::access::Access) -> CallResult<()> {
    if !plugin.manifest.permissions.keys {
        return Err(CallError::denied("keys permission not declared"));
    }
    revocable(access, &plugin.manifest.id, "keys")
}

/// Whether `plugin` counts keys now: declared, and not turned off (the keyboard is listened to
/// only for one that does, state.rs).
pub fn counts_keys(plugin: &Plugin, access: &crate::access::Access) -> bool {
    plugin.manifest.permissions.keys && access.on(&plugin.manifest.id, "keys")
}

pub fn check_clipboard(plugin: &Plugin, access: &crate::access::Access) -> CallResult<()> {
    if !plugin.manifest.permissions.clipboard {
        return Err(CallError::new(Code::PermissionDenied, "the \"clipboard\" permission is missing"));
    }
    revocable(access, &plugin.manifest.id, "clipboard")
}

/// Only widgets named in `label.tray` / `label.pills` may set a label, so a plugin cannot
/// take over the tray icon or the overlay on its own.
pub fn check_label(plugin: &Plugin, routed: bool) -> CallResult<()> {
    if !plugin.manifest.permissions.label {
        return Err(CallError::denied("label permission not declared"));
    }
    if !routed {
        return Err(CallError::denied("this widget is not listed in label.tray or label.pills in glyx.yml"));
    }
    Ok(())
}

/// The providers `permissions.video` may name.
pub const VIDEO_PROVIDERS: &[&str] = &["youtube"];

/// A video the shell is asked to play for a widget (host.video): a provider the plugin declares,
/// and an id of the provider's own form, so the player's address carries nothing else.
pub fn check_video(plugin: &Plugin, args: &Value) -> CallResult<()> {
    video_args(&plugin.manifest.permissions.video, args)
}

/// `check_video` for a plugin whose `permissions.video` is `providers`.
fn video_args(providers: &[String], args: &Value) -> CallResult<()> {
    let provider = args.get("provider").and_then(Value::as_str).unwrap_or("youtube");
    if !providers.iter().any(|p| p == provider) {
        return Err(CallError::new(Code::PermissionDenied, format!("\"{provider}\" is not in this plugin's video permission")));
    }
    let id = args.get("id").and_then(Value::as_str).unwrap_or("");
    let token = |min: usize, max: usize| (min..=max).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    let ok = match args.get("kind").and_then(Value::as_str).unwrap_or("video") {
        "video" => token(11, 11),
        "playlist" => token(12, 64),
        other => return Err(CallError::bad_args(format!("kind \"{other}\" is not \"video\" or \"playlist\""))),
    };
    if ok { Ok(()) } else { Err(CallError::bad_args(format!("\"{id}\" is not a YouTube id"))) }
}

/// Returns the AI providers the plugin may read (`ai.usage: ["claude", "codex"]`).
pub fn check_ai_usage(plugin: &Plugin) -> CallResult<Vec<String>> {
    let providers: Vec<String> = plugin
        .manifest
        .permissions
        .ai_usage
        .iter()
        .filter(|p| matches!(p.as_str(), "claude" | "codex"))
        .cloned()
        .collect();
    if providers.is_empty() { Err(CallError::denied("ai.usage permission not declared")) } else { Ok(providers) }
}

/// The Claude Code calls of AI usage that change things outside Glyx or spend the user's quota
/// (`aiUsage.setup` edits Claude Code's settings.json, `signIn`, `renew`): only for a plugin that
/// comes with Glyx (a `glyx.*` id, loaded from the built-in plugins folder `builtin_root`) and
/// declares `ai.usage: ["claude"]`. A package installed by the user never gets them.
pub fn check_ai_usage_privileged(plugin: &Plugin, builtin_root: &std::path::Path) -> CallResult<()> {
    if !plugin.manifest.builtin_id() || !plugin.dir.starts_with(builtin_root) {
        return Err(CallError::denied("only the AI usage widget that comes with Glyx can do this"));
    }
    if !check_ai_usage(plugin)?.iter().any(|p| p == "claude") {
        return Err(CallError::denied("ai.usage for claude not declared"));
    }
    Ok(())
}

/// `otp.*` (svc/otp.rs): the secrets of the user's two-step sign-ins, so only a plugin that comes
/// with Glyx (a `glyx.*` id, loaded from the built-in plugins folder) and declares `otp`. A
/// package installed by the user never gets them, even declared.
pub fn check_otp(plugin: &Plugin, builtin_root: &std::path::Path) -> CallResult<()> {
    if !plugin.manifest.permissions.otp {
        return Err(CallError::denied("otp permission not declared"));
    }
    if !plugin.manifest.builtin_id() || !plugin.dir.starts_with(builtin_root) {
        return Err(CallError::denied("only the Authenticator that comes with Glyx can do this"));
    }
    Ok(())
}

/// `netinfo.*` (svc/netwatch): what the network did, and later the processes and devices on it,
/// so only a plugin that comes with Glyx and declares `netinfo` (docs/network-app.md §2.1).
pub fn check_netinfo(plugin: &Plugin, builtin_root: &std::path::Path) -> CallResult<()> {
    if !plugin.manifest.permissions.netinfo {
        return Err(CallError::denied("netinfo permission not declared"));
    }
    if !plugin.manifest.builtin_id() || !plugin.dir.starts_with(builtin_root) {
        return Err(CallError::denied("only the Network app that comes with Glyx can do this"));
    }
    Ok(())
}

/// `git.*` (svc/git): the `git` program run in the folders the user added, so only a plugin that
/// comes with Glyx and declares `git` (docs/git-app.md §2). A package installed by the user
/// never runs a program on this computer, even declared.
pub fn check_git(plugin: &Plugin, builtin_root: &std::path::Path) -> CallResult<()> {
    if !plugin.manifest.permissions.git {
        return Err(CallError::denied("git permission not declared"));
    }
    if !plugin.manifest.builtin_id() || !plugin.dir.starts_with(builtin_root) {
        return Err(CallError::denied("only the Git app that comes with Glyx can do this"));
    }
    Ok(())
}

/// The scopes of `permissions.lan` (docs/lan-drop.md §6.2).
pub const LAN_SCOPES: [&str; 3] = ["peers", "messages", "files"];

/// `lan.*` (svc/lan_drop): the manifest asks for `scope`, the scopes it needs with it (`peers`
/// for the others), and the user has not taken one back (access.rs). Any plugin may, the
/// user's own too: the shell keeps what is dangerous (docs/lan-drop.md §6.1). With no `scope`,
/// any scope will do (`lan.status`, `lan.wait`).
pub fn check_lan(plugin: &Plugin, access: &crate::access::Access, scope: Option<&str>) -> CallResult<()> {
    let declared: Vec<String> = plugin.manifest.permissions.lan.iter().filter(|s| LAN_SCOPES.contains(&s.as_str())).cloned().collect();
    if declared.is_empty() {
        return Err(CallError::denied("lan permission not declared"));
    }
    let pid = plugin.manifest.id.as_str();
    let Some(scope) = scope else {
        return if access.granted(pid, "lan", &declared).is_empty() { Err(CallError::new(Code::Revoked, "every lan scope was turned off in Settings")) } else { Ok(()) };
    };
    for need in std::iter::once(scope).chain((scope != "peers").then_some("peers")) {
        if !declared.iter().any(|s| s == need) {
            return Err(CallError::denied(format!("lan scope \"{need}\" not declared")));
        }
        if !access.allowed(pid, "lan", need, &declared) {
            return Err(CallError::new(Code::Revoked, format!("lan scope \"{need}\" was turned off in Settings")));
        }
    }
    Ok(())
}

/// `lock.*` (svc/lock): an app's own lock with Windows Hello. Glyx's own apps only, for now: a
/// package installed by the user could ask Windows Hello over and over in Glyx's name.
pub fn check_lock(plugin: &Plugin, builtin_root: &std::path::Path) -> CallResult<()> {
    if !plugin.manifest.permissions.lock {
        return Err(CallError::denied("lock permission not declared"));
    }
    if !plugin.manifest.builtin_id() || !plugin.dir.starts_with(builtin_root) {
        return Err(CallError::denied("only an app that comes with Glyx can have a lock, for now"));
    }
    Ok(())
}

/// host.openUrl, per plugin across all its instances: one the page says came from the user's
/// click or key (`gesture`, which the shell takes on trust from a page someone sees) at most 10
/// at once, then one a second, so someone opening links quickly is not refused; any other (the
/// user was asked first) at most 3 at once, then one every 2 s. Each has its own bucket.
pub fn check_open_url_rate(limits: &Limiter, plugin: &str, gesture: bool) -> CallResult<()> {
    let ok = if gesture { limits.take(&format!("url-g:{plugin}"), 10, Duration::from_secs(1)) } else { limits.take(&format!("url:{plugin}"), 3, Duration::from_secs(2)) };
    if ok { Ok(()) } else { Err(CallError::new(Code::RateLimited, "too many openUrl calls")) }
}

/// The hosts of the AI providers an assistant calls (docs/extension-kinds.md §4.5).
pub const AI_HOSTS: [&str; 2] = ["api.anthropic.com", "api.openai.com"];
/// The host's cap on requests to an AI provider, per plugin (§4.5), so an assistant gone wrong
/// cannot burn through the user's key: 10 at once, then one every 6 s.
const AI_PER_MINUTE: u32 = 10;

/// A host.fetch to `url`: refused with RATE_LIMITED when it goes to an AI provider and `plugin`
/// has used up its 10 requests a minute.
pub fn check_ai_rate(limits: &Limiter, plugin: &str, url: &str) -> CallResult<()> {
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_ascii_lowercase)).unwrap_or_default();
    if !AI_HOSTS.contains(&host.as_str()) {
        return Ok(());
    }
    if limits.take(&format!("ai:{plugin}"), AI_PER_MINUTE, Duration::from_secs(60) / AI_PER_MINUTE) {
        Ok(())
    } else {
        Err(CallError::new(Code::RateLimited, format!("at most {AI_PER_MINUTE} requests a minute to {host}; try again shortly")))
    }
}

/// The most commands of other packages `permissions.commands` may name (docs/extension-kinds.md §5).
pub const MAX_COMMANDS: usize = 16;
/// The text a command run by another package takes, in characters, after it is cleaned.
const COMMAND_TEXT: usize = 300;
/// One host.commands.run per package in this time (all its widgets, screens and services
/// together), so a package cannot flood another with items.
const COMMAND_GAP: Duration = Duration::from_millis(300);

/// `"<plugin-id>/<command-id>"` as its two parts, when both are of their form.
pub fn command_entry(entry: &str) -> Option<(&str, &str)> {
    let (plugin, id) = entry.split_once('/')?;
    let id_ok = (1..=32).contains(&id.len()) && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    (crate::plugins::valid_id(plugin) && id_ok).then_some((plugin, id))
}

/// Problems in `permissions.commands`, reported when the plugin is discovered (plugins.rs check_extras).
pub fn command_errors(list: &[String]) -> Vec<String> {
    let mut out: Vec<String> = list.iter().filter(|e| command_entry(e).is_none()).map(|e| format!("permissions.commands: \"{e}\" is not \"<plugin-id>/<command-id>\"")).collect();
    if list.len() > MAX_COMMANDS {
        out.push(format!("permissions.commands: at most {MAX_COMMANDS} commands"));
    }
    out
}

/// What `permissions.commands` lets a package do, in words, for the install dialog (import.rs).
pub fn describe_commands(perms: &crate::plugins::Permissions) -> Vec<String> {
    let list: Vec<&str> = perms.commands.iter().take(MAX_COMMANDS).filter(|e| command_entry(e).is_some()).map(String::as_str).collect();
    if list.is_empty() {
        return Vec::new();
    }
    vec![format!("Run these commands of other packages with text it gives them, asking you first when you did not click: {}", list.join(", "))]
}

/// Checks host.commands.run from an instance of `plugin`: another package's command,
/// one the caller's `permissions.commands` names, that the target declares with `input`; its text
/// trimmed, line breaks as spaces, control characters out, 1 to 300 characters; at most one call
/// per 300 ms per package (`limits`, keyed `cmd:<plugin>`: more instances get no more). Returns `{ plugin, id, text, name,
/// label }`, `name` the target's app name, else its package name, for the shell, which confirms it with the
/// user when there was no gesture and runs it (src/extensions.js afterCall). Nothing of the target
/// goes back to the caller but whether it worked.
pub fn check_command(plugin: &Plugin, plugins: &HashMap<String, Plugin>, args: &Value, limits: &Limiter, access: &crate::access::Access) -> CallResult<Value> {
    let target = args.get("plugin").and_then(Value::as_str).unwrap_or("");
    let id = args.get("id").and_then(Value::as_str).unwrap_or("");
    let entry = format!("{target}/{id}");
    let granted = command_entry(&entry).is_some() && plugin.manifest.permissions.commands.iter().take(MAX_COMMANDS).any(|e| *e == entry);
    if !granted {
        return Err(CallError::denied(format!("\"{entry}\" is not in this plugin's commands permission")));
    }
    if !access.allowed(&plugin.manifest.id, "commands", &entry, &plugin.manifest.permissions.commands) {
        return Err(CallError::new(Code::Revoked, format!("running \"{entry}\" was turned off in Settings")));
    }
    let t = plugins.get(target).ok_or_else(|| CallError::new(Code::NotInstalled, format!("{target} is not installed")))?;
    let contributes = t.manifest.contributes.as_ref();
    let declared = contributes.and_then(|c| c.commands.iter().find(|c| c.get("id").and_then(Value::as_str) == Some(id)));
    let Some(declared) = declared.filter(|c| c.get("input").is_some_and(Value::is_object)) else {
        return Err(CallError::bad_args(format!("{target} has no command \"{id}\" that takes text")));
    };
    let raw = args.get("text").and_then(Value::as_str).unwrap_or("");
    let spaced: String = raw.chars().map(|c| if matches!(c, '\n' | '\r' | '\t') { ' ' } else { c }).filter(|c| !c.is_control()).collect();
    let text: String = spaced.trim().chars().take(COMMAND_TEXT).collect::<String>().trim_end().to_string();
    if text.is_empty() {
        return Err(CallError::bad_args("text is required"));
    }
    if !limits.take(&format!("cmd:{}", plugin.manifest.id), 1, COMMAND_GAP) {
        return Err(CallError::new(Code::RateLimited, "too many commands.run calls"));
    }
    let app = contributes.and_then(|c| c.apps.iter().find_map(|a| a.get("name").and_then(|n| n.as_str().or_else(|| n.get("en").and_then(Value::as_str)))));
    let name = app.unwrap_or(&t.manifest.name);
    // Its label as the user's question names it (English, as the shell's dialogs are).
    let label = declared.get("label").and_then(|l| l.as_str().or_else(|| l.get("en").and_then(Value::as_str))).unwrap_or(id);
    Ok(json!({ "plugin": target, "id": id, "text": text, "name": name, "label": label }))
}

/// The longest title host.addCard gives a new card, in characters.
const CARD_TITLE: usize = 80;
/// The most a new card's options may take in glyx.yml, as JSON bytes.
const CARD_CONFIG_BYTES: usize = 4096;

/// Checks host.addCard from `instance`, a widget of `plugin` (docs/extension-kinds.md §3.7): a
/// card of the caller's own package, so only a package with a widget, and only from
/// a card or a mini app's screen, not from a pet, a service or the Widget lab. Its options
/// (`config`) are ones the manifest declares, never a secret or one naming the hosts it reaches
/// (`locked_option`, which only Settings sets), that pass the schema with the defaults for the
/// rest; its title is trimmed, control characters out, at most 80 characters. Returns `{ plugin,
/// config, title }` (title null when none) for the shell, which asks the user where and how big
/// and saves it (src/add-card.js); nothing lands in glyx.yml without them.
pub fn card_args(plugin: &Plugin, instance: &str, args: &Value) -> CallResult<Value> {
    if instance == crate::config::PET_ID || instance == crate::config::ASSISTANT_ID || instance.starts_with("@svc:") || instance.starts_with("lab~") {
        return Err(CallError::denied("only a widget or a mini app's screen can add a card"));
    }
    let m = &plugin.manifest;
    if !m.has_widget() {
        return Err(CallError::denied(format!("{} has no widget to put on a page", m.id)));
    }
    let config = match args.get("config") {
        None | Some(Value::Null) => serde_json::Map::new(),
        Some(Value::Object(c)) => c.clone(),
        Some(_) => return Err(CallError::bad_args("config must be an object of options")),
    };
    for key in config.keys() {
        if !m.config.contains_key(key) {
            return Err(CallError::bad_args(format!("option \"{key}\" is not in the manifest's config")));
        }
        if m.locked_option(key) {
            return Err(CallError::denied(format!("option \"{key}\" is a secret or names the hosts the widget reaches, so only Settings sets it")));
        }
        if config.get(key).is_some_and(crate::svc::secret::has_env_ref) {
            return Err(CallError::denied(format!("option \"{key}\" names an environment variable (${{env:…}}), which only the user writes in glyx.yml")));
        }
    }
    if serde_json::to_vec(&config).map_or(usize::MAX, |b| b.len()) > CARD_CONFIG_BYTES {
        return Err(CallError::bad_args(format!("config is limited to {CARD_CONFIG_BYTES} bytes")));
    }
    let config = Value::Object(config);
    let report = crate::schema::check(&m.config, &config);
    if !report.errors.is_empty() {
        return Err(CallError::bad_args(report.errors.join("; ")));
    }
    // A card that would only say "Needs setup": its required options are for Settings to fill.
    if !report.missing.is_empty() {
        return Err(CallError::bad_args(format!("{}: required, and not given", report.missing.join(", "))));
    }
    let title = match args.get("title") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().chars().take(CARD_TITLE).collect::<String>().trim_end().to_string(),
        Some(_) => return Err(CallError::bad_args("title must be text")),
    };
    Ok(json!({ "plugin": m.id, "config": config, "title": if title.is_empty() { Value::Null } else { json!(title) } }))
}

/// A host or `*.`-wildcard rule as written in `net` or `images` ("api.github.com",
/// "*.example.com"); not `$config.` ones, and nothing that could break out of a CSP source.
pub fn is_host_rule(rule: &str) -> bool {
    let name = rule.strip_prefix("*.").unwrap_or(rule);
    !name.is_empty()
        && !name.starts_with(['.', '-'])
        && !name.ends_with(['.', '-'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// Where a plugin's page may show images from, as CSP sources: the fixed hosts of `net` and
/// `images` over https, or any https site when `images` has "*". Hosts from the widget's options
/// (`$config.`) are not known for the plugin's page as a whole, so they are left out.
pub fn image_sources(perms: &crate::plugins::Permissions) -> String {
    if perms.images.iter().any(|r| r == "*") {
        return "https:".into();
    }
    let mut out: Vec<String> = Vec::new();
    let net = perms.net.iter().filter(|r| net_rule_error(r).is_none());
    for rule in net.chain(perms.images.iter().filter(|r| is_host_rule(r))) {
        let source = format!("https://{}", rule.to_ascii_lowercase());
        if !out.contains(&source) {
            out.push(source);
        }
    }
    out.join(" ")
}

fn host_matches(rule: &str, host: &str) -> bool {
    let rule = rule.to_ascii_lowercase();
    match rule.strip_prefix("*.") {
        Some(suffix) => host.len() > suffix.len() && host.ends_with(suffix) && host.as_bytes()[host.len() - suffix.len() - 1] == b'.',
        None => rule == host,
    }
}

/// Collects the hosts of every URL found at `path` (dot-separated, arrays are mapped).
fn config_hosts(config: &Value, path: &str) -> Vec<String> {
    config_urls(config, path).iter().filter_map(|u| u.host_str().map(str::to_ascii_lowercase)).collect()
}

/// Every URL found at `path` of the widget's options (dot-separated, arrays are mapped).
/// The hosts a plugin reaches through its `$config.<option>` rules before anything is entered:
/// those of the options' defaults, and of its ready-made setups (`presets`). In order, each once.
pub fn default_hosts(m: &crate::plugins::Manifest) -> Vec<String> {
    let defaults: serde_json::Map<String, Value> = m.config.iter().filter_map(|(k, spec)| spec.get("default").map(|d| (k.clone(), d.clone()))).collect();
    let configs = std::iter::once(Value::Object(defaults)).chain(m.presets.iter().filter_map(|p| p.get("config").cloned()));
    let mut out: Vec<String> = Vec::new();
    for config in configs {
        for path in m.permissions.net.iter().filter_map(|rule| rule.strip_prefix("$config.")) {
            for host in config_urls(&config, path).iter().filter_map(|u| u.host_str().map(str::to_ascii_lowercase)) {
                if !out.contains(&host) {
                    out.push(host);
                }
            }
        }
    }
    out
}

fn config_urls(config: &Value, path: &str) -> Vec<url::Url> {
    let mut values = vec![config];
    for key in path.split('.') {
        values = values
            .into_iter()
            .flat_map(|v| match v {
                Value::Array(items) => items.iter().filter_map(|i| i.get(key)).collect::<Vec<_>>(),
                other => other.get(key).into_iter().collect(),
            })
            .collect();
    }
    let mut strings = Vec::new();
    for v in values {
        match v {
            Value::String(s) => strings.push(s.as_str()),
            Value::Array(items) => strings.extend(items.iter().filter_map(Value::as_str)),
            _ => {}
        }
    }
    strings.into_iter().filter_map(|s| url::Url::parse(s).ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn wildcard() {
        assert!(host_matches("*.example.com", "api.example.com"));
        assert!(!host_matches("*.example.com", "example.com"));
        assert!(!host_matches("*.example.com", "evilexample.com"));
        assert!(host_matches("api.github.com", "api.github.com"));
    }

    fn perms(net: &[&str], lan: bool) -> crate::plugins::Permissions {
        crate::plugins::Permissions { net: net.iter().map(|s| s.to_string()).collect(), net_lan: lan, ..Default::default() }
    }

    fn net_code(perms: &crate::plugins::Permissions, config: &Value, url: &str, private: bool) -> Option<&'static str> {
        net_allowed(perms, config, &url::Url::parse(url).unwrap(), private).err().map(|e| e.code.as_str())
    }

    #[test]
    fn net_rules_must_be_hosts_of_a_domain() {
        for ok in ["api.github.com", "*.ytimg.com", "*.example.co.uk", "localhost", "10.0.0.42"] {
            assert_eq!(net_rule_error(ok), None, "{ok}");
        }
        for bad in ["*.", "*", "*.com", "*.co.uk", "*.github.io", "a.com/x", "a.com.", ".a.com", "a.com:8080", "*.*.a.com"] {
            assert!(net_rule_error(bad).is_some(), "{bad}");
        }
        let none = json!({});
        // "*." matched every host written with a final dot; it is not a rule at all now.
        assert_eq!(net_code(&perms(&["*."], false), &none, "http://anything.example./x", false), Some("NET_BLOCKED"));
        assert_eq!(net_code(&perms(&["*.com"], false), &none, "https://evil.com/", false), Some("NET_BLOCKED"));
        // A final dot is refused even where a rule would match the name without it.
        assert_eq!(net_code(&perms(&["api.github.com"], false), &none, "https://api.github.com./x", false), Some("NET_BLOCKED"));
        assert_eq!(net_code(&perms(&["api.github.com"], false), &none, "https://api.github.com/x", false), None);
        assert_eq!(net_code(&perms(&["*.ytimg.com"], false), &none, "https://i.ytimg.com/x", false), None);
        // A private address needs net.lan as well.
        assert_eq!(net_code(&perms(&["nas.local"], false), &none, "http://nas.local/", true), Some("NET_BLOCKED"));
        assert_eq!(net_code(&perms(&["nas.local"], true), &none, "http://nas.local/", true), None);
        // The CSP's image sources leave them out too.
        assert_eq!(image_sources(&perms(&["*.", "*.com", "*.ytimg.com"], false)), "https://*.ytimg.com");
    }

    #[test]
    fn a_configured_address_opens_its_own_port_only() {
        let p = perms(&["$config.url", "$config.feeds"], true);
        let cfg = json!({ "url": "http://10.0.0.5:8123", "feeds": ["http://example.org/rss", "webcal://cal.example.net/a.ics"] });
        // Home Assistant at its port, not the device's other services.
        assert_eq!(net_code(&p, &cfg, "http://10.0.0.5:8123/api/states", true), None);
        assert_eq!(net_code(&p, &cfg, "http://10.0.0.5:22/", true), Some("NET_BLOCKED"));
        assert_eq!(net_code(&p, &cfg, "http://10.0.0.5/", true), Some("NET_BLOCKED"));
        assert_eq!(net_code(&p, &cfg, "https://10.0.0.5:8123/", true), Some("NET_BLOCKED"));
        // An address on the usual port: that port, or the other web scheme's (a site moving to https).
        assert_eq!(net_code(&p, &cfg, "http://example.org/rss", false), None);
        assert_eq!(net_code(&p, &cfg, "https://example.org/rss", false), None);
        assert_eq!(net_code(&p, &cfg, "http://example.org:8080/", false), Some("NET_BLOCKED"));
        assert_eq!(net_code(&p, &cfg, "https://cal.example.net/a.ics", false), None);
        assert_eq!(net_code(&p, &cfg, "https://other.example.org/", false), Some("NET_BLOCKED"));
    }

    #[test]
    fn video_ids() {
        let yt = vec!["youtube".to_string()];
        let code = |providers: &[String], args: Value| video_args(providers, &args).err().map(|e| e.code.as_str());
        assert_eq!(code(&yt, serde_json::json!({ "provider": "youtube", "kind": "video", "id": "aqz-KE-bpKQ" })), None);
        assert_eq!(code(&yt, serde_json::json!({ "kind": "playlist", "id": "UUSJ4gkVC6NrvII8umztf0Ow" })), None);
        // Not declared, another provider, or no permission at all.
        assert_eq!(code(&[], serde_json::json!({ "id": "aqz-KE-bpKQ" })), Some("PERMISSION_DENIED"));
        assert_eq!(code(&yt, serde_json::json!({ "provider": "vimeo", "id": "aqz-KE-bpKQ" })), Some("PERMISSION_DENIED"));
        // Ids of the provider's form only: nothing that could carry more in the player's address.
        for id in ["aqz-KE-bpK", "aqz-KE-bpKQQ", "aqz-KE-bp&Q", "../../x/yy", ""] {
            assert_eq!(code(&yt, serde_json::json!({ "kind": "video", "id": id })), Some("BAD_ARGS"), "{id}");
        }
        assert_eq!(code(&yt, serde_json::json!({ "kind": "playlist", "id": "PL123" })), Some("BAD_ARGS"));
        assert_eq!(code(&yt, serde_json::json!({ "kind": "playlist", "id": "PL&list=x&autoplay=0" })), Some("BAD_ARGS"));
        assert_eq!(code(&yt, serde_json::json!({ "kind": "channel", "id": "UCSJ4gkVC6NrvII8umztf0Ow" })), Some("BAD_ARGS"));
    }

    #[test]
    fn image_hosts() {
        let perms = |net: &[&str], images: &[&str]| crate::plugins::Permissions {
            net: net.iter().map(|s| s.to_string()).collect(),
            images: images.iter().map(|s| s.to_string()).collect(),
            ..Default::default()
        };
        assert_eq!(image_sources(&perms(&["api.github.com", "$config.feeds"], &["Avatars.GitHubUserContent.com"])), "https://api.github.com https://avatars.githubusercontent.com");
        assert_eq!(image_sources(&perms(&["$config.feeds"], &[])), "");
        assert_eq!(image_sources(&perms(&["a.com"], &["*"])), "https:");
        // Nothing that could add a source or a directive of its own.
        assert_eq!(image_sources(&perms(&["a.com; script-src *", "b.com c.com", "*.ok.com"], &[])), "https://*.ok.com");
        assert!(!is_host_rule("*"));
        assert!(!is_host_rule(".a.com"));
        assert!(!is_host_rule("a.com/x"));
    }

    fn package(m: Value) -> Plugin {
        Plugin::new(serde_json::from_value(m).unwrap(), Default::default())
    }

    /// Notes, which may run To-do's "add" and Lịch âm's; To-do and Calendar as they declare them.
    /// Grants of their own, in a folder of their own: nothing turned off.
    fn grants(name: &str) -> crate::access::Access {
        let d = std::env::temp_dir().join(format!("glyx-perm-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        crate::access::Access::open(&d)
    }

    fn packages() -> (Plugin, HashMap<String, Plugin>) {
        let notes = package(json!({ "id": "glyx.notes", "name": "Notes", "version": "1", "apiVersion": 3,
            "permissions": { "commands": ["glyx.todo/add", "glyx.calendar/add", "glyx.todo/clear", "glyx.gone/add"] } }));
        let todo = package(json!({ "id": "glyx.todo", "name": "To-do", "version": "1", "apiVersion": 3, "contributes": { "widgets": [{ "id": "card" }],
            "commands": [{ "id": "add", "label": "Add a task", "input": {} }, { "id": "clear", "label": "Clear" }] } }));
        let cal = package(json!({ "id": "glyx.calendar", "name": "Calendar", "version": "1", "apiVersion": 3, "contributes": {
            "apps": [{ "id": "lunar", "name": "Lịch âm", "widget": {}, "screen": { "entry": "index.html", "surfaces": ["page"] } }],
            "commands": [{ "id": "add", "label": "Add a date", "input": {} }] } }));
        let all = HashMap::from([("glyx.todo".to_string(), todo), ("glyx.calendar".to_string(), cal)]);
        (notes, all)
    }

    #[test]
    fn a_command_of_another_package() {
        let (notes, all) = packages();
        // A limiter of its own each time, so the rate limit stays out of the way.
        let access = grants("commands");
        let run = |args: Value| check_command(&notes, &all, &args, &Limiter::default(), &access);
        let code = |r: CallResult<Value>| r.err().map(|e| e.code.as_str());
        // Its text cleaned: line breaks and tabs as spaces, control characters out, trimmed.
        let ok = run(json!({ "plugin": "glyx.todo", "id": "add", "text": "  Call\nNam\tback\u{7}  ", "gesture": true })).unwrap();
        assert_eq!(ok, json!({ "plugin": "glyx.todo", "id": "add", "text": "Call Nam back", "name": "To-do", "label": "Add a task" }));
        // An app's name before its package's.
        assert_eq!(run(json!({ "plugin": "glyx.calendar", "id": "add", "text": "12-24 Noel" })).unwrap()["name"], "Lịch âm");
        // At most 300 characters.
        let long = run(json!({ "plugin": "glyx.todo", "id": "add", "text": "ă".repeat(400) })).unwrap();
        assert_eq!(long["text"].as_str().unwrap().chars().count(), 300);
        // Not declared, malformed, not installed, a command that takes no text, or none at all.
        assert_eq!(code(run(json!({ "plugin": "glyx.habits", "id": "add", "text": "x" }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(run(json!({ "plugin": "glyx.todo", "id": "edit", "text": "x" }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(run(json!({ "plugin": "glyx.todo/add", "id": "", "text": "x" }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(run(json!({ "text": "x" }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(run(json!({ "plugin": "glyx.gone", "id": "add", "text": "x" }))), Some("NOT_INSTALLED"));
        assert_eq!(code(run(json!({ "plugin": "glyx.todo", "id": "clear", "text": "x" }))), Some("BAD_ARGS"));
        // Text that is only spaces, or not text.
        assert_eq!(code(run(json!({ "plugin": "glyx.todo", "id": "add", "text": " \n " }))), Some("BAD_ARGS"));
        assert_eq!(code(run(json!({ "plugin": "glyx.todo", "id": "add", "text": 5 }))), Some("BAD_ARGS"));
        // One the user turned off in Settings › Permissions: refused as such; the others still run.
        access.set_scope("glyx.notes", "commands", "glyx.todo/add", false);
        assert_eq!(code(run(json!({ "plugin": "glyx.todo", "id": "add", "text": "x" }))), Some("REVOKED"));
        assert!(run(json!({ "plugin": "glyx.calendar", "id": "add", "text": "x" })).is_ok());
    }

    #[test]
    fn a_permission_turned_off_is_refused_until_turned_on() {
        let access = grants("whole");
        let p = package(json!({ "id": "acme.box", "name": "Box", "version": "1", "apiVersion": 3,
            "permissions": { "media": true, "keys": true, "clipboard": true, "net.lan": true } }));
        let none = package(json!({ "id": "acme.none", "name": "None", "version": "1", "apiVersion": 3 }));
        let code = |r: CallResult<()>| r.err().map(|e| e.code.as_str());
        assert!(check_media(&p, &access).is_ok() && check_keys(&p, &access).is_ok() && check_clipboard(&p, &access).is_ok());
        assert!(counts_keys(&p, &access));
        for perm in ["media", "keys", "clipboard"] {
            access.set_scope("acme.box", perm, crate::access::WHOLE, false);
        }
        assert_eq!(code(check_media(&p, &access)), Some("REVOKED"));
        assert_eq!(code(check_keys(&p, &access)), Some("REVOKED"));
        assert_eq!(code(check_clipboard(&p, &access)), Some("REVOKED"));
        assert!(!counts_keys(&p, &access), "no keys counted for it");
        // Not declared stays a plain refusal, whatever was turned on.
        access.set_scope("acme.none", "media", crate::access::WHOLE, true);
        assert_eq!(code(check_media(&none, &access)), Some("PERMISSION_DENIED"));
        // net.lan: check_net asks this for a private address only, once the name is looked up.
        assert!(revocable(&access, "acme.box", "net.lan").is_ok());
        access.set_scope("acme.box", "net.lan", crate::access::WHOLE, false);
        assert_eq!(revocable(&access, "acme.box", "net.lan").err().map(|e| e.code.as_str()), Some("REVOKED"));
        access.set_scope("acme.box", "media", crate::access::WHOLE, true);
        assert!(check_media(&p, &access).is_ok());
    }

    #[test]
    fn commands_run_at_most_every_300_ms_per_package() {
        let (notes, all) = packages();
        let limits = Limiter::default();
        let access = grants("rate");
        let args = json!({ "plugin": "glyx.todo", "id": "add", "text": "x" });
        assert!(check_command(&notes, &all, &args, &limits, &access).is_ok());
        // Keyed by the package, not the instance: its other widgets, screens and services wait too.
        assert_eq!(check_command(&notes, &all, &args, &limits, &access).unwrap_err().code, "RATE_LIMITED");
        assert!(!limits.take("cmd:glyx.notes", 1, COMMAND_GAP), "the package's own key");
        // A refused call does not count.
        std::thread::sleep(COMMAND_GAP + Duration::from_millis(30));
        assert_eq!(check_command(&notes, &all, &json!({ "plugin": "glyx.todo", "id": "add", "text": "" }), &limits, &access).unwrap_err().code, "BAD_ARGS");
        assert!(check_command(&notes, &all, &args, &limits, &access).is_ok());
    }

    #[test]
    fn ai_requests_are_capped_per_plugin() {
        let (l, p) = (Limiter::default(), "test.ai");
        for _ in 0..10 {
            check_ai_rate(&l, p, "https://api.anthropic.com/v1/messages").unwrap();
        }
        assert_eq!(check_ai_rate(&l, p, "https://API.openai.com/v1/responses").unwrap_err().code, "RATE_LIMITED");
        // Other hosts do not count; another plugin has its own.
        assert!(check_ai_rate(&l, p, "https://api.github.com/x").is_ok());
        assert!(check_ai_rate(&l, "test.ai-other", "https://api.openai.com/v1/responses").is_ok());
    }

    #[test]
    fn open_url_is_limited_per_plugin() {
        let (l, p) = (Limiter::default(), "test.open");
        assert!((0..3).all(|_| check_open_url_rate(&l, p, false).is_ok()));
        assert_eq!(check_open_url_rate(&l, p, false).unwrap_err().code, "RATE_LIMITED");
        // Links the user clicks: a fourth and more in a row still open, up to 10.
        assert!((0..10).all(|_| check_open_url_rate(&l, p, true).is_ok()));
        assert_eq!(check_open_url_rate(&l, p, true).unwrap_err().code, "RATE_LIMITED");
    }

    #[test]
    fn privileged_ai_usage_calls_are_for_the_builtin_widget() {
        let usage = |id: &str, dir: &str| Plugin::new(
            serde_json::from_value(json!({ "id": id, "name": "U", "version": "1", "apiVersion": 2, "permissions": { "ai.usage": ["claude"] } })).unwrap(),
            dir.into(),
        );
        let root = std::path::Path::new("C:/Glyx/plugins");
        assert!(check_ai_usage_privileged(&usage("glyx.ai-usage", "C:/Glyx/plugins/glyx.ai-usage"), root).is_ok());
        assert_eq!(check_ai_usage_privileged(&usage("cleon.usage", "C:/Glyx/plugins/cleon.usage"), root).unwrap_err().code, "PERMISSION_DENIED");
        assert_eq!(check_ai_usage_privileged(&usage("glyx.ai-usage", "D:/user/glyx.ai-usage"), root).unwrap_err().code, "PERMISSION_DENIED");
    }

    #[test]
    fn a_card_of_the_callers_own_package() {
        let notes = package(json!({ "id": "glyx.notes", "name": "Notes", "version": "1", "apiVersion": 3,
            "contributes": { "apps": [{ "id": "notes", "widget": {}, "screen": { "entry": "index.html", "surfaces": ["page"] } }] },
            "permissions": { "net": ["$config.feed"] },
            "config": { "name": { "type": "string", "default": "" }, "mono": { "type": "boolean", "default": false },
                "token": { "type": "secret" }, "feed": { "type": "url" } } }));
        let ok = |id: &str, args: Value| card_args(&notes, id, &args);
        let code = |r: CallResult<Value>| r.err().map(|e| e.code.as_str());
        // A note's card, its title trimmed, control characters out, at most 80 characters.
        let r = ok("notes-1", json!({ "config": { "name": "n1abc" }, "title": "  Shopping\u{7}list  ", "gesture": true })).unwrap();
        assert_eq!(r, json!({ "plugin": "glyx.notes", "config": { "name": "n1abc" }, "title": "Shopping list" }));
        let long = ok("@app:glyx.notes", json!({ "title": "ă".repeat(100) })).unwrap();
        assert_eq!(long["title"].as_str().unwrap().chars().count(), 80);
        assert_eq!(long["config"], json!({}));
        assert_eq!(ok("notes-1", json!({ "config": null, "title": "  " })).unwrap()["title"], Value::Null);
        // An option the manifest does not declare, a secret, one naming hosts, a wrong type.
        assert_eq!(code(ok("notes-1", json!({ "config": { "nope": 1 } }))), Some("BAD_ARGS"));
        assert_eq!(code(ok("notes-1", json!({ "config": { "token": "x" } }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(ok("notes-1", json!({ "config": { "feed": "https://a.example" } }))), Some("PERMISSION_DENIED"));
        assert_eq!(code(ok("notes-1", json!({ "config": { "mono": "yes" } }))), Some("BAD_ARGS"));
        assert_eq!(code(ok("notes-1", json!({ "config": [1] }))), Some("BAD_ARGS"));
        assert_eq!(code(ok("notes-1", json!({ "title": 5 }))), Some("BAD_ARGS"));
        assert_eq!(code(ok("notes-1", json!({ "config": { "name": "x".repeat(5000) } }))), Some("BAD_ARGS"));
        // A value glyx.yml would fill in from Glyx's environment, which the page would then read.
        assert_eq!(code(ok("notes-1", json!({ "config": { "name": "${env:GITHUB_TOKEN}" } }))), Some("PERMISSION_DENIED"));
        // Not from a pet, a service or the Widget lab.
        for id in ["@pet", "@svc:glyx.notes", "lab~glyx.notes~1"] {
            assert_eq!(code(ok(id, json!({}))), Some("PERMISSION_DENIED"), "{id}");
        }
        // A package with no widget, and one whose required option would be left empty.
        let svc = package(json!({ "id": "acme.up", "name": "Up", "version": "1", "apiVersion": 3, "contributes": { "services": [{ "id": "check", "entry": "index.html" }] } }));
        assert_eq!(code(card_args(&svc, "x-1", &json!({}))), Some("PERMISSION_DENIED"));
        let need = package(json!({ "id": "acme.feed", "name": "Feed", "version": "1", "apiVersion": 3, "config": { "url": { "type": "url", "required": true } } }));
        assert_eq!(code(card_args(&need, "feed-1", &json!({}))), Some("BAD_ARGS"));
        assert_eq!(card_args(&need, "feed-1", &json!({ "config": { "url": "https://a.example/rss" } })).unwrap()["plugin"], "acme.feed");
    }

    #[test]
    fn commands_permission_entries() {
        let list = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(command_errors(&list(&["glyx.todo/add", "acme.x-y/run-2"])).is_empty());
        for bad in ["glyx.todo", "todo/add", "glyx.todo/", "glyx.todo/Add", "glyx.todo/a/b", "/add", "glyx.todo/add x"] {
            assert_eq!(command_errors(&list(&[bad])), [format!("permissions.commands: \"{bad}\" is not \"<plugin-id>/<command-id>\"")], "{bad}");
        }
        let many: Vec<String> = (0..17).map(|i| format!("glyx.p{i}/add")).collect();
        assert_eq!(command_errors(&many), ["permissions.commands: at most 16 commands"]);
        // The install dialog names them, the malformed ones left out.
        let perms = crate::plugins::Permissions { commands: list(&["glyx.todo/add", "bad", "glyx.calendar/add"]), ..Default::default() };
        let words = describe_commands(&perms);
        assert_eq!(words.len(), 1);
        assert!(words[0].ends_with(": glyx.todo/add, glyx.calendar/add"), "{words:?}");
        assert!(describe_commands(&Default::default()).is_empty());
    }

    #[test]
    fn hosts_from_config() {
        let cfg = json!({
            "feeds": ["https://hnrss.org/frontpage", "not a url"],
            "targets": [{ "name": "a", "url": "http://10.0.0.42:8080/x" }, { "url": "https://GitHub.com" }]
        });
        assert_eq!(config_hosts(&cfg, "feeds"), vec!["hnrss.org"]);
        assert_eq!(config_hosts(&cfg, "targets.url"), vec!["10.0.0.42", "github.com"]);
        assert!(config_hosts(&cfg, "missing").is_empty());
    }
}
