// node --test test/sdk/glyx.status.test.mjs
// Service status (plugins/glyx.status): reading Statuspage and incident.io summaries, the pages a
// widget shows, the summary line, the alert and the notifications of new incidents. The page runs
// in a bare VM with a host that records what it is asked, as test/sdk/plugins.test.mjs does. The
// fixtures are trimmed from the real summaries of 2026-11-09 (test/sdk/fixtures/glyx.status).
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const fixture = (name) => JSON.parse(read(`fixtures/glyx.status/${name}.json`));
const NOW = Date.parse("2026-11-09T04:20:00Z");

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

/** The plugin's page, loaded: its widget definition and what it asked of the host. */
function load(files, { locale = "en" } = {}) {
  const calls = { presence: [], notify: [] };
  const w = { state: {}, data: null, config: {}, invalidate() {}, refresh: () => Promise.resolve() };
  let def;
  const win = {
    URL, Intl, console, setTimeout, clearTimeout, JSON, Date,
    innerWidth: 800, innerHeight: 600,
    addEventListener() {},
    document: {
      getElementById: node, querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      items: { on() {} },
      actions: { on() {}, update() {} },
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale, timeZone: "UTC", size: {}, variant: null, mode: "card",
      setHeader() {}, setStatus() {}, openUrl: () => Promise.resolve(), openPanel() {}, fit() {},
      setPresence: (p, o) => calls.presence.push([p, o]),
      notify: (title, body) => (calls.notify.push([title, body]), Promise.resolve()),
      toast: () => Promise.resolve(false),
      config: { patch: () => Promise.resolve() },
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  return { win, def, w, calls, run };
}

const FILES = ["../../plugins/glyx.status/main.js"];
const CF = "https://www.cloudflarestatus.com";
const GH = "https://www.githubstatus.com";
const OA = "https://status.openai.com";

/** The parsed pages of a widget showing Cloudflare, GitHub and OpenAI. */
function sample(run) {
  const parse = run("parseSummary");
  return {
    [CF]: parse(fixture("cloudflare"), CF, NOW),
    [GH]: parse(fixture("github"), GH, NOW),
    [OA]: parse(fixture("openai"), OA, NOW),
  };
}

test("status: the pages a widget shows: the chosen built-ins in order, then its own, each once", () => {
  const { run } = load(FILES);
  const pages = run("pagesOf");
  const keys = (cfg) => pages(cfg).map((p) => p.key);
  // The default before the user picks.
  assert.deepEqual(keys({}), ["https://status.claude.com", GH, CF, "https://status.npmjs.org"]);
  assert.deepEqual(keys({ services: ["openai", "nope", "github"] }), [OA, GH]);
  assert.deepEqual(keys({ services: [] }), []);
  // Its own: the origin of what was written, http too; a built-in again, nonsense and other schemes are dropped.
  assert.deepEqual(keys({
    services: ["github"],
    custom: ["https://status.example.com/api/v2/summary.json", "https://www.githubstatus.com/", "http://status.lan.example:8080/x", "not a url", "ftp://status.example.org", "https://status.example.com"],
  }), [GH, "https://status.example.com", "http://status.lan.example:8080"]);
  // Built-ins keep their own names; the user's take the page's.
  assert.equal(pages({ services: ["github"] })[0].name, "GitHub");
  assert.equal(pages({ services: [], custom: ["https://status.example.com"] })[0].name, null);
});

test("status: the other pages offered are the catalog's, each once, named and by topic; a page added by its address keeps the catalog's name", () => {
  const { run } = load(FILES);
  const m = JSON.parse(read("../../plugins/glyx.status/manifest.json"));
  const PAGES = run("PAGES");
  const SERVICES = run("SERVICES");
  const custom = m.config.custom;
  assert.equal(custom.suggest, "status");
  assert.deepEqual(custom.choices.map((c) => [c.value, c.label]), PAGES.map(([base, name]) => [base, name]));
  const builtIn = new Set(Object.values(SERVICES).map((s) => s.base));
  for (const c of custom.choices) {
    // An origin, as pagesOf keeps a page; none a built-in, which the Services list offers.
    assert.equal(new URL(c.value).origin, c.value);
    assert.ok(!builtIn.has(c.value), c.value);
    assert.ok(c.detail.en && c.detail.vi, c.value);
  }
  assert.equal(new Set(custom.choices.map((c) => c.value)).size, custom.choices.length);
  // The templates' own pages are the catalog's.
  const known = new Set([...builtIn, ...PAGES.map(([base]) => base)]);
  for (const p of m.presets) for (const u of p.config.custom || []) assert.ok(known.has(u), u);
  const pages = run("pagesOf")({ services: [], custom: ["https://www.zoomstatus.com/", "https://www.githubstatus.com", "https://status.example.com"] });
  assert.deepEqual(pages.map((p) => p.name), ["Zoom", "GitHub", null]);
});

test("status: a page's own name loses the \"status\" around it", () => {
  const { run } = load(FILES);
  const name = run("pageName");
  for (const [raw, want] of [
    ["Cloudflare Status", "Cloudflare"],
    ["LastPass | Status", "LastPass"],
    ["Service Status | Grammarly", "Grammarly"],
    ["Cohere Status Page", "Cohere"],
    ["Groq Status: Real-Time Visibility Into GroqCloud", "Groq"],
    ["GitHub", "GitHub"],
    ["Status", "Status"],
    ["Statusfy", "Statusfy"],
  ]) assert.equal(name(raw), want, raw);
});

test("status: a Statuspage summary: indicator, open incidents with their last update, maintenance of the week, broken components", () => {
  const { run } = load(FILES);
  const s = run("parseSummary")(fixture("cloudflare"), CF, NOW);
  assert.equal(s.name, "Cloudflare");
  assert.equal(s.url, CF);
  assert.equal(s.indicator, "major");
  assert.equal(s.description, "Partial System Outage");
  assert.equal(run("stateOf")(s), "down");
  // Both minor: the one updated last first.
  assert.deepEqual(s.incidents.map((i) => i.name), ["Spectrum Availability Issue in Phoenix", "Fedramp Customers have Delayed Purges"]);
  const [spectrum] = s.incidents;
  assert.equal(spectrum.impact, "minor");
  assert.equal(spectrum.status, "monitoring");
  assert.equal(spectrum.body, "We are continuing to monitor for any further issues.");
  assert.equal(spectrum.updated, Date.parse("2026-11-07T02:51:59.805Z"));
  assert.equal(spectrum.link, "https://www.cloudflarestatus.com/incidents/c60k3g4vsoc1");
  assert.deepEqual(spectrum.components, ["Spectrum"]);
  // Planned for later today, with its window.
  assert.deepEqual(s.maintenances.map((m) => [m.name, m.impact, m.status]), [["PDX (Portland) on 2026-11-09", "maintenance", "scheduled"], ["SYD (Sydney) on 2026-11-09", "maintenance", "scheduled"]]);
  assert.equal(s.maintenances[0].from, Date.parse("2026-11-09T09:30:00Z"));
  assert.equal(s.maintenances[0].until, Date.parse("2026-11-09T14:30:00Z"));
  // Not the group, not the operational one, not the one in maintenance; outages first.
  assert.equal(s.affectedCount, 4);
  assert.deepEqual(s.affected.slice(0, 2), ["Albuquerque, United States - (ABQ)", "Arica, Chile - (ARI)"]);
  // Once over, a maintenance is gone; a week ahead, not yet there.
  assert.equal(run("parseSummary")(fixture("cloudflare"), CF, Date.parse("2026-11-09T21:00:00Z")).maintenances.length, 0);
  assert.equal(run("parseSummary")(fixture("cloudflare"), CF, Date.parse("2026-11-01T00:00:00Z")).maintenances.length, 0);
});

test("status: an incident.io page: no shortlinks, no empty lists, an incident with no impact", () => {
  const { run } = load(FILES);
  const parse = run("parseSummary");
  const s = parse(fixture("openai"), OA, NOW);
  assert.equal(s.name, "OpenAI");
  // Its page address ends in a slash; the widget's has none.
  assert.equal(s.url, OA);
  assert.equal(s.indicator, "none");
  assert.equal(s.incidents.length, 1);
  assert.equal(s.incidents[0].impact, "none");
  assert.equal(s.incidents[0].link, "https://status.openai.com/incidents/01M6S2FV5TZWQ753NHRB7BF5K7");
  assert.match(s.incidents[0].body, /^We’ve applied a mitigation/);
  assert.deepEqual(s.maintenances, []);
  assert.equal(run("stateOf")(s), "ok");
  // A maintenance with no dates that stayed "scheduled" since July is not shown; while it is
  // news, it is.
  assert.deepEqual(parse(fixture("supabase"), "https://status.supabase.com", NOW).maintenances, []);
  assert.equal(parse(fixture("supabase"), "https://status.supabase.com", Date.parse("2026-07-01T18:00:00Z")).maintenances.length, 1);
  // One going on makes the page's state maintenance.
  const going = { ...fixture("supabase"), scheduled_maintenances: [{ ...fixture("supabase").scheduled_maintenances[0], status: "in_progress" }] };
  assert.equal(run("stateOf")(parse(going, "https://status.supabase.com", NOW)), "maint");
});

test("status: what is not a summary is refused, by its address; HTTP errors say so", async () => {
  const { run } = load(FILES);
  const parse = run("parseSummary");
  for (const bad of [null, {}, { page: {} }, "<html>", [], { status: {} }]) {
    assert.throws(() => parse(bad, "https://status.example.com", NOW), /status\.example\.com is not a Statuspage or incident\.io page/);
  }
  const loadPage = run("loadPage");
  const urls = [];
  const answer = (status, text) => async (url) => (urls.push(url), { status, text });
  await assert.rejects(loadPage("https://status.example.com", answer(404, "")), /not a Statuspage/);
  await assert.rejects(loadPage("https://status.example.com", answer(503, "")), /answered HTTP 503/);
  await assert.rejects(loadPage("https://status.example.com", answer(200, "<!doctype html><title>Status</title>")), /not a Statuspage/);
  assert.equal(urls[0], "https://status.example.com/api/v2/summary.json");
  const ok = await loadPage(GH, answer(200, JSON.stringify(fixture("github"))));
  assert.equal(ok.name, "GitHub");
  assert.equal(ok.indicator, "none");
  // An unknown indicator or impact reads as none rather than breaking the dot.
  const odd = parse({ page: { name: "X", url: "https://x.example" }, status: { indicator: "purple" }, incidents: [{ id: 1, name: "Y", status: "investigating", impact: "huge" }] }, "https://x.example", NOW);
  assert.equal(odd.indicator, "none");
  assert.equal(odd.incidents[0].impact, "none");
});

test("status: a huge page is cut to what the card can show; text is cleaned", () => {
  const { run } = load(FILES);
  const components = Array.from({ length: 500 }, (_, i) => ({ id: `c${i}`, name: `DC ${i}`, status: i % 2 ? "degraded_performance" : "major_outage", group: false }));
  const incidents = Array.from({ length: 50 }, (_, i) => ({
    id: `i${i}`, name: `Incident ${i}`, status: i === 3 ? "resolved" : "investigating", impact: i === 40 ? "critical" : "minor",
    created_at: new Date(NOW - i * 60000).toISOString(),
    incident_updates: [{ status: "investigating", body: `<p>Line one</p>\n\n<b>bold</b> ${"x".repeat(400)}`, created_at: new Date(NOW - i * 60000).toISOString() }],
  }));
  const s = run("parseSummary")({ page: { name: "Big Status", url: "https://big.example" }, status: { indicator: "critical", description: "Major System Outage" }, components, incidents }, "https://big.example", NOW);
  assert.equal(s.name, "Big");
  assert.equal(s.incidents.length, 8);
  // The critical one first, then the latest; the resolved one never.
  assert.equal(s.incidents[0].name, "Incident 40");
  assert.equal(s.incidents[1].name, "Incident 0");
  assert.ok(!s.incidents.some((i) => i.name === "Incident 3"));
  assert.ok(s.incidents[0].body.startsWith("Line one bold xxx"));
  assert.ok(s.incidents[0].body.endsWith("…"));
  assert.ok(s.incidents[0].body.length <= 280);
  assert.equal(s.affected.length, 6);
  assert.equal(s.affectedCount, 500);
  assert.ok(s.affected.every((n) => Number(n.split(" ")[1]) % 2 === 0), "outages before slow ones");
  assert.equal(run("clean")("  a \n\n b <i>c</i>  "), "a b c");
});

test("status: the summary line and the glance: fine of all, the worst first, the level by the worst", () => {
  const { run, def } = load(FILES);
  const data = sample(run);
  const cfg = { services: ["github", "cloudflare", "openai"] };
  // Worst first, the chosen order among equals.
  assert.deepEqual(run("ordered")(run("pagesOf")(cfg), data).map((p) => p.key), [CF, GH, OA]);
  const g = def.glance({ data, config: cfg });
  assert.equal(g.text, "2/3");
  assert.equal(g.level, "error");
  assert.equal(g.emoji, "🔴");
  assert.equal(g.sub, "Cloudflare: Partial outage");
  // All fine.
  const fine = def.glance({ data, config: { services: ["github", "openai"] } });
  assert.deepEqual([fine.text, fine.level, fine.emoji, fine.sub], ["2/2", "ok", "🟢", "all operational"]);
  // Minor issues only.
  const minor = { ...data, [GH]: { ...data[GH], indicator: "minor" } };
  const m = def.glance({ data: minor, config: { services: ["github", "openai"] } });
  assert.deepEqual([m.text, m.level, m.emoji], ["1/2", "warn", "🟡"]);
  // A page not loaded yet counts as neither; nothing chosen, no data: no glance.
  const half = def.glance({ data: { [GH]: data[GH] }, config: { services: ["github", "claude"] } });
  assert.deepEqual([half.text, half.sub], ["1/2", "1 operational, the others not known"]);
  assert.equal(run("summaryOf")(run("pagesOf")({ services: ["github"] }), {}).what, "Status not known yet");
  assert.equal(def.glance({ data, config: { services: [] } }), null);
  assert.equal(def.glance({ data: null, config: cfg }), null);
  // Three wrong: two named, then how many more.
  const bad = { ...data, [GH]: { ...data[GH], indicator: "major" }, [OA]: { ...data[OA], indicator: "critical" } };
  assert.equal(run("summaryOf")(run("pagesOf")(cfg), bad).what, "GitHub: Partial outage, Cloudflare: Partial outage and 1 more");
  // In Vietnamese.
  const vi = load(FILES, { locale: "vi" });
  assert.equal(vi.def.glance({ data: sample(vi.run), config: cfg }).sub, "Cloudflare: Gián đoạn một phần");
});

test("status: the alert goes by incidents of the chosen impact, not by the page's indicator", () => {
  const { run, calls } = load(FILES);
  const data = sample(run);
  const presence = run("presence");
  // Cloudflare's indicator is "major", but its incidents are minor.
  presence({ services: ["cloudflare", "github"] }, data);
  assert.deepEqual(calls.presence.pop()[0], "normal");
  presence({ services: ["cloudflare", "github"], alertOn: "minor" }, data);
  const [p, o] = calls.presence.pop();
  assert.equal(p, "alert");
  assert.equal(o.level, "warn");
  assert.equal(o.reason, "Cloudflare: Spectrum Availability Issue in Phoenix");
  // A major incident alerts by default, in red.
  const major = { ...data, [GH]: { ...data[GH], incidents: [{ ...data[CF].incidents[0], id: "g1", name: "Git operations failing", impact: "major" }] } };
  presence({ services: ["cloudflare", "github"] }, major);
  assert.deepEqual([calls.presence.at(-1)[0], calls.presence.at(-1)[1].level, calls.presence.at(-1)[1].reason], ["alert", "error", "GitHub: Git operations failing"]);
  // An incident with no impact never alerts.
  presence({ services: ["openai"], alertOn: "minor" }, data);
  assert.equal(calls.presence.pop()[0], "normal");
});

test("status: a new incident is told once; a page seen for the first time is not news", async () => {
  const { run, calls } = load(FILES);
  const data = sample(run);
  const cfg = { services: ["github", "cloudflare"], alertOn: "minor" };
  // A state handle that applies `update` as the host would, counting writes.
  const told = { value: {}, writes: 0, update(fn) {
    const next = fn(JSON.parse(JSON.stringify(this.value)));
    this.value = next;
    this.writes++;
    return Promise.resolve();
  } };
  const tell = run("tell");
  // First sight: the pages and what they have open are marked, nothing is sent.
  await tell(told, data, cfg);
  assert.equal(calls.notify.length, 0);
  assert.equal(told.writes, 1);
  assert.ok(told.value[CF] && told.value[GH]);
  assert.ok(told.value[`${CF} c60k3g4vsoc1`]);
  // Nothing new: no write at all.
  await tell(told, data, cfg);
  assert.equal(told.writes, 1);
  // A new major incident on GitHub: one notification, with its impact, status and last update.
  const inc = { ...data[CF].incidents[0], id: "g1", name: "Git operations failing", impact: "major", status: "investigating", body: "We are investigating." };
  const next = { ...data, [GH]: { ...data[GH], incidents: [inc] } };
  await tell(told, next, cfg);
  assert.deepEqual(calls.notify, [["GitHub: Git operations failing", "Major · Investigating: We are investigating."]]);
  // Told: never again, whichever widget asks.
  await tell(told, next, cfg);
  assert.equal(calls.notify.length, 1);
  // Several at once: one notification naming them, in the order the widget lists its pages.
  const two = { ...next, [CF]: { ...next[CF], incidents: [...next[CF].incidents, { ...inc, id: "c9", name: "DNS errors" }] }, [GH]: { ...next[GH], incidents: [inc, { ...inc, id: "g2", name: "Actions delayed" }] } };
  await tell(told, two, cfg);
  assert.deepEqual(calls.notify.at(-1), ["2 new incidents", "GitHub: Actions delayed\nCloudflare: DNS errors"]);
  // Minor ones stay quiet with the default threshold, and are not marked: one that becomes major is told then.
  const quiet = { ...two, [GH]: { ...two[GH], incidents: [...two[GH].incidents, { ...inc, id: "g3", name: "Slow pages", impact: "minor" }] } };
  await tell(told, quiet, { services: ["github"] });
  assert.equal(calls.notify.length, 2);
  assert.ok(!told.value[`${GH} g3`]);
  const worse = { ...quiet, [GH]: { ...quiet[GH], incidents: quiet[GH].incidents.map((i) => (i.id === "g3" ? { ...i, impact: "major" } : i)) } };
  await tell(told, worse, { services: ["github"] });
  assert.deepEqual(calls.notify.at(-1)[0], "GitHub: Slow pages");
  // A page's mark older than a week is written again, before the host's 30 days take it.
  told.value[GH] = { t: Date.now() - 8 * 86_400_000 };
  await tell(told, worse, { services: ["github"] });
  assert.ok(Date.now() - told.value[GH].t < 60_000);
});

/** A state handle that applies `update` as the host would, counting writes. */
const toldHandle = () => ({ value: {}, writes: 0, update(fn) {
  this.value = fn(JSON.parse(JSON.stringify(this.value)));
  this.writes++;
  return Promise.resolve();
} });

test("status: an incident open when a page is first seen is told once it rises past the threshold, like one that opened later", async () => {
  const { run, calls } = load(FILES);
  const data = sample(run);
  const cfg = { services: ["cloudflare"] };
  const told = toldHandle();
  const tell = run("tell");
  // A major incident and a minor one open at first sight: the major one is marked (not news),
  // the minor one is not marked at all.
  const major = { ...data[CF].incidents[0], id: "big", name: "Dashboard down", impact: "major" };
  const first = { ...data, [CF]: { ...data[CF], incidents: [...data[CF].incidents, major] } };
  await tell(told, first, cfg);
  assert.equal(calls.notify.length, 0);
  assert.ok(told.value[CF] && told.value[`${CF} big`]);
  assert.ok(!told.value[`${CF} c60k3g4vsoc1`]);
  // The minor one becomes critical: told, as one first seen minor after the widget came.
  const worse = { ...first, [CF]: { ...first[CF], incidents: first[CF].incidents.map((i) => (i.id === "c60k3g4vsoc1" ? { ...i, impact: "critical" } : i)) } };
  await tell(told, worse, cfg);
  assert.deepEqual(calls.notify, [["Cloudflare: Spectrum Availability Issue in Phoenix", "Critical · Monitoring: We are continuing to monitor for any further issues."]]);
  // The major one, marked at first sight, never is.
  await tell(told, worse, cfg);
  assert.equal(calls.notify.length, 1);
});

test("status: the mark of an incident still open is written again weekly, so the host's 30 days never drop it", async () => {
  const { run, calls } = load(FILES);
  const data = sample(run);
  const cfg = { services: ["cloudflare"], alertOn: "minor" };
  const told = toldHandle();
  const tell = run("tell");
  await tell(told, data, cfg);
  const key = `${CF} c60k3g4vsoc1`;
  // Fresh marks: nothing to write.
  await tell(told, data, cfg);
  assert.equal(told.writes, 1);
  // Eight days on, the incident still open: its mark (and the page's) is renewed, nothing told.
  const old = Date.now() - 8 * 86_400_000;
  told.value[key] = { t: old };
  told.value[CF] = { t: old };
  await tell(told, data, cfg);
  assert.equal(told.writes, 2);
  assert.ok(Date.now() - told.value[key].t < 60_000);
  assert.ok(Date.now() - told.value[CF].t < 60_000);
  assert.equal(calls.notify.length, 0);
  // Six days old: left as it is.
  told.value[key] = { t: Date.now() - 6 * 86_400_000 };
  await tell(told, data, cfg);
  assert.equal(told.writes, 2);
  // An incident no longer open keeps its old mark until the host drops it.
  const closed = { ...data, [CF]: { ...data[CF], incidents: data[CF].incidents.filter((i) => i.id !== "c60k3g4vsoc1") } };
  told.value[key] = { t: old };
  await tell(told, closed, cfg);
  assert.equal(told.value[key].t, old);
});

test("status: the card draws from data, failures and nothing chosen without throwing", () => {
  const { run, def } = load(FILES);
  const data = sample(run);
  const status = { parts: { [GH]: { error: { code: "NET_ERROR", message: "offline" }, at: NOW } }, at: NOW };
  const args = (config, d) => ({ data: d, status, config, now: new Date(NOW), changed: ["data"], first: true });
  def.render(args({ services: ["github", "cloudflare", "openai", "claude"] }, data));
  def.render(args({ services: ["github"], maintenance: false }, {}));
  def.render(args({ services: [] }, null));
  def.render({ ...args({ services: ["github"] }, data), changed: ["now"] });
  assert.equal(run("ago")(NOW - 90 * 60000, NOW), "1 h ago");
  assert.equal(run("ago")(NOW - 3 * 86_400_000, NOW), "3 d ago");
  assert.equal(run("ago")(NOW - 20_000, NOW), "just now");
});
