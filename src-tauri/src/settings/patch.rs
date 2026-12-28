//! Changing glyx.yml: patches addressed by JSON Pointer, applied to the file with its revision
//! checked, the labels and ids the file must keep, and whether it has comments of the user's.

use super::*;
use crate::error::OrInternal;

/// A change to the config, addressed by JSON Pointer (`/pages/0/widgets/2/config/limit`).
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Patch {
    /// Replace a value or add an object key; missing parent objects are created.
    Set { path: String, value: Value },
    /// Insert into an array at an index, or at the end with `-`. `duplicateOf`: the widget is a
    /// copy of that one, whose states declared `copyOnDuplicate` it gets (§5.4); not written.
    Insert {
        path: String,
        value: Value,
        #[serde(default, rename = "duplicateOf")]
        duplicate_of: Option<String>,
    },
    Remove { path: String },
    /// Remove at `from`, then insert (array) or set (object) at `path`.
    Move { from: String, path: String },
}

/// Read, check revision, patch, validate, back up (`backup`) and write. Returns the new revision.
pub fn apply_to_file(path: &Path, backup: Backup, expected_rev: &str, ops: &[Patch], allow_drop_comments: bool) -> CallResult<String> {
    write_patched(path, backup, expected_rev, ops, allow_drop_comments, &|_| false).map(|(rev, _)| rev)
}

/// What a write of the config that failed says: CONFLICT when the file changed while it was
/// being saved (`CHANGED_MEANWHILE`), as when the revision did not match at the start.
fn write_error(path: &Path, e: std::io::Error) -> CallError {
    if e.to_string() == super::backups::CHANGED_MEANWHILE {
        return CallError::new(Code::Conflict, "glyx.yml changed on disk while it was being saved; reload and try again");
    }
    CallError::internal(format!("Cannot write {}: {e}", path.display()))
}

/// `apply_to_file`, with the tray and pills it took out because their widget went. A 1.0.0 file's
/// assistant written as its pet is written as Settings shows it (settle_assistant_value;
/// `is_assistant` tells its packages), as are retired plugins below.
pub(super) fn write_patched(path: &Path, backup: Backup, expected_rev: &str, ops: &[Patch], allow_drop_comments: bool, is_assistant: &dyn Fn(&str) -> bool) -> CallResult<(String, Vec<LostLabel>)> {
    crate::locations::config_writable(path)?;
    let _guard = WRITE.lock().unwrap();
    let text = std::fs::read_to_string(path).map_err(|e| CallError::internal(format!("Cannot read {}: {e}", path.display())))?;
    if rev(&text) != expected_rev {
        return Err(CallError::new(Code::Conflict, "glyx.yml changed on disk since Settings opened it; reload and try again"));
    }
    let json = is_json(path);
    if !json && !allow_drop_comments && has_user_comments(&text) {
        return Err(CallError::new(Code::CommentsWouldBeLost, "Saving from Settings removes the comments in glyx.yml"));
    }
    let mut value = parse_value(&text, json).map_err(|e| CallError::new(Code::Invalid, format!("Fix the file first: {e}")))?;
    // Patches address the free grid (`/pages/0/widgets/2`), so a file still written with page
    // columns is moved to it first.
    config::columns_to_grid(&mut value);
    // A file naming retired plugins is written as Settings shows it (settings_get), migrated: the
    // patches address that view, and the widgets and the pills that show them are renamed
    // together. Patched as written, a save could rename the one and not the other.
    // Migrated as written: not the config that runs, which has defaults in place of values this
    // Glyx does not know and leaves out moments it cannot place; those stay in the file.
    if config::has_retired_plugins(&value) && config::from_value(&value).is_ok() {
        if let Some(migrated) = config::migrated_value(&value) {
            value = migrated;
        }
    }
    config::settle_assistant_value(&mut value, is_assistant);
    let shown = label_targets(&value);
    // Values this Glyx does not know are kept as written (a later version's); a patch may not
    // bring a new one.
    let mut known = unknown_values(config::from_value(&value).map(|c| c.warnings).unwrap_or_default());
    let auto = mark_auto_ids(&mut value);
    for (i, op) in ops.iter().enumerate() {
        apply(&mut value, op).map_err(|e| CallError::bad_args(format!("ops[{i}]: {e}")))?;
    }
    keep_auto_ids(&mut value, &auto);
    let lost = drop_lost_labels(&mut value, &shown);
    // Only file-level problems refuse the write; a widget with a bad option is shown as blocked.
    let cfg = config::from_value(&value).map_err(|e| CallError::new(Code::Invalid, e))?;
    // Taking parts out brings no value: a repair of a file that did not read (Diagnostics), whose
    // unknown values were not counted above, keeps them.
    let removes_only = ops.iter().all(|op| matches!(op, Patch::Remove { .. }));
    for w in cfg.warnings.into_iter().filter(|_| !removes_only) {
        match known.get_mut(&without_index(&w)) {
            Some(n) if *n > 0 => *n -= 1,
            _ => return Err(CallError::new(Code::Invalid, w)),
        }
    }
    let out = if json {
        serde_json::to_string_pretty(&value).or_internal()? + "\n"
    } else {
        config::to_yaml(&value).or_internal()?
    };
    if out == text {
        return Ok((rev(&text), lost));
    }
    write_with_backup(path, backup, &text, &out).map_err(|e| write_error(path, e))?;
    Ok((rev(&out), lost))
}

