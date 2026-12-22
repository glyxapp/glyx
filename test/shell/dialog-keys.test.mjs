// node --test test/shell/dialog-keys.test.mjs
// A key pressed with the focus on nothing is the dialog's in front (dom.js trapFocus): a click on
// a dialog's plain text leaves the focus on the body, and Esc then closed nothing (Settings, a
// widget's drawer, Add widget), the dialog's listener being on its own element.
import test from "node:test";
import assert from "node:assert/strict";

const win = [];
globalThis.addEventListener = (type, fn, capture) => win.push([type, fn, capture]);
globalThis.KeyboardEvent = class {
  constructor(type, init) {
    Object.assign(this, { type }, init);
  }
};
const body = { name: "body" };
globalThis.document = { body, documentElement: { name: "html" }, activeElement: body };
const { trapFocus } = await import("../../src/dom.js");

const control = (name) => ({ name, tabIndex: 0, getClientRects: () => [1], focus() { document.activeElement = this; } });
function dialog(name) {
  const box = {
    name, isConnected: true, shown: true, sent: [], controls: [control(`${name}-first`), control(`${name}-last`)],
    addEventListener() {},
    getClientRects: () => (box.shown ? [1] : []),
    contains: (x) => box.controls.includes(x),
    querySelectorAll: () => box.controls,
    dispatchEvent: (e) => box.sent.push(e),
  };
  return box;
}
/** A key on the window, aimed at `target`; says whether it went on to the other listeners. */
function press(key, target, more = {}) {
  let went = true;
  for (const [type, fn] of [...win]) if (type === "keydown") fn({ key, target, stopImmediatePropagation: () => (went = false), ...more });
  return went;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("Esc with the focus on nothing goes to the dialog in front, once", () => {
  const [settings, question] = [dialog("settings"), dialog("question")];
  trapFocus(settings);
  trapFocus(question);
  assert.deepEqual(win.map(([type, , capture]) => [type, capture]), [["keydown", true]], "one listener, whatever the number of dialogs");
  assert.equal(press("Escape", body), false, "the key itself goes no further: the dialog's copy does");
  assert.equal(question.sent.length, 1);
  assert.deepEqual([question.sent[0].type, question.sent[0].key, question.sent[0].bubbles], ["keydown", "Escape", true]);
  assert.equal(settings.sent.length, 0, "the one under it hears nothing");
  // The dialog in front closed: the next Esc is the one's under it.
  question.isConnected = false;
  press("Escape", document.documentElement);
  assert.equal(settings.sent.length, 1);
  assert.equal(question.sent.length, 1);
});

test("a key aimed at a control, another key, or a dialog not shown: left alone", () => {
  const box = dialog("drawer");
  trapFocus(box);
  assert.equal(press("Escape", box.controls[0]), true, "the dialog's own listener hears this one");
  assert.equal(press("a", body), true);
  box.shown = false;
  assert.equal(press("Escape", body), true);
  assert.equal(box.sent.length, 0);
  box.isConnected = false;
});

test("Tab with the focus on nothing stays in the dialog", async () => {
  const box = dialog("picker");
  trapFocus(box);
  // The webview took the focus to the page behind: back to the dialog's first control.
  document.activeElement = { name: "a card behind" };
  assert.equal(press("Tab", body), true, "Tab itself is the webview's");
  await tick();
  assert.equal(document.activeElement.name, "picker-first");
  document.activeElement = { name: "a card behind" };
  press("Tab", body, { shiftKey: true });
  await tick();
  assert.equal(document.activeElement.name, "picker-last");
  // It landed inside (from where the click was): nothing to put right.
  document.activeElement = box.controls[1];
  press("Tab", body);
  await tick();
  assert.equal(document.activeElement.name, "picker-last");
  box.isConnected = false;
});
