// The varied exercises of a study session, drawn (drills.js chooses them): a new word shown
// first (Intro) and checked a little later, then each word asked by a kind that suits its box:
// pick the meaning, the word for a picture or a sound, the word for a meaning or a gap, build it
// from tiles, its tones; the typed kinds (recall, dictation, the gap typed) keep the 0.6 answer
// box (main.js studyFront). Every answer grades into the same review states through grade(), so
// nothing here writes: `study.ex` holds the step (its options, the tiles placed, the hint), and
// every function reads only that and the word, so a redraw draws the same thing.
//
// No timer: a right answer moves on by itself with a CSS fill on Next (vocab.css dr-fill) whose
// animationend commits, resumed where it was by a negative animation-delay after a redraw, and
// paused while the page is hidden (html[data-hidden]). Any key but Enter, the pointer on Next or
// the focus moving stops it.
window.VocabPractice = (() => {
  const STR = {
    introTip: { en: "New words: look first, then a quick check", vi: "Từ mới: xem trước, kiểm tra ngay sau" },
    next: { en: "Next", vi: "Tiếp" },
    pickHint: { en: "Press 1–{n}", vi: "Bấm 1–{n}" },
    right: { en: "Right", vi: "Đúng rồi" },
    wrongIs: { en: "It is {w}", vi: "Đáp án: {w}" },
    wrongIsM: { en: "It is {w}: {m}", vi: "Đáp án: {w} — {m}" },
    heardPh: { en: "Type what you hear · Ctrl+Space plays", vi: "Gõ từ bạn nghe · Ctrl+Space để nghe" },
    placedWas: { en: "You placed {t}", vi: "Bạn đã xếp {t}" },
    guessed: { en: "Just a guess", vi: "Đoán bừa" },
    hint: { en: "Hint", vi: "Gợi ý" },
    replay: { en: "Play again", vi: "Nghe lại" },
    slower: { en: "Slower", vi: "Chậm hơn" },
    tilesTip: { en: "Type letters to fill the slots; Backspace removes the last one", vi: "Gõ chữ để xếp vào ô; Backspace để gỡ chữ cuối" },
    liveAsk: { en: "{kind}: {w}, {n} options", vi: "{kind}: {w}, {n} lựa chọn" },
    liveAskN: { en: "{kind}: {n} options", vi: "{kind}: {n} lựa chọn" },
    newWord: { en: "New", vi: "Mới" },
    knewIt: { en: "Already know it", vi: "Đã biết từ này" },
    giveUp: { en: "Show answer", vi: "Xem đáp án" },
    undoTile: { en: "Take back", vi: "Gỡ lại" },
    listen: { en: "Listen", vi: "Nghe" },
    details: { en: "Details", vi: "Chi tiết" },
    trace: { en: "Trace", vi: "Tập viết" },
    clear: { en: "Clear", vi: "Xoá nét" },
    listenEx: { en: "Listen to the example", vi: "Nghe câu ví dụ" },
    withHint: { en: "with a hint", vi: "có gợi ý" },
    pick: { en: "Pick an option", vi: "Chọn đáp án" },
    place: { en: "Place a tile", vi: "Xếp một ô" },
    toneKeys: { en: "Tones 1–5", vi: "Thanh 1–5" },
    menu: { en: "Study settings", vi: "Cài đặt học" },
    undo: { en: "Undo", vi: "Hoàn tác" },
    wordList: { en: "Word list", vi: "Danh sách từ" },
    stepOf: { en: "Step {i} of {n}", vi: "Bước {i}/{n}" },
  };
  const T = host.strings(STR);
  const D = () => window.VocabDrills;
  /** Pinyin without its tone marks (ü kept): "nǚ" -> "nü". */
  const bare = (s) => String(s || "").normalize("NFD").replace(/[̀́̄̌]/g, "").normalize("NFC");
  /**
   * A bare syllable with tone `n` (1-4; 5 is neutral, unmarked), on the vowel pinyin marks: a or
   * e, the o of "ou", else the last vowel ("nǐ", "guó", "liù").
   */
  function withTone(syl, n) {
    if (!(n >= 1 && n <= 4)) return syl;
    const mark = ["", "̄", "́", "̌", "̀"][n];
    const low = syl.toLowerCase();
    let at = low.search(/[ae]/);
    if (at < 0) at = low.indexOf("ou");
    if (at < 0) {
      for (let i = low.length - 1; i >= 0; i--) if ("iouü".includes(low[i])) {
        at = i;
        break;
      }
    }
    return at < 0 ? syl : (syl.slice(0, at + 1) + mark + syl.slice(at + 1)).normalize("NFC");
  }
  const PLAY = '<path d="M5 9v6h4l5 4V5L9 9H5z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>';
  let seq = 0;

  const prefs = () => study.h?.prefs?.value || {};
  const typed = (k) => !!D()?.KINDS[k]?.typed;
  /** The step is drawn here (a choice, tiles, tones, Intro); typed kinds and the 0.6 card are main.js's. */
  const owns = (ex) => !!ex && !ex.classic && !!D()?.KINDS[ex.kind] && !typed(ex.kind) && ex.kind !== "card";
  const choice = (ex) => !!ex && !!D()?.CHOICE.has(ex.kind);
  const cjk = () => pack.script !== "Latn";
  const calm = () => !!window.VocabSfx?.calm();
  const sfx = (name) => window.VocabSfx?.play(name);
  /** A key or a click is under way (speech may start from it); true where the browser cannot say. */
  const gesture = () => {
    const ua = globalThis.navigator?.userActivation;
    return ua ? !!ua.isActive : true;
  };

  /** What drills.js reads of the word and the screen. */
  function ctx(e, exclude = []) {
    const v = srsNow()[e.id];
    return {
      pack, cfg, box: Q().boxOf(v), met: study.met.has(e.id), again: study.again.has(e.id),
      recallable: Q().recallable(v, pack, cfg) && !!S.meaning(e.m, cfg).text,
      voice: !!V.voiceFor(pack, cfg), listen: prefs().listen !== false,
      words, written: (x) => S.written(x, pack, cfg), meaning: (x) => S.meaning(x.m, cfg).text, meaningLangOf: (x) => S.meaning(x.m, cfg).lang,
      fold: S.fold, meaningLang: S.meaningLang(cfg), exclude,
    };
  }
  const seedFor = (e) => D().seedOf(study.key, study.day, study.round, e.id, study.i);

  /**
   * The step for word `e` (main.js enter): the 0.6 card or recall with Classic cards or a level
   * under four words; a new word not yet met this session, its Intro; else a kind of its tier.
   * Sets whether its front is typed, and remembers its kind so the next step asks another way.
   */
  function enterStep(e, exclude = []) {
    if (!D() || prefs().mix === "classic" || words.length < 4) return { kind: study.recall ? "recall" : "card", id: e.id, classic: true };
    const prev = study.prevKind || "";
    let ex;
    if (stateOf(e.id) === "new" && !Q().valid(srsNow()[e.id]) && !study.met.has(e.id) && !study.again.has(e.id)) ex = { kind: "intro", id: e.id };
    else ex = D().choose(e, ctx(e, exclude), prev, D().rng(seedFor(e)));
    ex.prev = prev;
    study.recall = typed(ex.kind) || (ex.kind === "card" && study.recall);
    study.focus = study.recall ? "input" : "stage";
    study.prevKind = ex.kind;
    return ex;
  }

  /** The step drawn again from scratch (a setting changed, the voice went): its kind as chosen before it. */
  function reenter(exclude = []) {
    const e = cur();
    if (!e || study.phase !== "front") return;
    study.prevKind = study.ex?.prev || "";
    // As main.js enter() decides it for the 0.6 card.
    const recall = !study.again.has(e.id) && Q().recallable(srsNow()[e.id], pack, cfg) && !!S.meaning(e.m, cfg).text;
    Object.assign(study, { typed: "", result: null, pre: null, recall, focus: recall ? "input" : "stage" });
    study.ex = enterStep(e, exclude);
  }

  /** Before a front is drawn: a listening step whose voice is gone is asked another way, ungraded. */
  function check(e) {
    const ex = study.ex;
    if (!e || study.phase !== "front" || !ex || ex.classic || !D()?.LISTEN.has(ex.kind)) return;
    if (!V.voiceFor(pack, cfg) || prefs().listen === false) reenter(["hear", "dictation"]);
  }

  /** The tips seen (studyPrefs.tips, a bit set): 1 the Intro's, 2 the tiles'. */
  const tipSeen = (bit) => (((prefs().tips | 0) | (study.h?.tips | 0)) & bit) !== 0;
  /**
   * A tip is seen: its bit goes into the tips the host has when the write lands (update, a compare
   * and set), so the other tip seen in another window a moment before is not put back. Seen on
   * this page at once (study.h.tips), as the write is not shown before the host has answered.
   */
  function seeTip(bit) {
    const sh = study.h;
    const h = sh?.prefs;
    if (!h || tipSeen(bit)) return;
    sh.tips = (sh.tips | 0) | bit;
    h.update((v) => ({ ...(v || {}), tips: (v?.tips | 0) | bit })).then(() => {}, (e) => {
      sh.tips &= ~bit;
      showSaveError(e);
    });
  }

  // ---- Speech ----

  function say(slow = false) {
    const e = cur();
    if (!e) return false;
    const box = $("panel");
    const b = box.querySelector(".dr-play") || box.querySelector(".st-say");
    const c = slow ? { ...cfg, rate: (Number(cfg.rate) || 0.9) * 0.7 } : cfg;
    return V.speak(S.spoken(e, pack, cfg), { pack, cfg: c, button: b });
  }

  // ---- Answering ----

  /** The answer given: an option's index, or (tiles, tones) what fills the slots. Opens the back. */
  function answer(input) {
    const e = cur();
    const ex = study.ex;
    if (!e || !owns(ex) || ex.kind === "intro" || study.phase !== "front") return;
    if (choice(ex)) ex.picked = input;
    const result = D().outcome(ex, input);
    Object.assign(study, { result, pre: D().gradeOf(result, ex.hint > 0), phase: "back", focus: "stage", note: "", ans: ++seq, answeredAt: Date.now() });
    sfx(result === "right" ? "right" : "wrong");
    paintStudy();
    if (sayOn() && !(ex.kind === "hear" && result === "right")) sayStudy(false);
  }

  /** Tiles and tones given up: the answer shown, graded Again. */
  function giveUp() {
    const ex = study.ex;
    if (!cur() || study.phase !== "front" || !owns(ex) || ex.kind === "intro") return;
    Object.assign(study, { result: "gaveup", pre: "again", phase: "back", focus: "stage", note: "", ans: ++seq, answeredAt: Date.now() });
    sfx("wrong");
    paintStudy();
    if (sayOn()) sayStudy(false);
  }

  /** The grade the back picked, once: a stale Next (an earlier step's) does nothing. */
  function commit(token = study.ans) {
    if (study.phase !== "back" || !owns(study.ex) || token !== study.ans || !study.pre) return false;
    grade(study.pre);
    return true;
  }

  /** Intro's Next: the word is met, and comes back two steps later to be checked. Nothing is written. */
  function next() {
    const e = cur();
    if (!e || study.ex?.kind !== "intro" || study.phase !== "front") return;
    study.met.add(e.id);
    study.res[study.i] = "intro";
    study.queue = Q().requeue(study.queue, study.i, 2);
    study.i++;
    seeTip(1);
    enter();
    paintStudy();
  }

  function place(i) {
    const ex = study.ex;
    if (!ex?.tiles || i < 0 || i >= ex.tiles.length || ex.placed.includes(i) || ex.placed.length >= ex.slots) return;
    ex.placed.push(i);
    sfx("tile");
    seeTip(2);
    if (ex.placed.length === ex.slots) answer(ex.placed.map((k) => ex.tiles[k].t));
    else paintStudy();
  }
  function placeLetter(ch) {
    const ex = study.ex;
    const f = S.fold(ch);
    const i = ex.tiles.findIndex((t, k) => !ex.placed.includes(k) && S.fold(t.t) === f);
    if (i >= 0) place(i);
  }
  function unplace(from = study.ex.placed.length - 1) {
    const ex = study.ex;
    if (!ex.placed.length || from < 0) return;
    ex.placed.splice(from);
    paintStudy();
  }
  /** The next right tile, after the right ones placed so far; the grade is Hard from then on. */
  function hint() {
    const ex = study.ex;
    let k = 0;
    while (k < ex.placed.length && ex.tiles[ex.placed[k]].t === ex.answer[k]) k++;
    ex.placed.splice(k);
    ex.hint++;
    const i = ex.tiles.findIndex((t, j) => !ex.placed.includes(j) && t.t === ex.answer[k]);
    if (i >= 0) place(i);
    else paintStudy();
  }
  function tone(n) {
    const ex = study.ex;
    if (ex.toneIn.length >= ex.tones.length) return;
    ex.toneIn.push(n);
    sfx("tile");
    if (ex.toneIn.length === ex.tones.length) answer(ex.toneIn.slice());
    else paintStudy();
  }
  function untone() {
    if (!study.ex.toneIn.length) return;
    study.ex.toneIn.pop();
    paintStudy();
  }

  // ---- Auto-next ----

  const autoOn = () => study.phase === "back" && study.result === "right" && prefs().auto !== false && !calm()
    && study.autoOff !== study.ans && Date.now() - study.answeredAt < 2000;
  function cancelAuto() {
    if (study.phase !== "back" || study.autoOff === study.ans) return;
    study.autoOff = study.ans;
    $("panel").querySelector(".dr-next.dr-auto")?.classList.remove("dr-auto");
  }

  // ---- Keys ----

  const digitOf = (ev) => {
    const m = /^(?:Digit|Numpad)(\d)$/.exec(ev.code || "");
    if (m) return Number(m[1]);
    return /^\d$/.test(ev.key || "") ? Number(ev.key) : null;
  };
  const letterOf = (ev) => {
    const code = ev.code || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    return /^[a-z]$/i.test(ev.key || "") ? ev.key.toLowerCase() : null;
  };

  /** The step's keys, before main.js's own (onStudyKey); true when one was used. */
  function key(ev, ex) {
    const k = ev.key || "";
    if (study.phase === "back" && k !== "Enter" && !["Shift", "Control", "Alt", "Meta"].includes(k)) cancelAuto();
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    const digit = digitOf(ev);
    const letter = letterOf(ev);
    // Listening, typed: the word again (the answer box keeps its letters; this is off it).
    if (ex?.kind === "dictation" && !ex.classic && study.phase === "front" && letter === "s") {
      if (!ev.repeat) say(ev.shiftKey);
      return true;
    }
    if (!owns(ex)) return false;
    // A focused button presses itself with Space or Enter.
    if ((k === " " || k === "Enter") && t?.closest?.("button, a")) return false;
    const answering = digit != null || ["Enter", " ", "ArrowRight", "Backspace", "?"].includes(k) || (letter && (study.phase === "back" || ex.kind === "tiles"));
    if (ev.repeat && answering) return true;
    if (ex.kind === "intro") {
      if (k === " " || k === "Enter" || k === "ArrowRight") return next(), true;
      if (letter === "w" && cjk()) {
        study.trace = !study.trace;
        study.strokes = [];
        paintStudy();
        return true;
      }
      if (letter === "c") return clearTrace(), true;
      // X, S, D, U and Esc: main.js's front keys.
      return false;
    }
    if (study.phase === "back") {
      if (digit != null) return true;
      if (k === "Enter" || k === " " || k === "ArrowRight") return commit(), true;
      if (letter === "l") return grade("again"), true;
      if (letter === "k") return study.pre !== "again" && commit(), true;
      if (letter === "x") return true;
      // S, E, D, W, C, U and Esc: main.js's back keys.
      return false;
    }
    if (ex.kind === "tiles") {
      if (k === "Backspace") return unplace(), true;
      if (k === "?") return hint(), true;
      if (k === " ") return say(), true;
      if (k === "Escape") return giveUp(), true;
      if (k === "Enter") return true;
      if (!cjk() && /^\p{L}$/u.test(k)) return placeLetter(k), true;
      if (cjk() && digit != null) return digit >= 1 && place(digit - 1), true;
      // Letters place tiles here, never S, D, U, K or L.
      if (letter || /^\p{L}$/u.test(k)) return true;
      return false;
    }
    if (ex.kind === "tone") {
      if (digit != null) return digit >= 1 && digit <= 5 && tone(digit), true;
      if (k === "Backspace") return untone(), true;
      if (k === "Escape") return giveUp(), true;
      if (k === " " || k === "Enter" || k === "ArrowRight") return true;
      if (letter && letter !== "u") return true;
      return false;
    }
    // A choice.
    if (digit != null) return digit >= 1 && digit <= ex.opts.length && answer(digit - 1), true;
    if (letter === "s") {
      // Heard or read aloud only where the sound does not give the answer away.
      if (ex.kind === "meaning" || ex.kind === "hear") say(ev.shiftKey);
      return true;
    }
    if (letter === "d") return ex.kind === "meaning" && openDetail(), true;
    if (k === " " || k === "Enter" || k === "ArrowRight") return true;
    if (letter === "x" || letter === "k" || letter === "l") return true;
    return false;
  }

  // ---- Drawing ----

  function tag(ex) {
    if (!ex || ex.classic || ex.kind === "card" || !D()?.KINDS[ex.kind]) return null;
    const t = el("span", "dr-tag", ico(D().KINDS[ex.kind].icon, "", 14), el("span", "", D().label(ex.kind)));
    return t;
  }
  function tags(e, ex) {
    // NEW, unless the chip says it already (Intro).
    const fresh = stateOf(e.id) === "new" && !study.again.has(e.id) && ex.kind !== "intro";
    return el("div", "st-tags", tag(ex), el("span", "pos", S.posLabel(e)), fresh ? el("span", "st-new", T("newWord")) : null);
  }

  /**
   * The play button of a listening step: round, in the accent; Play again and Slower beside it.
   * Dictation's keys are Ctrl+Space and Ctrl+Shift+Space, as the answer box takes the letters.
   */
  function player(e, typing = false) {
    const big = button("", () => say(false), "dr-play");
    big.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PLAY}</svg>`;
    big.title = `${T("listen")} (${typing ? "Ctrl+Space" : "S"})`;
    big.setAttribute("aria-label", T("listen"));
    // The answer box keeps the focus (dictation): the button never takes it.
    big.addEventListener("mousedown", (ev) => ev.preventDefault?.());
    const again = typing ? keyed(button(T("replay"), () => say(false), "btn link"), "Control+Space", "Ctrl ␣") : keyed(button(T("replay"), () => say(false), "btn link"), "S");
    const slow = typing ? keyed(button(T("slower"), () => say(true), "btn link"), "Control+Shift+Space", "Ctrl ⇧ ␣") : keyed(button(T("slower"), () => say(true), "btn link"), "Shift+S", "⇧S");
    for (const b of [again, slow]) b.addEventListener("mousedown", (ev) => ev.preventDefault?.());
    return el("div", "dr-listen", big, el("div", "dr-listen-row", again, slow));
  }

  /** The sentence with a gap as wide as the word (the word itself in it once answered). */
  function sentence(e, ex, filled) {
    const c = ex.cloze;
    // Typed in English: the first letter and the length, as the recall card has them.
    const hint = !filled && ex.kind === "clozeType" && pack.script === "Latn" ? [...c.word].map((ch, i) => (i === 0 || !/\p{L}/u.test(ch) ? ch : "_")).join(" ") : "";
    const gap = filled ? el("b", "dr-gap filled", c.word) : el("span", `dr-gap${hint ? " hint" : ""}`, hint);
    gap.style.setProperty("--len", String(Math.max(2, c.len)));
    const p = el("p", "dr-sent");
    p.lang = S.tagOf(pack, cfg);
    if (c.f && e.x?.f) {
      // Japanese: the furigana segments, the gap where the word's text is.
      let pos = 0;
      let placed = false;
      const end = c.at + c.word.length;
      for (const seg of e.x.f) {
        const text = typeof seg === "string" ? seg : seg[0];
        const [a, b] = [pos, pos + text.length];
        pos = b;
        if (b <= c.at || a >= end) {
          if (typeof seg === "string") p.append(text);
          else {
            const rt = el("rt", "", seg[1]);
            rt.lang = "ja";
            p.append(el("ruby", "", seg[0], rt));
          }
          continue;
        }
        if (a < c.at) p.append(text.slice(0, c.at - a));
        if (!placed) {
          p.append(gap);
          placed = true;
        }
        if (b > end) p.append(text.slice(end - a));
      }
      if (!placed) p.append(gap);
    } else p.append(c.before, gap, c.after);
    const parts = [p];
    // The sentence translated, or else (meanings in the language being learnt) the word's meaning:
    // "The ___ is sleeping on the sofa" fits cat and dog alike.
    const m = S.meaning(e.m, cfg);
    const tr = el("p", "dr-tr", c.translation || (filled ? "" : m.text));
    tr.lang = c.translation ? S.meaningLang(cfg) : m.lang;
    if (tr.textContent) parts.push(tr);
    return parts;
  }

  /** The prompt of a step's front. */
  function promptOf(e, ex) {
    const out = el("div", `dr-prompt dr-p-${ex.kind}`);
    // Named "Listen" alone: on a listening step the word is the answer, not to be read out.
    const sayBtn = () => sayButton(() => say(false), T("listen"), "say st-say", singleKeys() ? `${T("listen")} (S)` : T("listen"));
    if (ex.kind === "meaning") {
      out.append(el("div", "st-head", bigWord(e, cfg.reading === "shown"), sayBtn()));
      if (pack.script === "Latn" && cfg.reading === "shown" && e.ipa) out.append(S.readingNode(e, pack, cfg));
    } else if (ex.kind === "picture") {
      out.append(picInto(el("div", "dr-pic emo sk-deco"), e));
    } else if (ex.kind === "hear") {
      out.append(player(e));
    } else if (ex.kind === "word") {
      out.append(S.meaningNode(e.m, cfg, "mn dr-mn"));
      const hv = S.hanViet(e, cfg);
      if (hv) out.append(hvNode(hv));
    } else if (ex.kind === "cloze" || ex.kind === "clozeType") {
      out.append(...sentence(e, ex, false));
    } else if (ex.kind === "tiles") {
      const w = S.written(e, pack, cfg);
      // Japanese: the word as written when it is not the reading being built.
      if (pack.script === "Jpan" && w !== e.r) {
        const ww = el("span", "dr-jw", w);
        ww.lang = S.tagOf(pack, cfg);
        out.append(ww);
      }
      out.append(el("div", "st-head", S.meaningNode(e.m, cfg, "mn dr-mn"), V.voiceFor(pack, cfg) ? sayBtn() : null));
      const hv = S.hanViet(e, cfg);
      if (hv && pack.script === "Hani") out.append(hvNode(hv));
    } else if (ex.kind === "tone") {
      const w = el("span", "w st-word dr-plain", S.written(e, pack, cfg));
      w.lang = S.tagOf(pack, cfg);
      out.append(w);
    } else if (ex.kind === "dictation") {
      out.append(player(e, true));
    }
    return out;
  }

  /** The four options, marked once answered (the right one ✓, a wrong pick ✗, the rest faded). */
  function options(e, ex, answered) {
    const grid = el("div", "dr-opts");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", D().label(ex.kind));
    const wordOpts = D().WORD_OPTS.has(ex.kind);
    // As many parts on every option as the answer shows (drills.js distractors measured them so).
    const parts = D().optionParts(S.meaning(e.m, cfg).text);
    ex.opts.forEach((id, i) => {
      const w = byId.get(id);
      const b = button("", () => answer(i), "dr-opt");
      b.append(el("kbd", "", String(i + 1)));
      let body;
      if (!w) body = el("span", "dr-ot", "?");
      else if (wordOpts) {
        const ww = el("span", "dr-w", S.written(w, pack, cfg));
        ww.lang = S.tagOf(pack, cfg);
        const rd = cjk() && cfg.reading === "shown" && ex.kind !== "hear" ? readingUnlessWord(w) : "";
        body = el("span", "dr-ot", ww, rd ? el("small", "dr-or", rd) : null);
        b.title = S.written(w, pack, cfg);
      } else {
        const m = S.meaning(w.m, cfg);
        const o = D().optionText(m.text, parts);
        body = el("span", "dr-ot", o.text);
        body.lang = m.lang;
        b.title = o.title;
      }
      b.append(body);
      b.setAttribute("aria-keyshortcuts", String(i + 1));
      if (answered) {
        b.setAttribute("aria-disabled", "true");
        b.tabIndex = -1;
        if (id === ex.answer) {
          b.classList.add("ok");
          b.append(el("span", "dr-om", "✓"));
        } else if (i === ex.picked) {
          b.classList.add("bad");
          b.append(el("span", "dr-om", "✗"));
        } else b.classList.add("dim");
      }
      grid.append(b);
    });
    return grid;
  }

  /**
   * The slots of a word being built (the next one to fill marked), and its tiles. Answered: the
   * word, each slot right or wrong, and under a wrong one the tile that was placed there, struck.
   */
  function tileParts(e, ex, answered) {
    const syl = pack.script === "Hani" && cfg.reading !== "off" ? (e.r || "").split(" ") : [];
    const slots = el("div", "dr-slots");
    slots.lang = pack.script === "Jpan" ? "ja" : S.tagOf(pack, cfg);
    const shown = answered ? ex.answer.map((t, i) => [t, ex.placed[i] != null ? ex.tiles[ex.placed[i]].t : null]) : null;
    for (let i = 0; i < ex.slots; i++) {
      const t = answered ? shown[i][0] : ex.placed[i] != null ? ex.tiles[ex.placed[i]].t : "";
      const s = el("span", `dr-slot${t ? " full" : ""}${!answered && i === ex.placed.length ? " now" : ""}`);
      if (syl[i]) {
        const py = el("small", "dr-py", syl[i]);
        py.lang = pack.readingLang;
        s.append(py);
      }
      s.append(el("span", "dr-st", t || " "));
      if (answered) {
        const [want, got] = shown[i];
        s.classList.add(got === want ? "ok" : "bad");
        if (got != null && got !== want) {
          const was = el("s", "dr-was", got);
          was.title = T("placedWas", { t: got });
          s.append(was);
        }
      } else if (t) s.addEventListener("click", () => unplace(i));
      slots.append(s);
    }
    if (answered) return [slots];
    const tray = el("div", "dr-tiles");
    tray.lang = slots.lang;
    ex.tiles.forEach((tile, i) => {
      const used = ex.placed.includes(i);
      const b = button("", () => place(i), `dr-tile${used ? " used" : ""}`);
      b.append(el("span", "", tile.t));
      if (cjk() && i < 9) b.append(el("kbd", "", String(i + 1)));
      if (used) {
        b.disabled = true;
        b.setAttribute("aria-disabled", "true");
      }
      tray.append(b);
    });
    return [slots, tray];
  }

  /** The tones: a slot per syllable (its pinyin unmarked over it), and the five tones to pick. */
  function toneParts(e, ex, answered) {
    const syl = (e.r || "").split(" ").map(bare);
    const row = el("div", "dr-slots dr-tones");
    row.lang = pack.readingLang;
    ex.tones.forEach((want, i) => {
      const got = ex.toneIn[i];
      const shown = answered ? want : got;
      const s = el("span", `dr-slot dr-tone-slot${shown ? " full" : ""}${!answered && i === ex.toneIn.length ? " now" : ""}`);
      s.append(el("span", `dr-st${shown ? ` t${shown}` : ""}`, shown ? withTone(syl[i] || "", shown) : syl[i] || ""));
      if (answered) {
        s.classList.add(got === want ? "ok" : "bad");
        if (got !== want && got) s.append(el("s", "dr-was", withTone(syl[i] || "", got)));
      }
      row.append(s);
    });
    if (answered) return [row];
    // The syllable being filled, in each of the five tones: "nī ní nǐ nì ni".
    const at = syl[Math.min(ex.toneIn.length, syl.length - 1)] || "";
    const pick = el("div", "dr-tonepick");
    pick.lang = pack.readingLang;
    for (let n = 1; n <= 5; n++) {
      const b = button("", () => tone(n), "dr-tile dr-tonebtn");
      b.append(el("span", `t${n}`, withTone(at, n)), el("kbd", "", String(n)));
      b.setAttribute("aria-label", `${withTone(at, n)} (${n})`);
      b.setAttribute("aria-keyshortcuts", String(n));
      pick.append(b);
    }
    const mn = S.meaningNode(e.m, cfg, "mn dr-tone-mn");
    return [row, pick, mn];
  }


  /** The front of a step this file draws. */
  function front(e, ex) {
    if (ex.kind === "intro") return intro(e, ex);
    const card = el("div", `st-card front dr-card dr-k-${ex.kind}`);
    card.append(tags(e, ex), promptOf(e, ex));
    if (choice(ex)) card.append(options(e, ex, false));
    else if (ex.kind === "tiles") card.append(...tileParts(e, ex, false));
    else if (ex.kind === "tone") card.append(...toneParts(e, ex, false));
    return card;
  }

  /** A new word, shown at once: the 0.6 card's back, with the tip the first time. */
  function intro(e, ex) {
    const card = studyBack(e);
    card.classList.add("dr-intro");
    card.querySelector(".st-tags")?.replaceWith(tags(e, ex));
    if (!tipSeen(1)) card.append(el("p", "dr-tip", ico("bulb"), " ", T("introTip")));
    return card;
  }

  /** The back of a step this file draws: the answer, and the options (tiles, tones) marked. Not while tracing. */
  function back(e, ex) {
    if (study.trace) return null;
    const card = el("div", `st-card back dr-card answered dr-k-${ex.kind}`);
    card.append(tags(e, ex));
    const head = el("div", "dr-answer");
    const w = bigWord(e, cfg.reading !== "off");
    w.classList.add("link");
    w.title = T("details");
    w.addEventListener("click", openDetail);
    const b = sayButton(() => sayStudy(false), listenTo(e), "say st-say", singleKeys() ? `${T("listen")} (S)` : T("listen"));
    head.append(el("div", "st-head", w, b));
    if (cfg.reading !== "off" && pack.script === "Latn" && e.ipa) head.append(S.readingNode(e, pack, cfg));
    const hv = S.hanViet(e, cfg);
    if (hv) head.append(hvNode(hv));
    head.append(S.meaningNode(e.m, cfg, "mn st-mn"));
    card.append(head);
    if (ex.kind === "cloze") card.append(...sentence(e, ex, true));
    if (choice(ex)) card.append(options(e, ex, true));
    else if (ex.kind === "tiles") card.append(...tileParts(e, ex, true));
    else if (ex.kind === "tone") card.append(...toneParts(e, ex, true));
    const wide = host.size?.w === "half" || host.size?.w === "full";
    if (wide && ex.kind !== "cloze" && cfg.examples !== false && e.x) {
      const sayEx = sayButton(() => sayStudy(true), T("listenEx"), "say", singleKeys() ? `${T("listenEx")} (E)` : T("listenEx"));
      card.append(el("blockquote", "ex st-ex", el("p", "s", sayEx, S.sentence(e.x, e, pack, cfg))));
    }
    const tools = el("div", "st-tools");
    if (cjk()) {
      const tr = keyed(button(T("trace"), () => {
        study.trace = true;
        study.strokes = [];
        paintStudy();
      }, "btn link"), "W");
      tools.append(tr);
    }
    tools.append(keyed(button(T("details"), openDetail, "btn link"), "D"));
    card.append(tools);
    return card;
  }

  /** The row under the card. */
  function acts(e, ex) {
    const row = el("div", "st-acts dr-acts");
    if (ex.kind === "intro") {
      row.append(keyed(button(T("knewIt"), () => grade("knew")), "X"), keyed(button(T("next"), next, "btn primary"), "Space", "␣"));
      return row;
    }
    if (study.phase === "front") {
      if (choice(ex)) row.append(el("span", "dr-quiet", T("pickHint", { n: ex.opts.length })));
      else {
        // Digits place characters and kana, and pick tones: said here, as the badges go when narrow.
        if (ex.kind === "tone") row.append(el("span", "dr-quiet", T("pickHint", { n: 5 })));
        else if (cjk()) row.append(el("span", "dr-quiet", T("pickHint", { n: Math.min(9, ex.tiles.length) })));
        const take = ex.kind === "tiles" ? () => unplace() : untone;
        const busy = ex.kind === "tiles" ? ex.placed.length : ex.toneIn.length;
        const undo = keyed(button(`⌫ ${T("undoTile")}`, take), "Backspace", "⌫");
        undo.disabled = !busy;
        row.append(undo);
        if (ex.kind === "tiles") row.append(keyed(button(T("hint"), hint), "?"));
        row.append(keyed(button(T("giveUp"), giveUp), "Escape", "Esc"));
      }
      return row;
    }
    const right = study.result === "right";
    const res = el("div", `dr-res ${right ? "ok" : "bad"}`);
    if (right) res.append(...[`✓ ${T("right")}`, study.pre === "hard" ? el("small", "", ` · ${T("withHint")}`) : ""]);
    else {
      const w = el("b", "", S.written(e, pack, cfg));
      w.lang = S.tagOf(pack, cfg);
      // The card above shows the meaning: the line names the word only.
      const m = S.meaning(e.m, cfg).text;
      const [a, rest] = T("wrongIs", { w: "\u0000" }).split("\u0000");
      res.append("✗ ", a, w, rest);
      res.title = `${S.written(e, pack, cfg)}: ${m}`;
    }
    row.append(res);
    if (right && study.pre !== "again") row.append(keyed(button(T("guessed"), () => grade("again"), "btn"), "L"));
    const go = keyed(button(T("next"), () => commit(), "btn primary dr-next"), "Enter", "↵");
    if (autoOn()) {
      const token = study.ans;
      go.classList.add("dr-auto");
      go.prepend(el("i", "dr-fill"));
      go.style.setProperty("--dr-delay", `${-(Date.now() - study.answeredAt)}ms`);
      go.addEventListener("animationend", () => commit(token));
      go.addEventListener("pointerenter", cancelAuto);
    }
    row.append(go);
    return row;
  }

  /** The prompt of a typed front other than recall (main.js studyFront), or null for recall's own. */
  function prompt(e, ex) {
    if (!ex || ex.classic || (ex.kind !== "dictation" && ex.kind !== "clozeType")) return null;
    return [promptOf(e, ex)];
  }

  /** After a draw: the options' words fit, a listening step speaks once, the menu keeps the focus. */
  function after(box) {
    for (const w of box.querySelectorAll(".dr-w, .dr-ot")) if (w.offsetParent) S.fitText(w, 12);
    const ex = study.ex;
    if (study.phase === "front" && ex && !ex.classic && D()?.LISTEN.has(ex.kind) && !ex.said) {
      ex.said = true;
      if (gesture()) say(false);
    }
    window.VocabSettings?.after(box);
  }

  // The focus moving off the card stops the move to the next step.
  document.addEventListener("focusin", (ev) => {
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (!t || study.phase !== "back" || t.classList?.contains("st-main") || t.classList?.contains("dr-next")) return;
    cancelAuto();
  });

  /**
   * The keys beside the card for this step, or null for main.js's list: those key() and main.js
   * act on at this point (S speaks only where the sound does not give the answer, D opens only
   * where the details do not; letters place tiles, so U does not undo there).
   */
  function keys(ex) {
    if (!owns(ex)) return null;
    const back = study.phase === "back";
    const undo = ["U", T("undo")];
    const tail = [[",", T("menu")], ["Esc", T(!back && (ex.kind === "tiles" || ex.kind === "tone") ? "giveUp" : "wordList")]];
    if (ex.kind === "intro") return [["␣", T("next")], ["X", T("knewIt")], ["S", T("listen")], ["D", T("details")], undo, ...tail];
    if (back) return [["↵", T("next")], ...(study.result === "right" && study.pre !== "again" ? [["L", T("guessed")]] : []), ["S", T("listen")], ["D", T("details")], undo, ...tail];
    if (ex.kind === "tiles") return [[cjk() ? "1–9" : "A–Z", T("place")], ["⌫", T("undoTile")], ["?", T("hint")], ["␣", T("listen")], ...tail];
    if (ex.kind === "tone") return [["1–5", T("toneKeys")], ["⌫", T("undoTile")], undo, ...tail];
    const out = [[`1–${ex.opts.length}`, T("pick")]];
    if (ex.kind === "meaning" || ex.kind === "hear") out.push(["S", T("listen")]);
    if (ex.kind === "meaning") out.push(["D", T("details")]);
    return [...out, undo, ...tail];
  }

  /** The answer box's placeholder for a typed step other than recall, or null for main.js's. */
  const placeholder = (ex) => (ex && !ex.classic && ex.kind === "dictation" ? T("heardPh") : null);

  /** What the live line says for this step. */
  function live(e, ex) {
    if (ex.kind === "intro") return `${D().label("intro")}: ${S.written(e, pack, cfg)} — ${S.meaning(e.m, cfg).text}`;
    if (study.phase === "back") {
      if (study.result === "right") return T("right");
      return `✗ ${T("wrongIsM", { w: S.written(e, pack, cfg), m: S.meaning(e.m, cfg).text })}`;
    }
    const kind = D().label(ex.kind);
    if (ex.kind === "tiles") return [`${kind}: ${S.meaning(e.m, cfg).text}`, tipSeen(2) ? "" : T("tilesTip")].filter(Boolean).join(". ");
    if (ex.kind === "tone") return `${kind}: ${S.written(e, pack, cfg)}`;
    // A picture is told by its emoji, which a screen reader names ("red apple").
    const w = ex.kind === "meaning" ? S.written(e, pack, cfg) : ex.kind === "word" ? S.meaning(e.m, cfg).text : ex.kind === "cloze" ? `${ex.cloze.before}___${ex.cloze.after}` : ex.kind === "picture" ? e.e || "" : "";
    return T(w ? "liveAsk" : "liveAskN", { kind, w, n: ex.opts.length });
  }

  /** The steps of the session as pills (right, wrong, now, to come), or null where the bar has no room. */
  function steps() {
    const n = study.queue.length;
    const wide = host.size?.w === "half" || host.size?.w === "full";
    if (!wide || n > 14 || !n || prefs().mix === "classic" || study.phase === "done") return null;
    const row = el("div", "dr-steps");
    row.setAttribute("role", "progressbar");
    row.setAttribute("aria-valuemin", "0");
    row.setAttribute("aria-valuemax", String(n));
    row.setAttribute("aria-valuenow", String(study.i));
    row.setAttribute("aria-label", T("stepOf", { i: Math.min(study.i + 1, n), n }));
    for (let j = 0; j < n; j++) row.append(el("i", j < study.i ? study.res[j] || "ok" : j === study.i ? "now" : ""));
    return row;
  }

  /**
   * A grade from a choice may not carry a word to known (box KNOWN_BOX) from below: only typed
   * answers can, where the language can be typed. `next` as schedule() gave it, kept below then.
   */
  function cap(prev, next, ex) {
    if (!ex || ex.classic || typed(ex.kind) || ex.kind === "card" || ex.kind === "intro") return next;
    const box = Q().boxOf(prev);
    if (next[0] < Q().KNOWN_BOX || box >= Q().KNOWN_BOX) return next;
    // Chinese and Japanese with the reading off are never typed: as in 0.6, a right answer does it.
    if (pack.script !== "Latn" && cfg.reading === "off") return next;
    return [box, next[1]];
  }

  return { STR, step: () => study.ex, owns, enter: enterStep, reenter, check, front, back, acts, key, prompt, placeholder, say, tag, after, keys, live, steps, cap, answer, commit, next, ctx };
})();
