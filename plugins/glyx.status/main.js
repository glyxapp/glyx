// Whether the services a developer depends on are up, from their public status pages. Most are
// Atlassian Statuspage, whose /api/v2/summary.json has the page's overall indicator, its
// components, its open incidents and its scheduled maintenance in one request; incident.io pages
// (OpenAI, Docker, Supabase, Fly.io, Linear) answer the same address in the same shape, leaving
// out the lists that are empty and the links. Each page is a part of the source, loaded and
// failing on its own, and shared by every widget that shows it. The state "told" keeps, by page,
// the incidents a notification went out for, so two widgets of a page send one.

// The built-in pages, verified to answer /api/v2/summary.json. Atlassian's own status.atlassian.com
// lists no components (it points to one page per product), so Jira, Confluence and Bitbucket are
// listed instead.
const SERVICES = {
  claude: { name: "Claude", base: "https://status.claude.com" },
  openai: { name: "OpenAI", base: "https://status.openai.com" },
  github: { name: "GitHub", base: "https://www.githubstatus.com" },
  cloudflare: { name: "Cloudflare", base: "https://www.cloudflarestatus.com" },
  vercel: { name: "Vercel", base: "https://www.vercel-status.com" },
  netlify: { name: "Netlify", base: "https://www.netlifystatus.com" },
  npm: { name: "npm", base: "https://status.npmjs.org" },
  docker: { name: "Docker", base: "https://www.dockerstatus.com" },
  supabase: { name: "Supabase", base: "https://status.supabase.com" },
  digitalocean: { name: "DigitalOcean", base: "https://status.digitalocean.com" },
  flyio: { name: "Fly.io", base: "https://status.flyio.net" },
  jira: { name: "Jira", base: "https://jira-software.status.atlassian.com" },
  confluence: { name: "Confluence", base: "https://confluence.status.atlassian.com" },
  bitbucket: { name: "Bitbucket", base: "https://bitbucket.status.atlassian.com" },
  linear: { name: "Linear", base: "https://linearstatus.com" },
  discord: { name: "Discord", base: "https://discordstatus.com" },
  reddit: { name: "Reddit", base: "https://www.redditstatus.com" },
};
// More pages, offered in the settings under "Other status pages" (the manifest's `choices` for
// `custom`, by topic), each checked on 2026-12-18 to answer /api/v2/summary.json at this address
// with no redirect: [address, name, topic]. A page added by its address takes its name from here
// when it is one of these, else from the page itself (nameOf).
const PAGES = [
  ["https://status.mistral.ai", "Mistral AI", "ai"],
  ["https://status.perplexity.com", "Perplexity", "ai"],
  ["https://status.cohere.com", "Cohere", "ai"],
  ["https://groqstatus.com", "Groq", "ai"],
  ["https://status.windsurf.com", "Windsurf", "ai"],
  ["https://status.elevenlabs.io", "ElevenLabs", "ai"],
  ["https://status.deepgram.com", "Deepgram", "ai"],
  ["https://status.pinecone.io", "Pinecone", "ai"],
  ["https://www.zoomstatus.com", "Zoom", "work"],
  ["https://www.notion-status.com", "Notion", "work"],
  ["https://status.figma.com", "Figma", "work"],
  ["https://www.canvastatus.com", "Canva", "work"],
  ["https://status.dropbox.com", "Dropbox", "work"],
  ["https://status.box.com", "Box", "work"],
  ["https://status.asana.com", "Asana", "work"],
  ["https://trello.status.atlassian.com", "Trello", "work"],
  ["https://loom.status.atlassian.com", "Loom", "work"],
  ["https://status.miro.com", "Miro", "work"],
  ["https://status.airtable.com", "Airtable", "work"],
  ["https://status.clickup.com", "ClickUp", "work"],
  ["https://status.monday.com", "monday.com", "work"],
  ["https://calendlystatus.com", "Calendly", "work"],
  ["https://status.zapier.com", "Zapier", "work"],
  ["https://status.hubspot.com", "HubSpot", "work"],
  ["https://status.typeform.com", "Typeform", "work"],
  ["https://status.grammarly.com", "Grammarly", "work"],
  ["https://www.37status.com", "Basecamp (37signals)", "work"],
  ["https://status.1password.com", "1Password", "work"],
  ["https://status.lastpass.com", "LastPass", "work"],
  ["https://status.postman.com", "Postman", "dev"],
  ["https://status.circleci.com", "CircleCI", "dev"],
  ["https://www.buildkitestatus.com", "Buildkite", "dev"],
  ["https://status.browserstack.com", "BrowserStack", "dev"],
  ["https://status.saucelabs.com", "Sauce Labs", "dev"],
  ["https://status.sentry.io", "Sentry", "dev"],
  ["https://status.snyk.io", "Snyk", "dev"],
  ["https://status.codecov.com", "Codecov", "dev"],
  ["https://status.crates.io", "crates.io", "dev"],
  ["https://status.rubygems.org", "RubyGems", "dev"],
  ["https://status.expo.dev", "Expo", "dev"],
  ["https://status.ngrok.com", "ngrok", "dev"],
  ["https://status.tailscale.com", "Tailscale", "dev"],
  ["https://status.hashicorp.com", "HashiCorp", "dev"],
  ["https://status.pulumi.com", "Pulumi", "dev"],
  ["https://status.launchdarkly.com", "LaunchDarkly", "dev"],
  ["https://status.statsig.com", "Statsig", "dev"],
  ["https://status.rollbar.com", "Rollbar", "dev"],
  ["https://bugsnag.status.smartbear.com", "BugSnag", "dev"],
  ["https://status.honeycomb.io", "Honeycomb", "dev"],
  ["https://status.grafana.com", "Grafana Cloud", "dev"],
  ["https://status.newrelic.com", "New Relic", "dev"],
  ["https://status.render.com", "Render", "cloud"],
  ["https://status.linode.com", "Linode (Akamai)", "cloud"],
  ["https://status.scaleway.com", "Scaleway", "cloud"],
  ["https://status.redhat.com", "Red Hat", "cloud"],
  ["https://status.bunny.net", "bunny.net", "cloud"],
  ["https://status.wasabi.com", "Wasabi", "cloud"],
  ["https://status.cloudinary.com", "Cloudinary", "cloud"],
  ["https://status.mongodb.com", "MongoDB Atlas", "cloud"],
  ["https://status.elastic.co", "Elastic Cloud", "cloud"],
  ["https://status.upstash.com", "Upstash", "cloud"],
  ["https://status.convex.dev", "Convex", "cloud"],
  ["https://status.clerk.com", "Clerk", "cloud"],
  ["https://www.prisma-status.com", "Prisma", "cloud"],
  ["https://www.sanity-status.com", "Sanity", "cloud"],
  ["https://www.contentfulstatus.com", "Contentful", "cloud"],
  ["https://status.twilio.com", "Twilio (SendGrid)", "cloud"],
  ["https://status.mailgun.com", "Mailgun", "cloud"],
  ["https://status.segment.com", "Segment", "cloud"],
  ["https://www.mixpanelstatus.com", "Mixpanel", "cloud"],
  ["https://status.fullstory.com", "Fullstory", "cloud"],
  ["https://status.hotjar.com", "Hotjar", "cloud"],
  ["https://status.logrocket.com", "LogRocket", "cloud"],
  ["https://www.shopifystatus.com", "Shopify", "sites"],
  ["https://status.squarespace.com", "Squarespace", "sites"],
  ["https://status.wix.com", "Wix", "sites"],
  ["https://status.webflow.com", "Webflow", "sites"],
  ["https://ghoststatus.org", "Ghost", "sites"],
  ["https://status.medium.com", "Medium", "sites"],
  ["https://substack.statuspage.io", "Substack", "sites"],
  ["https://status.wise.com", "Wise", "money"],
  ["https://status.coinbase.com", "Coinbase", "money"],
  ["https://status.kraken.com", "Kraken", "money"],
  ["https://status.epicgames.com", "Epic Games", "fun"],
  ["https://status.twitch.com", "Twitch", "fun"],
];
// The names of the pages known, by address: the built-ins' and the others'.
const KNOWN = new Map([...Object.values(SERVICES).map((s) => [s.base, s.name]), ...PAGES.map(([base, name]) => [base, name])]);
// Incidents and maintenance kept per page, and shown per page on the card.
const KEEP_INCIDENTS = 8;
const KEEP_MAINT = 5;
const SHOW_PER_PAGE = 2;
// Scheduled maintenance this far ahead is shown.
const AHEAD_MS = 7 * 86_400_000;

