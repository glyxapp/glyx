// Football from ESPN's public site API (site.api.espn.com, no key; not an official API, as Yahoo's
// in Markets is not). The teams you follow are found by name in their competition's team list,
// then their schedule gives the next match and the last result; each competition you pick for
// "today" gives its matches of the next day with live scores. Kick-off reminders are the host's
// alarms, so they come while the dashboard is hidden.
const API = "https://site.api.espn.com/apis/site/v2/sports/soccer";

const STR = {
  yourTeams: { en: "Your teams", vi: "Đội của bạn" },
  today: { en: "Next 24 hours", vi: "24 giờ tới" },
  live: { en: "Live", vi: "Đang đá" },
  ft: { en: "FT", vi: "Hết giờ" },
  vs: { en: "vs", vi: "gặp" },
  at: { en: "at", vi: "sân" },
  home: { en: "home", vi: "sân nhà" },
  away: { en: "away", vi: "sân khách" },
  inD: { en: "in {n}d", vi: "còn {n} ngày" },
  inH: { en: "in {n}h", vi: "còn {n} giờ" },
  inM: { en: "in {n} min", vi: "còn {n} phút" },
  now: { en: "now", vi: "sắp đá" },
  W: { en: "W", vi: "T" },
  D: { en: "D", vi: "H" },
  L: { en: "L", vi: "B" },
  won: { en: "Won", vi: "Thắng" },
  drew: { en: "Drew", vi: "Hoà" },
  lost: { en: "Lost", vi: "Thua" },
  noNext: { en: "No match scheduled", vi: "Chưa có lịch thi đấu" },
  noTeam: { en: "No team “{name}” in {league}", vi: "Không có đội “{name}” ở {league}" },
  nothing: { en: "No match in the next 24 hours", vi: "Không có trận nào trong 24 giờ tới" },
  empty: { en: "Add the teams you follow, or pick competitions, in the widget's settings", vi: "Thêm đội bạn theo dõi, hoặc chọn giải, trong cài đặt của widget" },
  kickoff: { en: "Kick-off at {time} · {league}", vi: "Bóng lăn lúc {time} · {league}" },
  credit: { en: "ESPN", vi: "ESPN" },
};
const T = host.strings(STR);
const el = host.el;

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Alarms set ahead, r0..r11; the host allows 16 per widget. */
const SLOTS = 12;

const LEAGUES = {
  "eng.1": "Premier League", "esp.1": "La Liga", "ita.1": "Serie A", "ger.1": "Bundesliga", "fra.1": "Ligue 1",
  "uefa.champions": "Champions League", "uefa.europa": "Europa League", "fifa.world": "World Cup",
  "fifa.worldq.afc": "WC Qualifying", "uefa.euro": "Euro", "aff.championship": "AFF Cup",
  "afc.asian.cup": "Asian Cup", "afc.cupq": "Asian Cup Qual.", "fifa.friendly": "Friendly",
};
const leagueName = (id) => LEAGUES[id] || id;

// ---- Reading ESPN ----

/** "Manchester United", "Man Utd", "Việt Nam" → "manchesterunited", "manutd", "vietnam". */
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");

/** A team of a competition's list by its name: one of its names exactly, else one that contains it. */
function findTeam(list, name) {
  const want = norm(name);
  if (!want) return null;
  const teams = (list?.sports?.[0]?.leagues?.[0]?.teams || []).map((x) => x.team).filter(Boolean);
  const names = (t) => [t.displayName, t.shortDisplayName, t.name, t.location, t.abbreviation, t.nickname].map(norm).filter(Boolean);
  return teams.find((t) => names(t).includes(want)) || teams.find((t) => names(t).some((n) => n.includes(want) || (want.length >= 4 && want.includes(n) && n.length >= 4))) || null;
}

