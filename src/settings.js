// Widget settings (docs/settings.md §7.3–7.4): the settings drawer, the "Add widget" picker and
// quick saves such as drag-to-resize. Every change is previewed on the dashboard first and saved
// with `settings_apply` as small patches against the revision of glyx.yml that was read.

import { renderForm } from "./form.js";
import { keptHere, onlyHere } from "./device-options.js";
import { equal, text, allText } from "./text.js";
import { chooseSize } from "./add-size.js";
import { customSize } from "./custom-size.js";
import { previewCard } from "./lab.js";
import { bySize, CELLS, GAP, heightClass, layoutsOf, nearestShape, rowsPx, sizeLimits, tierLabel, widgetCells, widgetRows, widthClass } from "./grid.js";
import { hasWidget, loadCatalog, previewSrc, sourceLink, uninstallButton } from "./gallery.js";
import { h, icon as svgIcon, trapFocus, categoryIcon, holdHeight } from "./dom.js";
import { modal, ask } from "./dialog.js";
import { read, commit, edit, takenIds, ownerOf, usesOf, removeWidget } from "./config.js";
import { appAt } from "./apps.js";
import { placeable, placeAgain, againList, pageName, cardOn } from "./widget-again.js";
import { t } from "./i18n.js";
import { permissionsLink } from "./access-settings.js";

const DURATION = /^(0|\d+(ms|s|m|h|d))$/;
/** What the size pickers call a plugin's three main layouts (manifest size.layouts). */
const LAYOUT_NAMES = { standard: t("Standard"), medium: t("Medium"), minimal: t("Minimal") };
/** Accent presets that read well on both themes, in app and widget settings; any other color comes from the picker. */
export const ACCENTS = ["#7aa2f7", "#2ac3de", "#41b883", "#e0a43a", "#f7768e", "#bb9af7"];
const DRAWER_TAB = "glyx.widgetSettings.tab";
let uid = 0;
let current = null;
/** The last packs_list (docs/packs.md): what each option value of a widget downloads. */
let packCache = null;

/**
 * What the dashboard lets these screens do.
 * @typedef {{ invoke: Function, reloadWidget(id: string): void, setTitle(id: string, t: string): void,
 *   preview(id: string, look: object | null): void, notify(message: string): void,
 *   pageIndex(): number, afterReload(fn: () => void): void }} Env
 */

/**
 * Opens the settings drawer of widget `id`. A drawer open on another widget closes first, saving
 * its changes (docs/settings.md §7.3), unless they cannot be saved yet.
 * `opts.setup`: opened for a widget just added that needs setup, at its first required option.
 * @param {string} id widget instance id @param {Env} env @param {{ setup?: boolean }} [opts]
 */
export async function openWidgetSettings(id, env, opts = {}) {
  await current?.done();
  if (current) return;
  const s = await read(env);
  if (s && !current) current = drawer(id, s, env, opts); // not a second one, asked for while this one read the file
}

/**
 * Saves a change to one widget, or a mini app's own instance (`apps:`, apps.js appAt), without opening
 * the drawer. `build(base, widget)` returns the patches; an empty list saves nothing. Resolves to true
 * when saved (or nothing to save). `quick`: a widget's own small edit (host.config.patch), its config backups coalesced.
 */
export function saveWidget(id, build, env, quick = false, pi = null) {
  // On CONFLICT the patches are built again on the widget as it is now (config.js edit): `build`
  // reads only the widget, so a save just before (a resize let go a moment ago) is kept, not refused.
  // With `pi`, its card on that page: one placed again there has a size of its own (docs/profiles.md §6.3).
  return edit(env, (s) => {
    const again = pi === null ? null : usesOf(s, id).find((u) => u.pi === pi);
    const at = again || locate(s, id) || appAt(s.config, id);
    const ops = at ? build(at.base, at.widget) : null;
    if (ops?.length && !again && at.widget.id === undefined) ops.push({ op: "set", path: `${at.base}/id`, value: id });
    return ops;
  }, { quick });
}

/** Picker for a new widget on page `pi`: any plugin, blank, from a preset or from the gallery. It goes where it fits. */
export async function openAddWidget(pi, env, query = "") {
  const s = await read(env);
  if (!s || document.querySelector(".aw-modal")) return; // asked for twice (a double click): one picker
  const page = s.config?.pages?.[pi];
  if (!page) return env.notify(t("glyx.yml does not match the dashboard; reload it first."));
  const where = page.name ? t("To {page}", { page: page.name }) : "";
  // A widget of another page, shown here too (docs/profiles.md §6.3).
  const again = { items: placeable(s, pi), pick: (id) => placeAgain(env, id, pi) };
  pickWidget(s, takenIds(s), async (picked) => {
    // Then its size, with the widget running at it (add-size.js); Back leaves it out.
    const widget = await chooseSize(picked, s, pi, env);
    if (!widget) return;
    // glyx.yml changed while the picker was open: still added, while its page has its name and the id is free.
    const ok = await edit(env, (now) => {
      const there = now.config?.pages?.[pi];
      if (there?.name !== page.name || (now !== s && takenIds(now).includes(widget.id))) return env.notify(t("glyx.yml changed in the meantime: add the widget again.")), false;
      return [there.widgets ? { op: "insert", path: `/pages/${pi}/widgets/-`, value: widget } : { op: "set", path: `/pages/${pi}/widgets`, value: [widget] }];
    }, { from: s });
    // Done once added: its title is the plugin's name (or the setup's) and its options the
    // defaults. The drawer opens only when a required option still needs filling, at that field.
    if (ok) env.afterReload(() => env.statusOf?.(widget.id) === "setup" && openWidgetSettings(widget.id, env, { setup: true }));
  }, where, env, query, again);
}

// Categories of the "Add widget" picker, in sidebar order: a manifest's `category` names one;
// any other value, or none, lands in "Other". A gallery setup whose plugin is not installed goes
// by its tags (TAG_CATEGORY).
const CATEGORIES = [
  ["time", t("Time"), "w-clock"],
  ["news", t("News and feeds"), "w-news"],
  ["data", t("Markets and weather"), "w-chart"],
  ["system", t("System and AI"), "w-cpu"],
  ["productivity", t("Productivity"), "w-checklist"],
  ["other", t("Other"), "grid"],
];
const TAG_CATEGORY = { time: "time", focus: "productivity", news: "news", dev: "news", finance: "data", weather: "data", ai: "system", system: "system" };
const FROM = [["all", t("All")], ["installed", t("Installed")], ["gallery", t("From glyx.org")]];
const PICK_CAT = "glyx.addWidget.category";

/**
 * Add widget (docs/settings.md §7.5): every widget there is to add, installed or from the gallery
 * on glyx.org, one card per plugin. A card shows the plugin running (a lab instance, lab.js
 * previewCard), its name and what it does, and its ready-made setups as chips: the plugin's own
 * presets, and the gallery's widgets for it (◆). Pointing at a chip shows that setup in the
 * preview, live for a preset and the gallery's screenshot for a gallery widget; clicking it adds
 * it, and Add adds the plugin with its default options. `onPick(widget)` gets the new widget for
 * glyx.yml, with an `id` that is not in `taken`. A gallery widget whose plugin is not installed
 * offers to install its widget source, through the import summary as the Gallery does. `where`
 * says where it goes, under the title. `env`: settingsEnv (invoke, cellPx, lab).
 */
