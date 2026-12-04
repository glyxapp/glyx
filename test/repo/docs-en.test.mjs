// The English of the docs (docs/X.en.md) mirrors the Vietnamese (docs/X.md) line for line, as
// docs/sync.en.md does docs/sync.md: the same number of lines, the headings on the same lines.
// So a change to one says where the other is to change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const lines = (p) => readFileSync(new URL(p, root), "utf8").replaceAll("\r\n", "\n").split("\n");

function pairs() {
  const out = [];
  for (const dir of ["docs/", "docs/ui/", "docs/guides/"]) {
    if (!existsSync(new URL(dir, root))) continue;
    for (const f of readdirSync(new URL(dir, root))) {
      if (!f.endsWith(".en.md")) continue;
      const vi = `${dir}${f.replace(".en.md", ".md")}`;
      if (existsSync(new URL(vi, root))) out.push([vi, `${dir}${f}`]);
    }
  }
  return out;
}

test("each English doc has its Vietnamese one's lines, headings where they are", () => {
  const all = pairs();
  assert.ok(all.length >= 1);
  for (const [vi, en] of all) {
    const a = lines(vi);
    const b = lines(en);
    assert.equal(b.length, a.length, `${en} has ${b.length} lines, ${vi} ${a.length}`);
    const heads = (l) => l.map((s, i) => (/^#{1,6} /.test(s) ? `${i + 1}:${s.match(/^#+/)[0]}` : null)).filter(Boolean);
    assert.deepEqual(heads(b), heads(a), `${en}: headings not on the lines of ${vi}'s`);
  }
});
