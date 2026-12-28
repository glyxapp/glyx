// The variant is only known once the shell has sent its context, before the widget opens.
let MODE = "pomodoro";
const PHASES = {
  focus: { name: "focus", cfg: "focus" },
  short: { name: "shortBreak", cfg: "shortBreak" },
  long: { name: "longBreak", cfg: "longBreak" },
};

const STR = {
  focus: { en: "Focus", vi: "Tập trung" },
  shortBreak: { en: "Short break", vi: "Nghỉ ngắn" },
  longBreak: { en: "Long break", vi: "Nghỉ dài" },
  timer: { en: "Timer", vi: "Hẹn giờ" },
  stopwatch: { en: "Stopwatch", vi: "Bấm giờ" },
  timesUp: { en: "Time's up", vi: "Hết giờ" },
  timerDone: { en: "{time} timer finished", vi: "Hẹn giờ {time} đã xong" },
  focusDone: { en: "Focus round done", vi: "Xong một lượt tập trung" },
  breakOver: { en: "Break over", vi: "Hết giờ nghỉ" },
  next: { en: "Next: {phase}, {n} min", vi: "Tiếp theo: {phase}, {n} phút" },
  nextStarted: { en: "Next: {phase}, {n} min — started", vi: "Tiếp theo: {phase}, {n} phút — đã bắt đầu" },
  // Short in Vietnamese: "Bắt đầu", "Tạm dừng" and "Tiếp tục" wrap the button on 6×4 and 6×8.
  start: { en: "Start", vi: "Chạy" },
  pause: { en: "Pause", vi: "Dừng" },
  resume: { en: "Resume", vi: "Tiếp" },
  skip: { en: "Skip", vi: "Bỏ qua" },
  skipTip: { en: "End this round and move on", vi: "Kết thúc lượt này, sang lượt sau" },
  lap: { en: "Lap", vi: "Vòng" },
  reset: { en: "Reset", vi: "Đặt lại" },
  until: { en: "until {time}", vi: "đến {time}" },
  roundOf: { en: "Round {n} of {every}", vi: "Lượt {n}/{every}" },
  goalToday: { en: "{done}/{goal} today", vi: "{done}/{goal} hôm nay" },
  doneToday: { en: "{done} today", vi: "{done} hôm nay" },
  // Rounds done today on another of the user's computers, after this one's.
  elsewhere: { en: "+{n} on {name}", vi: "+{n} trên {name}" },
  nOf: { en: "{n} of {every}", vi: "{n}/{every}" },
  phaseMin: { en: "{phase} · {n} min", vi: "{phase} · {n} phút" },
  ringsAt: { en: "rings at {time}", vi: "reo lúc {time}" },
  set: { en: "{time} set", vi: "đặt {time}" },
  // Short in Vietnamese: "vòng cuối" wraps the meta line on 6×4 and 6×8 at large text.
  oneLap: { en: "1 lap · last +{time}", vi: "1 vòng · cuối +{time}" },
  laps: { en: "{n} laps · last +{time}", vi: "{n} vòng · cuối +{time}" },
  lapHint: { en: "Lap to split the time", vi: "Bấm vòng để chia thời gian" },
  lapN: { en: "Lap {n}", vi: "Vòng {n}" },
  paused: { en: "paused", vi: "tạm dừng" },
  // Short durations, on the chips and in the tray / pill glance.
  secShort: { en: "{n}s", vi: "{n}s" },
  minShort: { en: "{n}m", vi: "{n}p" },
  hourShort: { en: "{n}h", vi: "{n}h" },
  chipTip: { en: "Start a {n} minute timer", vi: "Hẹn giờ {n} phút" },
  minutes: { en: "min", vi: "phút" },
  minutesTip: { en: "Minutes, or m:ss — Enter to start", vi: "Số phút, hoặc m:ss — Enter để bắt đầu" },
  round: { en: "Round", vi: "Lượt" },
  today: { en: "Today", vi: "Hôm nay" },
  nextLabel: { en: "Next", vi: "Tiếp theo" },
  fastest: { en: "Fastest", vi: "Nhanh nhất" },
  average: { en: "Average", vi: "Trung bình" },
  slowest: { en: "Slowest", vi: "Chậm nhất" },
};
const T = host.strings(STR);