export function pickWidget(s, taken, onPick, where = "", env = null, initialQuery = "", again = null) {
  const used = new Set(taken);
  // A preset's and a plugin's text may be { en, vi }: shown in the system's language, searched in every one (`find`: the manifest's `texts`, a catalog's from gallery.js localize).
  const own = (p) => ({ name: text(p.name), description: text(p.description), find: [allText(p.name), allText(p.description)].join(" "), preset: p });
  /** One per plugin: { pid, m, cat, installed, setups: [{ name, description, preset } | { name, description, item }], source } */
  // Only packages with a widget: a pet or a plugin is not put on a page (docs/extension-kinds.md §2).
  const entries = Object.entries(s.plugins)
    .filter(([, m]) => hasWidget(m.kinds))
    .map(([pid, m]) => ({ pid, m, find: [allText(m.texts?.name), allText(m.texts?.summary), allText(m.texts?.description)].join(" "), cat: CATEGORIES.some(([k]) => k === m.category) ? m.category : "other", installed: true, setups: (m.presets || []).map(own) }));
  let canInstall = false;
  /** gallery_installed's plugins: { version, builtin, used } by id. */
  let have = {};
  /** The catalog's widget sources, once read: an uninstalled card can offer its own again. */
  let sources = [];
  let catalogNote = t("Loading setups from glyx.org…");
  let cat = "all";
  try {
    const saved = localStorage.getItem(PICK_CAT);
    if (CATEGORIES.some(([k]) => k === saved)) cat = saved;
  } catch {}
  let from = "all";
  let query = "";
  /** Live previews made so far, let go of when the picker closes. */
  const previews = [];
  let closed = false;
  const side = h("nav", { class: "aw-side", "aria-label": t("Categories") });
  const list = h("div", { class: "aw-list" });
  const main = h("div", { class: "aw-main" });
  const note = h("p", { class: "aw-note" });
  const search = h("input", { class: "aw-q", type: "search", placeholder: t("Search widgets and setups"), "aria-label": t("Search widgets and setups") });
  search.oninput = () => {
    query = search.value.trim().toLowerCase();
    draw();
  };
  const fromSeg = h("div", { class: "f-seg aw-from-seg", role: "radiogroup", "aria-label": t("From") }, ...FROM.map(([k, label]) => h("button", {
    type: "button", role: "radio", "aria-checked": String(k === from),
    onclick: (e) => {
      from = k;
      for (const b of fromSeg.children) b.setAttribute("aria-checked", String(b === e.currentTarget));
      draw();
    },
  }, label)));
  // Cards start their live preview once scrolled into view.
  const seen = new IntersectionObserver((hits) => {
    for (const hit of hits) {
      if (!hit.isIntersecting) continue;
      seen.unobserve(hit.target);
      hit.target.show?.(null);
    }
  }, { root: list, rootMargin: "120px" });

  const close = modal(t("Add widget"), (body) => {
    const box = body.parentElement;
    box.classList.add("aw-modal");
    if (where) box.querySelector(".d-head>div").append(h("p", { class: "aw-where" }, where));
    body.classList.add("aw");
    main.append(h("div", { class: "aw-bar" },
      h("label", { class: "aw-search" }, svgIcon("search"), search, h("kbd", {}, "/")), fromSeg), note, list);
    body.append(side, main);
    box.addEventListener("keydown", (e) => {
      if (e.key === "/" && e.target !== search) (e.preventDefault(), search.focus());
    });
  }, () => {
    closed = true;
    seen.disconnect();
    for (const pv of previews.splice(0)) pv.destroy();
  });
  if (initialQuery) query = (search.value = initialQuery).toLowerCase();
  draw();
  search.focus();
  loadGallery();

  /** Adds the gallery's widgets to the cards of their plugins, and cards for plugins not installed. */
  async function loadGallery() {
    let catalog, installed;
    try {
      // What is installed is known offline too: it says which cards can be uninstalled.
      installed = await env.invoke("gallery_installed");
      have = installed?.plugins || {};
      canInstall = !!installed?.canInstall;
    } catch {}
    try {
      catalog = await loadCatalog();
    } catch {
      catalogNote = t("Cannot reach glyx.org; showing your installed widgets.");
      return !closed && draw();
    }
    if (closed) return;
    sources = (catalog.sources || []).filter((x) => hasWidget(x.kinds));
    catalogNote = "";
    for (const item of catalog.widgets || []) {
      let e = entries.find((x) => x.pid === item.plugin);
      // A setup of an installed package without a widget, or of a listed one: not for a page.
      if (!e && (s.plugins[item.plugin] || (catalog.sources || []).some((x) => x.id === item.plugin && !hasWidget(x.kinds)))) continue;
      if (!e) {
        const source = sources.find((x) => x.id === item.plugin) || null;
        const tag = (item.tags || []).find((g) => TAG_CATEGORY[g]);
        e = { pid: item.plugin, m: { name: item.pluginName || source?.name || item.plugin, summary: source?.summary, description: source?.description || "" }, find: [item.find, source?.find].filter(Boolean).join(" "),
          cat: tag ? TAG_CATEGORY[tag] : "other", installed: false, setups: [], source };
        entries.push(e);
      }
      e.setups.push({ name: item.name, description: item.description || "", find: item.find || "", item });
    }
    draw();
  }

  /** The setups a card shows under the source filter. */
  function setupsOf(e) {
    if (from === "installed") return e.setups.filter((x) => x.preset);
    if (from === "gallery") return e.setups.filter((x) => x.item);
    return e.setups;
  }

  function shown(e) {
    if (from === "installed" && !e.installed) return false;
    if (from === "gallery" && !e.setups.some((x) => x.item)) return false;
    if (!query) return true;
    return [e.m.name, e.m.description, e.find || "", ...setupsOf(e).flatMap((x) => [x.name, x.description, x.find || ""])].join(" ").toLowerCase().includes(query);
  }

  function draw() {
    // The cards are made again: their previews go with them.
    seen.disconnect();
    for (const pv of previews.splice(0)) pv.destroy();
    const visible = entries.filter(shown).sort((a, b) => b.installed - a.installed || a.m.name.localeCompare(b.m.name));
    const cats = CATEGORIES.filter(([k]) => entries.some((e) => e.cat === k));
    const count = (k) => visible.filter((e) => k === "all" || e.cat === k).length;
    const others = again?.items.length ? [["again", t("On other pages"), "grid"]] : [];
    if (cat !== "all" && !cats.some(([k]) => k === cat) && !others.length) cat = "all";
    side.replaceChildren(h("div", { class: "aw-label" }, t("Widgets")),
      ...[["all", t("All widgets"), "grid"], ...cats].map(([k, label, ic]) => h("button", {
        type: "button", class: `aw-cat aw-c-${k}${count(k) ? "" : " none"}`, "aria-current": String(k === cat),
        onclick: () => {
          cat = k;
          try { localStorage.setItem(PICK_CAT, k); } catch {}
          draw();
        },
      }, categoryIcon(k, CATEGORIES.findIndex(([c]) => c === k) + 1), label, h("span", { class: "aw-n" }, String(count(k))))),
      ...others.map(([k, label, ic]) => h("button", { type: "button", class: "aw-cat aw-c-again", "aria-current": String(k === cat), onclick: () => ((cat = k), draw()) },
        h("span", { class: "aw-dot" }, svgIcon(ic)), label, h("span", { class: "aw-n" }, String(again.items.length)))),
      h("div", { class: "aw-disc" }, h("div", { class: "aw-label" }, t("More in the Gallery")),
        ...[["templates", t("Page templates"), "store"], ["sources", t("More widgets"), "plus"]].map(([tab, label, ic]) => h("button", {
          type: "button", class: "aw-cat", title: t("Opens the Gallery"), onclick: () => gallery(tab),
        }, h("span", { class: "aw-dot" }, svgIcon(ic)), label, h("span", { class: "aw-n" }, svgIcon("out"))))));
    note.textContent = note.title = catalogNote || t("Chips are ready-made setups: the widget's own, and ◆ from glyx.org. Point at one to see it; click it to add it.");

    if (cat === "again") return (note.textContent = ""), list.replaceChildren(...againList(again.items, query, (id) => (close(), again.pick(id))));
    const groups = (cat === "all" ? cats : cats.filter(([k]) => k === cat))
      .map(([k, label, ic]) => [label, ic, visible.filter((e) => e.cat === k)])
      .filter(([, , es]) => es.length);
    if (!groups.length) {
      list.replaceChildren(h("div", { class: "aw-empty" }, h("b", {}, query ? t("No widget matches “{query}”", { query: search.value.trim() }) : t("No widgets here")),
        h("span", {}, from === "installed" ? t("Try All to see the setups on glyx.org too.") : t("Page templates and more widgets are in the Gallery."))));
      return;
    }
    list.replaceChildren(...groups.flatMap(([label, ic, es]) => [
      cat === "all" ? h("div", { class: "aw-sec" }, svgIcon(ic), label) : null,
      h("div", { class: "aw-cards" }, ...es.map(card)),
    ].filter(Boolean)));
    list.scrollTop = 0;
  }

  function card(e) {
    const setups = setupsOf(e);
    const ours = setups.filter((x) => x.item).length;
    const stage = h("div", { class: "aw-pv" });
    const desc = h("p", { title: e.m.summary || e.m.description?.length > 140 ? e.m.description : null }, ...mark(e.m.summary || e.m.description || "")); // the whole of it on hover
    const what = h("span", { class: "aw-what" });
    const err = h("span", { class: "aw-err" });
    const fromText = !e.installed
      ? t("Not installed · {name} is on glyx.org", { name: e.m.name })
      : ours ? (ours > 1 ? t("Installed · {n} setups from glyx.org", { n: ours }) : t("Installed · one setup from glyx.org")) : t("Installed");
    const add = e.installed
      ? h("button", { type: "button", class: "btn small primary", title: t("Add {name} with its default options", { name: e.m.name }), onclick: () => pick(e.pid, null) }, svgIcon("plus"), t("Add"))
      : h("button", { type: "button", class: "btn small", disabled: !(e.source && canInstall),
        title: e.source ? "" : t("It is not in the gallery"), onclick: () => install(e) }, canInstall || !e.source ? t("Install…") : t("Needs Glyx Advanced"));
    const el = h("article", { class: `gal-card aw-card aw-c-${e.cat}` },
      stage,
      h("div", { class: "gal-body" },
        h("h3", {}, h("button", { type: "button", class: "pd-open", title: t("Details"), onclick: () => detail(e.pid, { env, onAdd: addSetup, onInstall: () => install(e) }) },
          ...mark(e.m.name)), h("small", {}, CATEGORIES.find(([k]) => k === e.cat)?.[1] || "")),
        desc,
        h("div", { class: `aw-src${e.installed ? (ours ? " aw-glyx" : "") : " need"}` }, fromText),
        setups.length ? h("div", { class: "aw-chips" }, ...setups.map((x) => chip(x))) : "",
        h("div", { class: "gal-actions" }, what, err, removeBtn(e, err), add)));
    const idle = () => (what.textContent = !e.installed ? t("Install its source to add these") : setups.some((x) => x.preset || x.item) ? t("Add it blank, or pick a setup above") : t("With its default options"));
    idle();

    /** Shows `setup` (null: the plugin itself) in the preview. Made once each, then kept. */
    const made = new Map();
    let current, leaving = 0; // off a chip the preview goes back 120 ms later: the gap to the next one does not flash the plugin
    el.show = (setup) => {
      const key = (current = setup ? setups.indexOf(setup) + 1 : 0);
      holdHeight(desc, !!setup); // the chips stay under the pointer (they flickered)
      desc.replaceChildren(...mark(setup ? setup.description || e.m.summary || e.m.description || "" : e.m.summary || e.m.description || ""));
      if (setup) what.textContent = setup.item ? t("“{name}” from glyx.org", { name: setup.name }) : `“${setup.name}”`;
      else idle();
      for (const [k, v] of made) v.hidden = k !== key;
      if (made.has(key)) return;
      const slot = h("div", { class: "aw-pv-in" });
      made.set(key, slot);
      stage.append(slot);
      fill(slot, e, setup || (e.installed ? null : setups.find((x) => x.item) || null)).then(() => (slot.hidden = current !== key));
    };
    seen.observe(el);
    return el;

    function chip(x) {
      const b = h("button", { type: "button", class: `aw-chip${x.item ? " aw-glyx" : ""}`, title: x.description || "" }, ...mark(x.name));
      b.onmouseenter = b.onfocus = () => (clearTimeout(leaving), el.show(x));
      b.onmouseleave = b.onblur = () => (clearTimeout(leaving), (leaving = setTimeout(() => el.isConnected && el.show(null), 120)));
      b.onclick = () => addSetup(x, b);
      return b;
    }

    /** Adds setup `x` (a preset, a gallery widget `{ item }`, or `{}` for the plugin as it comes), from a chip `b` or the detail page. */
    async function addSetup(x, b = null) {
      if (!e.installed) return install(e);
      if (x.preset || !x.item) return pick(e.pid, x.preset ?? null);
      if (b) b.disabled = true;
      err.textContent = "";
      try {
        const r = await env.invoke("gallery_widget", { link: x.item.link, plugin: e.pid });
        // One that reaches the local network goes through the import summary, which says so.
        if (r.warnings?.length) return openLink(x.item.link);
        pick(e.pid, r.widget);
      } catch (error) {
        err.textContent = t("Cannot add it: {error}", { error: error?.message || error });
      } finally {
        if (b) b.disabled = false;
      }
    }
  }

  /** Uninstall, for a source installed from outside Glyx: its card then offers the gallery's, or goes. */
  // A declaration, not a const: the first draw() runs before this line is reached.
  function removeBtn(e, err) {
    return !e.installed ? "" : uninstallButton(e.pid, e.m.name, have[e.pid], err, () => {
      if (closed) return;
      Object.assign(e, { installed: false, setups: e.setups.filter((x) => x.item), source: e.source || sources.find((x) => x.id === e.pid) || null });
      if (!e.setups.length) entries.splice(entries.indexOf(e), 1);
      draw();
    });
  }

  /**
   * Fills `slot` with `setup` of entry `e` at a size that suits the card: the plugin running
   * with the setup's options, or the gallery's screenshot of it. A plugin that cannot run here
   * shows its icon.
   */
  async function fill(slot, e, setup) {
    if (setup?.item) {
      if (setup.item.preview) {
        const img = h("img", { alt: t("Preview of {name}", { name: setup.name }), loading: "lazy" });
        img.onerror = () => img.replaceWith(h("span", { class: "aw-ico" }, widgetIcon(e.m)));
        previewSrc(setup.item).then((src) => (img.src = src), () => img.onerror());
        slot.append(img);
      } else slot.append(h("span", { class: "aw-ico" }, widgetIcon(e.m)));
      return;
    }
    if (!e.installed || !env?.lab) return slot.append(h("span", { class: "aw-ico" }, widgetIcon(e.m)));
    const preset = setup?.preset;
    let lab = null;
    try {
      lab = await env.invoke("lab_open", { plugin: e.pid, config: preset?.config ?? null });
    } catch {}
    if (closed) return;
    if (!lab) return slot.append(h("span", { class: "aw-ico" }, widgetIcon(e.m)));
    const variant = preset?.variant ?? Object.keys(e.m.variants || {})[0] ?? null;
    const [cols, rows] = previewShape(e.m, variant);
    const pv = previewCard(lab, { variant, cols, rows, cell: env.cellPx?.() || 40, reload: Date.now() }, env.lab);
    previews.push(pv);
    const box = slot.parentElement;
    const k = Math.min(1, ((box.clientWidth || 260) - 16) / pv.px[0], ((box.clientHeight || 160) - 16) / pv.px[1]);
    pv.card.style.transform = `scale(${k})`;
    pv.card.style.transformOrigin = "0 0";
    slot.append(h("div", { class: "aw-pv-card", style: `width:${Math.ceil(pv.px[0] * k)}px;height:${Math.ceil(pv.px[1] * k)}px` }, pv.card));
  }

  /** `text` with the search term wrapped in <mark>. */
  function mark(text) {
    if (!query) return [text];
    const out = [];
    let at = 0;
    for (let i = text.toLowerCase().indexOf(query); i >= 0; i = text.toLowerCase().indexOf(query, at)) {
      out.push(text.slice(at, i), h("mark", {}, text.slice(i, i + query.length)));
      at = i + query.length;
    }
    out.push(text.slice(at));
    return out;
  }

  function gallery(tab) {
    close();
    dispatchEvent(new CustomEvent("glyx:gallery", { detail: { tab } }));
  }

  /** A glyx:// link, opened as the Gallery does: its summary is shown before anything changes. */
  function openLink(link) {
    close();
    env.invoke("gallery_open", { link }).catch((error) => env.notify?.(t("Cannot open: {error}", { error: error?.message || error })));
  }

  function install(e) {
    if (e.source && canInstall) openLink(sourceLink(e.source));
  }

  function pick(pid, preset) {
    const short = pid.split(".").pop();
    let n = 1;
    while (used.has(`${short}-${n}`)) n++;
    close();
    // The title is saved in glyx.yml as text, in the language it was added in.
    const picked = copyKeys(preset, ["title", "variant", "style", "config"]);
    if (picked.title !== undefined) picked.title = text(picked.title);
    onPick({ plugin: pid, id: `${short}-${n}`, ...picked });
  }
}

