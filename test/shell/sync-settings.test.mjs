// node --test test/shell/sync-settings.test.mjs
// Settings › Sync while sync is off (sync-settings.js, docs/sync.md §10): the person first picks
// one way to sync, each with a line on what it is, then sees only that way's fields; Other ways
// goes back to the list. Each way still starts or joins as before.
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

test("off: the ways to sync come first, each with what it is, and no field yet", async () => {
  const { root } = await page();
  const ways = root.querySelectorAll(".sync-way");
  assert.deepEqual(ways.map((w) => w.getAttribute("data-way")), ["server", "code", "folder"]);
  assert.deepEqual(ways.map((w) => w.querySelector(".as-label").textContent),
    ["On a server you run", "Join with a code from another computer", "Through a folder (OneDrive, Dropbox, a network drive)"]);
  assert.ok(ways.every((w) => w.querySelector(".as-desc").textContent.length > 20), "each says what it is");
  assert.equal(root.querySelectorAll("input").length, 0, "no field before a way is chosen");
});

test("a way chosen: only its fields, and Other ways goes back", async () => {
  const { root } = await page();
  root.querySelector('[data-way="folder"]').click();
  await tick();
  assert.equal(root.querySelectorAll(".sync-way").length, 0);
  assert.ok(labels(root).includes("Through a folder, with no server"));
  assert.ok(labels(root).includes("This computer's name"));
  assert.ok(!labels(root).includes("Login") && !labels(root).includes("Server"), "no server, no login");
  assert.ok(["Choose…", "Start in this folder", "Join", "Other ways"].every((b) => buttons(root).includes(b)), buttons(root));
  assert.equal(input(root, "This computer's name").value, "OFFICE-PC");

  root.querySelectorAll("button").find((b) => b.textContent === "Other ways").click();
  await tick();
  await tick();
  assert.equal(root.querySelectorAll(".sync-way").length, 3, "back to the list");

  root.querySelector('[data-way="server"]').click();
  await tick();
  assert.ok(["Server", "Login", "Password", "This is a new account", "First computer", "Another computer already syncs", "First computer, no account"].every((l) => labels(root).includes(l)), labels(root));
  assert.ok(!labels(root).includes("Folder") && !labels(root).includes("Code"));

  root.querySelectorAll("button").find((b) => b.textContent === "Other ways").click();
  await tick();
  await tick();
  root.querySelector('[data-way="code"]').click();
  await tick();
  assert.ok(["Server", "Code"].every((l) => labels(root).includes(l)) && !labels(root).includes("Login"), labels(root));
});

test("joining with a code still tells an invite from a recovery key, on the server typed", async () => {
  const { root, calls } = await page();
  root.querySelector('[data-way="code"]').click();
  await tick();
  input(root, "Server address").value = "https://sync.example.com";
  const code = input(root, "Invite code or recovery key");
  code.value = "k7qf-m9xw-3ht8-x";
  root.querySelectorAll("button").find((b) => b.textContent === "Join").click();
  await tick();
  assert.deepEqual(calls.find(([c]) => c === "sync_join")[1], { server: "https://sync.example.com", name: "OFFICE-PC", how: "invite", code: "k7qf-m9xw-3ht8-x" });
  assert.equal(kept.get("glyx-sync-server"), "https://sync.example.com", "the address is kept for next time");
});
