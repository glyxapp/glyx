// Jira Cloud through its REST API (v3): one JQL search on the site in the widget's options, with
// your email and an API token. The search is the enhanced one (/rest/api/3/search/jql), which
// replaced /rest/api/3/search; it pages with a token and no longer says how many match, so the
// totals are counted from the one page the widget asks for.
//
// Jira Cloud takes an API token only as HTTP Basic auth. The page holds only the token's stand-in,
// so it cannot encode "email:token" itself: it hands both to host.fetch's `auth.basic`, and the
// host puts the token in and writes the Authorization header on the way to the site.
const PAGE = 100;
const FIELDS = "summary,status,priority,duedate,updated";
const DEFAULT_JQL = "assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC, updated DESC";

// Jira's status categories (statusCategory.key), in the order the widget shows them.
const GROUPS = {
  indeterminate: { en: "In progress", vi: "Đang làm" },
  new: { en: "To do", vi: "Cần làm" },
  done: { en: "Done", vi: "Xong" },
};
const ALL = { en: "Issues", vi: "Issue" };
// The colour of each category when Jira does not name one.
const COLOR_OF = { new: "blue-gray", indeterminate: "yellow", done: "green" };

const STR = {
  minutes: { en: "{n}m", vi: "{n} phút" },
  hours: { en: "{n}h", vi: "{n} giờ" },
  days: { en: "{n}d", vi: "{n} ngày" },
  now: { en: "now", vi: "vừa xong" },
  due: { en: "Due {date}", vi: "Hạn {date}" },
  dueToday: { en: "Due today", vi: "Hạn hôm nay" },
  overdue: { en: "Overdue {date}", vi: "Quá hạn {date}" },
  allClear: { en: "Nothing assigned to you", vi: "Không có issue nào giao cho bạn" },
  none: { en: "No issues match the search", vi: "Không có issue nào khớp truy vấn" },
  badAuth: { en: "Jira refused the email and API token: check them in the widget's settings", vi: "Jira từ chối email và API token: kiểm tra lại trong cài đặt widget" },
  forbidden: { en: "Jira refused access: sign in to the site once in your browser, then check the API token", vi: "Jira từ chối truy cập: đăng nhập trang một lần trên trình duyệt, rồi kiểm tra API token" },
  rateLimit: { en: "Jira rate limit, try again later", vi: "Jira đang giới hạn lượt gọi, thử lại sau" },
  notJira: { en: "No Jira at {url}: check the site in the widget's settings", vi: "Không thấy Jira ở {url}: kiểm tra trang trong cài đặt widget" },
  badSite: { en: "The Jira site is not an https:// address: check it in the widget's settings", vi: "Trang Jira không phải địa chỉ https://: kiểm tra lại trong cài đặt widget" },
  badJql: { en: "Jira could not run the search: {why}", vi: "Jira không chạy được truy vấn: {why}" },
  total: { en: "{n} issues", vi: "{n} issue" },
  inProgress: { en: "{n} in progress", vi: "{n} đang làm" },
  toDo: { en: "{n} to do", vi: "{n} cần làm" },
  overdueCount: { en: "{n} overdue", vi: "{n} quá hạn" },
  dueTodayCount: { en: "{n} due today", vi: "{n} hạn hôm nay" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);

function ago(t) {
  // An item with no date (kept as 0) has no age, rather than 56 years.
  if (!(t > 0)) return "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return T("now");
  if (m < 60) return T("minutes", { n: num(m) });
  if (m < 48 * 60) return T("hours", { n: num(Math.floor(m / 60)) });
  return T("days", { n: num(Math.floor(m / 1440)) });
}

const jqlOf = (cfg) => String(cfg.jql || "").trim() || DEFAULT_JQL;
const groupOf = (cfg) => (cfg.group === "none" ? "none" : "status");

/** The site's origin ("https://acme.atlassian.net"), whatever page of it was pasted. */
function siteOf(cfg) {
  let u;
  try {
    u = new URL(String(cfg.site || "").trim());
  } catch {
    throw new Error(T("badSite"));
  }
  if (u.protocol !== "https:") throw new Error(T("badSite"));
  return u.origin;
}


/** Jira's "2025-03-04T10:15:30.123+0700" (no colon in the offset) in ms. */
const timeOf = (s) => Date.parse(String(s || "").replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) || 0;

// Jira's default priorities by id, and the names of the common schemes, as arrows and colours.
const PRIORITY_IDS = { 1: "highest", 2: "high", 3: "medium", 4: "low", 5: "lowest" };
const PRIORITY_NAMES = { highest: "highest", blocker: "highest", critical: "highest", high: "high", major: "high", medium: "medium", low: "low", minor: "low", lowest: "lowest", trivial: "lowest" };
const ARROW = { highest: ["hi", "⇈"], high: ["hi", "↑"], medium: ["mid", "="], low: ["lo", "↓"], lowest: ["lo", "⇊"] };
const levelOf = (p) => (p ? PRIORITY_NAMES[String(p.name || "").toLowerCase()] || PRIORITY_IDS[p.id] || "" : "");

/** An issue as the widget keeps it: small, with dates in ms. */
function itemOf(n, site) {
  const f = n.fields || {};
  const cat = f.status?.statusCategory || {};
  const key = GROUPS[cat.key] ? cat.key : "new";
  return {
    key: n.key,
    title: f.summary || "",
    url: `${site}/browse/${encodeURIComponent(n.key)}`,
    status: f.status?.name || "",
    cat: key,
    color: /^[a-z-]+$/.test(cat.colorName || "") ? cat.colorName : COLOR_OF[key],
    priority: f.priority?.name || "",
    level: levelOf(f.priority),
    due: /^\d{4}-\d{2}-\d{2}$/.test(f.duedate || "") ? f.duedate : "",
    at: timeOf(f.updated),
  };
}

/** The issues in sections: by status category, or one in the search's order. */
function sectionsOf(items, group, limit) {
  const keys = group === "none" ? ["all"] : Object.keys(GROUPS);
  const out = [];
  for (const k of keys) {
    const all = k === "all" ? items : items.filter((i) => i.cat === k);
    if (all.length) out.push({ key: k, count: all.length, items: all.slice(0, limit) });
  }
  return out;
}

/** What Jira says is wrong, from { errorMessages: [...], errors: { field: message } }. */
function whyOf(body) {
  return body?.errorMessages?.[0] || Object.values(body?.errors || {})[0] || "";
}

async function load({ config, fetch }) {
  const site = siteOf(config);
  const jql = jqlOf(config);
  const url = `${site}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${FIELDS}&maxResults=${PAGE}`;
  const r = await fetch(url, {
    headers: { accept: "application/json" },
    auth: { basic: [String(config.email || "").trim(), config.token] },
    cacheTtl: "0",
  });
  let body = null;
  try {
    body = JSON.parse(r.text);
  } catch {}
  if (r.status === 401) throw new Error(T("badAuth"));
  // After a few wrong passwords Jira wants a CAPTCHA solved in the browser, and says 403.
  if (r.status === 403) throw new Error(T("forbidden"));
  if (r.status === 429) throw Object.assign(new Error(T("rateLimit")), { code: "RATE_LIMITED" });
  if (r.status === 400) throw new Error(T("badJql", { why: whyOf(body) || `HTTP ${r.status}` }));
  if (r.status === 404 || (r.status < 400 && !Array.isArray(body?.issues))) throw new Error(T("notJira", { url: site }));
  if (r.status >= 400) throw new Error(`Jira: ${whyOf(body) || `HTTP ${r.status}`}`);
  const items = body.issues.filter((x) => x && x.key).map((x) => itemOf(x, site));
  const limit = Math.min(30, Math.max(1, config.limit || 10));
  const today = todayKey();
  return {
    host: new URL(site).host,
    custom: jql !== DEFAULT_JQL,
    total: items.length,
    // isLast has been reported to stay false on the last page, so a full page decides.
    more: items.length >= PAGE,
    started: items.filter((i) => i.cat === "indeterminate").length,
    todo: items.filter((i) => i.cat === "new").length,
    overdue: items.filter((i) => i.cat !== "done" && i.due && i.due < today).length,
    dueToday: items.filter((i) => i.cat !== "done" && i.due === today).length,
    sections: sectionsOf(items, groupOf(config), limit),
  };
}

/** Today in the user's time zone, as "YYYY-MM-DD". */
const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** A due date as shown: its words and whether it is past ("fail") or today ("warn"). */
function dueOf(ymd, today = todayKey()) {
  if (!ymd) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "short", timeZone: "UTC", ...(String(y) !== today.slice(0, 4) ? { year: "numeric" } : null) })
    .format(Date.UTC(y, m - 1, d));
  if (ymd < today) return { level: "fail", text: T("overdue", { date }) };
  if (ymd === today) return { level: "warn", text: T("dueToday") };
  return { level: "", text: T("due", { date }) };
}