/**
 * The size a card previews a plugin at: among its shapes (or the usual sizes within its limits),
 * the one nearest the card's 16:10 preview, preferring ¼ to ½ of the page across.
 */
function previewShape(manifest, variant) {
  const lim = sizeLimits(manifest, variant);
  const ok = ([w, r]) => w >= lim.min[0] && w <= lim.max[0] && r >= lim.min[1] && r <= lim.max[1];
  const pool = lim.shapes.length ? lim.shapes : [[6, 4], [6, 8], [8, 4], [8, 8], [12, 4], [12, 8]].filter(ok);
  if (!pool.length) return [Math.max(lim.min[0], 6), Math.max(lim.min[1], 4)];
  const cell = (1282 - 2 * GAP - (CELLS - 1) * GAP) / CELLS;
  const score = ([w, r]) => Math.abs(Math.log((w * cell + (w - 1) * GAP) / rowsPx(r) / 1.6)) + (w < 6 ? 0.6 : w > 12 ? 0.8 : 0) + (r <= 2 ? 0.5 : 0);
  return [...pool].sort((a, b) => score(a) - score(b))[0];
}

/** Widget `id` as one of its own (not one placed again, docs/profiles.md §6.3): its options are there. */
function locate(s, id) {
  return ownerOf(s, id);
}

/** On CONFLICT: if this widget is unchanged in the new file, the same patches move to its new place. */
function retarget(id, at) {
  return (fresh, ops) => {
    const now = locate(fresh, id);
    if (!now || !equal(now.widget, at.widget)) return null;
    // Patches to another widget (the one above, for a stack) cannot be moved safely.
    if (ops.some((o) => o.path !== at.base && !o.path.startsWith(`${at.base}/`))) return null;
    const moved = ops.map((o) => ({ ...o, path: o.path.replace(at.base, now.base) }));
    at = now;
    return moved;
  };
}