const logoOf = (t) => t?.logo || t?.logos?.[0]?.href || "";
/** A score as ESPN writes it: "2", 2 or { displayValue: "2" }; null before the match. */
function scoreOf(s) {
  if (s == null) return null;
  if (typeof s === "object") s = s.displayValue ?? s.value;
  const n = Number(s);
  return s === "" || !Number.isFinite(n) ? null : n;
}

/** A match as the widget keeps it. `state`: "pre", "in" or "post". */
function matchOf(e, league) {
  const c = e?.competitions?.[0];
  if (!c) return null;
  const status = c.status || e.status || {};
  const side = (k) => ({
    id: String(k?.team?.id ?? ""),
    name: k?.team?.displayName || "",
    short: k?.team?.shortDisplayName || k?.team?.displayName || "",
    abbr: k?.team?.abbreviation || "",
    logo: logoOf(k?.team),
    score: scoreOf(k?.score),
  });
  const home = side(c.competitors?.find((k) => k.homeAway === "home") || c.competitors?.[0]);
  const away = side(c.competitors?.find((k) => k.homeAway === "away") || c.competitors?.[1]);
  const at = Date.parse(e.date || c.date);
  if (!Number.isFinite(at)) return null;
  const type = status.type || {};
  return {
    id: String(e.id ?? ""),
    at,
    league: e.league?.abbreviation || leagueName(league),
    home,
    away,
    state: type.state === "in" || type.state === "post" ? type.state : "pre",
    clock: type.state === "in" ? (type.shortDetail || status.displayClock || "") : "",
    link: e.links?.[0]?.href || "",
  };
}

/** The followed team's next match (live first) and last result, from its fixtures and results. */
function teamMatches(fixtures, results, league, now) {
  const all = [...(fixtures?.events || []), ...(results?.events || [])].map((e) => matchOf(e, league)).filter(Boolean);
  const seen = new Set();
  const list = all.filter((m) => !seen.has(m.id) && seen.add(m.id));
  const live = list.find((m) => m.state === "in");
  const next = live || list.filter((m) => m.state === "pre" && m.at > now - 3 * HOUR).sort((a, b) => a.at - b.at)[0] || null;
  const last = list.filter((m) => m.state === "post").sort((a, b) => b.at - a.at)[0] || null;
  return { next, last };
}

/** ESPN's day for a time: the date in UTC, "20261128". */
const espnDay = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, "");

async function load({ config, fetchJson, prev, now = Date.now() }) {
  const teams = (config.teams || []).filter((t) => String(t?.name || "").trim());
  const before = new Map((prev?.teams || []).filter((t) => t.id).map((t) => [String(t.id), t]));
  const lists = new Map();
  const listOf = (league) => {
    if (!lists.has(league)) lists.set(league, fetchJson(`${API}/${league}/teams`, { cacheTtl: "1d" }));
    return lists.get(league);
  };
  const followed = await Promise.all(teams.map(async (t) => {
    const league = t.league || "eng.1";
    const query = String(t.name).trim();
    try {
      const team = findTeam(await listOf(league), query);
      if (!team) return { query, league, error: T("noTeam", { name: query, league: leagueName(league) }) };
      const base = `${API}/${league}/teams/${encodeURIComponent(team.id)}/schedule`;
      const [fixtures, results] = await Promise.all([
        fetchJson(`${base}?fixture=true`, { cacheTtl: "5m" }).catch(() => null),
        fetchJson(base, { cacheTtl: "10m" }).catch(() => null),
      ]);
      const found = teamMatches(fixtures, results, league, now);
      // A half of the schedule that did not come keeps what was read of it before: the match to
      // come while it is still to come, the last result. Read as none, one failed request said
      // "no match", and the reminder set for the match was taken away.
      const had = before.get(String(team.id));
      if (!fixtures && !found.next && had?.next?.at > now - 3 * HOUR) found.next = had.next;
      if (!results && !found.last && had?.last) found.last = had.last;
      return { query, league, id: String(team.id), name: team.displayName, short: team.shortDisplayName || team.displayName, logo: logoOf(team), ...found };
    } catch (e) {
      return { query, league, error: String(e?.message || e) };
    }
  }));
  // Today: the next 24 hours, and a match still being played; two of ESPN's (UTC) days cover it.
  const days = [...new Set([espnDay(now - 3 * HOUR), espnDay(now), espnDay(now + DAY)])];
  const boards = await Promise.all((config.leagues || []).flatMap((league) => days.map((d) =>
    fetchJson(`${API}/${league}/scoreboard?dates=${d}`, { cacheTtl: "1m" }).then((j) => (j?.events || []).map((e) => matchOf(e, league)), () => []))));
  const seen = new Set();
  const today = boards.flat().filter(Boolean)
    .filter((m) => m.state === "in" || (m.at >= now - 3 * HOUR && m.at <= now + DAY && !(m.state === "post" && m.at < now - 3 * HOUR)))
    .filter((m) => !seen.has(m.id) && seen.add(m.id))
    .sort((a, b) => a.at - b.at);
  if (teams.length && followed.every((t) => t.error) && !today.length && !(config.leagues || []).length) throw new Error(followed[0].error);
  return { at: now, teams: mergeTeams(followed), today };
}

