// One page of a plugin in a frame, from its first load to its last: a card, a hidden frame, a
// widget's panel, a mini app's screen, the pet, a Widget lab card. Each kind used to write
// this lifecycle out for itself, and they had drifted apart (a lab card was told no apiVersion,
// only a card's unload let go of what its page was loading). A session owns what they share:
//
// - the frame id (frames.js), a new one every time its page loads again, so the old page's
//   writes and answers are told from the new one's;
// - whether the page said it is ready, and the handshake when it does: the watchdog hears it, then
//   the page is told its theme and its context, then asked for its first refresh ("init");
// - the context: `baseContext` and the kind's own fields over it;
// - reload (a new frame id, not ready, the page's address set again, the watchdog told) and
//   unload (emptied, for a page that stopped answering);
// - its entry in the registry (frame-registry.js), through which the plugin's pushes, its calls
//   and the watchdog reach it, and the guard that keeps an answer from a page loaded since;
// - the way out: a page that goes (its frame closes, or loads again) is first told nobody sees
//   it, and its calls are answered for a moment more (LEAVE_MS), so what it held back until
//   then (a note's last keys, before their debounce) reaches the host. And before Glyx itself
//   goes, every page of the window is told so and their writes are waited for (settleFrames).
//
// What a kind draws around its frame, and the messages only it understands, stay with the kind.
// Pure of the DOM: test/shell/frame-session.test.mjs, test/shell/settle.test.mjs.

import { newFrame, bootFrame, frameClosed, writesStirred, written } from "./frames.js";
import { addFrame, common, heardBack } from "./frame-registry.js";
import { watchdog as shellWatchdog } from "./watchdog.js";
import { LOCALE, TIME_ZONE } from "./host.js";

/**
 * How long a page on its way out is still answered, and how long the window's pages say nothing
 * new before settleFrames counts them done. A time, not a turn of the event loop: the word that
 * nobody sees the page crosses to its frame, and what the page sends on hearing it crosses back.
 * The frame is out of sight by then (its kind hides it at once), so nobody waits for it.
 */
export const LEAVE_MS = 150;
/**
 * How long settleFrames waits at most: under the host's own deadline (settle.rs DEADLINE). Most of
 * it only for a page that heard it is unseen and is still saving (a slow computer): one that does
 * not answer within HEARD_MS is not waited for.
 */
export const SETTLE_MS = 3500;
/** How long settleFrames waits for each page to say it heard it is unseen (`unseen(true)`). */
export const HEARD_MS = 1000;

/**
 * A context as text, to tell one from the one last told. A route's params come from the page
 * (openPanel) and may hold what JSON has no word for (a BigInt, an object that holds itself):
 * such a context is like no other, and is told each time, where the reading of it threw at every
 * load of the dashboard while that panel was open.
 */
function keyOf(data) {
  try {
    return JSON.stringify(data);
  } catch {
    return Symbol("unlike any other");
  }
}
let pings = 0;

/** Every session not closed yet, a Widget lab card's too (which is in no registry). */
const sessions = new Set();

/**
 * What every frame tells its page of itself (glyx-sdk.js applyContext): the widget it calls as,
 * its frame id, the apiVersion its manifest declares, the language and time zone, and the fields
 * a kind sets for itself at what they are for a page with nothing to say: no variant, fitting its
 * content, no grid size, seen, a card, the one that does what is done once per tick (`runner`).
 */
export function baseContext({ instance, frame, apiVersion = null }) {
  return {
    variant: null, fixed: false, cols: null, rows: null, px: null, inset: null, locale: LOCALE, timeZone: TIME_ZONE,
    mode: "card", instance, frame, runner: true, visible: true, apiVersion: apiVersion ?? null,
  };
}

/**
 * A session for one frame. `o`:
 * - `kind`: its kind in the registry; `idKind`: the prefix of its frame ids when it is another;
 * - `instance()`: the widget id it calls as; `apiVersion()`: its manifest's;
 * - `boot` { instance, invoke }: its config is asked of the host as the frame is made, so the
 *   page's first call finds the answer waiting (frames.js bootFrame); left out, it asks itself;
 * - `send(wire)`: posts to its page; `load(src)`: sets the page's address; `src()`: the address a
 *   reload loads (`n`: how many reloads so far, for an address that must differ);
 * - `theme()`: what its theme event carries; `context()`: its own context fields, over the base;
 * - `greet()`: in place of telling theme then context when the page is ready (a card tells them
 *   its own way); `onReady(m)`, `onReload()`, `onUnload()`: the kind's own part of each;
 * - `entry`: the rest of its registry entry (`w`, `win`, `seen`, `el`, `answer`, `menu`, `fail`,
 *   `recover`, `parked`, `drop`, `renderer`), or null for a frame that is in no registry and
 *   that the watchdog does not watch (a lab card: the plugin's pushes are not for it);
 * - `watchdog`: for tests.
 * Returns { frame, ready, leaving, entry, post(msg), context(), tellContext(changed?), tellTheme(),
 * hello(m), common(m), takes(m), replier(), reload(src?), unload(), close(after?), unseen(),
 * seenAgain() }.
 */
