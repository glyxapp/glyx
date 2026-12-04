// node --test test/sdk/glyx.linear.test.mjs
// The Linear widget's page in a bare VM: the GraphQL request it sends, how it groups and sorts
// the answer, and what it draws and puts on the glance. Linear needs an API key, so the answers
// are fixtures built from Linear's GraphQL schema (Issue, WorkflowState, Cycle, Project, and the
// errors' extensions.code) and its docs (linear.app/developers); not checked against the live API.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** A small element: enough of the DOM for the page to build rows that a test can read back. */
function node(tag = "div") {
  const n = {
    tag, className: "", children: [], dataset: {}, title: "", href: "", hidden: false, _text: "",
    style: { props: {}, setProperty(k, v) { this.props[k] = v; }, removeProperty() {} },
    append(...c) { n.children.push(...c); },
    replaceChildren(...c) { n.children = c; },
    get textContent() { return n._text + n.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
    set textContent(v) { n._text = String(v); n.children = []; },
  };
  return n;
}

function load(files) {
  let def;
  const els = {};
  const win = {
    URL, Intl, console, Promise,
    document: { getElementById: (id) => (els[id] ??= node()), querySelectorAll: () => [], createElement: node },
    host: { widget: (d) => ((def = d), {}), t: (s) => (typeof s === "string" ? s : s.en), locale: "en-US", timeZone: "UTC" },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  return { def, els, run: (code) => vm.runInContext(code, win) };
}

const FILES = ["../../plugins/glyx.linear/main.js"];
const KEY = "__glyx_secret_key__";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const STATES = {
  started: { name: "In Progress", type: "started", color: "#f2c94c" },
  review: { name: "In Review", type: "started", color: "#0f783c" },
  unstarted: { name: "Todo", type: "unstarted", color: "#e2e2e2" },
  backlog: { name: "Backlog", type: "backlog", color: "#bec2c8" },
  triage: { name: "Triage", type: "triage", color: "#fc7840" },
};
/** An issue node as the widget's query asks for it. */
const issue = (n, state, extra = {}) => ({
  identifier: `ENG-${n}`, title: `Issue ${n}`, url: `https://linear.app/acme/issue/ENG-${n}/issue-${n}`,
  priority: 3, dueDate: null, updatedAt: `2026-11-0${(n % 9) + 1}T10:00:00.000Z`,
  state: STATES[state], cycle: null, project: null, ...extra,
});
const answer = (nodes, hasNextPage = false) => ({ data: { viewer: { name: "Cleon Le", displayName: "cleon", assignedIssues: { nodes, pageInfo: { hasNextPage } } } } });
const NODES = [
  issue(1, "unstarted", { priority: 0 }),
  issue(2, "started", { priority: 2, cycle: { number: 12, name: null }, project: { name: "Glyx 1.0" } }),
  issue(3, "review", { priority: 1, dueDate: "2020-03-01" }),
  issue(4, "started", { priority: 2, dueDate: "2099-01-01" }),
  issue(5, "backlog", { priority: 4 }),
  issue(6, "triage", { priority: 0, cycle: { number: 3, name: "Sprint Sun" } }),
  issue(7, "unstarted", { priority: 3, dueDate: today }),
];

function fake(status, body) {
  const calls = [];
  const fetch = async (url, init) => (calls.push({ url, init }), { status, text: typeof body === "string" ? body : JSON.stringify(body), headers: {} });
  return { fetch, calls };
}

test("Linear: one POST with the key as it is, the kinds of state and the team in the filter", async () => {
  const { def } = load(FILES);
  const { fetch, calls } = fake(200, answer(NODES));
  await def.source.load({ config: { key: KEY, team: " eng ", states: ["started", "unstarted"] }, fetch });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://api.linear.app/graphql");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, KEY);
  assert.equal(init.cacheTtl, "0");
  const body = JSON.parse(init.body);
  assert.match(body.query, /assignedIssues\(first: \$first, filter: \$filter, orderBy: updatedAt\)/);
  assert.deepEqual(body.variables, { first: 100, filter: { state: { type: { in: ["started", "unstarted"] } }, team: { key: { eqIgnoreCase: "eng" } } } });
  // No team: no team filter; no states set: all four.
  const again = fake(200, answer([]));
  await def.source.load({ config: { key: KEY }, fetch: again.fetch });
  assert.deepEqual(JSON.parse(again.calls[0].init.body).variables.filter, { state: { type: { in: ["started", "unstarted", "triage", "backlog"] } } });
});

test("Linear: grouped by kind of state in working order, most urgent first, then due date", async () => {
  const { def } = load(FILES);
  const data = await def.source.load({ config: { key: KEY }, fetch: fake(200, answer(NODES)).fetch });
  const ids = (s) => data.groups[s].items.map((i) => i.id);
  assert.deepEqual(Object.keys(data.groups), ["started", "unstarted", "triage", "backlog"]);
  // Urgent (1) first; two highs, the nearer due date first.
  assert.deepEqual(ids("started"), ["ENG-3", "ENG-4", "ENG-2"]);
  // Medium before none.
  assert.deepEqual(ids("unstarted"), ["ENG-7", "ENG-1"]);
  assert.equal(data.groups.started.count, 3);
  assert.equal(data.total, 7);
  assert.equal(data.more, false);
  assert.equal(data.overdue, 1);
  assert.equal(data.urgent, 1);
  assert.equal(data.name, "cleon");
  const two = data.groups.started.items[2];
  assert.deepEqual({ project: two.project, cycle: two.cycle, cycleNo: two.cycleNo, color: two.color, state: two.state }, { project: "Glyx 1.0", cycle: "", cycleNo: 12, color: "#f2c94c", state: "In Progress" });
  assert.equal(data.groups.triage.items[0].cycle, "Sprint Sun");

  const g = def.glance({ data });
  assert.equal(g.text, "7");
  assert.equal(g.level, "error");
  assert.equal(g.sub, "3 in progress · 2 to do\n1 overdue · 1 urgent");
});

test("Linear: the limit keeps the first of each group, the totals stay; a next page shows as +", async () => {
  const { def } = load(FILES);
  const many = Array.from({ length: 100 }, (_, i) => issue(i + 1, "unstarted", { priority: (i % 5) }));
  const data = await def.source.load({ config: { key: KEY, limit: 2 }, fetch: fake(200, answer(many, true)).fetch });
  assert.equal(data.groups.unstarted.items.length, 2);
  assert.equal(data.groups.unstarted.count, 100);
  assert.deepEqual(data.groups.unstarted.items.map((i) => i.priority), [1, 1]);
  assert.equal(data.more, true);
  assert.equal(def.glance({ data }).text, "100+");
  assert.equal(def.glance({ data }).level, "warn");
});

test("Linear: a bad key, the rate limit and other errors", async () => {
  const { def } = load(FILES);
  const authError = { errors: [{ message: "Authentication required, not authenticated", extensions: { type: "authentication error", code: "AUTHENTICATION_ERROR", userPresentableMessage: "You need to authenticate to access this operation." } }] };
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(400, authError).fetch }), /refused the API key/);
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(401, "").fetch }), /refused the API key/);
  const limited = { errors: [{ message: "Rate limit exceeded", extensions: { code: "RATELIMITED" } }] };
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(400, limited).fetch }), (e) => e.code === "RATE_LIMITED");
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(429, "").fetch }), (e) => e.code === "RATE_LIMITED");
  const invalid = { errors: [{ message: "Variable \"$filter\" got invalid value", extensions: { code: "GRAPHQL_VALIDATION_FAILED" } }] };
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(400, invalid).fetch }), /Linear: Variable/);
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(502, "<html>Bad gateway</html>").fetch }), /Linear: HTTP 502/);
  await assert.rejects(def.source.load({ config: { key: KEY }, fetch: fake(200, { data: {} }).fetch }), /Linear: no data/);
});

