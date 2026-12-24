// The size step of Add widget (docs/widget-architecture.md §13.4b): after picking a plugin, its
// sizes on the page's grid of 24 cells, with the widget itself running at the one picked (a lab
// instance, widget lab's previewCard), so the choice is made on what it shows. The size picked
// first is the plugin's own default, or the tallest that fits what is left of the page's 16-row
// screen. Under them, any other size within its limits, typed (custom-size.js).

import { bySize, CELLS, GAP, layoutsOf, sizeLimits, tierLabel } from "./grid.js";
import { customSize } from "./custom-size.js";
import { previewCard } from "./lab.js";
import { h, trapFocus } from "./dom.js";
import { t } from "./i18n.js";

const { invoke } = window.__TAURI__.core;

/**
 * Asks the size of `widget` (a new widget for glyx.yml) going onto page `pi`. Resolves the widget
 * with `cols` (and `rows` when one was picked; then it is Fixed), or null when the user goes back.
 * `env`: settingsEnv, with freeRows(pi), cellPx() and lab ({ vars, locale, timeZone }).
 */
export async function chooseSize(widget, s, pi, env) {
  const manifest = s.plugins[widget.plugin];
  const variant = widget.variant ?? Object.keys(manifest?.variants || {})[0] ?? null;
  const limits = sizeLimits(manifest, variant);
  const fitsLimits = ([w, hh]) => w >= limits.min[0] && w <= limits.max[0] && hh >= limits.min[1] && hh <= limits.max[1];
  // The shapes it lays itself out for, else ¼ ⅓ ½ of the page by 2–16 rows.
  const shapes = limits.shapes.length ? limits.shapes : [[6, 2], [6, 4], [6, 8], [8, 4], [8, 8], [12, 4], [12, 8], [12, 16]];
  // Smallest first: narrowest, then shortest (3×2, 6×2, 6×4, 6×8, 12×2, 12×4…); its three main
  // layouts (manifest size.layouts) carry their names.
  const NAMES = { standard: t("Standard"), medium: t("Medium"), minimal: t("Minimal") };
  const named = layoutsOf(manifest, variant);
  const nameOf = (cols, rows) => NAMES[named.find((l) => l.cols === cols && l.rows === rows)?.name] || "";
  const choices = shapes.filter(fitsLimits).sort(bySize)
    .map(([cols, rows]) => ({ cols, rows, tier: tierLabel(cols, rows), name: nameOf(cols, rows) }));
  const defaultCols = Number(/^(\d+)x/.exec(manifest?.size?.default || "")?.[1]) || 6;
  if (choices.length < 2) return { ...widget, cols: choices[0]?.cols ?? defaultCols };

  // Its own default size, as the dashboard gives it when nothing is set.
  const auto = choices.find((c) => c.cols === defaultCols && c.rows === limits.cap) || null;
  const free = env.freeRows?.(pi) ?? null;
  const fits = free ? choices.filter((c) => c.cols === defaultCols && c.rows > 2 && c.rows <= free).pop() : null;
  let picked = auto || fits || choices.find((c) => c.cols === defaultCols) || choices[0];

  let lab = null;
  try {
    // A preset or gallery setup runs with its own options; a blank one with yours (lab_open).
    lab = await invoke("lab_open", { plugin: widget.plugin, config: widget.config ?? null });
  } catch {}

  return new Promise((resolve) => {
    const cell = env.cellPx?.() || (1282 - 2 * GAP - (CELLS - 1) * GAP) / CELLS;
    const list = h("div", { class: "as-sizes f-sizes", role: "radiogroup", "aria-label": t("Size") });
    const stage = h("div", { class: "as-stage" });
    const note = h("p", { class: "as-note" });
    let preview = null;
    let timer = 0;
    // Held on a step arrow, sizes go by fast: the widget is run at the one it stops on.
    const custom = customSize({ limits, onPick(cols, rows) {
      picked = choices.find((c) => c.cols === cols && c.rows === rows) || { cols, rows };
      clearTimeout(timer);
      timer = setTimeout(draw, 200);
    } });

    const draw = () => {
      clearTimeout(timer);
      custom?.set(picked.cols, picked.rows, !choices.includes(picked));
      list.replaceChildren(...choices.map((c) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(c === picked), title: t("{cols} of 24 cells × {rows} rows", { cols: c.cols, rows: c.rows }) },
          h("span", {}, c.name ? `${c.name} ${c.cols}×${c.rows}` : `${c.cols}×${c.rows}`), h("small", {}, c.tier));
        b.onclick = () => {
          picked = c;
          draw();
        };
        return b;
      }));
      note.textContent = [
        picked === fits && free ? t("Fills the {n} rows left on this page's screen.", { n: free }) : "",
        picked === auto ? t("Its default size.") : "",
        lab && !widget.config ? t("The preview shows this widget with the options of one you already have, or its defaults.") : "",
      ].filter(Boolean).join(" ");
      preview?.destroy();
      preview = null;
      stage.replaceChildren();
      if (!lab) return;
      preview = previewCard(lab, { variant, cols: picked.cols, rows: picked.rows, cell, reload: Date.now() }, env.lab);
      // Laid out at its real size and scaled down to the stage (360 px, 12 of padding a side).
      const k = Math.min(1, 336 / preview.px[0], 300 / preview.px[1]);
      preview.card.style.transform = `scale(${k})`;
      preview.card.style.transformOrigin = "0 0";
      stage.append(h("div", { style: `width:${Math.ceil(preview.px[0] * k)}px;height:${Math.ceil(preview.px[1] * k)}px;overflow:hidden` }, preview.card));
    };

    const finish = (ok) => {
      // Enter in a size box adds it at what is typed there.
      if (ok) custom?.commit();
      clearTimeout(timer);
      preview?.destroy();
      removeEventListener("keydown", onKey, true);
      scrim.remove();
      box.remove();
      if (!ok) return resolve(null);
      // It goes where it fits; a size picked other than its own is the user's (Fixed).
      const out = { ...widget, cols: picked.cols };
      if (picked !== auto) Object.assign(out, { rows: picked.rows, fixed: true });
      resolve(out);
    };
    const onKey = (e) => {
      if (e.key === "Escape") (e.stopPropagation(), finish(false));
      if (e.key === "Enter" && !e.target.closest?.("button")) finish(true);
    };
    const scrim = h("div", { class: "wp-scrim", onclick: () => finish(false) });
    const box = h("section", { class: "wpanel as-box", role: "dialog", "aria-label": t("Size of {name}", { name: manifest?.name || widget.plugin }) },
      h("header", { class: "wp-head" }, h("b", {}, manifest?.name || widget.plugin), h("span", { class: "wp-route" }, t("· Size")),
        h("span", { class: "wp-plugin" }, t("on a page 24 cells across")),
        h("button", { class: "ibtn", title: t("Back (Esc)"), onclick: () => finish(false) }, "✕")),
      h("div", { class: "as-body" }, h("div", { class: "as-left" }, list, custom?.el, note), stage),
      h("footer", { class: "as-foot" },
        h("button", { class: "btn", onclick: () => finish(false) }, t("Back")),
        h("button", { class: "btn primary", onclick: () => finish(true) }, t("Add widget"))));
    box.setAttribute("aria-modal", "true");
    trapFocus(box);
    addEventListener("keydown", onKey, true);
    document.getElementById("win").append(scrim, box);
    draw();
    box.querySelector('[aria-checked="true"]')?.focus();
  });
}

