// Every frame the shell runs a plugin page in, in one registry: a card on the dashboard (parked
// or not), a hidden frame (headless.js), a widget's panel (panel.js), a mini app's screen
// (screen.js, on the dashboard or in a window of its own) and the pet (pet.js). Each
// says what kind it is, which widget it calls as, how to post to it, whether it is ready, whether
// anyone can see it, and what it can do (an item menu drawn over it). What reaches "every page of
// a plugin" (state, storage, sources, alarms, packs) goes through here, so no kind is left out,
// and the messages every frame sends alike (its calls, item menus, the watchdog's pong) are
// handled once (common()).
//
// Pure of the DOM but for item menus, which item-menu.js draws: test/shell/frame-registry.test.mjs.

/**
 * @typedef {{
 *   kind: "card" | "headless" | "panel" | "screen" | "pet",
 *   w: { id: string, cfg: { plugin: string, title?: string, itemActions?: object } },
 *   win(): Window | null,
 *   post(msg: object): void,
 *   ready(): boolean,
 *   frame(): string | null,
 *   seen(): boolean,
 *   parked?(): boolean,
 *   el?(): HTMLElement | null,
 *   answer?(m: object, reply: (msg: object) => void): void,
 *   menu?(m: object, el: HTMLElement): void,
 *   seenChanged?(): void,
 *   fail?(message: string): void,
 *   recover?(): void,
 *   unload?(): void,
 *   drop?(): void,
 *   renderer?: string,
 * }} Frame
 * `seen()`: someone can see the page now (a card on the page shown, not under another card of its
 * stack, in a window that is shown; a panel or page screen open in such a window; a screen window
 * not minimized). A page nobody sees has no real click or key, whatever its `gesture` says.
 * `el()`: the iframe an item menu is drawn over, or null where none can be (a screen's window).
 * `seenChanged()`: the main window was shown or hidden (setWindowSeen): the frame tells its page.
 * `renderer`: the webview the page runs in, "main" (the default) for the main window's; the
 * watchdog compares pages of one renderer only. `drop()`: a parked card let go (watchdog.js).
 */

/** @type {Set<Frame>} */
const entries = new Set();

/** Adds frame `f`; returns a function that takes it out again. */
export function addFrame(f) {
  entries.add(f);
  return () => entries.delete(f);
}

/** The frame whose page is window `win` (the `source` of a message), or null. */
export function frameOf(win) {
  if (!win) return null;
  for (const f of entries) if (f.win() === win) return f;
  return null;
}

/**
 * The ready frames of `plugin` (any, for null), of widget `instance` when given. `parked`: with the
 * parked cards (default); `kinds`: only these kinds.
 */
export function* framesOf(plugin, { instance = null, parked = true, kinds = null } = {}) {
  for (const f of entries) {
    if (!f.ready() || (plugin != null && f.w.cfg.plugin !== plugin) || (instance && f.w.id !== instance)) continue;
    if ((!parked && f.parked?.()) || (kinds && !kinds.includes(f.kind))) continue;
    yield f;
  }
}

/** Posts `msg` to every ready frame of `plugin` (framesOf's `opts`), but `opts.except`. */
export function tell(plugin, msg, opts = {}) {
  for (const f of [...framesOf(plugin, opts)]) if (f !== opts.except) f.post(msg);
}

/**
 * Posts `msg` to the ready frame whose page is `frame` (a source key of its own is due); not to a
 * parked card, which loads nothing until it is back on its page.
 */
export function tellFrame(frame, msg) {
  for (const f of entries) if (frame && f.ready() && f.frame() === frame && !f.parked?.()) f.post(msg);
}

/** Every frame, ready or not (the watchdog goes through them). */
export const allFrames = () => [...entries];

let windowShown = true;
/** Whether anyone can see the main window (themes/effects.js, window.rs glyx:seen). */
export const windowSeen = () => windowShown;
/** The main window was shown or hidden: every frame in it tells its page (`visible` in its context). */
export function setWindowSeen(on) {
  if (windowShown === !!on) return;
  windowShown = !!on;
  for (const f of [...entries]) f.seenChanged?.();
}

/**
 * What every frame sends alike, for frame `f`: a call (answered by f.answer), an item menu (drawn
 * over f.el(), or nothing where there is none), the watchdog's pong. `watchdog`: { ready(f, m),
 * pong(f, m) } (watchdog.js). True when `m` was one of these.
 */
/**
 * Pings the shell sends a page itself, to hear that it handled what was sent before (a page
 * handles its messages in order): seq -> { run, entry }, what to run on the pong of the frame
 * pinged (frame-session.js unseen).
 */
export const heardBack = new Map();

export function common(f, m, watchdog = null) {
  if (typeof m.id === "number" && typeof m.method === "string") {
    // The reply goes to the page that asked, or nowhere: a page loaded since (a Reload, another
    // variant, a STALE_CODE reload) has a new frame id and numbers its calls from 1 again, so the
    // old page's answer would settle one of its own calls. The call itself stands, as in a
    // screen's window of its own (screen-window.js).
    const asked = f.frame();
    f.answer?.(m, (msg) => f.frame() === asked && f.post(msg));
    return true;
  }
  switch (m.type) {
    case "pong":
      // From the frame that was pinged only: the numbers run on across frames, and a page that
      // got its own could answer for the others, whose last saves were then not waited for.
      if (heardBack.get(m.seq)?.entry === f) {
        heardBack.get(m.seq).run();
        heardBack.delete(m.seq);
        return true;
      }
      if (heardBack.has(m.seq)) return true;
      watchdog?.pong(f, m);
      return true;
    case "itemMenu": {
      const el = f.el?.();
      if (el && f.menu) f.menu(m, el);
      return true;
    }
  }
  return false;
}
