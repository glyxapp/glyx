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
const { accessPage, permPage, permissionsPage, PERMISSION_TABS, fixedPermissions } = await import("../../src/access-settings.js");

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
  for (let i = 0; i < 4; i++) await tick();
  return { root: document.body, calls, pick };
}
const switchOf = (root, near) => root.querySelectorAll(".as-row").find((r) => r.textContent.includes(near)).querySelector("input");
const rowOf = (root, name) => root.querySelectorAll("tbody tr").find((r) => r.textContent.includes(name));
const cells = (tr) => tr.querySelectorAll("td").map((td) => td.querySelector("input") ? (td.querySelector("input").checked ? "on" : "off") : td.textContent);

test("the overview: a plugin a row, a kind a column, a switch where it is one permission", async () => {
  const { root } = await page();
  const head = root.querySelectorAll("th").map((th) => th.textContent);
  assert.deepEqual(head, ["Plugin", "Devices on the network", "Send and receive on LAN", "Keyboard", "What is playing", "Clipboard", "Commands", "Built in"]);
  // Box: no net.lan, lan or keys; media on, clipboard off, one command of one on, two that come with it.
  assert.deepEqual(cells(rowOf(root, "Box")).slice(1), ["—", "—", "—", "on", "off", "on", "2"]);
  assert.deepEqual(cells(rowOf(root, "Send on LAN")).slice(1), ["—", "on", "—", "—", "—", "—", "—"]);
  assert.ok(!rowOf(root, "To-do"), "a plugin with nothing to show is not a row");
  // Under it, the plugin picked: its command one by one, what comes with it, its log.
  const t = root.textContent;
  for (const want of ["To-do › Add a task", "Built in", "Keep its own data on this PC", "Connect to: api.box.com", "put text on the clipboard", "Refused"]) assert.ok(t.includes(want), want);
});

test("a switch in the table asks the host; one of several parts turns them all; a name picks the plugin", async () => {
  const { root, calls, pick } = await page();
  const box = rowOf(root, "Box").querySelectorAll("input")[1];
  box.checked = true;
  box.onchange();
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "access_set_scope")[1], { plugin: "acme.box", perm: "clipboard", scope: "*", on: true });
  const lan = rowOf(root, "Send on LAN").querySelector("input");
  lan.checked = false;
  await lan.onchange();
  assert.deepEqual(calls.filter(([c, a]) => c === "access_set_scope" && a.plugin === "glyx.drop").map(([, a]) => [a.scope, a.on]), [["peers", false], ["files", false]]);
  rowOf(root, "Send on LAN").querySelector(".pt-name").onclick();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(pick.id, "glyx.drop");
  assert.deepEqual(calls.filter(([c]) => c === "access_log").at(-1)[1], { plugin: "glyx.drop", perm: null, limit: 100 });
  assert.ok(rowOf(root, "Send on LAN").getAttribute("class").includes("sel"));
});

test("a plugin unknown to the table falls back to the first", async () => {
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

test("Settings › Permissions is one page: a tab for the overview, Local network, then one per kind", async () => {
  assert.deepEqual(PERMISSION_TABS.map(([id]) => id), ["overview", "lan", "keys", "media", "clipboard", "commands"]);
  const env = { invoke: async (cmd) => (cmd === "access_log" ? [] : cmd === "access_plugins" ? ACCESS : true), notify: () => {} };
  const went = [];
  const tab = { id: "clipboard" };
  const ctx = { s, env, group, item, pick: { id: null }, tab, go: (id) => went.push([id, tab.id]) };
  document.body.replaceChildren(...permissionsPage(ctx));
  for (let i = 0; i < 4; i++) await tick();
  const tabs = document.body.querySelectorAll(".as-tabs [role=radio]");
  assert.deepEqual(tabs.map((b) => b.textContent), ["Overview", "Local network", "Keyboard", "What is playing", "Clipboard", "Commands"]);
  assert.deepEqual(tabs.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.tab), ["clipboard"]);
  assert.ok(document.body.textContent.includes("Box") && !document.body.querySelector("table"), "the tab open is Clipboard's, not the table");
  // A tab opens the page at that tab.
  tabs.find((b) => b.dataset.tab === "keys").click();
  assert.deepEqual(went.pop(), ["access", "keys"]);
  // The overview: a column's name opens its tab; net.lan's is Local network's.
  tab.id = "overview";
  document.body.replaceChildren(...permissionsPage(ctx));
  for (let i = 0; i < 4; i++) await tick();
  const col = (name) => document.body.querySelectorAll("th .pt-col").find((b) => b.textContent === name);
  col("Clipboard").click();
  assert.deepEqual(went.pop(), ["access", "clipboard"]);
  col("Devices on the network").click();
  assert.deepEqual(went.pop(), ["access", "lan"]);
  // A plugin's own permissions are the overview's, under its table.
  tab.id = "commands";
  document.body.replaceChildren(...permissionsPage(ctx));
  for (let i = 0; i < 4; i++) await tick();
  document.body.querySelectorAll("button").find((b) => b.textContent === "All its permissions…").click();
  assert.deepEqual(went.pop(), ["access", "overview"]);
  assert.equal(ctx.pick.id, "acme.box");
});

test("Allowed devices: every device, or only those ticked, by the host's ids", async () => {
  const calls = [];
  let devices = "paired";
  const access = () => ACCESS.map((p) => (p.id === "glyx.drop" ? { ...p, perms: { lan: { ...p.perms.lan, devices } } } : p));
  const env = {
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "access_set_devices") devices = args.devices;
      return cmd === "access_log" ? [] : cmd === "access_plugins" ? access()
        : cmd === "lan_settings" ? { devices: { paired: [{ id: "fpA", name: "LAPTOP-HOA" }], found: [{ id: "fpP", name: "Pixel 8" }], blocked: [], history: [] } } : true;
    },
    notify: () => {},
  };
  const draw = async () => {
    document.body.replaceChildren(...accessPage({ s, env, group, item, pick: { id: "glyx.drop" } }));
    for (let i = 0; i < 6; i++) await tick();
  };
  await draw();
  const pick = document.body.querySelectorAll("select").find((x) => x.getAttribute("aria-label") === "Allowed devices");
  assert.equal(pick.value, "paired");
  assert.ok(!document.body.textContent.includes("Pixel 8"), "no list while every device may");
  pick.value = "only";
  await pick.onchange();
  assert.deepEqual(calls.find(([c]) => c === "access_set_devices")[1], { plugin: "glyx.drop", devices: ["fpA"] }, "the paired ones ticked to start");
  await draw();
  const t = document.body.textContent;
  for (const want of ["LAPTOP-HOA", "Paired", "Pixel 8", "On the network now"]) assert.ok(t.includes(want), want);
  const phone = switchOf(document.body, "Pixel 8");
  assert.equal(phone.checked, false);
  phone.checked = true;
  await phone.onchange();
  assert.deepEqual(calls.filter(([c]) => c === "access_set_devices").at(-1)[1], { plugin: "glyx.drop", devices: ["fpA", "fpP"] });
});
