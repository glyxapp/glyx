// Domains and certificates: when the TLS certificates of the sites you list, and the domains
// themselves, run out. A page cannot see the certificate a server presents, so the certificate
// comes from certificate transparency logs: the one valid now with the latest end, among those
// that name the host or a wildcard over it, which is what a renewal published last. Cert Spotter
// (SSLMate) is asked first: quick, and it matches wildcards itself (100 requests an hour without a
// key); crt.sh when it does not answer, which is slower and often busy. The
// domain's own end date comes from its registry's RDAP, for the registries the manifest may reach.
// Reminders are the host's alarms, set at the start of the warning window.
const CERTSPOTTER = "https://api.certspotter.com/v1/issuances";
const CRTSH = "https://crt.sh/";

// RDAP servers of the common top-level domains (IANA's bootstrap file, data.iana.org/rdap/dns.json);
// the manifest lists the same hosts. A TLD not here has its certificate shown only.
const RDAP = {
  com: "https://rdap.verisign.com/com/v1/",
  net: "https://rdap.verisign.com/net/v1/",
  org: "https://rdap.publicinterestregistry.org/rdap/",
  dev: "https://pubapi.registry.google/rdap/",
  app: "https://pubapi.registry.google/rdap/",
  page: "https://pubapi.registry.google/rdap/",
  ai: "https://rdap.identitydigital.services/rdap/",
  info: "https://rdap.identitydigital.services/rdap/",
  asia: "https://rdap.identitydigital.services/rdap/",
  xyz: "https://rdap.centralnic.com/xyz/",
  fm: "https://rdap.centralnic.com/fm/",
  tech: "https://rdap.radix.host/rdap/",
  site: "https://rdap.radix.host/rdap/",
  online: "https://rdap.radix.host/rdap/",
  store: "https://rdap.radix.host/rdap/",
  shop: "https://rdap.gmoregistry.net/rdap/",
  cloud: "https://rdap.registry.cloud/rdap/",
  uk: "https://rdap.nominet.uk/uk/",
  to: "https://rdap.tonicregistry.to/rdap/",
  tv: "https://rdap.nic.tv/",
  biz: "https://rdap.nic.biz/",
};
// Second-level suffixes under which a name is registered one label deeper (example.co.uk).
const SECOND = new Set(["co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "com.vn", "net.vn", "org.vn", "edu.vn", "gov.vn", "com.au", "co.jp", "com.sg"]);

const STR = {
  cert: { en: "TLS", vi: "SSL" },
  domain: { en: "Domain", vi: "Tên miền" },
  left: { en: "{n}d", vi: "{n} ngày" },
  gone: { en: "expired", vi: "đã hết hạn" },
  today: { en: "today", vi: "hôm nay" },
  unknown: { en: "–", vi: "–" },
  noCert: { en: "No valid certificate in the logs", vi: "Không thấy chứng chỉ còn hạn" },
  notLogged: { en: "The certificate logs did not answer", vi: "Nhật ký chứng chỉ không trả lời" },
  empty: { en: "Add the sites and domains to watch in the widget's settings", vi: "Thêm trang web và tên miền cần theo dõi trong cài đặt của widget" },
  remindTitle: { en: "{what} of {name} runs out in {n} days", vi: "{what} của {name} hết hạn sau {n} ngày" },
  remindBody: { en: "On {date}", vi: "Ngày {date}" },
  until: { en: "until {date} · {by}", vi: "tới {date} · {by}" },
  domainUntil: { en: "until {date}", vi: "tới {date}" },
  bad: { en: "Not a domain", vi: "Không phải tên miền" },
};
const T = host.strings(STR);
const el = host.el;

const DAY = 86400000;
const SLOTS = 14;

/** "https://Example.com/path" → "example.com"; null when it is not a host name. */
function hostOf(text) {
  let s = String(text ?? "").trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").replace(/[/?#:].*$/, "").replace(/\.$/, "");
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/.test(s) ? s : null;
}
/** The registered domain of a host: "api.example.com" → "example.com", "a.example.co.uk" → "example.co.uk". */
function registered(h) {
  const parts = h.split(".");
  const n = SECOND.has(parts.slice(-2).join(".")) ? 3 : 2;
  return parts.slice(-n).join(".");
}
const rdapBase = (domain) => RDAP[domain.split(".").pop()] || null;

/** Whether a certificate's names (crt.sh's name_value, one per line) cover the host. */
function covers(names, h) {
  return String(names || "").toLowerCase().split(/\s+/).some((n) => n === h || (n.startsWith("*.") && h.endsWith(n.slice(1)) && h.split(".").length === n.split(".").length));
}
/** crt.sh's "2027-01-05T08:34:43" is UTC. */
const utc = (s) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
/** "C=US, O=Let's Encrypt, CN=YE1" → "Let's Encrypt". */
const issuerOf = (s) => /(?:^|,\s*)O=("?)([^,"]+)\1/.exec(String(s || ""))?.[2]?.trim() || /CN=([^,]+)/.exec(String(s || ""))?.[1]?.trim() || "";

/**
 * From a list of logged certificates, Cert Spotter's (dns_names, issuer.friendly_name, revoked) or
 * crt.sh's (name_value, issuer_name): the one valid at `now` that covers the host and ends last.
 */
function pickCert(list, h, now) {
  let best = null;
  for (const c of Array.isArray(list) ? list : []) {
    if (c.revoked) continue;
    const names = Array.isArray(c.dns_names) ? c.dns_names.join(" ") : c.name_value;
    if (!covers(names, h) && !covers(c.common_name, h)) continue;
    const from = utc(c.not_before);
    const to = utc(c.not_after);
    if (!(from <= now && to > now)) continue;
    if (!best || to > best.ends) best = { ends: to, issuer: c.issuer?.friendly_name || issuerOf(c.issuer?.name || c.issuer_name) };
  }
  return best;
}
/** The expiration event of an RDAP answer, as ms; null when none. */
function rdapExpiry(json) {
  const e = (json?.events || []).find((x) => /^expiration$/i.test(x.eventAction || ""));
  const t = e && Date.parse(e.eventDate);
  return Number.isFinite(t) ? t : null;
}

/**
 * crt.sh's certificates for one name, or null when it did not answer. Asked one at a time: crt.sh
 * turns away several requests at once from the same address.
 */
async function spotted(fetch, h) {
  try {
    const q = new URLSearchParams({ domain: h, match_wildcards: "true" });
    q.append("expand", "dns_names");
    q.append("expand", "issuer");
    const r = await fetch(`${CERTSPOTTER}?${q}`, { cacheTtl: "6h", timeout: "20s" });
    return r.status === 200 ? JSON.parse(r.text || "[]") : null;
  } catch {
    return null;
  }
}
async function logged(fetch, q) {
  try {
    const r = await fetch(`${CRTSH}?${new URLSearchParams({ q, output: "json", exclude: "expired" })}`, { cacheTtl: "6h", timeout: "40s" });
    return r.status === 200 ? JSON.parse(r.text || "[]") : null;
  } catch {
    return null;
  }
}

async function load({ config, fetch, prev, now = Date.now() }) {
  const hosts = [...new Set((config.domains || []).map((d) => String(d).trim()).filter(Boolean))];
  const domainCache = new Map();
  const domainEnd = (d) => {
    if (!domainCache.has(d)) {
      const base = rdapBase(d);
      domainCache.set(d, base
        ? fetch(`${base}domain/${encodeURIComponent(d)}`, { cacheTtl: "12h", headers: { accept: "application/rdap+json, application/json" } })
          .then((r) => (r.status === 200 ? rdapExpiry(JSON.parse(r.text)) : null), () => null)
        : Promise.resolve(null));
    }
    return domainCache.get(d);
  };
  // The domains' registries all at once (each its own server); crt.sh one name after another,
  // a wildcard over the host's parent asked only when the host's own name finds nothing.
  const ends = new Map(await Promise.all([...new Set(hosts.map(hostOf).filter(Boolean).map(registered))].map(async (d) => [d, await domainEnd(d)])));
  const before = new Map((prev?.rows || []).map((r) => [r.name, r]));
  const rows = [];
  for (const text of hosts) {
    const h = hostOf(text);
    if (!h) {
      rows.push({ name: text, error: T("bad") });
      continue;
    }
    const domain = registered(h);
    let list = await spotted(fetch, h);
    let cert = list && pickCert(list, h, now);
    if (!list) list = await logged(fetch, h), cert = list && pickCert(list, h, now);
    if (list && !cert && h.split(".").length > 2) {
      const wild = await logged(fetch, `*.${h.split(".").slice(1).join(".")}`);
      cert = wild ? pickCert(wild, h, now) : null;
      if (!wild) list = null;
    }
    // The registry did not answer (or says no date now): the domain's end as last read, while
    // that is still to come. One failed request took the date away, and its warning with it.
    const until = before.get(h)?.domainEnds > now ? before.get(h).domainEnds : null;
    // crt.sh did not answer: what it said last time, while that certificate is still valid.
    const kept = !list && before.get(h)?.cert?.ends > now ? before.get(h).cert : null;
    rows.push({ name: h, domain, cert: cert || kept || null, certError: cert || kept ? "" : list ? T("noCert") : T("notLogged"), domainEnds: ends.get(domain) ?? until });
  }
  return { at: now, rows };
}

// ---- Words ----

const daysLeft = (t, now = Date.now()) => Math.floor((t - now) / DAY);
function leftText(t, now = Date.now()) {
  if (t == null) return T("unknown");
  const n = daysLeft(t, now);
  return n < 0 ? T("gone") : n === 0 ? T("today") : T("left", { n });
}
const dateText = (t) => new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "numeric", year: "numeric", timeZone: host.timeZone }).format(t);
const levelOf = (t, warn, now = Date.now()) => (t == null ? "" : daysLeft(t, now) < Math.min(7, warn) ? "err" : daysLeft(t, now) < warn ? "warn" : "ok");
/** The sooner of a row's two end dates. */
const soonest = (r) => Math.min(r.cert?.ends ?? Infinity, r.domainEnds ?? Infinity);

