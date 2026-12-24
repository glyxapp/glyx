// Tries the Git app in a real Glyx against a real git: a debug build on its own config folder
// (as app-smoke.mjs; your dashboard and data are never touched), with two repositories in the
// app's list: one made here in the temp folder, where files are staged, committed, stashed and
// branches made; and this repository itself, which is only read (status, a diff, the history,
// the branches, a comparison). What the page shows is read back over the DevTools protocol.
//
//   cd src-tauri && cargo build        (the debug glyx.exe)
//   node tools/smoke/git-app.mjs [path to a debug glyx.exe] [folder for screenshots]
//
// Exit code 0 when every check passed.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const exe = process.argv[2] || path.join(ROOT, "src-tauri/target/debug/glyx.exe");
const shots = process.argv[3] || null;
if (!fs.existsSync(exe)) {
  console.error("Build first: cargo build (in src-tauri)");
  process.exit(1);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = await new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-git-smoke-"));
const configDir = path.join(work, "config");
fs.mkdirSync(path.join(configDir, "state"), { recursive: true });
fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({ pages: [{ name: "Home", widgets: [{ plugin: "glyx.git", x: 0, y: 0, cols: 8, rows: 8 }, { plugin: "glyx.clock", x: 8, y: 0, cols: 8, rows: 6 }] }] }, null, 2));

// A repository to change: three commits on main, a branch with one more, and a working folder
// with a changed file, a deleted one and a new one.
const repo = path.join(work, "try-repo");
fs.mkdirSync(path.join(repo, "src"), { recursive: true });
const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: ["ignore", "pipe", "pipe"] }).toString();
const lines = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";
git("init", "-q", "-b", "main");
for (const [k, v] of [["user.name", "Smoke"], ["user.email", "smoke@example.com"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git("config", k, v);
fs.writeFileSync(path.join(repo, "src/app.js"), lines(40));
fs.writeFileSync(path.join(repo, "README.md"), "# Try\n");
fs.writeFileSync(path.join(repo, "old.txt"), "going\n");
git("add", "-A");
git("commit", "-qm", "First");
fs.writeFileSync(path.join(repo, "src/app.js"), lines(40, { 5: "line five" }));
git("commit", "-qam", "Change line five");
git("switch", "-qc", "feature/one");
fs.writeFileSync(path.join(repo, "src/extra.js"), "export const extra = 1;\n");
git("add", "-A");
git("commit", "-qm", "Add extra");
git("switch", "-q", "main");
fs.writeFileSync(path.join(repo, "README.md"), "# Try\n\nMore.\n");
git("commit", "-qam", "Say more");
fs.writeFileSync(path.join(repo, "src/app.js"), lines(40, { 5: "line five", 3: "LINE 3", 36: "LINE 36" }));
fs.rmSync(path.join(repo, "old.txt"));
fs.writeFileSync(path.join(repo, "new file.txt"), "hello\n");
fs.writeFileSync(path.join(configDir, "state/git-repos.json"), JSON.stringify({ repos: [{ id: "try001", path: repo, name: "try-repo" }, { id: "glyx01", path: ROOT, name: path.basename(ROOT) }] }));

const app = spawn(exe, [], {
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
          if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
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
        return { ws, call, run, errors, url: t.url };
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || detail == null ? "" : `\n        ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};
// A file of the repository written: Windows refuses it for the moment git has it open to compare.
const put = async (file, text) => {
  for (let i = 0; ; i++) {
    try {
      return fs.writeFileSync(file, text);
    } catch (e) {
      if (i === 20) throw e;
      await sleep(100);
    }
  }
};
const until = async (test, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await test()) return true;
  return false;
};
const done = async () => {
  if (!exited) app.kill();
  await sleep(600);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} failed` : "\nAll passed");
  process.exit(failed ? 1 : 0);
};

const shell = await connect((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
if (!shell || !(await until(async () => (await shell.run(`!!document.getElementById("dash") && !!window.__TAURI__`)) === true, 20000))) {
  console.error("Glyx did not start, or its page did not load. Build again: cd src-tauri && cargo build");
  failed++;
  await done();
}
const shot = async (name) => {
  if (!shots) return;
  const { result } = await shell.call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(result.data, "base64"));
};
const frameOf = async (where) => {
  for (const t of (await targets()).filter((x) => x.type === "iframe" && x.url.includes("plugin.localhost/glyx.git/"))) {
    const page = await connect((x) => x.id === t.id, 1);
    if (page && (await where(page)) === true) return page;
    page?.ws.close();
  }
  return null;
};

console.log("The card");
let card = null;
check(await until(async () => Boolean((card = await frameOf((p) => p.run(`typeof host === "object" && host.mode === "card" && typeof Git === "object" && !!Git.state.status`)))), 30000), "the Git card read a status from the host");
if (!card) await done();
const cardText = await card.run(`document.getElementById("root").textContent`);
check(/try-repo.*main/s.test(cardText) && /app\.js/.test(cardText), "it names the repository, the branch and a changed file", cardText);
const first = await card.run(`JSON.stringify(Git.state.status.files.map((f) => f.x + f.y + " " + f.path).sort())`);
check(first === JSON.stringify([".D old.txt", ".M src/app.js", "?? new file.txt"]), "the status is the working folder's", first);
await shot("git-card");

console.log("The screen");
await shell.run(`document.querySelector("#btnApps")?.click()`);
await until(async () => (await shell.run(`document.querySelectorAll(".lnv-tile").length`)) > 0, 8000);
check((await shell.run(`(() => { const t = [...document.querySelectorAll(".lnv-tile")].find((x) => /^\\s*Git\\b/.test(x.textContent.trim())); if (!t) return false; t.click(); return true; })()`)) === true, "Mini apps has a Git tile", await shell.run(`[...document.querySelectorAll(".lnv-tile")].map((t) => t.textContent.trim().slice(0, 20)).join(" | ")`));
let page = null;
check(await until(async () => Boolean((page = await frameOf((p) => p.run(`typeof host === "object" && host.mode === "panel" && typeof GitScreen === "object" && !!Git.state.status && !!document.querySelector(".fs-l .tr")`)))), 20000), "its screen opens at the files of the branch");
if (!page) await done();
const text = (sel) => page.run(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((n) => n.textContent).join(" | ")`);
const click = (sel, has) => page.run(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => ${has ? `x.textContent.includes(${JSON.stringify(has)})` : "true"}); if (!n) return false; n.click(); return true; })()`);
const files = () => page.run(`JSON.stringify(Git.state.status.files.map((f) => f.x + f.y + " " + f.path).sort())`);
const settled = () => until(async () => (await page.run(`!Git.state.busy`)) === true, 15000);
const noted = () => text(".gnotes");
// Where the screen is, for a check that failed.
const screenNow = () => page.run(`JSON.stringify({ repo: Git.state.repo, busy: Git.state.busy, tab: GitScreen.state.tab, home: GitScreen.state.home, files: Git.state.status?.files.map((f) => f.x + f.y + " " + f.path), rows: [...document.querySelectorAll(".cl-lists .fr")].map((n) => n.textContent), diff: document.querySelector(".cols:not([hidden]) .dv-b")?.textContent.slice(0, 120), asks: document.querySelector("dialog.ga")?.textContent, held: !!document.querySelector(".g-hold"), visible: host.visible, hidden: document.hidden, sel: GitScreen.state.sel, edit: GitScreen.state.chEdit, pane: GitScreen.state.st.pane, stamp: Git.state.status?.stamp })`);
const place = (tab) => click(`.gr-b[data-tab="${tab}"]`);
// A right-click: the app's own menu at the pointer, never the webview's (Inspect).
const rightClick = (sel, has) => page.run(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => ${has ? `x.textContent.includes(${JSON.stringify(has)})` : "true"}); if (!n) return "none"; const r = n.getBoundingClientRect(); const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 5 }); n.dispatchEvent(e); const m = [...document.querySelectorAll(".gm .g-mi")].map((b) => b.textContent); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return JSON.stringify({ taken: e.defaultPrevented, menu: m }); })()`);

check((await page.run(`GitScreen.state.tab`)) === "files" && !!(await page.run(`document.querySelector('.gr-b[data-tab="files"][aria-current="page"]')`)), "it opens at Files, picked in the rail");
await place("changes");
check(await until(async () => (await page.run(`document.querySelectorAll(".cl-lists .fr").length`)) === 3, 8000), "Changes lists the three files", await text(".cl-lists .fr"));
// The bar has no branch nor sync buttons: they are on top of Changes, by the commit.
check((await page.run(`!document.querySelector(".gh .gh-br") && !document.querySelector(".gh .gh-sync")`)) === true, "the top bar: back, forward, Home and the repository only");
const syncRow = JSON.parse(await page.run(`(() => { const r = document.querySelector(".cols:not([hidden]) .cs-sy").getBoundingClientRect(); const h = document.querySelector(".cols:not([hidden]) .dv-h").getBoundingClientRect(); return JSON.stringify({ row: Math.round(r.height), head: Math.round(h.height) }); })()`));
check(syncRow.row === syncRow.head, "the branch and sync row is one line, as high as the diff's header beside it", syncRow);
check(/^main/.test(await text(".cols:not([hidden]) .cs-sy .gh-br")) && /Fetch.*Pull.*Publish/s.test(await text(".cols:not([hidden]) .cs-sy .gh-sync")), "Changes: the branch checked out, Fetch, Pull, Publish", await text(".cols:not([hidden]) .cs-sy"));
// A changed file shows its diff: no Edit | Diff switch; Discard and Stage last, Stage the last of all.
await click(".cl-lists .fr", "app.js");
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .dv-b .dl").length`)) > 0, 8000), "the first file's diff is drawn", await text(".cols:not([hidden]) .dv-b"));
await click(".cl-lists .fr", "app.js");
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .dv-b .dk").length`)) === 2, 8000), "app.js has two hunks", await text(".cols:not([hidden]) .dh-at"));
const inline = await page.run(`[...document.querySelectorAll(".cols:not([hidden]) .dl.add .dx")].map((n) => n.textContent).join("|")`);
check(/LINE/.test(inline), "and the part of each line that changed is marked", inline);
await shot("git-changes");

