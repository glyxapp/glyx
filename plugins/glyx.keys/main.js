const STR = {
  keys: { en: "keys", vi: "phím" },
  words: { en: "words", vi: "từ" },
  Keys: { en: "Keys", vi: "Phím" },
  Words: { en: "Words", vi: "Từ" },
  both: { en: "Both", vi: "Cả hai" },
  r1d: { en: "1D", vi: "1D" },
  r1w: { en: "1W", vi: "1W" },
  r1m: { en: "1M", vi: "1M" },
  r1y: { en: "1Y", vi: "1Y" },
  rall: { en: "All", vi: "Tất cả" },
  rangeTitle1d: { en: "Today by hour", vi: "Hôm nay theo giờ" },
  rangeTitle1w: { en: "The last 7 days", vi: "7 ngày qua" },
  rangeTitle1m: { en: "The last 30 days", vi: "30 ngày qua" },
  rangeTitle1y: { en: "The last 12 months", vi: "12 tháng qua" },
  rangeTitleall: { en: "Since counting began, by month", vi: "Từ khi bắt đầu đếm, theo tháng" },
  // What the head's numbers count, by range: "keys today", "keys · 7 days".
  unit1d: { en: "{unit} today", vi: "{unit} hôm nay" },
  unit1w: { en: "{unit} · 7 days", vi: "{unit} · 7 ngày" },
  unit1m: { en: "{unit} · 30 days", vi: "{unit} · 30 ngày" },
  unit1y: { en: "{unit} · 12 months", vi: "{unit} · 12 tháng" },
  unitall: { en: "{unit} in all", vi: "{unit} từ trước tới nay" },
  vs1d: { en: " vs yesterday", vi: " so với hôm qua" },
  vsDay: { en: " vs the day before", vi: " so với hôm trước" },
  vs1w: { en: " vs the week before", vi: " so với tuần trước" },
  vs1m: { en: " vs the 30 days before", vi: " so với 30 ngày trước" },
  yesterday: { en: "yesterday", vi: "hôm qua" },
  dayBefore: { en: "the day before", vi: "hôm trước" },
  todayNav: { en: "Today", vi: "Hôm nay" },
  yesterdayNav: { en: "Yesterday", vi: "Hôm qua" },
  last7: { en: "7 days", vi: "7 ngày" },
  last30: { en: "30 days", vi: "30 ngày" },
  last12: { en: "12 months", vi: "12 tháng" },
  before: { en: "before", vi: "kỳ trước" },
  wpm: { en: "wpm", vi: "từ/phút" },
  pace: { en: "{keys} keys/min · {words} wpm", vi: "{keys} phím/phút · {words} từ/phút" },
  goalToday: { en: "Goal today", vi: "Mục tiêu hôm nay" },
  keysGoal: { en: "Keys goal", vi: "Mục tiêu phím" },
  wordsGoal: { en: "Words goal", vi: "Mục tiêu từ" },
  // A row's two values, "1,204 keys · 186 words".
  pair: { en: "{keys} keys · {words} words", vi: "{keys} phím · {words} từ" },
  ringTitle: { en: "{n} of {goal} goal", vi: "{n} trên mục tiêu {goal}" },
  // After the percentage: "61% of 2,000 goal", "61% của 2.000".
  ofGoal: { en: " of {goal} goal", vi: " của {goal}" },
  yesterdayRow: { en: "Yesterday", vi: "Hôm qua" },
  dayBeforeRow: { en: "Day before", vi: "Hôm trước" },
  average: { en: "Daily average", vi: "Trung bình mỗi ngày" },
  best: { en: "Best day", vi: "Ngày nhiều nhất" },
  bestMonth: { en: "Best month", vi: "Tháng nhiều nhất" },
  beforeRow: { en: "Period before", vi: "Kỳ trước" },
  active: { en: "Active days", vi: "Số ngày có gõ" },
  activeOf: { en: "{n} of {of}", vi: "{n}/{of}" },
  firstDay: { en: "Counting since", vi: "Bắt đầu đếm" },
  private: { en: "Only counts are kept, never which keys", vi: "Chỉ lưu số lần gõ, không lưu phím nào" },
  failed: { en: "Cannot count keys: {error}", vi: "Không đếm được phím: {error}" },
  failedShort: { en: "Cannot count keys", vi: "Không đếm được phím" },
};
const T = host.strings(STR);
const el = host.el;