/// The warnings of values a config has that this Glyx does not know (config::Config::warnings),
/// counted by what they say without the place (`pages[2]` as `pages[]`): moving a page does not
/// make its value new.
fn unknown_values(warnings: Vec<String>) -> HashMap<String, usize> {
    let mut out = HashMap::new();
    for w in warnings {
        *out.entry(without_index(&w)).or_insert(0) += 1;
    }
    out
}

fn without_index(w: &str) -> String {
    let mut out = String::with_capacity(w.len());
    let mut in_index = false;
    for c in w.chars() {
        match c {
            '[' => {
                in_index = true;
                out.push(c);
            }
            ']' => {
                in_index = false;
                out.push(c);
            }
            c if in_index && c.is_ascii_digit() => {}
            c => {
                in_index = false;
                out.push(c);
            }
        }
    }
    out
}

// ---- Widget ids across a save ----
//
// A widget without an `id` is `<plugin short name>-<n>` in order of appearance (state.rs
// assign_ids), and its secrets, storage and pills hang on that id. Removing or moving a widget
// would renumber the ones after it: removing the first of two RSS widgets made the second
// `rss-1`, which then read the first one's data while its own was deleted as the removed
// widget's. So each widget without an id is marked before the patches and, if its id would
// change, keeps the old one in the file, as the layout editor does (layout-edit.js).

// ---- The tray and pills across a save ----
//
// A pill names its widget by id, or by plugin for the first of it. A save that removes the
// widget takes its pill out too, keeps it with the widget in the trash, and Undo puts both back
// (`widget_restore`): a pill naming nothing is only an error line for the user to mend.

/// Where a widget's tray and pill entries go in the trash, in its object.
pub(super) const TRASH_LABEL: &str = "__glyxLabel";

/// A tray or pill entry a save took out of `label` because the widget it showed went: that
/// widget's instance id, where it was (`slot`: None for the tray, else its index in `pills`) and
/// the entry as written.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LostLabel {
    pub id: String,
    pub slot: Option<usize>,
    pub entry: Value,
}

/// The source of a tray or pill entry: "system-1#ram", or { source, detail }.
pub(super) fn label_source(entry: &Value) -> Option<&str> {
    entry.as_str().or_else(|| entry.get("source").and_then(Value::as_str))
}

/// The tray's and each pill's entry in the file, with its slot.
pub(super) fn label_entries(value: &Value) -> Vec<(Option<usize>, Value)> {
    let label = value.get("label");
    let tray = label.and_then(|l| l.get("tray")).filter(|v| !v.is_null()).map(|v| (None, v.clone()));
    let pills = label.and_then(|l| l.get("pills")).and_then(Value::as_array).into_iter().flatten().enumerate().map(|(i, p)| (Some(i), p.clone()));
    tray.into_iter().chain(pills).collect()
}

/// The sources the smart pill `entry` chooses among (config.rs SMART_PILL); none for another.
fn smart_sources(entry: &Value) -> impl Iterator<Item = &str> {
    let from = entry.get("from").filter(|_| label_source(entry) == Some(config::SMART_PILL)).and_then(Value::as_array);
    from.into_iter().flatten().filter_map(Value::as_str)
}

/// The instance id of the widget a source names: the one with that id, else the first of that
/// plugin (state.rs find_widget). `ids` are the file's (instance_ids).
pub(super) fn label_target(value: &Value, ids: &[String], source: &str) -> Option<String> {
    let name = config::split_source(source).0;
    let plugins: Vec<&str> = widgets(value).map(|w| w.get("plugin").and_then(Value::as_str).unwrap_or_default()).collect();
    ids.iter().find(|id| *id == name).or_else(|| plugins.iter().zip(ids).find(|(p, _)| **p == name).map(|(_, id)| id)).cloned()
}

