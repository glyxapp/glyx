// node --test test/shell/sync-settings.test.mjs
// Settings › Sync (sync-settings.js, sync-setup.js, docs/sync.md §10). Off: the three ways it can
// work side by side, then a short form with one button, Glyx's server and a new group chosen, so
// starting is one click. The choices stay on show; what is typed stays while they change. On: the
// state, what waits, the way it works, the computers, and rows that open the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
document.body.append(el("div", { id: "win" }));
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
const { syncPage } = await import("../../src/sync-settings.js");

const tick = () => new Promise((r) => setImmediate(r));
// Settings' own group() and item(), as app-settings.js builds them.
const group = (title, note, ...rows) => el("div", { class: "as-group" }, el("h4", {}, title), note ? el("p", { class: "as-hint" }, note) : "", el("div", { class: "as-card" }, ...rows));
const item = (label, note, control = "") => el("div", { class: "as-row" }, el("div", { class: "as-text" }, el("div", { class: "as-label" }, label), note ? el("div", { class: "as-desc" }, note) : ""),
  el("div", { class: "as-ctl" }, control));

async function page(fresh = true) {
  if (fresh) kept.clear();
  const calls = [];
  const env = {
    invoke: async (cmd, args) => (calls.push([cmd, args]), cmd === "sync_status" ? { state: "off", host: "OFFICE-PC" } : null),
    notify: (m) => calls.push(["notify", m]),
  };
  const [root] = syncPage({ env, group, item });
  document.body.append(root);
  await tick();
  return { root, calls };
}
const labels = (root) => root.querySelectorAll(".as-label, .as-group h4").map((n) => n.textContent);
const input = (root, label) => root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === label);
const buttons = (root) => root.querySelectorAll("button").map((b) => b.textContent);

const click = (root, sel) => root.querySelector(sel).click();
const press = (root, text) => root.querySelectorAll("button").find((b) => b.textContent === text).click();

test("off: the three ways side by side, the same facts of each; a new group on Glyx's server is chosen, with no field", async () => {
  const { root } = await page();
  assert.equal(root.querySelector(".sp-panel-title").textContent, "Off");
  const ways = root.querySelectorAll("[data-way]");
  assert.deepEqual(ways.map((w) => w.getAttribute("data-way")), ["glyx", "server", "folder"]);
  assert.ok(ways.every((w) => w.querySelectorAll("small").map((x) => x.textContent).join() === "Kept in,Account,Speed,Adding a computer"));
  assert.deepEqual(ways.map((w) => w.getAttribute("aria-checked")), ["true", "false", "false"]);
  assert.deepEqual(root.querySelectorAll("[data-step]").map((x) => [x.getAttribute("data-step"), x.getAttribute("aria-checked")]), [["start", "true"], ["join", "false"]]);
  assert.equal(root.querySelectorAll("input").length, 0);
  click(root, '[data-way="folder"]');
  assert.equal(document.activeElement.getAttribute("data-way"), "folder", "the focus stays on the choice");
});

test("starting is one click: Glyx's server, no account, no address and no name to type", async () => {
  const { root, calls } = await page();
  click(root, '[data-step="start"]');
  assert.equal(root.querySelector('[data-way="glyx"]').getAttribute("aria-checked"), "true");
  assert.equal(root.querySelector('[data-using="none"]').getAttribute("aria-checked"), "true");
  assert.equal(root.querySelectorAll("input").length, 0, "nothing to type");
  assert.ok(!labels(root).includes("This computer's name"), "the computer's own name, renamed later under Computers");
  press(root, "Start syncing");
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_start")[1], { server: "https://sync.glyx.org", name: "OFFICE-PC", login: null, password: null, signup: false });
  assert.equal(kept.get("glyx-sync-server"), "https://sync.glyx.org");
});

test("the form: only what the choices lead to, one button; typed text stays across them", async () => {
  const { root } = await page();
  click(root, '[data-step="join"]');
  assert.ok(labels(root).includes("Code") && !labels(root).includes("Server") && !labels(root).includes("Login"), labels(root));
  assert.ok(buttons(root).includes("Join") && !buttons(root).includes("Start syncing"), buttons(root));
  input(root, "Invite code or recovery key").value = "K7QF";

  click(root, '[data-way="server"]');
  assert.ok(["Server", "Join with", "Code"].every((l) => labels(root).includes(l)), labels(root));
  assert.equal(input(root, "Invite code or recovery key").value, "K7QF", "what was typed stays");
  press(root, "With my account");
  assert.ok(["Login", "Password"].every((l) => labels(root).includes(l)) && !labels(root).includes("Code") && buttons(root).includes("Sign in"), labels(root));

  click(root, '[data-way="folder"]');
  assert.ok(["Kept in", "Folder", "Code"].every((l) => labels(root).includes(l)), labels(root));
  assert.ok(!labels(root).includes("Login") && !labels(root).includes("Server") && buttons(root).includes("Choose…"), labels(root));

  click(root, '[data-step="start"]');
  assert.ok(!labels(root).includes("Code") && buttons(root).includes("Start syncing"), labels(root));
  click(root, '[data-way="glyx"]');
  press(root, "With an account");
  assert.ok(["Account", "Login", "Password", "This is a new account"].every((l) => labels(root).includes(l)), labels(root));
  assert.ok(!labels(root).includes("Server"), "Glyx's server needs no address");
});