/** Number formats in the app's language (host.locale), made once the host has said which. */
let formats = null;
function nf() {
  if (formats?.locale !== host.locale) {
    formats = {
      locale: host.locale,
      whole: new Intl.NumberFormat(host.locale),
      compact: new Intl.NumberFormat(host.locale, { notation: "compact", maximumFractionDigits: 1 }),
    };
  }
  return formats;
}
const num = (n) => nf().whole.format(n);
/** Whole up to 99,999, then "152K": what fits a small card. */
const short = (n) => (n < 100_000 ? num(n) : nf().compact.format(n));

/** Local midnight, `back` days before `now`, in epoch seconds. */
function midnight(back = 0, now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime() / 1000;
}

/** The first of the month `back` months before `now`, local, in epoch seconds. */
function monthStart(back = 0, now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth() - back, 1).getTime() / 1000;
}

/** Sums slots into `n` buckets; `bucketOf` maps a slot start to its bucket. */
function buckets(slots, n, bucketOf) {
  const out = new Array(n).fill(0);
  for (const [t, keys] of slots) {
    const i = bucketOf(t);
    if (i >= 0 && i < n) out[i] += keys;
  }
  return out;
}

const sumFrom = (slots, from, to = Infinity) => slots.reduce((a, [t, n]) => (t >= from && t < to ? a + n : a), 0);
const sum = (list) => list.reduce((a, b) => a + b, 0);
const hourName = (i) => `${String(i).padStart(2, "0")}:00`;

/** Marks a block with its role (docs/widget-architecture.md §3), so the SDK fits it to the size. */
function part(node, role, minH) {
  if (!node) return node;
  node.dataset.part = role;
  if (minH) node.dataset.minH = minH;
  return node;
}

const RANGES = ["1d", "1w", "1m", "1y", "all"];
const METRICS = ["keys", "words", "both"];
/** The range shown: the `range` option, else the variant's (Week: 7 days). */
const rangeOf = (cfg) => (RANGES.includes(cfg.range) ? cfg.range : host.variant === "week" ? "1w" : "1d");
const metricOf = (cfg) => (METRICS.includes(cfg.metric) ? cfg.metric : "both");

/**
 * Bars of `values` (keys, or words alone), the `current` one solid. With `pair` (words, keys
 * counted too) each column has two bars side by side, each on its own scale: added up they would
 * mean nothing, and words, a sixth of the keys or so, would be a sliver on the keys' scale. Hours
 * of one series get a tick at the same hour yesterday (`prev`); `labels`: a name under each bar,
 * else `axis` spread under the chart.
 */
function chart(values, { prev, pair, current, title, unit, prevName, axis, labels, wide }) {
  const ticks = prev && !labels && !pair;
  const max = Math.max(1, ...values, ...(ticks ? prev : []));
  const height = (v, top = max) => `${v ? Math.max(3, (v / top) * 100) : 0}%`;
  const max2 = pair ? Math.max(1, ...pair.values) : 0;
  const cols = values.map((v, i) => {
    const bar = el("i", i === current ? "now" : "");
    bar.style.height = height(v);
    const bar2 = pair ? el("i", `w${i === current ? " now" : ""}`) : null;
    if (bar2) bar2.style.height = height(pair.values[i], max2);
    const tick = ticks ? el("i", "prev") : null;
    if (tick) {
      tick.style.bottom = height(prev[i]);
      tick.style.visibility = prev[i] ? "" : "hidden";
    }
    const col = el("span", `col${i === current ? " now" : ""}`, bar, bar2, tick);
    col.title = pair
      ? `${title(i)}: ${T("pair", { keys: num(v), words: num(pair.values[i]) })}${prev ? ` · ${prevName} ${T("pair", { keys: num(prev[i]), words: num(pair.prev[i]) })}` : ""}`
      : `${title(i)}: ${num(v)} ${unit}${prev ? ` · ${prevName} ${num(prev[i])}` : ""}`;
    return col;
  });
  return el("div", `chart${wide ? " days" : ""}${pair ? " pair" : ""}`, ...cols);
}