function drawer(id, s, env, opts = {}) {
  const rev = s.rev;
  const at = locate(s, id);
  const root = document.getElementById("win");
  const alertBox = h("div", { class: "d-alert", hidden: true });
  const body = h("div", { class: "d-body" });
  const el = h("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-label": t("Widget settings") });
  trapFocus(el);
  const scrim = h("div", { class: "scrim", onclick: () => outside() });
  let previewed = false;
  // A preview asked of the host (the last one, still on its way) and the end of it on closing:
  // until that, the widget's state writes go to the draft overlay (settings/mod.rs settings_preview).
  let asked = false;
  let previewing = Promise.resolve();
  let ended = Promise.resolve();
  let timer = 0;
  let closed = false;

  // Not in the file (removed or renamed there, by hand or by sync, or a file that does not read):
  // a notice, not a drawer. A drawer here had nothing to close it with: its ✕ and the scrim reach
  // the drawer's state below, not set up yet, so they threw and the scrim kept the dashboard covered.
  if (!at) {
    env.notify?.(s.parseError ? t("glyx.yml has an error, fix it in the file first:\n{error}", { error: s.parseError }) : t("This widget is no longer in glyx.yml."));
    return null;
  }

  // Opened from a card placed again on the page shown (docs/profiles.md §6.3): the options are
  // the widget's, its place and size are this card's own, and it leaves this page only.
  const { again, spot, elsewhere } = cardOn(s, id, at, env.pageIndex?.());
  const orig = structuredClone(at.widget);
  const manifest = s.plugins[orig.plugin];
  const variants = Object.entries(manifest?.variants || {});
  const defaultVariant = variants[0]?.[0];
  // An old option that chose the display (manifest.variantFrom) counts until it moves to `variant`.
  const legacyKey = manifest?.variantFrom;
  const legacy = legacyKey && manifest.variants?.[orig.config?.[legacyKey]] ? orig.config[legacyKey] : undefined;
  // This computer's own values of options (device-options.js): shown here, kept apart on save.
  const here = keptHere(s.deviceOptions?.[id], manifest?.config, () => [draft.config, orig.config ?? {}]);
  // Rows the widget is fixed at: `rows`, or a px `height` from before the grid read as rows.
  const origRows = widgetRows(spot.widget) ?? undefined;
  // Cells it takes: `cols`, or a px `width` from before the grid.
  const origCols = widgetCells(spot.widget) ?? undefined;
  const draft = {
    title: orig.title,
    refresh: orig.refresh,
    config: { ...structuredClone(orig.config ?? {}), ...structuredClone(here.own) },
    variant: orig.variant ?? legacy ?? defaultVariant,
    rows: origRows,
    cols: origCols,
    // Fixed: the size is the user's and Smart layout keeps it (docs/ui/free-grid-layout.md).
    fixed: !!spot.widget.fixed,
    style: { ...orig.style },
  };
  // A size picked here: the other widgets on the page make room as Smart layout says. Their
  // places show on the dashboard at once (previewPlaces) and are saved with the drawer.
  let sized = false;
  let draftPlaces = null;
  let placesRun = 0;
  let keepPlaces = false;
  const basePlaces = env.places?.() || null;
  // The size tiles' live previews (showShapes) and the lab instance they run on.
  let shapePreviews = [];
  let shapesRun = 0;
  let labOpen = null;
  // Stacked with the widget before it in the page's list: the two take turns in one place
  // (docs/widget-architecture.md §13.22).
  const pageList = s.config.pages[at.pi].widgets;
  const above = !again && at.wi > 0 ? pageList[at.wi - 1] : null;
  const aboveBase = `/pages/${at.pi}/widgets/${at.wi - 1}`;
  const origStacked = !!(above && orig.stack && above.stack === orig.stack);
  draft.stacked = origStacked;
  const defaultTitle = manifest?.name ?? orig.plugin;
  // The Layout section, rebuilt when the variant changes, and what changed the size with it.
  let layoutEl = null;
  let showNow = () => {};
  let sizeNote = "";
  let form = null;
  // What choosing a value of an option marked `"packs": true` downloads (docs/packs.md), from
  // packs_list: the form is drawn with what was read last, and its labels follow once it is in.
  const packFields = Object.entries(manifest?.config || {}).filter(([, f]) => f.packs && Array.isArray(f.values));
  const packNote = (key, value) => {
    const o = packCache?.[orig.plugin]?.offered?.find((x) => x.provides?.[key]?.includes(value));
    if (!o || o.state === "installed" || o.state === "update") return null;
    return o.state === "downloading" ? t("downloading…") : t("{size} MB download", { size: (o.size / 1048576).toFixed(1) });
  };
  if (packFields.length) {
    env.invoke("packs_list").then((all) => {
      packCache = all;
      for (const [key, f] of packFields) {
        const row = form?.el.querySelector(`[data-key="${CSS.escape(key)}"]`);
        const controls = row ? [...row.querySelectorAll("option, .f-seg > button")] : [];
        f.values.forEach((v, i) => {
          if (!controls[i]) return;
          const note = packNote(key, v);
          controls[i].textContent = `${text(f.labels?.[v]) || String(v)}${note ? ` · ${note}` : ""}`;
        });
      }
    }, () => {});
  }
  // Secrets typed or removed in this drawer, saved after the file (docs/settings.md §6).
  const secretDraft = {};
  const savedSecrets = s.secrets?.[id] || [];
  const secrets = {
    saved: savedSecrets,
    pending: secretDraft,
    change(key, v) {
      if (v === undefined) delete secretDraft[key];
      else secretDraft[key] = v;
    },
  };
  const hostsList = h("ul", { class: "d-hosts" });
  // Its values on the tray icon and floating pills: `label` in glyx.yml, shared with the other
  // widgets and edited here only for this one's channels (docs/settings.md §7.3).
  const canLabel = !!manifest?.permissions?.label;
  const origLabel = { tray: s.config.label?.tray, pills: s.config.label?.pills ?? [] };
  const label = structuredClone(origLabel);
  // A source written as a plugin id stands for the first widget of that plugin.
  const ofPlugin = [...new Set((s.widgetIds || []).flat())].filter((wid) => locate(s, wid)?.widget.plugin === orig.plugin);
  const firstOfPlugin = ofPlugin[0] === id;
  let labelPreviewed = false;
  let pillsPane = null;
  // One tab at a time: what the widget shows, how it looks, its place on the grid, what it may reach.
  const tabBar = h("div", { class: "d-tabs", role: "tablist", "aria-label": t("Sections") });
  let tab = "options";
  if (!opts.setup) try { tab = localStorage.getItem(DRAWER_TAB) || tab; } catch {}
  // The template last applied here, named in the Templates box until the drawer closes.
  let applied = "";
  const heading = h("h2", {}, draft.title || defaultTitle);
  const cat = CATEGORIES.some(([k]) => k === manifest?.category) ? manifest.category : "other";

  // Changes show as they are made; Save (Ctrl+S) writes them and closes, Cancel (✕, Esc) closes
  // putting everything back as it was when the drawer opened. Save is off until something changed:
  // a drawer just opened offers nothing to save or put back (docs/settings.md §7.3).
  const btnSave = h("button", { class: "btn primary", title: t("Save the changes and close (Ctrl+S)"), disabled: true, onclick: () => save() }, t("Save"));
  // What else can be done with the widget: copy it, move it to another page, turn it off.
  const btnMore = h("button", { type: "button", class: "btn d-more", "aria-haspopup": "menu", "aria-expanded": "false", onclick: () => (menu ? closeMenu() : openMenu()) },
    t("Actions"), svgIcon("down"));
  // Remove is a button of its own beside Actions, not in the menu; it asks first (confirmRemove).
  const btnRemove = h("button", { type: "button", class: "btn danger d-remove", onclick: () => (closeMenu(), confirmRemove()) }, svgIcon("m-trash"), t("Remove"));
  let menu = null;
  const footer = h("footer", { class: "d-foot" },
    btnMore,
    btnRemove,
    h("span", { class: "spacer" }),
    h("button", { class: "btn", title: t("Close without saving (Esc)"), onclick: () => cancel() }, t("Cancel")),
    btnSave,
  );
  const kind = manifest ? `${manifest.name} · ${orig.plugin}` : orig.plugin;
  el.append(head(heading, elsewhere.length ? h("span", {}, kind, h("small", { class: "d-also" }, t("Also on {pages}, with the same settings and data", { pages: elsewhere.join(", ") }))) : kind,
    manifest && h("span", { class: `aw-ico d-ico aw-c-${cat}` }, widgetIcon(manifest))), tabBar, body, footer);
  root.append(scrim, el);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") cancel();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!btnSave.disabled) save();
    }
  });
  // Every change starts in the drawer (a field, a tile, a switch): after each, Save follows it.
  for (const type of ["input", "change", "click"]) el.addEventListener(type, () => setTimeout(syncSave));
  el.addEventListener("pointerdown", (e) => {
    if (menu && !menu.contains(e.target) && !btnMore.contains(e.target)) closeMenu();
  });
  tabBar.addEventListener("keydown", (e) => {
    const tabs = [...tabBar.children];
    const i = tabs.indexOf(document.activeElement);
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (i < 0 || !d) return;
    e.preventDefault();
    const next = tabs[(i + d + tabs.length) % tabs.length];
    showTab(next.dataset.tab);
    next.focus();
  });
  build();
  if (orig.hidden) show(t("This widget is off: it stays in glyx.yml with its settings, but does not run or show on the dashboard."), [[t("Turn on"), "primary", () => setHidden(false)]]);
  // A widget that needs setup opens at its first required option left empty, not at its title.
  const required = opts.setup ? [...body.querySelectorAll(".d-pane:not([hidden]) .f-row")].filter((r) => r.querySelector(".f-req") && r.querySelector(".f-input")) : [];
  const missing = required.find((r) => r.querySelector(".f-input").value === "") || required[0];
  (missing?.querySelector(".f-input") || body.querySelector(".d-pane:not([hidden]) .f-input:not(.f-size-n)") || tabBar.querySelector('[aria-selected="true"]'))?.focus();
  if (manifest) preview();

  /** (Re)builds every tab from `draft`; a template replaces the draft and calls this again. */
  function build() {
    const panes = [["options", t("Options"), optionsPane()]];
    if (manifest) {
      panes.push(["look", t("Appearance"), appearance()], ["layout", t("Layout"), layoutSection()]);
      if (canLabel) {
        pillsPane = h("div", {}, pillsSection());
        panes.push(["pills", t("Tray & pills"), pillsPane]);
      }
      panes.push(["about", t("About"), aboutPane()]);
    }
    if (!panes.some(([k]) => k === tab)) tab = "options";
    tabBar.hidden = panes.length < 2;
    tabBar.replaceChildren(...panes.map(([k, label]) => h("button", {
      type: "button", role: "tab", class: "d-tab", id: `d-tab-${k}`, "data-tab": k,
      "aria-selected": String(k === tab), tabindex: k === tab ? "0" : "-1", onclick: () => showTab(k),
    }, label)));
    body.replaceChildren(alertBox, ...panes.map(([k, , content]) => h("div", {
      class: "d-pane", role: "tabpanel", "data-tab": k, "aria-labelledby": `d-tab-${k}`, hidden: k !== tab,
    }, ...[content].flat())));
  }

  function showTab(k) {
    tab = k;
    try { localStorage.setItem(DRAWER_TAB, k); } catch {}
    for (const b of tabBar.children) {
      b.setAttribute("aria-selected", String(b.dataset.tab === k));
      b.tabIndex = b.dataset.tab === k ? 0 : -1;
    }
    for (const p of body.querySelectorAll(".d-pane")) p.hidden = p.dataset.tab !== k;
    body.scrollTop = 0;
  }

  /** What the widget shows: a template to start from, its title, the plugin's options, how often it updates. */
  function optionsPane() {
    const out = [];
    if (manifest?.presets?.length) out.push(templates());
    out.push(row(t("Title"), input("text", draft.title, defaultTitle, (v) => {
      draft.title = v;
      heading.textContent = v || defaultTitle;
      env.setTitle(id, v || defaultTitle);
    })));
    if (manifest) {
      // A list such as Markets' symbols can name the pills, so they follow the options.
      form = renderForm(manifest.config || {}, draft.config, (v) => { draft.config = v; schedulePreview(); drawPills(); }, undefined, secrets, packNote, env.suggest?.(id));
      out.push(form.el, refreshRow(), onlyHere(manifest.config || {}, here.keys, syncSave));
    } else {
      out.push(h("p", { class: "d-alert" }, t("\"{plugin}\" is not installed. You can remove this widget.", { plugin: orig.plugin })), refreshRow());
    }
    return out;
  }

  /** Presets fold into one box, so the options stay at the top of the tab. */
  function templates() {
    const list = h("div", { class: "tpl-menu", hidden: true },
      ...manifest.presets.map((p) => h("button", { type: "button", class: "tpl-item", title: text(p.description), onclick: () => applyPreset(p) },
        h("b", {}, text(p.name)), p.description ? h("span", {}, text(p.description)) : "")),
      h("p", { class: "f-desc" }, t("Replaces the options, display and style. Nothing is saved until you click Save.")));
    const toggle = h("button", {
      type: "button", class: "tpl-toggle", "aria-expanded": "false",
      onclick: () => {
        list.hidden = !list.hidden;
        toggle.setAttribute("aria-expanded", String(!list.hidden));
      },
    }, svgIcon("layout"),
    h("span", { class: "tpl-t" },
      h("b", {}, applied ? t("Template: {name}", { name: applied }) : t("Start from a template")),
      h("span", {}, applied ? t("Applied. Save to keep it, or pick another.") : manifest.presets.length > 1
        ? t("{n} ready-made setups", { n: manifest.presets.length }) : t("One ready-made setup"))),
    svgIcon("down"));
    return h("div", { class: `tpl-box${applied ? " on" : ""}` }, toggle, list);
  }

  /** One line per label channel, with a switch for the tray icon (one value) and one for a pill. */
  function pillsSection() {
    const srcOf = (p) => (typeof p === "string" ? p : p?.source);
    // The only widget of its plugin is named by the plugin, which no renumbering changes (labelSources).
    const name = ofPlugin.length === 1 && firstOfPlugin ? orig.plugin : id;
    const key = (ch) => (ch ? `${name}#${ch}` : name);
    const mine = (src, ch) => {
      if (typeof src !== "string") return false;
      const [name, c = ""] = src.split("#");
      return c === ch && (name === id || (firstOfPlugin && name === orig.plugin));
    };
    const channels = Object.entries(manifest.labels || { "": manifest.name })
      .flatMap(([ch, name]) => configChannels(ch, text(name), { config: draft.config }, manifest) || [[ch, text(name)]]);
    const toggle = (on, name, change) => {
      const b = h("input", { type: "checkbox", class: "f-switch", "aria-label": name });
      b.checked = on;
      b.onchange = () => { change(b.checked); drawPills(); previewLabel(); };
      return b;
    };
    const rows = channels.map(([ch, name]) => h("div", { class: "pl-row" }, h("span", { class: "pl-name", title: name }, name),
      toggle(mine(label.tray, ch), t("{name} in the tray", { name }), (on) => { label.tray = on ? key(ch) : undefined; }),
      toggle(label.pills.some((p) => mine(srcOf(p), ch)), t("{name} as a pill", { name }), (on) => {
        label.pills = on ? [...label.pills, key(ch)] : label.pills.filter((p) => !mine(srcOf(p), ch));
      })));
    const other = label.tray && !channels.some(([ch]) => mine(label.tray, ch)) ? label.tray : null;
    const otherName = other && (labelSources(s).find((x) => x.key === other || (x.first && !x.channel && x.plugin === other))?.label ?? other);
    return section(t("Show outside the dashboard"),
      h("p", { class: "d-note" }, t("Keep a value of this widget in sight: on the Windows tray icon, or on a small pill over other apps. They show as you switch them; Save keeps them.")),
      h("div", { class: "pl-row pl-head", "aria-hidden": "true" }, h("span", {}, t("Value")), h("span", {}, t("Tray")), h("span", {}, t("Pill"))),
      ...rows,
      h("p", { class: "f-desc pl-foot" }, other
        ? t("The tray icon shows {name} now; it holds one value, so switching one on here replaces it.", { name: otherName })
        : t("The tray icon holds one value; a widget can have several pills.")),
      h("p", { class: "f-desc" }, t("Pill order, detail and style are in Settings › Tray & pills.")));
  }

  function drawPills() {
    pillsPane?.replaceChildren(pillsSection());
  }

  /** Shows the draft tray and pills for real, without saving; Cancel puts the saved ones back. */
  function previewLabel() {
    labelPreviewed = true;
    env.invoke("settings_preview_label", { label: { ...s.config.label, tray: label.tray ?? null, pills: label.pills } })
      // A widget that just got the tray or a pill sends its label on refresh.
      .then((added) => added.forEach((w) => env.refreshWidget?.(w)))
      .catch((e) => env.notify(e?.message || String(e)));
  }

  /**
   * What the widget is and what it may do: its plugin, its id in glyx.yml, and every permission
   * in words, worded as in the install dialog (import.rs describe_permissions).
   */
  function aboutPane() {
    const perms = manifest.permissions || {};
    const may = [
      (perms.net || []).length && h("li", {}, t("Connect to:"), hostsList),
      perms["net.lan"] && h("li", { class: "warn" }, t("Reach devices on your local network")),
      (perms.lan || []).includes("peers") && h("li", {}, t("See the names of nearby devices on your local network")),
      (perms.lan || []).includes("messages") && h("li", {}, t("Message itself on devices you paired")),
      (perms.lan || []).includes("files") && h("li", {}, t("Send files you pick to other devices, and see files you received")),
      (perms.images || []).length && h("li", {}, perms.images.includes("*") ? t("Show images from any website") : t("Show images from {sites}", { sites: perms.images.join(", ") })),
      perms.storage && h("li", {}, t("Keep its own data on this PC")),
      perms.system && h("li", {}, t("Read CPU, memory and disk usage")),
      perms.keys && h("li", {}, t("Count the keys you press and words you type in any app, never which keys. Glyx listens to the keyboard only while a widget like this is on the dashboard.")),
      perms.notify && h("li", {}, t("Show notifications")),
      perms.label && h("li", {}, t("Show text in the tray icon and pills")), perms.git && h("li", {}, t("Run Git in the repositories you add")),
      perms.clipboard && h("li", {}, t("Put text on the clipboard")), perms.otp && h("li", {}, t("Keep two-step sign-in keys")), perms.lock && h("li", {}, t("Lock itself with Windows Hello")), perms.netinfo && h("li", {}, t("Watch when the network goes down")),
      perms.media && h("li", {}, t("See what is playing in any app, and play, pause or skip it")),
      (perms["ai.usage"] || []).length && h("li", {}, t("Read your usage of {services}", { services: perms["ai.usage"].join(", ") })),
    ].filter(Boolean);
    const value = (v, mono) => h("span", { class: `d-val${mono ? " mono" : ""}` }, v);
    return [
      section(t("Widget"),
        manifest.description ? h("p", { class: "d-note" }, manifest.description) : "",
        line(t("Plugin"), h("button", { type: "button", class: "d-val pd-open", title: t("Details"), onclick: () => detail(orig.plugin, { env }) }, `${manifest.name}${manifest.version ? ` ${manifest.version}` : ""}`)),
        line(t("Plugin id"), value(orig.plugin, true)),
        line(t("Widget id"), value(id, true), orig.id === undefined ? t("Not in glyx.yml yet: written there the first time you change this widget.") : null),
        manifest.credit?.text ? line(t("Data"), value(manifest.credit.text)) : ""),
      section(t("Permissions"), may.length
        ? h("ul", { class: "d-perms" }, ...may)
        : h("p", { class: "d-note" }, t("Needs no network, files or system access.")), permissionsLink(perms, env.openPermissions && (() => (cancel(), env.openPermissions(orig.plugin))))),
    ];
  }

  function applyPreset(p) {
    applied = text(p.name);
    draft.config = structuredClone(p.config ?? {});
    draft.variant = p.variant ?? defaultVariant;
    fitVariant(text(manifest.variants?.[draft.variant]?.label) || applied);
    if (p.title) draft.title = text(p.title);
    // Keys the preset does not mention go back to the app theme.
    draft.style = Object.fromEntries(["accent", "background", "header", "density", "fontSize"].map((k) => [k, p.style?.[k]]));
    heading.textContent = draft.title || defaultTitle;
    env.setTitle(id, draft.title || defaultTitle);
    build();
    previewLook();
    preview();
  }

  /** The last row of the options, with no heading of its own. */
  function refreshRow() {
    const refreshDefault = manifest?.refresh?.default;
    const refreshMin = manifest?.refresh?.min;
    const refreshMsg = msg();
    const check = (v) => {
      refreshMsg.textContent = v && !DURATION.test(v) ? t("Use e.g. 30s, 5m, 1h") : "";
      refreshMsg.hidden = !refreshMsg.textContent;
    };
    const refresh = input("text", draft.refresh, refreshDefault ?? t("off"), (v) => { draft.refresh = v; check(v); });
    check(draft.refresh);
    return line(t("Refresh every"), refresh, refreshMin ? (refreshDefault ? t("Minimum {min}, default {def}.", { min: refreshMin, def: refreshDefault })
      : t("Minimum {min}.", { min: refreshMin })) : null, refreshMsg);
  }

  /** How it looks: the plugin's displays, then the card around it. Previewed as you click. */
  function appearance() {
    const st = draft.style, put = (k, d) => (v) => { st[k] = v === d ? undefined : v; previewLook(); };
    const out = [];
    if (variants.length > 1) {
      out.push(section(t("Display"), h("div", { class: "tpl-list variants", role: "radiogroup", "aria-label": t("Display") }, ...variants.map(([name, v]) => {
        const b = h("button", { class: "tpl", role: "radio", "aria-checked": String(draft.variant === name) },
          h("b", {}, text(v.label) || name), h("span", {}, text(v.description) || ""));
        b.onclick = () => {
          draft.variant = name;
          for (const x of b.parentElement.children) x.setAttribute("aria-checked", String(x === b));
          fitVariant(text(v.label) || name);
          layoutEl?.replaceWith(layoutSection());
          previewLook();
        };
        return b;
      }))));
    }
    out.push(section(t("Card"),
      line(t("Accent"), accentPicker()),
      line(t("Background"), seg([["card", t("Card")], ["plain", t("Plain")], ["tinted", t("Tinted")]], st.background ?? "card", put("background", "card"))),
      line(t("Title bar"), seg([["show", t("Always")], ["hide", t("On hover")]], st.header === false ? "hide" : "show", (v) => { st.header = v === "hide" ? false : undefined; previewLook(); })),
      line(t("Density"), seg([["comfortable", t("Comfortable")], ["compact", t("Compact")]], st.density ?? "comfortable", put("density", "comfortable"))),
      line(t("Text size"), seg([["small", t("Small")], ["medium", t("Medium")], ["large", t("Large")]], st.fontSize ?? "medium", put("fontSize", "medium"))),
    ));
    return out;
  }

  /** The app's accent, a few presets, or any color from the picker, as in app settings. */
  function accentPicker() {
    const st = draft.style;
    const box = h("div", { class: "as-swatches", role: "radiogroup" });
    const picker = h("input", { type: "color", "aria-label": t("Custom accent color") });
    const custom = h("label", { class: "as-swatch pick", title: t("Custom color") }, picker);
    const swatches = [[undefined, t("App color")], ...ACCENTS.map((c) => [c, c])].map(([value, title]) => h("button", {
      type: "button", class: `as-swatch${value ? "" : " auto"}`, role: "radio", title, "aria-label": title, style: value ? `--c:${value}` : null,
      onclick: () => { st.accent = value; sync(); previewLook(); },
    }));
    const sync = () => {
      const a = st.accent?.toLowerCase();
      const own = !!a && !ACCENTS.includes(a);
      swatches.forEach((b, i) => b.setAttribute("aria-checked", String(i ? a === ACCENTS[i - 1] : !a)));
      custom.setAttribute("aria-checked", String(own));
      custom.style.cssText = own && /^#[0-9a-f]{3,8}$/.test(a) ? `--c:${a}` : ""; // a color only: a preset's accent with `;` in it would style the swatch itself
      if (own && /^#[0-9a-f]{6}$/.test(a)) picker.value = a;
    };
    picker.value = "#7aa2f7";
    picker.oninput = () => { st.accent = picker.value; sync(); previewLook(); };
    sync();
    box.append(...swatches, custom);
    return box;
  }

  /**
   * After a change of variant, a size the new one has no layout for moves to its nearest shape
   * (widget-architecture.md §13.1c), and the Size row says so. A height that fits the content
   * finds its tier on the dashboard (grid.js shapeRows); only a set height or width moves here.
   */
  function fitVariant(label) {
    sizeNote = "";
    const lim = sizeLimits(manifest, draft.variant);
    if (!lim.shapes.length) return;
    const cols = draft.cols ?? env.places?.().get(id)?.w ?? 6;
    const rows = draft.rows;
    if (lim.shapes.some(([w, hh]) => w === cols && (rows === undefined || hh === rows))) return;
    const [w, hh] = nearestShape(lim, cols, rows ?? lim.shapes[0][1]);
    draft.cols = w;
    if (rows !== undefined) draft.rows = hh;
    sizeNote = t("{name} has no layout for {from}: moved to {to}.", { name: label, from: `${cols}×${rows ?? t("auto")}`, to: `${w}×${draft.rows ?? t("auto")}` });
  }

  /** Sizes to offer: the shapes the plugin lays itself out for, else ¼ ⅓ ½ of the page by 2–16 rows. */
  function sizeOptions(limits) {
    const fits = ([w, hh]) => w >= limits.min[0] && w <= limits.max[0] && hh >= limits.min[1] && hh <= limits.max[1];
    if (limits.shapes.length) return limits.shapes.filter(fits);
    return [[6, 2], [6, 4], [6, 8], [8, 4], [8, 8], [12, 4], [12, 8], [12, 16]].filter(fits);
  }

  function layoutSection() {
    const limits = sizeLimits(manifest, draft.variant);
    // Smallest first: narrowest, then shortest (3×2, 6×2, 6×4, 6×8, 12×2, 12×4…), a line per width.
    const options = sizeOptions(limits).sort(bySize);
    // Each size it has a layout for, as it looks there: the widget itself running at that size
    // (a lab instance with this widget's options), scaled into a tile just its size. The sizes of
    // one height share a scale, so their widths compare as on the page.
    // Its three main layouts (manifest size.layouts) come first, named; the other sizes fold
    // away under More sizes.
    const cell = env.cellPx?.() || 40;
    const room = Math.max(240, (body.clientWidth || el.clientWidth || 440) - 36 - 12);
    const named = layoutsOf(manifest, draft.variant).filter((l) => options.some(([w, hh]) => w === l.cols && hh === l.rows))
      .sort((a, b) => bySize([a.cols, a.rows], [b.cols, b.rows]));
    const isNamed = (w, hh) => named.some((l) => l.cols === w && l.rows === hh);
    const main = h("div", { class: "f-shapes f-layouts" });
    const rest = h("div", { class: "f-shapes" });
    const more = h("details", { class: "f-more-sizes" }, h("summary", {}, t("More sizes ({n})", { n: options.length - named.length })), rest);
    const shapes = h("div", { class: named.length ? "" : "f-shapes", role: "radiogroup", "aria-label": t("Size") }, named[0] ? main : "", named.length && named.length < options.length ? more : "");
    for (const l of named) main.append(tile(l.cols, l.rows, LAYOUT_NAMES[l.name]));
    let lastCols = null;
    for (const [w, hh] of options) {
      if (isNamed(w, hh)) continue;
      const box = named.length ? rest : shapes;
      if (lastCols !== null && w !== lastCols) box.append(h("span", { class: "f-shapes-br" }));
      lastCols = w;
      box.append(tile(w, hh));
    }
    // More sizes opens by itself when the size picked is one of them.
    if (draft.fixed && options.some(([w, hh]) => w === draft.cols && hh === draft.rows) && !isNamed(draft.cols, draft.rows)) more.open = true;
    function tile(w, hh, name = "") {
      const px = [w * cell + (w - 1) * GAP, rowsPx(hh)];
      const k = Math.min(1, (hh <= 2 ? 56 : hh <= 4 ? 90 : hh <= 8 ? 130 : 220) / px[1], room / px[0]);
      const box = [Math.round(px[0] * k), Math.round(px[1] * k)];
      const b = h("button", { type: "button", role: "radio", "aria-checked": "false", "data-cells": w, "data-rows": hh, "data-k": k,
        title: t("{w} of 24 cells across × {h} rows", { w, h: hh }), style: `width:${Math.max(box[0] + 12, 86)}px` },
        h("div", { class: "f-shape-pv", style: `width:${box[0]}px;height:${box[1]}px` }),
        h("span", { class: "f-shape-t", "data-now": t("Now") }, name ? h("b", {}, name) : "", name ? ` ${w}×${hh}` : h("b", {}, `${w}×${hh}`), name ? "" : ` ${tierLabel(w, hh)}`));
      b.onclick = () => pick(w, hh);
      return b;
    }
    const tiles = () => [...shapes.querySelectorAll("button")];
    // A change shows at once, on the dashboard too (the widgets around it make room, not saved
    // yet); the tiles stay as they are, so their previews keep running.
    const sync = () => {
      for (const b of tiles()) b.setAttribute("aria-checked", String(draft.fixed && draft.cols === Number(b.dataset.cells) && draft.rows === Number(b.dataset.rows)));
      fixedSwitch.checked = !!draft.fixed;
      if (draft.fixed && draft.cols && draft.rows) custom?.set(draft.cols, draft.rows, !options.some(([w, hh]) => w === draft.cols && hh === draft.rows));
    };
    const changed = () => {
      sizeNote = "";
      sync();
      previewLook();
      if (sized) previewPlaces();
    };
    const pick = (w, hh) => {
      Object.assign(draft, { cols: w, rows: hh, fixed: true });
      sized = true;
      changed();
    };
    // Any other size within its limits, typed (custom-size.js).
    const custom = customSize({ limits, onPick: pick });
    // What the card is on the dashboard now, and what of its content shows there.
    const nowLine = h("div", { class: "f-now" });
    showNow = async () => {
      const at = env.places?.().get(id);
      nowLine.hidden = !at;
      if (!at) return;
      if (!draft.fixed || !draft.cols || !draft.rows) custom?.set(at.w, at.h);
      // The tile it is now: its size, else the layout it shows at its size (the nearest tile of
      // the same width and height class), so a card Smart layout made 6×3 still marks one.
      const all = tiles();
      const off = (b) => Math.abs(Number(b.dataset.cells) - at.w) + Math.abs(Number(b.dataset.rows) - at.h);
      const now = all.find((b) => !off(b)) || all
        .filter((b) => widthClass(Number(b.dataset.cells)) === widthClass(at.w) && heightClass(Number(b.dataset.rows)) === heightClass(at.h))
        .sort((a, b) => off(a) - off(b))[0];
      for (const b of all) b.classList.toggle("now", b === now);
      if (now && rest.contains(now)) more.open = true;
      nowLine.replaceChildren(`${t("Now")} `, h("b", {}, `${at.w}×${at.h}`), ` ${tierLabel(at.w, at.h)}, ${draft.fixed ? t("fixed") : t("sized by Smart layout")}.`);
      const info = (await env.contentOf?.([env.cfgOf?.(id) || { id }]))?.get(id);
      if (!info || closed) return;
      const pr = info.profile(at.w);
      const items = pr.list?.items;
      const shown = items ? Math.min(items, Math.floor((at.h - (pr.full - items * pr.list.per)) / pr.list.per)) : null;
      const note = pr.full > at.h
        ? items && shown < items ? t("Shows {n} of {total} items.", { n: Math.max(1, shown), total: items }) : t("Some of it is left out at this size.")
        : at.h > pr.full ? t("All of it shows, in {n} of its {rows} rows.", { n: Math.ceil(pr.full), rows: at.h }) : t("All of it shows.");
      nowLine.append(` ${note}`);
    };
    showNow();
    showShapes(shapes);
    // Fixed or Auto: a switch, off when Smart layout sizes it to its content.
    const fixedSwitch = h("input", { type: "checkbox", class: "f-switch", "aria-label": t("Fixed size") });
    fixedSwitch.onchange = () => {
      draft.fixed = fixedSwitch.checked;
      changed();
    };
    sync();
    // The two switches first, their height the same whatever the widget; the size tiles, as tall
    // as its layouts, under them.
    const switches = [line(t("Fixed size"), fixedSwitch, t("Keeps the size picked below; off, it fits its content. {min} to {max} cells.", { min: limits.min.join("×"), max: limits.max.join("×") }))];
    if (above) {
      const aboveName = above.title || s.plugins[above.plugin]?.name || above.plugin;
      const stack = h("input", { type: "checkbox", class: "f-switch" });
      stack.checked = draft.stacked;
      stack.onchange = () => { draft.stacked = stack.checked; };
      // The widget before it in glyx.yml, wherever it shows; the stack takes the first one's width.
      switches.push(line(t("Stack with {name}", { name: aboveName }), stack, t("Takes turns with it in one place, at its width.")));
    }
    const size = section(t("Size"),
      ...switches,
      nowLine,
      options.length ? shapes : "",
      custom?.el || "",
      options.length ? h("div", { class: "f-desc" }, t("Picking a size makes it Fixed. The widgets around it move as little as they can; Cancel puts them back.")) : "",
      sizeNote ? h("div", { class: "f-desc f-moved" }, sizeNote) : "",
    );
    const out = h("div", {}, size);
    layoutEl = out;
    return out;
  }

  /**
   * Fills each size tile of `box` with the widget running at that size (lab.js previewCard),
   * scaled down to the tile. The lab instance takes this widget's options; the previews of the
   * last draw are let go of first.
   */
  async function showShapes(box) {
    dropShapes();
    const run = ++shapesRun;
    labOpen ||= env.invoke("lab_open", { plugin: orig.plugin, widget: id }).catch(() => null);
    const lab = await labOpen;
    if (!lab || closed || run !== shapesRun || !env.lab) return;
    const cell = env.cellPx?.() || 40;
    for (const b of box.querySelectorAll("button")) {
      const stage = b.querySelector(".f-shape-pv");
      const pv = previewCard(lab, { variant: draft.variant, cols: Number(b.dataset.cells), rows: Number(b.dataset.rows), cell, reload: run }, env.lab);
      shapePreviews.push(pv);
      // The tile is the card's size at the scale layoutSection worked out.
      const k = Number(b.dataset.k) || Math.min(1, 200 / pv.px[0], 120 / pv.px[1]);
      pv.card.style.transform = `scale(${k})`;
      pv.card.style.transformOrigin = "0 0";
      stage.replaceChildren(h("div", { class: "f-shape-in", style: `width:${Math.ceil(pv.px[0] * k)}px;height:${Math.ceil(pv.px[1] * k)}px` }, pv.card));
    }
  }

  function dropShapes() {
    for (const pv of shapePreviews.splice(0)) pv.destroy();
  }

  function head(title, sub, icon) {
    return h("header", { class: "d-head" }, icon || "",
      h("div", {}, typeof title === "string" ? h("h2", {}, title) : title, h("div", { class: "d-sub" }, sub)),
      h("button", { class: "ibtn", title: t("Close without saving (Esc)"), onclick: () => cancel() }, "✕"));
  }

  function look() {
    return { variant: draft.variant, fixed: draft.rows !== undefined, rows: draft.rows, cols: draft.cols, width: undefined, pinned: draft.fixed, style: { ...draft.style } };
  }

  function previewLook() {
    env.preview(id, look());
    syncSave();
    // The dashboard lays the card out again on the next frame; a new display may take longer.
    for (const ms of [120, 700]) setTimeout(() => !closed && showNow(), ms);
  }

  function schedulePreview() {
    syncSave();
    clearTimeout(timer);
    timer = setTimeout(preview, 350);
  }

  async function preview() {
    let r;
    asked = true;
    try {
      const call = env.invoke("settings_preview", { widgetId: id, config: draft.config });
      previewing = call.catch(() => {});
      r = await call;
    } catch {
      return;
    }
    if (closed) return;
    const byKey = {};
    for (const e of r.errors) byKey[keyOf(e)] ??= e.replace(/^config\./, "");
    // A secret typed in but not saved yet counts as filled in.
    for (const m of r.missing) if (typeof secretDraft[secretKeyOf(m, draft.config)] !== "string") byKey[keyOf(m)] ??= t("Required");
    form?.setErrors(byKey);
    // An option to fix shows on its tab too, in case another tab is open.
    tabBar.querySelector('[data-tab="options"]')?.classList.toggle("bad", Object.keys(byKey).length > 0);
    hostsList.replaceChildren(...(r.hosts.length ? r.hosts.map((x) => h("li", {}, x)) : [h("li", { class: "d-note" }, t("No hosts yet"))]));
    // Back to the saved options, a card that showed a draft loads them again.
    const differs = !equal(draft.config, orig.config ?? {});
    if (r.applied && (differs || previewed)) {
      previewed = differs;
      env.reloadWidget(id);
    }
  }

  /** Shows on the dashboard where the widgets go with the size picked here (not saved yet). */
  async function previewPlaces() {
    const run = ++placesRun;
    const out = draft.cols && draft.rows ? await env.smartPage?.({ size: { id, cols: draft.cols, rows: draft.rows }, from: basePlaces }) : null;
    if (closed || run !== placesRun) return;
    draftPlaces = out || null;
    env.previewPlaces?.(draftPlaces);
  }

  function close() {
    if (!keepPlaces) env.previewPlaces?.(null);
    closed = true;
    dropShapes();
    clearTimeout(timer);
    // However the drawer closes (Save, Cancel, Remove, Turn off), the draft overlay goes with it.
    if (asked) ended = previewing.then(() => env.invoke("settings_preview", { widgetId: id, config: null })).catch(() => {});
    scrim.remove();
    el.remove();
    if (current?.el === el) current = null;
  }

  /** Closes keeping the changes; one that cannot be saved yet (an option to fix) keeps it open. */
  function done() { return save(); }

  /** Whether anything here differs from what is saved: what Save would write. */
  function changed() {
    // ops() moves an old option into `variant` on draft.config; asking must not.
    const config = draft.config;
    try {
      return Object.keys(secretDraft).length > 0 || !!here.changes() || ops().some((o) => o.path !== `${at.base}/id`);
    } finally {
      draft.config = config;
    }
  }

  let saving = false;
  function syncSave() { if (!closed && !saving) btnSave.disabled = !changed(); }

  /**
   * A click outside: closes a drawer with nothing changed. With changes it stays open and points
   * at Save, rather than saving or throwing them away on a stray click.
   */
  function outside() {
    if (!changed()) return cancel();
    btnSave.classList.remove("nudge");
    void btnSave.offsetWidth;
    btnSave.classList.add("nudge");
  }

  /** Cancel: closes, putting back everything changed here. */
  async function cancel() {
    close();
    env.setTitle(id, orig.title || defaultTitle);
    env.preview(id, null);
    if (labelPreviewed) env.invoke("settings_preview_label", { label: null }).catch(() => {});
    if (previewed) {
      await ended;
      env.reloadWidget(id);
    }
  }

  function ops() {
    const out = [];
    const put = (k, value, was) => {
      if (equal(value, was)) return;
      out.push(value === undefined ? { op: "remove", path: `${at.base}/${k}` } : { op: "set", path: `${at.base}/${k}`, value });
    };
    put("title", draft.title || undefined, orig.title);
    put("refresh", draft.refresh || undefined, orig.refresh);
    // Its size is the card's: one placed again has its own (docs/profiles.md §6.3).
    const size = spot.widget;
    const putSize = (k, value, was) => !equal(value, was) && out.push(value === undefined ? { op: "remove", path: `${spot.base}/${k}` } : { op: "set", path: `${spot.base}/${k}`, value });
    // A changed height is written as rows; "auto" written by hand stays while the height stays automatic.
    if (draft.rows !== origRows) {
      putSize("rows", draft.rows, size.rows);
      if (typeof size.height === "number") putSize("height", undefined, size.height);
    }
    // A width is written as cells.
    if (draft.cols !== origCols) {
      putSize("cols", draft.cols, size.cols);
      putSize("width", undefined, size.width);
    }
    putSize("fixed", draft.fixed || undefined, size.fixed || undefined);
    // Joining the stack of the widget above, or starting one with it: both get its name.
    if (draft.stacked !== origStacked) {
      if (draft.stacked) {
        const name = above.stack || above.id || id;
        put("stack", name, orig.stack);
        if (!above.stack) out.push({ op: "set", path: `${aboveBase}/stack`, value: name });
      } else {
        put("stack", undefined, orig.stack);
        // A neighbour left alone with the name is a card of its own again: the name goes too.
        for (const [k, other] of [[at.wi - 1, at.wi - 2], [at.wi + 1, at.wi + 2]]) {
          if (pageList[k]?.stack === orig.stack && pageList[other]?.stack !== orig.stack) {
            out.push({ op: "remove", path: `/pages/${at.pi}/widgets/${k}/stack` });
          }
        }
      }
    }
    // Saving moves the old option into `variant`, so the two can never disagree.
    const movesLegacy = legacyKey && draft.config?.[legacyKey] !== undefined;
    if (movesLegacy) {
      draft.config = { ...draft.config };
      delete draft.config[legacyKey];
    }
    const keepDefault = orig.variant !== undefined || movesLegacy;
    put("variant", draft.variant === defaultVariant && !keepDefault ? undefined : draft.variant, orig.variant);
    const style = clean(draft.style);
    put("style", Object.keys(style).length ? style : undefined, orig.style);
    if (!equal(here.file(), orig.config ?? {})) put("config", Object.keys(here.file()).length ? here.file() : undefined, orig.config);
    // The tray and pills are shared by every widget: written whole, only when this drawer changed them.
    if (!equal(label.tray, origLabel.tray)) out.push(label.tray === undefined ? { op: "remove", path: "/label/tray" } : { op: "set", path: "/label/tray", value: label.tray });
    if (!equal(label.pills, origLabel.pills)) out.push(label.pills.length ? { op: "set", path: "/label/pills", value: label.pills } : { op: "remove", path: "/label/pills" });
    // Give the widget a stable id in the file on its first save (docs/settings.md §3.3).
    // Secrets are kept by widget id, so a widget gets one before its first secret is saved.
    if ((out.length || Object.keys(secretDraft).length || here.changes()) && orig.id === undefined) out.push({ op: "set", path: `${at.base}/id`, value: id });
    return out;
  }

  async function save() {
    if (!valid()) return;
    const list = ops();
    if (!list.length && !Object.keys(secretDraft).length && !here.changes()) return cancel();
    // A size picked here: the widgets around it make room as Smart layout says, moving as little
    // as they can; the places shown stay until they are saved too.
    if (sized && draft.cols && draft.rows && !draftPlaces) await previewPlaces();
    const places = sized ? draftPlaces : null;
    keepPlaces = !!places;
    const ok = await persist(list);
    keepPlaces = false;
    const kept = ok && places && (await env.savePlaces?.(spot.pi, places, { [id]: { fixed: true } }));
    if (places) env.previewPlaces?.(null, !!kept);
  }

  function valid() {
    if (!draft.refresh || DURATION.test(draft.refresh)) return true;
    showTab("options");
    show(t("Fix the refresh interval first."));
    return false;
  }

  /** Saves `list`, then the secrets typed here, and closes. Resolves to true when saved. */
  async function persist(list) {
    btnSave.disabled = saving = true;
    try {
      // The reload after saving re-renders the dashboard with the saved settings.
      if (list.length && !(await commit(env, rev, list, retarget(id, at)))) return (btnSave.disabled = false);
      if (!(await here.save(env, id, show))) return (btnSave.disabled = false);
      if (Object.keys(secretDraft).length) {
        try {
          await env.invoke("secret_set", { widgetId: id, values: secretDraft });
        } catch (e) {
          btnSave.disabled = false;
          show(e?.message || String(e));
          return false;
        }
      }
      close();
      return true;
    } finally {
      saving = false;
    }
  }

  /** The widget as saved, with the patches in `list` that change it applied. */
  function withDraft(list) {
    const w = structuredClone(orig);
    for (const o of list) {
      if (!o.path.startsWith(`${at.base}/`)) continue;
      const k = o.path.slice(at.base.length + 1);
      if (o.op === "remove") delete w[k];
      else w[k] = structuredClone(o.value);
    }
    return w;
  }

  function openMenu() {
    // Not to a page that has it already: one card cannot be in two places of a page.
    const has = new Set([at, ...usesOf(s, id)].map((x) => x.pi));
    const pages = (s.config.pages || []).map((p, pi) => [pi, p]).filter(([pi]) => !has.has(pi));
    const item = (label, fn, hint = "", cls = "") => h("button", {
      type: "button", role: "menuitem", class: `d-mi${cls ? ` ${cls}` : ""}`, onclick: () => (closeMenu(), fn()),
    }, h("span", {}, label), hint ? h("small", {}, hint) : "");
    menu = h("div", { class: "d-menu", role: "menu", "aria-label": t("Actions") },
      item(t("Duplicate"), duplicate, t("A copy below it, with these settings")),
      ...(pages.length ? [h("div", { class: "d-mlabel" }, t("Move to page")),
        ...pages.map(([pi, p]) => item(p.name || t("Page {n}", { n: pi + 1 }), () => moveTo(pi), "", "d-mi-page"))] : []),
      orig.hidden
        ? item(t("Turn on"), () => setHidden(false), t("Show and run it again"))
        : item(t("Turn off"), () => setHidden(true), t("Keep it and its settings without running it")));
    menu.addEventListener("keydown", (e) => {
      const items = [...menu.querySelectorAll("button")];
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d) {
        e.preventDefault();
        items[(items.indexOf(document.activeElement) + d + items.length) % items.length].focus();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        closeMenu();
        btnMore.focus();
      }
    });
    footer.append(menu);
    btnMore.setAttribute("aria-expanded", "true");
    menu.querySelector("button").focus();
  }

  function closeMenu() {
    menu?.remove();
    menu = null;
    btnMore.setAttribute("aria-expanded", "false");
  }

  /** Saves this widget's changes and adds a copy of it below, then opens the copy's settings. */
  async function duplicate() {
    if (!valid()) return;
    const list = ops();
    const copy = withDraft(list);
    const used = new Set(takenIds(s));
    const short = orig.plugin.split(".").pop();
    let n = 1;
    while (used.has(`${short}-${n}`)) n++;
    copy.id = `${short}-${n}`;
    delete copy.stack;
    delete copy.hidden;
    // It goes where it fits, after the rest of its stack in the page's list.
    delete copy.y;
    let end = spot.wi + 1;
    while (!again && orig.stack && pageList[end]?.stack === orig.stack) end++;
    // On the page shown, with the card's own size.
    if (again) for (const k of ["rows", "cols", "fixed", "height", "width"]) if (again.widget[k] === undefined) delete copy[k]; else copy[k] = again.widget[k];
    // The host copies the states this widget's plugin marks copyOnDuplicate to the copy (§5.4).
    list.push({ op: "insert", path: `/pages/${spot.pi}/widgets/${end}`, value: copy, duplicateOf: id });
    // Secrets are kept by widget id, and Settings cannot read them back to copy them.
    const hasSecrets = savedSecrets.length > 0 || Object.keys(secretDraft).length > 0;
    if (await persist(list)) {
      env.afterReload(() => {
        openWidgetSettings(copy.id, env);
        if (hasSecrets) env.notify(t("Secrets are not copied: enter them in the copy's options."));
      });
    }
  }

  /** Saves this widget's changes and moves it to the end of page `pi`, where it fits. */
  async function moveTo(pi) {
    if (!valid()) return;
    const page = s.config.pages[pi];
    // A card placed again moves; the widget stays where it is.
    if (again) return void ((await persist([...ops(), ...again.moveTo(pi, page)])) && env.notify(t("Moved \"{name}\" to {page}.", { name: draft.title || defaultTitle, page: pageName(s, pi) })));
    // Joining or leaving a stack here does not apply: the widget leaves this page.
    const list = ops().filter((o) => !o.path.endsWith("/stack"));
    if (orig.stack) {
      list.push({ op: "remove", path: `${at.base}/stack` });
      // A stack left with one widget: that one is a card of its own again.
      const rest = pageList.filter((_, i) => i !== at.wi);
      for (const k of [at.wi - 1, at.wi]) {
        if (rest[k]?.stack === orig.stack && rest[k - 1]?.stack !== orig.stack && rest[k + 1]?.stack !== orig.stack) {
          list.push({ op: "remove", path: `/pages/${at.pi}/widgets/${k < at.wi ? k : k + 1}/stack` });
        }
      }
    }
    // Its id stays the same, so the tray, pills and its secrets still find it.
    if (orig.id === undefined && !list.some((o) => o.path === `${at.base}/id`)) list.push({ op: "set", path: `${at.base}/id`, value: id });
    // On the other page it goes where it fits.
    if (orig.y !== undefined) list.push({ op: "remove", path: `${at.base}/y` });
    list.push({ op: "move", from: at.base, path: page.widgets ? `/pages/${pi}/widgets/-` : `/pages/${pi}/widgets` });
    if (await persist(list)) env.notify(t("Moved \"{name}\" to {page}.", { name: draft.title || defaultTitle, page: page.name || t("page {n}", { n: pi + 1 }) }));
  }

  /** Turns the widget off (kept in glyx.yml, not run or shown) or on again, with this drawer's changes. */
  async function setHidden(off) {
    if (!valid()) return;
    const list = ops();
    list.push(off ? { op: "set", path: `${at.base}/hidden`, value: true } : { op: "remove", path: `${at.base}/hidden` });
    if ((await persist(list)) && off) env.notify(t("\"{name}\" is off. Turn it on again in Edit layout.", { name: draft.title || defaultTitle }));
  }

  function confirmRemove() {
    // The host takes its tray value and pills out with it, and Undo puts them back (settings/mod.rs).
    const named = [origLabel.tray, ...origLabel.pills.flatMap((p) => (typeof p === "string" ? p : [p?.source, ...(p?.from ?? [])]))].filter(Boolean).map((x) => x.split("#")[0]);
    const shown = named.includes(id) || (ofPlugin.length === 1 && named.includes(orig.plugin));
    const name = draft.title || defaultTitle;
    // Shown on another page too, it leaves this one only: what it stored, its secrets and its
    // pills stay with it there (docs/profiles.md §6.3).
    const gone = again ? { ops: [{ op: "remove", path: again.base }], moved: at } : removeWidget(s, id, at);
    const note = gone.moved ? ` ${t("It stays on {page}, with its settings and data.", { page: pageName(s, gone.moved.pi) })}`
      : (savedSecrets.length ? ` ${t("Its saved secrets are deleted too.")}` : "") + (shown ? ` ${t("It leaves the tray and pills too.")}` : "");
    // It asks in the footer, where Remove was clicked, not at the top of the tab above the fold.
    const kept = [...footer.childNodes];
    const esc = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      keep();
    };
    const keep = () => {
      footer.removeEventListener("keydown", esc);
      footer.classList.remove("ask");
      footer.replaceChildren(...kept);
      btnRemove.focus();
    };
    const btnKeep = h("button", { class: "btn", onclick: keep }, t("Keep"));
    footer.classList.add("ask");
    footer.replaceChildren(
      h("div", { class: "d-ask" }, gone.moved ? t("Remove \"{name}\" from this page?", { name }) : t("Remove \"{name}\" from the dashboard?", { name }), note ? h("small", {}, note.trim()) : ""),
      btnKeep,
      h("button", { class: "btn danger", onclick: async () => {
        if (!(await commit(env, rev, gone.ops, gone.moved ? null : retarget(id, at)))) return keep();
        close();
        if (gone.moved) return;
        // What it stored waits in the trash for 7 days; Undo puts it back where it was, with it.
        env.undoRemove?.(t("Removed \"{name}\".", { name }), { plugin: orig.plugin, id, config: at.widget, at: { page: at.pi, index: at.wi } });
      } }, t("Remove")));
    footer.addEventListener("keydown", esc);
    btnKeep.focus();
  }

  function show(message, actions = []) {
    alertBox.hidden = false;
    alertBox.classList.toggle("ask", actions.length > 0);
    alertBox.replaceChildren(h("div", {}, message),
      actions.length ? h("div", { class: "d-actions" }, ...actions.map(([label, kind, fn]) => h("button", { class: `btn ${kind}`, onclick: fn }, label))) : "");
    alertBox.scrollIntoView({ block: "nearest" });
  }

  return { el, cancel, done };
}

