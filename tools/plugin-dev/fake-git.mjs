// `git.*` for the dev host (host-core.mjs): two made-up repositories kept in memory, enough for
// the Git app's card and screen to be seen and tested without Glyx or a real repository. Files
// are staged, unstaged, discarded, committed, stashed; branches are made, moved to, merged,
// deleted; push and pull settle the counts. A hunk applied on its own moves its whole file: the
// real thing is the host's (src-tauri/src/svc/git, tested there against a real git). Pure.

const HOUR = 3600;
/** A stash's made-up commit id: the same for the same stash. */
const oidOf = (s) => [...`${s.time}|${s.message}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0").repeat(5);
const short = (id) => id.slice(0, 7);

/** A patch of `path` with two hunks, the same each time for the same path and `seed`. */
function patchOf(path, seed = 0, status = "M") {
  const n = [...path].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7 + seed);
  const a = 10 + (n % 40);
  const b = a + 30 + (n % 25);
  const head = `diff --git a/${path} b/${path}\n`;
  if (status === "A" || status === "?") {
    return `${head}new file mode 100644\nindex 0000000..${(n * 7919).toString(16).padStart(7, "0")}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,4 @@\n+// ${path}\n+export function made${n}() {\n+  return ${n};\n+}\n`;
  }
  if (status === "D") {
    return `${head}deleted file mode 100644\nindex ${(n * 7919).toString(16).padStart(7, "0")}..0000000\n--- a/${path}\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-// ${path}\n-const gone = ${n};\n-export default gone;\n`;
  }
  return (
    `${head}index ${(n * 104729).toString(16).padStart(7, "0").slice(0, 7)}..${(n * 7919).toString(16).padStart(7, "0").slice(0, 7)} 100644\n--- a/${path}\n+++ b/${path}\n` +
    `@@ -${a},7 +${a},8 @@ function load${n}(options) {\n   const started = Date.now();\n   const items = [];\n-  for (const key of Object.keys(options)) items.push(read(key));\n+  for (const key of Object.keys(options)) items.push(read(key, started));\n+  if (!items.length) return null;\n   log("loaded", items.length);\n   return items;\n }\n \n` +
    `@@ -${b},6 +${b + 1},6 @@ export function save${n}(items) {\n   if (!items) return false;\n   const text = JSON.stringify(items);\n-  write("${path}.json", text);\n+  write("${path}.json", text, { atomic: true });\n   return true;\n }\n \n`
  );
}

const counts = (patch) => {
  let added = 0;
  let deleted = 0;
  for (const l of patch.split("\n")) {
    if (l.startsWith("+") && !l.startsWith("+++")) added++;
    else if (l.startsWith("-") && !l.startsWith("---")) deleted++;
  }
  return { added, deleted };
};

const change = (path, status = "M", seed = 0, orig) => ({ path, status, ...(orig ? { orig } : {}), ...counts(patchOf(path, seed, status)) });