/** The labels under a chart: one under each bar (`labels`), or a few spread along it (`axis`). */
const axisOf = ({ labels, axis, current }) => labels
  ? el("div", "axis days", ...labels.map((t, i) => el("span", i === current ? "now" : "", t)))
  : el("div", "axis", ...axis.map((t) => el("span", "", t)));

/** "▲ 12% vs yesterday" (`vs`: the STR key of " vs yesterday"), or nothing before there is something to compare. */
function compare(now, before, vs) {
  if (!before || !vs) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return el("span", `cmp ${pct >= 0 ? "up" : "down"}`, el("b", "", `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}%`), el("span", "", T(vs)));
}

function goalBar(today, goal, label = T("goalToday")) {
  if (!goal) return null;
  const pct = Math.min(100, (today / goal) * 100);
  const fill = el("i", "");
  fill.style.width = `${pct}%`;
  return part(el("div", `meter goal${today >= goal ? " met" : ""}`,
    el("div", "row", el("span", "", label), el("b", "", `${num(today)} / ${num(goal)}`, el("small", "", `${Math.floor((today / goal) * 100)}%`))),
    el("div", "bar", fill)), "detail");
}

/** The goals of keys and of words: both counted, each has its own; else the one of the measure counted. */
function goals(cfg) {
  const m = metricOf(cfg);
  if (m === "both") return [cfg.keyGoal || 0, cfg.wordGoal || 0];
  return m === "words" ? [0, cfg.dailyGoal || 0] : [cfg.dailyGoal || 0, 0];
}

/** The 60 seconds before the host's last 15-second step, so the pace follows typing within 15 seconds and falls to 0 a minute after it stops. */
const pace = (s) => T("pace", { keys: s.lastMinute, words: s.words.lastMinute });
/** A list the SDK cuts from the end while the card overflows (data-fit). */
const fit = (node, role) => {
  node.dataset.fit = "";
  return part(node, role);
};
const row = (name, value) => el("li", "", el("span", "", name), el("b", "", value));
const pair = (k, w) => T("pair", { keys: num(k), words: num(w) });

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#4cc2ff" stroke-width="2" stroke-linecap="round"><rect x="2" y="6" width="20" height="13" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 15h6"/></svg>`;

/** Today by hour and yesterday, for keys and for words: what the head of 1D, the glance and the pill show. */
function todayOf(s) {
  const start = midnight();
  const of = (slots) => {
    const hours = buckets(slots, 24, (t) => Math.floor((t - start) / 3600));
    return {
      hours,
      prevHours: buckets(slots, 24, (t) => Math.floor((t - midnight(1)) / 3600)),
      total: sum(hours),
      // Yesterday up to the same time of day; DST days are close enough.
      soFar: sumFrom(slots, midnight(1), midnight(1) + (s.now - start)),
      yesterday: sumFrom(slots, midnight(1), start),
    };
  };
  return { keys: of(s.slots), words: of(s.words.slots) };
}

/** Count per local day (the host's `days`, from local midnights) as a Map day start → count. */
const dayMap = (days) => new Map((days || []).map(([t, n]) => [t, n]));

/**
 * What the chart and the head show for range `r`, `off` of its spans back (‹ ›), for keys and for
 * words: the bars, the same span before them (to compare, where there is one), and how the bars
 * are named.
 */
