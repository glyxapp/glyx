// Tries sync (docs/sync.md) with the real things: a glyx-sync server on this computer and two
// Glyx running side by side, each on its own config folder, data folder and WebView2 profile,
// as two computers would. Driven over the DevTools protocol, like tools/smoke/app-smoke.mjs.
//
//   cd src-tauri && cargo build && cargo build -p glyx-sync-server
//   node tools/smoke/sync.mjs
//
// "OFFICE" makes an account and a group in Settings › Sync, as a person would (one way chosen
// first, the recovery key typed back), and types tasks; "HOME" joins with an invite code there and
// gets them with no reload; each sees what the other types; a task deleted on one goes on the
// other, and is brought back from the version the server kept; the line between them and the
// server hangs, then the server is killed and started again; OFFICE removes HOME, which stops;
// HOME signs in with the account and is back; HOME is removed on the server's account page
// (signed in with that page's own code, run here) and OFFICE moves the key on; the dashboard
// is shared; Glyx quits while the line hangs.
//
// Windows open beyond every screen and never take the focus; GLYX_ONSCREEN=1 shows them.
// GLYX_SYNC_URL=<address> uses a glyx-sync that runs already (a container, another machine) and
// skips what needs the server's own folder and process.
// GLYX_SMOKE_USAGE=1 adds a Claude usage card to both and tries what each computer keeps of its
// own ("sync": "device"). Off unless asked for: that card reads this computer's real Claude
// sign-in and asks the provider's usage API, which answers 429 after a few runs.
// GLYX_SHOT=<path prefix> saves pictures of Settings › Sync (<prefix>-review.png, -top.png, -end.png).
// GLYX_SYNC_FOLDER=1 has the two sync through a folder instead, with no server (a shorter run).
// GLYX_SERVER_CLOCK=<ms> sets the server's clock that far from this computer's (a debug glyx-sync).
// GLYX_SYNC_CA=<pem file> is one more certificate authority a debug Glyx trusts for the server (a
// test proxy with a certificate of its own); give Node the same with NODE_EXTRA_CA_CERTS.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const exe = path.join(ROOT, "src-tauri/target/debug/glyx.exe");
const serverExe = path.join(ROOT, "src-tauri/target/debug/glyx-sync.exe");
for (const f of [exe, serverExe]) {
  if (!fs.existsSync(f)) {
    console.error(`Build first: cargo build && cargo build -p glyx-sync-server (in src-tauri). Missing ${f}`);
    process.exit(1);
  }
}
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-sync-smoke-"));

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || detail === undefined ? "" : `\n        ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};
const until = async (test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (await test()) return true;
  return false;
};

// ---- The server ----
const serverPort = await freePort();
const external = (process.env.GLYX_SYNC_URL || "").replace(/\/+$/, "");
// Where this script asks the server itself, and where the two Glyx reach it: through a relay
// here, which can stop carrying bytes without closing anything, as a line that hangs does.
const directUrl = external || `http://127.0.0.1:${serverPort}`;
const skew = process.env.GLYX_SERVER_CLOCK ? ["--clock", process.env.GLYX_SERVER_CLOCK] : [];
const startServer = () => external ? null : spawn(serverExe, ["--listen", `127.0.0.1:${serverPort}`, "--data", path.join(work, "server"), ...skew], { stdio: "ignore" });
let server = startServer();
const line = { held: false, pairs: new Set() };
/** Stops (or starts again) every byte between the two Glyx and the server; connections stay open. */
const hold = (on) => {
  line.held = on;
  for (const pair of line.pairs) for (const s of pair) on ? s.pause() : s.resume();
};
const relayPort = external ? 0 : await freePort();
if (!external) {
  net.createServer((from) => {
    const to = net.connect(serverPort, "127.0.0.1");
    const pair = [from, to];
    line.pairs.add(pair);
    from.pipe(to);
    to.pipe(from);
    if (line.held) pair.forEach((s) => s.pause());
    const end = () => {
      line.pairs.delete(pair);
      pair.forEach((s) => s.destroy());
    };
    pair.forEach((s) => s.on("error", end).on("close", end));
  }).listen(relayPort, "127.0.0.1");
}
const serverUrl = external || `http://127.0.0.1:${relayPort}`;
/** A call of this script's own to the server, as the account's owner on the web when `session` is given. */
const web = async (method, at, { session, body } = {}) => {
  const res = await fetch(`${directUrl}${at}`, { method, headers: session ? { authorization: `Bearer ${session}` } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, type: res.headers.get("content-type") || "", rules: res.headers.get("content-security-policy") || "", data: await res.clone().json().catch(() => null), text: await res.text() };
};

async function connect(port, match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(match);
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
          if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
        };
        const call = (method, params = {}) => new Promise((res) => {
          const id = ++seq;
          if (ws.readyState !== WebSocket.OPEN) return res({});
          pending.set(id, (msg) => (pending.delete(id), res(msg)));
          ws.send(JSON.stringify({ id, method, params }));
        });
        const run = async (expression) => {
          const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
          return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
        };
        await call("Runtime.enable");
        const at = { ws, run, call, errors, gone: false };
        // A page that goes (a card made again) never answers what it was asked: say so, not wait.
        ws.onclose = () => {
          at.gone = true;
          for (const answer of pending.values()) answer({});
        };
        return at;
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}

const USAGE = Boolean(process.env.GLYX_SMOKE_USAGE);
/** Why the last computer() did not start: the step, what the page said, the pages there were. */
let startWhy = "";