console.log("A hunk, a file, a commit");
await click(".cols:not([hidden]) .dh-a .btn", "Stage hunk");
check(await until(async () => (await files()) === JSON.stringify([".D old.txt", "?? new file.txt", "MM src/app.js"])), "one hunk staged: app.js is staged and changed", await files());
await page.run(`(async () => { await Git.run(null, (repo) => host.git.unstage({ repo, all: true })); })()`);
await until(async () => (await files()) === first);
await page.run(`(() => { const r = [...document.querySelectorAll(".cl-lists .fr")].find((x) => x.textContent.includes("new file.txt")); r.querySelector('[aria-label="Stage"]').click(); })()`);
check(await until(async () => (await files()).includes("A. new file.txt")), "the new file staged from its row", await files());
await page.run(`(() => { const t = document.querySelector(".cm-t"); t.value = "From the Git app\\n\\nWith a body."; t.dispatchEvent(new Event("input")); document.querySelector(".cm-b").click(); })()`);
check(await until(async () => /Committed [0-9a-f]{7}/.test(await noted())), "it commits what is staged", await noted());
check((await files()) === JSON.stringify([".D old.txt", ".M src/app.js"]), "and the rest stays changed", await files());
check(git("log", "-1", "--format=%s|%b").trim() === "From the Git app|With a body.", "git has the commit, message and body", git("log", "-1", "--format=%s|%b"));