function spanOf(s, r, off = 0) {
  if (r === "1d") {
    // Today: up to now against yesterday up to the same time; a day before, whole days.
    const t = todayOf(s);
    const start = midnight(off), prevStart = midnight(off + 1);
    const of = (slots, x) => {
      if (!off) return { values: x.hours, prev: x.prevHours, total: x.total, before: x.soFar };
      const values = buckets(slots, 24, (q) => Math.floor((q - start) / 3600));
      return { values, prev: buckets(slots, 24, (q) => Math.floor((q - prevStart) / 3600)), total: sum(values), before: sumFrom(slots, prevStart, start) };
    };
    return {
      keys: of(s.slots, t.keys), words: of(s.words.slots, t.words), current: off ? -1 : new Date().getHours(), title: hourName,
      axis: ["0:00", "6:00", "12:00", "18:00", "24:00"], prevName: T(off ? "dayBefore" : "yesterday"), vs: off ? "vsDay" : "vs1d", days: null, start,
    };
  }
  const kd = dayMap(s.days), wd = dayMap(s.words.days);
  if (r === "1w" || r === "1m") {
    const n = r === "1w" ? 7 : 30;
    const starts = Array.from({ length: 2 * n }, (_, i) => midnight(2 * n - 1 - i + off * n));
    const of = (m) => {
      const all = starts.map((t) => m.get(t) || 0);
      const values = all.slice(n);
      return { values, prev: all.slice(0, n), total: sum(values), before: sum(all.slice(0, n)) };
    };
    const shown = starts.slice(n).map((t) => new Date(t * 1000));
    const dayName = (d) => d.toLocaleDateString(host.locale, { weekday: "short", day: "numeric", month: "short" });
    const date = (d) => d.toLocaleDateString(host.locale, { day: "numeric", month: "numeric" });
    return {
      keys: of(kd), words: of(wd), current: off ? -1 : n - 1, title: (i) => dayName(shown[i]), prevName: T("before"), vs: `vs${r}`, start: starts[n],
      ...(n === 7 ? { labels: shown.map((d) => d.toLocaleDateString(host.locale, { weekday: "short" })) } : { axis: [0, 10, 20, 29].map((i) => date(shown[i])) }),
      days: { starts: starts.slice(n), keys: of(kd).values, words: of(wd).values },
    };
  }
  // By month: the last 12, or every month since counting began (by year past 3 years).
  const first = Math.min(s.since ?? s.now, s.words.since ?? s.now);
  const now = new Date();
  const back = r === "1y" ? 11 : Math.max(0, (now.getFullYear() - new Date(first * 1000).getFullYear()) * 12 + now.getMonth() - new Date(first * 1000).getMonth());
  const shift = r === "1y" ? off * 12 : 0;
  const byYear = back >= 36;
  const starts = byYear
    ? Array.from({ length: now.getFullYear() - new Date(first * 1000).getFullYear() + 1 }, (_, i) => new Date(new Date(first * 1000).getFullYear() + i, 0, 1).getTime() / 1000)
    : Array.from({ length: back + 1 }, (_, i) => monthStart(back - i + shift));
  // The month after the last one bounds it, so a year back leaves out the months after it.
  const end = byYear ? Infinity : monthStart(shift - 1);
  const bucketOf = (t) => {
    let i = starts.length - 1;
    while (i > 0 && t < starts[i]) i--;
    return t >= starts[0] && t < end ? i : -1;
  };
  const of = (m) => {
    const values = buckets([...m], starts.length, bucketOf);
    return { values, prev: null, total: sum(values), before: 0 };
  };
  const shown = starts.map((t) => new Date(t * 1000));
  const name = (d) => (byYear ? String(d.getFullYear()) : d.toLocaleDateString(host.locale, { month: "short", year: "numeric" }));
  const many = starts.length > 12;
  return {
    keys: of(kd), words: of(wd), current: shift ? -1 : starts.length - 1, title: (i) => name(shown[i]), prevName: "", vs: null, start: starts[0],
    ...(many ? { axis: [shown[0], shown[Math.floor(shown.length / 2)], shown.at(-1)].map(name) } : { labels: shown.map((d) => (byYear ? String(d.getFullYear()) : d.toLocaleDateString(host.locale, { month: "narrow" }))) }),
    days: (() => {
      const ds = [...kd.keys()].filter((t) => t >= starts[0] && t < end);
      return { starts: ds, keys: ds.map((t) => kd.get(t)), words: ds.map((t) => wd.get(t) || 0) };
    })(),
    months: true,
  };
}

