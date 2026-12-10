// The Progress page (route "progress", from Home's XP chip, P, or All badges): this week's XP,
// twelve weeks of study as a heatmap, the badges earned and those still to earn, the records,
// and the level being studied. Read only: it draws the `days:`, `srs:` and `trophies:` states
// of the language (opened by main.js openStudy) and writes nothing. It scrolls like the word
// list; Esc or ‹ Study goes back to the study screen, which kept its session.
window.VocabProgress = (() => {
  const STR = {
    title: { en: "Progress", vi: "Tiến độ" },
    back: { en: "‹ Study", vi: "‹ Học" },
    thisWeek: { en: "This week", vi: "Tuần này" },
    lastWeek: { en: "Last week: {n} XP", vi: "Tuần trước: {n} XP" },
    heat: { en: "Last 12 weeks", vi: "12 tuần qua" },
    heatEmpty: { en: "Days you study light up here", vi: "Những ngày bạn học sẽ sáng lên ở đây" },
    heatCell: { en: "{date} · {n} cards · {xp} XP", vi: "{date} · {n} thẻ · {xp} XP" },
    heatLabel: { en: "Days studied, by week: arrows move", vi: "Các ngày đã học theo tuần: dùng phím mũi tên" },
    less: { en: "Less", vi: "Ít" },
    more: { en: "More", vi: "Nhiều" },
    badges: { en: "Badges", vi: "Huy hiệu" },
    badgesN: { en: "{n} of {of}", vi: "{n}/{of}" },
    earnedOn: { en: "Earned {date}", vi: "Đạt ngày {date}" },
    badgesFailed: { en: "Could not load your badges. Reopen the app to try again.", vi: "Chưa tải được huy hiệu. Mở lại ứng dụng để thử lại." },
    records: { en: "Records", vi: "Kỷ lục" },
    rXP: { en: "XP in all", vi: "Tổng XP" },
    rDays: { en: "Days studied", vi: "Số ngày đã học" },
    rBest: { en: "Best streak", vi: "Chuỗi ngày dài nhất" },
    rCombo: { en: "Best combo", vi: "Chuỗi đúng dài nhất" },
    rSessions: { en: "Sessions", vi: "Phiên học" },
    rPerfect: { en: "Perfect sessions", vi: "Phiên không sai" },
    rTyped: { en: "Typed right", vi: "Gõ đúng" },
    // The review map's words at box 4 and over (what the words badges count), not the word list's
    // "known", which also has the words marked known by hand: the level's card below says that one.
    rKnown: { en: "In long-term memory", vi: "Nhớ lâu" },
    daysN: { en: "{n} days", vi: "{n} ngày" },
    levelLine: { en: "{k} known · {l} learning · {n} new", vi: "{k} đã thuộc · {l} đang học · {n} từ mới" },
    loading: { en: "Loading…", vi: "Đang tải…" },
    openFailed: { en: "Could not read your progress. Try again.", vi: "Không đọc được tiến độ học. Hãy thử lại." },
    tryAgain: { en: "Try again", vi: "Thử lại" },
    packFailed: { en: "Could not load the words of this language", vi: "Không tải được bộ từ của ngôn ngữ này" },
  };
  const T = host.strings(STR);
  const R = () => window.VocabRewards;
  /** The heatmap's cell with the focus (an index into its cells), kept across draws. */
  const pg = { at: null, day: null, focusGrid: false };
  const dateOf = (d, opts) => new Intl.DateTimeFormat(host.locale, { timeZone: "UTC", ...opts }).format(new Date(d * 864e5));
  const longDate = (d) => dateOf(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  function shell(box, ...parts) {
    let live = box.querySelector(".pg-live");
    let root = box.querySelector(".pg");
    if (!live || !root || live.parentNode !== box || root.parentNode !== box) {
      live = el("p", "st-live pg-live");
      live.setAttribute("aria-live", "polite");
      live.setAttribute("role", "status");
      root = el("div", "pg");
      box.replaceChildren(live, root);
    }
    root.replaceChildren(...parts.filter(Boolean));
    return { live, root };
  }

  function bar() {
    const back = button(T("back"), () => host.openPanel("study"), "btn link pg-back");
    back.setAttribute("aria-keyshortcuts", "Escape");
    back.title = `${T("back").replace("‹ ", "")} (Esc)`;
    return el("div", "p-bar pg-bar", back, el("h2", "", pack && lvl ? `${T("title")} · ${host.t(pack.name)} ${lvl.label}` : T("title")));
  }

  function weekSec() {
    const day = today();
    const w = R().week(daysNow(), day, host.locale);
    const top = Math.max(1, ...w.days);
    const bars = el("div", "hm-xbars pg-xbars", ...w.days.map((x, i) => {
      const d = w.start + i;
      const b = el("i", `${x ? "" : "zero"}${d === day ? " today" : ""}${d > day ? " later" : ""}`);
      b.style.height = `${Math.max(6, (x / top) * 100)}%`;
      b.title = `${longDate(d)} · ${fmt(x)} XP`;
      return b;
    }));
    const labels = el("div", "hm-xdays", ...w.days.map((_, i) => el("span", w.start + i === day ? "today" : "", dateOf(w.start + i, { weekday: "short" }))));
    labels.setAttribute("aria-hidden", "true");
    return el("section", "pg-sec pg-week", el("h3", "", T("thisWeek")),
      el("div", "hm-xtotal", el("b", "", ico("bolt"), ` ${fmt(w.total)} XP`), el("span", "", T("lastWeek", { n: fmt(w.last) }))), bars, labels);
  }

  const cellText = (c) => T("heatCell", { date: longDate(c.day), n: fmt(c.n), xp: fmt(c.xp) });

  /** Twelve weeks, a column each, a row per day of the week; the cell with the focus outlined. */
  function heatSec() {
    const day = today();
    const h = R().heat(daysNow(), day, 12, host.locale);
    const todayAt = h.cells.findIndex((c) => c.day === day);
    if (pg.day !== day || pg.at == null || pg.at > todayAt) Object.assign(pg, { at: todayAt, day });
    const grid = el("div", "pg-heat");
    grid.tabIndex = 0;
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", `${T("heatLabel")}. ${cellText(h.cells[pg.at])}`);
    grid.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown");
    h.cells.forEach((c, i) => {
      const cell = el("i", `b${c.bucket}${c.day === day ? " today" : ""}${c.future ? " later" : ""}${i === pg.at ? " at" : ""}`);
      if (!c.future) cell.title = cellText(c);
      cell.addEventListener("click", () => {
        if (c.future) return;
        pg.at = i;
        pg.focusGrid = true;
        paint();
      });
      grid.append(cell);
    });
    grid.addEventListener("focus", () => (pg.focusGrid = true));
    grid.addEventListener("blur", () => (pg.focusGrid = false));
    // The month over the week its first day is in; the first column's own unless one starts soon after.
    const months = el("div", "pg-months");
    months.setAttribute("aria-hidden", "true");
    const firstOf = (w) => [...Array(7).keys()].map((k) => h.start + w * 7 + k).find((d) => new Date(d * 864e5).getUTCDate() === 1);
    for (let w = 0; w < h.weeks; w++) {
      const one = firstOf(w);
      const lead = w === 0 && firstOf(1) == null && firstOf(2) == null ? h.start + 6 : null;
      const at = one ?? lead;
      months.append(el("span", "", at != null ? dateOf(at, { month: "short" }) : ""));
    }
    const wd = el("div", "pg-wd");
    wd.setAttribute("aria-hidden", "true");
    // Every other row, short names (Mon, Wed, Fri / T3, T5, T7): narrow ones repeat (S, T, T, S).
    for (let r = 0; r < 7; r++) wd.append(el("span", "", r % 2 === 1 ? dateOf(h.start + r, { weekday: "short" }) : ""));
    const legend = el("div", "pg-legend", el("span", "", T("less")), ...[0, 1, 2, 3, 4].map((b) => el("i", `b${b}`)), el("span", "", T("more")));
    legend.setAttribute("aria-hidden", "true");
    const empty = h.cells.every((c) => !c.n) ? el("p", "pg-empty", T("heatEmpty")) : null;
    return el("section", "pg-sec pg-heatsec", el("h3", "", T("heat")), el("div", "pg-heatwrap", el("div", "pg-hgrid", el("span"), months, wd, grid)), legend, empty);
  }

  function badgesSec(ctx) {
    const t = study.h?.trophies?.value || {};
    const got = t.badges || {};
    const n = R().BADGES.filter((b) => b.id in got).length;
    const sec = el("section", "pg-sec pg-badges", el("h3", "", T("badges"), el("span", "pg-count", T("badgesN", { n: fmt(n), of: fmt(R().BADGES.length) }))));
    if (study.h?.tfail) {
      sec.append(errNote(T("badgesFailed"), study.h.tfail));
    }
    const grid = el("ul", "pg-bgrid");
    for (const b of R().BADGES) {
      const earned = b.id in got;
      const li = el("li", `pg-badge${earned ? " on" : " locked"}`);
      // The badge's emoji is its art (the li's label names it), hidden from a screen reader.
      const art = el("span", "pg-bc emo sk-deco", el("span", "pg-bg", b.emoji));
      art.setAttribute("aria-hidden", "true");
      li.append(art, el("b", "pg-bn", b.name()));
      if (earned) li.append(el("small", "", dateOf(got[b.id], { day: "numeric", month: "short", year: "numeric" })));
      else {
        const [have, need] = b.progress(ctx);
        const bar = el("div", "bar pg-bbar", el("i"));
        bar.firstChild.style.width = `${(have / need) * 100}%`;
        li.append(bar, el("small", "", `${fmt(have)}/${fmt(need)}`));
      }
      li.title = [b.name(), b.hint(), earned ? T("earnedOn", { date: longDate(got[b.id]) }) : ""].filter(Boolean).join("\n");
      li.setAttribute("aria-label", li.title.replace(/\n/g, ". "));
      grid.append(li);
    }
    sec.append(grid);
    return sec;
  }

  function recordsSec(ctx) {
    const rec = (icon, label, value) => el("div", "pg-rec", ico(icon, "pg-ri", 18), el("b", "", value), el("span", "", label));
    const all = R().total(daysNow());
    return el("section", "pg-sec pg-records", el("h3", "", T("records")), el("div", "pg-recs",
      rec("bolt", T("rXP"), fmt(all.xp)),
      rec("calendar", T("rDays"), fmt(all.days)),
      rec("flame", T("rBest"), T("daysN", { n: fmt(ctx.best) })),
      rec(R().COMBO_ICON, T("rCombo"), ctx.combo >= 3 ? `×${fmt(ctx.combo)}` : "—"),
      rec("flag", T("rSessions"), fmt(ctx.sessions)),
      rec("target", T("rPerfect"), fmt(ctx.perfect)),
      rec("keyboard", T("rTyped"), fmt(ctx.typed)),
      rec("book", T("rKnown"), fmt(ctx.known))));
  }

  /** The level studied: known, learning and new as one bar (no other level is loaded for it). */
  function levelSec() {
    const k = words.filter((w) => known.has(w.id)).length;
    const l = words.filter((w) => !known.has(w.id) && learning.has(w.id)).length;
    const total = words.length;
    const bar = el("div", "pg-lbar", el("i", "k"), el("i", "l"));
    bar.children[0].style.width = `${total ? (k / total) * 100 : 0}%`;
    bar.children[1].style.width = `${total ? (l / total) * 100 : 0}%`;
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", T("levelLine", { k: fmt(k), l: fmt(l), n: fmt(total - k - l) }));
    return el("section", "pg-sec pg-level", el("h3", "", lvl.label, el("span", "pg-count", `${fmt(k)}/${fmt(total)}`)), bar,
      el("div", "pg-lkey", el("span", "k", T("levelLine", { k: fmt(k), l: fmt(l), n: fmt(total - k - l) }))));
  }

  /** The page, from the states as they are. */
  function draw(box) {
    if (!studyReady()) {
      // The pack could not load: main.js's line and Try again, as the study screen has them.
      if (loadError) {
        const p = el("p", "p-empty", T("packFailed"));
        p.setAttribute("role", "alert");
        p.title = loadError;
        shell(box, bar(), p, button(T("tryAgain"), () => ((loadError = ""), vocab.invalidate("pack")), "btn"));
        return;
      }
      const p = el("p", "p-empty", T("loading"));
      p.setAttribute("aria-busy", "true");
      shell(box, bar(), p);
      return;
    }
    // The level has no words yet (its pack downloading, or failed): why, and ‹ Study to go back.
    if (!words.length) {
      const p = el("p", "p-empty", waitingFor(lvl) || T("loading"));
      p.setAttribute("role", "status");
      shell(box, bar(), p);
      return;
    }
    if (openStudy()) {
      const p = el("p", "p-empty", T("loading"));
      p.setAttribute("aria-busy", "true");
      shell(box, bar(), p);
      return;
    }
    if (study.h.failed) {
      shell(box, bar(), errNote(T("openFailed"), study.h.failed), button(T("tryAgain"), () => {
        study.h = null;
        draw($("panel"));
      }));
      return;
    }
    const had = box.contains?.(document.activeElement) ?? false;
    const ctx = window.VocabHome?.ctxNow(study.h.trophies?.value || {}) ?? R().context({ days: daysNow(), srs: srsNow(), day: today() });
    const main = el("div", "pg-main", weekSec(), heatSec(), badgesSec(ctx), recordsSec(ctx), levelSec());
    main.tabIndex = -1;
    const { live } = shell(box, bar(), main);
    const h = R().heat(daysNow(), today(), 12, host.locale);
    if (pg.focusGrid) {
      box.querySelector(".pg-heat")?.focus?.({ preventScroll: true });
      tell(live, cellText(h.cells[pg.at]));
    } else {
      if (!had) main.focus?.({ preventScroll: true });
      tell(live, T("title"));
    }
  }
  const paint = () => host.mode === "panel" && host.route?.name === "progress" && pack && draw($("panel"));

  /** The page's keys: Esc back to study; the arrows in the heatmap (← → a week, ↑ ↓ a day). */
  function key(ev) {
    const k = ev.key || "";
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (k === "Escape" && !ev.isComposing) return host.openPanel("study"), true;
    if (!t?.classList?.contains("pg-heat")) return false;
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[k];
    if (step == null && k !== "Home" && k !== "End") return false;
    const h = R().heat(daysNow(), today(), 12, host.locale);
    const last = h.cells.findIndex((c) => c.day === today());
    const at = k === "Home" ? 0 : k === "End" ? last : (pg.at ?? last) + step;
    if (at >= 0 && at <= last) pg.at = at;
    pg.focusGrid = true;
    paint();
    return true;
  }

  return { STR, draw, key, pg };
})();
