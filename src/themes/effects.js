// What a skin draws around the cards (docs/themes.md §1 C, §6): its decoration, the weather
// glyx.weather reports, bursts of its glyphs (host.celebrate), the picture behind the dashboard,
// and the glass of Liquid Glass. main.js calls these as the theme, the layout or a widget changes.

import { h } from "../dom.js";
import { DEFAULT_SKIN, flavorOf } from "./index.js";
import { decoOf } from "./deco.js";
import { weatherFx } from "./weather.js";

const root = document.documentElement;
const $ = (sel) => document.querySelector(sel);

/** What the dashboard gives: the layout loaded (null before), and whether a card shows in its stack. */
let env = { layout: () => null, shown: () => true };
export function initEffects(dashboard) {
  env = dashboard;
}

/**
 * The skin's decoration behind the dashboard (src/themes/deco.js), drawn again only when the
 * skin changes: its picture (skins.css .scene), the tint of the hour, and what moves over them, which
 * motion "off" leaves out. skins.css hides it in tray and desktop-widget mode and while the window is
 * see-through, and stills it with "reduced" or while the window is hidden.
 */
export function skinDeco(skin, motion) {
  let el = document.getElementById("deco");
  if (!el) $("#win").prepend((el = h("div", { id: "deco", class: "deco", "aria-hidden": "true" })));
  const still = motion === "off", key = `${skin.id}${still ? " still" : ""}`;
  if (el.dataset.scene === key) return;
  el.dataset.scene = key;
  // Its weather canvas goes with it: its frames stop first.
  weather.fx?.stop();
  // The tint of dawn, dusk or night lies over the picture (skins.css, data-tod).
  el.innerHTML = `<i class="scene"></i><i class="todl"></i>${still ? "" : decoOf(skin.id)}`;
  weather.fx = null;
}
/**
 * Whether nobody sees the window: in the tray or minimized. `document.hidden` alone never says so
 * for the main window, since WebView2 is kept "visible" there so the hidden frames (tray, pills,
 * services) are not throttled; window.rs says it instead (`glyx:seen`). While hidden, skins.css
 * and shell.css still their animations (data-hidden) and the weather stops drawing.
 */
let away = false;
const unseen = () => document.hidden || away;
/** Who hears the window shown or hidden (main.js: the frames' `visible`, frame-registry.js). */
const seenWatchers = new Set();
let lastSeen = true;
function seenChanged() {
  root.toggleAttribute("data-hidden", unseen());
  skinWeather();
  if (lastSeen === !unseen()) return;
  lastSeen = !unseen();
  for (const cb of seenWatchers) cb(lastSeen);
}
/** Calls `cb(seen)` each time the window is shown or hidden (tray, minimized); returns a function that stops it. */
export function onSeenChange(cb) {
  seenWatchers.add(cb);
  return () => seenWatchers.delete(cb);
}
document.addEventListener("visibilitychange", seenChanged);

/**
 * The scenery rests when nobody has touched the window for REST_MS: the skin's decoration, the
 * ornaments on the Clock and the weather stand still as they are (skins.css, data-rest), and move
 * on at the next move of the pointer, key or scroll, in the window or in a card. The app draws
 * without a GPU, so a scene that keeps moving costs a quarter of a processor core and up, some
 * skins more than a whole one, for as long as the window is open (DESIGN.md §14: nothing moves in
 * the background). A card in alert, a loading dot and a video are not scenery, and go on.
 */
const REST_MS = 30000;
let restTimer = 0;
function rest(on) {
  if (root.hasAttribute("data-rest") === on) return;
  root.toggleAttribute("data-rest", on);
  weather.fx?.rest(on);
}
function stir() {
  rest(false);
  clearTimeout(restTimer);
  restTimer = setTimeout(() => rest(true), REST_MS);
}
for (const type of ["pointermove", "pointerdown", "keydown", "wheel"]) addEventListener(type, stir, { capture: true, passive: true });
// Over a card the pointer is its page's, which says where it is and when it is pressed (glyx-sdk.js).
addEventListener("message", (e) => (e.data?.type === "pointer" || e.data?.type === "touch") && e.data.glyx && stir());
onSeenChange((seen) => seen && stir());
stir();
(async () => {
  let told = false;
  try {
    await window.__TAURI__.event.listen("glyx:seen", (e) => {
      told = true;
      away = e.payload === false;
      seenChanged();
    });
    // Started in the tray, or loaded again while hidden: no word comes until it is next shown.
    const w = window.__TAURI__.window.getCurrentWindow();
    const [visible, minimized] = await Promise.all([w.isVisible(), w.isMinimized()]);
    if (!told && (away = !visible || minimized)) seenChanged();
  } catch {}
})();

