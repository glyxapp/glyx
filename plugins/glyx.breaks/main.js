// Break reminders from the keys the host counts (the `keys` source, svc/keys.rs): never which keys,
// only how many in each minute of the last hour, and in each quarter of an hour before it. A
// minute with a key in it is a minute at the keyboard; `pause` minutes in a row without one are a
// break. The time since the last break is the stretch: once it is `work` minutes long the widget
// says to stand up, once a stretch, and once more after each Snooze. With `eyes` on it also says
// to rest the eyes every 20 minutes of a stretch.
//
// What the keys cannot tell is the mouse: reading, a call, or work with the mouse alone look like
// a pause, so a long enough one counts as a break. The footer's tooltip says so.
//
// The stretch is the state `session` (this widget's own), moved on by one page of the widget (its
// runner) at each reading, so the card and the frame that runs it in the tray agree. A reminder
// goes out from the page that finds it due. The host's alarm (host.alarm) wakes the page at the
// time one falls due, so it comes on time while the dashboard is hidden, and the page reads the
// keys itself then (host.keys) to see the user is still at it: an alarm with its own notification
// would ring after a break no page saw.

const STR = {
  standTitle: { en: "Time to stand up", vi: "Đến lúc đứng dậy" },
  standBody: { en: "{time} at the keyboard without a break. Stretch, walk a little, drink some water.", vi: "Đã ngồi gõ {time} không nghỉ. Vươn vai, đi lại một chút, uống nước." },
  eyesTitle: { en: "Rest your eyes", vi: "Cho mắt nghỉ" },
  eyesBody: { en: "Look at something 6 metres away for 20 seconds.", vi: "Nhìn một vật cách 6 mét trong 20 giây." },
  sinceBreak: { en: "since your last break", vi: "từ lần nghỉ trước" },
  sinceTitle: { en: "Since your last break", vi: "Từ lần nghỉ trước" },
  standAt: { en: "Stand up at {time}", vi: "Đứng dậy lúc {time}" },
  inMin: { en: "in {n} min", vi: "còn {n} phút" },
  eyesAt: { en: "Eyes at {time}", vi: "Nghỉ mắt lúc {time}" },
  due: { en: "Time to stand up", vi: "Đến lúc đứng dậy" },
  overBy: { en: "{n} min over", vi: "quá {n} phút" },
  snoozed: { en: "Snoozed until {time}", vi: "Nhắc lại lúc {time}" },
  onBreak: { en: "On a break", vi: "Đang nghỉ" },
  breakFor: { en: "for {time} so far", vi: "đã được {time}" },
  paused: { en: "Paused {n} min · {left} more makes a break", vi: "Ngừng {n} phút · thêm {left} phút là tính nghỉ" },
  waiting: { en: "Waiting for you to type", vi: "Đang chờ bạn gõ phím" },
  waitingSub: { en: "The time starts at your first key", vi: "Bắt đầu tính từ phím đầu tiên" },
  breaksToday: { en: "Breaks today", vi: "Số lần nghỉ hôm nay" },
  restToday: { en: "Rested today", vi: "Thời gian nghỉ hôm nay" },
  lastBreak: { en: "Last break", vi: "Lần nghỉ trước" },
  noBreaks: { en: "No breaks yet today", vi: "Hôm nay chưa nghỉ lần nào" },
  ongoing: { en: "now", vi: "đang nghỉ" },
  marked: { en: "you", vi: "tự đánh dấu" },
  markedTip: { en: "Marked with Took a break", vi: "Đánh dấu bằng nút Đã nghỉ xong" },
  rule: { en: "Stand up every {work} min · {pause} min without typing is a break", vi: "Đứng dậy mỗi {work} phút · ngừng gõ {pause} phút là tính nghỉ" },
  mouse: { en: "Only the keyboard is counted: time with the mouse alone counts as a pause.", vi: "Chỉ đếm bàn phím: lúc chỉ dùng chuột được tính là đang ngừng gõ." },
  notCounting: { en: "Glyx cannot count keys: {error}", vi: "Glyx không đếm được phím: {error}" },
  notCountingYet: { en: "Glyx is not counting keys yet", vi: "Glyx chưa đếm phím" },
  minUnit: { en: "min", vi: "phút" },
  hUnit: { en: "h", vi: "giờ" },
  dur: { en: "{n} min", vi: "{n} phút" },
  durH: { en: "{h} h {m} min", vi: "{h} giờ {m} phút" },
  durH0: { en: "{h} h", vi: "{h} giờ" },
  minShort: { en: "{n}m", vi: "{n}p" },
  gSince: { en: "since a break", vi: "từ lần nghỉ" },
  gBreak: { en: "on a break", vi: "đang nghỉ" },
  gBreaks0: { en: "no breaks today", vi: "chưa nghỉ hôm nay" },
  gBreaks1: { en: "1 break today", vi: "1 lần nghỉ hôm nay" },
  gBreaks: { en: "{n} breaks today", vi: "{n} lần nghỉ hôm nay" },
};
const T = host.strings(STR);
const el = host.el;

