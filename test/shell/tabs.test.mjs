// node --test test/shell/tabs.test.mjs
// The pages' tabs (tabs.js): drawn from the layout, a click shows the page, a rename and a page's
// skin are shown at once and written to glyx.yml from the file as it is then (again when another
// save came between), and taken back when the write does not go through.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
const tabsEl = el("nav", { id: "tabs", hidden: true });
document.body.append(el("div", { id: "win" }, tabsEl));

/** glyx.yml on the fake host: its pages by name, at a revision that `race()` moves under the next write. */
const file = { rev: 1, config: { pages: [{ name: "Home" }, { name: "Work" }], moments: [{ name: "Morning", page: "Work" }] } };
const rec = { applied: [], notes: [], shown: [], themed: 0 };
let racing = null;
globalThis.window = { __TAURI__: { core: { invoke: async (cmd, args) => {
  if (cmd === "settings_head") return JSON.parse(JSON.stringify(file));
  if (cmd !== "settings_apply") throw new Error(`unexpected ${cmd}`);
  if (racing) (racing(), (racing = null), file.rev++);
  if (args.rev !== file.rev) throw { code: "CONFLICT", message: "changed on disk" };
  rec.applied.push(args.ops);
  file.rev++;
} } } };

const { dash, board } = await import("../../src/dash-state.js");
const { renderTabs, renamePage, setPageSkin } = await import("../../src/tabs.js");
Object.assign(board, { showPage: (i) => rec.shown.push(i), applyTheme: () => rec.themed++ });
dash.layout = { pages: [{ name: "Home", widgets: [] }, { name: "Work", widgets: [] }], theme: { skin: "glyx" } };
dash.pageIndex = 1;
const settle = () => new Promise((r) => setTimeout(r, 5));
const names = () => tabsEl.querySelectorAll("button.tab").filter((b) => !b.classList.contains("tab-add")).map((b) => b.textContent);
/** The text box a tab became, with `name` typed in it. */
const typed = (name) => Object.assign(tabsEl.querySelector("input"), { value: name });
// host.js notify takes its line away after 12 s: not waited for here.
const timeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => (ms >= 1000 ? 0 : timeout(fn, ms, ...a));

test("a tab per page, the one shown marked, then +; a click shows its page", () => {
  renderTabs();
  assert.equal(tabsEl.hidden, false);
  assert.deepEqual(names(), ["Home", "Work"]);
  assert.deepEqual(tabsEl.querySelectorAll(".tab.on").map((b) => b.textContent), ["Work"]);
  assert.equal(tabsEl.children.at(-1).getAttribute("title"), "Add a page");
  tabsEl.children[0].click();
  assert.deepEqual(rec.shown, [0]);
});

test("a rename shows at once, is written with the moments that open the page, and survives another save in between", async () => {
  renderTabs();
  renamePage(tabsEl.children[1], 1);
  assert.equal(dash.renaming, true);
  const input = typed("Office");
  // Another window saved a widget's option meanwhile: the write conflicts once.
  racing = () => {};
  input.onkeydown({ key: "Enter" });
  assert.equal(dash.renaming, false);
  assert.equal(dash.layout.pages[1].name, "Office");
  assert.deepEqual(names(), ["Home", "Office"]);
  await settle();
  assert.deepEqual(rec.applied, [[{ op: "set", path: "/pages/1/name", value: "Office" }, { op: "set", path: "/moments/0/page", value: "Office" }]]);
  assert.deepEqual(rec.notes, []);
  file.config.pages[1].name = "Office";
});

test("a page renamed in glyx.yml meanwhile is not renamed over: the tab goes back, and it is said", async () => {
  const notes = [];
  // host.js notify draws its line in #win.
  document.getElementById("win").append = (n) => notes.push(n.textContent);
  renderTabs();
  rec.applied.length = 0;
  file.config.pages[0].name = "Start";
  renamePage(tabsEl.children[0], 0);
  typed("Main").onblur();
  assert.equal(dash.layout.pages[0].name, "Main", "shown at once");
  await settle();
  assert.equal(dash.layout.pages[0].name, "Home", "taken back");
  assert.deepEqual(names(), ["Home", "Office"]);
  assert.deepEqual(rec.applied, []);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /Page "Home" was changed in glyx\.yml in the meantime; rename it again\./);
  file.config.pages[0].name = "Home";
});

test("Esc, an empty name or the same name keep the old one and write nothing", async () => {
  rec.applied.length = 0;
  for (const [name, key] of [["Other", "Escape"], ["  ", "Enter"], ["Home", "Enter"]]) {
    renderTabs();
    renamePage(tabsEl.children[0], 0);
    typed(name).onkeydown({ key });
    await settle();
    assert.deepEqual(names(), ["Home", "Office"]);
  }
  assert.deepEqual(rec.applied, []);
});

test("a page's skin shows at once and is written; cleared, its theme goes when the skin was all of it", async () => {
  rec.applied.length = 0;
  rec.themed = 0;
  await setPageSkin(1, "paper");
  assert.deepEqual(dash.layout.pages[1].theme, { skin: "paper" });
  assert.equal(rec.themed, 1, "the page shown takes the skin at once");
  assert.deepEqual(rec.applied, [[{ op: "set", path: "/pages/1/theme/skin", value: "paper" }]]);
  file.config.pages[1].theme = { skin: "paper" };
  await setPageSkin(1, null);
  assert.equal(dash.layout.pages[1].theme, undefined);
  assert.deepEqual(rec.applied[1], [{ op: "remove", path: "/pages/1/theme" }]);
  delete file.config.pages[1].theme;
  // Nothing to clear: no write, and the page keeps what it shows.
  await setPageSkin(0, null);
  assert.equal(rec.applied.length, 2);
});

test("a skin for a page that is another one in glyx.yml now is taken back", async () => {
  rec.applied.length = 0;
  file.config.pages[1].name = "Elsewhere";
  rec.themed = 0;
  await setPageSkin(1, "paper");
  assert.equal(dash.layout.pages[1].theme, undefined, "taken back");
  assert.equal(rec.themed, 2, "shown, then taken back");
  assert.deepEqual(rec.applied, []);
});