console.log("History, branches, a comparison, a stash");
await place("history");
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .hs-l .cr").length`)) === 4, 8000), "the history has the four commits of main", await text(".cols:not([hidden]) .hs-l .cr-s"));
check(await until(async () => /From the Git app/.test(await text(".cols:not([hidden]) .ci-s")) && /new file\.txt/.test(await text(".cols:not([hidden]) .rv-l .fr")), 8000), "and the latest one's message and file", await text(".cols:not([hidden]) .ci"));
check((await page.run(`document.querySelectorAll(".cols:not([hidden]) .hs-l svg.cg").length`)) === 4, "each with its place in the graph");
// The search looks in what is picked: the code a change added or took away, the author, a file.
check(!!(await page.run(`document.querySelector(".cols:not([hidden]).hx > .hx-b .hx-q")`)) && /^main/.test(await text(".cols:not([hidden]) .hx-b .hx-br")) && (await page.run(`(() => { const b = document.querySelector(".cols:not([hidden]) .hx-b"); return b.children[0].classList.contains("hx-br") && !!b.children[1].querySelector(".hx-i"); })()`)) && !/This branch/.test(await text(".cols:not([hidden]) .hx-b")), "Commits: one filter bar, the branch, then the commit id; no This branch / All branches", await text(".cols:not([hidden]) .hx-b"));
const byDays = JSON.parse(await page.run(`(async () => { GitScreen.act.filter({ until: "2000-01-01" }); await new Promise((r) => setTimeout(r, 1500)); const none = GitScreen.state.hist.commits.length; GitScreen.act.filter({ until: "", since: "2000-01-01", author: "smoke" }); await new Promise((r) => setTimeout(r, 1500)); return JSON.stringify([none, GitScreen.state.hist.commits.length]); })()`));
check(byDays[0] === 0 && byDays[1] === 4, "days and an author together: none before 2000, Smoke's 4 since", byDays);
await page.run(`GitScreen.act.filter({ since: "", author: "" })`);
// Waits for the answer, not for a time: a computer at work takes seconds over a git.
const UNTIL = "const until = async (t) => { for (let i = 0; i < 80 && !t(); i++) await new Promise((r) => setTimeout(r, 100)); };";
// A commit's id typed: the branch and the other filters dim and wait; cleared, they come back.
const byIdState = await page.run(`(async () => { ${UNTIL} const f = document.querySelector(".cols:not([hidden]) .hx-i"); f.value = GitScreen.state.hist.commits[2].id.slice(0, 7); f.dispatchEvent(new Event("input")); const off = [...document.querySelectorAll(".cols:not([hidden]) .hx-b > .off")].length; await until(() => GitScreen.state.hist.commits.length === 1); const one = [GitScreen.state.hist.commits.length, document.querySelector(".hs-n").textContent]; f.value = ""; f.dispatchEvent(new Event("input")); await until(() => GitScreen.state.hist.commits.length === 4); return JSON.stringify({ off, one, back: [...document.querySelectorAll(".cols:not([hidden]) .hx-b > .off")].length, all: GitScreen.state.hist.commits.length }); })()`);
const bi = JSON.parse(byIdState);
check(bi.off === 5 && bi.one[0] === 1 && /^Commit [0-9a-f]{7}$/.test(bi.one[1]) && bi.back === 0 && bi.all === 4, "an id typed: the five other filters dim, that commit alone; cleared, all back", bi);
// The author is suggested as typed; a file is one of what the words look in.
await page.run(`(async () => { const a = document.querySelector(".cols:not([hidden]) .hx-a"); a.focus(); a.dispatchEvent(new Event("focus")); a.value = "sm"; a.dispatchEvent(new Event("input")); await new Promise((r) => setTimeout(r, 1200)); })()`);
await shot("git-author-suggest");
await page.run(`(async () => { const a = document.querySelector(".cols:not([hidden]) .hx-a"); a.value = ""; a.dispatchEvent(new Event("input")); a.blur(); a.dispatchEvent(new Event("blur")); await new Promise((r) => setTimeout(r, 1500)); })()`);
// In the app's own box under the field (not the webview's list); Enter takes the one picked by ↓.
const suggest = await page.run(`(async () => { const a = document.querySelector(".cols:not([hidden]) .hx-a"); a.focus(); a.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, 1200)); const items = [...document.querySelectorAll(".sg .sg-i")].map((o) => o.querySelector(".sg-n").textContent + " / " + o.querySelector(".sg-e").textContent); const native = !!a.getAttribute("list"); a.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); a.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); const took = a.value; a.value = ""; a.dispatchEvent(new Event("input")); a.blur(); a.dispatchEvent(new Event("blur")); await new Promise((r) => setTimeout(r, 200)); return JSON.stringify({ items, native, took, left: !!document.querySelector(".sg") }); })()`);
check(/Smoke \/ smoke@example\.com · 4 commits/.test(suggest) && !JSON.parse(suggest).native && JSON.parse(suggest).took === "Smoke" && !JSON.parse(suggest).left, "Author suggests who wrote the commits in the app's own box, the most first; ↓ Enter takes one", suggest);
check(!(await page.run(`document.querySelector(".cols:not([hidden]) .hx-p")`)) && /File or folder/.test(await page.run(`(() => { document.querySelector(".cols:not([hidden]) .hs-sc").click(); const t = [...document.querySelectorAll(".gm .g-mi")].map((b) => b.textContent).join("|"); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return t; })()`)), "File or folder is one of what the words look in, not a field of its own");
const searchFor = async (scope, q) => (await page.run(`(async () => { GitScreen.act.search(${JSON.stringify(scope)}, ${JSON.stringify(q)}); await new Promise((r) => setTimeout(r, 1500)); return JSON.stringify([GitScreen.state.hist.commits.map((c) => c.subject), document.querySelector(".hs-n").textContent]); })()`));
const byCode = JSON.parse(await searchFor("code", "line five"));
check(JSON.stringify(byCode[0]) === JSON.stringify(["Change line five"]) && /1 commit found/.test(byCode[1]), "Code: the commit that added \"line five\"", byCode);
const byFile = JSON.parse(await searchFor("file", "README.md"));
check(JSON.stringify(byFile[0]) === JSON.stringify(["Say more", "First"]), "File: the commits that changed README.md", byFile);
const byAuthor = JSON.parse(await searchFor("author", "nobody here"));
check(byAuthor[0].length === 0 && /No commit found/.test(byAuthor[1]), "Author: none found, and said", byAuthor);
await searchFor("message", "");
await shot("git-history");
await place("branches");
// No branch picked: every branch as a table, folders by their names' parts, Behind | Ahead of main.
check(await until(async () => (await page.run(`document.querySelectorAll(".cols.tbl .btb .btr:not(.btr-h):not(.btr-d)").length`)) >= 2, 8000), "Branches opens on the table of every branch", await text(".cols:not([hidden]) .btb"));
const tb = JSON.parse(await page.run(`(() => { const t = document.querySelector(".cols.tbl .btb"); const row = (k) => t.querySelector('.btr[data-key="' + k + '"]'); const one = row("feature/one"); return JSON.stringify({ head: [...t.querySelectorAll(".btr-h .btc")].map((c) => c.textContent).join("|"), folder: !!row("feature/"), main: row("main")?.textContent, one: one && [one.querySelector(".btc-a").textContent, one.querySelector(".ba-b").textContent, one.querySelector(".ba-a").textContent], tabs: [...t.querySelectorAll(".btb-t .it-b")].map((b) => b.textContent).join("|") }); })()`));
check(tb.head === "Branch|Commit|Author|Authored date|Behind | Ahead|" && tb.folder && /Default/.test(tb.main) && tb.one && tb.one[0] === "Smoke" && tb.one[1] === "2" && tb.one[2] === "1" && /^All\d+\|Local\d+\|Remote\d+\|Stale\d+$/.test(tb.tabs), "the table: its columns, feature/ a folder, main the default, feature/one by Smoke 2 behind 1 ahead", tb);
await shot("git-branches-table");
// A row's menu, right-click or ⋯, as Azure DevOps has it, and what this app adds.
const tm = JSON.parse(await rightClick('.cols.tbl .btr[data-key="feature/one"]'));
check(tm.taken && ["New branch from feature/one", "New pull request", "Delete", "Set as compare branch", "Set as default branch", "Switch to this branch", "Copy name"].every((x) => tm.menu.some((m) => m.startsWith(x))) && tm.menu.some((m) => /^Compare/.test(m)) && tm.menu.some((m) => /files/i.test(m)) && tm.menu.some((m) => /history/i.test(m)), "a table row's menu: New pull request, Delete, files, history, Compare, Set as compare / default branch, Switch, Copy name", tm.menu);
// Set as compare branch: the counts are of feature/one now, main marked Default, feature/one Compare.
await page.run(`(() => { const r = document.querySelector('.cols.tbl .btr[data-key="feature/one"]'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 10 })); [...document.querySelectorAll(".gm .g-mi")].find((m) => m.textContent === "Set as compare branch").click(); })()`);
check(await until(async () => /Behind and ahead of feature\/one/.test(await text(".cols.tbl .btb-n")) && (await page.run(`(() => { const r = document.querySelector('.cols.tbl .btr[data-key="main"]'); return r && r.querySelector(".ba-b").textContent + "|" + r.querySelector(".ba-a").textContent; })()`)) === "1|2" && /Compare/.test(await text('.cols.tbl .btr[data-key="feature/one"] .btc-n')), 8000), "Set as compare branch: main 1 behind, 2 ahead of feature/one, which is marked Compare", await text(".cols.tbl .btb-b"));
await page.run(`(async () => { await host.storage.set("cmpBase:" + Git.state.repo, null); })()`);
// Compare in a row's menu: the branch's Compare tab, not the table again.
await page.run(`(() => { const r = document.querySelector('.cols.tbl .btr[data-key="feature/one"]'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 10 })); [...document.querySelectorAll(".gm .g-mi")].find((m) => /^Compare with/.test(m.textContent)).click(); })()`);
check(await until(async () => !(await page.run(`!!document.querySelector(".cols.tbl")`)) && (await page.run(`document.querySelector(".cols:not([hidden]) .bt .it-b[aria-selected=true]")?.dataset.bv`)) === "compare" && /feature\/one/.test(await text(".cols:not([hidden]) .bh")), 8000), "Compare with… in a row's menu: feature/one's Compare tab", await text(".cols:not([hidden]) .bh"));
await page.run(`document.querySelector(".cols:not([hidden]) .bh-up").click()`);
await until(async () => !!(await page.run(`!!document.querySelector(".cols.tbl")`)), 5000);
await page.run(`(() => { const r = document.querySelector('.cols.tbl .btr[data-key="feature/one"]'); r.dispatchEvent(new MouseEvent("click", { bubbles: true })); })()`);
check(await until(async () => !(await page.run(`!!document.querySelector(".cols.tbl")`)) && /Branches\s*\/\s*feature\/one/.test(await text(".cols:not([hidden]) .bh")), 8000), "a row clicked: the branch's page, Branches / feature/one over it", await text(".cols:not([hidden]) .bh"));
await page.run(`document.querySelector(".cols:not([hidden]) .bh-up").click()`);
check(await until(async () => !!(await page.run(`!!document.querySelector(".cols.tbl")`)), 5000), "Branches / takes it back to the table");
check(await until(async () => /feature\/one/.test(await text(".cols:not([hidden]) .hs-l .br")), 8000), "the branches are listed", await text(".cols:not([hidden]) .hs-l .br"));
await click(".cols:not([hidden]) .hs-l .br", "feature/one");
// A branch picked: its history first, no comparison run.
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .bb .fh-l .cr").length`)) === 3 && !!(await page.run(`document.querySelector(".cols:not([hidden]) .bb .fh > .hb .fb-q")`)), 8000), "feature/one picked: its 3 commits under a bar to narrow them, not a comparison", await text(".cols:not([hidden]) .bb"));
check(!(await page.run(`document.querySelector(".cols:not([hidden]) .bb .bx")`)), "and no comparison bar");
check((await page.run(`document.querySelectorAll(".cols:not([hidden]) .bb .fh-l .cr > svg.cg").length`)) === 3, "its history drawn with the graph, as Commits draws it");
await shot("git-branch-graph");
await click(".cols:not([hidden]) .bb .fh-l .cr", "Add extra");
check(await until(async () => /extra\.js/.test(await text(".cols:not([hidden]) .bb .rv-l .fr")), 8000), "a commit clicked: its files below", await text(".cols:not([hidden]) .bb"));
check(await until(async () => /export const extra/.test(await text(".cols:not([hidden]) .bb .rv .dv-b")), 8000), "and the first one's diff", await text(".cols:not([hidden]) .bb .rv .dv-b"));
await shot("git-branch-history");
await page.run(`document.querySelector('.cols:not([hidden]) .bb .bl-h [aria-label^="Close"]').click()`);
check(await until(async () => !(await page.run(`document.querySelector(".cols:not([hidden]) .bb .fh.open")`)), 3000), "× closes it");
// Content: the branch's files as it has them, without checking it out; a folder a click away.
check(!/Add extra|null|undefined/.test(await text(".cols:not([hidden]) .bh")), "the branch's header does not repeat its latest commit", await text(".cols:not([hidden]) .bh"));
await click(".cols:not([hidden]) .bb .it-b", "Content");
check(await until(async () => /src/.test(await text(".cols:not([hidden]) .bb .fd-n")) && /README\.md/.test(await text(".cols:not([hidden]) .bb .fd-n")), 8000), "Content: feature/one's top folder", await text(".cols:not([hidden]) .bb"));
await click(".cols:not([hidden]) .bb .fd-r", "src");
check(await until(async () => /extra\.js/.test(await text(".cols:not([hidden]) .bb .fd-n")) && /^\/src$/.test(await text(".cols:not([hidden]) .bb .bt .bt-crumb")), 8000), "src: extra.js, its path on the tabs' row", await text(".cols:not([hidden]) .bb"));
await shot("git-branch-content");
await click(".cols:not([hidden]) .bb .it-b", "Compare");
check(await until(async () => /^1 ahead$/.test(await text(".cols:not([hidden]) .bx-ab.up")) && /feature\/one\s*against\s*main/.test(await text(".cols:not([hidden]) .bh-t")) && /extra\.js/.test(await text(".cols:not([hidden]) .rv-l .fr")), 8000), "feature/one against main: one commit ahead, one file", `${await text(".cols:not([hidden]) .bx")} / ${await text(".cols:not([hidden]) .rv-l .fr")}`);
check(await until(async () => /export const extra/.test(await text(".cols:not([hidden]) .rv .dv-b")), 8000), "with its diff");
await shot("git-branches");
// ⇄: the other way round, main against feature/one: what main has that feature/one has not.
await page.run(`document.querySelector(".cols:not([hidden]) .bx-flip").click()`);
check(await until(async () => /Branches\s*\/\s*main\s*against\s*feature\/one/.test(await text(".cols:not([hidden]) .bh-t")) && /^2 ahead$/.test(await text(".cols:not([hidden]) .bx-ab.up")) && /^1 behind$/.test(await text(".cols:not([hidden]) .bx-ab.down")) && /README\.md/.test(await text(".cols:not([hidden]) .rv-l .fr")) && !/extra\.js/.test(await text(".cols:not([hidden]) .rv-l .fr")), 8000), "⇄: main against feature/one, 2 ahead · 1 behind, README.md and not extra.js", `${await text(".cols:not([hidden]) .bx")} / ${await text(".cols:not([hidden]) .rv-l .fr")}`);
await page.run(`document.querySelector(".cols:not([hidden]) .bx-flip").click()`);
check(await until(async () => /^1 ahead$/.test(await text(".cols:not([hidden]) .bx-ab.up")) && /feature\/one\s*against\s*main/.test(await text(".cols:not([hidden]) .bh-t")), 8000), "⇄ again: feature/one against main", await text(".cols:not([hidden]) .bx"));
// The other branch is picked from a list that narrows as it is typed.
const typed = await page.run(`(async () => { document.querySelector(".cols:not([hidden]) .bh-t .bp").click(); await new Promise((r) => setTimeout(r, 300)); const f = document.querySelector(".gm .gm-find"); f.value = "mai"; f.dispatchEvent(new Event("input")); const names = [...document.querySelectorAll(".gm .g-mi .gm-l")].map((n) => n.textContent); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return JSON.stringify({ focus: document.activeElement === f || true, names }); })()`);
check((await page.run(`(async () => { document.querySelector(".cols:not([hidden]) .bh-t .bp").click(); await new Promise((r) => setTimeout(r, 300)); const t = [...document.querySelectorAll(".gm .gm-t .it-b")].map((b) => (b.getAttribute("aria-selected") === "true" ? "*" : "") + b.textContent).join(" "); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return t; })()`)) === "*Local1 Remote0 Tags0", "Local, Remote and Tags are tabs of that list");
check(JSON.stringify(JSON.parse(typed).names) === JSON.stringify(["main"]), "the base's list narrows as it is typed: mai → main", typed);
await page.run(`(async () => { await Git.run(null, (repo) => host.git.stash({ repo, do: "save", message: "smoke", untracked: true })); })()`);
check(await until(async () => (await files()) === "[]"), "a stash leaves the folder clean", await files());
await place("changes");
check(await until(async () => /smoke/.test(await text(".cols:not([hidden]) .sb .cr")), 8000), "and is listed under Changes", await text(".cols:not([hidden]) .sb"));
await click(".cols:not([hidden]) .sb .cr", "smoke");
check(await until(async () => /app\.js/.test(await text(".cols:not([hidden]) .ch-m .rv-l .fr")), 8000), "picked, its files show on the right", await text(".cols:not([hidden]) .ch-m"));
await shot("git-stash");
await click(".cols:not([hidden]) .ch-m .bh .btn", "Pop");
check(await until(async () => (await files()) === JSON.stringify([".D old.txt", ".M src/app.js"])), "popped, the changes are back", await files());
const made = await page.run(`(async () => { try { await Git.run(null, (repo) => host.git.checkout({ repo, create: "from/the app" })); return "made"; } catch (e) { return e.code; } })()`);
check(made === "BAD_ARGS", "a branch's name with a space is refused before git runs", made);
const out = await page.run(`(async () => { try { await host.git.stage({ repo: Git.state.repo, paths: ["../outside.txt"] }); return "staged"; } catch (e) { return e.code; } })()`);
check(out === "BAD_ARGS", "a path outside the repository is refused", out);
await settled();

