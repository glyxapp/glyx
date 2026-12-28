// node --test test/repo/structure.test.mjs
// The rules of docs/code-structure.md that a machine can check: where files go and how they are
// named, one copy of the shell's helpers, imports that resolve, the host's command names and
// error handling, and how large a file may grow. A rule broken on purpose gets an entry in an
// allowlist here, with its reason, rather than a quiet exception.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const rel = (p) => relative(ROOT, p).split(sep).join("/");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/** Every file under `dir` (relative to the repo), skipping build output. */
function files(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", "target", "gen", ".git"].includes(e.name)) walk(p);
      } else out.push(rel(p));
    }
  };
  walk(join(ROOT, dir));
  return out;
}
const lines = (text) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
/** A Rust file's code: up to its `#[cfg(test)]` module; a `tests.rs` has none. */
const rustCode = (p, text) => (p.endsWith("/tests.rs") ? "" : text.split(/^#\[cfg\(test\)\]$/m)[0]);

const SHELL = files("src").filter((p) => p.endsWith(".js"));
/** The modules `entry` loads before it runs (its static imports, and theirs): path -> who imports it. */
function staticGraph(entry) {
  const graph = new Map();
  const walk = (p, from) => {
    if (graph.has(p)) return;
    graph.set(p, from);
    for (const m of read(p).matchAll(/^import (?:[^"]*? from )?"(\.[^"]+)";$/gm)) walk(posix.join(posix.dirname(p), m[1]), p);
  };
  walk(entry, null);
  return graph;
}
// The host, and the crates of its workspace (the sync server, src-tauri/crates/sync-server): their sources only.
const RUST = [...files("src-tauri/src"), ...files("src-tauri/crates").filter((p) => /^src-tauri\/crates\/[^/]+\/src\//.test(p))].filter((p) => p.endsWith(".rs"));

test("nothing but the app ships: no tests or tooling in src/, sdk/ or plugins/", () => {
  // These three folders go into the installer as they are (frontendDist, resources).
  const stray = ["src", "sdk", "plugins"].flatMap(files)
    .filter((p) => /\.(test|spec)\.[cm]?js$|(^|\/)(fixtures?|__tests__|test)\//.test(p) || /\.(map|log|tmp)$/.test(p));
  assert.deepEqual(stray, [], "tests go in test/, tools in tools/ (docs/code-structure.md §1.1)");
});

test("file names are kebab-case", () => {
  // Names fixed by convention elsewhere: the design doc's (and its English), a folder's README.md (which GitHub
  // shows under its file list, as docs/brand's), and the fonts' licences as their authors name them.
  const allowed = (p) => p === "docs/DESIGN.md" || p === "docs/DESIGN.en.md" || /^docs\/([a-z0-9-]+\/)+README\.md$/.test(p) || /^sdk\/fonts\/OFL-[a-z0-9-]+\.txt$/.test(p);
  const bad = ["src", "sdk", "plugins", "docs", "test"].flatMap(files)
    .filter((p) => !allowed(p))
    .filter((p) => p.split("/").some((part) => !/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*$/.test(part)));
  assert.deepEqual(bad, [], "smart-layout.js, not smartlayout.js or smartLayout.js (§1.2)");
});

test("the shell's helpers are not copied: each lives in one module", () => {
  // form.js keeps its own h(): the web configurator loads that file alone (§1.1).
  const HOME = { h: ["src/dom.js", "src/form.js"], icon: ["src/dom.js"], svgIcon: [], modal: ["src/dialog.js"], ask: ["src/dialog.js"], toast: ["src/dialog.js"] };
  const copies = SHELL.flatMap((p) => Object.entries(HOME)
    .filter(([name, home]) => !home.includes(p) && new RegExp(String.raw`^(export )?function ${name}\(`, "m").test(read(p)))
    .map(([name]) => `${p}: ${name}()`));
  assert.deepEqual(copies, [], "import h and icon from dom.js, modal, ask and toast from dialog.js");
});

test("every import of the shell resolves to an export, and is used", () => {
  const exportsOf = (text) => new Set([
    ...[...text.matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map((m) => m[1]),
    ...[...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop())),
  ]);
  const problems = [];
  for (const p of SHELL) {
    const text = read(p);
    for (const m of text.matchAll(/^import \{([^}]*)\} from "(\.[^"]+)";$/gm)) {
      const target = rel(resolve(ROOT, dirname(p), m[2]));
      let exported;
      try {
        exported = exportsOf(read(target));
      } catch {
        problems.push(`${p}: no module ${m[2]}`);
        continue;
      }
      const rest = text.replace(m[0], "");
      for (const raw of m[1].split(",").map((x) => x.trim()).filter(Boolean)) {
        const [name, alias = name] = raw.split(/\s+as\s+/);
        if (!exported.has(name)) problems.push(`${p}: ${m[2]} exports no ${name}`);
        if (!new RegExp(String.raw`\b${alias}\b`).test(rest)) problems.push(`${p}: ${alias} is imported and not used`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("a module loaded when first used (import()) is there, and has what is taken from it", () => {
  const exportsOf = (text) => new Set([
    ...[...text.matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map((m) => m[1]),
    ...[...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop())),
  ]);
  const problems = [];
  let found = 0;
  for (const p of SHELL) {
    const text = read(p);
    const target = (spec) => rel(resolve(ROOT, dirname(p), spec));
    const has = (spec, name) => {
      let ex;
      try {
        ex = exportsOf(read(target(spec)));
      } catch {
        return problems.push(`${p}: no module ${spec}`);
      }
      if (name && !ex.has(name)) problems.push(`${p}: ${spec} exports no ${name}`);
    };
    for (const m of text.matchAll(/\bimport\("(\.[^"]+)"\)/g)) (found++, has(m[1]));
    // import("./x.js").then((m) => m.name(...)), and main.js's lazy(() => import("./x.js")) used as
    // xJs().then((m) => m.name), xJs.loaded()?.then((m) => m.name), (await xJs()).name and const { a, b } = await xJs().
    for (const m of text.matchAll(/\bimport\("(\.[^"]+)"\)\.then\(\((\w+)\) => \2\.(\w+)/g)) has(m[1], m[3]);
    for (const [, name, spec] of text.matchAll(/const (\w+) = lazy\(\(\) => import\("(\.[^"]+)"\)\);/g)) {
      for (const m of text.matchAll(new RegExp(String.raw`\b${name}(?:\(\)|\.loaded\(\)\?)\.then\(\((\w+)\) => \1\.(\w+)`, "g"))) has(spec, m[2]);
      for (const m of text.matchAll(new RegExp(String.raw`\(await ${name}\(\)\)\.(\w+)`, "g"))) has(spec, m[1]);
      for (const m of text.matchAll(new RegExp(String.raw`const \{([^}]+)\} = await ${name}\(\)`, "g"))) for (const n of m[1].split(",")) has(spec, n.trim());
    }
  }
  assert.ok(found >= 8, "the shell's lazy modules were found");
  assert.deepEqual(problems, []);
  // The first paint does not load them (DESIGN.md §14): main.js and extensions.js import none of them up front.
  const lazyOnes = ["settings", "app-settings", "layout-edit", "lab", "gallery", "import-ui", "palette", "launcher", "tab-menu"];
  for (const p of ["src/main.js", "src/extensions.js"]) {
    const stat = [...read(p).matchAll(/^import \{[^}]*\} from "\.\/([\w-]+)\.js";$/gm)].map((m) => m[1]);
    assert.deepEqual(stat.filter((x) => lazyOnes.includes(x)), [], `${p} loads them when first used`);
  }
  // Nor does a module main.js imports up front bring one along (extensions.js → add-size.js → lab.js did).
  const upFront = staticGraph("src/main.js");
  const dragged = [...upFront].filter(([p]) => lazyOnes.includes(posix.basename(p, ".js"))).map(([p, from]) => `${p} (from ${from})`);
  assert.deepEqual(dragged, [], "a module of the first paint imports them statically");
});

test("index.html preloads every module of the first paint, and no other", () => {
  // A module is asked for when the one importing it has been read: without the list, the 40 files
  // main.js needs come in as many rounds as the graph is deep. A module that left the graph (now
  // loaded when first used) and stayed here would be fetched at every start for nothing.
  const html = read("src/index.html");
  const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => posix.join("src", m[1]));
  const graph = [...staticGraph("src/main.js").keys()].filter((p) => p !== "src/main.js");
  assert.equal(new Set(listed).size, listed.length, "a module is listed twice");
  assert.deepEqual([...listed].sort(), graph.sort(), "<link rel=\"modulepreload\"> in src/index.html = the modules main.js imports statically");
  assert.ok(html.indexOf("modulepreload") < html.indexOf('<script type="module" src="main.js">'), "before the script that needs them");
});

/** The commands main.rs registers, as `module::name`. */
const COMMANDS = (() => {
  const list = read("src-tauri/src/main.rs").match(/generate_handler!\[([\s\S]*?)\]/)[1];
  return list.split(",").map((s) => s.trim()).filter(Boolean);
})();

test("Tauri commands are named <domain>_<verb>", () => {
  const verbFirst = COMMANDS.map((c) => c.split("::").pop())
    .filter((n) => /^(get|set|open|close|list|delete|remove|create|add|show|load|save|read|write|fetch|start|stop)_/.test(n));
  assert.deepEqual(verbFirst, [], "layout_get, not get_layout (§1.2)");
});

test("every command the shell invokes is registered", () => {
  const known = new Set(COMMANDS.map((c) => c.split("::").pop()));
  // Plugin commands of Tauri itself (plugin:…) are not the app's.
  const unknown = SHELL.flatMap((p) => [...read(p).matchAll(/\binvoke\(\s*"([a-z0-9_]+)"/g)].map((m) => `${p}: ${m[1]}`))
    .filter((x) => !known.has(x.split(": ")[1]));
  assert.deepEqual(unknown, [], "renamed or removed in main.rs, still invoked here");
});

test("each window may call only the commands its capability grants", () => {
  // build.rs gives the commands ACL permissions; without one there, Tauri lets any local webview
  // call it, and one missing from main.json is refused in the main window at run time.
  const names = COMMANDS.map((c) => c.split("::").pop());
  // build.rs reads the commands from generate_handler! in main.rs: no second list to keep in step.
  const build = read("src-tauri/build.rs");
  assert.ok(build.includes(`read_to_string("src/main.rs")`) && build.includes(`"generate_handler!["`) && !/&\[&str\] = &\[/.test(build), "build.rs takes its commands from main.rs");
  assert.ok(names.every((n) => /^[a-z0-9_]+$/.test(n)), "a name build.rs would refuse");
  const allow = (n) => `allow-${n.replace(/_/g, "-")}`;
  const main = JSON.parse(read("src-tauri/capabilities/main.json")).permissions.filter((p) => p.startsWith("allow-"));
  assert.deepEqual([...main].sort(), names.map(allow).sort(), "capabilities/main.json grants the main window every command");
  // A mini app's screen window: events, and plugin_call bound to its widget (screen.rs, bridge.rs).
  // Events only to a window it names (emit-to, never a broadcast emit), and listening for its own.
  assert.deepEqual(JSON.parse(read("src-tauri/capabilities/screen.json")).permissions, ["core:event:allow-listen", "core:event:allow-unlisten", "core:event:allow-emit-to", "allow-plugin-call"]);
  const said = ["src/screen-window.js", "src/screen-calls.js"].flatMap((p) => [...read(p).matchAll(/\b(emit|emitTo)\(/g)].map((m) => m[1]));
  assert.ok(said.length && said.every((x) => x === "emitTo"), "a screen window says things with emitTo only (screen.json)");
  const invoked = ["src/screen-window.js", "src/screen-calls.js"].flatMap((p) => [...read(p).matchAll(/\binvoke\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(invoked)], ["plugin_call"], "the screen window invokes only what screen.json grants");
});

test("only Tauri commands may take too many arguments", () => {
  // A command's parameters are the fields of what the shell sends; anything else takes a struct (§1.3).
  const bad = [];
  for (const p of RUST) {
    const ls = read(p).split("\n");
    ls.forEach((l, i) => {
      if (!l.includes("allow(clippy::too_many_arguments)")) return;
      let j = i - 1;
      while (j >= 0 && /^\s*\/\//.test(ls[j])) j--;
      if (!/^\s*#\[tauri::command(\(async\))?\]/.test(ls[j] || "")) bad.push(`${p}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("a command that builds a window is async", () => {
  // A sync command runs on the main thread; building a window there waits for that thread on
  // Windows (WebView2) and the whole app hangs (screen.rs screen_window).
  const sync = RUST.flatMap((p) => read(p).split("#[tauri::command]").slice(1).map((chunk) => [p, chunk]))
    // The command's own body: up to the first `}` at the start of a line.
    .filter(([, c]) => /^\s*pub fn /.test(c) && /WebviewWindowBuilder/.test(c.split(/\n\}/)[0]))
    .map(([p, c]) => `${p}: ${c.match(/pub fn (\w+)/)[1]}`);
  assert.deepEqual(sync, [], "make it `pub async fn`");
});

test("a command runs off the main thread unless it is named here", () => {
  // A sync command runs on the main thread, and every window freezes while it works: a write of
  // glyx.yml takes a backup snapshot of every plugin's data with it, a reload reads every
  // manifest again (settings/mod.rs, `WRITE`), and a read of a file, the registry or Credential
  // Manager takes as long as the disk or an antivirus makes it. `#[tauri::command(async)]` (or an
  // `async fn`) runs it off that thread, and is the rule; the exceptions only read or change
  // what Glyx holds in memory, and each has its reason.
  const commands = RUST.flatMap((p) => {
    const s = read(p);
    return [...s.matchAll(/#\[tauri::command(\(async\))?\]\s*(?:(?:\/\/[^\n]*|#\[[^\]\n]*\])\s*)*pub (async )?fn (\w+)/g)]
      .map((m) => ({ name: m[3], async: Boolean(m[1] || m[2]), at: p }));
  });
  assert.ok(commands.length > 50, `found only ${commands.length} commands`);
  const SYNC = {
    window_action: "moves and sizes the window it was called from, in the order the calls came",
    frame_closed: "must be done before a later call of the frame that takes its place",
    clipboard_write: "the clipboard is the UI thread's",
    gallery_open: "hands a link to the shell, as the single-instance callback does on this thread",
    net_state: "a flag", pill_alert: "posts to the overlay's thread", screen_log: "one log line", update_status: "a copy of the status",
    app_pending: "takes what waits in memory", view_pending: "takes what waits in memory",
    import_pending: "takes what waits in memory", import_cancel: "drops what waits in memory",
    lab_plugins: "names from the running config", gallery_installed: "names from the running config",
    pet_through: "lets the pointer through the pet's window or not, in the order the calls came",
  };
  const gone = Object.keys(SYNC).filter((n) => !commands.some((c) => c.name === n));
  assert.deepEqual(gone, [], "a command named in SYNC is gone: take it off the list");
  const sync = commands.filter((c) => !c.async && !(c.name in SYNC)).map((c) => `${c.at}: ${c.name}`);
  assert.deepEqual(sync, [], "mark it #[tauri::command(async)], or name it in SYNC with the reason it may hold the main thread");
  const both = commands.filter((c) => c.async && c.name in SYNC).map((c) => c.name);
  assert.deepEqual(both, [], "async now: take it off SYNC");
});

test("a static is for what the process has one of, and each is named here", () => {
  // What depends on the running config or on a data folder is a field of AppState or Runtime
  // (state.rs), where a test can have two side by side: the rate limits (limit.rs), the catalogs
  // read, the skins packages bring. A static stays for what there is one of in the process: a
  // window, a hook, the updater, what was asked on the command line, the lock of a file (keyed
  // by its path), a counter for names. A new one is added here with which of those it is.
  const STATICS = {
    "app_launch.rs": { PENDING: "the app asked for on the command line", SHELL_UP: "whether the one main window's page is up", VIEW: "the view asked for on the command line", REMOVED: "shortcuts being removed, one run at a time" },
    "backup.rs": { INDEX_TURN: "one read, change and write of backups.json at a time" },
    "bridge.rs": { NONE_SAVED: "a constant null to borrow" },
    "developer.rs": { ON: "Developer mode, one switch of the computer's that every webview reads" },
    "device_options.rs": { WRITE: "one write of device-config.json at a time" },
    "label.rs": { BRAND: "the mark of the one tray icon and main window" },
    "locations.rs": { CONFIG_HELD: "folders being moved, by path", READ_ONLY: "folders that take no writes, by path" },
    "overlay/mod.rs": { GLOBAL: "the one overlay thread", LOCAL: "that thread's windows" },
    "overlay/pills.rs": { ON_CHANGE: "the overlay's one listener" },
    "overlay/fade.rs": { FADED_PILL: "the one pill that thread has faded" },
    "motion.rs": { WINDOWS: "what Windows said of its animation effects, one setting for the session", TOLD: "what every webview of the process was told of it" },
    "packs.rs": { S: "downloads running and folder sizes, by pack and by path", L: "the list built into the exe" },
    "plugin_updates.rs": { FOUND: "what the catalogs listed at the last check, one list for the app" },
    "prefs.rs": { UNREADABLE: "prefs files that could not be read, by path", WRITING: "one write of a prefs file at a time" },
    "pet_window.rs": { GEN: "a counter of the one pet window's openings" },
    "overlay/bar.rs": { HOOK: "that thread's one hook on the front window" },
    "rollback.rs": { ONCE: "the one main window's page being up, said once a run" },
    "screen.rs": { PLACES: "windows by label", BOUND: "windows by label", GEN: "a counter", OPENING: "windows by label", CLOSING: "windows by label", CANCELLED: "windows by label", COUNT: "a counter for names" },
    "settings/backups.rs": { RUN_LEFT: "what a widget's last small edit left in a config file, by path" },
    "settings/mod.rs": { WRITE: "one write of glyx.yml at a time", DOOMED: "secrets of the user's Credential Manager waiting to go" },
    "shutdown.rs": { APP: "the app, for the one window that hears Windows end the session" },
    "svc/ai_usage/claude_account.rs": { LAST_RENEW: "one run of the user's Claude Code CLI at a time" },
    "svc/keys.rs": { COUNTER: "the one keyboard hook", TRACKER: "its thread's state" },
    "svc/git/mod.rs": { LOCKS: "one change to a repository at a time, by its folder" },
    "svc/git/run.rs": { FOUND: "the git program of this computer, found once beside its launcher" },
    "svc/git/repos.rs": { FILE_LOCK: "one reader and writer of git-repos.json at a time" },
    "svc/lock/mod.rs": { LOCKS: "the apps' locks, open or not, which a new run starts closed" },
    "access.rs": { ALL: "the grants and the access log of each data folder, one file each, written under one lock" },
    "bridge/lan.rs": { O: "which plugin started each transfer of the one LAN endpoint of the process" },
    "svc/lan_drop/mod.rs": { L: "the one LAN endpoint of the computer: one port, LocalSend's, whatever the config" },
    "svc/netwatch/mod.rs": { W: "the network watch: one thread reading the network for the whole process, whatever the config" },
    "svc/netwatch/lan.rs": { CACHE: "the names of the devices of the network this computer is on, found for 10 minutes whatever asks" },
    "svc/netwatch/speed.rs": { S: "the one speed test of the computer: one runs at a time, and its numbers are asked for while it runs" },
    "svc/netwatch/tools.rs": { LAST: "the address the Internet sees this computer at, asked for by a click and kept 2 minutes" },
    "svc/media.rs": { THUMB: "the cover of what Windows plays now", MANAGER: "the one media session manager" },
    "svc/net.rs": { CRYPTO: "the TLS provider, set once" },
    "svc/otp/book.rs": { BOOK: "the Authenticator's accounts, as Credential Manager has them" },
    "svc/seal.rs": { KEY: "this computer's data key, read from Credential Manager once", TEST_KEY: "a test's stand-in for it, one per thread", TEST_ALSO: "a test's keys of recovery keys brought in, one list per thread" },
    "svc/secret.rs": { ROOT: "the name secrets are kept under", KEY: "the key of this run's stand-ins" },
    "svc/storage/write.rs": { N: "a counter for temp file names" },
    "svc/sync/folder/place/testing.rs": { LAST: "tests only: a counter for the test places' names", MADE: "tests only: the in-memory places a test made, by number", IDS: "tests only: a counter for them" },
    "svc/sync/folder/place/remote_tests.rs": { SPOTS: "tests only: a counter for the remote test folders' names" },
    "updater.rs": { STATUS: "the one updater", PENDING: "the update it found" },
    "window.rs": { RETURN: "the one main window", TOLD: "the one main window", SEEN: "the one main window", MINIMIZED: "the one main window", ON_SEEN: "the one tray item that says it", ON_RECEIVE: "the one tray switch of receiving on the LAN" },
  };
  const found = [];
  for (const p of files("src-tauri/src").filter((p) => p.endsWith(".rs") && !p.endsWith("/tests.rs"))) {
    // Up to the file's own tests (`mod tests { … }` at its end; `mod tests;` is another file).
    const code = read(p).split(/^#\[cfg\(test\)\]\r?\nmod tests \{/m)[0];
    for (const m of code.matchAll(/^\s*(?:pub(?:\(crate\))? )?static ([A-Z_]+):/gm)) found.push([p.replace("src-tauri/src/", ""), m[1]]);
  }
  assert.ok(found.length > 20, `found only ${found.length} statics`);
  const unnamed = found.filter(([p, n]) => !STATICS[p]?.[n]).map(([p, n]) => `${p}: ${n}`);
  assert.deepEqual(unnamed, [], "keep it in AppState (state.rs), or name it in STATICS with what the process has one of");
  const gone = Object.entries(STATICS).flatMap(([p, names]) => Object.keys(names).filter((n) => !found.some(([q, m]) => q === p && m === n)).map((n) => `${p}: ${n}`));
  assert.deepEqual(gone, [], "a static named in STATICS is gone: take it off the list");
});

test("every window Glyx builds has the same browser arguments", () => {
  // WebView2 refuses a second webview on the same data folder with other arguments (0x8007139F).
  // window.rs browser_args: tauri.conf.json's, and the proxy the WebView goes out through.
  const built = RUST.filter((p) => /WebviewWindowBuilder::(new|from_config)/.test(read(p)));
  const bare = built.filter((p) => !/additional_browser_args(\(&| = Some\()(crate::window::)?browser_args\(/.test(read(p)));
  assert.ok(built.length >= 3);
  assert.deepEqual(bare, [], "give the window window::browser_args (screen.rs)");
});

test("the WebView goes out through the host's proxy only, and does not prerender", () => {
  // A plugin page's CSP does not govern `<link rel="preconnect">` or `<link rel="prerender">`
  // (docs/DESIGN.md §12, egress.rs; tools/smoke/egress.mjs tries it in the app). The proxy, for
  // every window: nothing but this computer's own pages is reached without it.
  assert.match(read("src-tauri/src/window.rs"), /fn browser_args[\s\S]{0,900}egress\.browser_args\(/);
  const egress = read("src-tauri/src/egress.rs");
  assert.match(egress, /"--proxy-server=http:\/\/127\.0\.0\.1:\{\} --proxy-bypass-list=<-loopback>\{direct\}"/);
  // Every webview tells the proxy what its pages ask for, or its pages reach no site.
  assert.match(read("src-tauri/src/webview_menu.rs"), /on_webview_ready\(\|wv\| \{[^}]*crate::egress::watch\(&wv\);/);
  // No prerender: WebView2 does not tell of the request one makes, so the proxy would let it
  // through to a host a page asked for. One --enable-features, as the last one is the one that counts.
  const args = JSON.parse(read("src-tauri/tauri.conf.json")).app.windows.find((w) => w.label === "main").additionalBrowserArgs;
  assert.deepEqual(args.match(/--enable-features=\S+/g), ["--enable-features=NoStatePrefetchHoldback"]);
  // A tool that starts Glyx adds browser arguments of its own (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS):
  // one that names features to turn on would take that one's place.
  const tools = files("tools").filter((p) => p.endsWith(".mjs") && /--enable-features=/.test(read(p)));
  assert.deepEqual(tools, [], "a tool's --enable-features would replace the app's");
});

test("every window Glyx builds takes WebRTC away from all its frames", async () => {
  // A plugin page's CSP does not cover RTCPeerConnection, whose STUN/TURN servers it names itself
  // (window.rs NO_WEBRTC). The main window is built in code for it (`create: false`).
  const main = JSON.parse(read("src-tauri/tauri.conf.json")).app.windows.find((w) => w.label === "main");
  assert.equal(main.create, false, "the main window is built in window::setup, with NO_WEBRTC");
  const built = RUST.filter((p) => /WebviewWindowBuilder::(new|from_config)/.test(read(p)));
  const bare = built.filter((p) => !/initialization_script_for_all_frames\((crate::window::)?NO_WEBRTC\)/.test(read(p)));
  assert.ok(built.length >= 2);
  assert.deepEqual(bare, [], "give the window .initialization_script_for_all_frames(NO_WEBRTC)");
  // The script itself, on a page's globals.
  const js = read("src-tauri/src/window.rs").match(/NO_WEBRTC: &str = r#"([\s\S]*?)"#;/)[1];
  const { runInNewContext } = await import("node:vm");
  const page = { RTCPeerConnection() {}, webkitRTCPeerConnection() {}, RTCDataChannel() {}, RTCSessionDescription() {}, fetch() {}, Request() {} };
  page.globalThis = page;
  runInNewContext(js, page);
  assert.deepEqual(Object.keys(page).filter((k) => k !== "globalThis").sort(), ["Request", "fetch"]);
});

test("the host turns plain errors into INTERNAL with .or_internal()", () => {
  // error.rs is where `or_internal` is written that way, once.
  const old = RUST.filter((p) => p !== "src-tauri/src/error.rs").flatMap((p) => read(p).split("\n").map((l, i) => [p, i + 1, l]))
    .filter(([, , l]) => /map_err\(\|(\w+)\| CallError::internal\(\1\.to_string\(\)\)\)|map_err\(CallError::internal\)/.test(l))
    .map(([p, n]) => `${p}:${n}`);
  assert.deepEqual(old, [], "use error::OrInternal (§1.3)");
});

test("every plugin frame is sandboxed alike: scripts and forms, never the same origin; a form goes nowhere", () => {
  // A <form> submits only with allow-forms, so a plugin's form heard nothing before (Portfolio's
  // Save did nothing); the CSP of a plugin's pages keeps every form from being sent anywhere.
  const frames = SHELL.flatMap((p) => [...read(p).matchAll(/sandbox(?:: |", )"([^"]*)"/g)].map((m) => [p, m[1]]));
  assert.ok(frames.length >= 7, "the plugin frames were found");
  assert.deepEqual(frames.filter(([, v]) => v !== "allow-scripts allow-forms"), []);
  assert.match(read("src-tauri/src/protocol.rs"), /form-action 'none'/);
});

test("no file grows past its size", () => {
  // Over the limit today, with a ceiling so they do not grow while they wait to be split
  // (docs/code-structure.md §2). Lower a ceiling when a file shrinks; raise one only on purpose.
  const CEILING = {
    "src/main.js": 1823, // full screen and Auto-hide the title bar are title-bar.js; +7 for Esc leaving full screen when nothing else takes it; +2 for a card's status, so Add widget opens the drawer only for one that needs setup; +31 for the plugins' updates in the update bar (Show, a count beside Glyx's own); +1 for a widget's way to Settings › Permissions, +4 for the shell's words in Vietnamese (src/i18n.js), +2 for a mini app's name in the UI's language; the dashboard: the page, its cards and the bridge to their pages; focus, the drags and the tabs are focus.js, card-drag.js and tabs.js, a frame's lifecycle frame-session.js
    "src/settings.js": 1562, // +5 for a size typed in the drawer (custom-size.js); +25 for a widget placed again on another page (docs/profiles.md §6.3): the drawer sizes, moves and removes the card shown, Add widget lists them (widget-again.js); +7 for Add widget done without the drawer unless a required option is empty, the drawer then at that field, and Remove as a button beside Actions; +3 for a card's and a widget's way to its plugin's detail page (plugin-detail.js), +3 for adding a glyx.org setup from it; +1 for a setup chip's hover grace (0341a94); +13 for Remove asking in the drawer's footer, where More was clicked; +1 for the way to Settings › Permissions; the widget's drawer and the Settings window's shell; +4 for its words in Vietnamese (src/i18n.js)
    "sdk/glyx-sdk.js": 3670, // +3 for Esc in a focused card's page; +1 for host.git, the Git app's (docs/git-app.md); +1 for lan.preview, a received picture shown in a conversation (docs/lan-drop.md §6.7); +7 for host.permissions (a permission asked back) and lan.askReceive / stopReceiving (DESIGN.md §4.3); +121 for fitting a narrow frame: a block that spills while the page does not grow, the squeeze step, the check of what still spills (auditFit, the `overflow` message), rows that scroll across (.g-scroll-x) (docs/responsive.md §2); +81 for host.lan, the LAN's calls, pairing, messages, sharing by link, dropped files sent in pieces, and their one long poll (docs/lan-drop.md §6.7); +86 for host.ui, a screen's focus kept across a redraw, ARIA tabs and a live region (docs/sdk-kit.md §2); +40 for host.states.write, several states in one save (docs/sync.md §7.10); +30 for a state's `devices`, by "sync", `merge`, host.device and host.sync (docs/sync.md §11); one script on purpose: a plugin page loads it with one <script>; +100 for pets (docs/extension-kinds.md §4), +80 for visibility, the watchdog's pong and errors to the host, +20 for state loads retried while the data folder cannot be read, +240 for tables (docs/data-tables.md §8: rows checked and queried as the host does), +150 for their totals per group and host.format (docs/sdk-kit.md §1); the charts are a script of their own
    "src-tauri/src/overlay/mod.rs": 1705, // to split: the GDI drawing from the pill windows
  };
  const RUST_CODE = 1500;
  const JS = 1500;
  const over = [];
  for (const p of RUST) {
    const n = lines(rustCode(p, read(p)));
    if (n > (CEILING[p] ?? RUST_CODE)) over.push(`${p}: ${n} lines of code > ${CEILING[p] ?? RUST_CODE}`);
  }
  for (const p of [...SHELL, ...files("sdk").filter((x) => x.endsWith(".js"))]) {
    const n = lines(read(p));
    if (n > (CEILING[p] ?? JS)) over.push(`${p}: ${n} lines > ${CEILING[p] ?? JS}`);
  }
  for (const p of Object.keys(CEILING)) assert.ok(statSync(join(ROOT, p)).isFile(), `${p} in CEILING no longer exists`);
  assert.deepEqual(over, [], "split it into modules (§1.2)");
});

test("no line of the shell grows past its length", () => {
  // A ceiling on lines alone made a file at its ceiling grow sideways (main.js had lines of 300
  // to 650 characters). A line of the shell is at most LINE characters; the files below had
  // longer ones when the rule came (2026-11-24) and keep their longest until someone is in them
  // anyway: lower a number when a file's lines are broken, never raise one.
  const LINE = 200;
  const LONGEST = {
    "src/themes/weather.js": 203,
    "src/import-ui.js": 217,
    "src/themes/index.js": 218,
    "src/app-icons.js": 219,
    "src/moments-settings.js": 228,
    "src/jump-list.js": 238,
    "src/plugins-settings.js": 244,
    "src/screen-calls.js": 275,
    "src/lab.js": 284,
    "src/settings.js": 289,
    "src/layout-edit.js": 298,
    "src/pet-settings.js": 344,
    "src/app-settings.js": 263,
    "src/themes/deco.js": 481, // the skins' drawings: SVG paths written out
  };
  const longest = (p) => Math.max(...read(p).split(/\r?\n/).map((l) => l.length));
  const over = SHELL.filter((p) => longest(p) > (LONGEST[p] ?? LINE)).map((p) => `${p}: a line of ${longest(p)} characters > ${LONGEST[p] ?? LINE}`);
  assert.deepEqual(over, [], "break the line");
  const slack = Object.keys(LONGEST).filter((p) => !SHELL.includes(p) || longest(p) <= LINE);
  assert.deepEqual(slack, [], "its lines fit now (or it is gone): take it off LONGEST");
});

test("main.js re-sends the screens' context when a command changes the hidden frames", () => {
  // run-command.js starts and drops hidden frames through deps.syncHeadless; an open screen's
  // `runner` flag depends on them, and screens hear it again only through contextPanel().
  const main = read("src/main.js");
  const deps = main.match(/extensionsHost\(\{[\s\S]*?\n\}\);/)?.[0] ?? "";
  assert.match(deps, /syncHeadless: \(\) => \(syncHeadless\(\), contextPanel\(\)\)/, "extensionsHost gets syncHeadless followed by contextPanel");
});
