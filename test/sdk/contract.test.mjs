// node --test test/sdk/contract.test.mjs
// glyx-sdk.d.ts is the contract third-party plugins are written to (DESIGN.md §4.4): it must say
// what glyx-sdk.js really has, every call the SDK makes must have someone to answer it (the shell
// or bridge.rs plugin_call), and every error code a plugin can get must be one ErrorCode names.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import vm from "node:vm";

const ROOT = resolve(import.meta.dirname, "../..");
// As LF, whatever the checkout wrote (core.autocrlf): the patterns below name line ends.
const read = (p) => readFileSync(join(ROOT, p), "utf8").replaceAll("\r\n", "\n");
const SDK = read("sdk/glyx-sdk.js");
const DTS = read("sdk/glyx-sdk.d.ts");

/** `host` as the SDK makes it, in a bare page. */
function sdkHost() {
  const el = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, toggleAttribute() {} });
  const win = {
    console, navigator: { language: "en" }, AbortController,
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener() {}, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0,
  };
  win.window = win;
  win.parent = { postMessage() {} };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  return win.host;
}

/** The members of interface `name` in the .d.ts: its own, not those of the objects inside it. */
function members(name) {
  const start = DTS.indexOf(`export interface ${name} {`);
  assert.ok(start >= 0, `${name} in glyx-sdk.d.ts`);
  const out = new Set();
  let depth = 0;
  for (const line of DTS.slice(start).split("\n").slice(1)) {
    if (depth === 0 && /^\}/.test(line)) break;
    if (depth === 0) {
      const m = /^  (?:readonly )?([A-Za-z_$][\w$]*)\??(?:<[^>]*>)?[(:]/.exec(line);
      if (m) out.add(m[1]);
    }
    // Braces outside comments and strings open and close the objects inside the interface.
    const code = line.replace(/\/\/.*$|\/\*.*?\*\/|^\s*\*.*$|"[^"]*"|`[^`]*`/g, "");
    for (const c of code) depth += c === "{" ? 1 : c === "}" ? -1 : 0;
  }
  return out;
}

// In the SDK for Glyx's own widgets, left out of the contract on purpose.
const INTERNAL = {
  aiUsageSetup: "glyx.ai-usage only: the host refuses it to other packages (it changes Claude Code's settings.json)",
  aiUsageSignIn: "glyx.ai-usage only, as aiUsageSetup",
  aiUsageRenew: "glyx.ai-usage only: it spends the user's quota",
  claudeAuth: "glyx.claude-mode only: the host refuses it to other packages (it puts an API key in Claude Code's settings.json or the user's Windows variables)",
  claudeSessions: "glyx.claude-code only: the host refuses it to other packages (it changes Claude Code's settings.json)",
  capture: "glyx.mic-camera only: the host refuses it to other packages (which programs listen or watch)",
  ambient: "glyx.weather only: the shell listens to no other widget's weather",
  lock: "Glyx's own apps only: an app's lock asks Windows Hello in Glyx's name",
  git: "glyx.git only: the host refuses it to other packages (it runs the git program in the folders the user added)",
  netinfo: "glyx.network only: the host refuses it to other packages (what the network did, later its processes and devices)",
  otp: "glyx.authenticator only: the host refuses it to other packages (the secrets of the user's two-step sign-ins)",
};

test("every host member the SDK has is in glyx-sdk.d.ts, and the other way round", () => {
  const sdk = new Set(Object.getOwnPropertyNames(sdkHost()));
  const typed = members("GlyxHost");
  const untyped = [...sdk].filter((k) => !typed.has(k) && !INTERNAL[k]);
  const missing = [...typed].filter((k) => !sdk.has(k));
  assert.deepEqual(untyped, [], "add them to GlyxHost (or to INTERNAL here, with why)");
  assert.deepEqual(missing, [], "typed but not in glyx-sdk.js");
  for (const k of Object.keys(INTERNAL)) {
    assert.ok(sdk.has(k), `${k} is still in the SDK for Glyx's own widgets`);
    assert.ok(!typed.has(k), `${k} stays out of the contract`);
  }
});

test("every on… of host returns a function that stops it", () => {
  const host = sdkHost();
  const subs = [
    () => host.onRefresh(() => {}), () => host.onTheme(() => {}), () => host.onSize(() => {}), () => host.onDrop(() => {}),
    () => host.onPanelResult(() => {}), () => host.onVisibility(() => {}), () => host.onTick("minute", () => {}),
    () => host.storage.onChange(() => {}), () => host.alarm.on(() => {}), () => host.video.onState(() => {}),
    () => host.packs.onChange(() => {}), () => host.actions.on("a", () => {}), () => host.items.on("i", () => {}),
    () => host.commands.on("c", () => {}), () => host.pet.onCursor(() => {}), () => host.pet.onEvent(() => {}),
  ];
  for (const s of subs) {
    const stop = s();
    assert.equal(typeof stop, "function", String(s));
    stop();
    stop();
  }
  // And the .d.ts says so for each: no `on…(…): void` is left.
  assert.doesNotMatch(DTS, /\bon[A-Z]?\w*\([^)]*=> [^)]*\)(?:\s*\|\s*[^)]*)?\): void;/);
});

