// The Lịch âm (Lunar calendar) mini app's screen (docs/lunar.md §5): the same page as the card,
// drawn when host.mode is "panel" (the app's screen as a page or a window, or an old panel
// overlay). A large month with solar and lunar dates, the holidays and your own dates, the chosen
// day's names, good hours and what comes next, the dates coming up from today, and two dialogs:
// Add date (the header's one primary button) and a converter between solar and lunar dates.
//
// Loaded after lunar.js and before main.js: it runs nothing at load, and reads main.js's helpers
// (cfg, T, el, key, datesIn, lunarDate, zoned, lunarOf, lunarText, fmt, …) when it draws. Both are
// classic scripts in one global scope, so everything here stays inside this function and the only
// global is LunarScreen (not Screen, which would shadow window.Screen).
const LunarScreen = (() => {
  "use strict";
  // lunar.js is good for 1800–2199 (docs/lunar.md §1).
  const MIN = new Date(1800, 0, 1);
  const MAX = new Date(2199, 11, 31);
  const pad = (n) => String(n).padStart(2, "0");
  const clamp = (d) => (d < MIN ? new Date(+MIN) : d > MAX ? new Date(+MAX) : d);
  /** Days in month m0 (0-based, may run over) of year y. */
  const daysIn = (y, m0) => new Date(y, m0 + 1, 0).getDate();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const fold = (s) => String(s ?? "").trim().toLocaleLowerCase();

  // The holidays the screen always shows. A page cannot read its manifest, so this is a copy of
  // the "Holidays (VN)" preset's dates (manifest.presets[0]); test/sdk/glyx.calendar.test.mjs keeps
  // the two equal.
  const HOLIDAYS = Object.freeze([
    { date: "01-01", label: "Tết Dương lịch" },
    { date: "L 12-23", label: "Ông Công ông Táo" },
    { date: "L 01-01", label: "Tết Nguyên Đán" },
    { date: "L 01-15", label: "Rằm tháng Giêng" },
    { date: "L 03-10", label: "Giỗ Tổ Hùng Vương" },
    { date: "04-30", label: "Giải phóng miền Nam" },
    { date: "05-01", label: "Quốc tế Lao động" },
    { date: "09-02", label: "Quốc khánh" },
    { date: "L 07-15", label: "Vu Lan" },
    { date: "L 08-15", label: "Tết Trung thu" },
  ].map(Object.freeze));

  // The screen's own words; the card's (main.js STR) are reused through tr() too.
  const S = {
    app: { en: "Lunar calendar", vi: "Lịch âm" },
    more: { en: "More", vi: "Tuỳ chọn khác" },
    prev: { en: "Previous month (PageUp)", vi: "Tháng trước (PageUp)" },
    next: { en: "Next month (PageDown)", vi: "Tháng sau (PageDown)" },
    pick: { en: "Go to month", vi: "Đến tháng" },
    prevYear: { en: "Previous year", vi: "Năm trước" },
    nextYear: { en: "Next year", vi: "Năm sau" },
    // "Jan" or "Tháng 1" on Go to month's buttons.
    monthBtn: { en: "{m}", vi: "Tháng {m}" },
    todayKey: { en: "Today (T)", vi: "Hôm nay (T)" },
    todayPlain: { en: "Today (Home)", vi: "Hôm nay (Home)" },
    span1: { en: "Lunar month {a}", vi: "Tháng {a} âm lịch" },
    span2: { en: "Lunar months {a} – {b}", vi: "Tháng {a} – {b} âm lịch" },
    yearK: { en: "Year", vi: "Năm" },
    len29: { en: "short month (29 days)", vi: "tháng thiếu (29 ngày)" },
    len30: { en: "full month (30 days)", vi: "tháng đủ (30 ngày)" },
    yearDayLong: { en: "Day {n} · {left} days left in the year", vi: "Ngày {n} · còn {left} ngày trong năm" },
    begins: { en: "begins today", vi: "bắt đầu hôm nay" },
    onDay: { en: "On this day", vi: "Trong ngày" },
    holiday: { en: "Holiday", vi: "Ngày lễ" },
    yours: { en: "Your dates", vi: "Ngày của bạn" },
    term: { en: "Solar term", vi: "Tiết khí" },
    none: { en: "No holidays or dates of yours", vi: "Không có ngày lễ hay ngày riêng nào" },
    comingUp: { en: "Next in the lunar calendar", vi: "Sắp tới trong lịch âm" },
    upcoming: { en: "Holidays and your dates ahead", vi: "Ngày lễ và ngày của bạn sắp tới" },
    after: { en: "{n} days later", vi: "{n} ngày sau" },
    after1: { en: "the next day", vi: "hôm sau" },
    moon: { en: "Moon", vi: "Trăng" },
    // By the lunar day: a month begins on the day of the new moon, the full moon falls on the 14th–16th.
    moonNote: { en: "By the lunar day", vi: "Theo ngày âm lịch" },
    ph0: { en: "New moon", vi: "Trăng mới (sóc)" },
    ph1: { en: "Waxing crescent", vi: "Trăng lưỡi liềm đầu tháng" },
    ph2: { en: "First quarter", vi: "Trăng thượng huyền" },
    ph3: { en: "Waxing gibbous", vi: "Trăng gần tròn" },
    ph4: { en: "Full moon", vi: "Trăng tròn (vọng)" },
    ph5: { en: "Waning gibbous", vi: "Trăng khuyết dần" },
    ph6: { en: "Last quarter", vi: "Trăng hạ huyền" },
    ph7: { en: "Waning crescent", vi: "Trăng lưỡi liềm cuối tháng" },
    leapTip: { en: "Leap month", vi: "Tháng nhuận" },
    addDate: { en: "Add date", vi: "Thêm ngày" },
    addKey: { en: "Add the chosen day to your dates", vi: "Thêm ngày đang chọn vào ngày của bạn" },
    convOpen: { en: "Convert date", vi: "Đổi âm – dương" },
    convKey: { en: "Convert between solar and lunar dates", vi: "Đổi ngày dương lịch và âm lịch" },
    close: { en: "Close (Esc)", vi: "Đóng (Esc)" },
    cancel: { en: "Cancel", vi: "Huỷ" },
    dateK: { en: "Date", vi: "Ngày" },
    namePh: { en: "Name, e.g. Giỗ ông", vi: "Tên, ví dụ Giỗ ông" },
    name: { en: "Name", vi: "Tên" },
    repeat: { en: "Repeats", vi: "Lặp lại" },
    kLunar: { en: "Every year, lunar {d}", vi: "Hằng năm, âm lịch {d}" },
    kSolar: { en: "Every year, {d}", vi: "Hằng năm, ngày {d}" },
    kOnce: { en: "Only on {d}", vi: "Chỉ ngày {d}" },
    add: { en: "Add", vi: "Thêm" },
    leapNote: { en: "Leap month: saved as month {m}, as death anniversaries (giỗ) are kept", vi: "Tháng nhuận: lưu theo tháng {m} thường, như cách tính ngày giỗ" },
    added: { en: "Added {label}", vi: "Đã thêm {label}" },
    // Your dates are deleted (an Undo follows), not removed from a view: Delete, as the shell says it.
    remove: { en: "Delete {label}", vi: "Xoá {label}" },
    removed: { en: "Deleted {label}", vi: "Đã xoá {label}" },
    undo: { en: "Undo", vi: "Hoàn tác" },
    saveFailed: { en: "Could not save the date. Try again.", vi: "Không lưu được ngày. Hãy thử lại." },
    rmFailed: { en: "Could not delete {label}. Try again.", vi: "Không xoá được {label}. Hãy thử lại." },
    undoFailed: { en: "Could not put {label} back. Add it again with Add date.", vi: "Không khôi phục được {label}. Hãy thêm lại bằng Thêm ngày." },
    convTitle: { en: "Convert a date", vi: "Đổi ngày âm – dương" },
    solar: { en: "Solar date", vi: "Dương lịch" },
    lunarSide: { en: "Lunar date", vi: "Âm lịch" },
    leapBox: { en: "Leap month", vi: "Tháng nhuận" },
    noLeap: { en: "Lunar year {y} has no leap month", vi: "Năm âm {y} không có tháng nhuận" },
    leapIs: { en: "Leap month this year: {m}", vi: "Năm này nhuận tháng {m}" },
    show: { en: "Convert", vi: "Đổi" },
    errRange: { en: "Pick a lunar date from 1800 to 2199: day 1–30, month 1–12", vi: "Chọn ngày âm lịch trong 1800–2199: ngày 1–30, tháng 1–12" },
    errNoleap: { en: "Lunar year {y} has no leap month {m}", vi: "Năm âm {y} không có tháng {m} nhuận" },
    errShort: { en: "Month {m} of lunar year {y} has only 29 days", vi: "Tháng {m} năm âm {y} chỉ có 29 ngày" },
    falls: { en: "Next years:", vi: "Các năm tới:" },
    failed: { en: "Could not show this month.", vi: "Không hiển thị được tháng này." },
    retry: { en: "Try again", vi: "Thử lại" },
    // Keyboard shortcuts (⋯ or F1), and the switch for the keys that work without Ctrl (WCAG 2.1.4).
    keysTitle: { en: "Keyboard shortcuts", vi: "Phím tắt" },
    keysOne: { en: "Single-key shortcuts", vi: "Phím tắt một phím" },
    keysOneHint: { en: "T for today, [ and ] for a month. Turn them off if they get in the way of a screen reader or voice control.", vi: "T về hôm nay, [ và ] sang tháng. Tắt đi nếu chúng vướng trình đọc màn hình hay điều khiển bằng giọng nói." },
    kDay: { en: "Previous or next day", vi: "Ngày trước hoặc sau" },
    kWeek: { en: "Previous or next week", vi: "Tuần trước hoặc sau" },
    kMonth: { en: "Previous or next month", vi: "Tháng trước hoặc sau" },
    kYear: { en: "Previous or next year", vi: "Năm trước hoặc sau" },
    kToday: { en: "Today", vi: "Hôm nay" },
    kEsc: { en: "Close a dialog, or the screen on the dashboard", vi: "Đóng hộp thoại, hoặc đóng màn hình trên dashboard" },
    kHelp: { en: "This list", vi: "Danh sách này" },
    kOff: { en: "off", vi: "đang tắt" },
  };
  const tr = (k, vars) => host.strings(S[k] ? S : STR)(k, vars);

  // ---- Pure parts (the test calls them) ----------------------------------------------------

  /** The lunar date of a solar day and its names (can chi, solar term, good hours). */
  function toLunar(d) {
    const l = lunarOf(d);
    return { l, names: Lunar.describe(l) };
  }

  const leaps = new Map();
  /** The leap month of lunar year Y (1–12), or 0 when it has 12 months. */
  function leapMonthOf(Y) {
    if (!leaps.has(Y)) {
      let at = 0;
      for (let m = 1; m <= 12 && !at; m++) if (Lunar.toSolar(1, m, Y, true)) at = m;
      leaps.set(Y, at);
    }
    return leaps.get(Y);
  }

  /** 30 for a full lunar month, 29 for a short one (thiếu): whether its 30th is still that month. */
  function monthLength(m, Y, leap = false) {
    const s = Lunar.toSolar(30, m, Y, leap);
    if (!s) return 0;
    return Lunar.fromSolar(s.day, s.month, s.year).day === 30 ? 30 : 29;
  }

  /**
   * The solar day of a lunar date, or why there is none. Unlike lunarDate (main.js), which moves
   * an anniversary on the 30th to the 29th of a short month, the converter says the day does not
   * exist: toSolar would give the next month's 1st.
   */
  function fromLunar(d, m, y, leap = false) {
    const ok = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    // Lunar 1799 is let in for its last months, which fall in January 1800; the solar range decides.
    if (!ok(d, 1, 30) || !ok(m, 1, 12) || !ok(y, 1799, 2199)) return { error: "range" };
    const s = Lunar.toSolar(d, m, y, !!leap);
    if (!s) return { error: "noleap" };
    const back = Lunar.fromSolar(s.day, s.month, s.year);
    if (back.day !== d || back.month !== m || back.year !== y || back.leap !== !!leap) return { error: "short" };
    const date = new Date(s.year, s.month - 1, s.day);
    return date < MIN || date > MAX ? { error: "range" } : { date };
  }

  /** When lunar day d of month m falls in the n lunar years from fromYear (a giỗ's next dates). */
  function nextYears(d, m, fromYear, n = 3) {
    const out = [];
    for (let y = fromYear; out.length < n && y <= 2199; y++) {
      const s = lunarDate(d, m, y);
      if (s && s <= MAX) out.push(s);
    }
    return out;
  }

  // The last months drawn: going back and forth costs nothing. Each holds 43 describe() calls
  // (about 4 ms), and depends on nothing but the month and the first weekday.
  const cellCache = new Map();
  /**
   * The 6 weeks shown for month m (1–12) of year y, weeks starting on `first` (0 Sunday, 1
   * Monday): each day with its lunar date, names, whether a solar term begins on it, whether it is
   * outside the month or a weekend day.
   */
  function monthCells(y, m, first) {
    const id = `${y}-${m}-${first}`;
    const hit = cellCache.get(id);
    if (hit) {
      cellCache.delete(id);
      cellCache.set(id, hit);
      return hit;
    }
    const one = new Date(y, m - 1, 1);
    const start = new Date(y, m - 1, 1 - ((one.getDay() - first + 7) % 7));
    // A term begins on the day whose term (at the end of the day) differs from the day before's.
    let prev = Lunar.describe(lunarOf(new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1))).term;
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const l = lunarOf(date);
      const names = Lunar.describe(l);
      cells.push({ date, k: key(date), l, names, termStart: names.term !== prev, out: date.getMonth() !== m - 1, we: date.getDay() === 0 || date.getDay() === 6 });
      prev = names.term;
    }
    const v = { y, m, first, start, cells };
    cellCache.set(id, v);
    if (cellCache.size > 6) cellCache.delete(cellCache.keys().next().value);
    return v;
  }

  /**
   * The holidays and your dates on each day of [from, to). Yours keep their place in cfg.events,
   * so one can be removed; one named as a holiday on the same day (the preset applied) is that
   * holiday, shown once.
   */
  function dayMarks(from, to) {
    const out = new Map();
    const at = (d) => {
      const k = key(d);
      if (!out.has(k)) out.set(k, { hol: [], mine: [] });
      return out.get(k);
    };
    for (const h of HOLIDAYS) for (const d of datesIn(h, from, to)) at(d).hol.push(h.label);
    (cfg.events || []).forEach((e, i) => {
      if (!e) return;
      const label = String(e.label || e.date || "").trim();
      for (const d of datesIn(e, from, to)) {
        const v = at(d);
        if (!v.hol.some((h) => fold(h) === fold(label))) v.mine.push({ label, i });
      }
    });
    for (const [k, v] of out) if (!v.hol.length && !v.mine.length) out.delete(k);
    return out;
  }

  /**
   * Day d as an event's date (main.js's grammar): "MM-DD" every year, "L MM-DD" every lunar year,
   * "YYYY-MM-DD" once. A day of a leap month is saved in the regular month, as Vietnamese custom
   * keeps a giỗ there (and lunarDate has no leap months): leapNote says so.
   */
  function eventText(d, kind) {
    if (kind === "once") return { text: key(d), leapNote: false };
    if (kind === "solar") return { text: `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, leapNote: false };
    const l = lunarOf(d);
    return { text: `L ${pad(l.month)}-${pad(l.day)}`, leapNote: !!l.leap };
  }

  /** Where a key moves the chosen day: a day, a week, a month (a year with Shift), in range. */
  function step(d, name, shift = false) {
    const days = (n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    // The same day number, or the month's last when it is shorter (31 Jan → 28 Feb).
    const months = (n) => new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), daysIn(d.getFullYear(), d.getMonth() + n)));
    const to = {
      ArrowLeft: () => days(-1), ArrowRight: () => days(1), ArrowUp: () => days(-7), ArrowDown: () => days(7),
      PageUp: () => months(shift ? -12 : -1), PageDown: () => months(shift ? 12 : 1),
      "[": () => months(-1), "]": () => months(1),
      // Shift+[ and Shift+] arrive as { and } on a US layout.
      "{": () => months(-12), "}": () => months(12),
    }[name];
    return to ? clamp(to()) : null;
  }

  /** The moon's phase on lunar day d (1–30), 0 new … 4 full … 7 waning crescent: a lunar month
   *  begins on the day of the new moon, so the day tells the phase to within a day. */
  function moonPhase(d) {
    return d <= 1 ? 0 : d <= 6 ? 1 : d <= 9 ? 2 : d <= 13 ? 3 : d <= 16 ? 4 : d <= 21 ? 5 : d <= 24 ? 6 : 7;
  }

  /**
   * The holidays and your dates from `today` on, nearest first, at most n: each at its next date,
   * yours named as a holiday on the same day (the preset applied) shown once, as in the month.
   */
  function upcomingDates(today, n = 5) {
    const ahead = new Date(today.getFullYear() + 2, today.getMonth(), today.getDate());
    const out = [];
    const seen = new Set();
    for (const h of HOLIDAYS) {
      const d = datesIn(h, today, ahead)[0];
      if (!d) continue;
      out.push({ date: d, label: h.label, kind: "hol", lunar: h.date.startsWith("L") });
      seen.add(`${key(d)} ${fold(h.label)}`);
    }
    for (const o of occurrences(today)) {
      const label = String(o.label ?? "").trim();
      if (!seen.has(`${key(o.date)} ${fold(label)}`)) out.push({ date: o.date, label, kind: "mine", lunar: o.lunar });
    }
    return out.sort((a, b) => a.date - b.date).slice(0, n);
  }

  /** "Giêng" and "Chạp" for the first and last lunar month in Vietnamese, the number otherwise. */
  const monthName = (m) => host.t({ en: String(m), vi: m === 1 ? "Giêng" : m === 12 ? "Chạp" : String(m) });
  const monthOf = (l) => (l.leap ? T("leap", { m: monthName(l.month) }) : monthName(l.month));

  // ---- The page ---------------------------------------------------------------------------

  // What is shown: month m (1–12) of year y, the chosen day, today and the two-hour period it
  // was drawn in, the language. Nothing is kept: the screen opens on today.
  const view = { y: 0, m: 0, sel: null, today: null, period: -1, locale: "", ready: false, focused: false };
  let shown = null; // monthCells of the month shown
  let marks = new Map(); // dayMarks of its 6 weeks
  let cellEls = new Map(); // "YYYY-MM-DD" → its button, so a new choice touches two cells only
  let hoursEl = null; // the chosen day's good hours, redrawn alone when the period moves on
  let wired = false;
  // Set once the user picks how a date repeats; till then each day suggests its own.
  let kindPicked = false;
  // The dialog open (Add date, Convert a date or Keyboard shortcuts), and what had the focus before it.
  let dlg = null;
  let opener = null;
  // The popover open under the header (⋯'s menu or Go to month), and the button that opened it.
  let pop = null;
  let popOpener = null;
  // The single-key shortcuts as just switched here, until the saved option comes back (null: the option's).
  let keysLocal = null;
  const $ = (id) => document.getElementById(id);
  /** Whether T, [ and ] work: the user can turn them off (WCAG 2.1.4), on by default. */
  const keysOn = () => keysLocal ?? cfg.keys !== false;
  /** Vietnamese words (can chi, solar terms, holidays) in an English page: lang="vi", so a screen reader says them right. */
  const vi = (node) => {
    if (!String(host.locale || "").startsWith("vi")) node.lang = "vi";
    return node;
  };
  /** Runs a draw that rebuilds the screen, the focus given back to what had it (host.ui.keepFocus finds it by id or data-key). */
  const keep = (draw) => (host.ui?.keepFocus ? host.ui.keepFocus($("screen"), draw) : draw());
  /** Says a change the focus does not (a new month from the pager) to a screen reader. */
  const announce = (text) => host.ui?.announce?.(text);
  // The shell's line icons (stroke 1.8, currentColor), for the buttons drawn here.
  const ICON = {
    x: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  };
  const canEdit = () => !!host.supports?.("config.patch.list");
  const first = () => (cfg.firstDay === "sunday" ? 0 : 1);
  const parse = (k) => {
    const m = SOLAR_FULL.exec(String(k || ""));
    if (!m) return null;
    const d = new Date(+m[1], m[2] - 1, +m[3]);
    return d.getDate() === +m[3] && d.getMonth() === m[2] - 1 && d >= MIN && d <= MAX ? d : null;
  };

  /** host.widget's render in a panel: what `changed` asks for, and no more. */
  function render(changed = []) {
    try {
      draw(changed);
      $("sc-fail").hidden = true;
    } catch (e) {
      console.error("Lịch âm: draw failed", e);
      const retry = el("button", "btn sk-deco", tr("retry"));
      retry.type = "button";
      retry.dataset.retry = "1";
      const p = $("sc-fail");
      p.replaceChildren(tr("failed"), " ", retry);
      // What went wrong, for whoever looks: the line itself says what to do.
      p.title = String(e?.message || e);
      p.hidden = false;
    }
  }

  function draw(changed) {
    wire();
    const { today, hours } = zoned();
    const period = hourNow(hours);
    const was = view.today;
    view.today = today;
    if (!view.ready || changed.includes("init")) {
      // Opened at "month" with no params, or at a day: openPanel("month", { date: "YYYY-MM-DD" }).
      choose(parse(host.route?.params?.date) || today);
      view.ready = true;
      view.period = period;
      view.locale = host.locale;
      full();
      $("screen").setAttribute("aria-busy", "false");
      // Once, so the keys work at once in a window of its own.
      if (!view.focused) {
        view.focused = true;
        focusSel();
      }
      return;
    }
    // The saved option caught up with the switch: the option rules again.
    if (changed.includes("config") && keysLocal !== null && (cfg.keys !== false) === keysLocal) keysLocal = null;
    // New options (your dates, the first weekday) or a new language: all of it again.
    let all = changed.includes("config") || host.locale !== view.locale;
    // Past midnight: today moves on, and the chosen day with it when it was today.
    if (was && +was !== +today) {
      if (+view.sel === +was) choose(today);
      all = true;
    }
    if (changed.includes("route")) {
      const d = parse(host.route?.params?.date);
      if (d) {
        choose(d);
        all = true;
      }
    }
    const moved = period !== view.period;
    view.period = period;
    view.locale = host.locale;
    if (all) return keep(full);
    // A new two-hour period: only today's good hours mark another one as now. A resize, a new
    // theme or the dashboard showing again draws nothing: the CSS lays it out.
    if (moved && +view.sel === +today) drawHours();
  }

  /** Makes d the chosen day, its month the one shown. */
  function choose(d) {
    view.sel = clamp(d);
    view.y = view.sel.getFullYear();
    view.m = view.sel.getMonth() + 1;
  }

  function full() {
    labels();
    drawGrid();
    drawDay();
    drawUpcoming();
    fillConv();
  }

  /** The page's fixed words, from data-s (text), data-s-aria (aria-label and title) and data-s-ph. */
  function labels() {
    const root = $("screen");
    for (const n of root.querySelectorAll("[data-s]")) n.textContent = tr(n.dataset.s);
    for (const n of root.querySelectorAll("[data-s-aria]")) {
      n.setAttribute("aria-label", tr(n.dataset.sAria));
      n.title = tr(n.dataset.sAria);
    }
    for (const n of root.querySelectorAll("[data-s-aria-only]")) n.setAttribute("aria-label", tr(n.dataset.sAriaOnly));
    for (const n of root.querySelectorAll("[data-s-ph]")) n.placeholder = tr(n.dataset.sPh);
    keysUI();
    // The month's names change with the language; what was picked (or is being typed) stays.
    const lm = $("sc-lm");
    const picked = lm.value;
    lm.replaceChildren(
      ...Array.from({ length: 12 }, (_, i) => {
        const o = el("option", "", monthName(i + 1));
        o.value = String(i + 1);
        return o;
      }),
    );
    if (picked) lm.value = picked;
    const legend = [["hol", tr("holiday")], ["mine", tr("yours")], ["term", tr("term")]];
    $("sc-legend").replaceChildren(
      ...legend.map(([cls, text]) => {
        const s = el("span", cls);
        s.append(el("i"), text);
        return s;
      }),
    );
  }

  /** The month: a row of weekday names, 6 weeks of days, the week numbers when they are on. */
  function drawGrid() {
    shown = monthCells(view.y, view.m, first());
    const start = shown.cells[0].date;
    marks = dayMarks(start, new Date(start.getFullYear(), start.getMonth(), start.getDate() + 42));
    const weeks = !!cfg.weekNumbers;
    const grid = $("sc-grid");
    grid.classList.toggle("wk", weeks);
    // T2…CN as Vietnamese calendars print them; "Mon" in English, with the room the screen has.
    const names = new Intl.DateTimeFormat(host.locale, { weekday: host.t({ en: "short", vi: "narrow" }) });
    const row = () => {
      const r = el("div", "sc-row");
      r.setAttribute("role", "row");
      return r;
    };
    const head = row();
    if (weeks) {
      const w = el("div", "sc-wk", T("wk"));
      w.setAttribute("role", "columnheader");
      head.append(w);
    }
    for (let i = 0; i < 7; i++) {
      const wd = (first() + i) % 7;
      const h = el("div", wd === 0 ? "sc-hd sun" : "sc-hd", names.format(new Date(2024, 0, 7 + wd)));
      h.setAttribute("role", "columnheader");
      head.append(h);
    }
    cellEls = new Map();
    const rows = [head];
    for (let r = 0; r < 6; r++) {
      const line = row();
      if (weeks) {
        const w = el("div", "sc-wk", String(isoWeek(shown.cells[r * 7].date)));
        w.setAttribute("role", "rowheader");
        line.append(w);
      }
      for (let c = 0; c < 7; c++) line.append(cell(shown.cells[r * 7 + c]));
      rows.push(line);
    }
    grid.replaceChildren(...rows);

    // The month is the button that opens Go to month, drawn here in the app's language.
    const mon = $("sc-mon");
    const chev = el("span");
    chev.innerHTML = ICON.down;
    mon.replaceChildren(monthTitle(), el("span", "", T("ofYear", { y: view.y })), chev.firstChild || "");
    mon.title = tr("pick");
    const span = lunarSpan(shown.cells.filter((c) => !c.out));
    $("sc-sub").replaceChildren(span.span, " · ", vi(el("span", "", span.years)));
    $("sc-prev").disabled = view.y === 1800 && view.m === 1;
    $("sc-next").disabled = view.y === 2199 && view.m === 12;
  }

  /** "November" or "Tháng 11": the month shown, capitalised. */
  const monthTitle = () => cap(fmt({ month: "long" }, new Date(view.y, view.m - 1, 1)));

  /** "Lunar months 9 – 10" and "Bính Ngọ": the lunar months a solar month spans, and their years. */
  function lunarSpan(days) {
    const a = days[0];
    const b = days[days.length - 1];
    const same = a.l.month === b.l.month && a.l.leap === b.l.leap;
    const span = same ? tr("span1", { a: monthOf(a.l) }) : tr("span2", { a: monthOf(a.l), b: monthOf(b.l) });
    const years = a.names.year === b.names.year ? a.names.year : `${a.names.year} – ${b.names.year}`;
    return { span, years };
  }

  /** One day of the month: its number, the lunar day, a solar term that begins, its first date. */
  function cell(c) {
    const m = marks.get(c.k);
    const sel = +c.date === +view.sel;
    const today = +c.date === +view.today;
    const cls = ["sc-d"];
    if (c.out) cls.push("out");
    if (c.we) cls.push("we");
    // Only Sunday is red, as Vietnamese calendars print it; a holiday's number is red too.
    if (c.date.getDay() === 0) cls.push("sun");
    if (today) cls.push("today");
    if (sel) cls.push("sel");
    if (m?.hol.length) cls.push("hol");
    if (m?.mine.length) cls.push("mine");
    if (c.termStart) cls.push("term");
    const b = el("button", cls.join(" "));
    b.type = "button";
    b.dataset.k = c.k;
    // The key host.ui.keepFocus finds the cell by after a redraw.
    b.dataset.key = c.k;
    b.setAttribute("role", "gridcell");
    b.setAttribute("aria-selected", String(sel));
    if (today) b.setAttribute("aria-current", "date");
    // One stop in the tab order: the chosen day; the arrows move from there.
    b.tabIndex = sel ? 0 : -1;
    // The first of a lunar month shows the month too; the 1st and 15th stand out.
    const lm = c.l.day === 1 || c.l.day === 15;
    const lunar = el("small", lm ? "lm" : "", c.l.day === 1 ? lunarText(c.l, true) : String(c.l.day));
    // "1/6N": what the one letter means.
    if (c.l.day === 1 && c.l.leap) lunar.title = tr("leapTip");
    b.append(el("b", "", String(c.date.getDate())), lunar);
    if (c.termStart) b.append(vi(el("em", "", c.names.term)));
    // Each date a line with its dot (a holiday red, yours amber); two at most, the second with
    // how many more.
    const evs = [...(m?.hol || []).map((x) => ["hol", x]), ...(m?.mine || []).map((x) => ["mine", x.label])];
    const names = evs.map((x) => x[1]);
    evs.slice(0, 2).forEach(([k, n], i) => {
      const line = el("span", `sc-ev ${k}`, i === 1 && evs.length > 2 ? `${n} +${evs.length - 2}` : n);
      b.append(k === "hol" ? vi(line) : line);
    });
    const said = [fullDate(c.date), T("alLong", { d: lunarText(c.l) }), c.termStart ? c.names.term : "", ...names].filter(Boolean);
    b.setAttribute("aria-label", said.join(", "));
    b.title = said.join("\n");
    cellEls.set(c.k, b);
    return b;
  }

  /** The chosen day's cell from the month drawn: its lunar date and names are worked out there. */
  const selCell = () => shown.cells.find((c) => c.k === key(view.sel)) || { date: view.sel, k: key(view.sel), ...toLunar(view.sel), termStart: false };

  /** The chosen day: as the card's day sheet has it, with the holidays, your dates and what is next. */
  function drawDay() {
    const c = selCell();
    const d = view.sel;
    const { l, names } = c;
    const today = view.today;
    const isToday = +d === +today;

    // The weekday, the date, the lunar date in words in the accent, the lunar year and the month's
    // length, then where the day stands.
    const head = el("div", "sc-dh");
    head.classList.toggle("sun", d.getDay() === 0);
    const len = monthLength(l.month, l.year, l.leap);
    const year = el("div", "sc-lyear", T("lyear", { y: "" }).trim() + " ");
    year.append(vi(el("span", "", names.year)));
    year.append(" ", animal(names.animal.year));
    if (len) year.append(` · ${tr(len === 30 ? "len30" : "len29")}`);
    head.append(
      el("div", "g-eyebrow", cap(fmt({ weekday: "long" }, d))),
      el("h2", "sc-date", fmt({ day: "numeric", month: "long", year: "numeric" }, d)),
      el("div", "sc-lday", `${T("lday")} ${l.day} ${T(l.leap ? "lleap" : "lmonth", { m: monthName(l.month) })}`),
      year,
    );

    const yd = yearDay(d);
    const rel = el("p", "sc-rel", [isToday ? T("today") : cap(inDays(d, today)), weekText(isoWeek(d)), tr("yearDayLong", yd)].join(" · "));

    const kv = el("ul", "kv sc-kv");
    const phase = tr(`ph${moonPhase(l.day)}`);
    // Can chi and the solar term are Vietnamese names in either language; the moon's phase is translated.
    for (const [k, v, a, tip, more] of [[T("lday"), names.day, names.animal.day], [T("lmon"), names.month, names.animal.month], [tr("yearK"), names.year, names.animal.year], [T("term"), names.term, null, null, c.termStart ? ` · ${tr("begins")}` : ""], [tr("moon"), phase, null, tr("moonNote")]]) {
      const li = el("li");
      const b = el("b");
      b.append(...(a ? [animal(a), " "] : []), tip ? v : vi(el("span", "", v)), ...(more ? [more] : []));
      if (tip) li.title = tip;
      li.append(el("span", "", k), b);
      kv.append(li);
    }

    const hours = el("div", "sc-hours");
    const hs = el("div", "sc-hs");
    hs.replaceChildren(...chips(names));
    hoursEl = hs;
    hours.append(el("h3", "sc-h", T("goodHours")), hs);

    // A "Coming up" button or a delete button that had the focus goes with the old pane: the focus moves to
    // the chosen day's cell rather than falling back to the top of the page.
    const had = !!document.activeElement && !!$("sc-day").contains?.(document.activeElement);
    $("sc-day").replaceChildren(head, rel, kv, hours, onThisDay(c), comingUp(d));
    if (had) focusSel();
    $("sc-day").setAttribute("aria-label", `${fullDate(d)}, ${T("alYear", { d: lunarText(l), y: names.year })}`);
    addForm(c);
  }

  /** The good hours as chips; on today, the one we are in marked now. */
  function chips(names) {
    const now = +view.sel === +view.today ? view.period : -1;
    return names.goodHours.map((h) => {
      const chip = el("span", h.from === now ? "sk-deco now" : "sk-deco");
      chip.append(animal(h.animal), vi(el("b", "", h.name)), el("small", "", `${pad(h.from)}–${pad(h.to)}`));
      if (h.from === now) chip.title = T("now");
      return chip;
    });
  }

  function drawHours() {
    hoursEl?.replaceChildren(...chips(selCell().names));
  }

  /** The day's holidays and your dates, yours with a delete button when the host takes list edits. */
  function onThisDay(c) {
    const m = marks.get(c.k);
    const box = el("div", "sc-on");
    box.append(el("h3", "sc-h", tr("onDay")));
    if (!m) {
      box.append(el("p", "empty", tr("none")));
      return box;
    }
    const ul = el("ul", "sc-list");
    for (const h of m.hol) {
      const li = el("li", "hol");
      li.append(el("i"), vi(el("span", "", h)), el("small", "", tr("holiday")));
      ul.append(li);
    }
    for (const x of m.mine) {
      const li = el("li", "mine");
      li.append(el("i"), el("span", "", x.label));
      if (canEdit()) {
        const rm = el("button", "g-icon-btn sm sc-rm");
        rm.innerHTML = ICON.x;
        rm.type = "button";
        rm.dataset.rm = String(x.i);
        rm.setAttribute("aria-label", tr("remove", { label: x.label }));
        rm.title = tr("remove", { label: x.label });
        li.append(rm);
      } else li.append(el("small", "", tr("yours")));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  /**
   * The next mùng 1, rằm and solar term after d, as the card's almanac has them. The term comes
   * from the months already worked out (the one shown, else the next, which a PageDown draws
   * anyway), so a new choice costs no describe().
   */
  function comingUp(d) {
    const out = [];
    for (let i = 1; i <= 46 && out.length < 2; i++) {
      const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
      const l = lunarOf(x);
      if (l.day === 1 && !out.some((o) => o.kind === "new")) out.push({ kind: "new", date: x, label: T("newMoon", { m: monthOf(l) }) });
      if (l.day === 15 && !out.some((o) => o.kind === "full")) out.push({ kind: "full", date: x, label: T("fullMoon", { m: monthOf(l) }) });
    }
    const after = (v) => v.cells.find((c) => c.termStart && c.date > d);
    const last = view.y === 2199 && view.m === 12;
    const term = after(shown) || (!last && after(monthCells(view.m === 12 ? view.y + 1 : view.y, (view.m % 12) + 1, first())));
    if (term) out.push({ kind: "term", date: term.date, label: term.names.term });
    out.sort((a, b) => a.date - b.date);

    const box = el("div", "sc-next");
    box.append(el("h3", "sc-h", tr("comingUp")));
    const ul = el("ul", "sc-list");
    const isToday = +d === +view.today;
    for (const o of out) {
      const li = el("li", o.kind);
      const b = el("button", "sc-go");
      b.type = "button";
      b.dataset.sel = key(o.date);
      const n = Math.round((o.date - d) / DAY);
      b.dataset.key = `next-${o.kind}`;
      const name = el("span", "", o.label);
      b.append(el("i"), o.kind === "term" ? vi(name) : name, el("small", "", shortDate(o.date)), el("b", "", isToday ? countdown(o.date, d) : tr(n === 1 ? "after1" : "after", { n })));
      b.title = `${o.label} · ${fullDate(o.date)} · ${T("alLong", { d: lunarText(lunarOf(o.date)) })}`;
      li.append(b);
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  /**
   * Upcoming: the holidays and your dates from today, each with how far it is; a click shows its
   * day. It hangs on today and your dates only, so a new choice of day leaves it be.
   */
  function drawUpcoming() {
    const today = view.today;
    const ul = el("ul", "sc-list");
    for (const o of upcomingDates(today)) {
      const li = el("li", o.kind);
      const b = el("button", "sc-go");
      b.type = "button";
      b.dataset.sel = key(o.date);
      const when = shortDate(o.date) + (o.lunar ? ` · ${T("al", { d: lunarText(lunarOf(o.date)) })}` : "");
      b.dataset.key = `up-${key(o.date)}-${o.label}`;
      const name = el("span", "", o.label);
      b.append(el("i"), o.kind === "hol" ? vi(name) : name, el("small", "", when), el("b", "", countdown(o.date, today)));
      b.title = `${o.label} · ${fullDate(o.date)} · ${T("alLong", { d: lunarText(lunarOf(o.date)) })}`;
      li.append(b);
      ul.append(li);
    }
    $("sc-up").replaceChildren(el("h3", "sc-h", tr("upcoming")), ul);
  }

  /** The add form: shown when the host takes list edits; its repeat suggests lunar on mùng 1 and rằm. */
  function addForm(c) {
    const form = $("sc-add");
    form.hidden = !canEdit();
    $("sc-addbtn").hidden = form.hidden;
    if (form.hidden) return;
    const { l } = c;
    // The day it adds, which the dialog can change: not while its picker is being typed in.
    if (document.activeElement !== $("sc-adate")) $("sc-adate").value = c.k || key(c.date);
    $("sc-alun").textContent = T("alYear", { d: lunarText(l), y: c.names.year });
    const kind = $("sc-kind");
    const pick = kindPicked ? kind.value : l.day === 1 || l.day === 15 ? "lunar" : "solar";
    const opt = (value, text) => {
      const o = el("option", "", text);
      o.value = value;
      return o;
    };
    kind.replaceChildren(
      opt("lunar", tr("kLunar", { d: `${l.day}/${monthName(l.month)}` })),
      opt("solar", tr("kSolar", { d: dayMonth(c.date) })),
      opt("once", tr("kOnce", { d: host.t({ en: fmt({ dateStyle: "medium" }, c.date), vi: `${c.date.getDate()}/${c.date.getMonth() + 1}/${c.date.getFullYear()}` }) })),
    );
    kind.value = pick || "solar";
    note(c);
  }

  /** Under the add form: a leap month's day is saved in the regular month. */
  function note(c = selCell()) {
    const p = $("sc-note");
    const leap = c.l.leap && $("sc-kind").value === "lunar";
    p.hidden = !leap;
    p.textContent = leap ? tr("leapNote", { m: monthName(c.l.month) }) : "";
  }

  /**
   * The converter shows the chosen day on both sides, but leaves the field being typed in alone:
   * the solar date while it has the focus (its picker fires change as the user goes), the lunar
   * side while one of its fields does (a redraw would undo a half-typed date, and Enter submits
   * what was typed). A pick on one side, a Convert, a "Next years:" date or a key fills the other.
   */
  function fillConv() {
    const at = document.activeElement;
    const typing = !!at && /^(INPUT|SELECT)$/.test(at.tagName || "") && !!$("sc-lf").contains?.(at);
    if (at !== $("sc-sdate")) $("sc-sdate").value = key(view.sel);
    // The day shown, in words on both calendars: what a pick or a Show came to.
    const c = selCell();
    $("sc-cres").textContent = `${cap(fullDate(view.sel))} · ${T("alYear", { d: lunarText(c.l), y: c.names.year })}`;
    if (typing) return;
    const { l } = c;
    $("sc-ld").value = String(l.day);
    $("sc-lm").value = String(l.month);
    $("sc-ly").value = String(l.year);
    $("sc-ll").checked = !!l.leap;
    convCheck();
  }

  /** The lunar side as typed: the leap box only for the year's leap month, the next years under it. */
  function convCheck() {
    const d = Number($("sc-ld").value);
    const m = Number($("sc-lm").value);
    const y = Number($("sc-ly").value);
    const inRange = Number.isInteger(y) && y >= 1799 && y <= 2199;
    const leapAt = inRange ? leapMonthOf(y) : 0;
    const box = $("sc-ll");
    box.disabled = !leapAt || leapAt !== m;
    if (box.disabled) box.checked = false;
    $("sc-llh").textContent = !inRange ? "" : leapAt ? tr("leapIs", { m: monthName(leapAt) }) : tr("noLeap", { y });
    invalid(false);
    // When this lunar day comes in the next years (a giỗ): from this lunar year, or the next
    // when it has gone by.
    const line = $("sc-years");
    if (!Number.isInteger(d) || d < 1 || d > 30 || !(m >= 1 && m <= 12)) return line.replaceChildren();
    const today = view.today;
    let from = lunarOf(today).year;
    const now = lunarDate(d, m, from);
    if (now && now < today) from += 1;
    const dates = nextYears(d, m, from, 3);
    // A "Next years:" date that was just used goes with the old line: the focus moves to its cell.
    const had = !!document.activeElement && !!line.contains?.(document.activeElement);
    line.replaceChildren(
      el("span", "", tr("falls")),
      ...dates.map((x) => {
        const b = el("button", "btn link sc-go", `${x.getDate()}/${x.getMonth() + 1}/${x.getFullYear()}`);
        b.type = "button";
        b.dataset.sel = key(x);
        b.title = fullDate(x);
        return b;
      }),
    );
    if (had) focusSel();
  }

  /**
   * The converter's error (`text`) or none (false): said under the lunar side, its fields marked
   * aria-invalid and described by it (index.html), so a screen reader hears why at the field.
   */
  function invalid(text) {
    $("sc-cerr").textContent = text || "";
    for (const id of ["sc-lf", "sc-ld", "sc-lm", "sc-ly"]) {
      if (text) $(id).setAttribute("aria-invalid", "true");
      else $(id).removeAttribute("aria-invalid");
    }
  }

  /** The lunar side's Convert: the day it names, or why there is none. */
  function convert() {
    const d = Number($("sc-ld").value);
    const m = Number($("sc-lm").value);
    const y = Number($("sc-ly").value);
    const leap = !!$("sc-ll").checked;
    const r = fromLunar(d, m, y, leap);
    if (r.error) {
      const k = { range: "errRange", noleap: "errNoleap", short: "errShort" }[r.error];
      // A leap month is named as one: its length is not the regular month's.
      invalid(tr(k, { m: leap && r.error === "short" ? T("leap", { m: monthName(m) }) : monthName(m), y }));
      return r;
    }
    invalid(false);
    select(r.date);
    $("sc-sdate").value = key(r.date);
    return r;
  }

  /** Picks day d: within the month shown only its cell and the old one change. */
  function select(d, focus = false) {
    if (!d) return;
    d = clamp(d);
    const grid = $("sc-grid");
    const inGrid = !!document.activeElement && !!grid.contains?.(document.activeElement);
    const old = view.sel;
    if (d.getFullYear() !== view.y || d.getMonth() + 1 !== view.m) {
      choose(d);
      drawGrid();
    } else {
      view.sel = d;
      mark(old, false);
      mark(d, true);
    }
    drawDay();
    fillConv();
    if (focus || inGrid) focusSel();
  }

  function mark(d, on) {
    const b = d && cellEls.get(key(d));
    if (!b) return;
    b.classList.toggle("sel", on);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }

  const focusSel = () => cellEls.get(key(view.sel))?.focus?.();

  /**
   * The month `by` away (or year y, month m), the same day number where it has one. The pager
   * keeps the focus, so the new month is said (a cell that takes the focus says its own date).
   */
  function goMonth(by, y, m) {
    if (by) select(step(view.sel, by < 0 ? "PageUp" : "PageDown"));
    else select(clamp(new Date(y, m - 1, Math.min(view.sel.getDate(), daysIn(y, m - 1)))));
    announce(`${monthTitle()}${T("ofYear", { y: view.y })}, ${$("sc-sub").textContent}`);
  }

  // The message line (#sc-msg) in a window of its own: host.toast draws in the main window, which
  // is often behind this one or in the tray, so "Added", a failed save and Undo would go unseen.
  // On the dashboard the toast is where the user looks. One message at a time, for about 8 s.
  const MSG_MS = 8000;
  let msgTimer = 0;
  let msgDone = null; // resolves the message shown: true when its Undo was used

  /** Says `text`, with an `action` button when given; resolves true when the action was used. */
  function say(text, action) {
    if (host.surface !== "window") return host.toast(text, action ? { action } : undefined);
    unsay(false);
    const kids = [el("span", "", text)];
    if (action) {
      const b = el("button", "btn link", action);
      b.type = "button";
      b.dataset.undo = "1";
      kids.push(" ", b);
    }
    $("sc-msg").replaceChildren(...kids);
    return new Promise((resolve) => {
      msgDone = resolve;
      msgTimer = setTimeout(() => unsay(false), MSG_MS);
    });
  }

  /** Clears the message line, answering what it asked with `used`. */
  function unsay(used) {
    clearTimeout(msgTimer);
    const done = msgDone;
    msgDone = null;
    $("sc-msg").replaceChildren();
    done?.(used);
  }

  /** Adds day `d` to your dates (cfg.events), named `label`, repeating as `kind` says. */
  async function add(label, kind = "lunar", d = view.sel) {
    const { text } = eventText(d, kind);
    const name = String(label || "").trim().slice(0, 60) || text;
    try {
      await host.config.patch({ events: { $append: { date: text, label: name } } });
    } catch (e) {
      host.log?.("warn", "date not saved", e?.code || String(e));
      // Said in the dialog too, which stays open: a message line under it would go unseen. The
      // host's reason is there for whoever hovers it.
      $("sc-aerr").textContent = tr("saveFailed");
      $("sc-aerr").title = String(e?.message || e?.code || "");
      say(tr("saveFailed"));
      return false;
    }
    // The "config" refresh that follows draws it in the month.
    const input = $("sc-name");
    input.value = "";
    $("sc-aerr").textContent = "";
    $("sc-aerr").title = "";
    if (dlg === $("sc-dlg-add")) closeDialog();
    say(tr("added", { label: name }));
    return true;
  }

  /** Opens the dialog of `which` ("add", "conv" or "keys") over the month; Esc, its close button or Cancel close it. */
  function openDialog(which) {
    const d = $(`sc-dlg-${which}`);
    if (dlg === d) return;
    if (dlg) closeDialog(false);
    // From ⋯'s menu: the focus goes back to ⋯, not to the menu that closes.
    const from = pop ? popOpener : document.activeElement;
    closePop(false);
    opener = from;
    dlg = d;
    if (which === "add") {
      $("sc-aerr").textContent = "";
      addForm(selCell());
    } else fillConv();
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    $({ add: "sc-name", conv: "sc-sdate", keys: "sc-keysw" }[which]).focus?.();
  }

  /** Closes the dialog open, the focus back where it was (or on the chosen day). */
  function closeDialog(refocus = true) {
    const d = dlg;
    dlg = null;
    if (!d) return;
    if (typeof d.close === "function" && d.open) d.close();
    else d.removeAttribute("open");
    const back = opener;
    opener = null;
    if (!refocus) return;
    if (back?.isConnected && back !== document.body) back.focus?.();
    else focusSel();
  }

  /** A dialog closed by the browser itself (its own Esc): the same as closing it here. */
  function onDialogClose(e) {
    if (dlg && e.target === dlg) closeDialog();
  }

  /** Deletes your date at place i, while it is still that one ($expect), with an Undo. */
  async function remove(i) {
    const e = (cfg.events || [])[i];
    if (!e) return false;
    const item = e.label == null ? { date: e.date } : { date: e.date, label: e.label };
    try {
      await host.config.patch({ events: { $removeAt: i, $expect: item } });
    } catch (x) {
      host.log?.("warn", "date not removed", x?.code || String(x));
      say(tr("rmFailed", { label: e.label || e.date }));
      return false;
    }
    if (await say(tr("removed", { label: e.label || e.date }), tr("undo"))) {
      try {
        await host.config.patch({ events: { $append: item } });
      } catch {
        say(tr("undoFailed", { label: e.label || e.date }));
      }
    }
    return true;
  }

  // ---- ⋯'s menu, Go to month and the single-key switch -------------------------------------------

  /** Opens popover `p` (#sc-menu or #sc-pick) under button `from`, its first or current item focused. */
  function openPop(p, from) {
    if (pop === p) return closePop(true);
    closePop(false);
    pop = p;
    popOpener = from;
    p.hidden = false;
    from.setAttribute("aria-expanded", "true");
    if (p.id === "sc-pick") {
      $("sc-pky").value = String(view.y);
      drawPick();
      (p.querySelector?.('[aria-current="true"]') || $("sc-pky")).focus?.();
    } else popItems()[0]?.focus?.();
  }

  /** Closes the popover open, the focus back on its button when `refocus`. */
  function closePop(refocus = true) {
    const p = pop;
    const from = popOpener;
    pop = null;
    popOpener = null;
    if (!p) return;
    p.hidden = true;
    from?.setAttribute("aria-expanded", "false");
    if (refocus) from?.focus?.();
  }

  const popItems = () => [...(pop?.querySelectorAll?.(pop.id === "sc-menu" ? ".g-mi" : ".sc-pk-m button") || [])];

  /** Go to month's twelve months for the year typed, the month shown marked. */
  function drawPick() {
    const y = Number($("sc-pky").value);
    const names = new Intl.DateTimeFormat(host.locale, { month: "short" });
    $("sc-pkm").replaceChildren(
      ...Array.from({ length: 12 }, (_, i) => {
        const b = el("button", "", host.t({ en: names.format(new Date(2024, i, 1)).replace(/\.$/, ""), vi: tr("monthBtn", { m: i + 1 }) }));
        b.type = "button";
        b.dataset.pm = String(i + 1);
        b.dataset.key = `pm-${i + 1}`;
        b.title = `${cap(fmt({ month: "long" }, new Date(2024, i, 1)))}${T("ofYear", { y: Number.isInteger(y) ? y : view.y })}`;
        b.setAttribute("aria-label", b.title);
        if (y === view.y && i + 1 === view.m) b.setAttribute("aria-current", "true");
        return b;
      }),
    );
  }

  /** A month picked in Go to month: its year as typed (else the one shown), then the day's cell has the focus. */
  function pickMonth(m) {
    const typed = Number($("sc-pky").value);
    const y = Number.isInteger(typed) && typed >= 1800 && typed <= 2199 ? typed : view.y;
    closePop(false);
    goMonth(0, y, m);
    focusSel();
  }

  /** The keys of the popover open: arrows walk it, Esc closes it. */
  function popKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      return closePop(true);
    }
    const items = popItems();
    const i = items.indexOf(e.target);
    if (i < 0) return;
    const grid = pop.id === "sc-pick";
    const by = { ArrowDown: grid ? 3 : 1, ArrowUp: grid ? -3 : -1, ArrowRight: grid ? 1 : 0, ArrowLeft: grid ? -1 : 0 }[e.key];
    let j = null;
    if (by) j = grid ? Math.min(items.length - 1, Math.max(0, i + by)) : (i + by + items.length) % items.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = items.length - 1;
    if (j == null) return;
    e.preventDefault();
    items[j].focus?.();
  }

  /** The single-key switch (⋯'s menu and Keyboard shortcuts), the list of keys and Today's name as it is. */
  function keysUI() {
    const on = keysOn();
    for (const id of ["sc-keysmi", "sc-keysw"]) $(id).setAttribute("aria-checked", String(on));
    $("sc-keysmi").querySelector?.(".g-switch")?.setAttribute("aria-checked", String(on));
    const today = $("sc-today");
    today.setAttribute("aria-label", tr(on ? "todayKey" : "todayPlain"));
    today.title = tr(on ? "todayKey" : "todayPlain");
    const rows = [
      [["←", "→"], "kDay"], [["↑", "↓"], "kWeek"], [["PageUp", "PageDown"], "kMonth"], [["[", "]"], "kMonth", true],
      [["Shift+PageUp", "Shift+PageDown"], "kYear"], [["Home"], "kToday"], [["T"], "kToday", true], [["Esc"], "kEsc"], [["F1"], "kHelp"],
    ];
    $("sc-klist").replaceChildren(
      ...rows.flatMap(([keys, what, single]) => {
        const dt = el("dt");
        dt.append(...keys.map((k) => el("kbd", "", k)));
        return [dt, el("dd", "", single && !on ? `${tr(what)} (${tr("kOff")})` : tr(what))];
      }),
    );
  }

  /** Turns the single-key shortcuts on or off, saved as the app's option (manifest config.keys). */
  async function setKeys(on) {
    keysLocal = on;
    keysUI();
    try {
      await host.config.patch({ keys: on });
    } catch (x) {
      // It still holds while the screen is open; the option is saved the next time it is switched.
      host.log?.("warn", "keys option not saved", x?.code || String(x));
    }
  }

  function onClick(e) {
    // A click on the dialog's backdrop (the dialog element itself, outside its box) closes it.
    if (dlg && e.target === dlg) {
      const r = dlg.getBoundingClientRect?.();
      if (r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) return closeDialog();
    }
    const t = e.target?.closest?.("button");
    if (!t || t.disabled) return;
    if (t.id === "sc-more") return openPop($("sc-menu"), t);
    if (t.id === "sc-mon") return openPop($("sc-pick"), t);
    if (t.dataset.keys) return void setKeys(!keysOn());
    if (t.dataset.py) {
      const y = Math.min(2199, Math.max(1800, (Number($("sc-pky").value) || view.y) + Number(t.dataset.py)));
      $("sc-pky").value = String(y);
      return drawPick();
    }
    if (t.dataset.pm) return pickMonth(Number(t.dataset.pm));
    if (t.dataset.open) return openDialog(t.dataset.open);
    if (t.dataset.close) return closeDialog();
    if (t.dataset.go) return goMonth(Number(t.dataset.go));
    if (t.id === "sc-today") return select(view.today, true);
    if (t.dataset.k) return select(parse(t.dataset.k), true);
    if (t.dataset.sel) return select(parse(t.dataset.sel));
    if (t.dataset.rm != null) return void remove(Number(t.dataset.rm));
    if (t.dataset.undo) {
      // The button goes with the line: the focus moves to the chosen day's cell.
      unsay(true);
      return focusSel();
    }
    if (t.dataset.retry) {
      view.ready = false;
      render(["init"]);
    }
  }

  function onChange(e) {
    const id = e.target?.id;
    if (id === "sc-pky") drawPick();
    else if (id === "sc-sdate" || id === "sc-adate") {
      select(parse(e.target.value));
    } else if (id === "sc-kind") {
      kindPicked = true;
      note();
    } else if (id === "sc-lm" || id === "sc-ly" || id === "sc-ld" || id === "sc-ll") convCheck();
  }

  /** The focus leaving the popover open (Tab past its last item) closes it. */
  function onFocusOut(e) {
    const to = e.relatedTarget;
    if (pop && to && !pop.contains?.(to) && to !== popOpener) closePop(false);
  }

  /** A press outside the popover open closes it (one on its own button toggles it, in onClick). */
  function onPointerDown(e) {
    if (pop && !pop.contains?.(e.target) && !popOpener?.contains?.(e.target)) closePop(false);
  }

  function onInput(e) {
    const id = e.target?.id;
    if (id === "sc-ld" || id === "sc-ly") convCheck();
    else if (id === "sc-pky") drawPick();
  }

  function onSubmit(e) {
    e.preventDefault();
    if (e.target?.id === "sc-conv") convert();
    else if (e.target?.id === "sc-add") void add($("sc-name").value, $("sc-kind").value);
  }

  /**
   * The keys: arrows a day or a week and Home today, from the month; PageUp/PageDown a month, with
   * Shift a year; T today and [ ] a month unless the user turned single keys off (WCAG 2.1.4);
   * F1 the list of keys; Esc leaves a field, then closes the screen on the dashboard (a window
   * closes on its own ✕). None of them while typing in a field. Ctrl, Alt and Meta pass by, so
   * the command palette's keys still work.
   */
  function onKey(e) {
    if (host.mode !== "panel" || !view.ready || e.ctrlKey || e.altKey || e.metaKey) return;
    const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || "");
    if (pop && !dlg) return popKey(e);
    if (e.key === "F1" && !dlg) {
      e.preventDefault();
      return openDialog("keys");
    }
    // A dialog open: Esc closes it, the other keys are its own (the month behind stays put).
    if (dlg) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDialog();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (field) {
        if (e.target.id === "sc-name" && e.target.value) e.target.value = "";
        else focusSel();
      } else if (host.surface !== "window") host.closePanel();
      return;
    }
    if (field) return;
    // A printable key (T, [, ], { and }) only while they are on.
    const single = e.key.length === 1;
    if (single && !keysOn()) return;
    // Arrows and Home are the month's: on a button in the header they would move the day unseen.
    const t = e.target;
    const inMonth = !t?.tagName || t === document.body || !!$("sc-grid").contains?.(t);
    if (/^Arrow|^Home$/.test(e.key) && !inMonth) return;
    if (e.key === "Home" || e.key === "t" || e.key === "T") {
      e.preventDefault();
      return select(view.today, true);
    }
    const d = step(view.sel, e.key, e.shiftKey);
    if (d) {
      e.preventDefault();
      select(d, true);
    }
  }

  /** The listeners, once: delegated on the screen, the keys on the document. */
  function wire() {
    if (wired) return;
    wired = true;
    const root = $("screen");
    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
    root.addEventListener("input", onInput);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("submit", onSubmit);
    // close does not bubble: each dialog has its own.
    for (const id of ["sc-dlg-add", "sc-dlg-conv", "sc-dlg-keys"]) $(id).addEventListener("close", onDialogClose);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
  }

  return Object.freeze({
    HOLIDAYS, toLunar, leapMonthOf, monthLength, fromLunar, nextYears, monthCells, dayMarks, eventText, step, moonPhase, upcomingDates,
    render, select, add, remove, convert, onKey, openDialog, closeDialog, openPop, closePop, pickMonth, setKeys, keysOn, view,
  });
})();
