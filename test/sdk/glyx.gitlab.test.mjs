// node --test test/sdk/glyx.gitlab.test.mjs
// The GitLab widget's page in a bare VM: what it asks the REST API (v4), how it reads the
// answers, and what it draws and puts on the glance. GitLab needs a token, so the answers are
// fixtures built from the shapes in GitLab's API docs (docs.gitlab.com/api/merge_requests,
// /api/issues, /api/merge_request_approvals, /api/users), trimmed to a few fields more than the
// widget reads; they were not checked against a live instance.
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
    replaceWith() {},
    get textContent() { return n._text + n.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
    set textContent(v) { n._text = String(v); n.children = []; },
  };
  return n;
}
const all = (n, pred, out = []) => {
  if (typeof n === "string") return out;
  if (pred(n)) out.push(n);
  for (const c of n.children) all(c, pred, out);
  return out;
};

/** The plugin's page, loaded: its widget definition and a way to reach its functions. */
function load(files) {
  let def;
  const els = {};
  const win = {
    URL, Intl, console, Promise,
    document: {
      getElementById: (id) => (els[id] ??= node()), querySelectorAll: () => [], createElement: node,
    },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s.en), locale: "en-US", timeZone: "UTC",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  return { def, els, run: (code) => vm.runInContext(code, win) };
}

const FILES = ["../../plugins/glyx.gitlab/main.js"];
const TOKEN = "__glyx_secret_token__";

// GET /user
const USER = { id: 42, username: "cleon", name: "Cleon", state: "active", avatar_url: "https://secure.gravatar.com/avatar/abc?s=80&d=identicon", web_url: "https://gitlab.com/cleon" };

/** A merge request as GET /merge_requests lists it, with_labels_details=true. */
const mr = (iid, extra = {}) => ({
  id: 1000 + iid, iid, project_id: 7, title: `Merge request ${iid}`, description: "", state: "opened",
  created_at: "2026-11-01T08:00:00.000Z", updated_at: "2026-11-08T08:00:00.000Z",
  target_branch: "main", source_branch: `feature-${iid}`, user_notes_count: 2, upvotes: 0, downvotes: 0,
  author: { id: 3, username: "alice", name: "Alice", state: "active", avatar_url: "https://gitlab.com/uploads/-/system/user/avatar/3/avatar.png", web_url: "https://gitlab.com/alice" },
  assignees: [], reviewers: [{ id: 42, username: "cleon" }],
  labels: [{ id: 1, name: "backend", color: "#d9534f", text_color: "#FFFFFF", description: null }],
  draft: false, work_in_progress: false, merge_when_pipeline_succeeds: false, merge_status: "can_be_merged",
  detailed_merge_status: "mergeable", has_conflicts: false, sha: "8888888888888888888888888888888888888888",
  references: { short: `!${iid}`, relative: `!${iid}`, full: `my-group/my-project!${iid}` },
  web_url: `https://gitlab.com/my-group/my-project/-/merge_requests/${iid}`,
  ...extra,
});
/** An issue as GET /issues lists it, with_labels_details=true. */
const issue = (iid, extra = {}) => ({
  id: 2000 + iid, iid, project_id: 9, title: `Issue ${iid}`, state: "opened",
  created_at: "2026-10-01T08:00:00.000Z", updated_at: "2026-11-07T08:00:00.000Z",
  labels: [{ id: 2, name: "bug", color: "#FF0000", text_color: "#FFFFFF" }],
  author: { id: 3, username: "alice", avatar_url: null }, assignees: [{ id: 42, username: "cleon" }],
  user_notes_count: 0, due_date: null, confidential: false,
  references: { short: `#${iid}`, relative: `#${iid}`, full: `other-group/tools#${iid}` },
  web_url: `https://gitlab.com/other-group/tools/-/issues/${iid}`,
  ...extra,
});
// GET /projects/:id/merge_requests/:iid (only what the widget reads, plus a few)
const single = (status) => ({ iid: 1, head_pipeline: status ? { id: 5, status, ref: "feature-1", web_url: "https://gitlab.com/p/-/pipelines/5" } : null });
// GET /projects/:id/merge_requests/:iid/approvals (GitLab.com / Enterprise shape)
const approvals = (approved, left) => ({ id: 1, iid: 1, project_id: 7, approved, approvals_required: 2, approvals_left: left, approved_by: approved ? [{ user: { id: 5, username: "bob" }, approved_at: "2026-11-08T09:00:00Z" }] : [], user_has_approved: false, user_can_approve: true });

