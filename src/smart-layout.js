// Smart layout for a page on the free grid (docs/ui/free-grid-layout.md): every widget gets a
// place and a size from what its content needs, in this order of what matters. A later one never
// outweighs an earlier one, however much of it there is:
//   1. Fixed widgets keep the size they were given.
//   2. Content: nothing is cut off; what must be given up is given up where it matters least
//      (loss × the widget's priority p: a news list loses items long before a clock face loses
//      anything). Small losses (a footer-like part, the last fifth of a list) are not counted
//      here but in 3.
//   3. No room wasted: a widget takes the fewest cells that show all it has, the page the fewest
//      rows; a small loss weighs as some empty cells.
//   4. Tidy: column widths on ¼ ⅓ ½ of the page, even rows, two side by side split in half,
//      widgets at the width they were made for.
//   5. Widgets stay near where they were. After one widget is resized this comes right after 2:
//      the rest of the page moves as little as it can.
// The page is cut into columns whose widths add up to 24 (on a page of 36 or 48 cells, up to
// them: what the widgets do not need is left free at the right); each column is a stack of rows, a row
// holding one widget or two side by side; widgets keep their reading order. For a page height H
// the best cut is found exactly by dynamic programming, so every column ends on row H: no holes,
// the bottoms line up. Each level weighs 10 000× the next, so the sum compares level by level.

import { CELLS, COLS, heightClass, widthClass } from "./grid.js";

/** What dropping a part loses, by its keep (glyx-sdk.js data-keep): a footer little, a chart more. */
const PART_LOSS = (keep) => 0.15 * keep;
/** Small losses: parts with keep up to SMALL_KEEP, and a list's last items up to SMALL_SHARE of them (one at least). */
const SMALL_KEEP = 2, SMALL_SHARE = 0.2;
/** What a card loses showing its one-line layout in place of the rest: as much as a whole list. */
const LINE_LOSS = 1;
const T_FIX = 1e12, T_LOSS = 1e8, T_ROOM = 1e4, T_TIDY = 10;
/**
 * A size the plugin has no layout for (not one of its shapes) shows the layout below it over an
 * empty band. A fixed widget that must give way takes one of its shapes before any such size (it
 * costs as OFF_SHAPE_CELLS cells of change more): Vocabulary 6×8 went to 3×8 and floated in it.
 * Any other widget takes one unless it would lose more than OFF_SHAPE_LOSS of its content.
 */
const OFF_SHAPE_CELLS = 10, OFF_SHAPE_LOSS = 30;
/** A small loss costs as many empty cells as SMALL_CELLS × p × loss: a 13th headline (p 1) about 2. */
const SMALL_CELLS = 20;
/** Column widths that line up with ¼, ⅓ and ½ of the page. */
const NEAT = new Set([6, 8, 12, 16, 18, 24]);
const WIDTHS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 24];

/**
 * A widget as the layout sees it:
 *   { id, x, y, w, h, fixed, p (1–3), minW, maxW (hard), fillW (widest its content fills),
 *     prefW (the width it was made for), shapes ([[w, h]] it has a layout for; none: any),
 *     profile(w) }
 * profile(w) → { full: rows for all of it, parts: [{ name, keep, rows }] it can give up,
 *                list: { items, per: rows each } | null, short: rows its short layout starts at
 *                (below, its one-line layout) | null }, at w cells.
 */

/**
 * How a widget's content sits in w × h, fitted the way the SDK fits a page (glyx-sdk.js
 * fitPage): list items go first (a list keeps one), then parts, least needed first.
 * loss: what is lost (0 when all shows, Infinity when even that does not fit: content cut off);
 * small: the part of it that counts as small.
 */
