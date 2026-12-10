// Reading words aloud with the system's voices (Web Speech). The page's CSP has no media-src,
// so <audio> is blocked; speech synthesis is not. The voice must speak the language being
// learnt: an English voice never reads hanzi, and Cantonese never stands in for Mandarin. The
// list fills in after the page loads (the first getVoices() is often empty), so it is read
// again on voiceschanged.
window.VocabSpeech = (() => {
  const can = "speechSynthesis" in window;
  let voices = [];
  const listeners = [];
  if (can) {
    const load = () => {
      voices = speechSynthesis.getVoices();
      for (const cb of listeners) cb();
    };
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    addEventListener("pagehide", () => speechSynthesis.cancel());
  }
  const norm = (tag) => (tag || "").replace(/_/g, "-");

  /** The voice tag a pack wants for these options: "ja-JP", or by accent (en) or characters (zh). */
  function want(pack, cfg) {
    if (typeof pack.voice === "string") return pack.voice;
    return pack.voice?.map?.[cfg[pack.voice.by]] || Object.values(pack.voice?.map || {})[0] || pack.lang;
  }

  /** The best installed voice for the pack, or null: a natural one of the tag, any of it, then the accepted ones. */
  function voiceFor(pack, cfg) {
    if (!can) return null;
    const tag = want(pack, cfg).toLowerCase();
    const never = (pack.voice?.never || []).map((t) => t.toLowerCase());
    const ok = voices.filter((v) => !never.some((n) => norm(v.lang).toLowerCase().startsWith(n)));
    const exact = ok.filter((v) => norm(v.lang).toLowerCase() === tag);
    const accepted = (pack.voice?.accept || []).map((t) => t.toLowerCase());
    return exact.find((v) => /natural|neural|online/i.test(v.name)) || exact[0]
      || accepted.map((t) => ok.find((v) => norm(v.lang).toLowerCase() === t)).find(Boolean)
      || (!accepted.length && ok.find((v) => norm(v.lang).toLowerCase().split("-")[0] === tag.split("-")[0]))
      || null;
  }

  let playing = null;
  let current = null;
  /**
   * Speaks `text` in the pack's language; `button` shows it is speaking until it ends, and
   * `done` is called then (Listen, listen.js: what comes next waits for the voice).
   */
  function speak(text, { pack, cfg, button, sentence = false, done = null }) {
    if (!can || !text) return false;
    const voice = voiceFor(pack, cfg);
    if (!voice) return false;
    const rate = Number(cfg.rate) || 0.9;
    return utter(text, voice, want(pack, cfg), (pack.script === "Latn" ? rate : rate * 0.9) - (sentence ? 0.05 : 0), button, done);
  }

  function utter(text, voice, lang, rate, button, done) {
    speechSynthesis.cancel();
    playing?.classList.remove("on");
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.voice = voice;
    u.rate = rate;
    playing = button || null;
    current = u;
    button?.classList.add("on");
    // cancel() ends the one before with an error after this one has started: only the
    // utterance still playing turns its button off, and tells `done`.
    u.onend = u.onerror = () => {
      if (current !== u) return;
      button?.classList.remove("on");
      current = null;
      done?.();
    };
    speechSynthesis.speak(u);
    return true;
  }

  /**
   * A voice of another language (the meanings' language: "vi", "en"), a natural one first, or
   * null: Windows has a Vietnamese voice only where its language pack is installed.
   */
  function voiceOf(lang) {
    if (!can || !lang) return null;
    const tag = lang.toLowerCase();
    const of = voices.filter((v) => norm(v.lang).toLowerCase().split("-")[0] === tag);
    return of.find((v) => /natural|neural|online/i.test(v.name)) || of[0] || null;
  }
  /** Speaks `text` in `lang` (a meaning), if a voice of it is installed; false if none. */
  function sayIn(text, lang, { rate = 1, done = null } = {}) {
    const voice = voiceOf(lang);
    if (!voice || !text) return false;
    return utter(text, voice, voice.lang, rate, null, done);
  }

  function stop() {
    // Stopped on purpose: nothing waiting on the voice hears it end.
    current = null;
    if (can) speechSynthesis.cancel();
    playing?.classList.remove("on");
  }

  return { voiceFor, voiceOf, speak, sayIn, stop, onVoices: (cb) => listeners.push(cb), get ready() { return voices.length > 0; } };
})();