function seed(now) {
  const t = Math.floor(now / 1000);
  let n = 0;
  const id = () => (++n * 2654435761 % 0xffffffff).toString(16).padStart(8, "0").repeat(5);
  const mk = (subject, hoursAgo, parents, files, author = "Cleon") => ({ id: id(), parents, author, email: `${author.toLowerCase()}@example.com`, time: t - hoursAgo * HOUR, subject, files });
  const c1 = mk("First commit", 400, [], [change("README.md", "A"), change("src/main.js", "A")]);
  const c2 = mk("Add the settings page", 300, [c1.id], [change("src/settings.js", "A"), change("src/main.js")]);
  const c3 = mk("Settings: remember the last tab", 200, [c2.id], [change("src/settings.js", "M", 1)]);
  const f1 = mk("Sync: a first sketch of the queue", 120, [c3.id], [change("src/sync/queue.js", "A"), change("src/main.js", "M", 2)], "An");
  const f2 = mk("Sync: retry a failed push", 96, [f1.id], [change("src/sync/queue.js", "M", 3), change("test/sync.test.js", "A")], "An");
  const c4 = mk("Fix the title on small windows", 72, [c3.id], [change("src/shell.css")]);
  const c5 = mk("Glyx 1.3.0", 30, [c4.id], [change("CHANGELOG.md"), change("package.json")]);
  const c6 = mk("A page for every widget", 5, [c5.id], [change("src/plugin-detail.js", "A"), change("src/locales/vi/plugin-detail.js", "A"), change("docs/old-name.md", "R", 0, "docs/plugin.md")]);
  const demo = {
    commits: [c6, c5, c4, f2, f1, c3, c2, c1],
    branches: { dev: c6.id, main: c5.id, "feature/sync-queue": f2.id },
    remote: { "origin/dev": c5.id, "origin/main": c5.id, "origin/feature/sync-queue": f2.id },
    upstream: { dev: "origin/dev", main: "origin/main", "feature/sync-queue": "origin/feature/sync-queue" },
    tags: { "v1.3.0": c5.id },
    current: "dev",
    behind: 0,
    files: [
      { path: "src/lan-settings.js", x: "M", y: "." },
      { path: "docs/lan-drop.md", x: "M", y: "M" },
      { path: "src/screen-calls.js", x: ".", y: "M" },
      { path: "sdk/glyx-sdk.js", x: ".", y: "M" },
      { path: "test/old.test.mjs", x: ".", y: "D" },
      { path: "plugins/glyx.git/screen.js", x: "?", y: "?" },
      { path: "notes/todo.txt", x: "?", y: "?" },
    ],
    stashes: [{ time: t - 50 * HOUR, message: "On dev: before the rebase", files: [change("src/main.js", "M", 5)] }],
    doing: null,
  };
  const w1 = mk("Landing page", 900, [], [change("index.html", "A")]);
  const site = { commits: [w1], branches: { main: w1.id }, remote: { "origin/main": w1.id }, upstream: { main: "origin/main" }, tags: {}, current: "main", behind: 2, files: [], stashes: [], doing: null };
  return {
    list: [
      { id: "demo01", name: "glyx-demo", path: "C:\\dev\\glyx-demo" },
      { id: "demo02", name: "website", path: "C:\\dev\\website" },
    ],
    data: { demo01: demo, demo02: site },
  };
}

/**
 * The answers to `git.*`. `o`: `{ store, fail(code, message), log(what, detail), saved(), now(),
 * allowed() }`; `allowed()` throws when the manifest does not ask for git.
 */
