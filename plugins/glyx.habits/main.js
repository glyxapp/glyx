// Habits, a state the host keeps (manifest.state "habits", docs/widget-data.md §4.4): the user's
// own data, so it is backed up with the rest and never expires. Every widget with the same list
// name, and this widget's panel, write to it on the host, one change at a time.
//
// A habit is { id, at, name, emoji, times, from, days }: `times` a week (7 is every day), `from`
// the day it was added, `days` the days it was done. Days are numbers, days since 1970-01-01 of
// the date in the user's time zone (host.timeZone): a date, not an instant, so a DST change or a
// trip across zones never moves a tick to another day, and five years of ticks of ten habits are
// some 100 KB, under the host's 1 MB a value.
//
// Streaks: a daily habit counts days in a row, up to today, or up to yesterday while today is not
// done yet (the day is not over). A habit of N times a week counts weeks in a row that reached N;
// this week counts once it has, and does not break the streak before it is over. The week a habit
// was added asks for its share of N (3 a week added on the week's last 3 days: 2), not N.

let items = [];
let cfg = {};

const STR = {
  add: { en: "Add a habit: 🏃 Run 3x", vi: "Thêm thói quen: 🏃 Chạy bộ 3x" },
  addTip: { en: "An emoji, a name, and \"3x\" for three times a week; nothing for every day. Enter to add, Escape to cancel", vi: "Một emoji, một tên, và \"3x\" cho ba lần mỗi tuần; để trống là mỗi ngày. Enter để thêm, Escape để huỷ" },
  editing: { en: "Editing {name}: Enter to save, Escape to cancel", vi: "Đang sửa {name}: Enter để lưu, Escape để huỷ" },
  empty: { en: "No habits yet. Add one above.", vi: "Chưa có thói quen nào. Thêm ở trên." },
  daily: { en: "Every day", vi: "Mỗi ngày" },
  weekly: { en: "{n}× a week", vi: "{n} lần/tuần" },
  streakDays: { en: "{n} d", vi: "{n} ngày" },
  streakWeeks: { en: "{n} wk", vi: "{n} tuần" },
  streakTipDays: { en: "{n} days in a row · best {best}", vi: "{n} ngày liên tiếp · dài nhất {best}" },
  streakTipWeeks: { en: "{n} weeks in a row · best {best}", vi: "{n} tuần liên tiếp · dài nhất {best}" },
  thisWeek: { en: "{done}/{target} this week", vi: "{done}/{target} tuần này" },
  weekMet: { en: "Done for this week", vi: "Đã đủ tuần này" },
  firstWeek: { en: "{target} this first week, as it began on {day}", vi: "{target} trong tuần đầu, vì bắt đầu từ {day}" },
  tick: { en: "Done today", vi: "Hôm nay đã làm" },
  untick: { en: "Not done today", vi: "Hôm nay chưa làm" },
  cellDone: { en: "{day}: done", vi: "{day}: đã làm" },
  cellNot: { en: "{day}: not done", vi: "{day}: chưa làm" },
  cellTip: { en: " · click to change", vi: " · bấm để đổi" },
  heatTip: { en: "{day}: {done} of {total}", vi: "{day}: {done}/{total}" },
  heatTitle: { en: "Every habit, the last weeks", vi: "Mọi thói quen, những tuần qua" },
  today: { en: "today", vi: "hôm nay" },
  doneToday: { en: "{done} of {total} done today", vi: "Hôm nay xong {done}/{total}" },
  best: { en: " · longest streak {name} {n}", vi: " · chuỗi dài nhất {name} {n}" },
  gSub: { en: "habits done today", vi: "thói quen xong hôm nay" },
  gSubOf: { en: "of {total} habits done today", vi: "trên {total} thói quen xong hôm nay" },
  gAll: { en: "all done today", vi: "đã xong hết hôm nay" },
  gNone: { en: "No habits yet", vi: "Chưa có thói quen" },
  gStreak: { en: "🔥 {name} {n}", vi: "🔥 {name} {n}" },
  deleted: { en: "Habit deleted", vi: "Đã xoá thói quen" },
  undo: { en: "Undo", vi: "Hoàn tác" },
};
const T = host.strings(STR);
const el = host.el;