/** One Glyx, as one computer: its folders, its window, its To-do card. */
async function computer(name) {
  const dir = path.join(work, name);
  const configDir = path.join(dir, "config");
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({ pages: [{ name: "Home", widgets: [{ plugin: "glyx.todo", x: 0, y: 0, cols: 8, rows: 8 }, ...(USAGE ? [{ plugin: "glyx.claude-usage", x: 8, y: 0, cols: 6, rows: 6, config: { chart: "tokens" } }] : [])] }] }, null, 2));
  const port = await freePort();
  const pc = { name, port, exited: false, shell: null, todo: null };
  pc.app = spawn(exe, [], {
    env: {
      ...process.env,
      GLYX_CONFIG_DIR: configDir,
      // Its Windows name, which names it in the group (sync_cmd.rs name_or_host) and its
      // profile (docs/profiles.md §6.5): two computers, two names.
      COMPUTERNAME: name.toUpperCase(),
      WEBVIEW2_USER_DATA_FOLDER: path.join(dir, "webview"),
      GLYX_OFFSCREEN: process.env.GLYX_ONSCREEN ? "" : "1",
      // Removing a computer asks for Windows Hello (sync_cmd.rs here_in_person): nobody is at
      // the keyboard of a smoke test. A debug build only.
      GLYX_SYNC_NO_HELLO: "1",
      // Two Glyx on one PC are two computers here: each a PC of its own (service.rs `machine`).
      GLYX_SYNC_MACHINE: `smoke-${name}`,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        `--remote-debugging-port=${port}`,
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-background-timer-throttling",
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
      ].join(" "),
    },
    // What Glyx prints (a panic, WebView2 not starting), said when it does not start.
    stdio: ["ignore", fs.openSync(path.join(dir, "out.log"), "w"), fs.openSync(path.join(dir, "err.log"), "w")],
  });
  pc.app.on("exit", () => (pc.exited = true));
  // A CI runner's WebView2 takes a minute or more to open its first page (a second Glyx beside
  // the first one longer): three minutes, as nothing else waits on it.
  const began = Date.now();
  pc.shell = await connect(port, (t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url), 180);
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).map((t) => `${t.type} ${t.url}`);
  const why = async (step) => {
    const page = pc.shell ? await pc.shell.run(`JSON.stringify({ ready: document.readyState, dash: !!document.getElementById("dash"), tauri: !!window.__TAURI__, banner: document.getElementById("banner")?.textContent?.slice(0, 300) || "", cards: [...document.querySelectorAll("#dash .widget")].map((w) => w.dataset.plugin + ":" + w.dataset.status) })`).catch((e) => String(e)) : "";
    // This computer's Glyx log (in its own config folder, main.rs log_plugin), its last lines.
    const logFile = path.join(configDir, "logs", "glyx.log");
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split(/\r?\n/).slice(-40).join("\n          ") : `(no ${logFile})`;
    const tail = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8").split(/\r?\n/).slice(-15).join("\n          ") : "");
    const printed = `\n        stdout:\n          ${tail("out.log")}\n        stderr:\n          ${tail("err.log")}`;
    startWhy = `${name}: ${step}${pc.exited ? ` (Glyx exited, code ${pc.app.exitCode})` : ""}\n        page: ${page}\n        errors: ${(pc.shell?.errors || []).slice(0, 5).join(" | ") || "none"}\n        targets: ${(await targets()).join(" ; ")}\n        log:\n          ${log}${printed}`;
    return null;
  };
  if (!pc.shell) return why("no DevTools page of the shell");
  if (!(await until(async () => (await pc.shell.run(`!!document.getElementById("dash") && !!window.__TAURI__`)) === true, 60000))) return why("the shell's page did not load");
  pc.invoke = (cmd, args = {}) => pc.shell.run(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e?.message || e) }))`);
  const page = async (plugin = "glyx.todo", ready = `!!document.getElementById("input")`) => {
    for (const t of (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((x) => x.type === "iframe" && x.url.includes(`plugin.localhost/${plugin}/`))) {
      const p = await connect(port, (x) => x.id === t.id, 1);
      if (p && (await p.run(`typeof host === "object" && host.mode === "card" && ${ready}`)) === true) return p;
      p?.ws.close();
    }
    return null;
  };
  let card = null;
  await until(async () => Boolean((card = await page())), 90000);
  if (!card) return why("the To-do card's page did not come");
  // The card may be made again (the dashboard that came with joining): then its new page is asked.
  pc.todo = {
    run: async (expression) => {
      if (card.gone) await until(async () => Boolean((card = (await page()) || card) && !card.gone), 20000);
      return card.run(expression);
    },
  };
  console.log(`       (${name} started in ${((Date.now() - began) / 1000).toFixed(1)} s)`);
  // The Claude usage card: its `days` are each computer's own ("sync": "device").
  if (USAGE) await until(async () => Boolean((pc.usage = await page("glyx.claude-usage", "true"))), 40000);
  /** What `days` holds of the day this test writes, per computer: [name, me, tokens]. */
  pc.days = async () => (await pc.usage?.run(`host.state("days").then((s) => s.devices.map((d) => [d.name, d.me, d.value?.["2001-01-01"]?.f ?? null]), (e) => String(e?.message || e))`)) || [];
  pc.count = (n, day = "2001-01-01") => pc.usage?.run(`host.state("days").then((s) => s.patch({ "${day}": { f: ${n}, i: 0, o: 0, w: 0 } })).then(() => "ok", (e) => String(e?.message || e))`);
  pc.type = (text) => pc.todo.run(`(() => { const i = document.getElementById("input"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
  pc.shown = async () => ((await pc.todo.run(`[...document.querySelectorAll("li[data-item] .txt")].map((n) => n.textContent.trim())`)) || []);
  pc.has = (text, ms = 20000) => until(async () => (await pc.shown()).includes(text), ms);
  pc.status = async () => (await pc.invoke("sync_status")).ok || {};
  pc.page = page;
  return pc;
}

/** Opens Settings › Sync on `pc`, and with GLYX_SHOT saves a picture of it (scrolled to its end when `end`). */
async function syncPage(pc, shot, end = false) {
  if (!(await pc.shell.run(`!!document.querySelector('.as-link[data-for="sync"]')`))) await pc.shell.run(`document.querySelector("#btnMore")?.click(), document.querySelector('.act-menu [data-more="settings"]')?.click()`);
  await until(async () => (await pc.shell.run(`!!document.querySelector('.as-link[data-for="sync"]')`)) === true, 8000);
  await pc.shell.run(`document.querySelector('.as-link[data-for="sync"]')?.click()`);
  await until(async () => (await pc.shell.run(`!!document.querySelector(".appset .sync-page .as-group")`)) === true, 15000);
  if (!process.env.GLYX_SHOT || !shot) return;
  if (end) await pc.shell.run(`document.querySelector(".appset .sync-log")?.scrollIntoView({ block: "center" })`);
  await sleep(600);
  const png = (await pc.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-${shot}.png`, Buffer.from(png, "base64"));
}

// ---- Settings › Sync as a person uses it: while off, the way it works and start or join, then the fields of those ----
const inPage = (pc, js) => pc.shell.run(`(() => { const all = [...document.querySelectorAll(".appset .sync-page button, .appset .sync-page input")]; ${js} })()`);
/**
 * On the page of a computer that does not sync: picks the way it works (`way`: server, folder),
 * whether it starts or joins (`step`), and on a server with what (`using`: account, none, code);
 * true once their form shows, all three ways and both steps on show.
 */
async function chooseWay(pc, way, step, using) {
  await syncPage(pc);
  const q = (sel) => pc.shell.run(`!!document.querySelector('.appset .sync-page ${sel}')`);
  if (!(await until(async () => (await q(`[data-step="${step}"]`)) === true, 8000))) return false;
  const steps = await pc.shell.run(`document.querySelectorAll(".appset .sync-page [data-step]").length`);
  const ways = await pc.shell.run(`document.querySelectorAll(".appset .sync-page [data-way]").length`);
  await pc.shell.run(`document.querySelector('.appset .sync-page [data-step="${step}"]').click()`);
  if (!(await until(async () => (await q(`[data-way="${way}"]`)) === true, 8000))) return false;
  await pc.shell.run(`document.querySelector('.appset .sync-page [data-way="${way}"]').click()`);
  if (using) {
    await until(async () => (await q(`[data-using="${using}"]`)) === true, 8000);
    await pc.shell.run(`document.querySelector('.appset .sync-page [data-using="${using}"]')?.click()`);
  }
  return steps === 2 && ways === 3 && until(async () => (await q("input")) === true, 8000);
}
/** Types into the field of the page named `label` (a switch: turned on or off); false when there is none. */
const fill = (pc, label, value) => inPage(pc, `const i = all.find((x) => x.tagName === "INPUT" && x.getAttribute("aria-label") === ${JSON.stringify(label)});
  if (!i) return false;
  if (i.type === "checkbox") i.checked = ${Boolean(value)}; else i.value = ${JSON.stringify(String(value))};
  i.dispatchEvent(new Event("input", { bubbles: true }));
  return true;`);
/** Clicks the page's button `text`; false when there is none. */
const press = (pc, text) => inPage(pc, `const b = all.find((x) => x.tagName === "BUTTON" && x.textContent.trim() === ${JSON.stringify(text)}); b?.click(); return !!b;`);
/**
 * The code a dialog shows once (a recovery key, a group's code): read; ✕ does not close it; a
 * wrong end is refused and said; its last 4 characters, in lower case, close it.
 */
async function typeBack(pc) {
  if (!(await until(async () => Boolean(await pc.shell.run(`document.querySelector(".modal .sync-code")?.textContent`)), 40000))) return { code: null };
  const code = (await pc.shell.run(`document.querySelector(".modal .sync-code").textContent`)).trim();
  const last = code.replace(/[\s-]/g, "").slice(-4);
  const submit = (typed) => pc.shell.run(`(() => { const i = document.querySelector(".modal input.sync-retype"); if (!i) return false;
    i.value = ${JSON.stringify(typed)}; i.dispatchEvent(new Event("input", { bubbles: true })); i.form.requestSubmit(); return true; })()`);
  const problem = () => pc.shell.run(`document.querySelector(".modal .sync-retype-problem")?.textContent || ""`);
  await pc.shell.run(`document.querySelector(".modal .d-head .ibtn")?.click()`);
  const stays = Boolean(await pc.shell.run(`!!document.querySelector(".modal .sync-code")`)) && /last 4 characters/.test(await problem());
  const typedWrong = await submit(last === "0000" ? "1111" : "0000");
  const refused = typedWrong && Boolean(await pc.shell.run(`!!document.querySelector(".modal .sync-code")`)) && /not how it ends/.test(await problem());
  await submit(` ${last.toLowerCase()} `);
  const closed = await until(async () => (await pc.shell.run(`!document.querySelector(".modal .sync-code")`)) === true, 5000);
  return { code, stays, refused, closed };
}
const closeSettings = (pc) => pc.shell.run(`document.querySelector('.appset button[aria-label="Close"]')?.click()`);
/** The strip of sync trouble under the title bar, as shown now (after the window is told it came back): its text, or null. */
const strip = async (pc) => {
  await pc.shell.run(`window.dispatchEvent(new Event("focus"))`);
  await sleep(400);
  return pc.shell.run(`(() => { const b = document.getElementById("syncBar"); return b && !b.hidden ? b.textContent : null; })()`);
};

const pcs = [];
const done = async () => {
  // Each computer forgets its sync keys (Credential Manager), then goes.
  for (const pc of pcs) {
    if (pc.exited) continue;
    await Promise.race([pc.invoke("sync_leave"), sleep(3000)]);
    void pc.invoke("window_action", { action: "quit" });
    await until(() => pc.exited, 6000);
    if (!pc.exited) pc.app.kill();
  }
  server?.kill();
  await sleep(500);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} failed` : "\nAll passed");
  process.exit(failed ? 1 : 0);
};

console.log("Two computers and a server");
check(await until(async () => (await fetch(`${directUrl}/v1/info`).then((r) => r.json()).catch(() => null))?.name === "glyx-sync", 15000), "glyx-sync answers");
const office = await computer("office");
const home = await computer("home");
check(Boolean(office && home), "both Glyx started, each with its To-do card", startWhy);
if (!office || !home) {
  for (const pc of [office, home]) if (pc) pcs.push(pc);
  failed++;
  await done();
}
pcs.push(office, home);
check((await office.status()).state === "off" && (await home.status()).state === "off", "neither syncs yet");

if (process.env.GLYX_SYNC_FOLDER) {
  console.log("Through a folder, with no server");
  const shared = path.join(work, "shared");
  await office.type("Written at the office");
  await home.type("Was at home already");
  check(await office.has("Written at the office") && await home.has("Was at home already"), "each has a task of its own");
  check(await chooseWay(office, "folder", "start"), "Settings › Sync, off, shows the three ways and whether to start or join; the folder's form with it");
  check(await fill(office, "Folder", shared), "the office types the folder");
  if (process.env.GLYX_SHOT) {
    // A picture of the page while sync is off, the folder's way chosen.
    await sleep(500);
    const png = (await office.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
    if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-off.png`, Buffer.from(png, "base64"));
  }
  await press(office, "Start syncing");
  const typedBack = await typeBack(office);
  const begun = { ok: typedBack.code };
  check(/^[0-9A-Z]{5}(-[0-9A-Z]{1,5}){5}$/.test(begun.ok || ""), "the office starts a group in the folder and is shown its code", typedBack);
  check(typedBack.stays && typedBack.refused && typedBack.closed, "the code's dialog stays until its last 4 characters are typed back (✕ and a wrong end refused)", typedBack);
  await closeSettings(office);
  check(await until(async () => (await office.status()).state === "ok" && (await office.status()).pushed > 0, 20000), "its data goes into the folder", await office.status());
  const inFolder = fs.readdirSync(shared, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name)));
  check(inFolder.length >= 4 && !inFolder.some((b) => b.includes("Written at the office") || b.includes("glyx.todo") || b.includes("OFFICE")), "the folder holds nothing a reader of it can make sense of, not a computer's name");
  check(Boolean((await home.invoke("sync_join", { folder: path.join(work, "nothing-here"), name: "HOME", how: "recovery", code: begun.ok })).error), "a folder with no group in it is not joined");
  const homeFolder = await chooseWay(home, "folder", "join");
  const typed = homeFolder && await fill(home, "Folder", shared)
    && await fill(home, "Group's code or invite code", begun.ok.toLowerCase().replaceAll("-", " ")) && await press(home, "Join");
  check(typed && await until(async () => Boolean((await home.status()).member), 30000), "home joins with the group's code, typed in lower case in Settings › Sync", await home.status());
  await closeSettings(home);
  check((await home.status()).paused === true && Boolean((await home.status()).review), "home is shown what joining adds, before anything is merged", await home.status());
  await home.invoke("sync_pause", { paused: false });
  check(await home.has("Written at the office") && await office.has("Was at home already"), "each gets the other's task, and keeps its own", [await home.shown(), await office.shown()]);
  let t0 = Date.now();
  await home.type("Typed at home");
  check(await office.has("Typed at home"), "typed at home, shown at the office", await office.shown());
  console.log(`       (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  t0 = Date.now();
  await office.type("Typed at the office");
  check(await home.has("Typed at the office"), "typed at the office, shown at home", await home.shown());
  console.log(`       (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  check(await until(async () => ((await office.status()).joined || []).some((j) => j.name === "HOME" && j.via === "code"), 30000), "the office says that HOME joined, with the group's code", (await office.status()).joined);

  await syncPage(office, "folder");
  const seen = () => office.shell.run(`[...document.querySelectorAll(".appset .as-label, .appset .as-group h4, .appset .as-group > p")].map((n) => n.textContent.trim())`);
  check(await until(async () => {
    const have = (await seen()) || [];
    return ["Computers", "OFFICE (this computer)", "HOME", "Your folder", "Group's code", "Manage synced data"].every((w) => have.includes(w)) && !have.includes("Account");
  }, 15000), "Settings shows the folder and both computers, and no account", await seen());
  check(office.shell.errors.length === 0, "the shell threw nothing", office.shell.errors.slice(0, 3));
  await office.shell.run(`document.querySelector('.appset button[aria-label="Close"]')?.click()`);
  const noAccount = await office.invoke("sync_password", { old: "anything", recovery: null, password: "a new password" });
  check(/no account/.test(noAccount.error || ""), "a password is not something a folder's group has", noAccount);
  const invited = (await office.invoke("sync_invite", { days: 1 })).ok;
  const listed = (await office.invoke("sync_devices")).ok;
  check(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/.test(invited?.code || "") && listed?.invites?.length === 1 && listed.devices.length === 2, "an invite is made, and waits in the folder", [invited, listed]);

  console.log("The office removes home");
  const homeId = listed.devices.find((d) => d.name === "HOME")?.id;
  const cut = await office.invoke("sync_device_remove", { device: homeId });
  check(!cut.error, "removed", cut);
  check(await until(async () => (await home.status()).state === "removed", 40000), "home finds its record marked, and stops", await home.status());
  check(/removed from your sync group/.test((await strip(home)) || ""), "home says so in a strip under the title bar", await strip(home));
  check((await strip(office)) === null, "the office, which syncs fine, shows no strip", await strip(office));
  const did =((await office.invoke("sync_log")).ok?.entries || []).map((e) => e.what);
  check(did.includes("resealed"), "the office sealed every block again with the new key", did.slice(0, 6));
  const after = (await office.invoke("sync_devices")).ok;
  check(after.devices.filter((d) => !d.removed).length === 1 && after.invites.length === 0, "one computer is left in the group, and the invite went with the old key", after);
  await office.type("After home was removed");
  await sleep(8000);
  check(!(await home.shown()).includes("After home was removed") && (await home.shown()).includes("Typed at home"), "home gets nothing written after, and keeps what it had");
  const usedInvite = await home.invoke("sync_join", { folder: shared, name: "HOME", how: "invite", code: invited.code });
  check(Boolean(usedInvite.error), "the invite from before the removal lets nobody in", usedInvite);
  const back = await home.invoke("sync_join", { folder: shared, name: "HOME", how: "recovery", code: begun.ok });
  await home.invoke("sync_pause", { paused: false });
  check(!back.error && await home.has("After home was removed", 40000), "with the group's code home is back, and reads what was written with the new key", [back, await home.shown()]);
  const both = [await office.shown(), await home.shown()].map((l) => [...l].sort().join(" | "));
  check(both[0] === both[1], "both computers show the same tasks", both);

  console.log("The code got out: the office gives the group a new one");
  const recoded = await office.invoke("sync_new_code");
  check(/^[0-9A-Z]{5}(-[0-9A-Z]{1,5}){5}$/.test(recoded.ok || "") && recoded.ok !== begun.ok, "the office gets a new group's code", recoded);
  await office.type("After the new code");
  check(await home.has("After the new code", 40000), "home goes on with no code typed, and reads what is written after", await home.shown());
  await home.invoke("sync_leave");
  const oldCode = await home.invoke("sync_join", { folder: shared, name: "HOME", how: "recovery", code: begun.ok });
  check(Boolean(oldCode.error), "the old code no longer comes in", oldCode);
  const newCode = await home.invoke("sync_join", { folder: shared, name: "HOME", how: "recovery", code: recoded.ok });
  await home.invoke("sync_pause", { paused: false });
  check(!newCode.error && await home.has("After the new code", 40000), "the new one does, and reads what is there", [newCode, await home.shown()]);
  await done();
}

console.log("The office makes an account and a group");
await office.type("Written at the office");
await home.type("Was at home already");
check(await office.has("Written at the office") && await home.has("Was at home already"), "each has a task of its own");
const account = { login: `smoke-${Date.now()}@example.com`, password: "a long password" };
// In Settings › Sync, as a person would: the server's way, an account made there.
check(await chooseWay(office, "server", "start", "account"), "Settings › Sync, off, asks where and whether to start or join first; then only the server's form");
check(await fill(office, "Server address", serverUrl) && await fill(office, "Login", account.login)
  && await fill(office, "Password", account.password) && await fill(office, "This is a new account", true), "the office types the server and a new account");
await press(office, "Start syncing");
const shownKey = await typeBack(office);
const started = { ok: shownKey.code };
check(/^[0-9A-Z]{5}(-[0-9A-Z]{1,5}){5}$/.test(started.ok || ""), "it gets a recovery key to write down", shownKey);
check(shownKey.stays && shownKey.refused && shownKey.closed, "the key's dialog stays until its last 4 characters are typed back (✕ and a wrong end refused)", shownKey);
await closeSettings(office);
check(await until(async () => (await office.status()).state === "ok" && (await office.status()).pushed > 0, 20000), "and its data goes to the server", await office.status());
const kept = external ? [] : fs.readdirSync(path.join(work, "server"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name)));
if (!external) check(!kept.some((b) => b.includes("Written at the office") || b.includes("glyx.todo")), "the server holds nothing it can read");

console.log("Home joins with an invite code, hours later");
const invite = (await office.invoke("sync_invite", { days: 7 })).ok;
check(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/.test(invite?.code || ""), "the office makes a code good for a week", invite);
const withCode = await chooseWay(home, "server", "join", "code");
const joined = withCode && await fill(home, "Server address", serverUrl)
  && await fill(home, "Invite code or recovery key", invite.code.toLowerCase()) && await press(home, "Join");
check(joined && await until(async () => Boolean((await home.status()).member), 30000), "home joins with it, typed in lower case under Sync server › Join a group › With an invite code", await home.status());
await closeSettings(home);
// Both hold tasks: home is shown what joining adds, and nothing is merged until it says go.
const looked = await home.status();
check(looked.paused === true && (looked.review || []).some((p) => p.plugin === "glyx.todo" && p.both === 1), "home is shown what joining adds, before anything is merged", looked);
await sleep(3000);
if (process.env.GLYX_SHOT) {
  await syncPage(home, "review");
  await home.shell.run(`document.querySelector('.appset button[aria-label="Close"]')?.click()`);
}
check(!(await home.shown()).includes("Written at the office") && !(await office.shown()).includes("Was at home already"), "and until it says go, nothing is merged");
check(/waiting for you/.test((await strip(home)) || ""), "a strip under the title bar says sync waits for home's go", await strip(home));
check(!(await home.invoke("sync_pause", { paused: false })).error && !(await home.status()).review, "home says go");
check((await strip(home)) === null, "and the strip goes", await strip(home));
check(await home.has("Written at the office"), "the office's task shows at home, with no reload", await home.shown());
check((await home.shown()).includes("Was at home already"), "and home kept its own");
check(await office.has("Was at home already"), "home's task shows at the office too", await office.shown());
const again = await home.invoke("sync_join", { server: serverUrl, name: "X", how: "invite", code: invite.code });
check(Boolean(again.error), "a computer that syncs does not join twice", again);
// The office is told that a computer came in, until its user has seen it.
const came = async () => ((await office.status()).joined || []).find((j) => j.name === "HOME");
check(await until(async () => Boolean(await came()), 25000), "the office says that HOME joined, and how", (await office.status()).joined);
if (process.env.GLYX_SERVER_CLOCK) {
  const off = (await office.status()).clock;
  check(Math.abs(off - Number(process.env.GLYX_SERVER_CLOCK)) < 5000, "the office knows how far its clock is from the server's, and syncs all the same", off);
}

console.log("Each sees what the other does");
let t = Date.now();
await home.type("Typed at home");
check(await office.has("Typed at home"), "typed at home, shown at the office", await office.shown());
console.log(`       (${((Date.now() - t) / 1000).toFixed(1)} s)`);
t = Date.now();
await office.type("Typed at the office");
check(await home.has("Typed at the office"), "typed at the office, shown at home", await home.shown());
console.log(`       (${((Date.now() - t) / 1000).toFixed(1)} s)`);
// GLYX_TIMES=<n>: n more tasks each way, timed, to see how long a change takes to show.
for (let i = 0; i < Number(process.env.GLYX_TIMES || 0); i++) {
  for (const [from, to] of [[home, office], [office, home]]) {
    const t0 = Date.now();
    await from.type(`Timed ${i} from ${from.name}`);
    const got = await to.has(`Timed ${i} from ${from.name}`);
    console.log(`       ${from.name} to ${to.name}: ${got ? `${((Date.now() - t0) / 1000).toFixed(1)} s` : "not shown"}`);
    await sleep(700 * (i + 1));
  }
}
// What each computer counts of its own is not merged: each keeps its number, and shows the other's.
if (USAGE) {
check((await office.count(11)) === "ok" && (await home.count(5)) === "ok", "each counts its own tokens of one day");
const sees = (rows, mine, theirs) => rows.some((r) => r[0] === mine[0] && r[1] === true && r[2] === mine[1]) && rows.some((r) => r[0] === theirs[0] && r[1] === false && r[2] === theirs[1]);
check(await until(async () => sees(await home.days(), ["HOME", 5], ["OFFICE", 11]), 20000), "home has its own 5 and sees the office's 11", await home.days());
check(await until(async () => sees(await office.days(), ["OFFICE", 11], ["HOME", 5]), 20000), "the office has its own 11 and sees home's 5", await office.days());
if (process.env.GLYX_SHOT) {
  // A picture of home's dashboard once the office counted tokens today: the usage card says so.
  await home.shell.run(`document.querySelector('.appset button[aria-label="Close"]')?.click()`);
  const today = new Date().toLocaleDateString("sv");
  await office.count(1234567, today);
  await until(async () => (await home.usage?.run(`host.state("days").then((s) => s.devices.some((d) => !d.me && d.value?.["${today}"]))`)) === true, 15000);
  await sleep(1500);
  const png = (await home.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-usage.png`, Buffer.from(png, "base64"));
  console.log(`       the usage card's legend at home: ${JSON.stringify(await home.usage?.run(`document.querySelector(".b-head .lg")?.textContent ?? null`))}`);
}
}
// A task deleted at home (its list written without it) goes at the office, and stays gone.
const dropped = await home.todo.run(`host.storage.get("todo:default").then((l) => host.storage.set("todo:default", l.filter((x) => x.text !== "Written at the office"))).then(() => "ok", (e) => String(e?.message || e))`);
check(dropped === "ok", "home deletes a task", dropped);
check(await until(async () => !(await office.shown()).includes("Written at the office"), 20000), "it goes at the office", await office.shown());
await office.type("After the delete");
await home.has("After the delete");
check(!(await home.shown()).includes("Written at the office") && !(await office.shown()).includes("Written at the office"), "and does not come back with the next change");

console.log("An earlier version, from the server");
// A task typed, then deleted by mistake; both changes reach home. The server kept the write before.
await office.type("Deleted by mistake");
check(await home.has("Deleted by mistake"), "a task typed at the office is at home");
await sleep(1500);
await office.todo.run(`host.storage.get("todo:default").then((l) => host.storage.set("todo:default", l.filter((x) => x.text !== "Deleted by mistake")))`);
check(await until(async () => !(await home.shown()).includes("Deleted by mistake"), 20000), "deleted at the office, it goes at home");
const same = (await home.invoke("sync_check")).ok || [];
check(same.length > 0 && same.every((p) => !p.add && !p.both && !p.send) && same.some((p) => p.plugin === "glyx.todo" && p.same >= 1), "a check finds the same on home as on the server", same);
const keys = (await home.invoke("sync_keys")).ok || {};
const versions = (await home.invoke("sync_versions", { plugin: "glyx.todo", key: "todo:default" })).ok || [];
check((keys["glyx.todo"] || []).includes("todo:default") && versions.length >= 1, "home lists the earlier versions the server keeps of the list", [keys, versions]);
const seenThen = await home.invoke("sync_version", { plugin: "glyx.todo", key: "todo:default", seq: versions[0]?.seq ?? 0 });
check((seenThen.ok?.text || "").includes("Deleted by mistake") && seenThen.ok.count >= 1, "and looks at what it held before the delete", seenThen);
const brought = await home.invoke("sync_restore", { plugin: "glyx.todo", key: "todo:default", seq: versions[0]?.seq ?? 0 });
check(brought.ok === true, "brought back at home", brought);
check(await home.has("Deleted by mistake") && await office.has("Deleted by mistake"), "the task is back on both, and nothing else went", [await home.shown(), await office.shown()]);

if (!external) {
console.log("The line hangs");
// Not down: connected, and silent. Nothing is refused and nothing closes.
hold(true);
await office.type("Written while the line hung");
t = Date.now();
check(await until(async () => (await office.status()).state === "offline", 70000), "the office gives up on the silent line and says so", await office.status());
console.log(`       (${((Date.now() - t) / 1000).toFixed(1)} s)`);
t = Date.now();
const asked = await office.invoke("sync_plugins");
check(Array.isArray(asked.ok) && Date.now() - t < 25000, "Settings still gets its answers meanwhile", Date.now() - t);
check((await office.shown()).includes("Written while the line hung"), "what was typed is kept here");
hold(false);
check(await home.has("Written while the line hung", 75000), "the line carries again: home gets what was typed", await home.shown());
check(await until(async () => (await office.status()).state === "ok", 20000), "and the office is up to date", await office.status());

console.log("The server goes away, and comes back");
// Killed, not asked to stop: what it kept is what it had written down.
server.kill();
await sleep(500);
await office.type("Written while the server was away, at the office");
await home.type("Written while the server was away, at home");
const offline = async () => [(await office.status()).state, (await home.status()).state];
check(await until(async () => (await offline()).every((s) => s === "offline"), 30000), "both say the server cannot be reached", await offline());
check((await office.shown()).includes("Written while the server was away, at the office") && (await home.shown()).includes("Written while the server was away, at home"), "each keeps what it wrote meanwhile");
server = startServer();
check(await until(async () => (await fetch(`${directUrl}/v1/info`).then((r) => r.json()).catch(() => null))?.name === "glyx-sync", 15000), "the server is back, with what it had");
t = Date.now();
const met = (await office.has("Written while the server was away, at home", 75000)) && (await home.has("Written while the server was away, at the office", 75000));
check(met, "each gets what the other wrote while it was away", [await office.shown(), await home.shown()]);
console.log(`       (${((Date.now() - t) / 1000).toFixed(1)} s after it came back)`);
check(await until(async () => (await offline()).every((s) => s === "ok"), 20000), "and both are up to date again", await offline());
}

console.log("Settings › Sync");
await syncPage(office, "top");
if (process.env.GLYX_SHOT) {
  // The account's page, and the dialog that changes the password, opened and dismissed.
  await office.shell.run(`document.querySelector('.appset [data-view="account"]')?.click()`);
  await sleep(700);
  await office.shell.run(`[...document.querySelectorAll(".appset .sync-page button")].find((b) => b.textContent.trim() === "Change…")?.click()`);
  await sleep(700);
  const png = (await office.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-password.png`, Buffer.from(png, "base64"));
  await office.shell.run(`[...document.querySelectorAll(".pin-form button")].find((b) => b.textContent.trim() === "Cancel")?.click()`);
  await office.shell.run(`document.querySelector(".appset .sp-back")?.click()`);
  await sleep(300);
}
const labels = () => office.shell.run(`[...document.querySelectorAll(".appset .as-label, .appset .as-group h4")].map((n) => n.textContent.trim())`);
check(await until(async () => {
  const have = (await labels()) || [];
  return ["Waiting for you", "HOME joined", "The way it works", "Your own server", "Computers", "OFFICE (this computer)", "HOME", "Manage synced data", "Account", "Activity"].every((w) => have.includes(w));
}, 15000), "says the way it works, lists both computers, and says that HOME is new", await labels());
const buttons = (await office.shell.run(`[...document.querySelectorAll(".appset .sync-page button")].map((b) => b.textContent.trim())`)) || [];
// Another computer's Rename, Replace and Remove are under its ⋯ button (sync-settings.js).
check(["Change it…", "Look…", "⋯", "Not me: remove it"].every((b) => buttons.includes(b)), "with a way to change it, earlier versions, and another computer's ⋯ menu", buttons);
await office.shell.run(`[...document.querySelectorAll(".appset .sync-page button")].find((b) => b.textContent.trim() === "OK")?.click()`);
check(await until(async () => !(await came()) && !((await labels()) || []).includes("HOME joined"), 10000), "seen, the note of the new computer goes", (await office.status()).joined);
// The versions of the list, in their dialog.
await office.shell.run(`[...document.querySelectorAll(".appset .sync-page button")].find((b) => b.textContent.trim() === "Look…")?.click()`);
await until(async () => (await office.shell.run(`!!document.querySelector(".modal select")`)) === true, 5000);
await office.shell.run(`(() => { const s = document.querySelector(".modal select"); if (s.value !== "glyx.todo") (s.value = "glyx.todo", s.dispatchEvent(new Event("change"))); })()`);
const inDialog = () => office.shell.run(`[...document.querySelectorAll(".modal .sync-version-head span")].map((n) => n.textContent.trim())`);
check(await until(async () => ((await inDialog()) || []).some((l) => /written on (OFFICE|HOME)$/.test(l)), 10000), "the dialog lists them with the computer that wrote each", await inDialog());
// Look: the old list as rows of its tasks' text, the raw text behind Show raw.
await office.shell.run(`[...document.querySelectorAll(".modal .sync-version button")].find((b) => b.textContent.trim() === "Look")?.click()`);
const looks = () => office.shell.run(`[...document.querySelectorAll(".modal .sync-look-rows li")].map((n) => n.textContent.trim())`);
const typedTasks = ["Written at the office", "Was at home already", "Typed at home", "Typed at the office", "After the delete", "Deleted by mistake",
  "Written while the line hung", "Written while the server was away, at the office", "Written while the server was away, at home"];
check(await until(async () => ((await looks()) || []).some((l) => typedTasks.includes(l.replace(/^✓ /, ""))), 10000), "Look shows the old list as its tasks, one per row", await looks());
await office.shell.run(`[...document.querySelectorAll(".modal .sync-look button")].find((b) => b.textContent.trim() === "Show raw")?.click()`);
const raw = await office.shell.run(`(() => { const r = document.querySelector(".modal .sync-look-raw"); return r && !r.hidden ? r.textContent : null; })()`);
check(/^\d+ entr(y|ies)\. \[/.test(raw || ""), "and Show raw shows the text as it was", raw);
if (process.env.GLYX_SHOT) {
  await sleep(900);
  const png = (await office.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-versions.png`, Buffer.from(png, "base64"));
}
await office.shell.run(`document.querySelector(".modal .d-head .ibtn")?.click()`);
// What sync did is a page of its own, with the check.
await office.shell.run(`document.querySelector('.appset [data-view="activity"]')?.click()`);
check(await until(async () => (await office.shell.run(`!!document.querySelector(".appset .sync-log-w")`)) === true, 8000), "Activity opens its page");
const lines = (await office.shell.run(`[...document.querySelectorAll(".appset .sync-log-w")].map((n) => n.textContent.trim())`)) || [];
check(lines.some((l) => l.startsWith("Sent To-do")) && lines.some((l) => /^(Received|Merged) To-do .* · HOME$/.test(l)), "and what it sent and what it got from home", lines.slice(0, 8));
await syncPage(office, "end", true);
// Nothing lost to a later change here (lists merge); the commands answer all the same.
const lost = await office.invoke("sync_lost");
const none = await office.invoke("sync_lost_decide", { plugin: "glyx.todo", key: "todo:default", restore: true });
check(Array.isArray(lost.ok) && lost.ok.length === 0 && /nothing is kept/.test(none.error || ""), "no value was replaced by a later one, and none can be put back", [lost, none]);
const logFile = fs.readdirSync(path.join(work, "office"), { recursive: true }).map(String).find((f) => f.endsWith("sync-log.jsonl"));
const logged = logFile ? fs.readFileSync(path.join(work, "office", logFile), "utf8").trim().split(/\r?\n/).map((l) => JSON.parse(l)) : [];
check(logged.some((e) => e.what === "started") && logged.some((e) => e.what === "sent" && e.plugin === "glyx.todo") && !JSON.stringify(logged).includes("Written at the office"),
  "the log is a file too: what was done, and none of the data", logFile);
check(office.shell.errors.length === 0, "the shell threw nothing", office.shell.errors.slice(0, 3));

console.log("The account's password");
const changed = await office.invoke("sync_password", { old: account.password, recovery: null, password: "another password" });
check(!changed.error, "the office changes it, knowing the one it has", changed);
const old = await office.invoke("sync_password", { old: account.password, recovery: null, password: "yet another one" });
check(Boolean(old.error), "the one before no longer works", old);
// Forgotten: the recovery key sets it anew (to the first one, which home signs in with below).
const anew = await office.invoke("sync_password", { old: null, recovery: started.ok, password: account.password });
check(!anew.error, "forgotten, it is set anew with the recovery key", anew);
const neither = await office.invoke("sync_password", { old: null, recovery: null, password: "no way in" });
check(Boolean(neither.error), "with neither, it is not", neither);

console.log("The office removes home");
const group = (await office.invoke("sync_devices")).ok;
const homeId = group?.devices?.find((d) => d.name === "HOME")?.id;
check(group?.devices?.length === 2 && group.account === account.login && Boolean(homeId), "the group lists two computers under the account", group);
const removed = await office.invoke("sync_device_remove", { device: homeId });
check(!removed.error, "removed", removed);
check(await until(async () => (await home.status()).state === "removed", 25000), "home is told, and stops", await home.status());
check(/removed from your sync group/.test((await strip(home)) || ""), "home says so in a strip under the title bar", await strip(home));
await home.shell.run(`[...document.querySelectorAll("#syncBar button")].find((b) => b.textContent.trim() === "Open Sync settings")?.click()`);
check(await until(async () => (await home.shell.run(`!!document.querySelector('.appset .as-link[data-for="sync"][aria-current]') && !!document.querySelector(".appset .sync-page [data-step]")`)) === true, 8000),
  "its button opens Settings › Sync, where setting up sync is asked again");
await closeSettings(home);
check((await home.shown()).includes("Typed at home"), "home's data stays where it is");
await office.type("After home was removed");
// Shown on the office first: a task the smoke failed to type is not a task sync lost.
check(await office.has("After home was removed"), "the office has its own task", await office.shown());
await sleep(6000);
check(!(await home.shown()).includes("After home was removed"), "and it gets nothing written after");

console.log("Home signs in with the account");
// In Settings › Sync: Sync server › Join a group › With my account, Sign in.
const signIn = await chooseWay(home, "server", "join", "account") && await fill(home, "Server address", serverUrl)
  && await fill(home, "Login", account.login) && await fill(home, "Password", account.password) && await press(home, "Sign in");
check(signIn && await until(async () => Boolean((await home.status()).member), 30000), "signed in there, with nothing carried from the office", await home.status());
await closeSettings(home);
// It missed a task and holds all the others: shown again, and let through.
check(Boolean((await home.status()).review), "home is shown again what joining adds", await home.status());
await home.invoke("sync_pause", { paused: false });
check(await home.has("After home was removed"), "what it missed arrives", await home.shown());
const wrong = await office.invoke("sync_join", { server: serverUrl, name: "X", how: "login", code: account.login, password: "not the password" });
check(Boolean(wrong.error), "a wrong password is refused", wrong);
const both = [await office.shown(), await home.shown()].map((l) => [...l].sort().join(" | "));
check(both[0] === both[1], "both computers show the same tasks", both);

console.log("On the web, with no computer at hand");
// The account page as the server serves it, and its own code (the key from the password) run here.
const pageFiles = await Promise.all(["/", "/console.js", "/kdf.js", "/argon2id.js", "/console.css"].map((f) => web("GET", f)));
check(pageFiles.every((f) => f.status === 200 && f.rules.includes("default-src 'none'")) && pageFiles[0].type.startsWith("text/html") && pageFiles[0].text.includes("console.js"),
  "the server serves the account page, which loads nothing from elsewhere", pageFiles.map((f) => [f.status, f.type]));
const { authKey, b64 } = await import(new URL("../../src-tauri/crates/sync-server/web/kdf.js", import.meta.url));
const costs = (await web("GET", `/v1/accounts/${encodeURIComponent(account.login)}/kdf`)).data?.kdf;
t = Date.now();
const key = await authKey(account.password, costs);
const signedIn = await web("POST", "/v1/sessions", { body: { login: account.login, auth: b64(key) } });
check(signedIn.status === 200 && Boolean(signedIn.data?.session), `the page's key from the password (${((Date.now() - t) / 1000).toFixed(1)} s) signs in to the account Glyx made`, [costs, signedIn.status]);
const wrongKey = await web("POST", "/v1/sessions", { body: { login: account.login, auth: b64(await authKey("not the password", costs)) } });
check(wrongKey.status === 401, "another password's does not", wrongKey.status);
const session = signedIn.data?.session;
const seenOnWeb = (await web("GET", "/v1/account", { session })).data || {};
const homeNow = (seenOnWeb.devices || []).find((d) => d.name === "HOME" && !d.removed);
check((seenOnWeb.devices || []).filter((d) => !d.removed).length === 2 && Boolean(homeNow) && seenOnWeb.used > 0 && (seenOnWeb.log || []).length > 0, "it shows the two computers, what is kept and what happened", seenOnWeb);
// Behind a reverse proxy, the addresses the server took its callers for (its own, unless it was told of the proxy).
if (external) console.log(`       callers as the server saw them: ${[...new Set((seenOnWeb.log || []).map((l) => l.from))].join(", ")}`);
// HOME is lost: removed from the web. It stops; the office, which holds the key, moves it on.
const cut = await web("DELETE", `/v1/account/devices/${homeNow?.id}`, { session });
check(cut.status === 200 && (await web("GET", "/v1/account", { session })).data?.rotate === true, "HOME is removed there; the key waits for a computer to move it on", cut.status);
check(await until(async () => (await home.status()).state === "removed", 40000), "home is told, and stops", await home.status());
const moved = async () => ((await office.invoke("sync_log")).ok?.entries || []).some((e) => e.what === "rotated");
check(await until(moved, 50000), "the office moves the key on, on its own", (await office.invoke("sync_log")).ok?.entries?.slice(0, 5));
check((await web("GET", "/v1/account", { session })).data?.rotate === false, "and the server knows it is done");
check((await web("DELETE", "/v1/sessions", { session })).status === 200 && (await web("GET", "/v1/account", { session })).status === 401, "signed out, the session is no good");
const backAgain = await home.invoke("sync_join", { server: serverUrl, name: "HOME", how: "login", code: account.login, password: account.password });
await home.invoke("sync_pause", { paused: false });
await office.type("After the web removal");
check(await office.has("After the web removal"), "the office has its own task", await office.shown());
check(!backAgain.error && await home.has("After the web removal", 40000), "home signs in again and reads what is written with the new key", [backAgain, await home.shown()]);

console.log("The dashboard, always shared (docs/profiles.md §6.5)");
const cards = (pc) => pc.shell.run(`[...document.querySelectorAll("#dash .widget")].map((w) => w.dataset.plugin)`);
const officeConfig = path.join(work, "office", "config", "glyx.json");
const homeConfig = path.join(work, "home", "config", "glyx.json");
const readBoard = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
// Each computer's pages became a profile of its own as it joined, and the other's came in beside them.
const profileCount = (file) => (readBoard(file).profiles || []).length;
check(await until(async () => profileCount(officeConfig) === 2 && profileCount(homeConfig) === 2, 30000), "each computer's pages are a profile of their own, on both",
  [readBoard(officeConfig).profiles, readBoard(homeConfig).profiles]);
// The office adds a Notes card to a page of its own profile (glyx.json edited, as Settings would write it).
const board = readBoard(officeConfig);
const officeName = (await office.status()).member?.name;
const officeProfile = board.profiles.find((p) => p.name === officeName)?.id;
const officePage = board.pages.find((p) => p.profile === officeProfile) || board.pages[0];
officePage.widgets.push({ plugin: "glyx.notes", x: 8, y: 0, cols: 8, rows: 8 });
fs.writeFileSync(officeConfig, JSON.stringify(board, null, 2));
const notesOn = (file) => readBoard(file).pages.find((p) => p.id === officePage.id)?.widgets.some((w) => w.plugin === "glyx.notes");
check(await until(async () => notesOn(officeConfig), 15000), "it adds a Notes card", await cards(office));
check(await until(async () => notesOn(homeConfig), 20000), "home gets the office's page, Notes card and all, with no restart", readBoard(homeConfig).pages.map((p) => p.name));
const homeBackups = fs.readdirSync(path.join(work, "home", "config", "backup")).filter((f) => f.startsWith("glyx-"));
check(homeBackups.length >= 1, "its own dashboard from before is in its config backups", homeBackups);
// Page by page: home adds a page, and one of its own (sync: false); the office gets the first only.
const homeBoard = JSON.parse(fs.readFileSync(homeConfig, "utf8"));
homeBoard.pages.push({ name: "Reading", widgets: [] }, { name: "Laptop only", sync: false, widgets: [] });
fs.writeFileSync(homeConfig, JSON.stringify(homeBoard, null, 2));
const tabsOf = (pc) => pc.shell.run(`[...document.querySelectorAll("#tabs > *")].map((t) => t.textContent.trim())`);
const officePages = () => JSON.parse(fs.readFileSync(officeConfig, "utf8")).pages.map((p) => p.name);
check(await until(async () => officePages().includes("Reading"), 30000), "a page home adds reaches the office", officePages());
check(!officePages().includes("Laptop only"), "home's own page does not", officePages());
check(await until(async () => ((await tabsOf(office)) || []).some((t) => t.includes("Reading")), 15000), "and shows as a tab there", await tabsOf(office));
check(notesOn(officeConfig), "the office's page keeps its Notes card", officePages());

console.log("What each computer counts stays apart, and shows on the other (docs/profiles.md §6.4)");
{
  const t = new Date();
  const dayKey = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  // Typing on the office's page; its Focus timer there, shown again on home's pages.
  const ob = readBoard(officeConfig);
  ob.pages.find((p) => p.id === officePage.id).widgets.push({ plugin: "glyx.keys", id: "keys-o", x: 0, y: 20, cols: 6, rows: 8, config: { range: "1d" } },
    { plugin: "glyx.timer", id: "timer-o", x: 6, y: 20, cols: 6, rows: 8 });
  fs.writeFileSync(officeConfig, JSON.stringify(ob, null, 2));
  const timerAt = (file) => readBoard(file).pages.findIndex((p) => p.widgets.some((w) => w.id === "timer-o" && !w.use));
  check(await until(async () => timerAt(homeConfig) >= 0, 30000), "home gets the office's Typing and Focus timer", readBoard(homeConfig).pages.map((p) => p.name));
  // Home: its own Typing on each of its pages without one, and the office's timer shown again,
  // on its own page too ("Laptop only", sync: false), which does not make the timer's data its own.
  const hb = readBoard(homeConfig);
  let keysHere = false;
  for (const p of hb.pages) {
    const has = (id) => p.widgets.some((w) => w.id === id || w.use === id);
    if (!has("timer-o")) p.widgets.push({ use: "timer-o", x: 6, y: 20, cols: 6, rows: 8 });
    if (has("keys-o")) continue;
    p.widgets.push(keysHere ? { use: "keys-h", x: 0, y: 20, cols: 6, rows: 8 } : { plugin: "glyx.keys", id: "keys-h", x: 0, y: 20, cols: 6, rows: 8, config: { range: "1d" } });
    keysHere = true;
  }
  fs.writeFileSync(homeConfig, JSON.stringify(hb, null, 2));
  const both = (file) => readBoard(file).pages.some((p) => p.widgets.some((w) => w.id === "keys-h"));
  check(await until(async () => both(officeConfig), 30000), "the office gets home's pages with them", readBoard(officeConfig).pages.map((p) => p.name));
  const frame = (pc, plugin, ready = "true") => until(async () => Boolean((pc[plugin] = await pc.page(plugin, ready))), 40000).then(() => pc[plugin]);
  const [ok, hk, ot, ht] = [await frame(office, "glyx.keys", "!!widget"), await frame(home, "glyx.keys", "!!widget"), await frame(office, "glyx.timer", "!!widget"), await frame(home, "glyx.timer", "!!widget")];
  check(Boolean(ok && hk && ot && ht), "both show Typing and the Focus timer", [Boolean(ok), Boolean(hk), Boolean(ot), Boolean(ht)]);
  // Settings › Sync says Typing's days are each computer's own, shown on the others.
  const each = ((await office.invoke("sync_plugins")).ok || []).find((p) => p.plugin === "glyx.keys")?.each || [];
  check(JSON.stringify(each).includes("Keys and words of each day"), "Typing's days are each computer's own", each);
  // The office's keys today, once its card wrote its own count (each computer's, never added up).
  const officeDays = () => ok?.run(`host.state("days").then((s) => s.value?.["${dayKey}"] ? "ok" : "none", (e) => String(e?.message || e))`);
  await until(async () => (await officeDays()) === "ok", 20000);
  const wrote = await ok?.run(`host.state("days").then((s) => s.patch({ "${dayKey}": { k: 1234, w: 200 } })).then(() => "ok", (e) => String(e?.message || e))`);
  const homeKeys = () => hk?.run(`document.getElementById("root").textContent`);
  check(wrote === "ok" && await until(async () => /Other computers\s*OFFICE 1,234/.test((await homeKeys()) || ""), 30000), "home's Typing shows the office's keys today", [wrote, (await homeKeys())?.slice(0, 200)]);
  // Three Focus rounds at the office: home's timer counts its own and says the office's.
  const rounds = await ot?.run(`widget.state.stats.patch({ [meKey()]: { day: today(), done: 3, name: me.name || "" } }).then(() => "ok", (e) => String(e?.message || e))`);
  const homeTimer = () => ht?.run(`document.body.textContent`);
  const statsOf = (f) => f?.run(`JSON.stringify({ me, stats: widget.state.stats.value, id: host.instance ?? null })`);
  check(rounds === "ok" && await until(async () => /\+3 on OFFICE/.test((await homeTimer()) || ""), 30000), "home's Focus timer says the office's rounds today",
    [rounds, await statsOf(ot), await statsOf(ht), (await homeTimer())?.replace(/\s+/g, " ").slice(0, 120)]);
}

console.log("A space for the office alone");
const space = await office.invoke("sync_space_new", { name: "Work", devices: [] });
check(typeof space.ok === "string" && space.ok.length === 16, "the office makes a space with itself in it", space);
const movedIn = await office.invoke("sync_assign", { plugin: "glyx.todo", space: space.ok });
check(!movedIn.error && movedIn.ok >= 1, "and moves the To-do list into it", movedIn);
check(await until(async () => (await home.status()).outside === 1, 30000), "home, not in it, no longer gets it, and asks what to do with its copy", await home.status());
const away = (await home.invoke("sync_outside")).ok;
check(away?.[0]?.id === space.ok && away[0].plugins.includes("glyx.todo"), "it lists the space and To-do", away);
check(!(await home.invoke("sync_outside_set", { id: space.ok, keep: false })).error, "home deletes its copy");
check(await until(async () => (await home.shown()).length === 0, 15000) && (await home.status()).outside === 0, "and it is gone there", await home.shown());
await office.type("Only at the office");
check(await office.has("Only at the office"), "the office has its own task");
await sleep(5000);
check(!(await home.shown()).includes("Only at the office"), "home gets nothing written in the space", await home.shown());
console.log("Which computers have what, in Settings › Sync");
await syncPage(office, "data");
await until(async () => (await office.shell.run(`!!document.querySelector('.appset [data-view="data"]')`)) === true, 8000);
await office.shell.run(`document.querySelector('.appset [data-view="data"]').click()`);
const homeDevice = (await home.status()).member?.device;
const boxOf = (key, id) => `document.querySelector('.appset .sync-tick[data-key="${key}"][data-pc="${id}"]')`;
const ticked = () => office.shell.run(`(() => { const b = ${boxOf("glyx.todo", homeDevice)}; return b && { on: b.checked, off: b.disabled, custom: document.querySelector('[data-mode="custom"]').getAttribute("aria-checked"),
  cols: [...document.querySelectorAll(".appset .sync-grid thead th.pc")].map((n) => n.lastChild.textContent.trim()) }; })()`);
check(await until(async () => Boolean(await ticked()), 10000), "the table opens");
let cells = await ticked();
check(cells?.on === false && cells.off === false && cells.custom === "true" && cells.cols.join() === "OFFICE,HOME", "a column for each computer, and To-do not on HOME", cells);
await office.shell.run(`${boxOf("glyx.todo", homeDevice)}.click()`);
const bar = await office.shell.run(`document.querySelector(".appset .sync-save")?.textContent`);
check(/To-do goes to HOME\./.test(bar || ""), "ticked, it says what Apply does", bar);
if (process.env.GLYX_SHOT) {
  await sleep(400);
  const png = (await office.shell.call("Page.captureScreenshot", { format: "png" })).result?.data;
  if (png) fs.writeFileSync(`${process.env.GLYX_SHOT}-data.png`, Buffer.from(png, "base64"));
}
await press(office, "Apply");
check(await home.has("Only at the office", 40000), "applied, home gets it back", await home.shown());
check(await until(async () => (await office.shell.run(`!document.querySelector(".appset .sync-save")`)) === true, 8000), "and nothing is left to apply");
await closeSettings(office);
const listedSpaces = (await office.invoke("sync_spaces")).ok;
check(listedSpaces?.plugins?.["glyx.todo"] === "", "on every computer is Everything again, not a space of all of them", listedSpaces);

if (!external) {
  console.log("Quit while the line hangs");
  // What is not sent yet is tried for a moment at Quit; a line that hangs does not keep Glyx open.
  hold(true);
  await office.type("Typed just before Quit");
  await sleep(600);
  t = Date.now();
  void office.invoke("window_action", { action: "quit" });
  check(await until(() => office.exited, 9000), "the office is gone within a few seconds", Date.now() - t);
  console.log(`       (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  hold(false);
}

await done();
