// node --test test/shell/profiles.test.mjs
// Profiles (docs/profiles.md): a page's profile, another computer's shown with its name, the tabs
// only of the profile shown, the profile button's menu writing glyx.yml (the first new profile
// writing Main for the pages already there), and a moment opening a profile.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
const btn = el("button", { id: "profileBtn", hidden: true });
const tabsEl = el("nav", { id: "tabs", hidden: true });
document.body.append(el("div", { id: "win" }, btn, tabsEl));

/** glyx.yml on the fake host, at a revision each write moves on. */
const file = { rev: 1, config: {} };
const applied = [];
globalThis.window = { __TAURI__: { core: { invoke: async (cmd, args) => {
  if (cmd === "settings_head") return JSON.parse(JSON.stringify(file));
  if (cmd !== "settings_apply") throw new Error(`unexpected ${cmd}`);
  if (args.rev !== file.rev) throw { code: "CONFLICT", message: "changed on disk" };
  applied.push(args.ops);
  file.rev++;
} } } };

const P = await import("../../src/profiles.js");
const { momentPage, momentStep } = await import("../../src/moments.js");
const { dash, board } = await import("../../src/dash-state.js");
const { renderTabs } = await import("../../src/tabs.js");
const menu = await import("../../src/profile-menu.js");
const shown = [];
Object.assign(board, { showPage: (i) => (shown.push(i), (dash.pageIndex = i)), applyTheme: () => {} });
const ENV = { invoke: (c, a) => window.__TAURI__.core.invoke(c, a), notify: () => {} };
const settle = () => new Promise((r) => setTimeout(r, 5));

const LAYOUT = {
  computer: "HOME-PC",
  profiles: [{ id: "p-o", name: "Office", device: "OFFICE-PC" }, { id: "p-h", name: "Home", device: "HOME-PC" }],
  pages: [{ name: "Work", profile: "p-o" }, { name: "Media", profile: "p-h" }, { name: "Code", profile: "p-o" }, { name: "Stray", profile: "p-x" }, { name: "Plain" }],
  theme: { skin: "glyx" },
};

test("a page's profile: its own, else the first; another computer's name goes before its profile's", () => {
  assert.deepEqual(P.profilesOf({ pages: [] }), [{ id: "", name: "Main" }]);
  assert.equal(P.profileOf({ pages: [{ name: "A" }] }, 0), "");
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => P.profileOf(LAYOUT, i)), ["p-o", "p-h", "p-o", "p-o", "p-o"]);
  assert.deepEqual(P.pagesIn(LAYOUT, "p-o"), [0, 2, 3, 4]);
  assert.equal(P.profileName(LAYOUT.profiles[0], "HOME-PC"), "OFFICE-PC · Office");
  assert.equal(P.profileName(LAYOUT.profiles[1], "home-pc"), "Home");
  assert.equal(P.profileName({ name: "Shared" }, "HOME-PC"), "Shared");
});

test("a profile opens at its page last open, else its first", () => {
  assert.equal(P.pageToOpen(LAYOUT, "p-o"), 0);
  P.rememberPage(LAYOUT, 2);
  assert.equal(P.pageToOpen(LAYOUT, "p-o"), 2);
  assert.equal(P.pageToOpen(LAYOUT, "p-h"), 1);
  assert.equal(P.pageToOpen(LAYOUT, "p-none"), -1);
  assert.match(P.newProfileId(), /^p-[a-z0-9]{5}$/);
  const first = P.writeMain({ pages: [{ name: "A" }, { name: "B" }] }, "HOME-PC");
  assert.deepEqual([first.main.name, first.main.device], ["Main", "HOME-PC"]);
  assert.deepEqual(first.ops.map((o) => [o.path, o.value]), [["/pages/0/profile", first.main.id], ["/pages/1/profile", first.main.id]]);
  assert.equal(P.writeMain({ profiles: [{ id: "a", name: "A" }] }, "X"), null);
});

test("the tabs are the pages of the profile shown, and the button names it", () => {
  dash.layout = LAYOUT;
  dash.pageIndex = 1;
  renderTabs();
  const names = () => tabsEl.querySelectorAll("button.tab").filter((b) => !b.classList.contains("tab-add")).map((b) => b.textContent);
  assert.deepEqual(names(), ["Media"]);
  assert.equal(btn.hidden, false);
  assert.equal(btn.querySelector(".prof-name").textContent, "Home");
  dash.pageIndex = 3;
  renderTabs();
  assert.deepEqual(names(), ["Work", "Code", "Stray", "Plain"]);
  assert.equal(btn.querySelector(".prof-name").textContent, "OFFICE-PC · Office");
  // A click on a tab opens its page by its place in the layout.
  tabsEl.querySelectorAll("button.tab")[1].click();
  assert.deepEqual(shown.splice(0), [2]);
});

