// Built-in skins (docs/themes.md §4, §5). Each has its tokens and decoration in skins.css under
// [data-skin="<id>"], and its fonts, if any, in sdk/fonts/<id>.css. Same ids and schemes as
// SKINS in src-tauri/src/config.rs, which checks theme.skin and picks the scheme for the window
// backdrop and the pills.

import { t } from "../i18n.js";

/**
 * @typedef {{ id: string, name: string, description: string, schemes: ("dark" | "light")[],
 *             swatches: string[], fonts: boolean, icon: string, window?: { opacity: number, backdrop: string } }} Skin
 * `schemes`: the first is the one used when the skin has no other. `swatches`: accent, second
 * colour and background, for the skin's chip in Settings. `icon`: a glyph that stands for the
 * skin, drawn in its accent on its background in the skin picker. `window`: how see-through the
 * window should be with this skin, set in Settings when it is picked.
 */

/** @type {Skin[]} */
export const SKINS = [
  { id: "glyx", name: "Glyx", description: t("The default: calm blue on slate, dark or light."),
    schemes: ["dark", "light"], swatches: ["#7aa2f7", "#7fd18b", "#171b25"], fonts: false, icon: "◆" },
  { id: "paper", name: "Paper", description: t("Modern and minimal: paper white, thin lines, black accent. Graphite in dark mode."),
    schemes: ["light", "dark"], swatches: ["#17171a", "#2563eb", "#f7f7f5"], fonts: true, icon: "✎" },
  { id: "ocean", name: "Ocean", description: t("Deep water: blue that darkens to the seabed, teal light on glassy cards."),
    schemes: ["dark"], swatches: ["#3ee6d0", "#5ab8ff", "#0a3157"], fonts: true, icon: "≈" },
  { id: "nasa", name: "Mission Control", description: t("Spacecraft HUD: amber and cyan readouts, corner brackets, a coordinate grid."),
    schemes: ["dark"], swatches: ["#ffb547", "#4fd1ff", "#08111e"], fonts: true, icon: "⌖" },
  { id: "aurora", name: "Aurora", description: t("Polar night: green and violet light waving over snowy peaks under the stars."),
    schemes: ["dark"], swatches: ["#5dffc0", "#a07bff", "#061428"], fonts: true, icon: "∿" },
  { id: "neon", name: "Neon 84", description: t("Eighties synthwave: a striped sun, a running grid floor, glowing pink and cyan."),
    schemes: ["dark"], swatches: ["#ff3fd8", "#2de2e6", "#1a0b33"], fonts: true, icon: "★" },
  { id: "liquid", name: "Liquid Glass", description: t("Clear glass with smooth glossy edges, on black in dark mode and soft white in light mode. See-through, the desktop shows behind it."),
    schemes: ["dark", "light"], swatches: ["#ffffff", "#9a9da3", "#141416"], fonts: true,
    // Glass is seen through: picked in Settings, it makes the window a little see-through, on
    // Windows 11's Mica (Blur stutters while the window is dragged).
    window: { opacity: 0.85, backdrop: "mica" }, icon: "◍" },
  { id: "lofi", name: "Lo-fi Café", description: t("A rainy night at the café window: warm light, a spinning record, a cup of coffee."),
    schemes: ["dark"], swatches: ["#e8a15c", "#9cb380", "#2a1f19"], fonts: true, icon: "♪" },
  { id: "mecha", name: "Forge", description: t("Heavy machinery: steel grey, warning orange, cut corners, rivets and hazard stripes."),
    schemes: ["dark"], swatches: ["#ff6a13", "#ffc61a", "#26292e"], fonts: true, icon: "⚙" },
  { id: "project", name: "PROJECT", description: t("Cyberpunk: black metal, crimson and hologram cyan, cut corners and glowing circuit edges."),
    schemes: ["dark"], swatches: ["#ff2e4d", "#00e5ff", "#12141c"], fonts: true, icon: "◢" },
  { id: "hextech", name: "Hextech", description: t("Brass of Piltover and glowing hextech crystals, in Art Nouveau frames."),
    schemes: ["dark"], swatches: ["#3fd0ff", "#d8b25a", "#0f2130"], fonts: true, icon: "⬡" },
  { id: "mochi", name: "Mochi", description: t("Cute and pastel: big round corners, sticker shadows, a kitten and sparkles. A starry night in dark mode."),
    schemes: ["light", "dark"], swatches: ["#ff6fa8", "#8b7bff", "#ffd9ec"], fonts: true, icon: "♥" },
  { id: "nature", name: "Grove", description: t("A dandelion meadow by a river, under snowy mountains, serif type. Golden at sunset, moonlit with fireflies in dark mode."),
    schemes: ["light", "dark"], swatches: ["#27803f", "#f0705a", "#e6f6de"], fonts: true, icon: "❦" },
  { id: "tet", name: "Tết", description: t("Lunar New Year: vermilion and gold, swinging lanterns, falling apricot and peach blossoms."),
    schemes: ["light"], swatches: ["#c8102e", "#f2c230", "#fdeed2"], fonts: true, icon: "✿" },
  { id: "phosphor", name: "Phosphor", description: t("A green CRT terminal: monospace type, phosphor glow, flickering scan lines. Rain falls as characters."),
    schemes: ["dark"], swatches: ["#39ff6a", "#e8ff59", "#020e06"], fonts: true, icon: ">_" },
];