export function frameSession(o) {
  const dog = o.entry === null ? null : o.watchdog || shellWatchdog;
  const mint = () => (o.boot ? bootFrame(o.idKind || o.kind, o.boot.instance, o.boot.invoke) : newFrame(o.idKind || o.kind));
  let id = mint();
  let ready = false;
  let loads = 0;
  let closed = false;
  /** The context its page was last told ({ data, key: that as JSON }), whoever posted it. */
  let told = null;
  /** While its page is on its way out (leave): { then: what becomes of the frame after }. */
  let parting = null;
  /** The frame went for good: a closed one, once its page's last calls were answered. */
  let gone = false;

  function post(msg) {
    if (msg.event === "context") told = { data: msg.data, key: keyOf(msg.data) };
    o.send({ glyx: 1, ...msg });
  }
  const context = () => ({ ...baseContext({ instance: o.instance(), frame: id, apiVersion: o.apiVersion?.() }), ...o.context?.() });
  /** Tells its page its context; with `changed`, only when it is not what the page was last told. */
  function tellContext(changed = false) {
    if (!ready) return;
    const data = context();
    if (changed !== true || told?.key !== keyOf(data)) post({ event: "context", data });
  }
  const tellTheme = () => ready && post({ event: "theme", data: o.theme() });
  /**
   * Tells its page nobody sees it now, the rest of its context as it was last told: the page
   * pauses, and sends what it held back until it heard so (a note's last keys). A card parked,
   * every frame before Glyx goes (settleFrames), a page on its way out (leave).
   */
  const unseen = (ask = false) => {
    if (!(ready && told)) return Promise.resolve();
    post({ event: "context", data: { ...told.data, visible: false } });
    // With `ask`, a ping after it: the page answers once every listener of the context ran, so
    // a save it starts on hearing it is under way by then (settleFrames). Only a page that
    // answers pings is asked (its ready said `watchdog: 1`), and only through a registry entry.
    if (!ask || !pongs || !entry) return Promise.resolve();
    const seq = `heard-${++pings}`;
    return new Promise((r) => {
      heardBack.set(seq, { run: r, entry });
      post({ event: "ping", data: seq });
      // A page that does not answer is not waited for (settleFrames), nor kept in the map.
      setTimeout(() => heardBack.delete(seq) && r(), HEARD_MS);
    });
  };
  /** After `unseen`, for a page that stays after all: its context as it is; a parked card stays unseen. */
  const seenAgain = () => void (entry?.parked?.() || tellContext());

  /**
   * Its page goes, and `then` is what becomes of the frame (it loads again, or is taken away).
   * The page is told nobody sees it, and for LEAVE_MS its calls are still answered, under the
   * frame id it made them with: what it sends on hearing so would otherwise find its listener
   * gone, or a new page's frame id. No push or context reaches it meanwhile (not ready). A page
   * that never said ready holds nothing back: `then` runs at once. Asked again while it waits
   * (a reload, then a close), the last `then` is the one that runs.
   */
  function leave(then) {
    if (parting) return void (parting.then = then);
    if (!ready) return then();
    unseen();
    ready = false;
    parting = { then };
    setTimeout(() => {
      const last = parting.then;
      parting = null;
      last();
    }, LEAVE_MS);
  }

  /** Whether its page answers pings (its ready said `watchdog: 1`). */
  let pongs = false;

  /** The page said it is ready (`m`, its message): the handshake. */
  function hello(m) {
    ready = true;
    pongs = m?.watchdog === 1;
    dog?.ready(entry, m);
    o.onReady?.(m);
    if (o.greet) o.greet();
    else (tellTheme(), tellContext());
    post({ event: "refresh", data: "init" });
  }

  /**
   * A reply for a call the page makes now: it reaches the page that asked, or nobody. A page
   * loaded since has a new frame id and numbers its calls from 1 again, so the old page's answer
   * would settle one of its own calls.
   */
  function replier() {
    const asked = id;
    return (msg) => id === asked && post(msg);
  }

  /**
   * Loads its page again, at `src` (default `o.src(n)`): a new frame, which says ready again.
   * The page there now is let out first (leave), so the new one starts LEAVE_MS later.
   */
  function reload(src = o.src(++loads)) {
    if (closed) return;
    leave(() => {
      frameClosed(id);
      id = mint();
      told = null;
      ready = false;
      o.onReload?.();
      o.load(src);
      dog?.loading(entry);
    });
  }

  /** Empties the frame, which stops what its page runs; the host lets go of what it was loading. */
  function unload() {
    ready = false;
    frameClosed(id);
    o.onUnload?.();
    o.load("about:blank");
  }

  /**
   * The frame goes for good: out of the registry, the watchdog and the host's loads, once its
   * page was let out (leave). `after` then takes its element out of the document: the kind hides
   * it when it closes, and removes it only here, since a frame out of the document has no page
   * to answer.
   */
  function close(after) {
    if (closed) return;
    closed = true;
    leave(() => {
      gone = true;
      sessions.delete(api);
      frameClosed(id);
      unframe?.();
      dog?.forget(entry);
      after?.();
    });
  }

  // The kind's fields keep their getters (`w`: the widget as it is now).
  const entry = o.entry === null ? null : Object.defineProperties({
    kind: o.kind,
    post,
    ready: () => ready,
    frame: () => id,
    seenChanged: () => tellContext(),
    unload,
  }, Object.getOwnPropertyDescriptors(o.entry));
  const unframe = entry && addFrame(entry);
  dog?.loading(entry);

  const api = {
    get frame() { return id; },
    get ready() { return ready; },
    /** Whether its page is on its way out (leave): until it is, only its calls and pongs count. */
    get leaving() { return !!parting; },
    entry, post, context, tellContext, tellTheme, hello, replier, reload, unload, close, unseen, seenAgain,
    /** What every frame sends alike (a call, an item menu, a pong: frame-registry.js common); true when `m` was one. */
    common: (m) => !!entry && common(entry, m, dog),
    /**
     * Whether the kind still handles message `m` of its page: any, while the page runs; of a page
     * on its way out only its calls and pongs (what it shows or asks of its frame is nobody's
     * now); none once the frame is gone.
     */
    takes: (m) => !gone && (!parting || typeof m?.method === "string" || m?.type === "pong"),
  };
  sessions.add(api);
  return api;
}

