// ChatGPT usage. The card is the one Claude usage draws too (sdk/ai-usage.js, GlyxAiUsage.card);
// what is here is ChatGPT's own: its strings and mark. Its numbers are the quota of the ChatGPT
// sign-in that the desktop app or Codex CLI keeps, and its tokens those Codex CLI logs.
const STR = {
  ...GlyxAiUsage.STR,
  plainValue: { en: "no data", vi: "chưa có dữ liệu" },
  noQuota: { en: "No quota yet", vi: "Chưa có hạn mức" },
  signInToSee: { en: "Sign in to ChatGPT", vi: "Đăng nhập ChatGPT" },
  cacheReadHint: { en: "Prompt read back from the cache: cheaper than input, so not counted in the total or the bar", vi: "Prompt đọc lại từ cache: rẻ hơn đầu vào nên không tính vào tổng và thanh" },
  todayHint: { en: "Tokens of Codex CLI sessions on this machine: input + output + cache write. Cache reads are cheap and shown separately.", vi: "Token của các phiên Codex CLI trên máy này: đầu vào + đầu ra + ghi cache. Đọc cache rẻ nên tính riêng." },
  noneToday: { en: "No Codex CLI sessions today", vi: "Hôm nay chưa có phiên Codex CLI" },
  noneTodayHint: { en: "The ChatGPT desktop app does not log tokens on this machine", vi: "Ứng dụng ChatGPT trên máy không ghi lại token" },
  notFound: { en: "Sign in to the ChatGPT desktop app (or run codex login) to see your quota", vi: "Đăng nhập ứng dụng ChatGPT trên máy (hoặc chạy codex login) để xem hạn mức" },
  quotaAt: { en: "ChatGPT {kind} quota at {n}%", vi: "Hạn mức {kind} của ChatGPT đã dùng {n}%" },
  quotaLeft: { en: "ChatGPT {kind} quota: {n}% left", vi: "Hạn mức {kind} của ChatGPT: còn {n}%" },
  pillLine: { en: "ChatGPT {kind} {n}% {word}", vi: "ChatGPT {kind} {word} {n}%" },
  pillOld: { en: "Last updated {ago}: open the ChatGPT app to renew its sign-in", vi: "Cập nhật lần cuối {ago}: mở ứng dụng ChatGPT để gia hạn đăng nhập" },
  tokensChartHint: { en: "Tokens per day of Codex CLI sessions on this machine; the ChatGPT app does not log them", vi: "Token mỗi ngày của các phiên Codex CLI trên máy này; ứng dụng ChatGPT không ghi lại token" },
};
const T = host.strings(STR);

// A generic mark, not the vendor's logo.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#9aa4b2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="m7 10 3 2-3 2M12.5 15h4"/></svg>`;

GlyxAiUsage.card({
  T,
  id: "codex",
  name: "ChatGPT",
  // What ChatGPT's app shows.
  show: "left",
  // The pill's mark is grey; the page draws it in a colour of its own.
  icon: ICON_SVG,
  mark: ICON_SVG.replace("#9aa4b2", "#10a37f"),
  args: () => ({ tzOffsetMinutes: GlyxAiUsage.tzOffset() }),
  fault: (snap) => (snap.codexApiError ? T("loadFailedWhy", { why: snap.codexApiError }) : null),
  plain: () => ({ value: T("plainValue") }),
  glanceWhy: (p) => T(p.available ? "noQuota" : "signInToSee"),
  // Only Codex CLI sessions log tokens locally; the desktop app does not, so 0 says nothing.
  noneTodayHint: () => T("noneTodayHint"),
});
