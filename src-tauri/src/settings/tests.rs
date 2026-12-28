use super::*;
use super::{backups::*, data::*};

fn ops(v: Value) -> Vec<Patch> {
    serde_json::from_value(v).unwrap()
}

/// What sync reads of glyx.yml: no file or an empty one is no dashboard at all (not one with no
/// pages, which would tell the other computers every page was deleted), and a widget with no
/// `id` on a page kept on this computer is this computer's own under its numbered id.
#[test]
fn the_dashboard_sync_reads_is_none_of_an_empty_file_and_knows_own_widgets_by_their_numbers() {
    assert!(board_parts_of("", false).is_none() && board_parts_of(" \n", false).is_none());
    assert!(board_parts_of("pages: [", false).is_none());
    assert_eq!(board_parts_of("pages: []\n", false).unwrap().shared["order"], json!([]));
    let text = "pages:\n  - name: Home\n    widgets:\n      - plugin: glyx.clock\n  - name: Den\n    sync: false\n    widgets:\n      - plugin: glyx.clock\n      - plugin: glyx.notes\n        id: mine\n";
    let parts = board_parts_of(text, false).unwrap();
    let mut own: Vec<&str> = parts.own_widgets.iter().map(String::as_str).collect();
    own.sort();
    assert_eq!(own, ["clock-2", "mine"]);
    assert_eq!(parts.shared["order"].as_array().map(Vec::len), Some(1));
    // A shared page's widget placed again on a page of this computer's own stays the group's:
    // its data goes and comes as the widget's own page says (docs/profiles.md §6.3).
    let again = "pages:\n  - name: Work\n    widgets:\n      - plugin: glyx.timer\n        id: t\n  - name: Den\n    sync: false\n    widgets:\n      - use: t\n";
    assert!(board_parts_of(again, false).unwrap().own_widgets.is_empty());
}