/** One row per team: a team followed in two competitions shows its nearest match and latest result. */
function mergeTeams(list) {
  const out = [];
  for (const t of list) {
    const same = t.id && out.find((o) => o.id === t.id);
    if (!same) {
      out.push({ ...t });
      continue;
    }
    if (t.next && (!same.next || (t.next.state === "in" && same.next.state !== "in") || (same.next.state !== "in" && t.next.at < same.next.at))) same.next = t.next;
    if (t.last && (!same.last || t.last.at > same.last.at)) same.last = t.last;
  }
  return out;
}

// ---- Words and times ----

const formats = new Map();
const fmt = (opts, t) => {
  const id = `${host.locale} ${JSON.stringify(opts)}`;
  let f = formats.get(id);
  if (!f) formats.set(id, (f = new Intl.DateTimeFormat(host.locale, { timeZone: host.timeZone, ...opts })));
  return f.format(t);
};
const hm = (t) => fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, t);
/** "22:00" today, "Sat 22:00" this week, "Sat 12/5 22:00" further. */
function when(t, now = Date.now()) {
  const sameDay = new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(t) === new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(now);
  if (sameDay) return hm(t);
  const wd = host.t({ en: fmt({ weekday: "short" }, t), vi: fmt({ weekday: "narrow" }, t) });
  if (t - now < 6 * DAY) return `${wd} ${hm(t)}`;
  const dm = new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, month: "numeric", day: "numeric" }).formatToParts(t);
  const d = dm.find((p) => p.type === "day").value;
  const m = dm.find((p) => p.type === "month").value;
  return `${wd} ${host.t({ en: `${m}/${d}`, vi: `${d}/${m}` })} ${hm(t)}`;
}
/** "in 2d", "in 5h", "in 40 min", "now". */
function until(t, now = Date.now()) {
  const ms = t - now;
  if (ms <= 5 * MIN) return T("now");
  if (ms < HOUR) return T("inM", { n: Math.round(ms / MIN) });
  if (ms < 2 * DAY) return T("inH", { n: Math.round(ms / HOUR) });
  return T("inD", { n: Math.round(ms / DAY) });
}
/** W, D or L for team `id` in a finished match, or "". */
function resultFor(m, id) {
  if (!m || m.state !== "post" || m.home.score == null || m.away.score == null) return "";
  const mine = m.home.id === id ? m.home : m.away.id === id ? m.away : null;
  if (!mine) return "";
  const other = mine === m.home ? m.away : m.home;
  return mine.score > other.score ? "W" : mine.score < other.score ? "L" : "D";
}
const opponent = (m, id) => (m.home.id === id ? m.away : m.home);
const isHome = (m, id) => m.home.id === id;
const scoreText = (m, id) => {
  const mine = m.home.id === id ? m.home : m.away;
  const other = opponent(m, id);
  return `${mine.score ?? "-"}–${other.score ?? "-"}`;
};

