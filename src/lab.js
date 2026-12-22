// Widget lab (docs/widget-architecture.md §13.5a): one plugin at every size it declares, side by
// side, as the dashboard would show it. Each size is a real iframe of the plugin, told its size
// in cells, rows and px for a 1282 or 1920 px window, the app's or the dark or light theme, and a
// text size; its calls go to a lab instance of the plugin (bridge.rs lab_open), live, with sample
// data, slowed down or failing, so its loading and error states can be checked too. Its three
// main layouts (manifest size.layouts) are named in their captions. Coming back to the app from an
// editor reloads the plugin, so its files can be edited while the lab is open, and so does a new
// version of it being installed. Its Data view (docs/widget-data.md §11.3) shows what the lab's
// widget keeps: its states with their values and revisions, its sources with their keys, ages and
// errors, and acts on them (offline, a failing load, day-old data, a second frame). The lab's
// data is its own (bridge.rs lab_open): nothing it does reaches the user's.

import { CELLS, GAP, TIER_ROWS, layoutsOf, rowsPx, sizeLimits, tierOf, widthClass } from "./grid.js";
// A preview never passes on a PIN of its page's (pin.js).
import { clean } from "./pin.js";
import { text } from "./text.js";
import { errorText } from "./status-text.js";
import { SKINS } from "./themes/index.js";
import { inOrder, onAppReturn } from "./frames.js";
import { frameSession } from "./frame-session.js";
import { h, markOverflow } from "./dom.js";
import { cardBars, waitBars } from "./card-bars.js";
import { previewRefusal } from "./frame-calls.js";
import { t } from "./i18n.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

/** Methods that reach outside the widget, failed or slowed down by the lab's Data switch. */
const OUTSIDE = new Set(["fetch", "system", "keys", "aiUsage"]);
const SLOW_MS = 2500;
// 960: the narrowest window before a page stacks (page-grid.js MIN_COLUMN_PX: a 6-cell card is 220 px
// there), where most of what spills out was found (docs/responsive.md §1).
const WIDTHS = [960, 1282, 1920];
const TEXT = [["small", "S"], ["medium", "M"], ["large", "L"]];
// The app's theme, or one scheme of a skin: "<skin>:<scheme>".
const THEMES = [["app", t("App")], ...SKINS.flatMap((k) => k.schemes.map((sc) => [`${k.id}:${sc}`,
  k.id === "glyx" ? (sc === "dark" ? t("Dark") : t("Light")) : k.id === "paper" && sc === "dark" ? "Graphite" : k.schemes.length > 1 && sc === "dark" ? t("{name} night", k) : k.name]))];
const DATA = [["live", t("Live")], ["sample", t("Sample")], ["slow", t("Slow")], ["error", t("Error")]];
const VIEWS = [["sizes", t("Sizes")], ["data", t("Data")]];
const DAY_MS = 86_400_000;
/**
 * Made-up answers for Data: Sample, for calls whose live answer is empty in the lab: the key
 * counter counts only while a Typing widget is on the dashboard, so its sizes could not be
 * judged. Shaped like the host's answer (svc/keys.rs snapshot).
 */
const SAMPLE = {
  keys(args) {
    const now = Math.floor(Date.now() / 1000);
    const since = Number(args?.since) || now - 86400;
    // A working day's rhythm: quiet at night, busy mornings and afternoons, a lunch dip.
    const busy = (ts) => {
      const h = new Date(ts * 1000).getHours() + new Date(ts * 1000).getMinutes() / 60;
      return h < 8 || h > 23 ? 0 : Math.round(900 * Math.max(0, Math.sin(((h - 8) / 15) * Math.PI)) * (h > 12 && h < 13.5 ? 0.3 : 1) * (0.7 + 0.6 * ((ts / 900) % 7) / 7));
    };
    const series = (k) => {
      const slots = [];
      for (let ts = since - (since % 900); ts <= now; ts += 900) if (busy(ts)) slots.push([ts, Math.round(busy(ts) * k)]);
      const minutes = Array.from({ length: 60 }, (_, i) => Math.round((busy(now - (59 - i) * 60) / 15) * k * (0.5 + ((i * 7) % 10) / 10)));
      return { total: slots.reduce((a, s) => a + s[1], 0) * 40, since: since - 30 * 86400, slots, minutes, lastMinute: minutes[59] };
    };
    const keys = series(1);
    return { counting: true, error: null, ...keys, slotSecs: 900, words: series(0.18), now };
  },
};