export function fitOf(it, w, h) {
  const pr = it.profile(w);
  const parts = [...pr.parts].sort((a, b) => a.keep - b.keep);
  const out = { need: pr.full, empty: Math.max(0, h - pr.full), dropped: [], shown: pr.list?.items, of: pr.list?.items, loss: 0, small: 0, clip: 0 };
  if (h >= pr.full) return out;
  // Lower than its short layout starts (pr.short), the card shows its one-line layout, made for
  // 2 rows, whatever else would fit: the rest is lost and rows past 2 are empty. Else a 3-row card
  // was taken to show its short layout, and showed one line over an empty row.
  if (pr.short && h < pr.short) return { ...out, need: 2, empty: h - 2, dropped: ["all but its one-line layout"], shown: 0, loss: LINE_LOSS, line: true };
  let rows = pr.full, lost = 0, small = 0;
  for (let d = 0; d <= parts.length; d++) {
    if (d) {
      const pt = parts[d - 1];
      rows -= pt.rows;
      lost += PART_LOSS(pt.keep);
      if (pt.keep <= SMALL_KEEP) small += PART_LOSS(pt.keep);
      out.dropped.push(pt.name);
    }
    if (rows <= h + 1e-9) return { ...out, loss: lost, small };
    if (pr.list?.items > 1 && rows - (pr.list.items - 1) * pr.list.per <= h + 1e-9) {
      const cut = Math.ceil((rows - h) / pr.list.per - 1e-9);
      const free = Math.max(1, Math.floor(pr.list.items * SMALL_SHARE));
      return { ...out, shown: pr.list.items - cut, loss: lost + cut / pr.list.items, small: small + Math.min(cut, free) / pr.list.items };
    }
  }
  return { ...out, loss: Infinity, clip: rows - h };
}

/** The cost of widget `it` at w × h, level by level. */
function wcost(it, w, h) {
  // Given a tier (tierLayout): one of its shapes, the usual one first, or nothing.
  if (it.allowed) {
    const k = it.allowed.findIndex(([aw, ah]) => aw === w && ah === h);
    return k < 0 ? Infinity : T_TIDY * k;
  }
  if (it.fix) {
    // A fixed size may give way when nothing else fits, but never past the plugin's limits, nor
    // stay past them: a grid of news cards saved at 3 cells (its least is 6) showed them cut at
    // the right.
    if ((it.minW && w < it.minW) || (it.maxW && w > it.maxW)) return Infinity;
    const moved = Math.abs(w - it.fix[0]) + Math.abs(h - it.fix[1]);
    // Kept (before a widget just resized): its size or nowhere.
    if (moved && it.kept) return Infinity;
    return moved ? T_FIX * (moved + (offShape(it, w, h) ? OFF_SHAPE_CELLS : 0)) : 0;
  }
  // Narrower than 5 cells only when the user fixed it so: a mini is a choice, not a fallback.
  if (w < Math.max(it.minW, 5) || w > it.maxW) return Infinity;
  const f = fitOf(it, w, h);
  // Content cut off is the worst of level 2, but not impossible: a page of fixed sizes that
  // leaves no other way cuts content rather than change a size the user chose.
  // Empty cells: rows past the content, and cells past the widest it fills. Rows under a one-line
  // layout count twice: a blank band inside a card looks broken, one at a column's foot (which
  // costs as its cells) is the page's margin.
  const empty = w * Math.max(0, h - f.need) * (f.line ? 2 : 1) + Math.max(0, w - it.fillW) * h;
  // Loss grows faster than it adds up (loss × (1 + loss)), so it is shared out: three lists each
  // showing most of their items before one showing a single item.
  const real = f.loss - f.small;
  const cost = f.loss === Infinity
    ? T_LOSS * it.p * 20 * (1 + f.clip / f.need)
    : T_LOSS * it.p * real * (1 + real) + T_ROOM * (empty + SMALL_CELLS * it.p * f.small) + T_TIDY * ((h % 2 ? 1 : 0) + Math.abs(w - it.prefW) / 2);
  // After a resize the others are measured against how they are now: worse costs, better earns
  // nothing, so they stay as they are unless they must make room.
  const all = cost + (offShape(it, w, h) ? T_LOSS * OFF_SHAPE_LOSS : 0);
  return it.base ? Math.max(0, all - it.base) : all;
}

/** Whether w × h is not one of the sizes widget `it` has a layout for. */
const offShape = (it, w, h) => it.shapes?.length > 0 && !it.shapes.some(([sw, sh]) => sw === w && sh === h);

/** Rows a widget may take: its fixed rows (or, giving way, its shapes' heights), or from 2 to a
    little past all its content. */
const hRange = (it) => {
  if (it.allowed) return [Math.min(...it.allowed.map(([, h]) => h)), Math.max(...it.allowed.map(([, h]) => h))];
  if (!it.fix) return [2, Math.ceil(it.profile(it.minW).full) + 8];
  // Kept (above or left of a widget just resized): its own rows only, none of its other sizes.
  if (it.kept) return [it.fix[1], it.fix[1]];
  const hs = [it.fix[1], ...(it.shapes || []).map(([, h]) => h)];
  return [Math.min(...hs), Math.max(...hs)];
};

