// The word page (main.js drawDetail, one hook at its end): what the panel shows of one word,
// filled in. A monogram in the picture's place when the word has none (or pictures are off);
// on a screen with the study states open, the word's memory: a ladder of the seven boxes
// (study.js), when it comes back, and how often it was missed lately (difficult.js); Practise
// (P), a Drill of this one word, graded as any session's; for Chinese and Japanese, the words of
// the level sharing a character; ← and → (and ‹ ›) through the list it was opened from (the word
// list as filtered, Difficult, or the session), "3/12"; at 420x320, the actions in a bar that
// sticks to the bottom. Nothing here writes: Known and Learning go through setWord as before,
// Practise through an ordinary Drill session. No timers.
window.VocabWordPage = (() => {
  const STR = {
    memory: { en: "Memory", vi: "Độ nhớ" },
    nextReview: { en: "Next review: {when}", vi: "Ôn lại: {when}" },
    notStudied: { en: "Not studied yet", vi: "Chưa học" },
    missedN: { en: "Missed {n}× recently", vi: "Gần đây sai {n} lần" },
    practise: { en: "Practice", vi: "Luyện từ này" },
    sharing: { en: "Words sharing a character", vi: "Từ có chung chữ" },
    placeOf: { en: "{i}/{n}", vi: "{i}/{n}" },
    prev: { en: "Previous word", vi: "Từ trước" },
    next: { en: "Next word", vi: "Từ sau" },
    step: { en: "Memory {b}/6", vi: "Độ nhớ {b}/6" },
    stepNew: { en: "Not studied yet", vi: "Chưa học" },
    every: { en: "Next review every {n} days", vi: "Ôn lại sau mỗi {n} ngày" },
    every1: { en: "Next review the next day", vi: "Ôn lại vào ngày hôm sau" },
    box0: { en: "New", vi: "Mới" },
    knownLadder: { en: "Known from {b}/6", vi: "Đã thuộc từ {b}/6" },
    known: { en: "Known", vi: "Đã thuộc" },
    learning: { en: "Learning", vi: "Đang học" },
    listen: { en: "Listen", vi: "Nghe" },
    finishFirst: { en: "Finish the session first", vi: "Học xong phiên này trước đã" },
  };
  const T = host.strings(STR);
  /** The list the page goes through (`src` says where it came from, so it stays while words leave its filter) and the word shown. */
  const wp = { nav: null, shown: null, lists: new Map() };

  // ---- The monogram ----

  /** A colour of the theme's series for word `e`, the same every time. */
  const colorOf = (e) => `var(--series-${(hash(String(e.id)) % 6) + 1})`;
  /** The first letter (English) or character (Chinese, Japanese) the monogram shows. */
  function firstOf(e) {
    const w = S.written(e, pack, cfg);
    const c = [...w].find((x) => /\p{L}|\p{N}/u.test(x)) || [...w][0] || "?";
    return pack.script === "Latn" ? c.toLocaleUpperCase(S.tagOf(pack, cfg)) : c;
  }
  /**
   * A rounded square with the word's first letter, `size` px, in its colour over a tint of it.
   * Chinese and Japanese: in neutral greys, never a series colour (those are tone colours there).
   */
  function monogram(e, size = 56) {
    const han = pack.script !== "Latn";
    const m = el("span", `wp-mono sk-deco${han ? " wp-mono-han" : ""}`);
    const t = el("span", "", firstOf(e));
    t.lang = S.tagOf(pack, cfg);
    m.append(t);
    m.style.setProperty("--mc", han ? "var(--faint)" : colorOf(e));
    m.style.setProperty("--ms", `${size}px`);
    m.style.setProperty("--mr", `${size >= 100 ? 24 : Math.round(size * 0.26)}px`);
    m.setAttribute("aria-hidden", "true");
    return m;
  }
  /** Gives a monogram drawn elsewhere (home.js, play.js `.mono`) the word's colour. */
  function tint(node, e) {
    node.style.setProperty("--mc", colorOf(e));
    node.classList.add("wp-tint");
    return node;
  }

  // ---- The list it was opened from ----

  /** The words of level `l`: those on the page, else read once (a level of the list's level switch). */
  function wordsOf(l) {
    if (l.id === lvl.id) return words;
    const got = wp.lists.get(`${pack.id}/${l.id}`);
    if (Array.isArray(got)) return got;
    if (!got) {
      if (wp.lists.size > 3) wp.lists.clear();
      wp.lists.set(`${pack.id}/${l.id}`, loadLevel(l).then((list) => {
        wp.lists.set(`${pack.id}/${l.id}`, list);
        if (wp.shown?.level === l.id) drawPanel();
      }, () => wp.lists.set(`${pack.id}/${l.id}`, [])));
    }
    return null;
  }
  /** Where the page was opened from, and the ids of that list as it is now (null: no list). */
  function listNow(l) {
    const route = host.route || { name: "all" };
    const from = route.params?.from;
    if (route.name === "detail" && from === "study") {
      const ids = [...new Set(study.queue)].filter((id) => byId.has(id));
      return { src: `study/${study.key}/${study.day}/${study.round}`, ids };
    }
    if (route.name !== "all") return null;
    const list = wordsOf(l);
    if (!list) return null;
    const needle = S.fold(panel.query.trim());
    const match = (w) => !needle || S.searchKey(w).includes(needle);
    let ids;
    if (panel.filter === "difficult" && window.VocabDifficult) {
      const have = new Map(list.map((w) => [w.id, w]));
      ids = window.VocabDifficult.ids().filter((id) => have.has(id) && match(have.get(id)));
    } else ids = list.filter((w) => (panel.filter === "all" || panel.filter === stateOf(w.id)) && match(w)).map((w) => w.id);
    return { src: `all/${l.id}/${panel.filter}/${panel.query}`, ids };
  }
  /** The list the arrows go through: the one seen when the word was opened, while the word is in it. */
  function navFor(w, l) {
    const now = listNow(l);
    if (!now) return null;
    if (wp.nav?.src === now.src && wp.nav.ids.includes(w.id)) return wp.nav;
    wp.nav = now.ids.includes(w.id) ? now : null;
    return wp.nav;
  }
  /** Opens word `id` in place of this one. */
  function go(id) {
    const route = host.route;
    V.stop();
    if (route?.name === "detail") host.openPanel("detail", { ...(route.params || {}), id });
    else {
      panel.detail = id;
      drawPanel();
    }
    document.scrollingElement?.scrollTo?.(0, 0);
  }
  /** The next (1) or previous (-1) word of the list. */
  function step(dir) {
    const s = wp.shown;
    const ids = wp.nav?.ids;
    if (!s || !ids) return false;
    const i = ids.indexOf(s.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return false;
    go(ids[j]);
    return true;
  }

  // ---- Practise ----

  /**
   * A session under way with grades in it (main.js sessionUnderWay): Practise would end it, its
   * count and its summary. A one-word Drill of this word is no loss: Practise starts it again.
   */
  const midSession = (w) => sessionUnderWay([w?.id]);
  /** Practise can start: on a screen, the study states open, the word of the level studied, no session of its own cut short. */
  const canPractise = (w) => !midSession(w) && !!host.surface && !!study.h?.ready && studyReady() && byId.has(w.id);
  function practise(w) {
    if (!canPractise(w)) return false;
    if (window.VocabDifficult?.drill) {
      if (!window.VocabDifficult.drill([w.id], "word")) return false;
    } else {
      startSession("drill", 0, false, [w.id]);
      host.openPanel("study");
    }
    study.drillWord = w.id;
    study.drillLevel = lvl.id;
    return true;
  }

  // ---- The sections ----

  /** The ladder of the seven boxes, when the word comes back, and its misses (screen only). */
  function memory(w) {
    const raw = srsNow()[w.id];
    const studied = Q().valid(raw);
    const b = studied ? Q().boxOf(raw) : -1;
    const ladder = el("div", "wp-ladder");
    ladder.setAttribute("role", "img");
    ladder.setAttribute("aria-label", studied ? T("step", { b }) : T("stepNew"));
    ladder.style.setProperty("--wp-at", String(Math.max(0, b)));
    for (let i = 0; i < Q().INTERVALS.length; i++) {
      const dot = el("i", `wp-dot${i <= b ? " on" : ""}${i === b ? " cur" : ""}${i === Q().KNOWN_BOX ? " k" : ""}`);
      dot.title = i === 0 ? T("box0") : i === 1 ? T("every1") : T("every", { b: i, n: Q().INTERVALS[i] });
      if (i === Q().KNOWN_BOX) dot.title += ` · ${T("knownLadder", { b: i })}`;
      ladder.append(dot);
    }
    // Under the ladder: where it starts, and the box from which a word counts as known.
    const kn = el("span", "wp-kn", `✓ ${T("known")}`);
    kn.style.setProperty("--wp-k", String(Q().KNOWN_BOX));
    kn.title = T("knownLadder", { b: Q().KNOWN_BOX });
    const ends = el("div", "wp-ends", el("span", "", T("box0")), kn);
    ends.setAttribute("aria-hidden", "true");
    const rows = [el("div", "wp-lrow", el("div", "wp-lcol", ladder, ends), el("span", "wp-lab", studied ? `${b}/6` : ""))];
    if (studied) {
      const due = Math.max(Q().dueOf(raw), today());
      rows.push(el("div", "wp-next", T("nextReview", { when: whenDay(due).toLocaleLowerCase(host.locale) })));
    } else rows.push(el("div", "wp-next faint", T("notStudied")));
    const miss = window.VocabDifficult?.entry?.(w.id);
    if (miss) rows.push(el("div", "wp-miss", ico("target"), " ", T("missedN", { n: fmt(miss[0]) })));
    return el("div", "d-sec wp-mem", el("h3", "", T("memory")), ...rows);
  }

  /** Han characters of a word (kana and Latin letters are shared by too many words to say much). */
  const hanOf = (s) => [...new Set([...String(s || "")].filter((c) => /\p{Script=Han}/u.test(c)))];
  /** Up to `max` words of `list` sharing a character with `w`, the most shared first, then the level's order. */
  function sharing(w, list, max = 8) {
    const mine = hanOf(S.written(w, pack, cfg));
    if (!mine.length || !list) return [];
    const scored = [];
    list.forEach((x, i) => {
      if (x.id === w.id) return;
      const theirs = hanOf(S.written(x, pack, cfg));
      const n = mine.filter((c) => theirs.includes(c)).length;
      if (n) scored.push([n, i, x]);
    });
    return scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, max).map((s) => s[2]);
  }
  function chip(x) {
    const b = button("", () => go(x.id), "wp-chip");
    const t = el("span", "wp-cw", S.written(x, pack, cfg));
    t.lang = S.tagOf(pack, cfg);
    const r = readingUnlessWord(x);
    const rd = r && cfg.reading !== "off" ? el("span", "wp-cr", r) : null;
    if (rd) rd.lang = pack.readingLang;
    const m = el("span", "wp-cm", S.meaning(x.m, cfg).text);
    b.append(t, rd, m);
    b.title = [S.written(x, pack, cfg), r, S.meaning(x.m, cfg).text].filter(Boolean).join(" · ");
    return b;
  }

  /** An icon's button: named by `label`, its key in the tooltip and aria-keyshortcuts, not in its name. */
  function iconBtn(text, label, onclick, cls = "", key = "") {
    const b = button(text, onclick, `wp-ib ${cls}`.trim());
    b.title = key && singleKeys() ? `${label} (${key})` : label;
    b.setAttribute("aria-label", label);
    if (key) b.setAttribute("aria-keyshortcuts", key);
    return b;
  }

  /**
   * After drawDetail (main.js): `box` holds the page as it drew it (.d-top, .d-acts, ...); the
   * sections above go in around them.
   */
  function after(box, w, l, back) {
    wp.shown = { id: w.id, level: l.id };
    const narrow = ["narrow", "mini"].includes(host.size?.w);
    // A screen's study states: opened here when the page is the first thing shown.
    if (host.surface && !study.h) openStudy();

    // The picture's place: a monogram when there is no picture (not for a Chinese or Japanese
    // word of one or two characters: the tile would only repeat the word beside it).
    const top = box.querySelector(".d-top");
    const short = pack.script !== "Latn" && [...S.written(w, pack, cfg)].length <= 2;
    if (top && !top.querySelector(".pic") && !short) top.prepend(monogram(w, narrow ? 56 : 120));

    // ‹ 3/12 › through the list it came from.
    const nav = navFor(w, l);
    if (nav && nav.ids.length > 1) {
      const i = nav.ids.indexOf(w.id);
      const prev = iconBtn("‹", `${T("prev")} (←)`, () => step(-1));
      prev.disabled = i <= 0;
      prev.setAttribute("aria-keyshortcuts", "ArrowLeft");
      const nxt = iconBtn("›", `${T("next")} (→)`, () => step(1));
      nxt.disabled = i >= nav.ids.length - 1;
      nxt.setAttribute("aria-keyshortcuts", "ArrowRight");
      const at = el("span", "wp-at", T("placeOf", { i: fmt(i + 1), n: fmt(nav.ids.length) }));
      const strip = el("div", "wp-nav", prev, at, nxt);
      let bar = box.querySelector(".p-bar");
      if (!bar) {
        bar = el("div", "p-bar");
        box.prepend(bar);
      }
      bar.classList.add("wp-bar");
      bar.append(strip);
    }

    const acts = box.querySelector(".d-acts");
    const before = (node) => (acts?.parentNode === box ? acts.before(node) : box.append(node));

    // Memory: the ladder and when it comes back (a screen, with the study states open).
    if (host.surface && study.h?.ready && Q()) before(memory(w));

    // Chinese and Japanese: the words sharing a character.
    if (pack.script !== "Latn") {
      const list = wordsOf(l);
      const near = sharing(w, list, narrow ? 6 : 8);
      if (near.length) before(el("div", "d-sec wp-share", el("h3", "", T("sharing")), el("div", "wp-chips", ...near.map((x) => chip(x)))));
    }

    // Practise first among the actions; Known and Learning stay (and Dictionary).
    const can = canPractise(w);
    if (acts) {
      // Known and Learning: in the bar at the bottom too, at 420x320 (only Dictionary stays here then).
      const [kb, lb] = [...acts.children].slice(0, 2);
      for (const b of [kb, lb]) b?.classList.add("wp-dup");
      // Their keys, shown as on Practise (the dock's tooltips name them at 420x320).
      if (kb) keyed(kb, "k", "K");
      if (lb) keyed(lb, "l", "L");
      const sy = box.querySelector(".d-top .say");
      if (sy) sy.title = `${T("listen")} (S)`;
      if (host.surface) {
        const pb = keyed(button(T("practise"), () => practise(w), "btn primary wp-practise wp-dup"), "p", "P");
        pb.prepend(ico("target"));
        pb.disabled = !can;
        if (midSession(w)) pb.title = T("finishFirst");
        acts.prepend(pb);
        for (const b of acts.querySelectorAll("button")) if (b !== pb) b.classList.remove("primary");
      }
    }

    // 420x320: the actions in a bar at the bottom.
    if (narrow) {
      const dock = el("div", "wp-dock");
      if (host.surface) {
        const pb = button(T("practise"), () => practise(w), "btn primary wp-dpr");
        pb.prepend(ico("target"));
        pb.disabled = !can;
        if (midSession(w)) pb.title = T("finishFirst");
        pb.setAttribute("aria-keyshortcuts", "p");
        dock.append(pb);
      }
      const k = iconBtn("✓", T("known"), () => toggleKnown(w.id), "wp-k", "K");
      k.setAttribute("aria-pressed", String(known.has(w.id)));
      const lb = iconBtn("◐", T("learning"), () => toggleLearning(w.id), "wp-l", "L");
      lb.setAttribute("aria-pressed", String(learning.has(w.id)));
      const sb = iconBtn("", listenTo(w), () => V.speak(S.spoken(w, pack, cfg), { pack, cfg, button: sb }), "say wp-s", "S");
      sb.append(ico("speaker"));
      dock.append(k, lb, sb);
      // vocab.css keeps room for it while it is in the panel (#panel:has(> .wp-dock)).
      box.append(dock);
    }
  }
  // ---- Keys: ← → through the list, P practise, K and L mark, S says it ----

  document.addEventListener("keydown", (ev) => {
    if (host.mode !== "panel" || !pack || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
    const name = host.route?.name;
    if (!(name === "detail" || name === "all") || panel.detail == null || wp.shown?.id !== panel.detail) return;
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (t && (t.matches?.("input, textarea, select, [contenteditable]") || t.isContentEditable)) return;
    // P, K, L and S are single-key shortcuts: off when the ⋯ menu turned them off.
    if (isCharKey(ev) && !singleKeys()) return;
    const key = ev.key || "";
    if ((key === " " || key === "Enter") && t?.closest?.("button, a")) return;
    const code = ev.code || "";
    const ch = /^[a-z]$/i.test(key) ? key.toLowerCase() : code.startsWith("Key") ? code.slice(3).toLowerCase() : key;
    const w = byId.get(wp.shown.id) || null;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      if (!ev.repeat) step(key === "ArrowLeft" ? -1 : 1);
    } else if (ch === "p" && host.surface) {
      if (!ev.repeat && w) practise(w);
    } else if (ch === "k" && w) {
      if (!ev.repeat) toggleKnown(w.id);
    } else if (ch === "l" && w) {
      if (!ev.repeat) toggleLearning(w.id);
    } else if (ch === "s" && w) {
      if (!ev.repeat) V.speak(S.spoken(w, pack, cfg), { pack, cfg });
    } else return;
    ev.preventDefault();
  });

  return { STR, wp, monogram, tint, colorOf, sharing, listNow, navFor, step, practise, memory, after };
})();
