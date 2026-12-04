// Claude usage. The card is the one ChatGPT usage draws too (sdk/ai-usage.js, GlyxAiUsage.card);
// what is here is Claude's own: its strings and mark, the estimate against a budget, and the
// sign-in, renewal and status line of Claude Code.
const STR = {
  ...GlyxAiUsage.STR,
  plainHint: { en: "Sign in with Claude to get Claude's own percentages", vi: "Đăng nhập Claude để có đúng tỉ lệ của Claude" },
  plainValue: { en: "{n} weighted tokens", vi: "{n} token quy đổi" },
  noData: { en: "No Claude Code data", vi: "Không có dữ liệu Claude Code" },
  volume: { en: "{list} tokens", vi: "{list} token" },
  expired: { en: "Sign-in expired", vi: "Hết hạn đăng nhập" },
  signInToSee: { en: "Sign in to see quota", vi: "Đăng nhập để xem hạn mức" },
  todayHint: { en: "Input + output + cache write. Cache reads are cheap and shown separately.", vi: "Đầu vào + đầu ra + ghi cache. Đọc cache rẻ nên tính riêng." },
  noneToday: { en: "No Claude Code sessions today", vi: "Hôm nay chưa có phiên Claude Code" },
  cacheReadHint: { en: "Prompt read back from the cache: a tenth of the price of input, so not counted in the total or the bar", vi: "Prompt đọc lại từ cache: giá bằng 1/10 đầu vào nên không tính vào tổng và thanh" },
  vsBudget: { en: "estimate vs your budget", vi: "ước tính theo ngân sách của bạn" },
  volumeOnly: { en: "quota unknown · token volume only", vi: "chưa rõ hạn mức · chỉ có lượng token" },
  noCli: { en: "No Claude Code CLI", vi: "Chưa có Claude Code CLI" },
  noCliWhy: { en: "Exact quota needs the Claude Code CLI.", vi: "Cần Claude Code CLI để có hạn mức chính xác." },
  install: { en: "Install", vi: "Cài" },
  expiredWhy: { en: "Your Claude sign-in expired (it lasts about 8 hours).", vi: "Phiên đăng nhập Claude đã hết hạn (giữ được khoảng 8 giờ)." },
  renew: { en: "Renew", vi: "Gia hạn" },
  renewHint: { en: "Claude Code renews it with one tiny request, a few tokens of your quota", vi: "Claude Code gia hạn bằng một yêu cầu rất nhỏ, tốn vài token hạn mức" },
  signInAgain: { en: "Sign in again", vi: "Đăng nhập lại" },
  renewFailedWhy: { en: "Renewing did not work ({why}): sign in again.", vi: "Gia hạn không được ({why}): hãy đăng nhập lại." },
  autoRenew: { en: "Renew by itself", vi: "Tự gia hạn" },
  autoRenewHint: { en: "Renew now and whenever the sign-in expires: a few tokens of your quota each time, about every 8 hours", vi: "Gia hạn ngay và mỗi khi phiên hết hạn: vài token hạn mức mỗi lần, khoảng 8 giờ một lần" },
  loading: { en: "Loading quota…", vi: "Đang tải hạn mức…" },
  loadingWhy: { en: "Loading your quota…", vi: "Đang tải hạn mức của bạn…" },
  finishSignIn: { en: "Finish sign-in in your browser…", vi: "Hoàn tất đăng nhập trong trình duyệt…" },
  signIn: { en: "Sign in with Claude", vi: "Đăng nhập bằng Claude" },
  signInShort: { en: "Sign in", vi: "Đăng nhập" },
  signInWhy: { en: "Shows the same numbers as Claude's usage page", vi: "Hiện đúng số liệu như trang mức dùng của Claude" },
  removeStatus: { en: "Remove status line", vi: "Gỡ dòng trạng thái" },
  notFound: { en: "No Claude Code data found on this machine", vi: "Không thấy dữ liệu Claude Code trên máy này" },
  renewing: { en: "Renewing…", vi: "Đang gia hạn…" },
  confirming: { en: "Waiting for confirmation…", vi: "Đang chờ xác nhận…" },
  quotaAt: { en: "Claude {kind} quota at {n}%", vi: "Hạn mức {kind} của Claude đã dùng {n}%" },
  quotaLeft: { en: "Claude {kind} quota: {n}% left", vi: "Hạn mức {kind} của Claude: còn {n}%" },
  pillLine: { en: "Claude {kind} {n}% {word}", vi: "Claude {kind} {word} {n}%" },
  pillOld: { en: "Last updated {ago}: renew the sign-in in the Claude usage widget", vi: "Cập nhật lần cuối {ago}: gia hạn đăng nhập trong widget mức dùng Claude" },
  tokensChartHint: { en: "Input + output + cache write per day, of Claude Code on this machine (not claude.ai or the Claude app)", vi: "Đầu vào + đầu ra + ghi cache mỗi ngày, của Claude Code trên máy này (không gồm claude.ai hay ứng dụng Claude)" },
};
const T = host.strings(STR);
const { el, tokens } = GlyxAiUsage;