/**
 * The one-line summary: names the card for screen readers, and the tray and pills show it.
 * `icon` is the tray icon the SDK drew once (WidgetDef.icons); if the draw failed it goes without.
 */
function glanceOf(s, cfg, icon) {
  if (s.error) {
    // The tray and pills would go on showing the last count.
    return { icon, text: "!", sub: T("failedShort"), tooltip: T("failed", { error: s.error }), level: "error" };
  }
  const t = todayOf(s);
  const [kg, wg] = goals(cfg);
  const words = metricOf(cfg) === "words";
  const main = words ? t.words.total : t.keys.total;
  // The progress follows the keys goal, or the words one when only that is set.
  const [done, goal] = kg && !words ? [t.keys.total, kg] : [t.words.total, wg];
  return {
    icon,
    text: nf().compact.format(main),
    sub: words ? `${T("unit1d", { unit: T("words") })}\n${short(t.keys.total)} ${T("keys")}` : `${T("unit1d", { unit: T("keys") })}\n${short(t.words.total)} ${T("words")}`,
    tooltip: `${pair(t.keys.total, t.words.total)} · ${pace(s)}`,
    progress: goal ? Math.min(100, (done / goal) * 100) : undefined,
  };
}

function paceBadge(s) {
  const wpm = s.words.lastMinute;
  const live = el("span", `pace${s.lastMinute ? " on" : ""}`, el("i", "dot"), el("b", "", String(wpm)), T("wpm"));
  live.title = pace(s);
  return live;
}

/** A goal's share as a small ring. */
function goalRing(today, goal) {
  if (!goal) return null;
  const pct = Math.min(100, (today / goal) * 100);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 36 36");
  for (const [cls, dash] of [["track", null], ["arc", `${pct.toFixed(1)} 100`]]) {
    const c = document.createElementNS(NS, "circle");
    for (const [k, v] of Object.entries({ class: cls, cx: 18, cy: 18, r: 15.5, pathLength: 100 })) c.setAttribute(k, v);
    if (dash) c.setAttribute("stroke-dasharray", dash);
    svg.append(c);
  }
  const ring = el("span", `ring${today >= goal ? " met" : ""}`, svg, el("b", "", `${Math.floor((today / goal) * 100)}%`));
  ring.title = T("ringTitle", { n: num(today), goal: num(goal) });
  return ring;
}

function glyph() {
  const span = el("span", "g-icon");
  span.innerHTML = ICON.replace("#4cc2ff", "var(--accent)");
  return span;
}

/** The small view (one line tall or mini wide): today's keys and words, pace, little bars. */
function glance(s, cfg) {
  const t = todayOf(s);
  const words = metricOf(cfg) === "words";
  const [m, other] = words ? [t.words, t.keys] : [t.keys, t.words];
  const bars = m.hours;
  const max = Math.max(1, ...bars);
  const current = new Date().getHours();
  const chartEl = el("span", "g-chart", ...bars.map((v, i) => {
    const b = el("i", i === current ? "now" : "");
    b.style.height = `${v ? Math.max(6, (v / max) * 100) : 0}%`;
    return b;
  }));
  const [kg, wg] = goals(cfg);
  const goal = words ? wg : kg;
  let goalEl = null;
  if (goal) {
    const fill = el("i", "");
    fill.style.width = `${Math.min(100, (m.total / goal) * 100)}%`;
    goalEl = el("span", "g-goal", el("span", "", el("b", "", `${Math.floor((m.total / goal) * 100)}%`), T("ofGoal", { goal: short(goal) })), el("span", "bar", fill));
  }
  const [unit, otherUnit] = words ? [T("words"), T("keys")] : [T("keys"), T("words")];
  return [
    glyph(),
    el("span", "g-text", el("b", "g-num", short(m.total)), el("span", "g-unit", `${T("unit1d", { unit })} · ${short(other.total)} ${otherUnit}`)),
    el("span", "g-meta", compare(m.total, m.soFar, "vs1d"), el("span", "wpm", el("b", "", String(s.words.lastMinute)), ` ${T("wpm")}`)),
    goalEl,
    chartEl,
  ];
}

