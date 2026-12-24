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

/** The dialogs trapFocus keeps the keys in, as they opened: the last one still shown is in front. */
const traps = [];
let watching = false;

/**
 * A key pressed with the focus on nothing is the dialog's in front. A click on a dialog's plain
 * text leaves the focus on the body, and so does a control redrawn while it had it; the dialog's
 * own listeners are on its element and heard nothing then: Esc did not close Settings, a widget's
 * drawer or Add widget, and Tab went on in the page behind. Esc is sent again from the dialog, so
 * whatever would hear it from a control inside hears it once; after Tab, a focus that landed
 * outside comes back to the dialog's first control (its last with Shift).
 */
function strayKey(e) {
  if ((e.key !== "Escape" && e.key !== "Tab") || (e.target !== document.body && e.target !== document.documentElement)) return;
  while (traps.length && !traps.at(-1).isConnected) traps.pop();
  const box = traps.at(-1);
  if (!box?.getClientRects().length) return;
  if (e.key === "Tab") {
    return void setTimeout(() => box.isConnected && !box.contains(document.activeElement) && focusable(box).at(e.shiftKey ? -1 : 0)?.focus());
  }
  e.stopImmediatePropagation();
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

/**
 * Keeps Tab and Shift+Tab in `box`, a modal dialog (the page behind it does not take the keys),
 * round from its last control to its first.
 */
export function trapFocus(box) {
  traps.push(box);
  if (!watching) (watching = true), addEventListener("keydown", strayKey, true);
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

/**
 * Where what lies under the title bar starts, for its `top`: the bar's bottom as laid out, not as
 * drawn. Hidden (full screen, Auto-hide the title bar) it is slid up out of the window, and a screen
 * placed by where it was drawn covered it once it was back. While it is hidden shell.css puts
 * them at the top edge.
 */
export function underTitleBar() {
  const bar = document.querySelector(".titlebar");
  return `${bar.offsetTop + bar.offsetHeight}px`;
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
