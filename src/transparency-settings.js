// Settings › Appearance › Transparency, a part of app-settings.js (its `ctx`: { win, wall, preview,
// group, item, seg, slider }; `win` is the draft's window). What each setting does depends on the
// window's mode (docs/settings.md §3.1): pinned to the desktop with the cards alone (window.desktop
// "cards"), the window has no background, effect or picture; on top of other apps it is seldom
// focused, so Mica and Acrylic stay solid; the picture shows only while the window is solid.
// sync() says so where each is set, as they change.

import { h } from "./dom.js";
import { t } from "./i18n.js";
import { text } from "./text.js";

/** Returns { group, wallNote }: the Transparency group, and the note under Wallpaper (Colors). */
export function transparencyGroup({ win, wall, preview, group, item, seg, slider }) {
  const wallNote = h("div", { class: "as-desc as-warn", hidden: true });
  const opacityNote = h("div", { class: "as-desc" });
  const effectWarn = h("div", { class: "as-desc as-warn", hidden: true });
  const [effectNote, effects] = seg([
    ["auto", text({ en: "Clear", vi: "Trong suốt" }), t("Shows the desktop behind Glyx as it is, sharp.")],
    ["blur", t("Blur"), t("Frosts the desktop so text stays readable on busy wallpapers.")],
    ["mica", "Mica", t("Smooth Windows material. Windows draws it solid while Glyx is not focused.")],
    ["acrylic", "Acrylic", t("Frosted Windows material. Windows draws it solid while Glyx is not focused.")],
  ], win.backdrop === "none" ? "auto" : win.backdrop, (v) => { win.backdrop = v; preview(); sync(); });
  const sync = () => {
    const bare = win.mode === "widget" && win.desktop !== "window";
    for (const b of effects.children) b.disabled = bare;
    effectWarn.hidden = !(bare || (win.mode === "top" && ["mica", "acrylic"].includes(win.backdrop)));
    effectWarn.textContent = bare ? t("Not used while Glyx is pinned to the desktop with the cards alone.")
      : t("Glyx stays on top while you work in other apps, so it is seldom focused and Windows draws this solid most of the time. Blur stays see-through.");
    opacityNote.textContent = bare ? t("How solid the cards are. Pinned to the desktop with the cards alone, the window has no background.")
      : t("How solid the window and cards are. Lower shows more of what is behind.");
    wallNote.hidden = !(wall && (bare || win.opacity < 0.99));
    wallNote.textContent = bare ? t("Not shown while Glyx is pinned to the desktop with the cards alone.")
      : t("Not shown while the window is see-through: set Window opacity to 100%.");
  };
  sync();
  const pinned = win.mode === "widget";
  return {
    wallNote,
    group: group(t("Transparency"), pinned ? t("Glyx is pinned to the desktop (General › Mode): kept below other windows, like part of the desktop.") : null,
      ...(pinned ? [item(t("Pinned to the desktop"), ...seg([
        ["cards", t("Cards only"), t("The cards float on the wallpaper. The window has no background, effect or picture.")],
        ["window", t("Whole window"), t("The window keeps its background, as when it is not pinned: the effect, opacity and picture below apply.")],
      ], win.desktop || "cards", (v) => { if (v === "cards") delete win.desktop; else win.desktop = v; preview(); sync(); }))] : []),
      item(t("Background effect"), h("div", {}, effectNote, effectWarn), effects),
      item(t("Window opacity"), opacityNote,
        slider(20, 100, Math.round(win.opacity * 100), "%", (v) => { win.opacity = v / 100; preview(); sync(); })),
      item(t("Card frames"), ...seg([
        ["fade", t("Fade"), t("Card borders, the window's edge and card shadows fade with the window, so at low opacity only the content shows.")],
        ["keep", t("Keep"), t("Card borders and shadows stay as the skin draws them, so each card keeps its outline over the desktop.")],
      ], win.frames || "fade", (v) => { win.frames = v; preview(); }))),
  };
}