test("Linear: malformed nodes are dropped or made safe", () => {
  const { run } = load(FILES);
  const it = run("itemOf")({ identifier: "X-1", url: "https://linear.app/x", priority: "high", dueDate: "tomorrow", state: { color: "red;x:y" } });
  assert.deepEqual({ priority: it.priority, due: it.due, color: it.color, type: it.type, at: it.at }, { priority: 0, due: "", color: "", type: "", at: 0 });
  // With no date its row says no age, not 56 years.
  assert.equal(run("ago")(it.at), "");
  const groups = run("groupsOf")([it, run("itemOf")(issue(1, "started"))], ["started"], 10);
  // One with no state type belongs to no group.
  assert.equal(groups.started.count, 1);
});

test("Linear: draws groups with totals, rows with the state ring, priority and where it belongs", async () => {
  const { def, els } = load(FILES);
  const data = await def.source.load({ config: { key: KEY }, fetch: fake(200, answer(NODES)).fetch });
  def.render({ data, config: {}, changed: ["data"] });
  const rows = els.rows.children;
  assert.deepEqual(rows.filter((r) => r.className === "sep").map((r) => r.textContent), ["In progress3", "To do2", "Triage1", "Backlog1"]);
  const r2 = rows.find((r) => r.dataset.copy === "ENG-2");
  const a = r2.children[0];
  const [ring, title, pri, meta] = a.children;
  assert.equal(ring.className, "st started");
  assert.equal(ring.style.props["--c"], "#f2c94c");
  assert.equal(title.textContent, "Issue 2");
  assert.equal(pri.className, "pri p2");
  assert.equal(pri.title, "High");
  // The state's own name only when it says more than the group's title.
  assert.match(meta.textContent, /^ENG-2Glyx 1\.0 · Cycle 12/);
  assert.match(rows.find((r) => r.dataset.copy === "ENG-3").textContent, /ENG-3In ReviewOverdue Mar 1, 2020/);
  assert.match(rows.find((r) => r.dataset.copy === "ENG-7").textContent, /Due today/);
  assert.equal(rows.find((r) => r.dataset.copy === "ENG-3").children[0].children[2].className, "pri p1");
  assert.equal(els.who.textContent, "cleon · 7 open");

  // Only some kinds of state shown: the others are not drawn.
  def.render({ data, config: { states: ["backlog"] }, changed: ["config"] });
  assert.deepEqual(els.rows.children.filter((r) => r.className === "sep").map((r) => r.textContent), ["Backlog1"]);

  // Nothing assigned.
  const empty = await def.source.load({ config: { key: KEY }, fetch: fake(200, answer([])).fetch });
  def.render({ data: empty, config: {}, changed: ["data"] });
  assert.equal(els.clear.hidden, false);
  assert.equal(els.clearText.textContent, "Nothing assigned to you");
  const g = def.glance({ data: empty });
  assert.deepEqual({ text: g.text, level: g.level, sub: g.sub }, { text: "0", level: "ok", sub: "0 in progress · 0 to do" });
});

test("Linear: the source key follows the states, the team and the limit", () => {
  const { def } = load(FILES);
  const key = (c) => JSON.stringify(def.source.key(c));
  assert.equal(key({}), key({ states: ["started", "unstarted", "triage", "backlog"], limit: 10 }));
  assert.equal(key({ team: "eng" }), key({ team: " ENG " }));
  assert.notEqual(key({}), key({ team: "ENG" }));
});
