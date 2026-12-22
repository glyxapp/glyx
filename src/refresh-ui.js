// Refresh feedback (docs/widget-architecture.md §13.26), out of main.js. A refresh button's ↻
// spins while the refresh runs, SPIN_MIN at least, and a click then does nothing; the page says
// how it went ({ type: "refreshed", result: "new" | "same" | "error", message }, glyx-sdk.js) and
// the button shows it for MARK_MS: ✓, "up to date" or ⚠ with the reason as its tooltip. A page
// that never says (an older SDK, a crash) stops the spin after REFRESH_WAIT with no mark. The
// title bar's ↻ (and F5) does every card at once.

import { t } from "./i18n.js";

const SPIN_MIN = 600;
const MARK_MS = 1500;
const REFRESH_WAIT = 20000;
const RESULTS = { new: ["check", t("Updated")], same: ["same", t("Nothing new")], error: ["warn", t("Refresh failed")] };
const delay = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const $ = (sel) => document.querySelector(sel);

/** Says `text` to screen readers (the shell's live region). */
function announce(text) {
  const live = $("#live");
  if (!live) return;
  live.textContent = "";
  requestAnimationFrame(() => (live.textContent = text));
}

function setBusy(btn, busy) {
  btn.classList.toggle("busy", busy);
  btn.setAttribute("aria-busy", String(busy));
}

/**
 * `deps`: { byId, headless (main.js's maps), post(w, msg), refresh(id, reason, fresh), renderSync() }.
 * Returns { manualRefresh(id, { quiet }), refreshAll(), refreshed(w, m) (the page's word on how it went) }.
 */
export function refreshFeedback(deps) {
  /**
   * A refresh button's refresh of card `id`: resolves with how it went, or null when the page did
   * not say. `quiet` (Refresh all): the card's button neither spins nor shows a mark.
   */
  function manualRefresh(id, { quiet = false } = {}) {
    const w = deps.byId.get(id);
    if (!w?.ready) return Promise.resolve(null);
    if (w.manual) return w.manual.done;
    const btn = quiet ? null : w.el.querySelector(".w-refresh");
    const m = { started: Date.now(), timer: 0, said: false };
    m.done = new Promise((resolve) => {
      m.finish = async (result, message) => {
        if (m.said) return;
        m.said = true;
        clearTimeout(m.timer);
        if (btn) await delay(SPIN_MIN - (Date.now() - m.started));
        if (w.manual === m) w.manual = null;
        if (btn) {
          setBusy(btn, false);
          if (result) showResult(w, btn, result, message);
        }
        resolve(result);
      };
    });
    w.manual = m;
    if (btn) {
      clearResult(w, btn);
      setBusy(btn, true);
    }
    m.timer = setTimeout(() => m.finish(null), REFRESH_WAIT);
    deps.post(w, { event: "refresh", data: "manual", fresh: true });
    return m.done;
  }

  function showResult(w, btn, result, message) {
    const [name, text] = RESULTS[result];
    const tip = result === "error" && message ? message : text;
    btn.dataset.result = result;
    btn.querySelector("use")?.setAttribute("href", `#${name}`);
    btn.title = tip;
    announce(`${w.cfg.title}: ${tip}`);
    w.resultTimer = setTimeout(() => clearResult(w, btn), MARK_MS);
  }

  function clearResult(w, btn) {
    clearTimeout(w.resultTimer);
    if (!btn.dataset.result) return;
    delete btn.dataset.result;
    btn.querySelector("use")?.setAttribute("href", "#refresh");
    btn.title = t("Refresh");
  }

  /**
   * The title bar's ↻ (and F5): every card refreshes, the button spins until each said how it went
   * (or timed out), then "Updated just now" flashes. Widgets off their page refresh too.
   */
  let refreshingAll = false;
  async function refreshAll() {
    if (refreshingAll) return;
    refreshingAll = true;
    const btn = $("#btnRefresh");
    const started = Date.now();
    setBusy(btn, true);
    for (const id of deps.headless.keys()) deps.refresh(id, "manual", true);
    const results = await Promise.all([...deps.byId.keys()].map((id) => manualRefresh(id, { quiet: true })));
    await delay(SPIN_MIN - (Date.now() - started));
    setBusy(btn, false);
    refreshingAll = false;
    deps.renderSync();
    const sync = $("#sync");
    sync.classList.remove("flash");
    void sync.offsetWidth;
    sync.classList.add("flash");
    const failed = results.filter((r) => r === "error").length;
    announce(!failed ? t("Refreshed") : failed > 1 ? t("Refreshed; {n} widgets could not refresh", { n: failed }) : t("Refreshed; 1 widget could not refresh"));
  }

  /** How a refresh button's refresh went (manualRefresh); none is waited for: nothing to do. */
  const refreshed = (w, m) => Object.hasOwn(RESULTS, m.result) && w.manual?.finish(m.result, m.message && String(m.message).slice(0, 300));

  return { manualRefresh, refreshAll, refreshed };
}
