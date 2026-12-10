// node --test test/shell/apps.test.mjs
// Which instance opens a mini app's screen (apps.js, docs/extension-kinds.md §3.6): its first card
// running on the pages, else the app's own instance `@app:<plugin>` (layout_get "apps").
import test from "node:test";
import assert from "node:assert/strict";
import { APP_PREFIX, isOwnApp, cardsOf, ownOf, appTarget, appCfg, appAt, reopenTarget, screenIds, screenFate, jumpApps, appCommands, commandTarget, findCard, freeId } from "../../src/apps.js";

const app = (plugin, name) => ({ id: plugin.split(".")[1], name, src: `http://plugin.localhost/${plugin}/index.html`, surfaces: ["page", "window"], route: "all" });
const card = (id, plugin, extra = {}) => ({ id, plugin, title: id, app: app(plugin, plugin.split(".")[1]), ...extra });
const own = (plugin, name) => ({ id: `${APP_PREFIX}${plugin}`, plugin, title: name, app: app(plugin, name), style: {}, own: true });
const blockedOwn = (plugin, name) => ({ id: `${APP_PREFIX}${plugin}`, plugin, title: name, status: "setup", error: "Needs setup, fill in: token", own: true });

/** No card of Notes anywhere: the user's case. Vocab has cards on page 2 (one turned off) and 1. */
function layout() {
  return {
    pages: [
      { name: "Home", widgets: [{ id: "clock-1", plugin: "glyx.clock" }, card("vocab-2", "cleon.vocab")] },
      { name: "Study", widgets: [card("vocab-1", "cleon.vocab", { hidden: true, app: undefined }), card("calendar-1", "glyx.calendar", { app: undefined, status: "invalid", error: "bad" })] },
    ],
    apps: [own("glyx.calendar", "Lịch âm"), own("glyx.notes", "Notes"), blockedOwn("acme.secret", "Secret"), own("cleon.vocab", "Vocab")],
  };
}

test("an own instance id is never a widget's", () => {
  assert.equal(isOwnApp("@app:glyx.notes"), true);
  assert.equal(isOwnApp("notes-1"), false);
  assert.equal(isOwnApp("@svc:glyx.notes"), false);
});

test("the first running card wins; with none, the app's own instance; needing setup, why", () => {
  const l = layout();
  assert.deepEqual(appTarget(l, "cleon.vocab"), { id: "vocab-2", card: true });
  assert.deepEqual(cardsOf(l, "cleon.vocab").map((c) => [c.id, c.page]), [["vocab-2", "Home"]]);
  // No card at all: Notes opens as its own instance (it used to be greyed out).
  assert.deepEqual(appTarget(l, "glyx.notes"), { id: "@app:glyx.notes", card: false });
  // A blocked card has no "app": the own instance stands in.
  assert.deepEqual(appTarget(l, "glyx.calendar"), { id: "@app:glyx.calendar", card: false });
  // A card on a later page still wins over the own instance.
  l.pages[1].widgets.push(card("notes-1", "glyx.notes"));
  assert.deepEqual(appTarget(l, "glyx.notes"), { id: "notes-1", card: true });
  assert.deepEqual(appTarget(l, "acme.secret"), { error: "Needs setup, fill in: token", name: "Secret" });
  assert.equal(appTarget(l, "glyx.clock"), null);
  assert.equal(appTarget(l, "acme.gone"), null);
  assert.equal(appTarget({}, "glyx.notes"), null);
  assert.equal(ownOf(l, "glyx.notes").id, "@app:glyx.notes");
});

test("a stand-in's config comes from a card or from the app's own instance", () => {
  const l = layout();
  assert.equal(appCfg(l, "vocab-2").page, "Home");
  assert.equal(appCfg(l, "@app:glyx.notes").app.name, "Notes");
  assert.equal(appCfg(l, "@app:acme.secret").error, "Needs setup, fill in: token");
  assert.equal(appCfg(l, "nope"), null);
});

