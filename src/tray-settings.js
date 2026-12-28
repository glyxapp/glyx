// Settings › Tray & pills (DESIGN.md §13): the value in the tray icon, and the floating pills and
// how they look. A page of app-settings.js (its `ctx`: { draft, orig, sources,
// build, previewLabel, keyOf, pickSource, sourceOptions, invoke, group, item, seg, select, slider,
// toggle }), saved with the panel's Save; every change shows on the real tray icon and pills at
// once (previewLabel). Each part opens with a picture drawn from what the tray and the pills show
// now (settings/mod.rs label_shown), asked again every few seconds while it is on screen.

import { h } from "./dom.js";
import { t } from "./i18n.js";

// Pill detail levels (label.overlay.detail); `notes` in older files maps onto them (app-settings.js).
const DETAIL = [
  ["minimal", t("Value only"), t("Just the big value, such as 29° or 11%.")],
  ["compact", t("Compact"), t("Values and bars with one line of text, without the dimmed notes.")],
  ["full", t("Full"), t("Everything the widget sends, notes such as reset times included.")],
  ["hover", t("Full on hover"), t("Compact, and everything while the mouse is over the pill.")],
];
const CORNERS = [["top-left", t("Top left")], ["top-right", t("Top right")], ["bottom-left", t("Bottom left")], ["bottom-right", t("Bottom right")]];
const srcOf = (p) => (typeof p === "string" ? p : p.source);
/** The pill that shows whichever of its `from` matters most now (config.rs SMART_PILL). */
const SMART = "@smart";
/** What a new smart pill chooses from, when it is on the dashboard, the most pressing first. */
const SMART_FIRST = ["glyx.claude-code", "glyx.timer", "glyx.agenda", "glyx.mic-camera", "glyx.media", "glyx.claude-usage", "glyx.chatgpt-usage"];
// What label_shown answered last, so a page built again draws the values at once; when the tray's
// source was last changed here, to tell a value still on its way from one that is not coming.
let shown = { tray: null, pills: {} };
let trayPicked = 0;
const WAIT_MS = 6000;

/** The widget a source belongs to, by its name on the dashboard ("Markets"). */
const widgetOf = ({ sources, keyOf }, src) => sources.find((y) => y.key === keyOf(src))?.label.split(" · ")[0] ?? t("Its widget");

/** A widget's channel by its name ("RAM"), a service by its label, one not on the dashboard as written. */
const shortName = ({ sources, keyOf }, src) => {
  if (src === SMART) return t("Smart pill");
  const x = sources.find((y) => y.key === keyOf(src));
  return x ? x.short ?? x.label : String(src).split("#").pop();
};

/**
 * Draws `box` now and again every few seconds from label_shown while it is on the page; stops
 * once it has left it (another page, Settings closed) or never got there (a search result).
 */
function live(box, ctx, draw) {
  draw();
  let seen = false, ticks = 0;
  const ask = () => read(ctx).then(() => box.isConnected && draw());
  ask();
  const timer = setInterval(() => {
    if (box.isConnected) seen = true;
    else if (seen || ++ticks > 3) return clearInterval(timer);
    ask();
  }, 2000);
}

const read = (ctx) => ctx.invoke("label_shown").then((s) => { shown = { tray: s?.tray ?? null, pills: s?.pills ?? {} }; }, () => {});

/**
 * After a change: once the draft is shown for real (previewLabel), asked again every 400 ms for a
 * few seconds, so a value its widget sends at once is drawn at once, not at the next 2 s round.
 * A newer change (the opacity slider dragged) takes over from the one before.
 */
let asking = 0;
function afterPreview(ctx, draw) {
  const mine = ++asking, from = Date.now();
  // A little past WAIT_MS, so the picture says it when the wait is over.
  const ask = () => mine === asking && read(ctx).then(() => {
    draw();
    if (Date.now() - from < WAIT_MS + 400) setTimeout(ask, 400);
  });
  ctx.previewLabel().then(ask, ask);
}