let signingIn = false;
/** A renewal is running (a click or autoRenew). */
let renewing = false;
/**
 * Why the last renewal failed: the refresh token behind the sign-in no longer works, so only
 * signing in again helps. Cleared once the sign-in is not expired any more.
 */
let renewFailed = null;
/** The widget's options as render() got them last, for setup(). */
let lastConfig = {};

/**
 * Exact quota is not there yet (an estimate), or no sign-in stands behind it: expired, signed out
 * of Claude Code, or no CLI. The last answer kept in usage-api.json still shows as exact numbers
 * after a sign-out, so the account decides too, not only the source.
 */
const needsSetup = (p, snap) => p.available && (p.windows[0]?.source === "estimate" || snap.claudeAccount !== "signedIn");

/**
 * What to show when exact quota is not available yet. `why` is the full sentence; a card one
 * short block tall pins the actions to its bottom edge instead, with `tag` in its place.
 * Removing the status line is a declared action (manifest.actions), shown with this.
 */
function setup(snap) {
  const say = (tag, why, cls = "muted") => [
    el("span", { class: `small tag ${cls}`, title: why }, tag),
    el("span", { class: `small why ${cls}` }, why),
  ];
  switch (snap.claudeAccount) {
    case "noCli":
      return el("div", { class: "setup" },
        ...say(T("noCli"), T("noCliWhy")),
        el("a", { href: "https://claude.com/claude-code" }, T("install")));
    // One way out at a time: Renew while the refresh token may still work (it costs a few
    // tokens, signing in again a trip to the browser), Sign in again once a renewal failed.
    case "expired":
      if (renewing) return el("div", { class: "setup" }, ...say(T("renewing"), T("renewing")));
      if (renewFailed) {
        return el("div", { class: "setup" },
          ...say(T("expired"), T("renewFailedWhy", { why: renewFailed }), "warn"),
          el("button", { class: "btn primary", "data-action": "signin" }, T("signInAgain")));
      }
      return el("div", { class: "setup" },
        ...say(T("expired"), T("expiredWhy"), "warn"),
        el("button", { class: "btn primary", "data-action": "renew", title: T("renewHint") }, T("renew")),
        lastConfig.autoRenew ? null : el("button", { class: "btn link", "data-action": "autorenew", title: T("autoRenewHint") }, T("autoRenew")));
    case "signedIn":
      // The reason is the card's error, which render() throws: only the way out here.
      if (snap.claudeApiError) {
        return el("div", { class: "setup retry" },
          el("button", { class: "btn", "data-action": "signin" }, T("signInAgain")));
      }
      return el("div", { class: "setup" }, ...say(T("loading"), T("loadingWhy")));
    default:
      return el("div", { class: "setup" },
        el("button", { class: "btn primary", "data-action": "signin", disabled: signingIn ? "" : null },
          T(signingIn ? "finishSignIn" : "signIn")),
        el("span", { class: "small faint why" }, T("signInWhy")));
  }
}

/**
 * The one way out of setup() as a small button for the glance, the only part of the card shown
 * one line tall: Sign in, Sign in again, Renew, or Install. Its sentence is the tooltip.
 */
function glanceAction(snap) {
  const btn = (action, label, why) => el("button", { class: "btn small g-act", "data-action": action, title: why, disabled: action === "signin" && signingIn ? "" : null }, label);
  switch (snap.claudeAccount) {
    case "noCli":
      return el("a", { class: "g-act", href: "https://claude.com/claude-code", title: T("noCliWhy") }, T("install"));
    case "expired":
      if (renewing) return null;
      return renewFailed ? btn("signin", T("signInAgain"), T("renewFailedWhy", { why: renewFailed })) : btn("renew", T("renew"), T("expiredWhy"));
    case "signedIn":
      return snap.claudeApiError ? btn("signin", T("signInAgain"), T("loadFailedWhy", { why: snap.claudeApiError })) : null;
    default:
      return btn("signin", T(signingIn ? "finishSignIn" : "signInShort"), T("signInWhy"));
  }
}