/** A fetch that answers from `routes` (path without the query → body or [status, body]), recording each call. */
function fake(routes, base = "https://gitlab.com/api/v4") {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    assert.ok(url.startsWith(base), url);
    const u = new URL(url);
    const path = u.pathname.slice(new URL(base).pathname.length);
    const hit = routes[path];
    if (hit === undefined) return { status: 404, text: '{"message":"404 Not Found"}', headers: {} };
    const [status, body] = Array.isArray(hit) && typeof hit[0] === "number" ? hit : [200, hit];
    return { status, text: typeof body === "string" ? body : JSON.stringify(body), headers: {} };
  };
  return { fetch, calls };
}

const routes = () => ({
  "/user": USER,
  "/merge_requests": [], // replaced per query below
  // A null and one without a web_url are dropped.
  "/issues": [issue(3, { due_date: "2020-01-02", user_notes_count: 4 }), null, { iid: 9 }, issue(4)],
});

function gitlab(extraRoutes = {}) {
  const r = { ...routes(), ...extraRoutes };
  const { fetch, calls } = fake(r);
  // The two merge request lists share a path; the scope tells them apart.
  const wrapped = async (url, init) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/api/v4/merge_requests")) {
      calls.push({ url, init });
      const list = u.searchParams.get("scope") === "created_by_me"
        ? [mr(1, { author: { username: "cleon", avatar_url: USER.avatar_url } }), mr(2, { draft: true, author: { username: "cleon" } }), mr(5, { has_conflicts: true, author: { username: "cleon" } })]
        : [mr(10), mr(11, { references: { full: "elsewhere/x!11" }, web_url: "https://gitlab.com/elsewhere/x/-/merge_requests/11" })];
      return { status: 200, text: JSON.stringify(list), headers: {} };
    }
    return fetch(url, init);
  };
  return { fetch: wrapped, calls };
}

test("GitLab: asks who you are, then each section with the token in PRIVATE-TOKEN, and reads them", async () => {
  const { def, run } = load(FILES);
  const { fetch, calls } = gitlab({
    "/projects/7/merge_requests/1": single("failed"),
    "/projects/7/merge_requests/1/approvals": approvals(false, 1),
    "/projects/7/merge_requests/2": single("running"),
    "/projects/7/merge_requests/2/approvals": approvals(false, 2),
    "/projects/7/merge_requests/5": single("success"),
    "/projects/7/merge_requests/5/approvals": approvals(true, 0),
  });
  const data = await def.source.load({ config: { token: TOKEN }, fetch });
  assert.equal(calls[0].url, "https://gitlab.com/api/v4/user");
  for (const c of calls) {
    assert.equal(c.init.headers["private-token"], TOKEN);
    assert.equal(c.init.cacheTtl, "0");
  }
  const review = new URL(calls.find((c) => c.url.includes("reviewer_username")).url);
  assert.equal(review.searchParams.get("reviewer_username"), "cleon");
  assert.equal(review.searchParams.get("scope"), "all");
  assert.equal(review.searchParams.get("state"), "opened");
  assert.equal(review.searchParams.get("with_labels_details"), "true");
  assert.equal(review.searchParams.get("per_page"), "100");
  assert.ok(calls.some((c) => c.url.includes("/issues?scope=assigned_to_me")));

  assert.equal(data.login, "cleon");
  assert.equal(data.host, "gitlab.com");
  assert.equal(data.sections.review.count, 2);
  assert.equal(data.sections.review.more, false);
  const [one, two, five] = data.sections.mine.items;
  assert.deepEqual(
    { path: one.path, number: one.number, mr: one.mr, ci: one.ci, approvals: one.approvals, labels: one.labels, comments: one.comments },
    { path: "my-group/my-project", number: 1, mr: true, ci: "failed", approvals: { approved: false, left: 1, by: 0 }, labels: [{ name: "backend", color: "#d9534f" }], comments: 2 },
  );
  assert.equal(two.draft, true);
  assert.equal(five.conflicts, true);
  assert.deepEqual(five.approvals, { approved: true, left: 0, by: 1 });
  const iss = data.sections.assigned.items[0];
  assert.deepEqual({ mr: iss.mr, path: iss.path, number: iss.number, due: iss.due }, { mr: false, path: "other-group/tools", number: 3, due: "2020-01-02" });

  // The tags of your own: draft and conflicts first, then the approvals.
  assert.deepEqual([...run("tagOf")(one)], ["warn", "1 approval left"]);
  assert.deepEqual([...run("tagOf")(two)], ["", "Draft"]);
  assert.deepEqual([...run("tagOf")(five)], ["fail", "Conflicts"]);
  assert.deepEqual([...run("tagOf")({ approvals: { approved: true, left: 0 } })], ["ok", "Approved"]);
  assert.deepEqual([...run("tagOf")({ approvals: { approved: false, left: 3 } })], ["warn", "3 approvals left"]);
  assert.equal(run("tagOf")({ approvals: null }), null);

  // Glance: reviews waiting, a failed pipeline among yours.
  const g = def.glance({ data });
  assert.equal(g.text, "2");
  assert.equal(g.level, "error");
  assert.equal(g.sub, "2 to review · 3 of yours · 2 issues\n1 with failed pipelines");
});

