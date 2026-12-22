// The Portfolio mini app's screen (host.mode "panel": the app's page on the dashboard or its own
// window): the totals, then four tabs.
//   Overview: the value over time against what it cost (the band between them is the gain or
//     loss not yet realized), each day's rise and fall, the return against the VN-Index and SJC
//     gold, the split by kind of asset and each holding's gain.
//   Holdings: each position (a symbol's transactions) at its average cost; buy more, sell, or set
//     its price alerts; what was all sold, with what it realized.
//   Transactions: every buy, sale, dividend and shares given, to add, change or take out (the
//     table "txns", docs/data-tables.md: each write checked by row, here and by the host).
//   Daily report: the range in a few numbers, then each day's value and change, a day opened for
//     what each holding did; the days copied as CSV.
//
// Loaded after book.js and history.js and before main.js: it runs nothing at load, and reads
// main.js's helpers (T, el, sums, holdingsOf, openKeys, curOf, keyOf, symOf, pricesOf, todayKey,
// money, signed, pct, tone, qtyText, priceText, YAHOO, DNSE, GOLD, GOLD_CODES) when it draws.
// All are classic scripts in one global scope, so everything here stays inside this function and
// the only global is PortfolioScreen.
const PortfolioScreen = (() => {
  "use strict";
  const H = PortfolioHistory;
  const Bk = PortfolioBook;

  const S = {
    app: { en: "Portfolio", vi: "Đầu tư" },
    worth: { en: "Worth now", vi: "Tổng giá trị" },
    costK: { en: "Cost of holdings", vi: "Vốn của tài sản đang giữ" },
    unrealK: { en: "Not yet realized", vi: "Lãi chưa chốt" },
    realK: { en: "Realized", vi: "Đã chốt" },
    realSub: { en: "sales and dividends", vi: "bán và cổ tức" },
    gainK: { en: "Gain or loss", vi: "Lãi / lỗ" },
    todayK: { en: "Today", vi: "Hôm nay" },
    countK: { en: "Holdings", vi: "Tài sản" },
    countV: { en: "{n} in {k} kinds", vi: "{n} tài sản, {k} loại" },
    tabOverview: { en: "Overview", vi: "Tổng quan" },
    tabHoldings: { en: "Holdings", vi: "Tài sản" },
    tabTxns: { en: "Transactions", vi: "Giao dịch" },
    tabReport: { en: "Daily report", vi: "Báo cáo ngày" },
    add: { en: "Add transaction", vi: "Thêm giao dịch" },
    blur: { en: "Blur amounts", vi: "Làm mờ số tiền" },
    curL: { en: "Show totals in", vi: "Hiện tổng theo" },
    rangeL: { en: "Range", vi: "Khoảng thời gian" },
    vmodeL: { en: "Chart", vi: "Biểu đồ" },
    valueT: { en: "Value over time", vi: "Giá trị theo thời gian" },
    valueL: { en: "Value", vi: "Giá trị" },
    costL: { en: "Cost", vi: "Vốn" },
    changeT: { en: "Rise and fall each day", vi: "Tăng giảm mỗi ngày" },
    changeW: { en: "Rise and fall each week", vi: "Tăng giảm mỗi tuần" },
    changeM: { en: "Rise and fall each month", vi: "Tăng giảm mỗi tháng" },
    benchT: { en: "Against the market", vi: "So với thị trường" },
    benchMine: { en: "Your portfolio", vi: "Danh mục" },
    benchVni: { en: "VN-Index", vi: "VN-Index" },
    benchGold: { en: "SJC gold", vi: "Vàng SJC" },
    kindsT: { en: "By kind", vi: "Theo loại" },
    noCost: { en: "no cost", vi: "chưa có vốn" },
    loadingP: { en: "Getting prices…", vi: "Đang lấy giá…" },
    loadingH: { en: "Getting price history…", vi: "Đang lấy lịch sử giá…" },
    histMiss: { en: "No price history for {list}. Earlier days use the prices saved here, or the cost.", vi: "Không có lịch sử giá của {list}. Các ngày trước dùng giá đã lưu ở đây hoặc giá vốn." },
    histNote: { en: "\"Other\" holdings use only the prices you type in. Before the first one, that price is used.", vi: "Tài sản loại Khác chỉ dùng giá bạn nhập; trước lần nhập đầu tiên, dùng chính giá đó." },
    emptyT: { en: "No holdings yet", vi: "Chưa có tài sản nào" },
    empty: { en: "Add what you bought (gold, stocks, crypto or anything with a price you type in) to see its value and gain.", vi: "Thêm những gì bạn đã mua (vàng, cổ phiếu, tiền mã hoá hoặc bất cứ thứ gì có giá tự nhập) để xem giá trị và lãi lỗ." },
    emptyGold: { en: "Gold", vi: "Vàng" },
    emptyCrypto: { en: "Crypto", vi: "Tiền mã hoá" },
    emptyOther: { en: "Other, price typed in", vi: "Khác, tự nhập giá" },
    // Charts, said in words to a screen reader (the report has the same figures as a table).
    chartSum: { en: "{what}: from {a} to {b} ({p}). The Daily report tab lists each day.", vi: "{what}: từ {a} đến {b} ({p}). Tab Báo cáo ngày liệt kê từng ngày." },
    chartSumP: { en: "{what}: {p} over the range. The Daily report tab lists each day.", vi: "{what}: {p} trong khoảng này. Tab Báo cáo ngày liệt kê từng ngày." },
    barsSum: { en: "{what}: {up} up, {down} down. The Daily report tab lists each day.", vi: "{what}: {up} tăng, {down} giảm. Tab Báo cáo ngày liệt kê từng ngày." },
    // The holdings.
    colAsset: { en: "Holding", vi: "Tài sản" },
    colQty: { en: "Quantity", vi: "Số lượng" },
    colAvg: { en: "Average cost", vi: "Giá vốn TB" },
    colPrice: { en: "Price", vi: "Giá hiện tại" },
    colValue: { en: "Value", vi: "Giá trị" },
    colGain: { en: "Not yet realized", vi: "Lãi chưa chốt" },
    colReal: { en: "Realized", vi: "Đã chốt" },
    colToday: { en: "Today", vi: "Hôm nay" },
    colShare: { en: "Share", vi: "Tỷ trọng" },
    total: { en: "Total", vi: "Tổng" },
    closedT: { en: "All sold", vi: "Đã bán hết" },
    nTxns: { en: "{n} transactions", vi: "{n} giao dịch" },
    buyMore: { en: "Buy more", vi: "Mua thêm" },
    sellSome: { en: "Sell", vi: "Bán" },
    alertsB: { en: "Price alerts", vi: "Cảnh báo giá" },
    buyMoreOf: { en: "Buy more {name}", vi: "Mua thêm {name}" },
    sellOf: { en: "Sell {name}", vi: "Bán {name}" },
    alertsOf: { en: "Price alerts for {name}", vi: "Cảnh báo giá cho {name}" },
    alertOn: { en: "Alert: {what}", vi: "Cảnh báo: {what}" },
    above: { en: "Above", vi: "Trên" },
    below: { en: "Below", vi: "Dưới" },
    aboveV: { en: "above {v}", vi: "trên {v}" },
    belowV: { en: "below {v}", vi: "dưới {v}" },
    alertHint: { en: "A notification once a day when the price crosses it, in {cur}", vi: "Thông báo một lần mỗi ngày khi giá vượt mức, theo {cur}" },
    clear: { en: "Remove alert", vi: "Bỏ cảnh báo" },
    dropK: { en: "Tell me when it falls more than {p}% in a day", vi: "Báo khi danh mục giảm quá {p}% trong ngày" },
    dropOff: { en: "Tell me when the portfolio falls in a day", vi: "Báo khi danh mục giảm mạnh trong ngày" },
    // The transactions and the form.
    colDate: { en: "Date", vi: "Ngày" },
    colSide: { en: "Type", vi: "Loại" },
    colTxPrice: { en: "Price", vi: "Giá" },
    colFee: { en: "Fee", vi: "Phí" },
    colAmount: { en: "Amount", vi: "Thành tiền" },
    noDate: { en: "No date", vi: "Không ngày" },
    sideBuy: { en: "Buy", vi: "Mua" },
    sideSell: { en: "Sell", vi: "Bán" },
    sideDividend: { en: "Dividend", vi: "Cổ tức" },
    sideBonus: { en: "Bonus shares", vi: "CP thưởng" },
    edit: { en: "Edit", vi: "Sửa" },
    remove: { en: "Delete", vi: "Xoá" },
    editOf: { en: "Edit {what}, {day}", vi: "Sửa {what}, {day}" },
    removeOf: { en: "Delete {what}, {day}", vi: "Xoá {what}, {day}" },
    removeQ: { en: "Delete this transaction ({what})? Holdings and gains will be recalculated.", vi: "Xoá giao dịch này ({what})? Tài sản và lãi lỗ sẽ được tính lại." },
    removeOk: { en: "Delete transaction", vi: "Xoá giao dịch" },
    removed: { en: "Transaction deleted", vi: "Đã xoá giao dịch" },
    saved: { en: "Saved", vi: "Đã lưu" },
    // What went wrong in words, and what to do; the raw detail goes to a tooltip or the console.
    notSaved: { en: "Could not save. Try again.", vi: "Không lưu được. Hãy thử lại." },
    notDeleted: { en: "Could not delete the transaction. Try again.", vi: "Không xoá được giao dịch. Hãy thử lại." },
    notCopied: { en: "Could not copy to the clipboard. Try again.", vi: "Không sao chép được vào bảng tạm. Hãy thử lại." },
    fSide: { en: "Type", vi: "Loại giao dịch" },
    fKind: { en: "Market", vi: "Thị trường" },
    fSymbol: { en: "Symbol", vi: "Mã" },
    fName: { en: "Name (optional)", vi: "Tên (không bắt buộc)" },
    fQty: { en: "Quantity", vi: "Số lượng" },
    fQtyDiv: { en: "Shares paid on", vi: "Số cổ phiếu nhận cổ tức" },
    fBuyAt: { en: "Price each ({cur})", vi: "Giá mua mỗi đơn vị ({cur})" },
    fSellAt: { en: "Sold at, each ({cur})", vi: "Giá bán mỗi đơn vị ({cur})" },
    fDivAt: { en: "Cash per share ({cur})", vi: "Tiền mỗi cổ phiếu ({cur})" },
    fFee: { en: "Fee and tax ({cur})", vi: "Phí và thuế ({cur})" },
    fPrice: { en: "Price now (₫)", vi: "Giá hiện tại (₫)" },
    fDate: { en: "Date", vi: "Ngày" },
    fSave: { en: "Save", vi: "Lưu" },
    fCancel: { en: "Cancel", vi: "Huỷ" },
    fAddT: { en: "Add transaction", vi: "Thêm giao dịch" },
    fEditT: { en: "Edit transaction", vi: "Sửa giao dịch" },
    fNeedSym: { en: "Type a symbol or a name", vi: "Nhập mã hoặc tên" },
    fNeedQty: { en: "The quantity must be more than 0", vi: "Số lượng phải lớn hơn 0" },
    fNeedPrice: { en: "Type its price now, or what it cost", vi: "Nhập giá hiện tại, hoặc giá vốn" },
    fTooMany: { en: "Only {n} held on that day", vi: "Ngày đó chỉ đang giữ {n}" },
    fBad: { en: "Could not save. Check {field}.", vi: "Không lưu được. Hãy xem lại ô {field}." },
    fAmount: { en: "Amount {v}", vi: "Thành tiền {v}" },
    fMarket: { en: "price now {v}", vi: "giá hiện tại {v}" },
    fOff: { en: "Far from the price now ({v}). Did you mean {fix}?", vi: "Khác xa giá hiện tại ({v}). Có phải {fix}?" },
    fUse: { en: "Use {fix}", vi: "Dùng {fix}" },
    fNum: { en: "{field}: \"{text}\" is not a number (95000, 95k, 1,2tr)", vi: "{field}: \"{text}\" không phải số (95000, 95k, 1,2tr)" },
    oddCost: { en: "Average cost far from the price: check its transactions", vi: "Giá vốn khác xa giá hiện tại: hãy xem lại giao dịch" },
    moversT: { en: "Today", vi: "Hôm nay" },
    moversNone: { en: "No change yet today", vi: "Hôm nay chưa có biến động" },
    dayToday: { en: "Today", vi: "Hôm nay" },
    dayYesterday: { en: "Yesterday", vi: "Hôm qua" },
    days30: { en: "30 days", vi: "30 ngày" },
    vValue: { en: "Value", vi: "Giá trị" },
    vBench: { en: "Against the market", vi: "So với thị trường" },
    oddChip: { en: "{n} with unusual cost · Review", vi: "{n} giá vốn bất thường · Xem lại" },
    noHist: { en: "History starts the day after the first transaction", vi: "Lịch sử bắt đầu từ ngày sau giao dịch đầu tiên" },
    fTip: { en: "Tip: type dt: buy 100 FPT 95k in the command palette (Ctrl+K) to add one from anywhere", vi: "Mẹo: gõ dt: mua 100 FPT 95k trong bảng lệnh (Ctrl+K) để thêm từ bất cứ đâu" },
    unitTael: { en: "taels", vi: "lượng" },
    // The report.
    rangeAll: { en: "All", vi: "Tất cả" },
    sumFrom: { en: "{a} → {b}", vi: "{a} → {b}" },
    sumSpan: { en: "Start → end", vi: "Đầu kỳ → cuối kỳ" },
    sumNet: { en: "Change in value", vi: "Thay đổi giá trị" },
    sumNetNote: { en: "buying and selling included", vi: "gồm cả mua bán" },
    sumMarket: { en: "Market's move", vi: "Biến động thị trường" },
    sumReal: { en: "Realized in it", vi: "Đã chốt trong kỳ" },
    sumDays: { en: "Days up / down", vi: "Ngày tăng / giảm" },
    sumBest: { en: "Best day", vi: "Ngày tăng nhất" },
    sumWorst: { en: "Worst day", vi: "Ngày giảm nhất" },
    colDay: { en: "Day", vi: "Ngày" },
    colChange: { en: "Change", vi: "Thay đổi" },
    colChangeP: { en: "%", vi: "%" },
    colTotalGain: { en: "Gain, realized included", vi: "Lãi lỗ, gồm đã chốt" },
    hideFlat: { en: "Hide days with no change", vi: "Ẩn ngày không đổi" },
    csv: { en: "Copy as CSV", vi: "Sao chép dạng CSV" },
    csvDone: { en: "{n} days copied: paste them into a spreadsheet", vi: "Đã sao chép {n} ngày: dán vào bảng tính" },
    movedSr: { en: "bought or sold that day", vi: "có mua hoặc bán trong ngày" },
    newBuy: { en: "bought", vi: "mua" },
    newSell: { en: "sold", vi: "bán" },
    noDays: { en: "No days in this range yet", vi: "Chưa có ngày nào trong khoảng này" },
  };
  // The screen's own words; the card's (main.js STR) through T.
  const TS = host.strings(S);
  const tr = (k, v) => (S[k] ? TS(k, v) : T(k, v));

  const KINDS = ["gold", "vn", "yahoo", "crypto", "manual"];
  const KIND_NAME = {
    gold: { en: "Gold", vi: "Vàng" },
    vn: { en: "VN stocks", vi: "Chứng khoán VN" },
    yahoo: { en: "World stocks, funds", vi: "Cổ phiếu, quỹ quốc tế" },
    crypto: { en: "Crypto", vi: "Tiền mã hoá" },
    manual: { en: "Other", vi: "Khác" },
  };
  // Colour follows the kind, never its rank (gold is the theme's yellow).
  const KIND_COLOR = { gold: "var(--series-3)", vn: "var(--series-1)", yahoo: "var(--series-4)", crypto: "var(--series-5)", manual: "var(--series-6)" };
  const KIND_ICON = { gold: "Au", crypto: null };
  const COIN_SIGN = { BTC: "₿", ETH: "Ξ", SOL: "◎", USDT: "₮", XRP: "✕", DOGE: "Ð", LTC: "Ł", ADA: "₳" };
  /** A round badge for a holding: Au for gold, a coin's sign, else the first letters of its symbol. */
  function avatar(source, symbol, name) {
    const sym = String(symbol || "").replace(/-USD$/, "");
    let txt = source === "gold" ? KIND_ICON.gold : source === "crypto" ? COIN_SIGN[sym] || sym.slice(0, 3) : "";
    if (!txt) {
      const words = String(source === "manual" ? name || sym : sym).trim().split(/\s+/).filter(Boolean);
      txt = words.length > 1 ? words.slice(0, 2).map((w) => w[0]).join("") : (words[0] || "?").slice(0, 3);
    }
    const a = el("span", "pf-av", txt.toUpperCase().slice(0, 3));
    a.style.setProperty("--c", KIND_COLOR[source] || KIND_COLOR.vn);
    if (txt.length > 2) a.classList.add("small");
    a.setAttribute("aria-hidden", "true");
    return a;
  }
  const still = () => matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  /** `node` shows `value` written by `fmt`, counting from what it showed before (once drawn). */
  function countTo(node, value, fmt) {
    const from = node.__v;
    node.__v = value;
    cancelAnimationFrame(node.__raf);
    if (from == null || !Number.isFinite(from) || !Number.isFinite(value) || from === value || still()) return void (node.textContent = fmt(value));
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 650);
      const e = 1 - (1 - k) ** 3;
      node.textContent = fmt(from + (value - from) * e);
      if (k < 1) node.__raf = requestAnimationFrame(step);
    };
    node.__raf = requestAnimationFrame(step);
  }
  const GOLD_NAMES = {
    SJL1L10: { en: "SJC bars", vi: "SJC miếng" },
    SJ9999: { en: "SJC rings", vi: "SJC nhẫn" },
    DOJINHTV: { en: "DOJI rings", vi: "DOJI nhẫn" },
    PQHN24NTT: { en: "PNJ 24K", vi: "PNJ 24K" },
    BT9999NTT: { en: "Bảo Tín 9999", vi: "Bảo Tín 9999" },
  };
  const SIDE_NAME = { buy: "sideBuy", sell: "sideSell", dividend: "sideDividend", bonus: "sideBonus" };
  // An "other" holding's example is a name, in the UI's language.
  const PH = { vn: "FPT", yahoo: "AAPL", crypto: "BTC", gold: "SJ9999", manual: { en: "House in Da Lat", vi: "Đất Thủ Đức" } };
  const RANGES = ["1M", "3M", "6M", "1Y", "YTD", "ALL"];
  const RANGE_NAME = { "1M": { en: "1M", vi: "1T" }, "3M": { en: "3M", vi: "3T" }, "6M": { en: "6M", vi: "6T" }, "1Y": { en: "1Y", vi: "1 năm" }, YTD: { en: "YTD", vi: "Từ đầu năm" }, ALL: null };
  const TABS = ["overview", "holdings", "txns", "report"];

  const view = {
    ready: false,
    tab: "overview",
    vmode: "value", // the overview's chart: the value, or against the market
    range: "3M",
    hideFlat: true,
    open: null, // the day opened in the report
    form: null, // { at: the option's index or -1, side, kind, symbol, name }
    alertFor: null, // the key whose alerts are being set
    cfg: {},
    data: null,
    state: null,
    recorded: {},
    hist: new Map(), // `${range}|${start}|${keys}` → { fetched, usd, bench, missing } or a promise
    tl: null,
  };
  const $ = (id) => document.getElementById(id);

  // ---- Icons and the kit's controls ----

  // Line icons as the other apps draw them (no emoji in the interface): 24-unit paths, drawn 16px.
  const ICONS = {
    eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
    eyeOff: ["M3 3l18 18", "M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2", "M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.6 5-1.4", "M9.9 9.9a3 3 0 0 0 4.2 4.2"],
    plus: ["M12 5v14", "M5 12h14"],
    minus: ["M5 12h14"],
    bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"],
    pencil: ["M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"],
    trash: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6"],
    alert: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z", "M12 9v4", "M12 17h.01"],
    trend: ["M3 17l6-6 4 4 8-8", "M14 7h7v7"],
    chevron: ["M9 6l6 6-6 6"],
  };
  /** A line icon, hidden from screen readers: the control it is in carries the name. */
  function icon(name) {
    return svg("svg", { viewBox: "0 0 24 24", class: "pf-i", "aria-hidden": "true", focusable: "false" }, ...ICONS[name].map((d) => svg("path", { d })));
  }
  /** An icon-only button of the kit: its name (aria-label) says which holding or transaction; the title is short. */
  function iconBtn(name, title, label, key, fn) {
    const b = el("button", "g-icon-btn sm", icon(name));
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", label || title);
    if (key) b.dataset.key = key;
    b.addEventListener("click", fn);
    return b;
  }
  /** A gold shop's name is Vietnamese (vang.today's list): marked so, for a screen reader in English. */
  function nameOf(tag, cls, name, source, ...more) {
    const n = el(tag, cls, name, ...more);
    if (source === "gold" && !/^vi/i.test(host.locale || "")) n.lang = "vi";
    return n;
  }
  /** A sign that only decorates (an arrow, a dot): not read out. */
  const hide = (n) => (n.setAttribute("aria-hidden", "true"), n);
  /** Runs a draw that rebuilds parts of the screen and gives the focus back to what had it (by id or data-key). */
  const keep = (fn) => (host.ui?.keepFocus ? host.ui.keepFocus($("screen"), fn) : fn());

  // ---- Days and money as the screen shows them ----

  const dayDate = (day) => new Date(`${day}T00:00:00Z`);
  const fmtDay = (day, o = { day: "2-digit", month: "2-digit", year: "numeric" }) => new Intl.DateTimeFormat(host.locale, { timeZone: "UTC", ...o }).format(dayDate(day));
  const fmtDayLong = (day) => fmtDay(day, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
  const fmtDayShort = (day) => fmtDay(day, { day: "numeric", month: "numeric" });
  const show = () => (view.cfg.currency === "USD" ? "USD" : "VND");
  /** An axis label: short, whole dollars (compact from ten thousand). */
  const axisMoney = (v, cur) => (cur === "USD" ? new Intl.NumberFormat(host.locale, { style: "currency", currency: "USD", maximumFractionDigits: 0, notation: Math.abs(v) >= 1e4 ? "compact" : "standard" }).format(v) : money(v, cur, { short: true }));
  const axisSigned = (v, cur) => (v > 0 ? "+" : v < 0 ? "−" : "") + axisMoney(Math.abs(v), cur);
  /** A market's currency for a key: the price loaded, else coins and Yahoo in dollars. */
  const curOfKey = (key) => view.data?.quotes?.[key]?.currency || curOf(key.slice(0, key.indexOf(":")));

  // ---- The transactions, in đồng ----

  /** Each transaction as history.js counts it: prices and fees in đồng at today's rate. */
  function txnsVnd() {
    const fx = view.data?.fx || { VND: 1 };
    return Bk.txnsOf(view.cfg.holdings).map((x) => {
      const rate = fx[curOfKey(x.key)] ?? null;
      return { ...x, cost: x.cost != null && rate ? x.cost * rate : null, fee: rate ? x.fee * rate : 0 };
    });
  }

  // ---- Price history ----

  function earliestDay(txns) {
    let e = null;
    for (const x of txns) if (x.date && (!e || x.date < e)) e = x.date;
    for (const d of Object.keys(view.recorded || {})) if (H.isDay(d) && (!e || d < e)) e = d;
    return e;
  }

  /** vang.today's days of one kind, as many as reach back to `start` (it keeps about a year). */
  async function goldHistory(code, start, today) {
    const days = Math.min(400, H.daysFrom(start, today) + 10);
    return H.goldSeries(await host.fetchJson(`${GOLD}?${new URLSearchParams({ type: code, days })}`, { cacheTtl: "1h" }), code);
  }
  /** DNSE's daily bars of a stock or an index from `start`. */
  async function dnseHistory(kind, symbol, start) {
    const from = Math.floor(Date.parse(`${H.addDays(start, -10)}T00:00:00Z`) / 1000);
    const q = new URLSearchParams({ from, to: Math.floor(Date.now() / 1000), symbol, resolution: "1D" });
    const r = await host.fetch(`${DNSE}/${kind}?${q}`, { cacheTtl: "1h" });
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    return H.dnseSeries(JSON.parse(r.text), host.timeZone);
  }

  /**
   * The closes of every key with a market (DNSE, Yahoo, vang.today) from `start`, the rates they
   * need, and the VN-Index and SJC gold to compare with.
   */
  async function fetchHistory(keys, start, today) {
    const range = H.yahooRange(start, today);
    const fetched = {};
    const currencies = new Set(["USD"]);
    const missing = [];
    const series = {};
    const bench = {};
    await Promise.all([
      ...keys.map(async (key) => {
        const [src, sym] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
        try {
          if (src === "vn") series[key] = await dnseHistory("stock", sym, start);
          else if (src === "gold") series[key] = await goldHistory(sym, start, today);
          else {
            const s = H.yahooSeries(await host.fetchJson(`${YAHOO}/${encodeURIComponent(sym)}?${new URLSearchParams({ range, interval: "1d" })}`, { cacheTtl: "1h" }));
            if (!s) throw new Error("no data");
            series[key] = s;
            if (s.currency !== "VND") currencies.add(s.currency);
          }
          if (!series[key].closes.size) throw new Error("no data");
        } catch {
          missing.push(src === "crypto" ? sym.replace(/-USD$/, "") : sym);
        }
      }),
      dnseHistory("index", "VNINDEX", start).then((s) => (bench.vni = s.closes), () => {}),
      goldHistory("SJL1L10", start, today).then((s) => (bench.gold = s.closes), () => {}),
    ]);
    const rates = {};
    await Promise.all([...currencies].map(async (c) => {
      try {
        const s = H.yahooSeries(await host.fetchJson(`${YAHOO}/${encodeURIComponent(`${c}VND=X`)}?${new URLSearchParams({ range, interval: "1d" })}`, { cacheTtl: "1h" }));
        if (s) rates[c] = s.closes;
      } catch {}
    }));
    for (const [key, s] of Object.entries(series)) fetched[key] = H.inVnd(s, rates[s.currency], view.data?.fx?.[s.currency]);
    return { fetched, usd: rates.USD || new Map(), bench, missing };
  }

  /**
   * Gold's days from vang.today that were not written down here, written down now (state
   * "prices"): vang.today keeps a year, so the days Glyx did not run stay past it.
   */
  function keepGold(fetched) {
    const add = {};
    for (const [key, m] of Object.entries(fetched)) {
      if (!key.startsWith("gold:")) continue;
      for (const [day, v] of m) (add[day] ??= {})[key] = v;
    }
    writeDown(add, true);
  }

  /**
   * Writes prices down in state "prices" (`add`: { day: { key: đồng } }; `keep`: one written
   * down already stays), each merged into its day as the state has it now (history.js
   * pricesPatch says why not the price alone).
   */
  function writeDown(add, keep = false) {
    const prices = view.state?.prices;
    if (!prices) return;
    const patch = H.pricesPatch(prices.value || view.recorded, add, keep);
    if (Object.keys(patch).length) void prices.patch(patch).catch(() => {});
  }

  /** The history for this range, fetched once (then redrawn), or null while it comes. */
  function historyFor(keys, start, today) {
    const ks = keys.filter((k) => !k.startsWith("manual:")).sort();
    const id = `${H.yahooRange(start, today)}|${start}|${ks.join(",")}`;
    const got = view.hist.get(id);
    if (got && !(got instanceof Promise)) return got;
    if (!got) {
      const p = fetchHistory(ks, start, today)
        .catch(() => ({ fetched: {}, usd: new Map(), bench: {}, missing: ks.map((k) => k.split(":")[1]) }))
        .then((h) => {
          view.hist.set(id, h);
          keepGold(h.fetched);
          draw();
        });
      view.hist.set(id, p);
    }
    return null;
  }

  /** The timeline of the chosen range, in the shown currency, or null while prices come. */
  function computeTimeline() {
    if (!view.data) return null;
    const txns = txnsVnd();
    if (!txns.length) return { days: [], txns, missing: [], bench: {} };
    const today = todayKey();
    let start = H.rangeStart(view.range, today, earliestDay(txns));
    // Nothing was held before the first transaction: the chart starts on its day, not on weeks of nothing.
    if (txns.every((x) => x.date)) {
      const first = txns.reduce((m, x) => (x.date < m ? x.date : m), today);
      if (first > start) start = first;
    }
    const keys = [...new Set(txns.map((x) => x.key))];
    const hist = historyFor(keys, start, today);
    if (!hist) return null;
    const live = pricesOf(view.data, view.cfg)?.p || {};
    const prices = H.mergePrices({ fetched: hist.fetched, recorded: view.recorded, live, today });
    const days = H.span(start, today);
    const tl = H.timeline({ txns, prices, days });
    // In dollars: each day at its own rate.
    if (show() === "USD") {
      const usd = H.carry(H.mergeUsd({ fetched: hist.usd, recorded: view.recorded, live: view.data.fx?.USD, today }), days);
      tl.forEach((d, i) => {
        const r = usd[i] || view.data.fx?.USD;
        if (!r) return;
        for (const k of ["value", "cost", "gain", "change", "realized", "invested"]) d[k] /= r;
        for (const row of d.rows) {
          row.value /= r;
          row.change /= r;
          if (row.price != null) row.price /= r;
        }
      });
    }
    // Today's change as the card says it: from each market's own close before today.
    const last = tl[tl.length - 1];
    if (last?.day === today) {
      const s = sums(view.data, view.cfg);
      const by = new Map(s.rows.filter((r) => !r.error).map((r) => [r.key, r]));
      last.change = s.day;
      last.changePct = s.dayPct;
      for (const row of last.rows) if (by.has(row.key) && !row.moved) row.change = by.get(row.key).day;
    }
    return { days: tl, txns, missing: hist.missing, bench: { vni: H.indexed(hist.bench.vni, days), gold: H.indexed(hist.bench.gold, days) } };
  }

  // ---- Drawing: the frame ----

  function build() {
    document.documentElement.dataset.surface = host.surface || "page";
    for (const n of document.querySelectorAll("#screen [data-s]")) n.textContent = tr(n.dataset.s);
    // The ARIA tabs pattern: each tab controls its part (a tabpanel), one tab in the Tab order, arrows move.
    $("pf-tabs").replaceChildren(...TABS.map((t) => {
      const b = el("button", "pf-tab", tr(`tab${t[0].toUpperCase()}${t.slice(1)}`));
      b.type = "button";
      b.id = `pf-tab-${t}`;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", `pf-${t}`);
      b.dataset.tab = t;
      b.addEventListener("click", () => {
        view.tab = t;
        draw();
      });
      const part = $(`pf-${t}`);
      part.setAttribute("role", "tabpanel");
      part.setAttribute("aria-labelledby", b.id);
      return b;
    }));
    view.tabsUi = host.ui?.tabs ? host.ui.tabs($("pf-tabs")) : null;
    $("pf-cur").setAttribute("aria-label", tr("curL"));
    $("pf-ranges").setAttribute("aria-label", tr("rangeL"));
    $("pf-vmode").setAttribute("aria-label", tr("vmodeL"));
    $("pf-ranges").replaceChildren(...RANGES.map((r) => {
      const b = el("button", "", RANGE_NAME[r] ? host.t(RANGE_NAME[r]) : tr("rangeAll"));
      b.type = "button";
      b.id = `pf-range-${r}`;
      b.dataset.range = r;
      b.addEventListener("click", () => {
        view.range = r;
        view.open = null;
        draw();
      });
      return b;
    }));
    $("pf-vmode").replaceChildren(...[["value", "vValue"], ["bench", "vBench"]].map(([m, k]) => {
      const b = el("button", "", tr(k));
      b.type = "button";
      b.id = `pf-vmode-${m}`;
      b.dataset.vmode = m;
      b.addEventListener("click", () => {
        view.vmode = m;
        drawCharts();
      });
      return b;
    }));
    $("pf-cur").replaceChildren(...["VND", "USD"].map((c) => {
      const b = el("button", "", c);
      b.type = "button";
      b.id = `pf-cur-${c}`;
      b.dataset.cur = c;
      b.addEventListener("click", () => c !== show() && void save({ currency: c }));
      return b;
    }));
    // A toggle: its name stays, aria-pressed says whether amounts are blurred; the icon follows.
    $("pf-priv").title = tr("blur");
    $("pf-priv").setAttribute("aria-label", tr("blur"));
    $("pf-priv").addEventListener("click", () => void save({ private: !view.cfg.private }));
    $("pf-add").prepend(icon("plus"));
    $("pf-add").addEventListener("click", () => openForm(null));
    drawEmpty();
    $("pf-hide").addEventListener("change", (e) => {
      view.hideFlat = e.target.checked;
      drawReport();
    });
    $("pf-hide-l").textContent = tr("hideFlat");
    $("pf-csv").addEventListener("click", () => void copyCsv());
    new ResizeObserver(() => {
      if (view.tab === "overview" && view.tl) requestAnimationFrame(drawCharts);
    }).observe($("pf-overview"));
    document.addEventListener("keydown", (e) => {
      if (host.mode !== "panel" || e.key !== "Escape" || !(view.form || view.alertFor)) return;
      e.stopPropagation();
      const back = view.alertFor ? `[data-key="alert:${CSS.escape(view.alertFor)}"]` : null;
      view.form = null;
      view.alertFor = null;
      draw();
      // The focus goes back to what opened it: the holding's bell, or Add.
      if (back) document.querySelector(back)?.focus();
      else focusAdd();
    }, true);
    view.ready = true;
  }

  async function save(patch, okText) {
    try {
      await host.config.patch(patch);
      if (okText) say(okText);
      return true;
    } catch (e) {
      if (e?.code !== "NOT_SAVED") {
        console.warn("portfolio: not saved", e);
        say(tr("notSaved"));
      }
      return false;
    }
  }
  function say(text) {
    // The host shows a few a minute: one more is let go.
    if (host.surface !== "window") return void host.toast(text).catch(() => {});
    // In its own window: a live region (role=status), emptied rather than hidden so it is still read.
    const n = $("pf-say");
    n.textContent = text;
    clearTimeout(say.t);
    say.t = setTimeout(() => (n.textContent = ""), 2600);
  }

  /** The focus to Add: the header's button, or the empty state's while nothing is held. */
  function focusAdd() {
    const b = $("pf-add");
    if (!b.hidden && !$("pf-tools").hidden) return b.focus();
    $("pf-empty").querySelector("button")?.focus();
  }

  /** Nothing held yet: what the app is for, and the way in, a market chosen or not. */
  function drawEmpty() {
    const way = (label, kind, primary) => {
      const b = el("button", primary ? "btn primary" : "btn", ...(primary ? [icon("plus")] : []), label);
      b.type = "button";
      b.dataset.key = `empty:${kind || "any"}`;
      b.addEventListener("click", () => openForm(null, kind ? { kind } : {}));
      return b;
    };
    const tip = tr("fTip").split("Ctrl+K");
    $("pf-empty").replaceChildren(
      el("div", "g-empty-icon", icon("trend")),
      el("h2", "", tr("emptyT")),
      el("p", "", tr("empty")),
      el("div", "g-empty-actions", way(tr("add"), null, true), way(tr("emptyGold"), "gold"), way(tr("emptyCrypto"), "crypto"), way(tr("emptyOther"), "manual")),
      el("p", "pf-hint", tip[0], ...(tip.length > 1 ? [el("kbd", "", "Ctrl"), "+", el("kbd", "", "K"), tip[1]] : [])),
    );
  }

  function draw() {
    if (!view.ready) return;
    keep(drawAll);
  }
  function drawAll() {
    const s = show();
    document.body.classList.toggle("priv", !!view.cfg.private);
    $("pf-priv").setAttribute("aria-pressed", String(!!view.cfg.private));
    $("pf-priv").replaceChildren(icon(view.cfg.private ? "eyeOff" : "eye"));
    for (const b of $("pf-cur").children) b.setAttribute("aria-pressed", String(b.dataset.cur === s));
    for (const b of $("pf-tabs").children) b.setAttribute("aria-selected", String(b.dataset.tab === view.tab));
    view.tabsUi?.sync();
    for (const b of $("pf-ranges").children) b.setAttribute("aria-pressed", String(b.dataset.range === view.range));
    const any = holdingsOf(view.cfg).length > 0;
    // With nothing held: no tabs, figures or tools, only the empty state and the form it opens
    // (in the transactions' part).
    const tab = any ? view.tab : "txns";
    $("pf-tabs").hidden = !any;
    $("pf-tools").hidden = !any;
    $("pf-figs").hidden = !any;
    $("pf-ranges").hidden = !any || tab === "holdings" || tab === "txns";
    // One set of ranges: by the chart's heading on the overview, by the days' on the report.
    const slot = $(tab === "report" ? "pf-rep-ranges" : "pf-ov-ranges");
    if ($("pf-ranges").parentNode !== slot) slot.append($("pf-ranges"));
    $("screen").dataset.tab = tab;
    for (const t of TABS) {
      const part = $(`pf-${t}`);
      const was = part.hidden;
      part.hidden = t !== tab;
      // A tab shown again comes in with a short slide (none when motion is reduced, by CSS).
      if (was && !part.hidden) {
        part.classList.remove("pf-in");
        void part.offsetWidth;
        part.classList.add("pf-in");
      }
    }
    drawHead();
    $("pf-empty").hidden = any || !!view.form;
    drawForm();
    view.tl = any ? computeTimeline() : null;
    drawSpark();
    if (tab === "overview") drawOverview();
    else if (tab === "holdings") drawHoldings();
    else if (tab === "txns") drawTxns();
    else drawReport();
    $("screen").setAttribute("aria-busy", "false");
  }

  function drawHead() {
    const s = view.data ? sums(view.data, view.cfg) : null;
    const cur = show();
    const ok = s && s.rows.some((r) => !r.error);
    const total = $("pf-total");
    if (ok) countTo(total, s.total, (v) => money(v, cur));
    else total.textContent = holdingsOf(view.cfg).length ? tr("loadingP") : "–";
    total.classList.toggle("money", !!ok);
    const when = view.data ? new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(view.data.at) : "";
    const asOf = view.data ? el("span", "", T("asOf", { when })) : "";
    if (!ok) {
      $("pf-sub").replaceChildren(asOf);
      $("pf-spark").replaceChildren();
      return $("pf-kpis").replaceChildren();
    }
    const odd = s.rows.filter((r) => r.avg > 0 && r.price > 0 && (r.price / r.avg > 30 || r.avg / r.price > 30)).length;
    const fix = odd ? el("button", "pf-odd-chip", icon("alert"), tr("oddChip", { n: odd })) : "";
    if (fix) {
      fix.type = "button";
      fix.dataset.key = "odd";
      fix.addEventListener("click", () => {
        view.tab = "txns";
        draw();
      });
    }
    // Under the total: all that was gained or lost (realized included), when, and a cost to fix.
    $("pf-sub").replaceChildren(
      el("span", "", `${tr("gainK")} `, el("b", `money ${tone(s.gain)}`, signed(s.gain, cur, { short: true })), " ", el("b", tone(s.gain), pct(s.gainPct))),
      asOf,
      fix,
    );
    // The figures, plain: today, not yet realized, realized, then what it cost and how many, smaller.
    const kinds = new Set(s.rows.filter((r) => !r.error).map((r) => r.source));
    const sig = (v) => signed(v, cur, { short: true });
    const figs = [
      [tr("todayK"), s.day, sig, pct(s.dayPct), tone(s.day)],
      [tr("unrealK"), s.unrealized, sig, s.cost ? pct((s.unrealized / s.cost) * 100) : "", tone(s.unrealized)],
      [tr("realK"), s.realized, sig, "", tone(s.realized), tr("realSub")],
      [tr("costK"), s.cost, (v) => money(v, cur, { short: true }), tr("countV", { n: s.rows.length, k: kinds.size }), "sm", tr("countK")],
    ];
    // Kept between draws, so each figure counts from what it showed.
    const old = [...$("pf-kpis").querySelectorAll("b")].map((b) => b.__v);
    $("pf-kpis").replaceChildren(...figs.map(([label, value, fmt, sub, cls, title], i) => {
      const b = el("b", "money");
      b.__v = old[i];
      countTo(b, value, fmt);
      const n = el("div", `pf-fig ${cls}`, el("span", "pf-fl", label), el("span", "pf-fv", b, sub ? el("small", "", sub) : ""));
      if (title) n.title = title;
      return n;
    }));
  }

  /**
   * The header's small line: the market's move over the last 30 days (the days' % chained, so a buy or a
   * sale does not jump it), coloured by where it ended, its area below it.
   */
  function drawSpark() {
    const box = $("pf-spark");
    const days = (view.tl?.days || []).slice(-30);
    if (days.length < 2) return box.replaceChildren();
    const W = 240;
    const Hh = 64;
    let grow = 1;
    const vals = days.map((d, i) => {
      if (i) grow *= 1 + d.changePct / 100;
      return (grow - 1) * 100;
    });
    // At least ±1% around the middle: a move of 0.1% is not drawn as a cliff.
    const mid = (Math.min(...vals) + Math.max(...vals)) / 2;
    const lo = Math.min(...vals, mid - 1);
    const hi = Math.max(...vals, mid + 1);
    const X = (i) => (i / (days.length - 1)) * W;
    const Y = (v) => 4 + (1 - (v - lo) / (hi - lo || 1)) * (Hh - 8);
    const line = vals.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
    const id = `sp${Math.random().toString(36).slice(2, 7)}`;
    const up = vals[vals.length - 1] >= 0;
    const g = svg("svg", { viewBox: `0 0 ${W} ${Hh}`, preserveAspectRatio: "none", class: `pf-sparksvg ${up ? "up" : "down"}`, role: "img", "aria-label": `${tr("days30")}: ${pct(vals[vals.length - 1])}` },
      svg("defs", {}, svg("linearGradient", { id, x1: 0, x2: 0, y1: 0, y2: 1 }, svg("stop", { offset: "0", class: "pf-sp0" }), svg("stop", { offset: "1", class: "pf-sp1" }))),
      svg("path", { d: `${line}L${W},${Hh}L0,${Hh}Z`, fill: `url(#${id})` }),
      svg("path", { d: line, class: "pf-spline", pathLength: "1" }),
      svg("circle", { cx: X(days.length - 1), cy: Y(vals[vals.length - 1]), r: 3.5, class: "pf-spdot" }));
    box.replaceChildren(g, el("small", "", `${tr("days30")} · `, el("b", up ? "up" : "down", pct(vals[vals.length - 1]))));
  }

  // ---- Overview ----

  function drawOverview() {
    const tl = view.tl;
    $("pf-note").textContent = "";
    if (!tl) {
      for (const id of ["pf-value", "pf-change", "pf-bench"]) $(id).replaceChildren(el("div", "pf-wait", view.data ? tr("loadingH") : tr("loadingP")));
    } else {
      const notes = [];
      if (tl.missing.length) notes.push(tr("histMiss", { list: tl.missing.join(", ") }));
      if (tl.txns.some((x) => x.key.startsWith("manual:"))) notes.push(tr("histNote"));
      $("pf-note").textContent = notes.join(" ");
      drawCharts();
    }
    drawKinds();
    drawMovers();
  }

  function drawCharts() {
    const tl = view.tl;
    if (!tl) return;
    const days = tl.days;
    if (!days.length) {
      $("pf-value").replaceChildren(el("div", "pf-wait", tr("noDays")));
      $("pf-change").replaceChildren();
      $("pf-bench").replaceChildren();
      return;
    }
    // The value, or the return against the market's, in one card.
    const bench = view.vmode === "bench";
    for (const b of $("pf-vmode").children) b.setAttribute("aria-pressed", String(b.dataset.vmode === view.vmode));
    $("pf-value").hidden = bench;
    $("pf-value-legend").hidden = bench;
    $("pf-bench").hidden = !bench;
    $("pf-bench-legend").hidden = !bench;
    if (days.length < 2) {
      for (const id of ["pf-value", "pf-bench", "pf-change"]) $(id).replaceChildren(el("div", "pf-wait", tr("noHist")));
      return;
    }
    if (bench) benchChart($("pf-bench"), days, tl.bench);
    else valueChart($("pf-value"), days);
    changeChart($("pf-change"), days);
  }

  const NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs = {}, ...kids) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
    n.append(...kids);
    return n;
  }
  /** Round tick steps (1, 2, 2.5, 5 × 10ⁿ) across [lo, hi]. */
  function ticks(lo, hi, n = 4) {
    if (!(hi > lo)) return [lo];
    const raw = (hi - lo) / n;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const out = [];
    // From the step at or below lo to the one at or above hi, so both ends have a line.
    for (let v = Math.floor(lo / step) * step; v < hi + step * (1 - 1e-9); v += step) out.push(+v.toFixed(10));
    return out;
  }
  /** About `n` days of the range to name on the x axis. */
  function xTicks(count, n) {
    if (count <= 1) return [0];
    const step = Math.max(1, Math.round((count - 1) / n));
    const out = [];
    for (let i = 0; i < count; i += step) out.push(i);
    if (count - 1 - out[out.length - 1] < step / 2) out.pop();
    out.push(count - 1);
    return out;
  }

  /** A hover readout over a chart: one line per [label, value, class]. */
  function tip(box, x, y, title, lines) {
    let t = box.querySelector(".pf-tip");
    if (!t) box.append((t = el("div", "pf-tip")));
    t.replaceChildren(el("b", "", title), ...lines.map(([k, v, c]) => el("div", "", el("span", "", k), el("span", `money ${c || ""}`, v))));
    t.hidden = false;
    const bw = box.clientWidth;
    const tw = t.offsetWidth;
    t.style.left = `${Math.min(Math.max(4, x + 14 > bw - tw ? x - tw - 14 : x + 14), bw - tw - 4)}px`;
    t.style.top = `${Math.max(0, y - 10)}px`;
  }

  /** A chart's height: its box's, as the grid sizes it, at least `min`. */
  const heightOf = (box, fallback, min) => Math.max(min, Math.floor(box.clientHeight) || fallback);

  function valueChart(box, days) {
    const cur = show();
    const W = Math.max(280, box.clientWidth || 600);
    const Hh = heightOf(box, 230, 140);
    const m = { l: 62, r: 12, t: 10, b: 24 };
    const vals = days.flatMap((d) => [d.value, d.cost]).filter((v) => Number.isFinite(v));
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const pad = (hi - lo || hi || 1) * 0.08;
    lo = Math.max(0, lo - pad);
    hi += pad;
    const ys = ticks(lo, hi);
    lo = Math.min(lo, ys[0]);
    hi = Math.max(hi, ys[ys.length - 1]);
    const X = (i) => m.l + (days.length === 1 ? (W - m.l - m.r) / 2 : (i / (days.length - 1)) * (W - m.l - m.r));
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo || 1)) * (Hh - m.t - m.b);
    const line = (k) => days.map((d, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(d[k]).toFixed(1)}`).join("");
    const band = `${line("value")}${days.map((d, i) => `L${X(days.length - 1 - i).toFixed(1)},${Y(days[days.length - 1 - i].cost).toFixed(1)}`).join("")}Z`;
    const costTop = `${line("cost")}L${X(days.length - 1)},${m.t}L${X(0)},${m.t}Z`;
    const costBottom = `${line("cost")}L${X(days.length - 1)},${Hh - m.b}L${X(0)},${Hh - m.b}Z`;
    const id = `c${Math.random().toString(36).slice(2, 7)}`;
    const first = days[0];
    const lastDay = days[days.length - 1];
    const said = view.cfg.private
      ? tr("chartSumP", { what: tr("valueT"), p: pct(lastDay.gainPct) })
      : tr("chartSum", { what: tr("valueT"), a: money(first.value, cur, { short: true }), b: money(lastDay.value, cur, { short: true }), p: pct(lastDay.gainPct) });
    const g = svg("svg", { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, class: "pf-svg", role: "img", "aria-label": said },
      svg("defs", {}, svg("clipPath", { id: `${id}a` }, svg("path", { d: costTop })), svg("clipPath", { id: `${id}b` }, svg("path", { d: costBottom })),
        svg("linearGradient", { id: `${id}g`, x1: 0, x2: 0, y1: 0, y2: 1 }, svg("stop", { offset: "0", class: "pf-ar0" }), svg("stop", { offset: "1", class: "pf-ar1" }))),
      ...ys.map((v) => svg("g", {}, svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: "pf-grid" }), svg("text", { x: m.l - 8, y: Y(v) + 4, class: "pf-ax money", "text-anchor": "end" }, axisMoney(v, cur)))),
      ...xTicks(days.length, Math.max(2, Math.floor(W / 110))).map((i) => svg("text", { x: X(i), y: Hh - 6, class: "pf-ax", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" }, fmtDayShort(days[i].day))),
      // The value's area, faint, from its line down to the bottom of the chart.
      svg("path", { d: `${line("value")}L${X(days.length - 1)},${Hh - m.b}L${X(0)},${Hh - m.b}Z`, fill: `url(#${id}g)`, class: "pf-area" }),
      svg("path", { d: band, class: "pf-band up", "clip-path": `url(#${id}a)` }),
      svg("path", { d: band, class: "pf-band down", "clip-path": `url(#${id}b)` }),
      svg("path", { d: line("cost"), class: "pf-cost" }),
      svg("path", { d: line("value"), class: "pf-line", pathLength: "1" }),
    );
    const hair = svg("line", { y1: m.t, y2: Hh - m.b, class: "pf-hair", visibility: "hidden" });
    const dotV = svg("circle", { r: 4.5, class: "pf-dot", visibility: "hidden" });
    const dotC = svg("circle", { r: 3.5, class: "pf-dot cost", visibility: "hidden" });
    g.append(hair, dotC, dotV);
    box.replaceChildren(g);
    if (days.length === 1) g.append(svg("circle", { cx: X(0), cy: Y(days[0].value), r: 4, class: "pf-dot" }));
    const move = (e) => {
      const r = g.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((x - m.l) / (W - m.l - m.r)) * (days.length - 1))));
      const d = days[i];
      for (const n of [hair, dotV, dotC]) n.setAttribute("visibility", "visible");
      hair.setAttribute("x1", X(i));
      hair.setAttribute("x2", X(i));
      dotV.setAttribute("cx", X(i));
      dotV.setAttribute("cy", Y(d.value));
      dotC.setAttribute("cx", X(i));
      dotC.setAttribute("cy", Y(d.cost));
      tip(box, (X(i) / W) * r.width, (Y(d.value) / Hh) * r.height, fmtDayLong(d.day), [
        [tr("valueL"), money(d.value, cur)],
        [tr("costL"), money(d.cost, cur)],
        [tr("gainK"), `${signed(d.gain, cur, { short: true })} ${pct(d.gainPct)}`, tone(d.gain)],
        [tr("colChange"), `${signed(d.change, cur, { short: true })} ${pct(d.changePct)}`, tone(d.change)],
      ]);
    };
    g.addEventListener("pointermove", move);
    g.addEventListener("pointerleave", () => {
      for (const n of [hair, dotV, dotC]) n.setAttribute("visibility", "hidden");
      const t = box.querySelector(".pf-tip");
      if (t) t.hidden = true;
    });
    $("pf-value-legend").replaceChildren(
      el("span", "", el("i", "pf-key line"), tr("valueL")),
      el("span", "", el("i", "pf-key cost"), tr("costL")),
      el("span", "", el("i", "pf-key up"), T("gain")),
      el("span", "", el("i", "pf-key down"), T("loss")),
    );
  }

  /** The days in buckets: days up to 120, weeks up to two years, else months. */
  function buckets(days) {
    const list = days.slice(1);
    if (list.length <= 120) return { unit: "day", items: list.map((d) => ({ label: fmtDayLong(d.day), change: d.change, pct: d.changePct })) };
    const byMonth = list.length > 730;
    const out = new Map();
    for (const d of list) {
      const dt = dayDate(d.day);
      const k = byMonth ? d.day.slice(0, 7) : H.addDays(d.day, -((dt.getUTCDay() + 6) % 7));
      const b = out.get(k) || { k, change: 0, growth: 1 };
      b.change += d.change;
      b.growth *= 1 + d.changePct / 100;
      out.set(k, b);
    }
    return {
      unit: byMonth ? "month" : "week",
      items: [...out.values()].map((b) => ({
        label: byMonth ? fmtDay(`${b.k}-01`, { month: "2-digit", year: "numeric" }) : `${fmtDayShort(b.k)} – ${fmtDayShort(H.addDays(b.k, 6))}`,
        change: b.change,
        pct: (b.growth - 1) * 100,
      })),
    };
  }

  function changeChart(box, days) {
    const cur = show();
    const { unit, items } = buckets(days);
    $("pf-change-t").textContent = tr(unit === "day" ? "changeT" : unit === "week" ? "changeW" : "changeM");
    if (!items.length) return box.replaceChildren(el("div", "pf-wait", tr("noDays")));
    const W = Math.max(280, box.clientWidth || 600);
    const Hh = heightOf(box, 150, 90);
    const m = { l: 62, r: 12, t: 8, b: 8 };
    let lo = Math.min(0, ...items.map((b) => b.change));
    let hi = Math.max(0, ...items.map((b) => b.change));
    if (lo === hi) hi = 1;
    const ys = ticks(lo, hi, 3);
    lo = Math.min(lo, ys[0]);
    hi = Math.max(hi, ys[ys.length - 1]);
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (Hh - m.t - m.b);
    const slot = (W - m.l - m.r) / items.length;
    const gap = slot > 6 ? 2 : slot > 3 ? 1 : 0;
    const bw = Math.max(1, Math.min(18, slot - gap));
    const said = tr("barsSum", { what: $("pf-change-t").textContent, up: items.filter((b) => b.change > 0).length, down: items.filter((b) => b.change < 0).length });
    const g = svg("svg", { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, class: "pf-svg", role: "img", "aria-label": said },
      ...ys.map((v) => svg("g", {}, svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === 0 ? "pf-zero" : "pf-grid" }), svg("text", { x: m.l - 8, y: Y(v) + 4, class: "pf-ax money", "text-anchor": "end" }, v === 0 ? "0" : axisSigned(v, cur)))),
    );
    const bars = items.map((b, i) => {
      const x = m.l + i * slot + (slot - bw) / 2;
      const y0 = Y(0);
      const y1 = Y(b.change);
      const h = Math.max(b.change ? 1 : 0, Math.abs(y1 - y0));
      const r = Math.min(3, bw / 2, h);
      // Rounded at the data end, square at the zero line.
      const top = b.change >= 0;
      const yA = top ? y0 - h : y0;
      const d = top
        ? `M${x},${y0}V${yA + r}Q${x},${yA} ${x + r},${yA}H${x + bw - r}Q${x + bw},${yA} ${x + bw},${yA + r}V${y0}Z`
        : `M${x},${y0}V${y0 + h - r}Q${x},${y0 + h} ${x + r},${y0 + h}H${x + bw - r}Q${x + bw},${y0 + h} ${x + bw},${y0 + h - r}V${y0}Z`;
      const p = svg("path", { d, class: `pf-bar ${tone(b.change)}` });
      g.append(p);
      return p;
    });
    box.replaceChildren(g);
    g.addEventListener("pointermove", (e) => {
      const r = g.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(items.length - 1, Math.floor((x - m.l) / slot)));
      const b = items[i];
      bars.forEach((n, j) => n.classList.toggle("dim", j !== i));
      tip(box, ((m.l + (i + 0.5) * slot) / W) * r.width, (Math.min(Y(b.change), Y(0)) / Hh) * r.height, b.label, [[tr("colChange"), `${signed(b.change, cur, { short: true })} ${pct(b.pct)}`, tone(b.change)]]);
    });
    g.addEventListener("pointerleave", () => {
      bars.forEach((n) => n.classList.remove("dim"));
      const t = box.querySelector(".pf-tip");
      if (t) t.hidden = true;
    });
  }

  function drawKinds() {
    const box = $("pf-kinds");
    const s = view.data ? sums(view.data, view.cfg) : null;
    const ok = s ? s.rows.filter((r) => !r.error) : [];
    if (!ok.length) return box.replaceChildren();
    const cur = show();
    const by = KINDS.map((k) => {
      const rows = ok.filter((r) => r.source === k);
      const value = rows.reduce((a, r) => a + r.value, 0);
      const cost = rows.reduce((a, r) => a + (r.cost ?? r.value), 0);
      return { k, value, gain: value - cost, gainPct: cost ? ((value - cost) / cost) * 100 : 0, share: s.total ? value / s.total : 0 };
    }).filter((x) => x.value > 0);
    // One thin bar, each kind a piece of its share; the legend on a line: the kind, its share and
    // its gain (its value when pointed at, unless amounts are blurred).
    const share = (x) => pct(x.share * 100).replace(/^\+/, "");
    const about = (x) => `${host.t(KIND_NAME[x.k])} · ${share(x)}${view.cfg.private ? "" : ` · ${money(x.value, cur, { short: true })}`}`;
    const stack = el("div", "pf-stack", ...by.map((x) => {
      const i = el("i");
      i.style.flex = `${x.share} 1 0%`;
      i.style.background = KIND_COLOR[x.k];
      i.title = about(x);
      return i;
    }));
    stack.setAttribute("role", "img");
    stack.setAttribute("aria-label", by.map(about).join(", "));
    const legend = el("ul", "pf-alleg", ...by.map((x) => {
      const sw = el("i", "pf-sw");
      sw.style.background = KIND_COLOR[x.k];
      const li = el("li", "", sw, el("span", "", host.t(KIND_NAME[x.k])), el("b", "", share(x)), el("span", tone(x.gain), pct(x.gainPct)));
      li.title = about(x);
      return li;
    }));
    box.replaceChildren(el("span", "pf-al-t", tr("kindsT")), stack, legend);
  }

  /** Today's movers: each holding's change today, the largest first, up and down apart. */
  function drawMovers() {
    const box = $("pf-movers");
    const s = view.data ? sums(view.data, view.cfg) : null;
    const rows = s ? s.rows.filter((r) => !r.error && r.dayPct) : [];
    if (!rows.length) return box.replaceChildren(el("div", "pf-wait small", view.data ? tr("moversNone") : tr("loadingP")));
    const cur = show();
    const sorted = [...rows].sort((a, b) => Math.abs(b.dayPct) - Math.abs(a.dayPct)).slice(0, 6);
    box.replaceChildren(el("ul", "pf-mv-list", ...sorted.map((r) => el("li", "",
      avatar(r.source, r.symbol, r.name),
      el("span", "pf-mv-n", nameOf("b", "", r.name, r.source), el("small", "money", priceText(r.price, r.currency))),
      el("span", `pf-mv-p ${tone(r.dayPct)}`, pct(r.dayPct)),
      el("span", `pf-mv-v money ${tone(r.day)}`, signed(r.day, cur, { short: true })),
    ))));
  }

  // ---- Against the market ----

  /**
   * The portfolio's return (its days' % chained: buying and selling do not move it) and the
   * VN-Index and SJC gold, each as % from the range's first day, on one axis.
   */
  function benchChart(box, days, bench) {
    let g = 1;
    const mine = days.map((d, i) => {
      if (i) g *= 1 + d.changePct / 100;
      return (g - 1) * 100;
    });
    const lines = [
      { id: "mine", label: tr("benchMine"), color: "var(--accent)", v: mine },
      { id: "vni", label: tr("benchVni"), color: "var(--series-4)", v: bench?.vni || [] },
      { id: "gold", label: tr("benchGold"), color: "var(--series-3)", v: bench?.gold || [] },
    ].filter((l) => l.v.some((x) => x != null));
    $("pf-bench-legend").replaceChildren(...lines.map((l) => {
      const k = el("i", "pf-key");
      k.style.borderTopColor = l.color;
      const end = [...l.v].reverse().find((x) => x != null);
      return el("span", "", k, `${l.label} `, el("b", tone(end), pct(end)));
    }));
    const W = Math.max(280, box.clientWidth || 600);
    const Hh = heightOf(box, 180, 140);
    const m = { l: 62, r: 12, t: 10, b: 24 };
    const all = lines.flatMap((l) => l.v).filter((x) => x != null);
    let lo = Math.min(0, ...all);
    let hi = Math.max(0, ...all);
    if (lo === hi) hi = 1;
    const ys = ticks(lo, hi, 4);
    lo = Math.min(lo, ys[0]);
    hi = Math.max(hi, ys[ys.length - 1]);
    const X = (i) => m.l + (days.length === 1 ? (W - m.l - m.r) / 2 : (i / (days.length - 1)) * (W - m.l - m.r));
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (Hh - m.t - m.b);
    const path = (v) => {
      let d = "";
      let pen = false;
      v.forEach((x, i) => {
        if (x == null) return (pen = false);
        d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(x).toFixed(1)}`;
        pen = true;
      });
      return d;
    };
    const ends = lines.map((l) => `${l.label} ${pct([...l.v].reverse().find((x) => x != null))}`).join(", ");
    const g2 = svg("svg", { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, class: "pf-svg", role: "img", "aria-label": `${tr("benchT")}: ${ends}` },
      ...ys.map((v) => svg("g", {}, svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === 0 ? "pf-zero" : "pf-grid" }), svg("text", { x: m.l - 8, y: Y(v) + 4, class: "pf-ax", "text-anchor": "end" }, v === 0 ? "0%" : pct(v)))),
      ...xTicks(days.length, Math.max(2, Math.floor(W / 110))).map((i) => svg("text", { x: X(i), y: Hh - 6, class: "pf-ax", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" }, fmtDayShort(days[i].day))),
      ...lines.slice().reverse().map((l) => {
        const p = svg("path", { d: path(l.v), class: "pf-bl" });
        p.style.stroke = l.color;
        if (l.id === "mine") p.style.strokeWidth = "2.5";
        return p;
      }),
    );
    const hair = svg("line", { y1: m.t, y2: Hh - m.b, class: "pf-hair", visibility: "hidden" });
    g2.append(hair);
    box.replaceChildren(g2);
    g2.addEventListener("pointermove", (e) => {
      const r = g2.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(((x - m.l) / (W - m.l - m.r)) * (days.length - 1))));
      hair.setAttribute("visibility", "visible");
      hair.setAttribute("x1", X(i));
      hair.setAttribute("x2", X(i));
      tip(box, (X(i) / W) * r.width, (m.t / Hh) * r.height + 10, fmtDayLong(days[i].day), lines.map((l) => [l.label, l.v[i] == null ? "–" : pct(l.v[i]), tone(l.v[i])]));
    });
    g2.addEventListener("pointerleave", () => {
      hair.setAttribute("visibility", "hidden");
      const t = box.querySelector(".pf-tip");
      if (t) t.hidden = true;
    });
  }

  // ---- Holdings ----

  const alertOf = (key) => (Array.isArray(view.cfg.alerts) ? view.cfg.alerts : []).find((a) => a?.key === key);

  function drawHoldings() {
    const box = $("pf-table");
    const s = view.data ? sums(view.data, view.cfg) : null;
    if (!s) return box.replaceChildren(el("div", "pf-wait", tr("loadingP")));
    const cur = show();
    const head = el("tr", "", ...["colAsset", "colQty", "colAvg", "colPrice", "colValue", "colGain", "colReal", "colToday", "colShare", ""].map((k, i) => el("th", `c${i}`, k ? tr(k) : "")));
    const nameCell = (r) => {
      const sw = avatar(r.source, r.symbol, r.name);
      const a = alertOf(r.key);
      const said = a ? [Number(a.above) > 0 ? tr("aboveV", { v: priceText(Number(a.above), r.currency) }) : "", Number(a.below) > 0 ? tr("belowV", { v: priceText(Number(a.below), r.currency) }) : ""].filter(Boolean).join(", ") : "";
      const sub = [r.symbol !== r.name && !(r.source === "crypto" && `${r.name}-USD` === r.symbol) ? r.symbol.replace(/-USD$/, "") : "", host.t(KIND_NAME[r.source] || KIND_NAME.vn), r.txns > 1 ? tr("nTxns", { n: r.txns }) : ""].filter(Boolean).join(" · ");
      // An average cost far from the price (a tael typed as 122 for 122 million): said, so it is fixed.
      const odd = r.avg > 0 && r.price > 0 && (r.price / r.avg > 30 || r.avg / r.price > 30);
      let mark = "";
      if (odd) {
        mark = el("span", "pf-odd", "!");
        mark.title = tr("oddCost");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", tr("oddCost"));
      }
      return el("td", "c0", el("div", "pf-cell", sw, el("span", "pf-an", nameOf("b", "", r.name, r.source, mark), el("small", "", sub), said ? el("small", "pf-al", icon("bell"), tr("alertOn", { what: said })) : "")));
    };
    const body = [];
    for (const r of s.rows) {
      const symbol = r.source === "crypto" ? r.symbol.replace(/-USD$/, "") : r.symbol;
      // The name only when it is more than the symbol (a gold code's shop name is found again).
      const preset = { kind: r.source, symbol, name: r.name !== symbol && r.source !== "gold" ? r.name : "" };
      // Each button names its holding, so a screen reader tells one row's from the next.
      let bell = el("span", "pf-gap");
      // An "other" holding's price is typed in: no alert, its place kept so the buttons line up.
      if (r.source !== "manual") {
        bell = iconBtn("bell", tr("alertsB"), tr("alertsOf", { name: r.name }), `alert:${r.key}`, () => {
          view.alertFor = view.alertFor === r.key ? null : r.key;
          keep(drawHoldings);
        });
        bell.setAttribute("aria-expanded", String(view.alertFor === r.key));
        if (alertOf(r.key)) bell.classList.add("pf-on");
      }
      const act = el("td", "c9", el("span", "pf-acts",
        iconBtn("plus", tr("buyMore"), tr("buyMoreOf", { name: r.name }), `buy:${r.key}`, () => openForm(null, { ...preset, side: "buy" })),
        iconBtn("minus", tr("sellSome"), tr("sellOf", { name: r.name }), `sell:${r.key}`, () => openForm(null, { ...preset, side: "sell", qty: r.qty })),
        bell,
      ));
      if (r.error) {
        const e = el("td", "pf-err", r.error);
        e.colSpan = 7;
        body.push(el("tr", "bad", nameCell(r), el("td", "c1", qtyText(r.qty)), e, act));
      } else {
        body.push(el("tr", "",
          nameCell(r),
          el("td", "c1", qtyText(r.qty)),
          el("td", "c2 money", r.avg ? priceText(r.avg, r.currency) : "–"),
          el("td", "c3 money", priceText(r.price, r.currency)),
          el("td", "c4 money", money(r.value, cur, { short: true })),
          el("td", `c5 ${tone(r.gain)}`, r.gain == null ? el("small", "", tr("noCost")) : el("span", "pf-gcell", el("span", "money", signed(r.gain, cur, { short: true })), el("span", `pf-chip ${tone(r.gain)}`, pct(r.gainPct)))),
          el("td", `c6 ${tone(r.realized)}`, r.realized ? el("span", "money", signed(r.realized, cur, { short: true })) : "–"),
          el("td", `c7 ${tone(r.dayPct)}`, pct(r.dayPct)),
          el("td", "c8", shareBar(r.share, KIND_COLOR[r.source])),
          act,
        ));
      }
      if (view.alertFor === r.key) body.push(alertRow(r));
    }
    const ok = s.rows.some((r) => !r.error);
    const foot = ok
      ? el("tr", "", el("td", "c0", el("b", "", tr("total"))), el("td", "c1"), el("td", "c2"), el("td", "c3"),
        el("td", "c4 money", el("b", "", money(s.total, cur, { short: true }))),
        el("td", `c5 ${tone(s.unrealized)}`, el("span", "", el("b", "money", signed(s.unrealized, cur, { short: true })), el("small", "", s.cost ? pct((s.unrealized / s.cost) * 100) : ""))),
        el("td", `c6 ${tone(s.realized)}`, s.realized ? el("b", "money", signed(s.realized, cur, { short: true })) : "–"),
        el("td", `c7 ${tone(s.day)}`, pct(s.dayPct)), el("td", "c8"), el("td", "c9"))
      : null;
    const parts = [el("table", "g-table pf-tbl", el("thead", "", head), el("tbody", "", ...body), foot ? el("tfoot", "", foot) : "")];
    if (s.closed.length) {
      parts.push(el("h3", "pf-subh", tr("closedT")), el("table", "g-table pf-tbl pf-closed", el("tbody", "", ...s.closed.map((r) => el("tr", "",
        nameCell(r),
        el("td", "c4", tr("nTxns", { n: r.txns })),
        el("td", `c6 ${tone(r.realized)}`, el("span", "money", signed(r.realized, cur, { short: true })), el("small", "", r.invested ? pct((r.realized / r.invested) * 100) : "")),
      )))));
    }
    // The day's drop alert, for the whole portfolio.
    const drop = Number(view.cfg.dropAlert) || 0;
    const dropIn = el("input");
    dropIn.id = "pf-drop";
    dropIn.type = "number";
    dropIn.min = "0";
    dropIn.max = "50";
    dropIn.step = "0.5";
    dropIn.value = drop ? String(drop) : "";
    dropIn.placeholder = "3";
    dropIn.setAttribute("aria-label", tr("dropOff"));
    dropIn.addEventListener("change", () => {
      const v = Number(dropIn.value);
      void save({ dropAlert: v > 0 ? Math.min(50, v) : 0 }, tr("saved"));
    });
    parts.push(el("label", "pf-drop", icon("bell"), el("span", "", tr("dropOff")), dropIn, el("span", "", "%")));
    box.replaceChildren(...parts);
  }

  /** A holding's share: a thin bar in its kind's colour and the %. */
  function shareBar(share, color) {
    const fill = el("i");
    fill.style.width = `${Math.max(2, share * 100).toFixed(1)}%`;
    fill.style.background = color;
    return el("span", "pf-share", el("span", "pf-share-b", fill), el("span", "", pct(share * 100).replace(/^\+/, "")));
  }

  /** Under a holding: its price alerts, above and below, in its own currency. */
  function alertRow(r) {
    const a = alertOf(r.key) || {};
    const field = (label, v) => {
      const i = el("input");
      i.type = "number";
      i.min = "0";
      i.step = "any";
      if (Number(v) > 0) i.value = String(v);
      return { i, l: el("label", "pf-fld g-field", el("span", "", label), i) };
    };
    const up = field(tr("above"), a.above);
    const down = field(tr("below"), a.below);
    up.i.id = "pf-al-above";
    down.i.id = "pf-al-below";
    const ok = el("button", "btn primary", tr("fSave"));
    ok.type = "button";
    const clear = el("button", "btn", tr("clear"));
    clear.type = "button";
    clear.hidden = !alertOf(r.key);
    const put = async (item) => {
      const list = (Array.isArray(view.cfg.alerts) ? view.cfg.alerts : []).filter((x) => x?.key !== r.key);
      if (item) list.push(item);
      if (await save({ alerts: list }, tr("saved"))) {
        view.alertFor = null;
        draw();
        document.querySelector(`[data-key="alert:${CSS.escape(r.key)}"]`)?.focus();
      }
    };
    ok.addEventListener("click", () => {
      const above = Number(up.i.value) > 0 ? Number(up.i.value) : null;
      const below = Number(down.i.value) > 0 ? Number(down.i.value) : null;
      void put(above || below ? { key: r.key, ...(above ? { above } : {}), ...(below ? { below } : {}) } : null);
    });
    clear.addEventListener("click", () => void put(null));
    const td = el("td", "pf-alrow", el("div", "pf-algrid", up.l, down.l, el("div", "pf-fbtn", el("small", "pf-hint", tr("alertHint", { cur: r.currency })), clear, ok)));
    td.colSpan = 10;
    requestAnimationFrame(() => up.i.focus());
    return el("tr", "pf-alr", td);
  }

  // ---- Transactions ----

  function drawTxns() {
    const box = $("pf-txlist");
    const txns = Bk.txnsOf(view.cfg.holdings).slice().reverse();
    if (!txns.length) return box.replaceChildren();
    const names = new Map(view.data ? [...sums(view.data, view.cfg).rows, ...sums(view.data, view.cfg).closed].map((r) => [r.key, r.name]) : []);
    const head = el("tr", "", ...["colSide", "colAsset", "colQty", "colTxPrice", "colFee", "colAmount", ""].map((k, i) => el("th", `t${i + 1}`, k ? tr(k) : "")));
    const today = todayKey();
    const dayName = (d) => (!d ? tr("noDate") : d === today ? tr("dayToday") : d === H.addDays(today, -1) ? tr("dayYesterday") : fmtDayLong(d));
    const SIDE_ICON = { buy: "↓", sell: "↑", dividend: "₫", bonus: "★" };
    const rows = [];
    let lastDay;
    for (const x of txns) {
      if (x.date !== lastDay) {
        lastDay = x.date;
        const td = el("td", "pf-dayh", dayName(x.date));
        td.colSpan = 7;
        rows.push(el("tr", "pf-dayrow", td));
      }
      rows.push(txnRow(x));
    }
    box.replaceChildren(el("table", "g-table pf-tbl pf-txt", el("thead", "", head), el("tbody", "", ...rows)));

    function txnRow(x) {
      const cur = curOfKey(x.key);
      const amount = x.side === "bonus" ? null : x.cost != null ? x.qty * x.cost + (x.side === "buy" ? x.fee : -x.fee) : null;
      const src = x.key.slice(0, x.key.indexOf(":"));
      const sw = avatar(src, x.key.slice(x.key.indexOf(":") + 1), names.get(x.key));
      const name = names.get(x.key) || String(x.t.name || "").trim() || Bk.symOf(x.t);
      // Each button names its transaction (what and which day), so every row's reads apart.
      const what = `${tr(SIDE_NAME[x.side])} ${qtyText(x.qty)} ${name}`;
      const day = dayName(x.date);
      const ed = iconBtn("pencil", tr("edit"), tr("editOf", { what, day }), `edit:${x.t.id}`, () => openForm(x.t.id));
      const rm = iconBtn("trash", tr("remove"), tr("removeOf", { what, day }), `del:${x.t.id}`, () => void removeAt(x, what));
      const inflow = x.side === "sell" || x.side === "dividend";
      return el("tr", `pf-tx ${x.side}`,
        el("td", "t1", el("span", `pf-side ${x.side}`, hide(el("i", "", SIDE_ICON[x.side])), tr(SIDE_NAME[x.side]))),
        el("td", "t2", el("div", "pf-cell", sw, el("span", "pf-an", nameOf("b", "", name, src)))),
        el("td", "t3", qtyText(x.qty)),
        el("td", "t4 money", x.cost != null && x.side !== "bonus" ? priceText(x.cost, cur) : "–"),
        el("td", "t5 money", x.fee ? priceText(x.fee, cur) : "–"),
        el("td", `t6 money ${inflow ? "up" : ""}`, amount == null ? "–" : `${inflow ? "+" : "−"}${priceText(amount, cur)}`),
        el("td", "t7", el("span", "pf-acts", ed, rm)),
      );
    }
  }

  /** The transaction of `id` as the table has it, or null. */
  const txnOf = (id) => (id == null ? null : (view.cfg.holdings || []).find((r) => r.id === id) || null);

  /** The form for transaction `id`, or a new one (`id` null) from `preset`. */
  function openForm(id, preset = {}) {
    const t = txnOf(id);
    view.form = { id: t ? id : null, side: t ? Bk.sideOf(t) : preset.side || "buy", kind: t?.source || preset.kind || "vn", preset };
    view.alertFor = null;
    view.tab = "txns";
    draw();
    requestAnimationFrame(() => (preset.symbol ? $("pf-f-qty") : $("pf-f-symbol"))?.focus());
  }

  function drawForm() {
    const box = $("pf-form");
    const f = view.form;
    // On a wide screen the form is a sheet beside the list, when there is a list to keep in view.
    $("pf-txns").classList.toggle("pf-sheet", !!f && Bk.txnsOf(view.cfg.holdings).length > 0);
    if (!f) {
      box.hidden = true;
      box.replaceChildren();
      delete box.dataset.for;
      $("pf-add").hidden = false;
      return;
    }
    $("pf-add").hidden = true;
    const id = `${f.id}|${JSON.stringify(f.preset)}`;
    if (box.dataset.for === id && box.childElementCount) return syncForm();
    box.dataset.for = id;
    box.hidden = false;
    const t = txnOf(f.id) || { symbol: f.preset.symbol, name: f.preset.name };
    const field = (key, label, input) => {
      input.id = `pf-f-${key}`;
      return el("label", `pf-fld g-field f-${key}`, el("span", "", label), input);
    };
    const inp = (type, value, attrs = {}) => {
      const i = el("input");
      i.type = type;
      if (value != null && value !== "") i.value = asTyped(value);
      for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
      return i;
    };
    const select = (values, names, value, on) => {
      const s = el("select");
      for (const v of values) {
        const o = el("option", "", names(v));
        o.value = v;
        s.append(o);
      }
      s.value = value;
      s.addEventListener("change", () => on(s.value));
      return s;
    };
    const side = select(Bk.SIDES, (v) => tr(SIDE_NAME[v]), f.side, (v) => ((f.side = v), syncForm()));
    const kind = select(["vn", "yahoo", "crypto", "gold", "manual"], (v) => host.t(KIND_NAME[v]), f.kind, (v) => ((f.kind = v), syncForm()));
    const sym = inp("text", t.symbol, { list: "pf-codes", autocomplete: "off", spellcheck: "false" });
    const codes = el("datalist");
    codes.id = "pf-codes";
    // The error is said as it comes (role=alert) and tied to its box (aria-describedby).
    const err = el("div", "pf-ferr");
    err.id = "pf-f-err";
    err.setAttribute("role", "alert");
    const ok = el("button", "btn primary", tr("fSave"));
    ok.type = "button";
    ok.id = "pf-f-save";
    ok.addEventListener("click", () => void submit());
    const no = el("button", "btn", tr("fCancel"));
    no.type = "button";
    no.id = "pf-f-cancel";
    no.addEventListener("click", () => {
      view.form = null;
      draw();
      focusAdd();
    });
    // Not a <form>: a plugin's frame is sandboxed without allow-forms, where a form never submits.
    // Save on its button, or Enter in a box.
    const grid = el("div", "pf-fgrid",
      field("side", tr("fSide"), side),
      field("kind", tr("fKind"), kind),
      field("symbol", tr("fSymbol"), sym),
      field("qty", tr("fQty"), inp("text", t.qty ?? (f.side === "sell" ? f.preset.qty : ""), { inputmode: "decimal", autocomplete: "off" })),
      field("cost", "", inp("text", t.cost, { inputmode: "decimal", autocomplete: "off", placeholder: "95000, 95k, 1,2tr" })),
      field("fee", "", inp("text", t.fee, { inputmode: "decimal", autocomplete: "off" })),
      field("date", tr("fDate"), inp("date", f.id ? (H.isDay(String(t.date || "")) ? t.date : "") : todayKey(), { max: todayKey() })),
      field("price", tr("fPrice"), inp("text", t.price, { inputmode: "decimal", autocomplete: "off" })),
      field("name", tr("fName"), inp("text", t.name)),
      el("div", "pf-fcalc"),
      el("div", "pf-fbtn", err, no, ok),
    );
    grid.addEventListener("input", () => calcForm());
    grid.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing || e.target.tagName !== "INPUT") return;
      e.preventDefault();
      void submit();
    });
    const tip = tr("fTip").split("Ctrl+K");
    box.replaceChildren(el("h3", "", f.id ? tr("fEditT") : tr("fAddT")), grid, codes, el("p", "pf-hint", tip[0], ...(tip.length > 1 ? [el("kbd", "", "Ctrl"), "+", el("kbd", "", "K"), tip[1]] : [])));
    box.querySelector(".pf-fcalc").id = "pf-f-calc";
    syncForm();
  }

  /**
   * What a box starts with, read back as the same number: 1.234 (a holding of 0.5 + 0.734, a
   * price of 190.125) is one thousand two hundred and thirty-four as typed, so it gets a fourth
   * decimal. Saving a row untouched stored it a thousand times over.
   */
  const asTyped = (value) => (typeof value === "number" && /^(?!0\.)\d+\.\d{3}$/.test(String(value)) ? `${value}0` : String(value));

  /** A number from a box as typed: "95000", "95k", "1,2tr", "1.234,5"; null when empty, NaN when none. */
  const typed = (id) => {
    const t = $(`pf-f-${id}`)?.value.trim() || "";
    return t === "" ? null : host.format?.parseNumber ? host.format.parseNumber(t) ?? NaN : Number(t);
  };

  /** Under the boxes: what the transaction comes to, and a price far from the market's, with the fix. */
  function calcForm() {
    const box = $("pf-f-calc");
    if (!box || !view.form) return;
    const { kind, side } = view.form;
    const cur = kind === "yahoo" || kind === "crypto" ? "USD" : "VND";
    const qty = typed("qty");
    const each = typed("cost");
    const fee = typed("fee") || 0;
    const parts = [];
    if (qty > 0 && each > 0 && side !== "bonus") parts.push(el("span", "money", tr("fAmount", { v: money(qty * each + (side === "sell" ? -fee : fee), cur) })));
    // The market's price of it now, when this page has one (a holding, or a code being typed).
    const sym = ($("pf-f-symbol")?.value || "").trim().toUpperCase();
    const key = sym ? Bk.keyOf({ symbol: sym, source: kind }) : "";
    const q = key ? view.data?.quotes?.[key] : null;
    const market = q && !q.error ? q.price : null;
    if (market) parts.push(el("span", "pf-fm", tr("fMarket", { v: priceText(market, q.currency) })));
    if (market && each > 0 && (side === "buy" || side === "sell")) {
      const ratio = market / each;
      if (ratio > 20 || ratio < 1 / 20) {
        // The thousand or million that brings it near the market's (122 → 122 million a tael).
        const fix = [1e3, 1e6, 1e-3].map((k) => each * k).find((v) => market / v > 0.4 && market / v < 2.5);
        const warn = el("span", "pf-fwarn", tr("fOff", { v: priceText(market, q.currency), fix: fix ? priceText(fix, q.currency) : "?" }));
        if (fix) {
          const b = el("button", "btn small", tr("fUse", { fix: priceText(fix, q.currency) }));
          b.type = "button";
          b.addEventListener("click", () => {
            $("pf-f-cost").value = String(fix);
            calcForm();
          });
          warn.append(" ", b);
        }
        parts.push(warn);
      }
    }
    box.replaceChildren(...parts);
  }

  /** The form's parts that follow the type and market: prices' words and currency, the codes offered. */
  function syncForm() {
    const { kind: k, side } = view.form;
    const cur = k === "yahoo" || k === "crypto" ? "USD" : "₫";
    document.querySelector(".f-cost > span").textContent = tr(side === "sell" ? "fSellAt" : side === "dividend" ? "fDivAt" : "fBuyAt", { cur });
    document.querySelector(".f-fee > span").textContent = tr("fFee", { cur });
    document.querySelector(".f-qty > span").textContent = tr(side === "dividend" ? "fQtyDiv" : "fQty");
    document.querySelector(".f-cost").hidden = side === "bonus";
    document.querySelector(".f-fee").hidden = side === "bonus";
    document.querySelector(".f-price").hidden = !(k === "manual" && side === "buy");
    $("pf-f-symbol").placeholder = typeof PH[k] === "string" ? PH[k] : host.t(PH[k]);
    $("pf-f-qty").placeholder = k === "gold" ? tr("unitTael") : "";
    // Gold's codes, and what is held in this market (to sell, or buy more).
    const held = view.data ? sums(view.data, view.cfg).rows.filter((r) => r.source === k).map((r) => [k === "crypto" ? r.symbol.replace(/-USD$/, "") : r.symbol, r.name]) : [];
    const gold = k === "gold" ? (GOLD_CODES || []).map((c) => [c, GOLD_NAMES[c] ? host.t(GOLD_NAMES[c]) : c]) : [];
    const seen = new Set();
    $("pf-codes").replaceChildren(...[...held, ...gold].filter(([c]) => !seen.has(c) && seen.add(c)).map(([c, n]) => {
      const o = el("option");
      o.value = c;
      o.label = n;
      return o;
    }));
    calcForm();
  }

  async function submit() {
    const f = view.form;
    const v = (id) => $(`pf-f-${id}`).value.trim();
    const num = (id) => typed(id);
    const err = $("pf-f-err");
    // A box said wrong is marked (aria-invalid) and points at the error; the others are cleared.
    for (const n of document.querySelectorAll("#pf-form [aria-invalid]")) {
      n.removeAttribute("aria-invalid");
      n.removeAttribute("aria-describedby");
    }
    err.removeAttribute("title");
    const mark = (id) => {
      const n = $(`pf-f-${id}`);
      if (!n) return;
      n.setAttribute("aria-invalid", "true");
      n.setAttribute("aria-describedby", "pf-f-err");
      n.focus();
    };
    // A number box that holds no number is said, not saved as nothing.
    for (const [id, label] of [["qty", "fQty"], ["cost", "colTxPrice"], ["fee", "colFee"], ["price", "fPrice"]]) {
      if (Number.isNaN(typed(id))) {
        err.textContent = tr("fNum", { field: tr(label).replace(/ \(.*\)$/, ""), text: v(id) });
        return mark(id);
      }
    }
    const { kind, side } = f;
    let symbol = v("symbol");
    if (kind !== "manual") symbol = symbol.toUpperCase();
    const item = { symbol, source: kind, qty: num("qty") };
    if (side !== "buy") item.side = side;
    if (side !== "bonus" && num("cost") > 0) item.cost = num("cost");
    if (side !== "bonus" && num("fee") > 0) item.fee = num("fee");
    if (kind === "manual" && side === "buy" && num("price") > 0) item.price = num("price");
    if (H.isDay(v("date"))) item.date = v("date");
    if (v("name")) item.name = v("name");
    const fail = (key, id, vars) => {
      err.textContent = tr(key, vars);
      mark(id);
    };
    if (!symbol) return fail("fNeedSym", "symbol");
    if (!(item.qty > 0)) return fail("fNeedQty", "qty");
    if (kind === "manual" && side === "buy" && !item.price && !item.cost) return fail("fNeedPrice", "price");
    // A sale of more than was held then: said, not saved (the book would sell only what there was).
    const list = (view.cfg.holdings || []).filter((r) => r.id !== f.id);
    list.push(item);
    if (side === "sell") {
      const key = Bk.keyOf(item);
      const upTo = Bk.txnsOf(list).filter((x) => x.key === key && (!item.date || !x.date || x.date <= item.date));
      const p = Bk.empty();
      let short = null;
      for (const x of upTo) {
        if (x.t === item && x.qty > p.qty + 1e-9) short = p.qty;
        Bk.apply(p, x, null);
      }
      if (short != null) return fail("fTooMany", "qty", { n: qtyText(short) });
    }
    // The table checks it as the host will (a field too long, a date that is none), then saves it.
    const txns = view.state?.txns;
    const why = txns?.check(item);
    if (why) {
      // The table's own words are English and technical: the box is named, the detail is in the tooltip.
      const [field] = why.split(":");
      const id = ["cost", "fee", "price", "date", "name", "symbol"].includes(field) ? field : "qty";
      const label = { cost: "colTxPrice", fee: "colFee", price: "fPrice", date: "fDate", name: "fName", symbol: "fSymbol", qty: "fQty" }[id];
      fail("fBad", id, { field: tr(label).replace(/ \(.*\)$/, "") });
      err.title = why;
      return;
    }
    err.textContent = "";
    try {
      if (f.id) await txns.put(Object.assign({ id: f.id }, item));
      else await txns.insert(item);
      say(tr("saved"));
    } catch (e) {
      err.textContent = tr("notSaved");
      err.title = String(e?.message || e).replace(/^rows\[0\]\./, "");
      return;
    }
    // A typed-in price is that day's price of it: written down now, as a load would.
    if (item.price) writeDown({ [item.date || todayKey()]: { [Bk.keyOf(item)]: item.price } });
    view.form = null;
    draw();
    focusAdd();
  }

  async function removeAt(x, what) {
    if (!(await host.confirm(tr("removeQ", { what }), { ok: tr("removeOk") }))) return;
    try {
      await view.state.txns.remove([x.t.id]);
      say(tr("removed"));
    } catch (e) {
      console.warn("portfolio: not deleted", e);
      say(tr("notDeleted"));
    }
  }

  // ---- Daily report ----

  function drawReport() {
    const tl = view.tl;
    const sumBox = $("pf-sum");
    const box = $("pf-days");
    if (!tl) {
      sumBox.replaceChildren();
      return box.replaceChildren(el("div", "pf-wait", view.data ? tr("loadingH") : tr("loadingP")));
    }
    const days = tl.days;
    if (!days.length) {
      sumBox.replaceChildren();
      return box.replaceChildren(el("div", "pf-wait", tr("noDays")));
    }
    const cur = show();
    const s = H.summary(days);
    const cell = (label, main, sub, cls = "") => el("div", `pf-fig ${cls}`, el("span", "pf-fl", label), el("span", "pf-fv", el("b", "", main), sub ? el("small", "", sub) : ""));
    sumBox.replaceChildren(
      el("div", "pf-sumh", tr("sumFrom", { a: fmtDayLong(s.from), b: fmtDayLong(s.to) })),
      el("div", "pf-sumfigs",
        cell(tr("sumSpan"), el("span", "money", `${money(s.start, cur, { short: true })} → ${money(s.end, cur, { short: true })}`)),
        cell(tr("sumNet"), el("span", "money", signed(s.net, cur, { short: true })), tr("sumNetNote"), tone(s.net)),
        cell(tr("sumMarket"), el("span", "money", signed(s.market, cur, { short: true })), pct(s.returnPct), tone(s.market)),
        cell(tr("sumReal"), el("span", "money", s.realized ? signed(s.realized, cur, { short: true }) : "–"), "", tone(s.realized)),
        cell(tr("sumDays"), `${s.up} / ${s.down}`),
        cell(tr("sumBest"), s.best ? el("span", "money", signed(s.best.change, cur, { short: true })) : "–", s.best ? `${fmtDayShort(s.best.day)} · ${pct(s.best.changePct)}` : "", s.best ? "up" : ""),
        cell(tr("sumWorst"), s.worst ? el("span", "money", signed(s.worst.change, cur, { short: true })) : "–", s.worst ? `${fmtDayShort(s.worst.day)} · ${pct(s.worst.changePct)}` : "", s.worst ? "down" : ""),
      ),
    );
    $("pf-hide").checked = view.hideFlat;
    const today = todayKey();
    const shown = days.map((d, i) => ({ d, i })).reverse().filter(({ d, i }) => !view.hideFlat || i === 0 || d.day === today || Math.abs(d.change) > 1e-9 || d.rows.some((r) => r.moved));
    const head = el("tr", "", ...["colDay", "colValue", "colChange", "colChangeP", "colTotalGain"].map((k, i) => el("th", `r${i}`, tr(k))));
    const rows = [];
    for (const { d, i } of shown.slice(0, 400)) {
      // The day opens with a button in its first cell (aria-expanded); the row's click does the same.
      const open = view.open === d.day;
      const btn = el("button", "pf-daybtn", icon("chevron"), fmtDayLong(d.day));
      btn.type = "button";
      btn.dataset.key = `day:${d.day}`;
      btn.setAttribute("aria-expanded", String(open));
      if (open) btn.setAttribute("aria-controls", `pf-det-${d.day}`);
      const moved = d.rows.some((r) => r.moved) ? el("span", "pf-mv", hide(el("span", "", " •")), el("span", "g-sr", ` (${tr("movedSr")})`)) : "";
      const tr_ = el("tr", `pf-dr${open ? " open" : ""}`,
        el("td", "r0", btn, moved),
        el("td", "r1 money", money(d.value, cur, { short: true })),
        el("td", `r2 ${tone(d.change)}`, el("span", "money", i === 0 ? "–" : signed(d.change, cur, { short: true }))),
        el("td", `r3 ${tone(d.change)}`, i === 0 ? "" : pct(d.changePct)),
        el("td", `r4 ${tone(d.gain)}`, el("span", "", el("span", "money", signed(d.gain, cur, { short: true })), el("small", "", pct(d.gainPct)))),
      );
      tr_.addEventListener("click", () => {
        view.open = view.open === d.day ? null : d.day;
        // Drawn again, the focus stays on this day's button.
        keep(drawReport);
      });
      rows.push(tr_);
      if (view.open === d.day) rows.push(detail(d, i ? days[i - 1] : null, cur));
    }
    box.replaceChildren(el("table", "g-table pf-tbl pf-rep", el("thead", "", head), el("tbody", "", ...rows)));
  }

  /** What each holding did on a day: its price, value and change, a buy or sale that day marked. */
  function detail(d, prev, cur) {
    const items = d.rows.filter((r) => r.held).sort((a, b) => b.value - a.value);
    // The names the holdings table shows (a gold code is named by its shop's list).
    const s = view.data ? sums(view.data, view.cfg) : null;
    const names = new Map(s ? [...s.rows, ...s.closed].map((r) => [r.key, r.name]) : []);
    const ul = el("ul", "pf-det", ...items.map((r) => {
      const was = prev?.rows.find((x) => x.key === r.key);
      const chPct = was?.qty > 0 && was.price ? ((r.price - was.price) / was.price) * 100 : null;
      const src = r.key.slice(0, r.key.indexOf(":"));
      const sw = el("span", "pf-kind");
      sw.style.background = KIND_COLOR[src] || KIND_COLOR.vn;
      const moved = r.moved ? el("small", "pf-mv", ` ${tr(r.qty > (was?.qty || 0) ? "newBuy" : "newSell")}`) : "";
      return el("li", "",
        sw,
        el("span", "pf-dn", nameOf("b", "", names.get(r.key) || r.key.split(":")[1], src, moved), el("small", "", `${qtyText(r.qty)} × `, el("span", "money", money(r.price, cur, { short: true })))),
        el("span", "pf-dv money", money(r.value, cur, { short: true })),
        el("span", `pf-dc ${tone(r.change)}`, el("span", "", el("span", "money", signed(r.change, cur, { short: true })), " ", chPct == null ? "" : pct(chPct))),
      );
    }));
    const td = el("td", "");
    td.colSpan = 5;
    td.append(ul);
    const row = el("tr", "pf-detr", td);
    row.id = `pf-det-${d.day}`;
    return row;
  }

  /** The range's days, newest first, as CSV for a spreadsheet: plain numbers in the shown currency. */
  async function copyCsv() {
    const days = view.tl?.days || [];
    if (!days.length) return;
    const n = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : "");
    const dp = show() === "USD" ? 2 : 0;
    const lines = [["date", "value", "change", "change_pct", "cost", "realized", "gain", "gain_pct"].join(",")];
    for (const d of [...days].reverse()) lines.push([d.day, n(d.value, dp), n(d.change, dp), n(d.changePct, 2), n(d.cost, dp), n(d.realized, dp), n(d.gain, dp), n(d.gainPct, 2)].join(","));
    try {
      await host.clipboard.write(lines.join("\n"));
      say(tr("csvDone", { n: days.length }));
    } catch (e) {
      console.warn("portfolio: not copied", e);
      say(tr("notCopied"));
    }
  }

  return {
    render({ data, config, state, first }) {
      if (first || !view.ready) build();
      const prevCur = view.cfg.currency;
      view.cfg = config || {};
      view.data = data || null;
      view.state = state;
      view.recorded = state?.prices?.value || {};
      if (prevCur !== view.cfg.currency) view.open = null;
      draw();
    },
  };
})();
