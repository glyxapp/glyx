// The loader's mark in 3D (src/screen.html): the Glyx mark (docs/brand/README.md, drawn by
// tools/brand/mark.py from hexball.py's icosahedron) built again here as a solid, so it can move
// as one. Each frame turns the 20 faces, drops those turned away and draws the rest as the mark
// does: each face a hexagon tile (corners cut by CUT, inset by the gap, corners rounded), its
// colour fixed to the face (the brand gradient where the face sits in the mark), shaded by a light
// that stays at the top left, and the face that looks straight out lighter and larger (FOCUS).
// At rest it is the mark: the same paths as the #logo symbol (test/shell/loader-mark.test.mjs).
//
// It moves by two moves of docs/brand/concepts/hexa-spin.html, picked at random: rolling over an
// edge onto a face next to it, one to three times, resting each time the new face looks straight
// out with a corner up (like a 20-sided die); or turning like a wheel about the line of sight by
// one to three thirds of a turn, the solid's own symmetry, so its outline stays the mark's hexagon
// all the way round while the fixed light moves over the faces. (A turn about the upright axis was
// tried and dropped: side on, the outline is no hexagon.) With reduced motion it only turns like a
// wheel, slowly.

const PHI = (1 + Math.sqrt(5)) / 2;
const STOPS = [[0, "#00D4FF"], [0.24, "#2563FF"], [0.48, "#8B3DFF"], [0.7, "#FF2D9A"], [0.86, "#FF7A00"], [1, "#FFC400"]];
const NAVY = [11, 16, 38], WHITE = [255, 255, 255];
const CUT = 0.1, CORNER = 0.18, SHADE = 0.12, FOCUS = [0.12, 1.08];
export const GAP = { mark: 0.95, small: 0.88 };
const CULL = 0.015;          // a face turned further than this from the viewer is not drawn
const LIGHT = norm([-0.45, 0.6, 0.66]);

// ---------- vectors and turns ----------

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function len(a) { return Math.sqrt(dot(a, a)); }
function norm(a) { return mul(a, 1 / len(a)); }
function mean(ps) { return mul(ps.reduce(add), 1 / ps.length); }
function mix(a, b, k) { return a.map((x, i) => x * (1 - k) + b[i] * k); }

/** A turn (3x3, by rows) applied to a point. */
function apply(m, p) { return [dot(m[0], p), dot(m[1], p), dot(m[2], p)]; }
function compose(a, b) { return a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j])); }

/** A turn by `a` radians about `axis` (Rodrigues). */
function about(axis, a) {
  const [x, y, z] = norm(axis), c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [[c + x * x * t, x * y * t - z * s, x * z * t + y * s],
          [y * x * t + z * s, c + y * y * t, y * z * t - x * s],
          [z * x * t - y * s, z * y * t + x * s, c + z * z * t]];
}
const sight = (a) => about([0, 0, 1], a);

/** The turn as a unit quaternion [w, x, y, z], from its largest part (sound near half turns too). */
function quat(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m, tr = a + e + i;
  if (tr > 0) { const s = 2 * Math.sqrt(1 + tr); return [s / 4, (h - f) / s, (c - g) / s, (d - b) / s]; }
  if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); return [(h - f) / s, s / 4, (b + d) / s, (c + g) / s]; }
  if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); return [(c - g) / s, (b + d) / s, s / 4, (f + h) / s]; }
  const s = 2 * Math.sqrt(1 + i - a - e);
  return [(d - b) / s, (c + g) / s, (f + h) / s, s / 4];
}
function unquat(q) {
  const n = Math.hypot(...q), [w, x, y, z] = q.map((v) => v / n);
  return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
}
/** The turn `t` of the way from `a` to `b`, the short way round. */
function slerp(a, b, t) {
  const qa = quat(a);
  let qb = quat(b);
  let c = qa.reduce((s, v, i) => s + v * qb[i], 0);
  if (c < 0) (qb = qb.map((v) => -v)), (c = -c);
  const th = Math.acos(Math.min(1, c));
  if (th < 1e-6) return a;
  const ka = Math.sin((1 - t) * th) / Math.sin(th), kb = Math.sin(t * th) / Math.sin(th);
  return unquat(qa.map((v, i) => v * ka + qb[i] * kb));
}

