// Quick quiz: the card variant "quiz" (manifest.variants.quiz). A word and three meanings, one
// tap to answer: the right one turns green with ✓; a wrong pick turns red with ✗ and the right
// one shows. The answer stays until › (or →, or a click on the word): no auto-advance, no timer.
// The question is the widget's own `quiz:<pack>/<level>` state ({id, o: [3 ids], a: null or the
// option picked, run: right answers in a row, top: the longest run}), so a reload shows the same
// question and how it was answered. The words come from those being learnt (twice as likely) and
// those known, topped up from the first 50 of the level while they are fewer than 6 (one or two
// marked words would be asked over and over); the wrong options are VocabDrills.distractors.
// The card never opens srs, days, studyPrefs, trophies, misses or best: a quiz is play, and the
// review schedule only hears of a word through the study screen's grade().
window.VocabQuiz = (() => {
  const STR = {
    quiz: { en: "Quick quiz", vi: "Đố nhanh" },
    notEnough: { en: "Not enough words for a quiz yet", vi: "Chưa đủ từ để đố" },
    best: { en: "best {n}", vi: "kỷ lục {n}" },
    run: { en: "{n} right in a row", vi: "Đúng liên tiếp {n} câu" },
    next: { en: "Next question", vi: "Câu tiếp theo" },
    listen: { en: "Listen", vi: "Nghe" },
    ask: { en: "What does it mean?", vi: "Từ này nghĩa là gì?" },
    right: { en: "Right: {m}", vi: "Đúng: {m}" },
    wrong: { en: "Not quite: it means {m}", vi: "Chưa đúng: nghĩa là {m}" },
    noWords: { en: "No words for {level} yet.", vi: "Chưa có từ cho {level}." },
    tapHint: { en: "Click a meaning, or press 1–3", vi: "Bấm vào một nghĩa, hoặc nhấn 1–3" },
    newBest: { en: "New best!", vi: "Kỷ lục mới!" },
  };
  const T = host.strings(STR);
  const D = () => window.VocabDrills;
  const int = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  /**
   * What the page holds across draws: `cur` the question drawn (its level key with it), `failed`
   * a write the host refused (the page keeps its own question then, rather than writing again
   * at every draw), `flash` the pick just made (its feedback animates once, not at every redraw),
   * `best` the pick that set a new best, `sig` what the card shows now (a draw that would show
   * the same leaves its nodes, their focus and their animations alone).
   */
  const qz = { cur: null, failed: false, flash: null, best: null, sig: "" };
  /** At least this many different words to ask about, else the level's first words fill in. */
  const POOL_MIN = 6;

  // ---- The question ----

  const written = (e) => S.written(e, pack, cfg);
  const meaning = (e) => S.meaning(e.m, cfg).text;
  /** A question as stored, with ids as the pack has them now; null when it is not one of this level. */
  function readQ(v) {
    if (!v || typeof v !== "object" || !Array.isArray(v.o) || v.o.length !== 3) return null;
    const id = renamed(v.id);
    const o = v.o.map((x) => renamed(x));
    if (!byId.has(id) || !o.every((x) => byId.has(x)) || !o.includes(id) || new Set(o).size !== 3) return null;
    const a = Number.isInteger(v.a) && v.a >= 0 && v.a < 3 ? v.a : null;
    return { id, o, a, run: int(v.run), top: Math.max(int(v.top), int(v.run)) };
  }
  /** The words a question is about: learning ∪ known on this level (learning ×2), with the first 50 while they are fewer than 6. */
  function pool() {
    const mine = [];
    for (const id of order) {
      if (learning.has(id)) mine.push(id, id);
      else if (known.has(id)) mine.push(id);
    }
    const ids = new Set(mine).size >= POOL_MIN ? mine : [...mine, ...order.slice(0, 50).filter((id) => !learning.has(id) && !known.has(id))];
    // Words with a meaning in the language asked, while there are any (a few English words have
    // only a Vietnamese one): their options would be in the other language.
    const lang = S.meaningLang(cfg);
    const same = ids.filter((id) => byId.has(id) && S.meaning(byId.get(id).m, cfg).lang === lang);
    return same.length ? same : ids;
  }
  /**
   * Two more options for `e`, as the study screen's choices pick them; on a small level any other
   * meaning that is not this one nor holds it, in its language, showing another text. [] when
   * there are not two (fresh tries another word).
   */
  function others(e, rand) {
    const lang = (x) => S.meaning(x.m, cfg).lang;
    const ctx = { pack, cfg, words, written, meaning, meaningLangOf: lang, fold: S.fold };
    const out = D() ? D().distractors(e, words, 2, ctx, rand) : [];
    if (out.length < 2) {
      const parts = D()?.optionParts?.(meaning(e)) ?? 2;
      const shown = (x) => S.fold(shownOf(x, parts).text);
      const same = (a, b) => !!D()?.sameMeaning?.(ctx, meaning(a), meaning(b));
      const seen = new Set([shown(e), ...out.map((id) => shown(byId.get(id)))]);
      for (const x of words) {
        if (out.length >= 2) break;
        if (x === e || out.includes(x.id) || !meaning(x)) continue;
        if (lang(x) !== lang(e) || S.fold(written(x)) === S.fold(written(e))) continue;
        if (same(x, e) || out.some((id) => same(byId.get(id), x))) continue;
        const m = shown(x);
        if (!m || seen.has(m)) continue;
        seen.add(m);
        out.push(x.id);
      }
    }
    return out.length >= 2 ? out.slice(0, 2) : [];
  }
  /** An option's text: its first `parts` senses, uncut (the card's CSS clamps it to the room it has); the whole meaning as its title. */
  function shownOf(x, parts) {
    const m = meaning(x);
    return D()?.optionText ? D().optionText(m, parts, Infinity) : { text: m, title: m };
  }
  /** A new question after `prev` (its run and best kept), never the same word twice in a row; null when the level is too small. */
  function fresh(prev, rand = Math.random) {
    if (words.length < 3) return null;
    let ids = pool().filter((id) => byId.has(id));
    const unique = new Set(ids);
    if (unique.size > 1 && prev?.id) ids = ids.filter((id) => id !== prev.id);
    for (let tries = 0; tries < 6 && ids.length; tries++) {
      const id = ids[Math.floor(rand() * ids.length)];
      const e = byId.get(id);
      const o = meaning(e) ? others(e, rand) : [];
      if (o.length === 2) {
        const opts = [id, ...o];
        for (let i = opts.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [opts[i], opts[j]] = [opts[j], opts[i]];
        }
        return { id, o: opts, a: null, run: int(prev?.run), top: Math.max(int(prev?.top), int(prev?.run)) };
      }
      ids = ids.filter((x) => x !== id);
    }
    return null;
  }
  /** The question for a pick: right or not, with the run and best moved on. */
  function answered(q, i) {
    if (!q || q.a != null || !(i >= 0 && i < 3)) return q;
    const right = q.o[i] === q.id;
    const run = right ? q.run + 1 : 0;
    return { ...q, a: i, run, top: Math.max(q.top, run) };
  }

  /** Writes the question; a refused write leaves the page with its own (shown, not written again). */
  function save(q) {
    qz.cur = { key: levelOf(cfg), q };
    if (!st.quiz) return;
    qz.failed = false;
    st.quiz.set(q).then(() => {}, () => {
      qz.failed = true;
    });
  }
  /** The question shown: the stored one, else the page's own, else a new one (written once). */
  function current() {
    const key = levelOf(cfg);
    const mine = qz.cur?.key === key ? readQ(qz.cur.q) : null;
    if (qz.failed && mine) return mine;
    const stored = readQ(st.quiz?.value);
    if (stored) {
      qz.cur = { key, q: stored };
      return stored;
    }
    if (mine) return mine;
    const q = fresh(st.quiz?.value && typeof st.quiz.value === "object" ? { run: int(st.quiz.value.run), top: int(st.quiz.value.top) } : null);
    if (q) save(q);
    return q;
  }

  // ---- Acting ----

  function pick(i) {
    const q = current();
    if (!q || q.a != null) return false;
    const next = answered(q, i);
    // The feedback animates for this pick only; a new best (3 and up) is told by a chip.
    qz.flash = `${q.id}:${i}`;
    qz.best = next.run >= 3 && next.run > q.top ? `${q.id}:${i}` : null;
    save(next);
    const e = byId.get(q.id);
    qz.said = e ? T(next.o[i] === q.id ? "right" : "wrong", { m: meaning(e) }) : "";
    draw();
    return true;
  }
  function next() {
    const q = current();
    const n = fresh(q);
    if (!n) return false;
    V.stop();
    qz.said = "";
    qz.flash = qz.best = null;
    save(n);
    draw();
    return true;
  }
  function say(button = null) {
    const q = current();
    const e = q && byId.get(q.id);
    if (e) V.speak(S.spoken(e, pack, cfg), { pack, cfg, button });
  }

  // ---- Drawing ----

  const box = () => $("quiz");
  /** The size class the card is drawn at: short (6x4, 12x4) or tall; narrow or half wide and up. */
  const tall = () => ["tall", "screen"].includes(host.size?.h);
  const wide = () => ["half", "full"].includes(host.size?.w);
  function picFor(e, size) {
    // Chinese and Japanese at 6x4 and 12x4: the tile would only repeat the word beside it.
    if (pack.script !== "Latn" && !tall()) return null;
    if (picOf(e)) {
      const p = picInto(el("span", "qz-pic emo sk-deco"), e);
      p.setAttribute("aria-hidden", "true");
      return p;
    }
    return window.VocabWordPage?.monogram(e, size) || null;
  }

  function message(text) {
    const b = box();
    qz.sig = "";
    b.replaceChildren(el("div", "qz-msg", el("span", "qz-msg-ic sk-deco", ico("puzzle", "", 26)), el("span", "", text)));
  }

  /** Draws the card (main.js draw, variant "quiz"): the other parts of the page are hidden. */
  function draw() {
    const b = box();
    for (const id of ["main", "line", "tile", "grid", "done"]) $(id).hidden = true;
    b.hidden = false;
    b.tabIndex = 0;
    notice();
    const root = document.documentElement;
    if (!words.length) {
      root.toggleAttribute("data-revealed", false);
      message(waitingFor(lvl) || T("noWords", { level: lvl.label }));
      return finish(null);
    }
    const q = current();
    if (!q) {
      message(T("notEnough"));
      return finish(null);
    }
    const e = byId.get(q.id);
    const done = q.a != null;
    // Reading "click": the ruby shows once the question is answered.
    root.toggleAttribute("data-revealed", done);
    const big = tall();
    const tag = `${q.id}:${q.a}`;
    // The same card as drawn (the state's echo of a pick, another widget's known or learning): its
    // nodes stay, so the feedback is not replayed and the focused button keeps its focus.
    const sig = JSON.stringify([levelOf(cfg), q, host.size?.w, host.size?.h, host.locale, cfg, words.length, qz.said || "", qz.best === tag]);
    if (sig === qz.sig && b.firstChild) return finish(e);
    qz.sig = sig;
    const flash = qz.flash === tag;
    qz.flash = null;
    const had = b.contains(document.activeElement) && document.activeElement !== b;
    const size = big ? (wide() ? 88 : 64) : wide() ? 44 : 28;

    const sb = el("button", "qz-say", ico("speaker"));
    sb.type = "button";
    sb.title = `${T("listen")} (Space)`;
    sb.setAttribute("aria-label", listenTo(e));
    sb.addEventListener("click", (ev) => {
      ev.stopPropagation?.();
      say(sb);
    });
    const word = S.headword(e, pack, cfg);
    word.classList.add("qz-w");
    word.title = done ? T("next") : T("listen");
    word.addEventListener("click", () => (done ? next() : say(sb)));
    const head = el("div", "qz-head", word, sb);
    const rd = pack.script === "Latn" && cfg.reading !== "off" && e.ipa ? S.readingNode(e, pack, cfg) : null;
    const hv = done && big ? S.hanViet(e, cfg) : "";
    const top = asItem(el("div", "qz-q", picFor(e, size), el("div", "qz-wcol", head, rd, hv ? hvNode(hv) : null)), e);

    const parts = D()?.optionParts?.(meaning(e)) ?? 2;
    const opts = el("div", "qz-opts");
    opts.setAttribute("role", "group");
    opts.setAttribute("aria-label", T("ask"));
    q.o.forEach((id, i) => {
      const x = byId.get(id);
      const shown = shownOf(x, parts);
      const right = id === q.id;
      const cls = !done ? "" : right ? " ok" : i === q.a ? " bad" : " dim";
      const ob = el("button", `qz-opt${cls}`, el("kbd", "", String(i + 1)));
      ob.type = "button";
      const t = el("span", "qz-ot", shown.text);
      t.lang = S.meaning(x.m, cfg).lang;
      ob.append(t);
      // The mark's place is kept on every option, so its text never wraps anew once answered.
      const mk = el("span", "qz-mk", done && (right || i === q.a) ? (right ? "✓" : "✗") : "");
      if (!mk.textContent) mk.setAttribute("aria-hidden", "true");
      ob.append(mk);
      ob.title = shown.title;
      ob.setAttribute("aria-keyshortcuts", String(i + 1));
      if (done) ob.setAttribute("aria-disabled", "true");
      ob.addEventListener("click", () => pick(i));
      opts.append(ob);
    });

    const parts2 = [top, opts];
    // Tall: the example under the options once answered; its place kept before, so nothing moves
    // under the pointer when it shows.
    if (big && cfg.examples !== false && e.x) {
      const m = e.x.m ? S.meaning(e.x.m, cfg) : null;
      const tr = m && S.meaningLang(cfg) !== pack.id ? el("p", "qz-tr", m.text) : null;
      if (tr) tr.lang = m.lang;
      const ex = el("blockquote", "qz-ex", el("p", "qz-s", S.sentence(e.x, e, pack, cfg)), tr);
      if (!done) {
        ex.style.visibility = "hidden";
        ex.setAttribute("aria-hidden", "true");
      }
      parts2.push(ex);
    }

    // A new best just set: a chip in place of "best n".
    const best = done && qz.best === tag ? el("span", "qz-newbest", T("newBest")) : el("span", "qz-best", ` · ${T("best", { n: fmt(q.top) })}`);
    const runs = el("span", "qz-run", ico("flame", "qz-fl", 14), ` ${fmt(q.run)}`, best);
    runs.title = T("run", { n: fmt(q.run) });
    runs.classList.toggle("hot", q.run >= 3);
    runs.classList.toggle("cold", q.run === 0);
    const nb = el("button", "qz-next", "›");
    nb.type = "button";
    nb.title = `${T("next")} (→)`;
    nb.setAttribute("aria-label", T("next"));
    nb.setAttribute("aria-keyshortcuts", "ArrowRight");
    nb.classList.toggle("go", done);
    nb.addEventListener("click", () => next());
    const hint = !done && big ? el("span", "qz-hint", T("tapHint")) : null;
    const foot = el("div", "qz-foot", runs, hint, nb);
    const live = el("div", "qz-live", qz.said || "");
    live.setAttribute("aria-live", "polite");
    b.classList.toggle("qz-answered", done);
    b.classList.toggle("qz-flash", flash);
    b.replaceChildren(...parts2, foot, live);
    b.setAttribute("aria-label", `${T("quiz")}: ${written(e)}`);
    // Focus stays in the card: on › once answered (Enter goes on), else on the first option.
    if (had) (done ? b.querySelector(".qz-next") : b.querySelector(".qz-opt") || b).focus?.({ preventScroll: true });
    finish(e);
  }
  function finish(e) {
    updateActions(null);
    host.fit();
    if (e) {
      const w = box().querySelector(".qz-w");
      if (w?.offsetParent) S.fitText(w, 14);
    }
  }

  // ---- The tray and pills ----

  /** The word with "?" for its meaning (main.js glanceOf). */
  function glance() {
    const q = words.length ? current() : null;
    const e = q && byId.get(q.id);
    if (!e) return { emoji: "🧩", text: lvl.label.replace(/\s/g, "").slice(0, 4), sub: T("quiz") };
    const w = written(e);
    const short = pack.script !== "Latn" && [...w].length <= 4;
    return {
      emoji: e.e || "🧩",
      text: short ? w : lvl.label.replace(/\s/g, "").slice(0, 4),
      sub: short ? "?" : `${w.length > 30 ? `${w.slice(0, 29)}…` : w} · ?`,
      tooltip: `${T("quiz")}: ${w} ?`,
    };
  }

  // ---- Keys and clicks, while the card has focus ----

  document.addEventListener("keydown", (ev) => {
    if (host.mode === "panel" || host.variant !== "quiz" || !pack || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
    const a = document.activeElement;
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (a && a !== document.body && a !== document.documentElement && !a.closest?.("#quiz")) return;
    const key = ev.key || "";
    const code = ev.code || "";
    // A focused button takes its own Space and Enter.
    if ((key === " " || key === "Enter") && t?.closest?.("button")) return;
    const digit = /^(Digit|Numpad)[1-3]$/.test(code) ? Number(code.slice(-1)) : /^[1-3]$/.test(key) ? Number(key) : 0;
    const q = words.length ? current() : null;
    if (!q) return;
    if (digit) {
      if (!ev.repeat) pick(digit - 1);
    } else if (key === "ArrowRight") {
      if (!ev.repeat) next();
    } else if (key === " " || code === "Space") {
      if (!ev.repeat) say(box().querySelector(".qz-say"));
    } else if (key === "Enter") {
      if (!ev.repeat) host.openPanel("detail", { id: q.id, level: lvl.id });
    } else return;
    ev.preventDefault();
  });

  return { STR, qz, readQ, pool, fresh, answered, current, pick, next, draw, glance };
})();
