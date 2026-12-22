// node --test test/sdk/glyx.football.test.mjs
// Football (plugins/glyx.football): finding a team by the name you type, its next match and last
// result from its schedule, today's matches, a team followed in two competitions, the kick-off
// reminders, times in your zone, and the glance. Fixtures are ESPN's real answers of 2026-11-27,
// cut to the fields the widget reads (test/sdk/fixtures/glyx.football/).
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const fx = (name) => JSON.parse(read(`fixtures/glyx.football/${name}.json`));
const manifest = JSON.parse(read("../../plugins/glyx.football/manifest.json"));
const NOW = Date.UTC(2026, 10, 27, 12);

function load({ locale = "en" } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {} });
  const win = {
    URL, Intl, console,
    document: { getElementById: node, createElement: node, body: node() },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.football/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("football: the manifest reaches ESPN's API and its crests only", () => {
  assert.deepEqual(manifest.permissions, { net: ["site.api.espn.com"], images: ["a.espncdn.com"], notify: true, label: true });
  assert.ok(manifest.presets.some((p) => p.config.teams.length), "some preset has teams to check");
  for (const p of manifest.presets) for (const t of p.config.teams) assert.ok(manifest.config.teams.item.league.values.includes(t.league), t.league);
});

test("football: a team by the name you type: full, short, without accents, part of it; none", () => {
  const { run } = load();
  const find = (name) => run("findTeam")(fx("teams"), name)?.id;
  assert.equal(find("Manchester United"), "360");
  assert.equal(find("man utd"), "360");
  assert.equal(find("Man City"), "382");
  assert.equal(find("spurs"), "367");
  assert.equal(find("Nottingham"), "393");
  assert.equal(find("Real Madrid"), undefined);
  assert.equal(find(""), undefined);
  assert.equal(run("norm")("Việt Nam"), "vietnam");
});

test("football: the next match and the last result from the schedule", () => {
  const { run } = load();
  const { next, last } = plain(run("teamMatches")(fx("fixtures"), fx("results"), "eng.1", NOW));
  assert.equal(next.id, "401879226");
  assert.equal(next.state, "pre");
  assert.equal(next.at, Date.UTC(2026, 10, 28, 15));
  assert.equal(next.home.short, "Man Utd");
  assert.equal(next.away.abbr, "BRE");
  assert.equal(next.league, "Premier League");
  assert.match(next.link, /^https:\/\/www\.espn\.com\/soccer\/match\//);
  assert.equal(last.id, "401878755");
  // Away at Liverpool, 4–0 to them: lost.
  assert.equal(run("resultFor")(last, "360"), "L");
  assert.equal(run("scoreText")(last, "360"), "0–4");
  assert.equal(run("opponent")(last, "360").short, "Liverpool");
  // Aston Villa 4–4 at home.
  const draw = run("matchOf")(fx("results").events[1], "eng.1");
  assert.equal(run("resultFor")(draw, "360"), "D");
});

test("football: a load: your team, a name that is no team, today's matches of a competition", async () => {
  const { run } = load();
  const asked = [];
  const fetchJson = async (url) => {
    asked.push(url);
    if (url.endsWith("/eng.1/teams")) return fx("teams");
    if (url.includes("/schedule?fixture=true")) return fx("fixtures");
    if (url.includes("/schedule")) return fx("results");
    if (url.includes("/scoreboard?dates=")) return fx("scoreboard");
    throw new Error(`not expected: ${url}`);
  };
  const config = { teams: [{ name: "man utd", league: "eng.1" }, { name: "Nowhere FC", league: "eng.1" }], leagues: ["uefa.champions"] };
  // The Champions League night of 25 November, at 21:00 UTC: the late matches are on.
  const data = plain(await run("load")({ config, fetchJson, now: Date.UTC(2026, 10, 25, 21) }));
  assert.equal(data.teams.length, 2);
  assert.equal(data.teams[0].id, "360");
  assert.equal(data.teams[0].next.id, "401879226");
  assert.equal(data.teams[1].error, "No team “Nowhere FC” in Premier League");
  // The team list is asked once for both.
  assert.equal(asked.filter((u) => u.endsWith("/eng.1/teams")).length, 1);
  // ESPN's days around now, each once; every match the same once, the earliest first.
  assert.deepEqual(asked.filter((u) => u.includes("scoreboard")).map((u) => u.split("dates=")[1]), ["20261125", "20261126"]);
  // The 17:45 matches ended over three hours ago and are gone; the 20:00 ones stay.
  assert.deepEqual(data.today.map((m) => m.id), ["401915291", "401915292"]);
  const early = plain(await run("load")({ config, fetchJson, now: Date.UTC(2026, 10, 25, 19) }));
  assert.deepEqual(early.today.map((m) => m.id), ["401915378", "401915293", "401915291", "401915292"]);
  assert.deepEqual([data.today[1].home.score, data.today[1].away.score], [0, 3]);
});

test("football: a team followed in two competitions is one row, with its nearest match and latest result", () => {
  const { run } = load();
  const m = (id, at, state = "pre") => ({ id, at, state, home: {}, away: {} });
  const rows = plain(run("mergeTeams")([
    { id: "7349", short: "Vietnam", next: m("a", 300), last: m("x", 50, "post") },
    { id: "7349", short: "Vietnam", next: m("b", 200), last: m("y", 90, "post") },
    { query: "Nowhere", error: "none" },
  ]));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].next.id, "b");
  assert.equal(rows[0].last.id, "y");
});