/** The last snapshot render() got, for waitForSignIn. */
let lastSnap = null;

/**
 * After sign-in starts, re-check every 5 s for up to 3 minutes. Each check is a refresh of the
 * SDK's queue (host.refresh), so it never runs beside a scheduled one.
 */
async function waitForSignIn() {
  signingIn = true;
  try {
    await host.refresh({ fresh: false });
    for (let i = 0; i < 36; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      await host.refresh({ fresh: false });
      if (lastSnap?.claudeAccount === "signedIn") break;
    }
  } finally {
    // The button must not stay disabled for good.
    signingIn = false;
    host.refresh({ fresh: false });
  }
}

/**
 * Has Claude Code renew the expired sign-in. `auto` is the widget's autoRenew: the host skips it
 * within 30 minutes of an earlier try, which is not a failure. A failure leaves only Sign in again.
 */
async function renew(auto = false) {
  if (renewing) return;
  renewing = true;
  usage.widget.invalidate();
  try {
    await host.aiUsageRenew(auto ? { auto } : undefined);
    renewFailed = null;
  } catch (err) {
    if (!auto || !/short while/.test(err.message)) renewFailed = err.message;
  } finally {
    renewing = false;
    usage.widget.invalidate();
    host.refresh();
  }
}

document.addEventListener("click", async (e) => {
  const btn = e.target instanceof Element && e.target.closest("button[data-action]");
  if (!btn) return;
  if (btn.dataset.action === "renew") return void renew();
  if (btn.dataset.action === "autorenew") {
    // Renews now too: the user asked for it with this click.
    host.config.patch({ autoRenew: true }).catch((err) => host.setStatus("error", err.message));
    return void renew();
  }
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = T("confirming");
  try {
    if (btn.dataset.action === "signin") {
      const { started } = await host.aiUsageSignIn();
      if (started) return void waitForSignIn();
    }
    host.refresh();
  } catch (err) {
    host.setStatus("error", err.message);
    btn.disabled = false;
    btn.textContent = label;
  }
});

host.actions.on("statusline", async () => {
  // Off while it runs, so a second press does not run it twice.
  host.actions.update("statusline", { disabled: true });
  try {
    await host.aiUsageSetup("disable");
  } catch (err) {
    host.setStatus("error", err.message);
  } finally {
    host.actions.update("statusline", { disabled: false });
    host.refresh();
  }
});

// A generic mark, not the vendor's logo.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="#d97757" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>`;

const usage = GlyxAiUsage.card({
  T,
  id: "claude",
  name: "Claude",
  // What Claude's app shows.
  show: "used",
  // The page draws the mark in the pill's own colour.
  icon: ICON_SVG,
  // The budgets (options) turn the token volume into an estimate when there is no sign-in.
  args: ({ config }) => ({ tzOffsetMinutes: GlyxAiUsage.tzOffset(), budget5h: config.budget5h, budget7d: config.budget7d }),
  fault: (snap) => (snap.claudeAccount === "signedIn" && snap.claudeApiError ? T("loadFailedWhy", { why: snap.claudeApiError }) : null),
  // Estimate without a budget: no meaningful percentage, show volume only.
  plain: (w) => ({ title: T("plainHint"), value: T("plainValue", { n: tokens(w.weightedTokens || 0) }) }),
  glanceWhy: (p, snap) => (!p.available ? T("noData")
    : p.windows[0] ? T("volume", { list: p.windows.map((x) => `${x.kind} ${tokens(x.weightedTokens || 0)}`).join(" · ") })
    : snap.claudeAccount === "expired" ? T("expired") : T("signInToSee")),
  estimate: (w) => T(w.basis === "budget" ? "vsBudget" : "volumeOnly"),
  // Expired or signed out with numbers kept from before: still offer Renew or Sign in under them.
  extra: (p, snap) => (needsSetup(p, snap) ? setup(snap) : null),
  glanceAction: (p, snap) => (needsSetup(p, snap) ? glanceAction(snap) : null),
  afterDraw: (p, snap) => host.actions.update("statusline", { hidden: !(needsSetup(p, snap) && snap.claudeBridge === "on"), text: T("removeStatus") }),
  onData({ data, config, runner }, p) {
    lastSnap = data;
    if (data.claudeAccount !== "expired") renewFailed = null;
    // Each reading that finds the sign-in expired; the host keeps tries 30 minutes apart.
    if (runner && p && config.autoRenew && data.claudeAccount === "expired" && !renewFailed) renew(true);
  },
  onRender({ data, config }) {
    lastSnap = data;
    lastConfig = config;
  },
});
