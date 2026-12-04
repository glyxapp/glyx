// Tries every example in a real Glyx: a dev build, run on its own config folder and WebView2
// profile (so your dashboard is never touched), driven over the DevTools protocol. It clicks the
// Gallery's buttons and imports the files as "Import a file…" does, then checks each dialog and
// what applying it changed.
//
//   node examples/imports/build.mjs
//   node examples/imports/test-app.mjs [path to a debug glyx.exe] [folder for screenshots]
//
// The Pomodoro cases download from glyx.org, so they need the network.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = import.meta.dirname;
const OUT = path.join(HERE, "out");
const exe = process.argv[2] || path.resolve(HERE, "../../src-tauri/target/debug/glyx.exe");
const shots = process.argv[3] || null;
const PORT = 9335;
if (!fs.existsSync(exe) || !fs.existsSync(path.join(OUT, "catalog.json"))) {
  console.error("Build first: cargo build (in src-tauri) and node examples/imports/build.mjs");
  process.exit(1);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-imports-"));
const configDir = path.join(work, "config");
fs.mkdirSync(configDir, { recursive: true });
const configFile = path.join(configDir, "glyx.json");
fs.writeFileSync(configFile, JSON.stringify({ pages: [{ name: "Home", widgets: [{ plugin: "glyx.clock" }] }] }, null, 2));
const pages = () => JSON.parse(fs.readFileSync(configFile, "utf8")).pages.map((p) => p.name);
const installed = () => {
  const m = path.join(configDir, "plugins", "example.hello", "manifest.json");
  return fs.existsSync(m) ? JSON.parse(fs.readFileSync(m, "utf8")).version : null;
};

const app = spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    GLYX_CATALOG_FILE: path.join(OUT, "catalog.json"),
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
  },
  stdio: "ignore",
});

let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await sleep(1000);
  try {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    const page = targets.find((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  } catch {}
}
if (!ws) throw new Error("Glyx did not start");
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
  // An error in the shell is shown, so a dialog that never opens says why.
  if (msg.method === "Runtime.exceptionThrown") console.log(`  shell error: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
};
const call = (method, params = {}) => new Promise((res) => {
  const id = ++seq;
  pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params }));
});
/** Runs `expression` in the shell; a thrown error comes back as { error }. */
const run = async (expression) => {
  const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
  return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
};
const invoke = (cmd, args) => run(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e?.message || e) }))`);
await call("Runtime.enable");
await call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await sleep(3000);

let failed = 0;
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
  if (!ok) failed++;
};
const shoot = async (name) => {
  if (!shots) return;
  const { result } = await call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(result.data, "base64"));
};

/** The import dialog once it shows: its title, text and buttons. */
async function dialog(timeout = 20000) {
  for (let t = 0; t < timeout; t += 250) {
    const d = await run(`(() => { const m = document.querySelector(".modal"); return m && { title: m.querySelector("h2").textContent, text: m.innerText,
      buttons: [...m.querySelectorAll(".imp-actions .btn")].map((b) => b.textContent),
      added: [...m.querySelectorAll(".imp-perms .new")].map((li) => li.textContent) }; })()`);
    if (d) return d;
    await sleep(250);
  }
  return { title: "(no dialog)", text: "", buttons: [], added: [] };
}
/** Presses the dialog's primary button (apply) or Cancel, and waits for it to close. */
async function answer(apply) {
  await run(`document.querySelector(".modal .imp-actions .btn${apply ? ".primary" : ":not(.primary)"}").click()`);
  for (let t = 0; t < 10000; t += 250) {
    if (!(await run(`!!document.querySelector(".modal")`))) break;
    await sleep(250);
  }
  await sleep(1500); // the config reload, and the gallery redrawing from it
}
const importFile = (name) => invoke("import_file", { name, data: fs.readFileSync(path.join(HERE, name.includes(".zip") ? "out" : "", name)).toString("base64") });

/** Opens the Gallery on `tab` and returns the label of each card's button, by card name. */
async function gallery(tab) {
  // Closed with its own button, so it opens again fresh (removing it would leave its state).
  await run(`document.querySelector(".gal-head .ibtn")?.click(); dispatchEvent(new CustomEvent("glyx:gallery", { detail: { tab: ${JSON.stringify(tab)} } }))`);
  for (let t = 0; t < 10000; t += 250) {
    if (await run(`document.querySelectorAll(".gal-card").length > 0`)) break;
    await sleep(250);
  }
  return labels();
}
const labels = () => run(`Object.fromEntries([...document.querySelectorAll(".gal-card")].map((c) => [c.querySelector("h3").firstChild.textContent, c.querySelector(".gal-actions .btn").textContent]))`);
const click = (card) => run(`[...document.querySelectorAll(".gal-card")].find((c) => c.querySelector("h3").firstChild.textContent === ${JSON.stringify(card)}).querySelector(".gal-actions .btn").click()`);