const STR = {
  ok: { en: "Operational", vi: "Hoạt động bình thường" },
  minor: { en: "Minor issues", vi: "Sự cố nhỏ" },
  major: { en: "Partial outage", vi: "Gián đoạn một phần" },
  critical: { en: "Major outage", vi: "Gián đoạn nghiêm trọng" },
  maint: { en: "Under maintenance", vi: "Đang bảo trì" },
  unknown: { en: "Not known", vi: "Chưa rõ" },
  pending: { en: "Checking…", vi: "Đang kiểm tra…" },
  impNone: { en: "Notice", vi: "Thông báo" },
  impMinor: { en: "Minor", vi: "Nhỏ" },
  impMajor: { en: "Major", vi: "Lớn" },
  impCritical: { en: "Critical", vi: "Nghiêm trọng" },
  impMaint: { en: "Maintenance", vi: "Bảo trì" },
  investigating: { en: "Investigating", vi: "Đang điều tra" },
  identified: { en: "Identified", vi: "Đã xác định nguyên nhân" },
  monitoring: { en: "Monitoring", vi: "Đang theo dõi" },
  resolved: { en: "Resolved", vi: "Đã khắc phục" },
  scheduled: { en: "Scheduled", vi: "Đã lên lịch" },
  in_progress: { en: "In progress", vi: "Đang diễn ra" },
  verifying: { en: "Verifying", vi: "Đang kiểm tra lại" },
  allOk: { en: "All systems operational", vi: "Mọi dịch vụ hoạt động bình thường" },
  noData: { en: "Status not known yet", vi: "Chưa rõ trạng thái" },
  someOk: { en: "{n} operational, the others not known", vi: "{n} dịch vụ bình thường, còn lại chưa rõ" },
  allOkShort: { en: "all operational", vi: "tất cả bình thường" },
  nIssues: { en: "{n} with issues", vi: "{n} dịch vụ có sự cố" },
  issue: { en: "{name}: {what}", vi: "{name}: {what}" },
  andMore: { en: "{list} and {n} more", vi: "{list} và {n} dịch vụ khác" },
  up: { en: "up", vi: "chạy" },
  nIncidents: { en: "{n} incidents", vi: "{n} sự cố" },
  oneIncident: { en: "1 incident", vi: "1 sự cố" },
  more: { en: "+{n} more on the status page", vi: "+{n} mục khác trên trang trạng thái" },
  affected: { en: "Affected: {list}", vi: "Bị ảnh hưởng: {list}" },
  affectedMore: { en: "{list} +{n}", vi: "{list} +{n}" },
  updated: { en: "updated {when}", vi: "cập nhật {when}" },
  planned: { en: "{from} – {until}", vi: "{from} – {until}" },
  now: { en: "just now", vi: "vừa xong" },
  minutes: { en: "{n} min ago", vi: "{n} phút trước" },
  hours: { en: "{n} h ago", vi: "{n} giờ trước" },
  days: { en: "{n} d ago", vi: "{n} ngày trước" },
  checked: { en: "checked {time}", vi: "kiểm tra lúc {time}" },
  source: { en: "Status pages", vi: "Trang trạng thái" },
  none: { en: "No services chosen", vi: "Chưa chọn dịch vụ nào" },
  howTo: { en: "Pick services in the widget's settings, or add the address of a status page", vi: "Chọn dịch vụ trong cài đặt widget, hoặc thêm địa chỉ một trang trạng thái" },
  notStatus: { en: "{host} is not a Statuspage or incident.io page", vi: "{host} không phải trang Statuspage hay incident.io" },
  httpError: { en: "{host} answered HTTP {status}", vi: "{host} trả về HTTP {status}" },
  newIncident: { en: "{name}: {title}", vi: "{name}: {title}" },
  newIncidents: { en: "{n} new incidents", vi: "{n} sự cố mới" },
  incidentBody: { en: "{impact} · {status}", vi: "{impact} · {status}" },
};
const T = host.strings(STR);
const el = host.el;