export function fakeGit(o) {
  const all = () => (o.store.git ??= seed(o.now()));
  const saved = () => o.saved?.();
  const repoOf = (a) => {
    const r = all().data[a?.repo];
    if (!r) throw o.fail("NOT_FOUND", "this repository is no longer in the Git app's list");
    return r;
  };
  const byId = (r, id) => r.commits.find((c) => c.id === id || c.id.startsWith(id));
  /** A branch, a tag, a commit or HEAD as a commit. */
  const resolve = (r, ref) => {
    if (!ref || ref === "HEAD") return byId(r, r.branches[r.current] ?? r.detached);
    const up = /^(.*)[~^]1?$/.exec(ref);
    if (up) return byId(r, resolve(r, up[1])?.parents[0] ?? "-");
    const id = r.branches[ref] ?? r.remote[ref] ?? r.tags[ref];
    const c = byId(r, id ?? ref);
    if (!c) throw o.fail("FAILED", `bad revision '${ref}'`);
    return c;
  };
  /** The commits reachable from `c`, the latest first. */
  const reach = (r, c) => {
    const seen = new Set();
    const walk = (x) => {
      if (!x || seen.has(x.id)) return;
      seen.add(x.id);
      for (const p of x.parents) walk(byId(r, p));
    };
    walk(c);
    return r.commits.filter((x) => seen.has(x.id));
  };
  const only = (r, head, base) => {
    const has = new Set(reach(r, base).map((c) => c.id));
    return reach(r, head).filter((c) => !has.has(c.id));
  };
  const committed = (r, head) => {
    const have = new Set();
    for (const c of reach(r, head).slice().reverse()) {
      for (const f of c.files) {
        if (f.status === "D") have.delete(f.path);
        else {
          if (f.orig) have.delete(f.orig);
          have.add(f.path);
        }
      }
    }
    return [...have].sort();
  };
  const ahead = (r) => {
    const up = r.remote[r.upstream[r.current]];
    return up ? only(r, resolve(r), byId(r, up)).length : 0;
  };
  const refsOn = (r, c) => {
    const out = [];
    for (const [name, id] of Object.entries(r.branches)) if (id === c.id) out.push(name === r.current ? `HEAD -> ${name}` : name);
    for (const [name, id] of Object.entries(r.remote)) if (id === c.id) out.push(name);
    for (const [name, id] of Object.entries(r.tags)) if (id === c.id) out.push(`tag: ${name}`);
    return out.sort((a, b) => Number(b.startsWith("HEAD")) - Number(a.startsWith("HEAD")));
  };
  const listed = (r, c) => ({ id: c.id, parents: c.parents, author: c.author, email: c.email, time: c.time, refs: refsOn(r, c), subject: c.subject });
  /** The files of several commits as one change, each path once. */
  const merged = (commits) => {
    const map = new Map();
    for (const c of commits.slice().reverse()) for (const f of c.files) map.set(f.path, f);
    return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
  };
  const status = (r) => ({
    branch: r.detached ? null : r.current,
    oid: resolve(r)?.id ?? null,
    upstream: r.upstream[r.current] && r.remote[r.upstream[r.current]] ? r.upstream[r.current] : null,
    ahead: ahead(r),
    behind: r.behind,
    gone: false,
    stashes: r.stashes.length,
    files: r.files.map((f) => ({ ...f })),
    more: 0,
    doing: r.doing,
  });
  const commitNow = (r, subject, files, extra = {}) => {
    const head = resolve(r);
    const id = (Math.floor(o.now()) * 2654435761 % 0xffffffff).toString(16).padStart(8, "0").repeat(5).slice(0, 39) + String(r.commits.length % 10);
    const c = { id, parents: head ? [head.id] : [], author: "You", email: "you@example.com", time: Math.floor(o.now() / 1000), subject, files, ...extra };
    r.commits.unshift(c);
    r.branches[r.current] = c.id;
    return c;
  };
  const pathsOf = (a, key = "paths") => (Array.isArray(a?.[key]) ? a[key].map(String) : []);
  const act = (fn) => (a) => {
    o.allowed();
    const out = fn(repoOf(a), a || {});
    saved();
    return out;
  };

  return {
    "git.repos": () => (o.allowed(), { git: "2.52.0.dev-host", repos: all().list.map((r) => ({ ...r, missing: false })) }),
    "git.addRepo": () => {
      o.allowed();
      const g = all();
      const id = `demo${String(g.list.length + 1).padStart(2, "0")}`;
      const repo = { id, name: `picked-folder-${g.list.length + 1}`, path: `C:\\dev\\picked-folder-${g.list.length + 1}` };
      g.list.unshift(repo);
      g.data[id] = { commits: [], branches: {}, remote: {}, upstream: {}, tags: {}, current: "main", behind: 0, files: [{ path: "README.md", x: "?", y: "?" }], stashes: [], doing: null };
      o.log("git", `added ${repo.path} (the dev host picks a made-up folder)`);
      saved();
      return { repo: { ...repo, missing: false } };
    },
    "git.removeRepo": (a) => {
      o.allowed();
      const g = all();
      const i = g.list.findIndex((r) => r.id === a?.repo);
      if (i >= 0) g.list.splice(i, 1);
      delete g.data[a?.repo];
      saved();
      return i >= 0;
    },
    "git.status": act((r) => status(r)),
    "git.diff": act((r, a) => {
      const [path] = pathsOf(a).slice(-1);
      if (!path) return { text: "", cut: false };
      if (a.of === "commit" || a.of === "range") {
        const files = a.of === "commit" ? (/^stash@\{(\d+)\}$/.test(a.commit) ? r.stashes[+/\d+/.exec(a.commit)[0]]?.files : resolve(r, a.commit).files) : merged(only(r, resolve(r, a.head), resolve(r, a.base)));
        const f = (files || []).find((x) => x.path === path);
        return { text: f ? patchOf(path, 0, f.status === "R" ? "M" : f.status) : "", cut: false };
      }
      const f = r.files.find((x) => x.path === path);
      if (!f) return { text: "", cut: false };
      const st = a.of === "index" ? f.x : f.x === "?" ? "?" : f.y;
      return { text: st === "." ? "" : patchOf(path, a.of === "index" ? 1 : 0, st), cut: false };
    }),
    "git.stage": act((r, a) => {
      const paths = new Set(pathsOf(a));
      for (const f of r.files) if (a.all || paths.has(f.path)) (f.x = f.x === "?" ? "A" : f.y !== "." ? f.y : f.x), (f.y = "."), delete f.conflict;
      return true;
    }),
    "git.unstage": act((r, a) => {
      const paths = new Set(pathsOf(a));
      for (const f of r.files) {
        if (!(a.all || paths.has(f.path)) || f.x === "." || f.x === "?") continue;
        if (f.x === "A") (f.x = "?"), (f.y = "?");
        else (f.y = f.x), (f.x = ".");
      }
      return true;
    }),
    "git.discard": act((r, a) => {
      const paths = new Set([...pathsOf(a), ...pathsOf(a, "untracked")]);
      r.files = r.files.flatMap((f) => (!paths.has(f.path) ? [f] : f.x !== "." && f.x !== "?" ? [{ ...f, y: "." }] : []));
      o.log("git", `discarded ${[...paths].join(", ")}`);
      return true;
    }),
    "git.apply": act((r, a) => {
      const path = /^\+\+\+ b\/(.+)$/m.exec(a.patch || "")?.[1] ?? /^--- a\/(.+)$/m.exec(a.patch || "")?.[1];
      const f = r.files.find((x) => x.path === path);
      if (!f) throw o.fail("FAILED", "patch does not apply");
      if (a.to === "work") r.files = r.files.filter((x) => x !== f || (f.x !== "." && ((f.y = "."), true)));
      else if (a.reverse) (f.y = f.x), (f.x = ".");
      else (f.x = f.y), (f.y = ".");
      o.log("git", `a hunk of ${path}: the dev host moves the whole file`);
      return true;
    }),
    "git.commit": act((r, a) => {
      const message = String(a.message || "").trim();
      const staged = r.files.filter((f) => f.x !== "." && f.x !== "?");
      if (a.amend) {
        const head = resolve(r);
        if (!head) throw o.fail("FAILED", "You have nothing to amend.");
        if (message) head.subject = message.split("\n")[0];
        head.files.push(...staged.map((f) => change(f.path, f.x)));
      } else {
        if (!message) throw o.fail("BAD_ARGS", "message: what the commit does");
        if (!staged.length) throw o.fail("FAILED", "nothing to commit, working tree clean");
        commitNow(r, message.split("\n")[0], staged.map((f) => change(f.path, f.x)), { body: message });
      }
      r.files = r.files.flatMap((f) => (f.x === "?" ? [f] : f.y !== "." ? [{ ...f, x: "." }] : []));
      r.doing = null;
      return { id: short(resolve(r).id) };
    }),
    "git.branches": act((r) => {
      const row = (name, kind, id) => {
        const c = byId(r, id) || {};
        const up = kind === "local" ? r.upstream[name] : null;
        const upC = up && byId(r, r.remote[up]);
        return {
          name, kind, id: short(id || ""), ...(up && upC ? { upstream: up } : {}),
          ahead: upC ? only(r, c, upC).length : 0, behind: kind === "local" && name === r.current ? r.behind : 0,
          time: c.time || 0, ...(kind === "local" && name === r.current && !r.detached ? { current: true } : {}), author: c.author || "", subject: c.subject || "",
        };
      };
      const rows = [
        ...Object.entries(r.branches).map(([n, id]) => row(n, "local", id)),
        ...Object.entries(r.remote).map(([n, id]) => row(n, "remote", id)),
        ...Object.entries(r.tags).map(([n, id]) => row(n, "tag", id)),
      ];
      return { branches: rows.sort((x, y) => y.time - x.time), remotes: Object.keys(r.remote).length ? ["origin"] : [] };
    }),
    "git.checkout": act((r, a) => {
      if (a.create) {
        if (r.branches[a.create]) throw o.fail("FAILED", `a branch named '${a.create}' already exists`);
        r.branches[a.create] = resolve(r, a.ref).id;
        r.current = a.create;
      } else if (a.track) {
        const local = a.ref.slice(a.ref.indexOf("/") + 1);
        r.branches[local] = resolve(r, a.ref).id;
        r.upstream[local] = a.ref;
        r.current = local;
      } else if (a.detach) {
        r.detached = resolve(r, a.ref).id;
      } else {
        if (!r.branches[a.ref]) throw o.fail("FAILED", `invalid reference: ${a.ref}`);
        r.current = a.ref;
      }
      if (!a.detach) delete r.detached;
      r.behind = 0;
      return true;
    }),
    "git.branch": act((r, a) => {
      if (a.do === "create") {
        if (r.branches[a.name]) throw o.fail("FAILED", `a branch named '${a.name}' already exists`);
        r.branches[a.name] = resolve(r, a.from).id;
      } else if (a.do === "rename") {
        r.branches[a.to] = r.branches[a.name];
        if (r.upstream[a.name]) r.upstream[a.to] = r.upstream[a.name];
        delete r.branches[a.name];
        delete r.upstream[a.name];
        if (r.current === a.name) r.current = a.to;
      } else if (a.do === "delete") {
        if (a.name === r.current) throw o.fail("FAILED", `cannot delete branch '${a.name}' used by worktree`);
        if (!a.force && only(r, resolve(r, a.name), resolve(r)).length) throw o.fail("FAILED", `the branch '${a.name}' is not fully merged`);
        delete r.branches[a.name];
        delete r.upstream[a.name];
      } else if (a.do === "deleteRemote") {
        delete r.remote[a.name];
      } else throw o.fail("BAD_ARGS", "do: create, rename, delete or deleteRemote");
      return true;
    }),
    "git.act": act((r, a) => {
      if (a.do === "abort" || a.do === "continue") {
        if (!r.doing) throw o.fail("FAILED", "nothing is under way");
        r.doing = null;
        r.files = r.files.filter((f) => !f.conflict);
        return { said: "" };
      }
      const c = resolve(r, a.ref);
      if (a.do === "merge") {
        const theirs = only(r, c, resolve(r));
        if (!theirs.length) return { said: "Already up to date." };
        commitNow(r, `Merge branch '${a.ref}' into ${r.current}`, merged(theirs), { parents: [resolve(r).id, c.id] });
        return { said: `Merge made by the 'ort' strategy.\n ${merged(theirs).length} files changed` };
      }
      if (a.do === "reset") {
        r.branches[r.current] = c.id;
        if (a.mode === "hard") r.files = [];
        return { said: `HEAD is now at ${short(c.id)} ${c.subject}` };
      }
      if (a.do === "revert") return commitNow(r, `Revert "${c.subject}"`, c.files), { said: "" };
      if (a.do === "cherry-pick") return commitNow(r, c.subject, c.files), { said: "" };
      if (a.do === "rebase") return { said: `Successfully rebased and updated refs/heads/${r.current}.` };
      throw o.fail("BAD_ARGS", "do: merge, rebase, cherry-pick, revert, reset, abort or continue");
    }),
    "git.sync": act((r, a) => {
      o.log("git", a.do);
      const up = r.upstream[r.current] || `origin/${r.current}`;
      if (a.do === "push") {
        r.upstream[r.current] = up;
        r.remote[up] = resolve(r).id;
        return { said: `To github.com:you/demo.git\n   ${short(resolve(r).id)}  ${r.current} -> ${r.current}` };
      }
      if (a.do === "pull") {
        const n = r.behind;
        r.behind = 0;
        return { said: n ? `Fast-forward\n ${n} files changed` : "Already up to date." };
      }
      if (a.do === "fetch") return { said: "" };
      throw o.fail("BAD_ARGS", "do: fetch, pull or push");
    }),
    "git.log": act((r, a) => {
      const head = resolve(r, a.ref);
      if (!head) return { commits: [], more: false };
      let list = a.base ? only(r, head, resolve(r, a.base)) : a.all ? r.commits : reach(r, head);
      if (a.search) list = list.filter((c) => c.subject.toLowerCase().includes(String(a.search).toLowerCase()));
      if (a.author) list = list.filter((c) => `${c.author} ${c.email}`.toLowerCase().includes(String(a.author).toLowerCase()));
      if (a.code) list = list.filter((c) => c.files.some((f) => patchOf(f.path).includes(String(a.code))));
      const paths = pathsOf(a);
      if (paths.length) list = list.filter((c) => c.files.some((f) => paths.includes(f.path)));
      // Part of a path, any case, a \ as /: as git.log's `:(icase)*part*`.
      const part = String(a.file || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();
      if (a.file) list = list.filter((c) => c.files.some((f) => f.path.toLowerCase().includes(part)));
      const skip = a.skip || 0;
      const limit = Math.min(500, a.limit || 100);
      return { commits: list.slice(skip, skip + limit).map((c) => listed(r, c)), more: list.length > skip + limit };
    }),
    "git.show": act((r, a) => {
      const m = /^stash@\{(\d+)\}$/.exec(a.commit || "");
      if (m) {
        const s = r.stashes[+m[1]];
        if (!s) throw o.fail("FAILED", `${a.commit} is not a valid reference`);
        return { id: "5".repeat(40), parents: [resolve(r).id], author: "You", email: "you@example.com", time: s.time, committer: "You", committed: s.time, refs: [], message: s.message, files: s.files };
      }
      const c = resolve(r, a.commit);
      return { ...listed(r, c), committer: c.author, committed: c.time, message: c.body || c.subject, files: c.files };
    }),
    "git.compare": act((r, a) => {
      const base = resolve(r, a.base);
      const head = resolve(r, a.head);
      const mine = only(r, head, base);
      const theirs = only(r, base, head);
      return { files: merged(a.mergeBase ? mine : [...theirs, ...mine]), ahead: mine.length, behind: theirs.length };
    }),
    // A commit's files: every path its history added and did not delete, oldest first.
    "git.tree": act((r, a) => {
      const head = resolve(r, a.ref || "HEAD");
      if (!head) return { entries: [], more: false };
      const paths = committed(r, head);
      const dir = a.path ? `${String(a.path).replace(/\/+$/, "")}/` : "";
      if (dir && !paths.some((p) => p.startsWith(dir))) throw o.fail("FAILED", `Not a valid object name ${a.ref || "HEAD"}:${a.path}`);
      const seen = new Map();
      for (const p of paths.filter((x) => x.startsWith(dir))) {
        const [name, ...rest] = p.slice(dir.length).split("/");
        if (!seen.has(name)) seen.set(name, rest.length ? { name, kind: "dir", size: null } : { name, kind: "file", size: 40 + p.length * 37 });
      }
      const entries = [...seen.values()].sort((x, y) => (x.kind !== "dir") - (y.kind !== "dir") || x.name.toLowerCase().localeCompare(y.name.toLowerCase()));
      return { entries, more: false };
    }),
    "git.file": act((r, a) => {
      const head = resolve(r, a.ref || "HEAD");
      if (!head || !committed(r, head).includes(a.path)) throw o.fail("FAILED", `path '${a.path}' does not exist in '${a.ref || "HEAD"}'`);
      const body = patchOf(a.path).split("\n").filter((l) => (l.startsWith(" ") || l.startsWith("+")) && !l.startsWith("+++")).map((l) => l.slice(1));
      const text = [`// ${a.path} on ${a.ref || r.current}`, ...body, ""].join("\n");
      return { text, size: text.length, binary: false, cut: false, exact: true };
    }),
    // Who wrote each line: the commits that touched the file, oldest first, a few lines each.
    "git.blame": act((r, a) => {
      const head = resolve(r, a.ref || "HEAD");
      if (!head || !committed(r, head).includes(a.path)) throw o.fail("FAILED", `no such path '${a.path}' in ${a.ref || "HEAD"}`);
      const by = reach(r, head).filter((c) => c.files.some((f) => f.path === a.path)).reverse();
      const text = patchOf(a.path).split("\n").filter((l) => (l.startsWith(" ") || l.startsWith("+")) && !l.startsWith("+++")).map((l) => l.slice(1));
      const commits = Object.fromEntries(by.map((c) => [c.id, { author: c.author, time: c.time, summary: c.subject }]));
      const lines = text.map((t, i) => [by[Math.min(by.length - 1, Math.floor((i * by.length) / text.length))].id, t]);
      return { commits, lines, cut: false };
    }),
    "git.summary": act((r) => {
      const head = resolve(r, "HEAD");
      const paths = head ? committed(r, head) : [];
      const last = head ? listed(r, head) : null;
      return {
        branch: r.current,
        branches: Object.keys(r.branches).length,
        remotes: Object.keys(r.remote).length,
        tags: Object.keys(r.tags).length,
        files: paths.length,
        size: paths.reduce((n, p) => n + 40 + p.length * 37, 0),
        commits: head ? reach(r, head).length : 0,
        disk: 1 << 20,
        last,
        remote: "https://github.com/you/demo.git",
      };
    }),
    // The working folder's file, edited: a change Changes lists.
    "git.write": act((r, a) => {
      o.log("git", `wrote ${a.path}`);
      if (!r.files.some((f) => f.path === a.path)) r.files.push({ path: a.path, x: ".", y: "M" });
      return { size: String(a.text || "").length };
    }),
    "git.ignore": act((r, a) => {
      const paths = pathsOf(a);
      r.files = r.files.filter((f) => !paths.includes(f.path) || (f.x !== "?" && (f.x = "D") && (f.y = ".")));
      if (!r.files.some((f) => f.path === ".gitignore")) r.files.push({ path: ".gitignore", x: "?", y: "?" });
      return true;
    }),
    "git.authors": act((r) => {
      const n = new Map();
      for (const c of r.commits) n.set(c.author, { name: c.author, email: c.email, commits: (n.get(c.author)?.commits || 0) + 1 });
      return { authors: [...n.values()].sort((a, b) => b.commits - a.commits) };
    }),
    // Every branch with its author, its date and how far it is from main (made up: the commits
    // each side has that the other has not, from what the fake knows).
    "git.branchStats": act((r) => {
      const base = r.branches.main ? "main" : r.current;
      const bc = byId(r, r.branches[base]) || {};
      const row = (name, kind, id) => {
        const c = byId(r, id) || {};
        return { name, kind, id: short(id || ""), author: c.author || "", time: c.time || 0, ahead: name === base ? 0 : only(r, c, bc).length, behind: name === base ? 0 : only(r, bc, c).length };
      };
      return { base, branches: [...Object.entries(r.branches).map(([n, id]) => row(n, "local", id)), ...Object.entries(r.remote).map(([n, id]) => row(n, "remote", id))] };
    }),
    "git.openWith": act((r, a) => (o.log("git", `would open ${a.path} with ${a.with}`), true)),
    "git.stash": act((r, a) => {
      const what = a.do || "list";
      if (what === "list") return { stashes: r.stashes.map((s, index) => ({ index, time: s.time, oid: oidOf(s), message: s.message })) };
      if (what === "save") {
        const taken = r.files.filter((f) => a.untracked || f.x !== "?");
        if (!taken.length) throw o.fail("FAILED", "No local changes to save");
        r.stashes.unshift({ time: Math.floor(o.now() / 1000), message: `On ${r.current}: ${a.message || "WIP"}`, files: taken.map((f) => change(f.path, f.x === "?" ? "A" : f.x !== "." ? f.x : f.y)), kept: taken });
        r.files = r.files.filter((f) => !taken.includes(f));
        return { said: "Saved working directory and index state" };
      }
      const s = r.stashes[a.index];
      if (!s) throw o.fail("FAILED", `stash@{${a.index}} is not a valid reference`);
      // As the host does: by its number while that number still names the stash the page read.
      if (a.oid && a.oid !== oidOf(s)) throw o.fail("FAILED", "the stashes changed since they were read; look at them again");
      if (what !== "drop") {
        for (const f of s.kept || s.files.map((x) => ({ path: x.path, x: ".", y: x.status === "A" ? "M" : x.status }))) if (!r.files.some((x) => x.path === f.path)) r.files.push({ ...f });
      }
      if (what !== "apply") r.stashes.splice(a.index, 1);
      return { said: what === "drop" ? `Dropped stash@{${a.index}}` : "" };
    }),
    "git.open": act((r, a) => (o.log("git", `Explorer would show ${a.path || "the repository's folder"}`), true)),
  };
}
