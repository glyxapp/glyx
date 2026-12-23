// node --test test/sdk/glyx.git.test.mjs
// The Git app (plugins/glyx.git): how it reads a patch (diff.js), and its card and screen against
// the dev host's made-up repositories (tools/plugin-dev/fake-git.mjs). What git itself does is the
// host's, tested against a real git in src-tauri/src/svc/git/tests.rs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "plugins/glyx.git";
const json = (p, code) => JSON.parse(p.run(`JSON.stringify(${code})`) ?? "null");
/** Runs async page code and waits for it: its result is kept on the page for the next read. */
async function wait(p, code) {
  p.run(`globalThis.__r = undefined; (async () => { ${code} })().then((v) => (globalThis.__r = { v }), (e) => (globalThis.__r = { e: { code: e.code, message: e.message } }))`);
  for (let i = 0; i < 100 && p.run("globalThis.__r === undefined"); i++) await p.settle(5);
  return json(p, "globalThis.__r");
}

// diff.js is pure: read here as it is, so what it gives is compared as this file's own values.
const GitDiff = new Function(`${readFileSync(`${DIR}/diff.js`, "utf8")}\nreturn GitDiff;`)();

const PATCH = [
  "diff --git a/src/a.js b/src/a.js",
  "index 1111111..2222222 100644",
  "--- a/src/a.js",
  "+++ b/src/a.js",
  "@@ -10,5 +10,6 @@ function load(options) {",
  "   const items = [];",
  "-  for (const k of keys) items.push(read(k));",
  "+  for (const k of keys) items.push(read(k, now));",
  "+  if (!items.length) return null;",
  "   return items;",
  " }",
  " ",
  "@@ -40,3 +41,3 @@ export function save(items) {",
  "   const text = JSON.stringify(items);",
  "-  write(text);",
  "\\ No newline at end of file",
  "+  write(text, true);",
  "   return true;",
  "diff --git a/img.png b/img.png",
  "index 3333333..4444444 100644",
  "Binary files a/img.png and b/img.png differ",
  "diff --git a/old name.md b/new name.md",
  "similarity index 100%",
  "rename from old name.md",
  "rename to new name.md",
  "",
].join("\n");

test("a patch is read into files, hunks and numbered lines", () => {
  const files = GitDiff.parse(PATCH);
  assert.deepEqual(files.map((f) => [f.from, f.to, f.binary, f.hunks.length, f.added, f.deleted]), [
    ["src/a.js", "src/a.js", false, 2, 3, 2],
    [null, null, true, 0, 0, 0],
    ["old name.md", "new name.md", false, 0, 0, 0],
  ]);
  const [h1, h2] = files[0].hunks;
  assert.equal(h1.section, "function load(options) {");
  assert.deepEqual(h1.lines.map((l) => [l.t, l.o, l.n]), [[" ", 10, 10], ["-", 11, null], ["+", null, 11], ["+", null, 12], [" ", 12, 13], [" ", 13, 14], [" ", 14, 15]]);
  assert.deepEqual(h2.lines.map((l) => l.t), [" ", "-", "\\", "+", " "]);
  assert.equal(h2.lines[3].n, 42);
  assert.deepEqual(GitDiff.parse(""), []);
});

test("one hunk is a patch of its own, as git wrote it", () => {
  const [f] = GitDiff.parse(PATCH);
  const patch = GitDiff.hunkPatch(f, f.hunks[1]);
  assert.equal(patch, ["diff --git a/src/a.js b/src/a.js", "index 1111111..2222222 100644", "--- a/src/a.js", "+++ b/src/a.js", ...PATCH.split("\n").slice(12, 18), ""].join("\n"));
  assert.ok(patch.includes("\\ No newline at end of file\n"));
});

test("side by side, a deleted line stands beside the line that replaced it", () => {
  const [f] = GitDiff.parse(PATCH);
  const rows = GitDiff.rows(f.hunks[0]);
  assert.deepEqual(rows.map((r) => [r.left?.t ?? null, r.right?.t ?? null, !!r.changed]), [[" ", " ", false], ["-", "+", true], [null, "+", false], [" ", " ", false], [" ", " ", false], [" ", " ", false]]);
  const pairs = GitDiff.pairs(f.hunks[0]);
  assert.equal(pairs.get(f.hunks[0].lines[1]), f.hunks[0].lines[2]);
  assert.equal(pairs.has(f.hunks[0].lines[3]), false, "the second added line replaced nothing");
});

