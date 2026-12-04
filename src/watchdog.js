// The watchdog of plugin pages (DESIGN.md §12): the plugin frames of the main window share one
// renderer, so a page stuck in a loop stills every widget there. Two checks:
//
// - a page that loads must say it is ready (glyx-sdk.js, on DOMContentLoaded) within READY_MS,
//   else its frame fails ("did not start") with a way to load it again;
// - every PING_MS the shell pings every ready page that answers pings, seen or not (a parked
//   card, a card under another in its stack, every card while the window is hidden, the hidden
//   frames of the tray and pills): a pong is cheap, and only pages asked together can be told
//   apart. The SDK answers at once ({ type: "pong" }).
//
// Pages are compared within their renderer only (`f.renderer`, "main" when unset): the frames of
// the main window are one group, a mini app's screen in a window of its own (its own webview) is
// another. A page stuck in a loop holds its group's renderer, so then *no* page of that group
// answers, and which one is stuck cannot be told from here: emptying them all would stop every
// widget and free nothing (the loop runs on until it ends). So when nobody in a group answers,
// nobody is blamed; `onStall` is told (the shell says so once), and the pages carry on when the
// loop ends. A page is stopped only when it stays silent while another of its group answers, in
// MISSES rounds in a row: it is unloaded (its iframe emptied) and marked "stopped responding",
// with Reload; a parked card is let go instead (`f.drop`), as it would be later anyway.
// - a page that failed to start in time and says it is ready after all is put back (`recover`):
//   at start, a busy renderer makes every page late.
//
// Only pages whose SDK says it answers pings (`ready` with `watchdog: 1`) are pinged, so a page of
// an older SDK, or one with none, is never unloaded for not answering. A round that comes late
// (the computer slept, the shell itself was busy) checks nothing: the pages were not the ones
// that were late. A page that went (out of the registry) or loads again during a round counts
// neither as answering nor as silent. Pure of the DOM: test/shell/watchdog.test.mjs.

import { allFrames } from "./frame-registry.js";
import { t } from "./i18n.js";

export const READY_MS = 15000;
export const PING_MS = 30000;
export const PONG_MS = 10000;
/** Rounds in a row a page stays silent while others of its renderer answer before it is stopped. */
export const MISSES = 2;
/** How late a timer may fire before its round counts as the shell's own delay, not the pages'. */
const LATE_MS = 5000;

/**
 * A watchdog over the frames of frame-registry.js. `opts`: { frames() (default allFrames),
 * setTimeout, clearTimeout, setInterval, now(), readyMs, pingMs, pongMs, onStall } for tests.
 */
export function createWatchdog(opts = {}) {
  const frames = opts.frames || allFrames;
  const later = opts.setTimeout || ((f, ms) => setTimeout(f, ms));
  const cancel = opts.clearTimeout || ((t) => clearTimeout(t));
  const every = opts.setInterval || ((f, ms) => setInterval(f, ms));
  const now = opts.now || (() => Date.now());
  const { readyMs = READY_MS, pingMs = PING_MS, pongMs = PONG_MS } = opts;
  /** Told when a whole renderer's pages stayed silent in a round (it is held up), with how many rounds in a row. */
  let onStall = opts.onStall || null;
  let stalls = 0;
  /** frame -> { timer (ready), answers (pings), pinged (seq waited for), answered, misses, dead, late } */
  const state = new WeakMap();
  const fresh = () => ({ answers: false, pinged: null, answered: false, misses: 0, dead: false, late: false });
  const of = (f) => {
    let s = state.get(f);
    if (!s) state.set(f, (s = { timer: 0, ...fresh() }));
    return s;
  };
  let seq = 0;
  let round = 0;

  /** Frame `f` starts loading its page (a new frame, or loaded again): it must be ready in time. */
  function loading(f) {
    const s = of(f);
    cancel(s.timer);
    Object.assign(s, fresh());
    s.timer = later(() => {
      s.timer = 0;
      if (frames().includes(f) && !f.ready()) {
        s.late = true;
        f.fail?.(t("did not start in {s} s", { s: Math.round(readyMs / 1000) }));
      }
    }, readyMs);
  }

  /** Frame `f`'s page said it is ready (`m`: its message; `watchdog: 1` when it answers pings). */
  function ready(f, m = {}) {
    const s = of(f);
    cancel(s.timer);
    const late = s.late;
    Object.assign(s, fresh(), { timer: 0, answers: m.watchdog === 1 });
    if (late) f.recover?.();
  }

  /** Frame `f`'s page answered ping `m.seq`. */
  function pong(f, m = {}) {
    const s = state.get(f);
    if (s && s.pinged != null && s.pinged === m.seq) s.answered = true;
  }

  /** Frame `f` went (closed, dropped): nothing more is checked of it. */
  function forget(f) {
    const s = state.get(f);
    if (s) cancel(s.timer);
    state.delete(f);
  }

  /** Stops frame `f`, blamed for holding up its renderer. */
  function stop(f) {
    if (f.parked?.() && f.drop) return void f.drop();
    state.get(f).dead = true;
    f.unload?.();
    f.fail?.(t("stopped responding, so Glyx stopped it"));
  }

  /** One round: pings the pages that answer pings, then checks them PONG_MS later. */
  function ping() {
    const at = now();
    const mine = ++round;
    /** [frame, the seq it was asked] */
    const asked = [];
    for (const f of frames()) {
      const s = state.get(f);
      if (!s?.answers || s.dead || !f.ready()) continue;
      s.pinged = `p${++seq}`;
      s.answered = false;
      asked.push([f, s.pinged]);
      f.post({ event: "ping", data: s.pinged });
    }
    if (!asked.length) return;
    later(() => {
      // Still this round's: the frame is in the registry and was not loaded again meanwhile.
      const live = asked.filter(([f, p]) => state.get(f)?.pinged === p && frames().includes(f)).map(([f]) => f);
      const done = () => { for (const [f, p] of asked) { const s = state.get(f); if (s?.pinged === p) s.pinged = null; } };
      // A newer round started, or this check came late (the shell was the one held up).
      if (mine !== round || now() - at > pongMs + LATE_MS) return done();
      const groups = new Map();
      for (const f of live) {
        const g = f.renderer || "main";
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(f);
      }
      const blamed = [];
      let stalled = false;
      for (const list of groups.values()) {
        const silent = list.filter((f) => !state.get(f).answered);
        if (!silent.length) {
          for (const f of list) state.get(f).misses = 0;
          continue;
        }
        // Nobody of this renderer answered: it is held up by one of them, not knowable which.
        if (silent.length === list.length) {
          stalled = true;
          continue;
        }
        for (const f of list) {
          const s = state.get(f);
          s.misses = s.answered ? 0 : s.misses + 1;
          if (s.misses >= MISSES) blamed.push(f);
        }
      }
      done();
      if (stalled) onStall?.(++stalls);
      else stalls = 0;
      for (const f of blamed) stop(f);
    }, pongMs);
  }

  let last = now();
  /** Starts the rounds; a round after a sleep (its interval came late) only starts over. */
  function start() {
    return every(() => {
      const t = now();
      const late = t - last > pingMs + LATE_MS;
      last = t;
      if (!late) ping();
    }, pingMs);
  }

  return {
    loading, ready, pong, forget, ping, start,
    dead: (f) => !!state.get(f)?.dead,
    set onStall(cb) { onStall = cb; },
  };
}

/** The shell's watchdog, started by main.js. */
export const watchdog = createWatchdog();
