// Linear through its GraphQL API, with a personal API key (a secret: the page only holds its
// stand-in, the host puts the key in on the way to api.linear.app). One request: who you are and
// the issues assigned to you whose state is one of the kinds the widget shows (never completed or
// canceled ones), newest first. The widget groups them by kind of state, in the order you work
// through them, and puts the most urgent first in each.
const API = "https://api.linear.app/graphql";
// One page, a generous one: the totals beside the titles are counted from it. Linear allows 250.
const PAGE = 100;

// Linear's kinds of workflow state (WorkflowState.type) the widget can show, in its order.
const GROUPS = {
  started: { en: "In progress", vi: "Đang làm" },
  unstarted: { en: "To do", vi: "Cần làm" },
  triage: { en: "Triage", vi: "Chờ phân loại" },
  backlog: { en: "Backlog", vi: "Backlog" },
};

const STR = {
  minutes: { en: "{n}m", vi: "{n} phút" },
  hours: { en: "{n}h", vi: "{n} giờ" },
  days: { en: "{n}d", vi: "{n} ngày" },
  now: { en: "now", vi: "vừa xong" },
  due: { en: "Due {date}", vi: "Hạn {date}" },
  dueToday: { en: "Due today", vi: "Hạn hôm nay" },
  overdue: { en: "Overdue {date}", vi: "Quá hạn {date}" },
  cycle: { en: "Cycle {n}", vi: "Chu kỳ {n}" },
  urgent: { en: "Urgent", vi: "Khẩn cấp" },
  high: { en: "High", vi: "Cao" },
  medium: { en: "Medium", vi: "Trung bình" },
  low: { en: "Low", vi: "Thấp" },
  noPriority: { en: "No priority", vi: "Không ưu tiên" },
  allClear: { en: "Nothing assigned to you", vi: "Không có issue nào giao cho bạn" },
  badKey: { en: "Linear refused the API key: check it in the widget's settings", vi: "Linear từ chối API key: kiểm tra lại trong cài đặt widget" },
  rateLimit: { en: "Linear rate limit, try again later", vi: "Linear đang giới hạn lượt gọi, thử lại sau" },
  open: { en: "{n} open", vi: "{n} đang mở" },
  inProgress: { en: "{n} in progress", vi: "{n} đang làm" },
  toDo: { en: "{n} to do", vi: "{n} cần làm" },
  overdueCount: { en: "{n} overdue", vi: "{n} quá hạn" },
  urgentCount: { en: "{n} urgent", vi: "{n} khẩn cấp" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);

// Linear's priorities: 0 none, 1 urgent, 2 high, 3 medium, 4 low.
const PRIORITY = { 1: "urgent", 2: "high", 3: "medium", 4: "low" };
/** Where a priority sorts: urgent first, none after low. */
const rank = (p) => (p >= 1 && p <= 4 ? p : 5);

function ago(t) {
  // An item with no date (kept as 0) has no age, rather than 56 years.
  if (!(t > 0)) return "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return T("now");
  if (m < 60) return T("minutes", { n: num(m) });
  if (m < 48 * 60) return T("hours", { n: num(Math.floor(m / 60)) });
  return T("days", { n: num(Math.floor(m / 1440)) });
}

const statesOf = (cfg) => (cfg.states?.length ? cfg.states : Object.keys(GROUPS)).filter((s) => GROUPS[s]);
const teamOf = (cfg) => String(cfg.team || "").trim();

const QUERY = `query Assigned($first: Int!, $filter: IssueFilter) {
  viewer {
    name
    displayName
    assignedIssues(first: $first, filter: $filter, orderBy: updatedAt) {
      nodes {
        identifier title url priority dueDate updatedAt
        state { name type color }
        cycle { number name }
        project { name }
      }
      pageInfo { hasNextPage }
    }
  }
}`;

/** "#5e6ad2" as Linear sends a state's colour, or nothing for anything that is not one. */
const colorOf = (c) => (typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c) ? c : "");

/** An issue as the widget keeps it: small, with dates in ms. */
function itemOf(n) {
  return {
    id: n.identifier || "",
    title: n.title || "",
    url: n.url,
    priority: Number.isInteger(n.priority) ? n.priority : 0,
    due: /^\d{4}-\d{2}-\d{2}$/.test(n.dueDate || "") ? n.dueDate : "",
    at: Date.parse(n.updatedAt) || 0,
    type: n.state?.type || "",
    state: n.state?.name || "",
    color: colorOf(n.state?.color),
    // A cycle's own name, or its number to be put in words when drawn.
    cycle: n.cycle?.name || "",
    cycleNo: Number.isFinite(n.cycle?.number) ? n.cycle.number : null,
    project: n.project?.name || "",
  };
}

/** Most urgent first; then the nearest due date, then the most recently changed. */
function compare(a, b) {
  return rank(a.priority) - rank(b.priority) || (a.due || "9999").localeCompare(b.due || "9999") || b.at - a.at;
}

/** The issues by kind of state, in the widget's order, sorted; each group's total and its first `limit`. */
function groupsOf(items, states, limit) {
  const out = {};
  for (const s of states) {
    const all = items.filter((i) => i.type === s).sort(compare);
    out[s] = { count: all.length, items: all.slice(0, limit) };
  }
  return out;
}

/** The first error Linear names, by its code where it gives one. */
const codeOf = (body) => body?.errors?.[0]?.extensions?.code || "";