test("joining with a code still tells an invite from a recovery key, on the server typed", async () => {
  const { root, calls } = await page();
  click(root, '[data-step="join"]');
  click(root, '[data-way="server"]');
  input(root, "Server address").value = "https://sync.example.com";
  const code = input(root, "Invite code or recovery key");
  code.value = "k7qf-m9xw-3ht8-x";
  press(root, "Join");
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_join")[1], { server: "https://sync.example.com", name: "OFFICE-PC", how: "invite", code: "k7qf-m9xw-3ht8-x" });
  // In the group: the code is in no field any more (Leave… showed the form again with a recovery key in it).
  assert.equal(code.value, "");
  click(root, '[data-step="join"]');
  click(root, '[data-way="server"]');
  assert.equal(input(root, "Invite code or recovery key").value, "");
  assert.equal(kept.get("glyx-sync-server"), "https://sync.example.com", "the address is kept for next time");
});

test("another server used last time is the choice next time, its address filled in", async () => {
  kept.set("glyx-sync-server", "https://sync.example.com");
  const { root } = await page(false);
  click(root, '[data-step="join"]');
  assert.equal(root.querySelector('[data-way="server"]').getAttribute("aria-checked"), "true");
  assert.equal(input(root, "Server address").value, "https://sync.example.com");
});

test("starting with an account sends the login, the password and whether it is new", async () => {
  const { root, calls } = await page();
  click(root, '[data-step="start"]');
  click(root, '[data-way="server"]');
  press(root, "With an account");
  input(root, "Server address").value = "https://sync.example.com";
  input(root, "Login").value = " me@example.com ";
  input(root, "Password").value = "secret-pass";
  input(root, "This is a new account").checked = true;
  press(root, "Start syncing");
  await tick();
  const [, args] = calls.find(([c]) => c === "sync_start");
  assert.deepEqual(args, { server: "https://sync.example.com", name: "OFFICE-PC", login: "me@example.com", password: "secret-pass", signup: true, second: null });
});

test("another server: the guide to running one's own when starting, not when joining", async () => {
  const { root, calls } = await page();
  click(root, '[data-step="start"]');
  click(root, '[data-way="server"]');
  press(root, "How to run your own");
  await tick();
  assert.ok(calls.some(([c, a]) => c === "sync_guide_open" && a === undefined), "the host opens the guide: the page names no address");
  click(root, '[data-step="join"]');
  assert.ok(!buttons(root).includes("How to run your own"), "joining uses the server the group is on already");
});

/** The page while this computer syncs, on a server with an account; `status` added to its state. */
async function onPage(status = {}, more = {}) {
  const calls = [];
  const R = {
    sync_status: { state: "ok", host: "OFFICE-PC", member: { server: "https://sync.glyx.org", login: "me" }, last: Date.now(), dashboard: true, ...status },
    sync_devices: { me: "a", devices: [{ id: "a", name: "OFFICE-PC", via: "first", joined: 1 }, { id: "b", name: "LAPTOP", via: "invite", joined: 2 }], invites: [] },
    sync_plugins: [{ plugin: "glyx.todo", synced: true, shared: ["lists"] }],
    sync_log: { entries: [{ t: 1, what: "sent", plugin: "glyx.todo", key: "lists" }], file: "" },
    sync_held: [], sync_lost: [], sync_copies: [], sync_keys: {},
    ...more,
  };
  const env = { invoke: async (cmd, args) => (calls.push([cmd, args]), R[cmd] ?? null), notify: () => {} };
  const [root] = syncPage({ env, group, item });
  document.body.append(root);
  for (let i = 0; i < 4; i++) await tick();
  return { root, calls };
}

const heads = (root) => root.querySelectorAll(".as-group h4").map((n) => n.textContent);

test("on: the state, the way it works, the computers, the data and the rest, each on its page", async () => {
  const { root } = await onPage();
  assert.deepEqual(heads(root), ["The way it works", "Computers", "Data", "More"]);
  const panel = root.querySelector(".sp-panel");
  assert.equal(panel.querySelector(".sp-panel-title").textContent, "Up to date");
  assert.deepEqual(panel.querySelectorAll("button").map((b) => b.textContent), ["Sync now", "Pause"]);
  assert.ok(labels(root).includes("Glyx's server"));
  root.querySelector('[data-view="activity"]').click();
  for (let i = 0; i < 4; i++) await tick();
  assert.ok(buttons(root).includes("Check"), "Compare is in Activity");
  assert.equal(root.querySelector(".sync-log-w").textContent, "Sent glyx.todo “lists”");
  root.querySelector(".sp-back").click();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(document.activeElement.getAttribute("data-view"), "activity", "back at the row it was opened from");
});