// ---- Reminders ----

/** Reminders for the followed teams' next matches not started: `remind` minutes before kick-off. */
function reminders(data, cfg, now = Date.now()) {
  const mins = Math.round(Number(cfg.remind) || 0);
  if (mins <= 0 || !data) return [];
  const out = [];
  for (const t of data.teams || []) {
    const m = t.next;
    if (!m || m.state !== "pre") continue;
    const at = m.at - mins * MIN;
    if (at <= now) continue;
    out.push({ at, title: `${m.home.short} – ${m.away.short}`, body: T("kickoff", { time: when(m.at, at), league: m.league }), id: m.id });
  }
  const seen = new Set();
  return out.filter((r) => !seen.has(r.id) && seen.add(r.id)).sort((a, b) => a.at - b.at).slice(0, SLOTS);
}
const alarmSet = [];
let alarms = !!host.alarm && (!host.supports || host.supports("alarm"));
function syncAlarms(data, cfg) {
  if (!alarms || host.mode === "panel") return;
  const want = reminders(data, cfg);
  for (let i = 0; i < SLOTS; i++) {
    const r = want[i];
    const key = r ? `${r.at} ${r.title}` : "";
    if (alarmSet[i] === key) continue;
    alarmSet[i] = key;
    (r ? host.alarm.set(`r${i}`, r.at, { title: r.title, body: r.body }) : host.alarm.cancel(`r${i}`)).catch(() => (alarms = false));
  }
}

// ---- Drawing ----

function logo(src, cls = "lg") {
  if (!src) return el("span", `${cls} none`);
  const img = el("img", cls);
  img.src = src;
  img.alt = "";
  img.loading = "lazy";
  img.addEventListener("error", () => img.replaceWith(el("span", `${cls} none`)));
  return img;
}

function teamRow(t, now) {
  const li = el("li", "team");
  if (t.error) {
    li.append(el("span", "lg none"), el("div", "tx", el("b", "", t.query), el("small", "err", t.error)));
    return li;
  }
  const lines = [];
  const m = t.next;
  if (m && m.state === "in") {
    lines.push(el("small", "nx live", el("span", "dot"), `${T("live")} ${scoreText(m, t.id)} ${T("vs")} ${opponent(m, t.id).short}`, m.clock ? ` · ${m.clock}` : ""));
  } else if (m) {
    const o = opponent(m, t.id);
    lines.push(el("small", "nx", `${T("vs")} ${o.short} (${T(isHome(m, t.id) ? "home" : "away")}) · ${when(m.at, now)}`, el("b", "", ` · ${until(m.at, now)}`)));
  } else lines.push(el("small", "nx", T("noNext")));
  const r = resultFor(t.last, t.id);
  const right = r ? el("span", `res ${r}`, T(r)) : el("span", "res");
  if (t.last) {
    right.title = `${T(r === "W" ? "won" : r === "L" ? "lost" : "drew")} ${scoreText(t.last, t.id)} ${T("vs")} ${opponent(t.last, t.id).name} · ${t.last.league}`;
    lines.push(el("small", "ls", `${scoreText(t.last, t.id)} ${opponent(t.last, t.id).short}`));
  }
  li.append(logo(t.logo), el("div", "tx", el("b", "", t.short), ...lines), right);
  if (m?.link) li.dataset.url = m.link;
  li.title = [t.name, m ? `${m.home.name} – ${m.away.name} · ${m.league} · ${when(m.at, now)}` : ""].filter(Boolean).join("\n");
  return li;
}