function row(item, today) {
  const li = el("li", "issue");
  li.dataset.item = item.url;
  li.dataset.url = item.url;
  li.dataset.copy = item.key;
  const a = el("a", `row cat-${item.color}`);
  a.href = item.url;
  const st = el("span", "st");
  st.title = item.status;
  const arrow = ARROW[item.level];
  const pri = el("span", `pri ${arrow?.[0] || ""}`, arrow?.[1] || "");
  if (item.priority) pri.title = item.priority;
  // A done issue is no longer late.
  const due = item.cat === "done" ? null : dueOf(item.due, today);
  const age = el("span", "ago", ago(item.at));
  age.dataset.at = String(item.at);
  const meta = el("div", "m",
    el("span", "key", item.key),
    item.status ? el("span", "status", item.status) : null,
    due ? el("span", `due ${due.level}`, due.text) : null,
    age);
  a.append(st, el("span", "t", item.title), pri, meta);
  a.title = `${item.key} · ${item.title}${item.status ? ` · ${item.status}` : ""}${item.priority ? ` · ${item.priority}` : ""}`;
  li.append(a);
  return li;
}

const totalText = (data) => (data.more ? `${num(data.total)}+` : num(data.total));

// The day the rows were drawn on: a due date turns "today" or "overdue" at midnight.
let drawnOn = "";