test("a window kept from last time opens as the same instance, else as what opens the app now", () => {
  const l = layout();
  assert.equal(reopenTarget(l, { plugin: "cleon.vocab", widget: "vocab-2" }), "vocab-2");
  // Turned off since: the running card opens it.
  assert.equal(reopenTarget(l, { plugin: "cleon.vocab", widget: "vocab-1" }), "vocab-2");
  // Its card gone: the app's own instance.
  assert.equal(reopenTarget(l, { plugin: "glyx.notes", widget: "notes-3" }), "@app:glyx.notes");
  assert.equal(reopenTarget(l, { plugin: "glyx.notes", widget: "@app:glyx.notes" }), "@app:glyx.notes");
  // The id is another plugin's now (renumbered), or another app's own instance: not this window.
  assert.equal(reopenTarget(l, { plugin: "glyx.notes", widget: "clock-1" }), null);
  assert.equal(reopenTarget(l, { plugin: "glyx.notes", widget: "@app:cleon.vocab" }), null);
  assert.equal(reopenTarget(l, { plugin: "glyx.notes", widget: "@app:acme.gone" }), null);
  // Uninstalled, or needing setup: nothing, without a word.
  assert.equal(reopenTarget(l, { plugin: "acme.gone", widget: "gone-1" }), null);
  assert.equal(reopenTarget(l, { plugin: "acme.secret", widget: "@app:acme.secret" }), null);
  assert.equal(reopenTarget(l, null), null);
});

test("a window kept as the app's own instance opens on its card once it has one", () => {
  const l = layout();
  const kept = { plugin: "glyx.notes", widget: "@app:glyx.notes" };
  assert.equal(reopenTarget(l, kept), "@app:glyx.notes");
  // The user added the card since (and gave it options there): the card, not the defaults.
  l.pages[0].widgets.push(card("notes-1", "glyx.notes"));
  assert.equal(reopenTarget(l, kept), "notes-1");
  // A card turned off does not count.
  l.pages[0].widgets[2].hidden = true;
  assert.equal(reopenTarget(l, kept), "@app:glyx.notes");
});

test("an own instance's options are saved under apps: in glyx.yml, with no id written", () => {
  // Nothing saved yet: an empty entry, created with the patch (settings/patch.rs).
  assert.deepEqual(appAt({ pages: [] }, "@app:glyx.calendar"), { base: "/apps/glyx.calendar", widget: { config: {}, id: "@app:glyx.calendar" } });
  const cfg = { apps: { "glyx.calendar": { config: { events: [{ date: "01-15" }] } } } };
  const at = appAt(cfg, "@app:glyx.calendar");
  assert.equal(at.base, "/apps/glyx.calendar");
  assert.deepEqual(at.widget.config, { events: [{ date: "01-15" }] });
  // settings.js saveWidget writes `id` only when the widget has none: never into apps:.
  assert.equal(at.widget.id, "@app:glyx.calendar");
  // A JSON pointer's own characters are escaped.
  assert.equal(appAt({}, "@app:a/b~c").base, "/apps/a~1b~0c");
  assert.equal(appAt(cfg, "calendar-1"), null);
  assert.equal(appAt(cfg, "@svc:glyx.calendar"), null);
  assert.equal(appAt(cfg, "@app:"), null);
});

test("a reload closes a screen whose instance went, and tells one whose options changed", () => {
  const l = layout();
  l.apps[0].configRev = "r2";
  l.pages[0].widgets[1].configRev = "v1";
  assert.equal(screenFate(l, "@app:glyx.calendar", "r1"), "config", "a date the cardless screen added (apps:)");
  assert.equal(screenFate(l, "@app:glyx.calendar", "r2"), null);
  assert.equal(screenFate(l, "vocab-2", "v1"), null);
  assert.equal(screenFate(l, "vocab-2", "v0"), "config", "the card's options changed");
  assert.equal(screenFate(l, "@app:acme.secret", "r1"), "close");
  assert.equal(screenFate(l, "notes-9", "r1"), "close");
});

test("screens stay across a reload for every widget on the pages and every own instance that runs", () => {
  const ids = screenIds(layout());
  for (const id of ["clock-1", "vocab-2", "vocab-1", "calendar-1", "@app:glyx.notes", "@app:cleon.vocab", "@app:glyx.calendar"]) assert.ok(ids.has(id), id);
  assert.ok(!ids.has("@app:acme.secret"), "needs setup: its screen closes");
  assert.ok(!screenIds({ pages: [] }).has("@app:glyx.notes"), "uninstalled: its screen closes");
});

test("the jump list: apps with a card in page order, then those that open on their own, each once", () => {
  assert.deepEqual(jumpApps(layout()), [
    { plugin: "cleon.vocab", name: "vocab" },
    { plugin: "glyx.calendar", name: "Lịch âm" },
    { plugin: "glyx.notes", name: "Notes" },
  ]);
  assert.deepEqual(jumpApps({}), []);
});