/**
 * The best cut of the page (or a band `cells` wide) into columns for height H, or null when nothing
 * fits. `loose`: the columns may leave cells free at the right, which cost as a column's foot
 * does. A page of 48 cells has more of them than a few widgets fill at their widest.
 */
function slice(items, H, stay, cells, loose = false) {
  const n = items.length, col = new Map();
  const stayRows = (it, y, h) => stay * (Math.abs(y - it.was.y) + Math.abs(h - it.was.h));
  function colDP(s, c) {
    const key = s * 100 + c;
    if (col.has(key)) return col.get(key);
    const m = n - s;
    const dp = Array.from({ length: m + 1 }, () => new Float64Array(H + 1).fill(Infinity));
    const how = Array.from({ length: m + 1 }, () => new Array(H + 1));
    dp[0][0] = 0;
    for (let k = 0; k < m; k++) {
      for (let r = 0; r < H; r++) {
        const base = dp[k][r];
        if (base === Infinity) continue;
        const a = items[s + k], b = items[s + k + 1];
        const [lo, hi] = hRange(a);
        for (let h = lo; h <= hi && r + h <= H; h++) {
          const c1 = base + wcost(a, c, h) + stayRows(a, r, h);
          if (c1 < dp[k + 1][r + h]) (dp[k + 1][r + h] = c1), (how[k + 1][r + h] = { k, r, h, split: null });
          // A fixed widget narrower than the column alone on its rows, the cells beside it empty
          // (they cost as a column's foot does). Without this a 3×2 dropped under a 6-cell one
          // could only be stretched or paired, so it went back where it came from.
          // A widget given a tier does the same at its tier's widths.
          for (const fw of a.allowed ? new Set(a.allowed.map(([aw]) => aw)) : [a.fix?.[0]]) {
            if (!(fw < c)) continue;
            const c3 = base + wcost(a, fw, h) + stayRows(a, r, h) + T_ROOM * (c - fw) * h + T_TIDY * 2;
            if (c3 < dp[k + 1][r + h]) (dp[k + 1][r + h] = c3), (how[k + 1][r + h] = { k, r, h, split: null, w: fw });
          }
          if (!b) continue;
          // Two side by side: halves, 6 or 8 cells and the rest, or a fixed one's width.
          for (const x of new Set([c / 2, 6, 8, c - 6, c - 8, a.fix?.[0], b.fix ? c - b.fix[0] : undefined])) {
            if (!(x >= 3 && c - x >= 3) || x % 1) continue;
            const c2 = base + wcost(a, x, h) + wcost(b, c - x, h) + stayRows(a, r, h) + stayRows(b, r, h) + T_TIDY * (x === c / 2 ? 0 : 1);
            if (c2 < dp[k + 2][r + h]) (dp[k + 2][r + h] = c2), (how[k + 2][r + h] = { k, r, h, split: x });
          }
        }
      }
    }
    // A column may end above the page's bottom, the rows left empty: with fixed heights that do
    // not add up, that beats stretching a widget far past its content. Empty cells cost as the
    // rows a widget would get past its content; a ragged bottom costs a little more.
    const cost = [], end = [];
    for (let k = 0; k <= m; k++) {
      let best = dp[k][H], at = H;
      for (let r = 0; r < H; r++) {
        const v = dp[k][r] + T_ROOM * c * (H - r) + T_TIDY * 2;
        if (v < best) (best = v), (at = r);
      }
      cost.push(best);
      end.push(at);
    }
    const res = { cost, end, how };
    col.set(key, res);
    return res;
  }
  const best = Array.from({ length: n + 1 }, () => new Float64Array(cells + 1).fill(Infinity));
  const back = Array.from({ length: n + 1 }, () => new Array(cells + 1));
  best[0][0] = 0;
  const widths = [...new Set([...WIDTHS, cells, ...items.filter((i) => i.fix).map((i) => i.fix[0])])].filter((c) => c <= cells);
  for (let s = 0; s < n; s++) {
    for (let x = 0; x < cells; x++) {
      if (best[s][x] === Infinity) continue;
      for (const c of widths) {
        if (x + c > cells) continue;
        const { cost } = colDP(s, c);
        let move = NEAT.has(c) ? 0 : 2 * T_TIDY;
        for (let e = s + 1; e <= n; e++) {
          // A fixed widget narrower than the column may keep its width in it.
          const it = items[e - 1], w = it.fix && it.fix[0] < c ? it.fix[0] : c;
          move += stay * (Math.abs(x - it.was.x) + Math.abs(w - it.was.w));
          const v = best[s][x] + cost[e - s] + move;
          if (v < best[e][x + c]) (best[e][x + c] = v), (back[e][x + c] = { s, x, c });
        }
      }
    }
  }
  let total = best[n][cells], right = cells;
  if (loose) for (let x = 1; x < cells; x++) {
    const v = best[n][x] + T_ROOM * (cells - x) * H;
    if (v < total) (total = v), (right = x);
  }
  if (total === Infinity) return null;
  const out = [];
  for (let e = n, x = right; e > 0; ) {
    const { s, x: x0, c } = back[e][x];
    const { how, end } = colDP(s, c);
    for (let k = e - s, r = end[e - s]; k > 0; ) {
      const st = how[k][r];
      if (st.split === null) {
        // One narrower than its column sits on the side nearer where it was.
        const it = items[s + st.k], w = st.w ?? c;
        out.push({ id: it.id, x: w < c && it.was.x >= x0 + (c - w) / 2 ? x0 + c - w : x0, y: st.r, w, h: st.h });
      }
      else out.push({ id: items[s + st.k].id, x: x0, y: st.r, w: st.split, h: st.h }, { id: items[s + st.k + 1].id, x: x0 + st.split, y: st.r, w: c - st.split, h: st.h });
      k = st.k;
      r = st.r;
    }
    e = s;
    x = x0;
  }
  return { out, cost: total, H };
}

