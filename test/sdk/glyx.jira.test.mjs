// node --test test/sdk/glyx.jira.test.mjs
// The Jira widget's page in a bare VM: the enhanced JQL search it asks for (with the email and the
// token's stand-in as host.fetch's Basic auth), how it reads and groups the answer, and what it
// draws and puts on the glance. Jira needs an account, so the answers are fixtures built from the
// shapes in Atlassian's REST v3 docs (search/jql: issues, nextPageToken, isLast; status with
// statusCategory; priority; the { errorMessages, errors } error body); not checked live.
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

const FILES = ["../../plugins/glyx.jira/main.js"];
const CFG = { site: "https://acme.atlassian.net/jira/your-work", email: "cleon+jira@example.com", token: "__glyx_secret_token__" };
const DEFAULT_JQL = "assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC, updated DESC";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const CATS = {
  todo: { self: "https://acme.atlassian.net/rest/api/3/statuscategory/2", id: 2, key: "new", colorName: "blue-gray", name: "To Do" },
  doing: { self: "https://acme.atlassian.net/rest/api/3/statuscategory/4", id: 4, key: "indeterminate", colorName: "yellow", name: "In Progress" },
  done: { self: "https://acme.atlassian.net/rest/api/3/statuscategory/3", id: 3, key: "done", colorName: "green", name: "Done" },
};
const PRI = {
  highest: { self: "https://acme.atlassian.net/rest/api/3/priority/1", iconUrl: "https://acme.atlassian.net/images/icons/priorities/highest.svg", name: "Highest", id: "1" },
  medium: { self: "https://acme.atlassian.net/rest/api/3/priority/3", iconUrl: "https://acme.atlassian.net/images/icons/priorities/medium.svg", name: "Medium", id: "3" },
  low: { self: "https://acme.atlassian.net/rest/api/3/priority/4", iconUrl: "https://acme.atlassian.net/images/icons/priorities/low.svg", name: "Low", id: "4" },
};
/** An issue as search/jql returns it with fields=summary,status,priority,duedate,updated. */
const issue = (n, cat, status, extra = {}) => ({
  expand: "", id: String(10000 + n), self: `https://acme.atlassian.net/rest/api/3/issue/${10000 + n}`, key: `GLX-${n}`,
  fields: { summary: `Issue ${n}`, status: { self: "https://acme.atlassian.net/rest/api/3/status/1", description: "", name: status, id: "1", statusCategory: CATS[cat] }, priority: PRI.medium, duedate: null, updated: "2026-11-08T15:04:05.123+0700", ...extra },
});
const ISSUES = [
  issue(1, "doing", "In Progress", { priority: PRI.highest, duedate: "2020-05-01" }),
  issue(2, "todo", "To Do", { duedate: today }),
  issue(3, "doing", "In Review", { priority: PRI.low }),
  issue(4, "todo", "Selected for Development", { priority: null }),
];
const answer = (issues, isLast = true) => ({ issues, ...(isLast ? {} : { nextPageToken: "CAEaAggD" }), isLast });

function fake(status, body) {
  const calls = [];
  const fetch = async (url, init) => (calls.push({ url, init }), { status, text: typeof body === "string" ? body : JSON.stringify(body), headers: {} });
  return { fetch, calls };
}

test("Jira: GET /rest/api/3/search/jql on the site's origin, the email and the token's stand-in as Basic auth for the host", async () => {
  const { def } = load(FILES);
  const { fetch, calls } = fake(200, answer(ISSUES));
  await def.source.load({ config: { ...CFG, email: "  cleon+jira@example.com " }, fetch });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.ok(url.startsWith("https://acme.atlassian.net/rest/api/3/search/jql?"), url);
  const u = new URL(url);
  // No credentials in the address and no Authorization header: the host encodes them.
  assert.equal(u.username, "");
  assert.equal(u.password, "");
  assert.deepEqual(init.auth, { basic: ["cleon+jira@example.com", "__glyx_secret_token__"] });
  assert.equal(Object.keys(init.headers).some((k) => k.toLowerCase() === "authorization"), false);
  assert.equal(u.searchParams.get("jql"), DEFAULT_JQL);
  assert.equal(u.searchParams.get("fields"), "summary,status,priority,duedate,updated");
  assert.equal(u.searchParams.get("maxResults"), "100");
  assert.equal(u.searchParams.get("nextPageToken"), null);
  assert.equal(init.method, undefined);
  assert.equal(init.cacheTtl, "0");
  assert.equal(init.headers.accept, "application/json");
  // A JQL of your own.
  const own = fake(200, answer([]));
  await def.source.load({ config: { ...CFG, jql: "  project = GLX AND statusCategory != Done  " }, fetch: own.fetch });
  assert.equal(new URL(own.calls[0].url).searchParams.get("jql"), "project = GLX AND statusCategory != Done");
});