/**
 * The weather glyx.weather reports (host.ambient, docs/themes.md §6), drawn behind the cards by
 * skins other than Glyx (themes/weather.js). Kept for 3 hours so it shows from the start, before
 * the widget reports again.
 */
const WEATHER_KEEP_MS = 3 * 3600_000;
const weather = { now: null, at: 0, fx: null };
try {
  const kept = JSON.parse(localStorage.getItem("glyx-weather") || "null");
  if (kept && Date.now() - kept.at < WEATHER_KEEP_MS) Object.assign(weather, { now: kept.weather, at: kept.at });
} catch {}
const WEATHER_KINDS = ["clear", "clouds", "fog", "drizzle", "rain", "snow", "storm"];

/**
 * A report of widget `w`: only the weather widget the skin follows is heard (the first glyx.weather
 * of the layout; user plugins cannot take a glyx.* id), so two places do not take turns.
 */
export function setAmbient(w, m) {
  if (w.cfg.plugin !== "glyx.weather" || w.id !== weatherWidget()) return;
  const v = m.weather;
  weather.now = v && WEATHER_KINDS.includes(v.kind) ? { kind: v.kind, intensity: Math.max(0, Math.min(1, Number(v.intensity) || 0)), day: v.day !== false } : null;
  weather.at = Date.now();
  try {
    localStorage.setItem("glyx-weather", JSON.stringify({ weather: weather.now, at: weather.at }));
  } catch {}
  skinWeather();
}

/** The weather widget the skin follows: the first glyx.weather of the layout that runs, or null. */
function weatherWidget() {
  for (const p of env.layout()?.pages || []) for (const w of p.widgets || []) if (w.plugin === "glyx.weather" && !w.hidden && !w.error) return w.id;
  return null;
}

/** The weather widget to run off its page, while a skin shows the weather. */
export function weatherSource() {
  if (!env.layout() || root.dataset.skin === DEFAULT_SKIN || root.dataset.motion !== "full") return [];
  const id = weatherWidget();
  return id ? [id] : [];
}

