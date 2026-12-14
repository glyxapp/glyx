// node --test test/shell/access-settings.test.mjs
// Settings › Permissions (access-settings.js, docs/lan-drop.md §6.3 to §6.5): one plugin at a
// time, a switch for each permission the user may take back (access_cmd.rs), the others listed as
// going with the plugin, and its own activity. A switch asks the host at once.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
const { accessPage, permPage, permissionSections, fixedPermissions } = await import("../../src/access-settings.js");

const tick = () => new Promise((r) => setImmediate(r));
const group = (title, note, ...rows) => el("div", { class: "as-group" }, el("h4", {}, title ?? ""), note ? el("p", { class: "as-hint" }, note) : "", el("div", { class: "as-card" }, ...rows));
const item = (label, note, control = "") => el("div", { class: "as-row" }, el("div", { class: "as-text" }, el("div", { class: "as-label" }, label), note ? el("div", { class: "as-desc" }, note) : ""),
  el("div", { class: "as-ctl" }, control));

const s = {
  plugins: {
    "acme.box": { name: "Box", permissions: { media: true, clipboard: true, storage: true, net: ["api.box.com"], commands: ["glyx.todo/add"] } },
    "glyx.todo": { name: "To-do", contributes: { commands: [{ id: "add", label: "Add a task" }] } },
    "glyx.drop": { name: "Send on LAN", permissions: { lan: ["peers", "files"] } },
  },
};
const ACCESS = [
  { id: "acme.box", name: "Box", perms: { clipboard: { asks: ["*"], granted: [] }, media: { asks: ["*"], granted: ["*"] }, commands: { asks: ["glyx.todo/add"], granted: ["glyx.todo/add"] } } },
  { id: "glyx.drop", name: "Send on LAN", perms: { lan: { asks: ["peers", "files"], granted: ["peers", "files"] } } },
  { id: "glyx.todo", name: "To-do", perms: {} },
];
const LOG = [{ id: 1, plugin: "acme.box", perm: "clipboard", action: "write", ok: false, reason: "turned off in Settings", first: 1796800000000, last: 1796800000000, count: 1 }];

async function page(pick = { id: "acme.box" }) {
  const calls = [];
  const env = {
    invoke: async (cmd, args) => (calls.push([cmd, args]), cmd === "access_log" ? LOG : cmd === "access_plugins" ? ACCESS : true),
    notify: (m) => calls.push(["notify", m]),
  };
  const rows = accessPage({ s, env, group, item, pick });
  assert.ok(Array.isArray(rows), "a list, as Settings spreads it");
  document.body.replaceChildren(...rows);
  await tick();
  await tick();
  return { root: document.body, calls, pick };
}
const switchOf = (root, near) => root.querySelectorAll(".as-row").find((r) => r.textContent.includes(near)).querySelector("input");

test("its switches, what goes with it, and its activity", async () => {
  const { root } = await page();
  const t = root.textContent;
  for (const want of ["Put text on the clipboard", "See what is playing in any app", "To-do › Add a task", "Comes with the plugin", "Keep its own data on this PC", "Connect to: api.box.com", "put text on the clipboard", "Refused"]) assert.ok(t.includes(want), want);
  assert.equal(switchOf(root, "Put text on the clipboard").checked, false, "turned off");
  assert.equal(switchOf(root, "See what is playing").checked, true);
  assert.ok(!t.includes("Count the keys"), "only what it asks for");
});

test("a switch asks the host for that plugin, permission and scope", async () => {
  const { root, calls } = await page();
  const box = switchOf(root, "Put text on the clipboard");
  box.checked = true;
  box.onchange();
  const cmd = switchOf(root, "To-do › Add a task");
  cmd.checked = false;
  cmd.onchange();
  await tick();
  assert.deepEqual(calls.filter(([c]) => c === "access_set_scope").map(([, a]) => a), [
    { plugin: "acme.box", perm: "clipboard", scope: "*", on: true },
    { plugin: "acme.box", perm: "commands", scope: "glyx.todo/add", on: false },
  ]);
});

test("another plugin: its own log, a plugin unknown to the picker falls back to the first", async () => {
  const { calls } = await page({ id: "glyx.drop" });
  assert.deepEqual(calls.find(([c]) => c === "access_log")[1], { plugin: "glyx.drop", perm: null, limit: 100 });
  const gone = await page({ id: "acme.gone" });
  assert.equal(gone.pick.id, "acme.box", "Box comes first by name");
});

test("what goes with a plugin, in words", () => {
  assert.deepEqual(fixedPermissions({ net: ["$config.url"], notify: true, lan: ["peers"], keys: true }), ["Connect to: the address you enter", "Show notifications"]);
  assert.deepEqual(fixedPermissions({}), []);
});

test("a page per kind: every plugin asking for it, one switch each, and that kind's activity", async () => {
  const calls = [];
  const opened = [];
  const env = {
    invoke: async (cmd, args) => (calls.push([cmd, args]), cmd === "access_log" ? LOG : cmd === "access_plugins" ? ACCESS : true),
    notify: () => {},
  };
  document.body.replaceChildren(...permPage({ s, env, group, item, open: (p) => opened.push(p) }, "clipboard"));
  await tick();
  await tick();
  const root = document.body;
  assert.deepEqual(calls.find(([c]) => c === "access_log")[1], { plugin: null, perm: "clipboard", limit: 100 });
  const box = switchOf(root, "Box");
  assert.equal(box.checked, false);
  assert.ok(!root.textContent.includes("Send on LAN"), "only the plugins that ask for it");
  assert.ok(root.textContent.includes("acme.box"), "the log says which plugin");
  box.checked = true;
  box.onchange();
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "access_set_scope")[1], { plugin: "acme.box", perm: "clipboard", scope: "*", on: true });
  // Commands: a heading per plugin, its way to all its permissions, one switch per command.
  document.body.replaceChildren(...permPage({ s, env, group, item, open: (p) => opened.push(p) }, "commands"));
  await tick();
  await tick();
  assert.ok(document.body.textContent.includes("To-do › Add a task"));
  document.body.querySelectorAll("button").find((b) => b.textContent === "All its permissions…").click();
  assert.deepEqual(opened, ["acme.box"]);
});

test("Settings' Permissions group: Local network, a page per kind, then By plugin", () => {
  const pick = { id: null };
  const went = [];
  const list = permissionSections({ s, env: {}, group, item, pick, go: (id) => went.push(id) });
  assert.deepEqual(list.map(([id]) => id), ["lan", "keys", "media", "clipboard", "commands", "access"]);
  assert.ok(list.every(([, , , cap]) => cap === "Permissions"));
});