let cfg = {};
// The timer being drawn or changed: a copy of the state `timer` (fresh() while none is stored).
let st = null;
let loop = null;
// Seen again: the stopwatch's sweep goes on at once (host.onVisibility, supports("visibility")).
host.onVisibility?.((seen) => seen && st && MODE === "stopwatch" && st.running && draw());
// host.widget's handle: the states `timer` and `stats`.
let widget = null;
// This computer among the user's ({ id, name }; id null while it does not sync): its key in `stats`.
let me = { id: null, name: "" };
host.device?.().then((d) => (me = d || me), () => {});
const meKey = () => me.id || "here";
const $ = (id) => document.getElementById(id);

/** The user's day, e.g. "2026-10-31", for the daily goal. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const phaseMs = (phase) => (Number(cfg[PHASES[phase].cfg]) || 1) * 60000;
const presets = () =>
  String(cfg.presets ?? "")
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => n > 0 && n <= 24 * 60);

function fresh() {
  if (MODE === "stopwatch") return { running: false, startedAt: 0, acc: 0, laps: [] };
  const total = MODE === "pomodoro" ? phaseMs("focus") : (presets()[0] || 5) * 60000;
  return { running: false, endsAt: 0, left: total, total, phase: "focus", round: 0, day: today(), done: 0 };
}

/** Milliseconds left on a countdown, or elapsed on the stopwatch. */
function value(now = Date.now()) {
  if (MODE === "stopwatch") return st.acc + (st.running ? now - st.startedAt : 0);
  return Math.max(0, st.running ? st.endsAt - now : st.left);
}

/** 1:05, 12:00, 1:02:03. Countdowns round up so "0:00" only shows when time is up. */
function clock(ms, up = MODE !== "stopwatch") {
  const s = up ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const hhmm = (t) => new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(t);

/**
 * The stored timer as it is drawn and changed now: a fresh one while none is stored. Days were
 * saved as Date.toDateString() before; today's keeps its count. New lengths in the settings apply
 * to a pomodoro round that has not started yet.
 */
function current(value = widget.state.timer.value) {
  const loaded = { ...fresh(), ...(value || {}) };
  if (loaded.day === new Date().toDateString()) loaded.day = today();
  if (MODE === "pomodoro" && !loaded.running && loaded.left === loaded.total) loaded.total = loaded.left = phaseMs(loaded.phase);
  return loaded;
}

/**
 * The rounds done today on this computer: its entry of the state `stats`, else the timer's.
 * `stats` has each computer's by its id (docs/profiles.md §6.4): two computers that run this
 * widget count apart, and neither writes over the other's.
 */
function doneToday() {
  const mine = widget.state.stats.value?.[meKey()];
  const s = mine?.day ? mine : st;
  return s.day === today() ? s.done : 0;
}

/** Today's rounds on the user's other computers, from `stats`: [{ name, done }], those with any. */
function othersToday() {
  return Object.entries(widget.state.stats.value || {})
    .filter(([k, s]) => k !== meKey() && s?.day === today() && s.done > 0)
    .map(([, s]) => ({ name: s.name || "", done: s.done }));
}

const save = () => widget.state.timer.set(st).catch((e) => host.setStatus("error", e.message));

/** The rounds done today follow the timer's, in this computer's entry of `stats` (kept for the user, backed up). */
function saveStats() {
  const s = widget.state.stats.value?.[meKey()];
  if (MODE === "pomodoro" && (s?.day !== st.day || s?.done !== st.done)) {
    widget.state.stats.patch({ [meKey()]: { day: st.day, done: st.done, name: me.name || "" } }).catch(() => {});
  }
}

/**
 * What the end of this round says: its kind of round and what comes next. Nothing when the
 * options turn notifications off: the alarm still rings the page. `started` when the page itself
 * says it, having started the next round; the alarm's notification never says so, as no page may
 * be running then to start it (one that opens later finds the round late and leaves it).
 */
function notification(started = false) {
  if (cfg.notify === false) return {};
  if (MODE === "timer") return { title: T("timesUp"), body: T("timerDone", { time: clock(st.total) }) };
  const every = Number(cfg.longEvery) || 4;
  const next = st.phase !== "focus" ? "focus" : (st.round + 1) % every === 0 ? "long" : "short";
  const body = T(started ? "nextStarted" : "next", { phase: T(PHASES[next].name), n: Math.round(phaseMs(next) / 60000) });
  return { title: T(st.phase === "focus" ? "focusDone" : "breakOver"), body };
}

/**
 * The host rings the end of a countdown (host.alarm): its notification comes on time with the
 * dashboard hidden or the page not running, and the page hears it (onAlarm). Without alarms (an
 * older host) the page notifies itself when it sees the end.
 *
 * The alarm follows the timer as this page finds it, not only its own buttons: a round already
 * running when the page opens (an update mid-round, a restore), another variant (whose end is not
 * this one's) and new options (its words) set it again or cancel it. `alarmSet`: what this page
 * last asked for, so the same is not asked again on every change.
 */
let alarms = host.supports?.("alarm") ?? false;
let alarmSet;
function syncAlarm() {
  if (!alarms) return;
  const on = MODE !== "stopwatch" && st.running;
  // A round past its end is ended()'s: the alarm rang (or is about to), or the round is late.
  if (on && st.endsAt <= Date.now()) return;
  const said = on ? notification() : null;
  const want = on ? JSON.stringify([st.endsAt, said]) : "";
  if (want === alarmSet) return;
  alarmSet = want;
  (on ? host.alarm.set("end", st.endsAt, said) : host.alarm.cancel("end")).catch(() => (alarms = false));
}

// --- sound ---------------------------------------------------------------------------------
// Browsers only let audio start from a click, so the context is opened on the first one and kept.
let audio = null;
function unlockAudio() {
  try { audio ??= new AudioContext(); audio.resume(); } catch {}
}
function chime() {
  if (cfg.sound === false || !audio) return;
  [0, 0.18, 0.36, 0.9, 1.08, 1.26].forEach((at, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + at;
    o.frequency.value = [880, 1175, 1568][i % 3];
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.4);
  });
}