async function load({ config, fetch }) {
  const states = statesOf(config);
  const team = teamOf(config);
  const filter = { state: { type: { in: states } }, ...(team ? { team: { key: { eqIgnoreCase: team } } } : null) };
  const r = await fetch(API, {
    method: "POST",
    // A personal key goes as it is, without "Bearer" (that is for OAuth tokens).
    headers: { authorization: config.key, "content-type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { first: PAGE, filter } }),
    cacheTtl: "0",
  });
  let body = null;
  try {
    body = JSON.parse(r.text);
  } catch {}
  // Linear answers a bad key or too many requests with 400 and a code in the errors.
  const code = codeOf(body);
  if (r.status === 401 || r.status === 403 || code === "AUTHENTICATION_ERROR") throw new Error(T("badKey"));
  if (r.status === 429 || code === "RATELIMITED") throw Object.assign(new Error(T("rateLimit")), { code: "RATE_LIMITED" });
  const viewer = body?.data?.viewer;
  if (!viewer) throw new Error(`Linear: ${body?.errors?.[0]?.message || (r.status >= 400 ? `HTTP ${r.status}` : "no data")}`);
  const conn = viewer.assignedIssues || {};
  const items = (conn.nodes || []).filter((x) => x && x.url).map(itemOf);
  const limit = Math.min(30, Math.max(1, config.limit || 10));
  return {
    name: viewer.displayName || viewer.name || "",
    total: items.length,
    more: !!conn.pageInfo?.hasNextPage,
    overdue: items.filter((i) => i.due && i.due < todayKey()).length,
    urgent: items.filter((i) => i.priority === 1).length,
    groups: groupsOf(items, states, limit),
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

function priorityOf(p) {
  const name = PRIORITY[p];
  const mark = p === 1 ? el("span", "pri p1", "!") : el("span", `pri p${p}`, ...(name ? [el("i"), el("i"), el("i")] : []));
  mark.title = T(name || "noPriority");
  return mark;
}

/** A state's name for comparing: "Todo", "To do" and "To Do" are the same. */
const plain = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");

function row(item, today) {
  const li = el("li", "issue");
  li.dataset.item = item.url;
  li.dataset.url = item.url;
  li.dataset.copy = item.id;
  const a = el("a", "row");
  a.href = item.url;
  const st = el("span", `st ${item.type}`);
  if (item.color) st.style.setProperty("--c", item.color);
  st.title = item.state;
  const due = dueOf(item.due, today);
  const cycle = item.cycle || (item.cycleNo != null ? T("cycle", { n: num(item.cycleNo) }) : "");
  const where = [item.project, cycle].filter(Boolean).join(" · ");
  const age = el("span", "ago", ago(item.at));
  age.dataset.at = String(item.at);
  const meta = el("div", "m",
    el("span", "id", item.id),
    // The state's own name ("In Review"), unless it is the group's title over again.
    item.state && plain(item.state) !== plain(host.t(GROUPS[item.type])) ? el("span", "tag", item.state) : null,
    due ? el("span", `due ${due.level}`, due.text) : null,
    where ? el("span", "where", where) : null,
    age);
  a.append(st, el("span", "t", item.title), priorityOf(item.priority), meta);
  a.title = `${item.id} · ${item.title}${item.state ? ` · ${item.state}` : ""}`;
  li.append(a);
  return li;
}

// The day the rows were drawn on: a due date turns "today" or "overdue" at midnight.
let drawnOn = "";

function draw(data, cfg) {
  const list = document.getElementById("rows");
  const today = (drawnOn = todayKey());
  const out = [];
  for (const s of statesOf(cfg)) {
    const g = data.groups[s];
    if (!g?.items.length) continue;
    out.push(el("li", "sep", host.t(GROUPS[s]), el("b", "", num(g.count))));
    out.push(...g.items.map((it) => row(it, today)));
  }
  list.replaceChildren(...out);
  document.getElementById("clear").hidden = out.length > 0;
  document.getElementById("clearText").textContent = T("allClear");
  const total = data.more ? `${num(data.total)}+` : num(data.total);
  document.getElementById("who").textContent = [data.name, T("open", { n: total })].filter(Boolean).join(" · ");
}

/** How many are open and in progress, for the tray and pills and the card's own glance view. */
function glanceOf(data) {
  if (!data) return null;
  const g = data.groups;
  const total = data.more ? `${num(data.total)}+` : num(data.total);
  const parts = [
    g.started ? T("inProgress", { n: num(g.started.count) }) : "",
    g.unstarted ? T("toDo", { n: num(g.unstarted.count) }) : "",
  ].filter(Boolean);
  const alerts = [
    data.overdue ? T("overdueCount", { n: num(data.overdue) }) : "",
    data.urgent ? T("urgentCount", { n: num(data.urgent) }) : "",
  ].filter(Boolean);
  return {
    emoji: "📋",
    text: total,
    sub: `${(parts.length ? parts : [T("open", { n: total })]).join(" · ")}${alerts.length ? `\n${alerts.join(" · ")}` : ""}`,
    level: data.overdue ? "error" : data.urgent ? "warn" : "ok",
    tooltip: [T("open", { n: total }), ...parts, ...alerts].join(" · "),
  };
}

function updateAges() {
  for (const span of document.querySelectorAll(".ago[data-at]")) {
    const text = ago(Number(span.dataset.at));
    if (span.textContent !== text) span.textContent = text;
  }
}

host.widget({
  // The key (its fingerprint, the SDK's), the kinds of state, the team and the limit decide what
  // is asked.
  source: {
    key: (c) => [statesOf(c), teamOf(c).toUpperCase(), c.limit || 10],
    load,
    keep: "1d",
  },
  tick: "minute",
  render({ data, config, changed }) {
    if (!data) return;
    if (changed.every((c) => c === "now") && todayKey() === drawnOn) return updateAges();
    draw(data, config);
  },
  glance: ({ data }) => glanceOf(data),
});