/**
 * Settings › Tray & pills: the value in the tray icon, then the pills, each part under its name.
 * The parts' ids (`as-part-tray`, `as-part-pills`) are where Settings opens for the pages they
 * were once (app-settings.js `go`).
 */
export function labelPage(ctx) {
  return [h("h4", { class: "as-part", id: "as-part-tray" }, t("Tray icon")), ...trayPage(ctx),
    h("h4", { class: "as-part", id: "as-part-pills" }, t("Pills")), ...pillsPage(ctx)];
}

function trayPage(ctx) {
  const { draft, orig, sources, keyOf, pickSource, sourceOptions, group, item, select } = ctx;
  const box = h("div", { class: "tp-pv" });
  const draw = () => trayPicture(box, ctx);
  live(box, ctx, draw);
  const out = [box];
  if (!sources.length) out.push(h("p", { class: "as-hint" }, t("No widget on your dashboard can show a label yet. Weather, System, Claude usage and ChatGPT usage can.")));
  out.push(group(null, null,
    item(t("Value in the tray"), t("A short value, such as 29°, in place of the Glyx icon. The icon holds one value; hover it for the details."),
      select([["", t("None, Glyx icon only")], ...sourceOptions(draft.label.tray)], keyOf(draft.label.tray) ?? "", (v) => {
        draft.label.tray = v ? pickSource(v, orig.label.tray) : undefined;
        // The value shown was the last source's: none until the new one's comes.
        shown.tray = null;
        trayPicked = Date.now();
        draw();
        afterPreview(ctx, draw);
      }))));
  return out;
}

/**
 * The end of the taskbar, larger than life: the arrow to hidden icons, the Glyx icon as Windows
 * gets it (label.rs draw_icon: the text, a "%" dropped past two characters, a bar under it in the
 * level's colour), the other icons and the clock; over it, its tooltip.
 */
function trayPicture(box, ctx) {
  const src = ctx.draft.label.tray;
  const label = src ? shown.tray : null;
  const name = src ? shortName(ctx, src) : null;
  let icon;
  // Nothing to draw (no source, or no value yet): the Glyx icon, as on the real tray.
  if (!label || (!label.text && label.progress == null)) icon = h("span", { class: "tr-icon tr-glyx", title: "Glyx" }, h("i", {}));
  else {
    const s = label.text || "";
    const text = [...s].length > 2 ? s.replace(/%$/, "") : s;
    icon = h("span", { class: `tr-icon tr-value lv-${label.level || "ok"}` }, h("b", {}, text),
      label.progress == null ? "" : h("i", { class: "tr-bar", style: `--p:${Math.max(0, Math.min(100, label.progress))}%` }));
  }
  const tip = label?.tooltip || label?.sub || label?.text || "Glyx";
  const now = new Date();
  const bar = h("div", { class: "tr-bar-os" },
    h("span", { class: "tr-up" }, "⌃"),
    h("span", { class: "tr-slot" }, h("span", { class: "tr-tip" }, tip), icon),
    h("span", { class: "tr-sys" }, h("i", { class: "tr-wifi" }), h("i", { class: "tr-vol" })),
    h("span", { class: "tr-clock" }, h("span", {}, now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })), h("span", {}, now.toLocaleDateString())));
  const say = !src
    ? [t("The plain Glyx icon."), t("Pick a value below to show it in the icon instead, such as the temperature or how much of a quota is used.")]
    : label?.text
      ? [t("Shows {name}: {value} now.", { name, value: label.text }),
        t("Windows draws tray icons small, so only a few characters fit; the tooltip has the rest.")]
      : Date.now() - trayPicked < WAIT_MS
        ? [t("Waiting for {name}…", { name }),
          t("The icon stays the Glyx one until its widget sends a value; a widget on another page starts in the background for it.")]
        : [t("No value from {name} yet.", { name }),
          t("{widget} has not sent one for it since Glyx started. It sends it with its next update; the refresh button on its card asks for one now.",
            { widget: widgetOf(ctx, src) })];
  box.replaceChildren(h("div", { class: "tr-screen" }, bar),
    h("div", { class: "tp-legend" }, h("p", {}, h("b", {}, say[0]), say[1]),
      h("p", { class: "tp-live" }, t("The real tray icon changes as you pick. Save keeps it, Cancel puts back what was there."))));
}