/** Every channel of every widget whose plugin declares `label` permission and `labels`. */
export function labelSources(s) {
  const out = [];
  const seen = new Set();
  // The only widget of its plugin is named by the plugin ("glyx.weather#temp"): an id can change, the plugin cannot.
  const count = {};
  for (const page of s.config.pages || []) for (const w of page.widgets || []) count[w.plugin] = (count[w.plugin] || 0) + 1;
  (s.config.pages || []).forEach((page, pi) => (page.widgets || []).forEach((w, wi) => {
    const m = s.plugins[w.plugin];
    if (!m?.permissions?.label) return;
    const id = s.widgetIds?.[pi]?.[wi];
    const first = !seen.has(w.plugin);
    seen.add(w.plugin);
    const channels = Object.entries(m.labels || { "": m.name }).flatMap(([ch, name]) => configChannels(ch, text(name), w, m) || [[ch, text(name)]]);
    for (const [ch, name] of channels) {
      out.push({
        key: (count[w.plugin] === 1 ? w.plugin : id) + (ch ? `#${ch}` : ""), id, plugin: w.plugin, channel: ch, first, explicit: !!w.id,
        path: `/pages/${pi}/widgets/${wi}`, label: `${w.title || m.name} · ${name}${page.name ? ` (${page.name})` : ""}`, short: name,
      });
    }
  }));
  // Services have no card: named by their id (state.rs find_widget), not the plugin its widget may go by; first: they cannot repeat.
  for (const x of (s.config.services || []).filter((x) => !x.hidden && s.plugins[x.plugin]?.permissions?.label))
    out.push({ key: `@svc:${x.plugin}`, id: `@svc:${x.plugin}`, plugin: x.plugin, channel: "", first: true, explicit: true, label: t("{name} · service", { name: text(s.plugins[x.plugin].name) }) });
  return out;
}