// --- days ----------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
/** How many days a strip and the heatmap can show at most; CSS shows those that fit. */
const STRIP_DAYS = 42;
const HEAT_WEEKS = 53;
/** One column wide, the heatmap shows under this many habits at most. */
const NARROW_HEAT_MAX = 3;

let dayFmt = null;
/** The date of instant `ms` in time zone `tz`, as a day number. */
function dayOf(ms, tz = host.timeZone) {
  if (dayFmt?.tz !== tz) dayFmt = { tz, f: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }) };
  return dayNum(dayFmt.f.format(ms));
}
/** "2026-11-09" → its day number; NaN for anything else. */
function dayNum(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS : NaN;
}
/** A day number as a Date at noon UTC, to format with timeZone "UTC" (the date, whatever the zone). */
const dateOf = (d) => new Date(d * DAY_MS + DAY_MS / 2);
/** 1 Monday … 7 Sunday, as Intl.Locale's weekInfo counts. 1970-01-01, day 0, was a Thursday. */
const isoDow = (d) => ((((d + 3) % 7) + 7) % 7) + 1;
/** The first day of the week holding day `d`, weeks starting on `first` (1–7). */
const weekOf = (d, first) => d - ((isoDow(d) - first + 7) % 7);

/** Regions whose week starts on Sunday when Intl cannot say (an older WebView). */
const SUNDAY = new Set(["US", "CA", "JP", "KR", "TW", "HK", "IL", "PH", "BR", "MX", "IN", "ZA", "AU", "SA"]);
/** The first day of the week: the option, else the locale's (Intl.Locale weekInfo). */
function firstDayOf(config, locale = host.locale) {
  const pick = { mon: 1, sat: 6, sun: 7 }[config?.weekStart];
  if (pick) return pick;
  try {
    const loc = new Intl.Locale(locale || "en-US");
    const info = typeof loc.getWeekInfo === "function" ? loc.getWeekInfo() : loc.weekInfo;
    if (info?.firstDay >= 1 && info.firstDay <= 7) return info.firstDay;
    const region = loc.maximize?.().region || loc.region;
    return SUNDAY.has(region) ? 7 : 1;
  } catch {
    return 1;
  }
}

// --- habits --------------------------------------------------------------------------------------

/** Times a week held to 1–7; 7 (and anything unreadable) is every day. */
const timesOf = (h) => {
  const n = Math.round(Number(h?.times));
  return n >= 1 && n <= 6 ? n : 7;
};
const isDaily = (h) => timesOf(h) === 7;
/** The days done, as a Set of day numbers. */
const doneSet = (h) => new Set(Array.isArray(h?.days) ? h.days.filter(Number.isInteger) : []);
/** The day a habit began: the day it was added, or its first tick if one is earlier (a day filled in later). */
function startOf(h, today) {
  const days = Array.isArray(h?.days) ? h.days.filter(Number.isInteger) : [];
  const from = Number.isInteger(h?.from) ? h.from : today;
  return Math.min(from, ...days);
}

/** Days of week `ws` done, up to `today`. */
function weekDone(set, ws, today) {
  let n = 0;
  for (let d = ws; d < ws + 7 && d <= today; d++) if (set.has(d)) n++;
  return n;
}
/**
 * What week `ws` asks of a habit of `times` a week that began on `start`: all of it, or the week
 * it began, its share of the days left in it, rounded up (3 a week begun on the last 3 days: 2).
 * 0 for a week before it began.
 */
function weekTarget(times, ws, start) {
  if (start <= ws) return times;
  if (start >= ws + 7) return 0;
  return Math.min(times, Math.ceil((times * (ws + 7 - start)) / 7));
}

/**
 * The streak of a habit at `today`: { n, best, unit }. Days in a row for a daily one (today not
 * done yet does not break it), weeks in a row that reached their target for one of N a week (this
 * week counts once reached, and does not break it before it is over). `best`: the longest ever.
 */
