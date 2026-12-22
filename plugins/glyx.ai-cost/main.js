// API cost: what the organization spent on the Claude API and the OpenAI API, from their cost
// APIs with an admin key of each (secrets: the page holds stand-ins, the host puts the keys in on
// the way to each host).
//
// Anthropic: GET /v1/organizations/analytics/cost (beta analytics-usage-cost-2026-08-24), daily
// buckets by model; `cost.amount` is a decimal string in cents. Its data refreshes within about
// 4 hours (up to 24), said by `data_refreshed_at`; ranges start on or after 2026-01-01 and span at
// most 31 days. OpenAI: GET /v1/organization/costs, daily buckets by line item; `amount.value` is
// in dollars. Both are paged by a cursor.
const ANTHROPIC = "https://api.anthropic.com/v1/organizations/analytics/cost";
const OPENAI = "https://api.openai.com/v1/organization/costs";
const DAY = 86400000;
const FLOOR = Date.UTC(2026, 0, 1);
const PAGES = 5;

const STR = {
  month: { en: "Spent this month", vi: "Đã tiêu tháng này" },
  of: { en: "of {b}", vi: "/ {b}" },
  left: { en: "{v} left", vi: "còn {v}" },
  over: { en: "{v} over", vi: "vượt {v}" },
  pace: { en: "on pace for {v}", vi: "dự kiến {v} cả tháng" },
  yesterday: { en: "Yesterday {v}", vi: "Hôm qua {v}" },
  days: { en: "30 days", vi: "30 ngày" },
  noKey: { en: "Add an Anthropic or OpenAI admin key in the widget's settings", vi: "Thêm admin key của Anthropic hoặc OpenAI trong cài đặt của widget" },
  refreshed: { en: "Anthropic data up to {t}", vi: "Dữ liệu Anthropic tới {t}" },
  badKey: { en: "{who} refused the admin key", vi: "{who} từ chối admin key" },
  http: { en: "{who}: HTTP {s}", vi: "{who}: HTTP {s}" },
};
const T = host.strings(STR);
const el = host.el;

/** UTC midnight of a time. */
const midnight = (t) => Math.floor(t / DAY) * DAY;
/** "2026-11-27" of a UTC time. */
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * The range asked: 30 days back from today (UTC), or from the 1st of this month when that is
 * further, never before 2026-01-01; Anthropic's span is at most 31 days.
 */
function rangeOf(now) {
  const today = midnight(now);
  const first = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const from = Math.max(FLOOR, Math.min(first, today - 29 * DAY));
  return { from, to: now, first, today };
}

async function anthropic(fetch, key, range) {
  const out = { rows: [], refreshed: null };
  let page = null;
  for (let i = 0; i < PAGES; i++) {
    const q = new URLSearchParams({ starting_at: new Date(range.from).toISOString(), ending_at: new Date(range.to).toISOString(), time_bucket_width: "1d", order_by: "time", limit: "1000" });
    q.append("group_by[]", "model");
    if (page) q.set("page", page);
    const r = await fetch(`${ANTHROPIC}?${q}`, {
      headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" },
      cacheTtl: "10m",
    });
    if (r.status === 401 || r.status === 403) throw new Error(T("badKey", { who: "Anthropic" }));
    if (r.status !== 200) throw new Error(T("http", { who: "Anthropic", s: r.status }));
    const j = JSON.parse(r.text);
    out.refreshed = j.data_refreshed_at ? Date.parse(j.data_refreshed_at) : out.refreshed;
    for (const row of j.data || []) {
      out.rows.push({ day: dayKey(Date.parse(row.starting_at)), model: row.group?.model || "other", usd: (Number(row.cost?.amount) || 0) / 100 });
    }
    if (!j.has_more || !j.next_page) break;
    page = j.next_page;
  }
  return out;
}

/** "gpt-5, input" → "gpt-5"; a line item that is no model ("web search tool calls") stays. */
const openaiModel = (item) => String(item || "other").split(",")[0].trim() || "other";