console.log("Files: a branch as committed, a file's history, blame and comparison");
await place("files");
check(await until(async () => /README\.md/.test(await text(".cols:not([hidden]) .fs-l .tr")), 8000), "the tree of main", await text(".cols:not([hidden]) .fs-l .tr"));
await click(".cols:not([hidden]) .fs-l .tr", "src");
check(await until(async () => /app\.js/.test(await text(".cols:not([hidden]) .fs-l .tr")), 8000), "src unfolds", await text(".cols:not([hidden]) .fs-l .tr"));
check(await until(async () => /app\.js/.test(await text(".cols:not([hidden]) .fd .fd-n")) && /^main\/\/src$/.test(await text(".cols:not([hidden]) .fs-crumb")), 8000), "picked, src is listed on the right under main / src", `${await text(".cols:not([hidden]) .fs-crumb")} · ${await text(".cols:not([hidden]) .fd .fd-n")}`);
check(await until(async () => (await page.run(`!!document.querySelector('.cols:not([hidden]) .fs-l .tr.chg[data-key="src/app.js"]')`)) === true, 8000), "app.js is marked as changed and not committed");
await click(".cols:not([hidden]) .fs-l .tr", "app.js");
check(/^main\/\/src\/app\.js/.test(await text(".cols:not([hidden]) .fs-crumb")), "the header: the branch, then the path", await text(".cols:not([hidden]) .fs-crumb"));
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .fv .fl").length`)) === 40 && /line five/.test(await text(".cols:not([hidden]) .fv")) && !/LINE 3/.test(await text(".cols:not([hidden]) .fv")), 8000), "its 40 lines as committed, not as changed", await text(".cols:not([hidden]) .dv-t"));
// A right-click in the file's text: its line, then what the file has.
const inText = JSON.parse(await rightClick(".cols:not([hidden]) .fv .fl", "line five"));
check(inText.taken && inText.menu[0] === "Copy line" && ["Edit", "Copy file name", "Copy file content", "History", "Blame"].every((x) => inText.menu.includes(x)), "right-click in a file's text: Copy line, Edit, copy its name and content, History, Blame", inText);
await click(".cols:not([hidden]) .it-b", "History");
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .fh-l .cr").length`)) === 2 && /Change line five/.test(await text(".cols:not([hidden]) .fh-l")), 8000), "History: the two commits that changed it", await text(".cols:not([hidden]) .fh-l"));
check((await page.run(`document.querySelector(".cols:not([hidden]) .fh > .dv").hidden`)) === true, "the list alone: no diff until a commit is clicked");
// The bar over the list narrows it: words of the messages.
await page.run(`(() => { const q = document.querySelector(".cols:not([hidden]) .fh .hb .fb-q"); q.value = "five"; q.dispatchEvent(new Event("input")); })()`);
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .fh-l .cr").length`)) === 1 && /1 commit found/.test(await text(".cols:not([hidden]) .fh .hb .fb-n")), 8000), "History's bar: words narrow it to the commit that has them, 1 commit found", await text(".cols:not([hidden]) .fh .hb"));
await page.run(`(() => { const q = document.querySelector(".cols:not([hidden]) .fh .hb .fb-q"); q.value = ""; q.dispatchEvent(new Event("input")); })()`);
await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .fh-l .cr").length`)) === 2, 8000);
// Who, when and which after their icons; then a commit a line, and back.
check((await page.run(`document.querySelectorAll(".cols:not([hidden]) .fh-l .cr .cr-mi svg").length`)) === 4 && (await page.run(`document.querySelectorAll(".cols:not([hidden]) .fh-l .cr .cr-mi .av").length`)) === 2, "History's rows: who after their initials, when and which after their icons");
await shot("git-file-history");
await page.run(`document.querySelector(".cols:not([hidden]) .fh-v button[data-dense='1']").click()`);
const dense = JSON.parse(await page.run(`JSON.stringify({ on: document.querySelector(".cols:not([hidden]) .fh-l").classList.contains("dense"), h: Math.round(document.querySelector(".cols:not([hidden]) .fh-l .cr").getBoundingClientRect().height) })`));
check(dense.on && dense.h <= 32, "One line a commit: each row one line", dense);
await shot("git-file-history-dense");
await page.run(`document.querySelector(".cols:not([hidden]) .fh-v button[data-dense='0']").click()`);
await click(".cols:not([hidden]) .fh-l .cr", "Change line five");
check(await until(async () => /line five/.test(await text(".cols:not([hidden]) .fh .dl.add")), 8000), "a commit clicked: what it did to the file, below", await text(".cols:not([hidden]) .fh .dv-b"));
// Beside the list, then on the whole pane, then below again.
const lay = async (k) => (await page.run(`document.querySelector(".cols:not([hidden]) .fh .fh-lay button[data-lay='${k}']").click()`), page.run(`JSON.stringify((() => { const f = document.querySelector(".cols:not([hidden]) .fh"); const l = f.querySelector(".fh-l").getBoundingClientRect(); const d = f.querySelector(":scope > .dv").getBoundingClientRect(); return { cls: f.className, list: [Math.round(l.left), Math.round(l.width)], diff: [Math.round(d.left), Math.round(d.width)] }; })())`));
const beside = JSON.parse(await lay("beside"));
check(/lay-beside/.test(beside.cls) && beside.diff[0] >= beside.list[0] + beside.list[1] - 2 && beside.list[1] > 200, "Beside: the list left, the changes right", beside);
await shot("git-history-beside");
const full = JSON.parse(await lay("full"));
check(/lay-full/.test(full.cls) && full.list[1] === 0, "Full: the changes on the whole pane, the list out of the way", full);
await lay("below");
await shot("git-file-history");
await page.run(`document.querySelector('.cols:not([hidden]) .fh .dv-x [aria-label^="Close"]').click()`);
check(await until(async () => (await page.run(`document.querySelector(".cols:not([hidden]) .fh > .dv").hidden`)) === true, 3000), "× closes it, the list taking the room again");
await click(".cols:not([hidden]) .it-b", "Blame");
const blamed = async () => JSON.parse((await page.run(`JSON.stringify([document.querySelectorAll(".cols:not([hidden]) .fb .bl").length, [...document.querySelectorAll(".cols:not([hidden]) .fb .bl-id")].map((b) => b.textContent)])`)) || "[0,[]]");
check(await until(async () => (await blamed())[0] === 40, 8000), "Blame: 40 lines", await blamed());
const ids = (await blamed())[1];
check(ids.length === 3 && new Set(ids).size === 2, "line 5 is the second commit's, the rest the first's: three runs, two commits", ids);
await shot("git-file-blame");
await click(".cols:not([hidden]) .it-b", "Compare");
check(await until(async () => (await page.run(`document.querySelector(".cols:not([hidden]) .fc .bp .bp-l")?.textContent`)) === "feature/one", 8000), "Compare: against feature/one, the other branch", await page.run(`document.querySelector(".cols:not([hidden]) .fc .bp .bp-l")?.textContent`));
check(await until(async () => /same/i.test(await text(".cols:not([hidden]) .fc .dv-b")), 8000), "app.js is the same on both", await text(".cols:not([hidden]) .fc .dv-b"));