/** Starts, changes or stops the weather drawn behind the cards. */
export function skinWeather() {
  // Without a weather widget, or with a report too old, there is no weather to show.
  if (weather.now && ((env.layout() && !weatherWidget()) || Date.now() - weather.at > WEATHER_KEEP_MS)) {
    weather.now = null;
    try {
      localStorage.removeItem("glyx-weather");
    } catch {}
  }
  const deco = document.getElementById("deco");
  const kind = root.dataset.skin !== DEFAULT_SKIN ? weather.now?.kind : null;
  if (kind) root.dataset.weather = kind;
  else delete root.dataset.weather;
  const on = kind && kind !== "clear" && deco && root.dataset.motion === "full" && !unseen()
    && !matchMedia("(prefers-reduced-motion: reduce)").matches && getComputedStyle(deco).display !== "none";
  if (!on) return weather.fx?.stop();
  if (!weather.fx) {
    const cv = h("canvas", { class: "wx" });
    const flash = h("div", { class: "wx-flash" });
    deco.append(cv, flash);
    weather.fx = weatherFx(cv, flash);
  }
  const cs = getComputedStyle(root), v = (n) => cs.getPropertyValue(n).trim();
  weather.fx.set({
    kind, intensity: weather.now.intensity,
    colors: {
      rain: v("--wx-rain").split("|").map((x) => x.trim()), snow: v("--wx-snow"), flake: v("--wx-flake").replace(/["']/g, ""),
      cloud: v("--wx-cloud"), fog: v("--wx-fog"), accent: v("--accent"),
    },
    matrix: root.dataset.skin === "phosphor",
  });
  // Begun or changed while the scenery rests: it stands still too, once drawn.
  if (root.hasAttribute("data-rest")) weather.fx.rest(true);
}
addEventListener("resize", () => weather.fx?.resize());

/**
 * A burst of the skin's glyphs over card `w` (host.celebrate), at `m.x`, `m.y` as parts of its
 * frame. Only on a card shown, with full motion, the window in view.
 */
export function burst(w, m) {
  if (unseen() || root.dataset.motion !== "full" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!w.el.isConnected || !env.shown(w.el) || document.body.classList.contains("mode-tray")) return;
  // At most one burst every 400 ms a card, and 60 glyphs on screen: a page that calls it in a
  // loop cannot flood the window.
  const now = performance.now();
  if (now - (w.burstAt || 0) < 400 || (document.getElementById("fx")?.childElementCount || 0) > 60) return;
  w.burstAt = now;
  const box = w.iframe.getBoundingClientRect();
  const fx = Math.max(0, Math.min(1, Number(m.x) || 0)), fy = Math.max(0, Math.min(1, Number(m.y) || 0));
  const x = box.left + fx * box.width, y = box.top + fy * box.height;
  const [chars, colors] = flavorOf(root.dataset.skin).burst;
  const cs = getComputedStyle(root);
  let layer = document.getElementById("fx");
  if (!layer) document.body.append((layer = h("div", { id: "fx", class: "fx", "aria-hidden": "true" })));
  for (let i = 0; i < 18; i++) {
    const c = colors[i % colors.length];
    const el = h("span", { class: "burst" }, chars[i % chars.length]);
    el.style.cssText = `left:${x}px;top:${y}px;font-size:${11 + Math.random() * 14}px;color:${c.startsWith("--") ? cs.getPropertyValue(c).trim() : c}`;
    layer.append(el);
    const a = Math.random() * 6.28, dist = 40 + Math.random() * 80;
    const dx = Math.cos(a) * dist, dy = Math.sin(a) * dist + (root.dataset.skin === "ocean" ? -80 : 30);
    el.animate([{ transform: "translate(-50%,-50%) scale(.3)", opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${(Math.random() - 0.5) * 360}deg) scale(1)`, opacity: 0 }],
    { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = () => el.remove();
  }
}

/** This computer's picture behind the dashboard (docs/themes.md §6), { url, name } or null. */
let wallpaper = null;
export const currentWallpaper = () => wallpaper;
export function showWallpaper(w) {
  wallpaper = w?.url ? w : null;
  if (wallpaper) {
    root.style.setProperty("--wall", `url("${wallpaper.url}")`);
    root.dataset.wall = "";
  } else {
    root.style.removeProperty("--wall");
    delete root.dataset.wall;
  }
}

/**
 * Liquid Glass (skins.css --lw): each card and panel shows the window's colour as it is where the
 * card is, as through glass, without blurring (too costly on a window drawn without the GPU).
 * Their places, as offsets from the window, go to --gx / --gy, their sizes to --cw / --ch, the
 * window's to --glass-w / -h.
 */
const GLASS = ".widget,.as-dialog,.modal,.act-menu,.as-skin-menu,.drawer";
let glassFrame = 0;
export function placeGlass() {
  if (glassFrame || root.dataset.skin !== "liquid") return;
  glassFrame = requestAnimationFrame(() => {
    glassFrame = 0;
    // Every box is read before anything is written: a write between two reads has the second
    // one work the page's styles out again, once per card. And only what changed is written
    // (a scroll moves every card, a card's resize one): an inline style read costs no layout.
    const win = $("#win").getBoundingClientRect();
    const els = [...document.querySelectorAll(GLASS)];
    const boxes = els.map((el) => el.getBoundingClientRect());
    const set = (el, name, px) => el.style.getPropertyValue(name) !== `${px}px` && el.style.setProperty(name, `${px}px`);
    set(root, "--glass-w", win.width);
    set(root, "--glass-h", win.height);
    els.forEach((el, i) => {
      const r = boxes[i];
      set(el, "--gx", Math.round(win.left - r.left));
      set(el, "--gy", Math.round(win.top - r.top));
      set(el, "--cw", Math.round(r.width));
      set(el, "--ch", Math.round(r.height));
    });
  });
}
new MutationObserver(placeGlass).observe(document.body, { childList: true, subtree: true });
addEventListener("resize", placeGlass);
document.addEventListener("scroll", placeGlass, { capture: true, passive: true });
new ResizeObserver(placeGlass).observe(document.body);

/**
 * The lens of Liquid Glass's title bar (#pill-lens in index.html): a displacement map for a
 * capsule of `w` × `h`, pushing what is behind inwards in a 9px bezel that fades to nothing, so
 * the edge bends the light with no line where the bend stops.
 */
function pillLensMap(w, h, bezel = 9) {
  const r = h / 2, c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d"), img = ctx.createImageData(w, h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5, py = y + 0.5;
    const qx = Math.max(Math.abs(px - w / 2) - (w / 2 - r), 0), qy = py - h / 2;
    const L = Math.hypot(qx, qy) || 1e-6;
    const nx = (qx / L) * Math.sign(px - w / 2), ny = qy / L;
    const k = Math.pow(1 - Math.min(Math.max((r - L) / bezel, 0), 1), 2.5);
    const i = (y * w + x) * 4;
    d[i] = 128 - nx * k * 127;
    d[i + 1] = 128 - ny * k * 127;
    d[i + 2] = 128;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}
let pillSize = "";
export function pillLens() {
  const bar = document.querySelector(".titlebar"), map = document.getElementById("pill-map");
  if (!bar || !map || root.dataset.skin !== "liquid") return;
  const w = Math.round(bar.clientWidth), h = Math.round(bar.clientHeight), key = `${w}x${h}`;
  if (!w || !h || key === pillSize) return;
  pillSize = key;
  map.setAttribute("width", w);
  map.setAttribute("height", h);
  map.setAttribute("href", pillLensMap(w, h));
}
new ResizeObserver(pillLens).observe(document.querySelector(".titlebar"));
