// Tries what keeps the user's data safe (docs/data-safety.md) in a real Glyx: a debug build on
// its own config folder and WebView2 profile, driven over the DevTools protocol, as
// tools/smoke/app-smoke.mjs does. Tasks are typed into a To-do card, backed up, copied to a
// second folder, deleted in Settings, and brought back from the backup taken before the delete.
//
//   cd src-tauri && cargo build
//   node tools/smoke/data-safety.mjs [path to a debug glyx.exe]
//
// Its windows open beyond every screen and never take the focus; GLYX_ONSCREEN=1 shows them.
// Exit code 0 when every check passed.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const exe = process.argv[2] || path.join(ROOT, "src-tauri/target/debug/glyx.exe");
if (!fs.existsSync(exe)) {
  console.error("Build first: cargo build (in src-tauri)");
  process.exit(1);
}
const PORT = await new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-data-safety-"));
const configDir = path.join(work, "config");
const usb = path.join(work, "usb");
fs.mkdirSync(configDir, { recursive: true });
fs.mkdirSync(usb, { recursive: true });
fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({ pages: [{ name: "Home", widgets: [{ plugin: "glyx.todo", x: 0, y: 0, cols: 8, rows: 8 }] }] }, null, 2));

const launch = () => spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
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
let app = launch();
let exited = false;
app.on("exit", () => (exited = true));

const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json());
async function connect(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = (await targets()).find(match);
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)));
        let seq = 0;
        const pending = new Map();
        const errors = [];
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
          if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
        };
        const call = (method, params = {}) => new Promise((res) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params }));
        });
        const run = async (expression) => {
          const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
          return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
        };
        await call("Runtime.enable");
        return { ws, call, run, errors };
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || detail === undefined ? "" : `\n        ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};
const until = async (test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (await test()) return true;
  return false;
};
const done = async () => {
  if (!exited) app.kill();
  await sleep(500);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} failed` : "\nAll passed");
  process.exit(failed ? 1 : 0);
};

