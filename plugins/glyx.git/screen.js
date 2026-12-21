// The Git app's screen (host.mode "panel", on a page of the dashboard or in a window of its own):
// one bar (Home, the repository, the branch, what waits to be pushed and pulled, the tabs) over
// five tabs. Files: a branch's folders and files as committed, the branch picked beside them.
// Changes: what is staged and what is not, the diff of the file picked, the commit.
// History: the commits with their graph, and what one changed. Branches: every branch and tag,
// and one compared with another as a pull request shows it. Stashes. Data: store.js (`Git`);
// pieces: ui.js (`GitUi`); the diff's reading: diff.js. Global `GitScreen`.
const GitScreen = (() => {
  "use strict";
  const el = host.el;
  const T = GitT;
  const U = GitUi;
  const S = Git.state;
  const TABS = ["files", "changes", "history", "branches", "stashes"];
  /** Milliseconds between two readings of the status while the screen is seen. */
  const POLL = 3000;

  const V = {
    tab: "files",
    // The list of repositories in place of the tabs (the bar's Home).
    home: false,
    // Files: the branch read (null: the one checked out), the side shown, the folders open and
    // those read, the file picked.
    fs: { ref: null, side: "files", open: new Set(), dirs: new Map(), sel: null, filter: "", turn: 0 },
    // How a diff is shown, in every tab.
    split: false,
    space: false,
    full: false,
    // Changes: the file picked, `{ path, staged }`.
    sel: null,
    amend: false,
    hist: { all: false, search: "", commits: [], rows: [], lanes: [], more: false, loading: false, loaded: false, sel: null, detail: null, turn: 0 },
    br: { list: null, remotes: [], filter: "", sel: null, base: null, mergeBase: true, part: "files", cmp: null, commits: null },
    st: { list: null, sel: null },
  };
  /** What the last drawing knew of HEAD: when it moves, the lists that hang on it are read again. */
  let seen = "";
  let root = null;
  let P = null;

  // ---- Running a change, and saying how it went ----
  async function op(busy, fn, done) {
    try {
      const r = await Git.run(busy, fn);
      if (done) U.note(typeof done === "function" ? done(r) : done);
      return r ?? true;
    } catch (e) {
      U.fail(e);
      return null;
    }
  }
  const repo = () => S.repo;
  const said = (fallback) => (r) => (r && r.said ? `${fallback}\n${r.said}` : fallback);

  // ---- A diff's pane: the file's name, how to show it, and the diff ----
  function viewer() {
    const title = el("div", "dv-t");
    const tools = el("div", "dv-x");
    const box = el("div", "dv-b");
    box.tabIndex = 0;
    const node = el("section", "dv", el("header", "dv-h", title, tools), box);
    let target = null;
    let asked = 0;
    let drawn = "";

    function head() {
      tools.replaceChildren();
      if (!target) return title.replaceChildren();
      const f = target.file;
      const [name, dir] = GitDiff.split(f.path);
      U.put(title, U.tag(target.letter), el("b", "dv-n", name), el("span", "dv-d", dir), f.orig ? el("span", "dv-o", T("renamedFrom", { name: f.orig })) : null);
      title.title = f.path;
      const seg = el("div", "g-seg");
      for (const [split, label] of [[false, T("inlineView")], [true, T("splitView")]]) {
        const b = el("button", "", label);
        b.type = "button";
        b.setAttribute("aria-pressed", String(V.split === split));
        b.addEventListener("click", () => setView({ split }));
        seg.append(b);
      }
      const items = [
        { label: T("ignoreSpace"), checked: V.space, run: () => setView({ space: !V.space }) },
        { label: T("fullFile"), checked: V.full, run: () => setView({ full: !V.full }) },
        "-",
        { label: T("copyPath"), icon: "copy", run: () => host.clipboard.write(f.path).then(() => U.note(T("copied")), U.fail) },
        { label: T("showFolder"), icon: "folder", run: () => host.git.open({ repo: repo(), path: f.path }).catch(U.fail) },
        ...(target.items?.length ? ["-", ...target.items] : []),
      ];
      tools.append(...(target.buttons || []), seg, U.iconBtn("dots", T("more"), (e, b) => U.menu(b, items, { right: true })));
    }

    /**
     * Shows `t`: `{ key, file, letter, load({ context, ignoreSpace }) -> { text, cut }, hunkActions?,
     * buttons?, items?, empty? }`, or nothing. `quiet`: the same file read again (a reading every
     * few seconds); drawn only when its diff changed, and where the reader was.
     */
    async function show(t, { quiet = false } = {}) {
      const same = !!t && !!target && t.key === target.key;
      target = t;
      if (!quiet || !same) head();
      if (!t) {
        drawn = "";
        asked++;
        box.classList.remove("old");
        return box.replaceChildren(el("div", "dm", T("pickFile")));
      }
      const mine = ++asked;
      const view = `${V.split}|${V.space}|${V.full}`;
      // Another file's diff stays, dimmed, until this one's came: no blank between two files.
      box.classList.toggle("old", !same);
      let got;
      try {
        got = await t.load({ context: V.full ? 100000 : 3, ignoreSpace: V.space });
      } catch (e) {
        if (mine !== asked) return;
        drawn = "";
        box.classList.remove("old");
        return box.replaceChildren(el("div", "dm warn", e?.message || String(e)));
      }
      if (mine !== asked) return;
      box.classList.remove("old");
      const key = `${t.key}|${view}|${got.cut}|${got.text}`;
      if (key === drawn) return;
      drawn = key;
      const top = same ? box.scrollTop : 0;
      const files = GitDiff.parse(got.text);
      // What git prints that is no unified diff (both sides of a conflict): as it is.
      if (got.text.trim() && !files.some((f) => f.hunks.length || f.binary)) box.replaceChildren(el("pre", "dm raw", got.text));
      else {
        // Not UTF-8: the text came with its odd bytes replaced, so a hunk built from it would
        // write the replacements into the file (svc/git `exact`). The file whole only.
        const exact = got.exact !== false;
        U.diff(box, files, { split: V.split, cut: got.cut, empty: t.empty, hunkActions: exact ? t.hunkActions : null });
        if (!exact && t.hunkActions) box.prepend(el("div", "dm warn", T("notUtf8")));
      }
      box.scrollTop = top;
    }
    const again = (o) => show(target, o);
    return { node, show, again, get target() { return target; } };
  }

  const viewers = [];
  function newViewer() {
    const v = viewer();
    viewers.push(v);
    return v;
  }
  function setView(change) {
    Object.assign(V, change);
    host.storage.set("view", { split: V.split }).catch(() => {});
    for (const v of viewers) if (v.node.isConnected) v.again();
  }

  // ---- The files of a commit, a comparison or a stash, and the diff of the one picked ----
  function review() {
    const list = el("div", "rv-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".fr");
    const v = newViewer();
    const node = el("div", "rv", list, v.node);
    let files = [];
    let sel = null;
    let make = null;
    function draw() {
      const added = files.reduce((n, f) => n + (f.added || 0), 0);
      const deleted = files.reduce((n, f) => n + (f.deleted || 0), 0);
      const head = el("div", "rv-h", T("filesN", { n: files.length }), " ", el("b", "g-up", `+${added}`), " ", el("b", "g-down", `−${deleted}`));
      list.replaceChildren(head, ...files.map((f) => U.fileRow(f, { letter: f.status, selected: f.path === sel, key: f.path, counts: [f.added, f.deleted], onPick: pick })));
    }
    function pick(f) {
      sel = f.path;
      draw();
      v.show(make(f));
    }
    /** `files` (svc/git/parse.rs Change), and `target(file)` for the viewer. */
    function set(list2, target) {
      files = list2 || [];
      make = target;
      if (!files.some((f) => f.path === sel)) sel = files[0]?.path ?? null;
      draw();
      const f = files.find((x) => x.path === sel);
      v.show(f ? make(f) : null);
    }
    return { node, set };
  }

  /** A changed file of a commit or a range as the viewer's target. */
  function changeTarget(prefix, f, args) {
    return {
      key: `${prefix}:${f.path}`,
      file: f,
      letter: f.status,
      load: (o) => host.git.diff({ repo: repo(), paths: f.orig ? [f.orig, f.path] : [f.path], ...args, ...o }),
    };
  }

  // ---- The bar ----
  function drawHead() {
    const r = Git.current();
    const st = S.status;
    const busy = !!S.busy;
    P.repo.replaceChildren(U.ico("repo"), el("span", "gh-l", r ? r.name : T("repos")), U.ico("chevron"));
    P.home.setAttribute("aria-pressed", String(V.home));
    P.home.hidden = !S.repos.length;
    P.branch.hidden = !r || !st;
    P.branch.replaceChildren(U.ico("branch"), el("span", "gh-l", Git.branchOf(st)), U.ico("chevron"));
    P.branch.disabled = busy;
    const sync = [];
    if (st) {
      const state = st.gone ? T("gone") : !st.upstream ? (st.branch ? T("noUpstream") : "") : !st.ahead && !st.behind ? T("upToDate", { upstream: st.upstream }) : "";
      if (S.busy) sync.push(el("span", "gh-busy", S.busy));
      else if (S.error) sync.push(el("span", "gh-s err", S.error.message || String(S.error)));
      else if (state) sync.push(el("span", "gh-s", state));
      const fetch = U.btn(T("fetch"), () => syncNow("fetch"), "quiet", "fetch");
      const pull = U.btn(st.behind ? `${T("pull")} ${st.behind}` : T("pull"), () => syncNow("pull"), st.behind ? "hot" : "quiet", "down");
      const push = U.btn(!st.upstream && st.branch ? T("publish") : st.ahead ? `${T("push")} ${st.ahead}` : T("push"), () => syncNow("push"), st.ahead || (!st.upstream && st.branch) ? "hot" : "quiet", "up");
      pull.disabled = busy || !st.upstream || st.gone;
      push.disabled = busy || !st.branch || !st.oid;
      fetch.disabled = busy;
      const more = U.iconBtn("dots", T("more"), (e, b) =>
        U.menu(b, [
          { label: T("pullRebase"), icon: "down", disabled: pull.disabled, run: () => syncNow("pull", { how: "rebase" }) },
          { label: T("pullMerge"), icon: "down", disabled: pull.disabled, run: () => syncNow("pull", { how: "merge" }) },
          { label: T("pushForce"), icon: "up", danger: true, disabled: push.disabled || !st.upstream, run: forcePush },
          "-",
          { label: T("refresh"), icon: "fetch", run: () => reloadAll() },
        ], { right: true }),
      );
      sync.push(fetch, pull, push, more);
    }
    P.sync.replaceChildren(...sync);
    for (const b of P.tabs.children) {
      const on = b.dataset.tab === V.tab;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    }
    P.counts.changes.textContent = st?.files?.length ? String(st.files.length + (st.more || 0)) : "";
    P.counts.stashes.textContent = st?.stashes ? String(st.stashes) : "";
    P.tabs.hidden = !r || !st || V.home;
  }

  async function syncNow(what, more = {}) {
    const busy = { fetch: T("fetching"), pull: T("pulling"), push: T("pushing") }[what];
    const done = { fetch: T("fetched"), pull: T("pulled"), push: T("pushed") }[what];
    if (await op(busy, (id) => host.git.sync({ repo: id, do: what, ...more }), said(done))) stale();
  }
  async function forcePush() {
    const st = S.status;
    if (!(await U.ask(T("pushForceQ", { upstream: st.upstream, branch: st.branch }), { ok: T("pushForceOk"), danger: true }))) return;
    syncNow("push", { force: true });
  }

  function repoMenu(e, b) {
    const cur = Git.current();
    U.menu(b, [
      ...S.repos.map((r) => ({ label: r.name, hint: r.missing ? T("missing") : r.path, checked: r.id === S.repo, run: () => ((V.home = false), r.id === S.repo ? (draw(), openTab()) : Git.select(r.id)) })),
      S.repos.length ? "-" : null,
      { label: T("addRepo"), icon: "plus", run: addRepo },
      cur && { label: T("showFolder"), icon: "folder", disabled: cur.missing, run: () => host.git.open({ repo: cur.id }).catch(U.fail) },
      cur && { label: T("removeRepo"), icon: "close", run: () => removeRepo(cur) },
    ], { wide: true });
  }
  async function addRepo() {
    try {
      await Git.add();
    } catch (e) {
      U.note(e?.code === "NOT_FOUND" ? T("notRepo") : e?.message || String(e), "err");
    }
  }
  async function removeRepo(r) {
    if (!(await U.ask(T("removeRepoQ", { name: r.name }), { ok: T("removeOk") }))) return;
    Git.remove(r.id).catch(U.fail);
  }

  /** A menu of branches to move to, with a field that narrows it. */
  async function branchMenu(e, b) {
    const all = await branches();
    const find = el("input", "gm-find");
    find.type = "search";
    find.placeholder = T("findBranch");
    find.setAttribute("aria-label", T("findBranch"));
    const list = el("div", "gm-list");
    const fill = () => {
      const q = find.value.trim().toLowerCase();
      const hit = all.filter((x) => x.kind !== "tag" && (!q || x.name.toLowerCase().includes(q)));
      const rows = [];
      for (const kind of ["local", "remote"]) {
        const of = hit.filter((x) => x.kind === kind).slice(0, 40);
        if (!of.length) continue;
        rows.push(el("div", "g-eyebrow gm-e", T(kind)));
        for (const x of of) {
          const item = el("button", "g-mi", x.current ? U.ico("check") : el("span", "gm-gap"), el("span", "gm-l", x.name), el("span", "gm-h", U.rel(x.time)));
          item.type = "button";
          item.setAttribute("role", "menuitem");
          item.addEventListener("click", () => (U.closeMenu(), checkout(x)));
          rows.push(item);
        }
      }
      list.replaceChildren(...(rows.length ? rows : [el("div", "gm-none", T("noBranches"))]));
    };
    find.addEventListener("input", fill);
    find.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") list.querySelector(".g-mi")?.click();
    });
    fill();
    U.menu(b, [find, list, "-", { label: T("newBranch"), icon: "plus", run: () => newBranch(null) }], { wide: true });
  }

  async function branches(force) {
    if (!V.br.list || force) {
      const id = repo();
      try {
        const r = await host.git.branches({ repo: id });
        // Another repository was put in front meanwhile: this answer is not its.
        if (id !== repo()) return V.br.list || [];
        V.br.list = r.branches || [];
        V.br.remotes = r.remotes || [];
      } catch (e) {
        U.fail(e);
        V.br.list = V.br.list || [];
      }
    }
    return V.br.list;
  }

  /** Moves to branch `x`: a remote's branch becomes a local one that follows it, unless there is one already. */
  async function checkout(x) {
    let args = { ref: x.name };
    if (x.kind === "remote") {
      const local = x.name.slice(x.name.indexOf("/") + 1);
      args = (V.br.list || []).some((b) => b.kind === "local" && b.name === local) ? { ref: local } : { ref: x.name, track: true };
    } else if (x.kind === "tag") args = { ref: x.name, detach: true };
    if (await op(null, (id) => host.git.checkout({ repo: id, ...args }), () => T("switched", { branch: args.track ? x.name.slice(x.name.indexOf("/") + 1) : args.ref }))) stale();
  }

  async function newBranch(from) {
    const a = await U.ask(T("newBranchFrom", { from: from || Git.branchOf(S.status) }), { ok: T("createSwitch"), also: { label: T("create") }, input: { label: T("branchName"), placeholder: "feature/…" } });
    if (!a || !a.value) return;
    const name = a.value.replace(/\s+/g, "-");
    const done = a.also
      ? await op(null, (id) => host.git.branch({ repo: id, do: "create", name, ...(from ? { from } : {}) }))
      : await op(null, (id) => host.git.checkout({ repo: id, create: name, ...(from ? { ref: from } : {}) }), () => T("switched", { branch: name }));
    if (done) stale();
  }

  // ---- Files: a branch's folders and files, as committed ----
  /** Bytes as a reader says them: 820 B, 14 KB, 2.1 MB. */
  function size(n) {
    if (n == null) return "";
    if (n < 1024) return `${n} B`;
    const [v, u] = n < 1 << 20 ? [n / 1024, "KB"] : [n / (1 << 20), "MB"];
    return `${host.format?.number ? host.format.number(v, { digits: v < 10 ? 1 : 0 }) : v.toFixed(v < 10 ? 1 : 0)} ${u}`;
  }
  /** The branch Files reads: the one picked, else the one checked out (HEAD). */
  const fsRef = () => V.fs.ref || S.status?.branch || "HEAD";
  const fsLabel = () => V.fs.ref || Git.branchOf(S.status);

  function buildFiles() {
    const side = el("div", "g-seg fs-side");
    for (const [k, label] of [["files", T("sideFiles")], ["branches", T("sideBranches")]]) {
      const b = el("button", "", label);
      b.type = "button";
      b.dataset.side = k;
      b.addEventListener("click", () => ((V.fs.side = k), drawFiles(), k === "branches" && !V.br.list && branches().then(drawFiles)));
      side.append(b);
    }
    const find = el("input", "hs-f");
    find.type = "search";
    find.placeholder = T("findBranch");
    find.setAttribute("aria-label", T("findBranch"));
    find.addEventListener("input", () => ((V.fs.filter = find.value.trim().toLowerCase()), drawFiles()));
    const ref = el("div", "fs-ref");
    const list = el("div", "hs-l fs-l");
    list.setAttribute("role", "tree");
    U.listKeys(list, ".tr,.br");
    // Left and right fold and open a folder, as in Explorer's tree.
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const row = e.target.closest(".tr.dir");
      if (!row) return;
      const open = V.fs.open.has(row.dataset.key);
      if ((e.key === "ArrowRight") !== open) (e.preventDefault(), row.click());
    });
    const title = el("div", "dv-t");
    const tools = el("div", "dv-x");
    const box = el("div", "dv-b fv");
    box.tabIndex = 0;
    const view = el("section", "dv", el("header", "dv-h", title, tools), box);
    return { node: el("div", "cols", el("aside", "hs", el("div", "hs-h fs-h", side), ref, find, list), view), side, find, ref, list, title, tools, box };
  }

  /** Reads folder `path` ("" the top) of the branch read, once; `force` again. */
  async function readDir(path, force) {
    const F = V.fs;
    if (F.dirs.has(path) && !force) return F.dirs.get(path);
    const turn = F.turn;
    const id = repo();
    let got;
    try {
      got = await host.git.tree({ repo: id, ref: fsRef(), ...(path ? { path } : {}) });
    } catch (e) {
      got = { entries: [], error: e?.message || String(e) };
    }
    // Another branch or repository was put in front meanwhile.
    if (turn !== F.turn || id !== repo()) return null;
    F.dirs.set(path, got);
    return got;
  }

  /** Files from the start: the branch changed, or HEAD moved under the branch checked out. */
  function resetFiles(keepOpen) {
    const F = V.fs;
    F.turn++;
    F.dirs = new Map();
    if (!keepOpen) (F.open = new Set()), (F.sel = null);
  }

  async function loadFiles() {
    const F = V.fs;
    if (!F.dirs.has("")) {
      drawFiles();
      if (!(await readDir(""))) return;
      // The folders that were open stay open, if the branch still has them.
      for (const p of [...F.open].sort()) if (!(await readDir(p))) return;
    }
    drawFiles();
    showTreeFile();
  }

  function drawFiles() {
    const F = V.fs;
    const p = P.files;
    for (const b of p.side.children) b.setAttribute("aria-pressed", String(b.dataset.side === F.side));
    const onBranches = F.side === "branches";
    p.find.hidden = !onBranches;
    // Which branch is read, and the way back to the one checked out.
    const cur = S.status?.branch;
    U.put(
      p.ref,
      U.ico("branch"),
      el("span", "fs-rn", T("browsing", { ref: fsLabel() })),
      F.ref && F.ref !== cur ? U.btn(T("backToCurrent", { branch: Git.branchOf(S.status) }), () => browse(null), "xs quiet") : null,
    );
    p.ref.title = T("browsingHint");
    const out = onBranches ? branchRows() : treeRows();
    const top = p.list.scrollTop;
    host.ui.keepFocus(p.list, () => p.list.replaceChildren(...out));
    p.list.scrollTop = top;
  }

  function treeRows() {
    const F = V.fs;
    const top = F.dirs.get("");
    if (!top) return [el("div", "dm", T("loading"))];
    if (top.error) return [el("div", "dm warn", top.error)];
    if (!top.entries.length) return [el("div", "dm", T("emptyTree"))];
    const rows = [];
    const walk = (dir, depth) => {
      const got = F.dirs.get(dir);
      if (!got) return rows.push(Object.assign(el("div", "tr-wait", T("loading")), { style: `--d:${depth}` }));
      if (got.error) return rows.push(el("div", "dm warn", got.error));
      for (const e of got.entries) {
        const path = dir ? `${dir}/${e.name}` : e.name;
        const isDir = e.kind === "dir";
        const open = isDir && F.open.has(path);
        const row = el(
          "div",
          `tr${isDir ? " dir" : ""}`,
          isDir ? twisty(open) : el("span", "tr-tw"),
          U.ico(isDir ? "folder" : e.kind === "link" ? "link" : e.kind === "module" ? "repo" : "file"),
          el("span", "tr-n", e.name),
          !isDir && e.size != null ? el("span", "tr-s", size(e.size)) : null,
        );
        row.style.setProperty("--d", depth);
        row.setAttribute("role", "treeitem");
        if (isDir) row.setAttribute("aria-expanded", String(open));
        const picked = !isDir && F.sel === path;
        row.setAttribute("aria-selected", String(picked));
        row.tabIndex = picked || (!F.sel && !rows.length) ? 0 : -1;
        row.dataset.key = path;
        row.title = path;
        row.addEventListener("click", () => (isDir ? toggleDir(path) : pickTreeFile(path, e)));
        rows.push(row);
        if (open) walk(path, depth + 1);
      }
      if (got.more) rows.push(el("div", "cl-more", T("moreEntries")));
    };
    walk("", 0);
    return rows;
  }

  function twisty(open) {
    const s = U.ico("right");
    s.setAttribute("class", `tr-tw${open ? " open" : ""}`);
    return s;
  }

  async function toggleDir(path) {
    const F = V.fs;
    if (F.open.has(path)) {
      F.open.delete(path);
      return drawFiles();
    }
    F.open.add(path);
    drawFiles();
    if (await readDir(path)) drawFiles();
  }

  function pickTreeFile(path, entry) {
    V.fs.sel = path;
    V.fs.entry = entry;
    drawFiles();
    showTreeFile();
  }

  /** The branches to read, the one read marked; a click reads that one and goes back to its files. */
  function branchRows() {
    const F = V.fs;
    const all = V.br.list;
    if (!all) return [el("div", "dm", T("loading"))];
    const hit = all.filter((x) => !F.filter || x.name.toLowerCase().includes(F.filter));
    const now = fsRef();
    const out = [];
    for (const kind of ["local", "remote", "tag"]) {
      const of = hit.filter((x) => x.kind === kind);
      if (!of.length) continue;
      out.push(el("div", "cs", el("span", "cs-t", T(kind === "tag" ? "tags" : kind)), el("span", "cs-n", String(of.length))));
      for (const x of of.slice(0, 300)) {
        const on = x.name === now || (!F.ref && x.current);
        const row = el("div", "br", U.ico(kind === "tag" ? "tag" : kind === "remote" ? "cloud" : "branch"), el("span", "br-n", x.name), x.current ? el("span", "rc head", T("current")) : null, el("span", "br-t", U.rel(x.time)));
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(on));
        row.tabIndex = on ? 0 : -1;
        row.dataset.key = x.name;
        row.title = `${x.name}\n${x.subject}\n${x.author} · ${U.when(x.time)}`;
        row.addEventListener("click", () => browse(x.current ? null : x.name));
        out.push(row);
      }
    }
    return out.length ? out : [el("div", "dm", T("noBranches"))];
  }

  /** Reads branch `ref`'s files (null: the one checked out), the folders that were open kept open. */
  function browse(ref) {
    const F = V.fs;
    F.side = "files";
    if (ref === F.ref) return void drawFiles();
    F.ref = ref;
    resetFiles(true);
    return loadFiles();
  }

  /** The file picked, as the branch read has it, with its lines numbered. */
  async function showTreeFile() {
    const F = V.fs;
    const p = P.files;
    const path = F.sel;
    p.tools.replaceChildren();
    if (!path) {
      p.title.replaceChildren();
      p.box.classList.remove("old");
      return p.box.replaceChildren(el("div", "dm", T("pickTreeFile")));
    }
    const [name, dir] = GitDiff.split(path);
    const sizeTag = el("span", "dv-d");
    U.put(p.title, U.ico("file"), el("b", "dv-n", name), el("span", "dv-d", dir), sizeTag);
    p.title.title = path;
    p.tools.append(
      U.iconBtn("copy", T("copyPath"), () => host.clipboard.write(path).then(() => U.note(T("copied")), U.fail)),
      U.iconBtn("folder", T("showFolder"), () => host.git.open({ repo: repo(), path }).catch(U.fail)),
    );
    const key = `${repo()}|${fsRef()}|${path}`;
    if (F.shown === key && p.box.firstChild) return;
    F.shown = key;
    if (F.entry?.kind === "module") return p.box.replaceChildren(el("div", "dm", T("submodule")));
    p.box.classList.add("old");
    let got;
    try {
      got = await host.git.file({ repo: repo(), ref: fsRef(), path });
    } catch (e) {
      if (F.shown !== key) return;
      p.box.classList.remove("old");
      return p.box.replaceChildren(el("div", "dm warn", e?.message || String(e)));
    }
    if (F.shown !== key) return;
    p.box.classList.remove("old");
    if (got.binary) return p.box.replaceChildren(el("div", "dm", T("binaryFile", { size: size(got.size) })));
    const lines = got.text.split("\n");
    if (lines.length > 1 && lines.at(-1) === "") lines.pop();
    sizeTag.textContent = `${T("linesN", { n: lines.length })} · ${size(got.size)}`;
    const nw = `${String(lines.length).length + 2}ch`;
    const rows = [];
    const draw = (from, to) => {
      for (let i = from; i < to; i++) rows.push(el("div", "fl", el("span", "dn", String(i + 1)), el("span", "dc", lines[i].endsWith("\r") ? lines[i].slice(0, -1) : lines[i])));
    };
    const first = Math.min(lines.length, 5000);
    draw(0, first);
    const notes = [];
    if (got.exact === false) notes.push(el("div", "dm warn fv-n", T("fileNotUtf8")));
    const tail = [];
    if (first < lines.length) {
      const more = U.btn(T("showRest", { n: lines.length - first }), () => {
        rows.length = 0;
        draw(first, lines.length);
        more.replaceWith(...rows);
      }, "sm dmore");
      tail.push(more);
    }
    if (got.cut) tail.push(el("div", "dm warn fv-n", T("fileCut", { size: size(got.size) })));
    p.box.style.setProperty("--nw", nw);
    p.box.replaceChildren(...notes, ...rows, ...tail);
    p.box.scrollTop = 0;
  }

  // ---- Home: the repositories ----
  function drawHome() {
    const rows = S.repos.map((r) => {
      const here = r.id === S.repo;
      const st = here ? S.status : null;
      const meta = [];
      if (r.missing) meta.push(el("span", "rc warn", T("missing")));
      else if (st) {
        meta.push(el("span", "hm-b", U.ico("branch"), Git.branchOf(st)));
        const n = st.files.length + (st.more || 0);
        if (n) meta.push(el("span", "hm-c", T("cardChanged", { n })));
        if (st.ahead) meta.push(el("span", "hm-c", `↑${st.ahead}`));
        if (st.behind) meta.push(el("span", "hm-c", `↓${st.behind}`));
      }
      const row = el(
        "div",
        `hm-r${here ? " here" : ""}`,
        el("span", "hm-i", U.ico("repo")),
        el("div", "hm-t", el("div", "hm-n", el("b", "", r.name), here ? el("span", "rc head", T("homeHere")) : null, ...meta), el("div", "hm-p", r.path)),
        U.iconBtn("dots", T("more"), (e, b) =>
          U.menu(b, [
            { label: T("showFolder"), icon: "folder", disabled: r.missing, run: () => host.git.open({ repo: r.id }).catch(U.fail) },
            { label: T("removeRepo"), icon: "close", run: () => removeRepo(r) },
          ], { right: true }),
        ),
      );
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.title = r.path;
      const open = () => {
        V.home = false;
        if (r.id === S.repo) draw();
        else Git.select(r.id);
      };
      row.addEventListener("click", open);
      row.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.target === row && (e.preventDefault(), open()));
      return row;
    });
    return el(
      "div",
      "hm",
      el("div", "hm-h", el("div", "", el("h2", "", T("homeTitle")), el("p", "", T("homeHint"))), U.btn(T("addRepo"), async () => ((V.home = false), await addRepo(), draw()), "primary", "plus")),
      el("div", "hm-l", ...rows),
    );
  }

  // ---- Changes ----
  const keyOf = (sel) => (sel ? `${sel.staged ? "s" : "w"}:${sel.path}` : "");

  function buildChanges() {
    const msg = el("textarea", "cm-t");
    msg.rows = 3;
    msg.placeholder = T("message");
    msg.setAttribute("aria-label", T("message"));
    msg.spellcheck = false;
    msg.title = T("commitHint");
    const commit = U.btn(T("commit"), doCommit, "primary cm-b");
    const amend = el("input");
    amend.type = "checkbox";
    amend.addEventListener("change", async () => {
      V.amend = amend.checked;
      if (V.amend && !msg.value.trim()) {
        const last = await host.git.show({ repo: repo(), commit: "HEAD" }).catch(() => null);
        if (last && V.amend && !msg.value.trim()) msg.value = last.message;
      }
      drawChanges();
    });
    const more = U.iconBtn("dots", T("more"), (e, b) => {
      const { unstaged } = Git.lists(S.status);
      U.menu(b, [
        { label: T("stashSave"), icon: "stash", disabled: !S.status?.files?.length, run: stashSave },
        { label: T("discardAll"), icon: "undo", danger: true, disabled: !unstaged.length, run: discardAll },
      ], { right: true });
    });
    msg.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.preventDefault(), doCommit());
    });
    msg.addEventListener("input", () => drawCommit());
    const banner = el("div", "cb");
    const lists = el("div", "cl-lists");
    lists.setAttribute("role", "listbox");
    U.listKeys(lists, ".fr");
    const v = newViewer();
    const side = el("aside", "cl", el("div", "cm", msg, el("div", "cm-r", commit, el("label", "cm-a", amend, el("span", "", T("amendShort"))), el("span", "g-grow"), more)), banner, lists);
    side.querySelector(".cm-a").title = T("amend");
    return { node: el("div", "cols", side, v.node), msg, commit, amend, banner, lists, v };
  }

  function drawCommit() {
    const c = P.changes;
    const { staged, unstaged, conflicts } = Git.lists(S.status);
    c.commit.textContent = staged.length ? T("commitN", { n: staged.length }) : unstaged.length && !V.amend ? T("commitAll") : T("commit");
    c.commit.disabled = !!S.busy || conflicts.length > 0 || (!V.amend && !staged.length && !unstaged.length);
    c.amend.checked = V.amend;
  }

  function fileTarget(f, staged) {
    const untracked = f.x === "?";
    const paths = f.orig ? [f.orig, f.path] : [f.path];
    const letter = f.conflict ? "U" : staged ? f.x : untracked ? "?" : f.y;
    const hunk = (to, reverse) => (file, h) => host.git.apply({ repo: repo(), patch: GitDiff.hunkPatch(file, h), to, reverse });
    const t = {
      key: `${staged ? "s" : "w"}:${f.path}`,
      file: f,
      letter,
      load: (o) => host.git.diff({ repo: repo(), of: untracked ? "untracked" : staged ? "index" : "work", paths: untracked ? [f.path] : paths, ...o }),
    };
    if (f.conflict) return t;
    if (staged) {
      t.buttons = [U.btn(T("unstage"), () => unstage([f]), "sm", "minus")];
      // A hunk goes back out of what is staged; with the whole file shown, a hunk is the file.
      t.hunkActions = (file, h) => [{ label: T("unstageHunk"), run: () => op(null, () => hunk("index", true)(file, h)) }];
    } else {
      t.buttons = [U.btn(T("discard"), () => discard([f]), "sm quiet", "undo"), U.btn(T("stage"), () => stage([f]), "sm", "plus")];
      if (!untracked) {
        t.hunkActions = (file, h) => [
          { label: T("discardHunk"), danger: true, run: async () => (await U.ask(T("discardHunkQ", { name: f.path }), { ok: T("discardOk"), danger: true })) && op(null, () => hunk("work", true)(file, h)) },
          { label: T("stageHunk"), run: () => op(null, () => hunk("index", false)(file, h)) },
        ];
      }
    }
    return t;
  }

  const stage = (files) => op(null, (id) => host.git.stage({ repo: id, paths: files.map((f) => f.path) }));
  const unstage = (files) => op(null, (id) => host.git.unstage({ repo: id, paths: files.flatMap((f) => (f.orig ? [f.orig, f.path] : [f.path])) }));
  async function discard(files) {
    const [one] = files;
    const q = files.length === 1 ? T(one.x === "?" ? "deleteQ" : "discardQ", { name: one.path }) : T("discardAllQ", { n: files.filter((f) => f.x !== "?").length, m: files.filter((f) => f.x === "?").length });
    if (!(await U.ask(q, { ok: T("discardOk"), danger: true }))) return;
    op(null, (id) => host.git.discard({ repo: id, paths: files.filter((f) => f.x !== "?").map((f) => f.path), untracked: files.filter((f) => f.x === "?").map((f) => f.path) }));
  }
  const discardAll = () => discard(Git.lists(S.status).unstaged);

  async function doCommit() {
    const c = P.changes;
    const message = c.msg.value.trim();
    if (c.commit.disabled) return;
    if (!message && !V.amend) {
      U.note(T("needMessage"), "err");
      return c.msg.focus();
    }
    const { staged } = Git.lists(S.status);
    const amend = V.amend;
    const done = await op(T("commit"), async (id) => {
      if (!staged.length && !amend) await host.git.stage({ repo: id, all: true });
      return host.git.commit({ repo: id, message, amend });
    }, (r) => T("committed", { id: r.id }));
    if (!done) return;
    c.msg.value = "";
    V.amend = false;
    stale();
    drawChanges();
  }

  async function stashSave() {
    const a = await U.ask(T("stashSave").replace("…", ""), { ok: T("stashOk"), input: { label: T("stashMessage"), required: false }, check: { label: T("stashUntracked"), value: true } });
    if (!a) return;
    if (await op(null, (id) => host.git.stash({ repo: id, do: "save", message: a.value, untracked: a.checked }), T("stashed"))) stale();
  }

  function drawChanges() {
    const c = P.changes;
    const st = S.status;
    const { conflicts, staged, unstaged } = Git.lists(st);
    drawCommit();

    // What is under way and waits for the user.
    if (st?.doing) {
      c.banner.replaceChildren(
        el("div", "cb-t", U.ico("warn"), el("b", "", T("doing", { what: st.doing })), el("span", "", T("doingHint"))),
        el("div", "cb-a", U.btn(T("doAbort"), () => op(null, (id) => host.git.act({ repo: id, do: "abort" })).then(stale), "sm"), U.btn(T("doContinue"), () => op(null, (id) => host.git.act({ repo: id, do: "continue" })).then(stale), "sm primary")),
      );
    } else c.banner.replaceChildren();
    c.banner.hidden = !st?.doing;

    // The file picked, where it is now: staged or not, or the first of the lists when it is gone.
    const has = (list, sel) => !!sel && list.some((f) => f.path === sel.path);
    if (V.sel && !(V.sel.staged ? has(staged, V.sel) : has(unstaged, V.sel) || has(conflicts, V.sel))) {
      V.sel = has(staged, V.sel) ? { path: V.sel.path, staged: true } : has(unstaged, V.sel) ? { path: V.sel.path, staged: false } : null;
    }
    if (!V.sel) {
      const first = conflicts[0] || unstaged[0];
      V.sel = first ? { path: first.path, staged: false } : staged[0] ? { path: staged[0].path, staged: true } : null;
    }
    const pick = (stagedSide) => (f) => {
      V.sel = { path: f.path, staged: stagedSide };
      drawChanges();
    };
    const row = (f, stagedSide, letter, actions) => U.fileRow(f, { letter, actions, key: keyOf({ path: f.path, staged: stagedSide }), selected: keyOf(V.sel) === keyOf({ path: f.path, staged: stagedSide }), onPick: pick(stagedSide) });
    const section = (title, n, tools, rows) => (n ? [el("div", "cs", el("span", "cs-t", title), el("span", "cs-n", String(n)), el("span", "g-grow"), ...tools), ...rows] : []);
    const out = [
      ...section(T("conflicts"), conflicts.length, [], conflicts.map((f) => row(f, false, "U", [U.iconBtn("plus", T("stage"), () => stage([f]))]))),
      ...section(T("staged"), staged.length, [U.iconBtn("minus", T("unstageAll"), () => op(null, (id) => host.git.unstage({ repo: id, all: true })))], staged.map((f) => row(f, true, f.x, [U.iconBtn("minus", T("unstage"), () => unstage([f]))]))),
      ...section(
        T("unstaged"),
        unstaged.length,
        [U.iconBtn("plus", T("stageAll"), () => op(null, (id) => host.git.stage({ repo: id, all: true })))],
        unstaged.map((f) => row(f, false, f.x === "?" ? "?" : f.y, [U.iconBtn("undo", T("discard"), () => discard([f])), U.iconBtn("plus", T("stage"), () => stage([f]))])),
      ),
    ];
    if (st?.more) out.push(el("div", "cl-more", T("moreFiles", { n: st.more })));
    if (!out.length) out.push(el("div", "g-empty small", el("div", "g-empty-icon", U.ico("check")), el("h2", "", T("clean")), el("p", "", T("cleanHint"))));
    const top = c.lists.scrollTop;
    host.ui.keepFocus(c.lists, () => c.lists.replaceChildren(...out));
    c.lists.scrollTop = top;

    const f = V.sel && (V.sel.staged ? staged : [...conflicts, ...unstaged]).find((x) => x.path === V.sel.path);
    c.v.show(f ? fileTarget(f, V.sel.staged) : null, { quiet: true });
  }

  // ---- History ----
  /**
   * Where each commit stands in the graph. `lanes` holds, lane by lane, the commit each line is
   * going down to; it is kept between pages. A row: the commit's lane (`col`), the lanes whose
   * lines end at it (`tops`), those that pass by (`passes`), and the lanes its parents go on in
   * (`bottoms`).
   */
  function graph(commits, lanes) {
    const rows = [];
    for (const c of commits) {
      let col = lanes.indexOf(c.id);
      const fresh = col < 0;
      if (fresh) {
        col = lanes.indexOf(null);
        if (col < 0) col = lanes.length;
      }
      const tops = [];
      const passes = [];
      lanes.forEach((id, j) => {
        if (id == null) return;
        if (id === c.id) (tops.push(j), (lanes[j] = null));
        else passes.push(j);
      });
      const bottoms = [];
      c.parents.forEach((p, k) => {
        let j = lanes.indexOf(p);
        if (j < 0) {
          j = k === 0 && lanes[col] == null ? col : lanes.indexOf(null);
          if (j < 0) j = lanes.length;
          lanes[j] = p;
        }
        bottoms.push(j);
      });
      while (lanes.length && lanes.at(-1) == null) lanes.pop();
      rows.push({ col, tops, passes, bottoms, width: Math.max(col, ...tops, ...passes, ...bottoms) + 1 });
    }
    return rows;
  }

  const LANE = 12;
  const ROW = 44;
  const SVGNS = "http://www.w3.org/2000/svg";
  function graphCell(g, lanes) {
    const w = Math.min(lanes, 9) * LANE + 8;
    const s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("class", "cg");
    s.setAttribute("width", String(w));
    s.setAttribute("height", String(ROW));
    s.setAttribute("viewBox", `0 0 ${w} ${ROW}`);
    const x = (j) => j * LANE + 9;
    const mid = ROW / 2;
    const line = (d, lane) => {
      const p = document.createElementNS(SVGNS, "path");
      p.setAttribute("d", d);
      p.setAttribute("class", `cg-l c${lane % 6}`);
      s.append(p);
    };
    for (const j of g.passes) line(`M${x(j)} 0V${ROW}`, j);
    for (const j of g.tops) line(j === g.col ? `M${x(j)} 0V${mid}` : `M${x(j)} 0C${x(j)} ${mid * 0.7} ${x(g.col)} ${mid * 0.4} ${x(g.col)} ${mid}`, j);
    for (const j of g.bottoms) line(j === g.col ? `M${x(j)} ${mid}V${ROW}` : `M${x(g.col)} ${mid}C${x(g.col)} ${mid * 1.6} ${x(j)} ${mid * 1.3} ${x(j)} ${ROW}`, j);
    const dot = document.createElementNS(SVGNS, "circle");
    dot.setAttribute("cx", String(x(g.col)));
    dot.setAttribute("cy", String(mid));
    dot.setAttribute("r", "3.5");
    dot.setAttribute("class", `cg-d c${g.col % 6}`);
    s.append(dot);
    return s;
  }

  /** A branch or a tag on a commit, as a small tag: `HEAD -> dev` is the branch in front. */
  function refChip(r) {
    const head = r.startsWith("HEAD -> ");
    const tag = r.startsWith("tag: ");
    const name = head ? r.slice(8) : tag ? r.slice(5) : r;
    if (name === "HEAD") return el("span", "rc head", "HEAD");
    return el("span", `rc${head ? " head" : tag ? " tag" : name.includes("/") ? " remote" : ""}`, name);
  }

  function commitRow(c, g, lanes, selected, onPick) {
    const row = el(
      "div",
      "cr",
      g ? graphCell(g, lanes) : null,
      el("div", "cr-b", el("div", "cr-s", ...c.refs.slice(0, 3).map(refChip), c.refs.length > 3 ? el("span", "rc", `+${c.refs.length - 3}`) : null, el("span", "cr-t", c.subject)), el("div", "cr-m", el("span", "", c.author), el("span", "", U.rel(c.time)), el("span", "mono", c.id.slice(0, 7)))),
    );
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(selected));
    row.tabIndex = selected ? 0 : -1;
    row.dataset.key = c.id;
    row.title = `${c.subject}\n${c.author} · ${U.when(c.time)}`;
    row.addEventListener("click", () => onPick(c));
    return row;
  }

  function buildHistory() {
    const find = el("input", "hs-f");
    find.type = "search";
    find.placeholder = T("search");
    find.setAttribute("aria-label", T("search"));
    let typing = 0;
    find.addEventListener("input", () => {
      clearTimeout(typing);
      typing = setTimeout(() => ((V.hist.search = find.value.trim()), loadHistory(true)), 250);
    });
    const seg = el("div", "g-seg");
    for (const [all, label] of [[false, T("thisBranch")], [true, T("allBranches")]]) {
      const b = el("button", "", label);
      b.type = "button";
      b.dataset.all = String(all);
      b.addEventListener("click", () => ((V.hist.all = all), loadHistory(true)));
      seg.append(b);
    }
    const list = el("div", "hs-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".cr");
    const info = el("div", "ci");
    const rv = review();
    const detail = el("div", "hd", info, rv.node);
    return { node: el("div", "cols", el("aside", "hs", el("div", "hs-h two", find, seg), list), detail), seg, list, info, rv, detail };
  }

  async function loadHistory(reset) {
    const H = V.hist;
    if (H.loading && !reset) return;
    H.loading = true;
    const asked = `${repo()}|${H.all}|${H.search}|${++H.turn}`;
    H.asked = asked;
    // The list that is there stays until the new one came: a reading never blanks it.
    if (!H.commits.length) drawHistory();
    let r = null;
    try {
      r = await host.git.log({ repo: repo(), all: H.all, search: H.search || undefined, skip: reset ? 0 : H.commits.length, limit: 100 });
    } catch (e) {
      U.fail(e);
    }
    if (H.asked !== asked) return;
    H.loading = false;
    H.loaded = true;
    if (r) {
      if (reset) Object.assign(H, { commits: [], rows: [], lanes: [] });
      // A search shows commits that are not each other's parents: no graph to draw.
      if (!H.search) H.rows.push(...graph(r.commits, H.lanes));
      H.commits.push(...r.commits);
      H.more = r.more;
    }
    if (!H.commits.some((c) => c.id === H.sel)) H.sel = H.commits[0]?.id ?? null;
    drawHistory();
    showCommit();
  }

  function drawHistory() {
    const H = V.hist;
    const h = P.history;
    for (const b of h.seg.children) b.setAttribute("aria-pressed", String(b.dataset.all === String(H.all)));
    const lanes = H.rows.reduce((n, g) => Math.max(n, g.width), 1);
    const rows = H.commits.map((c, i) => commitRow(c, H.rows[i], lanes, c.id === H.sel, (x) => ((H.sel = x.id), drawHistory(), showCommit())));
    if (H.more) rows.push(U.btn(T("loadMore"), () => loadHistory(false), "hs-more"));
    if (!rows.length) rows.push(el("div", "dm", H.loading ? T("loading") : T("noHistory")));
    const top = h.list.scrollTop;
    host.ui.keepFocus(h.list, () => h.list.replaceChildren(...rows));
    h.list.scrollTop = top;
  }

  /** The head of a commit's detail: its message, who and when, its id, and what can be done with it. */
  function commitInfo(box, c, items) {
    const [subject, ...rest] = c.message.split("\n");
    const body = rest.join("\n").trim();
    const id = U.btn(c.id.slice(0, 10), () => host.clipboard.write(c.id).then(() => U.note(T("copied")), U.fail), "xs mono", "copy");
    id.title = T("copyId");
    U.put(
      box,
      el("div", "ci-h", Object.assign(el("h2", "ci-s", subject), { title: subject }), items ? U.iconBtn("dots", T("more"), (e, b) => U.menu(b, items, { right: true })) : null),
      body ? el("pre", "ci-b", body) : null,
      el("div", "ci-m", el("b", "", c.author), el("span", "", U.when(c.time)), id, c.parents.length > 1 ? el("span", "rc", T("mergeCommit")) : null, ...c.refs.map(refChip)),
    );
  }

  async function showCommit() {
    const H = V.hist;
    const h = P.history;
    const id = H.sel;
    h.detail.hidden = !id;
    if (!id) return;
    if (H.detail?.id === id) return;
    let c = null;
    try {
      c = await host.git.show({ repo: repo(), commit: id });
    } catch (e) {
      U.fail(e);
    }
    if (H.sel !== id || !c) return;
    H.detail = c;
    const branch = S.status?.branch;
    const short = c.id.slice(0, 7);
    const act = (what, more) => () => op(null, (rid) => host.git.act({ repo: rid, do: what, ref: c.id, ...more })).then((ok) => ok && stale());
    commitInfo(h.info, c, [
      { label: T("copyId"), icon: "copy", run: () => host.clipboard.write(c.id).then(() => U.note(T("copied")), U.fail) },
      { label: T("branchHere"), icon: "branch", run: () => newBranch(c.id) },
      { label: T("checkoutCommit"), run: () => checkout({ name: c.id, kind: "tag" }) },
      "-",
      { label: T("cherryPick", { branch: branch || "HEAD" }), run: act("cherry-pick") },
      { label: T("revert"), run: act("revert") },
      branch && {
        label: T("resetTo", { branch }),
        danger: true,
        run: async () => {
          const a = await U.ask(T("resetQ", { branch, id: short }), { ok: T("resetKeep"), also: { label: T("resetHard"), danger: true } });
          if (!a) return;
          if (!a.also) return act("reset", { mode: "mixed" })();
          if (await U.ask(T("resetHardQ", { branch, id: short }), { ok: T("resetOk"), danger: true })) act("reset", { mode: "hard" })();
        },
      },
    ]);
    h.rv.set(c.files, (f) => changeTarget(`c:${c.id}`, f, { of: "commit", commit: c.id }));
  }

  // ---- Branches ----
  function buildBranches() {
    const find = el("input", "hs-f");
    find.type = "search";
    find.placeholder = T("findBranch");
    find.setAttribute("aria-label", T("findBranch"));
    find.addEventListener("input", () => ((V.br.filter = find.value.trim().toLowerCase()), drawBranches()));
    const list = el("div", "hs-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".br");
    const head = el("div", "bh");
    const body = el("div", "bb");
    const rv = review();
    const commits = el("div", "bc");
    return { node: el("div", "cols", el("aside", "hs", el("div", "hs-h", find, U.btn(T("newBranch"), () => newBranch(null), "sm", "plus")), list), el("div", "hd", head, body)), list, head, body, rv, commits };
  }

  async function loadBranches(force) {
    await branches(force);
    const B = V.br;
    if (!B.list.some((b) => b.name === B.sel)) B.sel = (B.list.find((b) => b.current) || B.list[0])?.name ?? null;
    drawBranches();
    showBranch();
  }

  function drawBranches() {
    const B = V.br;
    const b = P.branches;
    const hit = (B.list || []).filter((x) => !B.filter || x.name.toLowerCase().includes(B.filter));
    const out = [];
    for (const kind of ["local", "remote", "tag"]) {
      const of = hit.filter((x) => x.kind === kind);
      if (!of.length) continue;
      out.push(el("div", "cs", el("span", "cs-t", T(kind === "tag" ? "tags" : kind)), el("span", "cs-n", String(of.length))));
      for (const x of of.slice(0, 300)) {
        const row = el(
          "div",
          "br",
          U.ico(kind === "tag" ? "tag" : kind === "remote" ? "cloud" : "branch"),
          el("span", "br-n", x.name),
          x.current ? el("span", "rc head", T("current")) : null,
          x.gone ? el("span", "rc warn", T("gone")) : null,
          x.behind ? el("span", "br-c", `↓${x.behind}`) : null,
          x.ahead ? el("span", "br-c", `↑${x.ahead}`) : null,
          el("span", "br-t", U.rel(x.time)),
        );
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(x.name === B.sel));
        row.tabIndex = x.name === B.sel ? 0 : -1;
        row.dataset.key = x.name;
        row.title = `${x.name}\n${x.subject}\n${x.author} · ${U.when(x.time)}`;
        row.addEventListener("click", () => ((B.sel = x.name), (B.base = null), drawBranches(), showBranch()));
        row.addEventListener("dblclick", () => !x.current && checkout(x));
        out.push(row);
      }
    }
    if (!out.length) out.push(el("div", "dm", B.list ? T("noBranches") : T("loading")));
    const top = b.list.scrollTop;
    host.ui.keepFocus(b.list, () => b.list.replaceChildren(...out));
    b.list.scrollTop = top;
  }

  /** What a branch is compared with when the user named nothing: the branch in front; for that one, its upstream. */
  function baseFor(x) {
    const B = V.br;
    if (B.base && B.list.some((b) => b.name === B.base)) return B.base;
    const cur = B.list.find((b) => b.current);
    if (!x.current) return cur?.name || null;
    if (x.upstream && !x.gone) return x.upstream;
    return B.list.find((b) => b.kind === "local" && !b.current && /^(main|master|dev|develop)$/.test(b.name))?.name || null;
  }

  async function showBranch() {
    const B = V.br;
    const b = P.branches;
    const x = (B.list || []).find((y) => y.name === B.sel);
    if (!x) return (b.head.replaceChildren(), b.body.replaceChildren(el("div", "dm", T("pickBranch", { base: Git.branchOf(S.status) }))));
    const cur = B.list.find((y) => y.current);
    const curName = cur?.name || "HEAD";
    const base = baseFor(x);
    const acts = [];
    const after = (ok) => ok && stale();
    if (!x.current) acts.push(U.btn(T("checkout"), () => checkout(x), "sm primary"));
    if (!x.current && cur) acts.push(U.btn(T("mergeInto", { branch: curName }), () => op(null, (id) => host.git.act({ repo: id, do: "merge", ref: x.name }), said(T("mergeCommit"))).then(after), "sm"));
    const items = [
      !x.current && cur && { label: T("rebaseOnto", { branch: curName }), run: () => op(null, (id) => host.git.act({ repo: id, do: "rebase", ref: x.name })).then(after) },
      { label: T("browseBranch"), icon: "file", run: () => ((V.fs.side = "files"), browse(x.current ? null : x.name), setTab("files")) },
      { label: T("newBranchFrom", { from: x.name }), icon: "plus", run: () => newBranch(x.name) },
      x.kind === "local" && {
        label: T("rename"),
        run: async () => {
          const a = await U.ask(T("renameTo", { name: x.name }), { ok: T("renameOk"), input: { label: T("branchName"), value: x.name } });
          if (a?.value && a.value !== x.name) op(null, (id) => host.git.branch({ repo: id, do: "rename", name: x.name, to: a.value })).then((ok) => ok && ((B.sel = a.value), stale()));
        },
      },
      x.kind !== "tag" && !x.current && "-",
      x.kind === "local" && !x.current && { label: T("deleteBranch"), danger: true, run: () => deleteBranch(x) },
      x.kind === "remote" && {
        label: T("deleteBranch"),
        danger: true,
        run: async () => (await U.ask(T("deleteRemoteQ", { name: x.name }), { ok: T("deleteOk"), danger: true })) && op(null, (id) => host.git.branch({ repo: id, do: "deleteRemote", name: x.name })).then(after),
      },
    ];
    acts.push(U.iconBtn("dots", T("more"), (e, btn) => U.menu(btn, items, { right: true })));
    b.head.replaceChildren(
      el("div", "bh-t", U.ico(x.kind === "tag" ? "tag" : x.kind === "remote" ? "cloud" : "branch"), el("h2", "", x.name), x.current ? el("span", "rc head", T("current")) : null, el("span", "g-grow"), ...acts),
      el("div", "bh-m", el("span", "", x.subject), el("span", "", `${x.author} · ${U.rel(x.time)}`), x.upstream ? el("span", "", `→ ${x.upstream}${x.ahead ? ` ↑${x.ahead}` : ""}${x.behind ? ` ↓${x.behind}` : ""}`) : null),
    );
    if (!base) return b.body.replaceChildren(el("div", "dm", T("noUpstream")));

    // The comparison's own bar: against which branch, how, and files or commits.
    const pick = el("select", "bp");
    pick.setAttribute("aria-label", T("base"));
    for (const y of B.list.filter((z) => z.kind !== "tag" && z.name !== x.name)) {
      const o = el("option", "", y.name);
      o.value = y.name;
      o.selected = y.name === base;
      pick.append(o);
    }
    pick.addEventListener("change", () => ((B.base = pick.value), showBranch()));
    const seg = (pairs, value, set) => {
      const s = el("div", "g-seg");
      for (const [v, label, hint] of pairs) {
        const bt = el("button", "", label);
        bt.type = "button";
        bt.title = hint || "";
        bt.setAttribute("aria-pressed", String(v === value));
        bt.addEventListener("click", () => (set(v), showBranch()));
        s.append(bt);
      }
      return s;
    };
    const sum = el("span", "bx-s", T("loading"));
    const bar = el(
      "div",
      "bx",
      el("span", "bx-l", T("compareHead", { head: x.name, base: "" })),
      pick,
      sum,
      el("span", "g-grow"),
      seg([[true, T("sincePart"), T("sincePartHint")], [false, T("direct")]], B.mergeBase, (v) => (B.mergeBase = v)),
      seg([["files", T("filesTab")], ["commits", T("commitsTab")]], B.part, (v) => (B.part = v)),
    );
    const asked = `${repo()}|${x.name}|${base}|${B.mergeBase}|${B.part}`;
    B.asked = asked;
    // The bar at once; what is under it when git has answered, so a pick never blanks the pane.
    if (b.body.firstChild?.classList?.contains("bx")) b.body.firstChild.replaceWith(bar);
    else b.body.replaceChildren(bar);
    let cmp = null;
    let log = null;
    try {
      [cmp, log] = await Promise.all([
        host.git.compare({ repo: repo(), base, head: x.name, mergeBase: B.mergeBase }),
        B.part === "commits" ? host.git.log({ repo: repo(), base, ref: x.name, limit: 200 }) : null,
      ]);
    } catch (e) {
      if (B.asked === asked) b.body.replaceChildren(bar, el("div", "dm warn", e?.message || String(e)));
      return;
    }
    if (B.asked !== asked) return;
    sum.textContent = !cmp.ahead && !cmp.behind ? T("cmpSame") : [cmp.ahead ? T("cmpAhead", { n: cmp.ahead }) : "", cmp.behind ? T("cmpBehind", { n: cmp.behind }) : ""].filter(Boolean).join(" · ");
    if (B.part === "commits") {
      const rows = (log?.commits || []).map((c) => commitRow(c, null, 0, false, () => ((V.hist.sel = c.id), (V.hist.detail = null), (V.hist.all = true), setTab("history"))));
      b.commits.replaceChildren(...(rows.length ? rows : [el("div", "dm", T("cmpSame"))]));
      b.body.replaceChildren(bar, b.commits);
    } else {
      b.body.replaceChildren(bar, b.rv.node);
      b.rv.set(cmp.files, (f) => changeTarget(`r:${base}:${x.name}:${B.mergeBase}`, f, { of: "range", base, head: x.name, mergeBase: B.mergeBase }));
    }
  }

  async function deleteBranch(x) {
    if (!(await U.ask(T("deleteBranchQ", { name: x.name }), { ok: T("deleteOk"), danger: true }))) return;
    try {
      await Git.run(null, (id) => host.git.branch({ repo: id, do: "delete", name: x.name }));
    } catch (e) {
      // Git keeps a branch whose commits are nowhere else, unless told twice.
      if (!/not fully merged/i.test(e?.message || "")) return U.fail(e);
      if (!(await U.ask(T("deleteForceQ", { name: x.name }), { ok: T("deleteOk"), danger: true }))) return;
      if (!(await op(null, (id) => host.git.branch({ repo: id, do: "delete", name: x.name, force: true })))) return;
    }
    stale();
  }

  // ---- Stashes ----
  function buildStashes() {
    const list = el("div", "hs-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".cr");
    const head = el("div", "bh");
    const rv = review();
    const detail = el("div", "hd", head, rv.node);
    return { node: el("div", "cols", el("aside", "hs", list), detail), list, head, rv, detail };
  }

  async function loadStashes() {
    const Z = V.st;
    const id = repo();
    try {
      const list = (await host.git.stash({ repo: id, do: "list" })).stashes || [];
      // Another repository was put in front meanwhile: its stashes are not these.
      if (id !== repo()) return;
      Z.list = list;
    } catch (e) {
      U.fail(e);
      Z.list = Z.list || [];
    }
    if (!Z.list.some((s) => s.index === Z.sel)) Z.sel = Z.list[0]?.index ?? null;
    drawStashes();
  }

  function drawStashes() {
    const Z = V.st;
    const z = P.stashes;
    const rows = (Z.list || []).map((s) => {
      const row = el("div", "cr", el("div", "cr-b", el("div", "cr-s", el("span", "", s.message)), el("div", "cr-m", el("span", "mono", `stash@{${s.index}}`), el("span", "", U.rel(s.time)))));
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(s.index === Z.sel));
      row.tabIndex = s.index === Z.sel ? 0 : -1;
      row.dataset.key = String(s.index);
      row.addEventListener("click", () => ((Z.sel = s.index), drawStashes()));
      return row;
    });
    if (!rows.length) rows.push(el("div", "g-empty small", el("div", "g-empty-icon", U.ico("stash")), el("h2", "", T("noStashes")), el("p", "", T("noStashesHint"))));
    z.list.replaceChildren(...rows);
    const s = (Z.list || []).find((y) => y.index === Z.sel);
    z.detail.hidden = !s;
    if (!s) return;
    const ref = `stash@{${s.index}}`;
    // By its number, while that number still names this stash (`oid`): one pushed from a terminal
    // meanwhile moves the numbers.
    const act = (what, done) => () => op(null, (id) => host.git.stash({ repo: id, do: what, index: s.index, oid: s.oid }), done && said(done)).then((ok) => ok && stale());
    z.head.replaceChildren(
      el(
        "div",
        "bh-t",
        U.ico("stash"),
        el("h2", "", s.message),
        el("span", "g-grow"),
        U.btn(T("stashPop"), act("pop"), "sm primary"),
        U.btn(T("stashApply"), act("apply"), "sm"),
        U.btn(T("stashDrop"), async () => (await U.ask(T("stashDropQ"), { ok: T("deleteOk"), danger: true })) && act("drop")(), "sm quiet"),
      ),
      el("div", "bh-m", el("span", "mono", ref), el("span", "", U.when(s.time))),
    );
    const key = `${repo()}|${s.index}|${s.time}`;
    if (Z.shown === key) return;
    Z.shown = key;
    // Its new files too (`untracked`, kept in its third parent): without them a stash of new files
    // alone showed nothing, and looked safe to drop.
    host.git.show({ repo: repo(), commit: ref, stash: true }).then((c) => {
      if (Z.shown !== key) return;
      const fresh = new Set((c.untracked || []).map((f) => f.path));
      const files = [...(c.files || []), ...(c.untracked || [])];
      z.rv.set(files, (f) => (fresh.has(f.path) && !(c.files || []).includes(f) ? changeTarget(`s:${key}:new`, f, { of: "commit", commit: `${ref}^3` }) : changeTarget(`s:${key}`, f, { of: "commit", commit: ref })));
    }, U.fail);
  }

  // ---- The screen whole ----
  /** HEAD moved, or a branch or a stash came or went: the lists that are not on screen are read when they are. */
  function stale() {
    // The branch checked out moved: its files are read again; a branch picked by name too, as a
    // commit, a fetch or a pull may have moved it.
    resetFiles(true);
    V.fs.shown = null;
    V.br.list = null;
    V.hist.loaded = false;
    V.hist.detail = null;
    V.st.list = null;
    V.st.shown = null;
    openTab();
  }

  function reloadAll() {
    stale();
    return Git.load();
  }

  /** Reads what the tab in front shows, unless it is read already. */
  function openTab() {
    if (!S.status || V.home) return;
    if (V.tab === "files") loadFiles();
    if (V.tab === "files" && V.fs.side === "branches" && !V.br.list) branches().then(drawFiles);
    if (V.tab === "history" && !V.hist.loaded && !V.hist.loading) loadHistory(true);
    if (V.tab === "branches") V.br.list ? (drawBranches(), showBranch()) : loadBranches(true);
    if (V.tab === "stashes") V.st.list ? drawStashes() : loadStashes();
  }

  function setTab(tab) {
    V.tab = tab;
    host.storage.set("tab", tab).catch(() => {});
    draw();
    openTab();
  }

  /** The screen in place of its tabs: no git, no repository, a folder that is gone, a first reading. */
  function blank() {
    const add = () => U.btn(T("addRepo"), addRepo, "primary", "plus");
    const empty = (icon, title, text, ...actions) => el("div", "g-empty", el("div", "g-empty-icon", U.ico(icon)), el("h2", "", title), el("p", "", text), el("div", "g-empty-actions", ...actions));
    if (!S.ready) return el("div", "dm", T("loading"));
    if (!S.git) return empty("warn", T("noGit"), T("noGitHint"), U.btn(T("getGit"), () => host.openUrl("https://git-scm.com/download/win").catch(() => {}), "primary"));
    if (V.home && S.repos.length) return drawHome();
    const r = Git.current();
    if (!r) return empty("repo", T("noRepos"), T("noReposHint"), add());
    if (r.missing) return empty("warn", T("missing"), r.path, U.btn(T("removeRepo"), () => removeRepo(r)), add());
    if (!S.status) return S.error ? empty("warn", T("failed"), S.error.message || String(S.error), U.btn(T("refresh"), reloadAll)) : el("div", "dm", T("loading"));
    return null;
  }

  function draw() {
    drawHead();
    const b = blank();
    P.blank.hidden = !b;
    P.blank.replaceChildren(...(b ? [b] : []));
    for (const t of TABS) P[t].node.hidden = !!b || t !== V.tab;
    if (b) return;
    if (V.tab === "changes") drawChanges();
  }

  /** The status changed, or something started or ended. */
  function changed() {
    const st = S.status;
    const now = st ? `${S.repo}|${st.oid}|${st.branch}|${st.stashes}` : "";
    const moved = now !== seen;
    const other = seen.split("|")[0] !== String(S.repo);
    seen = now;
    if (other) {
      // Another repository: nothing of the one before is kept.
      Object.assign(V.hist, { commits: [], rows: [], lanes: [], more: false, loaded: false, sel: null, detail: null, search: "" });
      Object.assign(V.br, { list: null, sel: null, base: null });
      Object.assign(V.st, { list: null, sel: null, shown: null });
      V.fs.ref = null;
      V.fs.shown = null;
      resetFiles(false);
      V.sel = null;
      // Nor on screen: a pane never shows one repository's file under another's name.
      P.changes.v.show(null);
      P.files.list.replaceChildren();
      P.files.box.replaceChildren();
      for (const t of [P.history, P.stashes]) (t.list.replaceChildren(), (t.detail.hidden = true));
      for (const t of [P.history, P.branches, P.stashes]) t.rv.set([], () => null);
      P.branches.list.replaceChildren();
      P.branches.head.replaceChildren();
      P.branches.body.replaceChildren();
    }
    draw();
    if (moved && st) stale();
  }

  function tick() {
    if (host.visible === false || document.hidden || S.busy) return;
    Git.refresh();
    // A file edited again changes no status, but its diff.
    if (V.tab === "changes" && P.changes.v.target && P.blank.hidden) P.changes.v.again({ quiet: true });
  }

  function mount(node) {
    root = node;
    const homeBtn = U.iconBtn("home", T("home"), () => {
      V.home = !V.home;
      draw();
      openTab();
    }, "gh-home");
    const repoBtn = el("button", "gh-b");
    repoBtn.type = "button";
    repoBtn.addEventListener("click", (e) => repoMenu(e, repoBtn));
    const branchBtn = el("button", "gh-b");
    branchBtn.type = "button";
    branchBtn.addEventListener("click", (e) => branchMenu(e, branchBtn));
    const tabs = el("nav", "g-tabs gh-tabs");
    tabs.setAttribute("role", "tablist");
    const counts = {};
    for (const t of TABS) {
      counts[t] = el("span", "gh-n");
      const b = el("button", "g-tab", T(`tab${t[0].toUpperCase()}${t.slice(1)}`), counts[t]);
      b.type = "button";
      b.dataset.tab = t;
      b.setAttribute("role", "tab");
      b.addEventListener("click", () => setTab(t));
      tabs.append(b);
    }
    const sync = el("div", "gh-sync");
    const notes = el("div", "gnotes");
    U.mountNotes(notes);
    P = { home: homeBtn, files: buildFiles(), repo: repoBtn, branch: branchBtn, sync, tabs, counts, blank: el("div", "gblank"), changes: buildChanges(), history: buildHistory(), branches: buildBranches(), stashes: buildStashes() };
    root.replaceChildren(el("div", "gs", el("header", "gh", homeBtn, repoBtn, branchBtn, sync, el("span", "g-grow"), tabs), el("div", "gb", P.blank, ...TABS.map((t) => P[t].node)), notes));
    Git.on(changed);
    // The host's clock, which stops while nobody sees the screen: every third second.
    let beat = 0;
    host.onTick("second", () => ++beat % (POLL / 1000) === 0 && tick());
    host.onVisibility?.((v) => v && tick());
    Promise.all([host.storage.get("view").catch(() => null), host.storage.get("tab").catch(() => null)]).then(([view, tab]) => {
      if (view && typeof view.split === "boolean") V.split = view.split;
      if (TABS.includes(tab)) V.tab = tab;
      draw();
      openTab();
    });
    draw();
  }

  /** What a click does, for the tests (the dev host's DOM runs no listeners). */
  const act = {
    tab: setTab,
    home: (on) => ((V.home = on), draw(), openTab()),
    open: (path) => toggleDir(path),
    pick: (path) => pickTreeFile(path, null),
    side: (side) => ((V.fs.side = side), drawFiles(), side === "branches" ? branches().then(drawFiles) : null),
    browse,
  };
  return { mount, draw, graph, state: V, act };
})();