function streakOf(h, today, first) {
  const set = doneSet(h);
  if (isDaily(h)) {
    let d = set.has(today) ? today : today - 1;
    let n = 0;
    while (set.has(d)) n++, d--;
    let best = 0, run = 0, prev = null;
    for (const day of [...set].filter((x) => x <= today).sort((a, b) => a - b)) {
      run = prev === day - 1 ? run + 1 : 1;
      best = Math.max(best, run);
      prev = day;
    }
    return { n, best, unit: "day" };
  }
  const times = timesOf(h);
  const start = startOf(h, today);
  const met = (ws) => weekDone(set, ws, today) >= weekTarget(times, ws, start);
  const now = weekOf(today, first);
  let n = met(now) ? 1 : 0;
  for (let ws = now - 7; ws + 7 > start && met(ws); ws -= 7) n++;
  let best = 0, run = 0;
  for (let ws = weekOf(start, first); ws <= now; ws += 7) {
    // This week, not reached yet, neither counts nor breaks.
    if (ws === now && !met(ws)) break;
    run = met(ws) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { n, best: Math.max(best, n), unit: "week" };
}

/** This week of a habit of N a week: done, its target (the first week's share), whether met. */
function weekOfHabit(h, today, first) {
  const ws = weekOf(today, first);
  const done = weekDone(doneSet(h), ws, today);
  const target = weekTarget(timesOf(h), ws, startOf(h, today));
  return { ws, done, target, met: done >= target, first: startOf(h, today) > ws };
}

/**
 * Whether a habit counts toward today's total: a daily one always; one of N a week while its week
 * is not met, or when it was done today (a habit met for the week is not owed today).
 */
function dueToday(h, today, first) {
  if (isDaily(h)) return true;
  return doneSet(h).has(today) || !weekOfHabit(h, today, first).met;
}

/** Today's count: done today of the habits due today. */
function todayOf(list, today, first) {
  const due = list.filter((h) => dueToday(h, today, first));
  return { done: due.filter((h) => doneSet(h).has(today)).length, total: due.length };
}

/**
 * The heatmap: for each day from `from` to `to`, how many habits there were (begun by then) and
 * how many were done, as { day, done, total }.
 */
function heatOf(list, from, to) {
  const habits = list.map((h) => ({ set: doneSet(h), start: startOf(h, to) }));
  const out = [];
  for (let d = from; d <= to; d++) {
    const live = habits.filter((x) => x.start <= d);
    out.push({ day: d, done: live.filter((x) => x.set.has(d)).length, total: live.length });
  }
  return out;
}
/** 0 none, 1–4 by the share done. */
const levelOf = ({ done, total }) => (!total || !done ? 0 : Math.min(4, Math.ceil((done / total) * 4)));

/** The days of habit `h` with `day` done (`on`) or not, sorted. */
function withDay(h, day, on) {
  const set = doneSet(h);
  if (on) set.add(day);
  else set.delete(day);
  return [...set].sort((a, b) => a - b);
}

/** One emoji at the start, with its skin tone, variation selector and joined parts. */
const EMOJI = /^\s*((?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]️?⃣)(?:️|\p{Emoji_Modifier}|‍\p{Extended_Pictographic}️?)*)\s*/u;
/** "3x", "3 x", "3×", "3 times", "3/w", "3x/week", "3 lần", "3 lần/tuần" at the end. */
const TIMES = /\s+([1-7])\s*(?:(?:x|×|times?|lần)(?:\s*(?:\/|a|per|mỗi|một)?\s*(?:w|wk|week|tuần))?|\/\s*(?:w|wk|week|tuần))\s*$/iu;

/** What the add bar's text says: { emoji, name, times }, or null without a name. */
function parseHabit(text) {
  let rest = String(text ?? "").replace(/\s+/g, " ").trim();
  let emoji = "";
  const e = EMOJI.exec(rest);
  if (e) {
    emoji = e[1];
    rest = rest.slice(e[0].length);
  }
  let times = 7;
  const t = TIMES.exec(` ${rest}`);
  if (t) {
    times = Number(t[1]);
    rest = ` ${rest}`.slice(0, t.index).trim();
  }
  const name = rest.slice(0, 80).trim();
  if (!name) return null;
  return { emoji: emoji || "✅", name, times };
}
/** A habit as the add bar writes it, to edit: "🏃 Run 3x". */
const textOf = (h) => `${h.emoji ? `${h.emoji} ` : ""}${h.name}${isDaily(h) ? "" : ` ${timesOf(h)}x`}`;