/** `list` cut along x (`across` false) or y where no widget crosses the line: the groups in order. */
function cut(list, across) {
  const [at, len] = across ? ["y", "h"] : ["x", "w"];
  const sorted = [...list].sort((a, b) => a[at] - b[at] || (across ? a.x - b.x : a.y - b.y));
  const groups = [];
  let end = -Infinity;
  for (const it of sorted) {
    if (it[at] >= end) groups.push([]);
    groups.at(-1).push(it);
    end = Math.max(end, it[at] + it[len]);
  }
  return groups;
}

/**
 * Reading order: the page's columns are where no widget crosses a line down the page; in each,
 * its rows where none crosses a line across; in each row its columns again, and so on; left to
 * right, top to bottom. A band of two columns over a widget spanning both (Tech news under
 * Claude and System) reads down the first column, then the second, then the wide one: read row
 * by row it went Clock, System, Claude…, and a resize sent System into Claude's column.
 */
function readingOrder(items) {
  const order = (list, across) => {
    if (list.length < 2) return list;
    for (const dir of [across, !across]) {
      const groups = cut(list, dir);
      if (groups.length > 1) return groups.flatMap((g) => order(g, !dir));
    }
    // Overlapping places (none in a laid-out page): by row, then from the left.
    return [...list].sort((a, b) => a.y - b.y || a.x - b.x);
  };
  return order(items, false);
}

/** Bottom row of a placed page. */
export const rowsOf = (items) => (items.length ? Math.max(...items.map((it) => it.y + it.h)) : 0);

/**
 * Lays a page out. Returns [{ id, x, y, w, h }] in the order of `items`, or null when nothing
 * fits (a page of `rows` rows too small even for the fixed widgets).
 *   rows: the page's height for a page that fits the screen; 0 for a dynamic page.
 *   change: one widget was just resized, so the others stay where they are (level 3') and the
 *     page keeps its height when it can.
 *   changed: the id of that widget. On a page that fits the screen, the widgets under it move
 *     down when the page still fits; else only its band of columns (where no widget crosses a
 *     line down the page) is laid out again, the rest staying as it is (the whole page when no
 *     line cuts it). Before, the whole page was laid out at once: ChatGPT made two
 *     rows taller in its column sent Lịch âm into another, System down and the timers across.
 *     The widgets wholly above or wholly left of it keep their size: what gives way is under it
 *     or right of it, in its band. When that cannot make room, the widgets under it stay pushed
 *     down and the page is taller than the screen (the shell then asks whether it may scroll);
 *     the page is no longer laid out again as a whole, which moved widgets across it.
 *     On a dynamic page of more than 24 cells too, whatever its height: cells it has free between
 *     widgets are left so, where cutting it into columns would close them.
 *   cols: the page's cells across.
 * Yields to the event loop between page heights (a dynamic page tries a few dozen).
 */