test("the part of a line that changed is marked, unless the line was written anew", () => {
  assert.deepEqual(GitDiff.inline("  write(text);", "  write(text, true);"), [["  write(text", "", ");"], ["  write(text", ", true", ");"]]);
  assert.equal(GitDiff.inline("const a = 1;", "return items.map(read);"), null);
  assert.deepEqual(GitDiff.split("src/shell/main.js"), ["main.js", "src/shell"]);
  assert.deepEqual(GitDiff.split("README.md"), ["README.md", ""]);
});

test("the card shows the repository in front, its branch and what changed", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  const st = json(p, "Git.state.status");
  assert.equal(json(p, "Git.current().name"), "glyx-demo");
  assert.equal(st.branch, "dev");
  assert.equal(st.ahead, 1);
  const card = p.run('document.getElementById("root").textContent');
  assert.match(card, /glyx-demo.*dev.*↑1.*2 sẽ commit · 6 thay đổi/s);
  assert.match(card, /lan-drop\.md.*screen-calls\.js/s, "what is not staged yet comes first");
  assert.ok(!card.includes("null"), card);
  assert.ok(!p.posts.some((m) => m.type === "status" && m.status === "error"));
});

test("the card's option names another repository", async () => {
  const p = await mockHost(DIR, { config: { repo: "website" }, locale: "en-US" });
  await p.settle();
  assert.equal(json(p, "Git.current().name"), "website");
  const card = p.run('document.getElementById("root").textContent');
  assert.match(card, /website.*main.*↓2.*Clean/s);
});

test("the screen lists what is staged and what is not, and a file moves between them", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const lists = () => json(p, "(() => { const l = Git.lists(Git.state.status); return [l.staged.map((f) => f.path), l.unstaged.map((f) => f.path)]; })()");
  assert.deepEqual(lists()[0], ["src/lan-settings.js", "docs/lan-drop.md"]);
  // Staged and changed again: the file is in both lists.
  assert.ok(lists()[1].includes("docs/lan-drop.md"));
  // The screen opens on Files; Changes is the next tab.
  p.run('GitScreen.act.tab("changes")');
  await p.settle();
  const text = p.run('document.getElementById("root").textContent');
  for (const want of [/glyx-demo/, /dev/, /Staged2/, /Changes6/, /Commit 2 staged/, /Push 1/, /Stashed1/, /On dev: before the rebase/]) assert.match(text, want);
  // The rail counts the changes.
  assert.equal(p.run('document.querySelectorAll(".gr-n")[3].textContent'), "7");
  // Up to the diff, whose own lines may say anything.
  const chrome = text.slice(0, text.indexOf("Inline"));
  assert.ok(!chrome.includes("null") && !chrome.includes("undefined"), chrome);

  await wait(p, 'await Git.run(null, (repo) => host.git.stage({ repo, paths: ["sdk/glyx-sdk.js"] }))');
  assert.ok(lists()[0].includes("sdk/glyx-sdk.js") && !lists()[1].includes("sdk/glyx-sdk.js"));
  await wait(p, 'await Git.run(null, (repo) => host.git.unstage({ repo, all: true }))');
  assert.deepEqual(lists()[0], []);
  assert.match(p.run('document.getElementById("root").textContent'), /Commit all/);
});

