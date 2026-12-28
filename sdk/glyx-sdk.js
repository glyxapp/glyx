// Glyx plugin SDK, apiVersion 3 (DESIGN.md §4.4, types in glyx-sdk.d.ts). Exposes a global `host`.
// Load it with <script src="/_sdk/glyx-sdk.js"></script> before your own script.
(() => {
  "use strict";
  const pending = new Map();
  const refreshHandlers = [];
  const themeHandlers = [];
  const sizeHandlers = [];
  const storageHandlers = [];
  // Error codes of cache.set already written to the host's log.
  const cacheWarned = new Set();
  // What host.animateChanges saw last, per root: data-anim key → value.
  const animSeen = new WeakMap();
  const actionHandlers = new Map();
  const panelHandlers = [];
  const itemHandlers = new Map();
  const dropHandlers = [];
  const videoHandlers = [];
  const packHandlers = [];
  const alarmHandlers = [];
  // A pet's (docs/extension-kinds.md §4.4): the pointer over the dashboard, and the events
  // widgets and the host send out (timer.done, todo.done, alert...).
  const cursorHandlers = [];
  /** host.commands.on: the package's commands (manifest.contributes.commands), run from the palette. */
  const commandHandlers = new Map();
  const eventHandlers = [];
  /** Areas of a pet's page that take the pointer (host.pet.hit), or null: what is drawn there. */
  let hitRects = null;
  let pressing = false;
  let hitOn = false;
  let petAt = null; // where the pointer was last over a pet's page, [x, y]: a probe, or a move while the page has it
  // What this SDK can do, for host.supports(): plugins check before using a newer feature.
  // The last presence sent (host.setPresence), so repeating it sends nothing.
  let lastPresence = null;
  // The last weather told to the skin (host.ambient), and when a burst was last asked for.
  let lastAmbient = null;
  let lastBurst = 0;
  const FEATURES = new Set(["pet", "emit", "share", "commands", "commands.run", "card", "size", "parts", "glance", "cache", "storage.widget", "tick", "locale", "actions", "panel", "config.patch", "items", "toast", "confirm", "clipboard", "drop", "presence", "measure", "state", "state.ops", "state.cas", "state.collection", "states.write", "widget", "source", "source.each", "source.shared", "sources", "hash", "source.host", "revive", "headless", "alarm", "state.atOf", "config.patch.list", "refreshed", "animate", "video", "packs", "actions.choose", "ambient", "celebrate", "app", "visibility", "disposers", "strings", "el", "db", "format", "lan", "lan.receive", "lan.preview", "permissions"]);
  let seq = 0;
  let running = false;
  let queued = null;
  // While a refresh from a refresh button runs, fetch and aiUsage ask the host for new data, not
  // what it cached: the button is how a user says the numbers shown are wrong or old.
  let fresh = false;
  let queuedFresh = false;
  const withFresh = (args) => (fresh ? Object.assign({}, args, { fresh: true }) : args);
  // Set by the shell before the first refresh: { variant, fixed, cols, rows, px } (docs/settings.md
  // §3.6). cols and rows are the widget's size on the dashboard grid (docs/grid.md), px the
  // card's [width, height] in px.
  // mode is "card" on the dashboard or "panel" in the widget's panel, which also has a route, or
  // "headless" in the hidden frame a widget in the tray or a pill runs in off its page.
  // instance and frame name this widget and this page, to tell whose a state change is.
  const NO_CONTEXT = { variant: null, focused: false, fixed: false, cols: null, rows: null, px: null, inset: null, locale: null, timeZone: null, mode: "card", route: null, instance: null, frame: null };
  let context = NO_CONTEXT;
  let contextKnown = null;
  const whenContext = new Promise((resolve) => (contextKnown = resolve));
  // The page's zoom (the widget's text size), which shrinks the room its content has.
  let zoom = 1;

  const post = (msg) => parent.postMessage(Object.assign({ glyx: 1 }, msg), "*");
  /** Adds `cb` to `list`; returns a function that takes it out again (every on* of host does). */
  const sub = (list, cb) => {
    list.push(cb);
    return () => {
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    };
  };
  /**
   * host.lan.on: one long call at a time (lan.wait, held by the host until something happens)
   * while any handler listens, from the moment the first one did; none left, it stops. A refusal
   * (the scope turned off in Settings) waits half a minute before asking again.
   */
  // host.lan.sendFiles: files dropped on the page go to the host in 2 MB pieces (a page has no
  // path to give), then to the device once the user says yes in Glyx's own dialog.
  async function lanSendFiles(peer, files, { onProgress } = {}) {
    const list = [...(files || [])].filter((f) => f && typeof f.size === "number" && typeof f.slice === "function");
    const total = list.reduce((m, f) => m + f.size, 0);
    let sent = 0;
    const refs = [];
    for (const f of list) {
      const { ref } = await call("lan.stage", { name: String(f.name || "file"), size: f.size });
      for (let at = 0; at < f.size; at += 2 << 20) {
        const buf = new Uint8Array(await f.slice(at, at + (2 << 20)).arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        await call("lan.stageChunk", { ref, offset: at, data: btoa(bin) });
        sent += buf.length;
        onProgress?.(sent, total);
      }
      refs.push(ref);
    }
    return refs.length ? call("lan.sendStaged", { peer: String(peer), refs }) : { cancelled: true };
  }
  const lanHandlers = { peers: [], transfer: [], received: [], message: [], sent: [] };
  let lanLoop = false;
  function lanOn(event, cb) {
    const list = lanHandlers[event];
    if (!list) throw new Error(`host.lan.on: "${event}" is not peers, transfer, received, message or sent`);
    const stop = sub(list, cb);
    if (!lanLoop) {
      lanLoop = true;
      (async () => {
        const listening = () => Object.values(lanHandlers).some((l) => l.length);
        let after = null;
        while (listening()) {
          try {
            const r = await call("lan.wait", { after });
            if (after !== null) {
              for (const e of r.events || []) {
                const arg = e.kind === "transfer" ? { id: e.id } : e.kind === "received" ? { fileId: e.fileId } : e.kind === "sent" ? { id: e.id, state: e.state, error: e.error ?? null } : {};
                for (const h of [...(lanHandlers[e.kind] || [])]) Promise.resolve().then(() => h(arg)).catch((err) => console.error(err));
              }
            }
            after = r.seq;
          } catch (err) {
            await new Promise((ok) => setTimeout(ok, err?.code === "REVOKED" || err?.code === "PERMISSION_DENIED" ? 30000 : 5000));
          }
        }
        lanLoop = false;
      })();
    }
    return stop;
  }
  /** As sub, for handlers kept by id (actions, items, commands). */
  const subKey = (map, key, cb) => {
    if (!map.has(key)) map.set(key, []);
    return sub(map.get(key), cb);
  };
  /** host.el, and the SDK's own: a new element with a class and its children (text as text nodes); null and "" are left out. */
  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter((c) => c != null && c !== ""));
    return node;
  }

  // host.video.screen: where the host's player stands, as fractions of the page, so a zoomed page
  // (the widget's text size) and a card of any size place it alike. Sent again when it moves.
  let videoWatch = null;
  function videoScreen(el, opts = {}) {
    videoWatch?.stop();
    videoWatch = null;
    if (!el) return call("video.place", { rect: null, shown: false });
    let sent = "";
    const send = () => {
      const r = el.getBoundingClientRect();
      const args = {
        rect: { x: r.left / innerWidth, y: r.top / innerHeight, width: r.width / innerWidth, height: r.height / innerHeight },
        radius: Number(opts.radius) || 0,
        look: ["crt", "holo"].includes(opts.look) ? opts.look : "plain",
        mono: opts.mono === true,
        pauseHidden: opts.pauseHidden !== false,
        shown: el.isConnected && r.width > 0 && r.height > 0,
      };
      const key = JSON.stringify(args);
      if (key !== sent) (sent = key), call("video.place", args).catch(() => {});
    };
    const ro = new ResizeObserver(send);
    ro.observe(el);
    ro.observe(document.documentElement);
    addEventListener("resize", send);
    videoWatch = { stop: () => (ro.disconnect(), removeEventListener("resize", send)) };
    send();
    return Promise.resolve();
  }

  // Calls that wait for the user (a dialog, a toast's button, a sign-in) may take as long as they
  // need; any other gets no reply in 2 minutes only when the shell lost it (a frame reloaded under
  // it), and then fails with TIMEOUT rather than hanging the page's await for good.
  // A toast is gone in seconds, so it waits as any call does.
  const UNTIMED = new Set(["lan.wait", "lan.pickAndSend", "lan.pair", "lan.askReceive", "permissions.request", "lan.send", "lan.share", "lan.sendStaged", "confirm", "config.patch", "aiUsage.signIn", "aiUsage.setup", "aiUsage.renew", "claudeAuth.set", "claudeAuth.saveKey", "claudeSessions.setup", "packs.read", "commands.run", "card.add", "otp.add", "otp.scan", "lock.unlock", "lock.reveal", "lock.guard", "lock.setup", "git.addRepo", "git.commit", "git.sync", "git.act", "git.branch"]);
  const CALL_TIMEOUT = 120000;
  /** `{ name: (args) => call("<group>.<name>", args) }` for each name. */
  const hostCalls = (group, names) => Object.freeze(Object.fromEntries(names.map((n) => [n, (args) => call(`${group}.${n}`, args ?? null)])));
  function call(method, args) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = UNTIMED.has(method) ? 0 : setTimeout(() => {
        if (!pending.delete(id)) return;
        reject(toError({ code: "TIMEOUT", message: `${method}: no answer from Glyx` }));
      }, CALL_TIMEOUT);
      // Under Node (the SDK's tests) a waiting call does not keep the process alive.
      timer?.unref?.();
      const done = (fn) => (v) => (clearTimeout(timer), fn(v));
      pending.set(id, { resolve: done(resolve), reject: done(reject) });
      try {
        post({ id, method, args });
      } catch (e) {
        // Args that cannot be posted (a function, a Promise): no reply will come.
        clearTimeout(timer);
        pending.delete(id);
        throw e;
      }
    });
  }

  function toError(e) {
    const err = new Error((e && e.message) || "Unknown error");
    err.code = (e && e.code) || "INTERNAL";
    return err;
  }

  // state.load while the plugin's data folder cannot be read for now (a OneDrive file not yet
  // downloaded, a share offline: READ_ONLY) is tried again, 1 s then doubling to 15 s, for up to
  // 2 minutes, rather than show the widget as broken or empty; the host never hands out a made-up
  // value meanwhile. After that the error is the widget's, as before.
  const LOAD_PATIENCE = 120000;
  async function loadStates(names) {
    const start = Date.now();
    for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
      try {
        return await call("state.load", { names });
      } catch (e) {
        if (e?.code !== "READ_ONLY" || Date.now() - start + wait > LOAD_PATIENCE) throw e;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  // A refresh asked for while one runs waits for it; of several, the one that matters most is
  // kept. "init" and "config" make plugins read their settings again, so an "interval" or a
  // "manual" refresh after them must not take their place.
  const WEIGHT = { init: 3, config: 2, route: 2, manual: 1, resume: 1, interval: 0, retry: 0 };
  // A refresh that never ends (a promise nobody resolves) would hold back every later one, so
  // after this long it counts as failed and the next may run. host.fetch gives up after 15 s.
  const REFRESH_LIMIT = 90000;
  // `report`: a refresh button asked for it, so the shell hears how it went when it is done
  // ({ type: "refreshed" }, docs/widget-architecture.md §13.26). An onRefresh page cannot say
  // whether its data changed: "new" when the handlers resolved, "error" when one threw.
  let queuedReport = false;
  async function runRefresh(reason, wantFresh = false, report = false) {
    if (running) {
      if (!queued || (WEIGHT[reason] ?? 0) >= (WEIGHT[queued] ?? 0)) queued = reason;
      queuedFresh ||= wantFresh;
      queuedReport ||= report;
      return;
    }
    running = true;
    fresh = wantFresh;
    host.setStatus("loading");
    let timer = 0;
    const stuck = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The refresh took over ${REFRESH_LIMIT / 1000} s; Glyx stopped waiting for it`)), REFRESH_LIMIT);
    });
    let failed = null;
    try {
      await Promise.race([(async () => {
        for (const cb of refreshHandlers) await cb(reason);
      })(), stuck]);
      host.setStatus("ok");
    } catch (e) {
      failed = (e && e.message) || String(e);
      host.setStatus("error", failed);
    } finally {
      clearTimeout(timer);
      running = false;
      fresh = false;
      if (report) post(failed == null ? { type: "refreshed", result: "new" } : { type: "refreshed", result: "error", message: failed });
      if (queued) {
        const next = queued;
        const nextFresh = queuedFresh;
        const nextReport = queuedReport;
        queued = null;
        queuedFresh = false;
        queuedReport = false;
        runRefresh(next, nextFresh, nextReport);
      }
    }
  }

  function pngIcon(size, draw) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    draw(canvas.getContext("2d"));
    return canvas.toDataURL("image/png");
  }

  function applyTheme(vars) {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars || {})) {
      // Empty: the theme leaves it unset (--bar-fill, --glow…), so the fallback in the CSS applies.
      if (k.startsWith("--")) v ? root.style.setProperty(k, v) : root.style.removeProperty(k);
    }
    // Per-widget look: density as an attribute for CSS, font size as a zoom of the whole page.
    root.dataset.density = vars?.density || "comfortable";
    // The dashboard is see-through ("blur" or "raw"): plugins can tone down solid fills.
    if (vars?.glass) root.dataset.glass = vars.glass;
    else delete root.dataset.glass;
    // The skin and its scheme (docs/themes.md §2), and the fonts its tokens name. Not
    // color-scheme: the frame would then be painted solid.
    for (const k of ["skin", "scheme"]) {
      if (vars?.[k]) root.dataset[k] = vars[k];
      else delete root.dataset[k];
    }
    let fonts = document.getElementById("glyx-fonts");
    if (vars?.fonts) {
      // Text takes another size in the new font: measure again once it is in.
      if (!fonts) document.head.append(Object.assign((fonts = document.createElement("link")), { id: "glyx-fonts", rel: "stylesheet", onload: () => document.fonts.ready.then(resized) }));
      if (fonts.getAttribute("href") !== vars.fonts) fonts.setAttribute("href", vars.fonts);
    } else fonts?.remove();
    root.style.zoom = String(vars?.scale || 1);
    if ((vars?.scale || 1) !== zoom) {
      zoom = vars?.scale || 1;
      resized();
    }
    for (const cb of themeHandlers) cb(vars);
  }

  /**
   * The text took another size (the widget's font size, a skin's font loaded): fitted again,
   * and the card told the page's new height. A zoom leaves the blocks' own sizes as they were,
   * so the page's ResizeObserver does not hear of it.
   */
  function resized() {
    applySize();
    if (document.body && typeof requestAnimationFrame === "function") requestAnimationFrame(() => host.resize());
  }

  // Ticks (docs/widget-architecture.md §13.3b): a callback at the start of every second or
  // minute, for clocks, "35m ago" and countdowns, without each plugin keeping its own timer.
  // They stop while nobody sees the page (the window minimized or in the tray, a card parked or
  // under another of its stack: shown(), host.visible) and catch up at once when it shows again;
  // a hidden frame (mode "headless") keeps them, as it feeds the tray and pills.
  const ticks = { second: { ms: 1000, handlers: [], timer: 0, at: 0 }, minute: { ms: 60000, handlers: [], timer: 0, at: 0 } };
  /** Calls each of `handlers` with `args`: one that throws is logged, and does not stop the others. */
  function callEach(handlers, ...args) {
    for (const cb of handlers) {
      try {
        cb(...args);
      } catch (e) {
        console.error(e);
      }
    }
  }
  // A handler that throws must not stop the others, nor the next tick. `at`: from the host's
  // clock (glyx:clock, while the window is hidden and the page's timers run late); each unit is
  // told once, never one older than the last, unless over a minute older: the clock was set back.
  function fire(t, at = Date.now()) {
    const unit = Math.floor(at / t.ms);
    if (unit === t.at || (unit < t.at && at > t.at * t.ms - 6e4)) return;
    t.at = unit;
    callEach(t.handlers, new Date(at));
  }
  function schedule(t) {
    clearTimeout(t.timer);
    if (!t.handlers.length || (!shown() && context.mode !== "headless")) return;
    t.timer = setTimeout(() => {
      fire(t);
      schedule(t);
    }, t.ms - (Date.now() % t.ms) + 5);
  }
  // Whether someone can see the page: the document shows, and the shell says it is seen (a card
  // on the page shown and on top of its stack, in a window that is shown). Never in a hidden frame.
  const shown = () => document.visibilityState !== "hidden" && context.visible !== false && context.mode !== "headless";
  const visibilityHandlers = [];
  let wasShown = null;
  /** Seen or not changed: the ticks stop or catch up, host.widget draws what it missed, onVisibility hears it. */
  let wasHeadless = false;
  function visibilityChanged() {
    const now = shown();
    const headless = context.mode === "headless";
    if (now === wasShown && headless === wasHeadless) return;
    const first = wasShown === null;
    const told = now !== wasShown;
    wasShown = now;
    wasHeadless = headless;
    for (const t of Object.values(ticks)) {
      // Shown again, the time it missed shows at once; the first word of the shell is not "again".
      if (now && !first) fire(t);
      schedule(t);
    }
    if (widget?.open) restartTick(widget, true);
    if (now && widget?.changed.size) change(widget);
    if (!first && told) callEach(visibilityHandlers.slice(), now);
  }
  document.addEventListener("visibilitychange", visibilityChanged);

  // Fitting the page into its frame (docs/widget-architecture.md §4.3), in order:
  //  1. parts outside their size classes are switched off (data-min-w/-h, data-max-w/-h, and
  //     the defaults of their role: footer, detail and series need at least a short widget);
  //  2. lists marked data-fit drop items from their end (the last list first, each keeps one);
  //  3. while a fixed widget still overflows, it is squeezed (html[data-squeeze] 1, then 2);
  //  4. then parts with the lowest data-keep (or the default of their role) are dropped one by
  //     one, and the lists get their items back each time.
  // glyx-sdk.css hides [data-off], [data-dropped] and [data-cut]. A widget never scrolls.
  const W_CLASSES = ["mini", "narrow", "half", "full"];
  const H_CLASSES = ["line", "short", "tall", "screen"];
  const ROLE_MIN_H = { footer: "short", detail: "short", series: "short" };
  const ROLE_KEEP = { footer: 2, media: 3, detail: 4, series: 5, chart: 6 };
  let fitting = false;

  // Glances (docs/widget-architecture.md §4.4): a widget's one-line summary, per channel. The
  // same data feeds the tray icon and overlay pills (label.set) and, when the widget is one
  // line tall or mini wide and the page has no glance part of its own, a default view the SDK
  // draws in place of the page: icon, big text, a line of detail or the rows as small bars.
  const glances = new Map();
  let glanceDrawn = "";
  function drawGlance(g, c) {
    let view = document.getElementById("glyx-glance");
    if (!view) {
      view = document.createElement("div");
      view.id = "glyx-glance";
      document.body.append(view);
    }
    const key = JSON.stringify([g, c.w, c.h]);
    if (key === glanceDrawn) return;
    glanceDrawn = key;
    const parts = [];
    if (g.icon) parts.push(Object.assign(el("img", "gl-icon"), { src: g.icon, alt: "" }));
    else if (g.emoji) parts.push(el("span", "gl-icon", g.emoji));
    const bar = (pct, level) => {
      const i = el("i", level || "");
      i.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      return el("span", "gl-bar", i);
    };
    const trend = () => (g.trend === "up" || g.trend === "down" ? el("span", `gl-trend ${g.trend}`, g.trend === "up" ? "▲" : "▼") : null);
    const head = () => el("span", "gl-head", el("span", "gl-text glance", g.text ?? ""), trend());
    // One line tall and mini wide there is room for the text alone, not for a bar and its value.
    if (g.rows?.length && !(g.text && c.w === "mini" && c.h === "line")) {
      // Bars for the rows; a mini widget taller than a line also has room for the big text.
      if (g.text && c.w === "mini" && c.h !== "line") parts.push(head());
      const row = (r) => el("span", `gl-row${r.level ? ` ${r.level}` : ""}`, el("span", "gl-name", r.name), r.progress != null ? bar(r.progress, r.level) : null, el("b", "", r.value));
      parts.push(el("span", "gl-rows", ...g.rows.slice(0, 3).map(row)));
    } else {
      parts.push(head());
      const sub = (g.sub || "").split("\n").filter(Boolean).join(" · ");
      if (sub) parts.push(el("span", "gl-sub", sub));
      if (g.progress != null) parts.push(bar(g.progress, g.level));
    }
    view.dataset.level = g.level || "ok";
    view.title = g.tooltip || [g.text, g.sub].filter(Boolean).join("\n");
    view.replaceChildren(...parts);
  }
  function remember(g) {
    glances.set(g.channel || "", g);
    glanced();
  }
  function forget(channel) {
    glances.delete(channel || "");
    glanced();
  }
  // Denied unless glyx.yml shows this widget in the tray or a pill; the emoji goes along for the shell to draw in the skin's material (src/facet.js).
  function labelOf({ emoji, trend, ...label }) {
    if (emoji && !label.icon) (label.icon = host.label.emoji(emoji)), (label.emoji = emoji);
    return call("label.set", label).catch(() => {});
  }
  function glanced() {
    // The shell names the card by it for screen readers.
    const main = glances.get("") || glances.values().next().value;
    post({ type: "glance", text: main ? [main.text, (main.sub || "").replace(/\n/g, " · ")].filter(Boolean).join(" ") : "" });
    fitPage();
  }

  // The page is taller than its frame, or a block of it (a flex:1 block with min-height:0, as
  // Vocabulary's quiz) holds more than its own box and spills past the frame's foot while the
  // page does not grow. A block that clips on purpose (overflow other than visible), a backdrop
  // (data-bleed) or one placed out of the flow is not counted.
  const overflows = () => document.body.getBoundingClientRect().bottom > innerHeight + 0.5 || [...(document.body.children || [])].some((c) => c.scrollHeight > c.clientHeight + 1 && !c.hasAttribute("data-bleed") && (({ position, overflowY }) => !/absolute|fixed/.test(position) && (overflowY ?? "visible") === "visible")(getComputedStyle(c)) && c.getBoundingClientRect().top + c.scrollHeight > innerHeight + 1);
  function fitLists() {
    const lists = [...document.querySelectorAll("[data-fit]")];
    for (const list of lists) for (const c of list.children) delete c.dataset.cut;
    for (let i = lists.length - 1; context.fixed && i >= 0 && overflows(); i--) {
      const shown = [...lists[i].children].filter((c) => getComputedStyle(c).display !== "none");
      // Shows the first n of them, and says whether the page still overflows.
      const cut = (n) => (shown.forEach((c, k) => c.toggleAttribute("data-cut", k >= n)), overflows());
      // The most that fit, one at least, found by halving: a layout per try. Cutting them one
      // by one was a layout per item, at every fit of a long list in a short card.
      let [lo, hi] = [1, shown.length - 1];
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cut(mid)) hi = mid - 1;
        else lo = mid;
      }
      cut(lo);
    }
  }
  function shows(el, c) {
    const at = (list, v) => (v ? list.indexOf(v) : -1);
    const minW = at(W_CLASSES, el.dataset.minW);
    const maxW = at(W_CLASSES, el.dataset.maxW);
    const minH = at(H_CLASSES, el.dataset.minH ?? ROLE_MIN_H[el.dataset.part]);
    const maxH = at(H_CLASSES, el.dataset.maxH);
    const w = W_CLASSES.indexOf(c.w);
    const h = H_CLASSES.indexOf(c.h);
    return w >= minW && (maxW < 0 || w <= maxW) && h >= minH && (maxH < 0 || h <= maxH);
  }
  function fitPage() {
    if (fitting || !document.body) return;
    fitting = true;
    const c = sizeClass();
    // A footer part sits at the bottom edge like data-bottom.
    for (const f of document.querySelectorAll("body>[data-part=footer]:not([data-bottom])")) f.setAttribute("data-bottom", "");
    for (const el of document.querySelectorAll("[data-part],[data-min-w],[data-max-w],[data-min-h],[data-max-h]")) el.toggleAttribute("data-off", !!c && !shows(el, c));
    for (const el of document.querySelectorAll("[data-dropped]")) el.removeAttribute("data-dropped");
    const g = glances.get("") || glances.values().next().value;
    const own = [...document.querySelectorAll("[data-part=glance]")].some((e) => !e.hasAttribute("data-off"));
    const glanceView = !!c && !!g && (c.h === "line" || c.w === "mini") && !own;
    document.documentElement.toggleAttribute("data-glance-view", glanceView);
    if (glanceView) drawGlance(g, c);
    // 3. still too tall: squeezed before anything is given up, a step at a time
    //    (html[data-squeeze="1|2"]: glyx-sdk.css tightens the page's margins, a plugin's own CSS
    //    its gaps and sizes), so a card that is a few px short keeps all it shows.
    //    Lists are whole while that is judged, and cut after at every fit, so what was cut comes back once the card grew.
    const root = document.documentElement;
    root.removeAttribute("data-squeeze");
    for (const it of document.querySelectorAll("[data-fit]>*")) delete it.dataset.cut;
    for (const step of ["1", "2"]) {
      if (!context.fixed || !overflows()) break;
      root.dataset.squeeze = step;
    }
    fitLists();
    if (context.fixed && overflows()) {
      const keep = (el) => Number(el.dataset.keep ?? ROLE_KEEP[el.dataset.part]);
      // Lowest keep first; of equal ones, the one further down the page.
      const order = [...document.querySelectorAll("[data-keep],[data-part]")]
        .filter((el) => Number.isFinite(keep(el)) && !el.hasAttribute("data-off"))
        .map((el, i) => [keep(el), -i, el])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1])
        .map((x) => x[2]);
      for (const el of order) {
        if (!overflows()) break;
        el.setAttribute("data-dropped", "");
        fitLists();
      }
    }
    fitting = false;
    auditSoon();
  }

  // What still spills out after fitting (docs/responsive.md §2): text or a block past the
  // frame's right or left edge, or past its bottom in a card (a panel or screen scrolls down, not
  // sideways), that no box inside the page clips. Said as html[data-overflow="x|y|xy"] and to the
  // host (`overflow`, when it changes), so the Widget lab marks the size and tools/responsive
  // finds it; a page in the lab also logs it. Decoration meant to reach past the edges (a blurred
  // backdrop) is marked data-bleed, or aria-hidden.
  let audit = 0;
  let spilled = "";
  const AUDIT_MAX = 4000;
  function auditSoon() {
    clearTimeout(audit);
    audit = setTimeout(auditFit, 350);
  }
  function spillOf() {
    const W = innerWidth, H = innerHeight;
    const down = context.mode === "card";
    const de = document.documentElement;
    // Boxes that clip what is in them (their rect, or null): what shows of an element is its rect
    // cut by each of them, so a row that wraps away into a box that hides it is not a spill.
    const clips = new Map();
    const clipOf = (p) => {
      if (!clips.has(p)) {
        const s = getComputedStyle(p);
        clips.set(p, s.overflowX !== "visible" || s.overflowY !== "visible" || /paint|strict|content/.test(s.contain) ? p.getBoundingClientRect() : null);
      }
      return clips.get(p);
    };
    const shown = (el) => {
      let { left, top, right, bottom } = el.getBoundingClientRect();
      for (let p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
        const c = clipOf(p);
        if (!c) continue;
        left = Math.max(left, c.left); top = Math.max(top, c.top);
        right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
        if (right - left <= 2 || bottom - top <= 2) return null;
      }
      return { left, top, right, bottom };
    };
    // Only what shows counts: the body's own bottom is not, as its padding or an unseen spacer
    // (TV's .sizer, which gives the card its height) may reach past the frame with nothing cut.
    let x = 0, y = 0;
    const where = [];
    const all = document.body.getElementsByTagName("*");
    for (let i = 0; i < all.length && i < AUDIT_MAX; i++) {
      const el = all[i];
      if (el.closest("[data-bleed],[aria-hidden=true],[hidden],template,script,style,#glyx-glance")) continue;
      const leaf = !el.firstElementChild || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || /^(IMG|svg|CANVAS|VIDEO|INPUT|BUTTON|SELECT|TEXTAREA)$/.test(el.tagName);
      if (!leaf) continue;
      const box = el.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2) continue;
      if (box.right <= W + 1 && box.left >= -1 && (!down || box.bottom <= H + 1)) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || +s.opacity === 0 || s.position === "fixed") continue;
      const r = shown(el);
      if (!r) continue;
      const dx = Math.max(r.right - W, -r.left, 0);
      const dy = down ? Math.max(r.bottom - H, 0) : 0;
      if (dx <= 1 && dy <= 1) continue;
      if (dx > 1) x = Math.max(x, dx);
      if (dy > 1) y = Math.max(y, dy);
      if (where.length < 3) where.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/)[0] : ""} "${(el.textContent || "").trim().slice(0, 30)}"`);
    }
    return { x: Math.round(x > 1 ? x : 0), y: Math.round(y > 1 ? y : 0), where };
  }
  // A row that scrolls across (.g-scroll-x): the one selected in it is brought into sight when
  // it changes, as tabs in the shell's title bar are.
  const inSight = new WeakMap();
  function keepSelectedInSight() {
    for (const row of document.querySelectorAll(".g-scroll-x")) {
      const on = row.querySelector('[aria-selected="true"],[aria-current]:not([aria-current="false"]),[aria-pressed="true"],.on');
      if (!on || inSight.get(row) === on) continue;
      inSight.set(row, on);
      if (row.scrollWidth <= row.clientWidth) continue;
      const r = on.getBoundingClientRect(), box = row.getBoundingClientRect();
      if (r.left < box.left) row.scrollLeft -= box.left - r.left + 8;
      else if (r.right > box.right) row.scrollLeft += r.right - box.right + 8;
    }
  }
  function auditFit() {
    try { keepSelectedInSight(); } catch {}
    if (!document.body?.getElementsByTagName || fitting || !["card", "panel"].includes(context.mode) || (!context.px && context.mode === "card")) return;
    // A check only: whatever it meets (a page's odd DOM), it never breaks the page.
    let found;
    try { found = spillOf(); } catch { return; }
    const { x, y, where } = found;
    const key = `${x ? "x" : ""}${y ? "y" : ""}`;
    const root = document.documentElement;
    if (key) root.dataset.overflow = key;
    else delete root.dataset.overflow;
    if (key === spilled) return;
    spilled = key;
    post({ type: "overflow", x, y, where });
    if (key && /[?&]lab=/.test(location.search)) console.warn(`Glyx: the page spills out of its ${root.dataset.size || context.mode} frame by ${x} px across, ${y} px down:`, where.join("; "));
  }

  // The height the page needs: its blocks and paddings, not the frame it is stretched to.
  function naturalHeight() {
    const body = document.body;
    const cs = getComputedStyle(body);
    let h = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    let n = 0;
    for (const c of body.children) {
      const s = getComputedStyle(c);
      if (s.display === "none" || s.position === "absolute" || s.position === "fixed" || c.tagName === "SCRIPT") continue;
      // A footer pushed to the bottom (data-bottom) has an auto top margin as tall as the space
      // left over; counting it would make the widget grow without end.
      h += c.getBoundingClientRect().height + (c.hasAttribute("data-bottom") ? 0 : parseFloat(s.marginTop)) + parseFloat(s.marginBottom);
      n++;
    }
    const gap = parseFloat(cs.rowGap) || 0;
    return Math.ceil(h + Math.max(0, n - 1) * gap);
  }

  // What the page's content needs at other widths, for a layout that sizes widgets by their
  // content (docs/ui/free-grid-layout.md). For each card width in px: the height of all of it
  // (as host.resize reports it), each list marked data-fit with its items and the height of one,
  // the parts the page can give up (data-keep, or the default of their role), least needed
  // first, with the height each frees, and `compact`: its height laid out for a short card,
  // where its CSS may leave a block out (a short card shows less by design). The page is laid out at each width for a moment, with its
  // size classes, and put back; the plugin is not told, so what its CSS does per size class is
  // measured, what its script does on onSize is not.
  const keepOf = (el) => Number(el.dataset.keep ?? ROLE_KEEP[el.dataset.part]);
  const isShown = (el) => !el.hasAttribute("data-off") && getComputedStyle(el).display !== "none";
  function outerHeight(el) {
    const s = getComputedStyle(el);
    return el.getBoundingClientRect().height + parseFloat(s.marginTop) + parseFloat(s.marginBottom);
  }
  function measure(widths) {
    const root = document.documentElement;
    const body = document.body;
    const was = { context, width: root.style.width, minHeight: body.style.minHeight, w: root.dataset.w, h: root.dataset.h, tier: root.dataset.tier };
    const out = [];
    // The page as tall as its content, not its frame: blocks side by side (a half-wide layout)
    // count once, and a footer pushed to the bottom (data-bottom) sits right under them.
    body.style.minHeight = "0";
    try {
      for (const px of widths) {
        // Tall enough that nothing is left out for want of height.
        context = { ...was.context, px: [px, 4000 * zoom], fixed: false };
        root.style.width = `${px / zoom}px`;
        const c = sizeClass();
        Object.assign(root.dataset, { w: c.w, h: c.h, tier: c.tier });
        fitPage();
        const lists = [...document.querySelectorAll("[data-fit]")].filter(isShown).map((list) => {
          const items = [...list.children].filter(isShown);
          return { items: items.length, height: items.length ? items.reduce((n, i) => n + outerHeight(i), 0) / items.length : 0 };
        });
        const parts = [...document.querySelectorAll("[data-keep],[data-part]")]
          .filter((el) => Number.isFinite(keepOf(el)) && isShown(el))
          .map((el) => ({ part: el.dataset.part || null, keep: keepOf(el), height: Math.round(outerHeight(el)) }))
          .sort((a, b) => a.keep - b.keep);
        const height = Math.ceil(body.getBoundingClientRect().height);
        // As a short card (4 to 7 rows), with what its size classes leave out there.
        context = { ...context, px: [px, 200 * zoom] };
        const short = sizeClass();
        Object.assign(root.dataset, { w: short.w, h: short.h, tier: short.tier });
        fitPage();
        // shortPx: the frame height the short class starts at (sizeClass); lower, the card shows
        // its one-line layout, however much of the rest would fit.
        const shortPx = Math.ceil(zoom > 1 ? Math.max(H_STEPS[0], H_HALFWAY[0] * zoom) : H_STEPS[0] * zoom);
        out.push({ width: px, height, compact: Math.ceil(body.getBoundingClientRect().height), shortPx, lists, parts });
      }
    } finally {
      context = was.context;
      root.style.width = was.width;
      body.style.minHeight = was.minHeight;
      for (const k of ["w", "h", "tier"]) if (was[k] === undefined) delete root.dataset[k]; else root.dataset[k] = was[k];
      applySize();
      fitPage();
    }
    return out;
  }

  // Width and height classes (docs/widget-sizes.md §3.3) from the room the card really has: its
  // px divided by the text size. The steps fall between the cell sizes of a 1282 px window, so
  // there the classes match the cells (5 | 6–9 | 10–17 | 18–24 cells, 2–3 | 4–7 | 8–15 | 16+ rows),
  // while a wide window, a stacked page or a smaller text size move a widget up or down a class.
  // Those steps sit just under the tier sizes, so a larger text size would move every tier shape
  // down a class (a 6×8 card at Large is 263 × 287), to a layout made for half its room. A larger
  // text size moves it down only when its room is nearer the class below: past the steps halfway
  // between the tier sizes (145 | 303 | 620 | 1254 px across, 72 | 158 | 330 | 674 down).
  // Down, a class starts at its tier's own height (less 2 px of rounding), not under it: rows grow
  // with a wider window (src/grid.js fitRow), so a 3-row card can be 139 px tall, and taking the
  // short layout there (made for 158 px) cut off its bottom.
  const W_STEPS = [276, 488, 910];
  const H_STEPS = [156, 328, 672];
  const W_HALFWAY = [210, 433, 882];
  const H_HALFWAY = [107, 228, 472];
  const step = (v, steps) => steps.filter((x) => v >= x).length;
  const colsClass = (cols) => (cols <= 5 ? 0 : cols <= 9 ? 1 : cols <= 17 ? 2 : 3);
  function sizeClass() {
    let w, h, width, height;
    if (context.px) {
      [width, height] = context.px.map((v) => v / zoom);
      if (zoom > 1) {
        w = Math.min(step(context.px[0], W_STEPS), step(width, W_HALFWAY));
        h = Math.min(step(context.px[1], H_STEPS), step(height, H_HALFWAY));
      } else {
        w = step(width, W_STEPS);
        h = step(height, H_STEPS);
      }
      // In a window under 1282 px a card is narrower than its cells' tier: it keeps their class
      // until its room is nearer the class below. Else a 6-cell card in a 1084 px window (249 px)
      // took the mini layout, made for 145 px: Timer lost its controls, Weather its bottom.
      if (context.cols) w = Math.max(w, Math.min(colsClass(context.cols), step(width, W_HALFWAY)));
    } else if (context.cols && context.rows) {
      // A shell that sends cells only (src/grid.js widthClass, heightClass).
      const { cols, rows } = context;
      w = colsClass(cols);
      h = rows <= 3 ? 0 : rows <= 7 ? 1 : rows <= 15 ? 2 : 3;
    } else return null;
    return {
      w: W_CLASSES[w],
      h: H_CLASSES[h],
      tier: ["mini", "tiny", "small", "medium", "large", "huge", "gigantic"][w + h],
      px: width ? { width: Math.round(width), height: Math.round(height) } : null,
    };
  }

  // html[data-size="6x8"], --cols and --rows; data-w, data-h and data-tier for CSS that lays
  // out per size class; --glance-size and --hero-size for the big number and the main block.
  let told = "";
  function applySize() {
    const root = document.documentElement;
    const c = sizeClass();
    if (context.cols && context.rows) {
      root.dataset.size = `${context.cols}x${context.rows}`;
      root.style.setProperty("--cols", String(context.cols));
      root.style.setProperty("--rows", String(context.rows));
    }
    if (c) {
      root.dataset.w = c.w;
      root.dataset.h = c.h;
      root.dataset.tier = c.tier;
      if (c.px) {
        const { width, height } = c.px;
        const clamp = (lo, v, hi) => Math.round(Math.max(lo, Math.min(hi, v)));
        root.style.setProperty("--glance-size", `${clamp(20, Math.min(height * 0.4, width * 0.24), 64)}px`);
        root.style.setProperty("--hero-size", `${clamp(24, Math.min(height * 0.3, width * 0.16), 64)}px`);
      }
    }
    fitPage();
    const key = `${context.cols}x${context.rows}/${context.fixed}/${c?.w}/${c?.h}`;
    if (key !== told) {
      told = key;
      for (const cb of sizeHandlers) cb(host.size);
    }
  }

  function applyContext(data) {
    const was = context;
    context = Object.assign({}, NO_CONTEXT, data);
    contextKnown();
    const root = document.documentElement;
    root.dataset.mode = context.mode;
    root.lang = host.locale;
    if (context.variant) root.dataset.variant = context.variant;
    else delete root.dataset.variant;
    root.toggleAttribute("data-fixed", !!context.fixed);
    // Focused (the window shrunk to this card): html[data-focused], host.focused.
    root.toggleAttribute("data-focused", !!context.focused);
    root.toggleAttribute("data-inline", !!context.inset);
    if (context.inset) {
      root.style.setProperty("--head-left", `${context.inset[0]}px`);
      root.style.setProperty("--head-right", `${context.inset[1]}px`);
    }
    applySize();
    // host.widget draws again for what changed; a stacked card coming into view draws what it
    // left while hidden.
    if (widget?.open) {
      if (was.variant !== context.variant) {
        change(widget, "variant");
        restartTick(widget);
      }
      if (JSON.stringify(was.route) !== JSON.stringify(context.route)) change(widget, "route");
      if (was.mode !== context.mode) change(widget, "mode");
      if (was.visible === false && context.visible !== false) change(widget);
    }
    visibilityChanged();
  }

  // State (docs/widget-data.md §4.4): what the plugin makes and the host keeps, declared in
  // manifest.state. A handle holds `base`, the host's value with its (epoch, rev), and `pending`,
  // the writes sent but not answered; the page sees the pending writes applied in order to base.
  // So a write shows at once, and a value from the host (a reply, or another page's event) only
  // replaces base and never undoes a write still on its way (§4.4.1).
  const openStates = new Set();
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  // RFC 7386, as the host merges (svc/storage/write.rs merge_patch): objects merge, null deletes.
  function mergePatch(target, patch) {
    if (!isObject(patch)) return copy(patch);
    const out = isObject(target) ? Object.assign({}, target) : {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete out[k];
      else out[k] = mergePatch(out[k], v);
    }
    return out;
  }
  // A map's entries are set whole or, when null, deleted.
  function mapPatch(target, patch) {
    const out = isObject(target) ? Object.assign({}, target) : {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (v === null) delete out[k];
      else out[k] = copy(v);
    }
    return out;
  }
  // ---- host.format (docs/sdk-kit.md §1) ----

  const lang = () => host.locale || "en-US";
  const vi = () => /^vi\b/.test(lang());
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  /** A number in the user's language; `digits` most, `min` least decimals, `compact` 1.2K / 1,2 N. */
  function fmtNumber(v, { digits = 2, min = 0, compact = false } = {}) {
    if (!finite(v)) return "–";
    return new Intl.NumberFormat(lang(), { maximumFractionDigits: digits, minimumFractionDigits: Math.min(min, digits), notation: compact ? "compact" : "standard" }).format(v);
  }
  const sign = (v, text) => (v > 0 ? "+" : v < 0 ? "−" : "") + text;
  /**
   * Money: đồng whole ("1.234.567 ₫"), or `short` as people say it in Vietnam ("95k", "1,2 tr",
   * "1,25 tỷ"; in English "95K ₫", "1.2M ₫", "1.25B ₫"); another currency as Intl writes it.
   * `signed`: "+" or "−" before it.
   */
  function fmtMoney(v, currency = "VND", { short = false, signed = false } = {}) {
    if (!finite(v)) return "–";
    const a = Math.abs(v);
    let text;
    if (String(currency).toUpperCase() === "VND") {
      const n = (x, d) => new Intl.NumberFormat(lang(), { maximumFractionDigits: d }).format(x);
      if (short && a >= 1e9) text = vi() ? `${n(a / 1e9, 2)} tỷ` : `${n(a / 1e9, 2)}B ₫`;
      else if (short && a >= 1e6) text = vi() ? `${n(a / 1e6, 1)} tr` : `${n(a / 1e6, 1)}M ₫`;
      else if (short && a >= 1e4) text = vi() ? `${n(a / 1e3, 0)}k` : `${n(a / 1e3, 0)}K ₫`;
      else text = `${n(a, 0)} ₫`;
    } else {
      text = new Intl.NumberFormat(lang(), { style: "currency", currency: String(currency).toUpperCase(), maximumFractionDigits: a >= 1000 || short ? 0 : 2, notation: short && a >= 1e4 ? "compact" : "standard" }).format(a);
    }
    return signed ? sign(v, text) : v < 0 ? `−${text}` : text;
  }
  /** A percentage: one decimal under 100, signed unless it rounds to nothing (`signed: false`: never). */
  function fmtPercent(p, { digits, signed = true } = {}) {
    if (!finite(p)) return "–";
    const d = digits ?? (Math.abs(p) >= 100 ? 0 : 1);
    const a = Number(Math.abs(p).toFixed(d));
    const text = `${new Intl.NumberFormat(lang(), { maximumFractionDigits: d, minimumFractionDigits: d }).format(a)}%`;
    return signed && a ? sign(p, text) : p < 0 && a ? `−${text}` : text;
  }
  /** A day ("YYYY-MM-DD") or an instant, in the dashboard's time zone: `style` short, long or weekday. */
  function fmtDate(d, { style = "short", time = false } = {}) {
    const day = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
    const at = day ? new Date(`${d}T00:00:00Z`) : new Date(d);
    if (Number.isNaN(+at)) return "–";
    const o = { timeZone: day ? "UTC" : host.timeZone || undefined };
    if (style === "long") Object.assign(o, { day: "numeric", month: "long", year: "numeric" });
    else if (style === "weekday") Object.assign(o, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
    else Object.assign(o, { day: "2-digit", month: "2-digit", year: "numeric" });
    if (time && !day) Object.assign(o, { hour: "2-digit", minute: "2-digit" });
    return new Intl.DateTimeFormat(lang(), o).format(at);
  }
  /** How long ago or ahead: "5 phút trước", "in 2 days". */
  function fmtRelative(when, { now = Date.now() } = {}) {
    const t = +new Date(when);
    if (Number.isNaN(t)) return "–";
    const s = Math.round((t - now) / 1000);
    const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]];
    const [unit, size] = units.find(([, n]) => Math.abs(s) >= n) || ["second", 1];
    return new Intl.RelativeTimeFormat(lang(), { numeric: "auto" }).format(Math.round(s / size), unit);
  }
  const UNIT = { k: 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, trieu: 1e6, m: 1e6, ty: 1e9, b: 1e9, bn: 1e9 };
  /**
   * A number as people type it, null when it is none: "95.000", "1,5", "1.234,5", "1,234.5",
   * "0.01", and with k, tr, triệu, tỷ, m, b ("95k", "1,2tr", "1.5 tỷ").
   */
  function parseNumberText(text) {
    const t = String(text ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[\s\u00a0]/g, "");
    const m = /^([-−+]?)(\d[\d.,]*)([a-z]*)$/.exec(t);
    if (!m) return null;
    const unit = m[3] ? UNIT[m[3]] : 1;
    if (!unit) return null;
    let n = m[2];
    const dot = n.lastIndexOf(".");
    const comma = n.lastIndexOf(",");
    if (dot >= 0 && comma >= 0) n = dot > comma ? n.replace(/,/g, "") : n.replace(/\./g, "").replace(",", ".");
    else if (dot >= 0 || comma >= 0) {
      const parts = n.split(dot >= 0 ? "." : ",");
      // Groups of three after a first part that is not 0: thousands (95.000), unless a unit follows (1.5tr).
      const thousands = unit === 1 && (parts.length > 2 || (parts[1].length === 3 && parts[0] !== "0"));
      n = thousands ? parts.join("") : parts.join(".");
    }
    if ((n.match(/\./g) || []).length > 1) return null;
    const v = Number(n) * unit;
    return Number.isFinite(v) ? (m[1] === "-" || m[1] === "−" ? -v : v) : null;
  }

  // ---- Tables (docs/data-tables.md): a state of rows of declared fields ----

  const ROW_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
  const isDay = (s) => {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
  };
  const emptyValue = (v) => v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);
  /** One value against its field, as schema.rs check_value: the reason it is wrong, or "". */
  function fieldProblem(spec, v) {
    const values = Array.isArray(spec.values) ? spec.values : [];
    const text = (x) => typeof x === "string";
    const oneOf = (x) => (values.some((w) => w === x) ? "" : `must be one of ${values.join(", ")}`);
    switch (spec.type) {
      case "string":
      case "timezone":
        return text(v) ? "" : "must be text";
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) return "must be a number";
        if (spec.min != null && v < spec.min) return `must be at least ${spec.min}`;
        if (spec.max != null && v > spec.max) return `must be at most ${spec.max}`;
        return "";
      case "boolean":
        return typeof v === "boolean" ? "" : "must be true or false";
      case "enum":
        return oneOf(v);
      case "enum[]":
        return Array.isArray(v) ? v.map(oneOf).find(Boolean) || "" : "must be a list";
      case "string[]":
        return Array.isArray(v) ? (v.every(text) ? "" : "must be text") : "must be a list";
      case "url":
        try {
          return text(v) && /^https?:$/.test(new URL(v).protocol) ? "" : `"${v}" must start with https:// or http://`;
        } catch {
          return `"${v}" is not a valid URL`;
        }
      case "duration":
        return text(v) && /^\d+(\.\d+)?(ms|s|m|h|d)$/.test(v.trim()) ? "" : "must be a duration such as 30s, 5m or 1h";
      case "color":
        return text(v) && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? "" : "must be a color like #7aa2f7";
      case "date":
        if (!isDay(v)) return "must be a date as YYYY-MM-DD";
        if (spec.min && v < spec.min) return `must be ${spec.min} or later`;
        if (spec.max && v > spec.max) return `must be ${spec.max} or earlier`;
        return "";
      default:
        return "";
    }
  }
  /** A row (without its id) against the table's fields, as schema.rs check_row: "field: why" or "". */
  function rowProblem(fields, row) {
    for (const k of Object.keys(row)) if (!(k in fields)) return `${k}: not a field of this table`;
    for (const [name, spec] of Object.entries(fields)) {
      const v = row[name];
      if (v == null) {
        if (spec.required) return `${name}: is required`;
        continue;
      }
      const why = fieldProblem(spec, v);
      if (why) return `${name}: ${why}`;
      if (spec.required && emptyValue(v)) return `${name}: is required`;
      const max = spec.maxLength ?? 4000;
      const long = (s) => typeof s === "string" && [...s].length > max;
      if (long(v) || (Array.isArray(v) && v.some(long))) return `${name}: must be at most ${max} characters`;
    }
    return "";
  }
  /** What a batch makes of the table's value, as svc/table.rs put: the next rows by id, the ids. */
  function tablePut(fields, value, batch, mode) {
    const have = isObject(value) ? value : {};
    const next = {};
    const ids = [];
    const fail = (code, message) => {
      throw Object.assign(new Error(message), { code });
    };
    if (!batch.length || batch.length > 1000) fail("BAD_ARGS", "rows must be a list of 1–1000 rows");
    batch.forEach((given, i) => {
      if (!isObject(given)) fail("BAD_ARGS", `rows[${i}].must be an object`);
      const row = Object.assign({}, given);
      const id = row.id;
      delete row.id;
      if (typeof id !== "string" || !ROW_ID.test(id)) fail("BAD_ARGS", `rows[${i}]: "id" must be 1–64 of A–Z, a–z, 0–9, _ - . :`);
      if (id in next) fail("BAD_ARGS", `rows[${i}]: id "${id}" is twice in this batch`);
      const old = isObject(have[id]) ? have[id] : null;
      if (mode === "insert" && old) fail("CONFLICT", `rows[${i}]: id "${id}" is in the table already`);
      if (mode === "update" && !old) fail("CONFLICT", `rows[${i}]: no row "${id}" in the table`);
      let out;
      if ((mode === "update" || mode === "upsert") && old) {
        out = Object.assign({}, old);
        for (const [k, v] of Object.entries(row)) {
          if (v === null) delete out[k];
          else out[k] = copy(v);
        }
      } else {
        out = {};
        for (const [k, v] of Object.entries(row)) if (v != null) out[k] = copy(v);
        if (!old) for (const [k, spec] of Object.entries(fields)) if (out[k] == null && spec.default !== undefined) out[k] = copy(spec.default);
      }
      const why = rowProblem(fields, out);
      if (why) fail("BAD_ARGS", `rows[${i}].${why}`);
      next[id] = out;
      ids.push(id);
    });
    return { next, ids };
  }
  /** Rows by id as the API gives them, each with its id, in the order they were added. */
  const tableRows = (value) => Object.entries(isObject(value) ? value : {}).filter(([, r]) => isObject(r)).map(([id, r]) => Object.assign({ id }, r));
  /** Numbers by number, text by text, false before true; other pairs do not compare (undefined). */
  function tableCompare(a, b) {
    if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
    return undefined;
  }
  /**
   * A query over rows, as svc/table.rs runs it (docs/data-tables.md §7): `{ where, orderBy, limit,
   * offset }` gives `{ rows, total }`. A field it does not know is BAD_ARGS.
   */
  function tableQuery(fields, rows, q = {}) {
    const bad = (m) => {
      throw Object.assign(new Error(m), { code: "BAD_ARGS" });
    };
    const known = (f) => f === "id" || f in fields;
    const valueOf = (row, f) => (row[f] == null ? undefined : row[f]);
    const conds = [];
    if (q.where != null) {
      if (!isObject(q.where)) bad("where must be an object of { field: value or { op: value } }");
      for (const [f, c] of Object.entries(q.where)) {
        if (!known(f)) bad(`where: "${f}" is not a field of this table`);
        const ops = isObject(c) ? Object.entries(c) : [["eq", c]];
        for (const [op, want] of ops) {
          if (!["eq", "ne", "gt", "gte", "lt", "lte", "in", "prefix", "contains"].includes(op)) bad(`where.${f}: unknown operator "${op}" (eq, ne, gt, gte, lt, lte, in, prefix, contains)`);
          if (op === "in" && !Array.isArray(want)) bad(`where.${f}.in must be a list`);
          if ((op === "prefix" || op === "contains") && typeof want !== "string") bad(`where.${f}.${op} must be text`);
          conds.push([f, op, want]);
        }
      }
    }
    const holds = (v, op, want) => {
      const ord = (ok) => v !== undefined && ((c) => c !== undefined && ok(c))(tableCompare(v, want));
      switch (op) {
        case "eq": return want === null ? v === undefined : v !== undefined && JSON.stringify(v) === JSON.stringify(want);
        case "ne": return want === null ? v !== undefined : !(v !== undefined && JSON.stringify(v) === JSON.stringify(want));
        case "gt": return ord((c) => c > 0);
        case "gte": return ord((c) => c >= 0);
        case "lt": return ord((c) => c < 0);
        case "lte": return ord((c) => c <= 0);
        case "in": return want.some((w) => (w === null ? v === undefined : v !== undefined && JSON.stringify(v) === JSON.stringify(w)));
        case "prefix": return typeof v === "string" && v.startsWith(want);
        case "contains": {
          const p = want.toLowerCase();
          return typeof v === "string" ? v.toLowerCase().includes(p) : Array.isArray(v) && v.some((x) => typeof x === "string" && x.toLowerCase() === p);
        }
      }
      return false;
    };
    const order = (q.orderBy == null ? [] : [].concat(q.orderBy)).map((o) => {
      if (typeof o !== "string") bad('orderBy is a field, "-field" for descending, or a list of them');
      const desc = o.startsWith("-");
      const f = desc ? o.slice(1) : o;
      if (!known(f)) bad(`orderBy: "${f}" is not a field of this table`);
      return [f, desc];
    });
    if (q.limit != null && !(Number.isInteger(q.limit) && q.limit >= 1)) bad("limit must be a whole number from 1");
    if (q.offset != null && !(Number.isInteger(q.offset) && q.offset >= 0)) bad("offset must be a whole number from 0");
    // Totals per group (docs/data-tables.md §7.1): checked as the host checks them.
    let group = null;
    if (q.group != null) {
      if (!isObject(q.group)) bad("group must be an object: { by, sum, min, max, avg }");
      for (const k of Object.keys(q.group)) if (!["by", "sum", "min", "max", "avg"].includes(k)) bad(`group: unknown "${k}" (by, sum, min, max, avg)`);
      group = {};
      for (const k of ["by", "sum", "min", "max", "avg"]) {
        const names = q.group[k] == null ? [] : [].concat(q.group[k]);
        for (const f of names) {
          if (typeof f !== "string") bad(`group.${k} is a field or a list of fields`);
          if (!known(f)) bad(`group.${k}: "${f}" is not a field of this table`);
          if ((k === "sum" || k === "avg") && fields[f]?.type !== "number") bad(`group.${k}: "${f}" is not a number field`);
        }
        group[k] = names;
      }
    }
    let hits = rows.map((r, i) => [r, i]).filter(([r]) => conds.every(([f, op, want]) => holds(valueOf(r, f), op, want)));
    if (group) return tableGroups(group, hits.map(([r]) => r), q, valueOf);
    if (order.length) {
      hits.sort(([a, ai], [b, bi]) => {
        for (const [f, desc] of order) {
          const x = valueOf(a, f);
          const y = valueOf(b, f);
          // A value that is missing goes last both ways.
          let c = x === undefined ? (y === undefined ? 0 : 1) : y === undefined ? -1 : (tableCompare(x, y) ?? 0) * (desc ? -1 : 1);
          if (c) return c;
        }
        return ai - bi;
      });
    }
    const total = hits.length;
    const start = q.offset || 0;
    hits = hits.slice(start, q.limit ? start + q.limit : undefined);
    return { rows: hits.map(([r]) => copy(r)), total };
  }
  /** The groups of `rows` as svc/table.rs Query::groups makes them: by key, then the window. */
  function tableGroups(g, rows, q, valueOf) {
    const out = [];
    for (const r of rows) {
      const key = g.by.map((f) => valueOf(r, f));
      const at = out.find(([k]) => JSON.stringify(k) === JSON.stringify(key));
      if (at) at[1].push(r);
      else out.push([key, [r]]);
    }
    out.sort(([a], [b]) => {
      for (let i = 0; i < a.length; i++) {
        const c = a[i] === undefined ? (b[i] === undefined ? 0 : 1) : b[i] === undefined ? -1 : tableCompare(a[i], b[i]) ?? 0;
        if (c) return c;
      }
      return 0;
    });
    const nums = (rs, f) => rs.map((r) => valueOf(r, f)).filter((v) => typeof v === "number");
    const pick = (rs, f, want) => rs.map((r) => valueOf(r, f)).filter((v) => v !== undefined).reduce((a, b) => (a === undefined || tableCompare(b, a) === want ? b : a), undefined);
    const start = q.offset || 0;
    const groups = out.slice(start, q.limit ? start + q.limit : undefined).map(([key, rs]) => {
      const o = { key: Object.fromEntries(g.by.map((f, i) => [f, key[i] === undefined ? null : copy(key[i])])), count: rs.length };
      const put = (name, fs, each) => fs.length && (o[name] = Object.fromEntries(fs.map((f) => [f, each(f)])));
      put("sum", g.sum, (f) => nums(rs, f).reduce((a, b) => a + b, 0));
      put("min", g.min, (f) => copy(pick(rs, f, -1)) ?? null);
      put("max", g.max, (f) => copy(pick(rs, f, 1)) ?? null);
      put("avg", g.avg, (f) => {
        const n = nums(rs, f);
        return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null;
      });
      return o;
    });
    return { groups, total: out.length };
  }
  let rowSeq = 0;
  /** A new row's id: time, a counter and a random part, so two pages never make the same one. */
  const newRowId = () => `${Date.now().toString(36)}${(rowSeq++ % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6)}`;
  /**
   * The table part of a state handle (docs/data-tables.md §8): rows read from what the page has,
   * writes checked here first (the host checks again) and shown at once, as state writes are.
   */
  function tableApi(rec, fields) {
    const rows = () => tableRows(stateValue(rec));
    const send = (batch, mode) => {
      // Checked on what the page shows, so a wrong row rejects at once, before anything is sent.
      let made;
      try {
        made = tablePut(fields, stateValue(rec), batch, mode);
      } catch (e) {
        return Promise.reject(e);
      }
      const { next, ids } = made;
      const write = stateWrite(rec, "db.put", { rows: copy(batch), mode }, (v) => Object.assign(isObject(v) ? Object.assign({}, v) : {}, copy(next)));
      return write.then(() => ids);
    };
    const withId = (row) => (row.id == null ? Object.assign({ id: newRowId() }, row) : row);
    return {
      get fields() {
        return copy(fields);
      },
      get rows() {
        return rows();
      },
      get(id) {
        const r = stateValue(rec)?.[id];
        return isObject(r) ? Object.assign({ id: String(id) }, copy(r)) : null;
      },
      query: (q) => tableQuery(fields, rows(), q || {}),
      /** Problems of a row as it would be written ("field: why"), or "": for a form to say at once. */
      check(row, { update = null } = {}) {
        const old = update != null ? stateValue(rec)?.[update] : null;
        const out = Object.assign({}, isObject(old) ? old : {});
        for (const [k, v] of Object.entries(row || {})) if (k !== "id") v == null ? delete out[k] : (out[k] = v);
        if (update == null) for (const [k, spec] of Object.entries(fields)) if (out[k] == null && spec.default !== undefined) out[k] = spec.default;
        return rowProblem(fields, out);
      },
      insert(row) {
        const list = [].concat(row).map(withId);
        return send(list, "insert").then((ids) => (Array.isArray(row) ? ids : ids[0]));
      },
      update: (id, patch) => send([Object.assign({}, patch, { id: String(id) })], "update").then(() => undefined),
      put(row) {
        const list = [].concat(row).map(withId);
        return send(list, "replace").then((ids) => (Array.isArray(row) ? ids : ids[0]));
      },
      remove(ids) {
        const list = [].concat(ids).map(String);
        return stateWrite(rec, "db.remove", { ids: list }, (v) => {
          const out = isObject(v) ? Object.assign({}, v) : {};
          for (const id of list) delete out[id];
          return out;
        });
      },
    };
  }

  // Ops on a set or a list as the host applies them (svc/storage/write.rs apply_op): one that cannot
  // apply does nothing.
  function applyOps(value, ops, shape) {
    let list = Array.isArray(value) ? value.slice() : [];
    const find = (id) => list.findIndex((x) => isObject(x) && x.id === id);
    const place = (to, otherwise) => {
      if (to == null || to === "end") return list.length;
      if (to === "start") return 0;
      if (typeof to === "number") return Math.max(0, Math.min(to, list.length));
      const i = find(to.after);
      return i < 0 ? otherwise : i + 1;
    };
    for (const op of ops || []) {
      if (shape === "set" && op.op === "add") {
        for (const v of op.values || []) if (!list.includes(v)) list.push(v);
      } else if (shape === "set" && op.op === "remove") {
        list = list.filter((x) => !(op.values || []).includes(x));
      } else if (shape === "list" && op.op === "insert") {
        if (find(op.item?.id) < 0) list.splice(place(op.at, list.length), 0, copy(op.item));
      } else if (shape === "list" && op.op === "update") {
        const i = find(op.id);
        if (i >= 0) {
          const item = Object.assign({}, list[i]);
          for (const [k, v] of Object.entries(op.patch || {})) {
            if (k === "id") continue;
            if (v === null) delete item[k];
            else item[k] = copy(v);
          }
          list[i] = item;
        }
      } else if (shape === "list" && op.op === "remove") {
        list = list.filter((x) => !(op.ids || []).includes(x?.id));
      } else if (shape === "list" && op.op === "move") {
        const from = find(op.id);
        if (from < 0) continue;
        const [item] = list.splice(from, 1);
        list.splice(place(op.to, from), 0, item);
      }
    }
    return list;
  }

  // The value while nothing is stored. A `default` function runs once, at the first need: at open
  // when nothing is stored (and then it is saved), else after a delete.
  function fallbackOf(rec) {
    if (rec.fallback === undefined) rec.fallback = copy(rec.makeDefault()) ?? null;
    return rec.fallback;
  }
  function stateValue(rec) {
    let v = rec.base ?? copy(fallbackOf(rec));
    for (const op of rec.pending) v = op(v);
    return v;
  }
  // Tells the handle's onChange handlers when what the page sees changed.
  // `device`: the user's computer that made the change, when the sync brought it: `by: "sync"` (docs/sync.md §11.3).
  function stateShown(rec, by, device) {
    const value = stateValue(rec);
    const json = JSON.stringify(value) ?? "";
    if (json === rec.shown) return;
    rec.shown = json;
    callEach(rec.listeners, value, device === undefined ? { rev: rec.rev, by } : { rev: rec.rev, by: "sync", device });
  }
  // A value from the host replaces base when it is newer: another epoch (the store was cleared),
  // a higher revision, or `force` for a change the host made itself. Returns whether it did.
  function stateTake(rec, r, force) {
    if (!r || (!force && r.epoch === rec.epoch && !(r.rev > rec.rev))) return false;
    rec.base = r.value ?? null;
    rec.rev = r.rev;
    rec.epoch = r.epoch;
    if (r.devices) rec.devices = r.devices;
    return true;
  }
  // A write the host did not keep is said on the card's error line (docs/widget-data.md §4.4.1,
  // §5.3.7, §6.2): the page took the change back, and most plugins swallow the rejection, so
  // without it the user believes it was saved. Every rejected write of a declared state says so,
  // and every storage.set or storage.delete; the words go by the code:
  // - READ_ONLY (the data folder takes no writes: moving, the folder chosen is missing, or a newer
  //   version of the plugin made the data, §9.5), QUOTA_EXCEEDED (the plugin's store is full),
  //   TOO_LARGE, STALE_CODE (this page runs older code than the data; it asks the shell, once, to
  //   load it again): the host's sentence as it is, written for the user (the shell words a full
  //   store around it and adds "open Settings › Data").
  // - INTERNAL (the disk failed) and a code this SDK does not know: NOT_KEPT with the host's words.
  // - TIMEOUT (no answer came), CONFLICT, and the plugin's own mistakes (BAD_ARGS, UNDECLARED,
  //   PERMISSION_DENIED): NOT_KEPT alone, as their message is for the plugin's author. A CONFLICT
  //   that is tried again says nothing (update's first four, a first value another page saved
  //   first): only the one update gives up on does, or one nobody tries again.
  // Kept per state or storage key (`id`): a line goes when that one is written again or the host
  // puts another value in its place, never for a write of another, and the card shows the latest
  // still standing. Said once per code in the console; nothing is retried: the write is the
  // plugin's to make again, and its own catch hears the rejection all the same.
  const REFUSED = new Set(["READ_ONLY", "QUOTA_EXCEEDED", "TOO_LARGE", "STALE_CODE"]);
  const AUTHORS = new Set(["TIMEOUT", "CONFLICT", "BAD_ARGS", "UNDECLARED", "PERMISSION_DENIED"]);
  const NOT_KEPT = { en: "Could not save{why}. Your last change was not kept.", vi: "Không lưu được{why}. Thay đổi vừa rồi chưa được giữ lại." };
  const refusedWarned = new Set();
  const unkept = new Map();
  let refusal = null;
  let staleTold = false;
  /** The write of `id` went through, or was rejected with `e`. */
  function wrote(id, e) {
    if (e) {
      if (!refusedWarned.has(e.code)) {
        refusedWarned.add(e.code);
        console.warn(`not kept: ${e.code} ${e.message || ""}`);
      }
      if (e.code === "STALE_CODE" && !staleTold) {
        staleTold = true;
        post({ type: "stale" });
      }
      const why = AUTHORS.has(e.code) || !e.message ? "" : ` (${String(e.message).replace(/[.\s]+$/, "")})`;
      unkept.delete(id);
      unkept.set(id, { code: e.code, message: REFUSED.has(e.code) ? e.message || e.code : host.t(NOT_KEPT).replace("{why}", () => why) });
    } else if (!unkept.delete(id)) return;
    const now = [...unkept.values()].pop() || null;
    if (JSON.stringify(now) === JSON.stringify(refusal)) return;
    refusal = now;
    // host.widget sends it with the source's status; another page says it itself.
    if (widget) flush(widget);
    else post(Object.assign({ type: "status", status: now ? "error" : "ok", at: null, stale: false }, now));
  }
  /** Whether the host takes no write of this state for now (`e`): said, and the page goes on. */
  const refused = (rec, e) => REFUSED.has(e?.code) && (wrote(rec.id, e), true);
  /** host.storage's set and delete: what the user made too, so one the host rejects is said as a state's is. */
  function storageWrite(method, args) {
    const done = (r, e) => {
      wrote(`storage:${args.scope || ""}:${args.key}`, e);
      if (e) throw e;
      return r;
    };
    return call(method, args).then(done, (e) => done(null, e));
  }
  // A write: shown at once and sent at once, with the data version of the declaration; its reply
  // replaces base, a failure drops it again, says so and rejects. None waits in the page: the
  // shell keeps each frame's writes in the order sent, in a queue that outlives the iframe
  // (src/frames.js inOrder, §4.4.1), so one held back here could only be lost with the frame, or
  // be overtaken by update's.
  // The handle a page holds of each open state, to its record (`states.write`).
  const recOf = new WeakMap();
  // Several writes to states of the plugin in one go (docs/sync.md §7.10): the host keeps all of
  // them or none, in one save, and another computer takes them together. Each shows at once.
  async function statesWrite(list) {
    if (!Array.isArray(list) || list.length === 0) return;
    const items = list.map((w) => {
      const rec = w && recOf.get(w.state);
      if (!rec) throw new TypeError("states.write: each write is { state, set | cas + rev | patch | ops | delete }, with a handle from host.state()");
      if ("set" in w) return [rec, "set", { value: w.set }, () => copy(w.set)];
      if ("cas" in w) return [rec, "cas", { value: w.cas, rev: w.rev }, () => copy(w.cas)];
      if ("patch" in w) return [rec, "patch", { patch: w.patch, default: rec.start() }, (v) => (rec.shape === "map" ? mapPatch(v, w.patch) : mergePatch(v, w.patch))];
      if ("ops" in w) return [rec, "ops", { ops: w.ops, default: rec.start() }, (v) => applyOps(v, w.ops, rec.shape)];
      if (w.delete === true) return [rec, "delete", {}, () => copy(fallbackOf(rec))];
      throw new TypeError("states.write: each write is { state, set | cas + rev | patch | ops | delete }");
    });
    for (const [rec, , , op] of items) {
      rec.pending.push(op);
      stateShown(rec, "self");
    }
    let got = null;
    let err = null;
    try {
      got = await call("state.write", { writes: items.map(([rec, method, args]) => Object.assign({}, rec.args, args, { method, v: rec.version })) });
    } catch (e) {
      err = e;
    }
    for (let i = 0; i < items.length; i++) {
      const [rec, , , op] = items[i];
      let r = Array.isArray(got) ? got[i] : null;
      if (r && !("value" in r)) r = await call("state.get", rec.args).catch(() => null);
      rec.pending.splice(rec.pending.indexOf(op), 1);
      stateTake(rec, r, false);
      stateShown(rec, "self");
      wrote(rec.id, err);
    }
    if (err) throw err;
  }
  function stateWrite(rec, method, args, op) {
    rec.pending.push(op);
    stateShown(rec, "self");
    const done = async (r, e) => {
      // A large table's write answers without its value (bridge/db.rs answer): read it now.
      if (r && !("value" in r)) r = await call("state.get", rec.args).catch(() => null);
      rec.pending.splice(rec.pending.indexOf(op), 1);
      stateTake(rec, r, false);
      stateShown(rec, "self");
      wrote(rec.id, e);
      if (e) throw e;
    };
    return call(method, Object.assign({}, rec.args, args, { v: rec.version })).then(done, (e) => done(null, e));
  }
  // A state changed on the host (bridge.rs tell_state, through the shell). Whose change it is
  // comes from the page that wrote it: this one, another page of this widget (its card or panel),
  // another widget, or the host itself.
  async function stateChanged(d) {
    if (!d) return;
    const by = !d.frame ? "host" : d.frame === context.frame ? "self" : d.instance === context.instance ? "panel" : "widget";
    for (const rec of openStates) {
      if (rec.name !== d.name || rec.key !== d.key) continue;
      if (d.scope === "widget" && context.instance && d.instance !== context.instance) continue;
      // Another computer's copy of a state each keeps its own of (docs/sync.md §11.2): `devices` changed, the value did not.
      if (d.devices && !("rev" in d)) {
        rec.devices = d.devices;
        callEach(rec.listeners, stateValue(rec), { rev: rec.rev, by: "sync", device: d.device || null });
        continue;
      }
      // What another computer wrote waits for a page to merge it (§11.2): this one does, as at open.
      if (d.held && !("rev" in d)) {
        if (rec.merge) await rec.merge(d.held);
        continue;
      }
      let r = d;
      // A large value does not come with the event; it is read when it is newer.
      if (!("value" in d)) {
        if (by !== "host" && d.epoch === rec.epoch && !(d.rev > rec.rev)) continue;
        r = await call("state.get", rec.args).catch(() => null);
      }
      // The host wrote a value of an older data version (an import, a restore, a merged row):
      // brought to this page's version and saved before it shows, as one at open is (§9.4), or
      // this page's next write would mark the old shape as the new.
      if (by === "host" && r && r.value != null && r.v < rec.version && rec.upgrade) {
        try {
          r = await rec.upgrade(r);
        } catch (e) {
          console.warn(`state "${rec.name}": the value the host wrote at version ${r.v} could not be migrated (${(e && e.message) || e})`);
        }
      }
      if (!stateTake(rec, r, by === "host")) continue;
      stateShown(rec, by, d.sync ? d.device || null : undefined);
      // The host put a value of its own there (an import, a restore, a reset): what this page
      // could not save is no longer what stands.
      if (by === "host") wrote(rec.id);
    }
  }
  // The first key of `legacy` that has a value, read once to carry it over; "{id}" is this widget's
  // id. `{ all: keys }` reads every key, giving those with a value as { key: value }. The host
  // learns which state reads them, so its sweep of obsolete keys waits for it (§4.7).
  async function readLegacy(legacy, name) {
    const all = legacy && Array.isArray(legacy.all) ? legacy.all.map(String) : null;
    const keys = all || (legacy == null ? [] : [].concat(legacy).map(String));
    if (keys.some((k) => k.includes("{id}"))) await whenContext;
    const read = (k) => call("state.legacy", { key: k.split("{id}").join(context.instance ?? ""), name });
    if (all) {
      const values = await Promise.all(keys.map(read));
      const found = Object.fromEntries(keys.map((k, i) => [k, values[i]]).filter(([, v]) => v != null));
      return Object.keys(found).length ? found : undefined;
    }
    for (const k of keys) {
      const value = await read(k);
      if (value != null) return value;
    }
    return undefined;
  }
  // `legacy` with its functions called on the config: a function giving a list reads every key
  // of it ({ all }), one giving a text or a list of texts and functions the first with a value.
  function legacyFrom(legacy, config) {
    if (typeof legacy === "function") {
      const keys = legacy(config);
      return Array.isArray(keys) ? { all: keys } : keys;
    }
    return Array.isArray(legacy) ? legacy.map((l) => (typeof l === "function" ? l(config) : l)) : legacy;
  }
  const legacyNeedsConfig = (legacy) => typeof legacy === "function" || (Array.isArray(legacy) && legacy.some((l) => typeof l === "function"));
  // `migrate` may be async (ctx.legacy is); a failure of either kind is MIGRATE_FAILED.
  async function migrated(opts, value, from, name) {
    if (!opts.migrate) return value;
    try {
      return await opts.migrate(value, from, { legacy: (key) => call("state.legacy", { key: String(key), name }) });
    } catch (e) {
      throw Object.assign(new Error(`migrate: ${(e && e.message) || e}`), { code: "MIGRATE_FAILED" });
    }
  }

  // A bundle brought a value of this state at another data version (docs/widget-data.md §9.4):
  // brought to this page's version by `migrate`, then merged by the host's rules of an import,
  // which drops that held value in the same write and tells every page. Values held at several
  // versions come one by one. One that cannot be migrated, or that a newer version wrote, waits
  // for a page that can; the state opens anyway.
  async function mergeHeld(rec, opts, held) {
    for (const h of Array.isArray(held) ? held : [held]) {
      const from = (h && h.v) || 1;
      if (!h || from > rec.version) continue;
      try {
        let value = from < rec.version ? await migrated(opts, copy(h.value), from, rec.name) : copy(h.value);
        // A plain value the plugin merges itself: given its own and the other, what it returns stands.
        const set = typeof opts.merge === "function" && rec.shape === "value" && stateValue(rec) != null;
        if (set) value = await opts.merge(copy(stateValue(rec)), value);
        stateTake(rec, await call("state.merge", Object.assign({}, rec.args, { value, v: rec.version, from }, set ? { set } : null)), true);
      } catch (e) {
        console.warn(`state "${rec.name}": the imported value waits (${(e && e.message) || e})`);
      }
    }
  }

  // `got` is what state.load said of it, when the caller read several states at once (host.widget).
  async function openState(name, opts, got) {
    const args = opts.key == null ? { name: String(name) } : { name: String(name), key: String(opts.key) };
    if (!got) [got] = await loadStates([args]);
    const lazy = typeof opts.default === "function";
    const rec = {
      name: got.name, key: got.key, id: `state:${got.name}:${got.key ?? ""}`, args, shape: got.shape, version: got.version || 1, storageKey: got.storageKey,
      base: got.value ?? null, rev: got.rev, epoch: got.epoch, pending: [], listeners: new Set(), shown: "", devices: got.devices || null,
      fallback: lazy ? undefined : copy(opts.default ?? null), makeDefault: lazy ? opts.default : null,
    };
    openStates.add(rec);
    // A first or migrated value is saved only while nothing else was: two pages starting at once
    // end up with one value (one seed, one migration). A value brought up to this page's version
    // is sent as an `upgrade`: its items keep their times, as reshaping one is no edit (§9.4).
    // Against the revision it was made from, read at open: another page's write heard meanwhile
    // (while the old keys were read) moved rec.rev on, and must not be overwritten.
    const opened = rec.rev;
    // The host takes no writes for now (READ_ONLY): the page shows the value it made, unsaved, and
    // the next page to open makes it again.
    const save = async (value, upgrade = false) => {
      try {
        stateTake(rec, await call("state.cas", Object.assign({}, args, { rev: opened, value, v: rec.version }, upgrade ? { upgrade } : {})), false);
      } catch (e) {
        if (refused(rec, e)) return void (rec.base = copy(value));
        if (e.code !== "CONFLICT") throw e;
        stateTake(rec, await call("state.get", args), false);
      }
    };
    // A value the host wrote later at an older data version (`r`, as stateChanged has it): its
    // migrated form, saved unless another page saved one first; what the host has then.
    if (opts.migrate) {
      rec.upgrade = async (r) => {
        const value = await migrated(opts, copy(r.value), r.v, name);
        try {
          return await call("state.cas", Object.assign({}, args, { rev: r.rev, value, v: rec.version, upgrade: true }));
        } catch (e) {
          if (e.code !== "CONFLICT") throw e;
          return await call("state.get", args);
        }
      };
    }
    // host.state reads the config itself for a legacy that depends on it (host.widget gives it
    // already worked out).
    const legacyOf = async () => (legacyNeedsConfig(opts.legacy) ? legacyFrom(opts.legacy, await call("config", null)) : opts.legacy);
    // A map whose old keys follow the config (a function giving a list, Monitor's history:<url>):
    // each widget has keys of its own, so one carried over first leaves the others' to add. The
    // entries the map does not have yet are added from them, also after a value was stored.
    const addMissing = async (value) => {
      if (!value || typeof value !== "object") return;
      for (let tries = 1; ; tries++) {
        const have = rec.base && typeof rec.base === "object" ? rec.base : {};
        const missing = Object.keys(value).filter((k) => !(k in have));
        if (!missing.length) return;
        const next = Object.assign({}, have, Object.fromEntries(missing.map((k) => [k, value[k]])));
        try {
          stateTake(rec, await call("state.cas", Object.assign({}, args, { rev: rec.rev, value: next, v: rec.version })), false);
          return;
        } catch (e) {
          if (refused(rec, e)) return void (rec.base = next);
          if (e.code !== "CONFLICT" || tries >= 5) throw e;
          stateTake(rec, await call("state.get", args), false);
        }
      }
    };
    const stored = rec.base !== null;
    // The real times of items the host gave the time it first saw them (data from before states
    // were declared, or carried over from old keys), as `atOf` tells them from the items (§4.4).
    const dates = (ids) => {
      if (typeof opts.atOf !== "function" || !ids?.length || !["map", "list", "set"].includes(rec.shape)) return;
      const value = rec.base;
      const entries = rec.shape === "map" ? Object.entries(isObject(value) ? value : {}) : (Array.isArray(value) ? value : []).map((x) => [rec.shape === "list" ? x?.id : String(x), x]);
      const want = new Set(ids.map(String));
      const at = {};
      for (const [id, item] of entries) {
        if (id == null || !want.has(String(id))) continue;
        let t = null;
        try {
          t = opts.atOf(item, String(id));
        } catch (e) {
          console.error(e);
        }
        if (Number.isFinite(t) && t > 0) at[id] = Math.floor(t);
      }
      if (Object.keys(at).length) call("state.dates", Object.assign({}, args, { at })).catch(() => {});
    };
    const idsOf = (v) => (isObject(v) && rec.shape === "map" ? Object.keys(v) : Array.isArray(v) ? v.map((x) => (rec.shape === "list" ? x?.id : x)).filter((x) => x != null) : []);
    try {
      if (!stored) {
        const legacy = await legacyOf();
        const old = await readLegacy(legacy, name);
        if (old !== undefined) {
          const value = await migrated(opts, old, 0, name);
          await save(value);
          dates(idsOf(value));
          // Another page carried over its own keys first (a CONFLICT): this one's are added.
          if (rec.shape === "map" && legacy && Array.isArray(legacy.all)) await addMissing(value);
        } else if (lazy) await save(fallbackOf(rec));
      } else if (got.v < rec.version && (opts.migrate || [].concat(got.held || []).some((h) => h && (h.v || 1) <= rec.version))) {
        // Without `migrate` the stored value reads as it is (a version raised in place, §5.3)
        // and is left at its version, unless an import waits to merge into it: the host merges
        // that only into a value at this page's version, so it is saved at it first.
        await save(await migrated(opts, copy(rec.base), got.v, name), true);
      } else if (got.v > rec.version) {
        // A newer version of the plugin wrote it: the host refuses this page's writes (STALE_CODE).
        console.warn(`state "${name}" was stored by a newer version of the plugin (${got.v} > ${rec.version})`);
      }
      // Stored already (by another widget): the old keys of this one's entries it does not have.
      if (stored && rec.shape === "map" && !(got.v > rec.version) && (typeof opts.legacy === "function" || Array.isArray(opts.legacy?.all))) {
        const legacy = await legacyOf();
        const old = legacy && Array.isArray(legacy.all) ? await readLegacy(legacy, name) : undefined;
        if (old !== undefined) await addMissing(await migrated(opts, old, 0, name));
      }
    } catch (e) {
      openStates.delete(rec);
      throw e;
    }
    // Not into a value a newer version of the plugin stored: this page may not change it.
    rec.merge = (held) => mergeHeld(rec, opts, held);
    if (got.held && !(got.v > rec.version)) await rec.merge(got.held);
    if (stored && got.stamped?.length) dates(got.stamped);
    rec.shown = JSON.stringify(stateValue(rec)) ?? "";
    // The key this widget uses now, so Settings can tell a list no widget shows any more
    // (docs/widget-data.md §8.7). Not from a panel, which may look at another key for a while.
    whenContext.then(() => context.mode !== "panel" && call("state.keys", { keys: [args] })).catch(() => {});
    // Patch and ops start from the default on the host too while nothing is stored: a value
    // default always, a function's once it ran (it was saved at open, or the state was deleted).
    const start = () => (lazy && rec.fallback === undefined ? undefined : fallbackOf(rec));
    rec.start = start;
    const handle = {
      get value() {
        return stateValue(rec);
      },
      get rev() {
        return rec.rev;
      },
      // Each computer's own of a state declared "sync": "device" (docs/sync.md §11.2), this one first; [] for any other state.
      get devices() {
        const d = rec.devices;
        const mine = d && { id: d.me.id, name: d.me.name, me: true, value: stateValue(rec), at: null };
        return d ? [mine].concat(d.others.map((o) => ({ id: o.id, name: o.name || "", me: false, value: o.value ?? null, at: o.at ?? null }))) : [];
      },
      get storageKey() {
        return rec.storageKey;
      },
      async get() {
        stateTake(rec, await call("state.get", args), false);
        stateShown(rec, "host");
        return stateValue(rec);
      },
      set: (value) => stateWrite(rec, "state.set", { value }, () => copy(value)),
      patch: (p) => stateWrite(rec, "state.patch", { patch: p, default: start() }, (v) => (rec.shape === "map" ? mapPatch(v, p) : mergePatch(v, p))),
      ops: (list) => stateWrite(rec, "state.ops", { ops: list, default: start() }, (v) => applyOps(v, list, rec.shape)),
      delete: () => stateWrite(rec, "state.delete", {}, () => copy(fallbackOf(rec))),
      // The collection this key is in, for a state declaring "collection": "label" (docs/sync.md §6.7); null: none.
      collection: (name) => call("state.collection", Object.assign({}, args, { collection: name ?? null })),
      async update(fn) {
        for (let tries = 1; ; tries++) {
          // What `fn` throws is the plugin's own "not this time" (an Inbox that is full): it goes
          // back to the caller as it is, and is no write the host rejected.
          let theirs = false;
          try {
            const r = await call("state.get", args);
            stateTake(rec, r, false);
            theirs = true;
            const next = fn(copy(r.value ?? fallbackOf(rec)));
            theirs = false;
            stateTake(rec, await call("state.cas", Object.assign({}, args, { rev: r.rev, value: next, v: rec.version })), false);
            stateShown(rec, "self");
            return wrote(rec.id);
          } catch (e) {
            // Only a CONFLICT is tried again, and says nothing meanwhile: READ_ONLY and the rest
            // (the read failing too, or the fifth CONFLICT) reject at once, and the card says so.
            if (theirs) throw e;
            if (e.code !== "CONFLICT" || tries >= 5) {
              wrote(rec.id, e);
              throw e;
            }
          }
        }
      },
      onChange(cb) {
        rec.listeners.add(cb);
        return () => rec.listeners.delete(cb);
      },
      close() {
        openStates.delete(rec);
        rec.listeners.clear();
      },
    };
    // A table (docs/data-tables.md §8): rows, queries and writes checked by row. Its whole value is
    // still set as a state's is (a migration), checked by the host; patch and ops are refused.
    if (got.fields) {
      Object.defineProperties(handle, Object.getOwnPropertyDescriptors(tableApi(rec, got.fields)));
      const refuse = () => Promise.reject(Object.assign(new Error(`state "${name}" is a table: write it with insert, update, put and remove`), { code: "BAD_ARGS" }));
      handle.patch = refuse;
      handle.ops = refuse;
    }
    recOf.set(handle, rec);
    return Object.freeze(handle);
  }

  // host.hash (docs/widget-data.md §4.1): SHA-256 (FIPS 180-4) in plain JS, as it is synchronous
  // and crypto.subtle is not. The last thousand results are kept: RSS hashes every story at
  // every draw.
  const K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const ror = (x, n) => (x >>> n) | (x << (32 - n));
  function utf8(text) {
    const out = [];
    for (const ch of String(text)) {
      const c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha256(text) {
    const bytes = utf8(text);
    const n = bytes.length;
    const words = new Uint32Array(((n + 9 + 63) >> 6) << 4);
    for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << (24 - (i & 3) * 8);
    words[n >> 2] |= 0x80 << (24 - (n & 3) * 8);
    words[words.length - 2] = Math.floor(n / 0x20000000);
    words[words.length - 1] = n * 8;
    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Uint32Array(64);
    for (let i = 0; i < words.length; i += 16) {
      for (let t = 0; t < 16; t++) w[t] = words[i + t];
      for (let t = 16; t < 64; t++) {
        const s0 = ror(w[t - 15], 7) ^ ror(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = ror(w[t - 2], 17) ^ ror(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, k] = h;
      for (let t = 0; t < 64; t++) {
        const t1 = (k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K256[t] + w[t]) | 0;
        const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, k].forEach((v, j) => (h[j] = (h[j] + v) | 0));
    }
    const out = new Uint8Array(32);
    h.forEach((v, j) => {
      for (let i = 0; i < 4; i++) out[j * 4 + i] = (v >>> (24 - i * 8)) & 255;
    });
    return out;
  }
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  function base64url(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const v = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      s += B64[v >> 18] + B64[(v >> 12) & 63] + (i + 1 < bytes.length ? B64[(v >> 6) & 63] : "") + (i + 2 < bytes.length ? B64[v & 63] : "");
    }
    return s;
  }
  const hashes = new Map();
  function hash(text, bytes = 8) {
    const n = Math.max(1, Math.min(32, Math.floor(bytes) || 8));
    const id = `${n}\n${text}`;
    let out = hashes.get(id);
    if (out === undefined) {
      out = base64url(sha256(text).subarray(0, n));
      if (hashes.size >= 1000) hashes.delete(hashes.keys().next().value);
      hashes.set(id, out);
    }
    return out;
  }
  // A source key's hash (§4.3.2): 16 hex digits of the SHA-256 of its JSON, object keys sorted.
  const canonical = (v) => JSON.stringify(v, (_, x) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x)) ?? "null";
  const keyHash = (v) => [...sha256(canonical(v)).subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");

  // "30s", "10m", "1h", "1d" (or a number of ms) in ms.
  const UNITS = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
  function duration(d, fallback = null) {
    if (d == null) return fallback;
    if (typeof d === "number" && d >= 0) return d;
    const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?\s*$/.exec(String(d));
    if (!m) throw new Error(`"${d}" is not a duration (use e.g. 30s, 10m, 1h, 1d)`);
    return Math.round(Number(m[1]) * UNITS[m[2] || "ms"]);
  }

  // What `load` returns for less than full data (host.partial, host.reject; §4.3.1).
  const LOAD_RESULT = Symbol("glyx.loadResult");
  const loadResult = (quality, data, message) => Object.freeze({ [LOAD_RESULT]: true, data, quality, error: String(message ?? "") });

  // host.widget (docs/widget-data.md §4.1-4.6): the widget declares its source and states, the
  // SDK reads both from the host before the first draw (the start gate), asks the host which page
  // loads a key (claim) and when, and calls `render` with what changed since the last draw.
  let widget = null;
  // The name of `def.source` in the host's cache and its events; `def.sources` name their own.
  const MAIN = "main";
  const SOURCE_NAME = /^[A-Za-z0-9_.-]{1,32}$/;
  // What the host reads for a source that has no load (§4.3.4).
  const HOST_SOURCES = new Set(["system", "keys", "aiUsage", "clock"]);
  // Loads of a source's parts run at most this many at a time.
  const PARALLEL = 6;
  const queuedLoads = [];
  let runningLoads = 0;
  // Counts the source events a page heard, so a claim knows what came while it was asked.
  let heardSeq = 0;
  function limited(fn) {
    return new Promise((resolve, reject) => {
      const go = () => {
        runningLoads++;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            runningLoads--;
            queuedLoads.shift()?.();
          });
      };
      if (runningLoads < PARALLEL) go();
      else queuedLoads.push(go);
    });
  }
  // A refresh of an older plugin (onRefresh) only knows the four reasons it always had (§5.2.2).
  const OLD_REASON = { resume: "interval", retry: "interval", route: "manual" };
  const NO_STATUS = { loading: false, stale: false, error: null, at: null, from: "none", reason: null, next: null };

  function defineWidget(def) {
    if (widget) throw new Error("host.widget is called once per page");
    if (!def || typeof def.render !== "function") throw new Error("host.widget needs a render function");
    if (def.source && def.sources) throw new Error("host.widget: give `source` or `sources`, not both");
    const named = def.sources ? Object.entries(def.sources) : def.source ? [[MAIN, def.source]] : [];
    for (const [name, sd] of named) {
      if (!SOURCE_NAME.test(name)) throw new Error(`host.widget: "${name}" is not a source name (1–32 letters, digits, "-", "_" or ".")`);
      if (!sd || (typeof sd.load !== "function" && !HOST_SOURCES.has(sd.from))) throw new Error(`host.widget: source "${name}" needs a load, or from: "system", "keys", "aiUsage" or "clock"`);
    }
    // Each source: its parts by key, its period, and the claims of its parts not done yet. Only
    // the first follows the widget's own `refresh:` in glyx.yml (§4.3.3).
    const srcs = new Map(named.map(([name, sd], i) => [name, {
      def: sd, name, first: i === 0, hash: undefined, parts: new Map(), period: null, every: duration(sd.every), keep: sd.keep === "forever" ? "forever" : duration(sd.keep, 864e5), batches: new Set(),
      // A source the host provides (§4.3.4): no load; the host reads it and pushes what it read.
      from: typeof sd.load !== "function" ? sd.from : null, args: null,
    }]));
    const W = (widget = {
      def,
      // The start gate (§4.6): shut until the first draw. The heaviest refresh asked before, and
      // the handlers and events that came, wait for it.
      open: false,
      held: null,
      heldFresh: false,
      // "config" or "route" that came after the config was asked for, done again at the gate.
      asked: false,
      redo: null,
      early: [],
      failed: null,
      config: null,
      states: new Map(),
      handles: {},
      srcs,
      // The first source: render's `data` and `status`, the handle's.
      src: srcs.values().next().value || null,
      // `sources` were declared: render gets them by name, and `data.<name>` in `changed`.
      multi: !!def.sources,
      changed: new Set(),
      queued: false,
      frame: 0,
      rendering: false,
      first: true,
      heldSince: 0,
      now: new Date(),
      status: "",
      glance: "",
      icons: {},
      tick: null,
      tickTimer: 0,
      // When `tick` was last told (onTick, ms): the page's own timer and the host's clock never
      // tell a unit twice, nor one older than the last.
      tickedAt: 0,
      // Refresh buttons' refreshes not done yet (watchRefresh).
      watches: new Set(),
    });
    for (const name of Object.keys(def.state || {})) Object.defineProperty(W.handles, name, { enumerable: true, get: () => W.states.get(name)?.handle });
    Object.freeze(W.handles);
    sizeHandlers.push(() => change(W, "size"));
    themeHandlers.push(() => change(W, "theme"));
    start(W).catch((e) => fail(W, e));
    return Object.freeze({
      get state() {
        return W.handles;
      },
      get config() {
        return W.config;
      },
      get data() {
        return sourceState(W).data;
      },
      get status() {
        return sourceState(W).status;
      },
      refresh: async ({ fresh = true, source } = {}) => widgetRefresh(W, "manual", fresh, null, source),
      invalidate(reason = "view") {
        if (reason !== "view" || !W.srcs.size || !W.open) return change(W, reason);
        rekeyAll(W).then((fresh) => {
          change(W, "view");
          claimAll(W, fresh, "config");
        });
      },
    });
  }

  // The widget cannot start (its states could not be read or migrated): the card says why, and
  // nothing draws until the plugin is fixed (§5.3.3).
  function fail(W, e) {
    console.error(e);
    W.failed = e;
    host.setStatus("error", (e && e.message) || String(e));
  }

  async function start(W) {
    await whenContext;
    W.asked = true;
    W.config = await call("config", null);
    W.secrets = secretsOf(W);
    const specs = Object.keys(W.def.state || {}).map((name) => stateSpec(W, name));
    const [got] = await Promise.all([
      specs.length ? loadStates(specs.map((s) => s.args)) : [],
      rekeyAll(W),
      iconsOf(W),
    ]);
    await Promise.all(specs.map((s, i) => openWidgetState(W, s, got[i])));
    W.changed.clear();
    W.changed.add("init");
    flush(W, true);
    W.open = true;
    restartTick(W);
    const reason = W.held && W.held !== "config" && W.held !== "route" ? W.held : "init";
    const fresh = W.heldFresh;
    const redo = W.redo;
    W.held = W.redo = null;
    W.heldFresh = false;
    // New options or a new route came after the config was asked for: the keys are worked out
    // again first, so no part of the old ones loads.
    if (redo) reconfigure(W, redo, reason, fresh).catch((e) => fail(W, e));
    else claimAll(W, allParts(W), reason, fresh);
    for (const fn of W.early.splice(0)) fn();
  }

  async function iconsOf(W) {
    // All at once: each is a trip to the host, and the first draw waits for the last of them.
    const made = await Promise.all(Object.entries(W.def.icons || {}).map(([k, svg]) => host.label.svg(svg).catch(() => "").then((icon) => [k, icon])));
    for (const [k, icon] of made) W.icons[k] = icon;
  }

  // A declared state as this widget opens it: its key and its old keys from the config.
  function stateSpec(W, name) {
    const sd = W.def.state[name] || {};
    const key = typeof sd.key === "function" ? String(sd.key(W.config)) : undefined;
    const legacy = legacyFrom(sd.legacy, W.config);
    const migrate = sd.migrate && ((old, from, ctx) => sd.migrate(old, from, Object.assign({}, ctx, { config: W.config })));
    return { name, key, args: key == null ? { name } : { name, key }, opts: { key, default: sd.default, legacy, migrate, atOf: sd.atOf, merge: sd.merge } };
  }

  async function openWidgetState(W, spec, got) {
    const handle = await openState(spec.name, spec.opts, got);
    const was = W.states.get(spec.name);
    W.states.set(spec.name, { handle, key: spec.key, prev: copy(handle.value) });
    was?.handle.close();
    handle.onChange((value, info) => {
      const s = W.states.get(spec.name);
      if (s?.handle !== handle) return;
      const prev = s.prev;
      s.prev = copy(value);
      change(W, `state.${spec.name}`);
      if (typeof W.def.tick === "function") restartTick(W);
      effect(W, "onState", { name: spec.name, value, prev, by: info.by, config: W.config, state: W.handles });
    });
  }

  // onData, onState, onTick: never before the gate opens; one that throws is logged.
  function effect(W, name, args) {
    if (!W.open || typeof W.def[name] !== "function") return;
    try {
      Promise.resolve(W.def[name](args)).catch((e) => console.error(e));
    } catch (e) {
      console.error(e);
    }
  }

  // Every source's keys worked out again (rekey); the parts they added.
  async function rekeyAll(W) {
    return (await Promise.all([...W.srcs.values()].map((S) => rekey(W, S)))).flat();
  }
  const allParts = (W) => [...W.srcs.values()].flatMap((S) => [...S.parts.values()]);

  // Source S's key and parts from the config, route, variant and view (§3.5, §4.3.2). Parts
  // with a new key are read from the host's cache; parts no longer wanted are let go of, their
  // load stopped, so data of an old key is never drawn (§5.2.6). Returns the new parts.
  async function rekey(W, S) {
    const sd = S.def;
    const view = typeof W.def.view === "function" ? W.def.view() : undefined;
    const each = typeof sd.each === "function";
    // A source the host provides is keyed by what the host reads: its `from` and `args`.
    if (S.from) S.args = hostArgs(W, S);
    const value = S.from ? (S.args === false /* no source now */ ? null : [S.from, S.args]) : sd.key ? sd.key(W.config, { route: context.route, variant: context.variant, view }) : each ? "" : W.config;
    const hashed = value === null || value === undefined ? null : keyHash(value);
    const specs = hashed === null ? [] : each ? (sd.each(W.config) || []).filter((p) => p && p.key != null) : [{ key: null }];
    const parts = new Map();
    const added = [];
    for (const spec of specs) {
      const id = `${hashed}\n${spec.key ?? ""}`;
      if (parts.has(id)) continue;
      let p = S.parts.get(id);
      if (!p) {
        p = { S, hash: hashed, key: spec.key == null ? null : String(spec.key), args: S.args, data: null, at: null, error: null, confirmed: false, loading: true, running: false, waiting: null, abort: null, gone: false, reason: null, next: null };
        added.push(p);
      }
      p.spec = spec;
      p.view = view;
      parts.set(id, p);
    }
    for (const [id, p] of S.parts) if (!parts.has(id)) dropPart(W, p);
    S.parts = parts;
    S.hash = hashed;
    await Promise.all(added.map((p) => peekPart(W, p)));
    return added.filter((p) => !p.gone);
  }

  function partArgs(W, p) {
    const S = p.S;
    // `shared` may follow the config (a data widget's request with a secret in it is its own).
    const shared = typeof S.def.shared === "function" ? S.def.shared(W.config) !== false : S.def.shared !== false;
    const args = { source: S.name, key: p.hash, every: S.every, keep: S.keep, shared };
    if (S.from) Object.assign(args, { from: S.from, args: p.args });
    if (p.key != null) args.part = p.key;
    // Not the first source: the widget's own refresh in glyx.yml is not its period (§4.3.3).
    if (!S.first) args.first = false;
    return args;
  }

  function dropPart(W, p) {
    p.gone = true;
    p.abort?.abort(new Error("The source's key changed"));
    for (const b of p.S.batches) settle(W, p, b);
    call("source.leave", partArgs(W, p)).catch(() => {});
  }

  // Data the cache has that the source says is no good now (a forecast that ended) is not shown.
  function usable(W, S, data, at) {
    if (data == null) return false;
    try {
      return !S.def.valid || S.def.valid(data, { at, now: new Date(), config: W.config }) !== false;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  // What `changed` says of new data of source S: "data", "data.<name>" when the widget declared
  // `sources`, and "data.<part>" for a part of a source with `each` (§4.2).
  const dataChanged = (W, S, p = null) => ["data", ...(W.multi ? [`data.${S.name}`] : []), ...(p?.key != null ? [`data.${p.key}`] : [])];

  async function peekPart(W, p) {
    const r = await call("source.peek", partArgs(W, p)).catch(() => null);
    if (!r || p.gone) return;
    if (r.every != null) p.S.period = r.every;
    p.next = r.next ?? null;
    if (usable(W, p.S, r.data, r.at)) {
      p.data = r.data;
      p.at = r.at;
    }
    p.error = r.error ?? null;
  }

  // A claim of some parts at once: its parts are done when each was put, failed or skipped, or
  // what it waited for came. `got`: one of them brought data.
  // One claim per source: the parts of each are complete together.
  function claimAll(W, parts, reason, fresh = false) {
    parts = parts.filter((p) => !p.running && !p.gone);
    for (const S of new Set(parts.map((p) => p.S))) {
      const mine = parts.filter((p) => p.S === S);
      const batch = { S, parts: new Set(mine), got: false, runner: false };
      S.batches.add(batch);
      for (const p of mine) claimPart(W, p, reason, fresh, batch);
    }
  }

  // Part `p` of claim `batch` is done. When it was the last, the claim is complete; when its last
  // part brought no data but another did, onData still hears once that it is (§4.5).
  function settle(W, p, batch, withData = false) {
    if (!batch || !batch.parts.delete(p) || batch.parts.size) return false;
    batch.S.batches.delete(batch);
    if (!withData && batch.got) effect(W, "onData", dataArgs(W, batch.S, null, sourceState(W, batch.S).data, batch.runner, true));
    return true;
  }

  // The page's mode for effects and glance: "headless" for a widget run off its page (§5.1.4).
  const modeOf = () => (context.mode === "panel" || context.mode === "headless" ? context.mode : "card");
  // The one page of the widget that does what must be done once per tick or alarm (§4.5): its
  // card, else its hidden frame, else its panel. The shell says which (`context.runner`); a
  // shell that does not, every page but a panel.
  const isRunner = () => (typeof context.runner === "boolean" ? context.runner : context.mode !== "panel");

  function dataArgs(W, S, p, prev, runner, complete) {
    const args = { data: sourceState(W, S).data, prev, config: W.config, state: W.handles, source: S.name, mode: modeOf(), complete, runner };
    if (p?.key != null) args.part = p.key;
    return args;
  }

  // New data of part `p` arrived: from this page's load (`runner`), or another page's.
  function arrived(W, p, prev, runner, batch) {
    const S = p.S;
    let complete;
    if (batch) {
      batch.got = true;
      batch.runner ||= runner;
      complete = settle(W, p, batch, true);
    } else {
      complete = ![...S.batches].some((b) => b.parts.size);
    }
    change(W, ...dataChanged(W, S, p), "status");
    effect(W, "onData", dataArgs(W, S, p, prev, runner, complete));
  }

  async function claimPart(W, p, reason, fresh, batch) {
    if (p.waiting) {
      settle(W, p, p.waiting.batch);
      p.waiting = null;
    }
    p.running = true;
    p.reason = reason;
    const since = heardSeq;
    let r;
    try {
      r = await call("source.claim", Object.assign(partArgs(W, p), { reason, fresh }));
    } catch (e) {
      r = { decision: "skip", error: { code: e.code, message: e.message, at: Date.now() } };
    }
    if (p.gone) return;
    if (r.every != null) p.S.period = r.every;
    p.next = r.next ?? p.next;
    if (r.decision === "run") return limited(() => runLoad(W, p, r.lease, reason, fresh, batch));
    // The host read a source it provides for this page: what it read comes in the answer.
    if (r.decision === "host") return void hostRead(W, p, r, batch);
    p.running = false;
    const heard = p.heard && p.heard.seq > since ? p.heard.kind : null;
    if (r.decision === "wait" && heard === "claimable") {
      // The other page let the key go before this answer came (events and answers come by
      // different ways): claimed again.
      return claimPart(W, p, reason, false, batch);
    }
    if (r.decision === "wait" && heard) {
      // What it would wait for came first: its data or failure was taken already.
      p.loading = false;
      if (heard === "put" && batch) batch.got = true;
      settle(W, p, batch);
    } else if (r.decision === "wait") {
      // Another page loads it: its data (or failure) comes as an event, or the key is let go.
      p.waiting = { reason, batch };
      p.loading = true;
    } else {
      // Fresh in the host's cache, or the network is down (OFFLINE).
      p.loading = false;
      if (r.error) p.error = r.error;
      else {
        p.confirmed = p.data != null;
        if (p.error && p.error.code !== "PARTIAL") p.error = null;
      }
      settle(W, p, batch);
    }
    change(W, "status");
  }

  async function runLoad(W, p, lease, reason, fresh, batch) {
    if (p.gone) return;
    const S = p.S;
    const ac = new AbortController();
    p.abort = ac;
    p.loading = true;
    change(W, "status");
    const timer = setTimeout(() => ac.abort(Object.assign(new Error(`The load took over ${REFRESH_LIMIT / 1000} s; Glyx stopped waiting for it`), { code: "TIMEOUT" })), REFRESH_LIMIT);
    const stopped = new Promise((_, reject) => ac.signal.addEventListener("abort", () => reject(ac.signal.reason), { once: true }));
    // host.fetch with this load's `fresh`; after the load was stopped it throws ABORTED (a request
    // already sent cannot be stopped, but what it brings is dropped).
    const fetch = (url, init = {}) => {
      if (ac.signal.aborted) return Promise.reject(Object.assign(new Error("The load was stopped"), { code: "ABORTED" }));
      return call("fetch", Object.assign({}, init, { url }, fresh ? { fresh: true } : null));
    };
    const ctx = {
      config: W.config,
      fetch,
      async fetchJson(url, init) {
        const r = await fetch(url, init);
        if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "HTTP_ERROR" });
        return JSON.parse(r.text);
      },
      prev: copy(p.data) ?? null,
      part: p.key == null ? undefined : p.spec,
      view: p.view,
      reason,
      fresh,
      signal: ac.signal,
    };
    let out;
    let error = null;
    try {
      out = await Promise.race([S.def.load(ctx), stopped]);
    } catch (e) {
      error = e || new Error("The load failed");
    }
    clearTimeout(timer);
    p.abort = null;
    // Its key changed meanwhile: the host was told (source.leave) and nothing of it is drawn.
    if (p.gone) return;
    const result = out && out[LOAD_RESULT] ? out : null;
    if (!error && result?.quality === "reject") error = Object.assign(new Error(result.error || "The new data was not used"), { code: "REJECTED" });
    const prev = sourceState(W, S).data;
    if (error) {
      const err = { code: typeof error.code === "string" ? error.code : "LOAD_FAILED", message: error.message || String(error) };
      if (error.retryAfter) err.retryAfter = Number(error.retryAfter);
      await call("source.fail", Object.assign(partArgs(W, p), { lease, error: err })).catch(() => null);
      if (p.gone) return;
      p.running = p.loading = false;
      p.error = { code: err.code, message: err.message, at: Date.now() };
      // Data older than `keep` is not shown with the error (§5.2.3).
      const keep = S.keep === "forever" ? Infinity : S.keep;
      const dropped = p.data != null && p.at != null && Date.now() - p.at > keep;
      if (dropped) p.data = p.at = null;
      change(W, "status", ...(dropped ? dataChanged(W, S, p) : []));
      settle(W, p, batch);
      return;
    }
    let data;
    let kept;
    try {
      data = copy(result ? result.data : out) ?? null;
      kept = S.def.trim ? copy(S.def.trim(copy(data))) ?? null : data;
    } catch (e) {
      console.error(e);
      data = kept = null;
    }
    const args = Object.assign(partArgs(W, p), { lease, data: kept, quality: result ? "partial" : "full" });
    if (result) args.error = result.error;
    const r = await call("source.put", args).catch((e) => ({ error: e }));
    if (p.gone) return;
    p.running = p.loading = false;
    // A newer load of another page was kept instead: its event brings it.
    if (r?.error?.code === "STALE_LEASE") {
      change(W, "status");
      settle(W, p, batch);
      return;
    }
    // Too large to keep (TOO_LARGE): shown on this page all the same.
    if (r?.error) call("log", { level: "warn", args: [`source "${S.name}": ${r.error.code} ${r.error.message}`] }).catch(() => {});
    // What was kept (after `trim`), as the other pages of the key get it.
    p.data = kept;
    p.at = r?.at ?? Date.now();
    p.error = result ? { code: "PARTIAL", message: result.error, at: p.at } : null;
    p.confirmed = true;
    arrived(W, p, prev, true, batch);
  }

  // What the host read of a source it provides, for this page (a claim's answer): taken like
  // what another page loaded, this page being its widget's runner when the host says so.
  function hostRead(W, p, r, batch) {
    p.running = p.loading = false;
    p.confirmed = true;
    const prev = sourceState(W, p.S).data;
    if (r.data != null && (p.at == null || r.at == null || r.at >= p.at)) {
      p.data = r.data;
      p.at = r.at;
    }
    p.error = r.error ?? null;
    if (p.data == null) {
      change(W, "status");
      return void settle(W, p, batch);
    }
    arrived(W, p, prev, r.runner === true, batch);
  }

  // The arguments of a source the host provides (§4.3.4), from the config and the time: `clock`
  // tells the host the tick the widget wants, so it ticks the page while the window is hidden.
  function hostArgs(W, S) {
    if (S.from === "clock") return { tick: tickUnit(W) };
    const a = S.def.args;
    return copy(typeof a === "function" ? a({ config: W.config, now: new Date() }) : a) ?? null;
  }
  // The arguments of a source the host provides follow the time (Typing counts from midnight):
  // when they changed, the source is keyed again, its old key let go.
  function hostRekey(W) {
    const moved = [...W.srcs.values()].filter((S) => S.from && S.hash != null && canonical(hostArgs(W, S)) !== canonical(S.args));
    if (!moved.length) return;
    Promise.all(moved.map((S) => rekey(W, S))).then((added) => claimAll(W, added.flat(), "config"));
  }

  // `glyx:source` from the host (through the shell): another page's data or failure for one of
  // this widget's keys, or a key whose load it waited for that it may claim now. A push of a
  // source the host provides names the runner of each widget.
  function sourceEvent(W, d) {
    if (!d) return;
    if (!W.open) return void W.early.push(() => sourceEvent(W, d));
    const S = W.srcs.get(d.source);
    if (!S || (d.owner && d.owner !== context.instance)) return;
    for (const p of S.parts.values()) {
      if (p.hash !== d.keyHash || p.key !== (d.part ?? null)) continue;
      // For a claim whose answer has not come yet (claimPart).
      if (d.claimable || d.frame !== context.frame) p.heard = { seq: ++heardSeq, kind: d.claimable ? "claimable" : d.kind };
      if (d.claimable) {
        if (p.waiting && !p.running) {
          const w = p.waiting;
          p.waiting = null;
          claimPart(W, p, w.reason, false, w.batch);
        }
        continue;
      }
      // This page's own put or failure: done already.
      if (d.frame && d.frame === context.frame) continue;
      const w = p.waiting;
      p.waiting = null;
      if (!p.running) p.loading = false;
      if (d.kind === "fail") {
        p.error = d.error ?? null;
        // The host dropped data past its keep.
        const dropped = d.at == null && p.data != null;
        if (d.at == null) p.data = p.at = null;
        change(W, "status", ...(dropped ? dataChanged(W, S, p) : []));
        settle(W, p, w?.batch);
        continue;
      }
      const take = (data, at) => {
        if (p.gone) return;
        const prev = sourceState(W, S).data;
        if (usable(W, S, data, at)) {
          p.data = data;
          p.at = at;
        }
        p.error = d.error ?? null;
        p.confirmed = true;
        arrived(W, p, prev, !!d.from && d.runners?.[context.instance] === context.frame, w?.batch);
        if (S.from) hostRekey(W);
      };
      if ("data" in d) take(d.data, d.at);
      else call("source.peek", partArgs(W, p)).then((r) => r && take(r.data, r.at), () => settle(W, p, w?.batch));
    }
  }

  // A refresh from the shell: held until the gate opens; "config" and "route" work out the keys
  // again at once (never waiting for a load that runs), the others claim the parts.
  // `only`: the name of the one source to load (WidgetHandle.refresh({ source })).
  function widgetRefresh(W, reason, fresh, msg, only) {
    if (!W.open) {
      if (!W.held || (WEIGHT[reason] ?? 0) >= (WEIGHT[W.held] ?? 0)) W.held = reason;
      W.heldFresh ||= fresh;
      if (W.asked && (reason === "config" || (reason === "route" && !W.redo))) W.redo = reason;
      return;
    }
    if (reason === "config" || reason === "route") return void reconfigure(W, reason).catch((e) => fail(W, e));
    // A tick of the host's clock names a source, a key and its parts (svc/source.rs).
    const tick = msg && msg.source;
    const name = tick ? tick.source : only;
    if (name != null && !W.srcs.has(name)) return;
    let parts = name != null ? [...W.srcs.get(name).parts.values()] : allParts(W);
    if (tick) parts = parts.filter((p) => p.hash === tick.keyHash && (tick.parts || [null]).some((k) => (k ?? null) === p.key));
    claimAll(W, parts, reason, fresh);
  }

  // New options or a new route: the states and parts of new keys open, and load (`reason`).
  // `rest`: the parts that stay load too, for that reason (the first claim, held at the gate).
  // What the host says of the widget's secrets (a fingerprint, "" for none; null from a host that
  // cannot say), asked without waiting: only a change of it matters.
  const secretsOf = (W) => (W.srcs.size ? call("config.secrets", null).catch(() => null) : Promise.resolve(null));

  async function reconfigure(W, reason, rest = null, fresh = false) {
    // The page sees a secret only as its stand-in, the same for every value, so no key follows a
    // new token: when the host says one changed, every part loads again (§12.5).
    const secrets = reason === "config" && W.secrets ? [W.secrets, (W.secrets = secretsOf(W))] : null;
    if (reason === "config") W.config = await call("config", null);
    // A state whose key follows the config (To-do's list) opens its new key.
    const reopen = [...W.states].map(([name, s]) => [stateSpec(W, name), s]).filter(([spec, s]) => spec.key !== s.key);
    const states = Promise.all(
      reopen.map(async ([spec]) => {
        const [got] = await loadStates([spec.args]);
        await openWidgetState(W, spec, got);
        change(W, `state.${spec.name}`);
      }),
    );
    const added = await rekeyAll(W);
    // The widget's refresh is among its options, and a source the host provides is read on it
    // with no page asking: its parts that stay are peeked again, so the host hears the new period
    // (svc/provided.rs watch). A clock has none.
    if (reason === "config") await Promise.all(allParts(W).filter((p) => p.S.from && p.S.from !== "clock" && !added.includes(p)).map((p) => peekPart(W, p)));
    await states;
    restartTick(W);
    change(W, reason);
    claimAll(W, added, reason);
    if (rest) claimAll(W, allParts(W), rest, fresh);
    if (secrets) {
      Promise.all(secrets).then(([was, now]) => {
        if (was != null && now != null && was !== now) claimAll(W, allParts(W), "config", true);
      });
    }
  }

  // A refresh button's refresh of a host.widget page (docs/widget-architecture.md §13.26): the
  // shell hears how it went once every part it claimed is done, put, failed or skipped: "error"
  // when the card's status has an error then, "new" when the data of a part differs from before,
  // else "same". A snapshot's own time (aiUsage's generatedAt) is not news.
  const WATCH_LIMIT = 30000;
  const dataSig = (W) => canonical(allParts(W).filter((p) => !p.gone).map((p) => {
    const d = p.data;
    return [p.S.name, p.hash, p.key, d && typeof d === "object" && !Array.isArray(d) && "generatedAt" in d ? Object.assign({}, d, { generatedAt: 0 }) : d ?? null];
  }));
  function watchRefresh(W, run) {
    const watch = (before) => {
      const w = { parts: allParts(W).filter((p) => !p.gone), before, timer: 0 };
      w.timer = setTimeout(() => W.watches.delete(w), WATCH_LIMIT);
      W.watches.add(w);
      checkWatches(W);
    };
    // Before the gate the refresh is held (widgetRefresh) and its parts claimed at the gate.
    if (!W.open) {
      run();
      return void W.early.push(() => watch(dataSig(W)));
    }
    const before = dataSig(W);
    run();
    watch(before);
  }
  function checkWatches(W) {
    if (!W.watches.size) return;
    for (const watch of [...W.watches]) {
      if (watch.parts.some((p) => !p.gone && (p.running || p.waiting))) continue;
      W.watches.delete(watch);
      clearTimeout(watch.timer);
      const status = W.multi ? cardState(W).status : sourceState(W).status;
      const error = status.error && status.error.code !== "PARTIAL" ? status.error : null;
      if (error) post({ type: "refreshed", result: "error", message: String(error.message || error.code || "Error") });
      else post({ type: "refreshed", result: dataSig(W) === watch.before ? "same" : "new" });
    }
  }

  function change(W, ...what) {
    checkWatches(W);
    for (const c of what) W.changed.add(c);
    if (W.queued) return;
    W.queued = true;
    Promise.resolve().then(() => {
      W.queued = false;
      flush(W);
    });
  }

  // After the changes of one task (§4.6): the glance and the card's status every time, then the
  // render on the next frame, only while the page shows and nothing holds it. The first draw is
  // at once, so the gate opens right after it.
  function flush(W, first = false) {
    if (W.failed || (!W.open && !first)) return;
    const { data, status } = sourceState(W);
    sendGlance(W, data, status);
    if (W.multi) {
      const card = cardState(W);
      sendStatus(W, card.data, card.status);
    } else sendStatus(W, data, status);
    if (!W.changed.size || !shown()) return;
    if (first) return draw(W);
    if (W.frame) return;
    const next = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f) => setTimeout(f, 16);
    W.frame = next(() => {
      W.frame = 0;
      draw(W);
    });
  }

  function draw(W) {
    if (W.rendering || W.failed || !W.changed.size || !shown()) return;
    // Held (a row being edited): drawn when it lets go, after 30 s at the latest.
    if (W.def.hold?.()) {
      W.heldSince ||= Date.now();
      const left = 30000 - (Date.now() - W.heldSince);
      if (left > 0) {
        clearTimeout(W.holdTimer);
        W.holdTimer = setTimeout(() => change(W), left);
        return;
      }
    }
    W.heldSince = 0;
    W.rendering = true;
    const changed = [...W.changed];
    W.changed.clear();
    W.now = new Date();
    const { data, status } = sourceState(W);
    // The last draw threw: its error goes, unless this one throws too.
    if (W.threw) {
      W.threw = false;
      W.status = "";
      const card = W.multi ? cardState(W) : { data, status };
      sendStatus(W, card.data, card.status);
    }
    const sources = W.multi ? Object.fromEntries([...W.srcs].map(([name, S]) => [name, sourceState(W, S)])) : {};
    const began = Date.now();
    try {
      W.def.render({
        data, status, sources, config: W.config, variant: context.variant, mode: context.mode === "panel" ? "panel" : "card", route: context.route,
        size: host.size, state: W.handles, now: W.now, locale: host.locale, timeZone: host.timeZone, first: W.first, changed,
      });
    } catch (e) {
      console.error(e);
      W.threw = true;
      host.setStatus("error", `render: ${(e && e.message) || e}`);
    } finally {
      W.first = false;
      W.rendering = false;
      spoke = true;
    }
    slowRender(W, Date.now() - began, changed);
    // What changed while it drew is drawn on the next frame, never inside this one.
    if (W.changed.size) change(W);
  }
  // A render over SLOW_MS (§10.1) is said in the console and to the shell (the Widget lab shows
  // it on the card), at most once a minute; nothing stops it.
  const SLOW_MS = 50;
  function slowRender(W, ms, changed) {
    if (ms <= SLOW_MS || Date.now() - (W.slowSaid || 0) < 60000) return;
    W.slowSaid = Date.now();
    console.warn(`render took ${Math.round(ms)} ms (over ${SLOW_MS} ms) for ${changed.join(", ")}`);
    post({ type: "slow", ms: Math.round(ms), changed });
  }
  for (const type of ["focusout", "pointerup", "keyup"]) document.addEventListener(type, () => widget?.heldSince && setTimeout(() => change(widget)));

  // Not from a panel: the card's glance is the widget's, and a panel's (often of nothing) would
  // take its place in the tray and pills.
  function sendGlance(W, data, status) {
    if (typeof W.def.glance !== "function" || context.mode === "panel") return;
    let g;
    try {
      g = W.def.glance({ data, status, config: W.config, state: W.handles, now: W.now, variant: context.variant, mode: modeOf(), icons: W.icons });
    } catch (e) {
      console.error(e);
      return;
    }
    const json = JSON.stringify(g ?? null);
    if (json === W.glance) return;
    // Nothing to say yet (its data still on the way): a label this page never set is left as it is.
    const first = W.glance === "";
    W.glance = json;
    if (first && !g) return;
    if (!g) host.glance(null);
    else for (const one of [].concat(g)) host.glance(one);
  }

  // The card's dot and error line from the source's status (§4.2): the host writes "showing the
  // data of" from `at`, and a pale dot for data that is not new. Sent when the source's status
  // changes, so one the plugin set itself (host.setStatus, a render that threw) stays till then.
  function sendStatus(W, data, s) {
    const bad = !!s.error && s.error.code !== "PARTIAL";
    // A write the host did not keep (wrote): its line and code, while the source has nothing worse
    // to say.
    const kept = !bad && !s.loading ? refusal : null;
    // A fault the data itself tells (SourceDef.fault) is of now, not of older data shown.
    const at = data != null && s.error?.code !== "FAULT" && !kept ? s.at : null;
    const msg = { status: s.loading ? "loading" : bad || kept ? "error" : "ok", message: bad ? s.error.message || s.error.code : kept?.message, at, stale: data != null && !!s.stale };
    if (kept) msg.code = kept.code;
    const json = JSON.stringify(msg);
    if (json === W.status) return;
    W.status = json;
    spoke ||= msg.status !== "loading";
    post(Object.assign({ type: "status" }, msg));
  }

  const TICK_MS = { second: 1e3, minute: 6e4 };
  function untilTick(unit, now = Date.now()) {
    if (TICK_MS[unit]) return TICK_MS[unit] - (now % TICK_MS[unit]) + 5;
    const d = new Date(now);
    if (unit === "hour") d.setMinutes(60, 0, 0);
    else d.setHours(24, 0, 0, 0);
    return d - now + 5;
  }
  // `def.tick` now: a function of the config, variant and states (Timer ticks by the second
  // only while it runs).
  function tickUnit(W) {
    let unit = W.def.tick;
    if (typeof unit === "function") {
      try {
        unit = unit({ config: W.config, variant: context.variant, state: W.handles });
      } catch (e) {
        console.error(e);
        unit = null;
      }
    }
    return ["second", "minute", "hour", "day"].includes(unit) ? unit : null;
  }
  // Which unit `t` is in: a second, a minute, or the local hour or day.
  function unitOf(unit, t) {
    if (TICK_MS[unit]) return Math.floor(t / TICK_MS[unit]);
    const d = new Date(t);
    return unit === "hour" ? `${d.toDateString()} ${d.getHours()}` : d.toDateString();
  }
  // `def.tick`: `now` moves on at the start of each unit, and onTick runs (§4.6), from the page's
  // own timer or the host's clock (`glyx:clock` while the window is hidden, where the page's timers
  // run late), whichever comes first. Worked out again when what it depends on changes; a
  // `clock` source then tells the host the new unit. While nobody sees a card or panel, a tick by
  // the second comes once a minute (the host's clock still ticks a widget in the tray by the
  // second); `again`: seen or not changed, the timer is set anew.
  function restartTick(W, again = false) {
    const unit = tickUnit(W);
    if (unit === W.tick && (W.tickTimer || !unit) && !again) return;
    clearTimeout(W.tickTimer);
    W.tickTimer = 0;
    if (unit !== W.tick) {
      W.tick = unit;
      W.tickedAt = Date.now();
      if (W.open) hostRekey(W);
    }
    if (!unit) return;
    if (again && shown()) fireTick(W);
    W.tickTimer = setTimeout(() => {
      W.tickTimer = 0;
      fireTick(W);
      restartTick(W);
    }, untilTick(unit === "second" && !shown() && context.mode !== "headless" ? "minute" : unit));
  }
  function fireTick(W, at = Date.now()) {
    const unit = W.tick;
    if (!unit || !W.open || (at <= W.tickedAt && at > W.tickedAt - 6e4) || unitOf(unit, at) === unitOf(unit, W.tickedAt)) return;
    W.tickedAt = at;
    W.now = new Date(at);
    change(W, "now");
    effect(W, "onTick", { now: W.now, unit, data: sourceState(W).data, config: W.config, state: W.handles, variant: context.variant, runner: isRunner() });
    hostRekey(W);
  }

  // The source's data and status (§4.2): with `each`, the data of the parts that have some, by
  // part key, and their statuses put together.
  function partStatus(W, p) {
    const S = p.S;
    const staleAfter = S.def.staleAfter != null ? duration(S.def.staleAfter) : S.period || 0;
    const bad = !!p.error && p.error.code !== "PARTIAL";
    const has = p.data != null;
    return {
      loading: !!p.loading,
      stale: has && (bad || (!p.confirmed && staleAfter > 0 && p.at != null && Date.now() - p.at > staleAfter)),
      error: p.error || null,
      at: has ? p.at : null,
      from: !has ? "none" : p.confirmed ? "load" : "cache",
      reason: p.reason,
      next: p.next ?? null,
    };
  }
  // `revive` (§4.3): data as of now, worked out again each minute (AI usage: a window past its
  // reset is back to 0 between two readings, and in data from the cache).
  function revived(W, S, p) {
    if (p.data == null || typeof S.def.revive !== "function") return p.data ?? null;
    const minute = Math.floor(Date.now() / 6e4);
    if (p.revived?.of !== p.data || p.revived.minute !== minute) {
      let out;
      try {
        out = S.def.revive(copy(p.data), { at: p.at, now: new Date(), config: W.config }) ?? p.data;
      } catch (e) {
        console.error(e);
        out = p.data;
      }
      p.revived = { of: p.data, minute, out };
    }
    return p.revived.out;
  }
  // `fault` of a source: what its data says went wrong where it comes from (AI usage: the quota
  // API failed), the card's error line while the data is still drawn.
  function faultOf(W, S, data) {
    if (typeof S.def.fault !== "function") return null;
    try {
      return S.def.fault(data, { config: W.config }) || null;
    } catch (e) {
      console.error(e);
      return null;
    }
  }
  function sourceState(W, S = W.src) {
    if (!S || S.hash == null) return { data: null, status: Object.assign({}, NO_STATUS) };
    const parts = [...S.parts.values()];
    if (typeof S.def.each !== "function") {
      const p = parts[0];
      const data = p ? revived(W, S, p) : null;
      const status = p ? partStatus(W, p) : Object.assign({}, NO_STATUS);
      const fault = data != null && !status.error && faultOf(W, S, data);
      if (fault) status.error = { code: "FAULT", message: fault, at: p.at };
      return { data, status };
    }
    const data = {};
    const byPart = {};
    for (const p of parts) {
      byPart[p.key] = partStatus(W, p);
      if (p.data != null) data[p.key] = revived(W, S, p);
    }
    const all = Object.values(byPart);
    const shown = all.filter((s) => s.at != null);
    const failed = parts.filter((p) => p.error && p.error.code !== "PARTIAL").map((p) => p.error);
    let error = null;
    // Every part failed (offline, say), with older data or not: the error itself, so the card
    // says from when the data it shows is (§5.2.3); some of them: PARTIAL.
    if (failed.length && (!shown.length || failed.length === parts.length)) error = failed.reduce((a, b) => ((b.at || 0) > (a.at || 0) ? b : a));
    else if (failed.length) error = { code: "PARTIAL", message: `${failed.length}/${parts.length} parts failed`, at: Math.max(...failed.map((e) => e.at || 0)) };
    const next = all.map((s) => s.next).filter((n) => n != null);
    return {
      data: shown.length ? data : null,
      status: {
        loading: all.some((s) => s.loading),
        stale: shown.some((s) => s.stale),
        error,
        at: shown.length ? Math.min(...shown.map((s) => s.at)) : null,
        from: !shown.length ? "none" : shown.every((s) => s.from === "load") ? "load" : "cache",
        reason: (parts.find((p) => p.loading) || parts[0])?.reason ?? null,
        next: next.length ? Math.min(...next) : null,
        parts: byPart,
      },
    };
  }
  // With `sources`, the card's dot and error line follow the sources in use (a key that is not
  // null): loading while one loads, an error of one with nothing to show, stale when one is.
  function cardState(W) {
    const used = [...W.srcs.values()].filter((S) => S.hash != null).map((S) => sourceState(W, S));
    if (!used.length) return { data: null, status: Object.assign({}, NO_STATUS) };
    const shown = used.filter((u) => u.data != null);
    const bad = used.find((u) => u.data == null && u.status.error && u.status.error.code !== "PARTIAL") || shown.find((u) => u.status.error && u.status.error.code !== "PARTIAL");
    const status = Object.assign({}, NO_STATUS, {
      loading: used.some((u) => u.status.loading),
      stale: shown.some((u) => u.status.stale),
      error: bad ? bad.status.error : null,
      at: shown.length ? Math.min(...shown.map((u) => u.status.at ?? Infinity)) : null,
    });
    return { data: shown.length ? true : null, status };
  }

  // Handlers of items, actions and the panel's result wait for the gate (§4.6).
  const gated = (fn) => (widget && !widget.open ? widget.early.push(fn) : fn());

  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.glyx !== 1) return;
    if (typeof m.id === "number" && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.ok ? p.resolve(m.result) : p.reject(toError(m.error));
    } else if (m.event === "context") {
      applyContext(m.data);
    } else if (m.event === "theme") {
      applyTheme(m.data);
    } else if (m.event === "refresh") {
      const reason = String(m.data);
      if (!widget) return void runRefresh(OLD_REASON[reason] || reason, m.fresh === true, reason === "manual");
      if (reason === "manual" && !m.source) watchRefresh(widget, () => widgetRefresh(widget, reason, m.fresh === true, m));
      else widgetRefresh(widget, reason, m.fresh === true, m);
      // A host.widget page may still hear refreshes the old way, after its gate.
      for (const cb of refreshHandlers) gated(() => Promise.resolve().then(() => cb(OLD_REASON[reason] || reason)).catch((e) => console.error(e)));
    } else if (m.event === "glance") {
      for (const g of glances.values()) labelOf(g); // the tray or a pill shows it, or another channel, since (src/main.js syncHeadless)
    } else if (m.event === "source") {
      if (widget) sourceEvent(widget, m.data);
    } else if (m.event === "tick") {
      // The host's clock while the window is hidden (glyx:clock): host.widget's tick, and the
      // handlers of host.onTick of that unit (a minute tells the minute's).
      const at = Number(m.data?.at) || Date.now();
      if (widget) fireTick(widget, at);
      const t = ticks[m.data?.unit === "second" ? "second" : "minute"];
      if (t.handlers.length) fire(t, at);
    } else if (m.event === "alarm") {
      // An alarm of this widget went off (host.alarm), maybe while its page did not run.
      const a = { name: String(m.data?.name ?? ""), at: Number(m.data?.at) || Date.now() };
      gated(() => {
        for (const cb of alarmHandlers) cb(a);
        if (widget) effect(widget, "onAlarm", { ...a, now: new Date(), data: sourceState(widget).data, config: widget.config, state: widget.handles, variant: context.variant, runner: isRunner() });
      });
    } else if (m.event === "itemAction") {
      gated(() => {
        for (const cb of itemHandlers.get(m.data?.id) || []) cb(m.data?.item);
      });
    } else if (m.event === "panelResult") {
      gated(() => {
        for (const cb of panelHandlers) cb(m.data);
      });
    } else if (m.event === "probe") {
      // The host asks whether the pointer at (x, y) is over the pet (pet.js): then this page has it, else what is under the pet.
      hitOn = overPet(...(petAt = [Number(m.data?.x), Number(m.data?.y)]));
      post({ type: "hit", hit: hitOn, seq: m.data?.seq });
      for (const cb of cursorHandlers) cb({ x: Number(m.data?.x), y: Number(m.data?.y) });
    } else if (m.event === "cursor") {
      for (const cb of cursorHandlers) cb({ x: Number(m.data?.x), y: Number(m.data?.y) });
    } else if (m.event === "command") {
      // A package command (run-command.js); with `seq` it says how it went: not ok with no handler, or one returning false, { ok: false } or throwing.
      gated(() => {
        const hs = commandHandlers.get(String(m.data?.id)) || [], arg = { text: m.data?.text == null ? "" : String(m.data.text) }, obj = (r) => r && typeof r === "object";
        Promise.all(hs.map((cb) => Promise.resolve().then(() => cb(arg)).catch((e) => ({ ok: false, say: String(e?.message ?? e) })))).then((rs, bad = rs.filter((r) => r === false || r?.ok === false), d = Object.assign({}, ...rs.filter(obj), ...bad.filter(obj))) =>
          m.data?.seq != null && post({ type: "commandDone", seq: String(m.data.seq), ok: hs.length > 0 && !bad.length, say: typeof d.say === "string" ? d.say.slice(0, 160) : "", open: d.open === true }));
      });
    } else if (m.event === "hostEvent") {
      for (const cb of eventHandlers) cb({ name: String(m.data?.name || ""), from: m.data?.from ?? null });
    } else if (m.event === "action") {
      gated(() => {
        for (const cb of actionHandlers.get(m.data?.id) || []) cb(m.data?.value);
      });
    } else if (m.event === "storage") {
      for (const cb of storageHandlers) cb(m.data?.key);
    } else if (m.event === "state") {
      stateChanged(m.data);
    } else if (m.event === "measure") {
      post({ type: "measured", seq: m.data?.seq, profile: measure((m.data?.widths || []).map(Number).filter((n) => n > 0)) });
    } else if (m.event === "video") {
      for (const cb of videoHandlers) cb(m.data);
    } else if (m.event === "packs") {
      for (const cb of packHandlers) cb();
    } else if (m.event === "ping") {
      // The shell's watchdog (src/watchdog.js): a page that answers is not stuck.
      post({ type: "pong", seq: m.data });
    }
  });

  /**
   * Whether (x, y) of a pet's page is something to touch: in one of its hit areas, or, without them, an element other than the page
   * itself, and on a canvas a pixel that is not clear. Everywhere else the pointer goes to what is under the pet (the dashboard, the desktop).
   * What covers the whole page is the stage, not the pet: only a canvas's pixels count there, and one that cannot be read as clear
   * (pictures taint it, the package's own too in the sandboxed frame): taken as the pet, it held the pointer over the whole screen.
   */
  function overPet(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (hitRects) return hitRects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    const el = document.elementFromPoint(x, y);
    if (!el || el === document.documentElement || el === document.body) return false;
    const r = el.getBoundingClientRect();
    const stage = r.left <= 1 && r.top <= 1 && r.right >= innerWidth - 1 && r.bottom >= innerHeight - 1;
    if (!(el instanceof HTMLCanvasElement)) return !stage;
    try {
      const px = Math.floor(((x - r.left) * el.width) / r.width);
      const py = Math.floor(((y - r.top) * el.height) / r.height);
      return el.getContext("2d").getImageData(px, py, 1, 1).data[3] > 16;
    } catch {
      return !stage;
    }
  }

  // While the pointer is over the pet, this page has it: once it leaves what is drawn (and
  // no press is going on), the host is told, and the pointer goes back to the dashboard.
  function watchPetPointer() {
    addEventListener("pointerdown", () => (pressing = true), true);
    const up = (e) => {
      pressing = false;
      if (!overPet(e.clientX, e.clientY)) post({ type: "hit", hit: (hitOn = false) });
    };
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    // The page only gets the pointer once the host handed it over (a probe's answer, or its own
    // test of host.pet.hit's areas, which sends no probe): any pointer here means it is on.
    addEventListener("pointerover", () => (hitOn = true), true);
    addEventListener("pointermove", (e) => {
      for (const cb of cursorHandlers) cb({ x: e.clientX, y: e.clientY });
      if (overPet(...(petAt = [e.clientX, e.clientY]))) hitOn = true;
      else if (!pressing && hitOn) post({ type: "hit", hit: (hitOn = false) });
    }, true);
    addEventListener("pointerleave", () => !pressing && hitOn && post({ type: "hit", hit: (hitOn = false) }));
    // A right-click the page does not take for itself opens the host's menu (its actions, Hide).
    addEventListener("contextmenu", (e) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      post({ type: "menu", x: e.clientX, y: e.clientY });
    });
  }
  whenContext.then(() => context.mode === "pet" && watchPetPointer()).catch(() => {});
  // A card's page has the pointer over it, so the host hears no move there: while a pet is drawn over
  // the card (context.pet), it is told where, at most once a frame and not while a button is down.
  let pointerAt = null;
  addEventListener("pointermove", (e) => {
    if (e.buttons || context.pet !== true || ["pet", "panel", "headless"].includes(context.mode)) return;
    const queued = pointerAt;
    pointerAt = [e.clientX, e.clientY];
    if (!queued) requestAnimationFrame(() => (post({ type: "pointer", x: pointerAt[0], y: pointerAt[1] }), (pointerAt = null)));
  }, true);

  // Esc in a focused card's page, which the shell cannot hear, leaves the focus as it does there.
  addEventListener("keydown", (e) => e.key === "Escape" && context.focused && !e.defaultPrevented && !e.target?.matches?.("input,textarea,select,[contenteditable]") && post({ type: "leaveFocus" }));

  // host.ui (docs/sdk-kit.md §2): what a screen needs so a keyboard and a screen reader can use it.
  /** Runs draw() (which may rebuild root) and gives the focus back to the element that had it, found again by id or data-key, else by its place. */
  function keepFocus(root, draw) {
    const a = document.activeElement;
    const inside = !!(a && a !== document.body && root && root.contains(a));
    let key = null;
    let path = null;
    let sel = null;
    if (inside) {
      if (a.id) key = `#${CSS.escape(a.id)}`;
      else if (a.dataset?.key != null) key = `[data-key="${CSS.escape(a.dataset.key)}"]`;
      else {
        path = [];
        for (let n = a; n && n !== root; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
      }
      try {
        if (typeof a.selectionStart === "number") sel = [a.selectionStart, a.selectionEnd];
      } catch {}
    }
    const back = () => {
      if (!inside) return;
      const now = document.activeElement;
      if (now && now !== document.body && root.contains(now)) return;
      const el = key ? root.querySelector(key) : path.reduce((n, i) => n?.children?.[i], root);
      if (!el || typeof el.focus !== "function") return;
      el.focus({ preventScroll: true });
      if (sel && typeof el.setSelectionRange === "function") {
        try {
          el.setSelectionRange(sel[0], sel[1]);
        } catch {}
      }
    };
    const out = draw();
    if (out && typeof out.then === "function") return out.then((v) => (back(), v));
    back();
    return out;
  }
  /** Tabs as the ARIA pattern: one tab in the Tab order, ←/→ (↑/↓ when vertical), Home and End move and choose. */
  function uiTabs(list, { onSelect = null, vertical = false } = {}) {
    const items = () => [...list.querySelectorAll('[role="tab"]')].filter((t) => !t.disabled && !t.hidden);
    const sync = () => {
      const all = items();
      const cur = all.find((t) => t.getAttribute("aria-selected") === "true") || all[0];
      for (const t of all) t.tabIndex = t === cur ? 0 : -1;
    };
    const onKey = (e) => {
      const all = items();
      const i = all.indexOf(e.target.closest?.('[role="tab"]'));
      if (i < 0) return;
      const step = { ArrowRight: vertical ? null : 1, ArrowLeft: vertical ? null : -1, ArrowDown: vertical ? 1 : null, ArrowUp: vertical ? -1 : null }[e.key];
      let j = null;
      if (typeof step === "number") j = (i + step + all.length) % all.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = all.length - 1;
      if (j == null) return;
      e.preventDefault();
      const t = all[j];
      t.focus();
      if (onSelect) onSelect(t, j);
      else t.click();
      // The click may have drawn the tabs again: the new ones get the roving tabindex.
      sync();
    };
    list.setAttribute("role", "tablist");
    if (vertical) list.setAttribute("aria-orientation", "vertical");
    list.addEventListener("keydown", onKey);
    sync();
    return { sync, off: () => list.removeEventListener("keydown", onKey) };
  }
  let liveBox = null;
  /** Says text to a screen reader (a polite live region; assertive for an error). */
  function announce(text, { assertive = false } = {}) {
    if (!liveBox || !liveBox.isConnected) {
      liveBox = document.createElement("div");
      liveBox.className = "g-sr";
      liveBox.id = "glyx-live";
      document.body.append(liveBox);
    }
    liveBox.setAttribute("role", assertive ? "alert" : "status");
    liveBox.setAttribute("aria-live", assertive ? "assertive" : "polite");
    liveBox.textContent = "";
    setTimeout(() => (liveBox.textContent = String(text ?? "")), 40);
  }

  const host = Object.freeze({
    apiVersion: 3,
    /** The apiVersion the plugin's manifest declares, as the shell says it; null before it does or when it does not know. */
    get pluginApiVersion() {
      return typeof context.apiVersion === "number" ? context.apiVersion : null;
    },
    /** Whether this host has a feature: "actions", "glance", "cache", "tick", "parts", ... */
    supports: (feature) => FEATURES.has(feature),
    /**
     * The actions declared in manifest.actions, drawn by the host in the title row and its ⋯ menu
     * (docs/widget-architecture.md §5). on(id, cb) hears a click (button, pager: "prev" / "next")
     * or a new value (toggle, choice, tabs); one bound to an option or the variant is saved by the
     * host, and the widget refreshes with "config" or reloads. update(id, { hidden, disabled,
     * badge, text, value }) changes how one shows.
     */
    actions: Object.freeze({
      on: (id, cb) => subKey(actionHandlers, id, cb),
      update: (id, patch) => post({ type: "action", id, patch }),
      /** Picks a value of a choice or toggle: the variant as the user would; an option only if it is "quick" (as config.patch). */
      choose: (id, value) => post({ type: "actionChoose", id, value }),
    }),
    /** Whether the window is this widget's alone (focus, full screen); also html[data-focused]. */
    get focused() {
      return !!context.focused;
    },
    /** The widget's display variant from manifest.variants, or null when the plugin has none. */
    get variant() {
      return context.variant;
    },
    /**
     * The widget's size on the dashboard grid: cells across (of 24) and rows down, and whether
     * the user fixed the height. A fixed widget's page is exactly the size of its rows, so a
     * list can show as many items as fit (window.innerHeight); otherwise the widget grows to
     * its content.
     */
    get size() {
      const c = sizeClass() || { w: null, h: null, tier: null, px: null };
      return { cols: context.cols, rows: context.rows, fixed: context.fixed, ...c };
    },
    config: Object.assign(() => call("config", null), {
      /**
       * Saves some of the widget's own options to glyx.yml, as Settings would: only options the
       * manifest marks "quick": true, and values its schema accepts. The widget then refreshes
       * with "config". A list option takes one item at a time: { links: { $append: item } }, or
       * { links: { $removeAt: 3, $expect: { url } } } (CONFLICT when item 3 is not that one now),
       * applied to the list as glyx.yml has it. Rejects with PERMISSION_DENIED, BAD_ARGS,
       * CONFLICT (the list moved: worth one more try), or NOT_SAVED (the user cancelled, or the
       * shell already showed why: not worth a retry).
       */
      patch: (patch) => call("config.patch", { patch }),
    }),
    /** "card" on the dashboard, "panel" in the widget's panel (docs/widget-architecture.md §6), "headless" off its page. */
    get mode() {
      return context.mode || "card";
    },
    /** In a panel, the route it was opened at: { name, params }; null on the dashboard. */
    get route() {
      return context.route;
    },
    /**
     * In a mini app's screen (docs/extension-kinds.md §3), where it is: "page" over the dashboard
     * or "window" in a window of its own; null in a card or a panel. A screen runs as a panel does
     * (host.mode "panel", a route), so a page that draws its panel draws its screen too.
     */
    get surface() {
      return context.surface === "page" || context.surface === "window" ? context.surface : null;
    },
    /**
     * From the card of a mini app (manifest.contributes.apps with a widget): opens its screen, on `surface` ("page" | "window") when the
     * app has it, else on its first. addCard({ config, title }), from a click or key: a card of this package on the page and in the size the user picks; resolves { added, id?, existing? }.
     */
    openApp: (surface = null) => post({ type: "openApp", surface: surface == null ? null : String(surface) }),
    addCard: ({ config = null, title = null } = {}) => call("card.add", { config, title: title == null ? null : String(title), gesture: navigator.userActivation?.isActive !== false }),
    /**
     * From a widget: says something happened, for a pet to react to (docs/extension-kinds.md
     * §4.4). Only the host's names go out ("timer.done", "todo.done", "habit.done", "celebrate"),
     * with nothing else: a pet never learns what the widget shows.
     */
    emit: (name) => post({ type: "emit", name: String(name) }),
    /**
     * The package's commands (contributes.commands): on(id, cb) runs cb({ text }) from the palette or another package, in a card or
     * hidden frame; cb (may be async) returns false or { ok: false, say } to fail, { say } to say what happened, { open: true } to open
     * this package's app. run(plugin, id, text) runs one `permissions.commands` names ("<plugin>/<id>"); resolves { name, title, sent? }.
     */
    commands: Object.freeze({
      on: (id, cb) => subKey(commandHandlers, String(id), cb),
      run: (plugin, id, text) => call("commands.run", { plugin: String(plugin), id: String(id), text: String(text ?? ""), gesture: navigator.userActivation?.isActive !== false }),
    }),
    /**
     * From a widget whose manifest declares `share`: what an assistant may read of it (at most 5 lines of 160 characters, text only), replacing what it
     * shared before; without a call, its glance. A mini app with `share.text`, from its own instance only: { texts: [{ title, text }] } too, the full
     * texts the user marked (at most 10 of 8000 characters, 24000 in all). The user turns each on in Settings › Pet.
     */
    share: (lines, o) => post({ type: "share", lines: (Array.isArray(lines) ? lines : [lines]).slice(0, 5).map((l) => String(typeof l === "object" && l ? l.text ?? "" : l ?? "").slice(0, 160)), texts: Array.isArray(o?.texts) ? o.texts.slice(0, 10).map((x) => ({ title: String(x?.title ?? "").slice(0, 120), text: String(x?.text ?? "").slice(0, 8000) })) : null }),
    /** A pet's (host.mode "pet"): its stage over the dashboard, what it hears, and its options. */
    pet: Object.freeze({
      /** The stage's size in px and its floor (the bottom), as { width, height, floor }. */
      get stage() {
        const [width, height] = context.px || [innerWidth, innerHeight];
        return { width, height, floor: height };
      },
      /**
       * Areas that take the pointer ([{ x, y, w, h }] in page px), or null for what is drawn (which
       * needs the "cursor" permission: the host then asks the page about each point).
       */
      hit: (rects) => {
        hitRects = Array.isArray(rects) ? rects.map((r) => ({ x: +r.x, y: +r.y, w: +r.w, h: +r.h })) : null;
        // A pet without "cursor" is never asked: the host tests these areas itself. Moved from under a pointer that rests (no move says so), they let it through.
        post({ type: "rects", rects: hitRects || [] });
        if (hitOn && !pressing && petAt && !overPet(...petAt)) post({ type: "hit", hit: (hitOn = false) });
      },
      /** Hears the pointer over the dashboard, { x, y } in page px (permission "cursor"). */
      onCursor: (cb) => sub(cursorHandlers, cb),
      /** Hears what widgets and the host send out: { name, from } (from: the widget's plugin, or null). */
      onEvent: (cb) => sub(eventHandlers, cb),
      /** Asks the host to save option `key` (the pet's own options, as config.patch does a widget's). */
      save: (patch) => call("config.patch", { patch }),
    }),
    /** An assistant's (mode "assistant"): what the widgets the user allowed share ([{ widget, name, page, lines, at, app?, texts? }]), and its own options. */
    assistant: Object.freeze({ shared: () => call("shared"), save: (patch) => call("config.patch", { patch }) }),
    /**
     * Opens the widget's panel at a route ("search", "detail", "all", or one of its own) over the
     * dashboard: the same page in a larger frame that may scroll, with host.mode "panel". From a
     * card someone sees, after a click or key in it; else nothing opens (main.js).
     */
    openPanel: (route, params = null) => post({ type: "openPanel", route: String(route), params, gesture: navigator.userActivation?.isActive !== false }),
    /** From a panel: closes it, handing `result` to the widget on the dashboard (onPanelResult). */
    closePanel: (result = null) => post({ type: "closePanel", result }),
    onPanelResult: (cb) => sub(panelHandlers, cb),
    /** The item actions of manifest.itemActions: on(id, cb) hears one chosen for an item (its data-item). */
    items: Object.freeze({ on: (id, cb) => subKey(itemHandlers, id, cb) }),
    /** A short message at the bottom of the dashboard; with { action: "Undo" } resolves true when it is clicked. */
    // One past the host's five a minute is let go (false), not thrown: a page saying "Saved" after
    // each of many quick writes would otherwise reject where nobody catches it.
    toast: (text, opts = {}) => call("toast", { text: String(text), action: opts.action ?? null }).catch((e) => (e?.code === "RATE_LIMITED" ? null : Promise.reject(e))),
    /** Asks in the host's own dialog; resolves true for yes. */
    confirm: (text, opts = {}) => call("confirm", { text: String(text), ok: opts.ok ?? "OK" }),
    /** Puts text on the clipboard. Needs the `clipboard` permission. */
    clipboard: Object.freeze({ write: (text) => call("clipboard.write", { text: String(text) }) }),
    /** Hears a link or text dropped on an element marked data-drop. */
    onDrop: (cb) => sub(dropHandlers, cb),
    /**
     * A video player the host draws over the card, where `screen(el)` says (the `video`
     * permission). The page cannot run one in its sandbox; it drives the host's with these.
     */
    video: Object.freeze({
      load: (opts) => call("video.load", { provider: "youtube", kind: opts?.kind === "playlist" ? "playlist" : "video", id: String(opts?.id ?? ""), start: Number(opts?.start) || 0, muted: opts?.muted === true, volume: opts?.volume ?? null }),
      screen: (el, opts) => videoScreen(el, opts),
      play: () => call("video.command", { name: "play" }),
      pause: () => call("video.command", { name: "pause" }),
      mute: () => call("video.command", { name: "mute" }),
      unmute: () => call("video.command", { name: "unmute" }),
      volume: (value) => call("video.command", { name: "volume", value }),
      seek: (value) => call("video.command", { name: "seek", value }),
      next: () => call("video.command", { name: "next" }),
      previous: () => call("video.command", { name: "previous" }),
      osd: (text, ms) => call("video.osd", { text: String(text ?? ""), ms }),
      hide: () => call("video.hide", null),
      onState: (cb) => sub(videoHandlers, cb),
    }),
    /**
     * The plugin's packs (docs/packs.md): data it does not ship, downloaded when an option marked
     * `"packs": true` names a value a pack provides. `list()` says what is here and what is
     * offered (with its state: installed, update, missing, downloading, failed); `read` gives a
     * JSON file of a pack; `url` a picture or font of one, for <img> or @font-face; `onChange`
     * hears a download start, end or fail, and a pack removed. Returns a function that stops it.
     */
    packs: Object.freeze({
      list: () => call("packs.list", null),
      read: (pack, path) => call("packs.read", { pack: String(pack), path: String(path) }),
      url: (pack, path) => `_packs/${encodeURIComponent(pack)}/${String(path).split("/").map(encodeURIComponent).join("/")}`,
      onChange: (cb) => sub(packHandlers, cb),
    }),
    fetch: (url, init = {}) => call("fetch", withFresh(Object.assign({}, init, { url }))),
    async fetchJson(url, init) {
      const r = await host.fetch(url, init);
      if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "HTTP_ERROR" });
      return JSON.parse(r.text);
    },
    /**
     * Key-value storage of the plugin, shared by all its widgets (the `storage` permission).
     * `storage.widget` is this widget's own; `onChange` hears shared keys another widget of the
     * plugin changed, or this widget's panel (for the card) or a card (for an open panel), so
     * two widgets on one list stay in step. A set or delete the host rejects rejects here and is
     * said on the card's error line, until that key is written (storageWrite).
     */
    storage: Object.freeze({
      get: (key) => call("storage.get", { key }),
      set: (key, value) => storageWrite("storage.set", { key, value }),
      delete: (key) => storageWrite("storage.delete", { key }),
      widget: Object.freeze({
        get: (key) => call("storage.get", { key, scope: "widget" }),
        set: (key, value) => storageWrite("storage.set", { key, value, scope: "widget" }),
        delete: (key) => storageWrite("storage.delete", { key, scope: "widget" }),
      }),
      onChange: (cb) => sub(storageHandlers, cb),
    }),
    /**
     * A state declared in manifest.state (docs/widget-data.md §4.4), loaded (and its first value
     * or migration saved) when the promise resolves. `key` is its storage key when the
     * declaration has a pattern ("todo:*"); `default` is the value while nothing is stored (a
     * function runs once and its value is saved); `legacy` names old keys to carry over once,
     * through `migrate` when given. Writes show at once and merge on the host; every page of the
     * plugin hears them (onChange).
     */
    state: (name, opts = {}) => openState(name, opts || {}),
    states: Object.freeze({ write: (list) => statesWrite(list) }),
    /** A table (docs/data-tables.md §8): host.state of a state declared with shape "table". */
    async db(name, opts = {}) {
      const handle = await openState(name, opts || {});
      if (!("rows" in handle)) {
        handle.close();
        throw Object.assign(new Error(`state "${name}" is not a table (shape "table" in manifest.json)`), { code: "BAD_ARGS" });
      }
      return handle;
    },
    /**
     * Declares the widget (docs/widget-data.md §4.1): its source, its states and how it draws. The
     * SDK reads the cached data and the states before the first draw, has the host say which page
     * loads a key and when, and calls render with what changed. Called once, at the top of the page.
     */
    widget: (def) => defineWidget(def),
    /** SHA-256 of `text`, its first `bytes` bytes (8: 11 characters) in base64url: a short, stable key. */
    hash: (text, bytes = 8) => hash(String(text), bytes),
    /** From a source's load: data that is only part of what it should be, shown with `message`. */
    partial: (data, message) => loadResult("partial", data, message),
    /** From a source's load: data no better than what is shown; it stays, and this counts as an error. */
    reject: (message) => loadResult("reject", undefined, message),
    /**
     * The widget's last data, to draw at once on the next start while the first refresh runs
     * (no permission needed). get() resolves { value, at } (at: epoch ms) or null.
     */
    cache: Object.freeze({
      get: (key) => call("cache.get", { key }),
      // The widget works on without it, so the call never fails; but a full store (QUOTA_EXCEEDED)
      // or a bad key is said once in the host's log, as the next start then draws nothing at once.
      set: (key, value) => call("cache.set", { key, value }).catch((e) => {
        if (cacheWarned.has(e?.code)) return;
        cacheWarned.add(e?.code);
        call("log", { level: "warn", args: [`cache.set("${key}") failed: ${e?.code || "ERROR"} ${e?.message || e}`] }).catch(() => {});
      }),
    }),
    /**
     * Runs cb at the start of every "second" or "minute" while the dashboard is shown, and, for a
     * widget in the tray or a pill, from the host's clock while the window is hidden. Returns a
     * function that stops it.
     */
    onTick(unit, cb) {
      const t = ticks[unit];
      if (!t) throw new Error(`onTick: unit must be "second" or "minute"`);
      const stop = sub(t.handlers, cb);
      schedule(t);
      return () => (stop(), t.handlers.length || clearTimeout(t.timer));
    },
    /** The language to show and format in, e.g. "vi-VN", and the user's time zone. */
    get locale() {
      return context.locale || navigator.language || "en";
    },
    get timeZone() {
      return context.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    },
    /**
     * Picks the text for host.locale from { en: "...", vi: "..." }: the exact language
     * ("vi-VN"), then its base ("vi"), then English, then the first. A string is returned as is.
     */
    t(texts) {
      if (texts == null || typeof texts !== "object") return texts ?? "";
      const lang = host.locale;
      return texts[lang] ?? texts[lang.split("-")[0]] ?? texts.en ?? Object.values(texts)[0] ?? "";
    },
    /** T(key, vars) for a page's table of texts: `table[key]` picked as t() does, each {name} in it replaced by vars.name (or by nothing). */
    /** Numbers, money, %, dates as the user's language writes them (docs/sdk-kit.md §1). */
    format: Object.freeze({
      number: (v, o = {}) => fmtNumber(v, o),
      money: (v, currency = "VND", o = {}) => fmtMoney(v, currency, o),
      percent: (p, o = {}) => fmtPercent(p, o),
      date: (d, o = {}) => fmtDate(d, o),
      relative: (when, o = {}) => fmtRelative(when, o),
      parseNumber: (text) => parseNumberText(text),
    }),
    strings: (table) => (key, vars = {}) => host.t(table[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? ""),
    /** el(tag, className, ...children): a new element; its children are elements or text, and null and "" are left out. */
    el,
    system: () => call("system", null),
    /** This computer among the user's: { id, name }; id is null while it does not sync (docs/sync.md §11.3). */
    device: () => call("device", null),
    /** Whether what this page wrote is on the other computers: { state: "off" | "syncing" | "synced" | "offline" | "paused" | "error", last, waiting }. */
    sync: Object.freeze({ status: () => call("sync.status", null) }),
    /** What is playing in any app (the media permission), and play / pause / toggle / next / previous; `{ have }`: the coverKey held, to leave its cover out. */
    media: Object.assign((opts) => call("media", opts ?? null), { command: (action) => call("media.command", { action }) }),
    keys: (opts = {}) => call("keys", opts),
    aiUsage: (opts = {}) => call("aiUsage", withFresh(opts)),
    // Internal, for Glyx's own AI usage widget (the host refuses them to other packages; not in glyx-sdk.d.ts).
    aiUsageSetup: (action) => call("aiUsage.setup", { action }),
    aiUsageSignIn: () => call("aiUsage.signIn", null), aiUsageRenew: (opts) => call("aiUsage.renew", opts || null),
    // Internal, for Glyx's own apps (the host refuses them to other packages; not in glyx-sdk.d.ts): Claude mode's subscription or API key, a key in and never out (svc/ai_usage/claude_auth.rs), the Authenticator's
    // accounts and codes, never a key back (svc/otp.rs), and an app's lock with Windows Hello (svc/lock, docs/app-lock.md).
    claudeAuth: hostCalls("claudeAuth", ["status", "set", "saveKey", "forgetKey"]), claudeSessions: /* what Claude Code's sessions say through its hooks */ hostCalls("claudeSessions", ["status", "setup"]), capture: /* who uses the microphone and camera */ hostCalls("capture", ["status"]),
    otp: hostCalls("otp", ["codes", "add", "rename", "remove", "reorder", "scan"]),
    lock: hostCalls("lock", ["status", "unlock", "reveal", "lock", "guard", "setup"]),
    netinfo: /* the Network app's: when the line broke, how each hour went (svc/netwatch) */ hostCalls("netinfo", ["status", "history", "setup", "ports", "kill", "devices", "speedtest", "tool"]),
    git: /* the Git app's: git in the repositories the user added, by id; a folder is picked in Windows' picker, on a click (svc/git) */ Object.freeze({ ...hostCalls("git", ["repos", "removeRepo", "status", "diff", "stage", "unstage", "discard", "apply", "commit", "branches", "checkout", "branch", "act", "sync", "log", "show", "compare", "tree", "file", "blame", "summary", "authors", "branchStats", "write", "ignore", "stash", "open"]), addRepo: () => call("git.addRepo", { gesture: navigator.userActivation?.isActive !== false }), openWith: (args) => call("git.openWith", { ...args, gesture: navigator.userActivation?.isActive !== false }) }),
    /**
     * Send on the LAN (docs/lan-drop.md §6; permission "lan": ["peers", "messages", "files"]).
     * Devices are ids made for this plugin; files to send are picked by the user in Windows'
     * picker, never named by the page; the user accepts what comes in, in the host's own dialog.
     * Every call is in the access log (Settings › Permissions › Local network), and a scope the user turned
     * off answers REVOKED.
     */
    lan: Object.freeze({
      status: () => call("lan.status", null),
      peers: () => call("lan.peers", null),
      rescan: () => call("lan.rescan", { gesture: navigator.userActivation?.isActive !== false }),
      pickAndSend: (peer, { multiple = true } = {}) => call("lan.pickAndSend", { peer: String(peer), multiple: multiple !== false, gesture: navigator.userActivation?.isActive !== false }),
      transfers: () => call("lan.transfers", null),
      cancel: (id) => call("lan.cancel", { id: String(id) }),
      open: (fileId, { reveal = false } = {}) => call("lan.open", { fileId: String(fileId), reveal: reveal === true, gesture: navigator.userActivation?.isActive !== false }),
      preview: (fileId) => call("lan.preview", { fileId: String(fileId) }),
      pair: (peer) => call("lan.pair", { peer: String(peer), gesture: navigator.userActivation?.isActive !== false }),
      unpair: (peer) => call("lan.unpair", { peer: String(peer), gesture: navigator.userActivation?.isActive !== false }),
      send: (peer, data) => call("lan.send", { peer: String(peer), data }),
      inbox: () => call("lan.inbox", null),
      share: ({ multiple = true } = {}) => call("lan.share", { multiple: multiple !== false, gesture: navigator.userActivation?.isActive !== false }),
      shareStatus: () => call("lan.shareStatus", null),
      shareStop: () => call("lan.shareStop", null),
      askReceive: () => call("lan.askReceive", { gesture: navigator.userActivation?.isActive !== false }),
      stopReceiving: () => call("lan.stopReceiving", { gesture: navigator.userActivation?.isActive !== false }),
      sendFiles: (peer, files, opts) => lanSendFiles(peer, files, opts),
      on: (event, cb) => lanOn(event, cb),
    }),
    // What the user may turn off (Settings › Permissions), and one asked back on a click in Glyx's own dialog; one the manifest does not declare: UNDECLARED (DESIGN.md §4.3).
    permissions: Object.freeze({
      list: () => call("permissions.list", null),
      request: (perm, scope) => call("permissions.request", { perm: String(perm), scope: scope == null ? null : String(scope), gesture: navigator.userActivation?.isActive !== false }),
    }),
    // Whether it comes from a click or a key in this page: the shell asks the user first when not
    // (its own window cannot tell, a click in a frame does not reach it).
    openUrl: (url) => call("openUrl", { url, gesture: navigator.userActivation?.isActive !== false }),
    notify: (title, body) => call("notify", { title, body }),
    /**
     * Alarms the host keeps (docs/widget-data.md §12.6): set(name, at, { title, body }) goes off at
     * `at` (epoch ms or a Date) on time, while the window is hidden or the page is not running, and
     * survives a restart while still to come; with a title it shows a notification then (the
     * `notify` permission). Setting a name again moves it; cancel(name) takes it away. on(cb)
     * hears { name, at } when one goes off (host.widget: def.onAlarm).
     */
    alarm: Object.freeze({
      set: (name, at, { title = "", body = "" } = {}) => call("alarm.set", { name: String(name), at: Number(at instanceof Date ? at.getTime() : at), title: String(title), body: String(body) }),
      cancel: (name) => call("alarm.cancel", { name: String(name) }),
      on: (cb) => sub(alarmHandlers, cb),
    }),
    /**
     * The widget's one-line summary (a Label, plus `emoji` instead of an icon and `trend`): shown
     * in the tray icon and overlay pills when glyx.yml names the widget there, and as the
     * widget itself when it is one line tall or mini wide. null clears it.
     */
    glance(g, channel) {
      if (!g) {
        forget(channel);
        return call("label.clear", channel ? { channel } : null).catch(() => {});
      }
      // The channel may come as the second argument or inside g; the host reads it from g.
      if (channel && !g.channel) g = { ...g, channel };
      remember(g);
      return labelOf(g);
    },
    label: Object.freeze({
      set(label) {
        remember(label);
        return call("label.set", label);
      },
      clear(channel) {
        forget(channel);
        return call("label.clear", channel ? { channel } : null);
      },
      // Icons are drawn here, in the browser, so colour emoji and SVG work; the host only
      // receives a small PNG.
      emoji: (ch, size = 48) =>
        pngIcon(size, (g) => {
          g.font = `${Math.round(size * 0.78)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(ch, size / 2, size * 0.54);
        }),
      async svg(markup, size = 48) {
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        await img.decode();
        return pngIcon(size, (g) => g.drawImage(img, 0, 0, size, size));
      },
    }),
    onRefresh: (cb) => sub(refreshHandlers, cb),
    onTheme: (cb) => sub(themeHandlers, cb),
    onSize: (cb) => sub(sizeHandlers, cb),
    /**
     * Whether someone can see the page: false while the window is in the tray or minimized, the
     * card is parked or under another of its stack, a screen is behind the dashboard, and always
     * in a hidden frame. onVisibility(cb) hears it change; returns a function that stops it.
     */
    get visible() {
      return shown();
    },
    onVisibility: (cb) => sub(visibilityHandlers, cb),
    /** Fits the page again (parts, lists), after a change the SDK cannot see (an image, a font). */
    fit: () => fitPage(),
    /** A screen's keyboard and screen-reader helpers (docs/sdk-kit.md §2). */
    ui: Object.freeze({ keepFocus, tabs: uiTabs, announce }),
    /**
     * Call after a render that built its elements anew: of those marked data-anim="<key>" (keys
     * unique on the page), what changed since the last call moves (a bar's style.width, a ring's
     * stroke-dasharray, 300 ms) or flashes in the accent colour (a number's text, 800 ms).
     * Nothing moves on the first call, nor with prefers-reduced-motion (glyx-sdk.css).
     */
    animateChanges(root = document.body) {
      if (!root) return;
      const seen = animSeen.get(root);
      const next = new Map(seen || []);
      animSeen.set(root, next);
      const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      for (const node of root.querySelectorAll("[data-anim]")) {
        const key = node.dataset.anim;
        const dash = node.getAttribute("stroke-dasharray");
        const kind = node.style.width ? "width" : dash ? "dash" : "text";
        const value = kind === "width" ? node.style.width : kind === "dash" ? dash : node.textContent;
        const was = next.get(key);
        next.set(key, value);
        if (!seen || was === undefined || was === value || still) continue;
        if (kind === "text") {
          node.classList.add("glyx-changed");
          node.addEventListener("animationend", () => node.classList.remove("glyx-changed"), { once: true });
          continue;
        }
        // From the old value, then (after a layout) to the new one: the CSS transition runs.
        const prop = kind === "width" ? "width" : "strokeDasharray";
        node.style.transition = "none";
        node.style[prop] = was;
        node.getBoundingClientRect();
        node.style.transition = "";
        node.style[prop] = value;
      }
    },
    resize(height) {
      post({ type: "resize", height: height ?? naturalHeight() });
    },
    /**
     * The card's dot and error line. `at` (epoch ms) is when the data shown is from, and `stale`
     * that it is not new: the host shows "as of" from them. With host.widget the SDK sets it from
     * the source's status; a call holds until the source's status changes.
     */
    setStatus(status, message, { at, stale } = {}) {
      spoke ||= status !== "loading";
      post({ type: "status", status, message, at: at ?? null, stale: stale === true });
    },
    /**
     * Internal, for glyx.weather (not in glyx-sdk.d.ts): the weather the skin can show (docs/themes.md
     * §6), { kind, intensity, day } or null. The shell listens to glyx.weather only. Changes only are sent.
     */
    ambient({ weather = null } = {}) {
      const kinds = ["clear", "clouds", "fog", "drizzle", "rain", "snow", "storm"];
      const w = weather && kinds.includes(weather.kind)
        ? { kind: weather.kind, intensity: Math.max(0, Math.min(1, Number(weather.intensity) || 0)), day: weather.day !== false }
        : null;
      const key = JSON.stringify(w);
      if (key === lastAmbient) return;
      lastAmbient = key;
      post({ type: "ambient", weather: w });
    },
    /**
     * A short burst of the skin's glyphs over the card, from `target` (an element of the page, or
     * { x, y } in its px), e.g. when a task is done. The host draws it, only on a card shown with
     * full motion; at most one every 300 ms.
     */
    celebrate(target) {
      if (context.mode === "headless" || context.mode === "panel") return;
      const t = Date.now();
      if (t - lastBurst < 300) return;
      lastBurst = t;
      const r = target instanceof Element ? target.getBoundingClientRect() : { left: Number(target?.x) || 0, top: Number(target?.y) || 0, width: 0, height: 0 };
      // As parts of the page, so the text size (a zoom of the page) does not move it.
      post({ type: "celebrate", x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight });
    },
    /**
     * "alert" asks for attention (docs/widget-architecture.md §13.21): the card's border takes
     * the colour of `level` and the widget's pills blink once; "normal" ends it. Sent only when
     * it changes, so calling it on every refresh is fine.
     */
    setPresence(presence, { level = "error", reason = "" } = {}) {
      const next = presence === "alert" ? { presence, level: level === "warn" ? "warn" : "error", reason: String(reason).slice(0, 200) } : { presence: "normal", level: null, reason: "" };
      const key = JSON.stringify(next);
      if (key === lastPresence) return;
      lastPresence = key;
      post({ type: "presence", ...next });
    },
    /**
     * Runs the widget's refresh now, e.g. from a refresh control the plugin draws itself
     * (setHeader({ refresh: false })). Like the header's button, it gets new data: fetch and
     * aiUsage skip the host's caches. `{ fresh: false }` redraws from cached data instead.
     */
    refresh: ({ fresh = true } = {}) => (widget ? widgetRefresh(widget, "manual", fresh) : runRefresh("manual", fresh)),
    /**
     * refresh: false hides the header's refresh button (the plugin draws its own). inline: true
     * puts the plugin's page under the title row, so a toolbar at its top shares that row:
     * html[data-inline] is set and --head-left / --head-right say where the title ends and the
     * header buttons start.
     */
    setHeader: ({ refresh, inline, focus } = {}) => post({ type: "header", refresh: refresh !== false, inline: inline === true, focus: focus === "bare" ? "bare" : null }),
    log: (level, ...args) => call("log", { level, args: args.map(String) }).catch(() => {}),
  });
  window.host = host;

  // Touch: the page sits over the card, so the shell cannot see a finger on it. A tap tells it
  // to show a hidden title bar for a moment, a long press to open the widget's ⋯ menu
  // (docs/widget-architecture.md §13.2a).
  let pressTimer = 0;
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    post({ type: "touch" });
    clearTimeout(pressTimer);
    const item = e.target instanceof Element && e.target.closest("[data-item]");
    pressTimer = setTimeout(() => (item && context.itemMenu !== false ? itemMenu(item, e.clientX, e.clientY) : post({ type: "longpress" })), 550);
  });

  // Items (docs/widget-architecture.md §13.2b): an element marked data-item="<id>" gets the host's
  // menu on right-click, the Menu key or Shift+F10, and a long press: the plugin's itemActions
  // (manifest), or those named in data-item-actions, plus Open and Copy when the item has a link
  // (data-url, or a link inside it) or a text to copy (data-copy). The host draws the menu.
  function itemMenu(el, x, y) {
    const link = el.dataset.url || el.querySelector("a[href]")?.href || null;
    post({
      type: "itemMenu",
      item: el.dataset.item,
      actions: el.dataset.itemActions ? el.dataset.itemActions.split(/\s+/) : null,
      url: link && /^https?:/i.test(link) ? link : null,
      copy: el.dataset.copy ?? null,
      x: Math.round(x),
      y: Math.round(y),
    });
  }
  // The mouse wheel over a row that scrolls across (.g-scroll-x) scrolls it across.
  addEventListener("wheel", (e) => {
    const row = e.target instanceof Element ? e.target.closest(".g-scroll-x") : null;
    if (!row || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || row.scrollWidth <= row.clientWidth + 1) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY;
  }, { passive: false });

  // In a stack (several widgets taking turns in one place), the wheel turns the stack: the
  // host is told, unless something under the pointer scrolls (docs/widget-architecture.md §13.22).
  addEventListener("wheel", (e) => {
    if (e.defaultPrevented || !context.stacked || context.mode === "panel" || !e.deltaY) return;
    for (let el = e.target instanceof Element ? e.target : null; el && el !== document.documentElement; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) return;
    }
    post({ type: "wheel", dy: e.deltaY });
  }, { passive: true });

  document.addEventListener("contextmenu", (e) => {
    const el = e.target instanceof Element ? e.target : null;
    // Where text is typed, the webview's own menu (Cut, Copy, Paste: all the host leaves of it).
    if (el?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    const item = el?.closest("[data-item]");
    // Where the host draws no item menu (a screen's window: context.itemMenu false), the webview's own stays.
    if (item && context.itemMenu !== false) {
      e.preventDefault();
      return itemMenu(item, e.clientX, e.clientY);
    }
    // Anywhere else on a card the host shows the widget's menu (its actions, Refresh, Settings),
    // with Copy first when text is selected; unless the page took the right-click for itself.
    if (e.defaultPrevented || context.mode !== "card") return;
    e.preventDefault();
    const copy = String(globalThis.getSelection?.() ?? "").trim();
    post({ type: "cardMenu", x: Math.round(e.clientX), y: Math.round(e.clientY), copy: copy ? copy.slice(0, 100000) : null });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    const item = document.activeElement?.closest?.("[data-item]");
    if (!item || context.itemMenu === false) return;
    e.preventDefault();
    const r = item.getBoundingClientRect();
    itemMenu(item, r.left + 12, r.top + r.height / 2);
  });

  // Dropping a link or text on an element marked data-drop="url text" (either or both) calls
  // the host.onDrop handlers with { kind, value, target }.
  const dropKind = (el) => (el.dataset.drop || "url text").split(/\s+/);
  document.addEventListener("dragover", (e) => {
    const target = e.target instanceof Element && e.target.closest("[data-drop]");
    if (!target || !dropHandlers.length) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    target.setAttribute("data-drop-over", "");
  });
  document.addEventListener("dragleave", (e) => {
    const target = e.target instanceof Element && e.target.closest("[data-drop]");
    if (target && !target.contains(e.relatedTarget)) target.removeAttribute("data-drop-over");
  });
  document.addEventListener("drop", (e) => {
    const target = e.target instanceof Element && e.target.closest("[data-drop]");
    if (!target || !dropHandlers.length) return;
    e.preventDefault();
    target.removeAttribute("data-drop-over");
    const uri = (e.dataTransfer.getData("text/uri-list") || "").split("\n").find((l) => l && !l.startsWith("#"));
    const text = e.dataTransfer.getData("text/plain") || "";
    const kinds = dropKind(target);
    const url = uri || (/^https?:\/\/\S+$/i.test(text.trim()) ? text.trim() : null);
    const drop = url && kinds.includes("url") ? { kind: "url", value: url.trim() } : text && kinds.includes("text") ? { kind: "text", value: text } : null;
    if (drop) for (const cb of dropHandlers) cb({ ...drop, target });
  });
  for (const type of ["pointerup", "pointercancel", "pointermove"]) document.addEventListener(type, (e) => {
    if (e.type !== "pointermove" || Math.abs(e.movementX) + Math.abs(e.movementY) > 6) clearTimeout(pressTimer);
  });

  // The page's uncaught errors go to the host's log (the first 10), as host.log does; one before
  // the page ever drew or set a status is the card's error too, so a page that died on its way up
  // does not show "loading" for good: one before it said it is ready, or in its first 10 s. Later
  // ones, and Chromium's ResizeObserver notice (harmless, not the page's fault), are only logged.
  let spoke = false;
  let readied = false;
  const bornAt = Date.now();
  let errorsTold = 0;
  const benign = /ResizeObserver loop (completed with undelivered notifications|limit exceeded)/;
  function uncaught(what) {
    const text = String(what).slice(0, 300);
    if (errorsTold++ < 10) call("log", { level: "error", args: [text] }).catch(() => {});
    if (!spoke && !benign.test(text) && (!readied || Date.now() - bornAt < 10000)) host.setStatus("error", text);
  }
  addEventListener("error", (e) => uncaught(`${e.message || "Error"}${e.filename ? ` (${String(e.filename).split("/").pop()}:${e.lineno})` : ""}`));
  addEventListener("unhandledrejection", (e) => uncaught(`Unhandled rejection: ${(e.reason && e.reason.message) || e.reason}`));

  // DESIGN.md §7.3: a page's own setInterval runs on while nobody sees it, where host.onTick and
  // host.widget's tick pause. The page's first one is said once in the host's log; it still runs.
  const nativeInterval = window.setInterval;
  if (typeof nativeInterval === "function") {
    let warned = false;
    window.setInterval = function setInterval(fn, ms, ...rest) {
      if (!warned) {
        warned = true;
        call("log", { level: "warn", args: [`setInterval(${Number(ms) || 0} ms) runs on while the widget is hidden; host.onTick and host.widget's tick pause then (DESIGN.md §7.3)`] }).catch(() => {});
      }
      return nativeInterval.call(window, fn, ms, ...rest);
    };
  }

  // Links open in the default browser; the sandbox blocks navigation anyway.
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[href]");
    if (!a) return;
    e.preventDefault();
    if (/^https?:/i.test(a.href)) host.openUrl(a.href).catch(() => {});
  });

  document.addEventListener("DOMContentLoaded", () => {
    // The body is at least as tall as the frame, so it does not shrink with its content; its
    // blocks do. Watching them reports a page that got shorter as well as one that grew.
    // A block that changed size may no longer fit (a longer text that wraps), so the page is
    // fitted again before its height is told.
    let last = -1;
    const report = () => {
      if (naturalHeight() === last) return;
      fitPage();
      host.resize((last = naturalHeight()));
    };
    const sizes = new ResizeObserver(report);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(document.body);
      for (const c of document.body.children) sizes.observe(c);
    };
    watch();
    addEventListener("resize", fitPage);
    // A list redrawn by the plugin is fitted again (marking items is not a change of its own),
    // and blocks added to the page are watched too. Only a text set on an element (a clock's
    // time, every second) adds or removes no part or item; a size it changes reaches report.
    const textOnly = (r) => [...r.addedNodes, ...r.removedNodes].every((n) => n.nodeType === Node.TEXT_NODE);
    new MutationObserver((records) => {
      if (!records.some((r) => r.type === "childList" && !textOnly(r))) return;
      if (records.some((r) => r.target === document.body)) watch();
      fitPage();
      report();
    }).observe(document.body, { childList: true, subtree: true });
    // `watchdog`: this page answers the shell's pings (src/watchdog.js).
    readied = true;
    post({ type: "ready", watchdog: 1 });
  });
})();
