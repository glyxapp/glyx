// Typing practice's screen (host.mode "panel": a page over the dashboard or a window of its own).
//   Practice: the kind of test (language, words or proverbs, its length, the weak letters more
//     often), then the words. The clock starts at the first key; a space hands a word in; when
//     the time is up the test is scored (core.js result) and kept: the record in "results", its
//     day in "days", its letters in "keys", and in "bests" when it is the fastest of its kind.
//     Esc starts another at any time.
//   Progress: the numbers of the kind of test picked, its speed over the last tests, the best of
//     every kind, the letters typed wrong most, the last tests.
// Keys go to an input laid over the words, unseen, holding the word being typed and nothing
// else: an input method (Unikey, Windows' Telex) changes what it holds as it likes, and the
// word is read from it at each change, never put together from key presses.
// Loaded after core.js and before main.js; the only global is TypingScreen.
const TypingScreen = (() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    app: { en: "Typing practice", vi: "Luyện gõ" },
    tabTest: { en: "Practice", vi: "Luyện tập" },
    tabProgress: { en: "Progress", vi: "Tiến độ" },
    oLang: { en: "Language", vi: "Ngôn ngữ" },
    vi: { en: "Vietnamese", vi: "Tiếng Việt" },
    en: { en: "English", vi: "Tiếng Anh" },
    oKind: { en: "Text", vi: "Nội dung" },
    words: { en: "Words", vi: "Từ" },
    lines: { en: "Proverbs", vi: "Tục ngữ" },
    oSecs: { en: "Length", vi: "Độ dài" },
    secs: { en: "{n} s", vi: "{n} giây" },
    weak: { en: "Weak letters", vi: "Chữ hay sai" },
    weakOn: { en: "Weak letters: {keys}", vi: "Chữ hay sai: {keys}" },
    weakTip: { en: "Words with the letters you get wrong most come up more often", vi: "Cho gặp nhiều hơn những từ có chữ bạn hay gõ sai" },
    weakNone: { en: "No letter stands out yet: it takes a few tests to tell", vi: "Chưa có chữ nào nổi bật: cần gõ thêm vài bài mới biết" },
    weakLines: { en: "For words only: proverbs come as they are", vi: "Chỉ dùng cho bài gõ từ: tục ngữ thì giữ nguyên câu" },
    timeLeft: { en: "Seconds left", vi: "Số giây còn lại" },
    live: { en: "{wpm} WPM", vi: "{wpm} WPM" },
    stage: { en: "Type the words shown", vi: "Gõ các từ đang hiện" },
    idle: { en: "Click here or press a key to type", vi: "Bấm vào đây hoặc nhấn một phím để gõ" },
    hStart: { en: "The clock starts at your first key", vi: "Đồng hồ chạy từ phím đầu tiên" },
    hSpace: { en: "a space ends a word", vi: "dấu cách kết thúc một từ" },
    hEsc: { en: "another test", vi: "bài khác" },
    hVi: { en: "Telex or VNI, whichever you use; hoà and hòa both count", vi: "Telex hay VNI đều được; hoà và hòa đều tính là đúng" },
    wpm: { en: "WPM", vi: "WPM" },
    newBest: { en: "New best · it was {prev}", vi: "Kỷ lục mới · trước đó là {prev}" },
    firstOf: { en: "First test of this kind", vi: "Bài đầu tiên của kiểu này" },
    bestIs: { en: "Best of this kind: {best} WPM", vi: "Kỷ lục của kiểu này: {best} WPM" },
    notKept: { en: "No word was right, so this test is not kept", vi: "Không có từ nào đúng nên bài này không được lưu" },
    kAcc: { en: "Accuracy", vi: "Chính xác" },
    kAccSub: { en: "{ok} letters right, {bad} wrong", vi: "{ok} chữ đúng, {bad} sai" },
    kRaw: { en: "Raw speed", vi: "Tốc độ thô" },
    kRawSub: { en: "with the wrong words", vi: "tính cả từ gõ sai" },
    kWords: { en: "Words right", vi: "Từ đúng" },
    kWordsSub: { en: "of {n} typed", vi: "trên {n} từ đã gõ" },
    kTime: { en: "Length", vi: "Độ dài" },
    chartHead: { en: "Second by second", vi: "Theo từng giây" },
    sWpm: { en: "Speed", vi: "Tốc độ" },
    sRaw: { en: "Raw", vi: "Thô" },
    atSec: { en: "Second {n}", vi: "Giây thứ {n}" },
    again: { en: "Another test", vi: "Bài khác" },
    againKey: { en: "Enter or Esc", vi: "Enter hoặc Esc" },
    sayResult: { en: "{wpm} words a minute, {acc} accurate", vi: "{wpm} từ một phút, chính xác {acc}" },
    emptyHead: { en: "No test yet", vi: "Chưa có bài nào" },
    emptyText: { en: "A first test takes a minute. Your speed, your best and the letters to work on show here after it.", vi: "Bài đầu tiên chỉ mất một phút. Sau đó tốc độ, kỷ lục và những chữ cần luyện của bạn sẽ hiện ở đây." },
    emptyGo: { en: "Take the first test", vi: "Gõ bài đầu tiên" },
    pBest: { en: "Best", vi: "Kỷ lục" },
    pAvg: { en: "Last 10 tests", vi: "10 bài gần nhất" },
    pAvgSub: { en: "{acc} accurate", vi: "chính xác {acc}" },
    pStreak: { en: "Days in a row", vi: "Chuỗi ngày" },
    pToday: { en: "{n} today", vi: "hôm nay {n} bài" },
    pTests: { en: "Tests", vi: "Số bài" },
    pTime: { en: "typed for {t}", vi: "đã gõ {t}" },
    mins: { en: "{n} min", vi: "{n} phút" },
    hours: { en: "{h} h {m} min", vi: "{h} giờ {m} phút" },
    none: { en: "–", vi: "–" },
    trend: { en: "Speed over the tests", vi: "Tốc độ qua các bài" },
    trendSub: { en: "the last {n}, oldest first", vi: "{n} bài gần nhất, cũ trước" },
    trendNone: { en: "Two tests of this kind draw a line here.", vi: "Có hai bài của kiểu này thì ở đây sẽ có đường biểu diễn." },
    testNo: { en: "Test {n}", vi: "Bài {n}" },
    bests: { en: "Best of each kind", vi: "Kỷ lục từng kiểu" },
    cKind: { en: "Kind", vi: "Kiểu bài" },
    cWpm: { en: "WPM", vi: "WPM" },
    cRaw: { en: "Raw", vi: "Thô" },
    cAcc: { en: "Accuracy", vi: "Chính xác" },
    cWhen: { en: "When", vi: "Lúc" },
    cEach: { en: "Each computer", vi: "Từng máy" },
    cOn: { en: "Computer", vi: "Máy" },
    weakHead: { en: "Letters to work on", vi: "Chữ cần luyện" },
    weakSub: { en: "how often each was wrong", vi: "tỷ lệ gõ sai của từng chữ" },
    weakGo: { en: "Practise them", vi: "Luyện các chữ này" },
    weakOf: { en: "{key}: wrong {bad} of {n} times", vi: "{key}: sai {bad} trên {n} lần" },
    recent: { en: "Last tests", vi: "Các bài gần đây" },
  });

  const PATHS = {
    keyboard: "M3.5 6.5h17a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M6.5 13.5h.01M17 13.5h.01M9.5 13.5h5",
    target: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 12h.01",
    redo: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  };
  function icon(name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "i");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", PATHS[name] || "");
    svg.append(p);
    return svg;
  }
  const btn = (cls, ...kids) => { const b = el("button", cls, ...kids); b.type = "button"; return b; };
  const num = (v, o) => (host.format?.number ? host.format.number(v, o) : String(v));
  const pct = (v) => `${num(v, { digits: 1 })}%`;
  const when = (at) => (host.format?.date ? host.format.date(at, { time: true }) : new Date(at).toLocaleString(host.locale));
  /** A kind of test, said: "Tiếng Việt · Từ · 60 giây". */
  const modeName = (p) => `${T(p.lang)} · ${T(p.kind)} · ${T("secs", { n: p.secs })}`;
  function span(secs) {
    const m = Math.round(secs / 60);
    return m < 60 ? T("mins", { n: num(m) }) : T("hours", { h: num(Math.floor(m / 60)), m: m % 60 });
  }

  let st = null;            // the states (host.widget's handles)
  // This computer among the user's ({ id, name }): its name goes with each test it keeps.
  let me = { id: null, name: "" };
  host.device?.().then((d) => (me = d || me), () => {});
  let root = null, body = null, tabList = null, tabsCtl = null;
  let tab = "test";
  let run = null;           // the test on the page: ready, running or done
  let raf = 0;
  let charts = [];          // drawn on the page now, destroyed with it
  // The practice page's parts, built once and kept while its tab shows.
  let ui = null;

  const prefs = () => Typing.prefsOf(st.prefs.value, host.locale);
  const today = () => Typing.dayOf(Date.now(), host.timeZone);
  const weakNow = () => Typing.weakKeys(st.keys.value);

  // --- the frame ---------------------------------------------------------------------------------

  function build() {
    root = document.getElementById("root");
    root.className = "";
    if (host.route?.name === "progress") tab = "progress";
    tabList = el("div", "g-tabs");
    tabList.setAttribute("role", "tablist");
    tabList.setAttribute("aria-label", T("app"));
    for (const [id, label] of [["test", T("tabTest")], ["progress", T("tabProgress")]]) {
      const b = btn("g-tab", label);
      b.setAttribute("role", "tab");
      b.id = `tp-tab-${id}`;
      b.dataset.tab = id;
      b.addEventListener("click", () => go(id));
      tabList.append(b);
    }
    tabsCtl = host.ui?.tabs?.(tabList, { onSelect: (b) => go(b.dataset.tab) }) || null;
    body = el("section", "tp-view");
    body.setAttribute("role", "tabpanel");
    const head = el("header", "g-apphead tp-head", el("h1", "", icon("keyboard"), T("app")), el("span", "g-grow"), tabList);
    root.replaceChildren(el("div", "g-page narrow", head, body));
    document.addEventListener("keydown", onKey);
    host.onVisibility?.((seen) => {
      // A test nobody sees cannot be typed: it is dropped, not left to run out.
      if (!seen && run?.state === "running") fresh(false);
    });
    go(tab);
  }

  function go(id) {
    tab = id === "progress" ? "progress" : "test";
    for (const b of tabList.children) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    tabsCtl?.sync?.();
    body.setAttribute("aria-labelledby", `tp-tab-${tab}`);
    for (const c of charts.splice(0)) c.destroy?.();
    stopClock();
    run = null;
    ui = null;
    if (tab === "progress") drawProgress();
    else drawTest();
  }

  // --- practice ----------------------------------------------------------------------------------

  /** One of a few, as the kit's segment: `pick(value)` hears a click. */
  function seg(label, values, name, pick) {
    const box = el("div", "g-seg");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", label);
    for (const v of values) {
      const b = btn("", name(v));
      b.dataset.v = v;
      b.addEventListener("click", () => pick(v));
      box.append(b);
    }
    return box;
  }

  function drawTest() {
    const set = (patch) => {
      st.prefs.set(Object.assign(prefs(), patch)).catch(() => {});
      syncOpts();
      fresh();
    };
    const weak = btn("g-chip", icon("target"), el("span"));
    weak.addEventListener("click", () => set({ weak: !prefs().weak }));
    const time = el("span", "tp-time");
    time.setAttribute("role", "timer");
    time.setAttribute("aria-label", T("timeLeft"));
    const input = el("input", "tp-in");
    input.type = "text";
    input.maxLength = 48;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", T("stage"));
    const inner = el("div", "tp-inner");
    inner.setAttribute("aria-hidden", "true");
    const stage = el("div", "tp-stage idle", inner, input, el("div", "tp-idle", T("idle")));
    input.addEventListener("input", (ev) => typed(ev.isComposing === true));
    input.addEventListener("compositionend", () => typed(false));
    // A test is typed: nothing is pasted or dropped into it.
    for (const type of ["paste", "drop"]) input.addEventListener(type, (ev) => ev.preventDefault());
    input.addEventListener("focus", () => stage.classList.remove("idle"));
    input.addEventListener("blur", () => stage.classList.add("idle"));
    const hint = el("p", "tp-hint");
    ui = {
      lang: seg(T("oLang"), Typing.LANGS, (v) => T(v), (v) => set({ lang: v })),
      kind: seg(T("oKind"), Typing.KINDS, (v) => T(v), (v) => set({ kind: v })),
      secs: seg(T("oSecs"), Typing.SECS, (v) => T("secs", { n: v }), (v) => set({ secs: v })),
      weak, time, live: el("span", "tp-live"), stage, inner, input, hint,
      meter: null, res: el("div", "tp-res"),
    };
    ui.meter = el("div", "tp-meter", time, ui.live);
    ui.res.hidden = true;
    body.replaceChildren(el("div", "tp-opts", ui.lang, ui.kind, ui.secs, weak), ui.meter, stage, ui.res, hint);
    syncOpts();
    fresh();
  }

  /** The options as the state has them now: which is pressed, and what the weak letters are. */
  function syncOpts() {
    if (!ui) return;
    const p = prefs();
    for (const [box, v] of [[ui.lang, p.lang], [ui.kind, p.kind], [ui.secs, p.secs]]) {
      for (const b of box.children) b.setAttribute("aria-pressed", String(b.dataset.v === String(v)));
    }
    const keys = weakNow().map((k) => k.key);
    const usable = keys.length > 0 && p.kind === "words";
    ui.weak.setAttribute("aria-pressed", String(p.weak && usable));
    ui.weak.disabled = !usable && !p.weak;
    ui.weak.lastChild.textContent = p.weak && usable ? T("weakOn", { keys: keys.join(" ") }) : T("weak");
    ui.weak.title = p.kind !== "words" ? T("weakLines") : keys.length ? T("weakTip") : T("weakNone");
    ui.hint.replaceChildren(...[
      el("span", "", T("hStart")),
      el("span", "", el("kbd", "", "Space"), " ", T("hSpace")),
      el("span", "", el("kbd", "", "Esc"), " ", T("hEsc")),
      p.lang === "vi" ? el("span", "", T("hVi")) : null,
    ].filter(Boolean));
  }

  /** Another test of the kind picked, waiting for its first key. */
  function fresh(focus = true) {
    if (!ui) return;
    stopClock();
    for (const c of charts.splice(0)) c.destroy?.();
    const p = prefs();
    const weak = p.weak && p.kind === "words" ? weakNow().map((k) => k.key) : [];
    run = { p, state: "ready", words: [], els: [], done: [], cur: "", start: 0, sec: 0, left: p.secs, samples: [], keys: {}, src: Typing.stream({ lang: p.lang, kind: p.kind, weak }) };
    ui.inner.replaceChildren();
    ui.inner.style.transform = "";
    ui.inner.lang = p.lang;
    more(70);
    ui.input.value = "";
    ui.res.hidden = true;
    ui.res.replaceChildren();
    ui.stage.hidden = false;
    ui.meter.hidden = false;
    ui.hint.hidden = false;
    ui.stage.classList.remove("on");
    ui.time.textContent = num(p.secs);
    ui.live.textContent = "";
    paint(0);
    if (focus) ui.input.focus();
  }

  /** n more words at the end of the test's. */
  function more(n) {
    for (const w of run.src.take(n)) {
      const box = el("span", "w");
      run.words.push(w);
      run.els.push(box);
      ui.inner.append(box);
      paint(run.els.length - 1);
    }
  }

  /** Word i drawn as it stands: handed in, being typed (with the caret), or still to come. */
  function paint(i) {
    const box = run.els[i];
    if (!box) return;
    const handed = i < run.done.length;
    const cur = i === run.done.length && run.state !== "done";
    const text = handed ? run.done[i][0] : cur ? run.cur : "";
    const target = run.words[i];
    const m = Typing.marks(text, target, handed);
    const at = Array.from(Typing.nfc(text)).length;
    const letters = Array.from(Typing.nfc(target)).map((ch, k) => {
      const c = el("i", m.chars[k] === "todo" ? "" : m.chars[k], ch);
      if (cur && k === at) c.classList.add("at");
      return c;
    });
    box.className = `w${cur ? " cur" : ""}${cur && at >= letters.length ? " end" : ""}${handed && (m.extra.length || m.chars.some((c) => c !== "ok")) ? " wrong" : ""}`;
    box.replaceChildren(...letters, ...m.extra.map((ch) => el("i", "extra", ch)));
  }

  /** The word being typed kept on the second line: the lines before it move up out of sight. */
  function scroll() {
    const box = run.els[run.done.length];
    if (!box) return;
    const lh = box.offsetHeight || 1;
    const line = Math.round(box.offsetTop / lh);
    const y = Math.max(0, line - 1) * lh;
    ui.inner.style.transform = y ? `translateY(${-y}px)` : "";
  }

  /**
   * The input changed. It holds the word being typed; a space in it hands in what is before the
   * space. While an input method is composing (`composing`), nothing is handed in: what it holds
   * may still change.
   */
  function typed(composing) {
    if (!run || !ui) return;
    if (run.state === "done") {
      ui.input.value = "";
      return;
    }
    let v = ui.input.value;
    if (!composing && /\s/.test(v)) {
      const pieces = v.split(/\s+/);
      v = pieces.pop();
      for (const piece of pieces) if (piece) hand(piece);
      ui.input.value = v;
    }
    run.cur = v;
    if (run.state === "ready" && v) begin();
    paint(run.done.length);
    scroll();
  }

  /** A word handed in: kept with what was asked for, its letters counted. */
  function hand(text) {
    if (run.state === "ready") begin();
    const i = run.done.length;
    run.done.push([text, run.words[i]]);
    Typing.keyTally(text, run.words[i], run.keys);
    run.cur = "";
    paint(i);
    if (run.words.length - run.done.length < 30) more(40);
  }

  function begin() {
    run.state = "running";
    run.start = performance.now();
    ui.stage.classList.add("on");
    tick();
  }

  function stopClock() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  /** Each frame while a test runs: a sample at each whole second, the seconds left, the end. */
  function tick() {
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!run || run.state !== "running") return;
      const ms = performance.now() - run.start, total = run.p.secs * 1000;
      const sec = Math.min(run.p.secs, Math.floor(ms / 1000));
      while (run.sec < sec) {
        run.sec++;
        const r = Typing.result(run.done, [run.cur, run.words[run.done.length]], run.sec * 1000);
        run.samples.push([r.wpm, r.raw]);
      }
      const left = Math.max(0, Math.ceil((total - ms) / 1000));
      if (left !== run.left) {
        run.left = left;
        ui.time.textContent = num(left);
        const last = run.samples[run.samples.length - 1];
        if (last) ui.live.textContent = T("live", { wpm: num(last[0]) });
      }
      if (ms >= total) finish();
      else tick();
    });
  }

  function finish() {
    run.state = "done";
    const res = Typing.result(run.done, [run.cur, run.words[run.done.length]], run.p.secs * 1000);
    const kept = save(res, run.p, Date.now(), run.keys);
    ui.input.value = "";
    showResult(res, kept);
  }

  /**
   * Keeps a finished test (core.js entry): its record first in "results" (those past 500 go),
   * its day, its letters, and its kind's best when it is one. Returns the entry. A write the
   * host does not keep is said on the card's error line by the host.
   */
  function save(res, p, at, keys = {}) {
    const id = `${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const e = Typing.entry(res, p, at, id, { results: st.results.value, bests: st.bests.value, mine: st.mine?.value, days: st.days.value, timeZone: host.timeZone }, me.name || "");
    if (!e.rec) return e;
    const writes = [
      st.results.ops([{ op: "insert", item: e.rec, at: "start" }, ...(e.drop.length ? [{ op: "remove", ids: e.drop }] : [])]),
      st.days.patch({ [e.dayKey]: e.day }),
    ];
    if (Object.keys(keys).length) writes.push(st.keys.patch(Typing.keysPatch(st.keys.value, keys)));
    if (e.best) writes.push(st.bests.patch({ [Typing.modeKey(p)]: e.best }));
    if (e.mine && st.mine) writes.push(st.mine.patch({ [Typing.modeKey(p)]: e.mine }));
    Promise.all(writes).catch(() => {});
    // A best beaten: a pet on the dashboard may cheer.
    if (e.best && e.prev != null) host.emit?.("celebrate");
    return e;
  }

  function showResult(res, kept) {
    const p = run.p;
    const chip = !kept.rec ? el("span", "g-chip bad", T("notKept"))
      : kept.best && kept.prev != null ? el("span", "g-chip good", T("newBest", { prev: num(kept.prev) }))
      : kept.best ? el("span", "g-chip", T("firstOf"))
      : el("span", "tp-note", T("bestIs", { best: num(kept.prev) }));
    const kpi = (label, value, sub) => el("div", "g-kpi", el("span", "", label), el("b", "", value), el("small", "", sub));
    const parts = [
      el("div", "tp-score", el("b", "g-answer", num(res.wpm)), el("span", "tp-unit", T("wpm")), chip),
      el("div", "g-kpis",
        kpi(T("kAcc"), pct(res.acc), T("kAccSub", { ok: num(res.ok), bad: num(res.bad) })),
        kpi(T("kRaw"), num(res.raw), T("kRawSub")),
        kpi(T("kWords"), num(res.right), T("kWordsSub", { n: num(res.words) })),
        kpi(T("kTime"), T("secs", { n: p.secs }), modeName(p).split(" · ").slice(0, 2).join(" · "))),
    ];
    let chartBox = null;
    if (run.samples.length >= 2 && globalThis.GlyxCharts) {
      chartBox = el("div", "g-chart");
      parts.push(el("div", "tp-sec", el("h2", "", T("chartHead")), chartBox));
    }
    const again = btn("btn primary", icon("redo"), T("again"));
    again.dataset.key = "again";
    again.addEventListener("click", () => fresh());
    parts.push(el("div", "tp-actions", again, el("span", "", T("againKey"))));
    ui.res.replaceChildren(...parts);
    ui.res.hidden = false;
    ui.stage.hidden = true;
    ui.meter.hidden = true;
    ui.hint.hidden = true;
    if (chartBox) {
      charts.push(GlyxCharts.line(chartBox, {
        x: run.samples.map((_, i) => i + 1),
        series: [{ name: T("sWpm"), values: run.samples.map((s) => s[0]) }, { name: T("sRaw"), values: run.samples.map((s) => s[1]), dash: true }],
        format: (v) => num(v, { digits: 0 }),
        xFormat: (s) => String(s),
        tipFormat: (s) => T("atSec", { n: s }),
        label: T("chartHead"),
        height: 170,
      }));
    }
    host.ui?.announce?.(T("sayResult", { wpm: num(res.wpm), acc: pct(res.acc) }));
    // The focus goes to the button, so Enter starts another; the page stays where it is, the
    // speed in sight.
    again.focus({ preventScroll: true });
  }

  /**
   * Esc: another test. A key pressed while no field has the focus goes to the test: the input
   * takes the focus before the key's letter is typed, so the letter lands in it.
   */
  function onKey(ev) {
    if (tab !== "test" || !ui || !run) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      fresh();
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey || run.state === "done") return;
    if (ev.target === ui.input) {
      if (ev.key === "Enter") ev.preventDefault();
      return;
    }
    // A button keeps Space and Enter; a letter typed on it is meant for the test.
    if (ev.key.length === 1 && ev.key !== " " && !ev.target?.closest?.("input, textarea, select")) ui.input.focus();
  }

  // --- progress ----------------------------------------------------------------------------------

  function table(head, rows) {
    const t = el("table", "g-table");
    t.append(el("thead", "", el("tr", "", ...head.map(([text, cls]) => el("th", cls, text)))));
    t.append(el("tbody", "", ...rows.map((r) => el("tr", "", ...r.map((text, i) => el("td", head[i][1], text))))));
    return el("div", "tp-scroll", t);
  }

  function drawProgress() {
    for (const c of charts.splice(0)) c.destroy?.();
    const p = prefs();
    const results = st.results.value || [], bests = st.bests.value || {};
    const s = Typing.stats({ results, bests, days: st.days.value || {} }, p, today(), 50);
    if (!s.tests) {
      const first = btn("btn primary", T("emptyGo"));
      first.dataset.key = "first";
      first.addEventListener("click", () => go("test"));
      body.replaceChildren(el("div", "g-empty", el("div", "g-empty-icon", icon("keyboard")), el("h2", "", T("emptyHead")), el("p", "", T("emptyText")), el("div", "g-empty-actions", first)));
      return;
    }
    const kpi = (label, value, sub) => el("div", "g-kpi", el("span", "", label), el("b", "", value), el("small", "", sub));
    const kpis = el("div", "g-kpis",
      kpi(T("pBest"), s.best ? `${num(s.best.wpm)} WPM` : T("none"), modeName(p)),
      kpi(T("pAvg"), s.avg != null ? `${num(s.avg)} WPM` : T("none"), s.acc != null ? T("pAvgSub", { acc: pct(s.acc) }) : modeName(p)),
      kpi(T("pStreak"), num(s.streak), T("pToday", { n: num(s.today) })),
      kpi(T("pTests"), num(s.tests), T("pTime", { t: span(s.secs) })));

    const trendBox = el("div", "g-chart");
    const trend = el("div", "tp-sec", el("h2", "", T("trend"), el("small", "", `${modeName(p)} · ${T("trendSub", { n: num(s.last.length) })}`)),
      s.last.length >= 2 && globalThis.GlyxCharts ? trendBox : el("p", "tp-note", T("trendNone")));

    const order = (k) => { const [lang, kind, secs] = k.split("-"); return [Typing.LANGS.indexOf(lang), Typing.KINDS.indexOf(kind), Number(secs)]; };
    const kinds = Object.keys(bests).filter((k) => bests[k]?.wpm).sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    // With other computers that keep bests of their own (the state `mine`): each one's, this one first.
    const computers = (st.mine?.devices || []).filter((d) => d.value && Object.keys(d.value).length);
    const each = computers.some((d) => !d.me) ? (k) => computers.filter((d) => d.value[k]?.wpm).map((d) => `${d.name || "?"} ${num(d.value[k].wpm)}`).join(" · ") : null;
    const bestRows = kinds.map((k) => {
      const [lang, kind, secs] = k.split("-");
      return [modeName({ lang, kind, secs: Number(secs) }), num(bests[k].wpm), pct(bests[k].acc), when(bests[k].at), ...(each ? [each(k)] : [])];
    });
    const bestCols = [[T("cKind"), ""], [T("cWpm"), "num"], [T("cAcc"), "num"], [T("cWhen"), "num"], ...(each ? [[T("cEach"), ""]] : [])];
    const bestSec = el("div", "tp-sec", el("h2", "", T("bests")), table(bestCols, bestRows));

    const weak = weakNow();
    const practise = btn("btn", T("weakGo"));
    practise.dataset.key = "weak-go";
    practise.addEventListener("click", () => {
      st.prefs.set(Object.assign(prefs(), { weak: true, kind: "words" })).catch(() => {});
      go("test");
    });
    const weakSec = el("div", "tp-sec", el("h2", "", T("weakHead"), weak.length ? el("small", "", T("weakSub")) : null),
      weak.length
        ? el("div", "tp-keys", ...weak.map((k) => {
          const chip = el("span", "g-chip", el("b", "", k.key), pct(k.rate * 100));
          chip.title = T("weakOf", { key: k.key, bad: num(k.bad), n: num(k.ok + k.bad) });
          return chip;
        }), practise)
        : el("p", "tp-note", T("weakNone")));

    // Tests typed on more than one computer: each says which.
    const recentList = results.slice(0, 12);
    const where = new Set(recentList.map((r) => r.by || "")).size > 1;
    const recentRows = recentList.map((r) => [when(r.at), modeName(r), num(r.wpm), num(r.raw), pct(r.acc), ...(where ? [r.by || ""] : [])]);
    const recentCols = [[T("cWhen"), ""], [T("cKind"), ""], [T("cWpm"), "num"], [T("cRaw"), "num"], [T("cAcc"), "num"], ...(where ? [[T("cOn"), ""]] : [])];
    const recent = el("div", "tp-sec", el("h2", "", T("recent")), table(recentCols, recentRows));

    body.replaceChildren(kpis, trend, el("div", "tp-two", bestSec, weakSec), recent);
    if (s.last.length >= 2 && globalThis.GlyxCharts) {
      charts.push(GlyxCharts.line(trendBox, {
        x: s.last.map((_, i) => i + 1),
        series: [{ name: T("sWpm"), values: s.last }],
        format: (v) => `${num(v, { digits: 0 })} WPM`,
        axisFormat: (v) => num(v, { digits: 0 }),
        xFormat: (n) => String(n),
        tipFormat: (n) => T("testNo", { n }),
        label: T("trend"),
        height: 190,
      }));
    }
  }

  /**
   * From main.js's render, in the screen. A test under way, or its result, stays as it is when
   * a state changes (its own writes among them): only the options follow.
   */
  function render({ state, changed = [] }) {
    st = state;
    if (!root) return build();
    if (changed.length && changed.every((x) => x === "now")) return;
    if (tab === "progress") host.ui?.keepFocus ? host.ui.keepFocus(body, drawProgress) : drawProgress();
    else syncOpts();
  }

  return { render, save };
})();