test("Files shows the branch checked out, a folder opened, a file read, its history and blame, and another branch", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const root = () => p.run('document.getElementById("root").textContent');
  const rows = () => json(p, '[...document.querySelectorAll(".fs-l .tr")].map((r) => r.dataset.key)');
  assert.equal(json(p, "GitScreen.state.tab"), "files");
  assert.equal(p.run('document.querySelector(".fs-ref").textContent'), "dev");
  // Nothing picked: the top folder, listed on the right under the path's header.
  assert.deepEqual(json(p, '[...document.querySelectorAll(".fd-n")].slice(1).map((n) => n.textContent)'), ["docs", "src", "CHANGELOG.md", "package.json", "README.md"]);
  // Folders first, then files, by name.
  assert.deepEqual(rows(), ["docs", "src", "CHANGELOG.md", "package.json", "README.md"]);
  await wait(p, 'await GitScreen.act.open("src")');
  assert.ok(rows().includes("src/main.js") && rows().includes("src/locales") && !rows().includes("src/sync"), rows().join());
  p.run('GitScreen.act.pick("src/main.js")');
  await p.settle();
  assert.match(p.run('document.querySelector(".fv").textContent'), /src\/main\.js on dev/);
  // The header: the branch, then the path, its folder a link, the file last.
  assert.match(p.run('document.querySelector(".fs-crumb").textContent'), /^dev\/\/src\/main\.js/);
  assert.equal(p.run('document.querySelectorAll(".fs-crumb .fc-seg").length'), 2);

  // Its history on dev: the commits that touched it, the latest first.
  await wait(p, 'await GitScreen.act.item("history")');
  await p.settle();
  // A bar over it to narrow it, in place of a line saying what it holds; its two commits.
  assert.equal(p.run('!!document.querySelector(".fh .hb .fb-q") && !!document.querySelector(".fh .hb .fb-a")'), true);
  assert.equal(p.run('document.querySelectorAll(".fh-l .cr").length'), 2);
  assert.match(p.run('document.querySelector(".fh-l").textContent'), /Add the settings page.*First commit/s);
  // Who wrote each line: a run of one commit's lines names it once.
  await wait(p, 'await GitScreen.act.item("blame")');
  await p.settle();
  const blame = json(p, '[...document.querySelectorAll(".fb .bl")].map((r) => r.querySelector(".bl-w").textContent)');
  assert.ok(blame.length > 4 && blame.filter(Boolean).length < blame.length, blame.join("|"));

  // A folder picked: its entries in a table, its History its own; Compare and Blame are a file's.
  await wait(p, 'await GitScreen.act.dir("src")');
  assert.ok(json(p, '[...document.querySelectorAll(".fd-n")].map((n) => n.textContent)').includes("main.js"));
  assert.match(p.run('document.querySelector(".fs-crumb").textContent'), /^dev\/\/src$/);
  // Another branch: feature/sync-queue has a sync folder and no locales; the folder open stays open.
  await wait(p, 'await GitScreen.act.browse("feature/sync-queue")');
  assert.match(p.run('document.querySelector(".fs-ref").textContent'), /^feature\/sync-queueNot checked out$/i);
  assert.ok(rows().includes("src/sync") && !rows().includes("src/locales"), rows().join());
  // Nothing was checked out.
  assert.equal(json(p, "Git.state.status.branch"), "dev");
});

test("Home lists the repositories and opens the one picked", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  p.run('GitScreen.act.home(true)');
  await p.settle();
  await p.settle();
  const names = json(p, '[...document.querySelectorAll(".hm-tt b")].map((b) => b.textContent)');
  assert.deepEqual(names, ["glyx-demo", "website"]);
  assert.ok(p.run('document.querySelector(".gr").hidden'), "no rail beside the list");
  // What each holds, from git.summary; no button that pushes or pulls.
  const home = p.run('document.querySelector(".hm").textContent');
  assert.match(home, /3branches.*1tags.*6commits.*9files/s);
  assert.ok(!/Push|Pull/.test(home), home);
  p.run('GitScreen.act.homeView("list")');
  // A table: its heading row, then a row for each repository, the numbers in columns.
  assert.ok(p.run('document.querySelector(".hm-l")') && json(p, 'document.querySelectorAll(".hm-r").length') === 3);
  assert.deepEqual(json(p, '[...document.querySelectorAll(".hm-num")].slice(0, 4).map((n) => n.textContent)'), ["3", "1", "6", "9"]);
  // Nothing on Home says one repository is picked: the bar's repository button hides.
  assert.ok(p.run('document.querySelector(".gh-b").hidden'));
  await wait(p, 'GitScreen.state.home = false; await Git.select(Git.state.repos[1].id)');
  await p.settle();
  assert.equal(json(p, "Git.current().name"), "website");
  assert.ok(!p.run('document.querySelector(".hm")'), "back to the repository");
  assert.match(p.run('document.querySelector(".fs-ref").textContent'), /^main/);
});

