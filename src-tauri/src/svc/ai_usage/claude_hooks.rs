//! What each Claude Code session is doing: working, asking for you, done (docs/ai-usage.md, Claude
//! Code sessions). Claude Code runs `glyx --claude-hook` at a few of its hook events; that writes
//! one small file per session, which the Claude Code widget reads. `enable`/`disable` put the
//! hooks into Claude Code's settings.json, beside any the user has, after they confirm in Glyx.
//!
//! A record holds the project folder, what happened and when: never a prompt, an answer, the
//! command a permission is asked for, nor the text of a notification.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

use super::statusline::{glyx_data_dir, read_settings, write_settings};

pub const FLAG: &str = "--claude-hook";
const FOLDER: &str = "claude-sessions";
/// The events Glyx asks for. None of them runs for every tool: a session is not slowed down.
const EVENTS: [&str; 5] = ["UserPromptSubmit", "Notification", "Stop", "StopFailure", "SessionEnd"];
/// A record is dropped this long after its last event: a session whose window was closed at once
/// may never say it ended.
const KEEP: u64 = 12 * 3600;
/// The transcript grows as Claude Code goes on after a question was answered, which no event of
/// EVENTS says; it may still be writing the question itself for this long.
const ANSWERED_AFTER: u64 = 3;
/// A session "working" whose transcript has stood still this long was stopped with Esc.
const QUIET_AFTER: u64 = 30 * 60;

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The command Claude Code runs. Forward slashes work in both cmd and Git Bash.
pub fn command_for(exe: &Path) -> String {
    format!("\"{}\" {FLAG}", exe.to_string_lossy().replace('\\', "/"))
}

fn is_ours(hook: &Value) -> bool {
    hook.get("command").and_then(Value::as_str).is_some_and(|c| c.contains(FLAG))
}

/// The hooks of one event: `[{ matcher, hooks: [{ type, command }] }]`.
fn commands(groups: &Value) -> impl Iterator<Item = &Value> {
    groups.as_array().into_iter().flatten().filter_map(|g| g.get("hooks")?.as_array()).flatten()
}

/// The command of Glyx's hooks, when they are set.
pub fn command(settings: &Path) -> Option<String> {
    let s = read_settings(settings).ok()?;
    let found = s.get("hooks")?.as_object()?.values().flat_map(commands).find(|h| is_ours(h))?;
    found.get("command").and_then(Value::as_str).map(str::to_string)
}

/// Takes Glyx's hooks out of `settings`, and the groups and events that leaves empty.
fn take_out(settings: &mut Map<String, Value>) {
    let Some(hooks) = settings.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    let mut changed = false;
    hooks.retain(|_, groups| {
        let Some(list) = groups.as_array_mut() else { return true };
        let had = list.len();
        list.retain_mut(|g| {
            let Some(of) = g.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
            let n = of.len();
            of.retain(|h| !is_ours(h));
            changed |= of.len() != n;
            of.len() == n || !of.is_empty()
        });
        list.len() == had || !list.is_empty()
    });
    if changed && hooks.is_empty() {
        settings.remove("hooks");
    }
}

/// Adds Glyx's hooks after the user's own.
pub fn enable(settings_file: &Path, command: &str) -> Result<(), String> {
    let mut settings = read_settings(settings_file)?;
    take_out(&mut settings);
    let hooks = settings.entry("hooks").or_insert_with(|| json!({})).as_object_mut();
    let hooks = hooks.ok_or_else(|| format!("\"hooks\" in {} is not an object; not changing it", settings_file.display()))?;
    for event in EVENTS {
        let groups = hooks.entry(event).or_insert_with(|| json!([])).as_array_mut();
        let groups = groups.ok_or_else(|| format!("\"hooks.{event}\" in {} is not a list; not changing it", settings_file.display()))?;
        // In the background, so Claude Code waits for nothing; not at the end of a session, which
        // would be gone before the hook ran.
        let mut hook = json!({ "type": "command", "command": command, "timeout": 10 });
        if event != "SessionEnd" {
            hook["async"] = json!(true);
        }
        groups.push(json!({ "hooks": [hook] }));
    }
    write_settings(settings_file, &settings)
}