/** A quarter of an hour, the host's slot before the last hour (KeysSnapshot.slotSecs). */
const SLOT = 900;
/** The 20-20-20 rule: every 20 minutes. */
const EYES_EVERY = 20 * 60;
const SNOOZE = 10 * 60;
/** Breaks kept: two days, enough for "today" in any time zone. */
const KEEP = 2 * 86400;
const MAX_BREAKS = 200;
/** A pause this long shows on the card ("Paused 3 min"), well before it makes a break. */
const PAUSED = 2 * 60;

const clamp = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, n)) : d;
};
/** The options in seconds, held to the manifest's bounds (glyx.yml may say anything). */
const workOf = (cfg) => clamp(cfg?.work, 10, 180, 50) * 60;
const pauseOf = (cfg) => clamp(cfg?.pause, 2, 30, 5) * 60;

/**
 * The state `session`, times in epoch seconds. `start`: when the stretch began (null on a break,
 * or before the first key); `last`: the end of the last minute with a key; `told`: when this
 * stretch's reminder went out; `snooze`: when the next one is due after a Snooze; `eyes`: when the
 * eyes last rested (were reminded, or the stretch began). `breaks`: { at, end, by? }, end null
 * while it lasts, `by: "you"` for Took a break.
 */
const fresh = () => ({ start: null, last: null, told: 0, snooze: 0, eyes: 0, breaks: [] });

function copyOf(prev) {
  const s = { ...fresh(), ...(prev && typeof prev === "object" ? prev : {}) };
  // Read safely whatever was stored (an older page, a hand-edited backup).
  for (const k of ["start", "last"]) if (!Number.isFinite(s[k])) s[k] = null;
  for (const k of ["told", "snooze", "eyes"]) if (!Number.isFinite(s[k])) s[k] = 0;
  s.breaks = Array.isArray(s.breaks) ? s.breaks.filter((b) => b && Number.isFinite(b.at)).map((b) => ({ ...b })) : [];
  return s;
}

/**
 * The times at the keyboard a snapshot shows after `from`, as [start, end) in epoch seconds,
 * oldest first: each minute with a key of the last hour, and before it each quarter with a key
 * (where in the quarter is not known, so it counts whole, and only a quarter without a key is a
 * pause for certain). A span that began before `from` starts at it.
 */
function spans(snap, from = -Infinity) {
  const now = Number(snap?.now);
  if (!Number.isFinite(now)) return [];
  const mins = Array.isArray(snap.minutes) ? snap.minutes : [];
  const winStart = (Math.floor(now / 60) - mins.length + 1) * 60;
  const slot = Number(snap.slotSecs) || SLOT;
  const out = [];
  for (const q of Array.isArray(snap.slots) ? snap.slots : []) {
    if (!Array.isArray(q) || !(q[1] > 0) || !Number.isFinite(q[0])) continue;
    const end = Math.min(q[0] + slot, winStart);
    if (end > q[0] && end > from) out.push([Math.max(q[0], from), end]);
  }
  mins.forEach((n, i) => {
    const a = winStart + i * 60;
    if (n > 0 && a + 60 > from) out.push([Math.max(a, from), a + 60]);
  });
  return out.sort((x, y) => x[0] - y[0]);
}

function trim(s, now) {
  s.breaks = s.breaks.filter((b) => b.end == null || b.at >= now - KEEP).slice(-MAX_BREAKS);
  return s;
}