// ---------- the solid (hexball.py) ----------

function icosahedron() {
  let v = [];
  for (const a of [-1, 1]) for (const b of [-PHI, PHI]) v.push([0, a, b], [a, b, 0], [b, 0, a]);
  v = v.map((p) => mul(p, 1 / len(v[0])));
  let edge = Infinity;
  for (let j = 1; j < 12; j++) edge = Math.min(edge, len(sub(v[0], v[j])));
  const near = (i, j) => Math.abs(len(sub(v[i], v[j])) - edge) < 1e-6;
  const faces = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    if (near(i, j) && near(j, k) && near(i, k)) faces.push([i, j, k]);
  }
  return { v, faces };
}

/** Points round their centre, counterclockwise seen from `n`, starting where hexball.ordered does. */
function ordered(ps, n) {
  const c = mean(ps);
  let u = sub(ps[0], c);
  u = norm(sub(u, mul(n, dot(u, n))));
  const w = cross(n, u);
  const ang = ps.map((p) => Math.atan2(dot(sub(p, c), w), dot(sub(p, c), u)));
  return ps.map((p, i) => [ang[i], p]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const { v: VERTS, faces: FACES } = icosahedron();
const TILES = FACES.map(([a, b, c]) => {
  const ps = [];
  for (const [p, q] of [[a, b], [b, c], [c, a]]) {
    const d = sub(VERTS[q], VERTS[p]);
    ps.push(add(VERTS[p], mul(d, CUT)), add(VERTS[p], mul(d, 1 - CUT)));
  }
  let n = norm(cross(sub(VERTS[b], VERTS[a]), sub(VERTS[c], VERTS[a])));
  if (dot(n, mean(ps)) < 0) n = mul(n, -1);
  return ordered(ps, n);
});
const CENTRES = FACES.map((f) => mean(f.map((i) => VERTS[i])));
const NEXT = FACES.map((f) => FACES.flatMap((g, j) => (g.filter((i) => f.includes(i)).length === 2 ? [j] : [])));

/** Down a 3-fold axis, the first face looking out with a corner up (hexball.icosa_view). */
export const VIEW = (() => {
  const f = FACES[0], c = f.map((i) => VERTS[i]).reduce(add);
  const z = norm(c), up = sub(VERTS[f[0]], mul(c, 1 / 3));
  const y = norm(sub(up, mul(z, dot(up, z))));
  return [cross(y, z), y, z];
})();

// ---------- drawing (hexball.ball with mark.py's settings) ----------

let R = 222, CX = 256, CY = 256;
const to2d = (p) => [CX + p[0] * R, CY - p[1] * R];
const outward = (p) => {
  const n = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
  return dot(n, mean(p)) > 0 ? n : mul(n, -1);
};
/** How much of the focus a face gets: all of it looking straight out, as the mark's front face. */
const focus = (nz) => Math.min(1, Math.max(0, (nz - 0.9) / 0.1));

function grad(t) {
  t = Math.min(Math.max(t, 0), 1);
  for (let i = 1; i < STOPS.length; i++) {
    const [t0, c0] = STOPS[i - 1], [t1, c1] = STOPS[i];
    if (t <= t1) return mix(rgb(c0), rgb(c1), (t - t0) / (t1 - t0));
  }
  return rgb(STOPS[STOPS.length - 1][1]);
}
function rgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); }
function hex(c) { return "#" + c.map((x) => Math.min(255, Math.max(0, Math.round(x))).toString(16).padStart(2, "0").toUpperCase()).join(""); }
function shade(base, n) {
  const lam = Math.max(dot(n, LIGHT), 0);
  const c = mix(base, NAVY, (1 - lam) * SHADE);
  return mix(c, WHITE, (Math.max(lam - 0.8, 0) / 0.2) * 0.18);
}
const f1 = (x) => x.toFixed(1);
function rounded(ps, r) {
  let d = "";
  for (let i = 0; i < ps.length; i++) {
    const p0 = ps[(i + ps.length - 1) % ps.length], p1 = ps[i], p2 = ps[(i + 1) % ps.length];
    const l0 = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]), l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const e = Math.min(l0, l2) * r;
    const a = [p1[0] + (p0[0] - p1[0]) / l0 * e, p1[1] + (p0[1] - p1[1]) / l0 * e];
    const b = [p1[0] + (p2[0] - p1[0]) / l2 * e, p1[1] + (p2[1] - p1[1]) / l2 * e];
    d += `${i ? "L" : "M"}${f1(a[0])},${f1(a[1])}Q${f1(p1[0])},${f1(p1[1])} ${f1(b[0])},${f1(b[1])}`;
  }
  return d + "Z";
}