// --- actions -------------------------------------------------------------------------------
function start() {
  if (MODE === "stopwatch") {
    st.startedAt = Date.now();
  } else {
    if (st.left <= 0) st.left = st.total;
    st.endsAt = Date.now() + st.left;
  }
  st.running = true;
}

function pause() {
  if (MODE === "stopwatch") st.acc = value();
  else st.left = value();
  st.running = false;
}

/** Moves a pomodoro to its next phase; `counted` when a focus round ran to the end. */
function nextPhase(counted) {
  if (st.day !== today()) Object.assign(st, { day: today(), done: 0 });
  if (st.phase === "focus") {
    if (counted) st.done++;
    st.round++;
    st.phase = st.round % (Number(cfg.longEvery) || 4) === 0 ? "long" : "short";
  } else {
    if (st.phase === "long") st.round = 0;
    st.phase = "focus";
  }
  st.total = st.left = phaseMs(st.phase);
  st.running = false;
}

/** When this page started: a round that ended before it ended while Glyx was closed. */
const loadedAt = Date.now();

/**
 * Time ran out. `late` when it ran out while the widget was closed: no auto-start, and nothing
 * said by the page. Otherwise its alarm said it, or (without alarms) the page says what it returns.
 */
function finish(late) {
  const said = !late && !alarms ? notification(MODE === "pomodoro" && !!cfg.autoStart) : null;
  if (MODE === "timer") {
    st.running = false;
    st.left = 0;
  } else {
    nextPhase(true);
    if (cfg.autoStart && !late) start();
  }
  return said;
}

/**
 * A countdown's end, seen by this widget's runner: its alarm went off, or a tick found it past
 * (the page started after it, or the alarm did not come). The timer moves on once whichever
 * page sees it (read-compare-write on the host), and that page rings.
 */
async function ended() {
  const now = Date.now();
  let late = null;
  let said = null;
  await widget.state.timer.update((value) => {
    st = current(value);
    late = null;
    if (MODE === "stopwatch" || !st.running || st.endsAt > now) return value;
    late = st.endsAt < loadedAt;
    said = finish(late);
    return st;
  });
  if (late === null) return;
  if (!late) chime();
  // For a pet, if one is about (it hears only that a timer ended).
  if (!late) host.emit?.("timer.done");
  if (said?.title) host.notify(said.title, said.body).catch(() => {});
  saveStats();
  syncAlarm();
}