/**
 * The session moved on to the snapshot: what came after `last` starts a stretch (the first key
 * after a break), keeps it going (a pause shorter than `pause`), or ends a break; a pause as long
 * as `pause` up to the reading's time is a break that is still going. A first reading looks back
 * only over the last hour, where minutes are known: quarters would join stretches that 5-minute
 * pauses kept apart, and remind at once. Pure: the same snapshot twice changes nothing.
 */
function advance(prev, snap, cfg) {
  const s = copyOf(prev);
  if (!snap || snap.error || !Number.isFinite(Number(snap.now))) return s;
  const now = Number(snap.now);
  const pause = pauseOf(cfg);
  const open = () => {
    const b = s.breaks.at(-1);
    return b && b.end == null ? b : null;
  };
  let cursor = Number.isFinite(s.last) ? s.last : null;
  const mins = Array.isArray(snap.minutes) ? snap.minutes.length : 0;
  const from = cursor ?? (Math.floor(now / 60) - mins + 1) * 60;
  for (const [a0, end] of spans(snap, from)) {
    const a = cursor == null ? a0 : Math.max(a0, cursor);
    const gap = cursor == null ? 0 : a - cursor;
    if (s.start == null || gap >= pause) {
      const o = open();
      if (o) o.end = Math.max(a, o.at);
      else if (cursor != null && gap >= pause) s.breaks.push({ at: cursor, end: a });
      Object.assign(s, { start: a, told: 0, snooze: 0, eyes: a });
    }
    cursor = cursor == null ? end : Math.max(cursor, end);
  }
  s.last = cursor;
  if (s.start != null && cursor != null && now - cursor >= pause) {
    s.breaks.push({ at: cursor, end: null });
    s.start = null;
  }
  return trim(s, now);
}

/**
 * Took a break: the stretch ends now; the next key starts a new one. The keys of the minute of the
 * click are taken as before it (the click itself is not counted, the typing up to it is), so
 * the minute's end is where the next stretch can begin.
 */
function tookBreak(prev, now) {
  const s = copyOf(prev);
  if (s.start == null) return s;
  s.breaks.push({ at: now, end: null, by: "you" });
  s.start = null;
  s.last = Math.max(s.last ?? 0, Math.floor(now / 60) * 60 + 60);
  return trim(s, now);
}

/** Snooze: the reminder again in 10 minutes, never sooner than it was due. */
function snoozed(prev, now, cfg) {
  const s = copyOf(prev);
  if (s.start == null) return s;
  s.snooze = Math.max(now + SNOOZE, s.start + workOf(cfg));
  return s;
}

/** When this stretch's reminder to stand up is due: after `work`, after a Snooze; null once said. */
function standAt(s, cfg) {
  if (s?.start == null) return null;
  if (s.snooze) return s.snooze;
  return s.told ? null : s.start + workOf(cfg);
}

/** When the eyes are due a rest, with the option on. */
const eyesAt = (s, cfg) => (cfg?.eyes && s?.start != null ? Math.max(s.start, s.eyes || 0) + EYES_EVERY : null);

/** The next reminder of either kind, for the alarm. */
function nextAt(s, cfg) {
  const times = [standAt(s, cfg), eyesAt(s, cfg)].filter((t) => t != null);
  return times.length ? Math.min(...times) : null;
}

/**
 * The reminder due at `now`, marked said in `s` (changed in place): "stand", "eyes" or null. One
 * at a time: standing up rests the eyes too.
 */
function remind(s, now, cfg) {
  const stand = standAt(s, cfg);
  if (stand != null && now >= stand) {
    Object.assign(s, { told: now, snooze: 0, eyes: now });
    return "stand";
  }
  const eyes = eyesAt(s, cfg);
  if (eyes != null && now >= eyes) {
    s.eyes = now;
    return "eyes";
  }
  return null;
}

/** A reading taken in: the session moved on, and the reminder it makes due. */
function stepOf(prev, snap, cfg) {
  const s = advance(prev, snap, cfg);
  const said = snap && !snap.error && Number.isFinite(Number(snap.now)) ? remind(s, Number(snap.now), cfg) : null;
  return { s, said };
}

