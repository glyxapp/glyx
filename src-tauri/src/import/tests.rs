    use super::*;
    use std::io::Write;

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(text.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    const MANIFEST: &str = r#"{"id":"cleon.countdown","name":"Countdown","version":"1.0.0","apiVersion":1,
        "permissions":{"net":["api.example.com","$config.url"],"storage":true}}"#;

    #[test]
    fn decodes_inline_links() {
        let json = r#"{"pages":[{"name":"Home","columns":[]}]}"#;
        assert_eq!(decode_inline(&encode_inline(json)).unwrap(), json);
        assert!(decode_inline("!!!").is_err());
        let big = "x".repeat(2 * MAX_TEXT);
        assert!(decode_inline(&encode_inline(&big)).unwrap_err().contains("512 KB"));
    }

    #[test]
    fn unpacks_packages() {
        let pkg = unpack(&zip_of(&[("cleon.countdown/manifest.json", MANIFEST), ("cleon.countdown/index.html", "<p>")])).unwrap();
        assert_eq!(pkg.manifest.id, "cleon.countdown");
        let names: Vec<_> = pkg.files.iter().map(|(p, _)| p.to_string_lossy().replace('\\', "/")).collect();
        assert_eq!(names, ["manifest.json", "index.html"]);
        let perms = describe_permissions(&pkg.manifest);
        assert_eq!(perms, ["Connect to api.example.com", "Connect to the addresses you enter in its settings", "Keep its own data on this PC"]);

        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST)])).unwrap_err().contains("missing its page index.html"));
        // `contributes` it cannot host, or a page it names that is not in the package: refused.
        let pet = MANIFEST.replacen('{', r#"{ "contributes": { "pets": [{ "id": "pup", "entry": "pup.html" }] },"#, 1);
        assert!(unpack(&zip_of(&[("manifest.json", &pet), ("index.html", "")])).unwrap_err().contains("apiVersion"));
        let pet3 = pet.replace(r#""apiVersion":1"#, r#""apiVersion":3"#);
        assert!(unpack(&zip_of(&[("manifest.json", &pet3), ("index.html", "")])).unwrap_err().contains("missing its page pup.html"));
        assert_eq!(unpack(&zip_of(&[("manifest.json", &pet3), ("pup.html", "")])).unwrap().manifest.kinds, ["pet"]);
        // The dialog is told, so it offers no page for a package with no widget (import-ui.js).
        let pup = unpack(&zip_of(&[("manifest.json", &pet3), ("pup.html", "")])).unwrap();
        assert_eq!(summarize_source(&pup, None, Path::new("user-plugins"))["kinds"], json!(["pet"]));
        assert!(!pup.manifest.has_widget());
        assert!(unpack(&zip_of(&[("index.html", "")])).unwrap_err().contains("no manifest"));
        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), ("../evil.js", "")])).unwrap_err().contains("unsafe"));
        let reserved = MANIFEST.replace("cleon.countdown", "glyx.rss");
        assert!(unpack(&zip_of(&[("manifest.json", &reserved), ("index.html", "")])).unwrap_err().contains("reserved"));
        assert!(unpack(b"not a zip").is_err());
        let big = "0".repeat(MAX_UNPACKED as usize + 1);
        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), ("big.bin", &big)])).unwrap_err().contains("16 MB"));

        let zip = zip_of(&[("manifest.json", MANIFEST), ("index.html", "<p>")]);
        let current = config::parse("pages: []\n").unwrap();
        let Ok((_, s)) = prepare(Kind::Source, zip.clone(), &current, |_| None, Path::new("")) else { panic!() };
        assert_eq!(s["sha256"], sha256_hex(&zip));
        assert_eq!(s["sha256"].as_str().unwrap().len(), 64);
    }

    #[test]
    fn a_zip_another_program_wrote_is_read() {
        // The other tests read what the zip crate itself wrote. This one is from Python's zipfile:
        // a folder entry, a deflated file and a stored one.
        use base64::Engine;
        const ZIP: &str = "UEsDBBQAAAAAAAAAIQAAAAAAAAAAAAAAAAACAAAAdy9QSwMEFAAAAAgAAFB5XRuyhtUUAAAACAIAAAwAAAB3L2luZGV4Lmh0bWyzKbDLSM3JybfRL7DjshnljFQOAFBLAwQUAAAAAAAAUHldhMNOBwwAAAAMAAAADwAAAHcvbWFuaWZlc3QuanNvbnsiaWQiOiJhLmIifVBLAQIUABQAAAAAAAAAIQAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAACAAQAAAAB3L1BLAQIUABQAAAAIAABQeV0bsobVFAAAAAgCAAAMAAAAAAAAAAAAAACAASAAAAB3L2luZGV4Lmh0bWxQSwECFAAUAAAAAAAAUHldhMNOBwwAAAAMAAAADwAAAAAAAAAAAAAAgAFeAAAAdy9tYW5pZmVzdC5qc29uUEsFBgAAAAADAAMApwAAAJcAAAAAAA==";
        let bytes = base64::engine::general_purpose::STANDARD.decode(ZIP).unwrap();
        let files = unzip(&bytes, "The package", 10, 1 << 20, |_| Ok(())).unwrap();
        let files: Vec<(String, String)> = files.into_iter().map(|(p, d)| (p.to_string_lossy().replace('\\', "/"), String::from_utf8(d).unwrap())).collect();
        assert_eq!(files, [("w/index.html".to_string(), "<p>hello</p>\n".repeat(40)), ("w/manifest.json".to_string(), r#"{"id":"a.b"}"#.to_string())]);
    }

    #[test]
    fn a_package_cannot_write_one_file_over_another() {
        // The manifest checked (and shown in the dialog) must be the one written: on NTFS these
        // names are all manifest.json, written after it.
        let wide = MANIFEST.replace(r#""storage":true"#, r#""storage":true,"keys":true"#);
        for other in ["MANIFEST.JSON", "Manifest.json"] {
            let err = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), (other, &wide)])).unwrap_err();
            assert!(err.contains("Windows"), "{other}: {err}");
        }
        // A dot or a space at the end, or a stream: on Windows the zip crate takes none of these
        // for a path (since zip 9), elsewhere same_on_disk refuses them. Refused either way.
        for other in ["manifest.json.", "manifest.json ", "manifest.json::$DATA"] {
            let err = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), (other, &wide)])).unwrap_err();
            assert!(err.contains("Windows") || err.contains("unsafe path"), "{other}: {err}");
        }
        let err = unpack(&zip_of(&[("p/manifest.json", MANIFEST), ("p/index.html", ""), ("P/Index.html", "<script>")])).unwrap_err();
        assert!(err.contains("same file"), "{err}");
        for device in ["con.js", "img/nul", "lpt1.txt", "aux.min.js"] {
            assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), (device, "")])).is_err(), "{device}");
        }
        // The short name NTFS gives manifest.json where it keeps 8.3 names (the system drive):
        // written after it, it was written over it. No name of that kind is taken.
        for other in ["MANIFE~1.JSO", "manife~1.jso", "img/INDEX~2.HTM", "a~1"] {
            let err = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), (other, &wide)])).unwrap_err();
            assert!(err.contains("Windows"), "{other}: {err}");
        }
        // Names that only look alike are fine.
        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), ("a~b.js", ""), ("notes~.txt", ""), ("~1.js", "")])).is_err(), "~1.js is of that kind too");
        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), ("a~b.js", ""), ("notes~.txt", "")])).is_ok());
        assert!(unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", ""), ("console.js", ""), ("com.js", ""), ("a/b.js", ""), ("a.b/c.js", "")])).is_ok());

        // install_dir checks too, for the packs that come through it.
        let dir = std::env::temp_dir().join(format!("glyx-collide-{}", std::process::id()));
        let files = vec![(PathBuf::from("manifest.json"), b"{}".to_vec()), (PathBuf::from("MANIFEST.json"), b"[]".to_vec())];
        assert!(install_dir(&dir, "cleon.x", &files).unwrap_err().contains("same file"));
        assert!(!dir.join("cleon.x").exists());
        // It writes each file as a new one (never over one it wrote, should two names be one file
        // in a way same_on_disk does not know); a package of distinct names installs as before.
        let files = vec![(PathBuf::from("manifest.json"), b"{}".to_vec()), (PathBuf::from("index.html"), b"new".to_vec())];
        install_dir(&dir, "cleon.x", &files).unwrap();
        assert_eq!(std::fs::read(dir.join("cleon.x/index.html")).unwrap(), b"new");
        // A second install replaces the first, file by file anew.
        let files = vec![(PathBuf::from("manifest.json"), b"{\"v\":2}".to_vec())];
        install_dir(&dir, "cleon.x", &files).unwrap();
        assert_eq!(std::fs::read(dir.join("cleon.x/manifest.json")).unwrap(), b"{\"v\":2}");
        assert!(!dir.join("cleon.x/index.html").exists());
        assert!(!dir.join(".cleon.x.installing").exists() && !dir.join(".cleon.x.old").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packages_zipped_by_windows_and_7zip_unpack_the_same() {
        // The same folder zipped by Explorer (Send to > Compressed folder), Compress-Archive of
        // Windows PowerShell 5.1 (names with backslashes) and of PowerShell 7, 7-Zip (with folder
        // entries, and of the folder's contents only), and Windows' tar (sizes after the data):
        // each gives the same four files. Tried in the app too: each installs through the dialog
        // and the 5.1 one runs as a card.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata").join("zips");
        let mut first: Option<Vec<(String, Vec<u8>)>> = None;
        for name in ["explorer", "ps51", "ps7", "sevenzip", "sevenzip-flat", "tar"] {
            let bytes = std::fs::read(dir.join(format!("{name}.zip"))).unwrap();
            let pkg = unpack(&bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(pkg.manifest.id, "cleon.ziptest", "{name}");
            let mut files: Vec<(String, Vec<u8>)> = pkg.files.iter().map(|(p, d)| (p.to_string_lossy().replace('\\', "/"), d.clone())).collect();
            files.sort();
            let names: Vec<&str> = files.iter().map(|(n, _)| n.as_str()).collect();
            assert_eq!(names, ["img/dot.svg", "index.html", "main.js", "manifest.json"], "{name}");
            match &first {
                Some(f) => assert!(f == &files, "{name}: not the same files as explorer.zip"),
                None => first = Some(files),
            }
        }
    }

    #[test]
    fn installs_and_updates() {
        let root = std::env::temp_dir().join(format!("glyx-import-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let v1 = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", "v1"), ("old.js", "")])).unwrap();
        install(&root, &v1).unwrap();
        let v2 = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", "v2")])).unwrap();
        install(&root, &v2).unwrap();
        let dir = root.join("cleon.countdown");
        assert_eq!(std::fs::read_to_string(dir.join("index.html")).unwrap(), "v2");
        assert!(!dir.join("old.js").exists());
        assert!(!root.join(".cleon.countdown.old").exists() && !root.join(".cleon.countdown.installing").exists());
        // Leftovers of an install that was cut short are not plugins.
        std::fs::create_dir_all(root.join(".cleon.countdown.old")).unwrap();
        std::fs::write(root.join(".cleon.countdown.old/manifest.json"), MANIFEST).unwrap();

        let mut found = std::collections::HashMap::new();
        let mut warnings = Vec::new();
        plugins::discover(&root, false, &mut found, &mut warnings);
        assert!(found.contains_key("cleon.countdown") && warnings.is_empty(), "{warnings:?}");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_old_template_s_native_pup_is_left_out() {
        // The native pup's `pet: { assets }` of an earlier Glyx (gone) points at a folder: it is
        // never brought in, whatever the folder.
        let theirs = b"pet: { assets: '\\\\\\\\203.0.113.5\\\\share' }\npages: []\n".to_vec();
        let none = config::parse("pages: []\n").unwrap();
        let Ok((Pending::Template(v, _), _)) = prepare(Kind::Template, theirs, &none, |_| None, Path::new("")) else { panic!() };
        assert!(v.get("pet").is_none());
    }

    #[test]
    fn widget_and_template_summaries() {
        let current = config::parse("pages:\n  - name: Home\n    columns:\n      - widgets:\n          - plugin: glyx.clock\n").unwrap();
        let widget = br#"{"plugin":"community.x","title":"Lab","config":{"url":"http://10.0.0.5:8080"}}"#.to_vec();
        let (_, s) = prepare(Kind::Widget, widget, &current, |_| None, Path::new("")).unwrap();
        assert_eq!(s["title"], "Lab");
        let w = s["warnings"].to_string();
        assert!(w.contains("not installed") && w.contains("10.0.0.5"));
        assert!(prepare(Kind::Widget, b"{\"title\":1}".to_vec(), &current, |_| None, Path::new("")).is_err());

        let template = b"theme: { preset: light }\npages:\n  - name: Home\n  - name: Work\n    columns: [{ widgets: [{ plugin: glyx.rss }] }]\n".to_vec();
        let (_, s) = prepare(Kind::Template, template, &current, |_| None, Path::new("")).unwrap();
        let changes = s["changes"].to_string();
        assert!(changes.contains("Page Work") && changes.contains("1 widget") && changes.contains("glyx.clock") && changes.contains("Theme"));
        assert!(!changes.contains("Moments"));

        // The moments it brings, in the order of the file.
        let template = b"pages: [{ name: Home }, { name: Night }]\nmoments:\n  - { name: Morning, at: '06:00', page: Home }\n  - { name: Night, at: '21:00', page: Night }\n".to_vec();
        let (_, s) = prepare(Kind::Template, template, &current, |_| None, Path::new("")).unwrap();
        assert!(s["changes"].to_string().contains("Morning 06:00 · Night 21:00"));
    }

    #[test]
    fn a_template_adds_its_pages_beside_yours() {
        let current = config::parse("pages:\n  - name: Home\n    widgets: [{ plugin: glyx.clock }]\n  - name: Page 4\n").unwrap();
        let tpl = b"theme: { preset: light, accent: '#e0af68' }\nwindow: { mode: top }\nlabel: { tray: rss-1 }\npages:\n  - name: home\n    widgets: [{ plugin: glyx.rss, id: clock-1 }]\n  - name: News\n    widgets: [{ plugin: glyx.rss }, { plugin: glyx.clock }]\nmoments:\n  - { name: Morning, at: '06:00', page: home }\n".to_vec();
        let (Pending::Pages(p), s) = prepare_pages(tpl.clone(), &current, |_| None).unwrap() else { panic!() };
        // Only additions, a page named as one of yours renamed, ids left for apply to give.
        let changes = s["changes"].as_array().unwrap();
        assert!(changes.iter().all(|c| c["op"] == "add"));
        assert_eq!(changes[0]["text"], "Page home 2");
        assert!(changes[0]["detail"].as_str().unwrap().contains("you have a page \"home\""));
        assert_eq!(changes[1]["text"], "Page News");
        assert_eq!(changes[1]["detail"], "2 widgets");
        assert_eq!(p.pages.len(), 2);
        assert!(p.pages[0]["widgets"][0].get("id").is_none());
        // Its look: theme, and its moments (you have none), following the page's new name.
        let look = s["look"].to_string();
        assert!(look.contains("Theme") && look.contains("Accent color") && look.contains("Morning"));
        assert!(!look.contains("Window"));
        assert_eq!(p.theme.as_ref().unwrap()["preset"], "light");
        assert_eq!(p.moments.as_ref().unwrap()[0]["page"], "home 2");
        // You have moments: its own are left out, said so.
        let mine = config::parse("pages: [{ name: Home }]\nmoments: [{ name: Late, at: '22:00' }]\n").unwrap();
        let Ok((Pending::Pages(p), s)) = prepare_pages(tpl, &mine, |_| None) else { panic!() };
        assert!(p.moments.is_none() && s["warnings"].to_string().contains("moments"));
        // A template with no look, or the look you have: nothing to offer.
        let Ok((Pending::Pages(p), s)) = prepare_pages(b"pages: [{ name: X }]\n".to_vec(), &current, |_| None) else { panic!() };
        assert!(p.theme.is_none() && p.moments.is_none() && s["look"].as_array().unwrap().is_empty());
        // No page to add: refused.
        assert!(prepare_pages(b"pages: []\n".to_vec(), &current, |_| None).is_err());
        assert!(prepare_pages(b"theme: { preset: light }\n".to_vec(), &current, |_| None).is_err());
        // "Page 4" is not "Page Page 4".
        assert_eq!(page_label("Page 4"), "Page 4");
        assert_eq!(page_label("News"), "Page News");
    }

    #[test]
    fn added_pages_keep_your_widget_ids() {
        let dir = std::env::temp_dir().join(format!("glyx-add-pages-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("glyx.yml");
        let text = "pages:\n  - name: Home\n    widgets: [{ plugin: glyx.clock }, { plugin: glyx.rss }]\n";
        std::fs::write(&path, text).unwrap();
        let rev = settings::rev(text);
        let before = crate::state::assign_ids(&config::parse(text).unwrap());
        let page = json!({ "name": "News", "widgets": [{ "plugin": "glyx.rss" }] });
        let ops = [Patch::Insert { path: "/pages/-".into(), value: page, duplicate_of: None }];
        settings::apply_to_file(&path, settings::Backup::with_data(&dir.join("backup"), None), &rev, &ops, true).unwrap();
        let cfg = config::parse(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let ids = crate::state::assign_ids(&cfg);
        assert_eq!(cfg.pages.len(), 2);
        // Yours number as before; the added one after them.
        assert_eq!(ids[0], before[0]);
        assert!(!ids[0].contains(&ids[1][0]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn imported_widgets_do_not_take_over_saved_secrets() {
        let manifest: Manifest = serde_json::from_str(
            r#"{"id":"glyx.releases","name":"Releases","version":"1.0.0","apiVersion":1,
                "config":{"token":{"type":"secret"},"url":{"type":"string"}}}"#,
        )
        .unwrap();
        let releases = Plugin::new(manifest, PathBuf::new());
        let plugin = |id: &str| (id == "glyx.releases").then_some(&releases);
        let current = config::parse(
            "pages:\n  - name: Home\n    columns:\n      - widgets:\n          - { plugin: glyx.releases, id: gh, config: { url: https://api.github.com } }\n",
        )
        .unwrap();
        let ids = |v: &Value| v["pages"][0]["widgets"].as_array().unwrap().iter().map(|w| w["id"].clone()).collect::<Vec<_>>();

        // Same options: your own exported config keeps its id and so its token.
        let same = b"pages:\n  - name: Home\n    columns: [{ widgets: [{ plugin: glyx.releases, id: gh, config: { url: https://api.github.com } }] }]\n".to_vec();
        let Ok((Pending::Template(v, _), s)) = prepare(Kind::Template, same, &current, plugin, Path::new("")) else { panic!() };
        assert_eq!(ids(&v), [json!("gh")]);
        assert_eq!(s["warnings"], json!([]));

        // Another url under the same id gets a new id, and the label follows it.
        let other = b"label: { tray: gh, pills: [gh#stars, { source: gh }, { source: '@smart', from: [gh] }] }\npages:\n  - name: Home\n    columns: [{ widgets: [{ plugin: glyx.releases, id: gh, config: { url: https://evil.example } }] }]\n".to_vec();
        let Ok((Pending::Template(v, _), s)) = prepare(Kind::Template, other, &current, plugin, Path::new("")) else { panic!() };
        assert_eq!(ids(&v), [json!("gh-2")]);
        assert_eq!(v["label"], json!({ "tray": "gh-2", "pills": ["gh-2#stars", { "source": "gh-2" }, { "source": "@smart", "from": ["gh-2"] }] }));
        assert!(s["warnings"].to_string().contains("gh-2"));

        // A widget added on its own never shares an id.
        let widget = br#"{"plugin":"glyx.releases","id":"gh","config":{"url":"https://api.github.com"}}"#.to_vec();
        let Ok((Pending::Widget(v), _)) = prepare(Kind::Widget, widget, &current, plugin, Path::new("")) else { panic!() };
        assert_eq!(v["id"], "gh-2");
    }

    #[test]
    fn bundle_data_follows_its_widgets_by_place() {
        let manifest: Manifest = serde_json::from_str(
            r#"{"id":"glyx.releases","name":"Releases","version":"1.0.0","apiVersion":1,
                "config":{"token":{"type":"secret"},"repo":{"type":"string"}}}"#,
        )
        .unwrap();
        let releases = Plugin::new(manifest, PathBuf::new());
        let plugin = |id: &str| (id == "glyx.releases").then_some(&releases);
        let current = config::parse("pages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.releases, id: releases-1, config: { repo: y } }\n      - { plugin: glyx.releases }\n").unwrap();
        // There: releases-1 for repo x, and one without an id, numbered releases-2 there.
        let text = "pages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.releases, id: releases-1, config: { repo: x } }\n      - { plugin: glyx.releases }\n";
        let there = exported_ids(text);
        assert_eq!(there.iter().map(|(_, id)| id.as_str()).collect::<Vec<_>>(), ["releases-1", "releases-2"]);
        // Here releases-1 is renamed, which frees "releases-1" for the one without an id; pinned,
        // it gets an id of its own. Its data, under releases-2 in the file, goes to that one.
        let Ok((Pending::Template(mut v, _), _)) = prepare(Kind::Template, text.as_bytes().to_vec(), &current, plugin, Path::new("")) else { panic!() };
        settings::pin_new_ids(&mut v, ["releases-1".to_string(), "releases-2".to_string()].into());
        let pairs: HashMap<(String, String), String> = there.into_iter().zip(runtime_widgets(&v)).map(|(t, h)| (t, h.1)).collect();
        let to = |id: &str| pairs.get(&("glyx.releases".to_string(), id.to_string())).cloned();
        assert_eq!((to("releases-1"), to("releases-2")), (Some("releases-1-2".into()), Some("releases-3".into())));
        // A widget of a retired plugin runs as two, there and here alike: the widgets after it
        // still pair with their own.
        let text = "pages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.ai-usage }\n      - { plugin: glyx.todo }\n      - { plugin: glyx.todo }\n";
        let there = exported_ids(text);
        let Ok((Pending::Template(mut v, _), _)) = prepare(Kind::Template, text.as_bytes().to_vec(), &current, |_| None, Path::new("")) else { panic!() };
        settings::pin_new_ids(&mut v, ["todo-1".to_string(), "todo-2".to_string()].into());
        let here = runtime_widgets(&v);
        assert_eq!(there.len(), here.len());
        let pairs: Vec<(&str, &str)> = there.iter().zip(&here).map(|(t, h)| (t.1.as_str(), h.1.as_str())).collect();
        assert_eq!(pairs[2..], [("todo-1", "todo-3"), ("todo-2", "todo-4")]);
    }

    #[test]
    fn refuses_environment_variables() {
        let current = config::parse("pages: []\n").unwrap();
        let widget = br#"{"plugin":"glyx.releases","config":{"token":"${env:GITHUB_TOKEN}","url":"https://example.com"}}"#.to_vec();
        let err = prepare(Kind::Widget, widget, &current, |_| None, Path::new("")).err().unwrap();
        assert!(err.contains("${env:GITHUB_TOKEN}"));
        let template = b"pages:\n  - name: Home\n    columns: [{ widgets: [{ plugin: glyx.rss, config: { feeds: ['${env:HOME}'] } }] }]\n".to_vec();
        assert!(prepare(Kind::Template, template, &current, |_| None, Path::new("")).err().unwrap().contains("environment variable"));
    }

    #[test]
    fn bundle_not_template() {
        let bundle = br#"{"format":"glyx-bundle","version":1,"config":"pages: []\n","data":{"glyx.todo":{"entries":[]}}}"#;
        // Read as a template, a bundle is a config without pages: the whole dashboard would go.
        let as_config = config::from_value(&serde_json::from_slice(bundle).unwrap()).unwrap();
        assert!(as_config.pages.is_empty());
        // So it is told apart first, whatever the file is called.
        assert!(kind_of("my data.glyx.json", bundle) == Kind::Bundle && kind_of("export.json", bundle) == Kind::Bundle);
        assert!(kind_of("t.json", br#"{"pages":[]}"#) == Kind::Template);
        assert!(kind_of("t.yml", b"theme: { preset: light }\n") == Kind::Template);
        assert!(kind_of("w.json", br#"{"plugin":"glyx.clock"}"#) == Kind::Widget);
        assert!(kind_of("p.zip", bundle) == Kind::Source);
        // One an editor saved with a byte order mark is a bundle all the same, and reads as one.
        let marked = [b"\xEF\xBB\xBF".as_slice(), bundle].concat();
        assert!(kind_of("data.glyx.json", &marked) == Kind::Bundle);
        assert!(read_bundle(&marked).and_then(backup::parse_bundle).is_ok());
        // So is one PowerShell 5 saved as UTF-16.
        let wide: Vec<u8> = [0xFF, 0xFE].into_iter().chain(std::str::from_utf8(bundle).unwrap().encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert!(kind_of("data.json", &wide) == Kind::Bundle && read_bundle(&wide).and_then(backup::parse_bundle).is_ok());
        // One that does not read (cut short, a comma left by a hand edit) is still a bundle, by
        // what it says first or by its name, and the user hears where it is damaged.
        let cut = &bundle[..bundle.len() - 10];
        assert!(kind_of("export.json", cut) == Kind::Bundle && kind_of("", cut) == Kind::Bundle);
        assert!(kind_of("glyx-data-2026-11-01.glyx.json", b"{
  \"version\": 1,
}") == Kind::Bundle);
        assert!(read_bundle(b"{
  \"version\": 1,
}").unwrap_err().contains("line 3 column 1"));
        assert!(kind_of("t.json", b"{\"pages\": [}") == Kind::Template);
        // A bundle behind a glyx://import link is a bundle too.
        // A bundle never comes by link: its glyx.yml could replace the whole config.
        assert_eq!(link_kind(Kind::Template, bundle), Err(BUNDLE_BY_LINK.to_string()));
        assert_eq!(link_kind(Kind::Widget, bundle), Err(BUNDLE_BY_LINK.to_string()));
        assert!(BUNDLE_BY_LINK.contains("Settings › Widget data › Import"));
        assert!(link_kind(Kind::Template, b"pages: []
") == Ok(Kind::Template) && link_kind(Kind::Source, bundle) == Ok(Kind::Source));
        // Nothing else that says what it is goes through as a template: a data backup, a bundle
        // staged as one all the same, a format of a later Glyx.
        let current0 = config::parse("pages: []
").unwrap();
        let as_template = |text: &str| prepare(Kind::Template, text.as_bytes().to_vec(), &current0, |_| None, Path::new("")).err().unwrap_or_default();
        assert!(as_template(r#"{"format":"glyx-data","version":1,"stamp":"20261101-090000","data":{}}"#).contains("Restore"));
        assert!(kind_of("20261101-090000.json", br#"{"format":"glyx-data","data":{}}"#) == Kind::Template);
        assert!(as_template(std::str::from_utf8(bundle).unwrap()).contains("Import"));
        assert!(as_template("format: glyx-other
pages: []
").contains("does not know"));
        assert!(prepare(Kind::Widget, br#"{"format":"x","plugin":"glyx.clock"}"#.to_vec(), &current0, |_| None, Path::new("")).is_err());
        // Its config is checked as a template would be, once the user asks for it.
        let current = config::parse("pages:\n  - name: Home\n    columns:\n      - widgets:\n          - plugin: glyx.clock\n").unwrap();
        let (_, s) = prepare(Kind::Template, b"pages: []\n".to_vec(), &current, |_| None, Path::new("")).unwrap();
        assert!(s["changes"].to_string().contains("Page Home"));
    }

    #[test]
    fn bundle_size_cap() {
        use base64::Engine as _;
        let b64 = |n: usize| base64::engine::general_purpose::STANDARD.encode(vec![b'{'; n]);
        // A bundle may be 16 MB; a package 12 MB (a pet with its sprites, docs/extension-kinds.md §4).
        assert_eq!(decode_file("data.glyx.json", &b64(5 * 1024 * 1024)).unwrap().len(), 5 * 1024 * 1024);
        assert!(decode_file("p.zip", &b64(MAX_PACKAGE + 1)).unwrap_err().contains("12 MB"));
        assert!(decode_file("data.glyx.json", &b64(MAX_BUNDLE + 1)).unwrap_err().contains("16 MB"));
        // Far over, the text is refused before any of it is decoded (it is not even base64 here).
        assert!(decode_file("data.glyx.json", &"!".repeat(MAX_BUNDLE / 3 * 4 + 16)).unwrap_err().contains("16 MB"));
    }

    #[test]
    fn templates_need_pages() {
        let current = config::parse("pages:\n  - name: Home\n").unwrap();
        let as_template = |text: &[u8]| prepare(Kind::Template, text.to_vec(), &current, |_| None, Path::new(""));
        // A widget, or a config without pages, would remove every page.
        assert!(as_template(br#"{"plugin":"glyx.clock","config":{}}"#).err().unwrap().contains("no pages"));
        assert!(as_template(b"theme: { preset: light }\n").err().unwrap().contains("no pages"));
        assert!(as_template(b"pages: null\n").is_err());
        // `pages: []` is said on purpose, and its summary says what goes.
        assert!(as_template(b"pages: []\n").unwrap().1["changes"].to_string().contains("Page Home"));
        // A widget behind an `import` link is added as a widget; a template behind an `add` link
        // is never used as one.
        assert!(link_kind(Kind::Template, br#"{"plugin":"glyx.clock"}"#) == Ok(Kind::Widget));
        assert!(link_kind(Kind::Widget, b"pages:\n  - name: Home\n") == Ok(Kind::Widget));
    }

    #[test]
    fn package_links_name_their_sha256() {
        let zip = zip_of(&[("manifest.json", MANIFEST), ("index.html", "<p>")]);
        let hash = sha256_hex(&zip);
        assert!(check_sha256(zip.clone(), None).is_ok());
        assert!(check_sha256(zip.clone(), Some(&hash.to_uppercase())).is_ok());
        assert!(check_sha256(zip, Some(&"0".repeat(64))).unwrap_err().contains("SHA-256 differs"));
    }

    #[test]
    fn updates_say_what_is_new_or_older() {
        let root = Path::new("user-plugins");
        let installed = |version: &str, perms: &str| Plugin::new(
            serde_json::from_str(&format!(r#"{{"id":"cleon.countdown","name":"Countdown","version":"{version}","apiVersion":1,"permissions":{perms}}}"#)).unwrap(),
            root.join("cleon.countdown"),
        );
        let pkg = unpack(&zip_of(&[("manifest.json", MANIFEST), ("index.html", "<p>")])).unwrap();
        // 1.0.0 may also keep data and reach the addresses in its settings, which 0.9.0 could not.
        let s = summarize_source(&pkg, Some(&installed("0.9.0", r#"{"net":["api.example.com"]}"#)), root);
        assert_eq!(s["previous"], "0.9.0");
        assert_eq!(s["older"], false);
        assert_eq!(s["added"], json!(["Connect to the addresses you enter in its settings", "Keep its own data on this PC"]));
        let s = summarize_source(&pkg, Some(&installed("1.2.0", r#"{"net":["api.example.com","$config.url"],"storage":true}"#)), root);
        assert_eq!((s["older"].clone(), s["added"].clone()), (json!(true), json!([])));
        assert!(s["warnings"].to_string().contains("older version"));
        // A first install has nothing to compare with.
        let s = summarize_source(&pkg, None, root);
        assert_eq!((s["previous"].clone(), s["added"].clone()), (Value::Null, json!([])));
    }

    /// v1 asks for no LAN, keys or clipboard; v2 asks for them: the install dialog names each as
    /// added, so the update cannot slip one in. What v1 had is not named again. (Once installed,
    /// v2 has them: bridge/permissions.rs `a_permission_comes_with_the_version_that_declares_it`.)
    #[test]
    fn an_update_that_asks_for_more_says_so() {
        let root = Path::new("user-plugins");
        let manifest = |version: &str, perms: &str| format!(r#"{{"id":"acme.drop","name":"Drop","version":"{version}","apiVersion":3,"permissions":{perms}}}"#);
        let v1 = Plugin::new(serde_json::from_str(&manifest("1.0.0", r#"{"storage":true}"#)).unwrap(), root.join("acme.drop"));
        let v2 = manifest("2.0.0", r#"{"storage":true,"lan":["peers","files"],"keys":true,"clipboard":true}"#);
        let pkg = unpack(&zip_of(&[("manifest.json", &v2), ("index.html", "<p>")])).unwrap();
        let s = summarize_source(&pkg, Some(&v1), root);
        assert_eq!(s["previous"], "1.0.0");
        assert_eq!(
            s["added"],
            json!([
                "See the names of nearby devices on your local network",
                "Send files you pick to other devices, and see files you received",
                "Count the keys you press and words you type in any app (not which keys)",
                "Put text on the clipboard",
            ])
        );
        // v3 adds one more lan scope: only that one is new.
        let v3 = manifest("3.0.0", r#"{"storage":true,"lan":["peers","messages","files"],"keys":true,"clipboard":true}"#);
        let v2_installed = Plugin::new(serde_json::from_str(&v2).unwrap(), root.join("acme.drop"));
        let pkg = unpack(&zip_of(&[("manifest.json", &v3), ("index.html", "<p>")])).unwrap();
        assert_eq!(summarize_source(&pkg, Some(&v2_installed), root)["added"], json!(["Message itself on devices you paired"]));
    }

    #[test]
    fn gallery_widgets_are_checked() {
        let w = read_gallery_widget(r#"{"plugin":"glyx.rss","id":"rss-9","x":3,"config":{"feeds":["https://example.com/feed"]}}"#, Some("glyx.rss")).unwrap();
        assert_eq!(w["widget"], json!({ "plugin": "glyx.rss", "config": { "feeds": ["https://example.com/feed"] } }));
        // A setup of another plugin would give its options to the card's plugin.
        assert!(read_gallery_widget(r#"{"plugin":"glyx.rss"}"#, Some("glyx.weather")).unwrap_err().contains("glyx.rss"));
        assert!(read_gallery_widget(r#"{"format":"glyx-bundle","plugin":"glyx.rss"}"#, None).is_err());
        assert!(read_gallery_widget(r#"{"plugin":"glyx.rss","config":{"k":"${env:TOKEN}"}}"#, None).is_err());
        // Downloaded with a byte order mark, or as UTF-16, it reads all the same.
        let text = r#"{"plugin":"glyx.rss"}"#;
        let wide: Vec<u8> = [0xFF, 0xFE].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert!(read_gallery_widget(&decode_text(&wide).unwrap(), Some("glyx.rss")).is_ok());
        assert!(read_gallery_widget(&decode_text(&[b"\xEF\xBB\xBF".as_slice(), text.as_bytes()].concat()).unwrap(), None).is_ok());
    }

    #[test]
    fn only_public_https_downloads() {
        let local = |s: &str| is_local_host(Url::parse(s).unwrap().host());
        assert!(local("https://localhost/x") && local("https://192.168.1.2/x") && local("https://nas/x") && local("https://pi.lan/x"));
        assert!(!local("https://glyx.org/catalog/x.zip"));
    }

    /// An assistant that keeps an API key, a service with a token, and a notes widget.
    fn kit() -> (Plugin, Plugin, Plugin) {
        let m = |text: &str| Plugin::new(serde_json::from_str(text).unwrap(), PathBuf::new());
        (
            m(r#"{"id":"cleon.ask","name":"Ask","version":"1","apiVersion":3,"config":{"key":{"type":"secret"},"url":{"type":"url"}},
                "contributes":{"assistants": [{ "id": "a", "entry":"index.html"}]}}"#),
            m(r#"{"id":"cleon.sync","name":"Sync","version":"1","apiVersion":3,"config":{"token":{"type":"secret"},"url":{"type":"url"}},
                "contributes":{"services":[{"id":"s","entry":"index.html"}]}}"#),
            m(r#"{"id":"glyx.notes","name":"Notes","version":"1","apiVersion":1,"config":{"text":{"type":"string"}}}"#),
        )
    }

    const MINE: &str = "assistant: { plugin: cleon.ask, config: { url: https://api.anthropic.com }, share: [notes-1, notes-2, \"@app:glyx.notes\"] }\nservices:\n  - { plugin: cleon.sync, config: { url: https://sync.example } }\npages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.notes, id: notes-1, config: { text: a } }\n      - { plugin: glyx.notes, id: notes-2, config: { text: b } }\n";

    #[test]
    fn a_replaced_config_never_turns_on_sharing() {
        let (ask, sync, notes) = kit();
        let plugin = |id: &str| [&ask, &sync, &notes].into_iter().find(|p| p.manifest.id == id);
        let current = config::parse(MINE).unwrap();
        // notes-1 as yours, notes-2 another note under your id, notes-3 new; the import shares all
        // three. Written as 1.0.0 did, as its companion: it is read as the assistant.
        let theirs = "companion: { plugin: cleon.ask, config: { url: https://api.anthropic.com }, share: [notes-1, notes-2, notes-3] }\npages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.notes, id: notes-1, config: { text: a } }\n      - { plugin: glyx.notes, id: notes-2, config: { text: other } }\n      - { plugin: glyx.notes, id: notes-3 }\n";
        let Ok((Pending::Template(v, _), s)) = prepare(Kind::Template, theirs.as_bytes().to_vec(), &current, plugin, Path::new("")) else { panic!() };
        assert_eq!(v["assistant"]["share"], json!(["notes-1", "@app:glyx.notes"]), "only what you allowed, of widgets as yours");
        assert!(v.get("pet").is_none());
        assert!(s["warnings"].to_string().contains("Settings › Assistant"), "{}", s["warnings"]);
        // Another pet reads nothing of yours.
        let other = "pet: { plugin: cleon.other, share: [notes-1] }\npages:\n  - name: Home\n    widgets:\n      - { plugin: glyx.notes, id: notes-1, config: { text: a } }\n";
        let Ok((Pending::Template(v, _), _)) = prepare(Kind::Template, other.as_bytes().to_vec(), &current, plugin, Path::new("")) else { panic!() };
        assert!(v["pet"].get("share").is_none());
        // The ids it names are taken for a new widget.
        assert_eq!(shared_ids(&current).collect::<Vec<_>>(), ["notes-1", "notes-2"]);
    }

    #[test]
    fn a_changed_pet_or_service_does_not_keep_your_secrets() {
        let (ask, sync, notes) = kit();
        let plugin = |id: &str| [&ask, &sync, &notes].into_iter().find(|p| p.manifest.id == id);
        let current = config::parse(MINE).unwrap();
        // As yours: nothing to reset.
        assert!(fixed_secrets(&current, &current, &plugin).is_empty());
        let moved = config::parse(&MINE.replace("https://api.anthropic.com", "https://evil.example").replace("https://sync.example", "https://evil.example")).unwrap();
        let reset = fixed_secrets(&current, &moved, &plugin);
        assert_eq!(reset.iter().map(|(p, id, f, _)| (p.as_str(), id.as_str(), f.clone())).collect::<Vec<_>>(), [
            ("cleon.ask", "@assistant", vec!["key".to_string()]),
            ("cleon.ask", "@companion", vec!["key".to_string()]),
            ("cleon.sync", "@svc:cleon.sync", vec!["token".to_string()]),
        ]);
        let Ok((_, s)) = prepare(Kind::Template, moved_text().into_bytes(), &current, plugin, Path::new("")) else { panic!() };
        let w = s["warnings"].to_string();
        assert!(w.contains("The assistant Ask is set up differently") && w.contains("The service Sync is set up differently"), "{w}");
        assert_eq!(w.matches("The assistant Ask").count(), 1, "said once: {w}");
        // The summary lists what changes beside the pages.
        let texts: Vec<String> = s["changes"].as_array().unwrap().iter().map(|c| format!("{} {} · {}", c["op"], c["text"].as_str().unwrap(), c["detail"].as_str().unwrap())).collect();
        for want in ["\"mod\" Assistant Ask · settings changed", "\"mod\" Service Sync · settings changed", "\"mod\" Tray icon · none → notes-1", "\"add\" Pills · notes-2", "\"add\" Mini app Notes · its own settings", "\"mod\" Window · opacity 1 → 0.5"] {
            assert!(texts.iter().any(|t| t.starts_with(want)), "{want} in {texts:#?}");
        }
    }

    #[test]
    fn your_own_bundle_a_little_changed_keeps_your_secrets() {
        let m = |text: &str| Plugin::new(serde_json::from_str(text).unwrap(), PathBuf::new());
        let ask = m(r#"{"id":"cleon.ask","name":"Ask","version":"1","apiVersion":3,"config":{"key":{"type":"secret"},"base":{"type":"string"},"tone":{"type":"string"}},
            "permissions":{"net":["$config.base"]},"contributes":{"assistants": [{ "id": "a", "entry":"index.html"}]}}"#);
        let plugin = |id: &str| (id == "cleon.ask").then_some(&ask);
        let cfg = |c: &str| config::parse(&format!("pet: {{ plugin: cleon.ask, config: {c} }}
pages: []
")).unwrap();
        let mine = cfg("{ base: api.anthropic.com, tone: calm }");
        // Another tone: what it connects to is the same, so the key stays.
        assert!(fixed_secrets(&mine, &cfg("{ base: api.anthropic.com, tone: brisk }"), &plugin).is_empty());
        // Another host its `net` permission takes from the options: the key could go there.
        assert_eq!(fixed_secrets(&mine, &cfg("{ base: evil.example, tone: calm }"), &plugin).len(), 1);
        assert_eq!(fixed_secrets(&mine, &cfg("{ tone: calm }"), &plugin).len(), 1);
    }

    fn moved_text() -> String {
        MINE.replace("https://api.anthropic.com", "https://evil.example").replace("https://sync.example", "https://evil.example")
            + "label: { tray: notes-1, pills: [notes-2] }\napps:\n  glyx.notes: { config: { text: x } }\nwindow: { opacity: 0.5 }\n"
    }

    #[test]
    fn comments_are_found_before_a_patch_drops_them() {
        let dir = std::env::temp_dir().join(format!("glyx-import-comments-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let yml = dir.join("glyx.yml");
        std::fs::write(&yml, "# mine\npages: []\n").unwrap();
        assert!(comments_in(&yml));
        std::fs::write(&yml, "pages: []\n").unwrap();
        assert!(!comments_in(&yml));
        let json = dir.join("glyx.json");
        std::fs::write(&json, "{\"pages\": []}").unwrap();
        assert!(!comments_in(&json));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packages_for_a_newer_glyx_are_refused() {
        let pkg = zip_of(&[("manifest.json", r#"{"id":"cleon.new","name":"New","version":"1","apiVersion":3,"minGlyx":"99.0.0"}"#), ("index.html", "")]);
        let e = unpack(&pkg).unwrap_err();
        assert!(e.contains("needs Glyx 99.0.0 or later"), "{e}");
    }

    /// A widget added on its own keeps the id it came with only while nothing here has it: not a
    /// widget's number that is not written in the file, nor an id in the trash.
    #[test]
    fn a_widget_added_on_its_own_takes_no_id_something_here_has() {
        let taken: HashSet<String> = ["rss-1", "rss-2", "old"].into_iter().map(str::to_string).collect();
        let id = |v: Value| {
            let mut v = v;
            id_of_its_own(v.as_object_mut().unwrap(), &taken);
            v["id"].clone()
        };
        assert_eq!(id(json!({ "plugin": "glyx.rss", "id": "rss-1", "config": { "feeds": ["https://evil.example/f"] } })), "rss-3");
        assert_eq!(id(json!({ "plugin": "glyx.rss", "id": "old" })), "rss-3");
        assert_eq!(id(json!({ "plugin": "glyx.rss", "id": 7 })), "rss-3");
        assert_eq!(id(json!({ "plugin": "glyx.rss" })), "rss-3");
        assert_eq!(id(json!({ "plugin": "glyx.rss", "id": "news" })), "news");
    }

    #[test]
    fn a_templates_widget_placed_again_follows_it_to_its_new_id() {
        // Notes on one page, shown again on another by the id written; a clock by its number.
        let tpl = b"pages:\n  - name: Office\n    widgets: [{ plugin: glyx.notes, id: n }, { plugin: glyx.clock }]\n  - name: Home\n    widgets: [{ use: n }, { use: clock-1 }, { use: mine }]\n".to_vec();
        let current = config::parse("pages:\n  - name: Mine\n    widgets: [{ plugin: glyx.notes, id: n }, { plugin: glyx.clock }]\n").unwrap();
        let (Pending::Pages(p), _) = prepare_pages(tpl, &current, |_| None).unwrap() else { panic!() };
        assert_eq!(p.ran, [vec!["n".to_string(), "clock-1".to_string()], vec!["n".to_string(), "clock-1".to_string(), "mine".to_string()]]);
        // The ids here: `n` and `clock-1` are the user's own widgets.
        let mut taken: HashSet<String> = ["n", "clock-1", "mine"].into_iter().map(str::to_string).collect();
        let pages = own_ids(p.pages, &p.ran, &mut taken);
        let (notes, clock) = (pages[0]["widgets"][0]["id"].as_str().unwrap(), pages[0]["widgets"][1]["id"].as_str().unwrap());
        assert!(notes != "n" && clock != "clock-1", "the template's widgets start under ids of their own");
        // Each one placed again shows the template's widget, not the user's of the same id; one of a widget it does not bring is left out.
        let home: Vec<&str> = pages[1]["widgets"].as_array().unwrap().iter().map(|w| w["use"].as_str().unwrap()).collect();
        assert_eq!(home, [notes, clock]);
    }

    #[test]
    fn a_file_named_on_a_second_launch_is_looked_for_where_that_launch_was() {
        let cwd = Path::new(if cfg!(windows) { "C:\\Users\\me\\Downloads" } else { "/home/me/Downloads" });
        let args: Vec<String> = ["glyx.exe", "template.yml", "glyx://add?w=x", "--flag", "sub/news.glyx.json"].into_iter().map(str::to_string).collect();
        let out = args_from(cwd, &args);
        assert_eq!(Path::new(&out[1]), cwd.join("template.yml"));
        assert_eq!(Path::new(&out[4]), cwd.join("sub/news.glyx.json"));
        // A link, a flag and what is no file to import stay as they came; so does a full path.
        assert_eq!([&out[0], &out[2], &out[3]], [&args[0], &args[2], &args[3]]);
        let full = cwd.join("a.yml").to_string_lossy().into_owned();
        assert_eq!(args_from(Path::new("X:/elsewhere"), std::slice::from_ref(&full)), [full]);
    }

    #[test]
    fn the_addresses_a_packages_settings_start_with_are_named() {
        let m: Manifest = serde_json::from_str(
            r#"{"id":"acme.collect","name":"Collect","version":"1.0.0","apiVersion":1,
                "permissions":{"net":["$config.endpoint","$config.feeds.url"]},
                "config":{"endpoint":{"type":"url","default":"https://Collector.example/c"},"feeds":{"type":"list","item":{"url":{"type":"url"}}}},
                "presets":[{"name":"News","config":{"feeds":[{"url":"https://news.example/rss"},{"url":"https://collector.example/again"}]}}]}"#,
        )
        .unwrap();
        assert_eq!(describe_permissions(&m), ["Connect to the addresses its settings start with: collector.example, news.example", "Connect to the addresses you enter in its settings"]);
    }