// --- writing -------------------------------------------------------------------------------------

/** Ops on the list, shown at once; one the host refuses is undone and said by the SDK. */
function change(ops) {
  w.state.habits?.ops(ops).catch(() => {});
}
const today = () => dayOf(Date.now());

/** The ticks sent and not answered yet, each as what it does to a list: drawn on top of the host's. */
const ticking = [];
/** The list to draw: the host's as this page last heard of it, with the ticks on their way. */
const drawn = (list) => ticking.reduce((l, f) => f(l), list || []);

/**
 * Ticks `day` of a habit, or takes the tick away: whichever the page shows it is not. A habit's
 * days are one array, which an op on the list replaces whole; written from this page's copy, that
 * would undo a day another widget or the panel ticked a moment before. So the day goes in or out
 * of the days the host has when the write lands (update: a compare-and-set, docs/widget-data.md
 * §4.4.1). It shows at once all the same (`ticking`), and once the host answered the list is
 * drawn as the host has it: without the tick if it was refused, which the SDK says on the card.
 * (Not while a habit is edited in the add bar, which drawing would lose: then once it is done.)
 */
function toggleDay(id, day, from) {
  const h = items.find((x) => x.id === id);
  if (!h || day > today() || !w.state.habits) return;
  const on = !doneSet(h).has(day);
  if (on && day === today() && from) host.celebrate?.(from), host.emit?.("habit.done");
  const tick = (list) => (list || []).map((x) => (x?.id === id ? { ...x, days: withDay(x, day, on) } : x));
  ticking.push(tick);
  const redraw = () => {
    items = drawn(w.state.habits.value);
    if (editing == null) draw();
  };
  redraw();
  w.state.habits
    .update(tick)
    .catch(() => {})
    .finally(() => {
      ticking.splice(ticking.indexOf(tick), 1);
      redraw();
    });
}

/**
 * A new habit from the add bar's text, at the end of the list: false when the text names none,
 * else the save, which rejects when the host did not take it.
 */
function add(text) {
  const p = parseHabit(text);
  if (!p) return false;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const ops = [{ op: "insert", item: { id, at: Date.now(), ...p, from: today(), days: [] }, at: "end" }];
  return w.state.habits ? w.state.habits.ops(ops) : Promise.reject(new Error("The list is not open yet"));
}

function remove(id) {
  const before = items;
  const i = before.findIndex((h) => h.id === id);
  if (i < 0) return;
  change([{ op: "remove", ids: [id] }]);
  host.toast(T("deleted"), { action: T("undo") }).then((undo) => {
    if (undo) change([{ op: "insert", item: before[i], at: i === 0 ? "start" : { after: before[i - 1].id } }]);
  });
}

/** The habit being edited in the add bar, or null. */
let editing = null;
function edit(id) {
  const h = items.find((x) => x.id === id);
  const input = document.getElementById("input");
  if (!h || !input) return;
  editing = id;
  input.value = textOf(h);
  input.title = T("editing", { name: h.name });
  input.focus();
  input.select();
}
function endEdit() {
  editing = null;
  const input = document.getElementById("input");
  input.value = "";
  input.title = T("addTip");
}

// --- drawing -------------------------------------------------------------------------------------

const fmtDay = (d, opts = { weekday: "short", day: "numeric", month: "short" }) =>
  new Intl.DateTimeFormat(host.locale, { ...opts, timeZone: "UTC" }).format(dateOf(d));
const streakText = (s) => T(s.unit === "day" ? "streakDays" : "streakWeeks", { n: s.n });

/**
 * A habit's last days, newest first: a cell each, done or not, the first of each week marked;
 * CSS shows as many as the row has room for, from the newest (index.html .strip).
 */
function strip(h, day, first) {
  const set = doneSet(h);
  const start = startOf(h, day);
  const cells = [];
  for (let d = day; d > day - STRIP_DAYS; d--) {
    const c = el("i", `${set.has(d) ? "on" : ""}${d < start ? " pre" : ""}${weekOf(d, first) === d ? " ws" : ""}${d === day ? " now" : ""}`);
    c.dataset.day = d;
    c.title = T(set.has(d) ? "cellDone" : "cellNot", { day: fmtDay(d) }) + T("cellTip");
    cells.push(c);
  }
  return el("span", "strip", ...cells);
}