/** Whether two sessions are the same, whatever order the host keeps their fields in. */
function same(a, b) {
  const x = copyOf(a), y = copyOf(b);
  if (["start", "last", "told", "snooze", "eyes"].some((k) => (x[k] ?? null) !== (y[k] ?? null))) return false;
  if (x.breaks.length !== y.breaks.length) return false;
  return x.breaks.every((p, i) => p.at === y.breaks[i].at && (p.end ?? null) === (y.breaks[i].end ?? null) && (p.by ?? null) === (y.breaks[i].by ?? null));
}

/** "2026-11-09": the day of `t` (epoch seconds) in the user's time zone. */
let dayFmt = null;
function dayKey(t, tz = host.timeZone) {
  if (dayFmt?.tz !== tz) dayFmt = { tz, f: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }) };
  return dayFmt.f.format(t * 1000);
}

/**
 * What the card and the glance show at `now`: the phase ("idle" before any key, "work", "paused",
 * "due", "break"), the seconds of the stretch or of the break, the ring's share, the next
 * reminders, and today's breaks, newest first. A pause that has grown into a break since the
 * last reading shows as one already.
 */
function view(s0, now, cfg, tz = host.timeZone) {
  const s = copyOf(s0);
  const work = workOf(cfg), pause = pauseOf(cfg);
  const idle = s.last != null ? Math.max(0, now - s.last) : null;
  const list = s.breaks.slice();
  if (s.start != null && idle >= pause) list.push({ at: s.last, end: null });
  const today = dayKey(now, tz);
  const todays = list.filter((b) => dayKey(b.at, tz) === today).reverse();
  const rested = todays.reduce((a, b) => a + Math.max(0, (b.end ?? now) - b.at), 0);
  const base = { idle, todays, rested, work, pause, stand: null, eyes: null, snoozed: false };
  if (s.last == null && s.start == null) return { ...base, phase: "idle", secs: 0, pct: 0 };
  if (s.start == null || idle >= pause) {
    const tail = list.at(-1);
    const open = tail && tail.end == null ? tail : null;
    return { ...base, phase: "break", secs: Math.max(0, now - (open?.at ?? s.last ?? now)), pct: 100 };
  }
  const secs = Math.max(0, now - s.start);
  const stand = standAt(s, cfg);
  const phase = secs >= work ? "due" : idle >= PAUSED ? "paused" : "work";
  return { ...base, phase, secs, pct: Math.min(100, (secs / work) * 100), stand, eyes: eyesAt(s, cfg), snoozed: !!s.snooze && s.snooze > now };
}

const mins = (secs) => Math.floor(secs / 60);
/** "38 min", "1 h 5 min". */
function dur(secs) {
  const m = mins(secs);
  if (m < 60) return T("dur", { n: m });
  return m % 60 ? T("durH", { h: Math.floor(m / 60), m: m % 60 }) : T("durH0", { h: Math.floor(m / 60) });
}
/** Four characters at most, for the tray: "38m", "1h05", "12h". */
function short(secs) {
  const m = mins(secs);
  if (m < 60) return T("minShort", { n: m });
  const h = Math.floor(m / 60);
  return h >= 10 ? `${Math.min(h, 99)}h` : `${h}h${String(m % 60).padStart(2, "0")}`;
}
const hhmm = (t) => new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(t * 1000);
const breaksCount = (n) => (n === 0 ? T("gBreaks0") : n === 1 ? T("gBreaks1") : T("gBreaks", { n }));

/** The tray's and pills' line: minutes since the last break, warn once it is time to stand up. */
function glanceOf(s, now, cfg) {
  const v = view(s, now, cfg);
  if (v.phase === "idle") return { emoji: "⌨️", text: "–", sub: `${T("waiting")}\n${T("waitingSub")}`, tooltip: T("waiting") };
  if (v.phase === "break") {
    return { emoji: "☕", text: short(v.secs), sub: `${T("gBreak")}\n${breaksCount(v.todays.length)}`, tooltip: `${T("onBreak")} · ${dur(v.secs)}`, level: "ok" };
  }
  const due = v.phase === "due";
  const second = due
    ? (v.snoozed ? T("snoozed", { time: hhmm(v.stand) }) : T("overBy", { n: mins(v.secs - v.work) }))
    : v.stand != null ? T("standAt", { time: hhmm(v.stand) }) : breaksCount(v.todays.length);
  return {
    emoji: due ? "🧍" : "🪑",
    text: short(v.secs),
    sub: `${due ? T("due") : T("gSince")}\n${second}`,
    tooltip: `${dur(v.secs)} ${T("sinceBreak")}${due ? ` · ${T("due")}` : ""}`,
    progress: Math.round(v.pct),
    level: due ? "warn" : "ok",
  };
}

