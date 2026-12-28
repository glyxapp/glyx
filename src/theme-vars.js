// The theme as plugin pages get it: the CSS variables the shell shares with them, so every widget
// follows the theme (docs/themes.md §3.1). --hero-color, --glow and --bar-fill* are empty unless
// the theme sets them; plugins fall back.

import { withSkins } from "./dialog.js";

const THEME_VARS = [
  "--font", "--mono", "--surface", "--surface-2", "--hover", "--border", "--text", "--dim", "--faint",
  "--accent", "--accent-soft", "--on-accent", "--ok", "--warn", "--err", "--err-soft", "--text-shadow",
  "--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6", "--up", "--down", "--grid-line",
  "--r", "--display", "--display-weight", "--display-track", "--hero-color", "--glow",
  "--bar-h", "--bar-r", "--bar-fill", "--bar-fill-warn", "--check-r", "--mo",
];

/** The shared variables as a computed style has them. */
export const readVars = (cs) => Object.fromEntries(THEME_VARS.map((v) => [v, cs.getPropertyValue(v).trim()]));

let last = null;

/**
 * The app's own, as the document has them now. Every frame is told its theme in one go (a skin, a
 * save, the time of day): the style is computed once for all of them, not once a frame. Kept only
 * to the end of this task, and only while the root element says the same, so nothing read later
 * is stale. A copy: the caller adds the widget's own look to it.
 */
export function appVars() {
  const root = document.documentElement;
  const key = `${root.className}|${root.getAttribute("style")}|${JSON.stringify(root.dataset)}`;
  if (last?.key !== key) {
    // Read with a package skin's CSS on, though a trusted dialog turns it off meanwhile (dialog.js).
    last = { key, vars: withSkins(() => readVars(getComputedStyle(root))) };
    queueMicrotask(() => (last = null));
  }
  return { ...last.vars };
}