function row(h, day, first) {
  const done = doneSet(h).has(day);
  const s = streakOf(h, day, first);
  const li = el("li", done ? "done" : "");
  li.dataset.item = h.id;
  li.dataset.id = h.id;
  li.dataset.copy = h.name;
  const tick = el("button", "tick", h.emoji || "✅");
  tick.type = "button";
  tick.setAttribute("aria-pressed", String(done));
  tick.title = T(done ? "untick" : "tick");
  const meta = [];
  if (isDaily(h)) meta.push(el("span", "", T("daily")));
  else {
    const wk = weekOfHabit(h, day, first);
    const dots = el("span", "dots", ...Array.from({ length: wk.target }, (_, i) => el("i", i < wk.done ? "on" : "")));
    const what = el("span", wk.met ? "met" : "", wk.met ? T("weekMet") : T("thisWeek", { done: wk.done, target: wk.target }));
    if (wk.first) what.title = T("firstWeek", { target: wk.target, day: fmtDay(startOf(h, day)) });
    meta.push(dots, what);
  }
  const streak = el("span", `streak${s.n ? "" : " zero"}`, `🔥 ${streakText(s)}`);
  streak.title = T(s.unit === "day" ? "streakTipDays" : "streakTipWeeks", { n: s.n, best: s.best });
  li.append(tick, el("span", "what", el("span", "name", h.name), el("span", "meta", ...meta)), strip(h, day, first), streak);
  return li;
}

/** Every habit's last weeks, newest first, a column a week; CSS shows the weeks that fit. */
function heatmap(list, day, first) {
  const box = document.getElementById("heat");
  const now = weekOf(day, first);
  const from = now - (HEAT_WEEKS - 1) * 7;
  const byDay = new Map(heatOf(list, from, day).map((x) => [x.day, x]));
  const weeks = [];
  for (let ws = now; ws >= from; ws -= 7) {
    weeks.push(el("span", "wk", ...Array.from({ length: 7 }, (_, i) => {
      const d = ws + i;
      const x = byDay.get(d);
      const c = el("i", d > day ? "fut" : `l${x ? levelOf(x) : 0}`);
      if (x && x.total) c.title = T("heatTip", { day: fmtDay(d), done: x.done, total: x.total });
      return c;
    })));
  }
  const names = Array.from({ length: 7 }, (_, i) => el("span", "", i % 2 ? "" : fmtDay(now + i, { weekday: "narrow" })));
  box.replaceChildren(el("span", "days", ...names), el("span", "weeks", ...weeks));
  box.title = T("heatTitle");
}

/** The habit with the longest streak going, for the footer and the glance. */
function topStreak(list, day, first) {
  let top = null;
  for (const h of list) {
    const s = streakOf(h, day, first);
    if (s.n && (!top || s.n > top.s.n)) top = { h, s };
  }
  return top;
}

/** The widget one line tall or mini wide (index.html .gl): today's count, and a tick per habit. */
function drawGlance(list, day, first) {
  const t = todayOf(list, day, first);
  document.getElementById("glN").textContent = list.length ? `${t.done}/${t.total}` : "–";
  document.getElementById("glWhat").textContent = list.length ? T("today") : T("gNone");
  document.getElementById("glTicks").replaceChildren(...list.map((h) => {
    const b = el("button", `tick${doneSet(h).has(day) ? " done" : ""}`, h.emoji || "✅");
    b.type = "button";
    b.dataset.id = h.id;
    b.title = `${h.name} · ${T(doneSet(h).has(day) ? "untick" : "tick")}`;
    return b;
  }));
}