test("GitLab: a self-hosted instance under a path; only the sections asked for; the path filter", async () => {
  const { def } = load(FILES);
  const base = "https://git.example.com/gitlab/api/v4";
  const { fetch, calls } = fake({
    "/user": USER,
    "/merge_requests": [mr(10), mr(11, { references: { full: "elsewhere/x!11" }, web_url: "https://git.example.com/elsewhere/x/-/merge_requests/11" }), mr(12, { references: { full: "my-group/sub/deep!12" } }), mr(13, { references: { full: "my-group-two/x!13" } })],
  }, base);
  const data = await def.source.load({ config: { token: TOKEN, url: "https://git.example.com/gitlab/", sections: ["review"], filter: "/My-Group/" }, fetch });
  assert.deepEqual(calls.map((c) => new URL(c.url).pathname), ["/gitlab/api/v4/user", "/gitlab/api/v4/merge_requests"]);
  assert.deepEqual(Object.keys(data.sections), ["review"]);
  // my-group and what is under it, not my-group-two or elsewhere.
  assert.deepEqual(data.sections.review.items.map((i) => i.number), [10, 12]);
  assert.equal(data.sections.review.count, 2);
  assert.equal(data.host, "git.example.com");
});

test("GitLab: a full page counts as 100+, and only `limit` are kept; details failing leave the row without marks", async () => {
  const { def, run } = load(FILES);
  const many = Array.from({ length: 100 }, (_, i) => mr(i + 1, { author: { username: "cleon" } }));
  const { fetch } = fake({ "/user": USER, "/merge_requests": many });
  const data = await def.source.load({ config: { token: TOKEN, sections: ["mine"], limit: 3 }, fetch });
  const s = data.sections.mine;
  assert.equal(s.count, 100);
  assert.equal(s.more, true);
  assert.equal(s.items.length, 3);
  assert.equal(run("countText")(s), "100+");
  // The single MR and approvals answered 404: no pipeline, no approvals, still listed.
  assert.equal(s.items[0].ci, "");
  assert.equal(s.items[0].approvals, null);
  assert.equal(def.glance({ data }).text, "100+");
});

test("GitLab: errors say what to fix", async () => {
  const { def } = load(FILES);
  const fail = (status, text = "{}") => ({ fetch: async () => ({ status, text, headers: {} }) });
  await assert.rejects(def.source.load({ config: { token: TOKEN }, ...fail(401) }), /refused the token/);
  await assert.rejects(def.source.load({ config: { token: TOKEN }, ...fail(403) }), /read_api/);
  await assert.rejects(def.source.load({ config: { token: TOKEN }, ...fail(429) }), (e) => e.code === "RATE_LIMITED");
  await assert.rejects(def.source.load({ config: { token: TOKEN, url: "https://example.com" }, ...fail(404) }), /No GitLab API at https:\/\/example\.com/);
  // A sign-in page instead of JSON.
  await assert.rejects(def.source.load({ config: { token: TOKEN }, ...fail(200, "<!doctype html><html>") }), /No GitLab API/);
  await assert.rejects(def.source.load({ config: { token: TOKEN }, ...fail(500) }), /GitLab: HTTP 500/);
  await assert.rejects(def.source.load({ config: { token: TOKEN, url: "not a url" }, ...fail(200) }), /not a web address/);
  await assert.rejects(def.source.load({ config: { token: TOKEN, url: "ftp://git.example.com" }, ...fail(200) }), /not a web address/);
});