/** The tiles' outlines under the turn `m` (applied after VIEW), each face's 2D corners or null. */
function corners(m, gap, cull = CULL) {
  const rot = compose(m, VIEW);
  return TILES.map((tile) => {
    const p = tile.map((q) => apply(rot, q));
    const n = outward(p);
    if (n[2] <= cull) return null;
    const c = mean(p), k = gap * (1 + (FOCUS[1] - 1) * focus(n[2]));
    // Inset about the face's centre and grow by its focus, as ball() does both about the same point.
    return { n, pts: p.map((q) => to2d(add(c, mul(sub(q, c), k)))) };
  });
}

// The mark stands 480 tall in its 512 box (mark.py fit()).
(() => {
  const ps = corners(IDENTITY(), GAP.mark, 0.1).filter(Boolean).flatMap((t) => t.pts)
    .map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  const s = 480 / (Math.max(...ys) - Math.min(...ys));
  R = 222 * s;
  CX = 256 - ((Math.max(...xs) + Math.min(...xs)) / 2 - 256) * s;
  CY = 256 - ((Math.max(...ys) + Math.min(...ys)) / 2 - 256) * s;
})();
function IDENTITY() { return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; }

// Each face keeps the colour it has in the mark: the gradient along the diagonal, stretched over the
// faces seen (hexball.spread, tint). The face opposite one seen gets the far end's colour, so
// faces coming round from the back carry on the gradient.
const TINTS = (() => {
  const d = CENTRES.map((c) => apply(VIEW, c)).map((m) => ({ m, s: to2d(m)[0] + to2d(m)[1] }));
  const seen = d.filter((x) => x.m[2] > 0.02).map((x) => x.s);
  const lo = Math.min(...seen), hi = Math.max(...seen);
  return d.map((x) => grad(0.03 + ((x.s - lo) / (hi - lo)) * 0.94));
})();

/** The faces seen under the turn `m`: [{ face, d, fill }], each a path of the 512 box. */
export function frame(m = IDENTITY(), gap = GAP.mark) {
  return corners(m, gap).flatMap((t, i) => {
    if (!t) return [];
    const w = focus(t.n[2]);
    const fill = hex(mix(shade(TINTS[i], t.n), mix(TINTS[i], WHITE, FOCUS[0]), w));
    return [{ face: i, d: rounded(t.pts, CORNER), fill }];
  });
}

// ---------- moving ----------

const easeCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easeSine = (t) => (1 - Math.cos(Math.PI * t)) / 2;

/** The face looking most straight out under `m`. */
function front(m) {
  const rot = compose(m, VIEW);
  let best = 0, z = -2;
  CENTRES.forEach((c, i) => { const p = apply(rot, c); if (p[2] > z) (z = p[2]), (best = i); });
  return best;
}

/** `m` turned about the line of sight so that face `f` has a corner straight up (hexball.apex_up). */
function cornerUp(m, f) {
  const rot = compose(m, VIEW), p = FACES[f].map((i) => apply(rot, VERTS[i])), c = mean(p);
  const turns = p.map((q) => {
    const a = Math.PI / 2 - Math.atan2(q[1] - c[1], q[0] - c[0]);
    return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  });
  return compose(sight(turns.reduce((x, y) => (Math.abs(y) < Math.abs(x) ? y : x))), m);
}