function pillsPage(ctx) {
  const { draft, sources, build, keyOf, pickSource, sourceOptions, group, item, seg, select, slider, toggle } = ctx;
  const ov = draft.label.overlay;
  const out = [];
  const box = h("div", { class: "tp-pv" });
  const draw = () => pillsPicture(box, ctx);
  // The picture follows each change; one that moves rows builds the page again.
  const change = (fn, rebuild) => (v) => {
    fn(v);
    if (rebuild) build();
    else draw();
    afterPreview(ctx, draw);
  };
  live(box, ctx, draw);
  out.push(box);
  if (!sources.length) out.push(h("p", { class: "as-hint" }, t("No widget on your dashboard can show a label yet. Weather, System, Claude usage and ChatGPT usage can.")));

  const levelName = Object.fromEntries(DETAIL.map(([v, label]) => [v, label]));
  const ps = draft.label.pills;
  const move = (i, j) => change(() => { [ps[i], ps[j]] = [ps[j], ps[i]]; }, true);
  const pills = ps.map((p, i) => {
    const source = srcOf(p);
    const detail = typeof p === "string" ? "" : p.detail ?? "";
    const smart = source === SMART;
    const set = (src, d) => {
      ps[i] = smart ? { source: SMART, ...(d ? { detail: d } : {}), from: p.from ?? [] } : d ? { source: src, detail: d } : src;
    };
    const row = h("div", { class: "as-row as-pill" },
      h("span", { class: "as-pill-n", "aria-hidden": "true" }, String(i + 1)),
      smart ? h("span", { class: "as-pill-smart" }, t("Smart pill")) : select(sourceOptions(source), keyOf(source), change((v) => set(pickSource(v, source), detail))),
      select([["", t("Default · {level}", { level: levelName[ov.detail] })], ...DETAIL.map(([v, label]) => [v, label])], detail, change((v) => set(source, v))),
      h("button", { class: "f-btn", title: t("Move up"), "aria-label": t("Move up"), disabled: i === 0, onclick: move(i, i - 1) }, "↑"),
      h("button", { class: "f-btn", title: t("Move down"), "aria-label": t("Move down"), disabled: i === ps.length - 1, onclick: move(i, i + 1) }, "↓"),
      h("button", { class: "f-btn", title: t("Remove pill"), "aria-label": t("Remove pill"), onclick: change(() => { ps.splice(i, 1); }, true) }, "✕"));
    return smart ? [row, smartRow(ctx, p.from ?? [], change((from) => { ps[i] = { ...(typeof p === "string" ? { source: SMART } : p), from }; }, true))] : [row];
  }).flat();
  // Adding names what to show at once, rather than adding the first free one to be changed after.
  const unused = sources.filter((x) => !ps.some((p) => keyOf(srcOf(p)) === x.key));
  const add = h("select", { class: "f-input as-add-pick", "aria-label": t("Add a pill") },
    h("option", { value: "" }, t("+ Add a pill…")), ...unused.map((x) => h("option", { value: x.key }, x.label)));
  if (sources.length > 1 && !ps.some((p) => srcOf(p) === SMART)) add.append(h("option", { value: SMART }, t("Smart pill: the one that matters now")));
  const adding = (v) => (v === SMART ? { source: SMART, from: smartStart(sources) } : v);
  add.onchange = () => add.value && change(() => { ps.push(adding(add.value)); }, true)();
  out.push(group(null, t("Small labels that stay above other apps, one value each. The first one sits in the start corner, the next ones stack away from it."),
    // With none yet, the picture above says so: the list shows only Add, or the line when there
    // is nothing to add either.
    ...(pills.length ? [h("div", { class: "as-row as-pill as-head" }, h("span", {}, t("Shows")), h("span", {}, t("Detail"))), ...pills]
      : add.options.length > 1 ? [] : [h("div", { class: "as-row as-empty" }, t("No pills yet."))]),
    add.options.length > 1 ? h("div", { class: "as-row as-add" }, add) : ""));

  if (ps.length) {
    out.push(group(t("Style"), null,
      item(t("Default detail"), ...seg(DETAIL, ov.detail, change((v) => { ov.detail = v; }, true))),
      item(t("Start corner"), t("Where pills appear until you drag them somewhere else. You can also click a corner in the picture above."),
        select(CORNERS, ov.corner, change((v) => { ov.corner = v; }))),
      item(t("Opacity"), null, slider(30, 100, Math.round(ov.opacity * 100), "%", change((v) => { ov.opacity = v / 100; }))),
      item(t("Hide during full-screen apps"), t("Games, presentations and full-screen video."),
        toggle(ov.hideFullscreen, change((v) => { ov.hideFullscreen = v; }))),
      item(t("Hide from screenshots and screen sharing"), null, toggle(ov.hideFromCapture, change((v) => { ov.hideFromCapture = v; })))));
  }
  return out;
}