test("a commit takes what is staged and waits to be pushed", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const none = await wait(p, 'return host.git.commit({ repo: Git.state.repo, message: " " })');
  assert.equal(none.e.code, "BAD_ARGS");
  const done = await wait(p, 'return Git.run("Commit", (repo) => host.git.commit({ repo, message: "Try it" }))');
  assert.match(done.v.id, /^[0-9a-f]{7}$/);
  const st = json(p, "Git.state.status");
  assert.equal(st.ahead, 2);
  assert.ok(!st.files.some((f) => f.path === "src/lan-settings.js"), "what was staged is committed");
  assert.ok(st.files.some((f) => f.path === "docs/lan-drop.md" && f.x === "." && f.y === "M"), "what was not staged stays");
  const log = await wait(p, "return host.git.log({ repo: Git.state.repo, limit: 3 })");
  assert.equal(log.v.commits[0].subject, "Try it");
  assert.deepEqual(log.v.commits[0].refs, ["HEAD -> dev"]);
  await wait(p, 'return Git.run("Pushing", (repo) => host.git.sync({ repo, do: "push" }))');
  assert.equal(json(p, "Git.state.status.ahead"), 0);
});

test("the history's graph gives each line of work its lane", async () => {
  const p = await mockHost(DIR, { mode: "panel" });
  await p.settle();
  // b and c both come from a; m merges them.
  const rows = json(p, 'GitScreen.graph([{ id: "m", parents: ["b", "c"] }, { id: "c", parents: ["a"] }, { id: "b", parents: ["a"] }, { id: "a", parents: [] }], [])');
  assert.deepEqual(rows.map((r) => r.col), [0, 1, 0, 1]);
  assert.deepEqual(rows[0].bottoms, [0, 1], "the merge sends a line down to each parent");
  assert.deepEqual(rows[1], { col: 1, tops: [1], passes: [0], bottoms: [1], width: 2 });
  assert.deepEqual(rows[2].bottoms, [1], "b joins the lane that already goes down to a");
  assert.deepEqual(rows[3].tops, [1]);
  assert.equal(rows[3].bottoms.length, 0);
});

test("a branch is compared with the one in front as a pull request shows it", async () => {
  const p = await mockHost(DIR, { mode: "panel" });
  await p.settle();
  const cmp = await wait(p, 'return host.git.compare({ repo: Git.state.repo, base: "dev", head: "feature/sync-queue", mergeBase: true })');
  assert.equal(cmp.v.ahead, 2);
  assert.deepEqual(cmp.v.files.map((f) => f.path), ["src/main.js", "src/sync/queue.js", "test/sync.test.js"]);
  const d = await wait(p, 'return host.git.diff({ repo: Git.state.repo, of: "range", base: "dev", head: "feature/sync-queue", mergeBase: true, paths: ["src/sync/queue.js"] })');
  assert.equal(GitDiff.parse(d.v.text)[0].to, "src/sync/queue.js");
  const moved = await wait(p, 'await Git.run(null, (repo) => host.git.checkout({ repo, ref: "feature/sync-queue" })); return Git.state.status.branch');
  assert.equal(moved.v, "feature/sync-queue");
});

test("a package that does not ask for git gets none", async () => {
  const p = await mockHost("plugins/glyx.clock");
  await p.settle();
  const r = await wait(p, "return host.git.repos()");
  assert.equal(r.e.code, "PERMISSION_DENIED");
});

test("a status slower than the ticks is read once at a time and shown, and a pull still going keeps the screen busy", async () => {
  // git's status takes longer than the ticks between readings (a folder with a large build output).
  let slow = false;
  let reads = 0;
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", slow: (m) => (m === "git.status" && slow ? (reads++, 300) : 0) });
  await p.settle();
  slow = true;
  p.run(`Git.refresh(); Git.refresh(); Git.refresh();`);
  await new Promise((r) => setTimeout(r, 500));
  await p.settle();
  assert.equal(reads, 1, "one reading, not one per tick");
  assert.ok(json(p, "Git.state.status"), "and its answer shown");
  // A pull runs; a file staged meanwhile ends first: the pull is still said, and holds the buttons.
  p.run(`Git.run("Pulling…", () => new Promise((r) => setTimeout(r, 300))); Git.run(null, () => Promise.resolve());`);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(p.run("Git.state.busy"), "Pulling…");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(p.run("Git.state.busy"), null);
});