export const DEFAULT_SKIN = "glyx";

/** How many of SKINS are built in; those after are of packages (addUserSkins). */
const BUILT_IN = SKINS.length;

/** The <style> of each package skin whose CSS is in the main window, by skin id. */
const styles = new Map();
/** The fetch of each skin's CSS since the skins were last listed (addUserSkins), by skin id. */
const loaded = new Map();

/**
 * The skins of installed packages (layout_get `skins`, plugins.rs Manifest::skins): put after the
 * built-in ones in SKINS, replacing those of the last load. Each has `plugin`, and `id` as
 * `<package>/<id>`; its CSS comes from the host, checked (skin_css.rs), by ensureSkinCss.
 */
export function addUserSkins(list) {
  SKINS.splice(BUILT_IN, SKINS.length - BUILT_IN, ...(Array.isArray(list) ? list : [])
    .filter((k) => k && typeof k.id === "string" && k.id.includes("/") && Array.isArray(k.schemes) && k.schemes.length)
    .map((k) => ({ ...k, name: typeof k.name === "string" ? k.name : k.name?.en || k.id, description: typeof k.description === "string" ? k.description : k.description?.en || "", fonts: false })));
  // A package can be updated, reinstalled or removed while the window stays open (config::reload
  // only loads the layout again), so each skin's CSS is fetched again the next time it is shown:
  // its <style> loses data-skin-css, which has applyTheme (main.js) call ensureSkinCss, and stays
  // until the new CSS is in, so the skin does not flash. A skin that is gone takes it away.
  for (const [id, style] of styles) {
    delete style.dataset.skinCss;
    if (!SKINS.some((s) => s.id === id)) {
      style.remove();
      styles.delete(id);
    }
  }
  loaded.clear();
}

/**
 * Puts the CSS of package skin `id` in the main window (a <style>, as the host checked it): its
 * rules start at [data-skin="<id>"], so they do nothing while another skin is on. Resolves true
 * when it put new CSS in, so the theme is applied again (cards take its tokens), false when the
 * CSS is the same as before or the host refused it (the skin is then left without it).
 */
export function ensureSkinCss(id, invoke) {
  if (!loaded.has(id)) {
    const fetched = invoke("theme_css", { skin: id }).then((css) => {
      // The skins were listed again meanwhile: a newer fetch decides.
      if (loaded.get(id) !== fetched) return false;
      const old = styles.get(id);
      if (old && old.textContent === css) {
        old.dataset.skinCss = id;
        return false;
      }
      const style = document.createElement("style");
      style.dataset.skinCss = id;
      // A package's: off while a trusted dialog is open (dialog.js).
      style.dataset.packageSkin = "";
      style.textContent = css;
      document.head.append(style);
      style.disabled = !!document.documentElement?.hasAttribute("data-trusted-dialog");
      old?.remove();
      styles.set(id, style);
      return true;
    }, (err) => {
      console.warn(err);
      if (loaded.get(id) === fetched) {
        loaded.delete(id);
        styles.get(id)?.remove();
        styles.delete(id);
      }
      return false;
    });
    loaded.set(id, fetched);
  }
  return loaded.get(id);
}

export function skinOf(id) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}