// ---- Reminders ----

function reminders(data, cfg, now = Date.now()) {
  const warn = Math.round(Number(cfg.warnDays) || 21);
  const out = [];
  for (const r of data?.rows || []) {
    for (const [what, ends, name] of [[T("cert"), r.cert?.ends, r.name], [T("domain"), r.domainEnds, r.domain]]) {
      if (ends == null) continue;
      const at = ends - warn * DAY;
      if (at <= now) continue;
      out.push({ at, key: `${what}:${name}`, title: T("remindTitle", { what, name, n: warn }), body: T("remindBody", { date: dateText(ends) }) });
    }
  }
  const seen = new Set();
  return out.filter((x) => !seen.has(x.key) && seen.add(x.key)).sort((a, b) => a.at - b.at).slice(0, SLOTS);
}
const alarmSet = [];
let alarms = !!host.alarm && (!host.supports || host.supports("alarm"));
function syncAlarms(data, cfg) {
  if (!alarms || host.mode === "panel") return;
  const want = reminders(data, cfg);
  for (let i = 0; i < SLOTS; i++) {
    const r = want[i];
    const key = r ? `${r.at} ${r.key}` : "";
    if (alarmSet[i] === key) continue;
    alarmSet[i] = key;
    (r ? host.alarm.set(`r${i}`, r.at, { title: r.title, body: r.body }) : host.alarm.cancel(`r${i}`)).catch(() => (alarms = false));
  }
}

