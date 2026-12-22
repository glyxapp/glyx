const STR = {
  dblHint: { en: "Double-click the card for its details", vi: "Bấm đúp vào thẻ để xem chi tiết" },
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
  // Today's keys on the user's other computers, as each one kept them (the state `days`).
  elsewhereRow: { en: "Other computers", vi: "Máy khác" },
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
  // The panel (host.openPanel("detail")).
  pnTitle: { en: "Typing", vi: "Gõ phím" },
  pnSince: { en: "Counting since {date}", vi: "Đếm từ {date}" },
  pnToday: { en: "Today", vi: "Hôm nay" },
  pn7: { en: "Last 7 days", vi: "7 ngày qua" },
  pn30: { en: "Last 30 days", vi: "30 ngày qua" },
  pnAll: { en: "In all", vi: "Tất cả" },
  pnWordsN: { en: "{n} words", vi: "{n} từ" },
  pnKeysN: { en: "{n} keys", vi: "{n} phím" },
  pnAvg: { en: "Per active day", vi: "Mỗi ngày có gõ" },
  pnAvgSub: { en: "last 30 days", vi: "30 ngày qua" },
  pnActive: { en: "Active days", vi: "Ngày có gõ" },
  pnActiveSub: { en: "of {n} days counted", vi: "trên {n} ngày đã đếm" },
  pnPerMin: { en: "{n} keys in the last minute", vi: "{n} phím trong phút vừa qua" },
  pnBest: { en: "Best day", vi: "Ngày nhiều nhất" },
  pnNow: { en: "Right now", vi: "Lúc này" },
  pnByHour: { en: "Today by hour", vi: "Hôm nay theo giờ" },
  pnByHourHint: { en: "Keys each hour; words and the same hour yesterday on hover", vi: "Số phím mỗi giờ; số từ và cùng giờ hôm qua khi rê chuột" },
  pnHeat: { en: "Keys per day", vi: "Phím mỗi ngày" },
  pnHeatSub: { en: "last {n} weeks", vi: "{n} tuần qua" },
  pnLess: { en: "Less", vi: "Ít" },
  pnMore: { en: "More", vi: "Nhiều" },
  pnHours: { en: "Busiest hours", vi: "Giờ gõ nhiều nhất" },
  pnHoursSub: { en: "keys per active day, last {n} days", vi: "phím mỗi ngày có gõ, {n} ngày qua" },
  pnTop: { en: "Busiest: {list}", vi: "Nhiều nhất: {list}" },
  pnDays: { en: "Busiest days", vi: "Thứ gõ nhiều nhất" },
  pnDaysSub: { en: "keys on an average day, last {n} weeks", vi: "phím một ngày trung bình, {n} tuần qua" },
  pnBestDays: { en: "Best days", vi: "Những ngày nhiều nhất" },
  pnYesterdayHour: { en: "Yesterday", vi: "Hôm qua" },
  pnNoKeys: { en: "No keys counted yet", vi: "Chưa đếm được phím nào" },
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

/**
 * The counts of the local day from `start` to `end` (epoch seconds), by the hour the clock
 * showed. Counted in hours from midnight, every bar after a clock change sat one hour off the
 * clock (the day is 23 or 25 hours long), and the bar marked as now was not the one filling.
 */
const byClockHour = (slots, start, end) => buckets(slots, 24, (t) => (t >= start && t < end ? new Date(t * 1000).getHours() : -1));
/** `back` days before `now` (epoch seconds) at the same time on the clock. */
function sameClock(now, back = 1) {
  const d = new Date(now * 1000);
  d.setDate(d.getDate() - back);
  return d.getTime() / 1000;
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
    const hours = byClockHour(slots, start, midnight(-1));
    return {
      hours,
      prevHours: byClockHour(slots, midnight(1), start),
      total: sum(hours),
      // Yesterday up to the same time on the clock.
      soFar: sumFrom(slots, midnight(1), Math.min(start, sameClock(s.now))),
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
      const values = byClockHour(slots, start, midnight(off - 1));
      return { values, prev: byClockHour(slots, prevStart, start), total: sum(values), before: sumFrom(slots, prevStart, start) };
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
    const others = off ? [] : othersToday();
    return [
      row(T(off ? "dayBeforeRow" : "yesterdayRow"), pair(k, w)),
      week.length ? row(T("average"), pair(avg(kd), avg(wd))) : null,
      others.length ? row(T("elsewhereRow"), others.map((o) => `${o.name} ${num(o.keys)}`).join(" · ")) : null,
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

// A double click on the card, not on one of its controls, opens its panel; a single click there
// says so once (detailsOnDoubleClick in sdk/ai-usage.js, which this page does not load: the same here).
{
  const onCard = (e) => host.mode === "card" && e.target instanceof Element &&
    !e.target.closest("button, a, input, select, textarea, label, [role=button], [role=tab]");
  let wait = 0;
  let told = false;
  document.addEventListener("click", (e) => {
    if (told || e.detail !== 1 || !onCard(e)) return;
    clearTimeout(wait);
    wait = setTimeout(() => ((told = true), host.toast?.(T("dblHint")).catch(() => {})), 450);
  });
  document.addEventListener("dblclick", (e) => {
    clearTimeout(wait);
    if (!onCard(e)) return;
    getSelection()?.removeAllRanges();
    host.openPanel?.("detail");
  });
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

// ---- The panel (route "detail", the title bar's ⤢) ----------------------------------------
// Today by hour, the weeks as a calendar, the busiest hours and weekdays, the best days and the
// totals: only counts the host kept (quarters 90 days, then hours, svc/keys.rs), nothing guessed.

/** Days of quarters the panel asks for: the busiest hours are counted over them. */
const PANEL_HOUR_DAYS = 28;
/** Weeks of the calendar. */
const PANEL_WEEKS = 26;

/** "2026-11-03", the local day of epoch seconds `t`: a host day start (at noon, so a day of 23 or 25 hours is its own). */
const dayKey = (t) => {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * What the panel shows of a snapshot asked for with `daysSince: 0` (every day kept) and quarters
 * for PANEL_HOUR_DAYS days: pure, from the counts and `now`. Days are matched by their local date,
 * so the calendar holds across a change of summer time.
 */
function panelStats(s, now = new Date()) {
  const kd = new Map((s.days || []).map(([t, n]) => [dayKey(t + 43200), n]));
  const wd = new Map((s.words.days || []).map(([t, n]) => [dayKey(t + 43200), n]));
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const dayAt = (back) => {
    const d = new Date(today);
    d.setDate(d.getDate() - back);
    return d;
  };
  const keyAt = (back) => dayKey(dayAt(back).getTime() / 1000 + 43200);
  const span = (n) => {
    let k = 0, w = 0;
    for (let i = 0; i < n; i++) {
      k += kd.get(keyAt(i)) || 0;
      w += wd.get(keyAt(i)) || 0;
    }
    return { keys: k, words: w };
  };
  const t = todayOf(s);
  const all = { keys: sum([...kd.values()]), words: sum([...wd.values()]) };
  const first = Math.min(s.since ?? Infinity, s.words.since ?? Infinity);
  const firstDay = Number.isFinite(first) ? new Date(first * 1000) : null;
  if (firstDay) firstDay.setHours(0, 0, 0, 0);
  // Days since counting began, today counted.
  const counted = firstDay ? Math.round((today - firstDay) / 86400000) + 1 : 0;
  const active = [...kd.values()].filter(Boolean).length;
  let a30 = 0, k30 = 0, w30 = 0;
  for (let i = 0; i < 30; i++) {
    const k = kd.get(keyAt(i)) || 0;
    if (k) (a30++, (k30 += k), (w30 += wd.get(keyAt(i)) || 0));
  }
  const best = [...kd.entries()].filter(([, n]) => n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1)).slice(0, 5)
    .map(([key, n]) => ({ key, keys: n, words: wd.get(key) || 0 }));

  // The calendar: PANEL_WEEKS weeks of seven days from Monday, the last holding today; days after
  // today, or before counting began, are left empty (null), not shown as days without keys.
  const monday = (today.getDay() + 6) % 7;
  const cells = [];
  for (let i = PANEL_WEEKS * 7 - 1; i >= 0; i--) {
    const back = i - (6 - monday);
    const d = dayAt(back);
    const key = keyAt(back);
    cells.push(back < 0 || (firstDay && d < firstDay) ? { key, date: d, keys: null, words: null } : { key, date: d, keys: kd.get(key) || 0, words: wd.get(key) || 0 });
  }
  const weeks = Array.from({ length: PANEL_WEEKS }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  // Four shades by the quartiles of the days with keys shown.
  const counts = cells.map((c) => c.keys).filter(Boolean).sort((a, b) => a - b);
  const q = (f) => counts[Math.min(counts.length - 1, Math.floor(f * counts.length))] ?? 0;
  const steps = counts.length ? [q(0.25), q(0.5), q(0.75)] : [];
  const level = (n) => (!n ? 0 : 1 + steps.filter((x) => n > x).length);

  // Busiest weekdays: keys on an average Monday… over the whole days of the calendar since
  // counting began (today, not over yet, left out), from Monday.
  const byDay = Array.from({ length: 7 }, () => ({ keys: 0, days: 0 }));
  for (const c of cells) {
    if (c.keys == null || c.key === keyAt(0)) continue;
    const i = (c.date.getDay() + 6) % 7;
    byDay[i].keys += c.keys;
    byDay[i].days++;
  }
  const weekdays = byDay.map((x, i) => ({ day: i, keys: x.days ? Math.round(x.keys / x.days) : null }));

  // Busiest hours: the quarters of the last PANEL_HOUR_DAYS days by hour of day, per day with keys.
  const from = dayAt(PANEL_HOUR_DAYS - 1).getTime() / 1000;
  const hourSum = new Array(24).fill(0);
  const hourDays = new Set();
  for (const [ts, n] of s.slots || []) {
    if (ts < from || !n) continue;
    hourSum[new Date(ts * 1000).getHours()] += n;
    hourDays.add(dayKey(ts));
  }
  const hours = hourSum.map((n) => (hourDays.size ? Math.round(n / hourDays.size) : 0));
  const top = hours.map((n, h) => [h, n]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([h]) => h);

  return {
    today: { keys: t.keys.total, words: t.words.total, hours: t.keys.hours, wordHours: t.words.hours, prevHours: t.keys.prevHours },
    totals: { d7: span(7), d30: span(30), all },
    first: firstDay, counted, active, perDay: a30 ? { keys: Math.round(k30 / a30), words: Math.round(w30 / a30) } : null,
    best, weeks, level, steps, weekdays, hours, top, hourDays: hourDays.size,
    now: { keys: s.lastMinute, words: s.words.lastMinute },
  };
}

const chartIn = (node, opts) => globalThis.GlyxCharts?.bars(node, opts);

/**
 * The panel drawn at most every PANEL_EVERY ms: a reading comes every second while you type, and
 * drawing the page anew each time would drop a chart's readout under the pointer.
 */
const PANEL_EVERY = 5000;
let panelAt = 0, panelTimer = 0, panelNext = null;
function panelSoon(s, cfg, now = false) {
  panelNext = [s, cfg];
  const wait = now ? 0 : panelAt + PANEL_EVERY - Date.now();
  if (wait <= 0) {
    clearTimeout(panelTimer);
    panelTimer = 0;
    panelAt = Date.now();
    return drawPanel(...panelNext);
  }
  panelTimer ||= setTimeout(() => {
    panelTimer = 0;
    panelAt = Date.now();
    drawPanel(...panelNext);
  }, wait);
}

function drawPanel(s, cfg) {
  const box = document.getElementById("panel");
  if (s.error) return void box.replaceChildren(el("p", "notice", T("failed", { error: s.error })));
  const p = panelStats(s);
  const date = (d, o) => d.toLocaleDateString(host.locale, o);
  const kpi = (name, b, small, title) => {
    const k = el("div", "g-kpi", el("span", "", name), el("b", "", b), el("small", "", small));
    if (title) k.title = title;
    return k;
  };
  const words = metricOf(cfg) === "words";
  const head = el("div", "pn-head", glyph(), el("h2", "", T("pnTitle")),
    el("span", "faint", p.first ? T("pnSince", { date: date(p.first, { day: "numeric", month: "short", year: "numeric" }) }) : ""), paceBadge(s));
  head.title = T("private");
  if (!p.totals.all.keys && !p.today.keys) return void box.replaceChildren(head, el("p", "empty", T("pnNoKeys")));
  const tot = (name, x) => kpi(name, num(x.keys), T("pnWordsN", { n: num(x.words) }));
  const best = p.best[0];
  const figures = el("div", "pn-figs",
    el("div", "g-kpis", tot(T("pnToday"), p.today), tot(T("pn7"), p.totals.d7), tot(T("pn30"), p.totals.d30), tot(T("pnAll"), p.totals.all)),
    el("div", "g-kpis",
      kpi(T("pnAvg"), p.perDay ? num(p.perDay.keys) : "–", p.perDay ? `${T("pnWordsN", { n: num(p.perDay.words) })} · ${T("pnAvgSub")}` : T("pnAvgSub")),
      kpi(T("pnActive"), num(p.active), T("pnActiveSub", { n: num(p.counted) })),
      kpi(T("pnBest"), best ? num(best.keys) : "–", best ? date(new Date(`${best.key}T12:00:00`), { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : ""),
      kpi(T("pnNow"), `${p.now.words} ${T("wpm")}`, T("pnPerMin", { n: num(p.now.keys) }))));

  // Today by hour: keys (or words, as the card counts), the same hour yesterday and words on hover.
  const hourBox = el("div", "pn-bars");
  // A section: its heading, what it counts under it, then its chart or list.
  const sec = (title, sub, ...kids) => el("section", "pn-sec", el("h3", "g-eyebrow", title), sub ? el("div", "pn-note", sub) : null, ...kids);
  const axis = () => el("div", "pn-axis", ...["0:00", "6:00", "12:00", "18:00", "23:00"].map((t) => el("span", "", t)));
  const todaySec = sec(T("pnByHour"), T("pnByHourHint"), hourBox, axis());

  // The calendar: a column per week, Monday on top; the months over it, a scale under it.
  const NAMES = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(host.locale, { weekday: "short" }));
  let lastMonth = -1;
  const months = p.weeks.map((w) => {
    const m = w[0].date.getMonth();
    const label = m !== lastMonth ? date(w[0].date, { month: "short" }) : "";
    lastMonth = m;
    return el("span", "", label);
  });
  const grid = el("div", "pn-heat",
    el("span", "pn-hm"), ...months,
    ...Array.from({ length: 7 }, (_, r) => [
      el("span", "pn-hd", r % 2 ? "" : NAMES[r]),
      ...p.weeks.map((w) => {
        const c = w[r];
        const cell = el("i", c.keys == null ? "off" : `l${p.level(c.keys)}`);
        if (c.keys != null) cell.title = `${date(c.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${pair(c.keys, c.words)}`;
        return cell;
      }),
    ]).flat());
  grid.style.setProperty("--weeks", String(PANEL_WEEKS));
  const scale = el("div", "pn-scale", el("span", "", T("pnLess")), ...[0, 1, 2, 3, 4].map((l) => el("i", `l${l}`)), el("span", "", T("pnMore")));
  const heatSec = sec(T("pnHeat"), T("pnHeatSub", { n: PANEL_WEEKS }), grid, scale);

  // Busiest hours and weekdays, side by side.
  const hoursBox = el("div", "pn-bars");
  const hoursSec = sec(T("pnHours"), T("pnHoursSub", { n: PANEL_HOUR_DAYS }), hoursBox, axis(),
    p.top.length ? el("div", "pn-note", T("pnTop", { list: p.top.map(hourName).join(", ") })) : null);
  const topDay = Math.max(1, ...p.weekdays.map((x) => x.keys || 0));
  const daysSec = sec(T("pnDays"), T("pnDaysSub", { n: PANEL_WEEKS }), el("div", "pn-wd", ...p.weekdays.map((x) => {
    const fill = el("i", x.keys === topDay ? "top" : "");
    fill.style.width = `${x.keys ? (x.keys / topDay) * 100 : 0}%`;
    return el("div", "pn-wrow", el("span", "", NAMES[x.day]), el("div", "bar", fill), el("b", "", x.keys == null ? "–" : num(x.keys)));
  })));
  const bestSec = p.best.length ? sec(T("pnBestDays"), "", el("table", "g-table", el("tbody", "", ...p.best.map((b) =>
    el("tr", "", el("td", "", date(new Date(`${b.key}T12:00:00`), { weekday: "short", day: "numeric", month: "short", year: "numeric" })),
      el("td", "num", T("pnKeysN", { n: num(b.keys) })), el("td", "num", T("pnWordsN", { n: num(b.words) }))))))) : null;

  box.replaceChildren(head, figures, todaySec, heatSec, el("div", "pn-two", hoursSec, daysSec), bestSec || "");
  const hourLabel = (i) => `${hourName(i)} – ${hourName((i + 1) % 24)}`;
  const values = words ? p.today.wordHours : p.today.hours;
  chartIn(hourBox, {
    labels: values.map((_, i) => hourLabel(i)), values, name: T(words ? "Words" : "Keys"), color: words ? "var(--series-2)" : "var(--accent)",
    format: num, left: 48, height: 130, maxWidth: 16,
    extra: (i) => [[T(words ? "Keys" : "Words"), num(words ? p.today.hours[i] : p.today.wordHours[i])], [T("pnYesterdayHour"), num(p.today.prevHours[i])]],
  });
  chartIn(hoursBox, { labels: p.hours.map((_, i) => hourLabel(i)), values: p.hours, name: T("Keys"), color: "var(--accent)", format: num, left: 48, height: 110, maxWidth: 12 });
}

/** The local date of `t` as the state `days` keys it, "2026-12-21". */
const dateKey = (t = new Date()) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;

/**
 * Today's keys and words on the user's other computers: [{ name, keys, words }], those with any,
 * from their copies of the state `days`, which each computer keeps its own of (docs/profiles.md
 * §6.4): added together they would be no one's count.
 */
function othersToday() {
  const day = dateKey();
  return (widget?.state.days.devices || []).filter((d) => !d.me && d.value?.[day]?.k)
    .map((d) => ({ name: d.name || "", keys: d.value[day].k, words: d.value[day].w || 0 }));
}

/**
 * Keeps today's totals in this computer's `days` for the others to show: once the count moved and
 * a minute went by since the last write, or the day is another. Only the card writes.
 */
let kept = { day: "", k: -1, at: 0 };
/** How many days of it this computer keeps in `days`. */
const KEEP_DAYS = 31;
function keepToday(s) {
  if (!widget || host.mode !== "card" || s.error) return;
  const t = todayOf(s);
  const day = dateKey(), k = t.keys.total, w = t.words.total;
  if (k === kept.k && day === kept.day) return;
  if (day === kept.day && Date.now() - kept.at < 60000) return;
  kept = { day, k, at: Date.now() };
  // The days of over a month ago go in the same write. The others show today's alone, and the
  // host refuses a write that takes the map past its 400 days: after 400 days of use every
  // write was refused, and this computer left the others' row for good.
  const cut = dateKey(new Date(Date.now() - KEEP_DAYS * 86400000));
  const old = Object.keys(widget.state.days.value || {}).filter((d) => d < cut).map((d) => [d, null]);
  widget.state.days.patch({ ...Object.fromEntries(old), [day]: { k, w } }).catch(() => {});
}

// host.widget's handle: the state `days`.
let widget = null;
widget = host.widget({
  state: { days: { default: null } },
  // The host reads the counts (svc/provided.rs): every second while you type, the first key
  // after a pause at once, else on the widget's refresh (5 s), also while it is on another page.
  // Quarters since yesterday's midnight for today by hour, and per local day as far back as the
  // range needs (svc/keys.rs keeps quarters 90 days, then hours).
  source: {
    from: "keys",
    args: ({ now, config }) => (host.mode === "panel" ? {
      // The panel: quarters for the busiest hours, and every day kept for the calendar and totals.
      since: midnight(PANEL_HOUR_DAYS, now),
      daysSince: 0,
      tzOffsetMinutes: now.getTimezoneOffset(),
    } : {
      // A day back by hour needs its quarters, and the day before it to compare.
      since: midnight(rangeOf(config) === "1d" ? Math.min(offset, MAX_DAYS_BACK) + 1 : 1, now),
      daysSince: daysSince(config, now),
      tzOffsetMinutes: now.getTimezoneOffset(),
    }),
    // Counting failed: the card's error, as it threw before, with the reason drawn in the card.
    fault: (s) => (s.error ? T("failed", { error: s.error }) : null),
  },
  icons: { tray: ICON },
  render({ data, config, mode, changed }) {
    if (mode === "panel") {
      // A new reading waits its turn; an option or the theme draws at once.
      if (data) panelSoon(data, config, !changed.every((c) => c === "data" || c === "status" || c === "now"));
      return;
    }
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
    if (data) keepToday(data);
  },
  glance: ({ data, config, icons }) => (data ? glanceOf(data, config, icons.tray || undefined) : null),
});