test("a moment opens its profile: its page by name, else the page last open there", () => {
  P.rememberPage(LAYOUT, 0);
  assert.equal(momentPage({ profile: "p-o" }, LAYOUT), 0);
  assert.equal(momentPage({ profile: "p-o", page: "Code" }, LAYOUT), 2);
  // A page of another profile is not this profile's.
  assert.equal(momentPage({ profile: "p-o", page: "Media" }, LAYOUT), 0);
  // No profile, or one not there: the page by name anywhere.
  assert.equal(momentPage({ page: "Media" }, LAYOUT), 1);
  assert.equal(momentPage({ profile: "p-gone", page: "Code" }, LAYOUT), 2);
  assert.equal(momentPage({ name: "Look only" }, LAYOUT), -1);
  const step = momentStep({ moments: [{ name: "Night", at: "00:00", profile: "p-h" }], pages: LAYOUT.pages, profiles: LAYOUT.profiles, shown: 0, busy: false });
  assert.equal(step.page, 1);
});

test("the first new profile writes Main for the pages there, then the new one with an empty page, made on this computer", async () => {
  file.config = { pages: [{ name: "Home" }, { name: "Work" }] };
  dash.layout = { computer: "HOME-PC", pages: [{ name: "Home" }, { name: "Work" }], theme: {} };
  dash.pageIndex = 0;
  applied.length = 0;
  await menu.addProfile(ENV, renderTabs);
  assert.equal(applied.length, 1);
  const ops = applied[0];
  const profiles = ops.find((o) => o.path === "/profiles").value;
  assert.deepEqual(profiles.map((p) => [p.name, p.device]), [["Main", "HOME-PC"], ["Profile 2", "HOME-PC"]]);
  const [main, made] = profiles.map((p) => p.id);
  assert.deepEqual(ops.filter((o) => o.path.startsWith("/pages/")).map((o) => [o.op, o.path, o.value]), [
    ["set", "/pages/0/profile", main], ["set", "/pages/1/profile", main], ["insert", "/pages/-", { name: "Page 3", profile: made, widgets: [] }],
  ]);
  // Once the layout has the page, it opens, and the button becomes a box for the new name.
  dash.layout = { computer: "HOME-PC", profiles, pages: [{ name: "Home", profile: main }, { name: "Work", profile: main }, { name: "Page 3", profile: made }], theme: {} };
  dash.afterLoad.splice(0).forEach((f) => f());
  assert.deepEqual(shown.splice(0), [2]);
  assert.equal(dash.renamingProfile, true);
  const input = document.querySelector(".prof-input");
  file.config = JSON.parse(JSON.stringify({ profiles, pages: dash.layout.pages }));
  input.value = "Home office";
  input.onkeydown({ key: "Enter" });
  await settle();
  assert.equal(dash.renamingProfile, false);
  assert.deepEqual(applied[1], [{ op: "set", path: "/profiles/1/name", value: "Home office" }]);
});

test("Main renamed before any profile is written: written with the name typed, every page in it", async () => {
  file.config = { pages: [{ name: "A" }] };
  dash.layout = { computer: "HOME-PC", pages: [{ name: "A" }], theme: {} };
  dash.pageIndex = 0;
  renderTabs();
  applied.length = 0;
  menu.renameProfile(btn, "", ENV, renderTabs);
  const input = document.querySelector(".prof-input");
  input.value = "Desk";
  input.onblur();
  await settle();
  const [set, page] = applied[0];
  assert.deepEqual([set.path, set.value[0].name, set.value[0].device], ["/profiles", "Desk", "HOME-PC"]);
  assert.deepEqual([page.path, page.value], ["/pages/0/profile", set.value[0].id]);
});

test("a deleted profile's pages move to another, and its moments no longer name it", async () => {
  file.config = JSON.parse(JSON.stringify({ ...LAYOUT, moments: [{ name: "Work", at: "09:00", profile: "p-o" }, { name: "Night", at: "21:00", profile: "p-h" }] }));
  dash.layout = LAYOUT;
  applied.length = 0;
  const done = menu.deleteProfile("p-o", ENV);
  await settle();
  const yes = document.querySelectorAll(".d-actions button").find((b) => b.textContent === "Delete");
  assert.ok(yes, "it asks first");
  assert.match(document.querySelector(".m-text").textContent, /Its 4 pages move to Home; no widget is lost\./);
  yes.click();
  await done;
  assert.deepEqual(applied[0], [
    { op: "remove", path: "/profiles/0" },
    { op: "set", path: "/pages/0/profile", value: "p-h" }, { op: "set", path: "/pages/2/profile", value: "p-h" },
    { op: "set", path: "/pages/3/profile", value: "p-h" }, { op: "set", path: "/pages/4/profile", value: "p-h" },
    { op: "remove", path: "/moments/0/profile" },
  ]);
});