/// Removes Glyx's hooks and leaves every other setting as it is.
pub fn disable(settings_file: &Path) -> Result<(), String> {
    let mut settings = read_settings(settings_file)?;
    let before = settings.clone();
    take_out(&mut settings);
    if settings == before {
        return Ok(());
    }
    write_settings(settings_file, &settings)
}

/// What an event says of its session; None for one that says nothing about whose turn it is.
fn state_of(event: &Value) -> Option<&'static str> {
    match event.get("hook_event_name")?.as_str()? {
        "UserPromptSubmit" => Some("working"),
        "Stop" => Some("done"),
        "StopFailure" => Some("failed"),
        "SessionEnd" => Some("ended"),
        "Notification" => match event.get("notification_type")?.as_str()? {
            "permission_prompt" => Some("permission"),
            "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input" => Some("question"),
            _ => None,
        },
        _ => None,
    }
}

/// Entry point for `glyx --claude-hook`: stdin is the event's JSON. Prints nothing: what a hook
/// prints may be added to the conversation.
pub fn run() {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let Ok(event) = serde_json::from_str::<Value>(&input) else { return };
    if let Some(dir) = glyx_data_dir() {
        // Never a word to Claude Code about a write that failed.
        let _ = record(&dir.join(FOLDER), &event, now());
    }
}

