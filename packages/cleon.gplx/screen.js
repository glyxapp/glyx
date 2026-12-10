// The Driving theory app's screen (host.mode "panel": a page over the dashboard or a window of
// its own): a side list (the licence, the search, the two parts, the chapters and sets), the part
// beside it.
//   Study: how much of the licence's questions is learnt; its chapters and the sets (critical,
//     wrong last time, marked, not done, all, shuffled), each opened as a session: a question at a
//     time, said right or wrong at once, every answer written to the state "answers"; a search.
//   Mock test: the licence's test as the Cục's software makes one (core.js makeTest), against the
//     clock, a choice changed until it is handed in; then passed or failed, each answer gone
//     through; the last 50 kept (state "exams"). A test under way is the state "exam", so it goes
//     on after the screen was closed, its clock running all the while.
// Loaded after view.js and before main.js; the only global is GplxScreen.
const GplxScreen = (() => {
  "use strict";
  const el = host.el;
  const V = GplxView;
  const T = host.strings({
    app: { en: "Driving theory", vi: "Ôn thi GPLX" },
    sub: { en: "The official 600-question set (Traffic Police Department, 2025)", vi: "Bộ 600 câu của Cục CSGT, 2025" },
    tabStudy: { en: "Study", vi: "Ôn tập" },
    tabTest: { en: "Mock test", vi: "Thi thử" },
    licence: { en: "License", vi: "Hạng" },
    gMoto: { en: "Motorcycles", vi: "Mô tô" },
    gCars: { en: "Cars, trucks and buses", vi: "Ô tô, xe tải, xe khách" },
    licShape: { en: "{n} questions · {min} min · pass with {pass}", vi: "{n} câu · {min} phút · đạt khi đúng {pass}" },
    licNew: { en: "{n} questions", vi: "{n} câu" },
    pickTitle: { en: "Which license are you studying for?", vi: "Bạn đang ôn thi bằng hạng nào?" },
    pickText: { en: "Each license has its own questions and test. Change it any time with the license button, and study for more than one: a question answered counts for every license that has it.", vi: "Mỗi hạng có bộ câu và đề thi riêng. Bạn đổi hạng bất cứ lúc nào bằng nút hạng, và ôn được nhiều hạng: câu đã làm được tính cho mọi hạng có câu đó." },
    learnt: { en: "{right} of {total} learned", vi: "Đã thuộc {right}/{total}" },
    heroText: { en: "The test of license {name}: {n} questions in {min} minutes; {pass} right and no wrong critical question to pass.", vi: "Đề thi hạng {name}: {n} câu trong {min} phút; đúng từ {pass} câu và không sai câu điểm liệt là đạt." },
    ringSub: { en: "learned", vi: "đã thuộc" },
    kRight: { en: "learned", vi: "đã thuộc" },
    kWrong: { en: "wrong last time", vi: "sai lần trước" },
    kNew: { en: "not done", vi: "chưa làm" },
    kCrit: { en: "critical learned", vi: "điểm liệt đã thuộc" },
    goOnSub: { en: "{n} not learned yet", vi: "{n} câu chưa thuộc" },
    testSub: { en: "{n} questions, {min} min", vi: "{n} câu, {min} phút" },
    focus: { en: "Study these first", vi: "Cần ôn trước" },
    focusSub: { en: "what fails a test most", vi: "những câu dễ làm trượt nhất" },
    critBig: { en: "{right} of {total} learned", vi: "Đã thuộc {right}/{total}" },
    critText: { en: "One is in every test, and a wrong answer fails it whatever the score.", vi: "Đề nào cũng có một câu, trả lời sai là trượt dù đủ điểm." },
    studyNow: { en: "Study them", vi: "Ôn ngay" },
    again2: { en: "Go over again", vi: "Ôn lại" },
    wrongBig: { en: "{n} questions", vi: "{n} câu" },
    wrongNone: { en: "None yet", vi: "Chưa có câu nào" },
    wrongText: { en: "Answered wrong last time: answer them again until they are right.", vi: "Lần trước trả lời sai: làm lại tới khi đúng." },
    wrongNoneText: { en: "A question answered wrong comes here, to be answered again.", vi: "Câu trả lời sai sẽ vào đây để làm lại." },
    redo: { en: "Answer again", vi: "Làm lại" },
    chaptersSub: { en: "{n} questions of this license", vi: "{n} câu của hạng này" },
    chapLine: { en: "{right} of {total} learned", vi: "Đã thuộc {right}/{total}" },
    chapWrong: { en: "{n} wrong", vi: "{n} sai" },
    findShort: { en: "Find a question", vi: "Tìm câu hỏi" },
    clear: { en: "Clear search", vi: "Xoá tìm kiếm" },
    foundHead: { en: "“{q}”: {n} questions", vi: "“{q}”: {n} câu" },
    licChange: { en: "Change license", vi: "Đổi hạng" },
    licChangeShort: { en: "Change license", vi: "Đổi hạng" },
    licLocked: { en: "A mock test is under way: hand it in to change license", vi: "Đang thi thử: nộp bài rồi mới đổi hạng được" },
    licPct: { en: "{pct}% · {right} of {total} learned", vi: "{pct}% · đã thuộc {right}/{total}" },
    pickAgain: { en: "Change license", vi: "Đổi hạng" },
    close: { en: "Close", vi: "Đóng" },
    goOn: { en: "Go on studying", vi: "Ôn tiếp" },
    startTest: { en: "Take a mock test", vi: "Thi thử" },
    chapters: { en: "By chapter", vi: "Theo chương" },
    sets: { en: "Other sets", vi: "Bộ câu khác" },
    sCritical: { en: "Critical questions", vi: "Câu điểm liệt" },
    sWrong: { en: "Wrong last time", vi: "Câu sai lần trước" },
    sMarked: { en: "Marked", vi: "Câu đánh dấu" },
    sNew: { en: "Not done yet", vi: "Câu chưa làm" },
    sAll: { en: "All the questions", vi: "Tất cả các câu" },
    sShuffle: { en: "Shuffled", vi: "Trộn ngẫu nhiên" },
    sTodo: { en: "Not learned yet", vi: "Câu chưa thuộc" },
    find: { en: "Find a question: a number or words (marks may be left out)", vi: "Tìm câu hỏi: số câu hoặc từ khoá (gõ không dấu cũng được)" },
    foundNone: { en: "No question of license {name} has these words", vi: "Không có câu nào của hạng {name} chứa các từ này" },
    foundMore: { en: "and {n} more: add a word", vi: "và {n} câu nữa: thêm từ để thu hẹp" },
    found: { en: "Found", vi: "Kết quả tìm" },
    back: { en: "Study", vi: "Ôn tập" },
    pos: { en: "{i} of {n}", vi: "{i}/{n}" },
    qOf: { en: "Question {i} of {n}", vi: "Câu {i}/{n}" },
    qOfNo: { en: "Question {i} of {n} · no. {no}", vi: "Câu {i}/{n} · số {no}" },
    reveal: { en: "Show the answers", vi: "Hiện đáp án" },
    revealTip: { en: "To read through: the right answer shows at once, and nothing is counted", vi: "Để đọc lướt: đáp án đúng hiện ngay và không tính là đã làm" },
    mark: { en: "Mark this question", vi: "Đánh dấu câu này" },
    unmark: { en: "Unmark this question", vi: "Bỏ đánh dấu" },
    markShort: { en: "Mark", vi: "Đánh dấu" },
    markedShort: { en: "Marked", vi: "Đã đánh dấu" },
    timeLeft: { en: "Time left", vi: "Thời gian còn lại" },
    lgDone: { en: "Answered", vi: "Đã trả lời" },
    lgTodo: { en: "Not answered", vi: "Chưa trả lời" },
    lgRight: { en: "Right", vi: "Đúng" },
    lgWrong: { en: "Wrong", vi: "Sai" },
    lgCrit: { en: "Critical question", vi: "Câu điểm liệt" },
    prev: { en: "Previous", vi: "Câu trước" },
    next: { en: "Next", vi: "Câu sau" },
    numbers: { en: "Questions of the set", vi: "Các câu trong bộ" },
    keys: { en: "Keys", vi: "Phím" },
    kAnswer: { en: "answer", vi: "chọn đáp án" },
    kMove: { en: "move", vi: "chuyển câu" },
    kMark: { en: "mark", vi: "đánh dấu" },
    more: { en: "More options", vi: "Tuỳ chọn khác" },
    keysOpt: { en: "Single-key shortcuts", vi: "Phím tắt một phím" },
    keysOptTip: { en: "1–4 to answer, ← → to move, M to mark", vi: "1–4 chọn đáp án, ← → chuyển câu, M đánh dấu" },
    sayMarked: { en: "Marked", vi: "Đã đánh dấu" },
    sayUnmarked: { en: "Unmarked", vi: "Đã bỏ đánh dấu" },
    minLeft: { en: "1 minute left", vi: "Còn 1 phút" },
    nRight: { en: "Question {n}: right", vi: "Câu {n}: đúng" },
    nWrong: { en: "Question {n}: wrong", vi: "Câu {n}: sai" },
    nDone: { en: "Question {n}: answered", vi: "Câu {n}: đã trả lời" },
    nTodo: { en: "Question {n}", vi: "Câu {n}" },
    nCrit: { en: "critical", vi: "điểm liệt" },
    emptySet: { en: "No questions in this set yet", vi: "Bộ này chưa có câu nào" },
    sessDone: { en: "{right} of {done} right in this set so far", vi: "Bộ này: đúng {right}/{done} câu đã làm" },
    testOf: { en: "Mock test, license {name}", vi: "Thi thử hạng {name}" },
    fQs: { en: "questions", vi: "câu hỏi" },
    fMin: { en: "minutes", vi: "phút" },
    fPass: { en: "right to pass", vi: "câu đúng để đạt" },
    fCrit: { en: "critical", vi: "câu điểm liệt" },
    begin: { en: "Start", vi: "Bắt đầu thi" },
    drop: { en: "Quit test", vi: "Bỏ bài thi" },
    dropAsk: { en: "Quit this mock test? It won't be counted.", vi: "Bỏ bài thi thử này? Bài sẽ không được tính." },
    testLead: { en: "As the real test: drawn from the license's {pool} questions, so many from each chapter, with one critical question. A choice can change until it is handed in; when the time is up, it is handed in.", vi: "Như đề thật: chọn ngẫu nhiên trong {pool} câu của hạng, đủ số câu mỗi chương và một câu điểm liệt. Đổi ý được tới lúc nộp; hết giờ bài tự nộp." },
    beginSub: { en: "A new test each time", vi: "Mỗi lần một đề mới" },
    mixHead: { en: "Questions by chapter", vi: "Số câu theo chương" },
    critOne: { en: "One critical question: a wrong answer fails the test", vi: "Một câu điểm liệt: sai là trượt" },
    yours: { en: "How it went", vi: "Kết quả của bạn" },
    yoursSub: { en: "license {name}", vi: "hạng {name}" },
    sTests: { en: "tests", vi: "lần thi" },
    sRate: { en: "pass rate", vi: "tỷ lệ đạt" },
    sAvg: { en: "on average", vi: "điểm trung bình" },
    sBest: { en: "best", vi: "cao nhất" },
    readyYes: { en: "Ready: {p} of the last {n} passed", vi: "Sẵn sàng đi thi: đạt {p}/{n} lần gần nhất" },
    readyAlmost: { en: "Nearly there: {p} of the last {n} passed", vi: "Gần sẵn sàng: đạt {p}/{n} lần gần nhất" },
    readyNo: { en: "More study first: {p} of the last {n} passed", vi: "Cần ôn thêm: đạt {p}/{n} lần gần nhất" },
    chartHint: { en: "The last {n} tests, oldest first; the dashed line is the pass mark, {pass}", vi: "{n} lần gần nhất, cũ trước; vạch đứt là điểm đạt {pass}" },
    histMine: { en: "License {name}", vi: "Hạng {name}" },
    histAllL: { en: "All licenses", vi: "Mọi hạng" },
    histNoneMine: { en: "No mock test of license {name} yet.", vi: "Chưa thi thử hạng {name} lần nào." },
    histTip: { en: "Take one once the critical questions are learned: it shows what to study next.", vi: "Nên thi sau khi đã thuộc câu điểm liệt: kết quả cho biết cần ôn gì tiếp." },
    took: { en: "took {t}", vi: "làm trong {t}" },
    whyCrit: { en: "Critical question wrong", vi: "Sai điểm liệt" },
    whyScore: { en: "Too few right", vi: "Thiếu điểm" },
    whyAuto: { en: "Out of time", vi: "Hết giờ" },
    rRight: { en: "{n} right", vi: "Đúng {n}" },
    rWrong: { en: "{n} wrong", vi: "Sai {n}" },
    rBlank: { en: "{n} not answered", vi: "Bỏ trống {n}" },
    rCritOk: { en: "Critical question right", vi: "Đúng câu điểm liệt" },
    rCritBad: { en: "Critical question wrong", vi: "Sai câu điểm liệt" },
    onlyWrong: { en: "Only the wrong ones ({n})", vi: "Chỉ xem câu sai ({n})" },
    history: { en: "Last mock tests", vi: "Các lần thi thử" },
    histNone: { en: "No mock test yet. The first one shows how far there is to go.", vi: "Chưa thi lần nào. Lần đầu cho biết còn phải ôn bao nhiêu." },
    pass: { en: "Passed", vi: "Đạt" },
    fail: { en: "Failed", vi: "Không đạt" },
    answeredN: { en: "{a} of {n} answered", vi: "Đã làm {a}/{n}" },
    handIn: { en: "Hand in", vi: "Nộp bài" },
    handInAsk: { en: "Hand in the test?", vi: "Nộp bài?" },
    handInLeft: { en: "{n} unanswered questions will count as wrong. Hand in now?", vi: "{n} câu chưa trả lời sẽ bị tính là sai. Nộp bài luôn?" },
    timeUp: { en: "Time is up: the test was handed in", vi: "Hết giờ: bài đã được nộp" },
    vPass: { en: "Passed", vi: "Đạt" },
    vFail: { en: "Failed", vi: "Không đạt" },
    vWhyPass: { en: "{right} of {n} right, {pass} needed; the critical question right.", vi: "Đúng {right}/{n} câu, cần {pass}; câu điểm liệt đúng." },
    vWhyScore: { en: "{right} of {n} right: {pass} are needed.", vi: "Đúng {right}/{n} câu: cần ít nhất {pass}." },
    vWhyCrit: { en: "The critical question (question {q}) was answered wrong: that fails the test, whatever the score.", vi: "Sai câu điểm liệt (câu {q}): sai câu này là trượt, dù được bao nhiêu điểm." },
    vTime: { en: "Time taken {t} of {min}:00", vi: "Thời gian làm {t}/{min}:00" },
    vAuto: { en: "handed in when the time was up", vi: "nộp khi hết giờ" },
    again: { en: "Another test", vi: "Làm đề khác" },
    studyWrong: { en: "Study the wrong ones", vi: "Ôn các câu sai" },
    toList: { en: "All tests", vi: "Danh sách bài thi" },
    reviewOf: { en: "Going through the test of {date}", vi: "Xem lại bài thi {date}" },
    wrongOfTest: { en: "Wrong in the test of {date}", vi: "Câu sai trong bài thi {date}" },
    shareLine: { en: "Driving theory, license {name}: {right} of {total} learned", vi: "Ôn thi GPLX hạng {name}: đã thuộc {right}/{total} câu" },
    shareTest: { en: "Last mock test: {right}/{n}, {v}", vi: "Thi thử gần nhất: {right}/{n}, {v}" },
  });

  let st = null;          // the widget's state handles (answers, marked, exams, exam, prefs)
  let root = null;
  let tab = "study";
  let sess = null;        // a study session: { title, qs, i, picks: { n: k }, key }, key the side list's row
  let query = "";
  let review = null;      // a test handed in, gone through: { rec, i, only }
  let examAt = 0;         // the question shown of the test under way
  let finishing = false;
  let shared = "";

  const prefs = () => Object.assign({ cls: "B", reveal: false }, st?.prefs.value || {});
  const licence = () => Gplx.cls(prefs().cls);
  /** Whether a licence was ever picked: until then the screen asks for one. */
  const chosen = () => !!st?.prefs.value?.cls;
  const answers = () => st?.answers.value || {};
  const marked = () => (st?.marked.value || []).map(Number);
  const running = () => { const e = st?.exam.value; return e && Array.isArray(e.qs) && e.qs.length ? e : null; };
  const secsLeft = (e) => Math.round((e.ends - Date.now()) / 1000);
  const btn = (cls, ...kids) => { const b = el("button", cls, ...kids); b.type = "button"; return b; };
  const when = (at) => host.format?.date ? host.format.date(at, { time: true }) : new Date(at).toLocaleString(host.locale);

  // --- the frame ---------------------------------------------------------------------------------

  // The shared header (sdk .g-apphead: the app's name, the licence studied, the ⋯ menu), then a
  // side list at the left (the search; Study and Mock test; the chapters with a thin bar each; the
  // other sets) and the view beside it. Narrow, the side list is a row (Study and Mock test as
  // tabs, the search) and the study home lists the chapters and sets itself. A test under way has
  // the whole width, the side list gone.
  let frame = null, body = null, nav = null, rail = null, licBtn = null, find = null;
  let picking = false;    // the licences shown to pick another
  let want = null;        // where the focus goes after the next draw (a selector), when the element that had it goes
  let warned = 0;         // the test (its start) already told it has a minute left
  const keysOn = () => prefs().keys !== false;
  function build() {
    root = document.getElementById("root");
    root.className = "";
    // The licence studied, one button: the others only when it is clicked.
    licBtn = btn("lic-pill");
    licBtn.id = "gp-lic";
    licBtn.addEventListener("click", () => { picking = !picking; draw(); });
    // The search, kept out of what draw() builds anew, so typing keeps its caret.
    const input = el("input", "inp");
    input.type = "search";
    input.placeholder = T("findShort");
    input.title = T("find");
    input.setAttribute("aria-label", T("findShort"));
    input.addEventListener("input", () => { query = input.value; sess = null; tab = "study"; picking = false; draw(); });
    input.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && input.value) { input.value = ""; query = ""; draw(); } });
    find = el("label", "find", V.icon("search"), input);
    nav = el("nav", "rail-nav g-nav");
    nav.setAttribute("aria-label", T("app"));
    body = el("section", "view");
    const head = el("header", "g-apphead gp-head",
      el("h1", "", V.icon("car"), T("app")), el("span", "gp-sub", T("sub")), el("span", "g-grow"), licBtn, buildMenu());
    rail = el("aside", "rail", find, nav);
    frame = el("div", "scr g-page", head, rail, el("div", "main", body));
    root.replaceChildren(frame);
    document.addEventListener("keydown", onKey);
    host.onTick("second", tick);
  }

  // The ⋯ menu (sdk .g-menu): the single-key shortcuts on or off (WCAG 2.1.4; kept in "prefs"
  // with the licence, on until turned off), and Change license as the licence's button does.
  let moreBtn = null, menu = null, keysItem = null, licItem = null;
  function buildMenu() {
    moreBtn = btn("g-icon-btn", V.icon("more"));
    moreBtn.id = "gp-more";
    moreBtn.title = T("more");
    moreBtn.setAttribute("aria-label", T("more"));
    moreBtn.setAttribute("aria-haspopup", "menu");
    moreBtn.setAttribute("aria-controls", "gp-menu");
    moreBtn.setAttribute("aria-expanded", "false");
    keysItem = btn("g-mi", V.icon("check"), el("span", "", T("keysOpt")));
    keysItem.setAttribute("role", "menuitemcheckbox");
    keysItem.title = T("keysOptTip");
    keysItem.addEventListener("click", () => {
      const on = !keysOn();
      keysItem.setAttribute("aria-checked", String(on));
      st.prefs.patch({ keys: on }).catch(() => {});
      closeMenu(true);
    });
    licItem = btn("g-mi", V.icon("car"), el("span", "", T("licChange")));
    licItem.setAttribute("role", "menuitem");
    licItem.addEventListener("click", () => { closeMenu(false); picking = true; want = "#gp-lic"; draw(); licBtn.focus(); });
    menu = el("div", "g-menu gp-menu", keysItem, el("hr"), licItem);
    menu.id = "gp-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", T("more"));
    menu.hidden = true;
    const items = () => [...menu.querySelectorAll(".g-mi")].filter((b) => !b.disabled);
    moreBtn.addEventListener("click", () => (menu.hidden ? openMenu() : closeMenu(true)));
    moreBtn.addEventListener("keydown", (ev) => { if (ev.key === "ArrowDown" && menu.hidden) { ev.preventDefault(); openMenu(); } });
    menu.addEventListener("keydown", (ev) => {
      const all = items(), i = all.indexOf(document.activeElement);
      const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[ev.key];
      if (j != null) { ev.preventDefault(); all[(j + all.length) % all.length]?.focus(); }
      else if (ev.key === "Escape") { ev.preventDefault(); closeMenu(true); }
      else if (ev.key === "Tab") closeMenu(false);
    });
    document.addEventListener("pointerdown", (ev) => { if (!menu.hidden && !ev.target.closest?.(".gp-more")) closeMenu(false); });
    return el("span", "gp-more", moreBtn, menu);
  }
  function openMenu() {
    keysItem.setAttribute("aria-checked", String(keysOn()));
    licItem.disabled = !!running() || !chosen();
    menu.hidden = false;
    moreBtn.setAttribute("aria-expanded", "true");
    keysItem.focus();
  }
  function closeMenu(refocus) {
    if (menu.hidden) return;
    menu.hidden = true;
    moreBtn.setAttribute("aria-expanded", "false");
    if (refocus) moreBtn.focus();
  }

  /**
   * Draws the screen again, the focus kept (WCAG 2.4.3): on the element that had it, found again by
   * its id or data-key (host.ui.keepFocus); else where the action said (want), else on the view's
   * title. Only when the focus was in the screen: a key pressed with nothing focused moves nothing.
   */
  function draw() {
    if (!root) build();
    const a = document.activeElement;
    const had = !!a && a !== document.body && root.contains(a);
    if (host.ui?.keepFocus) host.ui.keepFocus(root, paint);
    else paint();
    const to = want;
    want = null;
    if (!had) return;
    const now = document.activeElement;
    const lost = !now || now === document.body || !root.contains(now);
    if (!to && !lost) return;
    const ok = (t) => t && !t.disabled && !t.closest("[hidden]") && t.getClientRects().length > 0;
    [to, '[data-key="title"]'].filter(Boolean).map((q) => root.querySelector(q)).find(ok)?.focus();
  }

  function paint() {
    const e = running();
    if (e) { tab = "test"; picking = false; }
    const asking = !e && (!chosen() || picking);
    const c = e ? Gplx.cls(e.cls) : licence();
    frame.classList.toggle("exam", !!e);
    frame.classList.toggle("first", !e && !chosen());
    licBtn.hidden = !chosen() && !e;
    licBtn.disabled = !!e;
    licBtn.setAttribute("aria-expanded", String(picking));
    licBtn.title = e ? T("licLocked") : T("licChange");
    licBtn.replaceChildren(el("span", "lic-ico", V.icon(c.icon)),
      el("span", "lic-pt", el("b", "", `${T("licence")} ${c.tag}`), el("small", "", host.t(c.short))),
      e ? "" : el("span", "lic-chg", el("span", "", T("licChangeShort")), V.icon("down")));
    if (!menu.hidden) { keysItem.setAttribute("aria-checked", String(keysOn())); licItem.disabled = !!e || !chosen(); }
    rail.hidden = !!e || !chosen();
    if (!rail.hidden) nav.replaceChildren(...railNav());
    if (asking) body.replaceChildren(pickView());
    else if (tab === "test") body.replaceChildren(...(e ? examView(e) : review ? resultView() : testHome()));
    else body.replaceChildren(...(sess ? sessView() : query.trim() ? foundView() : studyHome()));
    share();
  }

  /** A heading the focus goes to when the view under it changes (draw), out of the Tab order. */
  const title = (h) => { h.dataset.key = "title"; h.tabIndex = -1; return h; };

  /** An empty state (sdk .g-empty, small: it sits in the view, beside the side list). */
  function empty(ico, head, text, ...acts) {
    return el("div", "g-empty small",
      el("span", "g-empty-icon", V.icon(ico)), el("h2", "", head), text ? el("p", "", text) : "",
      acts.length ? el("div", "g-empty-actions", ...acts) : "");
  }

  // --- the side list -----------------------------------------------------------------------------

  /** A row shown as the one open: the session's set, while studying. */
  const current = (b, key) => { if (!picking && tab === "study" && sess?.key === key) b.setAttribute("aria-current", "true"); };

  /** Study and Mock test: the side list's first rows, the tabs when narrow. */
  function mainRows() {
    const row = (id, ico, key) => {
      const b = btn(`rrow main-row${tab === id && !picking ? " in" : ""}`, V.icon(ico), el("span", "rr-t", T(key)));
      b.dataset.key = `tab-${id}`;
      if (!picking && tab === id && (id === "test" || !sess)) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => { tab = id; picking = false; if (id === "study") sess = null; draw(); });
      return b;
    };
    return el("div", "rail-main", row("study", "book", "tabStudy"), row("test", "clock", "tabTest"));
  }

  /** The chapters, a row each: the numeral and title, how many learnt, a bar of right and wrong. */
  function chapRows(c, A, where = "rail") {
    const out = [];
    for (const ch of Gplx.chapters()) {
      const qs = Gplx.set(c, `ch${ch.i}`);
      if (!qs.length) continue;
      const t = Gplx.tally(qs, A);
      const key = `ch${ch.i}`;
      const title = `${Gplx.ROMAN[ch.i]}. ${ch.title}`;
      const name = el("span", "rr-t", title);
      name.lang = "vi";
      const b = btn("rrow chap-row", name, el("span", "rr-n", `${t.right}/${t.total}`), stack(t));
      // The rail's rows and the narrow home's are both in the page: each its own key.
      b.dataset.key = `${where}-${key}`;
      b.title = `${title}\n${T("chapLine", t)} · ${Math.round((t.right / t.total) * 100)}%${t.wrong ? ` · ${T("chapWrong", { n: t.wrong })}` : ""}`;
      current(b, key);
      b.addEventListener("click", () => { picking = false; openSet(title, qs, 0, key, "vi"); });
      out.push(b);
    }
    return out;
  }

  /** The other sets, a row each with its count: critical, wrong, marked, not done, all, shuffled. */
  function setRows(c, A, where = "rail") {
    const row = (key, ico, label, qs, n = qs.length) => {
      const b = btn("rrow set-row", V.icon(ico), el("span", "rr-t", label), n == null ? "" : el("span", "rr-n", String(n)));
      b.disabled = !qs.length;
      b.dataset.key = `${where}-${key}`;
      current(b, key);
      b.addEventListener("click", () => { picking = false; openSet(label, key === "shuffle" ? Gplx.pick(c.qs, c.qs.length, Math.random) : qs, 0, key); });
      return b;
    };
    return [
      row("critical", "alert", T("sCritical"), Gplx.set(c, "critical")),
      row("wrong", "x", T("sWrong"), Gplx.set(c, "wrong", A)),
      row("marked", "bookmark", T("sMarked"), Gplx.set(c, "marked", A, marked())),
      row("new", "dot", T("sNew"), Gplx.set(c, "new", A)),
      row("all", "list", T("sAll"), c.qs),
      row("shuffle", "shuffle", T("sShuffle"), c.qs, null),
    ];
  }

  function railNav() {
    const c = licence(), A = answers();
    return [mainRows(),
      el("div", "rail-group", el("h3", "g-eyebrow", T("chapters")), ...chapRows(c, A)),
      el("div", "rail-group", el("h3", "g-eyebrow", T("sets")), ...setRows(c, A))];
  }

  // --- the licences ------------------------------------------------------------------------------

  function choose(id) {
    sess = null;
    review = null;
    picking = false;
    st.prefs.patch({ cls: id }).catch(() => {});
    // The tiles go: the focus to the licence's button, which now names the one picked.
    want = "#gp-lic";
    draw();
  }

  /** A licence's tile: its vehicle, its name, what it is for, its test and how much is learnt. */
  function licTile(c) {
    const t = Gplx.tally(c.qs, answers());
    const pct = t.total ? Math.round((t.right / t.total) * 100) : 0;
    const on = chosen() && c.id === licence().id;
    // No bar until something is done: an empty one beside "250 questions" read as 0 of them.
    const bar = t.done ? el("span", "bar", Object.assign(el("i"), { style: `width:${pct}%` })) : "";
    const b = btn(`lic${on ? " on" : ""}`,
      el("span", "lic-ico", V.icon(c.icon)),
      el("b", "lic-t", c.tag),
      el("small", "lic-what", host.t(c.what)),
      // Its parts kept whole: a narrow tile breaks the line between them, not inside one.
      el("span", "lic-shape", ...T("licShape", { name: c.name, n: c.n, min: c.min, pass: c.pass }).split(" · ").flatMap((x, i) => [i ? " · " : "", el("span", "", x)])),
      el("span", "lic-prog", bar, el("span", "", t.done ? T("licPct", { pct, right: t.right, total: t.total }) : T("licNew", { n: c.qs.length }))));
    b.dataset.key = `lic-${c.id}`;
    b.setAttribute("aria-pressed", String(on));
    b.addEventListener("click", () => choose(c.id));
    return b;
  }

  /** Which licence: asked the first time, and when the licence's button is clicked. */
  function pickView() {
    const groups = Gplx.GROUPS.map(([g, ids]) => el("div", "pick-group",
      el("h3", "g-eyebrow", T(g === "moto" ? "gMoto" : "gCars")),
      el("div", "pick-grid", ...ids.map((id) => licTile(Gplx.cls(id))))));
    const head = el("div", "pick-head", title(el("h2", "", chosen() ? T("pickAgain") : T("pickTitle"))));
    if (chosen()) {
      const close = btn("btn", T("close"));
      close.addEventListener("click", () => { picking = false; want = "#gp-lic"; draw(); });
      head.append(close);
    }
    return el("div", "pick", head, el("p", "", T("pickText")), ...groups);
  }

  // --- study: home -------------------------------------------------------------------------------

  function ring(t, size = "") {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    const C = 2 * Math.PI * 42;
    const arc = (cls, from, len) => {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", "50"); c.setAttribute("cy", "50"); c.setAttribute("r", "42");
      c.setAttribute("class", cls);
      if (len != null) {
        c.setAttribute("stroke-dasharray", `${len * C} ${C}`);
        c.setAttribute("stroke-dashoffset", String(-from * C));
      }
      return c;
    };
    const r = t.total ? t.right / t.total : 0, w = t.total ? t.wrong / t.total : 0;
    svg.append(arc("bg"), arc("wr", r, w), arc("rt", 0, r));
    svg.setAttribute("aria-hidden", "true");
    return el("div", `ring ${size}`, svg, el("div", "ring-in", el("b", "", `${Math.round(r * 100)}%`), size ? "" : el("small", "", T("ringSub"))));
  }

  function stack(t) {
    const s = el("div", "stack");
    if (t.total) s.append(Object.assign(el("i", "rt"), { style: `width:${(t.right / t.total) * 100}%` }), Object.assign(el("i", "wr"), { style: `width:${(t.wrong / t.total) * 100}%` }));
    return s;
  }

  /** The study's header: how far, as a line of figures (learnt, wrong, not done, critical learnt). */
  function figs() {
    const c = licence(), A = answers();
    const all = Gplx.tally(c.qs, A);
    const ct = Gplx.tally(Gplx.set(c, "critical"), A);
    const fig = (cls, v, k) => el("span", `fig ${cls}`, el("b", "", v), T(k));
    return el("div", "figs",
      fig("rt", `${all.right}/${all.total}`, "kRight"),
      fig("wr", all.wrong, "kWrong"),
      fig("", all.total - all.done, "kNew"),
      fig("cr", `${ct.right}/${ct.total}`, "kCrit"));
  }

  function studyHome() {
    const c = licence(), A = answers();
    const all = Gplx.tally(c.qs, A);
    const crit = Gplx.set(c, "critical");
    const ct = Gplx.tally(crit, A);
    const todo = c.qs.filter((n) => !A[n]?.ok);

    // How far, the test to pass, and the way on.
    const go = btn("btn primary big", V.icon("play"), el("span", "", el("b", "", T("goOn")), el("small", "", T("goOnSub", { n: todo.length }))));
    go.dataset.key = "go";
    go.disabled = !todo.length;
    go.addEventListener("click", () => openSet(T("sTodo"), todo));
    const test = btn("btn big", V.icon("clock"), el("span", "", el("b", "", T("startTest")), el("small", "", T("testSub", { n: c.n, min: c.min }))));
    test.dataset.key = "go-test";
    test.addEventListener("click", () => { tab = "test"; draw(); });
    const hero = el("div", "hero",
      ring(all),
      el("div", "hero-text",
        title(el("h2", "hero-t", T("learnt", all))),
        el("p", "", T("heroText", { name: c.name, n: c.n, min: c.min, pass: c.pass }))),
      el("div", "hero-acts", go, test));

    // What to study first: the critical questions, and those answered wrong last time.
    const wrong = Gplx.set(c, "wrong", A);
    const focus = (cls, ico, title, big, text, label, qs, setTitle, key) => {
      const b = btn("btn", label, V.icon("right"));
      b.dataset.key = `focus-${key}`;
      b.disabled = !qs.length;
      b.addEventListener("click", () => openSet(setTitle, qs, 0, key));
      return el("div", `focus ${cls}`, el("span", "focus-ico", V.icon(ico)), el("div", "focus-t", el("small", "", title), el("b", "", big), el("p", "", text)), b);
    };
    const focusRow = el("div", "focus-row",
      focus("crit", "alert", T("sCritical"), T("critBig", ct), T("critText"), ct.right === ct.total ? T("again2") : T("studyNow"), crit, T("sCritical"), "critical"),
      focus("wrong", "x", T("sWrong"), wrong.length ? T("wrongBig", { n: wrong.length }) : T("wrongNone"), wrong.length ? T("wrongText") : T("wrongNoneText"), T("redo"), wrong, T("sWrong"), "wrong"));

    // The chapters and the other sets: the side list's, here when it is a header (narrow).
    const lists = el("div", "only-narrow",
      el("h2", "sec", T("chapters"), el("small", "", T("chaptersSub", { n: c.qs.length }))), el("div", "home-list", ...chapRows(c, A, "home")),
      el("h2", "sec", T("sets")), el("div", "home-list", ...setRows(c, A, "home")));

    return [figs(), hero, el("h2", "sec", T("focus"), el("small", "", T("focusSub"))), focusRow, lists];
  }

  function foundView() {
    const c = licence();
    const hits = Gplx.search(c, query);
    const clear = btn("btn link", T("clear"));
    // The search goes back to empty: the focus to its field, to type another.
    clear.addEventListener("click", () => { query = ""; find.querySelector("input").value = ""; draw(); find.querySelector("input").focus(); });
    const head = el("div", "bar-row", title(el("h2", "", T("foundHead", { q: query.trim(), n: hits.length }))), el("span", "grow"), clear);
    if (!hits.length) return [head, empty("search", T("foundNone", { name: c.name }), T("find"))];
    const box = el("div", "found");
    hits.slice(0, 50).forEach((n, i) => {
      const q = Gplx.question(n);
      const text = el("span", "", q.text);
      text.lang = "vi";
      const b = btn("", el("b", "", `${n}`), text, q.img ? V.icon("image") : "");
      b.dataset.key = `found-${n}`;
      b.addEventListener("click", () => openSet(`${T("found")}: “${query.trim()}”`, hits, i));
      box.append(b);
    });
    if (hits.length > 50) box.append(el("div", "more", T("foundMore", { n: hits.length - 50 })));
    return [head, box];
  }

  // --- study: a session --------------------------------------------------------------------------

  /** A session of questions; `lang` "vi" when its title is a chapter's (they are in Vietnamese). */
  function openSet(title, qs, i = 0, key = "", lang = "") {
    sess = { title, qs, i: Math.max(0, Math.min(i, qs.length - 1)), picks: {}, key, lang };
    tab = "study";
    draw();
    root.scrollIntoView?.({ block: "start" });
  }

  function answer(n, k) {
    if (!sess || sess.picks[n] != null) return;
    sess.picks[n] = k;
    const ok = k === Gplx.question(n).right;
    st.answers.patch({ [n]: Gplx.answered(answers()[n], ok) }).catch(() => {});
    // The choices are disabled once answered: the focus on to Next (or back to the sets at the
    // last one), and what was said of the answer read out.
    want = sess.i < sess.qs.length - 1 ? '[data-key="next"]' : '[data-key="back"]';
    draw();
    host.ui?.announce(V.said(n, k)[0]);
  }

  function move(d) {
    if (!sess) return;
    const i = sess.i + d;
    if (i < 0 || i >= sess.qs.length) return;
    sess.i = i;
    draw();
    sayAt(i, sess.qs.length);
  }

  /** Which question is shown now, for a screen reader: the view changed under the focus. */
  const sayAt = (i, n) => host.ui?.announce(T("qOf", { i: i + 1, n }));

  function toggleMark(n) {
    const on = marked().includes(n);
    st.marked.ops([{ op: on ? "remove" : "add", values: [n] }]).catch(() => {});
    draw();
    host.ui?.announce(T(on ? "sayUnmarked" : "sayMarked"));
  }

  /**
   * The numbers of a set, a button each; classOf(n, i) its look ("rt", "wr", "done", " cr"), said
   * in its name too, since the colour is all that shows it.
   */
  function numbers(qs, cur, classOf, onGo, label = (n) => n) {
    const box = el("div", "nums");
    qs.forEach((n, i) => {
      const cls = classOf(n, i);
      const b = btn(`num ${cls}${i === cur ? " on" : ""}`, String(label(n, i)));
      const has = (k) => cls.split(" ").includes(k);
      const k = has("rt") ? "nRight" : has("wr") ? "nWrong" : has("done") ? "nDone" : "nTodo";
      b.setAttribute("aria-label", `${T(k, { n: label(n, i) })}${has("cr") ? `, ${T("nCrit")}` : ""}`);
      if (i === cur) b.setAttribute("aria-current", "true");
      b.dataset.key = `num-${i}`;
      b.addEventListener("click", () => onGo(i));
      box.append(b);
    });
    // The one shown in sight, once the box is laid out.
    requestAnimationFrame(() => box.querySelector(".on")?.scrollIntoView?.({ block: "nearest" }));
    return box;
  }

  function sessView() {
    const c = licence(), A = answers();
    const backB = btn("btn link back", V.icon("left"), T("back"));
    backB.dataset.key = "back";
    backB.addEventListener("click", () => { sess = null; want = '[data-key="tab-study"]'; draw(); });
    const reveal = prefs().reveal;
    const sw = btn("g-switch");
    sw.id = "gp-reveal";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", String(!!reveal));
    sw.setAttribute("aria-describedby", "gp-reveal-tip");
    sw.addEventListener("click", () => { st.prefs.patch({ reveal: !reveal }).catch(() => {}); });
    const tog = el("label", "tog", sw, el("span", "", T("reveal")), el("span", "g-sr", T("revealTip")));
    tog.lastChild.id = "gp-reveal-tip";
    tog.title = T("revealTip");
    const head = title(el("h2", "", sess.title));
    if (sess.lang) head.lang = sess.lang;
    const bar = el("div", "bar-row", backB, head, el("span", "grow"), tog);
    if (!sess.qs.length) return [figs(), bar, empty("list", T("emptySet"), "")];

    const n = sess.qs[sess.i];
    const on = marked().includes(n);
    const mk = btn(`btn mk${on ? " on" : ""}`, V.icon("bookmark"), T(on ? "markedShort" : "markShort"));
    mk.dataset.key = "mark";
    mk.title = on ? T("unmark") : T("mark");
    mk.setAttribute("aria-pressed", String(on));
    mk.addEventListener("click", () => toggleMark(n));
    const q = GplxView.question(n, { c, mode: "study", pick: sess.picks[n] ?? null, reveal, onPick: (k) => answer(n, k), head: [mk] });
    const prev = btn("btn", V.icon("left"), T("prev"));
    prev.dataset.key = "prev";
    prev.disabled = sess.i === 0;
    prev.addEventListener("click", () => move(-1));
    const next = btn(sess.picks[n] != null ? "btn primary" : "btn", T("next"), V.icon("right"));
    next.dataset.key = "next";
    next.disabled = sess.i >= sess.qs.length - 1;
    next.addEventListener("click", () => move(1));
    const nav = el("div", "nav", prev, el("span", "pos", T("pos", { i: sess.i + 1, n: sess.qs.length })), el("span", "grow"), next);
    const main = el("div", "qbox", q, nav);

    const done = Object.keys(sess.picks).length;
    const right = Object.entries(sess.picks).filter(([m, k]) => Gplx.question(Number(m)).right === k).length;
    // A mark on the critical ones, unless the set is nothing else.
    const dots = !sess.qs.every((m) => Gplx.isCritical(c, m));
    const side = el("div", "side",
      el("h3", "", T("numbers")),
      numbers(sess.qs, sess.i, (m) => {
        const crit = dots && Gplx.isCritical(c, m) ? " cr" : "";
        const a = sess.picks[m] != null ? sess.picks[m] === Gplx.question(m).right : A[m] ? A[m].ok : null;
        return (a == null ? "" : a ? "rt" : "wr") + crit;
      }, (i) => { sess.i = i; draw(); sayAt(i, sess.qs.length); }),
      legend(["rt", "lgRight"], ["wr", "lgWrong"], dots ? ["cr", "lgCrit"] : null),
      el("div", "keys", done ? T("sessDone", { right, done }) : ""),
      keysLine(true));
    return [figs(), bar, el("div", "sess", main, side)];
  }

  /** The keys a session takes, as keys (sdk kbd); nothing while they are turned off (⋯ menu). */
  function keysLine(mark) {
    if (!keysOn()) return "";
    const k = (t) => el("kbd", "", t);
    return el("div", "keys", `${T("keys")}: `, k("1"), "–", k("4"), ` ${T("kAnswer")} · `, k("←"), " ", k("→"), ` ${T("kMove")}`,
      ...(mark ? [" · ", k("M"), ` ${T("kMark")}`] : []));
  }

  /** What the colors of the numbers say: a swatch and a word each. */
  function legend(...items) {
    return el("div", "legend", ...items.filter(Boolean).map(([cls, k]) => el("span", "", el("i", `sw ${cls}`), T(k))));
  }

  // --- mock tests --------------------------------------------------------------------------------

  let histAll = false;    // the history of every licence, not only the one studied

  /** Why a test failed, in a word or two, or "" when it passed. */
  const failWhy = (r) => (r.pass ? "" : !r.criticalOk ? T("whyCrit") : r.auto ? T("whyAuto") : T("whyScore"));

  function testHome() {
    const c = licence();
    const out = [];

    // The test: its vehicle, what it is, four numbers, what it is made of, and the way in.
    const begin = btn("btn primary big", V.icon("play"), el("span", "", el("b", "", T("begin")), el("small", "", T("beginSub"))));
    begin.dataset.key = "begin";
    begin.addEventListener("click", start);
    const kpi = (v, k, cls = "") => el("div", `kpi ${cls}`, el("b", "", v), el("span", "", T(k)));
    const segs = el("div", "mix");
    const keys = el("div", "mix-keys");
    const chs = Gplx.chapters();
    for (const [nums, k] of c.mix) {
      if (!k) continue;
      const label = nums.map((i) => Gplx.ROMAN[i]).join("/");
      const title = nums.map((i) => chs[i - 1].title).join(" / ");
      const seg = el("span", "seg", `${k}`);
      seg.style.flexGrow = String(k);
      seg.title = `${label}. ${title}: ${k}`;
      segs.append(seg);
      const name = el("span", "", ` ${title}`);
      name.lang = "vi";
      const key = el("span", "mix-key", el("b", "", label), name, el("i", "", ` · ${k}`));
      key.title = title;
      keys.append(key);
    }
    const crit = el("span", "seg crit", "1");
    crit.title = T("critOne");
    segs.append(crit);
    keys.append(el("span", "mix-key crit", el("b", "", "!"), ` ${T("fCrit")}`, el("i", "", " · 1")));
    out.push(el("div", "hero test-hero",
      el("span", "test-ico", V.icon(c.icon)),
      el("div", "hero-text",
        title(el("h2", "hero-t", T("testOf", { name: c.name }))),
        el("p", "", T("testLead", { pool: c.qs.length })),
        el("div", "kpis", kpi(c.n, "fQs"), kpi(c.min, "fMin"), kpi(`${c.pass}/${c.n}`, "fPass", "rt"), kpi(1, "fCrit", "cr"))),
      el("div", "hero-acts", begin),
      el("div", "mix-box", el("h3", "g-eyebrow", T("mixHead")), segs, keys)));

    // How the tests of this licence went: four numbers, how ready, and a bar for each.
    const recs = (st.exams.value || []).filter((r) => r && r.qs);
    const mine = recs.filter((r) => r.cls === c.id);
    if (mine.length) {
      const passed = mine.filter((r) => r.pass).length;
      const avg = mine.reduce((s, r) => s + r.right, 0) / mine.length;
      const best = Math.max(...mine.map((r) => r.right));
      const last = mine.slice(0, 5);
      const lp = last.filter((r) => r.pass).length;
      const [rk, rc] = last.length >= 3 && lp === last.length ? ["readyYes", "ok"] : lp * 2 >= last.length && lp ? ["readyAlmost", "mid"] : ["readyNo", "bad"];
      const chart = el("div", "chart");
      // Each bar says its test in its title; to a screen reader the chart is its line of what it
      // shows, the figures beside it saying the rest.
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", T("chartHint", { n: Math.min(20, mine.length), pass: c.pass }));
      const pass = el("span", "pass-line");
      pass.style.bottom = `${(c.pass / c.n) * 100}%`;
      pass.title = T("fPass");
      chart.append(pass);
      for (const r of mine.slice(0, 20).reverse()) {
        const b = el("span", `sbar ${r.pass ? "ok" : "bad"}`, el("i", "", `${r.right}`));
        b.style.height = `${Math.max(4, (r.right / r.total) * 100)}%`;
        b.title = `${when(r.at)} · ${r.right}/${r.total} · ${r.pass ? T("pass") : `${T("fail")}: ${failWhy(r)}`}`;
        chart.append(b);
      }
      out.push(el("h2", "sec", T("yours"), el("small", "", T("yoursSub", { name: c.name }))));
      out.push(el("div", "stats-box",
        el("div", "stats-l",
          el("span", `ready ${rc}`, V.icon(rc === "ok" ? "check" : rc === "mid" ? "clock" : "alert"), T(rk, { p: lp, n: last.length })),
          el("div", "kpis two", kpi(mine.length, "sTests"), kpi(`${Math.round((passed / mine.length) * 100)}%`, "sRate", passed ? "rt" : ""), kpi(`${host.format?.number ? host.format.number(avg, { digits: 1 }) : avg.toFixed(1)}/${c.n}`, "sAvg"), kpi(`${best}/${c.n}`, "sBest"))),
        el("div", "stats-r", chart, el("div", "chart-hint", T("chartHint", { n: Math.min(20, mine.length), pass: c.pass })))));
    }

    // Every test: this licence's, or all of them.
    const shown = histAll ? recs : mine;
    const seg = el("div", "g-seg");
    for (const [all, label] of [[false, T("histMine", { name: c.tag })], [true, T("histAllL")]]) {
      const b = btn("", label);
      b.dataset.key = `hist-${all ? "all" : "mine"}`;
      b.setAttribute("aria-pressed", String(histAll === all));
      b.addEventListener("click", () => { histAll = all; draw(); });
      seg.append(b);
    }
    out.push(el("div", "sec-row", el("h2", "sec", T("history")), el("span", "grow"), recs.length ? seg : ""));
    if (!shown.length) {
      out.push(empty("clock", recs.length ? T("histNoneMine", { name: c.name }) : T("histNone"), T("histTip")));
      return out;
    }
    const list = el("div", "hist");
    for (const r of shown.slice(0, 30)) {
      const k = Gplx.cls(r.cls);
      const why = failWhy(r);
      const row = btn("hrow",
        el("span", `hbadge ${r.pass ? "ok" : "bad"}`, V.icon(r.pass ? "check" : "x")),
        el("span", "hmain",
          el("b", "", el("span", "s", `${r.right}/${r.total}`), ` · ${r.pass ? T("pass") : T("fail")}`),
          el("small", "", `${when(r.at)} · ${T("took", { t: V.clock(r.secs) })}`)),
        why ? el("span", "g-chip bad", why) : el("span", ""),
        histAll ? el("span", "g-chip", `${T("licence")} ${k.tag}`) : el("span", ""),
        V.icon("right"));
      row.dataset.key = `hist-${r.id}`;
      row.addEventListener("click", () => { review = { rec: r, i: 0, only: false }; draw(); });
      list.append(row);
    }
    out.push(list);
    return out;
  }

  function start() {
    const c = licence();
    const now = Date.now();
    examAt = 0;
    review = null;
    finishing = false;
    st.exam.set({ cls: c.id, qs: Gplx.makeTest(c), picks: {}, start: now, ends: now + c.min * 60e3 }).catch(() => {});
    draw();
  }

  function pickInTest(n, k) {
    const e = running();
    if (!e || finishing) return;
    st.exam.patch({ picks: { [n]: k } }).catch(() => {});
    draw();
  }

  async function handIn(auto = false) {
    const e = running();
    if (!e || finishing) return;
    const c = Gplx.cls(e.cls);
    if (!auto) {
      const left = e.qs.filter((n) => e.picks?.[n] == null).length;
      const ok = await host.confirm(left ? T("handInLeft", { n: left }) : T("handInAsk"), { ok: T("handIn") }).catch(() => false);
      if (!ok || !running()) return;
    }
    finishing = true;
    const picks = Object.fromEntries(Object.entries(e.picks || {}).map(([n, k]) => [n, Number(k)]));
    const g = Gplx.grade(c, e.qs, picks);
    const secs = Math.min(c.min * 60, Math.max(0, Math.round((Date.now() - e.start) / 1000)));
    const rec = { id: `t${Date.now().toString(36)}`, at: Date.now(), cls: c.id, qs: e.qs, picks, right: g.right, total: g.total, pass: g.pass, criticalOk: g.criticalOk, secs, auto: !!auto };
    const A = answers(), patch = {};
    for (const n of e.qs) if (picks[n] != null) patch[n] = Gplx.answered(A[n] || patch[n], picks[n] === Gplx.question(n).right);
    const old = (st.exams.value || []).slice(49).map((r) => r && r.id).filter(Boolean);
    review = { rec, i: 0 };
    tab = "test";
    try {
      await Promise.all([
        // The last 50 tests are kept: they are the user's own, which the host never cuts, so the
        // ones past that go in the same write.
        st.exams.ops([{ op: "insert", item: rec, at: "start" }, ...(old.length ? [{ op: "remove", ids: old }] : [])]),
        Object.keys(patch).length ? st.answers.patch(patch) : null,
        st.exam.delete(),
      ]);
    } catch { /* the card's line says what was not kept */ }
    finishing = false;
    if (auto) {
      host.toast?.(T("timeUp")).catch?.(() => {});
      host.ui?.announce(T("timeUp"), { assertive: true });
    }
    draw();
  }

  async function dropTest() {
    const ok = await host.confirm(T("dropAsk"), { ok: T("drop") }).catch(() => false);
    if (ok) await st.exam.delete().catch(() => {});
    if (ok) want = '[data-key="tab-test"]';
    draw();
  }

  function tick() {
    const e = running();
    if (!e) return;
    const left = secsLeft(e);
    const clock = root?.querySelector(".clock b");
    if (clock) {
      clock.textContent = V.clock(left);
      clock.parentElement.classList.toggle("low", left <= 60);
    }
    // The clock turning red is not heard: a minute left is said once (WCAG 1.4.1, 2.2.1).
    if (left <= 60 && left > 0 && warned !== e.start) {
      warned = e.start;
      host.ui?.announce(T("minLeft"), { assertive: true });
    }
    if (left <= 0) handIn(true);
  }

  function examView(e) {
    const c = Gplx.cls(e.cls);
    examAt = Math.max(0, Math.min(examAt, e.qs.length - 1));
    const picks = e.picks || {};
    const done = e.qs.filter((n) => picks[n] != null).length;
    const left = secsLeft(e);
    // The test's header: what it is, the clock large in the middle, Hand in at the right.
    const clock = el("span", `clock${left <= 60 ? " low" : ""}`, el("b", "", V.clock(left)));
    const hand = btn("btn primary", T("handIn"));
    hand.dataset.key = "handin";
    hand.addEventListener("click", () => handIn(false));
    const drop = btn("btn link", T("drop"));
    drop.dataset.key = "drop";
    drop.addEventListener("click", dropTest);
    const bar = el("div", "exam-head",
      el("div", "eh-l", el("span", "test-ico", V.icon(c.icon)),
        el("div", "eh-t", title(el("h2", "", T("testOf", { name: c.name }))), el("small", "", T("licShape", { n: c.n, min: c.min, pass: c.pass })))),
      el("div", "eh-clock", el("small", "", T("timeLeft")), clock),
      el("div", "eh-acts", drop, hand));

    const n = e.qs[examAt];
    const q = GplxView.question(n, { c, mode: "exam", pick: picks[n] != null ? Number(picks[n]) : null, onPick: (k) => pickInTest(n, k), label: T("qOf", { i: examAt + 1, n: e.qs.length }), quiet: true });
    const go = (i) => { examAt = i; draw(); sayAt(i, e.qs.length); };
    const prev = btn("btn", V.icon("left"), T("prev"));
    prev.dataset.key = "prev";
    prev.disabled = examAt === 0;
    prev.addEventListener("click", () => go(examAt - 1));
    const next = btn("btn", T("next"), V.icon("right"));
    next.dataset.key = "next";
    next.disabled = examAt >= e.qs.length - 1;
    next.addEventListener("click", () => go(examAt + 1));
    const main = el("div", "qbox", q, el("div", "nav", prev, el("span", "grow"), next));
    // The numbers, answered filled; which is the critical question is not shown, as in the real test.
    const nums = numbers(e.qs, examAt, (m) => (picks[m] != null ? "done" : ""), go, (m, i) => i + 1);
    const side = el("div", "side", el("h3", "", T("answeredN", { a: done, n: e.qs.length })), nums,
      legend(["done", "lgDone"], ["", "lgTodo"]), keysLine(false));
    const prog = el("div", "prog", Object.assign(el("i"), { style: `width:${(done / e.qs.length) * 100}%` }));
    return [bar, prog, el("div", "sess", main, side)];
  }

  function resultView() {
    const r = review.rec, c = Gplx.cls(r.cls);
    const crit = r.qs.find((n) => c.critical.has(n));
    const why = r.pass ? T("vWhyPass", { right: r.right, n: r.total, pass: c.pass }) : !r.criticalOk ? T("vWhyCrit", { q: crit }) : T("vWhyScore", { right: r.right, n: r.total, pass: c.pass });
    const time = `${T("vTime", { t: V.clock(r.secs), min: c.min })}${r.auto ? ` · ${T("vAuto")}` : ""}`;
    const isRight = (n) => r.picks[n] === Gplx.question(n).right;
    const blank = r.qs.filter((n) => r.picks[n] == null).length;
    const wrong = r.qs.filter((n) => !isRight(n));
    const counts = el("div", "counts",
      el("span", "g-chip ok", T("rRight", { n: r.right })),
      el("span", "g-chip bad", T("rWrong", { n: wrong.length - blank })),
      blank ? el("span", "g-chip", T("rBlank", { n: blank })) : "",
      el("span", `g-chip ${r.criticalOk ? "ok" : "bad"}`, r.criticalOk ? T("rCritOk") : T("rCritBad")));
    const verdict = el("div", `verdict ${r.pass ? "pass" : "fail"}`,
      el("div", "badge", V.icon(r.pass ? "check" : "x")),
      el("div", "", title(el("h2", "", r.pass ? T("vPass") : T("vFail"))), el("p", "", why), counts, el("p", "", `${T("testOf", { name: c.name })} · ${when(r.at)} · ${time}`)),
      el("div", "score", String(r.right), el("small", "", `/${r.total}`)));
    const again = btn("btn primary", V.icon("redo"), T("again"));
    again.dataset.key = "again";
    again.addEventListener("click", () => { review = null; if (prefs().cls !== r.cls) st.prefs.patch({ cls: r.cls }).catch(() => {}); start(); });
    const sw = btn("btn", V.icon("book"), T("studyWrong"));
    sw.dataset.key = "study-wrong";
    sw.disabled = !wrong.length;
    sw.addEventListener("click", () => { review = null; openSet(T("wrongOfTest", { date: when(r.at) }), wrong); });
    const list = btn("btn link", V.icon("left"), T("toList"));
    list.dataset.key = "to-list";
    list.addEventListener("click", () => { review = null; want = '[data-key="tab-test"]'; draw(); });
    const acts = el("div", "acts", list, el("span", "grow"), sw, again);

    // Going through it: every question, or only the wrong ones.
    const only = !!review.only && wrong.length > 0;
    const idx = r.qs.map((_, i) => i).filter((i) => !only || !isRight(r.qs[i]));
    if (!idx.includes(review.i)) review.i = idx[0];
    const at = idx.indexOf(review.i);
    const n = r.qs[review.i];
    const q = GplxView.question(n, { c, mode: "review", pick: r.picks[n] ?? null, label: T("qOfNo", { i: review.i + 1, n: r.qs.length, no: n }) });
    const go = (j) => { review.i = idx[j]; draw(); sayAt(j, idx.length); };
    const prev = btn("btn", V.icon("left"), T("prev"));
    prev.dataset.key = "prev";
    prev.disabled = at <= 0;
    prev.addEventListener("click", () => go(at - 1));
    const next = btn("btn", T("next"), V.icon("right"));
    next.dataset.key = "next";
    next.disabled = at >= idx.length - 1;
    next.addEventListener("click", () => go(at + 1));
    const main = el("div", "qbox", q, el("div", "nav", prev, el("span", "pos", T("pos", { i: at + 1, n: idx.length })), el("span", "grow"), next));
    const swOnly = btn("g-switch");
    swOnly.id = "gp-only";
    swOnly.setAttribute("role", "switch");
    swOnly.setAttribute("aria-checked", String(only));
    swOnly.disabled = !wrong.length;
    swOnly.addEventListener("click", () => { review.only = !only; draw(); });
    const side = el("div", "side", el("h3", "", T("reviewOf", { date: when(r.at) })),
      el("label", "tog", swOnly, el("span", "", T("onlyWrong", { n: wrong.length }))),
      numbers(idx.map((i) => r.qs[i]), at, (m) => (isRight(m) ? "rt" : "wr") + (c.critical.has(m) ? " cr" : ""), go),
      legend(["rt", "lgRight"], ["wr", "lgWrong"], ["cr", "lgCrit"]),
      keysLine(false));
    return [verdict, acts, el("div", "sess", main, side)];
  }

  // --- keys --------------------------------------------------------------------------------------

  // Single keys (WCAG 2.1.4): on until turned off in the ⋯ menu, and never while typing in a field
  // or moving in a menu or the like, whose keys are its own.
  function onKey(ev) {
    if (host.mode !== "panel" || ev.ctrlKey || ev.altKey || ev.metaKey || ev.defaultPrevented) return;
    if (!keysOn() || !menu.hidden) return;
    if (ev.target.closest?.('input, select, textarea, [contenteditable], [role="menu"], [role="tablist"], [role="dialog"], .g-seg')) return;
    const e = running();
    const k = /^[1-4]$/.test(ev.key) ? Number(ev.key) : 0;
    const dir = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    if (e) {
      const n = e.qs[examAt];
      if (k && k <= Gplx.question(n).choices.length) pickInTest(n, k);
      else if (dir && examAt + dir >= 0 && examAt + dir < e.qs.length) { examAt += dir; draw(); sayAt(examAt, e.qs.length); }
      else return;
    } else if (tab === "test" && review) {
      if (!dir) return;
      const b = [...(root.querySelectorAll(".qbox .nav .btn") || [])][dir < 0 ? 0 : 1];
      if (!b || b.disabled) return;
      b.click();
    } else if (tab === "study" && sess && sess.qs.length) {
      const n = sess.qs[sess.i];
      if (k && k <= Gplx.question(n).choices.length && !prefs().reveal) answer(n, k);
      else if (dir) move(dir);
      else if (ev.key === "Enter" && sess.picks[n] != null && !ev.target.closest?.("button")) move(1);
      else if (ev.key === "m" || ev.key === "M") toggleMark(n);
      else return;
    } else return;
    ev.preventDefault();
  }

  // What an assistant may read (manifest "share").
  function share() {
    const c = licence(), t = Gplx.tally(c.qs, answers());
    const last = (st.exams.value || [])[0];
    const lines = [T("shareLine", { name: c.name, right: t.right, total: t.total })];
    if (last?.qs) lines.push(T("shareTest", { right: last.right, n: last.total, v: last.pass ? T("pass") : T("fail") }));
    const key = lines.join("\n");
    if (key !== shared) { shared = key; host.share?.(lines); }
  }

  /** From main.js's render, in the screen: the states, then the tab drawn again. */
  function render({ state, changed = [] }) {
    st = state;
    // A question answered here comes back as a change of "answers": drawn already, unless the
    // change came from elsewhere (the card); the clock's ticks are tick()'s.
    if (root && changed.length && changed.every((x) => x === "now")) return;
    draw();
  }

  return { render, handIn };
})();
