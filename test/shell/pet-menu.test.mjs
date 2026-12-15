// node --test test/shell/pet-menu.test.mjs
// The pet's right-click menu (src/pet.js petHost menu): its actions, then Hide the pet and Pet
// settings…. A toggle bound to an option is checked as the option is (layout_get's actionValues)
// and saves it, as a widget's action does; a button goes to the page.
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a window for pet.js and what it imports.
globalThis.document = { createElement: () => ({}), addEventListener() {}, getElementById: () => null, querySelector: () => null };
globalThis.addEventListener = () => {};
globalThis.window = globalThis;

const { petHost } = await import("../../src/pet.js");

/** The menu petHost draws on a desktop surface for `card`, with what its items did. */
function open(card, config = { pet: { plugin: "cleon.beagle", config: { size: "large" } } }) {
  const saved = [];
  const sent = [];
  const deps = {
    vars: () => ({}), invoke: () => Promise.resolve(), answer() {}, layout: () => ({}), openSettings() {},
    text: (l) => (typeof l === "string" ? l : l?.en), patchConfig: (c) => c, settingsEnv: () => ({}), desktop: null,
    edit: (env, ops, opts) => (saved.push({ ops: ops({ config }), opts }), Promise.resolve(true)),
  };
  let items = null;
  const at = { desktop: true, menu: (its) => (items = its) };
  petHost(deps).env.menu(card, 10, 20, at, (id) => sent.push(id));
  return { items, saved, sent };
}

const beagle = {
  id: "@pet", plugin: "cleon.beagle",
  actions: {
    ball: { kind: "button", icon: "🎾", label: { en: "Throw the ball" } },
    auto: { kind: "toggle", config: "auto", icon: "🎈", label: { en: "Play on its own" } },
    sound: { kind: "toggle", config: "sound", icon: "🔊", label: { en: "Sound" } },
    letter: { kind: "button", label: { en: "Try: a letter" } },
  },
  actionValues: { auto: true, sound: false },
};

test("its actions, a toggle checked as its option is, then Hide the pet and Pet settings…", () => {
  const { items } = open(beagle);
  assert.deepEqual(items.map((it) => (it ? [it[0], it[2]] : null)), [
    ["🎾 Throw the ball", undefined],
    ["🎈 Play on its own", true],
    ["🔊 Sound", false],
    ["Try: a letter", undefined],
    null,
    ["Hide the pet", undefined],
    ["Pet settings…", undefined],
  ]);
});

test("a toggle saves its option turned over, keeping the others; a button goes to the page", () => {
  const { items, saved, sent } = open(beagle);
  items[1][1]();
  items[2][1]();
  assert.deepEqual(saved.map((s) => s.ops), [
    [{ op: "set", path: "/pet/config", value: { size: "large", auto: false } }],
    [{ op: "set", path: "/pet/config", value: { size: "large", sound: true } }],
  ]);
  assert.ok(saved.every((s) => s.opts?.quick), "saved as a quick option, as host.pet.save does");
  assert.deepEqual(sent, []);
  items[0][1]();
  items[3][1]();
  assert.deepEqual(sent, ["ball", "letter"]);
});

test("with no value yet, a toggle is as its default; one bound to no option goes to the page", () => {
  const { items, sent } = open({ ...beagle, actionValues: undefined, actions: { auto: { ...beagle.actions.auto, default: true }, spin: { kind: "toggle", label: "Spin" } } });
  assert.deepEqual(items.slice(0, 2).map((it) => [it[0], it[2]]), [["🎈 Play on its own", true], ["Spin", undefined]]);
  items[1][1]();
  assert.deepEqual(sent, ["spin"]);
});

test("Hide the pet saves pet.hidden", () => {
  const { items, saved } = open(beagle);
  items.find((it) => it?.[0] === "Hide the pet")[1]();
  assert.deepEqual(saved[0].ops, [{ op: "set", path: "/pet/hidden", value: true }]);
});