export async function smartLayout(items, { rows = 0, change = false, changed = null, cols = COLS } = {}) {
  if (!items.length) return [];
  // Profiles are asked for again and again: kept per width.
  const order = readingOrder(items).map((it) => {
    const memo = new Map();
    const profile = (w) => (memo.has(w) ? memo.get(w) : memo.set(w, it.profile(w)).get(w));
    return { ...it, profile, fix: it.fixed ? [it.w, it.h] : null, was: { x: it.x, y: it.y, w: it.w, h: it.h } };
  });
  if (change) for (const it of order) if (!it.fix) it.base = wcost(it, it.w, it.h);
  // Moving a widget: after a resize, a row or a cell costs more than any room it saves (level 3);
  // otherwise it only tells apart layouts equal on everything else.
  const stay = change ? T_ROOM * cols : T_TIDY / 2;
  const dense = cols > CELLS;
  const me = changed != null && (rows || dense) ? order.find((it) => it.id === changed) : null;
  if (me) {
    const settled = placeAll([...settleAround(order, me).values()], cols);
    const at = new Map(settled.map((r) => [r.id, r]));
    const done = () => items.map((it) => at.get(it.id));
    if (!rows || rowsOf(settled) <= rows) return done();
    // Resizing a widget never resizes the ones before it on the page: those wholly above it or
    // wholly left of it keep their size, so a card made taller at the bottom right does not
    // shrink the clock at the top left. They may still move, as fixed widgets do.
    const mine = at.get(changed);
    for (const it of order) {
      const r = at.get(it.id);
      if (it.id !== changed && (r.y + r.h <= mine.y || r.x + r.w <= mine.x)) (it.fix = [r.w, r.h]), (it.kept = true);
    }
    // Its band of columns gives way (the whole page when no line cuts it); when it cannot
    // while the widgets before it keep their size, the page grows past the screen rather than
    // be laid out again: a full re-layout moved widgets across the page.
    const band = cut(settled, false).find((g) => g.some((r) => r.id === changed));
    const x0 = Math.min(...band.map((r) => r.x)), cells = Math.max(...band.map((r) => r.x + r.w)) - x0;
    const inBand = new Set(band.map((r) => r.id));
    const sub = readingOrder(order.filter((it) => inBand.has(it.id)).map((it) => ({ ...it, ...at.get(it.id) })))
      .map((it) => ({ ...it, x: it.x - x0, was: { ...it.was, x: it.was.x - x0 } }));
    const r = slice(sub, rows, stay, cells, dense);
    if (r) for (const p of r.out) at.set(p.id, { ...p, x: p.x + x0 });
    return done();
  }
  const rowCost = (H) => T_ROOM * (cols / 2) * H;
  let heights;
  if (rows) heights = [[rows, 0]];
  else if (change) {
    const H0 = rowsOf(items);
    // Shorter by a little, or taller by as much as the widgets below need to move down.
    heights = Array.from({ length: 13 }, (_, i) => i - 2).map((d) => [H0 + d, rowCost(H0 + d)]).filter(([H]) => H >= 2);
  } else {
    // Around what the content needs at the least: a row of page costs half a row of empty cells,
    // so the shortest page wins unless it wastes more.
    const area = order.reduce((n, it) => n + (it.fix ? it.fix[0] * it.fix[1] : it.minW * it.profile(it.minW).full), 0);
    const h0 = Math.ceil(area / cols);
    // Few widgets beside each other on many cells: at least as tall as the tallest needs.
    const tall = dense ? Math.max(...order.map((it) => (it.fix ? it.fix[1] : Math.ceil(it.profile(it.prefW).full)))) : 0;
    heights = [];
    for (let H = Math.max(2, Math.floor(h0 * 0.6)); H <= Math.max(tall, Math.ceil(h0 * 1.3)) + 2; H++) heights.push([H, rowCost(H)]);
  }
  let best = null;
  for (const [H, extra] of heights) {
    const r = slice(order, H, stay, cols, dense);
    if (r && (!best || r.cost + extra < best.cost + best.extra)) best = { ...r, extra };
    if (heights.length > 1) await new Promise((done) => setTimeout(done));
  }
  if (!best) return null;
  return items.map((it) => best.out.find((o) => o.id === it.id));
}

/** The tiers Smart layout gives widgets (docs/widget-sizes.md §3.1), largest first: each one's shapes, the usual one first. */
const TIER_SHAPES = [["medium", [[6, 8], [12, 4], [24, 2]]], ["small", [[6, 4], [12, 2]]], ["tiny", [[6, 2], [3, 4]]], ["mini", [[3, 2]]]];
const MEDIUM_AREA = 48;