function matchRow(m, now) {
  const a = el("a", `match ${m.state}`);
  if (m.link) a.href = m.link;
  const mid = m.state === "pre"
    ? el("span", "sc t", hm(m.at))
    : el("span", "sc", `${m.home.score ?? 0}–${m.away.score ?? 0}`);
  const tag = m.state === "in" ? el("span", "min live", m.clock || T("live")) : m.state === "post" ? el("span", "min", T("ft")) : el("span", "min", until(m.at, now));
  a.append(el("span", "side h", el("span", "nm", m.home.short), logo(m.home.logo, "lg s")), mid, el("span", "side a", logo(m.away.logo, "lg s"), el("span", "nm", m.away.short)), tag);
  a.title = `${m.home.name} – ${m.away.name}\n${m.league} · ${when(m.at, now)}`;
  return el("li", "", a);
}

function draw(data, cfg, now = Date.now()) {
  const teams = data.teams || [];
  const today = data.today || [];
  document.getElementById("tHead").hidden = !teams.length;
  document.getElementById("tHead").textContent = T("yourTeams");
  document.getElementById("teams").replaceChildren(...teams.map((t) => teamRow(t, now)));
  const showToday = (cfg.leagues || []).length > 0;
  document.getElementById("mHead").hidden = !showToday;
  document.getElementById("mHead").textContent = T("today");
  document.getElementById("matches").replaceChildren(...(showToday ? (today.length ? today.map((m) => matchRow(m, now)) : [el("li", "none", T("nothing"))]) : []));
  const empty = document.getElementById("empty");
  empty.hidden = teams.length > 0 || showToday;
  empty.textContent = T("empty");
  document.getElementById("foot").textContent = `${T("credit")} · ${hm(data.at)}`;
  document.body.classList.toggle("hasLive", today.some((m) => m.state === "in") || teams.some((t) => t.next?.state === "in"));
}

/** The tray's and pills' line: a live score of your team, else the time to its next match. */
function glanceOf(data, now = Date.now()) {
  if (!data) return null;
  const t = (data.teams || []).filter((x) => x.next).sort((a, b) => (b.next.state === "in") - (a.next.state === "in") || a.next.at - b.next.at)[0];
  if (t) {
    const m = t.next;
    if (m.state === "in") return { emoji: "⚽", text: scoreText(m, t.id).replace("–", "-"), sub: `${m.home.short} – ${m.away.short}\n${m.clock || T("live")}`, level: "warn" };
    const ms = m.at - now;
    const text = ms < HOUR ? `${Math.max(0, Math.round(ms / MIN))}${host.t({ en: "m", vi: "p" })}` : ms < 2 * DAY ? `${Math.round(ms / HOUR)}h` : `${Math.round(ms / DAY)}${host.t({ en: "d", vi: "n" })}`;
    return { emoji: "⚽", text, sub: `${m.home.short} – ${m.away.short}\n${when(m.at, now)}`, tooltip: `${m.home.name} – ${m.away.name} · ${m.league} · ${when(m.at, now)}` };
  }
  const live = (data.today || []).filter((m) => m.state === "in");
  if (live.length) return { emoji: "⚽", text: `${live[0].home.score ?? 0}-${live[0].away.score ?? 0}`, sub: `${live[0].home.short} – ${live[0].away.short}\n${live[0].clock}` };
  return { emoji: "⚽", text: String((data.today || []).length), sub: T("today") };
}

document.getElementById("teams").addEventListener("click", (e) => {
  const li = e.target.closest?.("li[data-url]");
  if (li) host.openUrl(li.dataset.url).catch(() => {});
});

host.widget({
  source: {
    key: (c) => [(c.teams || []).map((t) => [norm(t?.name), t?.league || "eng.1"]), c.leagues || []],
    load,
    keep: "2d",
  },
  // "in 3h" moves on; a live match is loaded again by the refresh the user set (2 min at least).
  tick: "minute",
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
    syncAlarms(data, config);
  },
  glance: ({ data }) => glanceOf(data),
});
