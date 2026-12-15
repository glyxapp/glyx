// The study screen's small effects: "+13" rising from the bar after a grade, a burst of dots when
// a word is learnt, a glow, and the summary's XP counting up (a CSS animation of a registered
// property, resumed where it was after a redraw). All CSS (vocab.css fx-), no timer:
// a node is added to the screen (.st) after it is drawn, takes its place from its anchor's box,
// and goes on its animationend, or with the next draw, which replaces everything in .st. Nothing
// is made when motion is not wanted (calm): the system asks for less, or the user chose Calm
// effects (studyPrefs.fx), which also sets html[data-calm] so the CSS stops every animation.
window.VocabFx = (() => {
  /** Motion is not wanted: the system asks for less, or the user chose Calm (studyPrefs.fx). */
  function calm() {
    try {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return true;
    } catch {}
    return study.h?.prefs?.value?.fx === "calm";
  }
  /** html[data-calm] as the user chose (main.js drawStudy, through VocabHome.after). */
  const sync = () => document.documentElement?.toggleAttribute?.("data-calm", study.h?.prefs?.value?.fx === "calm");

  const stage = () => $("panel")?.querySelector?.(".st") || null;
  /** A node of `cls` over `anchor` (its centre, in .st's box), or null when calm or nothing to anchor to. */
  function over(anchor, cls) {
    const root = stage();
    if (calm() || !root || !anchor) return null;
    const n = S.el("span", cls);
    n.setAttribute("aria-hidden", "true");
    const a = anchor.getBoundingClientRect?.();
    const r = root.getBoundingClientRect?.();
    if (a && r) {
      n.style.left = `${Math.round(a.left - r.left + a.width / 2)}px`;
      n.style.top = `${Math.round(a.top - r.top + a.height / 2)}px`;
    }
    n.addEventListener("animationend", (ev) => ev.target === n && n.remove());
    root.append(n);
    return n;
  }

  /** `text` ("+13") rising 28 px from `anchor` over 700 ms. */
  function float(anchor, text, cls = "") {
    const n = over(anchor, `fx-float${cls ? ` ${cls}` : ""}`);
    if (n) n.textContent = text;
    return n;
  }

  /** Ten dots flying out of `anchor` (650 ms), in the theme's colours. */
  function burst(anchor) {
    const n = over(anchor, "fx-burst");
    if (!n) return null;
    const colors = ["--ok", "--accent", "--warn", "--series-2"];
    for (let i = 0; i < 10; i++) {
      const dot = S.el("i");
      dot.style.setProperty("--a", `${i * 36 + (i % 2) * 12}deg`);
      dot.style.setProperty("--r", `${22 + (i % 3) * 8}px`);
      dot.style.setProperty("--c", `var(${colors[i % colors.length]})`);
      n.append(dot);
    }
    // The last dot's end takes the whole burst away (the dots' own events bubble to it).
    n.addEventListener("animationend", (ev) => ev.target === n.lastChild && n.remove());
    return n;
  }

  /**
   * An impact frame: `anchor`'s box lit in `color` (a theme variable's name) for two frames, then
   * gone in 160 ms, so an answer that moves straight on is still seen to land, right or wrong.
   */
  function flash(anchor, color = "--ok") {
    const n = over(anchor, "fx-flash");
    if (!n) return null;
    const a = anchor.getBoundingClientRect?.();
    if (a) {
      n.style.width = `${Math.round(a.width)}px`;
      n.style.height = `${Math.round(a.height)}px`;
    }
    n.style.setProperty("--c", `var(${color})`);
    return n;
  }

  /** A 300 ms glow around `node`'s border in `color` (a theme variable's name). */
  function glow(node, color = "--ok") {
    if (calm() || !node) return;
    node.style.setProperty("--fx-glow", `var(${color})`);
    node.classList.add("fx-glow");
    node.addEventListener("animationend", () => node.classList.remove("fx-glow"));
  }

  /** How long the XP counts up (vocab.css fx-count). */
  const COUNT_MS = 900;
  /**
   * `node` showing `n`: counting up from 0 over 900 ms from `since` (a timestamp: a redraw goes on
   * where the count was, by a negative animation-delay), through the registered --xp property
   * and a CSS counter; at once when calm or once the time is past. Its aria-label says the
   * number, whatever the counter shows.
   */
  function countUp(node, n, since = Date.now()) {
    if (!node) return;
    const to = Math.max(0, Math.round(n));
    node.setAttribute("aria-label", String(to));
    const gone = Date.now() - since;
    if (calm() || !(gone >= 0 && gone < COUNT_MS)) {
      node.classList.remove("fx-count");
      node.textContent = fmt(to);
      return;
    }
    node.textContent = "";
    node.classList.add("fx-count");
    node.style.setProperty("--xp", String(to));
    node.style.setProperty("--fx-delay", `${-gone}ms`);
  }

  return { calm, sync, float, burst, flash, glow, countUp };
})();