/** The methods plugin_call answers: the one list of them (bridge/call.rs `methods!`). */
function bridgeMethods() {
  const table = read("src-tauri/src/bridge/call.rs").match(/^methods! \{\n([\s\S]*?)^\}/m)[1];
  const out = new Set([...table.matchAll(/^\s+\w+ = "([\w.]+)",$/gm)].map((m) => m[1]));
  assert.ok(out.size > 40 && out.has("state.cas"), "the methods were read");
  return out;
}

test("every call the SDK makes is answered by the shell or by bridge.rs", () => {
  const called = new Set([...SDK.matchAll(/\bcall\("([\w.]+)"/g)].map((m) => m[1]));
  assert.ok(called.size > 30, "the SDK's calls were found");
  const bridge = bridgeMethods();
  const shell = new Set([
    ...[...read("src/frame-calls.js").matchAll(/m\.method === "([\w.]+)"/g)].map((m) => m[1]),
    ...[...read("src/pet.js").matchAll(/m\.method === "([\w.]+)"/g)].map((m) => m[1]),
  ]);
  // video.* go to the shell's player (frame-calls.js -> video.js videoCall).
  const videoJs = read("src/video.js");
  const unanswered = [...called].filter((c) => !bridge.has(c) && !shell.has(c) && !(c.startsWith("video.") && videoJs.includes(`case "${c}"`)));
  assert.deepEqual(unanswered, []);
});

/** Files under `dir` with one of `exts`, as repo paths. */
function files(dir, exts) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (exts.some((x) => e.name.endsWith(x))) out.push(relative(ROOT, p).split(sep).join("/"));
    }
  };
  walk(join(ROOT, dir));
  return out;
}

// Codes of the shell's own commands (Settings, restore, update), which never reach a plugin.
const SHELL_ONLY = {
  COMMENTS_WOULD_BE_LOST: "settings_apply asks the user (config.js commit)",
  ID_TAKEN: "widget_restore (config.js restoreWidget)",
  INVALID: "settings_apply / settings_restore of a glyx.yml that does not parse",
  NO_UPDATE: "update_install with nothing to install",
};

test("every error code the shell and the host return is in ErrorCode", () => {
  const typed = new Set([...DTS.slice(DTS.indexOf("export type ErrorCode"), DTS.indexOf("(string & {})")).matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]));
  assert.ok(typed.has("CANCELLED") && typed.has("FRAME_CLOSED"));
  assert.match(DTS, /export type ErrorCode =[\s\S]*?\| \(string & \{\}\);/, "open to codes a later Glyx adds");
  const used = new Map();
  const note = (code, where) => used.has(code) || used.set(code, where);
  for (const p of [...files("src", [".js"]), "sdk/glyx-sdk.js"]) {
    for (const m of read(p).matchAll(/\bcode: "([A-Z][A-Z_]+)"/g)) note(m[1], p);
  }
  // The host's codes are one enum (error.rs `codes!`): every one of them, and nowhere a code
  // written as a string where it is returned.
  const table = read("src-tauri/src/error.rs").match(/^codes! \{\n([\s\S]*?)^\}/m)[1];
  const host = [...table.matchAll(/^\s+\w+ = "([A-Z_]+)",$/gm)].map((m) => m[1]);
  assert.ok(host.length > 20 && host.includes("READ_ONLY"), "the enum was read");
  for (const c of host) note(c, "src-tauri/src/error.rs");
  for (const p of files("src-tauri/src", [".rs"]).filter((p) => !p.endsWith("/tests.rs") && !p.endsWith("/error.rs"))) {
    const code = read(p).split(/^#\[cfg\(test\)\]$/m)[0];
    assert.doesNotMatch(code, /CallError::new\(\s*"|"code": "[A-Z_]+"/, `${p}: a code is a Code of error.rs, not a string`);
  }
  assert.ok(used.size > 15, "the codes were found");
  const unknown = [...used].filter(([c]) => !typed.has(c) && !SHELL_ONLY[c]).map(([c, p]) => `${c} (${p})`);
  assert.deepEqual(unknown, [], "add them to ErrorCode in glyx-sdk.d.ts");
});

test("the context the shell sends names the plugin's apiVersion, which host.pluginApiVersion gives", () => {
  // Every kind's frame is a session (frame-session.js): it says where its apiVersion is, and the
  // context every session builds names it (baseContext, run in test/shell/frame-session.test.mjs).
  for (const p of ["src/main.js", "src/panel.js", "src/screen.js", "src/pet.js", "src/lab.js"]) assert.match(read(p), /apiVersion: \(\) => \w+(\.\w+)*\.apiVersion,/, p);
  assert.match(read("src/frame-session.js"), /apiVersion: apiVersion \?\? null/);
  assert.match(SDK, /get pluginApiVersion\(\) \{\s+return typeof context\.apiVersion === "number" \? context\.apiVersion : null;/);
});

test("a system source's history is typed with every field the host sends in a sample", () => {
  // svc/provided.rs history(): each sample as json!({ "t": .., "cpu": .., ... }).
  const sent = [...read("src-tauri/src/svc/provided.rs").match(/fn history\([\s\S]*?json!\(\{([^}]*)\}\)/)[1].matchAll(/"(\w+)":/g)].map((m) => m[1]);
  assert.ok(sent.length >= 3, "the sample's fields were found");
  const sample = DTS.match(/export interface SystemSample \{([^}]*)\}/)[1];
  for (const k of sent) assert.match(sample, new RegExp(String.raw`\b${k}\??:`), `SystemSample.${k}`);
  assert.match(DTS, /export interface SystemReading \{[^}]*history: SystemSample\[\];/);
});