console.log("Templates");
await gallery("templates");
await click("Example: Today and Focus");
let d = await dialog();
// A template adds its pages beside yours (DESIGN.md §9.4): Home stays, and is not in the list.
check(d.title === "Add this template?", "the gallery's template asks first", d.title);
check(/beside yours/.test(d.text) && /Today/.test(d.text) && /Focus/.test(d.text) && !/Home/.test(d.text),
  "its summary lists the pages it adds, and not yours", d.text);
await shoot("1-template");
await answer(true);
check(pages().join() === "Home,Today,Focus", "adding it puts its pages after yours", pages().join());

await gallery("templates");
await click("Example: no pages");
d = await dialog();
check(d.title === "Can't import this" && /no pages/.test(d.text), "a config without pages is refused", d.text);
await shoot("2-no-pages");
await answer(false);
check(pages().join() === "Home,Today,Focus", "and the dashboard stays as it was", pages().join());

d = (await importFile("not-a-template.yml"), await dialog());
check(d.title === "Can't import this" && /no pages/.test(d.text), "so is the same file imported", d.text);
await answer(false);

await gallery("templates");
await click("Example: a widget behind an import link");
d = await dialog();
check(d.title === "Add this widget?" && /Deep work/.test(d.text), "a widget behind an import link is added as a widget", d.title);
await answer(false);

console.log("Widgets");
const link = JSON.parse(fs.readFileSync(path.join(OUT, "catalog.json"), "utf8")).widgets[0].link;
let r = await invoke("gallery_widget", { link, plugin: "glyx.timer" });
check(r.ok?.widget?.config?.focus === 50 && !("id" in r.ok.widget), "a gallery setup reads for its own plugin's card", JSON.stringify(r));
r = await invoke("gallery_widget", { link, plugin: "glyx.clock" });
check(/glyx\.timer/.test(r.error || ""), "and is refused on another plugin's card", JSON.stringify(r));

console.log("Widget sources");
let l = await gallery("sources");
check(l.Hello === "Install", "the gallery offers Install", JSON.stringify(l));
await importFile("example.hello-1.0.0.zip");
d = await dialog();
check(d.title === "Install Hello?" && d.added.length === 0 && /cannot verify/.test(d.text), "a first install asks, says who it cannot vouch for, and marks nothing new", `${d.title}: ${d.added}`);
await answer(true);
check(installed() === "1.0.0", "1.0.0 is installed", installed());
l = await gallery("sources");
check(l.Hello === "Update from 1.0.0", "the gallery offers the newer version", JSON.stringify(l));

await importFile("example.hello-1.1.0.zip");
d = await dialog();
check(d.title === "Update Hello?" && d.buttons.includes("Update"), "1.1.0 is an update", d.title);
check(d.added.length === 2 && d.added.some((p) => /api\.github\.com/.test(p)) && d.added.some((p) => /notifications/.test(p)),
  "what it may newly do is marked New", JSON.stringify(d.added));
await shoot("3-update");
await answer(true);
check(installed() === "1.1.0", "1.1.0 is installed", installed());
l = await gallery("sources");
check(l.Hello === "Installed", "the gallery has nothing newer to offer", JSON.stringify(l));

await importFile("example.hello-1.0.0.zip");
d = await dialog();
check(d.title === "Go back to Hello 1.0.0?" && d.buttons.includes("Install older version") && /older version/.test(d.text),
  "1.0.0 again is said to be a step back", `${d.title} | ${d.buttons}`);
await shoot("4-older");
await answer(false);
check(installed() === "1.1.0", "and cancelling keeps 1.1.0", installed());

console.log("SHA-256 of downloads (glyx.org)");
const catalog = JSON.parse(fs.readFileSync(path.join(OUT, "catalog.json"), "utf8"));
const pomodoro = catalog.sources.find((s) => s.id === "cleon.pomodoro");
if (!pomodoro.sha256) {
  console.log("  skip  glyx.org could not be reached when the catalog was built");
} else {
  await gallery("sources");
  await click("Pomodoro");
  d = await dialog();
  check(d.title === "Install Pomodoro?", "the gallery's link, with its sha256, downloads and asks", `${d.title} ${d.text.slice(0, 200)}`);
  await answer(false);
  await invoke("gallery_open", { link: `${pomodoro.link}&sha256=${"0".repeat(64)}` });
  d = await dialog();
  check(d.title === "Can't import this" && /SHA-256 differs/.test(d.text), "a package that is not the one named is refused", d.text);
  await shoot("5-sha256");
  await answer(false);
  await invoke("gallery_open", { link: `${pomodoro.link}&sha256=xyz` });
  d = await dialog();
  check(d.title === "Can't import this" && /not a SHA-256/.test(d.text), "a link with a malformed sha256 is refused", d.text);
  await answer(false);
  check(!fs.existsSync(path.join(configDir, "plugins", "cleon.pomodoro")), "and nothing was installed");
}

app.kill();
await sleep(1000);
try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
