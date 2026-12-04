// Claude mode: whether Claude Code bills the subscription or an API key (ANTHROPIC_API_KEY), and a
// switch between the two. The host does the changing (svc/ai_usage/claude_auth.rs): it puts the key
// in Claude Code's settings.json or the user's Windows variables, or takes it out, and keeps it in
// Credential Manager. A key goes to the host once; only its last four characters come back.
(() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    sub: { en: "Subscription", vi: "Gói subscription" },
    api: { en: "API key", vi: "API key" },
    subShort: { en: "Plan", vi: "Gói" },
    apiShort: { en: "API", vi: "API" },
    modeGroup: { en: "What Claude Code uses", vi: "Claude Code dùng gì" },
    usingSub: { en: "Claude Code is using your plan", vi: "Claude Code đang dùng hạn mức gói" },
    usingApi: { en: "Claude Code is billing an API key", vi: "Claude Code đang tính tiền vào API key" },
    plan: { en: "Plan {plan}", vi: "Gói {plan}" },
    signedOut: { en: "Not signed in to Claude Code", vi: "Chưa đăng nhập Claude Code" },
    expired: { en: "Sign-in needs renewing", vi: "Đăng nhập cần làm mới" },
    pSettings: { en: "settings.json", vi: "settings.json" },
    pUser: { en: "Windows variable", vi: "biến Windows" },
    pMachine: { en: "machine variable", vi: "biến của cả máy" },
    pHelper: { en: "apiKeyHelper in settings.json", vi: "apiKeyHelper trong settings.json" },
    keyIn: { en: "{key} · {place}", vi: "{key} · {place}" },
    alsoIn: { en: "Also set: {list}", vi: "Còn đặt ở: {list}" },
    applies: { en: "New Claude Code sessions use it. Check with /status.", vi: "Phiên Claude Code mới sẽ dùng. Kiểm tra bằng /status." },
    appliesUser: { en: "Open terminals, VS Code and the Claude app again to use it. Check with /status.", vi: "Mở lại terminal, VS Code và app Claude để áp dụng. Kiểm tra bằng /status." },
    machineStays: { en: "A key is set for the whole machine, so Claude Code still bills it. Only an administrator can remove it.", vi: "Có key đặt cho cả máy nên Claude Code vẫn tính tiền vào đó. Chỉ quản trị viên gỡ được." },
    helperStays: { en: "settings.json has an apiKeyHelper, which Claude Code uses over your plan. Remove it there to use the plan.", vi: "settings.json có apiKeyHelper, Claude Code dùng nó thay cho gói. Gỡ nó trong file để dùng gói." },
    noKey: { en: "Paste an API key below first.", vi: "Dán API key ở dưới trước." },
    failed: { en: "Could not switch. {error}", vi: "Không chuyển được. {error}" },
    switched: { en: "Now using {mode}.", vi: "Đã chuyển sang {mode}." },
    // The page
    title: { en: "Claude mode", vi: "Chế độ Claude" },
    why: { en: "Claude Code bills ANTHROPIC_API_KEY whenever it finds one, even while you are signed in with a plan. Subscription takes the key out; API key puts it back.", vi: "Claude Code tính tiền vào ANTHROPIC_API_KEY bất cứ khi nào thấy biến này, kể cả khi đã đăng nhập gói. Gói subscription gỡ key ra; API key đặt key lại." },
    keyH: { en: "API key", vi: "API key" },
    keyP: { en: "Saved in Windows Credential Manager on this PC, so switching back needs no pasting. Get one at console.anthropic.com › API keys.", vi: "Lưu trong Windows Credential Manager trên máy này, chuyển lại không cần dán. Lấy key ở console.anthropic.com › API keys." },
    savedKey: { en: "Saved key", vi: "Key đã lưu" },
    noSaved: { en: "No key saved yet", vi: "Chưa lưu key nào" },
    keyField: { en: "New key", vi: "Key mới" },
    keyHolder: { en: "sk-ant-…", vi: "sk-ant-…" },
    save: { en: "Save key", vi: "Lưu key" },
    replace: { en: "Replace key", vi: "Thay key" },
    saved: { en: "Key saved.", vi: "Đã lưu key." },
    forget: { en: "Delete saved key", vi: "Xoá key đã lưu" },
    forgetQ: { en: "Delete the saved key? A key in use stays in use; to switch back to API key later, paste it again.", vi: "Xoá key đã lưu? Key đang dùng vẫn được dùng; muốn chuyển lại API key sau này thì phải dán lại." },
    forgot: { en: "Saved key deleted.", vi: "Đã xoá key đã lưu." },
    whereH: { en: "Where the API key goes", vi: "Đặt API key ở đâu" },
    wSettings: { en: "Claude Code's settings.json", vi: "settings.json của Claude Code" },
    wSettingsP: { en: "Only Claude Code sees it. New sessions use it at once.", vi: "Chỉ Claude Code thấy key. Phiên mới dùng ngay." },
    wUser: { en: "Windows variables (your user)", vi: "Biến môi trường Windows (người dùng)" },
    wUserP: { en: "Every program sees it, SDKs and scripts too. Open apps need starting again.", vi: "Mọi chương trình đều thấy, cả SDK và script. App đang mở phải mở lại." },
    machineH: { en: "Key set for the whole machine", vi: "Key đặt cho cả máy" },
    machineP: { en: "Run this in PowerShell as administrator, then start Claude Code again:", vi: "Chạy lệnh này trong PowerShell với quyền quản trị, rồi mở lại Claude Code:" },
    copy: { en: "Copy", vi: "Sao chép" },
    copied: { en: "Copied.", vi: "Đã sao chép." },
    subLine: { en: "Uses your plan's quota", vi: "Dùng hạn mức của gói" },
    apiLine: { en: "Billed to the API key", vi: "Tính tiền vào API key" },
    usageH: { en: "Usage", vi: "Mức dùng" },
    w5h: { en: "5-hour limit", vi: "Giới hạn 5 giờ" },
    w7d: { en: "Weekly limit", vi: "Giới hạn tuần" },
    resets: { en: "Resets {when}", vi: "Đặt lại {when}" },
    quotaApi: { en: "Your plan's quota. Claude Code does not use it while it bills the API key.", vi: "Hạn mức của gói. Claude Code không dùng tới khi đang tính tiền vào API key." },
    noQuota: { en: "The plan's quota shows once Claude Code is signed in.", vi: "Hạn mức của gói hiện khi Claude Code đã đăng nhập." },
    tokensH: { en: "Tokens, last 7 days", vi: "Token 7 ngày qua" },
    tokensToday: { en: "Today {n}", vi: "Hôm nay {n}" },
    tokensName: { en: "Tokens", vi: "Token" },
    tokensChart: { en: "Tokens per day for the last 7 days", vi: "Token mỗi ngày trong 7 ngày qua" },
    day: { en: "Day", vi: "Ngày" },
    source: { en: "Quota from Anthropic, checked {ago}. Tokens counted from Claude Code's logs on this PC, in either mode, cache reads left out.", vi: "Hạn mức lấy từ Anthropic, kiểm tra {ago}. Token đếm từ nhật ký Claude Code trên máy này, ở cả hai chế độ, không tính cache read." },
    sourceNoQuota: { en: "Tokens counted from Claude Code's logs on this PC, in either mode, cache reads left out.", vi: "Token đếm từ nhật ký Claude Code trên máy này, ở cả hai chế độ, không tính cache read." },
  });
  const MACHINE_CMD = "[Environment]::SetEnvironmentVariable('ANTHROPIC_API_KEY', $null, 'Machine')";

  const root = document.getElementById("root");
  let st = null;
  let busy = false;
  let place = "settings";
  let message = null; // { text, kind: "ok" | "warn" | "err" } after an action
  let draft = "";
  let editing = false; // the key field shown over a saved key
  let usage = null; // host.aiUsage's snapshot: the plan's quota and tokens per day, on the app's page only

  /** The user's time zone (Settings) as Date.getTimezoneOffset gives it, UTC minus local in minutes: the host's "today". */
  function tzOffset(at = Date.now()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: host.timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
      .formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Math.round((Math.floor(at / 60000) * 60000 - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)) / 60000);
  }

  async function readUsage() {
    if (host.mode !== "panel") return;
    try {
      usage = await host.aiUsage({ tzOffsetMinutes: tzOffset() });
    } catch {
      usage = null;
    }
    if (!busy) draw();
  }

  const errText = (e) => e?.message || String(e);
  const say = (text, kind) => {
    message = { text, kind };
    host.ui?.announce?.(text, { assertive: kind !== "ok" });
  };

  async function fresh() {
    readUsage();
    try {
      st = await host.claudeAuth.status();
    } catch (e) {
      say(errText(e), "err");
    }
    draw();
  }

  async function act(fn, okText) {
    if (busy) return;
    busy = true;
    message = null;
    draw();
    try {
      st = await fn();
      if (okText) say(okText, "ok");
    } catch (e) {
      say(T("failed", { error: errText(e) }), "err");
    } finally {
      busy = false;
      draw();
    }
  }

  const hasKey = () => !!(st && (st.saved || st.active || draft.trim()));

  async function switchTo(mode) {
    if (!st || busy) return;
    // A key saved on the app's page since this card last looked: asked again before saying there is none.
    if (mode === "api" && !hasKey()) st = await host.claudeAuth.status().catch(() => st);
    if (mode === "api" && !hasKey()) {
      if (host.mode !== "panel") return host.openApp?.();
      say(T("noKey"), "warn");
      editing = true;
      draw();
      return document.querySelector('[data-key="key"]')?.focus();
    }
    const args = mode === "api" ? { mode, place, key: draft.trim() || undefined } : { mode };
    act(async () => {
      const s = await host.claudeAuth.set(args);
      draft = "";
      editing = false;
      return s;
    }, T("switched", { mode: T(mode === "api" ? "api" : "sub") }));
  }

  function seg() {
    if (host.mode === "panel") return bigSwitch();
    const box = el("div", "g-seg mode-seg");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", T("modeGroup"));
    for (const mode of ["subscription", "api"]) {
      const b = el("button", "", el("span", "long", T(mode === "api" ? "api" : "sub")), el("span", "short", T(mode === "api" ? "apiShort" : "subShort")));
      b.type = "button";
      b.dataset.key = `seg-${mode}`;
      b.setAttribute("aria-pressed", String(st?.mode === mode));
      b.disabled = busy || !st;
      b.addEventListener("click", () => st?.mode !== mode && switchTo(mode));
      box.append(b);
    }
    return box;
  }

  /** The app's page: the two ways as two large buttons side by side, in the middle. */
  function bigSwitch() {
    const box = el("div", "big-switch");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", T("modeGroup"));
    for (const mode of ["subscription", "api"]) {
      const on = st?.mode === mode;
      const b = el("button", `way ${on ? "on" : ""}`, el("i", `dot ${mode === "api" ? "api" : "subscription"}`), el("span", "way-text", el("b", "", T(mode === "api" ? "api" : "sub")), el("small", "", on ? detail() : T(mode === "api" ? "apiLine" : "subLine"))));
      b.type = "button";
      b.dataset.key = `seg-${mode}`;
      b.setAttribute("aria-pressed", String(on));
      b.disabled = busy || !st;
      b.addEventListener("click", () => !on && switchTo(mode));
      box.append(b);
    }
    return box;
  }

  const placeName = (p) => T(p === "settings" ? "pSettings" : p === "user" ? "pUser" : "pMachine");

  /** What is in force, in a few words: the plan, or the key and where it is. */
  function detail() {
    if (!st) return "";
    if (st.mode === "api") return st.active ? T("keyIn", { key: st.places[st.active], place: placeName(st.active) }) : T("pHelper");
    if (st.account === "signedOut" || st.account === "noCli") return T("signedOut");
    if (st.account === "expired") return T("expired");
    return st.plan ? T("plan", { plan: st.plan }) : "";
  }

  /** Why Claude Code still bills a key after Subscription, if it does. */
  function blocker() {
    if (!st || st.mode !== "api") return null;
    if (st.active === "machine") return T("machineStays");
    if (st.helper && !st.active) return T("helperStays");
    return null;
  }

  const note = (text, kind) => el("p", `note ${kind || ""}`, text);
  const after = () => (message?.kind === "ok" && st?.mode === "api" ? `${message.text} ${T(st.active === "user" ? "appliesUser" : "applies")}` : message?.text);

  function drawCard() {
    root.className = "card";
    const why = blocker();
    const meta = el("div", "meta", el("i", `dot ${why ? "warn" : st?.mode || ""}`), el("span", "", detail()));
    meta.title = why || detail();
    const parts = [seg(), meta];
    const text = why || (message && after());
    if (text) {
      const n = note(text, why ? "warn" : message.kind);
      n.title = text;
      parts.push(n);
    }
    host.ui.keepFocus(root, () => root.replaceChildren(...parts));
  }

  /** A key left in a place that is not the one used, said under the switch. */
  function others() {
    const list = ["settings", "user", "machine"].filter((p) => st.places[p] && p !== st.active).map((p) => `${st.places[p]} · ${placeName(p)}`);
    return list.length ? note(T("alsoIn", { list: list.join(", ") }), "warn") : null;
  }

  function keySection() {
    const sec = el("section", "sec", el("h2", "", T("keyH")), el("p", "", T("keyP")));
    if (st.saved && !editing) {
      const replace = el("button", "btn", T("replace"));
      replace.type = "button";
      replace.dataset.key = "replace";
      replace.disabled = busy;
      replace.addEventListener("click", () => {
        editing = true;
        draw();
        document.querySelector('[data-key="key"]')?.focus();
      });
      const forget = el("button", "btn danger", T("forget"));
      forget.type = "button";
      forget.disabled = busy;
      forget.addEventListener("click", async () => {
        if (!(await host.confirm(T("forgetQ"), { ok: T("forget") }))) return;
        act(() => host.claudeAuth.forgetKey(), T("forgot"));
      });
      sec.append(el("div", "saved-row", el("span", "saved-label", T("savedKey")), el("code", "saved-key", st.saved), el("span", "g-grow"), replace, forget));
      return sec;
    }
    const input = el("input");
    input.type = "password";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = T("keyHolder");
    input.value = draft;
    input.dataset.key = "key";
    input.addEventListener("input", () => (draft = input.value));
    const save = el("button", "btn primary", T("save"));
    save.type = "button";
    save.disabled = busy;
    const submit = () => {
      if (!draft.trim()) {
        say(T("noKey"), "warn");
        return draw();
      }
      act(async () => {
        const s = await host.claudeAuth.saveKey({ key: draft.trim() });
        draft = "";
        editing = false;
        return s;
      }, T("saved"));
    };
    save.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => e.key === "Enter" && submit());
    if (!st.saved) sec.append(el("p", "hint", T("noSaved")));
    sec.append(el("div", "keyrow", el("label", "g-field", el("span", "", T("keyField")), input), save));
    return sec;
  }

  function whereSection() {
    const choice = el("div", "choice");
    choice.setAttribute("role", "radiogroup");
    choice.setAttribute("aria-label", T("whereH"));
    for (const [value, label, desc] of [["settings", "wSettings", "wSettingsP"], ["user", "wUser", "wUserP"]]) {
      const radio = el("input");
      radio.type = "radio";
      radio.name = "place";
      radio.value = value;
      radio.checked = place === value;
      radio.dataset.key = `place-${value}`;
      radio.disabled = busy;
      radio.addEventListener("change", () => {
        place = value;
        host.config?.patch?.({ place: value }).catch(() => {});
        // While the key is on, it moves to the new place.
        if (st.mode === "api" && (st.active === "settings" || st.active === "user") && st.active !== value) {
          act(() => host.claudeAuth.set({ mode: "api", place: value }), T("switched", { mode: T("api") }));
        } else draw();
      });
      choice.append(el("label", "opt", radio, el("span", "opt-text", el("b", "", T(label)), el("span", "", T(desc)))));
    }
    return el("section", "sec", el("h2", "", T("whereH")), choice);
  }

  const tokens = (n) => (n >= 1e6 ? `${host.format.number(n / 1e6, { digits: 1 })}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
  const resetText = (epoch) => {
    const d = new Date(epoch * 1000);
    const day = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(t);
    return new Intl.DateTimeFormat(host.locale, { weekday: day(d) === day(new Date()) ? undefined : "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: host.timeZone }).format(d);
  };

  /** One limit: its name, the share used in words and as a bar, when it resets. Only the server's figures. */
  function meter(w) {
    const pct = Math.max(0, Math.min(100, w.usedPct));
    const level = pct >= 90 ? "err" : pct >= 75 ? "warn" : "";
    const bar = el("div", `bar ${level}`, el("i"));
    bar.firstChild.style.width = `${pct}%`;
    bar.setAttribute("role", "meter");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", String(Math.round(pct)));
    bar.setAttribute("aria-label", T(w.kind === "5h" ? "w5h" : "w7d"));
    return el("div", "meter",
      el("div", "meter-top", el("span", "", T(w.kind === "5h" ? "w5h" : "w7d")), el("b", "", `${Math.round(pct)}%`)),
      bar,
      el("small", "", w.resetsAt ? T("resets", { when: resetText(w.resetsAt) }) : ""));
  }

  function usageSection() {
    const c = usage?.providers?.find((p) => p.id === "claude");
    if (!c) return null;
    const sec = el("section", "sec usage", el("h2", "", T("usageH")));
    const exact = (c.windows || []).filter((w) => w.source === "server" && Number.isFinite(w.usedPct));
    if (exact.length) {
      sec.append(el("div", "meters", ...exact.map(meter)));
      if (st.mode === "api") sec.append(el("p", "hint", T("quotaApi")));
    } else if (st.mode === "subscription") sec.append(el("p", "hint", T("noQuota")));
    const days = (c.days || []).slice(-7);
    if (days.some((d) => d.freshTokens > 0)) {
      const values = days.map((d) => d.freshTokens || 0);
      const names = days.map((d) => new Intl.DateTimeFormat(host.locale, { weekday: "short", timeZone: host.timeZone }).format(new Date((d.start + 43200) * 1000)));
      const chart = el("div", "chart");
      const head = el("div", "chart-head", el("span", "", T("tokensH")), el("b", "", T("tokensToday", { n: tokens(values[values.length - 1]) })));
      const axis = el("div", "chart-days", ...names.map((n, i) => el("span", i === names.length - 1 ? "today" : "", n)));
      const table = el("table", "g-sr", el("caption", "", T("tokensChart")), el("tr", "", el("th", "", T("day")), el("th", "", T("tokensName"))), ...days.map((d, i) => el("tr", "", el("td", "", names[i]), el("td", "", host.format.number(values[i], { digits: 0 })))));
      sec.append(el("div", "tokens", head, chart, axis, table));
      requestAnimationFrame(() => globalThis.GlyxCharts?.bars(chart, { labels: names, values, color: "var(--accent)", name: T("tokensName"), format: (v) => host.format.number(v, { digits: 0 }), axisFormat: tokens, left: 44, height: 120, maxWidth: 34, label: T("tokensChart") }));
    }
    const checked = usage.claudeCheckedAt;
    sec.append(el("p", "hint source", exact.length && checked ? T("source", { ago: host.format.relative(checked * 1000) }) : T("sourceNoQuota")));
    return sec;
  }

  function machineSection() {
    const copy = el("button", "btn sm", T("copy"));
    copy.type = "button";
    copy.addEventListener("click", () => host.clipboard.write(MACHINE_CMD).then(() => host.ui?.announce?.(T("copied")), () => {}));
    return el("section", "sec", el("h2", "", T("machineH")), el("p", "", T("machineP")), el("div", "cmd-row", el("code", "cmd", MACHINE_CMD), copy));
  }

  function drawScreen() {
    root.className = "screen g-page narrow";
    const head = el("header", "g-apphead", el("h1", "", T("title")));
    if (!st) {
      if (message) return root.replaceChildren(head, note(message.text, "err"));
      return root.replaceChildren(head);
    }
    const top = el("section", "sec first hero", el("p", "hero-q", T(st.mode === "api" ? "usingApi" : "usingSub")), seg());
    const why = blocker();
    if (why) top.append(note(why, "warn"));
    const extra = others();
    if (extra) top.append(extra);
    if (message) {
      const n = note(after(), message.kind);
      n.setAttribute("role", message.kind === "ok" ? "status" : "alert");
      top.append(n);
    }
    top.append(el("p", "why", T("why")));
    const parts = [head, top, usageSection(), keySection(), whereSection()].filter(Boolean);
    if (st.places.machine) parts.push(machineSection());
    host.ui.keepFocus(root, () => root.replaceChildren(...parts));
  }

  function draw() {
    if (host.mode === "panel") drawScreen();
    else drawCard();
  }

  // The card's page and the app's page are two pages: what one changed, the other reads again when shown.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && !busy && fresh());

  host.actions.on("open", () => host.openApp?.());
  host.setHeader?.({ refresh: false });
  let first = true;
  host.widget({
    source: {
      async load() {
        return host.claudeAuth.status();
      },
    },
    render({ data, config }) {
      place = config?.place === "user" ? "user" : "settings";
      if (data && !busy) st = data;
      draw();
      if (!first) readUsage();
      // The source may hand a page what another page read before a change: read it once more.
      if (first) {
        first = false;
        fresh();
      }
    },
  });
})();