/// The widget each tray and pill source shows, by source.
pub(super) fn label_targets(value: &Value) -> HashMap<String, String> {
    let ids = instance_ids(value);
    label_entries(value)
        .into_iter()
        .flat_map(|(_, e)| label_source(&e).into_iter().chain(smart_sources(&e)).map(str::to_string).collect::<Vec<_>>())
        .filter_map(|source| label_target(value, &ids, &source).map(|id| (source, id)))
        .collect()
}

/// Takes out of `label` each entry whose widget the save removed: it showed one before (`shown`)
/// and names none now. One that named nothing before is left for the user (Diagnostics and the
/// banner say so), and one the save pointed elsewhere is the user's. The smart pill loses only that
/// source, kept as an entry of its own: `{ source: "@smart", from: [it], at: its place }`.
pub(super) fn drop_lost_labels(value: &mut Value, shown: &HashMap<String, String>) -> Vec<LostLabel> {
    let ids = instance_ids(value);
    let gone = |source: &str| shown.get(source).filter(|was| !ids.contains(was) && label_target(value, &ids, source).is_none());
    let mut lost = Vec::new();
    let mut smart = Vec::new();
    for (slot, entry) in label_entries(value) {
        for (at, source) in smart_sources(&entry).enumerate() {
            if let Some(was) = gone(source) {
                smart.push(LostLabel { id: was.clone(), slot, entry: json!({ "source": config::SMART_PILL, "from": [source], "at": at }) });
            }
        }
        if let Some(was) = label_source(&entry).and_then(gone) {
            lost.push(LostLabel { id: was.clone(), slot, entry: entry.clone() });
        }
    }
    let Some(label) = value.get_mut("label").and_then(Value::as_object_mut) else { return lost };
    for l in smart.iter().rev() {
        let from = l.slot.and_then(|i| label.get_mut("pills")?.get_mut(i)?.get_mut("from")?.as_array_mut());
        if let (Some(from), Some(at)) = (from, l.entry["at"].as_u64()) {
            from.remove(at as usize);
        }
    }
    for l in lost.iter().rev() {
        match l.slot {
            None => drop(label.shift_remove("tray")),
            Some(i) => {
                if let Some(pills) = label.get_mut("pills").and_then(Value::as_array_mut).filter(|p| i < p.len()) {
                    pills.remove(i);
                }
            }
        }
    }
    if !lost.is_empty() && label.get("pills").and_then(Value::as_array).is_some_and(Vec::is_empty) {
        label.shift_remove("pills");
    }
    lost.extend(smart);
    lost
}

/// Marks a widget without an `id` while patches are applied; removed before writing.
pub(super) const AUTO_MARK: &str = "__glyx_auto";

pub(super) fn widgets(value: &Value) -> impl Iterator<Item = &Map<String, Value>> {
    let pages = value.get("pages").and_then(Value::as_array).into_iter().flatten();
    pages.filter_map(|p| p.get("widgets").and_then(Value::as_array)).flatten().filter_map(Value::as_object)
}

pub(super) fn widgets_mut(value: &mut Value) -> impl Iterator<Item = &mut Map<String, Value>> {
    let pages = value.get_mut("pages").and_then(Value::as_array_mut).into_iter().flatten();
    pages.filter_map(|p| p.get_mut("widgets").and_then(Value::as_array_mut)).flatten().filter_map(Value::as_object_mut)
}

pub(super) fn file_id(w: &Map<String, Value>) -> Option<&str> {
    w.get("id").and_then(Value::as_str)
}

/// The id a widget placed again shows (`use`, docs/profiles.md §6.3).
fn uses(w: &Map<String, Value>) -> Option<&str> {
    w.get("use").and_then(Value::as_str)
}

/// The instance id of each widget of the file, in order.
pub(crate) fn instance_ids(value: &Value) -> Vec<String> {
    fn one(w: &Map<String, Value>) -> (&str, Option<&str>) {
        match uses(w) {
            Some(u) => ("", Some(u)),
            None => (w.get("plugin").and_then(Value::as_str).unwrap_or(""), file_id(w)),
        }
    }
    let all: Vec<(&str, Option<&str>)> = widgets(value).map(one).collect();
    crate::state::number_widgets(&[all]).into_iter().flatten().collect()
}

/// Marks the widgets that have no `id` in the file; returns the id each one has now, by mark.
pub(super) fn mark_auto_ids(value: &mut Value) -> Vec<String> {
    let ids = instance_ids(value);
    let mut auto = Vec::new();
    for (w, id) in widgets_mut(value).zip(ids) {
        if file_id(w).is_none() && uses(w).is_none() {
            w.insert(AUTO_MARK.into(), json!(auto.len()));
            auto.push(id);
        }
    }
    auto
}

