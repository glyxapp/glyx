// GitLab through its REST API (v4), on gitlab.com or the instance named in the widget's options,
// with a personal access token (a secret: the page only holds its stand-in, the host puts the
// token in on the way to that instance). Who you are first, then one list per section the widget
// shows: merge requests where you are a reviewer, your own (each with its head pipeline and its
// approvals, which the list leaves out), and issues assigned to you.
const DEFAULT_URL = "https://gitlab.com";
// One page per list, the most GitLab gives. The count beside a title is what came back, since
// the total travels in a header (X-Total) the host does not pass on; a full page shows as 100+.
const PAGE = 100;
// Own merge requests asked about at once: two requests each, on every refresh.
const PARALLEL = 6;

const SECTIONS = {
  review: { title: { en: "Review requested", vi: "Cần bạn review" } },
  mine: { title: { en: "Your merge requests", vi: "MR của bạn" } },
  assigned: { title: { en: "Assigned to you", vi: "Giao cho bạn" } },
};

const STR = {
  minutes: { en: "{n}m", vi: "{n} phút" },
  hours: { en: "{n}h", vi: "{n} giờ" },
  days: { en: "{n}d", vi: "{n} ngày" },
  now: { en: "now", vi: "vừa xong" },
  draft: { en: "Draft", vi: "Nháp" },
  approved: { en: "Approved", vi: "Đã duyệt" },
  approvalsLeft: { en: "{n} approvals left", vi: "Còn {n} duyệt" },
  approvalLeft: { en: "1 approval left", vi: "Còn 1 duyệt" },
  conflicts: { en: "Conflicts", vi: "Xung đột" },
  ciOk: { en: "Pipeline passed", vi: "Pipeline đã qua" },
  ciFail: { en: "Pipeline failed", vi: "Pipeline lỗi" },
  ciRun: { en: "Pipeline running", vi: "Pipeline đang chạy" },
  ciManual: { en: "Pipeline waiting for a manual job", vi: "Pipeline chờ chạy tay" },
  ciOff: { en: "Pipeline canceled or skipped", vi: "Pipeline đã huỷ hoặc bỏ qua" },
  due: { en: "Due {date}", vi: "Hạn {date}" },
  dueToday: { en: "Due today", vi: "Hạn hôm nay" },
  overdue: { en: "Overdue {date}", vi: "Quá hạn {date}" },
  allClear: { en: "Nothing waiting for you", vi: "Không có gì chờ bạn" },
  badToken: { en: "GitLab refused the token: check it in the widget's settings", vi: "GitLab từ chối token: kiểm tra lại trong cài đặt widget" },
  badScope: { en: "The token cannot read the API: give it the read_api scope", vi: "Token không đọc được API: cấp cho nó quyền read_api" },
  rateLimit: { en: "GitLab rate limit, try again later", vi: "GitLab đang giới hạn lượt gọi, thử lại sau" },
  notGitlab: { en: "No GitLab API at {url}: check the address in the widget's settings", vi: "Không thấy API GitLab ở {url}: kiểm tra địa chỉ trong cài đặt widget" },
  badUrl: { en: "The GitLab address is not a web address: check it in the widget's settings", vi: "Địa chỉ GitLab không hợp lệ: kiểm tra lại trong cài đặt widget" },
  toReview: { en: "{n} to review", vi: "{n} cần review" },
  yours: { en: "{n} of yours", vi: "{n} MR của bạn" },
  issues: { en: "{n} issues", vi: "{n} issue" },
  failed: { en: "{n} with failed pipelines", vi: "{n} MR lỗi pipeline" },
  signedAs: { en: "@{login}", vi: "@{login}" },
  signedAt: { en: "@{login} · {host}", vi: "@{login} · {host}" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);
/** A section's total: what came back, or "100+" when a full page did. */
const countText = (s) => (s.more ? `${num(s.count)}+` : num(s.count));

function ago(t) {
  // An item with no date (kept as 0) has no age, rather than 56 years.
  if (!(t > 0)) return "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return T("now");
  if (m < 60) return T("minutes", { n: num(m) });
  if (m < 48 * 60) return T("hours", { n: num(Math.floor(m / 60)) });
  return T("days", { n: num(Math.floor(m / 1440)) });
}

const sectionsOf = (cfg) => (cfg.sections?.length ? cfg.sections : ["review", "mine", "assigned"]).filter((s) => SECTIONS[s]);

/** The instance's address as typed, without a trailing slash; GitLab may live under a path. */
function baseOf(cfg) {
  const raw = String(cfg.url || "").trim() || DEFAULT_URL;
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(T("badUrl"));
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error(T("badUrl"));
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** "group/sub" from "Group/Sub/", for matching the path of a project; "" matches every one. */
const prefixOf = (cfg) => String(cfg.filter || "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
const inPrefix = (path, prefix) => !prefix || path.toLowerCase() === prefix || path.toLowerCase().startsWith(`${prefix}/`);

/** "#d9534f" as GitLab sends a label's colour, or nothing for anything that is not one. */
const colorOf = (c) => (typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c) ? c : "");

/** An item as the widget keeps it: small, with dates in ms. */
function itemOf(n, mr) {
  const ref = n.references?.full || "";
  // "group/sub/project!12" or "group/sub/project#3": the project's path is what comes before.
  const path = ref.replace(/[!#]\d+$/, "");
  return {
    mr,
    path,
    number: n.iid,
    project: n.project_id,
    title: n.title || "",
    url: n.web_url,
    at: Date.parse(n.updated_at) || 0,
    author: n.author?.username || "",
    avatar: n.author?.avatar_url || "",
    comments: n.user_notes_count || 0,
    labels: (n.labels || [])
      .slice(0, 3)
      .map((l) => (typeof l === "string" ? { name: l, color: "" } : { name: l.name, color: colorOf(l.color) })),
    ...(mr
      ? { draft: !!(n.draft ?? n.work_in_progress), conflicts: !!n.has_conflicts, ci: "", approvals: null }
      : { due: /^\d{4}-\d{2}-\d{2}$/.test(n.due_date || "") ? n.due_date : "" }),
  };
}

/** The approval state as the widget keeps it, from GitLab's (Community Edition sends fewer fields). */
function approvalsOf(a) {
  if (!a || typeof a !== "object") return null;
  return {
    approved: !!a.approved,
    left: Number.isFinite(a.approvals_left) ? a.approvals_left : 0,
    by: Array.isArray(a.approved_by) ? a.approved_by.length : 0,
  };
}

/** Runs `fn` over `list`, `n` at a time, in order. */
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
  return out;
}

async function load({ config, fetch }) {
  const base = baseOf(config);
  const api = `${base}/api/v4`;
  const get = async (path) => {
    const r = await fetch(api + path, { headers: { "private-token": config.token, accept: "application/json" }, cacheTtl: "0" });
    if (r.status === 401) throw new Error(T("badToken"));
    if (r.status === 403) throw new Error(T("badScope"));
    if (r.status === 429) throw Object.assign(new Error(T("rateLimit")), { code: "RATE_LIMITED" });
    if (r.status === 404) throw new Error(T("notGitlab", { url: base }));
    if (r.status >= 400) throw new Error(`GitLab: HTTP ${r.status}`);
    try {
      return JSON.parse(r.text);
    } catch {
      // A sign-in page or any other site at that address.
      throw new Error(T("notGitlab", { url: base }));
    }
  };

  const me = await get("/user");
  if (!me?.username) throw new Error(T("notGitlab", { url: base }));
  const names = sectionsOf(config);
  const limit = Math.min(30, Math.max(1, config.limit || 10));
  const prefix = prefixOf(config);
  const common = `state=opened&order_by=updated_at&sort=desc&with_labels_details=true&per_page=${PAGE}`;
  const paths = {
    review: `/merge_requests?scope=all&reviewer_username=${encodeURIComponent(me.username)}&${common}`,
    mine: `/merge_requests?scope=created_by_me&${common}`,
    assigned: `/issues?scope=assigned_to_me&${common}`,
  };
  const lists = await Promise.all(names.map((n) => get(paths[n])));
  const sections = {};
  names.forEach((n, i) => {
    const raw = Array.isArray(lists[i]) ? lists[i] : [];
    const all = raw.filter((x) => x && x.web_url).map((x) => itemOf(x, n !== "assigned")).filter((x) => inPrefix(x.path, prefix));
    sections[n] = { count: all.length, more: raw.length >= PAGE, items: all.slice(0, limit) };
  });

  // Your own: the head pipeline and the approvals of each shown, which the list does not carry.
  // One that cannot be read (a project's pipelines hidden from you) just goes without its mark.
  if (sections.mine) {
    await pool(sections.mine.items, PARALLEL, async (it) => {
      const at = `/projects/${encodeURIComponent(it.project)}/merge_requests/${encodeURIComponent(it.number)}`;
      const [mr, ap] = await Promise.all([get(at).catch(() => null), get(`${at}/approvals`).catch(() => null)]);
      it.ci = mr?.head_pipeline?.status || mr?.pipeline?.status || "";
      it.approvals = approvalsOf(ap);
    });
  }
  return { login: me.username, host: new URL(base).host, sections };
}

// GitLab's pipeline statuses: created, waiting_for_resource, preparing, pending, running,
// success, failed, canceled, skipped, manual, scheduled.
const CI = {
  success: ["ok", "✓", "ciOk"],
  failed: ["fail", "✕", "ciFail"],
  running: ["run", "●", "ciRun"],
  pending: ["run", "●", "ciRun"],
  created: ["run", "●", "ciRun"],
  preparing: ["run", "●", "ciRun"],
  waiting_for_resource: ["run", "●", "ciRun"],
  scheduled: ["run", "●", "ciRun"],
  manual: ["wait", "▸", "ciManual"],
  canceled: ["off", "–", "ciOff"],
  skipped: ["off", "–", "ciOff"],
};

/** The tag of a merge request of yours: draft, conflicts, then where its approvals stand. */
function tagOf(item) {
  if (item.draft) return ["", T("draft")];
  if (item.conflicts) return ["fail", T("conflicts")];
  const a = item.approvals;
  if (!a) return null;
  if (a.approved && a.left === 0) return ["ok", T("approved")];
  if (a.left > 0) return ["warn", a.left === 1 ? T("approvalLeft") : T("approvalsLeft", { n: num(a.left) })];
  return null;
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

function avatarOf(item) {
  const initial = () => el("span", "av ini", (item.author || "?").slice(0, 1));
  if (!item.avatar) return initial();
  const img = el("img", "av");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  img.src = item.avatar;
  img.onerror = () => img.replaceWith(initial());
  return img;
}

function row(item, today) {
  const li = el("li", item.mr ? "mr" : "issue");
  li.dataset.item = item.url;
  li.dataset.url = item.url;
  const a = el("a", "row");
  a.href = item.url;
  const cut = item.path.lastIndexOf("/");
  const owner = cut >= 0 ? item.path.slice(0, cut + 1) : "";
  const name = item.path.slice(cut + 1);
  const mark = item.mr ? "!" : "#";
  const ci = CI[item.ci];
  const tag = item.mr ? tagOf(item) : null;
  const due = item.mr ? null : dueOf(item.due, today);
  const age = el("span", "ago", ago(item.at));
  age.dataset.at = String(item.at);
  const meta = el("div", "m",
    el("span", "repo", owner ? el("small", "", owner) : null, `${name}${mark}${item.number}`),
    tag ? el("span", `tag ${tag[0]}`, tag[1]) : null,
    due ? el("span", `due ${due.level}`, due.text) : null,
    age,
    item.comments ? el("span", "cm", `💬 ${num(item.comments)}`) : null,
    // Labels last: on a narrow card they are what the line cuts, not the age.
    ...(item.labels || []).map((l) => {
      const chip = el("span", "label", l.name);
      chip.style.setProperty("--c", l.color || "var(--dim)");
      return chip;
    }));
  const status = ci ? el("span", `ci ${ci[0]}`, ci[1]) : el("span", "ci", "");
  if (ci) status.title = T(ci[2]);
  a.append(avatarOf(item), el("span", "t", item.title), status, meta);
  a.title = `${item.path}${mark}${item.number} · ${item.title}${item.author ? ` · @${item.author}` : ""}`;
  li.append(a);
  return li;
}

// The day the rows were drawn on: a due date turns "today" or "overdue" at midnight.
let drawnOn = "";

function draw(data, cfg) {
  const list = document.getElementById("rows");
  const names = sectionsOf(cfg).filter((n) => data.sections[n]);
  const today = (drawnOn = todayKey());
  const out = [];
  for (const n of names) {
    const s = data.sections[n];
    if (!s.items.length) continue;
    out.push(el("li", "sep", host.t(SECTIONS[n].title), el("b", "", countText(s))));
    out.push(...s.items.map((it) => row(it, today)));
  }
  list.replaceChildren(...out);
  document.getElementById("clear").hidden = out.length > 0;
  document.getElementById("clearText").textContent = T("allClear");
  const who = !data.login ? "" : data.host === "gitlab.com" ? T("signedAs", { login: data.login }) : T("signedAt", { login: data.login, host: data.host });
  document.getElementById("who").textContent = who;
}

/** How many wait for you, for the tray and pills and the card's own glance view. */
function glanceOf(data) {
  if (!data) return null;
  const s = data.sections;
  const review = s.review?.count || 0;
  const mine = s.mine?.items || [];
  const failed = mine.filter((i) => CI[i.ci]?.[0] === "fail").length;
  const parts = [
    s.review ? T("toReview", { n: countText(s.review) }) : "",
    s.mine ? T("yours", { n: countText(s.mine) }) : "",
    s.assigned ? T("issues", { n: countText(s.assigned) }) : "",
  ].filter(Boolean);
  return {
    emoji: "🦊",
    text: s.review ? countText(s.review) : s.mine ? countText(s.mine) : "0",
    sub: `${parts.join(" · ")}${failed ? `\n${T("failed", { n: num(failed) })}` : ""}`,
    level: failed ? "error" : review ? "warn" : "ok",
    tooltip: parts.join(" · "),
  };
}

function updateAges() {
  for (const span of document.querySelectorAll(".ago[data-at]")) {
    const text = ago(Number(span.dataset.at));
    if (span.textContent !== text) span.textContent = text;
  }
}

host.widget({
  // The token (its fingerprint, the SDK's), the instance, the sections and the filter decide
  // what is asked.
  source: {
    key: (c) => [String(c.url || "").trim() || DEFAULT_URL, sectionsOf(c), prefixOf(c), c.limit || 10],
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