/**
 * Smart layout by tiers: the page is `rows` tall (one screen; up to `screens` of them when it
 * does not fit one) and every Auto widget takes a shape of a size tier. Fixed widgets keep their
 * size. As many widgets as fit are medium, the most important first (manifest priority, then
 * reading order); the rest are small. When even that does not fit, the least important go down
 * a tier at a time, every widget small before any goes tiny, down to the `floor` tier (index in
 * TIER_SHAPES). A widget only takes shapes it has a layout for, within its limits (minW, maxW,
 * minH, maxH, shapes). The page is then cut into columns as smartLayout does, in reading order.
 * Returns { places: [{ id, x, y, w, h }] in the order of `items`, rows }, or null when nothing
 * fits. fillGaps then grows the widgets into what is left.
 */
export async function tierLayout(items, { rows, screens = 1, floor = TIER_SHAPES.length - 1, cols = COLS } = {}) {
  if (!items.length) return { places: [], rows };
  const order = readingOrder(items).map((it, i) => {
    const memo = new Map();
    const profile = (w) => (memo.has(w) ? memo.get(w) : memo.set(w, it.profile(w)).get(w));
    return { ...it, i, profile, fix: it.fixed ? [it.w, it.h] : null, was: { x: it.x, y: it.y, w: it.w, h: it.h } };
  });
  const auto = order.filter((it) => !it.fix);
  for (const it of auto) {
    const ok = ([w, h]) => w >= (it.minW ?? 3) && w <= (it.maxW ?? CELLS) && h >= (it.minH ?? 2) && h <= (it.maxH ?? 60)
      && (!it.shapes?.length || it.shapes.some(([a, b]) => a === w && b === h));
    it.ladder = TIER_SHAPES.slice(0, floor + 1).map(([, s], t) => ({ t, shapes: s.filter(ok) })).filter((l) => l.shapes.length);
    // No medium shape but larger ones (TV: 6×4, 12×8, 12×16): its smallest larger one stands for
    // medium. Else its medium was its small 6×4, stretched to a 6×16 column the video sat in.
    if (it.ladder[0]?.t !== 0 && it.shapes?.length) {
      const big = it.shapes.filter((s) => ok(s) && s[0] * s[1] > MEDIUM_AREA && s[0] * s[1] < CELLS * 16);
      const least = Math.min(...big.map(([w, h]) => w * h));
      if (big.length) it.ladder.unshift({ t: 0, shapes: big.filter(([w, h]) => w * h === least) });
    }
    // None of them (a plugin made only for larger shapes): its smallest shape.
    if (!it.ladder.length) {
      const s = [...(it.shapes || [])].sort((a, b) => a[0] * a[1] - b[0] * b[1])[0] || [Math.max(6, it.minW ?? 6), Math.max(4, it.minH ?? 4)];
      it.ladder = [{ t: 0, shapes: [s] }];
    }
  }
  // Most important first.
  const rank = [...auto].sort((a, b) => (b.p ?? 2) - (a.p ?? 2) || a.i - b.i);
  const fixedArea = order.reduce((n, it) => n + (it.fix ? it.fix[0] * it.fix[1] : 0), 0);
  const below = (it) => Math.max(0, it.ladder.findIndex((l) => l.t >= 1));
  function* plans() {
    // k mediums to the k most important, the rest a tier down.
    for (let k = rank.length; k >= 0; k--) yield new Map(rank.map((it, j) => [it, j < k ? 0 : below(it)]));
    // Then a tier down at a time: the largest first, of those the least important.
    const lv = new Map(rank.map((it) => [it, below(it)]));
    for (;;) {
      let pick = null;
      for (const it of rank) {
        if (lv.get(it) >= it.ladder.length - 1) continue;
        if (!pick || it.ladder[lv.get(it)].t <= pick.ladder[lv.get(pick)].t) pick = it;
      }
      if (!pick) return;
      lv.set(pick, lv.get(pick) + 1);
      yield new Map(lv);
    }
  }
  const stay = T_TIDY / 2;
  for (let n = 1; n <= screens; n++) {
    const H = rows * n;
    let fallback = null;
    for (const plan of plans()) {
      const area = auto.reduce((a, it) => a + Math.min(...it.ladder[plan.get(it)].shapes.map(([w, h]) => w * h)), fixedArea);
      if (area > H * cols) continue;
      for (const it of auto) it.allowed = it.ladder[plan.get(it)].shapes;
      const r = slice(order, H, stay, cols, cols > CELLS);
      await new Promise((done) => setTimeout(done));
      if (!r) continue;
      const places = items.map((it) => r.out.find((o) => o.id === it.id));
      // A fixed widget that had to give way: only when no plan keeps them all.
      if (r.cost < T_FIX) return { places, rows: H };
      fallback ||= { places, rows: H };
    }
    if (fallback) return fallback;
  }
  return null;
}

