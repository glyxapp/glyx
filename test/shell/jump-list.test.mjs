// The jump list's Tasks (src/jump-list.js): the palette, a prefix of each package that has one
// (Glyx's own first, each word once, at most four), Add a widget and Settings.
import { test } from "node:test";
import assert from "node:assert/strict";

const { jumpTasks } = await import("../../src/jump-list.js");

const cmd = (id, prefix, input = { placeholder: "x" }) => ({ id, label: { en: id.toUpperCase() }, prefix, input });

test("tasks: the palette, the prefixes, Add a widget and Settings", () => {
  const plugins = {
    "acme.memo": { contributes: { commands: [cmd("memo", ["note"]), cmd("jot", ["jot"])] } },
    "glyx.notes": { contributes: { commands: [cmd("capture", ["note", "ghi"]), cmd("today", ["today"], { optional: true })] } },
    "glyx.todo": { contributes: { commands: [cmd("add", ["todo"]), { id: "clear", label: "Clear done" }, cmd("noprefix", [])] } },
  };
  assert.deepEqual(jumpTasks(plugins), [
    { title: "Search and commands", what: "palette" },
    { title: "CAPTURE", what: "palette", text: "note: " },
    { title: "TODAY", what: "palette", text: "today: " },
    { title: "ADD", what: "palette", text: "todo: " },
    // acme.memo's "note" is Notes' already.
    { title: "JOT", what: "palette", text: "jot: " },
    { title: "Add a widget", what: "add-widget" },
    { title: "Settings", what: "settings" },
  ]);
});

test("tasks: at most four prefixes, and none without packages", () => {
  const many = { "glyx.a": { contributes: { commands: ["a", "b", "c", "d", "e"].map((w) => cmd(w, [w])) } } };
  assert.equal(jumpTasks(many).filter((t) => t.text).length, 4);
  assert.deepEqual(jumpTasks({}).map((t) => t.what), ["palette", "add-widget", "settings"]);
  assert.deepEqual(jumpTasks(null).length, 3);
});