/// The drawer previews its options as it opens: unchanged ones are no draft, so the widget's
/// writes keep reaching the store; a draft ends when the drawer closes (`null`).
#[test]
fn unchanged_preview_is_no_draft() {
    let mut drafts = HashSet::new();
    assert!(!differs(&Value::Null, &json!({})));
    assert!(!differs(&json!({ "url": "a" }), &json!({ "url": "a" })));
    assert!(differs(&json!({ "url": "a" }), &json!({ "url": "b" })));
    // Opened, then saved or closed: never a draft.
    assert!(!track_draft(&mut drafts, "w1", differs(&Value::Null, &json!({})), true));
    assert!(!track_draft(&mut drafts, "w1", false, true));
    assert!(drafts.is_empty());
    // A draft feed, then one with an error: still the draft that runs.
    track_draft(&mut drafts, "w1", true, true);
    track_draft(&mut drafts, "w1", true, false);
    assert!(drafts.contains("w1"));
    // Back to the saved options, or closed: the overlay goes.
    assert!(track_draft(&mut drafts, "w1", false, true));
    assert!(drafts.is_empty());
    // A draft that never applied is not one.
    track_draft(&mut drafts, "w2", true, false);
    assert!(drafts.is_empty());
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("glyx-settings-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn patches() {
    let mut v = json!({ "pages": [{ "name": "A", "widgets": [{ "plugin": "a" }, { "plugin": "b" }] }, { "name": "B", "widgets": [] }] });
    for op in ops(json!([
        { "op": "set", "path": "/pages/0/widgets/0/config/limit", "value": 5 },
        { "op": "insert", "path": "/pages/1/widgets/-", "value": { "plugin": "c" } },
        { "op": "move", "from": "/pages/0/widgets/1", "path": "/pages/1/widgets/0" },
        { "op": "set", "path": "/theme/preset", "value": "light" },
        { "op": "remove", "path": "/pages/0/name" }
    ])) {
        apply(&mut v, &op).unwrap();
    }
    assert_eq!(v["pages"][0]["widgets"], json!([{ "plugin": "a", "config": { "limit": 5 } }]));
    assert_eq!(v["pages"][1]["widgets"], json!([{ "plugin": "b" }, { "plugin": "c" }]));
    assert_eq!(v["theme"], json!({ "preset": "light" }));
    assert!(v["pages"][0].get("name").is_none());

    for bad in ops(json!([
        { "op": "remove", "path": "/nope" },
        { "op": "set", "path": "/pages/9/name", "value": "x" },
        { "op": "insert", "path": "/theme/x", "value": 1 },
        { "op": "set", "path": "pages", "value": 1 }
    ])) {
        assert!(apply(&mut v, &bad).is_err(), "{bad:?}");
    }
}

#[test]
fn a_removed_widget_takes_its_pills() {
    let dir = temp_dir("lost-labels");
    let path = dir.join("glyx.yml");
    let backup = dir.join("backup");
    let text = "label:\n  tray: system-1#ram\n  pills:\n  - glyx.claude-usage\n  - { source: chatgpt-usage-1, detail: full }\n  - nowhere-1\npages:\n- name: Home\n  widgets:\n  - plugin: glyx.system\n  - plugin: glyx.claude-usage\n  - plugin: glyx.chatgpt-usage\n    id: chatgpt-usage-1\n";
    std::fs::write(&path, text).unwrap();
    // The ChatGPT one goes: its pill with it, kept for Undo; the others, and one that showed
    // nothing before, stay.
    let set = ops(json!([{ "op": "remove", "path": "/pages/0/widgets/2" }]));
    let (_, lost) = write_patched(&path, Backup::to(&backup), &rev(text), &set, true, &|_| false).unwrap();
    assert_eq!(lost, vec![LostLabel { id: "chatgpt-usage-1".into(), slot: Some(1), entry: json!({ "source": "chatgpt-usage-1", "detail": "full" }) }]);
    let cfg = config::from_value(&parse_value(&std::fs::read_to_string(&path).unwrap(), false).unwrap()).unwrap();
    assert_eq!(cfg.label.pills.iter().map(|p| p.source()).collect::<Vec<_>>(), ["glyx.claude-usage", "nowhere-1"]);
    assert_eq!(cfg.label.tray.as_deref(), Some("system-1#ram"));
    // Undo: back where it was, once.
    let kept = [json!({ "slot": 1, "entry": { "source": "chatgpt-usage-1", "detail": "full" } })];
    let back = labels_back(&cfg.label, &kept, "chatgpt-usage-1", "chatgpt-usage-1");
    let [Patch::Insert { path: at, value, .. }] = back.as_slice() else { panic!("{back:?}") };
    assert_eq!((at.as_str(), value), ("/label/pills/1", &json!({ "source": "chatgpt-usage-1", "detail": "full" })));
    // Under another id, it names that one; the tray only comes back when it shows nothing.
    let kept = [json!({ "slot": null, "entry": "chatgpt-usage-1#codex" }), json!({ "slot": 0, "entry": "chatgpt-usage-1" })];
    let back = labels_back(&cfg.label, &kept, "chatgpt-usage-1", "chatgpt-usage-2");
    let [Patch::Insert { path: at, value, .. }] = back.as_slice() else { panic!("{back:?}") };
    assert_eq!((at.as_str(), value), ("/label/pills/0", &json!("chatgpt-usage-2")));
    // The last widget of a plugin named by its plugin takes that pill too.
    let text = std::fs::read_to_string(&path).unwrap();
    let (_, lost) = write_patched(&path, Backup::to(&backup), &rev(&text), &ops(json!([{ "op": "remove", "path": "/pages/0/widgets/1" }])), true, &|_| false).unwrap();
    assert_eq!(lost.iter().map(|l| (l.id.as_str(), l.slot)).collect::<Vec<_>>(), [("claude-usage-1", Some(0))]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// The smart pill loses only the source whose widget went, and Undo puts it back in its place.
#[test]
fn a_removed_widget_leaves_the_smart_pill() {
    let dir = temp_dir("lost-smart");
    let path = dir.join("glyx.yml");
    let text = "label:\n  pills:\n  - { source: '@smart', from: [timer-1, media-1, system-1#cpu] }\npages:\n- name: Home\n  widgets:\n  - plugin: glyx.system\n  - plugin: glyx.media\n    id: media-1\n  - plugin: glyx.timer\n";
    std::fs::write(&path, text).unwrap();
    let set = ops(json!([{ "op": "remove", "path": "/pages/0/widgets/1" }]));
    let (_, lost) = write_patched(&path, Backup::to(&dir.join("backup")), &rev(text), &set, true, &|_| false).unwrap();
    let entry = json!({ "source": "@smart", "from": ["media-1"], "at": 1 });
    assert_eq!(lost, vec![LostLabel { id: "media-1".into(), slot: Some(0), entry: entry.clone() }]);
    let cfg = config::from_value(&parse_value(&std::fs::read_to_string(&path).unwrap(), false).unwrap()).unwrap();
    assert_eq!(cfg.label.pills[0].sources(), ["timer-1", "system-1#cpu"]);
    let back = labels_back(&cfg.label, &[json!({ "slot": 0, "entry": entry })], "media-1", "media-2");
    let [Patch::Set { path: at, value }] = back.as_slice() else { panic!("{back:?}") };
    assert_eq!((at.as_str(), value), ("/label/pills/0/from", &json!(["timer-1", "media-2", "system-1#cpu"])));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A file still naming glyx.ai-usage is saved migrated, so its widgets and pills get the same names.
#[test]
fn retired_plugins_are_written_with_their_pills() {
    let dir = temp_dir("retired-labels");
    let path = dir.join("glyx.yml");
    let text = "label:\n  pills:\n  - ai-usage-1#codex\npages:\n- name: Home\n  widgets:\n  - plugin: glyx.ai-usage\n    id: ai-usage-1\n";
    std::fs::write(&path, text).unwrap();
    let set = ops(json!([{ "op": "set", "path": "/theme/preset", "value": "light" }]));
    write_patched(&path, Backup::to(&dir.join("backup")), &rev(text), &set, true, &|_| false).unwrap();
    let cfg = config::from_value(&parse_value(&std::fs::read_to_string(&path).unwrap(), false).unwrap()).unwrap();
    let ids: Vec<_> = cfg.pages[0].widgets.iter().map(|w| (w.plugin.as_str(), w.id.as_deref())).collect();
    assert_eq!(ids, [("glyx.claude-usage", Some("ai-usage-1")), ("glyx.chatgpt-usage", Some("ai-usage-1-chatgpt"))]);
    assert_eq!(cfg.label.pills.iter().map(|p| p.source()).collect::<Vec<_>>(), ["ai-usage-1-chatgpt"]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Migrated as written, not as it runs: values this Glyx does not know stay in the file.
#[test]
fn retired_plugins_migrate_without_losing_unknown_values() {
    let dir = temp_dir("retired-unknown");
    let path = dir.join("glyx.yml");
    let text = "theme:
  skin: later-skin
moments:
- name: Late
  at: '21:00'
  theme:
    preset: later
- name: Odd
  at: '25:00'
pages:
- name: Home
  widgets:
  - plugin: glyx.ai-usage
    id: ai-usage-1
";
    std::fs::write(&path, text).unwrap();
    let set = ops(json!([{ "op": "set", "path": "/theme/preset", "value": "light" }]));
    write_patched(&path, Backup::to(&dir.join("backup")), &rev(text), &set, true, &|_| false).unwrap();
    let back = parse_value(&std::fs::read_to_string(&path).unwrap(), false).unwrap();
    assert_eq!(back["theme"]["skin"], json!("later-skin"));
    assert_eq!(back["moments"][0]["theme"]["preset"], json!("later"));
    assert_eq!(back["moments"][1]["at"], json!("25:00"));
    assert_eq!(back["pages"][0]["widgets"][0]["plugin"], json!("glyx.claude-usage"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn comments() {
    assert!(has_user_comments("theme:\n  preset: dark   # dark | light\n"));
    assert!(has_user_comments("# my notes\ntheme: {}\n"));
    // An apostrophe in a text with no quotes opens nothing: the comment after it is one.
    assert!(has_user_comments("pages:\n  - title: Don't forget   # mine\n"));
    assert!(has_user_comments("a: it's five o'clock # mine\n"));
    assert!(has_user_comments("a: ['x', \"y # no\"] # mine\n"));
    assert!(has_user_comments("a: 'it''s # no' # mine\n"));
    assert!(has_user_comments("a: \"say \\\"hi\\\" # no\" # mine\n"));
    assert!(!has_user_comments("a: 'it''s # no'\nb: \"say \\\"hi\\\" # no\"\nc: [ 'x # no', \"y # no\" ]\n- 'z # no'\n"));
    assert!(!has_user_comments("theme:\n  accent: \"#7aa2f7\"\nfeeds: [https://x.org/#top]\n"));
    let written = config::to_yaml(&json!({ "theme": { "preset": "dark" } })).unwrap();
    assert!(!has_user_comments(&written));
}

#[test]
fn merge_row_never_loses_a_row() {
    use crate::svc::storage::Write;
    let dir = temp_dir("merge-row");
    let storage = Storage::new(dir.join("data-root"));
    let p = "acme.notes";
    let decls = crate::plugins::decls_from_raw(p, &json!({
        "note": { "scope": "plugin", "kind": "user", "key": "note:*" },
        "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*" }
    }));
    let (note, items) = (&decls[0], &decls[1]);
    storage.state_write(p, None, "note:A", note, Write::Set(json!("first")), 1).unwrap();
    storage.state_write(p, None, "note:B", note, Write::Set(json!("second")), 1).unwrap();
    // Two values that differ: only one could stay, so nothing is merged or deleted.
    assert_eq!(merge_row(&storage, p, &decls, "note:A", "note:B").unwrap_err().code, "CONFLICT");
    assert_eq!((storage.get(p, "note:A"), storage.get(p, "note:B")), (json!("first"), json!("second")));
    // Under a new name a value moves.
    merge_row(&storage, p, &decls, "note:A", "note:C").unwrap();
    assert_eq!((storage.get(p, "note:A"), storage.get(p, "note:C")), (Value::Null, json!("first")));
    // A list merges by item, and the row goes.
    storage.state_write(p, None, "todo:Work", items, Write::Set(json!([{ "id": "a" }])), 1).unwrap();
    storage.state_write(p, None, "todo:Home", items, Write::Set(json!([{ "id": "b" }])), 1).unwrap();
    let changed = merge_row(&storage, p, &decls, "todo:Work", "todo:Home").unwrap();
    assert_eq!(changed.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), ["todo:Work", "todo:Home"]);
    assert_eq!((storage.get(p, "todo:Work"), storage.get(p, "todo:Home")), (Value::Null, json!([{ "id": "b" }, { "id": "a" }])));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn backup_snapshots_hidden() {
    let dir = temp_dir("snapshots");
    let path = dir.join("glyx.yml");
    std::fs::write(&path, "pages: []\n").unwrap();
    let backup = dir.join("backup");
    let storage = Storage::new(dir.join("data-root"));
    let items: Vec<Decl> = crate::plugins::decls_from_raw("glyx.todo", &json!({ "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*" } }));
    storage.declare([("glyx.todo".to_string(), items.clone())].into());
    storage.state_write("glyx.todo", None, "todo:Home", &items[0], crate::svc::storage::Write::Set(json!([{ "id": "a" }])), 1).unwrap();
    // A save from Settings backs up the config and, as it changed, the user's data beside it.
    let set = ops(json!([{ "op": "set", "path": "/theme/preset", "value": "light" }]));
    apply_to_file(&path, Backup::with_data(&backup, Some(&storage)), &rev("pages: []\n"), &set, true).unwrap();
    let yml: Vec<String> = std::fs::read_dir(&backup).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("glyx-")).collect();
    let snap = crate::backup::stamp_of(&yml[0]).unwrap();
    // Named for this computer too (`<stamp>.<computer>.json`): the config folder may be shared.
    let taken = || std::fs::read_dir(backup.join("data")).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with(&format!("{snap}.")));
    assert!(taken());
    // Nowhere a config backup is listed, counted or cleaned up.
    assert!(backup_files(&path, &backup).iter().all(|(n, _)| !n.contains("data")));
    for i in 0..12 {
        std::fs::write(backup.join(format!("glyx-20200101-0000{i:02}.yml")), "pages: []\n").unwrap();
    }
    prune_backups(&backup, None);
    assert_eq!(std::fs::read_dir(&backup).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("glyx-")).count(), KEEP_BACKUPS);
    assert!(taken(), "its config backup is kept, so it is");
    assert!(old_backups(&backup).0.iter().all(|p| p.parent() == Some(backup.as_path())));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A widget's own edits of glyx.yml in a row (Bookmarks taking links in) add one config backup,
/// not one each, and the data snapshots still pair with the backups and glyx.yml.bak (§6.2).
#[test]
fn quick_edits_share_a_backup() {
    let dir = temp_dir("coalesce");
    let path = dir.join("glyx.yml");
    std::fs::write(&path, "pages: []
").unwrap();
    let backup = dir.join("backup");
    let storage = Storage::new(dir.join("data-root"));
    let items: Vec<Decl> = crate::plugins::decls_from_raw("glyx.todo", &json!({ "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*" } }));
    storage.declare([("glyx.todo".to_string(), items.clone())].into());
    let write = |v: Value| storage.state_write("glyx.todo", None, "todo:Home", &items[0], crate::svc::storage::Write::Set(v), 1).unwrap();
    let ymls = || {
        let mut v: Vec<String> = std::fs::read_dir(&backup).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("glyx-")).collect();
        v.sort();
        v
    };
    let snaps = || std::fs::read_dir(backup.join("data")).map(|rd| rd.flatten().count()).unwrap_or(0);
    // Older backups the burst must not push out.
    std::fs::create_dir_all(&backup).unwrap();
    for i in 0..9 {
        let f = backup.join(format!("glyx-20200101-0000{i:02}.yml"));
        std::fs::write(&f, "pages: []
").unwrap();
        let hour_ago = SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&f).unwrap().set_modified(hour_ago).unwrap();
    }
    write(json!([{ "id": "a" }]));
    let mut text = "pages: []
".to_string();
    for (i, title) in ["0.5", "0.6", "0.7", "0.8"].iter().enumerate() {
        let set = ops(json!([{ "op": "set", "path": "/window/opacity", "value": title.parse::<f64>().unwrap() }]));
        apply_to_file(&path, Backup { coalesce: true, ..Backup::with_data(&backup, Some(&storage)) }, &rev(&text), &set, true).unwrap();
        text = std::fs::read_to_string(&path).unwrap();
        if i == 1 {
            // The data changed in the middle of the burst.
            write(json!([{ "id": "a" }, { "id": "b" }]));
        }
    }
    // One new backup, with the text from before the first of them; .bak before the last.
    let list = ymls();
    assert_eq!(list.len(), 10);
    assert!(list[..9].iter().all(|n| n.starts_with("glyx-2020")));
    assert_eq!(std::fs::read_to_string(backup.join(&list[9])).unwrap(), "pages: []
");
    assert!(std::fs::read_to_string(dir.join("glyx.yml.bak")).unwrap().contains("0.7"));
    // The first edit's snapshot pairs with the new backup, the one after the data changed
    // with glyx.yml.bak, and pruning keeps both.
    assert_eq!(snaps(), 2);
    let first = crate::backup::restorable(&backup, storage.root(), &format!("backup/{}", list[9])).unwrap().0;
    let last = crate::backup::restorable(&backup, storage.root(), "glyx.yml.bak").unwrap().0;
    assert_ne!(first, last);
    assert_eq!(crate::backup::load(&backup, &first).unwrap()["glyx.todo"]["entries"].to_string().matches("\"id\"").count(), 1);
    assert_eq!(crate::backup::load(&backup, &last).unwrap()["glyx.todo"]["entries"].to_string().matches("\"id\"").count(), 2);
    prune_backups(&backup, Some(storage.root()));
    assert_eq!(snaps(), 2);
    // A save from Settings is not coalesced.
    let set = ops(json!([{ "op": "set", "path": "/window/opacity", "value": 0.9 }]));
    apply_to_file(&path, Backup::with_data(&backup, Some(&storage)), &rev(&text), &set, true).unwrap();
    assert_eq!(ymls().len(), 10);
    assert!(ymls().iter().filter(|n| n.starts_with("glyx-2020")).count() == 8, "the oldest went");
    // And the text it left is kept by the first quick edit after it: the second one writes over
    // glyx.yml.bak, and that text was then in no backup.
    let saved = std::fs::read_to_string(&path).unwrap();
    assert!(saved.contains("0.9"));
    text = saved.clone();
    for v in [0.3, 0.4] {
        let set = ops(json!([{ "op": "set", "path": "/window/opacity", "value": v }]));
        apply_to_file(&path, Backup { coalesce: true, ..Backup::with_data(&backup, Some(&storage)) }, &rev(&text), &set, true).unwrap();
        text = std::fs::read_to_string(&path).unwrap();
    }
    let kept = ymls().iter().filter(|n| std::fs::read_to_string(backup.join(n)).unwrap() == saved).count();
    assert_eq!(kept, 1, "the Settings save's text is in one backup, and the two edits after it added no more");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn restore_pins_ids() {
    // Widgets without an id get the one they had written down; ids written stay.
    let text = "pages:\n- name: A\n  widgets:\n  - plugin: glyx.rss\n  - plugin: glyx.rss\n    id: news\n  - plugin: glyx.rss\n";
    let pinned: Value = yaml_serde::from_str(&pin_ids(text, false)).unwrap();
    let ids: Vec<&Value> = pinned["pages"][0]["widgets"].as_array().unwrap().iter().map(|w| &w["id"]).collect();
    assert_eq!(ids, [&json!("rss-1"), &json!("news"), &json!("rss-2")]);
    // A file with comments of its own goes back word for word; so does one with every id written.
    let commented = format!("# mine\n{text}");
    assert_eq!(pin_ids(&commented, false), commented);
    // One placed again (`use`) gets none: it goes by the id of the one it shows, and with one
    // the file would not be valid (two computers' dashboards met, docs/profiles.md §6.5).
    let again = "pages:\n- name: A\n  widgets:\n  - plugin: glyx.rss\n- name: B\n  widgets:\n  - use: rss-1\n";
    let pinned = pin_ids(again, false);
    assert!(config::parse(&pinned).is_ok(), "{pinned}");
    let v: Value = yaml_serde::from_str(&pinned).unwrap();
    assert_eq!((v["pages"][0]["widgets"][0]["id"].clone(), v["pages"][1]["widgets"][0].get("id")), (json!("rss-1"), None));
    let all = "pages:\n- name: A\n  widgets:\n  - plugin: glyx.rss\n    id: news\n";
    assert_eq!(pin_ids(all, false), all);
    // Numbered as the dashboard numbers it: a widget of a retired plugin, which runs as two,
    // keeps no id, so the two keep the ones they had; a widget after it numbers as before.
    let old = "pages:\n- name: A\n  widgets:\n  - plugin: glyx.ai-usage\n  - plugin: glyx.claude-usage\n";
    let pinned = pin_ids(old, false);
    let v: Value = yaml_serde::from_str(&pinned).unwrap();
    assert!(v["pages"][0]["widgets"][0].get("id").is_none());
    assert_eq!(v["pages"][0]["widgets"][1]["id"], "claude-usage-2");
    let cfg = config::parse(&pinned).unwrap();
    let ids = assign_ids(&cfg);
    let runs: Vec<&str> = widgets_with_ids(&cfg, &ids).map(|(_, id)| id.as_str()).collect();
    assert_eq!(runs, ["claude-usage-1", "chatgpt-usage-1", "claude-usage-2"], "as before the restore");
}

#[test]
fn replace_checks_rev() {
    let dir = temp_dir("replace");
    let path = dir.join("glyx.yml");
    std::fs::write(&path, "pages: []\n").unwrap();
    let backup = dir.join("backup");
    assert_eq!(replace_file(&path, Backup::to(&backup), "stale", "theme: { preset: light }\n").unwrap_err().code, "CONFLICT");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "pages: []\n");
    replace_file(&path, Backup::to(&backup), &rev("pages: []\n"), "theme: { preset: light }\n").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "theme: { preset: light }\n");
    assert_eq!(std::fs::read_to_string(dir.join("glyx.yml.bak")).unwrap(), "pages: []\n");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_config_that_cannot_be_read_is_not_backed_up_empty() {
    let dir = temp_dir("unreadable");
    // There, but not readable as a file (as one another program holds).
    let path = dir.join("glyx.yml");
    std::fs::create_dir_all(&path).unwrap();
    let backup = dir.join("backup");
    assert!(read_config(&path).is_err());
    assert!(replace_file(&path, Backup::to(&backup), &rev(""), "pages: []\n").is_err());
    assert!(!dir.join("glyx.yml.bak").exists() && !backup.exists());
    // Only a file that is not there counts as empty.
    assert_eq!(read_config(&dir.join("other.yml")).unwrap(), "");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn apply_writes_with_backup_and_checks_rev() {
    let dir = temp_dir("apply");
    let path = dir.join("glyx.yml");
    let original = "theme:\n  preset: dark # comment\npages: []\n";
    std::fs::write(&path, original).unwrap();
    let backup = dir.join("backup");
    let set = ops(json!([{ "op": "set", "path": "/theme/preset", "value": "light" }]));

    let r = apply_to_file(&path, Backup::to(&backup), "stale", &set, true).unwrap_err();
    assert_eq!(r.code, "CONFLICT");
    let r = apply_to_file(&path, Backup::to(&backup), &rev(original), &set, false).unwrap_err();
    assert_eq!(r.code, "COMMENTS_WOULD_BE_LOST");
    let bad = ops(json!([{ "op": "set", "path": "/theme/preset", "value": "blue" }]));
    assert_eq!(apply_to_file(&path, Backup::to(&backup), &rev(original), &bad, true).unwrap_err().code, "INVALID");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), original, "failed writes leave the file alone");

    let new_rev = apply_to_file(&path, Backup::to(&backup), &rev(original), &set, true).unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    assert_eq!(new_rev, rev(&written));
    assert!(config::parse(&written).unwrap().theme.preset == "light");
    assert_eq!(std::fs::read_to_string(dir.join("glyx.yml.bak")).unwrap(), original);
    assert_eq!(std::fs::read_dir(&backup).unwrap().count(), 1);
    assert!(!dir.join("glyx.yml.tmp").exists());
    // Unknown top-level keys survive, since the file is patched as data, not as the Config struct.
    std::fs::write(&path, "custom: 1\npages: []\n").unwrap();
    apply_to_file(&path, Backup::to(&backup), &rev("custom: 1\npages: []\n"), &set, true).unwrap();
    assert!(std::fs::read_to_string(&path).unwrap().contains("custom: 1"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// Diagnostics' repairs: a file that does not read loses only the part `repair::broken_part`
/// names, keeping a value of a later Glyx it also has; a warning's `warning_paths` entry taken out
/// puts the default in its place.
#[test]
fn repairs_take_out_only_the_broken_part() {
    let dir = temp_dir("repair");
    let path = dir.join("glyx.yml");
    let broken = "theme:\n  skin: later-skin\npages:\n  - name: A\n    widgets:\n      - { plugin: glyx.clock, id: c }\n      - { plugin: glyx.notes, id: c }\n";
    std::fs::write(&path, broken).unwrap();
    let mut value = parse_value(broken, false).unwrap();
    config::columns_to_grid(&mut value);
    let segs = repair::broken_part(&value).unwrap();
    assert_eq!(segs, ["pages", "0", "widgets", "1", "id"]);
    let remove = ops(json!([{ "op": "remove", "path": "/pages/0/widgets/1/id" }]));
    apply_to_file(&path, Backup::to(&dir.join("backup")), &rev(broken), &remove, true).unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    let cfg = config::parse(&written).unwrap();
    assert_eq!(cfg.pages[0].widgets[1].id, None);
    assert!(written.contains("later-skin"), "the later Glyx's skin stays in the file");
    // Use default: the warning's path, taken out.
    assert_eq!(cfg.warning_paths, ["/theme/skin"]);
    let default = ops(json!([{ "op": "remove", "path": "/theme/skin" }]));
    apply_to_file(&path, Backup::to(&dir.join("backup")), &rev(&written), &default, true).unwrap();
    assert!(config::parse(&std::fs::read_to_string(&path).unwrap()).unwrap().warnings.is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

/// Ids in the file after `ops`, `None` for a widget that still has none.
fn ids_after(original: Value, ops_json: Value) -> Vec<Option<String>> {
    let dir = temp_dir(&format!("ids-{:x}", {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        ops_json.to_string().hash(&mut h);
        h.finish()
    }));
    let path = dir.join("glyx.json");
    let text = serde_json::to_string(&original).unwrap();
    std::fs::write(&path, &text).unwrap();
    apply_to_file(&path, Backup::to(&dir.join("backup")), &rev(&text), &ops(ops_json), true).unwrap();
    let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(!written.to_string().contains(AUTO_MARK));
    widgets(&written).map(|w| file_id(w).map(str::to_string)).collect()
}

#[test]
fn remove_does_not_renumber() {
    let two = json!({ "pages": [{ "name": "A", "widgets": [{ "plugin": "glyx.rss" }, { "plugin": "glyx.clock" }, { "plugin": "glyx.rss" }] }] });
    // The second RSS widget stays rss-2; the clock, whose id does not change, gets none written.
    assert_eq!(ids_after(two.clone(), json!([{ "op": "remove", "path": "/pages/0/widgets/0" }])), [None, Some("rss-2".into())]);
    // A new widget in front: the others keep theirs, the new one is numbered after them.
    let front = json!([{ "op": "insert", "path": "/pages/0/widgets/0", "value": { "plugin": "glyx.rss" } }]);
    assert_eq!(ids_after(two.clone(), front), [None, Some("rss-1".into()), None, Some("rss-2".into())]);
    // A page removed: widgets on later pages keep their ids.
    let pages = json!({ "pages": [
        { "name": "A", "widgets": [{ "plugin": "glyx.rss" }] },
        { "name": "B", "widgets": [{ "plugin": "glyx.rss" }, { "plugin": "glyx.rss", "id": "news" }] },
    ] });
    assert_eq!(ids_after(pages, json!([{ "op": "remove", "path": "/pages/0" }])), [Some("rss-2".into()), Some("news".into())]);
    // Moving a widget after another one swaps nothing.
    let moved = json!([{ "op": "move", "from": "/pages/0/widgets/0", "path": "/pages/0/widgets/2" }]);
    assert_eq!(ids_after(two.clone(), moved), [None, Some("rss-2".into()), Some("rss-1".into())]);
    // An edit that renumbers nothing writes no id.
    let edit = json!([{ "op": "set", "path": "/pages/0/widgets/0/title", "value": "News" }]);
    assert_eq!(ids_after(two, edit), [None, None, None]);
    // An id glyx.yml may not hold (over 40 characters) is not written, so the save still goes through.
    let long = "dev.someone.kubernetes-cluster-health-overview-panel";
    let odd = json!({ "pages": [{ "name": "A", "widgets": [{ "plugin": long }, { "plugin": long }] }] });
    assert_eq!(ids_after(odd, json!([{ "op": "remove", "path": "/pages/0/widgets/0" }])), [None]);
}

#[test]
fn trash_ids_not_reused() {
    // A new widget skips the ids on the dashboard and those in the trash.
    let taken: HashSet<String> = ["rss-1", "rss-2", "clock-1"].map(String::from).into();
    assert_eq!(fresh_id("glyx.rss", &taken), "rss-3");
    assert_eq!(fresh_id("glyx.todo", &taken), "todo-1");
    // A template's widgets without an id get one of their own, and say which they replace.
    let mut template = json!({ "pages": [{ "name": "A", "widgets": [{ "plugin": "glyx.rss" }, { "plugin": "glyx.rss", "id": "rss-4" }, { "plugin": "glyx.rss" }] }] });
    let pinned = pin_new_ids(&mut template, taken.clone());
    assert_eq!(pinned, [("rss-1".to_string(), "rss-3".to_string()), ("rss-2".to_string(), "rss-5".to_string())]);
    let ids: Vec<&Value> = template["pages"][0]["widgets"].as_array().unwrap().iter().map(|w| &w["id"]).collect();
    assert_eq!(ids, [&json!("rss-3"), &json!("rss-4"), &json!("rss-5")]);
    // Putting a widget back under an id that is taken again: ID_TAKEN; else where it was.
    let placed = |id: &str| Placed { plugin: "glyx.rss".into(), id: id.into(), widget: json!({}), page: 0 };
    let widget = json!({ "plugin": "glyx.rss", "id": "rss-1" });
    let code = restore_patch(&[placed("rss-1")], &[1], &widget, Some(0), Some(0)).unwrap_err().code;
    assert_eq!(code, "ID_TAKEN");
    let path = |p: Patch| match p {
        Patch::Insert { path, .. } | Patch::Set { path, .. } => path,
        _ => String::new(),
    };
    assert_eq!(path(restore_patch(&[placed("rss-2")], &[1, 3], &widget, Some(1), Some(2)).unwrap()), "/pages/1/widgets/2");
    // A page that is gone: the last one; an index past the end: the end; an empty page: its list.
    assert_eq!(path(restore_patch(&[], &[2], &widget, Some(4), Some(9)).unwrap()), "/pages/0/widgets/2");
    assert_eq!(path(restore_patch(&[], &[0], &widget, None, None).unwrap()), "/pages/0/widgets");
    assert!(restore_patch(&[], &[], &widget, None, None).is_err());
}

#[test]
fn undo_a_remove_while_read_only() {
    let dir = temp_dir("undo-read-only");
    let storage = Storage::new(dir.join("data-root"));
    let p = "glyx.rss";
    storage.set(p, "@w/rss-1/seen", json!(1)).unwrap();
    storage.set(p, "@w/rss-2/seen", json!(2)).unwrap();
    storage.trash_widget(p, "rss-2", &json!({ "plugin": p }), 0).unwrap();
    storage.set_read_only(Some("D:\\Glyx is not available.".into()));
    // Removed while read-only: its data could not go to the trash and stays where it was...
    let placed = |id: &str| Placed { plugin: p.into(), id: id.into(), widget: json!({ "plugin": p }), page: 0 };
    trash_removed(&storage, &[placed("rss-1")], &[]);
    assert_eq!(storage.get(p, "@w/rss-1/seen"), json!(1));
    // ...so Undo puts back its object, with nothing to bring from the trash.
    assert_eq!(restorable(&storage, p, "rss-1", "rss-1").unwrap(), None);
    // Under another id its data would have to follow it; what is in the trash cannot come back yet.
    assert_eq!(restorable(&storage, p, "rss-1", "rss-3").unwrap_err().code, "READ_ONLY");
    assert_eq!(restorable(&storage, p, "rss-2", "rss-2").unwrap_err().code, "READ_ONLY");
    storage.set_read_only(None);
    assert_eq!(restorable(&storage, p, "rss-2", "rss-2").unwrap().map(|t| t.id), Some("rss-2".into()));
    let _ = std::fs::remove_dir_all(&dir);
}

fn entry_of(item: &Value, key: &str) -> Value {
    item["entries"].as_array().unwrap().iter().find(|e| e["storageKey"] == key).cloned().unwrap()
}

#[test]
fn storage_info_rows() {
    let manifest: crate::plugins::Manifest = serde_json::from_value(json!({
        "id": "glyx.todo", "name": "To-do", "version": "1", "apiVersion": 2, "permissions": { "storage": true },
        "state": {
            "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*", "label": "Tasks", "count": "{n} tasks" },
            "seen": { "scope": "plugin", "kind": "state", "shape": "map" },
            "page": { "scope": "widget", "kind": "state" }
        }
    }))
    .unwrap();
    let decls = manifest.states().0;
    let data: Map<String, Value> = serde_json::from_value(json!({
        "todo:Work": [{ "id": "1" }, { "id": "2" }],
        "@at/todo:Work": { "1": 5, "2": 4 },
        "todo:Old": [{ "id": "3" }],
        "seen": { "a": 1 },
        "@w/todo-1/page": 2,
        "@w/todo-9/page": 1,
        "legacy": true,
        "@import/todo:New": { "v": 1, "value": [{ "id": "4" }], "at": {}, "take": false },
        "@meta": { "seen": { "todo:Work": { "todo-1": 1 }, "todo:Old": { "todo-7": 1 } } }
    }))
    .unwrap();
    let cache: Map<String, Value> = serde_json::from_value(json!({ "@cache/todo-1/view": { "value": 1, "at": 1 }, "shared": 1 })).unwrap();
    let widgets = vec![json!({ "id": "todo-1", "title": "Work", "page": "Home" })];
    let item = plugin_item("glyx.todo", "To-do", Some(&manifest), &decls, &data, &cache, widgets);
    assert_eq!((&item["id"], &item["kind"], &item["used"]), (&json!("plugin:glyx.todo"), &json!("widget"), &json!(true)));
    let entry = |k: &str| item["entries"].as_array().unwrap().iter().find(|e| e["storageKey"] == k).cloned().unwrap();
    let work = entry("todo:Work");
    assert_eq!((&work["name"], &work["kind"], &work["n"], &work["used"], &work["pattern"]), (&json!("items"), &json!("user"), &json!(2), &json!("yes"), &json!("todo:*")));
    // Its item times count in its size.
    assert!(work["size"].as_u64().unwrap() > json_len(data.get("todo:Work")) as u64 + 20);
    // "Old" was said only by a widget no longer on the dashboard, and todo-1 has said its own: not used.
    assert_eq!(entry("todo:Old")["used"], "no");
    assert_eq!((&entry("seen")["kind"], &entry("seen")["n"]), (&json!("state"), &json!(1)));
    assert_eq!((&entry("@w/todo-9/page")["widget"], &entry("@w/todo-9/page")["used"]), (&json!("todo-9"), &json!("no")));
    assert_eq!(entry("legacy")["kind"], "other");
    // What an import left waiting is listed apart, so it can be dropped on its own.
    assert!(!item["entries"].as_array().unwrap().iter().any(|e| e["storageKey"].as_str().is_some_and(|k| k.contains("New"))));
    assert_eq!((&item["held"][0]["storageKey"], &item["held"][0]["name"]), (&json!("todo:New"), &json!("items")));
    let caches: Vec<&Value> = item["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "cache").collect();
    assert_eq!(caches.iter().map(|e| e["widget"].clone()).collect::<Vec<_>>(), [json!("todo-1"), Value::Null]);
    let by = &item["byKind"];
    assert!(by["user"].as_u64().unwrap() > 0 && by["state"].as_u64().unwrap() > 0 && by["cache"].as_u64().unwrap() > 0 && by["other"].as_u64().unwrap() > 0);
    // A widget on the dashboard that never said which list it shows: unknown.
    let widgets = vec![json!({ "id": "todo-1" }), json!({ "id": "todo-2" })];
    let item = plugin_item("glyx.todo", "To-do", Some(&manifest), &decls, &data, &cache, widgets);
    let old = item["entries"].as_array().unwrap().iter().find(|e| e["storageKey"] == "todo:Old").cloned().unwrap();
    assert_eq!(old["used"], "unknown");
    // A mini app's screen shows keys it never says (Notes' every note): none of them is "no",
    // with its cards on the dashboard or none, so Settings offers no Merge for them.
    let mut app = manifest.clone();
    app.contributes = Some(crate::plugins::Contributes { apps: vec![json!({ "id": "todo", "widget": {}, "screen": { "entry": "index.html", "surfaces": ["page"] } })], ..Default::default() });
    let widgets = vec![json!({ "id": "todo-1" })];
    let item = plugin_item("glyx.todo", "To-do", Some(&app), &decls, &data, &cache, widgets);
    assert_eq!(entry_of(&item, "todo:Old")["used"], "unknown");
    assert_eq!(entry_of(&item, "todo:Work")["used"], "yes");
    let item = plugin_item("glyx.todo", "To-do", Some(&app), &decls, &data, &cache, vec![]);
    assert_eq!((&entry_of(&item, "todo:Old")["used"], &entry_of(&item, "seen")["used"]), (&json!("unknown"), &json!("unknown")));
    let item = plugin_item("glyx.todo", "To-do", Some(&manifest), &decls, &data, &cache, vec![]);
    assert_eq!(entry_of(&item, "todo:Old")["used"], "no");
    // What the app keeps opened with no card (`@app:`) is in use while the app is installed, and
    // listed as that instance; a plain widget's plugin has no such instance.
    let mut own = data.clone();
    own.insert("@w/@app:glyx.todo/page".into(), json!(3));
    let own_cache: Map<String, Value> = serde_json::from_value(json!({ "@cache/@app:glyx.todo/v": { "value": 1, "at": 1 } })).unwrap();
    let item = plugin_item("glyx.todo", "To-do", Some(&app), &decls, &own, &own_cache, vec![]);
    assert_eq!(item["app"]["id"], "@app:glyx.todo");
    assert_eq!(entry_of(&item, "@w/@app:glyx.todo/page")["used"], "yes");
    let cached = |item: &Value| item["entries"].as_array().unwrap().iter().find(|e| e["kind"] == "cache" && e["widget"] == "@app:glyx.todo").cloned().unwrap();
    assert_eq!(cached(&item)["used"], "yes");
    let item = plugin_item("glyx.todo", "To-do", Some(&manifest), &decls, &own, &own_cache, vec![]);
    assert_eq!((&item["app"], &entry_of(&item, "@w/@app:glyx.todo/page")["used"], &cached(&item)["used"]), (&Value::Null, &json!("no"), &json!("no")));
    assert!(reset_target_ok("glyx.todo", "todo-1") && reset_target_ok("glyx.todo", "@app:glyx.todo"));
    assert!(!reset_target_ok("glyx.todo", "@app:glyx.notes") && !reset_target_ok("glyx.todo", "@svc:glyx.todo") && !reset_target_ok("glyx.todo", "../x"));
    // A plugin no longer installed is named from the declarations its data kept.
    let kept: Map<String, Value> = serde_json::from_value(json!({ "@meta": { "decl": { "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*" } } } })).unwrap();
    assert_eq!(decls_of("glyx.todo", None, &kept).iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["items"]);
}

#[test]
fn lists_backups() {
    let dir = temp_dir("list");
    let path = dir.join("glyx.yml");
    std::fs::write(&path, "pages: []").unwrap();
    std::fs::write(dir.join("glyx.yml.bak"), "pages: []").unwrap();
    std::fs::create_dir_all(dir.join("backup")).unwrap();
    for f in ["glyx-20261028-120000.yml", "glyx.yml.before-grid", "claude-settings.backup.json"] {
        std::fs::write(dir.join("backup").join(f), "").unwrap();
    }
    let mut names: Vec<String> = backup_files(&path, &dir.join("backup")).into_iter().map(|(n, _)| n).collect();
    names.sort();
    assert_eq!(names, ["backup/glyx-20261028-120000.yml", "backup/glyx.yml.before-grid", "glyx.yml.bak"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn keeps_ten_backups() {
    let dir = temp_dir("prune");
    for i in 0..13 {
        std::fs::write(dir.join(format!("glyx-20261028-1200{i:02}.yml")), "").unwrap();
    }
    std::fs::write(dir.join("claude-settings.backup.json"), "").unwrap();
    prune_backups(&dir, None);
    let mut left: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
    left.sort();
    assert_eq!(left.len(), 11);
    assert_eq!(left[0], "claude-settings.backup.json");
    assert_eq!(left[1], "glyx-20261028-120003.yml");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Backups of one second (`-2`, `-10`) go by their number, not as text; a name without a stamp
/// is never pruned.
#[test]
fn backups_of_one_second_keep_their_order() {
    let mut names: Vec<String> = vec!["glyx-20261028-120000.yml".into()];
    names.extend((2..=12).map(|n| format!("glyx-20261028-120000-{n}.yml")));
    names.push("glyx-mine.yml".into());
    let gone = pruned(names);
    assert_eq!(gone, ["glyx-20261028-120000-2.yml", "glyx-20261028-120000.yml"]);
    let dir = temp_dir("newest");
    for n in ["glyx-20261028-120000.yml", "glyx-20261028-120000-2.yml", "glyx-20261028-120000-10.yml", "glyx-mine.yml"] {
        std::fs::write(dir.join(n), "").unwrap();
    }
    assert_eq!(newest_backup(&dir, SystemTime::now()).unwrap().0, "glyx-20261028-120000-10.yml");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Ten tweaks in an afternoon do not push out yesterday's config: the newest backup of each of
/// the last seven days that has one stays too, and no more than that.
#[test]
fn keeps_one_backup_a_day_for_a_week() {
    let mut names: Vec<String> = (1..=9).map(|d| format!("glyx-202610{d:02}-090000.yml")).collect();
    names.push("glyx-20261009-080000.yml".into());
    names.extend((0..12).map(|i| format!("glyx-20261010-1200{i:02}.yml")));
    let gone = pruned(names.clone());
    let kept: Vec<&String> = names.iter().filter(|n| !gone.contains(n)).collect();
    assert_eq!(kept.len(), KEEP_BACKUPS + KEEP_DAYS - 1, "{kept:?}");
    for d in 4..=9 {
        assert!(kept.contains(&&format!("glyx-202610{d:02}-090000.yml")), "day {d}");
    }
    assert!(gone.contains(&"glyx-20261003-090000.yml".to_string()));
    assert!(gone.contains(&"glyx-20261009-080000.yml".to_string()), "only the newest of a day");
    assert!(gone.contains(&"glyx-20261010-120001.yml".to_string()));
}

/// Settings keeps a value a later Glyx wrote that this one does not know, and refuses to write a
/// new one; a file with comments of the user's is not moved to the free grid behind their back.
#[test]
fn unknown_values_survive_a_save() {
    let dir = temp_dir("unknown");
    let path = dir.join("glyx.yml");
    let text = "theme:\n  preset: dusk\npages:\n- name: A\n  mode: wall\n";
    std::fs::write(&path, text).unwrap();
    let backup = dir.join("backup");
    let insert = ops(json!([{ "op": "insert", "path": "/pages/0", "value": { "name": "B" } }]));
    let new_rev = apply_to_file(&path, Backup::to(&backup), &rev(text), &insert, true).unwrap();
    let written = std::fs::read_to_string(&path).unwrap();
    assert!(written.contains("preset: dusk") && written.contains("mode: wall"), "{written}");
    let bad = ops(json!([{ "op": "set", "path": "/window/mode", "value": "island" }]));
    assert_eq!(apply_to_file(&path, Backup::to(&backup), &new_rev, &bad, true).unwrap_err().code, "INVALID");
    // Columns with a comment: read on the grid, the file left as it is.
    let cols = "# mine\npages:\n- name: A\n  columns:\n  - widgets:\n    - plugin: glyx.clock\n";
    std::fs::write(&path, cols).unwrap();
    assert!(!upgrade_file(&path, &backup).unwrap());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), cols);
    assert_eq!(config::parse(cols).unwrap().pages[0].widgets.len(), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Put back finds the copy's data in place of the folder a later Glyx wrote, which goes aside.
#[test]
fn put_back_takes_the_place_of_a_later_folder() {
    let root = temp_dir("put-back");
    let p = "glyx.todo";
    let data = root.join("data");
    // What a later Glyx wrote: a folder of its format, and the copy taken before the upgrade.
    std::fs::create_dir_all(data.join(p)).unwrap();
    std::fs::write(data.join(p).join("_meta.json"), r#"{"format":4,"epoch":"e"}"#).unwrap();
    let copy = root.join("data.bak-20261101-000000");
    std::fs::create_dir_all(&copy).unwrap();
    std::fs::write(copy.join(format!("{p}.json")), r#"{"todo:Home":[1]}"#).unwrap();
    std::fs::write(copy.join("overlay.json"), "{}").unwrap();
    put_back(&copy, &data, "20261112-000000").unwrap();
    assert!(data.join(format!("{p}~newer-20261112-000000")).join("_meta.json").is_file());
    assert!(data.join("overlay.json").is_file());
    let storage = Storage::new(root.clone());
    assert_eq!(storage.get(p, "todo:Home"), json!([1]));
    assert!(storage.newer_format().is_empty());
    assert_eq!(storage.plugins(), [p]);
    let _ = std::fs::remove_dir_all(&root);
}

/// A copy holding a plugin's folder and its file both: what was there goes aside once, and a
/// second put back the same second does not meet the first's `~newer-`.
#[test]
fn put_back_of_a_folder_and_a_file_moves_each_aside_once() {
    let root = temp_dir("put-back-both");
    let p = "glyx.todo";
    let data = root.join("data");
    std::fs::create_dir_all(data.join(p)).unwrap();
    std::fs::write(data.join(p).join("_meta.json"), r#"{"format":4,"epoch":"e"}"#).unwrap();
    std::fs::write(data.join(format!("{p}.json")), "{}").unwrap();
    let copy = root.join("data.bak-20261101-000000");
    std::fs::create_dir_all(copy.join(p)).unwrap();
    std::fs::write(copy.join(p).join("_meta.json"), r#"{"format":2,"epoch":"c"}"#).unwrap();
    std::fs::write(copy.join(format!("{p}.json")), r#"{"k":1}"#).unwrap();
    let stamp = "20261112-000000";
    put_back(&copy, &data, stamp).unwrap();
    assert!(data.join(format!("{p}~newer-{stamp}")).join("_meta.json").is_file());
    assert!(data.join(format!("{p}.json~newer-{stamp}")).is_file());
    assert_eq!(std::fs::read_to_string(data.join(p).join("_meta.json")).unwrap(), r#"{"format":2,"epoch":"c"}"#);
    assert_eq!(std::fs::read_to_string(data.join(format!("{p}.json"))).unwrap(), r#"{"k":1}"#);
    // Again, the same second: the copy put back first goes aside under a name of its own.
    put_back(&copy, &data, stamp).unwrap();
    assert!(data.join(format!("{p}~newer-{stamp}-2")).join("_meta.json").is_file());
    assert!(data.join(format!("{p}.json~newer-{stamp}-2")).is_file());
    let _ = std::fs::remove_dir_all(&root);
}

/// The file is looked at again right before it is replaced: a save from an editor or a sync
/// client that landed while the backups were written is not written over.
#[test]
fn a_file_changed_while_it_is_saved_is_not_written_over() {
    let dir = temp_dir("changed-meanwhile");
    let path = dir.join("glyx.yml");
    let backup = dir.join("backup");
    // The change was made from "old", and the file now holds what an editor saved since.
    std::fs::write(&path, "theme: { preset: dark }\n").unwrap();
    let e = write_with_backup(&path, Backup::to(&backup), "theme: { preset: light }\n", "pages: []\n").unwrap_err();
    assert_eq!(e.to_string(), CHANGED_MEANWHILE);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "theme: { preset: dark }\n", "the editor's text stays");
    // From the text the file still holds, the write goes through.
    write_with_backup(&path, Backup::to(&backup), "theme: { preset: dark }\n", "pages: []\n").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "pages: []\n");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A table of a plugin no longer installed still opens in Settings › Data (docs/data-tables.md
/// §9): its declaration comes back from what its data kept (`@meta.decl`), its rows with it.
#[test]
fn a_table_of_a_plugin_gone_still_opens() {
    use crate::svc::storage::{Storage, Write};
    let dir = std::env::temp_dir().join(format!("glyx-table-gone-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("data")).unwrap();
    let storage = Storage::new(dir.clone());
    let raw = json!({ "txns": { "scope": "plugin", "kind": "user", "shape": "table", "fields": { "symbol": { "type": "string", "required": true } } } });
    let decl = crate::plugins::decls_from_raw("acme.gone", &raw).remove(0);
    storage.state_write("acme.gone", None, "txns", &decl, Write::Patch { patch: json!({ "r1": { "symbol": "A" } }), default: Some(json!({})) }, 1).unwrap();
    let data = storage.snapshot("acme.gone").0;
    let decls = decls_of("acme.gone", None, &data);
    let table = decls.iter().find(|d| d.is_table()).expect("the table, from @meta.decl");
    assert_eq!(table.fields.as_ref().map(|f| f.len()), Some(1));
    let value = storage.state_load("acme.gone", None, "txns", table).unwrap().value;
    assert_eq!(crate::svc::table::rows(&value).len(), 1);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_save_writes_a_1_0_file_s_assistant_as_the_assistant() {
    // 1.0.0 had the assistant as the companion; Settings shows it as the assistant (head), so its
    // patches address `/assistant`, and the file is written so, with whatever else changed.
    let dir = temp_dir("assistant-settle");
    let path = dir.join("glyx.yml");
    let text = "companion:\n  plugin: glyx.assistant\n  share: [todo-1]\npages: []\n";
    std::fs::write(&path, text).unwrap();
    let set = ops(json!([{ "op": "set", "path": "/assistant/hidden", "value": true }, { "op": "set", "path": "/pet", "value": { "plugin": "cleon.beagle" } }]));
    write_patched(&path, Backup::to(&dir.join("backup")), &rev(text), &set, true, &|p| p == "glyx.assistant").unwrap();
    let v = parse_value(&std::fs::read_to_string(&path).unwrap(), false).unwrap();
    assert_eq!(v["assistant"], json!({ "plugin": "glyx.assistant", "share": ["todo-1"], "hidden": true }));
    assert_eq!(v["pet"], json!({ "plugin": "cleon.beagle" }));
}

/// A widget the file still names keeps its secrets when its plugin did not load at the reload a
/// save runs (a manifest being edited, a folder a sync client has not brought yet): only what
/// the file no longer names takes them along.
#[test]
fn secrets_go_only_with_what_the_file_no_longer_names() {
    let held = |id: &str, plugin: &str| (id.to_string(), plugin.to_string(), vec!["token".to_string()]);
    let before = vec![held("w1", "acme.mail"), held("w2", "acme.mail"), held(config::PET_ID, "acme.pet")];
    // No plugin is loaded here at all: the file names w1 and the pet, and not w2.
    let now = config::parse("pet:\n  plugin: acme.pet\npages:\n  - name: Home\n    widgets:\n      - plugin: acme.mail\n        id: w1\n").unwrap();
    assert_eq!(gone_from(&before, &now).iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["w2"]);
    // The id under another plugin is another widget: the first one's secrets go with it.
    let other = config::parse("pages:\n  - name: Home\n    widgets:\n      - plugin: acme.other\n        id: w1\n").unwrap();
    assert_eq!(gone_from(&before, &other).len(), 3);
}

/// A save over a file that is missing or empty (a restore, as the banner asks for) keeps no
/// backup of that nothing: it would be the newest backup that reads, the one a repair puts
/// back, and `.bak` would lose the last good text.
#[test]
fn a_missing_file_leaves_no_empty_backup() {
    let dir = temp_dir("empty-old");
    let (path, backup) = (dir.join("glyx.yml"), dir.join("backup"));
    let read = |p: std::path::PathBuf| std::fs::read_to_string(p).unwrap();
    let kept = |dir: &Path| std::fs::read_dir(dir).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("glyx-")).count();
    std::fs::write(dir.join("glyx.yml.bak"), "pages: [good]\n").unwrap();
    write_with_backup(&path, Backup::to(&backup), "", "pages: [restored]\n").unwrap();
    assert_eq!(read(path.clone()), "pages: [restored]\n");
    assert_eq!(read(dir.join("glyx.yml.bak")), "pages: [good]\n");
    assert_eq!(kept(&backup), 0);
    // A file with text in it is kept as before.
    write_with_backup(&path, Backup::to(&backup), "pages: [restored]\n", "pages: []\n").unwrap();
    assert_eq!(read(dir.join("glyx.yml.bak")), "pages: [restored]\n");
    assert_eq!(kept(&backup), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_config_backup_takes_no_stamp_a_data_snapshot_of_that_second_has() {
    let dir = temp_dir("same-second");
    let (path, backup) = (dir.join("glyx.yml"), dir.join("backup"));
    std::fs::create_dir_all(backup.join("data")).unwrap();
    // A copy of the data taken this second (before a delete), and in the seconds the test may run into.
    let now = std::time::SystemTime::now();
    let held: Vec<String> = (0..5).map(|i| crate::stamp::utc_stamp(now + std::time::Duration::from_secs(i))).collect();
    for stamp in &held {
        std::fs::write(backup.join("data").join(format!("{stamp}.0123abcd.json")), "{}").unwrap();
    }
    write_with_backup(&path, Backup::to(&backup), "pages: [old]\n", "pages: []\n").unwrap();
    let made: Vec<String> = std::fs::read_dir(&backup).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("glyx-")).collect();
    assert_eq!(made.len(), 1);
    // Its stamp is that second's with a number after it, so the snapshot that goes with it has a name of its own.
    let stamp = crate::backup::stamp_of(&made[0]).unwrap();
    assert!(!held.contains(&stamp) && held.iter().any(|h| stamp == format!("{h}-2")), "{stamp}");
    let _ = std::fs::remove_dir_all(&dir);
}
