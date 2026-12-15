// Tries the Vocabulary packs in a real Glyx (docs/packs.md): a dev build, run on its own config
// folder and WebView2 profile (your dashboard is never touched), with GLYX_PACKS_DIR pointing at
// the packs build.mjs wrote, driven over the DevTools protocol.
//
//   node tools/vocab/build.mjs
//   node tools/vocab/test-app.mjs [path to a debug glyx.exe] [folder for screenshots]
//
// Checks: the packs the widgets' options name download and nothing else does; a widget reads a
// level that is not in the plugin from its pack, and shows the drawn pictures it asks for; a pack
// in use cannot be removed, one not in use can be downloaded and removed from Settings.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");
const DIST = path.join(ROOT, "dist/packs");
const exe = process.argv[2] || path.join(ROOT, "src-tauri/target/debug/glyx.exe");
const shots = process.argv[3] || null;
const PORT = 9336;
if (!fs.existsSync(exe) || !fs.existsSync(DIST)) {
  console.error("Build first: cargo build (in src-tauri) and node tools/vocab/build.mjs");
  process.exit(1);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/packs.lock.json"), "utf8")).packs;

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-packs-"));
const configDir = path.join(work, "config");
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({
  pages: [{
    name: "Home",
    widgets: [
      { plugin: "cleon.vocab", id: "ja", config: { language: "ja", jlpt: "n4" } },
      { plugin: "cleon.vocab", id: "en", config: { art: "flat" } },
    ],
  }],
}, null, 2));
// Vocabulary is a package (packages/, not built in), installed as the user's.
fs.cpSync(path.join(ROOT, "packages/cleon.vocab"), path.join(configDir, "plugins/cleon.vocab"), { recursive: true });
const packDir = (id) => path.join(configDir, "packs", "cleon.vocab", id);

const app = spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    GLYX_PACKS_DIR: DIST,
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
    // Beyond every screen and never taking the focus, as tools/smoke/app-smoke.mjs runs it.
    GLYX_OFFSCREEN: process.env.GLYX_ONSCREEN ? "" : "1",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      `--remote-debugging-port=${PORT}`,
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
    ].join(" "),
  },
  stdio: "ignore",
});

/** A DevTools connection to the first target `match` accepts. */
async function connect(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(match);
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r) => (ws.onopen = r));
        let seq = 0;
        const pending = new Map();
        // The pages in the shell's frames, as Runtime reports them: the widgets' iframes.
        const contexts = [];
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
          if (msg.method === "Runtime.executionContextCreated") contexts.push(msg.params.context);
        };
        const call = (method, params = {}) => new Promise((res) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params }));
        });
        const run = async (expression, contextId) => {
          const r = (await call("Runtime.evaluate", { expression, contextId, awaitPromise: true, returnByValue: true })).result;
          return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
        };
        return { ws, call, run, contexts };
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
  if (!ok) failed++;
};
const until = async (test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await test()) return true;
  return false;
};