/** What a layout shows: rows, widgets with content cut off, items and parts hidden, empty share. */
export function report(items, placed) {
  const at = new Map(placed.map((p) => [p.id, p]));
  const rows = rowsOf(placed);
  let cut = 0, hidden = 0, empty = 0;
  for (const it of items) {
    const p = at.get(it.id);
    if (!p) continue;
    const f = fitOf(it, p.w, p.h);
    if (f.clip) cut++;
    hidden += (f.of ? f.of - f.shown : 0) + f.dropped.length;
    empty += p.w * f.empty;
  }
  return { rows, cut, hidden, empty: rows ? empty / (rows * COLS) : 0 };
}

/**
 * A profile from what the SDK measured (main.js measureWidget): rows for all of it, the lists
 * taken as one (items, rows each), and the parts it can give up. Widths that were not measured
 * use the nearest one measured. `fallback` rows when nothing was.
 */
export function measuredProfile(measured, fallback) {
  const byCells = new Map((measured || []).map((m) => [m.cells, m]));
  const cells = [...byCells.keys()].sort((a, b) => a - b);
  return (w) => {
    if (!cells.length) return { full: fallback, parts: [], list: null };
    const near = cells.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
    const m = byCells.get(near);
    const items = m.lists.reduce((n, l) => n + l.items, 0);
    const per = items ? m.lists.reduce((n, l) => n + l.items * l.rowsEach, 0) / items : 0;
    const parts = m.parts.map((p, i) => ({ name: p.part || `part ${i + 1}`, keep: p.keep, rows: p.rows }));
    // What the page leaves out on its own as a short card is a small loss, the first to go.
    if (m.compact && m.compact < m.rows) parts.push({ name: "its short layout", keep: 1, rows: m.rows - m.compact });
    return { full: m.rows, parts, list: items ? { items, per } : null, short: m.short ?? null };
  };
}

/**
 * The widest a widget's content still uses: past it, all of it needs no fewer rows. From a
 * profile and the widths it was measured at.
 */