/** The sources of a new smart pill: those of SMART_FIRST there are, else the first three. */
function smartStart(sources) {
  const found = SMART_FIRST.map((id) => sources.find((x) => x.plugin === id && !x.channel)).filter(Boolean);
  return (found.length ? found : sources.slice(0, 3)).map((x) => x.key);
}

/** Under the smart pill: what it chooses from, in order, each to take out or move ahead, and one more to add. */
function smartRow(ctx, from, set) {
  const { sources, keyOf } = ctx;
  const chips = from.map((src, i) => {
    const name = shortName(ctx, src);
    const ahead = t("Move {name} ahead", { name });
    return h("span", { class: "as-smart-chip" },
      i ? h("button", { type: "button", title: ahead, "aria-label": ahead, onclick: () => set(from.with(i - 1, src).with(i, from[i - 1])) }, "‹") : "",
      h("span", {}, name),
      h("button", { type: "button", title: t("Take {name} out", { name }), "aria-label": t("Take {name} out", { name }), onclick: () => set(from.filter((_, j) => j !== i)) }, "✕"));
  });
  const left = sources.filter((x) => !from.some((src) => keyOf(src) === x.key));
  const add = h("select", { class: "f-input as-add-pick", "aria-label": t("Add a value to the smart pill") },
    h("option", { value: "" }, t("+ Add a value…")), ...left.map((x) => h("option", { value: x.key }, x.label)));
  add.onchange = () => add.value && set([...from, add.value]);
  return h("div", { class: "as-row as-smart" },
    h("p", { class: "as-hint" },
      t("Shows one of these at a time: what waits for you first, then what is under way, then what comes up. Of two that matter as much, the one further left.")),
    h("div", { class: "as-smart-chips" }, ...chips, left.length ? add : ""));
}

/**
 * A pill as overlay/mod.rs draws it, from what its widget sent: rows (name, bar, value, note)
 * when it has them, else the big text with the lines under it and a bar; `detail` leaves out
 * what that level leaves out. Shapes stand for the value until one has come.
 */