/**
 * Paints `accent` on `el` (--accent, and --accent-soft when `soft`), with text on an accent fill
 * (--on-accent) dark on a light accent and white on a dark one, by the accent's relative luminance
 * (WCAG), so a yellow accent does not carry white text. No accent leaves the skin's; one that is
 * not a hex colour leaves the skin's --on-accent.
 */
export function paintAccent(el, accent, soft = false) {
  const set = (k, v) => (v ? el.style.setProperty(k, v) : el.style.removeProperty(k));
  set("--accent", accent);
  if (soft) set("--accent-soft", accent && `color-mix(in srgb, ${accent} 15%, transparent)`);
  const hex = String(accent ?? "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) return set("--on-accent", null);
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  const lin = (i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  // Where black and white text have the same contrast on it.
  set("--on-accent", lum > 0.179 ? "#0c1020" : "#fff");
}

/**
 * The part of the day at `d` (docs/themes.md §6): dawn 5:00–7:30, day until 17:00, dusk until
 * 19:30, night after. Skins change with it (data-tod), and the "time" preset follows it.
 */
export function todOf(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  return h >= 5 && h < 7.5 ? "dawn" : h >= 7.5 && h < 17 ? "day" : h >= 17 && h < 19.5 ? "dusk" : "night";
}

/**
 * "dark" or "light": the preset as the skin allows it. `system` is read from `systemDark`;
 * `time` is light from dawn to the end of the day, dark at dusk and night.
 */
export function schemeOf(skin, preset, systemDark, tod = todOf()) {
  const { schemes } = skinOf(skin);
  const want = preset === "system" ? (systemDark ? "dark" : "light") : preset === "time" ? (tod === "dawn" || tod === "day" ? "light" : "dark") : preset;
  return schemes.includes(want) ? want : schemes[0];
}

/**
 * The preset the host is told, for the window backdrop: `system` stays when the skin has both
 * schemes; `time` is told as the scheme it is now, since the host has no clock of its own.
 */
export function hostPreset(skin, preset, tod = todOf()) {
  const { schemes } = skinOf(skin);
  if (preset === "time") return schemeOf(skin, preset, false, tod);
  return schemes.length > 1 || schemes.includes(preset) ? preset : schemes[0];
}

/**
 * The title bar's light/dark button, from preset `was` with `shown` ("dark" | "light") on the
 * screen: [the preset, the one it left]. Leaving "system" or "time" remembers it (`from`); back
 * to the look that one gives now, the theme follows Windows (or the time) again, not fixed for good.
 */
export function togglePreset(was, shown, from, skin, systemDark, tod = todOf()) {
  const next = shown === "dark" ? "light" : "dark";
  if (was === "system" || was === "time") return [next, was];
  if (from && schemeOf(skin, from, systemDark, tod) === next) return [from, null];
  return [next, null];
}

/**
 * What a skin says and throws (docs/themes.md §5 flavor): the line on a card in alert, and the
 * glyphs and colours of a burst (a token name or a colour) when a task is done.
 */
const FLAVOR = {
  glyx: { alarm: { en: "Needs attention", vi: "Cần chú ý" }, burst: [["●", "■", "✦"], ["--accent", "--series-2", "--series-3"]] },
  paper: { alarm: { en: "Needs attention", vi: "Cần chú ý" }, burst: [["●", "■", "▲"], ["--accent", "--series-2", "--series-3"]] },
  ocean: { alarm: { en: "≈ Rough water", vi: "≈ Sóng lớn" }, burst: [["○", "◦", "°"], ["#bff6ff", "--accent"]] },
  nasa: { alarm: { en: "⚠ Master alarm", vi: "⚠ Báo động chính" }, burst: [["✦", "+", "·"], ["--accent", "#4fd1ff"]] },
  aurora: { alarm: { en: "❄ Storm warning", vi: "❄ Cảnh báo bão từ" }, burst: [["✦", "❄", "✧"], ["--accent", "--series-2", "--series-3"]] },
  neon: { alarm: { en: "★ Overdrive", vi: "★ Quá tải" }, burst: [["★", "✦", "◆"], ["--accent", "--series-2", "--series-3"]] },
  liquid: { alarm: { en: "Needs attention", vi: "Cần chú ý" }, burst: [["●", "○", "✦"], ["#ffffff", "--series-2", "--series-3"]] },
  lofi: { alarm: { en: "the fan is loud…", vi: "quạt kêu to quá…" }, burst: [["♪", "♫", "☕"], ["--accent", "--series-2"]] },
  mecha: { alarm: { en: "!! Thermal limit", vi: "!! Quá nhiệt" }, burst: [["⚙", "▪", "✦"], ["--accent", "--warn"]] },
  project: { alarm: { en: "// Overclock", vi: "// Quá xung" }, burst: [["▲", "▼", "◢", "◣"], ["#ff2e4d", "#00e5ff", "#ffffff"]] },
  hextech: { alarm: { en: "⚠ Core unstable", vi: "⚠ Lõi bất ổn" }, burst: [["◆", "⬡", "✦"], ["--accent", "#d8b25a"]] },
  mochi: { alarm: { en: "(ﾟДﾟ;) too hot!", vi: "(ﾟДﾟ;) nóng quá!" }, burst: [["♥", "♡", "✦"], ["--accent", "--series-2", "#ffffff"]] },
  nature: { alarm: { en: "Take a breath", vi: "Hít thở chút nào" }, burst: [["✿", "❀", "❦"], ["--series-3", "--series-4", "--accent"]] },
  tet: { alarm: { en: "Calm down, have some tea 🍵", vi: "Bình tĩnh, uống trà 🍵" }, burst: [["🧧", "✿", "✦"], ["#d99a1e", "#c8102e", "#f2c230"]] },
  phosphor: { alarm: { en: "!! Overheat", vi: "!! Quá nhiệt" }, burst: [["1", "0", "+", "#"], ["--accent"]] },
};

/** The flavor of skin `id`, the default skin's for one without its own. */
export function flavorOf(id) {
  return FLAVOR[id] || FLAVOR.glyx;
}

/**
 * The word a skin puts before "just now" in the title bar (docs/ui/themes.html), or null for the
 * plain "Updated just now".
 */
const SYNC = {
  nasa: "LINK OK", mecha: "ONLINE", project: "LINKED", hextech: "ATTUNED", neon: "SYNCED",
  mochi: { en: "synced ♡", vi: "đồng bộ rồi ♡" }, lofi: "synced", phosphor: "[ok] synced",
  tet: { en: "Synced", vi: "Đã đồng bộ" },
};

export function syncWordOf(id) {
  return SYNC[id] ?? null;
}

/** Tết (1/1 of the lunar year) from 2026 on, worked out with sdk/lunar.js. */
const TET = ["2026-02-17", "2027-02-06", "2028-01-26", "2029-02-13", "2030-02-02", "2031-01-23", "2032-02-11", "2033-01-31", "2034-02-19", "2035-02-08",
  "2036-01-28", "2037-02-15", "2038-02-04", "2039-01-24", "2040-02-12", "2041-02-01", "2042-01-22", "2043-02-10", "2044-01-30", "2045-02-17"];
const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"];
const CHI = ["Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"];

/**
 * The skin's line under the date on the Clock card (docs/ui/themes.html), as { en, vi } or "":
 * Mochi cheers you on (and sends you to bed at night), Tết counts the days to Tết.
 */
export function clockLineOf(id, now = new Date(), tod = todOf(now)) {
  if (id === "mochi") return tod === "night" ? { en: "☾ it's late, off to bed (－_－) zzZ", vi: "☾ khuya rồi, ngủ sớm nha (－_－) zzZ" } : { en: "✧ you've got this today (｡•ᴗ•｡)", vi: "✧ hôm nay cũng cố lên nha (｡•ᴗ•｡)" };
  if (id === "lofi") return { en: "♪ lofi beats to code to", vi: "♪ lofi để code" };
  if (id === "tet") {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    for (const iso of TET) {
      const [y, m, d] = iso.split("-").map(Number);
      const days = Math.round((new Date(y, m - 1, d) - today) / 86_400_000);
      const name = `${CAN[(y + 6) % 10]} ${CHI[(y + 8) % 12]}`;
      // The first three days of Tết, then the count to the next one.
      if (days > -3 && days <= 0) return { en: `🧧 Happy Lunar New Year ${name}!`, vi: `🧧 Chúc mừng năm mới ${name}!` };
      if (days > 0) return { en: `🧧 ${days} day${days === 1 ? "" : "s"} to Tết ${name}`, vi: `🧧 Còn ${days} ngày đến Tết ${name}` };
    }
  }
  return "";
}