function reset() {
  if (MODE === "stopwatch") {
    st = fresh();
  } else if (MODE === "pomodoro" && !st.running && st.left === st.total) {
    // A second reset on an untouched round starts the cycle over.
    st = { ...fresh(), day: st.day, done: st.done };
  } else {
    st.running = false;
    st.left = st.total;
  }
}

function setTimer(minutes) {
  st.total = st.left = Math.round(minutes * 60000);
  start();
}

// The widget draws again when the state changed (host.widget), at once: the change shows before
// the host has it.
function act(fn) {
  return () => {
    unlockAudio();
    st = current();
    fn();
    save();
    saveStats();
    syncAlarm();
  };
}

$("go").addEventListener("click", act(() => (st.running ? pause() : start())));
// Mini and taller than a line, the ring is all there is: clicking it starts and pauses (only
// while the buttons are hidden, index.html).
$("dial").addEventListener("click", () => {
  if (!$("go").getClientRects().length) $("go").click();
});
$("reset").addEventListener("click", act(reset));
// The command palette's "Start the timer": for the minutes typed, else as it is set.
host.commands?.on("start", ({ text }) => {
  const minutes = Number.parseFloat(String(text).replace(",", "."));
  act(() => (MODE !== "stopwatch" && minutes > 0 && minutes <= 600 ? setTimer(minutes) : st.running || start()))();
});
$("skip").addEventListener("click", act(() => nextPhase(false)));
$("lap").addEventListener("click", act(() => {
  st.laps.unshift(value());
  st.laps.length = Math.min(st.laps.length, 50);
}));

// --- rendering -----------------------------------------------------------------------------
/** The page's own words (labels marked data-t in index.html, the buttons' words and tips). */
function words() {
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = T(el.dataset.t);
  for (const id of ["skip", "lap", "reset"]) $(id).textContent = T(id);
  $("skip").title = T("skipTip");
  $("lap").title = T("lap");
  $("reset").title = T("reset");
}

function chips() {
  const list = presets().map((m) => {
    const b = document.createElement("button");
    b.className = "sk-deco";
    b.textContent = m >= 60 && m % 60 === 0 ? T("hourShort", { n: m / 60 }) : T("minShort", { n: m });
    b.title = T("chipTip", { n: m });
    b.addEventListener("click", act(() => setTimer(m)));
    return b;
  });
  const input = document.createElement("input");
  input.className = "sk-deco";
  input.placeholder = T("minutes");
  input.title = T("minutesTip");
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const [a, b] = input.value.split(":").map(Number);
    const minutes = b == null ? a : a + b / 60;
    if (minutes > 0 && minutes <= 24 * 60) {
      input.value = "";
      act(() => setTimer(minutes))();
    }
  });
  $("chips").replaceChildren(...list, input);
}

/** What the face and the glance show at `now`: the time, and the phase and its line. */
function view(now = Date.now()) {
  const v = value(now);
  const idle = MODE === "stopwatch" ? !st.running && !st.acc : !st.running && st.left === st.total;
  const done = MODE === "timer" && !st.running && st.left === 0;
  let phase = "";
  // The meta line's parts, joined with " · ".
  let meta = [];
  if (MODE === "pomodoro") {
    const every = Number(cfg.longEvery) || 4;
    const goal = Number(cfg.dailyGoal) || 0;
    const count = doneToday();
    phase = T(PHASES[st.phase].name);
    meta = [
      st.running ? T("until", { time: hhmm(st.endsAt) }) : T("roundOf", { n: (st.round % every) + 1, every }),
      goal ? T("goalToday", { done: count, goal }) : count ? T("doneToday", { done: count }) : "",
      ...othersToday().map((o) => T("elsewhere", { n: o.done, name: o.name })),
    ].filter(Boolean);
  } else if (MODE === "timer") {
    phase = T(done ? "timesUp" : "timer");
    meta = [st.running ? T("ringsAt", { time: hhmm(st.endsAt) }) : T("set", { time: clock(st.total) })];
  } else {
    phase = T("stopwatch");
    const splits = st.laps.map((total, i) => total - (st.laps[i + 1] || 0));
    meta = st.laps.length
      ? [T(st.laps.length > 1 ? "laps" : "oneLap", { n: st.laps.length, time: clock(splits[0], false) })]
      : st.running ? [T("lapHint")] : [];
  }
  return { v, idle, done, phase, meta };
}

