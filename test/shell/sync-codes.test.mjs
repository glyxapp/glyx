// node --test test/shell/sync-codes.test.mjs
// A recovery key or a folder group's code is shown once (sync-codes.js, docs/sync.md §10): its
// dialog stays until the last 4 characters are typed back, in any case, dashes and spaces aside.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
document.body.append(el("div", { id: "win" }));
const { lastFourMatch, retypeProblem, showCode } = await import("../../src/sync-codes.js");

const KEY = "K7QF2-M9XW3-HT8XA-B4C5D-EF6GH-J";

test("the last 4 characters match in any case, with dashes and spaces left out", () => {
  // Without dashes the key ends "6GHJ": the last 4 run across its last dash.
  assert.equal(lastFourMatch(KEY, "6ghj"), true);
  assert.equal(lastFourMatch(KEY, "6GH-J"), true);
  assert.equal(lastFourMatch(KEY, " 6 g h j "), true);
  // The whole key, typed back, is fine too.
  assert.equal(lastFourMatch(KEY, KEY.toLowerCase().replaceAll("-", " ")), true);
  // Not the end, the end with a character more or less, or nothing.
  for (const typed of ["GH-J", "FGHJ", "F6GHJ", "K7QF", "", null]) assert.equal(lastFourMatch(KEY, typed), false, String(typed));
  // A code too short to have 4 characters is never matched.
  assert.equal(lastFourMatch("AB", "AB"), false);
});

test("what is wrong is said: nothing typed, or not how it ends", () => {
  assert.match(retypeProblem(""), /Type its last 4 characters/);
  assert.match(retypeProblem("abcd"), /not how it ends/);
});

const modal = () => document.querySelector(".modal");
const submit = () => modal().querySelector("form").fire("submit");

test("with retype, the dialog stays until the last 4 characters are typed, and says why", async () => {
  let done = false;
  const shown = showCode("Your recovery key", ["Write it down."], KEY, { retype: true }).then(() => (done = true));
  assert.equal(modal().querySelector(".sync-code").textContent, KEY);
  const input = modal().querySelector("input.sync-retype");
  const problem = modal().querySelector(".sync-retype-problem");
  assert.ok(input && problem);
  // ✕ and Esc do not close it: they say what to do.
  modal().querySelector(".d-head .ibtn").click();
  assert.ok(modal(), "✕ keeps it open");
  assert.match(problem.textContent, /last 4 characters to close this/);
  modal().fire("keydown", { key: "Escape" });
  assert.ok(modal(), "Esc keeps it open");
  // Wrong, then right.
  input.value = "ABCD";
  submit();
  assert.ok(modal());
  assert.match(problem.textContent, /not how it ends/);
  input.fire("input");
  assert.equal(problem.textContent, "", "typing again clears the message");
  input.value = "6gh-j";
  submit();
  await shown;
  assert.equal(done, true);
  assert.equal(modal(), null, "typed back: closed");
});

test("without retype (an invite code), I have it closes it", async () => {
  const shown = showCode("Invite code", ["Good for a day."], "AB12-CD34-EF56-GH");
  assert.equal(modal().querySelector("input"), null);
  const ok = modal().querySelectorAll("button").find((b) => b.textContent === "I have it");
  ok.click();
  await shown;
  assert.equal(modal(), null);
});