/**
 * One count in the head: its swatch, number, what it counts, its comparison, and today its goal.
 * The range is the lit button over the chart; `long` ("keys · 7 days") is the row's tooltip.
 */
function stat(cls, n, unit, long, cmp, ring) {
  const r = el("div", `srow ${cls}`, el("i", "sw"), el("b", "", num(n)), el("span", "muted", unit), cmp, ring);
  r.title = `${num(n)} ${long}\n${T("private")}`;
  return r;
}

/** A row of buttons, the one `on` lit; a click sets `key` in the options (handled below). */
function seg(key, values, on, label) {
  return el("span", `seg ${key}`, ...values.map((v) => {
    const b = el("button", v === on ? "on" : "", label(v));
    b.type = "button";
    b.dataset[key] = v;
    return b;
  }));
}

function view(s, cfg) {
  const r = rangeOf(cfg);
  const metric = metricOf(cfg);
  const sp = spanOf(s, r, offset);
  const [kg, wg] = goals(cfg);
  const today = r === "1d" && !offset;
  // The period is named by ‹ › in the title bar ("Today", "Oct 20 – 26"): "keys today" beside a
  // ring and a comparison did not fit a 6-cell card.
  const unit = (u) => u;
  const long = (u) => (offset ? `${u} · ${periodName(sp, r, offset)}` : T(`unit${r}`, { unit: u }));
  const head = el("div", "head",
    stat("k", sp.keys.total, unit(T("keys")), long(T("keys")), compare(sp.keys.total, sp.keys.before, sp.vs), today ? goalRing(sp.keys.total, kg) : null),
    stat("w", sp.words.total, unit(T("words")), long(T("words")), compare(sp.words.total, sp.words.before, sp.vs), today ? goalRing(sp.words.total, wg) : null),
    paceBadge(s));
  // The range and what the chart counts: buttons over the chart, and the same choices in the ⋯
  // menu of the title bar (manifest.actions, menu: true), where a card too low for them has them.
  const tools = el("div", "tools",
    seg("range", RANGES, r, (v) => T(`r${v}`)),
    seg("metric", METRICS, metric, (v) => (v === "both" ? T("both") : el("span", `m-${v}`, el("i", "sw"), T(v === "keys" ? "Keys" : "Words")))));
  tools.title = T(`rangeTitle${r}`);
  const main = metric === "words" ? sp.words : sp.keys;
  const plot = el("div", `plot${metric === "words" ? " words" : ""}`,
    tools,
    chart(main.values, {
      prev: main.prev, pair: metric === "both" ? { values: sp.words.values, prev: sp.words.prev } : null, current: sp.current, title: sp.title,
      unit: metric === "words" ? T("words") : T("keys"), prevName: sp.prevName, labels: sp.labels, wide: !!sp.labels,
    }),
    axisOf(sp));
  return { head, plot, rows: rowsOf(s, r, sp, offset), goalBars: today ? [goalBar(sp.keys.total, kg, T("keysGoal")), goalBar(sp.words.total, wg, T("wordsGoal"))] : [] };
}