test("Jira: grouped by status category, in progress first, in the search's order; or one group", async () => {
  const { def, run } = load(FILES);
  const data = await def.source.load({ config: CFG, fetch: fake(200, answer([...ISSUES, issue(5, "done", "Done", { duedate: "2020-01-01" })])).fetch });
  assert.deepEqual(data.sections.map((s) => [s.key, s.count, s.items.map((i) => i.key).join(",")]), [
    ["indeterminate", 2, "GLX-1,GLX-3"],
    ["new", 2, "GLX-2,GLX-4"],
    ["done", 1, "GLX-5"],
  ]);
  const one = data.sections[0].items[0];
  assert.deepEqual(
    { url: one.url, status: one.status, cat: one.cat, color: one.color, priority: one.priority, level: one.level, due: one.due, at: one.at },
    { url: "https://acme.atlassian.net/browse/GLX-1", status: "In Progress", cat: "indeterminate", color: "yellow", priority: "Highest", level: "highest", due: "2020-05-01", at: Date.parse("2026-11-08T15:04:05.123+07:00") },
  );
  assert.equal(data.sections[1].items[1].level, "");
  // A done issue is not counted late.
  assert.equal(data.overdue, 1);
  assert.equal(data.dueToday, 1);
  assert.equal(data.started, 2);
  assert.equal(data.todo, 2);
  assert.equal(data.host, "acme.atlassian.net");
  assert.equal(data.custom, false);

  const flat = await def.source.load({ config: { ...CFG, group: "none", limit: 3 }, fetch: fake(200, answer(ISSUES)).fetch });
  assert.deepEqual(flat.sections.map((s) => [s.key, s.count, s.items.length]), [["all", 4, 3]]);
  assert.deepEqual(flat.sections[0].items.map((i) => i.key), ["GLX-1", "GLX-2", "GLX-3"]);

  // Priorities by name for the common schemes, by id for the default one.
  const level = run("levelOf");
  assert.equal(level({ name: "Blocker", id: "10000" }), "highest");
  assert.equal(level({ name: "Minor", id: "10003" }), "low");
  assert.equal(level({ name: "Rất cao", id: "2" }), "high");
  assert.equal(level({ name: "Whenever", id: "10009" }), "");
  assert.equal(level(null), "");
});

test("Jira: a full page shows as 100+, whatever isLast says", async () => {
  const { def } = load(FILES);
  const many = Array.from({ length: 100 }, (_, i) => issue(i + 1, "todo", "To Do"));
  const data = await def.source.load({ config: CFG, fetch: fake(200, answer(many, false)).fetch });
  assert.equal(data.more, true);
  assert.equal(data.sections[0].items.length, 10);
  assert.equal(def.glance({ data }).text, "100+");
  const few = await def.source.load({ config: CFG, fetch: fake(200, answer(ISSUES.slice(0, 2), false)).fetch });
  assert.equal(few.more, false);
});

test("Jira: errors say what to fix", async () => {
  const { def } = load(FILES);
  const load1 = (status, body, cfg = CFG) => def.source.load({ config: cfg, fetch: fake(status, body).fetch });
  await assert.rejects(load1(401, ""), /refused the email and API token/);
  await assert.rejects(load1(403, ""), /sign in to the site once/);
  await assert.rejects(load1(429, ""), (e) => e.code === "RATE_LIMITED");
  await assert.rejects(load1(400, { errorMessages: ["Field 'assigne' does not exist or you do not have permission to view it."], errors: {} }), /could not run the search: Field 'assigne'/);
  await assert.rejects(load1(400, { errorMessages: [], errors: { jql: "Unbounded JQL queries are not allowed here." } }), /Unbounded JQL/);
  await assert.rejects(load1(404, "<html>Site unavailable</html>"), /No Jira at https:\/\/acme\.atlassian\.net/);
  await assert.rejects(load1(200, "<!doctype html><title>Log in</title>"), /No Jira at/);
  await assert.rejects(load1(500, { errorMessages: ["Internal server error"] }), /Jira: Internal server error/);
  await assert.rejects(load1(200, {}, { ...CFG, site: "http://acme.atlassian.net" }), /not an https:\/\/ address/);
  await assert.rejects(load1(200, {}, { ...CFG, site: "acme" }), /not an https:\/\/ address/);
});

