// node --test test/sdk/glyx.notes-dash.test.mjs
// A note put on the dashboard as a card of its own (plugins/glyx.notes screen.js toDashboard,
// host.addCard): saved first, then asked of the host with the note's id as the card's option and
// its name as the title; a refusal said in the user's words; nothing to do with no note or an old
// host. The page is glyx.notes.page.mjs's: a bare VM, its clock at 2026-11-10 09:00 UTC.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";

import { plain, settle, screen, manifest } from "./glyx.notes.page.mjs";

const STR = (page) => page.run("STR");
/** Whether Put on dashboard can run now (the ⋯ menu's item, refreshed). */
const can = (page) => {
  page.run("NotesCommands").refresh();
  return page.$("sc-menu").querySelectorAll(".mi").find((m) => m.dataset.cmd === "dash").getAttribute("aria-disabled") === "false";
};
const dash = async (page) => {
  const ran = page.run("NotesCommands").run("dash");
  await settle();
  return ran;
};

test("Notes dash: Put on dashboard is in the ⋯ menu, worded in en and vi, the option it sets declared", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  const cmd = page.run("NotesCommands").COMMANDS.find((c) => c.id === "dash");
  assert.equal(cmd.menu, true);
  assert.equal(cmd.label, "cDash");
  assert.deepEqual(plain(STR(page).cDash), { en: "Add to dashboard", vi: "Thêm vào dashboard" });
  // The host's reason is not in the words (they say what to do): the message's tooltip has it.
  assert.doesNotMatch(STR(page).notOnDash.vi, /\{why\}/);
  // The card names its note by this option, which the host checks is declared (perm.rs card_args).
  assert.equal(manifest.config.name.type, "string");
  const menu = page.$("sc-menu").querySelectorAll(".mi").map((m) => m.dataset.cmd);
  assert.ok(menu.includes("dash"));
  assert.ok(page.$("sc-menu").textContent.includes("Add to dashboard"));
});

test("Notes dash: the note is saved first, then the host is asked for a card of it, titled by its name", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  assert.equal(can(page), true);
  page.type("# Shopping\n- milk\n- bread");
  assert.equal(await dash(page), true);
  assert.deepEqual(plain(page.rec.cards), [{ config: { name: "a" }, title: "Shopping", saved: "# Shopping\n- milk\n- bread" }]);
  // The host says how it went (its own toast, on the dashboard): Notes says nothing more.
  assert.deepEqual(page.rec.toasts, []);
  // A titled note goes by its title.
  page.S.select("b");
  await settle();
  await dash(page);
  assert.deepEqual(plain(page.rec.cards.at(-1)), { config: { name: "b" }, title: "Ideas", saved: "x\nmore words here" });
});

test("Notes dash: a refusal is said; a note that cannot be saved is not put on the dashboard", async () => {
  const page = await screen({ prefs: { last: "a", preview: false } });
  page.ctl.addCard = () => Promise.reject(Object.assign(new Error("Glyx is already asking where to put a card"), { code: "BUSY" }));
  await dash(page);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Could not add to the dashboard. Try again.", null]);
  // Going back in the host's dialogs is no error.
  page.ctl.addCard = () => Promise.resolve({ added: false });
  const n = page.rec.toasts.length;
  await dash(page);
  assert.equal(page.rec.toasts.length, n);
  // The text not saved: said, and the host is not asked.
  page.ctl.addCard = null;
  page.ctl.failing = (key) => (key === "note:a" ? "QUOTA_EXCEEDED" : null);
  const asked = page.rec.cards.length;
  page.type("# Shopping\nmore");
  await dash(page);
  assert.equal(page.rec.cards.length, asked);
  assert.deepEqual(plain(page.rec.toasts.at(-1)), ["Not saved", null]);
});

test("Notes dash: nothing to put with no note, or with a host that cannot add a card", async () => {
  const none = await screen({ index: {}, texts: {} });
  assert.equal(can(none), false);
  assert.equal(await dash(none), false);
  assert.deepEqual(none.rec.cards, []);
  const old = await screen({ prefs: { last: "a", preview: false } });
  delete old.host.addCard;
  assert.equal(can(old), false);
  assert.equal(await dash(old), false);
  assert.equal(old.run("NotesCommands").COMMANDS.find((c) => c.id === "dash").enabled({ dash: false }), false);
});