/**
 * A `labels` key of the form `$config.<list>[].<field>` stands for one channel per row of that
 * list in the widget's config (or the manifest default), named by the row's field: glyx.markets
 * publishes one label per symbol. Returns null for an ordinary channel key.
 */
function configChannels(key, name, w, m) {
  const ref = /^\$config\.(\w+)\[\]\.(\w+)$/.exec(key);
  if (!ref) return null;
  const [, list, field] = ref;
  const rows = w.config?.[list] ?? m.config?.[list]?.default ?? [];
  const keys = rows.map((r) => String(r?.[field] ?? "").trim()).filter((k) => k && !k.includes("#"));
  return [...new Set(keys)].map((k) => {
    const row = rows.find((r) => String(r?.[field] ?? "").trim() === k);
    return [k, `${name} ${row?.name ? `${row.name} (${k})` : k}`];
  });
}

function clean(obj) {
  return Object.fromEntries(Object.entries(obj || {}).filter(([, v]) => v !== undefined));
}

function copyKeys(obj, keys) {
  return Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, structuredClone(obj[k])]));
}

/** "config.targets[0].url: ..." -> "targets" */
function keyOf(path) {
  return path.replace(/^config\./, "").split(/[.[:]/)[0];
}

/**
 * The key the drawer's secrets go by for a missing option: its name, or for a secret in a list
 * row ("config.calendars[2].url") "<list>/<id>" of the reference the row holds (form.js).
 */
function secretKeyOf(path, config) {
  const row = /^config\.(\w+)\[(\d+)\]\.(\w+)$/.exec(path);
  const id = row && /^\$\{secret:([a-z0-9]{6,32})\}$/.exec(config?.[row[1]]?.[Number(row[2])]?.[row[3]] ?? "")?.[1];
  return id ? `${row[1]}/${id}` : keyOf(path);
}

function seg(options, value, change) {
  const box = h("div", { class: "f-seg", role: "radiogroup" });
  for (const [v, label] of options) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value) }, label);
    b.onclick = () => {
      for (const x of box.children) x.setAttribute("aria-checked", String(x === b));
      change(v);
    };
    box.append(b);
  }
  return box;
}