let view = null;

/**
 * Opens the lab, on `plugin` if given. `env`: { vars(theme, fontSize) -> theme variables for a
 * widget, locale, timeZone }.
 */
export async function openLab(env, plugin) {
  if (view) return plugin ? view.pick(plugin) : undefined;
  const root = document.getElementById("win");
  const plugins = await invoke("lab_plugins");
  const st = { plugin: plugin || plugins[0]?.id, variant: null, width: 1282, fontSize: "medium", theme: "app", data: "live", view: "sizes", second: false, lab: null, reloads: 0 };

  const pluginSel = h("select", { class: "f-input lab-sel", "aria-label": t("Plugin") }, ...plugins.map((p) => h("option", { value: p.id }, `${p.name} · ${p.id}`)));
  const variantSel = h("select", { class: "f-input lab-sel", "aria-label": t("Variant") });
  const note = h("div", { class: "lab-note", hidden: true });
  const shelf = h("div", { class: "lab-shelf" });
  const sizer = h("div", { class: "lab-sizer" }, shelf);
  const dataBox = h("div", { class: "lab-data", hidden: true });
  const stage = h("div", { class: "lab-stage" }, sizer, dataBox);
  const panel = h("section", { class: "lab", role: "dialog", "aria-label": "Widget lab" },
    h("header", { class: "lab-head" },
      h("h2", {}, "Widget lab"), pluginSel, variantSel,
      seg(VIEWS, () => st.view, (v) => { st.view = v; draw(); }, t("Show")),
      seg(WIDTHS.map((w) => [w, `${w}`]), () => st.width, (v) => { st.width = v; draw(); }, t("Window width")),
      seg(TEXT, () => st.fontSize, (v) => { st.fontSize = v; draw(); }, t("Text size")),
      seg(THEMES, () => st.theme, (v) => { st.theme = v; draw(); }, t("Light or dark")),
      seg(DATA, () => st.data, (v) => { st.data = v; draw(); }, t("Data")),
      h("button", { class: "btn small", title: t("Load the plugin's files again"), onclick: () => draw() }, t("Reload")),
      h("button", { class: "ibtn lab-close", title: t("Close (Esc)"), onclick: () => close() }, "✕")),
    note, stage);

  /** The frames on the shelf (previewCard), let go of when it is drawn again or closed. */
  let cards = [];

  pluginSel.onchange = () => pick(pluginSel.value);
  variantSel.onchange = () => {
    st.variant = variantSel.value || null;
    draw();
  };

  async function pick(id) {
    st.plugin = id;
    pluginSel.value = id;
    try {
      st.lab = await invoke("lab_open", { plugin: id });
    } catch (e) {
      st.lab = null;
      note.hidden = false;
      note.textContent = e?.message || String(e);
      shelf.replaceChildren();
      return;
    }
    const variants = Object.entries(st.lab.manifest.variants || {});
    variantSel.replaceChildren(...variants.map(([k, v]) => h("option", { value: k }, text(v.label) || k)));
    variantSel.hidden = !variants.length;
    st.variant = variants[0]?.[0] ?? null;
    draw();
  }

  /** The shapes to show: the variant's own, else every tier shape within its limits. */
  function shapes() {
    const lim = sizeLimits(st.lab.manifest, st.variant);
    if (lim.shapes.length) return { list: lim.shapes, declared: true };
    const list = [];
    for (const rows of TIER_ROWS) {
      for (const cols of [3, 6, 12, 24]) {
        if (cols === 3 && rows > 4) continue;
        if (cols >= lim.min[0] && cols <= lim.max[0] && rows >= lim.min[1] && rows <= lim.max[1]) list.push([cols, rows]);
      }
    }
    return { list, declared: false };
  }

  function draw() {
    if (!st.lab) return;
    st.reloads++;
    for (const c of cards) c.destroy();
    cards = [];
    clearInterval(dataTimer);
    sizer.hidden = st.view === "data";
    dataBox.hidden = st.view !== "data";
    // The other view's frames go with their cards, not only out of sight.
    (st.view === "data" ? shelf : dataBox).replaceChildren();
    if (st.view === "data") return drawData();
    const { list, declared } = shapes();
    const missing = st.lab.missing || [];
    note.hidden = declared && !missing.length;
    note.textContent = [
      declared ? "" : t("This plugin declares no size.shapes: showing every tier size within its min and max."),
      missing.length ? t("Its options need: {list} (set them on a widget of this plugin, then reload).", { list: missing.join(", ") }) : "",
    ].filter(Boolean).join(" ");
    const cell = (st.width - 2 * GAP - (CELLS - 1) * GAP) / CELLS;
    themeStage();
    // The cards are frames of one widget: the first does what is done once per tick or alarm.
    shelf.replaceChildren(...list.map(([w, rows], i) => {
      const c = previewCard(st.lab, { variant: st.variant, cols: w, rows, cell, theme: st.theme, fontSize: st.fontSize, data: st.data, reload: st.reloads, runner: i === 0 }, env);
      cards.push(c);
      const named = layoutsOf(st.lab.manifest, st.variant).find((l) => l.cols === w && l.rows === rows)?.name;
      return h("div", { class: "lab-slot" }, h("div", { class: "lab-cap" }, named ? h("span", { class: "lab-named" }, named) : "", h("b", {}, `${w}×${rows}`), ` ${tierOf(w, rows)} · ${widthClass(w)} · ${c.px[0]}×${c.px[1]} px`), c.card);
    }));
    fitStage();
  }

  /** The cards take the chosen theme too, not only the plugin's page. */
  function themeStage() {
    const [skin, scheme] = st.theme === "app" ? [] : st.theme.includes(":") ? st.theme.split(":") : ["glyx", st.theme];
    if (skin) Object.assign(stage.dataset, { skin, theme: scheme });
    else { delete stage.dataset.skin; delete stage.dataset.theme; }
  }

  // ---- Data (docs/widget-data.md §11.3) ----

  let dataTimer = 0;
  // The values unfolded in the table, kept open as it is drawn again each second.
  const unfolded = new Set();

  /** The widget at its standard size (a second frame beside it), and what it keeps. */
  function drawData() {
    const { list } = shapes();
    const shape = layoutsOf(st.lab.manifest, st.variant).find((l) => l.name === "standard") || (list[0] ? { cols: list[0][0], rows: list[0][1] } : { cols: 6, rows: 8 });
    const cell = (st.width - 2 * GAP - (CELLS - 1) * GAP) / CELLS;
    themeStage();
    note.hidden = true;
    const slot = (label, runner = true) => {
      const c = previewCard(st.lab, { variant: st.variant, cols: shape.cols, rows: shape.rows, cell, theme: st.theme, fontSize: st.fontSize, data: st.data, reload: st.reloads, runner }, env);
      cards.push(c);
      return h("div", { class: "lab-slot" }, h("div", { class: "lab-cap" }, h("b", {}, label), ` ${shape.cols}×${shape.rows} · ${c.px[0]}×${c.px[1]} px`), c.card);
    };
    const frames = h("div", { class: "lab-data-cards" }, slot(t("Frame 1")), ...(st.second ? [slot(t("Frame 2"), false)] : []));
    const offline = h("button", { class: "btn small", type: "button", "aria-pressed": "false", title: t("Its loads skip as when the network is down; the app's own network is left alone"),
      onclick: () => act({ offline: offline.getAttribute("aria-pressed") !== "true" }) }, t("Act offline"));
    const bar = h("div", { class: "lab-data-bar" },
      offline,
      h("button", { class: "btn small", type: "button", title: t("The next load fails as if the network did, and its widget loads at once"), onclick: () => failNext() }, t("Fail next load")),
      h("button", { class: "btn small", type: "button", title: t("Its data a day older: the frames start again and find it so"), onclick: () => act({ age: DAY_MS }, true) }, t("Make 1 day old")),
      h("button", { class: "btn small", type: "button", title: t("Two pages of one widget, to see them keep in step"), onclick: () => { st.second = !st.second; draw(); } },
        st.second ? t("Close the second frame") : t("Open a second frame")));
    const states = h("div", {});
    const sources = h("div", {});
    dataBox.replaceChildren(frames, h("div", { class: "lab-data-panel" }, bar,
      h("section", {}, h("h3", {}, t("States")), states),
      h("section", {}, h("h3", {}, t("Sources")), sources)));

    const lab = st.lab;
    async function refreshData() {
      if (st.lab !== lab || st.view !== "data") return;
      const [info, rows] = await Promise.all([invoke("lab_sources", { id: lab.id }).catch((e) => ({ error: e?.message || String(e), keys: [] })), readStates(lab)]);
      if (st.lab !== lab || st.view !== "data") return;
      offline.setAttribute("aria-pressed", String(!!info.offline));
      offline.textContent = info.offline ? t("Acting offline") : t("Act offline");
      states.replaceChildren(statesTable(rows));
      sources.replaceChildren(sourcesTable(info));
    }
    /** Acts on the lab's sources (lab_sources), then has its frames load (or start) again. */
    async function act(what, restart = false) {
      await invoke("lab_sources", { id: lab.id, ...what }).catch((e) => note.replaceChildren(e?.message || String(e)));
      if (restart) draw();
      else for (const c of cards) c.refresh(false);
      refreshData();
    }
    function failNext() {
      lab.failNext = true;
      cards[0]?.refresh(true);
    }
    dataTimer = setInterval(refreshData, 1000);
    refreshData();
  }

  /** Each state the lab's pages opened, or that the manifest declares with a key of its own, read through the lab. */
  async function readStates(lab) {
    const seen = new Map(lab.states || []);
    for (const [name, d] of Object.entries(lab.manifest.state || {})) {
      if (!String(d?.key ?? "").includes("*") && ![...seen.values()].some((n) => n.name === name)) seen.set(`${name}\n`, { name });
    }
    return Promise.all([...seen.values()].map(async (n) => {
      const args = n.key == null ? { name: n.name } : { name: n.name, key: n.key };
      try {
        return { ...n, ...(await invoke("plugin_call", { instanceId: lab.id, method: "state.get", args, frame: "lab:data" })) };
      } catch (e) {
        return { ...n, error: e?.message || String(e) };
      }
    }));
  }

  function statesTable(rows) {
    if (!rows.length) return h("p", { class: "lab-data-empty" }, t("This plugin keeps no state."));
    return h("table", { class: "lab-tbl" },
      h("thead", {}, h("tr", {}, ...[t("State"), t("Key"), t("Rev"), t("Size"), t("Value")].map((x) => h("th", {}, x)))),
      h("tbody", {}, ...rows.map((r) => {
        const id = `${r.name}\n${r.key ?? ""}`;
        const json = r.error ? "" : JSON.stringify(r.value ?? null);
        const value = r.error ? h("span", { class: "err" }, r.error) : h("details", { open: unfolded.has(id), ontoggle: (e) => (e.target.open ? unfolded.add(id) : unfolded.delete(id)) },
          h("summary", { title: json.slice(0, 400) }, json.length > 80 ? `${json.slice(0, 80)}…` : json),
          h("pre", {}, JSON.stringify(r.value ?? null, null, 2).slice(0, 20000)));
        return h("tr", {},
          h("td", {}, r.name),
          h("td", { class: "mono" }, r.storageKey || r.key || r.name),
          h("td", { class: "num" }, r.error ? "–" : String(r.rev ?? 0)),
          h("td", { class: "num" }, r.error ? "–" : bytes(new TextEncoder().encode(json).length)),
          h("td", {}, value));
      })));
  }

  function sourcesTable(info) {
    if (info.error) return h("p", { class: "lab-data-empty err" }, info.error);
    if (!info.keys.length) return h("p", { class: "lab-data-empty" }, t("No source in use: this plugin loads nothing the host keeps, or its frames have not asked yet."));
    const now = Date.now();
    return h("table", { class: "lab-tbl" },
      h("thead", {}, h("tr", {}, ...[t("Source"), t("Key"), t("Part"), t("Age"), t("Size"), t("Error"), t("Next try")].map((x) => h("th", {}, x)))),
      h("tbody", {}, ...info.keys.map((k) => h("tr", {},
        h("td", {}, k.source),
        h("td", { class: "mono", title: `${k.keyHash} · ${k.own ? t("the lab's own copy") : t("read from the widget's")}` }, k.keyHash.slice(0, 8)),
        h("td", { class: "mono part", title: k.part || "" }, k.part || "–"),
        h("td", { class: "num" }, k.loading ? t("loading…") : k.at ? ago(now - k.at) : "–"),
        h("td", { class: "num" }, k.size ? bytes(k.size) : "–"),
        h("td", { class: k.error ? "err" : "" }, k.error ? `${k.error.code}${k.error.message ? `: ${k.error.message}` : ""}${k.fails ? ` (${k.fails}×)` : ""}` : "–"),
        h("td", { class: "num" }, k.retryAt && k.retryAt > now ? t("in {time}", { time: ago(k.retryAt - now) }) : "–")))));
  }

  // The widest size of a 1920 window does not fit the lab, so the shelf is laid out as wide as
  // that window and scaled down to fit. A transform, not CSS zoom: zoom changes the px a page
  // measures inside its frame, and a plugin that fits its items by measuring (RSS) then
  // finds room for one. The sizer gives the scaled shelf its height in the page.
  function fitStage() {
    const wide = st.width - 2 * GAP;
    const k = Math.min(1, (stage.clientWidth - 40) / wide);
    shelf.style.width = `${wide}px`;
    shelf.style.transform = k < 1 ? `scale(${k})` : "";
    sizer.style.height = `${Math.ceil(shelf.offsetHeight * k)}px`;
  }
  new ResizeObserver(() => fitStage()).observe(shelf);

  // Editing the plugin in another app and coming back shows the new files; a new version of it
  // installed (the app reloads its plugins) opens it again, as a card on the dashboard starts
  // over (docs/widget-data.md §5.4). Focus that comes back from one of the lab's own frames (a
  // click in a card, then on a button) is not coming back from another app: drawing then would
  // start the frames over under the click (and "Fail next load" would ask a frame not ready yet).
  // Coming back with the focus still in a card is (frames.js onAppReturn).
  const stopReturn = onAppReturn(window, () => draw());
  const unlistenConfig = listen("glyx:config", async () => {
    const now = (await invoke("lab_plugins").catch(() => [])).find((p) => p.id === st.plugin);
    if (view && st.lab && now && now.version !== st.lab.manifest.version) pick(st.plugin);
  });
  const onKey = (e) => {
    if (e.key === "Escape" && !document.querySelector(".modal, .wscreen:not([hidden])")) close();
  };
  function close() {
    for (const c of cards) c.destroy();
    clearInterval(dataTimer);
    unlistenConfig.then((stop) => stop()).catch(() => {});
    stopReturn();
    removeEventListener("keydown", onKey);
    removeEventListener("resize", fitStage);
    panel.remove();
    view = null;
  }
  addEventListener("keydown", onKey);
  addEventListener("resize", fitStage);
  root.append(panel);
  view = { pick, draw };
  if (st.plugin) await pick(st.plugin);
}