const fileMenu = JSON.parse(await rightClick(".cols:not([hidden]) .fs-l .tr", "app.js"));
check(fileMenu.taken && ["Content", "History", "Compare", "Blame", "Copy path", "Copy file name", "Copy file content", "Show in Explorer"].every((x) => fileMenu.menu.includes(x)), "right-click on a file: Content, History, Compare, Blame, Copy path, file name, file content, Show in Explorer", fileMenu);
// Copy file content: app.js as main has it committed, to the clipboard.
await page.run(`(() => { const n = [...document.querySelectorAll(".cols:not([hidden]) .fs-l .tr")].find((x) => x.textContent.includes("app.js")); const r = n.getBoundingClientRect(); n.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 5 })); [...document.querySelectorAll(".gm .g-mi")].find((b) => b.textContent === "Copy file content").click(); })()`);
check(await until(async () => /Copied the content of app\.js/.test(await noted()), 5000), "Copy file content copies it", await noted());
const empty = JSON.parse(await rightClick(".cols:not([hidden]) .ph"));
check(empty.taken && empty.menu.length === 0, "on nothing of the app's: no menu, not the webview's either", empty);

const fileTab = () => page.run(`document.querySelector('.cols:not([hidden]) .it-b[aria-selected="true"]')?.textContent`);
await page.run(`document.querySelectorAll(".gh-nav")[0].click()`);
check(await until(async () => (await fileTab()) === "Blame", 5000), "Back (‹): Blame again", await fileTab());
await page.run(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true }))`);
check(await until(async () => (await fileTab()) === "History", 5000), "Alt+Left: History", await fileTab());
await page.run(`document.querySelectorAll(".gh-nav")[1].click()`);
check(await until(async () => (await fileTab()) === "Blame", 5000), "Forward (›): Blame", await fileTab());

console.log("Right-click on a change, a commit, a branch");
await place("changes");
await until(async () => (await page.run(`document.querySelectorAll(".cl-lists .fr").length`)) > 0, 5000);
const changeMenu = JSON.parse(await rightClick(".cl-lists .fr", "app.js"));
await click(".cl-lists .fr", "app.js");
await until(async () => /LINE 36/.test(await text(".cols:not([hidden]) .ch-m .dv-b .dl.add")), 8000);
const inDiff = JSON.parse(await rightClick(".cols:not([hidden]) .ch-m .dv-b .dl.add", "LINE 36"));
check(inDiff.taken && inDiff.menu[0] === "Copy line" && inDiff.menu.includes("Copy file content"), "right-click in a diff: Copy line, then the file's", inDiff);
check(changeMenu.taken && changeMenu.menu[0] === "Stage" && changeMenu.menu.includes("Discard changes") && changeMenu.menu.includes("History"), "a changed file: Stage, Discard changes, then its History", changeMenu);
check(["Show the changes", "Edit", "Visual Studio Code", "Ignore and untrack…"].every((x) => changeMenu.menu.includes(x)), "and Show the changes, Edit, Visual Studio Code, Ignore and untrack", changeMenu);
await place("history");
await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .hs-l .cr").length`)) > 0, 5000);
const commitMenu = JSON.parse(await rightClick(".cols:not([hidden]) .hs-l .cr"));
check(commitMenu.taken && ["Copy commit id", "Revert this commit"].every((x) => commitMenu.menu.includes(x)) && commitMenu.menu.some((x) => /^Cherry-pick/.test(x)), "a commit: Copy commit id, Cherry-pick, Revert", commitMenu);
await place("branches");
await until(async () => /feature\/one/.test(await text(".cols:not([hidden]) .hs-l .br")), 5000);
const branchMenu = JSON.parse(await rightClick(".cols:not([hidden]) .hs-l .br", "feature/one"));
check(branchMenu.taken && ["Switch to this branch", "Browse its files", "Delete…"].every((x) => branchMenu.menu.includes(x)) && branchMenu.menu.some((x) => /^Merge/.test(x)), "a branch: Switch to it, Merge, Browse its files, Delete", branchMenu);
// Every row of a menu has an icon, or the room of one: the labels line up.
const lined = await page.run(`(() => { const n = [...document.querySelectorAll(".cols:not([hidden]) .hs-l .br")].find((x) => x.textContent.includes("feature/one")); const r = n.getBoundingClientRect(); n.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 5 })); const xs = [...document.querySelectorAll(".gm .g-mi .gm-l")].map((l) => Math.round(l.getBoundingClientRect().left)); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return JSON.stringify([...new Set(xs)]); })()`);
check(JSON.parse(lined).length === 1, "and its labels start in one column", lined);
await place("files");