function draw() {
  const now = Date.now();
  const { v, idle, done, phase, meta } = view(now);
  document.body.className = [
    idle && "idle",
    !idle && !st.running && !done && "paused",
    done && "done",
    MODE === "pomodoro" && st.phase !== "focus" && "rest",
  ].filter(Boolean).join(" ");

  $("time").textContent = clock(v);
  // The ring empties as a countdown runs; on the stopwatch it sweeps once a minute.
  const pct = MODE === "stopwatch" ? ((v % 60000) / 60000) * 100 : st.total ? (v / st.total) * 100 : 0;
  $("prog").setAttribute("stroke-dashoffset", String(100 - pct));
  $("lbar").style.width = `${pct}%`;
  $("go").textContent = T(st.running ? "pause" : idle || done ? "start" : "resume");
  // Mini sizes draw the button as a round ▶ / ❚❚ from this (index.html).
  $("go").dataset.state = st.running ? "pause" : "start";

  if (MODE === "pomodoro") {
    const every = Number(cfg.longEvery) || 4;
    const goal = Number(cfg.dailyGoal) || 0;
    const count = doneToday();
    $("dots").replaceChildren(...Array.from({ length: goal }, (_, i) => {
      const dot = document.createElement("i");
      if (i < count) dot.className = "on";
      return dot;
    }));
    // Half wide: the round within the cycle as segments, the goal as a bar, the next phase.
    const round = st.round % every;
    $("cyc").replaceChildren(...Array.from({ length: every }, (_, i) => {
      const seg = document.createElement("i");
      if (i < round) seg.className = "on";
      else if (i === round && st.phase === "focus") seg.className = "cur";
      return seg;
    }));
    $("stRound").textContent = T("nOf", { n: round + (st.phase === "focus" ? 1 : 0) || every, every });
    $("stGoalRow").hidden = !goal;
    $("stGoal").style.width = `${goal ? Math.min(100, (count / goal) * 100) : 0}%`;
    $("stToday").textContent = `${count} / ${goal}`;
    const next = st.phase !== "focus" ? "focus" : (st.round + 1) % every === 0 ? "long" : "short";
    $("stNext").textContent = T("phaseMin", { phase: T(PHASES[next].name), n: Math.round(phaseMs(next) / 60000) });
  } else if (MODE === "stopwatch") {
    const splits = st.laps.map((total, i) => total - (st.laps[i + 1] || 0));
    const fastest = Math.min(...splits);
    const slowest = Math.max(...splits);
    $("lap").disabled = !st.running;
    $("laps").replaceChildren(...st.laps.map((total, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      const split = document.createElement("small");
      const bar = document.createElement("span");
      const fill = document.createElement("i");
      const b = document.createElement("b");
      name.textContent = T("lapN", { n: st.laps.length - i });
      split.textContent = `+${clock(splits[i], false)}`;
      name.append(split);
      // Fastest and slowest only mean something with two laps or more.
      if (splits.length > 1 && fastest !== slowest) li.className = splits[i] === fastest ? "best" : splits[i] === slowest ? "worst" : "";
      bar.className = "sbar";
      fill.style.width = `${slowest ? (splits[i] / slowest) * 100 : 0}%`;
      bar.append(fill);
      b.textContent = clock(total, false);
      li.append(name, bar, b);
      return li;
    }));
    $("lapsum").hidden = splits.length < 2;
    if (splits.length > 1) {
      $("lsBest").textContent = clock(fastest, false);
      $("lsAvg").textContent = clock(st.laps[0] / splits.length, false);
      $("lsWorst").textContent = clock(slowest, false);
    }
  }
  $("phase").textContent = phase;
  $("dsub").textContent = phase;
  // Each part after the first in a span, so a tight card can leave it out (index.html).
  const [lead = "", ...more] = meta;
  $("meta").replaceChildren(lead, ...more.map((m) => Object.assign(document.createElement("span"), { className: "m2", textContent: ` · ${m}` })));

  clearTimeout(loop);
  // The faces move on with the widget's tick, once a second while it runs, from the host's clock
  // too while the dashboard is hidden. The stopwatch's ring sweeps once a minute: it is drawn
  // five times a second while it runs and someone sees it (host.visible: not in the tray, not
  // parked or under another card), or it would jump 6° a second.
  loop = MODE === "stopwatch" && st.running && host.visible !== false ? setTimeout(draw, 200) : null;
}

