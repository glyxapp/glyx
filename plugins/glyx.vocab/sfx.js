// Small sounds for the study screen, made on the spot with WebAudio oscillators (the page has no
// media-src, and nothing is fetched): a rising pair for a right answer, a low note for a wrong
// one, a tick per tile, a short arpeggio at the end of a session, three quick notes for a combo,
// four for a word learnt, a bell for a badge. Off unless the ⋯ menu turns
// them on (studyPrefs.sfx), quiet (a master gain of 0.05), and never the only cue: every sound
// goes with something drawn. The AudioContext is made by the first sound, which only plays from
// a key or a click; it is suspended while the page is out of sight and closed when it goes.
//
// Also here: the page's out-of-sight mark (html[data-hidden], which pauses every animation in
// vocab.css, so no motion runs while the screen is hidden or the host hides the app), and
// calm() as fx.js says it.
window.VocabSfx = (() => {
  const AC = () => window.AudioContext || window.webkitAudioContext || null;
  let ctx = null;
  let master = null;

  const available = () => !!AC();
  /** The user turned sounds on (studyPrefs.sfx); off by default. */
  const on = () => study.h?.prefs?.value?.sfx === true;

  function context() {
    if (!available()) return null;
    try {
      if (!ctx || ctx.state === "closed") {
        ctx = new (AC())();
        master = ctx.createGain();
        master.gain.value = 0.05;
        master.connect(ctx.destination);
      }
      if (ctx.state === "suspended") ctx.resume?.().catch?.(() => {});
      return ctx;
    } catch {
      ctx = null;
      return null;
    }
  }

  /** One note: `type` wave at `freq` Hz from `at` (s after now) for `dur` s, 6 ms attack, then an exponential release. */
  function note(c, freq, at, dur, type = "sine", vol = 1) {
    const t0 = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  const SOUNDS = {
    right: (c) => (note(c, 660, 0, 0.07), note(c, 990, 0.07, 0.07)),
    wrong: (c) => note(c, 220, 0, 0.14, "triangle", 0.6),
    // 0.02 of the whole: master is 0.05, so 0.4 of it.
    tile: (c) => note(c, 1200, 0, 0.015, "sine", 0.4),
    done: (c) => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(c, f, i * 0.04, 0.12)),
    // C6 E6 G6, 50 ms each: a combo of 5 or 10.
    combo: (c) => [1046.5, 1318.51, 1567.98].forEach((f, i) => note(c, f, i * 0.05, 0.05, "sine", 0.7)),
    // A word learnt (box 4): four notes up, a little slower than the end of a session.
    learnt: (c) => [659.25, 783.99, 987.77, 1318.51].forEach((f, i) => note(c, f, i * 0.06, 0.14, "sine", 0.8)),
    // A badge: two bell partials dying away over 800 ms.
    badge: (c) => (note(c, 1568, 0, 0.8, "sine", 0.8), note(c, 2349, 0.005, 0.6, "sine", 0.35)),
  };

  /** Plays `name` when sounds are on (or `force`, the menu's sample); nothing where WebAudio is not. */
  function play(name, force = false) {
    if ((!force && !on()) || !SOUNDS[name] || hidden()) return false;
    const c = context();
    if (!c) return false;
    try {
      SOUNDS[name](c);
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    try {
      ctx?.close?.();
    } catch {}
    ctx = null;
    master = null;
  }

  /** Motion is not wanted (fx.js, loaded after this file: read when called). */
  const calm = () => !!window.VocabFx?.calm();

  /** The host hides the app while the page stays visible (context.visible false: a page app behind another page, the main window minimised or in the tray). */
  let unseen = false;
  const hidden = () => document.visibilityState === "hidden" || unseen;
  const mark = () => document.documentElement?.toggleAttribute?.("data-hidden", hidden());
  function away() {
    mark();
    if (!hidden()) return;
    try {
      ctx?.suspend?.();
    } catch {}
    window.VocabSpeech?.stop();
  }
  mark();
  document.addEventListener("visibilitychange", away);
  addEventListener("message", (e) => {
    const m = e?.data;
    if (e.source !== window.parent || !m || m.glyx !== 1 || m.event !== "context") return;
    unseen = m.data?.visible === false;
    away();
  });
  addEventListener("pagehide", close);

  return { available, on, play, close, calm };
})();