test("GitLab: malformed items are dropped; odd labels and dates are tolerated", () => {
  const { run } = load(FILES);
  const it = run("itemOf")({ iid: 1, web_url: "https://x/1", labels: ["plain", { name: "evil", color: "red;background:url(x)" }], due_date: "soon", references: {} }, false);
  assert.deepEqual(it.labels, [{ name: "plain", color: "" }, { name: "evil", color: "" }]);
  assert.equal(it.due, "");
  assert.equal(it.path, "");
  assert.equal(it.at, 0);
  // With no date its row says no age, not 56 years.
  assert.equal(run("ago")(it.at), "");
  // An old instance that still says work_in_progress.
  assert.equal(run("itemOf")({ iid: 2, web_url: "https://x/2", work_in_progress: true }, true).draft, true);
  assert.equal(run("approvalsOf")(null), null);
  // Community Edition: no approvals_left.
  assert.deepEqual(run("approvalsOf")({ approved: true, approved_by: [{}, {}] }), { approved: true, left: 0, by: 2 });
});

test("GitLab: due dates as words, past and today marked", () => {
  const { run } = load(FILES);
  const due = run("dueOf");
  assert.deepEqual({ ...due("2026-11-01", "2026-11-09") }, { level: "fail", text: "Overdue Nov 1" });
  assert.deepEqual({ ...due("2026-11-09", "2026-11-09") }, { level: "warn", text: "Due today" });
  assert.deepEqual({ ...due("2026-12-24", "2026-11-09") }, { level: "", text: "Due Dec 24" });
  assert.deepEqual({ ...due("2027-01-05", "2026-11-09") }, { level: "", text: "Due Jan 5, 2027" });
  assert.equal(due("", "2026-11-09"), null);
});

test("GitLab: draws sections with their totals, rows with project!number, and the footer", async () => {
  const { def, els } = load(FILES);
  const { fetch } = gitlab({ "/projects/7/merge_requests/1": single("success") });
  const data = await def.source.load({ config: { token: TOKEN }, fetch });
  def.render({ data, config: {}, changed: ["data"] });
  const rows = els.rows.children;
  const seps = rows.filter((r) => r.className === "sep").map((r) => r.textContent);
  assert.deepEqual(seps, ["Review requested2", "Your merge requests3", "Assigned to you2"]);
  const first = rows.find((r) => r.className === "mr");
  assert.equal(first.dataset.url, "https://gitlab.com/my-group/my-project/-/merge_requests/10");
  assert.match(first.textContent, /^Merge request 10my-group\/my-project!10/);
  const issueRow = rows.find((r) => r.className === "issue");
  assert.match(issueRow.textContent, /tools#3Overdue Jan 2, 2020\S+💬 4bug/);
  const ci = all(rows.find((r) => r.dataset.url?.endsWith("/1")), (n) => n.className.startsWith("ci "));
  assert.equal(ci[0].className, "ci ok");
  assert.equal(els.clear.hidden, true);
  assert.equal(els.who.textContent, "@cleon");

  // Nothing at all: the notice, on a self-hosted instance the footer names it.
  def.render({ data: { login: "cleon", host: "git.example.com", sections: { review: { count: 0, items: [] } } }, config: {}, changed: ["data"] });
  assert.equal(els.rows.children.length, 0);
  assert.equal(els.clear.hidden, false);
  assert.equal(els.clearText.textContent, "Nothing waiting for you");
  assert.equal(els.who.textContent, "@cleon · git.example.com");
  const g = def.glance({ data: { sections: { review: { count: 0, items: [] }, mine: { count: 0, items: [] } } } });
  assert.equal(g.level, "ok");
  assert.equal(def.glance({ data: null }), null);
});

test("GitLab: the source key follows the instance, sections, filter and limit", () => {
  const { def } = load(FILES);
  const key = (c) => JSON.stringify(def.source.key(c));
  assert.equal(key({}), key({ url: "https://gitlab.com", sections: ["review", "mine", "assigned"], limit: 10 }));
  assert.notEqual(key({}), key({ url: "https://git.example.com" }));
  assert.notEqual(key({}), key({ filter: "group" }));
  assert.equal(key({ filter: "/Group/" }), key({ filter: "group" }));
});