function pillFace(label, detail, name) {
  const lv = (l) => `lv-${l || "ok"}`;
  const meter = (p, l) => (p == null ? "" : h("i", { class: `tp-meter ${lv(l)}`, style: `--p:${Math.max(0, Math.min(100, p))}%` }));
  const icon = label?.icon ? h("img", { class: "tp-img", src: label.icon, alt: "" }) : h("i", { class: "tp-ico" });
  if (!label) {
    return [h("i", { class: "tp-ico" }), h("b", { class: "tp-val tp-skel" }),
      detail === "minimal" ? "" : h("span", { class: "tp-txt" }, h("span", { class: "tp-name" }, name), h("i", { class: "tp-meter" }))];
  }
  if (label.rows?.length) {
    if (detail === "minimal") return [icon, h("b", { class: "tp-big" }, label.rows[0].value)];
    return [icon, h("span", { class: "tp-rows" }, ...label.rows.map((r) => h("span", { class: "tp-row" },
      h("span", { class: "tp-rname" }, r.name), meter(r.progress, r.level), h("b", {}, r.value),
      detail === "full" ? h("span", { class: "tp-note" }, r.note || "") : "")))];
  }
  const lines = (label.sub || "").split("\n").filter(Boolean);
  const keep = detail === "minimal" ? [] : detail === "full" ? lines : lines.slice(0, 1);
  return [icon, label.text ? h("b", { class: "tp-big" }, label.text) : "",
    keep.length || (detail !== "minimal" && label.progress != null)
      ? h("span", { class: "tp-txt" }, ...keep.map((l) => h("span", { class: "tp-line" }, l)), detail === "minimal" ? "" : meter(label.progress, label.level))
      : ""];
}

/**
 * A small picture of the screen: the pills stacked from their start corner, each as detailed as
 * set and as see-through as the opacity, with what they show now. A click on a corner makes it
 * the start corner.
 */
function pillsPicture(box, ctx) {
  const { draft, build, previewLabel } = ctx;
  const ov = draft.label.overlay;
  const ps = draft.label.pills;
  const pills = ps.map((p) => {
    const level = (typeof p === "string" ? null : p.detail) || ov.detail;
    // Full on hover is compact until the mouse is over it.
    const face = level === "hover" ? "compact" : level;
    const name = shortName(ctx, srcOf(p));
    return h("div", { class: "tp-pill", "data-detail": face, title: name }, ...pillFace(shown.pills[srcOf(p)] ?? null, face, name));
  });
  const corner = (CORNERS.find(([c]) => c === ov.corner)?.[1] ?? t("Bottom right")).toLowerCase();
  const corners = ps.length ? CORNERS.map(([c, name]) => h("button", {
    type: "button", class: "tp-corner", "data-c": c, role: "radio", "aria-checked": String(ov.corner === c),
    "aria-label": t("Start corner: {corner}", { corner: name.toLowerCase() }), title: t("Start at the {corner}", { corner: name.toLowerCase() }),
    onclick: () => { ov.corner = c; previewLabel(); build(); },
  })) : [];
  const screen = h("div", { class: "tp-screen", "data-corner": ov.corner, style: `--pill-o:${ov.opacity}` },
    h("div", { class: "tp-corners", role: "radiogroup", "aria-label": t("Start corner") }, ...corners),
    h("div", { class: "tp-stack" }, ...(pills.length ? pills : [h("div", { class: "tp-pill tp-ghost" })])),
    h("div", { class: "tp-taskbar" }, h("i", { class: "tp-clock" })));
  const n = ps.length;
  box.replaceChildren(screen, h("div", { class: "tp-legend" },
    h("p", {}, h("b", {}, !n ? t("No pills yet") : n === 1 ? t("One pill, from the {corner}", { corner }) : t("{n} pills, from the {corner}", { n, corner })), n
      ? t("They float over other apps. Click another corner of the picture to start them there, or drag a pill on your screen to put it anywhere.")
      : t("Add one below to keep a value in sight over other apps.")),
    h("p", { class: "tp-live" }, t("Your screen shows each change as you make it. Save keeps them, Cancel puts back what was there."))));
}
