// DOM helpers shared by the shell's modules. form.js keeps its own copy of `h`: the web
// configurator loads that file alone, so it depends on nothing but the DOM.

// Facet's coloured icons (facet.js) are a DOM helper too: Add widget's categories take them here.
export { categoryIcon } from "./facet.js";

/** An element: `on*` attributes become listeners, `true` an empty attribute; false and null are left out, so are null children. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.filter((c) => c != null));
  return el;
}

/**
 * The keys of a menu (role="menu"), as in a native one: arrows, Home and End move between its
 * items, round from the last to the first.
 */
export function menuKeys(menu) {
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement);
    const n = items.length;
    const go = { ArrowDown: at + 1, ArrowUp: at < 0 ? n - 1 : at - 1, Home: 0, End: n - 1 }[e.key];
    if (go == null) return;
    e.preventDefault();
    items[(go + n) % n].focus();
  });
}

/** What Tab can reach in `box`, in order. */
const focusable = (box) => [...box.querySelectorAll('button, [href], input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])')]
  .filter((x) => !x.disabled && x.tabIndex !== -1 && x.getClientRects().length);

/**
 * Keeps Tab and Shift+Tab in `box`, a modal dialog (the page behind it does not take the keys),
 * round from its last control to its first.
 */
export function trapFocus(box) {
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.defaultPrevented) return;
    const all = focusable(box);
    if (!all.length) return;
    const [first, last] = [all[0], all.at(-1)];
    const at = document.activeElement;
    if (e.shiftKey ? at === first || !box.contains(at) : at === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  });
}

/** An icon from the sprite in index.html. */
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "i");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${name}`);
  svg.append(use);
  return svg;
}

/**
 * Marks a card (dashboard or Widget lab) whose page says it still spills out after fitting
 * (glyx-sdk.js auditFit, docs/responsive.md): `data-overflow` is x, y or xy, and the tooltip of
 * the mark says by how much and where. Nothing shows on the dashboard; the lab draws it, and
 * tools/responsive reads it.
 */
export function markOverflow(card, m) {
  const x = Math.max(0, Number(m?.x) || 0), y = Math.max(0, Number(m?.y) || 0);
  const key = `${x ? "x" : ""}${y ? "y" : ""}`;
  if (!key) {
    delete card.dataset.overflow;
    delete card.dataset.overflowAt;
    return;
  }
  card.dataset.overflow = key;
  const where = Array.isArray(m.where) ? m.where.map(String).slice(0, 3).join("; ") : "";
  card.dataset.overflowAt = `${x ? `${x} px across` : ""}${x && y ? ", " : ""}${y ? `${y} px down` : ""}${where ? `: ${where}` : ""}`.slice(0, 300);
}

/**
 * Keeps text block `el` at its present height while `on` (the lines that do not fit end in …,
 * shell.css .held), and lets it go when not. For text swapped under the pointer: a block that grew
 * or shrank moved what the pointer was on, which swapped the text back, and so on at every move.
 */
export function holdHeight(el, on) {
  if (!on) return void (el.style.height = el.style.webkitLineClamp = "", el.classList.remove("held"));
  if (el.classList.contains("held")) return;
  const px = el.getBoundingClientRect().height;
  el.style.height = `${px}px`;
  el.style.webkitLineClamp = String(Math.max(1, Math.round(px / (parseFloat(getComputedStyle(el).lineHeight) || 17))));
  el.classList.add("held");
}
