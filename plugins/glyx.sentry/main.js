// Sentry's organization issues API (GET /api/0/organizations/{org}/issues/) with the widget's
// auth token (a secret: the page holds its stand-in, the host puts the token in on the way to the
// Sentry address you set). The projects you pick go into the search as project:<slug>, so no
// project ids are needed.
const STR = {
  events: { en: "{n} events", vi: "{n} lần" },
  users: { en: "{n} users", vi: "{n} người dùng" },
  isNew: { en: "New", vi: "Mới" },
  ago: { en: "{t} ago", vi: "{t} trước" },
  m: { en: "{n}m", vi: "{n} phút" },
  h: { en: "{n}h", vi: "{n} giờ" },
  d: { en: "{n}d", vi: "{n} ngày" },
  now: { en: "now", vi: "vừa xong" },
  clear: { en: "No issues: all quiet", vi: "Không có lỗi nào" },
  count: { en: "{n} issues · {new} new", vi: "{n} lỗi · {new} mới" },
  badToken: { en: "Sentry refused the token: check it, and that it may read events", vi: "Sentry từ chối token: kiểm tra token và quyền event:read" },
  noOrg: { en: "No organization “{org}” at this Sentry", vi: "Không có tổ chức “{org}” trên Sentry này" },
  http: { en: "Sentry answered HTTP {s}", vi: "Sentry trả về HTTP {s}" },
};
const T = host.strings(STR);
const el = host.el;

const HOUR = 3600000;
const PERIOD = { "24h": 24 * HOUR, "7d": 7 * 24 * HOUR, "14d": 14 * 24 * HOUR };

const baseOf = (c) => String(c.base || "https://sentry.io").trim().replace(/\/+$/, "");
/** The search sent: the query, and the projects as project:<slug> (several as project:[a, b]). */
function searchOf(c) {
  const q = String(c.query ?? "is:unresolved").trim();
  const projects = (c.projects || []).map((p) => String(p).trim()).filter(Boolean);
  const p = projects.length === 1 ? `project:${projects[0]}` : projects.length ? `project:[${projects.join(", ")}]` : "";
  return [q, p].filter(Boolean).join(" ");
}
function urlOf(c) {
  const q = new URLSearchParams({ query: searchOf(c), statsPeriod: c.period || "24h", sort: c.sort || "freq", limit: "25" });
  return `${baseOf(c)}/api/0/organizations/${encodeURIComponent(String(c.org || "").trim())}/issues/?${q}`;
}

/** An issue as the widget keeps it. */
function issueOf(x) {
  return {
    id: String(x.id ?? ""),
    short: x.shortId || "",
    title: x.title || x.metadata?.title || "",
    culprit: x.culprit || "",
    level: x.level || "error",
    count: Number(x.count) || 0,
    users: Number(x.userCount) || 0,
    first: Date.parse(x.firstSeen) || 0,
    last: Date.parse(x.lastSeen) || 0,
    project: x.project?.slug || "",
    url: x.permalink || "",
  };
}

async function load({ config, fetch }) {
  const r = await fetch(urlOf(config), { headers: { authorization: `Bearer ${config.token}` }, cacheTtl: "1m" });
  if (r.status === 401 || r.status === 403) throw new Error(T("badToken"));
  if (r.status === 404) throw new Error(T("noOrg", { org: config.org }));
  if (r.status !== 200) throw new Error(T("http", { s: r.status }));
  const list = JSON.parse(r.text);
  if (!Array.isArray(list)) throw new Error(T("http", { s: r.status }));
  return { at: Date.now(), issues: list.map(issueOf) };
}

const num = (n) => new Intl.NumberFormat(host.locale, { notation: n >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
function ago(t, now = Date.now()) {
  const m = Math.floor((now - t) / 60000);
  if (!(m >= 1)) return T("now");
  if (m < 60) return T("m", { n: m });
  if (m < 48 * 60) return T("h", { n: Math.floor(m / 60) });
  return T("d", { n: Math.floor(m / 1440) });
}
/** New: first seen within the period shown. */
const isNew = (x, period, now = Date.now()) => x.first > now - (PERIOD[period] || PERIOD["24h"]);

function draw(data, cfg) {
  const now = Date.now();
  const issues = data.issues || [];
  document.getElementById("clear").hidden = issues.length > 0;
  document.getElementById("clearText").textContent = T("clear");
  document.getElementById("rows").replaceChildren(...issues.map((x) => {
    const a = el("a", `row lv-${x.level}`);
    if (x.url) a.href = x.url;
    a.append(
      el("span", "lv"),
      el("span", "tx",
        el("b", "", x.title),
        el("small", "", el("span", "sid", x.short), x.culprit ? ` · ${x.culprit}` : "", isNew(x, cfg.period, now) ? el("span", "new", T("isNew")) : "")),
      el("span", "nums", el("b", "", num(x.count)), el("small", "", ago(x.last, now))),
    );
    a.title = [x.title, x.culprit, `${T("events", { n: num(x.count) })} · ${T("users", { n: num(x.users) })}`, T("ago", { t: ago(x.last, now) })].filter(Boolean).join("\n");
    return el("li", "", a);
  }));
  const fresh = issues.filter((x) => isNew(x, cfg.period, now)).length;
  document.getElementById("foot").textContent = issues.length ? T("count", { n: issues.length >= 25 ? "25+" : issues.length, new: fresh }) : "";
  host.setPresence?.(fresh ? "alert" : "normal", fresh ? { level: "warn", reason: T("count", { n: issues.length, new: fresh }) } : undefined);
}

function glanceOf(data, cfg) {
  if (!data) return null;
  const issues = data.issues || [];
  const fresh = issues.filter((x) => isNew(x, cfg.period)).length;
  return {
    emoji: "🐞",
    text: issues.length >= 25 ? "25+" : String(issues.length),
    sub: issues.length ? `${T("count", { n: issues.length, new: fresh })}\n${issues[0].title}` : T("clear"),
    level: fresh ? "warn" : issues.length ? undefined : "ok",
  };
}

host.widget({
  source: {
    // The token's fingerprint (the SDK's) is part of the key too, so a new token loads again.
    key: (c) => [baseOf(c), String(c.org || "").trim(), searchOf(c), c.period || "24h", c.sort || "freq"],
    load,
    keep: "1d",
  },
  tick: "minute",
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