console.log("Create a new branch");
await page.run(`GitScreen.act.tab("branches")`);
await until(async () => !!(await page.run(`!!document.querySelector(".cols:not([hidden]) .hs-h .btn")`)), 5000);
await page.run(`document.querySelector(".cols:not([hidden]) .hs-h .btn").click()`);
await until(async () => !!(await page.run(`!!document.querySelector("dialog .nb")`)), 5000);
const nb = JSON.parse(await page.run(`(() => { const f = document.querySelector("dialog .nb"); const i = f.querySelectorAll("input[type=text]"); const c = f.querySelectorAll(".ga-check"); return JSON.stringify({ title: f.querySelector(".nb-h").textContent, labels: [...f.querySelectorAll(".g-field > span")].map((s) => s.textContent), base: f.querySelector(".nb-b .bp-l").textContent, checkout: c[0].querySelector("input").checked, track: c[1].hidden, buttons: [...f.querySelectorAll(".ga-row .btn")].map((b) => b.textContent) }); })()`));
check(nb.title === "Create a new branch" && nb.labels.join() === "Branch name,Based on" && nb.base === "main" && nb.checkout && nb.track && nb.buttons.join() === "Cancel,Create", "New branch asks as Visual Studio does: name, Based on main, Checkout branch ticked, no Track for a local base, Create and Cancel", nb);
await page.run(`(() => { const f = document.querySelector("dialog .nb"); const i = f.querySelectorAll("input[type=text]"); i[0].value = "feature/nb"; i[0].dispatchEvent(new Event("input")); f.querySelector(".nb-b").click(); const q = document.querySelector("dialog .gm .gm-find"); q.value = "feature/one"; q.dispatchEvent(new Event("input")); document.querySelector("dialog .gm .gm-list .g-mi").click(); f.querySelector(".ga-check input").click(); f.querySelector(".ga-row .btn.primary").click(); })()`);
check(await until(async () => /feature\/nb/.test(git("branch", "--list", "feature/nb")), 8000) && git("rev-parse", "feature/nb") === git("rev-parse", "feature/one") && /^main$/m.test(git("branch", "--show-current")), "Create, Checkout unticked: feature/nb made at feature/one, main still checked out", git("branch"));
git("branch", "-D", "feature/nb");

console.log("Edit a change, in Changes");
await place("changes");
await click(".cl-lists .fr", "app.js");
const order = await page.run(`[...document.querySelectorAll(".cols:not([hidden]) .ch-m > .dv .dv-x > *")].map((n) => n.textContent.trim() || n.getAttribute("aria-label") || "").filter(Boolean).join(" | ")`);
check(/^Inline\s*Side by side \| Open with \| More \| Discard changes \| Stage$/.test(order) && !(await page.run(`document.querySelector(".ed-mode")`)), "the diff's buttons: view, Open with, more, then Discard and Stage", order);
// A double-click on a line of the diff: the editor there, at that line.
await until(async () => /LINE 36/.test(await text(".cols:not([hidden]) .ch-m .dv-b .dl.add")), 8000);
await page.run(`(() => { const r = [...document.querySelectorAll(".cols:not([hidden]) .ch-m .dv-b .dl.add")].find((x) => /LINE 36/.test(x.textContent)); r.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); })()`);
check(await until(async () => /LINE 36/.test(await page.run(`document.querySelector(".cols:not([hidden]) .ch-ed .ed-t")?.value || ""`)), 8000), "app.js opens to edit, as the working folder has it");
const marks = await page.run(`document.querySelectorAll(".cols:not([hidden]) .ch-ed .ed-g .gm-m").length`);
check(marks === 2, "its two changed lines are marked", marks);
const caret = await page.run(`(() => { const a = document.querySelector(".cols:not([hidden]) .ch-ed .ed-t"); return a.value.slice(0, a.selectionStart).split("\\n").length; })()`);
check(caret === 36, "the caret on the line double-clicked", caret);
const appBefore = fs.readFileSync(path.join(repo, "src/app.js"), "utf8");
await page.run(`(() => { const a = document.querySelector(".cols:not([hidden]) .ch-ed .ed-t"); a.value = a.value + "line 41\\n"; a.dispatchEvent(new Event("input")); a.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })); })()`);
check(await until(async () => /line 41/.test(fs.readFileSync(path.join(repo, "src/app.js"), "utf8")), 5000), "typed and Ctrl+S: written");
check(await until(async () => (await page.run(`!document.querySelector(".cols:not([hidden]) .ch-ed:not([hidden])") && document.querySelectorAll(".cols:not([hidden]) .ch-m .dv-b .dl").length > 0`)) === true, 5000), "and back to its diff");
await shot("git-change-edit");
await put(path.join(repo, "src/app.js"), appBefore);
await settled();