// ---- Drawing ----

function draw(data, cfg) {
  const warn = Math.round(Number(cfg.warnDays) || 21);
  const now = Date.now();
  const rows = [...(data.rows || [])].sort((a, b) => soonest(a) - soonest(b));
  document.getElementById("empty").hidden = rows.length > 0;
  document.getElementById("empty").textContent = T("empty");
  document.getElementById("rows").replaceChildren(...rows.map((r) => {
    const li = el("li", "");
    if (r.error) {
      li.append(el("span", "nm", el("b", "", r.name), el("small", "bad", r.error)));
      return li;
    }
    const cell = (label, ends, sub) => {
      const c = el("span", `cell ${levelOf(ends, warn, now)}`, el("small", "", label), el("b", "", leftText(ends, now)));
      c.title = sub;
      return c;
    };
    li.append(
      el("span", "nm", el("b", "", r.name), el("small", r.cert ? "" : "bad", r.cert ? T("until", { date: dateText(r.cert.ends), by: r.cert.issuer }) : r.certError)),
      cell(T("cert"), r.cert?.ends ?? null, r.cert ? T("until", { date: dateText(r.cert.ends), by: r.cert.issuer }) : r.certError),
      cell(T("domain"), r.domainEnds, r.domainEnds ? `${r.domain} · ${T("domainUntil", { date: dateText(r.domainEnds) })}` : r.domain),
    );
    li.dataset.url = `https://${r.name}`;
    return li;
  }));
  const any = rows.find((r) => Number.isFinite(soonest(r)));
  const lvl = any ? levelOf(soonest(any), warn, now) : "";
  host.setPresence?.(lvl === "err" || lvl === "warn" ? "alert" : "normal", lvl ? { level: lvl === "err" ? "error" : "warn" } : undefined);
}

function glanceOf(data, cfg) {
  if (!data?.rows?.length) return null;
  const warn = Math.round(Number(cfg.warnDays) || 21);
  const r = [...data.rows].filter((x) => Number.isFinite(soonest(x))).sort((a, b) => soonest(a) - soonest(b))[0];
  if (!r) return null;
  const t = soonest(r);
  const n = daysLeft(t);
  const what = t === r.cert?.ends ? T("cert") : T("domain");
  const lvl = levelOf(t, warn);
  return { emoji: "🔒", text: n < 0 ? "!" : String(n), sub: `${r.name}\n${what} ${leftText(t)}`, level: lvl === "err" ? "error" : lvl === "warn" ? "warn" : "ok" };
}

document.getElementById("rows").addEventListener("click", (e) => {
  const li = e.target.closest?.("li[data-url]");
  if (li) host.openUrl(li.dataset.url).catch(() => {});
});

host.widget({
  source: {
    key: (c) => [(c.domains || []).map((d) => String(d).trim().toLowerCase()).filter(Boolean)],
    load,
    keep: "7d",
  },
  tick: "hour",
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
    syncAlarms(data, config);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});
