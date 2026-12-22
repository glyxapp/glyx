// Shared code of the two built-in AI usage widgets, Claude usage (plugins/glyx.claude-usage) and
// ChatGPT usage (plugins/glyx.chatgpt-usage). Their cards are the same card: the quota bars, the
// rings and the strip one line tall, the week, days and tokens charts with ‹ › to the weeks
// before, today's tokens, the pill, the threshold notifications and the history kept in states;
// and their Details panel (drawPanel, styled by ai-usage.css, which the pages link after their own).
// What differs is the product: its name, mark and strings, what the `show` option defaults to, and
// Claude's sign-in, renewal and estimate, which stay in each widget's main.js.
//
// This is not part of the `host` API (sdk/glyx-sdk.d.ts) and is not promised to third-party
// plugins: it may change with those two widgets at any time. The two pages load it with
// <script src="/_sdk/ai-usage.js"></script> between /_sdk/glyx-sdk.js and their main.js, and it
// adds one global, GlyxAiUsage, and nothing to `host`.
//
// It reads no widget's strings from a global. Whatever writes text takes the widget's translator,
// `T(key, vars)`, made over GlyxAiUsage.STR (the strings both widgets share) and the widget's own
// table, which must hold the product's keys the shared code asks for: notFound, todayHint,
// noneToday, cacheReadHint, tokensChartHint, quotaAt, quotaLeft, pillLine and pillOld.
(() => {
  /** The strings both cards say the same; a widget's table spreads these and adds its own. */
  const STR = {
    now: { en: "now", vi: "vừa xong" },
    minsAgo: { en: "{n}m ago", vi: "{n} phút trước" },
    hoursAgo: { en: "{n}h ago", vi: "{n} giờ trước" },
    daysAgo: { en: "{n}d ago", vi: "{n} ngày trước" },
    inM: { en: "in {m}m", vi: "sau {m} phút" },
    inHM: { en: "in {h}h {m}m", vi: "sau {h} giờ {m} phút" },
    inDH: { en: "in {d}d {h}h", vi: "sau {d} ngày {h} giờ" },
    used: { en: "used", vi: "đã dùng" },
    left: { en: "left", vi: "còn lại" },
    long5h: { en: "5-hour", vi: "5 giờ" },
    long7d: { en: "Weekly", vi: "Tuần" },
    usedLeft: { en: "{used}% used, {left}% left", vi: "Đã dùng {used}%, còn {left}%" },
    passedTick: { en: "{p}% of the {kind} window has passed (the tick on the bar)", vi: "Đã qua {p}% khung {kind} (vạch trên thanh)" },
    resetsIn: { en: "Resets {when}, {in}", vi: "Đặt lại {when}, {in}" },
    runsOutAt: { en: "At this pace it runs out {when}", vi: "Với tốc độ này sẽ hết lúc {when}" },
    reset: { en: "reset", vi: "đã đặt lại" },
    resets: { en: "resets {when}", vi: "đặt lại {when}" },
    updated: { en: "updated {ago}", vi: "cập nhật {ago}" },
    limit: { en: "limit reached", vi: "đã hết hạn mức" },
    runsOut: { en: "runs out {when}", vi: "hết lúc {when}" },
    onPace: { en: "on pace", vi: "đủ dùng" },
    passedWeek: { en: "{p}% of the week passed", vi: "Đã qua {p}% tuần" },
    passedWindow: { en: "{p}% of the {kind} window passed", vi: "Đã qua {p}% khung {kind}" },
    nUsed: { en: "{n}% used", vi: "đã dùng {n}%" },
    nLeft: { en: "{n}% left", vi: "còn {n}%" },
    input: { en: "Input", vi: "Đầu vào" },
    output: { en: "Output", vi: "Đầu ra" },
    cacheWrite: { en: "Cache write", vi: "Ghi cache" },
    cacheRead: { en: "Cache read", vi: "Đọc cache" },
    tokensToday: { en: "tokens today", vi: "token hôm nay" },
    noDataYet: { en: "no data yet", vi: "chưa có dữ liệu" },
    exact: { en: "% {word} · exact · {ago}", vi: "% {word} · chuẩn · {ago}" },
    checking: { en: "checking…", vi: "đang kiểm tra…" },
    justNow: { en: "just now", vi: "vừa xong" },
    checkedAgo: { en: "checked {n} s ago", vi: "đã kiểm tra {n} giây trước" },
    checkedHint: { en: "On refresh, the numbers are fetched at most every 15 s; these are from {n} s ago", vi: "Khi làm mới, số liệu được lấy tối đa 15 giây một lần; số này từ {n} giây trước" },
    loadFailedWhy: { en: "Couldn't load quota: {why}", vi: "Không tải được hạn mức: {why}" },
    pillReset: { en: " · resets {when}", vi: " · đặt lại {when}" },
    passed: { en: "Passed {n}% used", vi: "Đã dùng quá {n}%" },
    alertReset: { en: ", resets {in} ({when})", vi: ", đặt lại {in} ({when})" },
    evenPace: { en: "even pace", vi: "dùng đều" },
    weekChartHint: { en: "Used since the reset (the line), the even pace from 0 to 100% (dashed) and where the pace so far leads (dotted)", vi: "Đã dùng từ lúc đặt lại (đường liền), mức dùng đều từ 0 tới 100% (nét đứt) và tốc độ hiện tại sẽ dẫn tới đâu (chấm)" },
    weekChartLeftHint: { en: "Left since the reset (the line), the even pace from 100% to 0 (dashed) and where the pace so far leads (dotted)", vi: "Còn lại từ lúc đặt lại (đường liền), mức dùng đều từ 100% về 0 (nét đứt) và tốc độ hiện tại sẽ dẫn tới đâu (chấm)" },
    chart_week: { en: "Week", vi: "Tuần" },
    chart_days: { en: "% / day", vi: "% / ngày" },
    chart_tokens: { en: "Tokens", vi: "Token" },
    daysChartHint: { en: "How much of the weekly quota each day used, from the readings Glyx took (between two readings it is spread evenly); dashed, an even share of the week", vi: "Mỗi ngày dùng bao nhiêu hạn mức tuần, theo các lần Glyx đọc số (giữa hai lần đọc thì chia đều); nét đứt là phần đều của tuần" },
    dayUsed: { en: "{day}: {n}% of the week", vi: "{day}: {n}% của tuần" },
    evenShare: { en: "even {n}%", vi: "đều {n}%" },
    weekTotal: { en: "{n} · 7 days", vi: "{n} · 7 ngày" },
    elsewhereOne: { en: "+ {n} on {name}", vi: "+ {n} ở {name}" },
    elsewhereMany: { en: "+ {n} on {count} other computers", vi: "+ {n} ở {count} máy khác" },
    earlier: { en: "Earlier", vi: "Trước đó" },
    later: { en: "Later (double-click: now)", vi: "Sau đó (bấm đúp: hiện tại)" },
    noWeekBefore: { en: "No earlier week yet: each week is kept from now on, once its quota resets", vi: "Chưa có tuần trước: từ nay mỗi tuần được giữ lại khi hạn mức đặt lại" },
    noDayBefore: { en: "No earlier days: none kept before these", vi: "Không có ngày nào trước đó được giữ" },
    pastWeekHint: { en: "A past week: what was used from its reset (the line) and the even pace (dashed)", vi: "Một tuần đã qua: đã dùng từ lúc đặt lại (đường liền) và mức dùng đều (nét đứt)" },
    pastWeekLeftHint: { en: "A past week: what was left from its reset (the line) and the even pace (dashed)", vi: "Một tuần đã qua: còn lại từ lúc đặt lại (đường liền) và mức dùng đều (nét đứt)" },
    weekEnded: { en: "{range}, ended at {n}% used", vi: "{range}, kết thúc ở {n}% đã dùng" },
    dblHint: { en: "Double-click the card for its details", vi: "Bấm đúp vào thẻ để xem chi tiết" },
    // The panel (host.openPanel("detail")): everything the card has, at full size, and more days.
    pnQuota: { en: "Quota", vi: "Hạn mức" },
    pnResets: { en: "Resets", vi: "Đặt lại" },
    pnPassed: { en: "Window passed", vi: "Đã qua của khung" },
    pnPace: { en: "Pace", vi: "Tốc độ" },
    pnUsedRow: { en: "Used", vi: "Đã dùng" },
    pnLeftRow: { en: "Left", vi: "Còn lại" },
    pnWeekHead: { en: "Weekly quota", vi: "Hạn mức tuần" },
    pnDaysHead: { en: "Used per day", vi: "Đã dùng mỗi ngày" },
    pnTokensHead: { en: "Tokens per day", vi: "Token mỗi ngày" },
    pnTokensTotal: { en: "{n} in {count} days", vi: "{n} trong {count} ngày" },
    pnNoTokens: { en: "No tokens on these days", vi: "Không có token trong những ngày này" },
    pnSplitHead: { en: "By kind", vi: "Theo loại" },
    pnShare: { en: "{n}% of the total", vi: "{n}% tổng" },
    pnNotInTotal: { en: "not in the total", vi: "không tính vào tổng" },
    pnCacheReadGone: { en: "Not known for days whose logs are gone: only the tokens counted are kept", vi: "Không rõ với những ngày đã mất log: chỉ giữ lại số token đã đếm" },
    pnComputersHead: { en: "Computers", vi: "Các máy" },
    pnThisComputer: { en: "This computer", vi: "Máy này" },
    pnComputersHint: { en: "Tokens each of your computers counted on the same days (synced); the quota is the account's, the same on each", vi: "Token mỗi máy của bạn đếm trong cùng những ngày (đã đồng bộ); hạn mức là của tài khoản, máy nào cũng như nhau" },
    pnPastWeeks: { en: "Past weeks", vi: "Các tuần trước" },
    pnWeekCol: { en: "Week", vi: "Tuần" },
    pnEndedCol: { en: "Used at its end", vi: "Đã dùng khi hết tuần" },
    pnFrom: { en: "from {name}", vi: "từ {name}" },
    pnNone: { en: "Nothing read yet", vi: "Chưa đọc được gì" },
  };

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
    node.append(...children.filter((c) => c != null && c !== false));
    return node;
  }

  function tokens(n) {
    const one = (x) => x.toLocaleString(host.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    if (n >= 1e9) return `${one(n / 1e9)}B`;
    if (n >= 1e6) return `${one(n / 1e6)}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
    return String(Math.round(n));
  }

  /** "now", "12m ago", "3h ago", "2d ago" of `epoch` (seconds), in the widget's words. */
  function ago(T, epoch) {
    const s = Date.now() / 1000 - epoch;
    if (s < 90) return T("now");
    if (s < 3600) return T("minsAgo", { n: Math.round(s / 60) });
    if (s < 86400) return T("hoursAgo", { n: Math.round(s / 3600) });
    return T("daysAgo", { n: Math.round(s / 86400) });
  }

  /** The day of `t` in the user's time zone (Settings), as "2026-10-31". */
  const dayOf = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(t);

  /** The user's time zone as Date.getTimezoneOffset gives it (UTC minus local, in minutes), for "today". */
  function tzOffset(at = Date.now()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: host.timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
      .formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Math.round((Math.floor(at / 60000) * 60000 - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)) / 60000);
  }

  /** Reset time: "16:20" today, otherwise a weekday such as "Mon 09:00". */
  function resetLabel(epoch) {
    if (!epoch) return "";
    const d = new Date(epoch * 1000);
    const time = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: host.timeZone }).format(d);
    return dayOf(d) === dayOf(new Date()) ? time : `${new Intl.DateTimeFormat(host.locale, { weekday: "short", timeZone: host.timeZone }).format(d)} ${time}`;
  }

  /** "in 42m", "in 1h 12m", "in 4d 4h", in the widget's words. */
  function countdown(T, epoch) {
    const mins = Math.max(0, Math.round((epoch * 1000 - Date.now()) / 60000));
    if (mins < 60) return T("inM", { m: mins });
    if (mins < 1440) return T("inHM", { h: Math.floor(mins / 60), m: mins % 60 });
    return T("inDH", { d: Math.floor(mins / 1440), h: Math.floor((mins % 1440) / 60) });
  }

  const pct = (n) => Math.min(100, Math.max(0, n));

  /** A window's length in seconds from its kind: "5h", "7d", "90m". */
  function windowSecs(kind) {
    const m = /^(\d+)([mhd])$/.exec(kind || "");
    return m ? Number(m[1]) * { m: 60, h: 3600, d: 86400 }[m[2]] : 0;
  }

  /** How much of the window has passed, in percent; null without a reset time. */
  function elapsed(w) {
    const len = windowSecs(w.kind);
    if (!len || !w.resetsAt || w.rolledOver) return null;
    return pct(100 - ((w.resetsAt - Date.now() / 1000) / len) * 100);
  }

  /** When the quota runs out at the pace so far, when that comes before its reset. */
  function runsOut(w) {
    const t = elapsed(w);
    if (t == null || t < 10 || w.usedPct == null || w.usedPct < 5 || w.usedPct >= 100) return null;
    const now = Date.now() / 1000;
    const start = w.resetsAt - windowSecs(w.kind);
    const at = now + ((100 - w.usedPct) * (now - start)) / w.usedPct;
    return at < w.resetsAt ? at : null;
  }

  const quotaLevel = (pct) => (pct >= 95 ? "error" : pct >= 80 ? "warn" : "ok");

  /** Exact numbers older than this show "8h ago" instead of the reset time. */
  const STALE_SECS = 15 * 60;
  const isStale = (w) => w.source === "server" && w.asOf && Date.now() / 1000 - w.asOf > STALE_SECS;

  /** The local midnights between `start` and `end`, and the parts of days they cut it into. */
  function dayParts(start, end) {
    const days = [];
    const d = new Date(start * 1000);
    d.setHours(24, 0, 0, 0);
    for (; d.getTime() / 1000 < end; d.setDate(d.getDate() + 1)) days.push(d.getTime() / 1000);
    return { days, bounds: [start, ...days, end] };
  }

  /** The weekly window when it has a reset time: the week and the days charts follow it. */
  const weekWindow = (p) => p.windows.find((x) => x.kind === "7d" && x.usedPct != null && x.resetsAt && !x.rolledOver);

  /** Two reset times this close are one window (the quota API's can move by a second or a minute). */
  function sameReset(a, b, kind) {
    return a != null && b != null && Math.abs(a - b) < Math.min(3600, windowSecs(kind) / 5);
  }

  /**
   * The readings of window `w` kept in the state `history` since its reset, with 0 at the reset
   * and the reading of now at the end (none kept yet: a straight line between them).
   */
  function readings(w, hist, start, now) {
    const h = hist?.[w.kind];
    const kept = h && sameReset(h.reset, w.resetsAt, w.kind) ? h.pts.filter(([t]) => t > start && t < now) : [];
    return [[start, 0], ...kept, [now, w.usedPct]];
  }

  /**
   * A week ended, as the state `weeks` keeps it ({ [reset]: { pts: [[minutes since its start, %]] } }):
   * the last reading of every 2 hours, without the middle of a run that did not move: at most 1.2 KB
   * a week, so the 520 kept (manifest, 10 years) stay under the 1 MB of a state. Null when nothing of it was read.
   */
  function compactWeek(h, len) {
    const start = h.reset - len;
    const hours = new Map();
    for (const [t, v] of h.pts) if (t > start && t <= h.reset) hours.set(Math.floor((t - start) / 7200), [Math.round((t - start) / 60), v]);
    const all = [...hours.values()];
    const pts = all.filter(([, v], i) => i === 0 || i === all.length - 1 || v !== all[i - 1][1] || v !== all[i + 1][1]);
    return pts.length ? { pts } : null;
  }

  /** "3 – 10 Nov", the days from `start` to `end` (epoch seconds), `end` not counted. */
  function rangeLabel(start, end) {
    const fmt = new Intl.DateTimeFormat(host.locale, { month: "short", day: "numeric", timeZone: host.timeZone });
    const a = new Date(start * 1000), b = new Date((end - 60) * 1000);
    return typeof fmt.formatRange === "function" ? fmt.formatRange(a, b) : `${fmt.format(a)} – ${fmt.format(b)}`;
  }

  /** The weeks kept in the state `weeks`, newest first, without the one still going. */
  function pastWeeks(weeks, w) {
    return Object.entries(weeks || {})
      .map(([reset, entry]) => [Number(reset), entry])
      .filter(([reset, entry]) => reset > 0 && entry?.pts?.length && !(w && sameReset(reset, w.resetsAt, "7d")))
      .sort((a, b) => b[0] - a[0]);
  }

  /** A past week of the state `weeks`, as the week and the days charts draw it (its readings, flat from the last one to its reset). */
  function pastWeek(T, reset, entry) {
    const len = windowSecs("7d"), start = reset - len;
    const kept = entry.pts.map(([m, v]) => [start + m * 60, v]);
    const used = kept.at(-1)?.[1] ?? 0;
    const range = rangeLabel(start, reset);
    return { w: null, len, start, end: reset, now: reset, used, pts: [[start, 0], ...kept, [reset, used]], cls: quotaLevel(used), range, info: T("weekEnded", { range, n: Math.round(used) }) };
  }

  /** The tokens of a day kept in the state `days` ({ "2026-11-10": { f, i, o, w } }), by their fields in `p.days`. */
  const DAY_FIELDS = [["f", "freshTokens"], ["i", "inputTokens"], ["o", "outputTokens"], ["w", "cacheWriteTokens"]];

  /** The day `n` days after "2026-11-10" (n may be negative), as such a key. */
  function addDays(key, n) {
    return new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  }

  /**
   * The 7 days of the tokens chart, `back` weeks before the last 7: each as `p.days` gives one, from
   * the reading when it is in it, else from the state `days`. `more`: an earlier day is kept.
   * `elsewhere`: what each of the user's other computers counted over the same days, [name, tokens],
   * of those that counted any (`others`: their copies of `days`, which each computer keeps its
   * own of and Glyx syncs for the others to read, docs/sync.md §6.1).
   */
  function tokenDays(p, kept, back, others) {
    const live = new Map((p.days || []).map((d) => [dayOf(new Date((d.start + 43200) * 1000)), d]));
    const last = addDays(dayOf(new Date()), -7 * back);
    const keys = Array.from({ length: 7 }, (_, i) => addDays(last, i - 6));
    const elsewhere = (others || []).map((d) => [d.name || "?", keys.reduce((a, k) => a + (d.value?.[k]?.f || 0), 0)]).filter(([, n]) => n > 0);
    const days = keys.map((key) => {
      if (live.has(key)) return live.get(key);
      const row = kept?.[key] || {};
      return { start: midnight(key), ...Object.fromEntries(DAY_FIELDS.map(([k, f]) => [f, row[k] || 0])) };
    });
    const first = addDays(last, -6);
    const more = Object.keys(kept || {}).some((k) => k < first) || [...live.keys()].some((k) => k < first);
    // To the start of the day after: a day of 23 or 25 hours, as summer time starts or ends.
    return { days, more, elsewhere, range: rangeLabel(days[0].start, midnight(addDays(dayOf(new Date((days[6].start + 43200) * 1000)), 1))) };
  }

  /**
   * The start of day `key` ("2026-11-03") in the user's time zone, in epoch seconds: at that day's
   * own offset, not today's, so a day across a change of summer time starts at its midnight.
   */
  function midnight(key) {
    const utc = Date.parse(`${key}T00:00:00Z`);
    const guess = utc + tzOffset(utc) * 60000;
    return utc / 1000 + tzOffset(guess) * 60;
  }

  /** Days of the panel's tokens chart: the days the host sends (DAYS_SENT in svc/ai_usage/mod.rs). */
  const PANEL_DAYS = 35;

  /**
   * The `n` days of the panel's tokens chart, `back` pages of them before the last: each from the
   * reading when it has the day and counted at least what is kept (a log gone counts less), else
   * from the state `days`, which keeps no cache reads: `cacheReadTokens` is then null (not known)
   * for a day with tokens. `more`: an earlier day is kept.
   */
  function panelDays(p, kept, back, n = PANEL_DAYS) {
    const live = new Map((p.days || []).map((d) => [dayOf(new Date((d.start + 43200) * 1000)), d]));
    const last = addDays(dayOf(new Date()), -n * back);
    const keys = Array.from({ length: n }, (_, i) => addDays(last, i - (n - 1)));
    const days = keys.map((key) => {
      const d = live.get(key), row = kept?.[key];
      if (d && (d.freshTokens || 0) >= (row?.f || 0)) {
        return { key, start: d.start, freshTokens: d.freshTokens || 0, inputTokens: d.inputTokens || 0, outputTokens: d.outputTokens || 0, cacheWriteTokens: d.cacheWriteTokens || 0, cacheReadTokens: d.cacheReadTokens ?? null };
      }
      const f = row?.f || 0;
      return { key, start: midnight(key), freshTokens: f, inputTokens: row?.i || 0, outputTokens: row?.o || 0, cacheWriteTokens: row?.w || 0, cacheReadTokens: f ? null : 0 };
    });
    const first = keys[0];
    const more = Object.keys(kept || {}).some((k) => k < first) || [...live.keys()].some((k) => k < first);
    return { days, more, range: rangeLabel(days[0].start, midnight(addDays(last, 1))) };
  }

  /** The tokens of `days` by kind; `cacheRead` is null when a day with tokens has none known. */
  function splitOf(days) {
    const add = (f) => days.reduce((a, d) => a + (d[f] || 0), 0);
    const known = days.every((d) => d.cacheReadTokens != null || !d.freshTokens);
    return { fresh: add("freshTokens"), input: add("inputTokens"), output: add("outputTokens"), cacheWrite: add("cacheWriteTokens"), cacheRead: known ? add("cacheReadTokens") : null };
  }

  /** What each of the other computers (`others`, their copies of the state `days`) counted on `days`, [name, tokens], those with any. */
  function computersOf(others, days) {
    return (others || []).map((d) => [d.name || "?", days.reduce((a, x) => a + (d.value?.[x.key]?.f || 0), 0)]).filter(([, n]) => n > 0);
  }

  /**
   * The weeks of the state `weeks` for the panel's list, newest first: this computer's, then any
   * week only another computer kept (`others`, their copies), named by it. Not the week still going.
   */
  function weekList(mine, others, w) {
    const out = pastWeeks(mine, w).map(([reset, entry]) => ({ reset, entry, from: null }));
    for (const d of others || []) {
      for (const [reset, entry] of pastWeeks(d.value, w)) {
        if (!out.some((x) => sameReset(x.reset, reset, "7d"))) out.push({ reset, entry, from: d.name || "?" });
      }
    }
    return out.sort((a, b) => b.reset - a.reset);
  }

  /** The kinds of tokens counted, in series colours apart from the bars' accent and the ok / warn of the pace. */
  const KINDS = [["input", "inputTokens", 6], ["output", "outputTokens", 4], ["cacheWrite", "cacheWriteTokens", 5]];

  /**
   * Keeps the readings of each window in the state `history` ({ [kind]: { reset, pts: [[t, %]] } }),
   * for the week chart: one every 10 minutes, or sooner when it moved a point; a new reset starts
   * over, the week that ended kept first in the state `weeks` (compactWeek). Exact numbers only, and
   * not old ones.
   */
  async function record(p, hist, weeks) {
    const t = Math.round(Date.now() / 1000);
    const fresh = p.windows.filter((w) => w.usedPct != null && w.resetsAt && !w.rolledOver && w.source === "server" && !isStale(w));
    const w7 = fresh.find((w) => w.kind === "7d");
    const old = hist.value?.["7d"];
    if (weeks && w7 && old?.pts?.length && w7.resetsAt - old.reset > 86400 && !weeks.value?.[old.reset]) {
      const entry = compactWeek(old, windowSecs("7d"));
      if (entry) await weeks.patch({ [old.reset]: entry });
    }
    const next = (seen) => {
      let out = null;
      for (const w of fresh) {
        const h = sameReset(seen?.[w.kind]?.reset, w.resetsAt, w.kind) ? seen[w.kind] : { reset: w.resetsAt, pts: [] };
        const last = h.pts.at(-1);
        const v = Math.round(w.usedPct * 10) / 10;
        if (last && t - last[0] < 600 && Math.abs(v - last[1]) < 1) continue;
        out ??= { ...(seen || {}) };
        // A whole week at one every 10 minutes.
        out[w.kind] = { reset: w.resetsAt, pts: [...h.pts, [t, v]].slice(-1100) };
      }
      return out;
    };
    if (!fresh.length || !next(hist.value)) return;
    await hist.update((seen) => next(seen) || seen);
  }

  /**
   * Keeps the tokens of each day in the state `days`, as the CLIs do not keep their logs for good
   * (Claude Code deletes them after 30 days by default, Codex keeps them a while) and a reading
   * holds 7 days; 3660 days (manifest, 10 years) are some 250 KB. A day only grows: one read lower
   * than kept is a log gone or not read, not tokens undone. Days without tokens are not kept.
   */
  async function recordDays(p, kept) {
    const out = {};
    for (const d of p.days || []) {
      const row = Object.fromEntries(DAY_FIELDS.map(([k, f]) => [k, d[f] || 0]));
      const key = dayOf(new Date((d.start + 43200) * 1000));
      if (row.f > (kept.value?.[key]?.f || 0)) out[key] = row;
    }
    if (Object.keys(out).length) await kept.patch(out);
  }

  /**
   * Windows notification when a quota window passes one of the `alertAt` thresholds, once per
   * threshold per window: what was reported is kept with the window's reset time, and a new reset
   * (or usage falling well back, for windows without one) starts over.
   */
  const alertSteps = (cfg) => String(cfg.alertAt ?? "")
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => n > 0 && n <= 100)
    .sort((a, b) => a - b);

  /**
   * What was reported of each window (`seen`, the state `alerts`: { [kind]: { reset, at } }) after
   * this reading: the windows to notify of, and whether anything changed.
   */
  function alertsAfter(seen, p, steps) {
    const next = { ...(seen || {}) };
    const told = [];
    let changed = false;
    for (const w of p.windows) {
      if (w.usedPct == null || w.rolledOver || isStale(w)) continue;
      let s = next[w.kind];
      // The same window while its reset is the same one: the API's moves by a second or a minute
      // between readings (sameReset), and compared exactly each such move told "at 85 %" again.
      const same = s && (s.reset == null && w.resetsAt == null ? true : sameReset(s.reset, w.resetsAt, w.kind));
      if (!same || w.usedPct < s.at - 20) {
        s = { reset: w.resetsAt ?? null, at: 0 };
        changed = true;
      }
      const hit = steps.filter((t) => w.usedPct >= t).pop();
      if (hit && hit > s.at) {
        s = { ...s, at: hit };
        told.push([w, hit]);
        changed = true;
      }
      next[w.kind] = s;
    }
    return { next, told, changed };
  }

  /**
   * A reading as the host would report it now (SourceDef.revive): a window past its reset is back
   * to zero (ai_usage.rs), and today's tokens of another day are left out. Exact numbers older than
   * STALE_SECS are greyed with their age where they are drawn. The host keeps the last reading, so
   * it is drawn at once on start while the first one of this run comes.
   */
  function revive(snap, { at, now }) {
    const t = now.getTime() / 1000;
    const old = at != null && dayOf(at) !== dayOf(now);
    const providers = (snap.providers || []).map((p) => ({
      ...p,
      windows: p.windows.map((w) => (w.usedPct != null && w.resetsAt && w.resetsAt <= t ? { ...w, usedPct: 0, resetsAt: null, rolledOver: true } : w)),
      today: old ? null : p.today,
    }));
    return { ...snap, providers };
  }

  /** An arrow of ‹ ›, drawn so it is as clear as the text beside it at any size. */
  function chevron(d) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 10 10");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }

  /**
   * The card of one product: draws into the page's #glance, #quota, #burn and #today, keeps the
   * history in the widget's states, and makes the widget (host.widget). Returns `{ widget }`, the
   * handle host.widget gave. What the product decides comes in `opts`:
   *
   * - `T`: the widget's translator, over GlyxAiUsage.STR and its own strings.
   * - `id`: the provider in the aiUsage snapshot ("claude", "codex"), also the prefix of its
   *   `<id>CheckedAt` (svc/ai_usage/mod.rs).
   * - `name`: what the card calls it ("Claude").
   * - `show`: the `show` option's default, "used" or "left": what the product's own app shows.
   * - `icon`: the mark for the pill (host.widget icons); `mark`, the page's when it is drawn in
   *   another colour.
   * - `args`, `fault`: the source's (SourceDef), for what the product asks of the host and the
   *   error it reports.
   * - `plain(w)`: `{ value, title }` of a window without a percentage.
   * - `glanceWhy(p, snap)`: the glance's message when no window has a percentage.
   * - `glanceAction(p, snap)`: a small button (or link) for the glance, made anew each call, or
   *   null: one line tall the card shows only the glance, so a way out such as Sign in that
   *   `extra` puts under the quota rows would not be seen there.
   * - `estimate(w)`: the source line of a window not read from the product's server; without
   *   it, every window reads as exact.
   * - `noneTodayHint()`: the tooltip of "no sessions today", if any.
   * - `extra(p, snap)`: a node under the quota rows, if any; `afterDraw(p, snap)`, run after each
   *   draw.
   * - `onData(ctx, p)`, `onRender(ctx)`: run first in the widget's onData and render.
   */
  function card(opts) {
    const { T } = opts;
    /** The provider of this card in a snapshot. */
    const provider = (snap) => snap?.providers?.find((x) => x.id === opts.id) || null;

    /**
     * The `resetFormat` option: when a window resets as a time ("Tue 23:00"), a countdown ("in 1d
     * 7h"), or both. Where there is room for one (the rings, the strip, the pill), both is the time.
     */
    let resetFmt = "both";
    function whenReset(epoch) {
      if (resetFmt === "countdown") return countdown(T, epoch);
      if (resetFmt === "clock") return resetLabel(epoch);
      return `${resetLabel(epoch)} · ${countdown(T, epoch)}`;
    }
    const resetShort = (epoch) => (resetFmt === "countdown" ? countdown(T, epoch) : resetLabel(epoch));

    /**
     * The `show` option: what is used of each quota or what is left ("82% left"), in the
     * numbers, bars and pills; the default (`opts.show`) is what the product's app shows.
     * Warnings follow what is used.
     */
    let showLeft = opts.show === "left";
    const shown = (w) => (showLeft ? 100 - w.usedPct : w.usedPct);
    const word = () => T(showLeft ? "left" : "used");

    const LONG = { "5h": "long5h", "7d": "long7d" };
    const long = (kind) => (LONG[kind] ? T(LONG[kind]) : kind);

    /** Alert thresholds in percent used, from the `alertAt` option; notches on the bars. */
    let marks = [];

    /** The bar: the fill, the threshold notches, and a tick for the time passed in the window. */
    function track(w, notches = true, anim = null) {
      const fill = el("i", { "data-anim": anim });
      fill.style.width = `${pct(shown(w))}%`;
      const node = el("div", { class: "track" });
      const at = (n) => `${showLeft ? 100 - n : n}%`;
      // The notches over the fill, a gap in the bar: what is left shrinks toward them from the right.
      node.append(fill);
      if (notches) for (const m of marks) node.append(Object.assign(el("s"), { style: `left:${at(m)}` }));
      const t = elapsed(w);
      if (t != null && notches) node.append(Object.assign(el("u"), { style: `left:${at(t)}` }));
      return node;
    }

    /** The colour of a window: ok, warn or error by what is used, and stale when it is old. */
    const level = (w) => `${quotaLevel(w.usedPct)}${isStale(w) ? " stale" : ""}`;

    /** "42%" with a smaller % sign. */
    const percent = (w) => [String(Math.round(shown(w))), el("small", {}, "%")];

    function windowTitle(w) {
      const t = elapsed(w);
      const out = runsOut(w);
      return [
        T("usedLeft", { used: Math.round(w.usedPct), left: Math.round(100 - w.usedPct) }),
        t != null ? T("passedTick", { p: Math.round(t), kind: w.kind }) : null,
        w.resetsAt && !w.rolledOver ? T("resetsIn", { when: resetLabel(w.resetsAt), in: countdown(T, w.resetsAt) }) : null,
        out ? T("runsOutAt", { when: resetLabel(out) }) : null,
      ].filter(Boolean).join("\n");
    }

    function windowRow(w) {
      if (w.usedPct == null) {
        const { value, title } = opts.plain(w);
        return el("div", { class: "q plain", title }, el("span", { class: "k" }, long(w.kind)), el("b", { class: "v" }, value));
      }
      const reset = w.rolledOver ? T("reset") : w.resetsAt ? T("resets", { when: whenReset(w.resetsAt) }) : "";
      const out = runsOut(w);
      // Taller cards show the reset and the pace under the bar in place of the reset beside the name.
      const [paceCls, paceText] = isStale(w) ? ["", T("updated", { ago: ago(T, w.asOf) })]
        : w.usedPct >= 100 ? ["err", T("limit")]
        : out ? ["warn", T("runsOut", { when: resetLabel(out) })] : ["ok", T("onPace")];
      const pace = w.rolledOver || !w.resetsAt ? null : el("div", { class: "pace", "data-keep": "1" },
        el("span", {}, reset), el("span", { class: paceCls }, paceText));
      // A tall card with one window: how much of it has passed (the tick), and the other number.
      const t = elapsed(w);
      const pass = el("div", { class: "pass", "data-keep": "0" },
        el("span", {}, t == null ? "" : w.kind === "7d" ? T("passedWeek", { p: Math.round(t) }) : T("passedWindow", { p: Math.round(t), kind: w.kind })),
        el("span", {}, showLeft ? T("nUsed", { n: Math.round(w.usedPct) }) : T("nLeft", { n: Math.round(100 - w.usedPct) })));
      return el("div", { class: `q ${level(w)}`, title: windowTitle(w) },
        el("span", { class: "k" }, long(w.kind)), el("small", { class: "r" }, reset),
        el("b", { class: "v", "data-anim": `q-${w.kind}` }, ...percent(w)), track(w, true, `q-${w.kind}-bar`), pace, pass);
    }

    /** What the chart under the bars shows (the `chart` option, also in the ⋯ menu). */
    const CHARTS = ["week", "days", "tokens"];
    let chartMode = "week";

    /** A day's name, "M", in the middle of each part of a day; a part under 40% of a day is left unnamed. */
    function dayLabels(bounds, X) {
      const today = dayOf(new Date());
      return bounds.slice(0, -1).map((t, i) => {
        if (bounds[i + 1] - t < 0.4 * 86400) return null;
        const at = new Date(((t + bounds[i + 1]) / 2) * 1000);
        return el("span", { class: dayOf(at) === today ? "on" : null, style: `left:${X((t + bounds[i + 1]) / 2)}%` },
          new Intl.DateTimeFormat(host.locale, { weekday: "narrow", timeZone: host.timeZone }).format(at));
      });
    }

    /** How far back the chart is: 0 the week (or the 7 days) of now, 1 the one before, and so on. Not kept. */
    let back = 0;

    /**
     * What the week and the days charts draw: window `w` so far (live, with the pace and the dot of
     * now), or a past week of the state `weeks` (pastWeek).
     */
    function liveWeek(w, hist) {
      const len = windowSecs(w.kind), end = w.resetsAt, start = end - len, now = Math.min(Date.now() / 1000, end);
      return { w, len, start, end, now, used: w.usedPct, pts: readings(w, hist, start, now), cls: level(w), info: windowTitle(w) };
    }

    /**
     * The week so far, or a past one: what is used from the reset (what is left, per the `show`
     * option), the even pace, where the pace so far leads (now only), and the days.
     */
    function weekChart(s) {
      const { len, start, end, now, pts } = s;
      const X = (t) => (((t - start) / len) * 100).toFixed(2);
      // `v` is what is used; left, the line runs down from the top.
      const Y = (v) => (showLeft ? pct(v) : 100 - pct(v)).toFixed(2);
      const line = pts.map(([t, v]) => `${X(t)},${Y(v)}`).join(" ");
      const NS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      const add = (tag, attrs) => {
        const node = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        svg.append(node);
      };
      const { days, bounds } = dayParts(start, end);
      for (const t of days) add("line", { class: "b-day", x1: X(t), x2: X(t), y1: 0, y2: 100 });
      add("line", { class: "b-even", x1: 0, y1: Y(0), x2: 100, y2: Y(100) });
      add("polygon", { class: "b-area", points: `0,100 ${line} ${X(now)},100` });
      const plot = [svg];
      if (s.w) {
        // At the pace so far: to 100% when it runs out first, else to the reset.
        const out = runsOut(s.w);
        const used = now - start > 0 ? s.used / (now - start) : 0;
        const [pt, pv] = out ? [out, 100] : [end, Math.min(100, s.used + used * (end - now))];
        if (s.used < 100) add("polyline", { class: "b-proj", points: `${X(now)},${Y(s.used)} ${X(pt)},${Y(pv)}` });
        plot.push(el("i", { class: "b-now", style: `left:${X(now)}%;top:${Y(s.used)}%` }));
      }
      add("polyline", { class: "b-line", points: line });
      const hint = s.w ? (showLeft ? "weekChartLeftHint" : "weekChartHint") : (showLeft ? "pastWeekLeftHint" : "pastWeekHint");
      return {
        cls: s.cls,
        title: `${T(hint)}\n${s.info}`,
        legend: s.w ? [el("i"), T("evenPace")] : [s.range],
        plot,
        axis: dayLabels(bounds, X),
      };
    }

    /**
     * What each day of the week's window used of it, from the readings (between two of them it is
     * spread evenly, so a day the app was not running shares what was used across the gap), with an
     * even share of the week dashed. The days after today are empty.
     */
    function daysChart(s) {
      const { len, start, end, now, pts } = s;
      const at = (t) => {
        for (let i = 1; i < pts.length; i++) {
          const [t1, v1] = pts[i];
          if (t1 < t) continue;
          const [t0, v0] = pts[i - 1];
          return t1 === t0 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
        }
        return s.used;
      };
      const X = (t) => ((t - start) / len) * 100;
      const { bounds } = dayParts(start, end);
      const parts = bounds.slice(0, -1).map((from, i) => {
        const to = bounds[i + 1];
        return { from, to, used: from >= now ? null : Math.max(0, at(Math.min(to, now)) - at(from)) };
      });
      const even = (100 * 86400) / len;
      const top = Math.max(even * 1.5, ...parts.map((x) => x.used ?? 0)) * 1.15;
      const fmt = new Intl.DateTimeFormat(host.locale, { weekday: "short", day: s.w ? undefined : "numeric", timeZone: host.timeZone });
      const bars = parts.map((x) => {
        const n = x.used == null ? null : Math.round(x.used);
        return el("div", {
          class: `b-bar${s.w && x.from <= now && now < x.to ? " on" : ""}`,
          style: `left:calc(${X(x.from).toFixed(2)}% + 2px);width:calc(${(X(x.to) - X(x.from)).toFixed(2)}% - 4px);height:${x.used == null ? 0 : ((x.used / top) * 100).toFixed(1)}%`,
          title: n == null ? null : T("dayUsed", { day: fmt.format(new Date(((x.from + x.to) / 2) * 1000)), n }),
        }, n ? el("span", {}, `${n}%`) : null);
      });
      return {
        cls: s.cls,
        title: `${T("daysChartHint")}\n${s.info}`,
        legend: s.w ? [el("i"), T("evenShare", { n: Math.round(even) })] : [s.range],
        plot: [el("div", { class: "b-evenline", style: `bottom:${((even / top) * 100).toFixed(1)}%` }), ...bars],
        axis: dayLabels(bounds, (t) => X(t).toFixed(2)),
      };
    }

    /** Tokens of each of 7 days, split by kind as under Today, the last on the right. */
    function tokensChart({ days, range, elsewhere }) {
      if (!days?.length) return null;
      const top = Math.max(1, ...days.map((d) => d.freshTokens || 0)) * 1.15;
      const today = dayOf(new Date());
      const noon = (d) => new Date((d.start + 43200) * 1000);
      const name = (d, style) => new Intl.DateTimeFormat(host.locale, { weekday: style, day: style === "short" && back ? "numeric" : undefined, timeZone: host.timeZone }).format(noon(d));
      const cols = days.map((d) => {
        const n = d.freshTokens || 0;
        const parts = KINDS.map(([key, field, s]) => [T(key), d[field] || 0, s]).filter(([, v]) => v);
        const title = [`${name(d, "short")}: ${tokens(n)}`, parts.map(([k, v]) => `${k} ${tokens(v)}`).join(" · ")].filter(Boolean).join("\n");
        return el("div", { class: `b-col${dayOf(noon(d)) === today ? " on" : ""}`, title },
          el("div", { class: "b-stack", style: `height:${((n / top) * 100).toFixed(1)}%` },
            n ? el("span", {}, tokens(n)) : null,
            el("div", { class: "b-kinds" }, ...parts.map(([, v, s]) => el("i", { style: `flex:${v} 1 0;background:var(--series-${s})` })))));
      });
      const sum = days.reduce((a, d) => a + (d.freshTokens || 0), 0);
      // The bars are this computer's; what the others counted in the same days is said beside
      // the total, each by name on hover.
      const other = (elsewhere || []).reduce((a, [, n]) => a + n, 0);
      const there = !other ? [] : [el("span", { class: "lg-more", title: elsewhere.map(([name, n]) => `${name}: ${tokens(n)}`).join("\n") },
        elsewhere.length === 1 ? T("elsewhereOne", { n: tokens(other), name: elsewhere[0][0] }) : T("elsewhereMany", { n: tokens(other), count: elsewhere.length }))];
      return {
        cls: "",
        title: T("tokensChartHint"),
        legend: [back ? `${range} · ${tokens(sum)}` : T("weekTotal", { n: tokens(sum) }), ...there],
        plot: [el("div", { class: "b-cols" }, ...cols)],
        axis: days.map((d) => el("span", { class: dayOf(noon(d)) === today ? "on" : null }, name(d, "narrow"))),
        cols: true,
      };
    }

    /**
     * The chart under the bars, with the switch between its three: the week so far, % used per day,
     * tokens per day, and ‹ › to the weeks before. Null when none of them has anything to show; the
     * chosen one with nothing yet keeps the switch, so another can be chosen.
     */
    function chart(p, st) {
      const w = weekWindow(p);
      const past = pastWeeks(st.weeks, w);
      if (!w && !p.days?.length && !past.length && !Object.keys(st.days || {}).length) return null;
      let c = null, more = false;
      if (chartMode === "tokens") {
        const t = tokenDays(p, st.days, back, st.others);
        c = tokensChart(t);
        more = t.more;
      } else {
        back = Math.min(back, past.length);
        const s = back ? pastWeek(T, ...past[back - 1]) : w ? liveWeek(w, st.history) : null;
        c = s && (chartMode === "days" ? daysChart(s) : weekChart(s));
        more = back < past.length;
      }
      const sw = el("span", { class: "seg" }, ...CHARTS.map((v) =>
        el("button", { type: "button", class: v === chartMode ? "on" : null, "data-chart": v }, T(`chart_${v}`))));
      // Always there, so it is found; greyed (not disabled, so its tooltip says why) at either end.
      const none = chartMode === "tokens" ? "noDayBefore" : "noWeekBefore";
      const nav = el("span", { class: "nav" },
        el("button", { type: "button", "data-nav": "1", class: more ? null : "off", "aria-disabled": more ? null : "true", "aria-label": T("earlier"), title: T(more ? "earlier" : none) }, chevron("M6.5 2 3 5l3.5 3")),
        el("button", { type: "button", "data-nav": "-1", class: back ? null : "off", "aria-disabled": back ? null : "true", "aria-label": T("later"), title: T("later") }, chevron("M3.5 2 7 5 3.5 8")));
      return el("div", { class: c?.cls || "", title: c?.title || "" },
        el("div", { class: "b-head" }, sw, nav, el("span", { class: "lg" }, ...(c?.legend || []))),
        el("div", { class: `b-plot b-${c ? chartMode : "none"}` }, ...(c ? c.plot : [T("noDataYet")])),
        el("div", { class: `b-axis${c?.cols ? " cols" : ""}` }, ...(c?.axis || [])));
    }

    /** What draw() was last given, to draw again when ‹ › moves the chart. */
    let lastDraw = null;
    const redraw = () => lastDraw && draw(...lastDraw);

    // The switch over the chart sets the option, so the card keeps it, and draws again with it; ‹ ›
    // move the chart a week.
    document.addEventListener("click", (e) => {
      const t = e.target instanceof Element ? e.target : null;
      const n = t?.closest(".nav button[data-nav]");
      if (n) {
        if (!n.classList.contains("off")) {
          back = Math.max(0, back + Number(n.dataset.nav));
          redraw();
        }
        return;
      }
      const b = t?.closest(".seg button[data-chart]");
      if (!b || b.classList.contains("on")) return;
      b.parentElement.querySelector(".on")?.classList.remove("on");
      b.classList.add("on");
      back = 0;
      host.config.patch({ chart: b.dataset.chart }).catch((err) => host.setStatus("error", err.message));
    });
    detailsOnDoubleClick(T("dblHint"));
    // A double click on › goes back to now.
    document.addEventListener("dblclick", (e) => {
      if (!(e.target instanceof Element) || !e.target.closest('.nav button[data-nav="-1"]') || !back) return;
      back = 0;
      redraw();
    });

    /** The mark of the page, in its own colour (`opts.mark`, else the pill's `opts.icon`). */
    function mark() {
      const span = el("span");
      span.innerHTML = (opts.mark ?? opts.icon).replace("<svg ", '<svg class="mark" ');
      return span.firstChild;
    }

    /**
     * The page one line tall or mini wide: the fullest quota (mini, a line), a ring per window
     * (mini and taller), or every window as a bar on one strip (a line, wider).
     */
    function glance(p, snap) {
      const windows = p.windows.filter((w) => w.usedPct != null);
      const act = () => opts.glanceAction?.(p, snap) || null;
      if (!windows.length) return [el("div", { class: "g-msg" }, mark(), el("span", {}, opts.glanceWhy(p, snap)), act())];
      const full = windows.reduce((a, b) => (b.usedPct > a.usedPct ? b : a));
      // Mini and a line tall, an action takes the place of the window's name and bar under the number.
      const small = act();
      const one = el("div", { class: `g-one ${level(full)}`, title: windowTitle(full) },
        el("div", { class: "g-top" }, mark(), el("b", { class: "g-num", "data-anim": "g-one" }, ...percent(full)), el("span", {}, isStale(full) ? ago(T, full.asOf) : word())),
        el("div", { class: "g-bot" }, ...(small ? [small] : [el("span", { class: "k" }, full.kind), track(full, false, "g-one-bar")])));
      const rings = windows.slice(0, 2).map((w) => {
        const wrap = el("div", { class: "rw" });
        wrap.innerHTML = `<svg viewBox="0 0 36 36"><circle class="rt" cx="18" cy="18" r="15.6"/><circle class="rf" cx="18" cy="18" r="15.6" pathLength="100" stroke-dasharray="${pct(shown(w))} 100" transform="rotate(-90 18 18)" data-anim="ring-${w.kind}-bar"/></svg>`;
        wrap.append(el("b", {}, el("span", { "data-anim": `ring-${w.kind}` }, ...percent(w)), el("em", {}, word())));
        return el("div", { class: `g-ring ${level(w)}`, title: windowTitle(w) },
          wrap, el("span", { class: "k" }, w.kind), el("small", {}, w.rolledOver ? T("reset") : resetShort(w.resetsAt)));
      });
      const sq = el("div", { class: "g-sq" }, el("div", { class: "g-name" }, mark(), opts.name), el("div", { class: "g-rings" }, ...rings));
      const strip = el("div", { class: "g-strip" }, mark(),
        el("div", { class: "g-id" }, el("b", {}, opts.name), el("small", {}, [p.plan, `% ${word()}`].filter(Boolean).join(" · "))),
        el("div", { class: "g-rows" }, ...windows.map((w) => el("div", { class: `g-q ${level(w)}`, title: windowTitle(w) },
          el("span", { class: "k" }, w.kind), track(w, false, `strip-${w.kind}-bar`), el("b", { "data-anim": `strip-${w.kind}` }, `${Math.round(shown(w))}%`, el("em", {}, ` ${word()}`)),
          el("small", {}, w.rolledOver ? T("reset") : resetShort(w.resetsAt))))), act());
      return [one, sq, strip];
    }

    /** Today's tokens: the total, a bar split by kind, and each kind. */
    function today(t) {
      const kinds = KINDS.map(([key, field, s]) => [T(key), t[field], s]).filter(([, n]) => n);
      const head = el("div", { class: "th", title: T("todayHint") },
        el("b", { "data-anim": "today" }, tokens(t.freshTokens || 0)), el("span", {}, T("tokensToday")));
      if (!t.freshTokens) return [head, el("div", { class: "empty", title: opts.noneTodayHint?.() }, T("noneToday"))];
      const split = el("div", { class: "split" }, ...kinds.map(([name, n, s]) =>
        el("i", { title: `${name} ${tokens(n)}`, style: `flex:${n} 1 0;background:var(--series-${s})` })));
      const rows = kinds.map(([name, n, s]) =>
        el("li", { title: `${name} ${tokens(n)}` }, el("span", {}, el("i", { class: "sw", style: `background:var(--series-${s})` }), el("span", { class: "n" }, name)), el("b", {}, tokens(n))));
      // Cache reads: far more than the rest and cheap, so not in the total or the bar; last, faint,
      // with a hollow swatch, beside cache writes in two columns.
      if (t.cacheReadTokens) {
        rows.push(el("li", { class: "cr", title: T("cacheReadHint") },
          el("span", {}, el("i", { class: "sw" }), el("span", { class: "n" }, T("cacheRead"))), el("b", {}, tokens(t.cacheReadTokens))));
      }
      return [head, split, el("ul", { class: "kv", "data-fit": "" }, ...rows)];
    }

    /**
     * A refresh button's refresh (host.onRefresh "manual"): `checking` is when it began, until a
     * snapshot made after it comes; `checked` then says for CHECKED_MS how old its numbers are. The
     * host calls the usage API at most every 15 s on a refresh (ai_usage.rs), reusing the last answer
     * within that: "checked 8 s ago" rather than a "just now" that is not true.
     */
    let checking = 0;
    let checked = null;
    const CHECKED_MS = 10000;
    host.onRefresh((reason) => {
      if (reason !== "manual") return;
      checking = Date.now();
      checked = null;
      w.invalidate("check");
      // A refresh that brings no snapshot (it failed) does not say "checking…" for good.
      setTimeout(() => {
        if (checking && Date.now() - checking >= 20000) {
          checking = 0;
          w.invalidate("check");
        }
      }, 20000);
    });

    /** After render() got `snap`: a refresh that was checking ends when its snapshot came. */
    function followCheck(snap, status) {
      if (!checking || status.loading || !snap?.generatedAt || snap.generatedAt * 1000 < checking - 1000) return;
      const at = snap[`${opts.id}CheckedAt`] ?? provider(snap)?.windows[0]?.asOf ?? null;
      const fetched = at != null && at * 1000 >= checking - 1000;
      checked = { age: fetched || at == null ? 0 : Math.max(1, Math.round(Date.now() / 1000 - at)), until: Date.now() + CHECKED_MS };
      checking = 0;
      setTimeout(() => w.invalidate("check"), CHECKED_MS);
    }

    /** The source line's text and tooltip. */
    function sourceLabel(p) {
      const w = p.windows[0];
      if (!w) return [T("noDataYet")];
      if (opts.estimate && w.source !== "server") return [opts.estimate(w)];
      const exact = (when) => T("exact", { word: word(), ago: when });
      if (checking) return [exact(T("checking"))];
      if (checked && Date.now() < checked.until) {
        return checked.age ? [exact(T("checkedAgo", { n: checked.age })), T("checkedHint", { n: checked.age })] : [exact(T("justNow"))];
      }
      return [exact(ago(T, w.asOf))];
    }

    function block(p, snap) {
      const [srcText, srcHint] = sourceLabel(p);
      // The first thing to go when the card is too low for it.
      const head = el("div", { class: "pv", "data-keep": "2" },
        mark(), el("b", {}, opts.name), p.plan ? el("span", { class: "badge" }, p.plan) : null,
        el("span", { title: srcHint }, srcText));
      if (!p.available) return el("div", { class: "prov" }, head, el("div", { class: "empty small" }, T("notFound")));
      return el("div", { class: "prov" }, head, ...p.windows.map(windowRow), opts.extra?.(p, snap));
    }

    /** Row note for a quota window, per the `resetFormat` option. */
    function resetNote(w, format) {
      if (!w.resetsAt || w.rolledOver) return undefined;
      return format === "countdown" ? countdown(T, w.resetsAt) : resetLabel(w.resetsAt);
    }

    /** What presence() told the host last: it is told again only when that changes. */
    let asked = "";

    /**
     * From 80% the card asks for attention too, and its pill blinks (host.setPresence). From the
     * glance, so it follows the data held as well as each reading: a page loaded again (the shell
     * resets its attention then) asks at once, not at the next reading a minute later.
     */
    function presence(p) {
      const windows = p.windows.filter((w) => w.usedPct != null);
      const top = windows.length ? Math.max(...windows.map((w) => w.usedPct)) : 0;
      const full = windows.find((w) => w.usedPct === top);
      const args = [top >= 80 ? "alert" : "normal", { level: quotaLevel(top), reason: full ? T("quotaAt", { kind: full.kind, n: Math.round(top) }) : "" }];
      const json = JSON.stringify(args);
      if (json === asked) return;
      asked = json;
      host.setPresence(...args);
    }

    /**
     * The pill: one row per quota window, text is the fullest one; none without a window (the tray
     * and pills show it only when glyx.yml names this widget there). `icon` is opts.icon drawn once.
     */
    function label(p, cfg, icon) {
      const windows = p.windows.filter((w) => w.usedPct != null);
      if (!windows.length) return null;
      const top = Math.max(...windows.map((w) => w.usedPct));
      const full = windows.find((w) => w.usedPct === top);
      const pct = Math.round(top);
      // The fullest quota: the most used, or the least left.
      const fullest = Math.round(shown(full));
      const old = windows.find(isStale);
      return {
        icon,
        text: `${Math.min(fullest, 999)}%`,
        // One line per quota window: "5h ▰▱▱ 8% 19:39".
        rows: windows.map((w) => ({
          name: w.kind,
          value: `${Math.round(shown(w))}%`,
          progress: shown(w),
          level: quotaLevel(w.usedPct),
          note: isStale(w) ? ago(T, w.asOf) : resetNote(w, cfg.resetFormat),
        })),
        tooltip: windows
          .map((w) => T("pillLine", { kind: w.kind, n: Math.round(shown(w)), word: word() }) + (w.resetsAt && !w.rolledOver ? T("pillReset", { when: resetLabel(w.resetsAt) }) : ""))
          .join("\n") + (old ? `\n${T("pillOld", { ago: ago(T, old.asOf) })}` : ""),
        progress: fullest,
        level: quotaLevel(pct),
      };
    }

    /**
     * Saved before it is told (a read-compare-write on the host), so two widgets of the same quota,
     * or two pages of one, notify of a threshold once.
     */
    async function quotaAlerts(p, cfg, alerts) {
      const steps = alertSteps(cfg);
      if (cfg.notify === false || !steps.length || !alertsAfter(alerts.value, p, steps).changed) return;
      let told = [];
      await alerts.update((seen) => {
        const after = alertsAfter(seen, p, steps);
        told = after.told;
        return after.next;
      });
      for (const [w, hit] of told) {
        const reset = w.resetsAt ? T("alertReset", { in: countdown(T, w.resetsAt), when: resetLabel(w.resetsAt) }) : "";
        const title = showLeft ? T("quotaLeft", { kind: w.kind, n: Math.round(100 - w.usedPct) }) : T("quotaAt", { kind: w.kind, n: Math.round(w.usedPct) });
        host.notify(title, T("passed", { n: hit }) + reset).catch(() => {});
      }
    }

    /** What the options say of every number: used or left, the reset, the chart, and the alert thresholds on the bars. */
    function follow(cfg) {
      showLeft = (cfg.show ?? opts.show) === "left";
      resetFmt = cfg.resetFormat ?? "both";
      const mode = CHARTS.includes(cfg.chart) ? cfg.chart : "week";
      // Another chart (the option changed elsewhere too) starts from now.
      if (mode !== chartMode) back = 0;
      chartMode = mode;
      marks = alertSteps(cfg).filter((n) => n < 100);
    }

    /**
     * Draws a snapshot of this provider; today's tokens only when they are of today (revive). `st`:
     * the values of the states `history`, `weeks` and `days`.
     */
    function draw(snap, p, cfg, st, withToday = p.today != null) {
      lastDraw = [snap, p, cfg, st, withToday];
      follow(cfg);
      document.getElementById("glance").replaceChildren(...glance(p, snap));
      document.getElementById("quota").replaceChildren(block(p, snap));
      const c = p.available ? chart(p, st) : null;
      const box = document.getElementById("burn");
      box.className = c?.className || "";
      box.title = c?.title || "";
      box.replaceChildren(...(c ? c.childNodes : []));
      const day = document.getElementById("today");
      day.replaceChildren(...(withToday ? today(p.today) : []));
      // Left out, not an empty block with its rule over it.
      day.hidden = !withToday;
      host.animateChanges?.();
      opts.afterDraw?.(p, snap);
    }

    // The panel (route "detail", from the title bar's ⤢): the quota at full size with its reset
    // times, the week and the days charts with ‹ › to every week kept, the tokens of 35 days
    // with ‹ › to the days kept before, their split by kind, the other computers' tokens and the
    // past weeks. Only what the host read or the states kept: nothing estimated that the card
    // does not estimate. Not kept: a page loaded again starts at now.
    let weekBack = 0, tokenBack = 0;
    let lastPanel = null;
    const repanel = () => lastPanel && drawPanel(...lastPanel);

    /** A window at full size: its number and bar, when it resets, how much of it has passed, the pace, and the other number. */
    function bigWindow(w) {
      if (w.usedPct == null) {
        const { value, title } = opts.plain(w);
        return el("div", { class: "pn-q plain g-card", title },
          el("div", { class: "pn-k" }, long(w.kind)), el("b", { class: "pn-v plain" }, value),
          opts.estimate ? el("div", { class: "pn-note" }, opts.estimate(w)) : null);
      }
      const out = runsOut(w);
      const t = elapsed(w);
      const [paceCls, paceText] = isStale(w) ? ["", T("updated", { ago: ago(T, w.asOf) })]
        : w.usedPct >= 100 ? ["err", T("limit")]
        : out ? ["warn", T("runsOut", { when: resetLabel(out) })] : ["ok", T("onPace")];
      const fact = (k, v, cls) => (v == null || v === "" ? null : el("div", {}, el("dt", {}, k), el("dd", { class: cls || null }, v)));
      return el("div", { class: `pn-q g-card ${level(w)}`, title: windowTitle(w) },
        el("div", { class: "pn-k" }, long(w.kind), el("small", {}, word())),
        el("b", { class: "pn-v" }, ...percent(w)),
        track(w),
        el("dl", { class: "pn-facts" },
          fact(T("pnResets"), w.rolledOver ? T("reset") : w.resetsAt ? `${resetLabel(w.resetsAt)} · ${countdown(T, w.resetsAt)}` : null),
          fact(T("pnPassed"), t == null ? null : `${Math.round(t)}%`),
          fact(T("pnPace"), w.rolledOver || !w.resetsAt ? null : paceText, paceCls),
          fact(T(showLeft ? "pnUsedRow" : "pnLeftRow"), `${Math.round(showLeft ? w.usedPct : 100 - w.usedPct)}%`)),
        opts.estimate && w.source !== "server" ? el("div", { class: "pn-note" }, opts.estimate(w)) : null);
    }

    /** A section's head: its name, ‹ › (`nav`: which, how far back, whether more is kept), and what it shows. */
    function head(name, nav, ...right) {
      const btns = nav && el("span", { class: "nav" },
        el("button", { type: "button", "data-pnav": nav.key, "data-dir": "1", class: nav.more ? null : "off", "aria-disabled": nav.more ? null : "true", "aria-label": T("earlier"), title: T(nav.more ? "earlier" : nav.none) }, chevron("M6.5 2 3 5l3.5 3")),
        el("button", { type: "button", "data-pnav": nav.key, "data-dir": "-1", class: nav.back ? null : "off", "aria-disabled": nav.back ? null : "true", "aria-label": T("later"), title: T("later") }, chevron("M3.5 2 7 5 3.5 8")));
      return el("div", { class: "pn-sh" }, el("h3", { class: "g-eyebrow" }, name), btns, el("span", { class: "pn-lg" }, ...right));
    }

    /** One of the card's week charts (weekChart, daysChart) in the panel, `tall` px high. */
    function bigChart(c, tall) {
      const plot = el("div", { class: `b-plot b-${c.cols ? "tokens" : "x"}`, style: `height:${tall}px` }, ...c.plot);
      return el("div", { class: `pn-chart ${c.cls || ""}`, title: c.title }, plot, el("div", { class: "b-axis" }, ...c.axis));
    }

    /** The week (now, or `weekBack` weeks kept before) as the week chart and the % per day under it. */
    function weekSection(p, st) {
      const w = weekWindow(p);
      const past = pastWeeks(st.weeks, w);
      if (!w && !past.length) return null;
      weekBack = Math.min(weekBack, past.length);
      const s = weekBack ? pastWeek(T, ...past[weekBack - 1]) : w ? liveWeek(w, st.history) : null;
      if (!s) return null;
      const wk = weekChart(s), dy = daysChart(s);
      return el("section", { class: "pn-sec" },
        head(T("pnWeekHead"), { key: "week", back: weekBack, more: weekBack < past.length, none: "noWeekBefore" }, ...wk.legend),
        bigChart(wk, 150),
        el("div", { class: "pn-sub" }, el("span", {}, T("pnDaysHead")), el("span", { class: "pn-lg" }, ...dy.legend)),
        bigChart(dy, 96));
    }

    /** "Tue, Nov 3", a day of the tokens chart. */
    const dayName = (d) => new Intl.DateTimeFormat(host.locale, { weekday: "short", month: "short", day: "numeric", timeZone: host.timeZone }).format(new Date((d.start + 43200) * 1000));

    /** The tokens of 35 days as bars (GlyxCharts), their split by kind, and what the other computers counted on them. */
    function tokenSection(p, st) {
      if (!p.days?.length && !Object.keys(st.days || {}).length) return [];
      const t = panelDays(p, st.days, tokenBack);
      const sp = splitOf(t.days);
      const plot = el("div", { class: "pn-bars" });
      const out = [el("section", { class: "pn-sec" },
        head(T("pnTokensHead"), { key: "tokens", back: tokenBack, more: t.more, none: "noDayBefore" }, `${t.range} · ${T("pnTokensTotal", { n: tokens(sp.fresh), count: t.days.length })}`),
        el("div", { class: "pn-note", title: T("tokensChartHint") }, T("tokensChartHint")),
        sp.fresh ? plot : el("div", { class: "empty" }, T("pnNoTokens")),
        sp.fresh ? el("div", { class: "pn-axis" }, ...[0, Math.floor(t.days.length / 2), t.days.length - 1].map((i) => el("span", {}, dayName(t.days[i])))) : null)];
      if (sp.fresh && globalThis.GlyxCharts) {
        GlyxCharts.bars(plot, {
          labels: t.days.map(dayName),
          values: t.days.map((d) => d.freshTokens),
          name: T("chart_tokens"),
          color: "var(--accent)",
          format: tokens,
          left: 44,
          height: 150,
          maxWidth: 14,
          extra: (i) => {
            const d = t.days[i];
            return [...KINDS.map(([key, field]) => [T(key), tokens(d[field] || 0)]), [T("cacheRead"), d.cacheReadTokens == null ? "–" : tokens(d.cacheReadTokens)]];
          },
        });
      }
      if (!sp.fresh) return out;
      // By kind over the same days: the share of the total, cache reads apart (cheap, not counted).
      // A share that rounds to 0 but is not nothing reads "<1%".
      const share = (n) => T("pnShare", { n: n && n / sp.fresh < 0.005 ? "<1" : Math.round((n / sp.fresh) * 100) });
      const kpi = (name, n, small, swatch, title) => el("div", { class: "g-kpi", title: title || null },
        el("span", {}, el("i", { class: "sw", style: swatch }), name), el("b", {}, n), el("small", {}, small));
      out.push(el("section", { class: "pn-sec" },
        el("div", { class: "pn-sh" }, el("h3", { class: "g-eyebrow" }, T("pnSplitHead")), el("span", { class: "pn-lg" }, t.range)),
        el("div", { class: "split pn-split" }, ...KINDS.map(([key, field, s]) => el("i", { title: `${T(key)} ${tokens(sp[key])}`, style: `flex:${sp[key]} 1 0;background:var(--series-${s})` }))),
        el("div", { class: "g-kpis pn-kinds" },
          ...KINDS.map(([key, , s]) => kpi(T(key), tokens(sp[key]), share(sp[key]), `background:var(--series-${s})`)),
          kpi(T("cacheRead"), sp.cacheRead == null ? "–" : tokens(sp.cacheRead), sp.cacheRead == null ? T("pnCacheReadGone") : T("pnNotInTotal"), "", sp.cacheRead == null ? T("pnCacheReadGone") : T("cacheReadHint")))));
      // The other computers, from their synced copies of the state `days`: on the same days.
      const there = computersOf(st.others, t.days);
      if (there.length) {
        const row = (name, n) => el("tr", {}, el("td", {}, name), el("td", { class: "num" }, tokens(n)));
        out.push(el("section", { class: "pn-sec", title: T("pnComputersHint") },
          el("div", { class: "pn-sh" }, el("h3", { class: "g-eyebrow" }, T("pnComputersHead")), el("span", { class: "pn-lg" }, t.range)),
          el("table", { class: "g-table" }, el("tbody", {}, row(T("pnThisComputer"), sp.fresh), ...there.map(([name, n]) => row(name, n))))));
      }
      return out;
    }

    /** The weeks kept, newest first, each with what was used at its end: this computer's and the other computers'. */
    function weeksSection(p, st) {
      const list = weekList(st.weeks, st.othersWeeks, weekWindow(p));
      if (!list.length) return null;
      const rows = list.slice(0, 12).map(({ reset, entry, from }) => {
        const s = pastWeek(T, reset, entry);
        const fill = el("i");
        fill.style.width = `${pct(showLeft ? 100 - s.used : s.used)}%`;
        return el("tr", { class: quotaLevel(s.used) },
          el("td", {}, s.range, from ? el("small", { class: "faint" }, ` · ${T("pnFrom", { name: from })}`) : null),
          el("td", { class: "pn-wbar" }, el("div", { class: "track" }, fill)),
          el("td", { class: "num" }, `${Math.round(showLeft ? 100 - s.used : s.used)}% ${word()}`));
      });
      return el("section", { class: "pn-sec" },
        el("div", { class: "pn-sh" }, el("h3", { class: "g-eyebrow" }, T("pnPastWeeks"))),
        el("table", { class: "g-table pn-weeks" }, el("tbody", {}, ...rows)));
    }

    /** Draws the panel into #panel. */
    function drawPanel(snap, p, cfg, st) {
      lastPanel = [snap, p, cfg, st];
      follow(cfg);
      const box = document.getElementById("panel");
      const [srcText, srcHint] = sourceLabel(p);
      const top = el("div", { class: "pn-head" },
        mark(), el("h2", {}, opts.name), p.plan ? el("span", { class: "badge" }, p.plan) : null,
        el("span", { class: "faint", title: srcHint }, srcText));
      if (!p.available) return void box.replaceChildren(top, el("div", { class: "empty" }, T("notFound")));
      const windows = p.windows.length ? el("div", { class: "pn-quota" }, ...p.windows.map(bigWindow)) : el("div", { class: "empty" }, T("pnNone"));
      box.replaceChildren(top, windows, opts.extra?.(p, snap) || "", weekSection(p, st) || "", ...tokenSection(p, st), weeksSection(p, st) || "");
    }

    // ‹ › of the panel's sections: a week, or 35 days; a double click on › is now.
    document.addEventListener("click", (e) => {
      const b = e.target instanceof Element ? e.target.closest("button[data-pnav]") : null;
      if (!b || b.classList.contains("off")) return;
      const d = Number(b.dataset.dir);
      if (b.dataset.pnav === "week") weekBack = Math.max(0, weekBack + d);
      else tokenBack = Math.max(0, tokenBack + d);
      repanel();
    });
    document.addEventListener("dblclick", (e) => {
      const b = e.target instanceof Element ? e.target.closest('button[data-pnav][data-dir="-1"]') : null;
      if (!b) return;
      if (b.dataset.pnav === "week") weekBack = 0;
      else tokenBack = 0;
      repanel();
    });

    const w = host.widget({
      source: {
        // The host reads the usage on the widget's refresh (1 min by default), also while it is on
        // another page, and keeps the last reading (svc/provided.rs). "today" in the user's time zone.
        from: "aiUsage",
        args: opts.args,
        keep: "forever",
        revive,
        // The quota could not be loaded: the card keeps what it had, and its status says why. That is
        // the one place for it (the shell's error line, or the card's tooltip when there is no room).
        fault: opts.fault,
      },
      state: { alerts: { default: {} }, history: { default: {} }, weeks: { default: {} }, days: { default: {} } },
      // The countdowns ("in 1h 12m") and the pace move on with the clock.
      tick: "minute",
      icons: { mark: opts.icon },
      // Once per widget per reading, also while it is on another page with a pill: the notifications
      // of thresholds passed.
      onData(ctx) {
        const { data, config, state, runner } = ctx;
        const p = provider(data);
        opts.onData?.(ctx, p);
        if (!runner || !p) return;
        follow(config);
        quotaAlerts(p, config, state.alerts).catch(() => {});
        record(p, state.history, state.weeks).catch(() => {});
        recordDays(p, state.days).catch(() => {});
      },
      render(ctx) {
        opts.onRender?.(ctx);
        const { data, config, status, state } = ctx;
        followCheck(data, status);
        const p = provider(data);
        const others = (state.days.devices || []).filter((d) => !d.me);
        const st = { history: state.history.value, weeks: state.weeks.value, days: state.days.value, others };
        if (ctx.mode === "panel") {
          if (p) drawPanel(data, p, config, { ...st, othersWeeks: (state.weeks.devices || []).filter((d) => !d.me) });
          return;
        }
        if (p) draw(data, p, config, st);
      },
      // The card's or its hidden frame's (never a panel's, so one per widget): also the attention it
      // asks for, from the data held as well as each reading.
      glance: ({ data, config, icons }) => {
        const p = provider(data);
        if (!p) return null;
        follow(config);
        presence(p);
        return label(p, config, icons.mark || undefined);
      },
    });
    return { widget: w };
  }

  /**
   * A card whose details are a panel (host.openPanel("detail")): a double click on it, not on one of
   * its controls, opens it (one click is too easily a click to bring the window forward). A single
   * click there instead says so once, `hint`, when no second click follows.
   */
  function detailsOnDoubleClick(hint) {
    const onCard = (e) => host.mode === "card" && e.target instanceof Element &&
      !e.target.closest("button, a, input, select, textarea, label, [role=button], [role=tab]");
    let wait = 0;
    let told = false;
    document.addEventListener("click", (e) => {
      if (told || e.detail !== 1 || !onCard(e)) return;
      clearTimeout(wait);
      wait = setTimeout(() => ((told = true), host.toast?.(hint).catch(() => {})), 450);
    });
    document.addEventListener("dblclick", (e) => {
      clearTimeout(wait);
      if (!onCard(e)) return;
      getSelection()?.removeAllRanges();
      host.openPanel?.("detail");
    });
  }

  globalThis.GlyxAiUsage = Object.freeze({
    STR, card, detailsOnDoubleClick, el, tokens, ago, dayOf, tzOffset, resetLabel, countdown, windowSecs, dayParts, sameReset, compactWeek,
    rangeLabel, pastWeeks, pastWeek, addDays, tokenDays, record, recordDays, quotaLevel, isStale, alertSteps, alertsAfter, revive,
    PANEL_DAYS, panelDays, splitOf, computersOf, weekList,
  });
})();
