// node --test test/shell/sync-strip.test.mjs
// The strip of sync trouble under the title bar (sync-strip.js, docs/sync.md §10): said for a
// computer removed, a key it lacks, a full server, a change held for the person, and a long time
// offline; nothing when sync is off or fine. One button opens Settings › Sync; ✕ hides it until
// the trouble is another one.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, window, el } = dom;
const { syncTrouble, watchSync, noteSyncStatus, OFFLINE_LONG_MS } = await import("../../src/sync-strip.js");

const NOW = Date.UTC(2026, 10, 30, 12);
const member = { server: "https://sync.example.com", device: "d1", name: "OFFICE" };
const kind = (s, since = 0) => syncTrouble(s, NOW, since)?.kind ?? null;

test("nothing is said when sync is off or fine", () => {
  for (const s of [null, {}, { state: "off" }, { state: "ok", member }, { state: "syncing", member }, { state: "paused", paused: true, member }]) assert.equal(kind(s), null, JSON.stringify(s));
  // Offline for a moment only, or paused while offline.
  assert.equal(kind({ state: "offline", member, last: NOW - 60_000 }), null);
  assert.equal(kind({ state: "offline", member, paused: true, last: NOW - 3_600_000 }), null);
  // An error that is none of these (a block that did not open) is Settings' to say.
  assert.equal(kind({ state: "error", member, error: "2 change(s) from another computer could not be saved here" }), null);
});

test("each trouble is told apart, from what sync_status says", () => {
  assert.equal(kind({ state: "removed", error: "This computer was removed from the group by another computer." }), "removed");
  assert.equal(kind({ state: "error", member, error: "This computer lacks the group's newest key, so it cannot read what the others write now." }), "keys");
  assert.equal(kind({ state: "error", error: "This computer's sync keys are missing. Join the group again with an invite, your account or the recovery key." }), "keys");
  assert.equal(kind({ state: "error", member, error: "the group is full (1024 MB)" }), "quota");
  assert.equal(kind({ state: "held", member, held: 1 }), "held");
  assert.equal(kind({ state: "error", member, held: 2, error: "The sync server cannot be reached" }), "held");
  assert.equal(kind({ state: "paused", paused: true, member, review: [{ plugin: "glyx.todo", both: 1 }] }), "review");
  assert.equal(kind({ state: "ok", member, outside: 1 }), "outside");
  assert.equal(kind({ state: "ok", member, boardReplaced: [{ key: "page:n:Home", page: "Home", how: "changed", by: "OFFICE" }] }), "board-replaced");
  // A page deleted on one side is said as such, by its name.
  const said = (how) => syncTrouble({ state: "ok", member, boardReplaced: [{ key: "page:p-w", page: "Work", how, by: "HOME" }] }, NOW, 0).text;
  assert.match(said("deleted_here"), /"Work" you deleted here was changed on HOME/);
  assert.match(said("deleted_there"), /"Work" you changed here was deleted on HOME/);
  assert.match(said("changed"), /"Work" was changed on HOME while you changed it here/);
  assert.equal(kind({ state: "ok", member, outside: 0 }), null);
  assert.equal(kind({ state: "offline", member, last: NOW - OFFLINE_LONG_MS - 1000 }), "offline");
});

test("offline for long: from the last round that went through, or from when this window first saw it", () => {
  const off = { state: "offline", member, last: 0 };
  assert.equal(kind(off), null, "no round yet, and not seen offline before");
  assert.equal(kind(off, NOW - 5 * 60_000), null);
  assert.equal(kind(off, NOW - 20 * 60_000), "offline");
  assert.match(syncTrouble({ ...off, last: NOW - 20 * 60_000 }, NOW).text, /the sync server for 20 minutes/);
  assert.match(syncTrouble({ ...off, last: NOW - 3 * 3_600_000, member: { folder: "D:\\Sync" } }, NOW).text, /the sync folder for 3 hours/);
});

test("the strip: shown under the other bars, opens Settings › Sync, hidden until the trouble changes", () => {
  const banner = el("div", { id: "banner" });
  const dataBar = el("div", { id: "dataBar" });
  const dash = el("main", { id: "dash" });
  document.body.append(banner, dataBar, dash);
  const opened = [];
  let status = { state: "ok", member };
  const strip = watchSync({ invoke: async () => status, settings: (page) => opened.push(page) }, document, window);
  try {
    strip.update(status);
    assert.equal(document.getElementById("syncBar"), null, "nothing while sync is fine");

    strip.update({ state: "held", member, held: 1 });
    const bar = document.getElementById("syncBar");
    assert.equal(bar.hidden, false);
    assert.match(bar.className, /\bbanner\b/, "in the style of the bar of a save that failed");
    assert.match(bar.textContent, /holding it until you decide/);
    assert.deepEqual(document.body.children.map((n) => n.id), ["banner", "dataBar", "syncBar", "dash"]);
    bar.querySelectorAll("button").find((b) => b.textContent === "Open Sync settings").click();
    assert.deepEqual(opened, ["sync"]);

    // ✕: hidden while it is the same trouble, told again when it is another one.
    bar.querySelector('button[aria-label="Hide"]').click();
    assert.equal(bar.hidden, true);
    strip.update({ state: "held", member, held: 1 });
    assert.equal(bar.hidden, true, "the same trouble stays hidden");
    noteSyncStatus({ state: "removed" });
    assert.equal(bar.hidden, false, "another trouble, told by Settings › Sync, shows at once");
    assert.match(bar.textContent, /removed from your sync group/);

    // Fine again: gone. The same trouble later is told again.
    bar.querySelector('button[aria-label="Hide"]').click();
    strip.update({ state: "ok", member });
    assert.equal(bar.hidden, true);
    strip.update({ state: "removed" });
    assert.equal(bar.hidden, false);
    strip.update({ state: "off" });
    assert.equal(bar.hidden, true, "nothing when sync is off");
  } finally {
    strip.stop();
  }
});

test("it follows the status the host tells, and stops hearing it when stopped", async () => {
  let hear = null;
  let unheard = 0;
  const listen = (name, cb) => (assert.equal(name, "glyx:sync-status"), (hear = cb), Promise.resolve(() => unheard++));
  const strip = watchSync({ invoke: async () => ({ state: "ok" }), listen, settings() {} }, document, window);
  try {
    hear({ payload: { state: "removed", reason: "removed", member } });
    assert.match(document.getElementById("syncBar").textContent, /removed from your sync group/);
    hear({ payload: { state: "ok", member } });
    assert.equal(document.getElementById("syncBar").hidden, true);
  } finally {
    strip.stop();
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(unheard, 1);
});

test("it asks the host itself, and when the window comes back", async () => {
  let asked = 0;
  const strip = watchSync({ invoke: async (cmd) => (assert.equal(cmd, "sync_status"), asked++, { state: "ok" }), settings() {} }, document, window);
  try {
    await strip.poll();
    window.fire("focus");
    await new Promise((r) => setImmediate(r));
    assert.equal(asked, 2);
  } finally {
    strip.stop();
  }
  window.fire("focus");
  await new Promise((r) => setImmediate(r));
  assert.equal(asked, 2, "stopped: it no longer asks");
});