test("on: through a folder there is a group's code, and no account", async () => {
  const { root } = await onPage({ member: { folder: "D:\\Sync" } });
  assert.ok(labels(root).includes("Your folder") && labels(root).includes("Group's code") && !labels(root).includes("Account"), labels(root));
});

const SPACES = { spaces: [], plugins: {}, collections: {} };
const openData = async (root) => {
  root.querySelector('[data-view="data"]').click();
  for (let i = 0; i < 8; i++) await tick();
};
const box = (root, key, pc) => root.querySelectorAll("input").find((i) => i.getAttribute("data-key") === key && i.getAttribute("data-pc") === pc);
const flip = (b) => ((b.checked = !b.checked), b.onchange());

test("on: what is unticked for a computer waits for Apply, then goes to the host at once", async () => {
  const { root, calls } = await onPage({}, { sync_spaces: SPACES, sync_outside: [], sync_collections: [] });
  assert.match(root.querySelector('[data-view="data"]').textContent, /Everything syncs, on every computer\./);
  await openData(root);
  assert.ok(box(root, "glyx.todo", "b").disabled, "everything syncs: nothing to tick");
  root.querySelector('[data-mode="custom"]').click();
  assert.ok(box(root, "glyx.todo", "me").disabled && !box(root, "glyx.todo", "b").disabled);
  flip(box(root, "glyx.todo", "b"));
  assert.equal(document.activeElement, box(root, "glyx.todo", "b"), "the focus stays on the box");
  assert.match(root.querySelector(".sync-save").textContent, /glyx\.todo is on this computer only\. LAPTOP no longer gets glyx\.todo, and asks whether to keep or delete/);
  assert.ok(!calls.some(([c]) => c === "sync_spread"), "nothing done yet");
  press(root, "Apply");
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_spread")[1], { items: [{ plugin: "glyx.todo", collection: null, devices: [] }] });
  assert.equal(root.querySelector(".sync-save"), null);
});

test("off: what is unticked before sync starts goes with the start, and never leaves", async () => {
  const calls = [];
  const R = { sync_status: { state: "off", host: "OFFICE-PC" }, sync_plugins: [{ plugin: "glyx.todo", synced: true, shared: ["lists"] }], sync_collections: [] };
  const env = { invoke: async (cmd, args) => (calls.push([cmd, args]), R[cmd] ?? null), notify: () => {} };
  const [root] = syncPage({ env, group, item, ticks: {} });
  document.body.append(root);
  await tick();
  await openData(root);
  root.querySelector('[data-mode="custom"]').click();
  flip(box(root, "glyx.todo", "@later"));
  assert.equal(root.querySelector(".sync-save"), null, "nothing to apply: it is taken at the start");
  root.querySelector(".sp-back").click();
  await tick();
  assert.match(root.textContent, /Everything but 1 thing, which stays on this computer/);
  press(root, "Start syncing");
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_start")[1].here, [["glyx.todo", null]]);
});

test("on: another computer's Rename, Replace and Remove are one menu; this one's Rename stays a button", async () => {
  const { root } = await onPage();
  const rows = root.querySelectorAll(".as-row").filter((r) => ["OFFICE-PC (this computer)", "LAPTOP"].includes(r.querySelector(".as-label")?.textContent));
  assert.deepEqual(rows[0].querySelectorAll("button").map((b) => b.textContent), ["Rename"]);
  const dots = rows[1].querySelector(".sync-more-btn");
  assert.equal(rows[1].querySelectorAll("button").length, 1);
  dots.click();
  const menu = document.querySelector(".act-menu");
  assert.deepEqual(menu.querySelectorAll(".am-item").map((b) => b.textContent), ["Rename…", "This computer replaces it…", "Remove…"]);
  menu.remove();
});

test("on: what waits for the user is over the rest: a change to the dashboard, data that no longer comes here", async () => {
  const { root, calls } = await onPage({ boardHeld: "LAPTOP" }, { sync_outside: [{ id: "s", name: "x", keys: 2, plugins: ["glyx.todo"], kept: false }] });
  const waits = root.querySelectorAll(".as-group")[0];
  assert.equal(waits.querySelector("h4").textContent, "Waiting for you");
  assert.deepEqual(waits.querySelectorAll(".as-label").map((n) => n.textContent), ["A change to the dashboard waits", "glyx.todo"]);
  assert.ok(buttons(waits).includes("Apply"));
  press(waits, "Keep here");
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_outside_set")[1], { id: "s", keep: true });
});