/// Gives each marked widget whose id would change its old id, then removes the marks. Pinning
/// one widget takes its id from the numbering, which may move another, so it runs until none
/// changes. An id that a patch gave to another widget is left to that widget, and one the file
/// may not hold (a plugin with a long or odd name) is not written: that widget is renumbered as before.
pub(super) fn keep_auto_ids(value: &mut Value, auto: &[String]) {
    loop {
        let ids = instance_ids(value);
        let taken: HashSet<String> = widgets(value).filter_map(file_id).map(str::to_string).collect();
        let mut pinned = false;
        for (w, id) in widgets_mut(value).zip(ids) {
            let Some(old) = w.get(AUTO_MARK).and_then(Value::as_u64).and_then(|n| auto.get(n as usize)) else { continue };
            if file_id(w).is_none() && &id != old && !taken.contains(old) && config::valid_widget_id(old) {
                w.insert("id".into(), json!(old));
                pinned = true;
            }
        }
        if !pinned {
            break;
        }
    }
    for w in widgets_mut(value) {
        w.shift_remove(AUTO_MARK);
    }
}

/// Rewrites a config written with page columns as the free grid (config::columns_to_grid),
/// after backing it up like a save does. Returns whether it did. Comments are not kept; the
/// backup has them.
pub fn upgrade_file(path: &Path, backup_dir: &Path) -> Result<bool, String> {
    if crate::locations::config_writable(path).is_err() {
        return Ok(false);
    }
    let _guard = WRITE.lock().unwrap();
    let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    let json = is_json(path);
    // The user's comments would go: the file stays as written, and is read on the free grid
    // all the same (config::from_value); a save from Settings asks before it drops them.
    if !json && has_user_comments(&text) {
        return Ok(false);
    }
    let Ok(mut value) = parse_value(&text, json) else { return Ok(false) };
    if !config::columns_to_grid(&mut value) {
        return Ok(false);
    }
    let out = if json { serde_json::to_string_pretty(&value).map_err(|e| e.to_string())? + "\n" } else { config::to_yaml(&value)? };
    write_with_backup(path, Backup::to(backup_dir), &text, &out).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    Ok(true)
}

/// Replaces the whole file (a template import) under the same lock and revision check as
/// `apply_to_file`, so it cannot overwrite a save that happened since `expected_rev` was read.
pub fn replace_file(path: &Path, backup: Backup, expected_rev: &str, new: &str) -> CallResult<()> {
    crate::locations::config_writable(path)?;
    let _guard = WRITE.lock().unwrap();
    let old = read_config(path)?;
    if rev(&old) != expected_rev {
        return Err(CallError::new(Code::Conflict, "glyx.yml changed on disk since the import was shown"));
    }
    // The same text again: nothing to back up or write.
    if old == new {
        return Ok(());
    }
    write_with_backup(path, backup, &old, new).map_err(|e| write_error(path, e))
}

/// The config's text before a write replaces it, which goes to its backups; empty only when there
/// is no file. One that is there but cannot be read now (another program holds it) is an error:
/// taken for empty, it would be written as `glyx.yml.bak` and as a backup, and what it held
/// would be in none of them.
pub(super) fn read_config(path: &Path) -> CallResult<String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(CallError::internal(format!("Cannot read {}: {e}", path.display()))),
    }
}

pub(super) fn parse_value(text: &str, json: bool) -> Result<Value, String> {
    if json || text.trim_start().starts_with('{') {
        serde_json::from_str(text).map_err(|e| e.to_string())
    } else if text.trim().is_empty() {
        Ok(Value::Object(Map::new()))
    } else {
        yaml_serde::from_str(text).map_err(|e| e.to_string())
    }
}

/// True when the file has comments other than the header Glyx writes itself.
pub fn has_user_comments(text: &str) -> bool {
    let mut lines = text.lines().peekable();
    if lines.peek().is_some_and(|l| l.starts_with(config::WRITTEN_HEADER)) {
        while lines.peek().is_some_and(|l| l.trim_start().starts_with('#')) {
            lines.next();
        }
    }
    lines.any(line_has_comment)
}