async function openai(fetch, key, range) {
  const out = { rows: [] };
  let page = null;
  for (let i = 0; i < PAGES; i++) {
    const q = new URLSearchParams({ start_time: String(Math.floor(range.from / 1000)), end_time: String(Math.floor(range.to / 1000)), bucket_width: "1d", limit: "31" });
    q.append("group_by[]", "line_item");
    if (page) q.set("page", page);
    const r = await fetch(`${OPENAI}?${q}`, { headers: { authorization: `Bearer ${key}` }, cacheTtl: "10m" });
    if (r.status === 401 || r.status === 403) throw new Error(T("badKey", { who: "OpenAI" }));
    if (r.status !== 200) throw new Error(T("http", { who: "OpenAI", s: r.status }));
    const j = JSON.parse(r.text);
    for (const b of j.data || []) {
      for (const res of b.results || []) {
        out.rows.push({ day: dayKey(b.start_time * 1000), model: openaiModel(res.line_item), usd: Number(res.amount?.value) || 0 });
      }
    }
    if (!j.has_more || !j.next_page) break;
    page = j.next_page;
  }
  return out;
}

async function load({ config, fetch, prev, now = Date.now() }) {
  const range = rangeOf(now);
  const want = [];
  if (config.anthropicKey) want.push(["anthropic", anthropic(fetch, config.anthropicKey, range)]);
  if (config.openaiKey) want.push(["openai", openai(fetch, config.openaiKey, range)]);
  if (!want.length) return { at: now, none: true };
  const done = await Promise.allSettled(want.map((w) => w[1]));
  const out = { at: now, range, providers: {} };
  done.forEach((d, i) => {
    // One that failed keeps the days read of it before, with why it failed: left out, a
    // provider's failed request took its dollars off "this month" until its next answer.
    const had = prev?.providers?.[want[i][0]];
    const failed = { ...(had?.rows ? { rows: had.rows, asOf: had.asOf ?? prev.at } : {}), error: String(d.reason?.message || d.reason) };
    out.providers[want[i][0]] = d.status === "fulfilled" ? d.value : failed;
  });
  // Every provider failed: the error, so the host keeps the last good data and says why.
  if (Object.values(out.providers).every((p) => p.error)) throw new Error(Object.values(out.providers).map((p) => p.error).join(" · "));
  return out;
}

// ---- Sums ----

/**
 * This month's total and per provider, yesterday's, the 30 days (oldest first, each day's
 * dollars per provider), the models this month (largest first), and the pace for the month.
 */
function sums(data, now = Date.now()) {
  const { first, today } = data.range || rangeOf(now);
  const monthKey = dayKey(first);
  const days = new Map();
  for (let t = today - 29 * DAY; t <= today; t += DAY) days.set(dayKey(t), { anthropic: 0, openai: 0 });
  const models = new Map();
  const month = { total: 0, anthropic: 0, openai: 0 };
  for (const [name, p] of Object.entries(data.providers || {})) {
    for (const r of p.rows || []) {
      if (days.has(r.day)) days.get(r.day)[name] += r.usd;
      if (r.day >= monthKey) {
        month.total += r.usd;
        month[name] += r.usd;
        const k = `${name}:${r.model}`;
        models.set(k, { provider: name, model: r.model, usd: (models.get(k)?.usd || 0) + r.usd });
      }
    }
  }
  const y = days.get(dayKey(today - DAY));
  const dayOfMonth = Math.floor((today - first) / DAY) + 1;
  const inMonth = new Date(Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth() + 1, 0)).getUTCDate();
  return {
    month,
    yesterday: y ? y.anthropic + y.openai : 0,
    days: [...days.entries()].map(([day, v]) => ({ day, ...v })),
    models: [...models.values()].filter((m) => m.usd > 0).sort((a, b) => b.usd - a.usd),
    // Spending so far spread over the month's days, counting the days through yesterday (today's data is partial).
    pace: dayOfMonth > 1 ? (month.total / (dayOfMonth - 1)) * inMonth : null,
  };
}

const usd = (v, { cents = true } = {}) => new Intl.NumberFormat(host.locale, { style: "currency", currency: "USD", maximumFractionDigits: cents && Math.abs(v) < 1000 ? 2 : 0, minimumFractionDigits: cents && Math.abs(v) < 1000 ? 2 : 0 }).format(v);