/** The page's address from what the user wrote (any path dropped), or null when it is not one. */
function baseOf(url) {
  try {
    const u = new URL(String(url).trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}
const hostOf = (base) => base.replace(/^https?:\/\//, "");

/** The pages a widget shows: the chosen built-ins in their order, then its own; each once. */
function pagesOf(cfg) {
  const out = [];
  const seen = new Set();
  const add = (base, name) => {
    if (!base || seen.has(base)) return;
    seen.add(base);
    out.push({ key: base, base, name });
  };
  const chosen = Array.isArray(cfg.services) ? cfg.services : ["claude", "github", "cloudflare", "npm"];
  for (const id of chosen) if (SERVICES[id]) add(SERVICES[id].base, SERVICES[id].name);
  for (const url of Array.isArray(cfg.custom) ? cfg.custom : []) add(baseOf(url), KNOWN.get(baseOf(url)) || null);
  return out;
}

/**
 * A page's own name without the "status" around it: "Cloudflare Status", "LastPass | Status",
 * "Service Status | Grammarly", "Cohere Status Page", "Groq Status: Real-Time Visibility…".
 */
function pageName(raw) {
  const s = String(raw || "").replace(/\s+/g, " ").trim();
  const out = s
    .replace(/^(service |system )?status( page)?\s*[|:–-]\s*/i, "")
    .replace(/\s*[|:–-]?\s*\bstatus( page)?\b(\s*[|:–-].*)?$/i, "")
    .trim();
  return out || s;
}

/** Text of an update for one line or two: tags gone, spaces collapsed, cut at `max`. */
function clean(text, max = 280) {
  const s = String(text || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
const time = (iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? t : null;
};

const IMPACT = { none: 0, maintenance: 1, minor: 2, major: 3, critical: 4 };
const impactOf = (x) => (x in IMPACT ? x : "none");
const COMPONENT = { major_outage: 3, partial_outage: 2, degraded_performance: 1 };

/** One incident or maintenance as kept: its last update first, its components by name. */
function itemOf(x, pageUrl) {
  const last = (x.incident_updates || []).slice().sort((a, b) => (time(b.display_at || b.created_at) || 0) - (time(a.display_at || a.created_at) || 0))[0];
  return {
    id: String(x.id),
    name: clean(x.name, 160),
    status: String(x.status || ""),
    impact: impactOf(x.impact),
    link: /^https?:\/\//.test(x.shortlink || "") ? x.shortlink : `${pageUrl}/incidents/${encodeURIComponent(x.id)}`,
    started: time(x.started_at || x.created_at),
    updated: time(last?.display_at || last?.created_at || x.updated_at),
    body: clean(last?.body),
    from: time(x.scheduled_for),
    until: time(x.scheduled_until),
    components: (x.components || []).map((c) => c.name).filter(Boolean).slice(0, 6),
  };
}

/**
 * What the widget keeps of a summary.json: the overall indicator and its words, the open
 * incidents (worst, then latest first), maintenance going on or planned within 7 days, and the
 * components that are not operational. Throws when it is not a status page's summary.
 */
function parseSummary(d, base, now = Date.now()) {
  if (!d || typeof d !== "object" || !d.page || !d.status) throw new Error(T("notStatus", { host: hostOf(base) }));
  const pageUrl = baseOf(d.page.url) || base;
  const incidents = (Array.isArray(d.incidents) ? d.incidents : [])
    .filter((x) => x && x.id && !["resolved", "postmortem", "completed"].includes(x.status))
    .map((x) => itemOf(x, pageUrl))
    .sort((a, b) => IMPACT[b.impact] - IMPACT[a.impact] || (b.updated || 0) - (a.updated || 0))
    .slice(0, KEEP_INCIDENTS);
  const maintenances = (Array.isArray(d.scheduled_maintenances) ? d.scheduled_maintenances : [])
    .filter((x) => x && x.id && !["completed", "resolved"].includes(x.status))
    .map((x) => ({ ...itemOf(x, pageUrl), impact: "maintenance" }))
    .filter((m) => {
      if (m.status === "in_progress" || m.status === "verifying") return true;
      // Planned: within the week and not over. One with no dates (incident.io gives none) only
      // while it is news: some stay "scheduled" long after they took place.
      if (m.until && m.until < now) return false;
      if (m.from) return m.from - now < AHEAD_MS;
      return m.updated != null && now - m.updated < AHEAD_MS;
    })
    .sort((a, b) => (a.status === "scheduled") - (b.status === "scheduled") || (a.from || 0) - (b.from || 0))
    .slice(0, KEEP_MAINT);
  // Components with a problem, worst first; groups stand for their members, so they are left out.
  const broken = (Array.isArray(d.components) ? d.components : [])
    .filter((c) => c && !c.group && COMPONENT[c.status])
    .sort((a, b) => COMPONENT[b.status] - COMPONENT[a.status]);
  const indicator = ["none", "minor", "major", "critical", "maintenance"].includes(d.status.indicator) ? d.status.indicator : "none";
  return {
    name: pageName(d.page.name) || hostOf(base),
    url: pageUrl,
    indicator,
    description: clean(d.status.description, 80),
    incidents,
    maintenances,
    affected: broken.slice(0, 6).map((c) => clean(c.name, 60)),
    affectedCount: broken.length,
    at: time(d.page.updated_at),
  };
}

/** A page's summary, through the load's fetch. */
async function loadPage(base, fetch) {
  const r = await fetch(`${base}/api/v2/summary.json`, { cacheTtl: "1m", headers: { accept: "application/json" } });
  if (r.status === 404) throw new Error(T("notStatus", { host: hostOf(base) }));
  if (r.status >= 400) throw new Error(T("httpError", { host: hostOf(base), status: r.status }));
  let d;
  try {
    d = JSON.parse(r.text);
  } catch {
    throw new Error(T("notStatus", { host: hostOf(base) }));
  }
  return parseSummary(d, base);
}

/**
 * How a page is doing, for its dot: "down" (a major or critical indicator), "minor", "maint"
 * (maintenance going on and nothing worse), "ok"; "unknown" with no data.
 */
function stateOf(s) {
  if (!s) return "unknown";
  if (s.indicator === "major" || s.indicator === "critical") return "down";
  if (s.indicator === "minor") return "minor";
  if (s.indicator === "maintenance" || s.maintenances.some((m) => m.status !== "scheduled")) return "maint";
  return "ok";
}
const RANK = { down: 0, minor: 1, unknown: 2, maint: 3, ok: 4 };
/** The words of a page's state, in the widget's language; the page's own are its tooltip. */
const WORDS = { none: "ok", minor: "minor", major: "major", critical: "critical", maintenance: "maint" };
const wordsOf = (s) => (!s ? T("unknown") : stateOf(s) === "maint" ? T("maint") : T(WORDS[s.indicator] || "ok"));
const impactText = (impact) => T({ none: "impNone", minor: "impMinor", major: "impMajor", critical: "impCritical", maintenance: "impMaint" }[impact] || "impNone");
const statusText = (status) => (STR[status] ? T(status) : status.replace(/_/g, " "));

/**
 * Whether an incident is one to alert for: "major" (the default) takes major and critical ones,
 * "minor" any with an impact. Alerts go by incidents, not by the page's indicator: Cloudflare's
 * shows a partial outage whenever a few of its hundreds of data centres are rerouted.
 */
const alerts = (inc, cfg) => IMPACT[inc.impact] >= (cfg.alertOn === "minor" ? IMPACT.minor : IMPACT.major);

const num = (v) => new Intl.NumberFormat(host.locale).format(v);
const clock = (t) => new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(t);
const dayTime = (t) => new Intl.DateTimeFormat(host.locale, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(t);
function ago(t, now = Date.now()) {
  const m = Math.floor((now - t) / 60000);
  if (m < 1) return T("now");
  if (m < 60) return T("minutes", { n: num(m) });
  if (m < 48 * 60) return T("hours", { n: num(Math.floor(m / 60)) });
  return T("days", { n: num(Math.floor(m / 1440)) });
}

/** The pages in the order shown: the worst first, the chosen order among equals. */
function ordered(pages, data) {
  return pages
    .map((p, i) => ({ ...p, s: data?.[p.key] || null, i }))
    .sort((a, b) => RANK[stateOf(a.s)] - RANK[stateOf(b.s)] || a.i - b.i);
}
const nameOf = (p) => p.name || p.s?.name || hostOf(p.base);

/** The one-line summary: how many are fine, and what is wrong where, worst first. */
function summaryOf(pages, data) {
  const rows = ordered(pages, data);
  const known = rows.filter((p) => p.s);
  const bad = known.filter((p) => ["down", "minor"].includes(stateOf(p.s)));
  const issues = bad.map((p) => T("issue", { name: nameOf(p), what: wordsOf(p.s) }));
  return {
    total: pages.length,
    fine: known.length - bad.length,
    worst: rows.length ? stateOf(rows[0].s) : "ok",
    bad,
    what: !pages.length ? T("none") : !known.length ? T("noData") : !bad.length ? (known.length < pages.length ? T("someOk", { n: num(known.length) }) : T("allOk")) : issues.length > 2 ? T("andMore", { list: issues.slice(0, 2).join(", "), n: issues.length - 2 }) : issues.join(", "),
  };
}

/** The tray's and pills' line: fine of all, and what is wrong. */
function glanceOf(cfg, data) {
  const pages = pagesOf(cfg);
  if (!pages.length || !data) return null;
  const s = summaryOf(pages, data);
  const level = s.worst === "down" ? "error" : s.worst === "minor" ? "warn" : "ok";
  return {
    emoji: { down: "🔴", minor: "🟡", maint: "🔧" }[s.worst] || "🟢",
    text: `${s.fine}/${s.total}`,
    sub: s.bad.length || s.fine < s.total ? s.what : T("allOkShort"),
    level,
    tooltip: s.what,
  };
}

/** The card's border asks for attention while an incident to alert for is open. */
function presence(cfg, data) {
  const hit = pagesOf(cfg)
    .map((p) => [p, data?.[p.key]])
    .filter(([, s]) => s && s.incidents.some((i) => alerts(i, cfg)));
  const worst = Math.max(0, ...hit.flatMap(([, s]) => s.incidents.map((i) => IMPACT[i.impact])));
  host.setPresence(hit.length ? "alert" : "normal", {
    level: worst >= IMPACT.major ? "error" : "warn",
    reason: hit.map(([p, s]) => `${nameOf({ ...p, s })}: ${s.incidents.find((i) => alerts(i, cfg)).name}`).join("\n"),
  });
}

// ---- Notifications --------------------------------------------------------------------------

const NOTHING = new Error("nothing to tell");
const STALE_MARK_MS = 7 * 86_400_000;

/**
 * Of the incidents now open, those to tell: on a page seen before, to alert for, and not told
 * yet. The marks go into `told` (mutated): "<base>" for a page seen, "<base> <id>" for an incident
 * told. A page seen for the first time is marked with the incidents it has open that would alert,
 * which are not news; the others are left unmarked, so one that later rises past the threshold is
 * told, as it would be had it opened after the widget was added. The host drops a mark 30 days
 * after it was written (manifest maxAge), so the marks of a page and of incidents still open are
 * written again once a week: an incident open for more than a month is not told twice.
 */
function untold(told, data, cfg, now = Date.now()) {
  const out = [];
  const stale = (k) => now - (told[k]?.t || 0) > STALE_MARK_MS;
  for (const p of pagesOf(cfg)) {
    const s = data?.[p.key];
    if (!s) continue;
    const first = !told[p.key];
    if (first || stale(p.key)) told[p.key] = { t: now };
    for (const i of s.incidents) {
      const k = `${p.key} ${i.id}`;
      if (told[k]) {
        if (stale(k)) told[k] = { t: now };
        continue;
      }
      if (!alerts(i, cfg)) continue;
      told[k] = { t: now };
      if (!first) out.push({ page: nameOf({ ...p, s }), inc: i });
    }
  }
  return out;
}

/** One notification for one new incident, one for several (losing a provider raises many). */
function send(fresh) {
  if (!fresh.length) return;
  if (fresh.length === 1) {
    const { page, inc } = fresh[0];
    const head = T("incidentBody", { impact: impactText(inc.impact), status: statusText(inc.status) });
    host.notify(T("newIncident", { name: page, title: inc.name }), inc.body ? `${head}: ${inc.body}` : head).catch(() => {});
    return;
  }
  host.notify(T("newIncidents", { n: fresh.length }), fresh.map((x) => `${x.page}: ${x.inc.name}`).join("\n")).catch(() => {});
}

/** Marks and tells in one write that only lands on the value it read: two widgets tell once. */
async function tell(told, data, cfg) {
  let fresh = [];
  try {
    await told.update((v) => {
      const next = { ...(v || {}) };
      const before = JSON.stringify(next);
      fresh = untold(next, data, cfg);
      // Nothing new: no write, which every page would hear.
      if (JSON.stringify(next) === before) throw NOTHING;
      return next;
    });
  } catch (e) {
    if (e !== NOTHING) throw e;
    fresh = [];
  }
  send(fresh);
}

// ---- Drawing --------------------------------------------------------------------------------

/** An incident or maintenance under its page: impact, name, status and age, the last update. */
function itemRow(x, now) {
  const planned = x.status === "scheduled" && x.from;
  const li = el("li", `it ${x.impact}`);
  li.dataset.item = x.id;
  li.dataset.url = x.link;
  const a = el("a", "t", x.name);
  a.href = x.link;
  const age = el("span", "ago", planned ? T("planned", { from: dayTime(x.from), until: x.until ? clock(x.until) : "…" }) : x.updated ? T("updated", { when: ago(x.updated, now) }) : "");
  if (!planned && x.updated) age.dataset.at = x.updated;
  li.append(
    el("div", "ih", el("span", `imp ${x.impact}`, impactText(x.impact)), a),
    el("div", "m", el("b", "", statusText(x.status)), age),
    x.body ? el("div", "body", x.body) : null,
  );
  li.title = [x.name, x.components.length ? T("affected", { list: x.components.join(", ") }) : "", x.body].filter(Boolean).join("\n");
  return li;
}

function pageRow(p, failed, cfg, now) {
  const s = p.s;
  const st = failed ? "unknown" : stateOf(s);
  const li = el("li", `svc ${st}`);
  li.dataset.item = p.key;
  li.dataset.url = s?.url || p.base;
  const name = el("a", "nm", nameOf(p));
  name.href = s?.url || p.base;
  const items = s ? [...s.incidents, ...(cfg.maintenance === false ? s.maintenances.filter((m) => m.status !== "scheduled") : s.maintenances)] : [];
  const count = s?.incidents.length ? (s.incidents.length === 1 ? T("oneIncident") : T("nIncidents", { n: num(s.incidents.length) })) : "";
  const words = failed ? T("unknown") : s ? wordsOf(s) : T("pending");
  const side = el("span", "st", words);
  side.title = s?.description || failed || "";
  li.append(el("span", `sdot ${st}`), name, el("span", "cnt", count), side);
  if (s?.affectedCount && st !== "ok") {
    const list = s.affected.slice(0, 3).join(", ");
    const more = s.affectedCount - Math.min(3, s.affected.length);
    li.append(el("div", "aff", T("affected", { list: more > 0 ? T("affectedMore", { list, n: num(more) }) : list })));
  }
  if (items.length) {
    const ul = el("ul", "its", ...items.slice(0, SHOW_PER_PAGE).map((x) => itemRow(x, now)));
    if (items.length > SHOW_PER_PAGE) {
      const more = el("a", "more", T("more", { n: num(items.length - SHOW_PER_PAGE) }));
      more.href = s.url;
      ul.append(el("li", "it rest", more));
    }
    li.append(ul);
  }
  li.title = [nameOf(p), s?.description, failed].filter(Boolean).join(" · ");
  return li;
}

function draw(cfg, data, status, now) {
  const pages = pagesOf(cfg);
  const errors = Object.fromEntries(Object.entries(status?.parts || {}).filter(([, x]) => x.error && x.error.code !== "PARTIAL").map(([k, x]) => [k, x.error.message]));
  const sum = summaryOf(pages, data);
  document.body.dataset.state = sum.worst;
  document.getElementById("hdot").className = `sdot ${sum.worst}`;
  const hero = document.getElementById("hero");
  hero.hidden = !pages.length;
  document.getElementById("count").textContent = `${sum.fine}/${sum.total}`;
  document.getElementById("countL").textContent = T("up");
  document.getElementById("what").textContent = sum.what;
  document.getElementById("svcs").replaceChildren(...ordered(pages, data).map((p) => pageRow(p, !p.s && errors[p.key], cfg, now)));
  const failed = pages.filter((p) => errors[p.key] && p.s).map((p) => `${nameOf(p)}: ${errors[p.key]}`);
  const notice = document.getElementById("notice");
  const setup = !pages.length;
  notice.hidden = !setup && !failed.length;
  notice.textContent = setup ? T("howTo") : failed.join("; ");
  const at = Math.max(0, ...Object.values(status?.parts || {}).map((x) => x.at || 0), status?.at || 0);
  document.getElementById("foot").textContent = [T("source"), at ? T("checked", { time: clock(at) }) : ""].filter(Boolean).join(" · ");
}

/** The ages ("12 min ago") between loads. */
function updateAges(now) {
  for (const node of document.querySelectorAll(".ago[data-at]")) node.textContent = T("updated", { when: ago(Number(node.dataset.at), now) });
}

// What the pages heard of, told together a second after the last part came.
let telling = null;

const w = host.widget({
  // Each page is a part, shared by every widget that shows it; old data stays a day.
  source: {
    each: (c) => pagesOf(c).map((p) => ({ key: p.key, base: p.base })),
    load: ({ part, fetch }) => loadPage(part.base, fetch),
    keep: "1d",
  },
  state: {
    told: { default: {} },
  },
  tick: "minute",
  // Every card (or its hidden frame) with notifications on tells, once its claim is complete,
  // what no other widget told yet.
  onData({ data, complete, mode, config, state: st }) {
    presence(config, data);
    if (!complete || mode === "panel" || config.notify === false || telling) return;
    // Parts heard of one by one within the second go together, with the data as it is then.
    telling = setTimeout(() => {
      telling = null;
      tell(st.told, w.data || data, w.config || config).catch(() => {});
    }, 1000);
  },
  render({ data, status, config, now, changed }) {
    if (changed.every((c) => c === "now" || c === "state.told")) return updateAges(now.getTime());
    draw(config, data || {}, status, now.getTime());
    presence(config, data);
  },
  glance: ({ data, config }) => glanceOf(config, data),
});