test("Jira: malformed issues are dropped or made safe", async () => {
  const { def, run } = load(FILES);
  const odd = [null, { id: "1" }, { key: "GLX-9" }, { key: "GLX-10", fields: { status: { name: "Weird", statusCategory: { key: "undefined", colorName: "red;x" } }, duedate: "next week", updated: "garbage" } }];
  const data = await def.source.load({ config: CFG, fetch: fake(200, answer(odd)).fetch });
  assert.equal(data.total, 2);
  const ten = data.sections[0].items.find((i) => i.key === "GLX-10");
  // An unknown category counts as to do, in its colour; a colour name that is not one is replaced.
  assert.deepEqual({ cat: ten.cat, color: ten.color, due: ten.due, at: ten.at }, { cat: "new", color: "blue-gray", due: "", at: 0 });
  // With no date its row says no age, not 56 years.
  assert.equal(run("ago")(ten.at), "");
  assert.equal(run("timeOf")("2026-11-08T08:00:00.000Z"), Date.parse("2026-11-08T08:00:00.000Z"));
});

test("Jira: draws sections, rows with key, status, due date and priority arrow; the footer and the empty notice", async () => {
  const { def, els } = load(FILES);
  const data = await def.source.load({ config: CFG, fetch: fake(200, answer(ISSUES)).fetch });
  def.render({ data, config: CFG, changed: ["data"] });
  const rows = els.rows.children;
  assert.deepEqual(rows.filter((r) => r.className === "sep").map((r) => r.textContent), ["In progress2", "To do2"]);
  const r1 = rows.find((r) => r.dataset.copy === "GLX-1");
  assert.equal(r1.dataset.url, "https://acme.atlassian.net/browse/GLX-1");
  const a = r1.children[0];
  assert.equal(a.className, "row cat-yellow");
  const [, title, pri, meta] = a.children;
  assert.equal(title.textContent, "Issue 1");
  assert.deepEqual([pri.className, pri.textContent, pri.title], ["pri hi", "⇈", "Highest"]);
  assert.match(meta.textContent, /^GLX-1In ProgressOverdue May 1, 2020/);
  assert.match(rows.find((r) => r.dataset.copy === "GLX-2").textContent, /GLX-2To DoDue today/);
  assert.equal(rows.find((r) => r.dataset.copy === "GLX-4").children[0].children[2].textContent, "");
  assert.equal(els.who.textContent, "acme.atlassian.net · 4 issues");
  assert.equal(els.clear.hidden, true);

  const g = def.glance({ data });
  assert.deepEqual({ text: g.text, level: g.level, sub: g.sub }, { text: "4", level: "error", sub: "2 in progress · 2 to do\n1 overdue · 1 due today" });

  // Nothing found: the default search says nothing is assigned, your own says nothing matches.
  const empty = await def.source.load({ config: CFG, fetch: fake(200, answer([])).fetch });
  def.render({ data: empty, config: CFG, changed: ["data"] });
  assert.equal(els.clear.hidden, false);
  assert.equal(els.clearText.textContent, "Nothing assigned to you");
  assert.equal(def.glance({ data: empty }).level, "ok");
  const none = await def.source.load({ config: { ...CFG, jql: "project = X" }, fetch: fake(200, answer([])).fetch });
  def.render({ data: none, config: CFG, changed: ["data"] });
  assert.equal(els.clearText.textContent, "No issues match the search");
});

test("Jira: the source key follows the site, email, search, grouping and limit", () => {
  const { def } = load(FILES);
  const key = (c) => JSON.stringify(def.source.key(c));
  assert.equal(key(CFG), key({ ...CFG, jql: DEFAULT_JQL, group: "status", limit: 10 }));
  assert.equal(key(CFG), key({ ...CFG, email: " CLEON+jira@example.com " }));
  assert.notEqual(key(CFG), key({ ...CFG, jql: "project = X" }));
  assert.notEqual(key(CFG), key({ ...CFG, site: "https://other.atlassian.net" }));
});
