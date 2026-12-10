// Listen (Play's first card, L): a round of words read aloud, hands-free. Each word is said,
// then its meaning (said too where Windows has a voice of the meanings' language, as Vietnamese
// with its language pack; else shown for a moment), then its example sentence, and the next word
// comes by itself: a desk-side way to hear the words while doing something else. Space pauses,
// ← → step, L adds a new word to Learning, Esc goes back. A round is 20 words of the games'
// pool (the words being learnt first); it can go on with 20 more, or loop.
//
// No timer, as in the rest of the page: a step waits for the voice to end (speech.js `done`),
// and where nothing is said, for a CSS animation (.ls-wait) to end, its length the wait; a
// watchdog animation moves on if a voice never says it ended. Out of sight, animations stand
// still (html[data-hidden]): a step with a voice still follows the last; one without is
// skipped when words were said in this round, and the round pauses where none can be.
//
// It writes nothing but a word put in Learning by L: no game, no record, no review.
window.VocabListen = (() => {
  const STR = {
    listen: { en: "Hands-free listening", vi: "Nghe rảnh tay" },
    listenSub: { en: "Words, meanings and examples read aloud, one after another: hear them while you work", vi: "Từ, nghĩa và câu ví dụ được đọc nối tiếp: vừa làm việc vừa nghe" },
    start: { en: "Start listening", vi: "Bắt đầu nghe" },
    noVoice: { en: "No voice for this language: the words are shown one by one", vi: "Máy chưa có giọng đọc cho ngôn ngữ này: từ sẽ hiện lần lượt" },
    meanVoice: { en: "Meanings read aloud too", vi: "Đọc cả nghĩa tiếng Việt" },
    meanShown: { en: "Meanings shown (no voice for them)", vi: "Nghĩa chỉ hiện ra (máy chưa có giọng tiếng Việt)" },
    of: { en: "{i}/{n}", vi: "{i}/{n}" },
    word: { en: "Word", vi: "Từ" },
    meaning: { en: "Meaning", vi: "Nghĩa" },
    example: { en: "Example", vi: "Ví dụ" },
    pause: { en: "Pause", vi: "Tạm dừng" },
    play: { en: "Play", vi: "Phát" },
    prev: { en: "Previous word", vi: "Từ trước" },
    next: { en: "Next word", vi: "Từ tiếp" },
    loop: { en: "Loop", vi: "Lặp lại" },
    loopTitle: { en: "Start the round again at its end (O)", vi: "Hết lượt thì nghe lại từ đầu (O)" },
    back: { en: "Back", vi: "Quay lại" },
    paused: { en: "Paused", vi: "Đang tạm dừng" },
    learnIt: { en: "Learn this word", vi: "Học từ này" },
    learning: { en: "Learning ◐", vi: "Đang học ◐" },
    known: { en: "Known ✓", vi: "Đã thuộc ✓" },
    done: { en: "You listened to {n} words", vi: "Bạn đã nghe {n} từ" },
    doneSub: { en: "Nothing was graded: your reviews stay as they were", vi: "Không chấm điểm: lịch ôn tập của bạn giữ nguyên" },
    more: { en: "20 more words", vi: "Nghe tiếp 20 từ" },
    again: { en: "Listen again", vi: "Nghe lại lượt này" },
    toGames: { en: "Back to games", vi: "Về trò chơi" },
    live: { en: "{w}: {m}", vi: "{w}: {m}" },
    keys: { en: "Space pause · ← → words · L learn · O loop · Esc back", vi: "Space tạm dừng · ← → đổi từ · L học từ này · O lặp lại · Esc quay lại" },
  };
  const T = host.strings(STR);
  const ROUND = 20;
  const WAIT = { word: 1600, mean: 2400, ex: 3600, gap: 900 };
  const svg = (d, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
    pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
    prev: '<path d="M18 6l-8 6l8 6z" fill="currentColor"/><path d="M6 6v12"/>',
    next: '<path d="M6 6l8 6l-8 6z" fill="currentColor"/><path d="M18 6v12"/>',
    back: '<path d="M15 6l-6 6l6 6"/>',
    loop: '<path d="M17 2l4 4l-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4l4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  };

  /** The round: its words, where it is, and the step of the word (word, mean, ex, gap). */
  const L = { on: false, ids: [], i: 0, step: "word", paused: false, auto: false, token: 0, loop: false, voiced: false, done: false, heard: 0, speaking: false };

  const P = () => window.VocabPlay;
  const muted = () => !V.voiceFor(pack, cfg);
  const meanLang = () => S.meaningLang(cfg);
  const meanVoice = () => !!V.voiceOf?.(meanLang());
  const cur = () => byId.get(L.ids[L.i]) || null;
  const hasEx = (e) => cfg.examples !== false && !!e?.x;
  const paint = () => P()?.paint();

  /** The round's words: the games' pool, shuffled, the words being learnt and the due first. */
  function pickIds() {
    const ids = P()?.listenIds?.() || words.map((w) => w.id);
    return ids.slice(0, ROUND);
  }

  function start(ids = pickIds()) {
    if (!ids.length) return false;
    Object.assign(L, { on: true, ids, i: 0, step: "word", paused: false, auto: false, done: false, heard: 0, voiced: false });
    P().play.view = "listen";
    P().play.focusKey = "";
    run();
    return true;
  }
  function stop() {
    if (!L.on) return;
    L.token++;
    L.on = false;
    L.speaking = false;
    V.stop?.();
  }

  /** The current step, from its start: what it says, then what it waits for. */
  function run() {
    const t = ++L.token;
    L.speaking = false;
    paint();
    if (L.paused || L.done) return;
    const e = cur();
    if (!e) return finish();
    const after = () => t === L.token && (L.speaking = false, step());
    let said = false;
    if (L.step === "word") said = V.speak(S.spoken(e, pack, cfg), { pack, cfg, done: after });
    else if (L.step === "mean") said = V.sayIn?.(S.meaning(e.m, cfg).text, meanLang(), { rate: 1, done: after });
    else if (L.step === "ex") said = V.speak(S.spokenSentence(e.x, pack, cfg), { pack, cfg, sentence: true, done: after });
    if (said) {
      L.voiced = true;
      L.speaking = true;
      paint();
    } else wait();
  }

  /** Nothing said: the step waits for its animation, or, out of sight, goes on or pauses. */
  function wait() {
    if (document.visibilityState === "hidden" || document.documentElement.hasAttribute("data-hidden")) {
      if (L.voiced) return step();
      L.paused = true;
      L.auto = true;
      return paint();
    }
    paint();
  }

  /** The next step: word, meaning, example (if any), a short gap, then the next word. */
  function step() {
    const e = cur();
    const order = ["word", "mean", ...(hasEx(e) ? ["ex"] : []), "gap"];
    const at = order.indexOf(L.step);
    if (at < order.length - 1) L.step = order[at + 1];
    else {
      L.heard = Math.max(L.heard, L.i + 1);
      L.i++;
      L.step = "word";
      if (L.i >= L.ids.length) {
        if (L.loop) L.i = 0;
        else return finish();
      }
    }
    run();
  }
  function finish() {
    L.done = true;
    L.speaking = false;
    L.token++;
    paint();
  }

  // ---- What the buttons and keys do ----

  function toggle() {
    if (L.done) return;
    L.paused = !L.paused;
    L.auto = false;
    if (L.paused) {
      L.token++;
      L.speaking = false;
      V.stop?.();
      paint();
    } else run();
  }
  function go(d) {
    if (L.done && d > 0) return;
    V.stop?.();
    L.done = false;
    L.i = Math.max(0, Math.min(L.ids.length - 1, L.i + d));
    L.step = "word";
    run();
  }
  function learnIt() {
    const e = cur();
    if (e && stateOf(e.id) === "new") {
      setWord(e.id, "learning");
      paint();
    }
  }
  function back() {
    stop();
    P().play.view = "hub";
    P().play.focusKey = "";
    paint();
  }

  // ---- Drawing ----

  /** Play's card for it: on the hub, over the games. */
  function card(big) {
    const b = button("", () => start(), `ls-card${big ? " big" : ""}`);
    const ic = el("span", "ls-ic", ico("headphones", "", 24));
    ic.setAttribute("aria-hidden", "true");
    const eq = el("span", "ls-eq", el("i"), el("i"), el("i"), el("i"));
    eq.setAttribute("aria-hidden", "true");
    const sub = muted() ? T("noVoice") : T("listenSub");
    b.append(ic, el("span", "ls-ctext", el("span", "ls-ct", T("listen")), el("span", "ls-cs", sub)), eq, el("span", "ls-go", T("start")), el("kbd", "", "L"));
    b.setAttribute("aria-keyshortcuts", "L");
    return b;
  }

  function ctl(icon, label, fn, cls = "") {
    const b = button("", fn, `ls-ctl ${cls}`.trim());
    b.innerHTML = svg(ICON[icon], cls.includes("ls-play") ? 30 : 20);
    b.title = label;
    b.setAttribute("aria-label", label);
    return b;
  }

  function bar() {
    const b = el("div", "st-bar gm-bar gm-gbar ls-bar");
    const bk = button("", back, "st-icon gm-back");
    bk.innerHTML = svg(ICON.back, 16);
    bk.title = `${T("back")} (Esc)`;
    bk.setAttribute("aria-label", T("back"));
    const loop = button("", () => {
      L.loop = !L.loop;
      paint();
    }, "hm-chip ls-loop");
    loop.innerHTML = svg(ICON.loop, 13);
    loop.append(el("span", "", T("loop")));
    loop.setAttribute("aria-pressed", String(L.loop));
    loop.title = T("loopTitle");
    b.append(bk, el("span", "st-lvl gm-title", ico("headphones"), " ", T("listen")), el("span", "gm-meta", T("of", { i: fmt(Math.min(L.i + 1, L.ids.length)), n: fmt(L.ids.length) })), el("span", "st-gap"), loop);
    return b;
  }

  function stageView() {
    const e = cur();
    const big = host.size?.w === "half" || host.size?.w === "full";
    const order = ["word", "mean", "ex", "gap"];
    const at = order.indexOf(L.step);
    const shows = (s) => at >= order.indexOf(s);
    // Where the round is: a pill a word, the current one filling.
    const dots = el("div", "ls-dots", ...L.ids.map((_, i) => el("i", i < L.i ? "on" : i === L.i ? "now" : "")));
    dots.setAttribute("aria-hidden", "true");
    const steps = el("div", "ls-steps", ...[["word", "word"], ["mean", "meaning"], ...(hasEx(e) ? [["ex", "example"]] : [])].map(([s, label]) => el("span", `ls-step${L.step === s ? " now" : shows(s) ? " on" : ""}`, T(label))));
    const pic = el("span", "ls-pic emo sk-deco");
    picInto(pic, e);
    if (!pic.childNodes.length) {
      pic.classList.remove("emo");
      pic.classList.add("mono");
      window.VocabWordPage?.tint(pic, e);
      const m = el("span", "", [...S.written(e, pack, cfg)][0] || "?");
      m.lang = S.tagOf(pack, cfg);
      pic.append(m);
    }
    pic.setAttribute("aria-hidden", "true");
    const w = S.headword(e, pack, cfg, { ruby: cfg.reading !== "off" });
    w.classList.add("ls-word");
    const rd = pack.script === "Latn" && cfg.reading !== "off" ? readingUnlessWord(e) : "";
    const m = S.meaning(e.m, cfg);
    const mn = el("div", `ls-mean${shows("mean") ? " in" : ""}`, shows("mean") ? m.text : "…");
    mn.lang = m.lang;
    const parts = [steps, pic, el("div", "ls-wline", w), rd ? el("div", "rd ls-rd", rd) : null, mn];
    if (hasEx(e) && shows("ex")) {
      const tr = e.x.m ? S.meaning(e.x.m, cfg) : null;
      const trn = tr ? el("p", "ls-tr", tr.text) : null;
      if (trn) trn.lang = tr.lang;
      parts.push(el("blockquote", "ls-ex in", el("p", "ls-s", S.sentence(e.x, e, pack, cfg)), trn));
    }
    const eq = el("span", `ls-eq big${L.speaking ? " on" : ""}`, el("i"), el("i"), el("i"), el("i"), el("i"));
    eq.setAttribute("aria-hidden", "true");
    const stage = el("div", `ls-stage sk-deco${big ? " big" : ""}${L.paused ? " paused" : ""}`, eq, ...parts);
    // The wait of a step where nothing is said (its end moves on), or the watchdog of one said.
    if (!L.paused && !L.done) {
      const silent = !L.speaking;
      const ms = silent ? WAIT[L.step] || 1500 : 15000;
      const bar = el("div", `ls-wait${silent ? "" : " wd"}`, el("i"));
      bar.style.setProperty("--ls-d", `${ms}ms`);
      const t = L.token;
      bar.firstChild.addEventListener("animationend", () => {
        if (t !== L.token || L.paused) return;
        // A voice that never said it ended: stopped, and the round goes on.
        if (L.speaking) {
          L.speaking = false;
          V.stop?.();
        }
        step();
      });
      stage.append(bar);
    }
    if (L.paused) stage.append(el("div", "ls-pausedtag", T("paused")));
    // Under the stage: the state of the word (L), and the meanings' voice.
    const st = stateOf(e.id);
    const learn = st === "new" ? keyed(button(T("learnIt"), learnIt, "btn"), "L") : el("span", "ls-state", T(st === "known" ? "known" : "learning"));
    const note = el("span", "ls-note", muted() ? T("noVoice") : meanVoice() ? el("span", "", ico("speaker"), " ", T("meanVoice")) : T("meanShown"));
    const ctls = el("div", "ls-ctls", ctl("prev", `${T("prev")} (←)`, () => go(-1)), ctl(L.paused ? "play" : "pause", `${L.paused ? T("play") : T("pause")} (Space)`, toggle, `ls-play${L.paused ? "" : " on"}`), ctl("next", `${T("next")} (→)`, () => go(1)));
    return el("div", "st-main ls-main", dots, stage, ctls, el("div", "ls-under", learn, note), el("p", "ls-keys", T("keys")));
  }

  function doneView() {
    const n = L.ids.length;
    const box = el("div", "done-card st-done hm-sum ls-done");
    const ic = el("span", "ls-ic big", ico("headphones", "", 34));
    ic.setAttribute("aria-hidden", "true");
    const more = keyed(button(T("more"), () => start(), "btn primary"), "Enter", "↵");
    const again = button(T("again"), () => start(L.ids.slice()), "btn");
    const toHub = button(T("toGames"), back, "btn link");
    box.append(ic, el("div", "hm-stitle", T("done", { n: fmt(n) })), el("div", "d-sub faint", T("doneSub")),
      el("div", "hm-watch-row ls-heard", ...L.ids.map((id) => byId.get(id)).filter(Boolean).map((x) => {
        const c = button("", () => host.openPanel("detail", { id: x.id, level: lvl.id, from: "play" }), "hm-wchip");
        c.append(S.headword(x, pack, cfg));
        return el("span", "hm-wpair", c);
      })),
      el("div", "d-acts hm-sacts", more, again, toHub));
    return el("div", "st-main ls-main", box);
  }

  /** The view, in Play's frame (play.js draw). */
  function draw(box) {
    if (!L.on || !L.ids.length) return null;
    const main = L.done ? doneView() : stageView();
    main.tabIndex = -1;
    const { live } = studyShell(box, bar(), el("div", "st-body", main));
    const e = cur();
    if (e && !L.done) tell(live, T("live", { w: S.written(e, pack, cfg), m: L.step === "word" ? "" : S.meaning(e.m, cfg).text }));
    for (const w of box.querySelectorAll(".ls-word")) if (w.offsetParent) S.fitText(w, 20);
    return main;
  }

  /** Its keys; true when one was used. */
  function key(ev) {
    const k = ev.key || "";
    const code = ev.code || "";
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (k === "Escape") return !ev.repeat && back(), true;
    const onButton = (k === " " || k === "Enter") && !!t?.closest?.("button, a");
    if (onButton) return false;
    if (ev.repeat) return [" ", "ArrowLeft", "ArrowRight"].includes(k);
    if (L.done) {
      if (k === "Enter") return start(), true;
      return false;
    }
    if (k === " " || k === "Enter") return toggle(), true;
    if (k === "ArrowLeft") return go(-1), true;
    if (k === "ArrowRight") return go(1), true;
    if (code === "KeyL" || k.toLowerCase() === "l") return learnIt(), true;
    if (code === "KeyO" || k.toLowerCase() === "o") {
      L.loop = !L.loop;
      paint();
      return true;
    }
    return false;
  }

  // Back in sight after a pause the page made itself: the round goes on.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && L.on && L.paused && L.auto) {
      L.paused = false;
      L.auto = false;
      run();
    }
  });

  return { STR, L, card, draw, key, start, stop, active: () => L.on && P()?.play.view === "listen" };
})();