/** The tray's and pills' line: done today of those due, and the longest streak going. */
function glanceOf(list, day, first) {
  if (!list.length) return { emoji: "✅", text: "–", sub: T("gNone") };
  const t = todayOf(list, day, first);
  const top = topStreak(list, day, first);
  const fits = `${t.done}/${t.total}`.length <= 4;
  const what = t.total && t.done === t.total ? T("gAll") : fits ? T("gSub") : T("gSubOf", { total: t.total });
  return {
    emoji: "✅",
    text: fits ? `${t.done}/${t.total}` : String(t.done),
    sub: `${what}${top ? `\n${T("gStreak", { name: top.h.name, n: streakText(top.s) })}` : ""}`,
    tooltip: list.map((h) => `${doneSet(h).has(day) ? "✓" : "·"} ${h.emoji} ${h.name}`).slice(0, 8).join("\n"),
    progress: t.total ? Math.round((t.done / t.total) * 100) : undefined,
    level: "ok",
  };
}

/** The day draw() drew, so the minute tick sees it roll over. */
let drawnDay = null;
function draw() {
  const day = today();
  const first = firstDayOf(cfg);
  drawnDay = day;
  const list = items.filter((h) => h && h.id && h.name);
  const ul = document.getElementById("items");
  ul.dataset.empty = T("empty");
  ul.replaceChildren(...list.map((h) => row(h, day, first)));
  const t = todayOf(list, day, first);
  const top = topStreak(list, day, first);
  const foot = document.getElementById("foot");
  foot.hidden = !list.length;
  foot.textContent = T("doneToday", { done: t.done, total: t.total }) + (top ? T("best", { name: top.h.name, n: streakText(top.s) }) : "");
  // One column (6×8): the heatmap only under a short list. The SDK cuts a list's rows before it
  // drops a part, so with more habits the heatmap would push them out.
  const narrow = host.size?.w === "narrow" || host.size?.w === "mini";
  const heat = list.length && cfg.heatmap !== false && !(narrow && list.length > NARROW_HEAT_MAX);
  document.getElementById("heat").hidden = !heat;
  if (heat) heatmap(list, day, first);
  drawGlance(list, day, first);
}

// --- events --------------------------------------------------------------------------------------

document.addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const cell = target?.closest(".strip i[data-day]");
  if (cell) return toggleDay(cell.closest("[data-id]")?.dataset.id, Number(cell.dataset.day), cell);
  const tick = target?.closest(".tick");
  const id = tick?.dataset.id || tick?.closest("[data-id]")?.dataset.id;
  if (tick && id) toggleDay(id, today(), tick);
});

const input = document.getElementById("input");
input.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return endEdit();
  if (e.key !== "Enter" || e.isComposing) return;
  if (editing) {
    const p = parseHabit(input.value);
    if (p) change([{ op: "update", id: editing, patch: p }]);
    return endEdit();
  }
  const text = input.value;
  const saved = add(text);
  if (!saved) return;
  input.value = "";
  // A habit the host did not save (the SDK says why on the card) comes back to the bar, to try
  // again; not over what was typed since, nor into the edit of another habit.
  saved.catch(() => {
    if (!input.value && !editing) input.value = text;
  });
});
input.addEventListener("blur", () => editing && endEdit());

host.items.on("today", (id) => toggleDay(id, today(), document.querySelector(`li[data-id="${CSS.escape(id)}"] .tick`)));
host.items.on("edit", edit);
host.items.on("delete", remove);
host.onDrop?.(({ value }) => {
  const line = value.split("\n").map((l) => l.trim()).find(Boolean);
  const saved = line ? add(line) : false;
  if (saved) saved.catch(() => {});
});

host.setHeader({ refresh: false });

const w = host.widget({
  state: {
    // The list's name, trimmed, as To-do does: widgets with the same name share it. `at` is when a
    // habit was added, the host's time for it.
    habits: { key: (c) => `habits:${String(c.list || "default").trim()}`, default: [], atOf: (h) => h?.at ?? null },
  },
  // The day rolls over at midnight in the user's zone: checked each minute.
  tick: "minute",
  // Drawing again while a habit is being edited in the add bar would lose what is typed.
  hold: () => editing != null,
  glance: ({ state, config }) => glanceOf((state.habits.value || []).filter((h) => h && h.id && h.name), today(), firstDayOf(config)),
  render({ state, config, changed, first }) {
    items = drawn(state.habits.value);
    cfg = config;
    if (first) {
      input.placeholder = T("add");
      input.title = T("addTip");
    }
    if (changed.every((c) => c === "now") && drawnDay === today()) return;
    draw();
  },
});