function input(type, value, placeholder, change) {
  const el = h("input", { class: "f-input", type, placeholder, spellcheck: "false" });
  el.value = value ?? "";
  el.oninput = () => change(el.value === "" ? undefined : el.value);
  return el;
}

function msg() { return h("div", { class: "f-msg", hidden: true }); }

function row(label, control, note, message) {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) control.id ||= `d-${++uid}`;
  else control.setAttribute("aria-label", label);
  return h("div", { class: "f-row" }, h("label", { class: "f-label", for: control.id || null }, label), control,
    note ? h("div", { class: "f-desc" }, note) : "", message || "");
}

/** A row with a compact control to the right of its label; the note goes under both. */
function line(label, control, note, message) {
  const el = row(label, control, note, message);
  el.className = "f-line";
  return el;
}

function section(title, ...children) {
  return h("section", { class: "d-sec" }, h("h3", {}, title), ...children);
}

/** A plugin's detail page (plugin-detail.js, docs/plugin-detail.md), loaded when first asked. */
const detail = (pid, opts) => import("./plugin-detail.js").then((d) => d.openPluginDetail(pid, opts));

/** A plugin's `icon`: a widget icon from the sprite, an emoji, or else the first letter of its name. */
function widgetIcon(m) {
  const name = String(m.icon || "").trim();
  if (/^[a-z0-9-]+$/.test(name) && document.getElementById(`w-${name}`)) return svgIcon(`w-${name}`);
  if (name && [...name].length <= 8 && !/[a-z]/i.test(name)) return h("span", { class: "aw-emoji" }, name);
  return h("span", { class: "aw-letter" }, [...(m.name || "?")][0].toUpperCase());
}

