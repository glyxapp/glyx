// node --test test/repo/shell-parses.test.mjs
// Every file of the shell (src/**/*.js) parses as the ES module WebView2 loads it as. No other test
// loads most of them, and `node --check` reads a .js here as CommonJS, so a mistake only the
// module grammar refuses passed every test and broke the window: a `function add` beside a
// `const add` in one scope (Add widget did not open, 2026-12-15). Parsed only, never run.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "../..");

/** The .js files under `dir`, relative to the repository, with forward slashes. */
function jsFiles(dir) {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".js"))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();
}

/** What does not parse as a module, of `sources` ({ name: text }): [name, error] each. vm.SourceTextModule wants its flag, so a child parses them. */
function unparsed(sources) {
  const script = `
    const vm = require("node:vm");
    const out = [];
    for (const [name, text] of Object.entries(JSON.parse(require("node:fs").readFileSync(0, "utf8")))) {
      try { new vm.SourceTextModule(text, { identifier: name }); }
      catch (e) { out.push([name, String(e?.message || e)]); }
    }
    process.stdout.write(JSON.stringify(out));`;
  const said = execFileSync(process.execPath, ["--experimental-vm-modules", "--no-warnings", "-e", script], { input: JSON.stringify(sources), encoding: "utf8" });
  return JSON.parse(said);
}

test("the parse catches what broke Add widget (it is really parsing as a module)", () => {
  const bad = unparsed({ "clash.js": "export function card() { const add = 1; return add; async function add() {} }", "fine.js": "export const a = 1;" });
  assert.deepEqual(bad.map(([name]) => name), ["clash.js"]);
  assert.match(bad[0][1], /already been declared/);
});

test("every file of the shell parses as an ES module", () => {
  const files = jsFiles("src");
  assert.ok(files.length > 100 && files.includes("src/main.js") && files.includes("src/locales/vi/index.js"), "the shell's files were found");
  const sources = Object.fromEntries(files.map((p) => [p, readFileSync(join(ROOT, p), "utf8")]));
  assert.deepEqual(unparsed(sources), []);
});