/** Loads the open lab's frames again (the data folder changed under every page). */
export function reloadLab() {
  view?.draw();
}

/**
 * One widget of plugin `lab` (a lab_open result) at `cols` × `rows`, as the dashboard would show
 * it in a window whose cells are `cell` px: a card with its title bar and a live frame of the
 * plugin, told its size, theme and text size, its calls going to the lab instance, live, slowed
 * down or failing (`data`). Used by the lab's shelf and by the size step of Add widget. `runner`:
 * the one card of the lab's widget that does what is done once per tick or alarm (§4.5); none of
 * a picker's previews is, unless it says so, as several of them may show one lab instance.
 * Links, other packages' commands and cards placed it refuses (frame-calls.js previewRefusal).
 * Returns { card, px, destroy() }.
 */
export function previewCard(lab, { variant = null, cols, rows, cell, theme = "app", fontSize = "medium", data = "live", reload = 0, runner = false }, env) {
  const px = [Math.round(cols * cell + (cols - 1) * GAP), rowsPx(rows)];
  const small = rows <= 2 || widthClass(cols) === "mini";
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", src: `${lab.src}?lab=${reload}`, title: `${lab.manifest.name} ${cols}×${rows}`, referrerpolicy: "no-referrer" });
  // Its page ran older code than the data (STALE_CODE) and was loaded again: once only.
  let staled = false;
  // A refresh asked before the page's first claim was answered (its `fresh`): the page held it
  // with that claim, which the host takes as "init", never fresh, or dropped it while the claim
  // ran. Asked again when the host did not run it.
  let claimed = false;
  let asked = null;
  // The lab's Data view asked for the next load to fail: this page's loads fail until it puts
  // or fails what it claimed.
  let failing = false;
  // The cards of one lab call as one instance; each is a frame of its own, with the lifecycle of
  // every plugin frame (frame-session.js). In no registry: what the plugin's real widgets are
  // told is not for a lab card, and the watchdog does not watch it.
  const session = frameSession({
    kind: "lab",
    entry: null,
    instance: () => lab.id,
    apiVersion: () => lab.manifest.apiVersion,
    send: (wire) => frame.contentWindow?.postMessage(wire, "*"),
    load: (src) => (frame.src = src),
    src: () => `${lab.src}?lab=${reload}&stale=1`,
    theme: () => env.vars(theme, fontSize),
    context: () => context(),
  });
  const { post } = session;
  const refreshBtn = h("button", { class: "ibtn w-refresh", title: t("Refresh"), onclick: () => post({ event: "refresh", data: "manual", fresh: true }) }, "↻");
  const err = h("div", { class: "w-err", hidden: true });
  const card = h("section", { class: `widget lab-card${small ? " head-hover" : ""}`, "data-status": "loading", "data-rows": String(rows), style: `width:${px[0]}px;height:${px[1]}px` },
    h("div", { class: "w-head" }, h("span", { class: "dot" }), h("span", { class: "t" }, lab.manifest.name), refreshBtn),
    err, frame);
  // As on the dashboard (main.js setStatus): bars while it has nothing to show, after a moment.
  card.append(cardBars(h, card));
  let drawn = false;

  // Its own fields of the context, over those every frame has (as a card's: seen, mode "card",
  // its manifest's apiVersion, which a preview was not told before).
  const context = () => {
    const inline = card.classList.contains("head-inline") && !card.classList.contains("head-hover");
    const title = card.querySelector(".w-head .t");
    const inset = inline ? [Math.ceil(title.getBoundingClientRect().right - card.getBoundingClientRect().left + 10), 40] : null;
    return { variant, fixed: true, cols, rows, px, inset, runner };
  };

  async function onMessage(e) {
    if (e.source !== frame.contentWindow) return;
    const m = e.data;
    if (!m || m.glyx !== 1) return;
    switch (m.type) {
      case "ready":
        session.hello(m);
        return;
      case "status": {
        // As on the dashboard: the dot, and a line under the title with the error, which says
        // when the data still shown is from.
        card.dataset.status = String(m.status);
        waitBars(card, !drawn && m.status === "loading" && !m.at);
        drawn ||= m.status !== "loading";
        // Worded as the dashboard words it (status-text.js): its day too when it is not today's
        // (data made a day old in the Data view).
        const at = Number(m.at) || null;
        card.toggleAttribute("data-stale", m.status === "ok" && m.stale === true && !!at);
        err.hidden = m.status !== "error";
        err.textContent = m.status !== "error" ? "" : errorText(m.message && String(m.message), at, env.locale);
        // A write refused for a full store: as the dashboard says it, without the way to Settings.
        if (m.status === "error" && (m.code === "QUOTA_EXCEEDED" || m.code === "TOO_LARGE")) err.textContent = t("Storage full: {message}. Nothing more is saved.", { message: String(m.message || m.code).replace(/[.\s]+$/, "") });
        card.title = m.status === "error" ? err.textContent : "";
        return;
      }
      case "stale":
        if (staled) return;
        staled = true;
        session.reload();
        return;
      case "slow": {
        // A render over 50 ms (§10.1): said on the card's title bar until the next draw of the lab.
        const head = card.querySelector(".w-head .t");
        const ms = Number(m.ms) || 0;
        head.textContent = t("{name} · render {ms} ms", { name: lab.manifest.name, ms });
        head.title = t("A render took {ms} ms (over 50 ms) for {what}", { ms, what: (m.changed || []).join(", ") });
        head.classList.add("lab-slow");
        return;
      }
      case "presence":
        // As on the dashboard, without the pills.
        if (m.presence === "alert") card.dataset.alert = m.level === "warn" ? "warn" : "error";
        else delete card.dataset.alert;
        return;
      case "overflow":
        // What still spills out after fitting (glyx-sdk.js auditFit): the Widget lab draws it
        // (lab.css), Add widget and the size tiles only keep it.
        markOverflow(card, m);
        if (card.dataset.status !== "error") card.title = card.dataset.overflow ? t("Spills out of its frame: {what}", { what: card.dataset.overflowAt }) : "";
        return;
      case "header":
        refreshBtn.hidden = m.refresh === false;
        card.classList.toggle("head-inline", m.inline === true);
        session.tellContext();
        return;
    }
    if (typeof m.id !== "number" || typeof m.method !== "string") return;
    // To the page that asked: one loaded since (STALE_CODE) numbers its calls from 1 again.
    // (A local named `asked` here used to hide the one above, so a refresh asked before the first
    // claim was never asked again as `fresh`, and the claim's answer ended in an error.)
    const frameId = session.frame;
    const answer = session.replier();
    const reply = (ok, body) => answer(ok ? { id: m.id, ok: true, result: body } : { id: m.id, ok: false, error: body });
    // A link, another package's command, a card placed: not a preview's to do (frame-calls.js).
    const refused = previewRefusal(m.method);
    if (refused) return reply(false, refused);
    if (data === "sample" && SAMPLE[m.method]) return reply(true, SAMPLE[m.method](m.args));
    // A lab card has no player (video.js plays on the dashboard's card): the page is told so, and
    // draws what it shows without one, rather than wait for a picture that never comes.
    if (m.method.startsWith("video.")) return reply(false, { code: "UNSUPPORTED", message: "host.video plays on the dashboard's card only" });
    // A source the host reads itself (svc/provided.rs) under Data: Sample or Error: the lab answers
    // for the host, which then never pushes its own readings to this card.
    const from = (m.method === "source.peek" || m.method === "source.claim") && OUTSIDE.has(m.args?.from) && m.args.from;
    if (from && (data === "error" || (data === "sample" && SAMPLE[from]))) {
      const read = data === "sample" ? { data: SAMPLE[from](m.args.args), at: Date.now(), error: null } : { data: null, at: null, error: { code: "NET_ERROR", message: "Widget lab: this call fails on purpose (Data: Error)", at: Date.now() } };
      return reply(true, { decision: "host", ...read, every: 0, next: null, runner: true });
    }
    if (OUTSIDE.has(m.method) && (data === "error" || failing)) return reply(false, { code: "NET_ERROR", message: `Widget lab: this call fails on purpose (${failing ? "Fail next load" : "Data: Error"})` });
    if (OUTSIDE.has(m.method) && data === "slow") await new Promise((r) => setTimeout(r, SLOW_MS));
    // The states its pages open, for the Data view.
    if (m.method === "state.load") for (const n of m.args?.names || []) (lab.states ||= new Map()).set(`${n.name}\n${n.key ?? ""}`, { name: n.name, key: n.key });
    if (m.method === "source.put" || m.method === "source.fail") failing = false;
    try {
      const result = await inOrder(frameId, m.method, () => invoke("plugin_call", { instanceId: lab.id, method: m.method, args: clean(m).args ?? null, frame: frameId }));
      if (m.method === "source.claim" && result?.decision === "run" && lab.failNext) {
        lab.failNext = false;
        failing = true;
      }
      reply(true, result);
      if (m.method === "source.claim" && !claimed) {
        claimed = true;
        if (asked != null && result?.decision !== "run") post({ event: "refresh", data: "manual", fresh: asked });
        asked = null;
      }
    } catch (error) {
      reply(false, error && typeof error === "object" ? error : { code: "INTERNAL", message: String(error) });
    }
  }
  addEventListener("message", onMessage);
  // State the lab instance wrote (its writes stay in the lab, bridge.rs), from any of its cards,
  // and what its sources loaded or failed (kept in memory for the lab, svc/source.rs).
  const unlisten = [
    listen("glyx:state", (e) => {
      if (session.ready && e.payload?.instance === lab.id) post({ event: "state", data: e.payload });
    }),
    listen("glyx:source", (e) => {
      if (session.ready && e.payload?.owner === lab.id) post({ event: "source", data: e.payload });
    }),
    // An alarm the lab instance set (host.alarm; kept in memory only).
    listen("glyx:alarm", (e) => {
      if (session.ready && e.payload?.instance === lab.id) post({ event: "alarm", data: { name: e.payload.name, at: e.payload.at } });
    }),
  ];
  function destroy() {
    removeEventListener("message", onMessage);
    for (const u of unlisten) u.then((stop) => stop()).catch(() => {});
    // What the card was loading goes to another card of the lab.
    session.close();
  }
  /** Loads its source again, as its refresh button does (`fresh`: past the host's caches), also when asked as the page starts. */
  const refresh = (fresh = true) => {
    if (session.ready) post({ event: "refresh", data: "manual", fresh });
    if (!claimed) asked = asked === true || fresh;
  };
  return { card, px, destroy, refresh };
}

/** "45 s", "12 min", "3 h", "2 d". */
function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
}

const bytes = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function seg(options, get, set, label) {
  const box = h("div", { class: "f-seg", role: "radiogroup", "aria-label": label, title: label });
  const sync = () => [...box.children].forEach((b, i) => b.setAttribute("aria-checked", String(options[i][0] === get())));
  for (const [v, text] of options) {
    box.append(h("button", { type: "button", role: "radio", onclick: () => { set(v); sync(); } }, text));
  }
  sync();
  return box;
}