/** The numbers beside or under the chart, for the range. */
function rowsOf(s, r, sp, off = 0) {
  if (r === "1d") {
    // No busiest hour: the chart over the rows shows it, and its bar's tooltip the count.
    const t = todayOf(s);
    const kd = dayMap(s.days), wd = dayMap(s.words.days);
    const week = Array.from({ length: 6 }, (_, i) => midnight(6 - i + off)).filter((d) => kd.get(d));
    const avg = (m) => Math.round(sum(week.map((d) => m.get(d) || 0)) / week.length);
    const [k, w] = off ? [kd.get(midnight(off + 1)) || 0, wd.get(midnight(off + 1)) || 0] : [t.keys.yesterday, t.words.yesterday];
    return [
      row(T(off ? "dayBeforeRow" : "yesterdayRow"), pair(k, w)),
      week.length ? row(T("average"), pair(avg(kd), avg(wd))) : null,
    ];
  }
  const { starts, keys, words } = sp.days;
  const active = keys.filter(Boolean).length;
  const at = keys.indexOf(Math.max(0, ...keys));
  const bestBar = sp.keys.values.indexOf(Math.max(...sp.keys.values));
  const first = s.since ? new Date(s.since * 1000).toLocaleDateString(host.locale, { day: "numeric", month: "short", year: "numeric" }) : null;
  return [
    active ? row(T("average"), pair(Math.round(sum(keys) / active), Math.round(sum(words) / active))) : null,
    at >= 0 && keys[at] ? row(T("best"), `${new Date(starts[at] * 1000).toLocaleDateString(host.locale, { day: "numeric", month: "short" })} · ${num(keys[at])}`) : null,
    sp.months && sp.keys.values[bestBar] ? row(T("bestMonth"), `${sp.title(bestBar)} · ${short(sp.keys.values[bestBar])}`) : null,
    sp.months ? null : row(T("active"), T("activeOf", { n: active, of: keys.length })),
    sp.keys.before ? row(T("beforeRow"), pair(sp.keys.before, sp.words.before)) : null,
    r === "all" && first ? row(T("firstDay"), first) : null,
  ];
}

/**
 * Brings `old` up to date with `next`, a freshly built tree. While the shape is the same
 * (it changes with the range, metric or goal), only text, classes and styles are copied,
 * so a refresh every second while typing does not rebuild the widget and the bars can ease.
 */
function patch(old, next) {
  if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName || old.childNodes.length !== next.childNodes.length) {
    old.replaceWith(next);
    return;
  }
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.data !== next.data) old.data = next.data;
    return;
  }
  for (const attr of ["class", "style", "title"]) {
    const v = next.getAttribute(attr);
    if (old.getAttribute(attr) !== v) v == null ? old.removeAttribute(attr) : old.setAttribute(attr, v);
  }
  patchChildren(old, next);
}

/**
 * Patches the children of `old` with those of `next`, taken first: a child that is replaced moves
 * out of `next`, and indexing its live list then ran past the end ("reading 'nodeType'").
 */
function patchChildren(old, next) {
  const kids = [...next.childNodes];
  [...old.childNodes].forEach((child, i) => patch(child, kids[i]));
}

/** Puts `children` in `box`, patching what is there when it has the same shape. */
function render(box, children) {
  const next = el("div", "", ...children);
  if (box.childNodes.length === next.childNodes.length) patchChildren(box, next);
  else box.replaceChildren(...next.childNodes);
}

function draw(s, cfg) {
  if (s.error) {
    const text = T("failed", { error: s.error });
    render(document.getElementById("glance"), [el("span", "notice", text)]);
    render(document.getElementById("root"), [part(el("p", "notice", text), "notice")]);
    return;
  }
  const v = view(s, cfg);
  // No note under the numbers: the totals since counting began are All's, and what is kept is
  // said in the counts' tooltips. The note took two lines a chart or a row could have.
  render(document.getElementById("glance"), glance(s, cfg).filter(Boolean));
  render(document.getElementById("root"), [el("div", "view",
    part(v.head, "hero"),
    part(v.plot, "series"),
    el("div", "side", ...v.goalBars.filter(Boolean), fit(el("ul", "kv stats", ...v.rows.filter(Boolean)), "collection")))]);
}

// The buttons over the chart set the options, so the card keeps them; the page is drawn again
// with them (and the source asks for the days the range needs).
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest(".seg button");
  if (!b || b.classList.contains("on")) return;
  const patch = b.dataset.range ? { range: b.dataset.range } : { metric: b.dataset.metric };
  b.parentElement.querySelector(".on")?.classList.remove("on");
  b.classList.add("on");
  host.config.patch(patch).catch((err) => host.setStatus("error", err.message));
});

/**
 * ‹ › in the title bar (the action `period`): how many of the range's spans back the card shows,
 * 0 for the latest. Not saved: a new range, or a page loaded again, starts at the latest.
 */
let offset = 0;
let offsetRange = null;
/** A day back as far as quarters are kept (svc/keys.rs): an hour chart needs them. */
const MAX_DAYS_BACK = 89;