test("a stash is dropped by its number only while it names the stash read, and a rename is staged whole", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const repo = json(p, "Git.state.repo");
  const list = (await wait(p, `return host.git.stash({ repo: ${JSON.stringify(repo)}, do: "list" })`)).v.stashes;
  assert.ok(list[0].oid, "the list says each stash's commit");
  const stale = await wait(p, `return host.git.stash({ repo: ${JSON.stringify(repo)}, do: "drop", index: 0, oid: "f".repeat(40) })`);
  assert.match(stale.e.message, /changed/);
  // A hunk of a renamed file has no buttons of its own: unstaged alone it would undo the rename.
  const box = p.run(`(() => { const b = document.createElement("div"); GitUi.diff(b, GitDiff.parse(${JSON.stringify(["diff --git a/old.js b/new.js", "similarity index 90%", "rename from old.js", "rename to new.js", "--- a/old.js", "+++ b/new.js", "@@ -1,2 +1,2 @@", " a", "-b", "+c", ""].join("\n"))}), { hunkActions: () => [{ label: "Stage hunk", run() {} }] }); return b.querySelectorAll(".dh-a").length; })()`);
  assert.equal(box, 0);
});

test("back and forward go where the user was: a file, a folder, Home, another place", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const where = () => json(p, '({ tab: GitScreen.state.tab, home: GitScreen.state.home, sel: GitScreen.state.fs.sel, it: GitScreen.state.fs.it })');
  const crumb = () => p.run('document.querySelector(".fs-crumb").textContent');
  // Nothing to go back to at first.
  assert.equal(p.run('document.querySelector(".gh-nav").disabled'), true);
  await wait(p, 'await GitScreen.act.dir("src")');
  p.run('GitScreen.act.pick("src/main.js")');
  await p.settle();
  await wait(p, 'await GitScreen.act.item("history")');
  p.run('GitScreen.act.tab("changes")');
  await p.settle();
  p.run('GitScreen.act.home(true)');
  await p.settle();
  assert.deepEqual(where(), { tab: "changes", home: true, sel: "src/main.js", it: "history" });

  await wait(p, 'await GitScreen.act.back()');
  assert.deepEqual(where(), { tab: "changes", home: false, sel: "src/main.js", it: "history" });
  await wait(p, 'await GitScreen.act.back()');
  assert.equal(where().tab, "files");
  assert.match(p.run('document.querySelector(".fh-l").textContent'), /Add the settings page/);
  await wait(p, 'await GitScreen.act.back()');
  assert.deepEqual(where(), { tab: "files", home: false, sel: "src/main.js", it: "content" });
  await wait(p, 'await GitScreen.act.back()');
  assert.equal(where().sel, "src");
  assert.match(crumb(), /^dev\/\/src$/);
  // Forward again, then somewhere new: what was ahead is dropped.
  await wait(p, 'await GitScreen.act.forward()');
  assert.equal(where().sel, "src/main.js");
  await wait(p, 'await GitScreen.act.dir("docs")');
  const nav = json(p, "GitScreen.act.nav()");
  assert.equal(nav.at, nav.n - 1);
  assert.equal(p.run('document.querySelectorAll(".gh-nav")[1].disabled'), true);
});

test("Commits are searched by message, author, id or file, and say how many were found", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  p.run('GitScreen.act.tab("history")');
  await p.settle();
  const found = () => json(p, '({ subjects: GitScreen.state.hist.commits.map((c) => c.subject), count: document.querySelector(".hs-n").textContent })');
  // An's commits are on feature/sync-queue: All branches finds them, by name or address, case aside.
  p.run("GitScreen.state.hist.all = true");
  await wait(p, 'await GitScreen.act.search("author", "AN@example")');
  assert.deepEqual(found().subjects, ["Sync: retry a failed push", "Sync: a first sketch of the queue"]);
  assert.equal(found().count, "2 commits found");
  p.run("GitScreen.state.hist.all = false");
  await wait(p, 'await GitScreen.act.search("file", "src/settings.js")');
  assert.deepEqual(found().subjects, ["Settings: remember the last tab", "Add the settings page"]);
  // Part of a name, any case, finds them too.
  await wait(p, 'await GitScreen.act.search("file", "SETTINGS.J")');
  assert.deepEqual(found().subjects, ["Settings: remember the last tab", "Add the settings page"]);
  const id = json(p, "GitScreen.state.hist.commits[1].id").slice(0, 7);
  await wait(p, `await GitScreen.act.search("id", "${id}")`);
  assert.deepEqual(found().subjects, ["Add the settings page"]);
  // Filters together: an author and a file.
  await wait(p, 'await GitScreen.act.filter({ id: "", search: "", author: "cleon", file: "src/main.js" })');
  assert.deepEqual(found().subjects, ["Add the settings page", "First commit"]);
  // What a search matched is marked in the list: the words of the message, any case; the id's start.
  await wait(p, 'await GitScreen.act.search("message", "SETTINGS")');
  await p.settle();
  assert.deepEqual(json(p, '[...document.querySelectorAll(".cr-t mark")].map((m) => m.textContent)'), ["Settings", "settings"]);
  await wait(p, `await GitScreen.act.search("id", "${id.slice(0, 4)}")`);
  await p.settle();
  assert.deepEqual(json(p, '[...document.querySelectorAll(".cr-m .mono mark")].map((m) => m.textContent)'), [id.slice(0, 4)]);
  await wait(p, 'await GitScreen.act.search("message", "nothing like this")');
  assert.equal(found().count, "No commit found");
  await wait(p, 'await GitScreen.act.search("message", "")');
  assert.equal(found().count, "");
});