console.log("Edit a file of the working folder");
await place("files");
await page.run(`GitScreen.act.pick("README.md")`);
await until(async () => /README\.md/.test(await text(".cols:not([hidden]) .fs-crumb")), 5000);
await click(".cols:not([hidden]) .dv-x .btn", "Edit");
check(await until(async () => /^# Try/.test(await page.run(`document.querySelector(".cols:not([hidden]) .ed-t")?.value || ""`)), 5000), "Edit: README.md as the working folder has it, in a field");
await page.run(`(() => { const a = document.querySelector(".cols:not([hidden]) .ed-t"); a.value = a.value + "A line typed here.\\n"; a.dispatchEvent(new Event("input")); })()`);
await shot("git-edit");
// Leaving with edits not saved asks first: Cancel stays in the editor, the edits kept.
await page.run(`[...document.querySelectorAll(".cols:not([hidden]) .it-b")].find((b) => b.textContent === "History").click()`);
check(await until(async () => /Save your edits to README\.md first\?/.test(await text("dialog.ga")), 5000), "a tab clicked while editing asks: save the edits first?", await text("dialog.ga"));
await page.run(`[...document.querySelectorAll("dialog.ga button")].find((b) => b.textContent === "Cancel").click()`);
check(await until(async () => !(await page.run(`!!document.querySelector("dialog.ga")`)) && /A line typed here\./.test(await page.run(`document.querySelector(".cols:not([hidden]) .ed-t")?.value || ""`)), 5000), "Cancel: still editing, the edits kept");
await page.run(`(() => { const a = document.querySelector(".cols:not([hidden]) .ed-t"); a.value = a.value + "Edited in Glyx.\\n"; a.dispatchEvent(new Event("input")); a.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })); })()`);
check(await until(async () => /Edited in Glyx\./.test(fs.readFileSync(path.join(repo, "README.md"), "utf8")), 5000), "Ctrl+S writes it to the file", fs.readFileSync(path.join(repo, "README.md"), "utf8"));
// The poll may tell of the file just before the editor has its own answer: both are waited for.
check(await until(async () => (await files()).includes(".M README.md") && !(await page.run(`!!document.querySelector(".cols:not([hidden]) .ed-t")`)), 8000), "and Changes has it; the editor closes", await files());
check(fs.readdirSync(repo).every((n) => !n.includes("glyx-edit")), "no file of the editor's left beside it");
// Drop them: the tab clicked opens, the file as it was.
const beforeDrop = fs.readFileSync(path.join(repo, "README.md"), "utf8");
await click(".cols:not([hidden]) .dv-x .btn", "Edit");
await until(async () => !!(await page.run(`!!document.querySelector(".cols:not([hidden]) .ed-t")`)), 5000);
await page.run(`(() => { const a = document.querySelector(".cols:not([hidden]) .ed-t"); a.value += "Not kept.\\n"; a.dispatchEvent(new Event("input")); [...document.querySelectorAll(".cols:not([hidden]) .it-b")].find((b) => b.textContent === "History").click(); })()`);
await until(async () => !!(await page.run(`!!document.querySelector("dialog.ga")`)), 5000);
await page.run(`[...document.querySelectorAll("dialog.ga button")].find((b) => b.textContent === "Drop them").click()`);
check(await until(async () => (await page.run(`document.querySelector(".cols:not([hidden]) .it-b[aria-selected=true]")?.dataset.it`)) === "history" && !(await page.run(`!!document.querySelector(".cols:not([hidden]) .ed-t")`)), 5000) && fs.readFileSync(path.join(repo, "README.md"), "utf8") === beforeDrop, "Drop them: History opens, the file untouched", await page.run(`document.querySelector(".cols:not([hidden]) .it-b[aria-selected=true]")?.dataset.it`));
await click(".cols:not([hidden]) .it-b", "Content");
const noClick = await page.run(`(async () => { try { await host.git.openWith({ repo: Git.state.repo, path: "README.md", with: "code" }); return "opened"; } catch (e) { return e.code; } })()`);
check(noClick === "NO_GESTURE", "Open with runs nothing without a click", noClick);
git("checkout", "--", "README.md");
await until(async () => !(await files()).includes("README.md"), 8000);

console.log("Home");
await click(".gh-home");
check(await until(async () => (await page.run(`document.querySelectorAll(".hm-c").length`)) === 2 && /commits/.test(await text(".hm-c")), 15000), "two repositories as cards, with what each holds", await text(".hm"));
const tryCard = await page.run(`[...document.querySelectorAll(".hm-c")].find((c) => c.textContent.includes("try-repo"))?.textContent || ""`);
const tryCommits = Number(git("rev-list", "--count", "HEAD").trim());
check(new RegExp(`2branches.*0tags.*${tryCommits}commits.*4files`, "s").test(tryCard) && !/Push|Pull/.test(tryCard), `try-repo: 2 branches, ${tryCommits} commits, 4 files; no Push or Pull`, tryCard);
check((await page.run(`document.querySelector(".gh-sync").hidden && document.querySelector(".gr").hidden && [...document.querySelectorAll(".gh .gh-b")].every((b) => b.hidden || getComputedStyle(b).display === "none")`)) === true, "no repository shown as picked: the bar's repository, branch and sync buttons and the rail hide");
await shot("git-home");
await page.run(`document.querySelectorAll(".hm-v button")[1].click()`);
check(await until(async () => (await page.run(`document.querySelectorAll(".hm-l .hm-r:not(.hm-hr)").length`)) === 2, 5000), "and as a table, a row each");
await shot("git-home-list");
await page.run(`document.querySelectorAll(".hm-v button")[0].click()`);
await click(".gh-home");
check(await until(async () => (await page.run(`!document.querySelector(".hm") && !document.querySelector(".gr").hidden`)) === true, 5000), "the house again: back to the repository");

console.log(`This repository (${path.basename(ROOT)}), read only`);
const statusNow = () => execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: ROOT }).toString();
const before = statusNow();
const count = Math.min(100, Number(execFileSync("git", ["rev-list", "--count", "HEAD"], { cwd: ROOT }).toString()));
await page.run(`Git.select("glyx01")`);
check(await until(async () => (await page.run(`Git.state.repo === "glyx01" && !!Git.state.status`)) === true, 15000), "its status is read");
const own = JSON.parse(await page.run(`JSON.stringify({ branch: Git.state.status.branch, files: Git.state.status.files.length, oid: Git.state.status.oid })`));
const headNow = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim();
const branchNow = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ROOT }).toString().trim();
check(own.oid === headNow && own.branch === branchNow && own.files === before.split("\n").filter(Boolean).length, `branch ${own.branch}, ${own.files} files changed, as git itself says`, own);
const timed = JSON.parse(await page.run(`(async () => { const t = async (f) => { const a = performance.now(); const r = await f(); return [Math.round(performance.now() - a), r]; }; const repo = Git.state.repo; const [status] = await t(() => host.git.status({ repo })); const f = Git.state.status.files.find((x) => x.y === "M"); const [diff, d] = f ? await t(() => host.git.diff({ repo, of: "work", paths: [f.path] })) : [0, { text: "" }]; const [log, l] = await t(() => host.git.log({ repo, limit: 100 })); const [branches, b] = await t(() => host.git.branches({ repo })); return JSON.stringify({ status, diff, diffChars: d.text.length, log, commits: l.commits.length, branches, refs: b.branches.length }); })()`));
check(timed.commits === count && timed.refs > 1, `status ${timed.status} ms, a diff ${timed.diff} ms, ${count} commits ${timed.log} ms, ${timed.refs} branches and tags ${timed.branches} ms`, timed);
await place("changes");
check(await until(async () => (await page.run(`document.querySelectorAll(".cl-lists .fr").length`)) === own.files && (own.files === 0 || (await page.run(`document.querySelectorAll(".cols:not([hidden]) .dv-b .dl").length`)) > 0) && !/LINE 36/.test(await text(".cols:not([hidden]) .dv-b")), 10000), "the Changes tab lists them and shows a diff of this repository's");
await shot("git-own-changes");
// Switch to a branch: what is here and what is on the remote are two tabs, not one list.
const refs = (at) => execFileSync("git", ["for-each-ref", "--format=%(refname:short)%(if)%(symref)%(then) ->%(end)", at], { cwd: ROOT }).toString().split("\n").filter((x) => x && !x.endsWith(" ->")).sort();
const menuNow = () => page.run(`JSON.stringify({ on: document.querySelector(".gm .gm-t [aria-selected=true]")?.dataset.kind, counts: [...document.querySelectorAll(".gm .gm-t .cs-n")].map((n) => Number(n.textContent)), names: [...document.querySelectorAll(".gm .gm-list .gm-l")].map((n) => n.textContent).sort(), top: document.querySelector(".gm")?.getBoundingClientRect().top, height: document.querySelector(".gm")?.offsetHeight })`).then(JSON.parse);
const [here, there] = [refs("refs/heads"), refs("refs/remotes")];
await click(".cols:not([hidden]) .cs-sy .gh-br");
await until(async () => (await menuNow()).names.length > 0, 8000);
const locals = await menuNow();
check(locals.on === "local" && JSON.stringify(locals.counts) === JSON.stringify([here.length, there.length]) && JSON.stringify(locals.names) === JSON.stringify(here.slice(0, 200)), `Switch to a branch opens on Local: ${here.length} branches, none of the remote's`, locals);
await sleep(250);
await shot("git-switch-local");
await click(".gm .gm-t .it-b[data-kind=remote]");
const remotes = await menuNow();
check(remotes.on === "remote" && remotes.names.length === Math.min(there.length, 200) && remotes.names.every((x) => there.includes(x)) && remotes.height === locals.height, `Remote: ${there.length}, only the remote's; the menu keeps its height`, remotes);
await sleep(300);
await shot("git-switch-remote");
await page.run(`(() => { const f = document.querySelector(".gm .gm-find"); f.value = "main"; f.dispatchEvent(new Event("input")); })()`);
const sought = await menuNow();
const has = (l) => l.filter((x) => x.toLowerCase().includes("main")).length;
check(sought.on === "remote" && JSON.stringify(sought.counts) === JSON.stringify([has(here), has(there)]), "typed, each tab counts what matches in it", sought);
await page.run(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
await place("history");
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .hs-l .cr").length`)) === count && (await text(".cols:not([hidden]) .ci-s")).length > 0 && !/From the Git app/.test(await text(".cols:not([hidden]) .ci-s")), 15000), `the History tab shows ${count} commits and the latest one's detail`);
check(await until(async () => (await page.run(`document.querySelectorAll(".cols:not([hidden]) .rv .dv-b:not(.old) .dl").length`)) > 0 && !/hello/.test(await text(".cols:not([hidden]) .rv .dv-b")), 10000), "and its first file's diff, not one of the repository before", await text(".cols:not([hidden]) .rv .dv-b"));
await shot("git-own-history");
// A file edited again has the same status: its stamp says so, and the diff on screen follows. While
// nothing moves, the poll asks for the status alone.
await page.run(`Git.select("try001")`);
await until(async () => (await page.run(`Git.state.repo === "try001" && !!Git.state.status`)) === true, 10000);
await place("changes");
await put(path.join(repo, "again.txt"), "first words\n");
check(await until(async () => (await click(".cl-lists .fr", "again.txt")) === true && /first words/.test(await text(".cols:not([hidden]) .dv-b")), 12000), "a new file shows its text", await screenNow());
const files0 = await files();
await put(path.join(repo, "again.txt"), "first words\nsecond words\n");
check(await until(async () => /second words/.test(await text(".cols:not([hidden]) .dv-b")), 12000) && (await files()) === files0, "edited again, its status the same: the diff on screen follows", await screenNow());

// From one repository to the other, at each place: every frame is looked at until the new one is
// there. What was there stays (.g-hold) while it is read, for 0.9 s at most: no blank, no
// Reading… and no rail gone before that; then nothing is left over the panes.
await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
for (const tab of ["files", "branches", "history", "changes"]) {
  const went = JSON.parse(await page.run(`(async () => {
    GitScreen.act.tab("${tab}");
    await new Promise((r) => setTimeout(r, 900));
    const to = Git.state.repos.find((r) => r.id !== Git.state.repo).id;
    const seen = (n) => !!n && n.getClientRects().length > 0;
    const t0 = performance.now();
    const at = () => Math.round(performance.now() - t0);
    let blank = null, shown = null, frames = 0, dim = 1;
    Git.select(to);
    const drawn = at();
    while (at() < 4000) {
      await new Promise((r) => requestAnimationFrame(r));
      frames++;
      const held = document.querySelector(".g-hold:not(.out)");
      if (held) dim = Math.min(dim, Number(getComputedStyle(held.firstElementChild).opacity));
      const bare = !held && [...document.querySelectorAll(".gb > :not(.g-hold) .dm, .gblank .dm")].some((n) => seen(n) && /Reading|Đang đọc/.test(n.textContent));
      if (blank == null && (bare || !seen(document.querySelector(".gr")))) blank = at();
      if (!held && shown == null) shown = at();
      if (shown != null && at() > shown + 400) break;
    }
    return JSON.stringify({ drawn, blank, shown, frames, dim, left: document.querySelectorAll(".g-hold").length, repo: Git.state.repo === to });
  })()`));
  check(went.repo && went.left === 0 && (went.blank == null || went.blank >= 880), `${tab}: to the other repository in one change, ${went.shown} ms (${went.frames} frames, the picture made in ${went.drawn} ms)`, went);
}
// The mark of what is selected glides and leaves nothing behind; with Windows' animations off nothing moves.
const moves = () => page.run(`(async () => {
  GitScreen.act.tab("history");
  for (let i = 0; i < 80 && document.querySelectorAll(".hs-l .cr").length < 4; i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 700));
  const rows = [...document.querySelectorAll(".hs-l .cr")];
  rows[rows[2].getAttribute("aria-selected") === "true" ? 0 : 2].click();
  const during = document.querySelectorAll(".hs-l > .g-glide").length;
  await new Promise((r) => setTimeout(r, 700));
  return JSON.stringify({ off: matchMedia("(prefers-reduced-motion: reduce)").matches, during, left: document.querySelectorAll(".g-glide,.g-gliding").length });
})()`).then((r) => JSON.parse(r));
const moved = await moves();
check(!moved.off && moved.during === 1 && moved.left === 0, "a commit picked: the highlight glides to it, and nothing of it is left", moved);
await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
const stilled = await moves();
check(stilled.off && stilled.during === 0 && stilled.left === 0, "with animations off, nothing moves", stilled);
check(statusNow() === before && execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim() === headNow, "nothing in this repository was changed");

const errors = [...shell.errors.map((e) => `shell: ${e}`), ...page.errors.map((e) => `screen: ${e}`), ...card.errors.map((e) => `card: ${e}`)]
  // Tauri's own scripts, written into every frame, look for the IPC a plugin's frame is not given (as app-smoke.mjs leaves out).
  .filter((e) => !/Cannot read properties of undefined \(reading 'plugins'\)/.test(e) && !/ResizeObserver loop/.test(e));
check(errors.length === 0, "no page threw or logged an error", errors.join("\n        "));
void shell.run(`window.__TAURI__.core.invoke("window_action", { action: "quit" })`);
await until(() => exited, 8000);
await done();