/** Tray icon and overlay pill: "24m" with a progress bar while something is running or paused. */
function glance() {
  const { v, idle, phase, meta: parts } = view();
  if (idle) return null;
  const meta = parts.join(" · ");
  const s = MODE === "stopwatch" ? Math.floor(v / 1000) : Math.ceil(v / 1000);
  const text = T(s >= 3600 ? "hourShort" : s >= 60 ? "minShort" : "secShort", { n: s >= 3600 ? Math.floor(s / 3600) : s >= 60 ? Math.floor(s / 60) : s });
  const sub = `${phase}${st.running ? "" : ` · ${T("paused")}`}\n${meta}`;
  const progress = MODE === "stopwatch" || !st.total ? undefined : Math.round(100 - (v / st.total) * 100);
  // The tray and pills only show it when glyx.yml names this widget there.
  return {
    text, sub, progress, tooltip: `${phase} ${clock(v)}\n${meta}`,
    level: MODE === "timer" && !st.running && !v ? "warn" : "ok",
    // For the smart pill: a countdown that ended wants you, a paused one can wait.
    stage: MODE === "timer" && !st.running && !v ? "alert" : st.running ? "now" : "idle",
  };
}

/**
 * The options and variant in use, and the timer as stored; its alarm follows them, from the card
 * or its hidden frame (a panel's copy is the card's).
 */
function follow(config) {
  MODE = host.variant || "pomodoro";
  cfg = config;
  st = current();
  if (host.mode !== "panel") syncAlarm();
}

host.setHeader({ refresh: false });
widget = host.widget({
  // Nothing to load: the time. The host ticks the page while the dashboard is hidden and the
  // widget is in the tray or a pill (svc/provided.rs).
  source: { from: "clock" },
  state: {
    // Each widget keeps its own timer (two kitchen timers run apart), @w/<id>/timer:<variant>.
    // Before, all widgets of a variant shared `timer:<variant>`, which the widgets shown at the
    // first start take over. It is kept, but marked with the time it moved: a widget that opens
    // within a minute of that (the same start, however the loads are staggered) takes it over
    // too; one added later starts fresh instead of from a copy of a round that has long moved on
    // (and would ring a second time).
    timer: {
      default: null,
      key: () => `timer:${host.variant || "pomodoro"}`,
      legacy: () => [`timer:${host.variant || "pomodoro"}`, `timer:${host.variant || "pomodoro"}:moved`],
      migrate(old, from, { config }) {
        MODE = host.variant || "pomodoro";
        cfg = config;
        const key = `timer:${MODE}`;
        const movedAt = old?.[`${key}:moved`];
        const shared = movedAt && !(Date.now() - movedAt < 60000) ? null : old?.[key];
        if (shared && !movedAt) host.storage.set(`${key}:moved`, Date.now()).catch(() => {});
        return { ...fresh(), ...(shared || {}) };
      },
    },
    // The focus rounds done today, each computer's by its id ({ day, done, name }), the user's
    // own; the timer keeps this computer's too.
    stats: { default: null },
  },
  // Every second while it runs; nothing moves while it does not.
  tick: ({ state }) => (state.timer?.value?.running ? "second" : null),
  // The end of a countdown, on one page of the widget: its alarm, or a tick past it.
  onAlarm({ name, runner, config }) {
    follow(config);
    if (runner && name === "end") ended();
  },
  onTick({ runner, config }) {
    follow(config);
    // The alarm is due first; a tick finds the end when it did not come (or the page started after it).
    if (runner && MODE !== "stopwatch" && st.running && st.endsAt <= Date.now() - (alarms ? 1500 : 0)) ended();
  },
  render({ config, changed }) {
    follow(config);
    if (changed.includes("init") || changed.includes("config") || changed.includes("variant")) {
      words();
      if (MODE === "timer") chips();
    }
    draw();
  },
  glance({ config }) {
    follow(config);
    return glance();
  },
});