fn record(dir: &Path, event: &Value, at: u64) -> std::io::Result<()> {
    let text = |k: &str| event.get(k).and_then(Value::as_str);
    let (Some(state), Some(session)) = (state_of(event), text("session_id")) else { return Ok(()) };
    let id: String = session.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(80).collect();
    if id.is_empty() {
        return Ok(());
    }
    let file = dir.join(format!("{id}.json"));
    if state == "ended" {
        return match std::fs::remove_file(file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    let project = text("cwd").and_then(|c| c.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next()).unwrap_or_default();
    let record = json!({ "v": 1, "at": at, "state": state, "project": project, "transcript": text("transcript_path") });
    std::fs::create_dir_all(dir)?;
    // Events of one session may run at the same moment: each writes a file of its own first.
    let tmp = dir.join(format!("{id}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, record.to_string())?;
    std::fs::rename(&tmp, file)
}

/// The sessions as the widget gets them, the last heard first: `{ id, project, state, at }`.
pub fn sessions(data: &Path) -> Vec<Value> {
    read(&data.join(FOLDER), now())
}

fn read(dir: &Path, now: u64) -> Vec<Value> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let modified = |p: &Path| p.metadata().and_then(|m| m.modified()).ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs());
        if modified(&path).is_some_and(|t| now.saturating_sub(t) > KEEP) {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        let Some(id) = path.file_name().and_then(|n| n.to_str()?.strip_suffix(".json")) else { continue };
        let Some(v) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
        let (Some(at), Some(state)) = (v["at"].as_u64(), v["state"].as_str()) else { continue };
        let wrote = v["transcript"].as_str().and_then(|t| modified(&PathBuf::from(t)));
        let state = match state {
            "permission" | "question" if wrote.is_some_and(|t| t > at + ANSWERED_AFTER) => "working",
            s => s,
        };
        let state = if state == "working" && now.saturating_sub(wrote.unwrap_or(at).max(at)) > QUIET_AFTER { "quiet" } else { state };
        out.push(json!({ "id": id, "project": v["project"], "state": state, "at": at }));
    }
    out.sort_by_key(|s| std::cmp::Reverse(s["at"].as_u64()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glyx-hooks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    const OURS: &str = "\"C:/Glyx/glyx.exe\" --claude-hook";

    #[test]
    fn the_users_hooks_stay_as_they_were() {
        let dir = temp_dir("settings");
        let file = dir.join("settings.json");
        let mine = json!({
            "model": "opus",
            "hooks": {
                "Stop": [{ "hooks": [{ "type": "command", "command": "ding.sh" }] }],
                "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "guard.sh" }] }]
            },
            "env": { "A": "1" }
        });
        std::fs::write(&file, mine.to_string()).unwrap();
        assert_eq!(command(&file), None);
        enable(&file, OURS).unwrap();
        assert_eq!(command(&file).as_deref(), Some(OURS));
        let on = Value::Object(read_settings(&file).unwrap());
        assert_eq!(on["hooks"]["Stop"][0], mine["hooks"]["Stop"][0]);
        assert_eq!(on["hooks"]["Stop"][1]["hooks"][0]["command"], OURS);
        assert_eq!(on["hooks"]["SessionEnd"][0]["hooks"][0].get("async"), None);
        assert_eq!(on["hooks"].as_object().unwrap().len(), EVENTS.len() + 1);
        // Turned on again (the exe moved): one of each, not two.
        enable(&file, "\"D:/glyx.exe\" --claude-hook").unwrap();
        assert_eq!(read_settings(&file).unwrap()["hooks"]["Stop"].as_array().unwrap().len(), 2);
        disable(&file).unwrap();
        assert_eq!(Value::Object(read_settings(&file).unwrap()), mine);
    }

    #[test]
    fn with_no_hooks_before_none_are_left_after() {
        let dir = temp_dir("none");
        let file = dir.join("settings.json");
        enable(&file, OURS).unwrap();
        disable(&file).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap().trim(), "{}");
        // Settings that cannot be understood are not touched.
        for bad in ["{ broken", r#"{"hooks":[]}"#, r#"{"hooks":{"Stop":{}}}"#] {
            std::fs::write(&file, bad).unwrap();
            assert!(enable(&file, OURS).is_err(), "{bad}");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), bad);
        }
    }

    #[test]
    fn a_session_from_its_prompt_to_its_end() {
        let dir = temp_dir("session");
        let transcript = dir.join("t.jsonl");
        std::fs::write(&transcript, "x").unwrap();
        let wrote = transcript.metadata().unwrap().modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let send = |name: &str, kind: &str, at: u64| {
            let e = json!({ "hook_event_name": name, "notification_type": kind, "session_id": "ab-1/../x", "cwd": "C:\\work\\shop\\", "transcript_path": transcript, "prompt": "secret", "message": "secret" });
            record(&dir.join(FOLDER), &e, at).unwrap();
        };
        let state = |now: u64| read(&dir.join(FOLDER), now).first().map(|s| s["state"].as_str().unwrap().to_string());
        send("UserPromptSubmit", "", wrote);
        let all = read(&dir.join(FOLDER), wrote);
        assert_eq!(all, [json!({ "id": "ab-1x", "project": "shop", "state": "working", "at": wrote })]);
        assert!(!std::fs::read_to_string(dir.join(FOLDER).join("ab-1x.json")).unwrap().contains("secret"));
        assert_eq!(state(wrote + QUIET_AFTER + 1).as_deref(), Some("quiet"));
        send("Notification", "permission_prompt", wrote);
        assert_eq!(state(wrote).as_deref(), Some("permission"));
        // Asked earlier than the transcript last grew: it was answered.
        send("Notification", "permission_prompt", wrote - ANSWERED_AFTER - 1);
        assert_eq!(state(wrote).as_deref(), Some("working"));
        send("Stop", "", wrote);
        // What says nothing of whose turn it is changes nothing.
        send("Notification", "idle_prompt", wrote + 5);
        assert_eq!(state(wrote).as_deref(), Some("done"));
        assert!(read(&dir.join(FOLDER), wrote + KEEP + 60).is_empty() && std::fs::read_dir(dir.join(FOLDER)).unwrap().next().is_none());
        send("StopFailure", "", wrote);
        assert_eq!(state(wrote).as_deref(), Some("failed"));
        send("SessionEnd", "", wrote);
        assert_eq!(state(wrote), None);
        send("SessionEnd", "", wrote);
    }
}
