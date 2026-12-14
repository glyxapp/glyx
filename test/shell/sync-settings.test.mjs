// node --test test/shell/sync-settings.test.mjs
// Settings › Sync while sync is off (sync-settings.js, docs/sync.md §10): two choices, where the
// computers meet (a sync server, or a folder) and whether this one starts the group or joins one,
// then only the form they lead to, with one button. The choices stay on show; what is typed stays
// while they change. Each form still starts or joins as before.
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

async function page() {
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

test("off: where the computers meet comes first, each with what it is, and no field yet", async () => {
  const { root } = await page();
  const ways = root.querySelectorAll("[data-way]");
  assert.deepEqual(ways.map((w) => w.getAttribute("data-way")), ["server", "folder"]);
  assert.deepEqual(ways.map((w) => w.querySelector(".sync-choice-name").textContent), ["Sync server", "Folder or cloud storage"]);
  assert.ok(ways.every((w) => w.querySelector(".sync-choice-desc").textContent.length > 20), "each says what it is");
  assert.ok(ways.every((w) => w.getAttribute("aria-checked") === "false"), "none chosen yet");
  assert.equal(root.querySelectorAll("[data-step]").length, 0, "start or join is asked once where is chosen");
  assert.equal(root.querySelectorAll("input").length, 0, "no field before both are chosen");
});

test("both chosen: only that form, its one button; the choices stay, and typed text stays across them", async () => {
  const { root } = await page();
  click(root, '[data-way="folder"]');
  assert.equal(root.querySelector('[data-way="folder"]').getAttribute("aria-checked"), "true");
  assert.deepEqual(root.querySelectorAll("[data-step]").map((s) => s.getAttribute("data-step")), ["start", "join"]);
  assert.equal(root.querySelectorAll("input").length, 0);

  click(root, '[data-step="start"]');
  assert.ok(labels(root).includes("Start a group in a folder"), labels(root));
  assert.ok(!labels(root).includes("Login") && !labels(root).includes("Server") && !labels(root).includes("Code"), "no server, no login, no code");
  assert.ok(buttons(root).includes("Choose…") && buttons(root).includes("Start syncing") && !buttons(root).includes("Join"), buttons(root));
  assert.equal(input(root, "This computer's name").value, "OFFICE-PC");
  input(root, "This computer's name").value = "OFFICE";

  click(root, '[data-step="join"]');
  assert.ok(labels(root).includes("Join a group in a folder") && labels(root).includes("Code"), labels(root));
  assert.ok(buttons(root).includes("Join") && !buttons(root).includes("Start syncing"));
  assert.equal(input(root, "This computer's name").value, "OFFICE", "what was typed stays");

  click(root, '[data-way="server"]');
  // An account is optional on a server: its fields show only once it is chosen.
  assert.ok(["Join a group on a server", "Server", "Join with", "Code"].every((l) => labels(root).includes(l)), labels(root));
  assert.ok(!labels(root).includes("Login") && !labels(root).includes("Folder") && buttons(root).includes("Join"), labels(root));
  press(root, "With my account");
  assert.ok(["Login", "Password"].every((l) => labels(root).includes(l)) && !labels(root).includes("Code") && buttons(root).includes("Sign in"), labels(root));

  click(root, '[data-step="start"]');
  assert.ok(["Start a group on a server", "Account"].every((l) => labels(root).includes(l)), labels(root));
  assert.ok(!labels(root).includes("Login") && !labels(root).includes("This is a new account") && buttons(root).includes("Start syncing"), labels(root));
  press(root, "With an account");
  assert.ok(["Login", "Password", "This is a new account"].every((l) => labels(root).includes(l)), labels(root));
});

test("on a server, no account is the choice until another is picked", async () => {
  const { root } = await page();
  click(root, '[data-way="server"]');
  const note = root.querySelector('[data-way="server"] .sync-choice-desc').textContent;
  assert.match(note, /account is optional/);
  click(root, '[data-step="start"]');
  assert.equal(root.querySelector('[data-using="none"]').getAttribute("aria-checked"), "true");
  click(root, '[data-step="join"]');
  assert.equal(root.querySelector('[data-using="code"]').getAttribute("aria-checked"), "true");
});

test("joining with a code still tells an invite from a recovery key, on the server typed", async () => {
  const { root, calls } = await page();
  click(root, '[data-way="server"]');
  click(root, '[data-step="join"]');
  input(root, "Server address").value = "https://sync.example.com";
  input(root, "Invite code or recovery key").value = "k7qf-m9xw-3ht8-x";
  press(root, "Join");
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_join")[1], { server: "https://sync.example.com", name: "OFFICE-PC", how: "invite", code: "k7qf-m9xw-3ht8-x" });
  assert.equal(kept.get("glyx-sync-server"), "https://sync.example.com", "the address is kept for next time");
});

test("starting with an account sends the login, the password and whether it is new", async () => {
  const { root, calls } = await page();
  click(root, '[data-way="server"]');
  click(root, '[data-step="start"]');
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

test("the server's address: sync.glyx.org a click away, and the guide to running one's own when starting", async () => {
  const { root, calls } = await page();
  click(root, '[data-way="server"]');
  click(root, '[data-step="start"]');
  const field = input(root, "Server address");
  field.value = "https://old.example.com";
  press(root, "Use sync.glyx.org, Glyx's free server");
  assert.equal(field.value, "https://sync.glyx.org");
  press(root, "How to run your own");
  await tick();
  assert.ok(calls.some(([c, a]) => c === "sync_guide_open" && a === undefined), "the host opens the guide: the page names no address");

  click(root, '[data-step="join"]');
  assert.ok(buttons(root).includes("Use sync.glyx.org, Glyx's free server"));
  assert.ok(!buttons(root).includes("How to run your own"), "joining uses the server the group is on already");
});