// ---- Drawing ----

function draw(data, cfg) {
  const none = document.getElementById("none");
  document.body.classList.toggle("nokey", !!data.none);
  none.hidden = !data.none;
  none.textContent = T("noKey");
  if (data.none) return;
  const s = sums(data);
  const budget = Number(cfg.budget) > 0 ? Number(cfg.budget) : null;
  document.getElementById("lbl").textContent = T("month");
  document.getElementById("tot").textContent = usd(s.month.total);
  document.getElementById("of").textContent = budget ? T("of", { b: usd(budget, { cents: false }) }) : "";
  const bar = document.getElementById("bud");
  bar.hidden = !budget;
  if (budget) {
    bar.firstElementChild.style.width = `${Math.min(100, (s.month.total / budget) * 100).toFixed(1)}%`;
    bar.className = `bud ${s.month.total > budget ? "over" : s.pace && s.pace > budget ? "ahead" : ""}`;
  }
  const facts = [T("yesterday", { v: usd(s.yesterday) })];
  if (budget) facts.push(s.month.total <= budget ? T("left", { v: usd(budget - s.month.total, { cents: false }) }) : T("over", { v: usd(s.month.total - budget, { cents: false }) }));
  if (s.pace != null) facts.push(T("pace", { v: usd(s.pace, { cents: false }) }));
  document.getElementById("facts").textContent = facts.join(" · ");
  // Per provider, with its error when it failed.
  document.getElementById("prov").replaceChildren(...Object.entries(data.providers).map(([name, p]) =>
    el("span", `pv ${name}${p.error ? " err" : ""}`, el("i"), `${name === "anthropic" ? "Anthropic" : "OpenAI"} `, el("b", "", p.error && !p.rows ? "!" : usd(s.month[name]))),
  ).map((n, i) => {
    const p = Object.values(data.providers)[i];
    if (p.error) n.title = p.error;
    return n;
  }));

  // 30 days as stacked bars.
  const max = Math.max(...s.days.map((d) => d.anthropic + d.openai), 0.01);
  document.getElementById("chart").replaceChildren(...s.days.map((d) => {
    const col = el("span", "col");
    const a = el("i", "a");
    const o = el("i", "o");
    a.style.height = `${((d.anthropic / max) * 100).toFixed(1)}%`;
    o.style.height = `${((d.openai / max) * 100).toFixed(1)}%`;
    col.append(o, a);
    col.title = `${d.day}: ${usd(d.anthropic + d.openai)}${d.anthropic && d.openai ? ` (Anthropic ${usd(d.anthropic)}, OpenAI ${usd(d.openai)})` : ""}`;
    return col;
  }));
  document.getElementById("axis").textContent = T("days");

  document.getElementById("models").replaceChildren(...s.models.slice(0, 12).map((m) => {
    const li = el("li", m.provider, el("i"), el("span", "mn", m.model), el("b", "", usd(m.usd)));
    li.title = `${m.provider === "anthropic" ? "Anthropic" : "OpenAI"} · ${m.model}: ${usd(m.usd)}`;
    return li;
  }));
  const refreshed = data.providers.anthropic?.refreshed;
  document.getElementById("foot").textContent = refreshed
    ? T("refreshed", { t: new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(refreshed) })
    : "";
}

function glanceOf(data, cfg) {
  if (!data || data.none) return null;
  const s = sums(data);
  const budget = Number(cfg.budget) > 0 ? Number(cfg.budget) : null;
  const v = s.month.total;
  const text = v >= 1000 ? `$${Math.round(v / 100) / 10}k` : `$${Math.round(v)}`;
  return {
    emoji: "💳",
    text: text.slice(0, 5),
    sub: [`${T("month")} ${usd(v)}`, T("yesterday", { v: usd(s.yesterday) })].join("\n"),
    ...(budget ? { progress: Math.min(100, (v / budget) * 100), level: v > budget ? "error" : s.pace > budget ? "warn" : "ok" } : {}),
  };
}

host.widget({
  // The keys' fingerprints (the SDK's) are part of the key, so a new key loads again.
  source: { key: () => ["month"], load, keep: "7d" },
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
