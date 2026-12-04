// The host's messages in Vietnamese (src/i18n.js hostText, src/locales/vi/host.js): each one
// translated is a message the Rust still writes, with the same {names}; hostText finds a message
// by its exact text or by a pattern, and leaves the others as they came.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replaceAll("\r\n", "\n");
const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const host = (await import(new URL("src/locales/vi/host.js", root))).default;

/** The Rust the host's messages are written in, its string escapes (\\ and \") undone. */
function rustText() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(new URL(dir, root), { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== "target") walk(`${dir}${e.name}/`);
      else if (e.name.endsWith(".rs")) out.push(read(`${dir}${e.name}`));
    }
  };
  walk("src-tauri/src/");
  walk("src-tauri/crates/sync-server/src/");
  return out.join("\n").replace(/\\(["\\])/g, "$1");
}

test("every message of the host translated is one the Rust still writes, with the same {names}", () => {
  const rust = rustText();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const gone = Object.keys(host).filter((en) => !new RegExp(en.split(/\{\w+\}/).map(esc).join("\\{[^}]*\\}")).test(rust));
  assert.deepEqual(gone, [], `src/locales/vi/host.js translates what the host no longer writes:\n${gone.join("\n")}`);
  for (const [en, vi] of Object.entries(host)) {
    assert.ok(typeof vi === "string" && vi.trim(), `host.js: "${en}" is empty`);
    assert.deepEqual(names(vi), names(en), `host.js: "${en}"`);
  }
});

test("hostText puts the host's message in Vietnamese, by its exact text or by a pattern, and leaves others", async () => {
  const { hostText, hostError, useLanguage } = await import(new URL("src/i18n.js", root));
  await useLanguage("vi");
  const plain = Object.entries(host).find(([en]) => !/\{\w+\}/.test(en));
  const pattern = Object.entries(host).find(([en]) => /\{\w+\}/.test(en));
  if (plain) {
    assert.equal(hostText(plain[0]), plain[1]);
    assert.deepEqual(hostError({ code: "BAD_ARGS", message: plain[0] }), { code: "BAD_ARGS", message: plain[1] });
    assert.equal(hostError(plain[0]), plain[1]);
  }
  if (pattern) {
    const fill = (s) => s.replace(/\{(\w+)\}/g, (_, k) => `<${k} (with) [parts]>`);
    assert.equal(hostText(fill(pattern[0])), fill(pattern[1]));
  }
  assert.equal(hostText("Something the host never said."), "Something the host never said.");
  assert.equal(hostText(undefined), undefined);
  await useLanguage("en");
  if (plain) assert.equal(hostText(plain[0]), plain[0]);
});