/** What presence() told the host last: it is told again only when that changes. */
let asked = "";
/** Overdue and not snoozed, the card asks for attention (its border, a blink of its pill). */
function presence(v) {
  const args = v.phase === "due" && !v.snoozed ? ["alert", { level: "warn", reason: T("due") }] : ["normal"];
  const json = JSON.stringify(args);
  if (json === asked) return;
  asked = json;
  host.setPresence?.(...args);
}

// --- reminders ---------------------------------------------------------------------------------

/**
 * The host wakes the page when the next reminder falls due (host.alarm), with no notification of
 * its own: the page decides then from a fresh reading. `alarmSet`: what this page last asked for
 * (undefined before it asked, so a page that opens clears an alarm a closed one left).
 */
const alarms = host.supports?.("alarm") ?? false;
let alarmSet;
function syncAlarm(s, cfg) {
  if (!alarms || host.mode === "panel") return;
  const at = cfg?.notify === false ? null : nextAt(s, cfg);
  // One already due waits for a reading; a little later, in case none comes.
  const want = at == null ? null : Math.max(Math.ceil(at) * 1000, Date.now() + 5000);
  if (want === alarmSet) return;
  alarmSet = want;
  (want ? host.alarm.set("check", want) : host.alarm.cancel("check")).catch(() => {});
}

function notifyOf(said, s) {
  if (said === "stand") return [T("standTitle"), T("standBody", { time: dur(s.told - s.start) })];
  if (said === "eyes") return [T("eyesTitle"), T("eyesBody")];
  return null;
}

/**
 * A reading taken in by the widget's runner: the session moved on (a write only when it changed,
 * not at each of the readings a second while typing) and a reminder due said, once: the write is
 * read-compare-write on the host, so of two pages only the one that marked it says it.
 */
let queue = Promise.resolve();
function take(snap, cfg, handle) {
  if (!snap || snap.error || !handle) return queue;
  queue = queue.then(async () => {
    const peek = stepOf(handle.value, snap, cfg);
    if (!peek.said && same(peek.s, handle.value)) return syncAlarm(peek.s, cfg);
    let said = null, next = peek.s;
    await handle.update((value) => {
      ({ s: next, said } = stepOf(value, snap, cfg));
      return next;
    });
    const n = said && cfg?.notify !== false ? notifyOf(said, next) : null;
    if (n) host.notify(...n).catch(() => {});
    syncAlarm(next, cfg);
  }).catch(() => {});
  return queue;
}

/** Where a reading of our own starts: the last key seen, or the last hour. */
function sinceOf(s, now) {
  const last = Number.isFinite(s?.last) ? s.last : now - 3600;
  return Math.floor(Math.min(last, now - 3600) / SLOT) * SLOT;
}

// --- drawing -----------------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const row = (name, value) => el("li", "", el("span", "", name), el("b", "", value));