// The shell: tauri.localhost in a release build, the dev server Tauri runs for a debug one.
const shell = await connect((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
if (!shell) throw new Error("Glyx did not start");
const invoke = (cmd, args) => shell.run(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e?.message || e) }))`);
const state = async (id) => (await invoke("packs_list"))?.ok?.["cleon.vocab"]?.offered?.find((o) => o.id === id);

console.log("Packs the options need");
check(await until(() => ["cleon.vocab-ja", "cleon.vocab-en", "cleon.vocab-art-flat"].every((id) => fs.existsSync(path.join(packDir(id), "manifest.json")))),
  "Japanese, English and the flat pictures download");
for (const id of ["cleon.vocab-ja", "cleon.vocab-en", "cleon.vocab-art-flat"]) {
  const o = await state(id);
  check(o?.state === "installed" && o.used, `${id} is installed and used`, JSON.stringify(o));
}
check(!fs.existsSync(packDir("cleon.vocab-zh")) && !fs.existsSync(packDir("cleon.vocab-art-color")), "Chinese and the colour pictures do not");
const ja = lock.find((p) => p.id === "cleon.vocab-ja");
check(JSON.parse(fs.readFileSync(path.join(packDir("cleon.vocab-ja"), "manifest.json"), "utf8")).version === ja.version, "the pack is the version the app was built with");

console.log("The widgets read them");
/** The page of the Vocabulary widget that shows `lang` (its iframe, a DevTools target of its own). */
async function frame(lang) {
  let page = null;
  await until(async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === "iframe" && t.url.includes("plugin.localhost/cleon.vocab/"));
    for (const t of targets) {
      const p = await connect((x) => x.id === t.id, 1);
      if (p && (await p.run("document.documentElement.dataset.pack")) === lang) return (page = p);
      p?.ws.close();
    }
    return false;
  }, 20000);
  return page;
}
const jaPage = await frame("ja");
const enPage = await frame("en");
if (!jaPage || !enPage) check(false, "the widgets' pages are reachable over DevTools");
else {
  // The word on the card, without its ruby: one of N4, which only the pack has.
  const n4 = new Set(JSON.parse(fs.readFileSync(path.join(packDir("cleon.vocab-ja"), "jlpt-n4.json"), "utf8")).words.map((w) => w.w));
  const word = () => jaPage.run(`(() => { const n = document.querySelector("#card .w")?.cloneNode(true); n?.querySelectorAll("rt, rp").forEach((x) => x.remove()); return n?.textContent.trim() || ""; })()`);
  check(await until(async () => n4.has(await word()), 15000), "the Japanese widget shows an N4 word, which only the pack has", await word());
  check(await until(async () => (await enPage.run(`[...document.querySelectorAll("img")].some((i) => i.src.includes("_packs/cleon.vocab-art-flat/") && i.complete && i.naturalWidth > 0)`)) === true, 15000),
    "the English widget draws a flat picture from its pack");
}
await sleep(1000);
if (shots) {
  const { result } = await shell.call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(shots, "packs.png"), Buffer.from(result.data, "base64"));
}

console.log("Settings");
// Settings › Data lists the packs.
await shell.run(`document.querySelector("#btnMore")?.click(), document.querySelector('.act-menu [data-more="settings"]')?.click()`);
await sleep(800);
await shell.run(`[...document.querySelectorAll("button, a, [role=tab]")].find((b) => b.textContent.trim().startsWith("Data"))?.click()`);
const listed = await until(async () => /Downloaded packs[\s\S]*Japanese[\s\S]*a widget uses it/.test((await shell.run("document.body.innerText")) || ""), 10000);
check(listed, "Settings › Data lists the packs, the Japanese one in use");
if (shots) {
  await shell.run(`[...document.querySelectorAll(".as-group, section, fieldset")].find((g) => /Downloaded packs/.test(g.textContent))?.scrollIntoView(); [...document.querySelectorAll("*")].find((n) => n.childElementCount === 0 && n.textContent.trim() === "Downloaded packs")?.scrollIntoView()`);
  await sleep(500);
  const { result } = await shell.call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(shots, "settings-packs.png"), Buffer.from(result.data, "base64"));
}
let r = await invoke("packs_remove", { plugin: "cleon.vocab", id: "cleon.vocab-ja" });
check(/uses this pack/.test(r?.error || ""), "a pack a widget uses cannot be removed", JSON.stringify(r));
r = await invoke("packs_get", { plugin: "cleon.vocab", id: "cleon.vocab-art-color" });
check(!r?.error && (await until(async () => (await state("cleon.vocab-art-color"))?.state === "installed")), "Download fetches a pack no widget needs", JSON.stringify(r));
r = await invoke("packs_remove", { plugin: "cleon.vocab", id: "cleon.vocab-art-color" });
check(!r?.error && !fs.existsSync(packDir("cleon.vocab-art-color")) && (await state("cleon.vocab-art-color"))?.state === "missing", "and Remove takes it away", JSON.stringify(r));

app.kill();
await sleep(1000);
try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
