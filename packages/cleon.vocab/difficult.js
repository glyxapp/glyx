// The Difficult words: those missed in games and study sessions, kept in `misses:<lang>`
// ({[id]: [n, lastDay]}, games.js missAfter: a miss adds one, up to 9; a right answer on a
// listed word takes one away, and the word leaves at 0). They show in the word list as a filter
// of its own (Difficult), the most missed first, each with how often and when, and Forget;
// "Drill these" starts a Drill: an ordinary study session of those words (main.js startSession
// "drill"), graded, undone and counted as any other, so the scheduler only ever hears of a
// word through grade(). The study screen's grade() and undoGrade() call note() and restore():
// a session's first Again on a word counts one miss, a Got it on a listed word not missed in
// the session takes one away. The list never decides when a word comes back: a learn session
// only puts the listed ones first among those due on the same day (study.js pick, `hard`).
window.VocabDifficult = (() => {
  const STR = {
    difficultTab: { en: "Difficult ({n})", vi: "Từ hay sai ({n})" },
    drillThese: { en: "Drill these ({n})", vi: "Luyện các từ này ({n})" },
    drill: { en: "Drill", vi: "Luyện" },
    drillDone: { en: "Drill done · {c} of {n} right first time", vi: "Xong bài luyện · đúng ngay {c}/{n}" },
    emptyDiff: { en: "Nothing here yet", vi: "Chưa có từ nào" },
    emptyDiffSub: { en: "Words you miss in games or sessions gather here, so you can fix them", vi: "Từ bạn trả lời sai trong trò chơi hay phiên học sẽ hiện ở đây để luyện lại" },
    allFixed: { en: "All fixed ✓", vi: "Đã sửa hết ✓" },
    allFixedSub: { en: "You've since answered every missed word correctly", vi: "Bạn đã trả lời đúng lại mọi từ từng sai" },
    forget: { en: "Remove from list", vi: "Bỏ khỏi danh sách" },
    forgetW: { en: "Remove {w} from the list", vi: "Bỏ {w} khỏi danh sách" },
    forgot: { en: "{w} left the list", vi: "Đã bỏ {w} khỏi danh sách" },
    undo: { en: "Undo", vi: "Hoàn tác" },
    missedN: { en: "Missed {n} times", vi: "Sai {n} lần" },
    missed1: { en: "Missed once", vi: "Sai 1 lần" },
    lastMissed: { en: "last missed {when}", vi: "sai lần cuối {when}" },
    stillHard: { en: "Still to fix", vi: "Vẫn cần luyện" },
    fixedN: { en: "{n} fixed", vi: "Đã sửa {n} từ" },
    finishFirst: { en: "Finish the session first", vi: "Học xong phiên này trước đã" },
    backDiff: { en: "Back to Difficult", vi: "Về danh sách từ hay sai" },
    backGames: { en: "Back to games", vi: "Về trò chơi" },
    backWord: { en: "Back to the word", vi: "Về trang của từ" },
    drillAgain: { en: "Drill again ({n})", vi: "Luyện lại ({n})" },
    drillDifficult: { en: "Drill difficult ({n})", vi: "Luyện từ hay sai ({n})" },
    playRound: { en: "Play a round", vi: "Chơi một ván" },
    drillTitle: { en: "A drill of the words you miss", vi: "Bài luyện các từ bạn hay sai" },
    unreadable: { en: "Could not read your difficult words. Reopen the app to try again.", vi: "Chưa đọc được danh sách từ hay sai. Mở lại ứng dụng để thử lại." },
    listen: { en: "Listen", vi: "Nghe" },
    none: { en: "No word matches.", vi: "Không có từ nào khớp." },
    xpGained: { en: "{n} XP earned", vi: "Nhận {n} XP" },
    bestCombo: { en: "×{n} best combo", vi: "×{n} chuỗi dài nhất" },
    questsN: { en: "Quests {d}/{n}", vi: "Nhiệm vụ {d}/{n}" },
  };
  const T = host.strings(STR);
  const G = () => window.VocabGames;
  const R = () => window.VocabRewards;
  /** What the list shows across draws: the last word forgotten (for its Undo), and whether one was fixed. */
  const df = { forgot: null, fixed: false };

  // ---- The misses state ----

  /** Opens `misses:<lang>` beside the study states (main.js openStudy); a failure never holds anything up. */
  function open(h, lang) {
    host.state("misses", { key: `misses:${lang}`, default: {} }).then((m) => {
      if (study.h !== h) return m.close?.();
      h.misses = m;
      h.mfail = "";
      m.onChange?.((v, info) => info?.by !== "self" && later());
      // Opened: the word list's 🎯 count is known now.
      later(true);
    }, (e) => {
      if (study.h !== h) return;
      h.mfail = e?.message || String(e);
      later();
    });
  }
  /**
   * A redraw the user did not ask for, where the list shows: the study screen, Play, or the word
   * list on Difficult (`opened`: any word list on a screen, whose filter has its count).
   */
  function later(opened = false) {
    const name = host.route?.name;
    if (host.mode !== "panel") return;
    if (name === "study" || name === "play" || (name === "all" && (panel.filter === "difficult" || (opened && host.surface)))) vocab.invalidate("study");
  }
  const value = () => study.h?.misses?.value || {};
  /** Of two entries, the one with more misses (then the later), or the one there is. */
  const higher = (a, b) => (!a ? b : !b ? a : b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a);
  /**
   * The entries by the ids the pack has now: a word renamed by a pack update keeps what it gathered
   * under its old id, and where both ids have an entry the higher counts.
   */
  function now() {
    const out = {};
    for (const [id, v] of Object.entries(value())) {
      const e = G().missOf(v);
      if (!e) continue;
      const at = renamed(id);
      out[at] = higher(out[at] || null, e);
    }
    return out;
  }
  /** The entry of word `id` (under its id now or an old one), or null. */
  function entry(id) {
    const m = value();
    let best = null;
    for (const k of idsOf(id)) best = higher(best, G().missOf(m[k]));
    return best;
  }
  /** The listed words of the level on the page, the most missed first, then the most recent. */
  function ids() {
    return Object.entries(now()).filter(([id]) => byId.has(id)).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).map((x) => x[0]);
  }
  /** `patch` with the old ids of each word it writes dropped, so a renamed word is listed once. */
  function withOld(patch) {
    const m = value();
    const out = { ...patch };
    for (const id of Object.keys(patch)) for (const k of idsOf(id)) if (k !== id && k in m && !(k in out)) out[k] = null;
    return out;
  }

  /** Writes `patch` to misses (games.js entries, null to drop); a word dropped by a right answer counts as fixed. */
  function apply(patch, fixing = true) {
    const h = study.h?.misses;
    if (!h || !patch || !Object.keys(patch).length) return false;
    if (fixing && Object.values(patch).some((v) => v === null)) df.fixed = true;
    h.patch(withOld(patch)).then(() => {}, showSaveError);
    return true;
  }

  /**
   * A grade of the study screen (main.js grade): Again counts a miss once a session (`missedBefore`:
   * the word was got wrong earlier in it), Got it on a listed word not missed in the session takes
   * one away. Returns { prev } for Undo when it wrote, else null.
   */
  function note(id, g, day, missedBefore) {
    if (!study.h?.misses || !G()) return null;
    const was = entry(id);
    let next;
    if (g === "again") {
      if (missedBefore) return null;
      next = G().missAfter(was, false, day);
    } else if (g === "good" && was && !missedBefore) next = G().missAfter(was, true, day);
    else return null;
    apply({ [id]: next });
    return { prev: was };
  }
  /** Undo of that grade: the entry as it was. */
  function restore(id, prev) {
    const h = study.h?.misses;
    if (!h) return;
    h.patch(withOld({ [id]: prev ?? null })).then(() => {}, showSaveError);
  }

  // ---- Drill sessions ----

  /** A Drill of `list` (the ten most missed when none given), opened on the study screen; `from` where Done goes back to. */
  function drill(list = null, from = "words") {
    const got = (list || ids()).filter((id) => byId.has(id));
    if (!got.length || !study.h?.ready) return false;
    // A session with grades in it is not dropped for a Drill (main.js sessionUnderWay).
    if (sessionUnderWay(got)) return false;
    startSession("drill", 0, false, got);
    study.drillFrom = from;
    study.focusKey = "";
    if (host.route?.name === "study") paintStudy();
    else host.openPanel("study");
    return true;
  }
  /** The "Drill" chip beside the level while a Drill is under way. */
  function chip() {
    if (study.mode !== "drill" || study.phase === "home") return null;
    const c = el("span", "gm-drill", ico("target"), el("span", "", T("drill")));
    c.title = T("drillTitle");
    return c;
  }
  /** Where Done goes back to: Play, the word page Practise came from (wordpage.js), or Difficult. */
  function back(to) {
    if (to === "play") return host.openPanel("play");
    if (to === "word" && study.drillWord) return host.openPanel("detail", { id: study.drillWord, level: study.drillLevel || lvl.id });
    panel.filter = "difficult";
    panel.detail = null;
    host.openPanel("all");
  }

  /** The end of a Drill: how it went, what it earned, the words still to fix, and the way back. */
  function summary() {
    const s = study.stats;
    if (!s.n) return null;
    const box = el("div", "done-card st-done hm-sum gm-dsum");
    const drilled = [...new Set(study.queue)].filter((id) => byId.has(id));
    const still = drilled.filter((id) => entry(id));
    const fixed = drilled.length - still.length;
    box.append(el("div", "d-icon gm-dicon sk-deco", ico("target", "", 30)), el("b", "d-title", T("drillDone", { c: fmt(s.c), n: fmt(s.n) })));
    if (fixed > 0) box.append(el("span", "d-sub gm-fixed", `✓ ${T("fixedN", { n: fmt(fixed) })}`));
    const stats = earned();
    if (stats) box.append(stats);
    if (still.length) {
      const chips = el("div", "hm-watch-row", ...still.slice(0, 8).map((id) => wordChip(byId.get(id))));
      box.append(el("div", "hm-watch", el("span", "hm-wlab", T("stillHard")), chips));
    }
    const acts = el("div", "d-acts2 hm-sacts");
    const from = ["play", "word"].includes(study.drillFrom) ? study.drillFrom : "words";
    const home = keyed(button(T(from === "play" ? "backGames" : from === "word" ? "backWord" : "backDiff"), () => back(from), still.length ? "btn" : "btn primary"), "Escape", "Esc");
    if (still.length) acts.append(keyed(button(T("drillAgain", { n: fmt(Math.min(still.length, Q().SESSION)) }), () => drill(still, from), "btn primary"), "Enter", "↵"));
    acts.append(home);
    box.append(acts);
    return box;
  }
  /**
   * What the drill earned, as the other summaries show it: the XP of its grades (the day's XP
   * now less the day's at its start, home.js started), its best combo from 3, the day's quests.
   */
  function earned() {
    if (!R()) return null;
    const days = daysNow();
    const xp = Math.max(0, R().dayXP(days[study.day]) - (study.xp0 | 0));
    const best = study.bestCombo | 0;
    const qs = window.VocabHome?.questsToday?.() || [];
    const entry0 = Q().dayEntry(days, study.day);
    const qd = qs.filter((id) => R().questDone(id, entry0)).length;
    const row = el("div", "hm-mini gm-dstats");
    if (xp > 0) {
      const x = el("span", "hm-ms", ico("bolt"), `+${fmt(xp)} XP`);
      x.setAttribute("aria-label", T("xpGained", { n: fmt(xp) }));
      row.append(x);
    }
    if (best >= 3) row.append(el("span", "hm-ms", ico(R().COMBO_ICON), T("bestCombo", { n: fmt(best) })));
    if (qs.length) row.append(el("span", "hm-ms", el("b", "", qd >= qs.length ? "✓" : "◻"), T("questsN", { d: fmt(qd), n: fmt(qs.length) })));
    return row.childNodes.length ? row : null;
  }
  /** Esc on a Drill's summary: back where it came from (the button's key). False when no summary shows. */
  function leave() {
    if (study.mode !== "drill" || study.phase !== "done" || !study.stats?.n) return false;
    back(["play", "word"].includes(study.drillFrom) ? study.drillFrom : "words");
    return true;
  }

  /** A word as a chip: its name opens it, the speaker says it (the summaries, the results). */
  function wordChip(w, from = "study") {
    const name = button("", () => host.openPanel("detail", { id: w.id, level: lvl.id, from }), "hm-wchip");
    const t = el("span", "", S.written(w, pack, cfg));
    t.lang = S.tagOf(pack, cfg);
    name.append(t);
    const m = entry(w.id);
    if (m) name.append(el("span", "gm-x", `×${fmt(m[0])}`));
    name.title = `${S.written(w, pack, cfg)}: ${S.meaning(w.m, cfg).text}`;
    const sb = sayButton(() => V.speak(S.spoken(w, pack, cfg), { pack, cfg, button: sb }), listenTo(w), "say hm-say", T("listen"));
    return el("span", "hm-wpair", name, sb);
  }

  /** Below a session's summary (home.js): a drill of the words missed, and a round of a game. */
  function summaryActs() {
    const n = ids().length;
    const row = el("div", "gm-sumlinks");
    const linked = (icon, text, go) => {
      const b = button(text, go, "btn link");
      b.prepend(ico(icon));
      return b;
    };
    if (n) row.append(linked("target", T("drillDifficult", { n: fmt(n) }), () => drill(null, "words")));
    if (window.VocabPlay) row.append(linked("gamepad", T("playRound"), () => host.openPanel("play")));
    return row.childNodes.length ? row : null;
  }

  // ---- The word list's filter ----

  /** "Difficult (n)" after the list's filters (main.js drawPanel), on a screen. */
  function tab(filters, pnl, redraw) {
    // The list reads misses: the language's states open (once), and the list draws again then.
    openStudy();
    const b = button(T("difficultTab", { n: fmt(ids().length) }), () => {
      pnl.filter = "difficult";
      redraw();
    }, "gm-dtab");
    b.setAttribute("aria-pressed", String(pnl.filter === "difficult"));
    b.dataset.key = "f:difficult";
    b.prepend(ico("target"));
    filters.append(b);
  }

  /** The list on Difficult: Drill these, the words most missed first, Forget and its Undo; or why it is empty. */
  function fill(ul, list, needle, rowOf, wait) {
    if (study.h?.mfail) {
      const li = el("li", "p-empty st-err", T("unreadable"));
      li.title = study.h.mfail;
      li.setAttribute("role", "alert");
      return ul.replaceChildren(li);
    }
    const have = new Set(list.map((w) => w.id));
    const all = ids().filter((id) => have.has(id));
    const shown = all.map((id) => byId.get(id)).filter((w) => w && (!needle || S.searchKey(w).includes(needle)));
    const items = [];
    const head = el("li", "gm-dhead");
    if (all.length) {
      const go = keyed(button(T("drillThese", { n: fmt(Math.min(all.length, Q().SESSION)) }), () => drill(all, "words"), "btn primary"), "Enter", "↵");
      head.append(go);
      if (sessionUnderWay()) {
        go.setAttribute("aria-disabled", "true");
        go.title = T("finishFirst");
        head.append(el("span", "gm-busy", T("finishFirst")));
      }
    }
    if (df.forgot) {
      const w = byId.get(df.forgot.id);
      const undo = button(T("undo"), () => {
        const f = df.forgot;
        df.forgot = null;
        if (f) apply({ [f.id]: f.entry }, false);
        drawPanel();
      }, "btn link");
      undo.dataset.key = "df-undo";
      head.append(el("span", "gm-undo", T("forgot", { w: w ? S.written(w, pack, cfg) : df.forgot.id }), undo));
    }
    if (head.childNodes.length) items.push(head);
    // A refused write (Forget, its Undo, a round's misses: main.js showSaveError), said here too.
    if (study.err) {
      const err = el("li", "p-empty st-err", study.err);
      err.setAttribute("role", "alert");
      if (study.errDetail) err.title = study.errDetail;
      items.push(err);
    }
    if (!all.length) {
      const fixed = df.fixed;
      items.push(el("li", "gm-dempty", el("span", "gm-dico sk-deco", ico(fixed ? "check" : "target", "", 26)), el("b", "", T(fixed ? "allFixed" : "emptyDiff")), el("span", "", T(fixed ? "allFixedSub" : "emptyDiffSub"))));
    } else if (!shown.length) items.push(el("li", "p-empty", wait || T("none")));
    for (const w of shown) items.push(decorate(rowOf(w), w));
    ul.replaceChildren(...items);
  }

  /** A word list row with how often it was missed, when last, and Forget. */
  function decorate(li, w) {
    const m = entry(w.id);
    if (!m) return li;
    const x = el("span", "gm-x", `×${fmt(m[0])}`);
    x.title = m[0] === 1 ? T("missed1") : T("missedN", { n: fmt(m[0]) });
    x.setAttribute("aria-label", x.title);
    const txt = li.querySelector(".txt");
    txt?.append(el("span", "gm-when", T("lastMissed", { when: whenDay(m[1]).toLocaleLowerCase(host.locale) })));
    const acts = li.querySelector(".acts");
    const forget = button("", (ev) => {
      ev?.stopPropagation?.();
      df.forgot = { id: w.id, entry: m };
      apply({ [w.id]: null }, false);
      announce(T("forgot", { w: S.written(w, pack, cfg) }));
      drawPanel();
      // Gone with its row: the focus goes to the Undo that takes it back.
      $("panel").querySelector('[data-key="df-undo"]')?.focus?.();
    }, "tick gm-forget");
    forget.append(ico("close", "", 14));
    forget.title = T("forget");
    forget.setAttribute("aria-label", T("forgetW", { w: S.written(w, pack, cfg) }));
    forget.dataset.key = `x:${w.id}`;
    acts?.prepend(x);
    acts?.append(forget);
    li.classList.add("gm-drow");
    return li;
  }

  /** Enter in the word list on Difficult (the search box or the list, not a row or a button): Drill these. */
  function key(ev) {
    if (panel.filter !== "difficult" || ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229 || panel.detail != null) return false;
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (t?.closest?.("button, a, li")) return false;
    if (ev.repeat) return true;
    return drill(null, "words") || true;
  }

  return { STR, df, open, now, entry, ids, apply, note, restore, drill, chip, summary, leave, summaryActs, wordChip, tab, fill, key, later };
})();
