// node --test test/shell/loader-mark.test.mjs
// The screen window's loader draws the mark as a solid (src/loader-mark.js): at rest it is the mark
// tools/brand/mark.py draws, and every move ends at rest again, a face looking out with a corner up.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { frame, moves, wheel, GAP } from "../../src/loader-mark.js";

const ROOT = resolve(import.meta.dirname, "../..");
const html = readFileSync(join(ROOT, "src/screen.html"), "utf8");
const nums = (d) => d.match(/-?\d+\.\d/g).map(Number);
// The corners of the tiles (each Q's control point), wherever each path starts.
const corners = (f) => f.flatMap((t) => [...t.d.matchAll(/Q(-?\d+\.\d),(-?\d+\.\d)/g)].map((m) => [+m[1], +m[2]]));
const sameCorners = (a, b) => a.length === b.length && a.every((p) => b.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.25));

/** Math.random's stand-in: the same numbers each run. */
function seeded(seed) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

test("at rest the loader draws the #logo symbol, tile for tile", () => {
  const symbol = [...html.match(/<symbol id="logo"[\s\S]*?<\/symbol>/)[0].matchAll(/d="([^"]+)" fill="([^"]+)"/g)];
  const rest = frame(undefined, GAP.small);
  assert.equal(rest.length, symbol.length);
  rest.forEach((t, i) => {
    const a = nums(t.d), b = nums(symbol[i][1]);
    assert.equal(a.length, b.length);
    a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) <= 0.1, `tile ${i}: ${x} against ${b[k]}`));
    assert.equal(t.fill, symbol[i][2], `tile ${i}'s colour`);
  });
});

test("every move ends at rest: a face looking out, corner up", () => {
  const rest = corners(frame());
  const seq = moves(undefined, { random: seeded(7) });
  let front = 0, before = -1, last = null;
  for (let i = 0; i < 60; i++) {
    const m = seq.next().value;
    const end = frame(m.end);
    assert.ok(sameCorners(corners(end), rest), `move ${i} (${m.kind}) ends off the rest view`);
    assert.ok(sameCorners(corners(frame(m.at(1))), rest), `move ${i} (${m.kind}) does not reach its end`);
    assert.ok(sameCorners(corners(frame(m.at(0))), rest), `move ${i} (${m.kind}) does not start at rest`);
    if (m.kind === "wheel") {
      assert.notEqual(last, "wheel", "two wheels running");
    } else {
      assert.notEqual(m.to, before, "rolled straight back");
      assert.notEqual(m.to, front);
      [before, front] = [front, m.to];
    }
    last = m.kind;
  }
});

test("it both rolls and wheels, and a roll brings another face, and its colour, to the front", () => {
  const seq = moves(undefined, { random: seeded(3) });
  const kinds = new Set(Array.from({ length: 30 }, () => seq.next().value.kind));
  assert.deepEqual([...kinds].sort(), ["roll", "wheel"]);
  const roll = moves(undefined, { random: () => 0.9 }).next().value;
  assert.equal(roll.kind, "roll");
  const fills = (f) => f.map((t) => t.fill).sort().join();
  assert.notEqual(fills(frame(roll.end)), fills(frame()));
});

// Turning like a wheel about the line of sight, the tiles only go round the centre: the outline
// stays the mark's hexagon, the same size, all the way.
test("a wheel keeps the mark's hexagon outline all the way round", () => {
  const rest = corners(frame());
  const c = rest.reduce(([x, y], p) => [x + p[0] / rest.length, y + p[1] / rest.length], [0, 0]);
  const radii = (ps) => ps.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])).sort((a, b) => a - b);
  const r0 = radii(rest);
  for (const thirds of [1, 2, 3]) {
    for (const dir of [1, -1]) {
      const w = wheel(undefined, thirds, dir);
      for (let k = 0; k <= 40; k++) {
        const r = radii(corners(frame(w.at(k / 40))));
        assert.equal(r.length, r0.length, `${thirds}/3 ${dir}: tiles seen at ${k}/40`);
        r.forEach((x, i) => assert.ok(Math.abs(x - r0[i]) < 0.3, `${thirds}/3 ${dir} at ${k}/40: ${x} against ${r0[i]}`));
      }
    }
  }
});

test("with reduced motion it only wheels, slowly and evenly, without rests", () => {
  const seq = moves(undefined, { reduced: true });
  for (let i = 0; i < 5; i++) {
    const m = seq.next().value;
    assert.equal(m.kind, "wheel");
    assert.ok(m.ms >= 10000);
    assert.equal(m.rest, 0);
  }
});

test("screen.html starts the loader before the window's script, on the mark it shows first", () => {
  assert.match(html, /<svg id="wait-mark" viewBox="0 0 512 512"[^>]*><use href="#logo"\/><\/svg>/);
  assert.ok(html.indexOf('src="loader-mark.js"') > 0 && html.indexOf('src="loader-mark.js"') < html.indexOf('src="screen-window.js"'));
  assert.doesNotMatch(html, /@keyframes wheel/);
});