test("a file is edited on the branch checked out, and not on another", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  await wait(p, 'await GitScreen.act.dir("src")');
  p.run('GitScreen.act.pick("src/main.js")');
  await p.settle();
  const edit = () => json(p, '(() => { const b = [...document.querySelectorAll(".dv-x .btn")].find((x) => x.textContent === "Edit"); return b ? { disabled: !!b.disabled } : null; })()');
  assert.deepEqual(edit(), { disabled: false });
  await wait(p, 'await GitScreen.act.edit("src/main.js")');
  assert.match(json(p, 'document.querySelector(".ed-t").value'), /src\/main\.js on dev/);
  assert.equal(edit(), null, "no Edit button while editing");
  // On another branch, Edit says to switch to it first.
  await wait(p, 'GitScreen.state.fs.editing = null; await GitScreen.act.browse("main")');
  p.run('GitScreen.act.pick("src/main.js")');
  await p.settle();
  assert.deepEqual(edit(), { disabled: true });
});

test("Branches: Local, Remote and Tags fold and open on their heading, and all open while searching, what matched marked", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  await wait(p, 'await GitScreen.act.tab("branches")');
  await p.settle();
  const list = () => json(p, '[...[...document.querySelectorAll(".hs-l")].find((l) => l.querySelector(".cs-fold")).children].map((e) => e.dataset.kind ? `${e.getAttribute("aria-expanded") === "true" ? "v" : ">"} ${e.dataset.kind}` : e.dataset.key)');
  assert.deepEqual(list(), ["v local", "dev", "main", "feature/sync-queue", "v remote", "origin/dev", "origin/main", "origin/feature/sync-queue", "v tag", "v1.3.0"]);
  p.run('GitScreen.act.fold("remote")');
  assert.deepEqual(list(), ["v local", "dev", "main", "feature/sync-queue", "> remote", "v tag", "v1.3.0"]);
  // A search opens every group, so nothing it finds is hidden; cleared, the fold is as it was.
  p.run('GitScreen.act.findBranch("sync")');
  assert.deepEqual(list(), ["v local", "feature/sync-queue", "v remote", "origin/feature/sync-queue"]);
  // What it matched is marked in each name.
  assert.deepEqual(json(p, '[...document.querySelectorAll(".br-n mark")].map((m) => m.textContent)'), ["sync", "sync"]);
  assert.equal(p.run('[...document.querySelectorAll(".br-n")].find((n) => n.querySelector("mark")).textContent'), "feature/sync-queue");
  p.run('GitScreen.act.findBranch("")');
  assert.deepEqual(list(), ["v local", "dev", "main", "feature/sync-queue", "> remote", "v tag", "v1.3.0"]);
  p.run('GitScreen.act.fold("remote")');
  assert.equal(list().length, 10);
});

test("New pull request opens the remote's own page: Azure DevOps, GitHub, GitLab, from https or ssh", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  const url = (remote, x, base) => p.run(`GitScreen.act.prUrl(${JSON.stringify(remote)}, ${JSON.stringify(x)}, ${JSON.stringify(base)})`);
  assert.equal(url("https://istscompany@dev.azure.com/istscompany/LOS%20Application%202x/_git/LOS2X", { name: "ocr", kind: "local", upstream: "origin/ocr" }, "main"), "https://dev.azure.com/istscompany/LOS%20Application%202x/_git/LOS2X/pullrequestcreate?sourceRef=ocr&targetRef=main");
  assert.equal(url("git@ssh.dev.azure.com:v3/org/proj/repo", { name: "origin/fix/x", kind: "remote" }, null), "https://dev.azure.com/org/proj/_git/repo/pullrequestcreate?sourceRef=fix%2Fx");
  assert.equal(url("git@github.com:glyxapp/glyx.git", { name: "dev", kind: "local" }, "main"), "https://github.com/glyxapp/glyx/compare/main...dev?expand=1");
  assert.match(url("https://gitlab.example.com/a/b.git", { name: "x", kind: "local" }, "main"), /^https:\/\/gitlab\.example\.com\/a\/b\/-\/merge_requests\/new\?merge_request\[source_branch\]=x&merge_request\[target_branch\]=main$/);
  assert.equal(url("C:/repos/elsewhere", { name: "x", kind: "local" }, null), null);
});