const isShell = (t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url);
let shell = await connect(isShell);
if (!shell || !(await until(async () => (await shell.run(`!!document.getElementById("dash") && !!window.__TAURI__`)) === true, 20000))) {
  console.error("Glyx did not start, or its page did not load. Build again: cd src-tauri && cargo build");
  failed++;
  await done();
}
const invoke = (cmd, args = {}) => shell.run(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e?.message || e), code: e?.code }))`);
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "webview" ? [] : e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const todoPage = async () => {
  for (const t of (await targets()).filter((x) => x.type === "iframe" && x.url.includes("plugin.localhost/glyx.todo/"))) {
    const page = await connect((x) => x.id === t.id, 1);
    if (page && (await page.run(`typeof host === "object" && host.mode === "card" && !!document.getElementById("input")`)) === true) return page;
    page?.ws.close();
  }
  return null;
};

console.log("Tasks typed into To-do");
let todo = null;
check(await until(async () => Boolean((todo = await todoPage())), 40000), "the To-do card's page is there");
if (!todo) await done();
const type = (text) => todo.run(`(() => { const i = document.getElementById("input"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
const shown = () => todo.run(`[...document.querySelectorAll("li[data-item] .txt")].map((n) => n.textContent.trim())`);
await type("Buy milk");
await type("Call mum");
check(await until(async () => ((await shown()) || []).length === 2, 8000), "both tasks show", await shown());

console.log("Killed right after a write was answered");
// A task list is the user's own: on the disk before the host answers the page (docs/widget-data.md
// §5.3.8). A list is written from the card's page, and the moment the host has answered, Glyx is
// ended as a crash or the Task Manager ends it, with no Quit and no time to save. Started again,
// the list is there. Three times. (What a card shows is drawn before the host answers, so what
// is on the card is not yet what is saved: the answer is.)
for (let round = 1; round <= 3; round++) {
  const value = [{ id: `k${round}`, text: `Survives a kill ${round}` }];
  const answer = await todo.run(`host.storage.set("todo:Kill", ${JSON.stringify(value)}).then(() => "saved", (e) => "refused: " + (e?.message || e))`);
  app.kill();
  await until(() => exited, 8000);
  // The DevTools port and the WebView2 profile are let go a moment after the process.
  await sleep(1500);
  exited = false;
  app = launch();
  app.on("exit", () => (exited = true));
  shell = await connect(isShell);
  todo = null;
  const up = shell && (await until(async () => Boolean((todo = await todoPage())), 40000));
  const back = up ? await todo.run(`host.storage.get("todo:Kill")`) : null;
  check(answer === "saved" && JSON.stringify(back) === JSON.stringify(value), `round ${round}: the list the host answered for is there after the kill`, { answer, up, back });
  if (!up) await done();
}
check(((await shown()) || []).length === 2, "the two tasks typed before are there too", await shown());
check(!filesUnder(work).some((f) => /\.damaged|\.tmp$/.test(f)), "no file was left half written or set aside", filesUnder(work).filter((f) => /\.damaged|\.tmp$/.test(f)));

console.log("Data health and a backup made now");
let health = (await invoke("data_health", { deep: false })).ok;
check(health && health.unsaved === null && health.backups.on === true && health.backups.count === 0, "saved, backups on, none made yet", health);
check((await invoke("data_backup_now")).ok === true, "Back up now writes one");
check((await invoke("data_backup_now")).ok === false, "and none again while nothing changed");
let list = (await invoke("data_backups")).ok || [];
check(list.length === 1 && list[0].own && list[0].ok === true && list[0].size > 0, "it is listed, this computer's, and reads back whole", list);
const snapshot = filesUnder(path.join(configDir, "backup", "data"))[0];
const text = fs.readFileSync(snapshot, "utf8");
check(text.includes("Buy milk") && /"sum":"[0-9a-f]{64}"/.test(text), "its file holds the tasks and a sum of them");
health = (await invoke("data_health", { deep: true })).ok;
check(health?.read?.keys >= 1 && health.aside.damaged.length === 0 && health.backups.damaged.length === 0, "Check now reads every key and finds nothing damaged", health);

console.log("A second copy elsewhere");
const mirror = (await invoke("data_backup_mirror", { dir: usb })).ok;
check(mirror?.dir === usb && !mirror.error && mirror.at > 0, "the folder is taken and copied to", mirror);
const there = path.join(usb, "Glyx backup");
check(fs.existsSync(path.join(there, "data", path.basename(snapshot))) && fs.existsSync(path.join(there, "glyx.json")), "the backup and glyx.json are in it", fs.existsSync(there) ? filesUnder(there) : "no folder");
const refused = await invoke("data_backup_mirror", { dir: path.join(configDir, "backup", "inside") });
check(Boolean(refused.error), "a folder inside Glyx's own backups is refused", refused);

console.log("Deleted in Settings, and brought back");
const gone = await invoke("storage_clean", { id: "all:glyx.todo" });
check(!gone.error, "Settings › Data deletes everything To-do stored", gone);
// Settings loads the plugin's widgets again after a delete (storage_clean names them); here the
// card's page is, by hand.
await todo.run(`void setTimeout(() => location.reload(), 0)`);
todo.ws.close();
await sleep(1500);
check(await until(async () => Boolean((todo = await todoPage())), 20000), "the card's page loads again");
if (!todo) await done();
check(await until(async () => ((await shown()) || []).length === 0, 8000), "and is empty", await shown());
check(!filesUnder(work).some((f) => f.includes(`${path.sep}data${path.sep}glyx.todo${path.sep}`) && fs.readFileSync(f, "utf8").includes("Buy milk")), "nothing of the tasks is left in To-do's data");
list = (await invoke("data_backups")).ok || [];
check(list.length >= 1 && typeof list[0].held === "number" && list[0].held > Date.now(), "the backup from before the delete is held", list);
const plan = (await invoke("data_restore_preview", { name: list[0].name, take: false })).ok;
check(plan?.changes?.[0]?.added === 3, "its preview says it brings back the three tasks of the two lists", plan);
const back = await invoke("data_restore", { name: list[0].name, take: false });
check(!back.error && back.ok?.warnings?.length === 0, "it restores", back);
check(await until(async () => ((await shown()) || []).length === 2, 8000), "and the tasks are on the card again, with no reload", await shown());
check((await invoke("data_restore_preview", { name: "20200101-000000.zz" })).error !== undefined, "a name that is no backup is refused");

console.log("Settings › Widget data shows it");
await shell.run(`document.querySelector("#btnMore")?.click(), document.querySelector('.act-menu [data-more="settings"]')?.click()`);
await until(async () => (await shell.run(`!!document.querySelector('.as-link[data-for="data"]')`)) === true, 8000);
await shell.run(`document.querySelector('.as-link[data-for="data"]')?.click()`);
const labels = () => shell.run(`[...document.querySelectorAll(".appset .as-label, .appset .as-group h4, .appset .dv-name")].map((n) => n.textContent.trim())`);
const shows = (want) => until(async () => {
  const have = (await labels()) || [];
  return want.every((w) => have.includes(w));
}, 15000);
check(await shows(["Where your things are", "All is well", "glyx.yml", "Data backups", "Second copy", "Each widget's data", "Clean up"]), "its groups and rows are there", await labels());
const well = await shell.run(`[...document.querySelectorAll(".appset .as-row")].find((r) => r.querySelector(".as-label")?.textContent.trim() === "All is well")?.querySelector(".as-desc")?.textContent`);
check(/^Every change is on the disk, and the newest data backup was made /.test(well || ""), "the map says every change is on the disk and backed up", well);
const dots = await shell.run(`Object.fromEntries([...document.querySelectorAll(".appset .dv-node")].map((n) => [n.dataset.k, n.classList[1]]))`);
check(dots?.data === "ok" && dots?.bk === "ok" && dots?.mir === "ok" && dots?.sync === "off", "its boxes: data and its backups fine, the second copy set, sync off", dots);
const opened = await shell.run(`(document.querySelector('.appset .dv-node[data-k="data"]').click(), document.querySelector(".appset .dv-detail .as-label")?.textContent.trim())`);
check(opened === "Data folder", "a box opens its folder under the map", opened);
console.log("Settings › Backup shows them");
await shell.run(`document.querySelector('.as-link[data-for="backups"]')?.click()`);
check(await shows(["Where they are kept", "This computer", "Another disk", "Off this computer", "Restore", "Sealed data", "Recovery key", "Authenticator accounts"]), "its groups and rows are there", await labels());
const newest = await shell.run(`document.querySelector(".appset .sp-panel-title")?.textContent`);
check(/^Newest backup: /.test(newest || ""), "it says when the newest backup was made", newest);
const tags = await shell.run(`[...document.querySelectorAll(".appset .sp-tag")].map((n) => n.textContent)`);
check(tags?.join() === "On,On,Off", "kept here and on the other disk, not off this computer", tags);
if (process.env.GLYX_SHOT) {
  await sleep(400);
  const png = (await shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-backup.png`, Buffer.from(png, "base64"));
}
const rows = await shell.run(`[...document.querySelectorAll(".appset .as-table tbody tr")].filter((r) => r.querySelector("button")?.textContent.trim() === "Restore…").length`);
check(rows >= 1, "a data backup has a Restore button", rows);
const key = (await invoke("seal_status")).ok;
check(key && key.key === false && key.minPass === 8, "nothing is sealed yet: no data key was made", key);
const short = await invoke("seal_recovery_save", { pass: "short" });
check(/at least 8/.test(short.error || ""), "a short passphrase is refused before any file is asked for", short);
check(shell.errors.length === 0, "the shell threw nothing", shell.errors.slice(0, 3));

void invoke("window_action", { action: "quit" });
check(await until(() => exited, 8000), "Glyx goes within a few seconds of Quit");
await done();