/**
 * Before Glyx goes (settle.rs: Quit, an update, a restart): every page of this window, whatever
 * its kind, is told nobody sees it, as when the window hides, so each sends what it held back.
 * Then the writes they sent are waited for (frames.js written), until `quiet` ms passed with no
 * new one and no answer: a reply can set off the write the SDK held back behind it, or the one a
 * page makes over what it just read (Notes). Resolves after `limit` ms
 * whatever is still under way: an exit never waits on a page that hangs.
 */
export async function settleFrames({ quiet = LEAVE_MS, limit = SETTLE_MS, heardIn = HEARD_MS } = {}) {
  // Each page first says it heard (or HEARD_MS pass: one that hangs is not waited for), so a slow
  // page's save has started before the writes are counted; a quiet moment alone missed it.
  const t0 = Date.now();
  const heard = Promise.all([...sessions].map((s) => s.unseen(true)));
  let wait;
  await Promise.race([heard, new Promise((r) => (wait = setTimeout(r, Math.min(heardIn, limit))))]);
  clearTimeout(wait);
  const calm = async () => {
    let before;
    do {
      before = writesStirred();
      await new Promise((r) => setTimeout(r, quiet));
      await written();
    } while (writesStirred() !== before);
  };
  let timer;
  await Promise.race([calm(), new Promise((r) => (timer = setTimeout(r, Math.max(0, limit - (Date.now() - t0)))))]);
  clearTimeout(timer);
}

/**
 * What the host asks of the main window before Glyx goes (`glyx:settle`, settle.rs): settled, it
 * answers as a screen window answers its closing (screen-window.js): "drained", with the token
 * the host sent to this window alone, to the host itself. `d.back`: Glyx stays after all (an
 * update that would not install), and the pages hear their context as it is again. `times`:
 * settleFrames' (tests).
 */
export async function hostSettle(d, emitTo = window.__TAURI__.event.emitTo, times = {}) {
  if (d?.back) return void [...sessions].forEach((s) => s.seenAgain());
  await settleFrames(times);
  await emitTo({ kind: "App" }, "glyx:screen", { label: "main", type: "drained", token: d?.token ?? null });
}