test("Open commit shows the commit asked for when it is not among the commits read", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  p.run('GitScreen.act.tab("history")');
  await p.settle();
  const all = json(p, "GitScreen.state.hist.commits.map((c) => [c.id, c.subject])");
  const [oldId, oldSubject] = all.at(-1);
  // The list holds another commit alone (as when the one asked for is past the first hundred).
  await wait(p, `await GitScreen.act.search("message", ${JSON.stringify(all[0][1])})`);
  assert.ok(!json(p, "GitScreen.state.hist.commits.map((c) => c.id)").includes(oldId));
  p.run(`GitScreen.act.commit("${oldId}")`);
  await p.settle();
  assert.equal(json(p, "GitScreen.state.hist.sel"), oldId, "not the newest one in its place");
  assert.equal(json(p, "GitScreen.state.hist.detail.id"), oldId);
  assert.equal(json(p, "GitScreen.state.hist.detail.message.split(\"\\n\")[0]"), oldSubject);
  // A commit picked in the list after that is the one shown, and a reading keeps to the list again.
  const first = json(p, "GitScreen.state.hist.commits[0].id");
  p.run(`GitScreen.state.hist.sel = "${first}"`);
  await wait(p, 'await GitScreen.act.search("message", "zzz-nothing")');
  assert.equal(json(p, "GitScreen.state.hist.sel"), null);
});

test("moving to another branch reads its files once, and Branches of another repository keeps no row of the one before", async () => {
  let trees = 0;
  let slow = false;
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", slow: (m) => (m === "git.tree" && trees++, m === "git.branchStats" && slow ? 400 : 0) });
  await p.settle();
  trees = 0;
  p.run('GitScreen.act.checkout("feature/sync-queue")');
  await p.settle();
  await p.settle();
  assert.equal(json(p, "Git.state.status.branch"), "feature/sync-queue");
  assert.equal(trees, 1, "the top folder, once: not again after the status said HEAD moved");
  assert.ok(json(p, '[...document.querySelectorAll(".fs-l .tr")].map((r) => r.dataset.key)').includes("test"), "the files are that branch's");

  p.run('GitScreen.act.tab("branches")');
  await p.settle();
  await p.settle();
  assert.ok(json(p, 'document.querySelectorAll(".btr").length') > 1, "the table of the first repository's branches");
  slow = true;
  p.run("Git.select(Git.state.repos[1].id)");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(json(p, 'document.querySelectorAll(".btr").length'), 0, "no branch of the first repository under the second one's name");
});

test("commits still being read for one repository are not shown in the next", async () => {
  let slow = 0;
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", slow: (m) => (m === "git.log" ? slow : 0) });
  await p.settle();
  slow = 300;
  p.run('GitScreen.act.tab("history")');
  await new Promise((r) => setTimeout(r, 60));
  slow = 0;
  await wait(p, "await Git.select(Git.state.repos[1].id)");
  await new Promise((r) => setTimeout(r, 450));
  await p.settle();
  const got = await wait(p, "return (await host.git.log({ repo: Git.state.repo, limit: 100 })).commits.map((c) => c.id)");
  assert.deepEqual(json(p, "GitScreen.state.hist.commits.map((c) => c.id)"), got.v);
});