/** The period ‹ › shows: "Today", "Yesterday", "Oct 30"; "Oct 20 – 26"; "Nov 2024 – Oct 2025". */
function periodName(sp, r, off) {
  const d = (t, o) => new Date(t * 1000).toLocaleDateString(host.locale, o);
  if (r === "1d") return off === 0 ? T("todayNav") : off === 1 ? T("yesterdayNav") : d(sp.start, { weekday: "short", day: "numeric", month: "short" });
  if (!off) return T(r === "1w" ? "last7" : r === "1m" ? "last30" : "last12");
  if (r === "1y") {
    const last = new Date(sp.start * 1000);
    last.setMonth(last.getMonth() + 11);
    return `${d(sp.start, { month: "short", year: "numeric" })} – ${last.toLocaleDateString(host.locale, { month: "short", year: "numeric" })}`;
  }
  const n = r === "1w" ? 7 : 30;
  return `${d(sp.start, { day: "numeric", month: "short" })} – ${d(sp.start + (n - 1) * 86400 + 3600, { day: "numeric", month: "short" })}`;
}

/** The title bar's ‹ ›: the period's name, › off at the latest, ‹ off before counting began. */
function pagerFor(s, r, sp) {
  const first = Math.min(s.since ?? s.now, s.words.since ?? s.now);
  const atStart = sp.start <= first || (r === "1d" && offset >= MAX_DAYS_BACK);
  periodEnds = { first: atStart, last: offset === 0 };
  host.actions.update("period", { hidden: r === "all", text: periodName(sp, r, offset), first: atStart, last: offset === 0 });
}

/** Whether the period shown is the first with counts, or the latest: the ⋯ menu's Previous and Next do not stop there by themselves. */
let periodEnds = { first: false, last: true };

host.actions.on("period", (dir) => {
  if (dir === "prev" ? periodEnds.first : periodEnds.last) return;
  offset = Math.max(0, offset + (dir === "prev" ? 1 : -1));
  // The source asks for the days (or quarters) of that period.
  host.refresh();
});

/** Where the days the range needs begin: two of its spans back from the period shown, or every one kept. */
function daysSince(cfg, now) {
  switch (rangeOf(cfg)) {
    case "1m": return midnight(59 + 30 * offset, now);
    case "1y": return monthStart(11 + 12 * offset, now);
    case "all": return 0;
    default: return midnight(13 + 7 * offset, now);
  }
}

host.widget({
  // The host reads the counts (svc/provided.rs): every second while you type, the first key
  // after a pause at once, else on the widget's refresh (5 s), also while it is on another page.
  // Quarters since yesterday's midnight for today by hour, and per local day as far back as the
  // range needs (svc/keys.rs keeps quarters 90 days, then hours).
  source: {
    from: "keys",
    args: ({ now, config }) => ({
      // A day back by hour needs its quarters, and the day before it to compare.
      since: midnight(rangeOf(config) === "1d" ? Math.min(offset, MAX_DAYS_BACK) + 1 : 1, now),
      daysSince: daysSince(config, now),
      tzOffsetMinutes: now.getTimezoneOffset(),
    }),
    // Counting failed: the card's error, as it threw before, with the reason drawn in the card.
    fault: (s) => (s.error ? T("failed", { error: s.error }) : null),
  },
  icons: { tray: ICON },
  render({ data, config }) {
    // Left unset, the range is the variant's: the title bar lights that one, not its first.
    host.actions.update("range", { value: rangeOf(config) });
    host.actions.update("metric", { value: metricOf(config) });
    if (offsetRange !== rangeOf(config)) {
      // Another range: back to its latest period.
      if (offsetRange !== null && offset) {
        offset = 0;
        host.refresh();
      }
      offsetRange = rangeOf(config);
    }
    if (data && !data.error) pagerFor(data, rangeOf(config), spanOf(data, rangeOf(config), offset));
    if (data) draw(data, config);
  },
  glance: ({ data, config, icons }) => (data ? glanceOf(data, config, icons.tray || undefined) : null),
});