/// A `#` at the start of a line or after a space, outside quotes. URLs (`#frag`) and colors
/// (`"#7aa2f7"`) are not comments. A quote opens a text only where a value begins (`at_start`):
/// the apostrophe of `title: Don't forget  # mine` is a letter of the text, and the comment
/// after it was not seen, so a save dropped it without asking.
pub(super) fn line_has_comment(line: &str) -> bool {
    let mut quote: Option<char> = None;
    let mut prev = ' ';
    let mut at_start = true;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            // `\"` in a double-quoted text and `''` in a single-quoted one are of the text.
            Some('"') if c == '\\' => {
                chars.next();
            }
            Some('\'') if c == '\'' && chars.peek() == Some(&'\'') => {
                chars.next();
            }
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if (c == '"' || c == '\'') && at_start => quote = Some(c),
            None if c == '#' && prev.is_whitespace() => return true,
            None => {}
        }
        // A value begins at the line's start, after `- `, after `key: `, and in a `[list]` or
        // `{map}` after its bracket or a comma.
        at_start = quote.is_none()
            && match c {
                '[' | '{' | ',' => true,
                '-' | '?' => at_start,
                c if c.is_whitespace() => at_start || prev == ':',
                _ => false,
            };
        prev = c;
    }
    false
}

// ---- JSON Pointer patches ----

pub(super) fn pointer(path: &str) -> Result<Vec<String>, String> {
    let rest = path.strip_prefix('/').ok_or_else(|| format!("path \"{path}\" must start with /"))?;
    Ok(rest.split('/').map(|s| s.replace("~1", "/").replace("~0", "~")).collect())
}

pub(super) fn index(seg: &str, len: usize, allow_end: bool) -> Result<usize, String> {
    if allow_end && seg == "-" {
        return Ok(len);
    }
    let i: usize = seg.parse().map_err(|_| format!("\"{seg}\" is not an array index"))?;
    let max = if allow_end { len } else { len.saturating_sub(1) };
    if i > max || (!allow_end && len == 0) {
        return Err(format!("index {i} is out of range"));
    }
    Ok(i)
}

/// The container holding the last segment. With `create`, missing or null objects on the way
/// are created, so `set /pages/0/widgets/0/config/limit` works without a `config`.
pub(super) fn parent<'a>(root: &'a mut Value, segs: &[String], create: bool) -> Result<&'a mut Value, String> {
    let mut cur = root;
    for seg in &segs[..segs.len() - 1] {
        if create && cur.is_null() {
            *cur = Value::Object(Map::new());
        }
        cur = match cur {
            Value::Object(map) => {
                if create && map.get(seg).is_none_or(Value::is_null) {
                    map.insert(seg.clone(), Value::Object(Map::new()));
                }
                map.get_mut(seg).ok_or_else(|| format!("\"{seg}\" not found"))?
            }
            Value::Array(items) => {
                let i = index(seg, items.len(), false)?;
                &mut items[i]
            }
            _ => return Err(format!("\"{seg}\" is inside a value that is not a map or list")),
        };
    }
    if create && cur.is_null() {
        *cur = Value::Object(Map::new());
    }
    Ok(cur)
}

pub(super) fn take(root: &mut Value, path: &str) -> Result<Value, String> {
    let segs = pointer(path)?;
    let last = segs.last().unwrap();
    match parent(root, &segs, false)? {
        Value::Object(map) => map.shift_remove(last).ok_or_else(|| format!("\"{last}\" not found")),
        Value::Array(items) => {
            let i = index(last, items.len(), false)?;
            Ok(items.remove(i))
        }
        _ => Err(format!("{path} is not inside a map or list")),
    }
}

pub(super) fn put(root: &mut Value, path: &str, value: Value, insert: bool) -> Result<(), String> {
    let segs = pointer(path)?;
    let last = segs.last().unwrap();
    match parent(root, &segs, !insert)? {
        Value::Object(map) if !insert => {
            map.insert(last.clone(), value);
            Ok(())
        }
        Value::Array(items) => {
            let i = index(last, items.len(), insert)?;
            if insert {
                items.insert(i, value);
            } else {
                items[i] = value;
            }
            Ok(())
        }
        _ if insert => Err(format!("insert needs a list at {path}")),
        _ => Err(format!("{path} is not inside a map or list")),
    }
}

pub fn apply(root: &mut Value, op: &Patch) -> Result<(), String> {
    match op {
        Patch::Set { path, value } => put(root, path, value.clone(), false),
        Patch::Insert { path, value, .. } => put(root, path, value.clone(), true),
        Patch::Remove { path } => take(root, path).map(|_| ()),
        Patch::Move { from, path } => {
            let value = take(root, from)?;
            let segs = pointer(path)?;
            let into_array = parent(root, &segs, false).is_ok_and(|p| p.is_array());
            put(root, path, value, into_array)
        }
    }
}