/** A repository whose branch `dev` has one commit to push and two to pull, and a branch here with a / in its name. */
function apartStore() {
  const c = (id, parents, subject, author, n) => ({ id: id.repeat(40), parents: parents.map((x) => x.repeat(40)), author, email: "x@example.com", time: 1765700000 + n * 3600, subject, files: [{ path: "a.js", status: "M", added: 1, deleted: 1 }] });
  const id = (x) => x.repeat(40);
  return { git: { list: [{ id: "r1", name: "apart", path: "C:\\dev\\apart" }], data: { r1: {
    commits: [c("f", ["e"], "Theirs, second", "An", 6), c("e", ["b"], "Theirs, first", "An", 5), c("d", ["b"], "Mine, not pushed", "Cleon", 4), c("b", ["a", "9"], "Merge branch 'x'", "An", 3), c("9", ["a"], "On x", "An", 2), c("a", [], "First", "Cleon", 1)],
    branches: { dev: id("d"), aaa: id("a"), "team/dev": id("b"), main: id("a") },
    remote: { "origin/dev": id("f"), "origin/main": id("a"), "origin/team/dev": id("b") },
    upstream: { dev: "origin/dev", main: "origin/main", "team/dev": "origin/team/dev" },
    tags: { "v1": id("a") }, current: "dev", behind: 2, files: [], stashes: [], doing: null,
  } } } };
}

test("Commits says what waits to be pulled and what is not pushed, and after a push says neither", async () => {
  const asked = [];
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", store: apartStore(), slow: (m, a) => (m === "git.log" && asked.push(a), 0) });
  await p.settle();
  p.run("GitScreen.state.hist.inOpen = true");
  await wait(p, 'await GitScreen.act.tab("history")');
  await p.settle();
  const texts = (sel) => json(p, `[...document.querySelectorAll("${sel}")].map((n) => n.textContent)`);
  assert.deepEqual(texts(".hs-g"), ["2 to pullPull", "On this computer1 to pushPush"]);
  assert.deepEqual(json(p, "GitScreen.state.hist.inc.map((c) => c.subject)"), ["Theirs, second", "Theirs, first"]);
  assert.equal(texts(".hs-l .cr").length, 6, "the two to pull over the four of the branch");
  assert.equal(texts(".cr-up").length, 1, "one commit marked as not pushed");
  assert.deepEqual(json(p, "[...GitScreen.state.hist.out]"), ["d".repeat(40)]);
  // A search finds commits of the branch: the two sides say nothing of it.
  await wait(p, 'await GitScreen.act.search("message", "mine")');
  assert.equal(texts(".hs-g").length, 0);
  await wait(p, 'await GitScreen.act.search("message", "")');
  assert.equal(texts(".hs-g").length, 2);
  // Nothing to pull nor push: git is asked for the branch's commits alone.
  await wait(p, 'await host.git.sync({ repo: "r1", do: "pull" }); await host.git.sync({ repo: "r1", do: "push" }); await Git.refresh(true)');
  await p.settle();
  assert.equal(texts(".hs-g").length, 0);
  assert.equal(texts(".cr-up").length, 0);
  asked.length = 0;
  await wait(p, "await GitScreen.act.filter({})");
  assert.equal(asked.filter((a) => (a?.base ?? a?.[0]?.base) != null).length, 0);
});

test("a commit's branches: one here with a / is not a remote's, and the remote's twin is said by it", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", store: apartStore() });
  await p.settle();
  await wait(p, 'await GitScreen.act.tab("history")');
  await p.settle();
  const chips = json(p, '[...document.querySelectorAll(".hs-l .rc")].map((n) => [n.className, n.textContent, n.title])');
  assert.deepEqual(chips[0], ["rc head", "dev", "dev"]);
  assert.deepEqual(chips[1], ["rc local", "team/dev", "team/dev\nAlso on origin/team/dev"]);
  assert.ok(!chips.some(([, text]) => text === "origin/team/dev"));
});

test("the table of branches: the one checked out first, then the default one, the remote's last", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US", store: apartStore() });
  await p.settle();
  await wait(p, 'await GitScreen.act.tab("branches")');
  await p.settle();
  const keys = json(p, '[...document.querySelectorAll(".btr")].map((n) => n.dataset.key).filter(Boolean)');
  assert.deepEqual(keys, ["dev", "main", "aaa", "team/", "team/dev", "origin/", "origin/dev", "origin/main", "origin/team/", "origin/team/dev"]);
  assert.deepEqual(json(p, '[...document.querySelectorAll(".btr")].find((n) => n.dataset.key === "dev").querySelectorAll(".sy").map((n) => n.textContent)'), ["↓2", "↑1"]);
  assert.equal(p.run('[...document.querySelectorAll(".btr")].find((n) => n.dataset.key === "dev").querySelector(".btc-m").textContent'), "Mine, not pushed");
});