function draw(s, data, now, cfg) {
  const v = view(s, now, cfg);
  presence(v);
  document.body.dataset.phase = v.phase;
  const notice = data?.error ? T("notCounting", { error: data.error }) : data && data.counting === false ? T("notCountingYet") : "";
  $("notice").hidden = !notice;
  $("notice").textContent = notice;

  $("arc").setAttribute("stroke-dasharray", `${v.pct.toFixed(1)} 100`);
  $("rNum").textContent = v.phase === "idle" ? "–" : String(mins(v.secs) < 60 ? mins(v.secs) : short(v.secs));
  $("rUnit").textContent = v.phase === "idle" || mins(v.secs) >= 60 ? "" : T("minUnit");
  let label = T("sinceTitle");
  let next = "";
  if (v.phase === "idle") [label, next] = [T("waiting"), T("waitingSub")];
  else if (v.phase === "break") [label, next] = [T("onBreak"), T("breakFor", { time: dur(v.secs) })];
  else if (v.phase === "due") [label, next] = [T("due"), v.snoozed ? T("snoozed", { time: hhmm(v.stand) }) : T("overBy", { n: mins(v.secs - v.work) })];
  else if (v.phase === "paused") next = T("paused", { n: mins(v.idle), left: Math.max(1, Math.ceil((v.pause - v.idle) / 60)) });
  else if (v.stand != null) next = `${T("standAt", { time: hhmm(v.stand) })} · ${T("inMin", { n: Math.max(1, Math.ceil((v.stand - now) / 60)) })}`;
  $("hState").textContent = label;
  $("hNext").textContent = next;
  $("hEyes").textContent = v.eyes != null && v.phase !== "due" && v.phase !== "break" ? T("eyesAt", { time: hhmm(v.eyes) }) : "";
  $("ring").title = `${dur(v.secs)} · ${T("rule", { work: v.work / 60, pause: v.pause / 60 })}`;

  const last = v.todays[0];
  $("stats").replaceChildren(...[
    row(T("breaksToday"), String(v.todays.length)),
    v.rested ? row(T("restToday"), dur(v.rested)) : null,
    last && v.phase !== "break" ? row(T("lastBreak"), last.by === "you" ? hhmm(last.at) : `${hhmm(last.at)} · ${dur((last.end ?? now) - last.at)}`) : null,
  ].filter(Boolean));
  $("list").dataset.empty = T("noBreaks");
  $("list").replaceChildren(...v.todays.map((b) => {
    const li = el("li", b.end == null ? "now" : "",
      el("span", "t", b.end == null || b.by === "you" ? hhmm(b.at) : `${hhmm(b.at)} – ${hhmm(b.end)}`),
      el("b", "", b.end == null ? T("ongoing") : b.by === "you" ? T("marked") : dur(b.end - b.at)));
    if (b.by === "you") li.title = T("markedTip");
    return li;
  }));
  $("foot").textContent = T("rule", { work: v.work / 60, pause: v.pause / 60 });
  $("foot").title = T("mouse");

  host.actions.update("took", { hidden: v.phase === "idle" || v.phase === "break" });
  host.actions.update("snooze", { hidden: v.phase !== "due" || v.snoozed });
  host.animateChanges?.();
}

const secsOf = (d) => Math.floor((d instanceof Date ? d.getTime() : Number(d) || Date.now()) / 1000);

const w = host.widget({
  // The host reads the counts (svc/provided.rs): every second while you type, the first key after
  // a pause at once, else on the widget's period (30 s), also while it runs in the tray. Quarters
  // from the start of yesterday (UTC), a key that moves once a day: enough to bridge a page that
  // did not run for hours.
  source: {
    from: "keys",
    args: ({ now }) => ({ since: Math.floor(now.getTime() / 86_400_000) * 86400 - 86400 }),
  },
  state: { session: { default: null } },
  tick: "minute",
  onData({ data, runner, config, state }) {
    if (runner) take(data, config, state.session);
  },
  async onAlarm({ name, runner, config, state }) {
    if (!runner || name !== "check") return;
    // The alarm is spent: the next one is asked for again whatever it is.
    alarmSet = undefined;
    try {
      const now = secsOf(new Date());
      await take(await host.keys({ since: sinceOf(state.session.value, now) }), config, state.session);
    } catch {
      syncAlarm(state.session.value, config);
    }
  },
  render({ data, state, config, now }) {
    draw(state.session.value, data, secsOf(now), config);
  },
  glance({ state, config, now }) {
    const s = state.session.value;
    presence(view(s, secsOf(now), config));
    return glanceOf(s, secsOf(now), config);
  },
});

host.setHeader({ refresh: false });
host.actions.on("took", () => {
  const now = secsOf(new Date());
  w.state.session.update((v) => tookBreak(v, now)).then(() => syncAlarm(w.state.session.value, w.config)).catch(() => {});
});
host.actions.on("snooze", () => {
  const now = secsOf(new Date());
  w.state.session.update((v) => snoozed(v, now, w.config)).then(() => syncAlarm(w.state.session.value, w.config)).catch(() => {});
});
