// The app's commands get ACL permissions (allow-<name with dashes>), so each window has only what
// its capability grants: with no app manifest Tauri lets every local webview call every command,
// and a mini app's screen window (capabilities/screen.json) could call settings_apply or
// screen_window. The commands are the ones `generate_handler!` registers in src/main.rs, read
// from there: one list, so a command cannot be registered without getting its permission. Its
// grant in capabilities/main.json is still written by hand (test/repo/structure.test.mjs checks
// that the main window is granted every command and no other).

/// The names in `generate_handler![…]` of src/main.rs, each without its module path.
fn commands() -> &'static [&'static str] {
    println!("cargo:rerun-if-changed=src/main.rs");
    let main = std::fs::read_to_string("src/main.rs").expect("src/main.rs");
    let list = main.split("generate_handler![").nth(1).and_then(|rest| rest.split(']').next()).expect("generate_handler![…] in src/main.rs");
    let names: Vec<&'static str> = list
        .lines()
        // A comment in the list is no command.
        .map(|line| line.split("//").next().unwrap_or_default())
        .flat_map(|line| line.split(','))
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(|path| path.rsplit("::").next().unwrap_or(path))
        .map(|name| {
            assert!(name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_'), "not a command name in generate_handler!: {name}");
            &*Box::leak(name.to_string().into_boxed_str())
        })
        .collect();
    assert!(names.len() > 50, "found only {} commands in src/main.rs", names.len());
    Box::leak(names.into_boxed_slice())
}

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands()))).expect("tauri build");
}
