// node --test test/shell/sync-settings.test.mjs
// Settings › Sync (sync-settings.js, docs/sync.md §10). Off: one choice, whether this computer
// starts the group or joins one, then a short form with one button, where the computers meet
// picked in it (Glyx's server unless another is), so starting is one click. The choice stays on
// show; what is typed stays while it changes. On: the state and the computers, the rest folded
// under More.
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

test("off: start or join comes first, each with what it is, and no field yet", async () => {
  const { root } = await page();
  const steps = root.querySelectorAll("[data-step]");
  assert.deepEqual(steps.map((s) => s.getAttribute("data-step")), ["start", "join"]);
  assert.ok(steps.every((s) => s.querySelector(".sync-choice-desc").textContent.length > 20), "each says what it is");
  assert.ok(steps.every((s) => s.getAttribute("aria-checked") === "false"), "none chosen yet");
  assert.equal(root.querySelectorAll("[data-way]").length, 0, "where is asked in the form");
  assert.equal(root.querySelectorAll("input").length, 0, "no field before it is chosen");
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
  assert.deepEqual(root.querySelectorAll("[data-way]").map((w) => w.getAttribute("data-way")), ["glyx", "server", "folder"]);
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

test("on: the state and the computers; the rest folded under More", async () => {
  const { root } = await onPage();
  const more = root.querySelector("details.sync-more");
  assert.ok(more && !more.open, "More is folded");
  const top = root.querySelectorAll(".as-group").filter((g) => !more.contains(g)).map((g) => g.querySelector("h4").textContent);
  assert.deepEqual(top, ["Sync", "Computers"]);
  const folded = more.querySelectorAll(".as-group h4").map((n) => n.textContent);
  assert.deepEqual(folded, ["Where each widget's data goes", "Account", "Activity", "Leave"]);
  const head = root.querySelector(".as-group");
  assert.deepEqual(head.querySelectorAll("button").map((b) => b.textContent), ["Sync now", "Pause"]);
  assert.ok(more.querySelectorAll("button").some((b) => b.textContent === "Check"), "Compare is in Activity");
});

test("on: where a widget's data goes is a space; one turned off before is moved, then synced again", async () => {
  const spaces = { spaces: [{ id: "w", name: "Work", held: true, members: [{ id: "a" }, { id: "b" }] }], plugins: {}, collections: {} };
  const { root, calls } = await onPage({}, { sync_spaces: spaces, sync_outside: [], sync_collections: [], sync_space_new: "s1",
    sync_plugins: [{ plugin: "glyx.todo", synced: false, shared: ["lists"] }] });
  const row = root.querySelectorAll(".as-row").find((r) => r.querySelector(".as-label")?.textContent === "glyx.todo");
  // No switch: a space to pick, and the switch this computer left off said, with the way back.
  assert.equal(row.querySelectorAll('input[type="checkbox"]').length, 0);
  assert.match(row.querySelector(".as-desc").textContent, /Turned off on this computer before/);
  assert.ok(row.querySelectorAll("button").some((b) => b.textContent === "Sync it here again"));
  const sel = row.querySelector("select");
  assert.deepEqual(sel.querySelectorAll("option").map((o) => o.textContent), ["Every computer", "Work", "Only this computer"]);
  // Only this computer: asked first, LAPTOP named; a space of it alone made, the data moved, then turned on.
  sel.value = "@here";
  sel.onchange();
  for (let i = 0; i < 3; i++) await tick();
  const dialog = document.querySelectorAll(".modal").at(-1);
  assert.match(dialog.textContent, /"Only this computer"[\s\S]*LAPTOP is not in it/);
  dialog.querySelectorAll("button").find((b) => b.textContent === "Move").click();
  for (let i = 0; i < 6; i++) await tick();
  const made = calls.filter(([c]) => ["sync_space_new", "sync_assign", "sync_plugin"].includes(c));
  assert.deepEqual(made, [
    ["sync_space_new", { name: "Only OFFICE-PC", devices: [] }],
    ["sync_assign", { plugin: "glyx.todo", collection: null, space: "s1" }],
    ["sync_plugin", { plugin: "glyx.todo", synced: true }],
  ]);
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

test("on: a change to the dashboard that waits for the user stays in sight, out of More", async () => {
  const { root } = await onPage({ boardHeld: "LAPTOP" });
  const more = root.querySelector("details.sync-more");
  const row = root.querySelectorAll(".as-row").find((r) => r.querySelector(".as-label")?.textContent === "A change to the dashboard waits");
  assert.ok(row && !more.contains(row));
  assert.ok(row.querySelectorAll("button").some((b) => b.textContent === "Apply"));
});