/** Rolling from `m` over an edge onto face `to`, which ends looking out with a corner up. */
export function roll(m, to) {
  const g = apply(compose(m, VIEW), CENTRES[to]);
  const end = cornerUp(compose(about(cross(g, [0, 0, 1]), Math.acos(Math.min(1, g[2] / len(g)))), m), to);
  return { kind: "roll", to, ms: 560, rest: 420, at: (t) => slerp(m, end, easeCubic(t)), end };
}

/**
 * Turning from `m` like a wheel by `thirds` thirds of a turn, `dir` 1 (anticlockwise) or -1. The
 * line of sight is a 3-fold axis at rest, so each third ends at rest again.
 */
export function wheel(m = IDENTITY(), thirds = 1, dir = 1, ms = [0, 900, 1500, 2000][thirds], ease = easeSine) {
  const a = (2 * Math.PI / 3) * thirds * dir;
  return { kind: "wheel", ms, rest: 650, at: (t) => compose(sight(a * ease(t)), m), end: compose(sight(a), m) };
}

/**
 * The moves after `m`, endless: a wheel of one to three thirds, or one to three rolls onto faces
 * next to the one in front (never straight back), picked at random, never two wheels running. `random` is Math.random
 * or a stand-in for tests.
 */
export function* moves(m = IDENTITY(), { reduced = false, random = Math.random } = {}) {
  if (reduced) for (;;) yield { ...wheel(m, 3, 1, 12000, (t) => t), rest: 0 };
  let last = "roll", prev = -1;
  for (;;) {
    if (last === "roll" && random() < 0.4) {
      const w = wheel(m, 1 + Math.floor(random() * 3), random() < 0.5 ? 1 : -1);
      yield w;
      m = w.end;
      last = "wheel";
      continue;
    }
    const n = 1 + Math.floor(random() * 3);
    for (let k = 0; k < n; k++) {
      const here = front(m), next = NEXT[here].filter((j) => j !== prev);
      const r = roll(m, next[Math.floor(random() * next.length)]);
      if (k === n - 1) r.rest += 250;
      yield r;
      prev = here;
      m = r.end;
    }
    last = "roll";
  }
}

// ---------- the page ----------

/** Draws the mark in `svg` and moves it until `alive()` says to stop. */
export function start(svg, { gap = GAP.mark, alive = () => svg.isConnected, reduced = false } = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const paths = FACES.map(() => svg.appendChild(document.createElementNS(ns, "path")));
  svg.querySelector("use")?.remove();
  const draw = (m) => {
    const seen = new Map(frame(m, gap).map((t) => [t.face, t]));
    paths.forEach((p, i) => {
      const t = seen.get(i);
      if (!t) return p.setAttribute("d", "");
      p.setAttribute("d", t.d);
      p.setAttribute("fill", t.fill);
    });
  };
  const seq = moves(IDENTITY(), { reduced });
  // A rest first, while the loader fades in. `t0` is when the move (or the rest) began.
  let move = null, rest = 300, t0 = null, last = null;
  draw(IDENTITY());
  const tick = (now) => {
    if (!alive()) return;
    t0 ??= now;
    // Behind a minimized window frames stop; carry on from where it was instead of jumping.
    if (last !== null && now - last > 200) t0 += now - last - 16;
    last = now;
    if (!move) {
      if (now - t0 >= rest) (move = seq.next().value), (t0 = now);
    } else {
      const t = Math.min(1, (now - t0) / move.ms);
      draw(move.at(t));
      if (t === 1) (rest = move.rest), (move = null), (t0 = now);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

if (typeof document !== "undefined") {
  const svg = document.getElementById("wait-mark");
  const wait = document.getElementById("wait");
  if (svg && wait) {
    start(svg, {
      alive: () => wait.isConnected && !wait.classList.contains("lost"),
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  }
}
