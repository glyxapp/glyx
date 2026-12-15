// node --test test/shell/lan-settings.test.mjs
// Settings › Local network (lan-settings.js, docs/lan-drop.md §6.5, §6.6): it opens as Settings'
// other pages do (a list of rows: it once gave one element, and Settings could not open it), lists
// the paired computers, the blocked devices, the ones on the network now and the pairing history,
// and each button asks the host for what it says.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
const { lanPage } = await import("../../src/lan-settings.js");

const tick = () => new Promise((r) => setImmediate(r));
const group = (title, note, ...rows) => el("div", { class: "as-group" }, el("h4", {}, title), note ? el("p", { class: "as-hint" }, note) : "", el("div", { class: "as-card" }, ...rows));
const item = (label, note, control = "") => el("div", { class: "as-row" }, el("div", { class: "as-text" }, el("div", { class: "as-label" }, label), note ? el("div", { class: "as-desc" }, note) : ""),
  el("div", { class: "as-ctl" }, control));

const SETTINGS = {
  receive: "open", name: "DEV-PC", folder: "C:\Users\a\Downloads\Glyx", customFolder: false, blocked: ["bad"],
  status: { running: true, receiving: true, network: "private" },
  plugins: [{ id: "glyx.drop", name: "Send on LAN", asks: ["peers", "messages", "files"], granted: ["peers", "messages", "files"] }],
  devices: {
    paired: [{ id: "fpA", name: "LAPTOP-HOA", model: "Glyx", at: 1796800000000 }],
    blocked: [{ id: "bad", name: "Stranger" }],
    withoutAsking: [{ id: "fpS", name: "Strong Peach", texts: true, files: true }, { id: "fpT", name: "Tablet", texts: true, files: false }],
    found: [{ id: "fpP", name: "Pixel 8", model: "Pixel 8", seen: 1796800000000 }],
    history: [{ name: "LAPTOP-HOA", at: 1796800000000, what: "group" }],
  },
};

async function page() {
  const calls = [];
  const env = {
    invoke: async (cmd, args) => (calls.push([cmd, args]), cmd === "access_log" ? [] : SETTINGS),
    notify: (m) => calls.push(["notify", m]),
  };
  const rows = lanPage({ env, group, item });
  assert.ok(Array.isArray(rows), "a list, as Settings spreads it");
  document.body.append(...rows);
  await tick();
  await tick();
  return { root: rows[0], calls };
}
const text = (root) => root.textContent;
const press = (root, label, near) => {
  const row = root.querySelectorAll(".as-row").find((r) => r.textContent.includes(near));
  // The page sets onclick, which the fake DOM's click() does not run.
  row.querySelectorAll("button").find((b) => b.textContent === label).onclick();
};

test("the devices: paired, blocked, on the network now, and how each pairing came", async () => {
  const { root } = await page();
  const t = text(root);
  for (const want of ["Paired computers", "LAPTOP-HOA", "Blocked", "Stranger", "Without asking", "Strong Peach", "Its texts and files come in without asking.", "Tablet", "Its texts go straight into the chat; its files are asked about.", "On the network now", "Pixel 8", "Pairing history", "paired by your sync group"]) assert.ok(t.includes(want), want);
});

test("each button asks the host for what it says", async () => {
  const { root, calls } = await page();
  press(root, "Unpair", "LAPTOP-HOA");
  press(root, "Unblock", "Stranger");
  press(root, "Block", "Pixel 8");
  press(root, "Ask again", "Strong Peach");
  await tick();
  const asked = calls.filter(([c]) => ["lan_unpair", "lan_block", "lan_ask_again"].includes(c));
  assert.deepEqual(asked, [["lan_unpair", { id: "fpA" }], ["lan_block", { id: "bad", on: false }], ["lan_block", { id: "fpP", on: true }], ["lan_ask_again", { id: "fpS" }]]);
});