test("the palette lists every app: its card first, else its own instance; one needing setup is greyed out", () => {
  const rows = appCommands(layout());
  assert.deepEqual(rows.map((r) => [r.plugin, r.id, r.disabled]), [
    ["glyx.calendar", "@app:glyx.calendar", false],
    ["glyx.notes", "@app:glyx.notes", false],
    ["acme.secret", null, true],
    ["cleon.vocab", "vocab-2", false],
  ]);
  assert.equal(rows[1].note, "Mini app, no card on a page");
  assert.equal(rows[1].name, "Notes");
  assert.equal(rows[3].note, "Mini app");
  assert.equal(rows[2].note, "Needs setup: add its widget");
  assert.equal(rows[2].name, "Secret");
  // A name in several languages, through the label it is given.
  const l = layout();
  l.apps[1].app.name = { en: "Notes", vi: "Ghi chú" };
  assert.equal(appCommands(l, (v) => (typeof v === "string" ? v : v?.vi))[1].name, "Ghi chú");
});

test("a command runs in the first widget that runs, a plain one too; else in the app's own instance", () => {
  const src = (p) => `http://plugin.localhost/${p}/index.html`;
  const withSrc = (o) => ({ ...o, src: src(o.plugin) });
  const l = {
    pages: [
      { name: "Home", widgets: [withSrc({ id: "todo-0", plugin: "glyx.todo", hidden: true }), withSrc({ id: "todo-1", plugin: "glyx.todo" })] },
      { name: "Study", widgets: [withSrc(card("notes-0", "glyx.notes", { error: "bad", app: undefined })), { id: "notes-x", plugin: "glyx.notes" }] },
    ],
    apps: [withSrc(own("glyx.notes", "Notes")), blockedOwn("acme.secret", "Secret"), own("cleon.vocab", "Vocab")],
  };
  // To-do has no app: its first card that runs (the turned-off one is skipped).
  assert.deepEqual(commandTarget(l, "glyx.todo"), { id: "todo-1" });
  // Notes' card is blocked and the other has no page: its own instance.
  assert.deepEqual(commandTarget(l, "glyx.notes"), { id: "@app:glyx.notes", own: true });
  // A card that runs wins over the own instance.
  l.pages[1].widgets.push(withSrc(card("notes-2", "glyx.notes")));
  assert.deepEqual(commandTarget(l, "glyx.notes"), { id: "notes-2" });
  assert.deepEqual(commandTarget(l, "acme.secret"), { error: "Needs setup, fill in: token", name: "Secret" });
  // An own instance with no widget page to run in, or no widget at all: nothing to run in.
  assert.equal(commandTarget(l, "cleon.vocab"), null);
  assert.equal(commandTarget(l, "glyx.clock"), null);
  assert.equal(commandTarget(null, "glyx.todo"), null);
});

test("findCard: a card of the plugin whose options hold those asked, not one turned off", () => {
  const pages = [
    { name: "Home", widgets: [{ id: "clock-1", plugin: "glyx.clock" }, { id: "notes-1", plugin: "glyx.notes" }, { id: "notes-3", plugin: "glyx.notes", config: { name: "n2", mono: true }, hidden: true }] },
    { name: "Work", widgets: [{ id: "notes-2", plugin: "glyx.notes", config: { name: "n1", mono: true } }] },
    { name: "Empty" },
  ];
  // Its option the same; other options it has do not matter.
  assert.deepEqual(findCard(pages, "glyx.notes", { name: "n1" }), { id: "notes-2", page: 1 });
  assert.equal(findCard(pages, "glyx.notes", { name: "n9" }), null);
  // Turned off: not there to show.
  assert.equal(findCard(pages, "glyx.notes", { name: "n2" }), null);
  // No options asked: a card with none.
  assert.deepEqual(findCard(pages, "glyx.notes", {}), { id: "notes-1", page: 0 });
  assert.deepEqual(findCard(pages, "glyx.notes", null), { id: "notes-1", page: 0 });
  assert.equal(findCard(pages, "glyx.todo", {}), null);
  assert.equal(findCard(undefined, "glyx.notes", {}), null);
  // Values compared whole, not by type coercion.
  assert.equal(findCard([{ widgets: [{ id: "x-1", plugin: "p.x", config: { n: "1" } }] }], "p.x", { n: 1 }), null);
});

test("freeId: the first <last part>-<n> not taken, trashed ids included", () => {
  assert.equal(freeId([], "glyx.notes"), "notes-1");
  assert.equal(freeId(["notes-1"], "glyx.notes"), "notes-2");
  assert.equal(freeId(["notes-1", "notes-2", "notes-4"], "glyx.notes"), "notes-3");
  assert.equal(freeId(undefined, "acme.my-feed"), "my-feed-1");
});