function draw(data) {
  const list = document.getElementById("rows");
  const today = (drawnOn = todayKey());
  const out = [];
  for (const s of data.sections) {
    out.push(el("li", "sep", host.t(GROUPS[s.key] || ALL), el("b", "", num(s.count))));
    out.push(...s.items.map((it) => row(it, today)));
  }
  list.replaceChildren(...out);
  document.getElementById("clear").hidden = out.length > 0;
  document.getElementById("clearText").textContent = T(data.custom ? "none" : "allClear");
  document.getElementById("who").textContent = `${data.host} · ${T("total", { n: totalText(data) })}`;
}

/** How many are open and late, for the tray and pills and the card's own glance view. */
function glanceOf(data) {
  if (!data) return null;
  const parts = [T("inProgress", { n: num(data.started) }), T("toDo", { n: num(data.todo) })];
  const alerts = [
    data.overdue ? T("overdueCount", { n: num(data.overdue) }) : "",
    data.dueToday ? T("dueTodayCount", { n: num(data.dueToday) }) : "",
  ].filter(Boolean);
  return {
    emoji: "🎫",
    text: totalText(data),
    sub: `${parts.join(" · ")}${alerts.length ? `\n${alerts.join(" · ")}` : ""}`,
    level: data.overdue ? "error" : data.dueToday ? "warn" : "ok",
    tooltip: [T("total", { n: totalText(data) }), ...parts, ...alerts].join(" · "),
  };
}

function updateAges() {
  for (const span of document.querySelectorAll(".ago[data-at]")) {
    const text = ago(Number(span.dataset.at));
    if (span.textContent !== text) span.textContent = text;
  }
}

host.widget({
  // The token (its fingerprint, the SDK's), the site, the email, the search, the grouping and the
  // limit decide what is asked.
  source: {
    key: (c) => [String(c.site || "").trim(), String(c.email || "").trim().toLowerCase(), jqlOf(c), groupOf(c), c.limit || 10],
    load,
    keep: "1d",
  },
  tick: "minute",
  render({ data, changed }) {
    if (!data) return;
    if (changed.every((c) => c === "now") && todayKey() === drawnOn) return updateAges();
    draw(data);
  },
  glance: ({ data }) => glanceOf(data),
});