test("football: reminders before kick-off, none at 0 or for a match under way", () => {
  const { run } = load();
  const next = run("matchOf")(fx("fixtures").events[0], "eng.1");
  const data = { teams: [{ id: "360", next }, { id: "999", next: { ...next, id: "live", state: "in" } }] };
  const r = plain(run("reminders")(data, { remind: 15 }, NOW));
  assert.equal(r.length, 1);
  assert.equal(r[0].at, Date.UTC(2026, 10, 28, 14, 45));
  assert.equal(r[0].title, "Man Utd – Brentford");
  // Said 15 minutes before, the same day: the time alone.
  assert.equal(r[0].body, "Kick-off at 22:00 · Premier League");
  assert.equal(run("reminders")(data, { remind: 0 }, NOW).length, 0);
});

test("football: kick-off in your zone, how long until it, in Vietnamese; the glance", () => {
  const { run } = load({ locale: "vi" });
  const at = Date.UTC(2026, 10, 28, 15);
  // 22:00 in Hà Nội; the next day, then further.
  assert.equal(run("when")(at, Date.UTC(2026, 10, 28, 1)), "22:00");
  assert.equal(run("when")(at, NOW), "T7 22:00");
  assert.equal(run("when")(Date.UTC(2026, 11, 20, 16, 30), NOW), "CN 20/12 23:30");
  assert.equal(run("until")(at, NOW), "còn 27 giờ");
  assert.equal(run("until")(at, at - 40 * 60000), "còn 40 phút");
  assert.equal(run("until")(at, at - 60000), "sắp đá");
  const next = run("matchOf")(fx("fixtures").events[0], "eng.1");
  const g = plain(run("glanceOf")({ teams: [{ id: "360", next }], today: [] }, NOW));
  assert.equal(g.text, "27h");
  assert.equal(g.sub, "Man Utd – Brentford\nT7 22:00");
  const live = plain(run("glanceOf")({ teams: [{ id: "360", next: { ...next, state: "in", clock: "67'", home: { ...next.home, score: 2 }, away: { ...next.away, score: 1 } } }] }, NOW));
  assert.equal(live.text, "2-1");
  assert.equal(live.sub, "Man Utd – Brentford\n67'");
});

test("football: a schedule that does not come keeps the match and the result read before", async () => {
  const { run } = load();
  let down = false;
  const fetchJson = async (url) => {
    if (url.endsWith("/eng.1/teams")) return fx("teams");
    if (url.includes("/schedule")) {
      if (down) throw new Error("HTTP 503");
      return fx(url.includes("fixture=true") ? "fixtures" : "results");
    }
    return { events: [] };
  };
  const config = { teams: [{ name: "man utd", league: "eng.1" }], leagues: [] };
  const now = Date.UTC(2026, 10, 25, 21);
  const first = plain(await run("load")({ config, fetchJson, now }));
  assert.ok(first.teams[0].next && first.teams[0].last);
  down = true;
  // Read as "no match", the reminder for it was taken away.
  const none = plain(await run("load")({ config, fetchJson, now }));
  assert.equal(none.teams[0].next, null);
  const kept = plain(await run("load")({ config, fetchJson, prev: first, now }));
  assert.deepEqual([kept.teams[0].next.id, kept.teams[0].last.id], [first.teams[0].next.id, first.teams[0].last.id]);
  // Long after its kick-off the match kept is no longer the next one.
  const later = plain(await run("load")({ config, fetchJson, prev: first, now: first.teams[0].next.at + 4 * 3600000 }));
  assert.equal(later.teams[0].next, null);
});