export function fillWidth(profile, widths) {
  const sorted = [...widths].sort((a, b) => a - b);
  const last = profile(sorted.at(-1)).full;
  return sorted.find((w) => profile(w).full <= last) ?? sorted.at(-1);
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * A page `rows` tall with no gaps: each widget grows into the empty cells under it (to the next
 * widget or the page's foot), then beside it, within its limits; one with shapes only to the
 * largest of them that fits there and is no smaller than it is (`loose`: the largest size in the
 * width and height class of one of them; what it cannot fill is left empty). Top to bottom, left
 * to right, twice, so a widget can take the room one before it left. places: [{ id, x, y, w, h }];
 * limits: [{ max: [w, h], shapes: [[w, h]], loose }] in the same order. Returns new places, same order.
 */
export function fillGaps(places, rows, limits = []) {
  const out = places.map((p) => ({ ...p }));
  const free = (r, self) => r.x + r.w <= COLS && r.y + r.h <= rows && !out.some((o) => o !== self && overlaps(r, o));
  const order = out.map((r, i) => [r, limits[i] || {}]).sort(([a], [b]) => a.y - b.y || a.x - b.x);
  for (let pass = 0; pass < 2; pass++) {
    for (const [r, lim] of order) {
      const maxW = lim.max?.[0] ?? CELLS, maxH = lim.max?.[1] ?? rows;
      let { w, h } = r;
      while (h < maxH && free({ ...r, h: h + 1 }, r)) h++;
      while (w < maxW && free({ ...r, w: w + 1, h }, r)) w++;
      if (lim.shapes?.length) {
        // Exactly one of its shapes, or (loose) any size in the width and height class of one,
        // which its layout for that shape fills (docs/widget-sizes.md §3.3). Past them, TV 6×4
        // went to 6×16 and showed its video small in the middle of an empty column.
        const ok = lim.loose
          ? (cw, ch) => lim.shapes.some(([sw, sh]) => widthClass(sw) === widthClass(cw) && heightClass(sh) === heightClass(ch))
          : (cw, ch) => lim.shapes.some(([sw, sh]) => sw === cw && sh === ch);
        let best = null;
        for (let cw = r.w; cw <= w; cw++) for (let ch = r.h; ch <= h; ch++) if (ok(cw, ch) && (!best || cw * ch > best[0] * best[1])) best = [cw, ch];
        if (!best) continue;
        [w, h] = best;
      }
      r.w = w;
      r.h = h;
    }
  }
  return out;
}

/**
 * Widgets around one that was just put at `still` (kept where it is): those it would overlap
 * move down, and every other one moves up rather than hang under a gap. Map id → place.
 */
export function settleAround(items, still) {
  const placed = [still];
  const out = new Map([[still.id, still]]);
  for (const it of items.filter((i) => i.id !== still.id).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const r = { ...it };
    while (r.y > 0 && !placed.some((p) => overlaps({ ...r, y: r.y - 1 }, p))) r.y--;
    let hit;
    while ((hit = placed.find((p) => overlaps(r, p)))) r.y = hit.y + hit.h;
    placed.push(r);
    out.set(r.id, r);
  }
  return out;
}

/** Where a moved widget's left edge snaps, beside the other widgets' edges: every 6 cells, and ¼ ⅓ ½ ⅔ ¾ of the page. */
const linesOf = (cols) => [...Array.from({ length: cols / 6 }, (_, i) => i * 6), ...[1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4].map((f) => Math.round(cols * f))];

/**
 * The cell a widget `w` cells wide lands on when dragged to `raw` cells from the left: a line
 * within 1.6 cells (¼ ⅓ ½ ⅔ ¾ of the page, the edges of `others` [{ x, w }]), which `at` names
 * for a guide; else the nearest cell. `free` (Alt): no snapping.
 */
export function snapLeft(raw, w, others, free = false) {
  let x = Math.round(raw);
  let at = null;
  if (!free) {
    const lines = new Set([...linesOf(COLS), COLS - w]);
    for (const o of others) lines.add(o.x).add(o.x + o.w).add(o.x + o.w - w);
    let best = 1.6;
    for (const l of lines) {
      if (l < 0 || l + w > COLS) continue;
      const d = Math.abs(l - raw);
      if (d < best) (best = d), (x = l);
    }
    if (best < 1.6) at = x;
  }
  return { x: Math.max(0, Math.min(COLS - w, x)), at };
}

/**
 * Places widgets on the grid as glyx.yml has them (docs/settings.md §3.2). One with a place keeps
 * it, moved down below a widget it would overlap and up when there is room above, so nothing
 * hangs under an empty space. One without a row (`y`), in list order, goes to the highest place
 * over its cells (from its `x`, else the first that fits). items: [{ id, x, y, w, h }], with x
 * and y null when not set; returns [{ id, x, y, w, h }] in the same order. `cols`: the page's
 * cells across.
 */
export function placeAll(items, cols = COLS) {
  const placed = [];
  const free = (r) => !placed.some((p) => overlaps(r, p));
  const out = new Map();
  const put = (r) => {
    placed.push(r);
    out.set(r.id, r);
  };
  const withRow = items.filter((it) => it.y != null).sort((a, b) => a.y - b.y || (a.x ?? 0) - (b.x ?? 0));
  for (const it of withRow) {
    const w = Math.min(cols, it.w);
    const r = { id: it.id, x: Math.max(0, Math.min(cols - w, it.x ?? 0)), y: Math.max(0, it.y), w, h: it.h };
    while (r.y > 0 && free({ ...r, y: r.y - 1 })) r.y--;
    let hit;
    while ((hit = placed.find((p) => overlaps(r, p)))) r.y = hit.y + hit.h;
    put(r);
  }
  for (const it of items.filter((i) => i.y == null)) {
    const w = Math.min(cols, it.w);
    const xs = it.x != null ? [Math.max(0, Math.min(cols - w, it.x))] : Array.from({ length: cols - w + 1 }, (_, x) => x);
    let best = null;
    for (const x of xs) {
      let y = 0;
      while (!free({ x, y, w, h: it.h })) y++;
      if (!best || y < best.y) best = { id: it.id, x, y, w, h: it.h };
    }
    put(best);
  }
  return items.map((it) => out.get(it.id));
}
