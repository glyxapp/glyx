// Typing practice's card: the best speed of the kind of test taken last, the mean of its last
// ten and their accuracy, the days in a row, the last tests as bars, and a button that opens
// the app, where the typing is done. The same page is the app's screen (host.mode "panel",
// screen.js). Loaded last.
(() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    wpm: { en: "WPM", vi: "WPM" },
    vi: { en: "Vietnamese", vi: "Tiếng Việt" },
    en: { en: "English", vi: "Tiếng Anh" },
    words: { en: "words", vi: "từ" },
    lines: { en: "proverbs", vi: "tục ngữ" },
    what: { en: "Best · {lang}, {kind}, {secs} s", vi: "Kỷ lục · {lang}, {kind}, {secs} giây" },
    avg: { en: "last 10", vi: "10 bài" },
    acc: { en: "accuracy", vi: "chính xác" },
    streak: { en: "{n} days in a row", vi: "chuỗi {n} ngày" },
    today: { en: "{n} today", vi: "Hôm nay {n} bài" },
    todayNone: { en: "None today yet", vi: "Hôm nay chưa gõ" },
    go: { en: "Practise", vi: "Luyện gõ" },
    firstHead: { en: "How fast do you type?", vi: "Bạn gõ nhanh cỡ nào?" },
    firstText: { en: "A test takes a minute, in English or Vietnamese.", vi: "Một bài chỉ mất một phút, tiếng Việt hoặc tiếng Anh." },
    bars: { en: "The last {n} tests: {lo} to {hi} WPM", vi: "{n} bài gần nhất: từ {lo} đến {hi} WPM" },
    gNone: { en: "No test yet", vi: "Chưa có bài nào" },
    gSub: { en: "WPM · {n} days in a row", vi: "WPM · chuỗi {n} ngày" },
    gSubPlain: { en: "WPM, your best", vi: "WPM, kỷ lục của bạn" },
    gTip: { en: "Typing practice: best {best} WPM ({lang}, {kind}, {secs} s); {today} tests today; {streak} days in a row", vi: "Luyện gõ: kỷ lục {best} WPM ({lang}, {kind}, {secs} giây); hôm nay {today} bài; chuỗi {streak} ngày" },
  });
  const root = document.getElementById("root");
  const num = (v, o) => (host.format?.number ? host.format.number(v, o) : String(v));

  /** What the card and the glance say, from the states. */
  function numbers(state, now, bars) {
    const results = state.results?.value || [];
    const p = Typing.lastMode(results, Typing.prefsOf(state.prefs?.value, host.locale));
    const s = Typing.stats({ results, bests: state.bests?.value || {}, days: state.days?.value || {} }, p, Typing.dayOf(now.getTime(), host.timeZone), bars);
    return { p, s };
  }

  function draw(state, now) {
    const { p, s } = numbers(state, now, 24);
    const go = el("button", "btn primary", T("go"));
    go.type = "button";
    go.dataset.key = "go";
    go.addEventListener("click", () => host.openApp?.());
    root.className = "card";
    if (!s.tests) {
      root.replaceChildren(el("div", "tc-first", el("b", "", T("firstHead")), el("span", "", T("firstText"))), el("div", "tc-foot", el("span"), go));
      return;
    }
    const stat = (value, label) => el("span", "", el("b", "", value), label);
    const top = el("div", "tc-top",
      el("div", "tc-hero", el("b", "tc-n", s.best ? num(s.best.wpm) : "–"), el("span", "tc-u", T("wpm"))),
      el("div", "tc-stats",
        s.avg != null ? stat(num(s.avg), T("avg")) : null,
        s.acc != null ? stat(`${num(s.acc, { digits: 0 })}%`, T("acc")) : null));
    const what = el("div", "tc-what", T("what", { lang: T(p.lang), kind: T(p.kind), secs: p.secs }));
    const parts = [top, what];
    if (s.last.length >= 2) {
      const hi = Math.max(...s.last), lo = Math.min(...s.last);
      const bars = el("div", "tc-bars", el("div", "", ...s.last.map((v) => {
        const bar = el("i");
        bar.style.height = `${Math.max(8, Math.round((v / (hi || 1)) * 100))}%`;
        bar.title = `${num(v)} ${T("wpm")}`;
        return bar;
      })));
      bars.setAttribute("role", "img");
      bars.setAttribute("aria-label", T("bars", { n: s.last.length, lo: num(lo), hi: num(hi) }));
      parts.push(bars);
    }
    const day = s.today ? T("today", { n: num(s.today) }) : T("todayNone");
    parts.push(el("div", "tc-foot", el("span", "", s.streak > 1 ? `${day} · ${T("streak", { n: num(s.streak) })}` : day), go));
    root.replaceChildren(...parts);
  }

  host.actions.on("start", () => host.openApp?.());
  host.setHeader?.({ refresh: false });

  host.widget({
    state: {
      results: { default: [] },
      bests: { default: {} },
      // This computer's best of each kind: each computer keeps its own, the others read it.
      mine: { default: {} },
      days: { default: {} },
      keys: { default: {} },
      prefs: { default: {} },
    },
    // The day turns: today's count and the run of days are worked out again.
    tick: "hour",
    render(args) {
      if (host.mode === "panel") return TypingScreen.render(args);
      if (host.ui?.keepFocus) host.ui.keepFocus(root, () => draw(args.state, args.now));
      else draw(args.state, args.now);
    },
    glance({ state, now }) {
      const { p, s } = numbers(state, now, 1);
      if (!s.tests || !s.best) return { text: "–", sub: T("gNone"), emoji: "⌨️" };
      return {
        text: String(s.best.wpm),
        sub: s.streak > 1 ? T("gSub", { n: s.streak }) : T("gSubPlain"),
        tooltip: T("gTip", { best: s.best.wpm, lang: T(p.lang), kind: T(p.kind), secs: p.secs, today: s.today, streak: s.streak }),
        emoji: "⌨️",
      };
    },
  });
})();
