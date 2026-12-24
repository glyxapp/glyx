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
  const TABS = ["files", "branches", "history", "changes"];
  /** Each place of the rail: its icon. Stashes are under Changes. The places to read first (Files,
   * Branches, Commits); then, past a short line, Changes, where a commit is made. */
  const RAIL = { files: "file", changes: "edit", history: "commit", branches: "branch" };
  /** Milliseconds between two readings of the status while the screen is seen. */
  const POLL = 3000;

  const V = {
    tab: "files",
    // The list of repositories in place of the tabs (the bar's Home).
    home: false,
    homeView: "grid",
    // The history of a file, a folder or a branch, a commit a line (true) or two.
    histDense: false,
    // Where a history shows what the commit picked changed: below the list, beside it, or on the whole pane.
    histLay: "below",
    // Files: the branch read (null: the one checked out), what is seen of the file picked
    // (content, history, compare, blame), the folders open and those read, the file picked.
    fs: { ref: null, it: "content", open: new Set(), dirs: new Map(), sel: null, turn: 0 },
    // How a diff is shown, in every tab.
    split: false,
    space: false,
    full: false,
    // Changes: the file picked, `{ path, staged }`.
    sel: null,
    amend: false,
    hist: { all: false, search: "", commits: [], rows: [], lanes: [], inc: [], out: new Set(), sides: null, sidesAsked: null, inOpen: false, more: false, loading: false, loaded: false, sel: null, detail: null, turn: 0 },
    br: { list: null, remotes: [], filter: "", fold: new Set(), sel: null, base: null, mergeBase: true, part: "files", cmp: null, commits: null },
    // Stashes, under Changes: `pane` while the one picked is shown on the right.
    st: { list: null, sel: null, pane: false },
  };
  /** What the last drawing knew of HEAD: when it moves, the lists that hang on it are read again. */
  let seen = "";
  let root = null;
  let P = null;

  // ---- Running a change, and saying how it went ----
  /** The lists were read again since the last change (`op`) ran: stale() has nothing left to do. */
  let fresh = false;
  /** Changes under way, those that say nothing of themselves too: the line under the bar runs. */
  let ops = 0;
  async function op(busy, fn, done) {
    ops++;
    drawRun();
    try {
      const r = await Git.run(busy, async (id) => {
        // What was asked before the change tells of what was.
        AHEAD.clear();
        try {
          return await fn(id);
        } finally {
          fresh = false;
        }
      });
      if (done) U.note(typeof done === "function" ? done(r) : done);
      return r ?? true;
    } catch (e) {
      U.fail(e);
      return null;
    } finally {
      ops--;
      drawRun();
    }
  }

  // ---- From one look to the next ----
  /**
   * Going to another repository, branch or place reads git a few times, and each answer drew its
   * part: a blank, "Reading…", the list, then what is picked in it. hold() lays a still picture of
   * what is on screen over the panes while they are emptied and filled under it, and gives back
   * what lifts it, once the new look is whole: one change, a short fade. A git slower than `max`
   * is not waited for, and the panes say Reading… themselves. The bar over them is never covered:
   * it names the new repository at once, its line running.
   */
  const HOLD = { node: null, turn: 0, timer: 0, way: null };
  const HOLD_MAX = 900;
  function hold(max = HOLD_MAX) {
    const turn = ++HOLD.turn;
    const done = () => turn === HOLD.turn && lift();
    if (!P?.body) return done;
    clearTimeout(HOLD.timer);
    HOLD.timer = setTimeout(done, max);
    if (HOLD.node) return done;
    // One still fading: what is under it is the look to keep now.
    for (const n of [...P.body.children]) if (n.classList.contains("g-hold")) n.remove();
    HOLD.node = still(P.body);
    HOLD.way = null;
    drawRun();
    return done;
  }
  /**
   * Which way the new look comes in once it is whole: from `x`, `y` pixels away, so what is
   * further down the rail comes from below, what is deeper from the right, and Back from the
   * left. `part`: what of the panes comes in, when it is not all of them; `also`: what moves with
   * it. Back and forward have a way of their own, whatever they pass through.
   */
  function toward(x, y, part = null, also = null) {
    if (!HOLD.node || HOLD.way?.nav) return;
    HOLD.way = NAV.busy ? { x: 18 * NAV.step, y: 0, nav: true } : { x, y, part, also };
  }
  function lift() {
    const n = HOLD.node;
    clearTimeout(HOLD.timer);
    if (!n) return;
    HOLD.node = null;
    drawRun();
    drawHead();
    const way = HOLD.way;
    if (GitMove.off()) return n.remove();
    // The one before goes the other way, a little, as it fades; not when only a part of it changes.
    if (way && !way.part) (n.style.setProperty("--ox", `${way.x * -0.5}px`), n.style.setProperty("--oy", `${way.y * -0.5}px`));
    n.classList.add("out");
    setTimeout(() => n.remove(), 110);
    if (!way) return;
    way.also?.();
    // The one before is nearly gone when the new one comes: two texts one over the other cannot
    // be read, and look like a smear.
    const come = { from: 0, delay: 60, ms: 220 };
    if (way.part) return GitMove.enter(way.part, { ...way, ...come });
    const pane = [...P.body.children].find((c) => c !== n && !c.hidden && !c.classList.contains("g-hold"));
    // The list first, what is picked in it a moment after.
    const parts = pane?.classList.contains("cols") ? [...pane.children].filter((c) => !c.hidden) : [pane];
    parts.forEach((c, i) => GitMove.enter(c, { ...way, ...come, delay: come.delay + i * 25 }));
  }
  /** Runs `fn`, which draws and may read, with what is on screen kept until it is done. */
  function steady(fn, max) {
    // A repository not read yet is held for as a whole (changed): nothing is ready before it is.
    if (!S.status) return fn();
    const done = hold(max);
    let r;
    try {
      r = fn();
    } catch (e) {
      done();
      throw e;
    }
    return Promise.resolve(r).finally(done);
  }

  /** The most children copied whole: of a longer list, only those in sight. */
  const STILL_MAX = 120;
  /** A picture of what `box` shows, over it: copies that nothing can press or focus, scrolled as the originals are. */
  function still(box) {
    const at = box.getBoundingClientRect();
    const scrolled = [];
    const copy = (n) => {
      if (n.nodeType !== 1) return n.cloneNode(false);
      if (n.namespaceURI !== box.namespaceURI) return n.cloneNode(true);
      const c = n.cloneNode(false);
      c.removeAttribute("id");
      if (n.scrollTop || n.scrollLeft) scrolled.push([c, n.scrollTop, n.scrollLeft]);
      let kids = [...n.childNodes];
      if (n.childElementCount > STILL_MAX) {
        const all = [...n.children];
        const seen = all.filter((k) => {
          const r = k.getBoundingClientRect();
          return r.bottom > at.top - 100 && r.top < at.bottom + 100;
        });
        // What is above those in sight, as one empty block: they stay where they were.
        const gap = seen.length ? seen[0].getBoundingClientRect().top - all[0].getBoundingClientRect().top : 0;
        if (gap > 0) c.append(Object.assign(document.createElement("div"), { style: `flex:none;height:${gap}px` }));
        kids = seen;
      }
      for (const k of kids) if (!k.hidden) c.append(copy(k));
      return c;
    };
    const pic = el("div", "g-hold");
    pic.inert = true;
    pic.setAttribute("aria-hidden", "true");
    // As wide as it was, from the right: the rail coming beside the panes does not move it.
    pic.style.width = `${at.width}px`;
    for (const n of [...box.children]) if (!n.hidden) pic.append(copy(n));
    box.append(pic);
    for (const [c, top, left] of scrolled) (c.scrollTop = top), (c.scrollLeft = left);
    return pic;
  }
  /** The line under the bar: something is under way (seen only once it takes a moment). */
  function drawRun() {
    P?.run?.classList.toggle("on", ops > 0 || !!HOLD.node);
  }
  const repo = () => S.repo;
  /** "Reading…", seen only once the wait has lasted a moment (screen.css .wait). */
  const loading = () => el("div", "dm wait", T("loading"));
  /** `box` while another thing is read into it: what it holds stays, dimmed; empty, it says Reading…. */
  function waiting(box) {
    if (box.firstChild && !box.firstChild.classList?.contains("dm")) box.classList.add("old");
    else box.replaceChildren(loading());
  }

  // ---- Reading ahead ----
  /**
   * On Windows a question to git takes 50 to 100 ms however small, so what counts is how many
   * are asked one after another. What the place in front will ask once the status is read is
   * known before it: readAhead() asks it beside the status, and the reader takes the answer
   * (`ask`, `take`) in place of asking. An answer is taken once, and not after AHEAD_FOR ms.
   */
  const AHEAD = new Map();
  const AHEAD_FOR = 4000;
  function put(key, answer) {
    // One nobody takes fails in silence; who takes it hears of it.
    answer.catch(() => {});
    AHEAD.set(key, { answer, until: Date.now() + AHEAD_FOR });
  }
  const isAhead = (key) => Date.now() < (AHEAD.get(key)?.until ?? 0);
  function take(key) {
    const p = isAhead(key) ? AHEAD.get(key).answer : null;
    AHEAD.delete(key);
    return p;
  }
  const askKey = (method, args) => `${method} ${JSON.stringify(args)}`;
  const ask = (method, args) => take(askKey(method, args)) || host.git[method](args);
  function readAhead(id) {
    AHEAD.clear();
    if (V.home || !id) return;
    const next = (method, args) => put(askKey(method, args), host.git[method](args));
    const H = V.hist;
    if (V.tab === "files") for (const path of ["", ...V.fs.open].slice(0, LANES)) next("tree", treeArgs(id, path));
    if (V.tab === "history" && !filtered(H) && !H.all && !H.ref) {
      next("log", { repo: id, skip: 0, limit: 100 });
      put(`show ${id}`, host.git.show({ repo: id, commit: "HEAD" }));
    }
    if (V.tab === "branches") {
      next("branches", { repo: id });
      if (!V.br.sel) put(`table ${id}`, tableStats(id));
    }
    if (V.tab === "changes") next("stash", { repo: id, do: "list" });
  }
  /** A change that may move HEAD, done: what is on screen is asked for beside the status read after it. */
  const thenAhead = (id) => (r) => (readAhead(id), r);

  /** Questions to git at once: more would only wait for each other. */
  const LANES = 6;
  /** `fn` for each of `list`, `n` at a time; their answers in the list's order. */
  async function inLanes(list, fn, n = LANES) {
    const out = [];
    let i = 0;
    const lane = async () => {
      while (i < list.length) {
        const at = i++;
        out[at] = await fn(list[at]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, lane));
    return out;
  }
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
      U.put(title, U.tag(target.letter), el("b", "dv-n", name), el("span", "dv-d", dir), f.orig ? el("span", "dv-o", T("renamedFrom", { name: f.orig })) : null, target.hint ? el("span", "dv-hint", target.hint) : null);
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
        { label: T("copyFileName"), icon: "copy", run: () => host.clipboard.write(name).then(() => U.note(T("copied")), U.fail) },
        f.status !== "D" && { label: T("copyContent"), icon: "copy", run: () => copyContent(f.path, target.contentRef ?? null) },
        { label: T("showFolder"), icon: "folder", run: () => host.git.open({ repo: repo(), path: f.path }).catch(U.fail) },
        ...(target.items?.length ? ["-", ...target.items] : []),
      ];
      // How to look (the view, Open with, more), then what to do with it, the main thing last.
      tools.append(...(target.buttons || []), seg, ...(target.lead || []), U.iconBtn("dots", T("more"), (e, b) => U.menu(b, items, { right: true })), ...(target.actions || []), ...(target.end || []));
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
      if (!same && !HOLD.node) GitMove.enter(box, { from: 0.4, ms: 140 });
    }
    // The last drawing asked for, for who waits until the diff is there.
    let drawing = null;
    const draws = (t, o) => (drawing = show(t, o));
    const again = (o) => draws(target, o);
    return { node, show: draws, again, get target() { return target; }, get drawing() { return drawing; } };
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
      list.replaceChildren(head, ...files.map((f) => {
        const row = U.fileRow(f, { letter: f.status, selected: f.path === sel, key: f.path, counts: [f.added, f.deleted], onPick: pick });
        // Which version a right-click copies the content of (see changeTarget).
        const ref = make?.(f)?.contentRef;
        row.dataset.ref = ref == null ? "" : ref;
        return row;
      }));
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
      return v.show(f ? make(f) : null);
    }
    return { node, set };
  }

  /** A changed file of a commit or a range as the viewer's target. */
  function changeTarget(prefix, f, args) {
    return {
      key: `${prefix}:${f.path}`,
      file: f,
      letter: f.status,
      // Its content, for Copy file content: at that commit, at the head of the range, or the
      // working folder's (null) when the range ends there.
      contentRef: args.of === "commit" ? args.commit : args.of === "range" ? args.head || null : null,
      load: (o) => host.git.diff({ repo: repo(), paths: f.orig ? [f.orig, f.path] : [f.path], ...args, ...o }),
    };
  }

  // ---- The bar ----
  function drawHead() {
    const r = Git.current();
    const st = S.status;
    const busy = !!S.busy;
    P.repo.replaceChildren(U.ico("repo"), el("span", "gh-l", r ? r.name : T("repos")), U.ico("chevron"));
    // Home picks none: the one open last is not shown as picked over the list.
    P.repo.hidden = V.home;
    P.home.setAttribute("aria-pressed", String(V.home));
    P.home.hidden = !S.repos.length;
    // Home lists every repository: nothing of the open one's branch or sync over it.
    P.branch.hidden = !r || !st;
    P.sync.hidden = V.home;
    P.branch.replaceChildren(U.ico("branch"), el("span", "gh-l", Git.branchOf(st)), U.ico("chevron"));
    P.branch.disabled = busy;
    const sync = [];
    if (st) {
      const state = st.gone ? T("gone") : !st.upstream ? (st.branch ? T("noUpstream") : "") : !st.ahead && !st.behind ? T("upToDate", { upstream: st.upstream }) : "";
      if (S.busy) sync.push(el("span", "gh-busy", S.busy));
      else if (S.error) sync.push(el("span", "gh-s err", S.error.message || String(S.error)));
      // How the branch stands with its remote: said on the branch's chip (hover), so the row
      // stays one line; what is under way or failed stays in sight under it.
      P.branch.title = state ? `${Git.branchOf(st)}\n${state}` : Git.branchOf(st);
      const fetch = U.btn(T("fetch"), () => syncNow("fetch"), "quiet", "fetch");
      const pull = U.btn(st.behind ? `${T("pull")} ${st.behind}` : T("pull"), () => syncNow("pull"), st.behind ? "in" : "quiet", "down");
      const push = U.btn(!st.upstream && st.branch ? T("publish") : st.ahead ? `${T("push")} ${st.ahead}` : T("push"), () => syncNow("push"), st.ahead || (!st.upstream && st.branch) ? "hot" : "quiet", "up");
      pull.disabled = busy || !st.upstream || st.gone;
      push.disabled = busy || !st.branch || !st.oid;
      fetch.disabled = busy;
      // A button with nothing to do is its icon alone: named on hover.
      fetch.title = T("fetch");
      pull.title = st.behind ? T("pullN", { n: st.behind }) : T("pull");
      push.title = !st.upstream && st.branch ? T("publish") : st.ahead ? T("pushN", { n: st.ahead }) : T("push");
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
    const railAt = P.rail.querySelector(".gr-b[aria-current=page]");
    const railMark = railAt && railAt.dataset.tab !== V.tab ? GitMove.markOf(P.rail, ".gr-b[aria-current=page]") : null;
    for (const b of P.rail.querySelectorAll(".gr-b")) {
      const on = b.dataset.tab === V.tab;
      b.setAttribute("aria-current", on ? "page" : "false");
    }
    if (railMark) GitMove.glide(P.rail, ".gr-b[aria-current=page]", railMark);
    // While another repository is read the rail stays as it was: it neither goes and comes back
    // nor drops its count between the two.
    if (HOLD.node && !st) return;
    const count = st?.files?.length ? String(st.files.length + (st.more || 0)) : "";
    if (P.counts.changes.textContent !== count) {
      P.counts.changes.textContent = count;
      if (count && !HOLD.node) GitMove.pop(P.counts.changes);
    }
    const railed = !!r && !!st && !V.home;
    P.rail.hidden = !railed;
    P.wrap.classList.toggle("norail", !railed);
  }

  async function syncNow(what, more = {}) {
    const busy = { fetch: T("fetching"), pull: T("pulling"), push: T("pushing") }[what];
    const done = { fetch: T("fetched"), pull: T("pulled"), push: T("pushed") }[what];
    if (await op(busy, (id) => host.git.sync({ repo: id, do: what, ...more }).then(thenAhead(id)), said(done))) stale();
  }
  async function forcePush() {
    const st = S.status;
    if (!(await U.ask(T("pushForceQ", { upstream: st.upstream, branch: st.branch }), { ok: T("pushForceOk"), danger: true }))) return;
    syncNow("push", { force: true });
  }

  function repoMenu(e, b) {
    const cur = Git.current();
    U.menu(b, [
      ...S.repos.map((r) => ({ label: r.name, hint: r.missing ? T("missing") : r.path, checked: r.id === S.repo, run: () => ((V.home = false), r.id === S.repo ? (draw(), openTab(), remember()) : Git.select(r.id)) })),
      S.repos.length ? "-" : null,
      { label: T("addRepo"), icon: "plus", run: addRepo },
      cur && { label: T("showFolder"), icon: "folder", disabled: cur.missing, run: () => host.git.open({ repo: cur.id }).catch(U.fail) },
      cur && { label: T("removeRepo"), icon: "close", run: () => removeRepo(cur) },
    ], { wide: true });
  }
  /** Windows' folder picker; the repository added (now in front), or null when none was. */
  async function addRepo() {
    try {
      return await Git.add();
    } catch (e) {
      U.note(e?.code === "NOT_FOUND" ? T("notRepo") : e?.message || String(e), "err");
      return null;
    }
  }
  async function removeRepo(r) {
    if (!(await U.ask(T("removeRepoQ", { name: r.name }), { ok: T("removeOk") }))) return;
    Git.remove(r.id).catch(U.fail);
  }

  /**
   * `text` in a span of class `cls`, each place `q` is found in it (any case) a <mark>: what a
   * search matched, shown as it is typed. `q` is lower case, as the fields keep it.
   */
  function marked(cls, text, q) {
    return el("span", cls, ...marks(text, q));
  }
  /** `text` in parts for el(): text, and a <mark> where `q` is found. */
  function marks(text, q) {
    text = text ?? "";
    const low = text.toLowerCase();
    // A letter whose lower case is longer (İ) would shift the places: then nothing is marked.
    if (!q || low.length !== text.length) return [text];
    const parts = [];
    let at = 0;
    for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
      if (i > at) parts.push(text.slice(at, i));
      parts.push(el("mark", "hit", text.slice(i, i + q.length)));
      at = i + q.length;
    }
    if (at < text.length) parts.push(text.slice(at));
    return parts;
  }

  /** A branch here, a remote's, a tag: each its icon, and its colour with it (screen.css). */
  const KIND_ICON = { local: "branch", remote: "cloud", tag: "tag" };
  /** How far branch `x` is from the one it follows: ↓ to pull, ↑ to push; nothing when they agree. */
  const apart = (x) => [x?.behind ? el("span", "sy in", `↓${x.behind}`) : null, x?.ahead ? el("span", "sy out", `↑${x.ahead}`) : null].filter(Boolean);

  /**
   * A field that narrows a list of branches as it is typed, the list in tabs as Visual Studio's
   * (Local | Remote | Tags), so a branch here and the remote's of the same name are not taken one
   * for the other. It opens on the tab of the one checked; Enter takes the first, the arrows move
   * through them. `[find, tabs, list]` for a menu.
   * `o`: `{ all, kinds, exclude, checked(x), pick(x), other(text) }`; `other` takes what is typed when
   * it is a commit's id or no branch matches it (HEAD~2), from a row of its own.
   */
  function branchList(o) {
    const find = el("input", "gm-find");
    find.type = "search";
    find.placeholder = T("findBranch");
    find.setAttribute("aria-label", T("findBranch"));
    const list = el("div", "gm-list");
    const of = Object.fromEntries(o.kinds.map((k) => [k, o.all.filter((x) => x.kind === k && x.name !== o.exclude)]));
    let kind = o.kinds.find((k) => of[k].some(o.checked)) || o.kinds.find((k) => of[k].length) || o.kinds[0];
    const tabs = el("nav", "it gm-t");
    tabs.setAttribute("role", "tablist");
    const SEL = ".it-b[aria-selected=true]";
    const go = (k) => {
      if (k === kind) return;
      const from = GitMove.markOf(tabs, SEL);
      const way = Math.sign(o.kinds.indexOf(k) - o.kinds.indexOf(kind));
      kind = k;
      fill();
      list.scrollTop = 0;
      GitMove.glide(tabs, SEL, from, true);
      GitMove.enter(list, { x: 14 * way, from: 0.2, ms: 200 });
    };
    const tab = Object.fromEntries(o.kinds.map((k) => {
      const n = el("span", "cs-n");
      const b = el("button", "it-b", T(k === "tag" ? "tags" : `bt_${k}`), n);
      b.type = "button";
      b.dataset.kind = k;
      b.setAttribute("role", "tab");
      // What is typed goes on narrowing the tab gone to.
      b.addEventListener("click", () => (go(k), find.focus()));
      tabs.append(b);
      return [k, { b, n }];
    }));
    tabs.addEventListener("keydown", (ev) => {
      const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      ev.preventDefault();
      go(o.kinds[(o.kinds.indexOf(kind) + step + o.kinds.length) % o.kinds.length]);
      tab[kind].b.focus();
    });
    // As high as its longest tab: the menu stays where it opened, whichever is looked at.
    list.style.minHeight = `min(320px,${Math.max(...o.kinds.map((k) => of[k].length), 1) * 30}px)`;
    const fill = () => {
      const q = find.value.trim().toLowerCase();
      const hit = (k) => (q ? of[k].filter((x) => x.name.toLowerCase().includes(q)) : of[k]);
      // Each tab counts what matches in it, so what is typed is seen to be in the other one.
      for (const k of o.kinds) {
        tab[k].n.textContent = String(hit(k).length);
        tab[k].b.setAttribute("aria-selected", String(k === kind));
        tab[k].b.tabIndex = k === kind ? 0 : -1;
      }
      const rows = hit(kind).slice(0, 200).map((x) => {
        const on = !!o.checked(x);
        const item = el("button", `g-mi${on ? " on" : ""}`, U.ico(KIND_ICON[x.kind] || "branch"), marked("gm-l", x.name, q), ...apart(x), el("span", "gm-h", U.rel(x.time)), on ? U.ico("check") : null);
        item.type = "button";
        if (on) item.setAttribute("aria-current", "true");
        item.title = x.name;
        item.setAttribute("role", "menuitem");
        item.addEventListener("click", () => (U.closeMenu(), o.pick(x)));
        return item;
      });
      const text = find.value.trim();
      if (o.other && text && (/^[0-9a-f]{7,40}$/i.test(text) || !o.kinds.some((k) => hit(k).length))) {
        const b = el("button", "g-mi", U.ico("commit"), el("span", "gm-l", T("useRef", { ref: text })), el("span", "gm-h", T("useRefHint")));
        b.type = "button";
        b.setAttribute("role", "menuitem");
        b.addEventListener("click", () => (U.closeMenu(), o.other(text)));
        rows.push(b);
      }
      list.replaceChildren(...(rows.length ? rows : [el("div", "gm-none", T("noBranches"))]));
    };
    find.addEventListener("input", fill);
    find.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      // Taken here: the key would go on to the button the pick gives the focus to, and open this again.
      ev.preventDefault();
      list.querySelector(".g-mi")?.click();
    });
    fill();
    return [find, tabs, list];
  }

  /** A button naming branch `value`, which opens `branchList` to pick another. */
  function branchPicker(value, o) {
    const b = el("button", "bp", U.ico("branch"), el("span", "bp-l", value || T("pickBase")), U.ico("chevron"));
    b.type = "button";
    b.title = value || "";
    b.setAttribute("aria-label", `${T("base")}: ${value || ""}`);
    b.addEventListener("click", async () => U.menu(b, branchList({ all: await branches(), kinds: ["local", "remote", "tag"], checked: (x) => x.name === value, ...o }), { wide: true }));
    return b;
  }

  async function branchMenu(e, b) {
    const all = await branches();
    const cur = Git.branchOf(S.status);
    U.menu(b, [
      el("div", "g-eyebrow gm-e", T("switchToBranch")),
      ...branchList({ all, kinds: ["local", "remote"], checked: (x) => x.current, pick: checkout }),
      "-",
      // Comparing is something done to a branch, not a place: it opens Branches at this one, its
      // base to pick there, as a pull request would show it.
      S.status?.branch && { label: T("compareWith", { branch: cur }), icon: "compare", run: () => compareFrom(S.status.branch) },
      { label: T("newBranchFrom", { from: cur }), icon: "plus", run: () => newBranch(null) },
    ], { wide: true });
  }

  /** Branches, at branch `name` compared with its base. */
  function compareFrom(name) {
    V.br.sel = name;
    V.br.base = null;
    V.br.flip = false;
    V.br.view = "compare";
    setTab("branches");
  }

  async function branches(force) {
    if (!V.br.list || force) {
      const id = repo();
      try {
        const r = await ask("branches", { repo: id });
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
    if (await op(null, (id) => host.git.checkout({ repo: id, ...args }).then(thenAhead(id)), () => T("switched", { branch: args.track ? x.name.slice(x.name.indexOf("/") + 1) : args.ref }))) stale();
  }

  /**
   * Create a new branch, as Visual Studio asks it: its name; what it is based on (any branch,
   * remote or tag, picked from a list that narrows as it is typed, or a commit); Checkout branch;
   * and, based on a remote branch, Track remote branch, the name then taken from it until typed.
   */
  async function newBranch(from) {
    const all = await branches().catch(() => []);
    const remotes = new Set(all.filter((x) => x.kind === "remote").map((x) => x.name));
    const base0 = from || S.status?.branch || "HEAD";
    const form = el("form", "ga-form nb");
    const d = el("dialog", "ga", form);
    const name = el("input");
    name.type = "text";
    name.spellcheck = false;
    name.autocomplete = "off";
    name.placeholder = "feature/…";
    // Based on: a field that opens the branches' own list, as every other place that picks one.
    let ref = base0;
    const base = el("button", "nb-b");
    base.type = "button";
    base.setAttribute("aria-haspopup", "menu");
    const setBase = (r) => {
      ref = r;
      const x = all.find((y) => y.name === r);
      const shown = /^[0-9a-f]{40}$/.test(r) ? r.slice(0, 7) : r;
      base.replaceChildren(U.ico(x ? KIND_ICON[x.kind] : "commit"), el("span", "bp-l", shown), U.ico("chevron"));
      base.title = r;
      base.setAttribute("aria-label", `${T("basedOn")}: ${shown}`);
    };
    const picked = (r) => (setBase(r), follow(), base.focus());
    const openBase = () => U.menu(base, branchList({ all, kinds: ["local", "remote", "tag"], checked: (x) => x.name === ref, pick: (x) => picked(x.name), other: picked }), { fit: true });
    base.addEventListener("click", openBase);
    base.addEventListener("keydown", (e) => e.key === "ArrowDown" && base.getAttribute("aria-expanded") !== "true" && (e.preventDefault(), openBase()));
    setBase(base0);
    const box = (label, on) => {
      const c = el("input");
      c.type = "checkbox";
      c.checked = on;
      return [c, el("label", "ga-check", c, el("span", "", label))];
    };
    const [co, coRow] = box(T("checkoutBranch"), true);
    const [tr, trRow] = box(T("trackRemote"), true);
    // A remote branch picked: Track shows, and the name follows it (origin/x → x) until typed.
    let typed = false;
    const auto = (r) => r.slice(r.indexOf("/") + 1);
    const follow = () => {
      const remote = remotes.has(ref);
      trRow.hidden = !remote;
      if (remote && (!typed || !name.value.trim())) name.value = auto(ref);
    };
    name.addEventListener("input", () => (typed = !!name.value.trim()));
    follow();
    const ok = U.btn(T("create"), null, "primary");
    ok.type = "submit";
    const done = (r) => {
      U.closeMenu();
      d.close?.();
      d.remove();
      resolve(r);
    };
    let resolve;
    const answer = new Promise((r) => (resolve = r));
    form.append(
      el("p", "ga-text nb-h", T("newBranchTitle")),
      el("label", "g-field", el("span", "", T("branchName")), name),
      el("div", "g-field", el("span", "", T("basedOn")), base),
      coRow,
      trRow,
      el("div", "ga-row", U.btn(T("cancel"), () => done(null)), ok),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const n = name.value.trim().replace(/\s+/g, "-");
      if (!n) return name.focus();
      done({ name: n, from: ref, checkout: co.checked, track: remotes.has(ref) ? tr.checked : undefined });
    });
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(d);
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    (name.value ? base : name).focus();
    const a = await answer;
    if (!a) return;
    const track = a.track === undefined ? {} : { track: a.track };
    const ok2 = a.checkout
      ? await op(null, (id) => host.git.checkout({ repo: id, create: a.name, ref: a.from, ...track }).then(thenAhead(id)), () => T("switched", { branch: a.name }))
      : await op(null, (id) => host.git.branch({ repo: id, do: "create", name: a.name, from: a.from, ...track }), () => T("branchMade", { branch: a.name }));
    if (ok2) stale();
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
    // Which branch is read, first in the path over the file, as Azure DevOps has it: a click lists
    // the others to read instead.
    const ref = el("button", "fs-ref");
    ref.type = "button";
    ref.addEventListener("click", () => refMenu(ref));
    const list = el("div", "hs-l fs-l");
    list.setAttribute("role", "tree");
    U.listKeys(list, ".tr");
    // Left and right fold and open a folder, as in Explorer's tree.
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const row = e.target.closest(".tr.dir");
      if (!row) return;
      const open = V.fs.open.has(row.dataset.key);
      if ((e.key === "ArrowRight") !== open) (e.preventDefault(), row.click());
    });
    const title = el("nav", "dv-t fs-crumb");
    title.setAttribute("aria-label", T("path"));
    const tools = el("div", "dv-x");
    const box = el("div", "dv-b fv");
    box.tabIndex = 0;
    // What can be seen of the file picked, as Azure DevOps and GitHub show it: its text, the
    // commits that touched it, it against another branch, who wrote each line.
    const itabs = el("nav", "it");
    itabs.setAttribute("role", "tablist");
    for (const k of ITABS) {
      const b = el("button", "it-b", T(`file${k[0].toUpperCase()}${k.slice(1)}`));
      b.type = "button";
      b.dataset.it = k;
      b.setAttribute("role", "tab");
      b.addEventListener("click", () => showItem(k));
      itabs.append(b);
    }
    const hist = { list: el("div", "fh-l"), v: newViewer() };
    hist.list.setAttribute("role", "listbox");
    U.listKeys(hist.list, ".cr");
    // The bar over the list, not in it: it stays as the list scrolls and is drawn anew.
    hist.node = el("div", "fh", histBar(V.fs, () => fileHistory(V.fs.hpath)), hist.list, hist.v.node);
    hist.v.node.hidden = true;
    // Esc closes the diff of the commit picked.
    hist.node.addEventListener("keydown", (e) => e.key === "Escape" && V.fs.histSel && (e.preventDefault(), closeFileDiff(V.fs.sel)));
    const cmp = { bar: el("div", "fc-b"), v: newViewer() };
    cmp.node = el("div", "fc", cmp.bar, cmp.v.node);
    const blame = el("div", "dv-b fb");
    blame.tabIndex = 0;
    const view = el("section", "dv", el("header", "dv-h", title, tools), itabs, box, hist.node, cmp.node, blame);
    const head = el("div", "ph", el("span", "ph-t", T("tabFiles")));
    return { node: el("div", "cols", el("aside", "hs", head, list), view), ref, list, title, tools, box, itabs, hist, cmp, blame };
  }

  const ITABS = ["content", "history", "compare", "blame"];
  /** The file picked, seen as `k` (ITABS): what is there stays until that is read. */
  function showItem(k) {
    const way = Math.sign(ITABS.indexOf(k) - ITABS.indexOf(V.fs.it || "content"));
    steady(() => {
      V.fs.it = k;
      const p = P.files;
      const from = GitMove.markOf(p.itabs, ".it-b[aria-selected=true]");
      toward(16 * way, 0, { content: p.box, history: p.hist.node, compare: p.cmp.node, blame: p.blame }[k], () => GitMove.glide(p.itabs, ".it-b[aria-selected=true]", from, true));
      return showTreeFile();
    }, 400);
    remember();
  }

  /** The branches and tags whose files can be read, the one read checked. */
  async function refMenu(b) {
    const all = await branches();
    const now = fsRef();
    // Reading only: nothing is checked out from here (Switch to it is in Branches).
    const items = [el("div", "g-eyebrow gm-e", T("viewFilesOf"))];
    if (V.fs.ref) items.push({ label: T("backToCurrent", { branch: Git.branchOf(S.status) }), icon: "undo", run: () => browse(null) }, "-");
    items.push(...branchList({ all, kinds: ["local", "remote", "tag"], checked: (x) => x.name === now || (!V.fs.ref && x.current), pick: (x) => browse(x.current ? null : x.name) }));
    U.menu(b, items, { wide: true });
  }

  /** What asks for folder `path` of the branch read: HEAD's for the one checked out, whose name a status tells. */
  const treeArgs = (id, path) => ({ repo: id, ref: V.fs.ref || "HEAD", ...(path ? { path } : {}) });
  /** Reads folder `path` ("" the top) of the branch read, once; `force` again. */
  async function readDir(path, force) {
    const F = V.fs;
    if (F.dirs.has(path) && !force) return F.dirs.get(path);
    const turn = F.turn;
    const id = repo();
    let got;
    try {
      got = await ask("tree", treeArgs(id, path));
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
    F.histKey = F.blameKey = null;
    F.dirs = new Map();
    if (!keepOpen) (F.open = new Set()), (F.sel = null);
  }

  async function loadFiles() {
    const F = V.fs;
    let file = null;
    if (!F.dirs.has("")) {
      drawFiles();
      // The file picked needs none of the folders: read beside them.
      if (F.sel && F.entry?.kind !== "dir") file = showTreeFile();
      // The folders that were open stay open, if the branch still has them.
      if ((await inLanes(["", ...F.open], (p) => readDir(p))).some((got) => !got)) return;
    }
    drawFiles();
    return file || showTreeFile();
  }

  function drawFiles() {
    const F = V.fs;
    const p = P.files;
    // Which branch is read, and the way back to the one checked out.
    const cur = S.status?.branch;
    U.put(p.ref, U.ico("branch"), el("span", "fs-rn", fsLabel()), F.ref && F.ref !== cur ? el("span", "fs-rw", T("notCheckedOut")) : null, U.ico("chevron"));
    p.ref.title = T("browsingHint");
    p.ref.classList.toggle("same", !F.ref || F.ref === cur);
    const out = treeRows();
    const put = () => {
      const top = p.list.scrollTop;
      host.ui.keepFocus(p.list, () => p.list.replaceChildren(...out));
      p.list.scrollTop = top;
    };
    // Under a picture nobody sees it move.
    HOLD.node ? put() : GitMove.rows(p.list, ".tr", put);
  }

  function treeRows() {
    const F = V.fs;
    const top = F.dirs.get("");
    if (!top) return [loading()];
    if (top.error) return [el("div", "dm warn", top.error)];
    if (!top.entries.length) return [el("div", "dm", T("emptyTree"))];
    const rows = [];
    // On the branch checked out, what is changed and not committed is marked: a file by its
    // letter, a folder holding one by a dot.
    const changed = new Map();
    if (!F.ref || F.ref === S.status?.branch) for (const f of S.status?.files || []) changed.set(f.path, f.conflict ? "U" : f.x === "?" ? "?" : f.y !== "." ? f.y : f.x);
    const holds = (dir) => [...changed.keys()].some((p) => p.startsWith(`${dir}/`));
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
          !isDir && changed.has(path) ? U.tag(changed.get(path)) : isDir && holds(path) ? el("span", "tr-dot") : null,
        );
        if (!isDir && changed.has(path)) row.classList.add("chg");
        row.style.setProperty("--d", depth);
        row.setAttribute("role", "treeitem");
        if (isDir) row.setAttribute("aria-expanded", String(open));
        const picked = F.sel === path;
        row.setAttribute("aria-selected", String(picked));
        row.tabIndex = picked || (!F.sel && !rows.length) ? 0 : -1;
        row.dataset.key = path;
        row.title = path;
        // A folder is picked and opened (a second click folds it); the twisty only folds and opens.
        row.addEventListener("click", (ev) => (isDir ? (ev.target.closest(".tr-tw") || F.sel === path ? toggleDir(path) : pickDir(path)) : pickTreeFile(path, e)));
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

  /** The arrow of folder `path` in the tree. */
  const arrowOf = (path) => [...P.files.list.querySelectorAll(".tr")].find((r) => r.dataset.key === path)?.querySelector(".tr-tw");
  async function toggleDir(path) {
    const F = V.fs;
    const arrow = () => arrowOf(path);
    if (F.open.has(path)) {
      F.open.delete(path);
      drawFiles();
      return GitMove.turn(arrow(), false);
    }
    F.open.add(path);
    const t0 = Date.now();
    // Its arrow turns at once; its rows come in one drawing when it is read soon enough.
    arrow()?.classList?.add("open");
    const got = readDir(path);
    await soon(got);
    if (!F.dirs.has(path)) drawFiles();
    if (await got) (drawFiles(), GitMove.turn(arrow(), true, Date.now() - t0));
  }
  /** Done when `p` is, or after `ms`. */
  const soon = (p, ms = 150) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);

  /** Picks folder `path` ("" the top): opens it and its parents in the tree, and lists it on the right. */
  async function pickDir(path) {
    const F = V.fs;
    F.sel = path;
    F.entry = { kind: "dir" };
    if (F.it !== "history") F.it = "content";
    const parts = path ? path.split("/") : [];
    for (let i = 1; i <= parts.length; i++) F.open.add(parts.slice(0, i).join("/"));
    // The row is picked and its arrow turns at once; the rows of the folder come in one drawing
    // when it is read soon enough.
    if (markPicked(P.files.list, ".tr", path)) arrowOf(path)?.classList?.add("open");
    else drawFiles();
    showTreeFile();
    remember();
    const all = inLanes(parts.map((_, i) => parts.slice(0, i + 1).join("/")), (p) => readDir(p));
    await soon(all);
    if (F.sel === path && parts.length && !F.dirs.has(path)) drawFiles();
    if ((await all).some((got) => !got)) return;
    drawFiles();
    return showTreeFile();
  }

  function pickTreeFile(path, entry) {
    V.fs.sel = path;
    V.fs.entry = entry;
    if (!markPicked(P.files.list, ".tr", path)) drawFiles();
    showTreeFile();
    remember();
  }

  /** Reads branch `ref`'s files (null: the one checked out), the folders that were open kept open. */
  function browse(ref) {
    const F = V.fs;
    if (ref === F.ref) return void drawFiles();
    return steady(() => {
      toward(0, 10);
      F.ref = ref;
      resetFiles(true);
      remember();
      return loadFiles();
    });
  }

  /** The file picked, as the branch read has it, with its lines numbered. */
  async function showTreeFile() {
    const F = V.fs;
    const p = P.files;
    // Nothing picked: the top folder, as Azure DevOps opens a repository.
    if (F.sel == null) (F.sel = ""), (F.entry = { kind: "dir" });
    const path = F.sel;
    const isDir = F.entry?.kind === "dir";
    // Dimmed for a folder or a file no longer waited for.
    p.box.classList.remove("old");
    // An editor is its file's while that file is the one shown. Left for another (what was
    // typed is a draft), it is not found open again later with the text read then: the file
    // may have changed on disk since, and Save would write the old text over it.
    if (F.editing != null && F.editing !== path) (F.editing = null), (F.edit = null);
    p.tools.replaceChildren();
    const sizeTag = el("span", "dv-d");
    drawCrumb(path, isDir, sizeTag);
    // A file: Edit (in the working folder, on the branch checked out), Open with…
    if (!isDir && F.entry?.kind !== "module") {
      const here = !F.ref || F.ref === S.status?.branch;
      const editing = F.editing === path;
      const [edit, open] = editButtons(path, () => startEdit(path));
      edit.disabled = !here;
      edit.title = here ? T("editHint") : T("editOnlyHere", { branch: Git.branchOf(S.status) });
      // Open with opens the working folder's file: on another branch it may differ, or not be.
      open.disabled = !here;
      if (!editing) p.tools.append(edit);
      p.tools.append(open);
    }
    p.tools.append(
      U.iconBtn("copy", T("copyPath"), () => host.clipboard.write(path || "/").then(() => U.note(T("copied")), U.fail)),
      U.iconBtn("folder", T("showFolder"), () => host.git.open({ repo: repo(), ...(path ? { path } : {}) }).catch(U.fail)),
    );
    // A folder has its content and its history; Compare and Blame are a file's.
    let it = ITABS.includes(F.it) ? F.it : "content";
    if (isDir && (it === "compare" || it === "blame")) it = "content";
    const tabAt = GitMove.markOf(p.itabs, ".it-b[aria-selected=true]");
    for (const b of p.itabs.querySelectorAll(".it-b")) {
      b.setAttribute("aria-selected", String(b.dataset.it === it));
      b.hidden = isDir && (b.dataset.it === "compare" || b.dataset.it === "blame");
    }
    // Under a picture it glides once that lifts (showItem).
    if (!HOLD.node) GitMove.glide(p.itabs, ".it-b[aria-selected=true]", tabAt, true);
    p.itabs.hidden = F.entry?.kind === "module";
    p.box.hidden = it !== "content";
    p.hist.node.hidden = it !== "history";
    p.cmp.node.hidden = it !== "compare";
    p.blame.hidden = it !== "blame";
    if (it === "history") return fileHistory(path);
    if (it === "compare") return fileCompare(path);
    if (it === "blame") return fileBlame(path);
    if (isDir) return folderView(path);
    if (F.editing === path) return drawEditor(path);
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
    // Edits not saved yet, kept while the user looked elsewhere: said over the file.
    if (F.drafts?.has(dk(path))) notes.unshift(el("div", "ed-draft", U.ico("pen"), el("span", "", T("draftKept")), U.btn(T("draftGoOn"), () => startEdit(path), "sm primary"), U.btn(T("draftDrop"), () => (F.drafts.delete(dk(path)), (F.shown = null), showTreeFile()), "sm quiet")));
    p.box.style.setProperty("--nw", nw);
    p.box.replaceChildren(...notes, ...rows, ...tail);
    p.box.scrollTop = 0;
    if (!HOLD.node) GitMove.enter(p.box, { from: 0.4, ms: 140 });
  }

  /** The header over what is picked: the branch read, then the path, each folder in it a link. */
  function drawCrumb(path, isDir, sizeTag) {
    const p = P.files;
    const sep = () => el("span", "fc-sep", "/");
    const seg = (label, to, cls = "") => {
      const b = el("button", `fc-seg${cls}`, label);
      b.type = "button";
      b.title = to || "/";
      b.addEventListener("click", () => pickDir(to));
      return b;
    };
    const parts = path ? path.split("/") : [];
    const kids = [p.ref, sep(), seg(U.ico("repo"), "", " root")];
    parts.forEach((name, i) => {
      kids.push(sep());
      const last = i === parts.length - 1;
      if (last) kids.push(el("b", "fc-here", isDir ? name : name));
      else kids.push(seg(name, parts.slice(0, i + 1).join("/")));
    });
    if (!isDir) kids.push(sizeTag);
    U.put(p.title, ...kids);
    p.title.title = path || "/";
  }

  /** A folder picked: its folders and files in a table, a click going into one. */
  async function folderView(path) {
    const F = V.fs;
    const p = P.files;
    p.box.hidden = false;
    const key = `dir|${repo()}|${fsRef()}|${path}`;
    let got = F.dirs.get(path);
    if (!got) {
      // What is there stays, dimmed, until the folder came, as between two files.
      if (p.box.firstChild) p.box.classList.add("old");
      else p.box.replaceChildren(loading());
      got = await readDir(path);
      if (!got || F.sel !== path) return;
      p.box.classList.remove("old");
      drawFiles();
    }
    if (F.shown === key && p.box.firstChild?.classList?.contains("fd")) return;
    F.shown = key;
    if (got.error) return p.box.replaceChildren(el("div", "dm warn", got.error));
    const rows = got.entries.map((e) => {
      const to = path ? `${path}/${e.name}` : e.name;
      const isDir = e.kind === "dir";
      const row = el("button", "fd-r", U.ico(isDir ? "folder" : e.kind === "link" ? "link" : e.kind === "module" ? "repo" : "file"), el("span", "fd-n", e.name), el("span", "fd-s", isDir ? "" : size(e.size)));
      row.type = "button";
      if (isDir) row.classList.add("dir");
      row.title = to;
      row.addEventListener("click", () => (isDir ? pickDir(to) : pickTreeFile(to, e)));
      return row;
    });
    if (!rows.length) rows.push(el("div", "dm", T("emptyTree")));
    p.box.style.removeProperty("--nw");
    const deep = path ? path.split("/").length : 0;
    const step = Math.sign(deep - (F.deep ?? deep));
    F.deep = deep;
    p.box.replaceChildren(el("div", "fd", el("div", "fd-r fd-h", el("span", ""), el("span", "fd-n", T("colName")), el("span", "fd-s", T("statSize"))), ...rows, got.more ? el("div", "cl-more", T("moreEntries")) : null));
    p.box.scrollTop = 0;
    // Into a folder from the right, out of it from the left; under a picture the pane comes in whole.
    if (!HOLD.node) GitMove.enter(p.box.firstChild, { x: 14 * step, from: 0.2, ms: 200 });
  }

  // ---- Editing a file of the working folder ----
  /** Visual Studio Code, or the program Windows has for the file (host.git.openWith refuses what would run). */
  function openWith(path, how) {
    host.git.openWith({ repo: repo(), path, with: how }).then(() => U.note(T("openedIn", { name: GitDiff.split(path)[0] })), (e) => U.note(e?.code === "NOT_FOUND" && how === "code" ? T("noCode") : e?.message || String(e), "err"));
  }

  /** Edit mode for `path`: its text as the working folder has it now (a draft kept, if any). */
  /** The working folder's text of `path`, to edit: `{ orig, text }` (a draft kept, if any), or null when it cannot be. */
  async function readToEdit(path) {
    const F = V.fs;
    let got;
    try {
      got = await host.git.file({ repo: repo(), path, work: true });
    } catch (e) {
      return U.note(e?.message || String(e), "err"), null;
    }
    if (got.binary) return U.note(T("binaryFile", { size: size(got.size) }), "err"), null;
    if (got.exact === false) return U.note(T("editNotUtf8"), "err"), null;
    F.drafts ??= new Map();
    return { path, orig: got.text, text: F.drafts.get(dk(path)) ?? got.text };
  }

  async function startEdit(path) {
    const F = V.fs;
    const E = await readToEdit(path);
    if (!E) return;
    // The editor is the Content tab's, whichever tab was open.
    F.it = "content";
    F.editing = path;
    F.edit = E;
    F.shown = null;
    showTreeFile();
  }

  /** Whether a change of Changes opens to edit: a file of the working folder there, as text. */
  const editable = (f, staged) => !!f && !staged && !f.conflict && f.y !== "D";

  /**
   * Changes: the file picked, edited where its diff was (a double-click on a line, or Edit in its
   * menu), at that line, its changed lines marked; Save (Ctrl+S) or Revert (Esc) back to the diff.
   */
  async function openChangeEditor(f, line) {
    const c = P.changes;
    if (V.chEdit?.path === f.path || V.chOpening === f.path) return;
    V.chOpening = f.path;
    const [E, marks] = await Promise.all([readToEdit(f.path), changeMarks(f)]);
    if (V.chOpening !== f.path) return;
    V.chOpening = null;
    if (!E) {
      // Not editable after all (binary, not UTF-8): its diff.
      V.chEdit = null;
      showChangesPane();
      return c.v.show(fileTarget(f, false), { quiet: true });
    }
    V.chEdit = E;
    V.st.pane = false;
    showChangesPane();
    const [, open] = editButtons(f.path, null);
    const [name, dir] = GitDiff.split(f.path);
    editorInto(c.ed, f.path, E, (saved) => {
      V.chEdit = null;
      if (saved) U.note(T("savedHere", { name }));
      showChangesPane();
      drawChanges();
      c.v.again();
    }, {
      marks,
      line,
      lead: [U.tag(f.x === "?" ? "?" : f.y), el("b", "dv-n", name), el("span", "dv-d", dir)],
      tools: [open],
    });
  }

  /** Edit and Open with, for a file of the working folder (Changes' diff, Files' content). */
  function editButtons(path, run) {
    return [
      U.btn(T("edit"), run, "sm", "pen"),
      U.btn(T("openWith"), (e, b) => U.menu(b, [
        { label: T("openInCode"), icon: "pen", run: () => openWith(path, "code") },
        { label: T("openInProgram"), icon: "file", run: () => openWith(path, "default") },
      ], { right: true }), "sm quiet", "file"),
    ];
  }

  /** The editor: numbered lines beside a field; Save (Ctrl+S), Cancel (Esc). */
  function drawEditor(path) {
    const F = V.fs;
    const p = P.files;
    p.box.style.removeProperty("--nw");
    editorInto(p.box, path, F.edit, (saved) => {
      F.editing = null;
      F.edit = null;
      F.shown = null;
      showTreeFile();
      if (saved) U.note(T("saved", { name: GitDiff.split(path)[0] }));
    });
  }

  /** The editor on screen with what it holds, or null (see editorInto). */
  let live = null;

  /**
   * Before leaving an editor with edits not saved: Save them, Drop them, or stay (false).
   * True when there is nothing to ask, or once saved or dropped.
   */
  async function leaveEdit() {
    if (!live || !live.area.isConnected || !live.dirty()) return true;
    const it = live;
    const r = await U.ask(T("leaveEditsQ", { name: it.name }), { ok: T("saveNow"), also: { label: T("draftDrop"), danger: true } });
    if (!r) {
      it.area.focus();
      return false;
    }
    if (r.also) {
      it.drop();
      return true;
    }
    return (await it.save()) === true;
  }

  /**
   * A click that would take the user from an editor with edits not saved (a tab, a file, a place,
   * Home, a button outside the editor) waits for leaveEdit, then goes on: to the same control
   * found again, the screen having been drawn anew. In capture, before the control's own handler.
   */
  let passing = false;
  document.addEventListener("click", async (e) => {
    if (passing || !live || !live.area.isConnected || !live.dirty()) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest(".ed, dialog, .gm")) return;
    const hit = t.closest("button, a, [role=tab], .tr, .fr, .cr, .fd-r, .hl, .bl-r, summary");
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // A button of a row (Stage, Discard) is one of many that look alike: it is found again in
    // the row of the same key, never as the first of its kind, which is another file's.
    const row = hit.dataset.key == null ? hit.closest("[data-key]") : null;
    const sig = { tag: hit.tagName, cls: hit.classList[0], key: hit.dataset.key, title: hit.title, text: hit.textContent, row: row?.dataset.key };
    if (!(await leaveEdit())) return;
    const same = (n) => n.classList[0] === sig.cls && n.dataset.key === sig.key && n.title === sig.title && n.textContent === sig.text
      && (row ? n.closest("[data-key]")?.dataset.key === sig.row : n.dataset.key != null || !n.closest("[data-key]"));
    const again = hit.isConnected ? hit : [...document.querySelectorAll(sig.tag)].find(same);
    if (!again) return;
    passing = true;
    try {
      again.click();
    } finally {
      passing = false;
    }
  }, true);

  /**
   * An editor of `path` in `box`: numbered lines beside a field; Save (Ctrl+S) writes the file
   * (host.git.write), Cancel (Esc) asks before dropping edits. `E`: `{ orig, text }`; `done(saved)`.
   */
  /** A draft's key: its repository and its path, so one left in a repository stays there. */
  const dk = (path) => `${repo()}|${path}`;

  function editorInto(box, path, E, done, o = {}) {
    const F = V.fs;
    F.drafts ??= new Map();
    const area = el("textarea", "ed-t");
    area.value = E.text;
    area.spellcheck = false;
    area.setAttribute("aria-label", T("editing", { name: path }));
    const gutter = el("pre", "ed-g");
    // The line numbers, a line changed since the last commit marked (`o.marks`: line -> a, m, d).
    // Drawn again only when the number of lines changes, not at every key.
    let lines = -1;
    const count = () => {
      const n = area.value.split("\n").length;
      if (n === lines) return void (gutter.scrollTop = area.scrollTop);
      lines = n;
      const kids = [];
      for (let i = 1; i <= n; i++) {
        const m = o.marks?.get(i);
        kids.push(el("span", m ? `gm-${m}` : "", String(i)), "\n");
      }
      gutter.replaceChildren(...kids);
      gutter.scrollTop = area.scrollTop;
    };
    count();
    const state = el("span", "ed-s");
    const dirty = () => area.value !== E.orig;
    const save1 = U.btn(T("save"), () => save(), "sm primary");
    const undo1 = U.btn(o.always ? T("revertEdits") : T("cancel"), () => cancel(), "sm quiet");
    const mark = () => {
      state.textContent = dirty() ? T("unsaved") : o.always ? "" : T("noEdits");
      // Always open (Changes): Save and Revert only once something was typed.
      if (o.always) save1.hidden = undo1.hidden = !dirty();
    };
    mark();
    area.addEventListener("input", () => {
      E.text = area.value;
      dirty() ? F.drafts.set(dk(path), area.value) : F.drafts.delete(dk(path));
      count();
      mark();
    });
    area.addEventListener("scroll", () => (gutter.scrollTop = area.scrollTop));
    area.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") (e.preventDefault(), save());
      else if (e.key === "Escape" && (!o.always || dirty())) (e.preventDefault(), cancel());
      else if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
        // A tab is typed into the file, not a move to the next button.
        e.preventDefault();
        area.setRangeText("\t", area.selectionStart, area.selectionEnd, "end");
        area.dispatchEvent(new Event("input"));
      }
    });
    async function save() {
      if (!dirty()) return o.always ? null : done(false);
      try {
        await host.git.write({ repo: repo(), path, text: area.value });
      } catch (e) {
        U.note(e?.message || String(e), "err");
        return false;
      }
      F.drafts.delete(dk(path));
      if (live?.area === area) live = null;
      await Git.refresh(true);
      done(true);
      return true;
    }
    // The editor open now, for leaveEdit: asked before anything takes the user away from it.
    live = {
      area,
      name: GitDiff.split(path)[0],
      dirty,
      save,
      drop: () => {
        F.drafts.delete(dk(path));
        live = null;
        done(false);
      },
    };
    async function cancel() {
      if (dirty() && !(await U.ask(T("dropEditsQ", { name: GitDiff.split(path)[0] }), { ok: T("draftDrop"), danger: true }))) return area.focus();
      F.drafts.delete(dk(path));
      if (live?.area === area) live = null;
      done(false);
    }
    const lead = o.always ? [] : [U.ico("pen"), el("b", "", T("editingWork"))];
    const bar = el("div", `ed-b${o.always ? " live" : ""}`, ...lead, ...(o.lead || []), state, el("span", "g-grow"), ...(o.tools || []), undo1, save1);
    box.replaceChildren(el("div", "ed", bar, el("div", "ed-w", gutter, area)));
    if (!o.always) {
      area.focus();
      // At the line asked for: the caret at its start, it a few lines from the top.
      if (o.line > 1) {
        const lines = area.value.split("\n");
        const at = lines.slice(0, o.line - 1).reduce((n, l) => n + l.length + 1, 0);
        area.setSelectionRange(at, at);
        const h = parseFloat(getComputedStyle(area).lineHeight) || 19.5;
        area.scrollTop = Math.max(0, (o.line - 4) * h);
        gutter.scrollTop = area.scrollTop;
      }
    }
    return area;
  }

  /** From a working file's diff (or a new file whole), which of its lines changed: a added, m changed, d a line taken away before it. */
  async function changeMarks(f) {
    const marks = new Map();
    let got;
    try {
      got = await host.git.diff({ repo: repo(), of: f.x === "?" ? "untracked" : "work", paths: [f.path], context: 0 });
    } catch {
      return marks;
    }
    for (const file of GitDiff.parse(got.text || "")) {
      for (const h of file.hunks) {
        let gone = 0;
        let last = 0;
        for (const l of h.lines) {
          if (l.t === "-") gone++;
          else if (l.t === "+") {
            marks.set(l.n, gone > 0 ? "m" : "a");
            if (gone > 0) gone--;
            last = l.n;
          } else {
            if (gone > 0 && l.n) marks.set(l.n, marks.get(l.n) || "d");
            gone = 0;
            if (l.n) last = l.n;
          }
        }
        if (gone > 0) marks.set(Math.max(1, last || h.newStart || 1), marks.get(last) || "d");
      }
    }
    return marks;
  }

  /** The commits that touched the file on the branch read, and what one did to it. */
  async function fileHistory(path) {
    const F = V.fs;
    const h = P.files.hist;
    F.hpath = path;
    const bar = histBar(F, () => fileHistory(F.hpath));
    // What is typed in the bar narrows it: the words in the messages, the author.
    const by = { ...(F.hq ? { search: F.hq } : {}), ...(F.ha ? { author: F.ha } : {}) };
    const key = `${repo()}|${fsRef()}|${path}|${F.hq || ""}|${F.ha || ""}`;
    if (F.histKey !== key) {
      F.histKey = key;
      F.hist = null;
      waiting(h.list);
      let r;
      try {
        r = await host.git.log({ repo: repo(), ref: fsRef(), ...(path ? { paths: [path] } : {}), ...by, limit: 200 });
      } catch (e) {
        if (F.histKey === key) (h.list.classList.remove("old"), h.list.replaceChildren(el("div", "dm warn", e?.message || String(e))));
        return;
      }
      if (F.histKey !== key) return;
      F.hist = r.commits || [];
      F.histMore = r.more;
      // The list alone at first: a commit's diff shows once one is clicked.
      F.histSel = null;
    }
    // Asked for again while it is read: the first asker draws it.
    if (!F.hist) return;
    h.list.classList.remove("old");
    const list = F.hist;
    // A click opens its diff below; the same click again closes it.
    const pick = (c) => ((F.histSel = F.histSel === c.id ? null : c.id), fileHistory(path));
    const rows = list.map((c) => commitRow(c, null, 0, c.id === F.histSel, pick, { icons: true, subject: F.hq }));
    if (!rows.length) rows.push(el("div", "dm", T(F.hq || F.ha ? "foundNone" : "noFileHistory")));
    h.list.classList.toggle("dense", V.histDense);
    bar.say(list, F.histMore);
    host.ui.keepFocus(h.list, () => h.list.replaceChildren(...rows));
    // Past the first 200: the next, as the list is scrolled to its end or Load more is clicked.
    moreAtEnd(h.list, F.histMore && list.length > 0, async () => {
      const r = await host.git.log({ repo: repo(), ref: fsRef(), ...(path ? { paths: [path] } : {}), ...by, skip: list.length, limit: 200 });
      if (F.histKey !== key) return;
      F.hist = [...list, ...(r.commits || [])];
      F.histMore = r.more;
      fileHistory(path);
    });
    const c = list.find((x) => x.id === F.histSel);
    const [name] = GitDiff.split(path);
    h.node.classList.toggle("open", !!c);
    layOf(h.node);
    h.v.node.hidden = !c;
    const shut = U.iconBtn("close", T("closeDiff"), () => closeFileDiff(path));
    h.v.show(c ? {
      key: `fh:${c.id}:${path}`,
      file: { path },
      letter: "M",
      // Which commit, then the commit whole in Commits, and the way to close it.
      buttons: [el("span", "fh-t", el("span", "mono", c.id.slice(0, 7)), " ", c.subject), U.btn(T("openCommit"), () => openCommit(c.id), "sm quiet", "commit")],
      end: [layButtons(), shut],
      load: (o) => host.git.diff({ repo: repo(), of: "commit", commit: c.id, ...(path ? { paths: [path] } : {}), ...o }),
      empty: T("noChangeIn", { name }),
    } : null);
  }

  /** Closes the diff under a file's history, the list taking the room again. */
  function closeFileDiff(path) {
    V.fs.histSel = null;
    fileHistory(path);
    P.files.hist.list.querySelector(".cr")?.focus();
  }

  /** Commits, at commit `id`. */
  function openCommit(id) {
    Object.assign(V.hist, { sel: id, want: id, detail: null, all: true, loaded: false });
    setTab("history");
  }

  /** The file on the branch read against the same file on another branch. */
  async function fileCompare(path) {
    const F = V.fs;
    const c = P.files.cmp;
    const all = await branches();
    const head = fsRef();
    const cur = all.find((x) => x.current);
    const def = head !== (cur?.name || "HEAD") ? cur?.name : all.find((x) => x.kind === "local" && !x.current && /^(main|master|dev|develop)$/.test(x.name))?.name || all.find((x) => x.name === cur?.upstream)?.name;
    // Else any other branch here: a file is compared with something rather than nothing.
    if (!F.base || !all.some((x) => x.name === F.base) || F.base === head) F.base = def || all.find((x) => x.kind === "local" && x.name !== head)?.name || null;
    const pick = branchPicker(F.base, { exclude: head, pick: (y) => ((F.base = y.name), fileCompare(path)) });
    const flip = U.iconBtn("swap", T("swapSides"), () => ((F.flip = !F.flip), fileCompare(path)), `bx-flip${F.flip ? " on" : ""}`);
    flip.setAttribute("aria-pressed", String(!!F.flip));
    U.put(c.bar, ...(F.flip ? [el("span", "bx-l", T("fileOn")), pick, el("span", "bx-l", T("against")), el("b", "bx-n", fsLabel())] : [el("span", "bx-l", T("fileCompareHead", { head: fsLabel() })), pick]), flip);
    if (!F.base) return c.v.show(null);
    // ⇄: the other branch's file against this one's.
    const [base, headSide] = F.flip ? [head, F.base] : [F.base, head];
    c.v.show({
      key: `fc:${base}:${headSide}:${path}`,
      file: { path },
      letter: "M",
      load: (o) => host.git.diff({ repo: repo(), of: "range", base, head: headSide, paths: [path], ...o }),
      empty: T("sameOnBoth", { base: F.base }),
    });
  }

  /** Who wrote each line of the file, as the branch read has it: a run of lines of one commit says so once. */
  async function fileBlame(path) {
    const F = V.fs;
    const box = P.files.blame;
    const key = `${repo()}|${fsRef()}|${path}`;
    if (F.blameKey === key && box.firstChild) return;
    F.blameKey = key;
    waiting(box);
    let b;
    try {
      b = await host.git.blame({ repo: repo(), ref: fsRef(), path });
    } catch (e) {
      if (F.blameKey === key) (box.classList.remove("old"), box.replaceChildren(el("div", "dm warn", e?.message || String(e))));
      return;
    }
    if (F.blameKey !== key) return;
    box.classList.remove("old");
    const times = Object.values(b.commits).map((c) => c.time);
    const [oldest, newest] = [Math.min(...times), Math.max(...times)];
    // Warmer is newer: the commits from the oldest to the newest on one scale.
    const warm = (t) => (newest > oldest ? (t - oldest) / (newest - oldest) : 1);
    const rows = [];
    let prev = null;
    b.lines.forEach(([id, text], i) => {
      const c = b.commits[id] || {};
      const first = id !== prev;
      prev = id;
      const who = el("span", "bl-w");
      if (first) {
        const sha = el("button", "bl-id mono", id.slice(0, 7));
        sha.type = "button";
        sha.title = `${c.summary}\n${c.author} · ${U.when(c.time)}`;
        sha.addEventListener("click", () => openCommit(id));
        who.append(el("b", "", c.author || ""), el("span", "bl-t", U.rel(c.time)), sha);
        who.title = c.summary || "";
      }
      const row = el("div", `bl${first ? " bl-f" : ""}`, el("span", "bl-a"), who, el("span", "dn", String(i + 1)), el("span", "dc", text));
      row.style.setProperty("--age", String(Math.round(warm(c.time) * 100)));
      rows.push(row);
    });
    if (b.cut) rows.push(el("div", "dm warn fv-n", T("blameCut")));
    box.style.setProperty("--nw", `${String(b.lines.length).length + 2}ch`);
    box.replaceChildren(...(rows.length ? rows : [el("div", "dm", T("emptyFile"))]));
  }

  // ---- Home: the repositories ----
  /** What each repository holds (host.git.summary), read when Home opens; the open one's status is live. */
  const sums = new Map();
  async function loadSummaries() {
    // Each asks git three things at a time (svc/git summary): a few repositories at once, and a
    // card filled as its own is known, not when the slowest is.
    await inLanes(S.repos.filter((r) => !r.missing), async (r) => {
      const had = JSON.stringify(sums.get(r.id));
      try {
        sums.set(r.id, await host.git.summary({ repo: r.id }));
      } catch (e) {
        sums.set(r.id, { error: e?.message || String(e) });
      }
      if (V.home && JSON.stringify(sums.get(r.id)) !== had) draw();
    }, 3);
  }

  function openHome(on) {
    // Home needs nothing of a repository still being read.
    if (on) lift();
    const show = () => {
      toward(on ? -18 : 18, 0);
      V.home = on;
      if (on) loadSummaries();
      draw();
      if (on) GitMove.cascade(P.blank.querySelectorAll(".hm-c,.hm-r:not(.hm-hr)"));
      return openTab();
    };
    steady(show, 400);
    remember();
  }

  /** A number and what it counts, as a card shows it: `12 nhánh`. */
  const stat = (icon, n, key) => (n == null ? null : el("span", "hm-st", U.ico(icon), el("b", "", host.format?.number ? host.format.number(n, { digits: 0 }) : String(n)), T(key, { n })));

  /** When each repository's card first had its figures. */
  const counted = new Map();
  function drawHome() {
    const grid = V.homeView !== "list";
    const fmt = (n) => (n == null ? "" : host.format?.number ? host.format.number(n, { digits: 0 }) : String(n));
    const rows = S.repos.map((r) => {
      // The repository open last has a live status: its changes and sync are said, not that it is picked.
      const st = r.id === S.repo ? S.status : null;
      const sum = sums.get(r.id);
      const ok = sum && !sum.error;
      const pills = [];
      if (r.missing) pills.push(el("span", "pl warn", T("missing")));
      const branch = st ? Git.branchOf(st) : sum?.branch ?? (ok ? T("detachedShort") : null);
      if (branch) pills.push(el("span", "pl", U.ico("branch"), branch));
      if (st) {
        const n = st.files.length + (st.more || 0);
        pills.push(el("span", `pl ${n ? "warn" : "ok"}`, n ? T("cardChanged", { n }) : T("cardClean")));
        if (st.ahead) pills.push(el("span", "pl hot", `↑${st.ahead}`));
        if (st.behind) pills.push(el("span", "pl warn", `↓${st.behind}`));
        if (st.doing) pills.push(el("span", "pl err", T("doing", { what: st.doing })));
      }
      // Where it is pushed, read as a person would: no scheme, user or .git, %2F and the like decoded.
      let remote = sum?.remote ? sum.remote.replace(/^[a-z+]+:\/\//i, "").replace(/^[^@/]+@/, "").replace(/\.git$/, "") : "";
      try {
        remote = decodeURIComponent(remote);
      } catch {}
      const where = remote ? `${r.path}  ·  ${remote}` : r.path;
      const more = U.iconBtn("dots", T("more"), (e, b) =>
        U.menu(b, [
          { label: T("showFolder"), icon: "folder", disabled: r.missing, run: () => host.git.open({ repo: r.id }).catch(U.fail) },
          { label: T("removeRepo"), icon: "close", run: () => removeRepo(r) },
        ], { right: true }),
      );
      const letter = el("span", "hm-i", (r.name[0] || "?").toUpperCase());
      const name = el("div", "hm-tt", el("b", "", r.name), el("div", "hm-p", where));
      name.title = where;
      let row;
      if (grid) {
        const stats = ok ? [
          stat("branch", sum.branches, "statBranches"),
          // The branches on its remotes: six figures, two rows of three.
          stat("cloud", sum.remotes, "statRemotes"),
          stat("tag", sum.tags, "statTags"),
          stat("commit", sum.commits, "statCommits"),
          stat("file", sum.files, "statFiles"),
          sum.size != null ? el("span", "hm-st", U.ico("disk"), el("b", "", size(sum.size)), T("statSize")) : null,
        ].filter(Boolean) : [];
        // When it last changed, at the end of the branch's row; the commit's message on hover only.
        const last = sum?.last ? el("span", "hm-lw", U.ico("clock"), U.rel(sum.last.time)) : null;
        if (last) last.title = `${sum.last.subject}\n${sum.last.author} · ${U.when(sum.last.time)}`;
        // Six bars while they are read: the card keeps their room, and does not grow when they come.
        const figures = stats.length ? el("div", "hm-sts", ...stats) : !sum && !r.missing ? el("div", "hm-sts none", ...Array.from({ length: 6 }, () => el("span", "hm-st"))) : null;
        // They fade in the first time only; a card drawn again meanwhile (another repository's
        // came) goes on from there.
        if (stats.length) {
          if (!counted.has(r.id)) counted.set(r.id, Date.now());
          const past = Date.now() - counted.get(r.id);
          if (past < 260) (figures.className += " fresh"), figures.style.setProperty("animation-delay", `-${past}ms`);
        }
        row = el("div", `hm-c${r.missing ? " gone" : ""}`, el("div", "hm-n", letter, name, more), el("div", "hm-pl", ...pills, last), figures);
      } else {
        // A table: each number in its own column, right-aligned, under its heading.
        const num = (n) => el("span", "hm-num", fmt(n));
        const last = el("div", "hm-lt", sum?.last ? el("span", "hm-ls", sum.last.subject) : null, sum?.last ? el("span", "hm-lw", U.rel(sum.last.time)) : null);
        if (sum?.last) last.title = `${sum.last.subject}\n${sum.last.author} · ${U.when(sum.last.time)}`;
        row = el("div", `hm-r${r.missing ? " gone" : ""}`, el("div", "hm-n", letter, name), el("div", "hm-pl", ...pills), num(ok ? sum.branches : null), num(ok ? sum.tags : null), num(ok ? sum.commits : null), num(ok ? sum.files : null), el("span", "hm-num", ok && sum.size != null ? size(sum.size) : ""), last, more);
      }
      if (sum?.error) row.append(el("div", "hm-err", sum.error));
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.dataset.repo = r.id;
      const open = () => {
        if (r.missing) return;
        if (r.id === S.repo) return openHome(false);
        V.home = false;
        Git.select(r.id);
      };
      row.addEventListener("click", (e) => !e.target.closest("button") && open());
      row.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && e.target === row && (e.preventDefault(), open()));
      return row;
    });
    const seg = el("div", "g-seg hm-v");
    for (const [k, icon, label] of [["grid", "grid", T("viewGrid")], ["list", "list", T("viewList")]]) {
      const b = el("button", "", U.ico(icon));
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", String((V.homeView === "list") === (k === "list")));
      b.addEventListener("click", () => ((V.homeView = k), host.storage.set("homeView", k).catch(() => {}), draw()));
      seg.append(b);
    }
    const add = () => U.btn(T("addRepo"), async () => {
      // Home stays unless a repository was added: Cancel in the picker leaves the list as it was.
      if (!(await addRepo())) return;
      V.home = false;
      draw();
      openTab();
    }, "primary", "plus");
    // Add a repository stays beside the view's buttons in both views: nothing moves when the view changes.
    if (!grid) {
      const th = (key, cls = "") => el("span", `hm-th${cls}`, T(key));
      rows.unshift(el("div", "hm-r hm-hr", th("colRepo"), th("colState"), th("statBranches", " n"), th("statTags", " n"), th("statCommits", " n"), th("statFiles", " n"), th("statSize", " n"), th("colLast"), el("span", "")));
    }
    return el(
      "div",
      `hm${grid ? "" : " wide"}`,
      el("div", "hm-h", el("div", "hm-ht", el("h2", "", T("homeTitle"), el("span", "cs-n", String(S.repos.length))), el("p", "", T("homeHint"))), el("div", "hm-x", seg, add())),
      el("div", grid ? "hm-g" : "hm-l", ...rows),
    );
  }

  // ---- Changes ----
  const keyOf = (sel) => (sel ? `${sel.staged ? "s" : "w"}:${sel.path}` : "");

  /** Changes, with the stashes under the lists: `stashes` (buildStashes) lends its list and its detail. */
  function buildChanges(stashes, branchBtn, sync) {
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
      U.menu(b, [{ label: T("discardAll"), icon: "undo", danger: true, disabled: !unstaged.length, run: discardAll }], { right: true });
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
    // Stash beside Commit: both are what to do with the changes on the left.
    const stash = U.btn(T("stashShort"), stashSave, "quiet cm-s", "stash");
    stash.title = T("stashSave").replace("…", "");
    // The stashes, folded under the lists; open while there are some.
    const count = el("span", "cs-n");
    const sum = el("summary", "cs", el("span", "cs-t", T("stashes")), count);
    const box = el("details", "sb", sum, stashes.list);
    box.open = true;
    lists.append(box);
    // The branch checked out, how it stands with its remote, and Fetch, Pull and Push: here, by
    // the commit they follow, as Visual Studio's Git Changes has them; not over every place.
    const side = el("aside", "cl", el("div", "cs-sy", branchBtn, sync), el("div", "cm", msg, el("div", "cm-r", commit, stash, el("label", "cm-a", amend, el("span", "", T("amendShort"))), el("span", "g-grow"), more)), banner, lists);
    side.querySelector(".cm-a").title = T("amend");
    // A double-click on a line of the diff: the file edited there, at that line.
    v.node.addEventListener("dblclick", (e) => {
      const row = e.target.closest(".dl, .dl2");
      if (!row || e.target.closest(".dh, button")) return;
      const { unstaged } = Git.lists(S.status);
      const f = V.sel && !V.sel.staged && unstaged.find((x) => x.path === V.sel.path);
      if (!editable(f, false)) return;
      // The line of the file as it is now: the row's own, else the next row that has one.
      const numOf = (r) => Number((r.classList.contains("dl2") ? r.children[2] : r.children[1])?.textContent) || 0;
      let n = numOf(row);
      for (let r = row.nextElementSibling; !n && r; r = r.nextElementSibling) if (r.matches(".dl, .dl2")) n = numOf(r);
      window.getSelection?.()?.removeAllRanges();
      openChangeEditor(f, n || 1);
    });
    // Where a changed file is edited, in place of its diff.
    const ed = el("div", "dv-b fv ch-ed");
    ed.hidden = true;
    return { node: el("div", "cols", side, el("div", "ch-m", v.node, stashes.detail, ed)), msg, commit, stash, amend, banner, lists, v, box, count, ed };
  }

  function drawCommit() {
    const c = P.changes;
    const { staged, unstaged, conflicts } = Git.lists(S.status);
    c.commit.textContent = staged.length ? T("commitN", { n: staged.length }) : unstaged.length && !V.amend ? T("commitAll") : T("commit");
    c.commit.disabled = !!S.busy || conflicts.length > 0 || (!V.amend && !staged.length && !unstaged.length);
    c.amend.checked = V.amend;
    c.stash.disabled = !!S.busy || !S.status?.files?.length;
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
      // Edited here, the working folder's file: what is staged stays, the edit is a change on top.
      if (f.x !== "D" && f.y !== "D") t.lead = [editButtons(f.path, null)[1]];
      t.actions = [U.btn(T("unstage"), () => unstage([f]), "sm", "minus")];
      // A hunk goes back out of what is staged; with the whole file shown, a hunk is the file.
      t.hunkActions = (file, h) => [{ label: T("unstageHunk"), icon: "minus", run: () => op(null, () => hunk("index", true)(file, h)) }];
    } else {
      if (editable(f, false)) {
        t.lead = [editButtons(f.path, null)[1]];
        // Edited where it is read: a double-click on a line opens the editor there.
        t.hint = T("dblEdit");
      }
      t.actions = [U.btn(T("discard"), () => discard([f]), "sm quiet", "undo"), U.btn(T("stage"), () => stage([f]), "sm hot", "plus")];
      if (!untracked) {
        t.hunkActions = (file, h) => [
          { label: T("discardHunk"), icon: "undo", danger: true, run: async () => (await U.ask(T("discardHunkQ", { name: f.path }), { ok: T("discardOk"), danger: true })) && op(null, () => hunk("work", true)(file, h)) },
          { label: T("stageHunk"), icon: "plus", run: () => op(null, () => hunk("index", false)(file, h)) },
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
      // Another file while one is edited: its edits stay as a draft (Files says so, Edit goes on).
      if (V.chEdit && V.chEdit.path !== f.path) {
        if (V.fs.drafts?.has(V.chEdit.path)) U.note(T("draftKeptFor", { name: GitDiff.split(V.chEdit.path)[0] }));
        V.chEdit = null;
      }
      V.sel = { path: f.path, staged: stagedSide };
      V.st.pane = false;
      showChangesPane();
      drawChanges();
    };
    const row = (f, stagedSide, letter, actions) => U.fileRow(f, { letter, actions, key: keyOf({ path: f.path, staged: stagedSide }), selected: keyOf(V.sel) === keyOf({ path: f.path, staged: stagedSide }), onPick: pick(stagedSide) });
    const section = (title, n, tools, rows, kind = "") => (n ? [el("div", `cs${kind}`, el("span", "cs-t", title), el("span", "cs-n", String(n)), el("span", "g-grow"), ...tools), ...rows] : []);
    const out = [
      ...section(T("conflicts"), conflicts.length, [], conflicts.map((f) => row(f, false, "U", [U.iconBtn("plus", T("stage"), () => stage([f]))])), " k-conflict"),
      ...section(T("staged"), staged.length, [U.iconBtn("minus", T("unstageAll"), () => op(null, (id) => host.git.unstage({ repo: id, all: true })))], staged.map((f) => row(f, true, f.x, [U.iconBtn("minus", T("unstage"), () => unstage([f]))])), " k-staged"),
      ...section(
        T("unstaged"),
        unstaged.length,
        [U.iconBtn("plus", T("stageAll"), () => op(null, (id) => host.git.stage({ repo: id, all: true })))],
        unstaged.map((f) => row(f, false, f.x === "?" ? "?" : f.y, [U.iconBtn("undo", T("discard"), () => discard([f])), U.iconBtn("plus", T("stage"), () => stage([f]))])),
      ),
    ];
    if (st?.more) out.push(el("div", "cl-more", T("moreFiles", { n: st.more })));
    if (!out.length) out.push(el("div", "g-empty small", el("div", "g-empty-icon", U.ico("check")), el("h2", "", T("clean")), el("p", "", T("cleanHint"))));
    const put = () => {
      const top = c.lists.scrollTop;
      host.ui.keepFocus(c.lists, () => c.lists.replaceChildren(...out, c.box));
      c.lists.scrollTop = top;
    };
    // Known by its path: from one list to the other it is the same file.
    HOLD.node ? put() : GitMove.rows(c.lists, ".fr", put, { key: (n) => (n.dataset.key || "").slice(2) });

    const f = V.sel && (V.sel.staged ? staged : [...conflicts, ...unstaged]).find((x) => x.path === V.sel.path);
    if (V.chEdit && f && V.chEdit.path === f.path && editable(f, V.sel?.staged)) return;
    if (V.chEdit) (V.chEdit = null), showChangesPane();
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
  /**
   * A row's piece of the graph, `ROW` high, or `h` for a list whose rows are another height.
   * `dot`: "m" a merge (filled, as Visual Studio draws it), "h" the commit checked out (larger).
   */
  function graphCell(g, lanes, h = ROW, dot = "") {
    const ROW = h;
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
    // The way to the first parent is the commit's own line, in its colour to the end, also where
    // it runs into another's; to a merge's other parents, the colour of the line they are on.
    g.bottoms.forEach((j, k) => line(j === g.col ? `M${x(j)} ${mid}V${ROW}` : `M${x(g.col)} ${mid}C${x(g.col)} ${mid * 1.6} ${x(j)} ${mid * 1.3} ${x(j)} ${ROW}`, k ? j : g.col));
    const c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("cx", String(x(g.col)));
    c.setAttribute("cy", String(mid));
    c.setAttribute("r", dot === "h" ? "5" : dot === "m" ? "4" : "3.6");
    c.setAttribute("class", `cg-d c${g.col % 6}${dot ? ` ${dot}` : ""}`);
    s.append(c);
    return s;
  }

  /**
   * Whether `name`, a branch as git writes it on a commit, is a remote's: its first part is a
   * remote's name. A / alone does not say so: COLL68/develop may well be a branch here.
   */
  function ofRemote(name) {
    const at = name.indexOf("/");
    if (at < 0) return false;
    const r = name.slice(0, at);
    return r === "origin" || V.br.remotes.includes(r) || (S.status?.upstream || "").startsWith(`${r}/`);
  }

  /**
   * A branch or a tag on a commit, as a small tag of its kind's icon and colour: `HEAD -> dev` is
   * the branch in front. `also`: the remotes' branches of the same name on the same commit, said
   * by a cloud at its end.
   */
  function refChip(r, also = []) {
    const head = r.startsWith("HEAD -> ");
    const tag = r.startsWith("tag: ");
    const name = head ? r.slice(8) : tag ? r.slice(5) : r;
    const kind = name === "HEAD" ? "head" : tag ? "tag" : ofRemote(name) ? "remote" : head ? "head" : "local";
    const c = el("span", `rc ${kind}`, U.ico(name === "HEAD" ? "commit" : tag ? "tag" : kind === "remote" ? "cloud" : "branch"), el("span", "rc-n", name), also.length ? U.ico("cloud") : null);
    c.title = also.length ? `${name}\n${T("alsoOn", { refs: also.join(", ") })}` : name;
    return c;
  }

  /** The tags of commit `c`: a branch and the remote's it agrees with are one; `max` at most, then +n. */
  function refChips(refs, max = Infinity) {
    const nameOf = (r) => r.replace(/^HEAD -> /, "");
    const there = (r) => !r.startsWith("tag: ") && ofRemote(nameOf(r));
    // origin/HEAD only repeats which branch the remote has in front.
    const all = refs.filter((r) => !(there(r) && r.endsWith("/HEAD")));
    const twins = new Map(all.filter((r) => !r.startsWith("tag: ") && !there(r)).map((r) => [nameOf(r), []]));
    const own = all.filter((r) => {
      const twin = there(r) && twins.get(r.slice(r.indexOf("/") + 1));
      if (twin) twin.push(r);
      return !twin;
    });
    const chips = own.slice(0, max).map((r) => refChip(r, twins.get(nameOf(r))));
    if (own.length > max) {
      const rest = el("span", "rc", `+${own.length - max}`);
      rest.title = own.slice(max).join("\n");
      chips.push(rest);
    }
    return chips;
  }

  /** A row of a list of commits. `hl`: what a search matched, marked: `{ subject, author, id }`, each lower case. */
  /**
   * The head of a history's list: what it holds, then the switch between a commit on two lines
   * and on one (V.histDense, kept), which every such list follows at once.
   */
  /**
   * The end of a history's list when there is more: Load more, and the next commits fetched by
   * themselves once the list is scrolled near its end. `load` fetches and draws them.
   */
  function moreAtEnd(list, more, load) {
    if (!more) return;
    let busy = false;
    const go = async () => {
      if (busy) return;
      busy = true;
      b.disabled = true;
      b.textContent = T("loading");
      try {
        await load();
      } catch (e) {
        U.fail(e);
        busy = false;
        b.disabled = false;
        b.textContent = T("loadMore");
      }
    };
    const b = U.btn(T("loadMore"), go, "hs-more fh-more");
    list.append(b);
    // One handler, put in place of the last one's: the list of a file's history is kept between draws.
    list.onscroll = () => list.scrollTop + list.clientHeight >= list.scrollHeight - 200 && go();
  }

  /**
   * The bar over a history (a file's, a folder's, a branch's), in place of a line saying what it
   * holds: its words searched in the messages, its author (suggested, the most commits first),
   * how many were found, the switch between two lines and one. `st.hq`, `st.ha`: what is typed;
   * `run`, a pause after a key, fetches the history again with them. Made once and kept by `st`,
   * so what is typed and the focus stay while the list is drawn anew.
   */
  /**
   * Who wrote the commits, suggested under `input` as it is typed, in the app's own box (not the
   * webview's list): the name, its email and commits under it, the most commits first; ↑ ↓ move,
   * Enter or a click takes one (an input event follows, as if typed), Esc closes. `scope()`: the
   * arguments of git.authors, read once for each.
   */
  function suggestAuthors(input, scope = () => ({})) {
    input.setAttribute("autocomplete", "off");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("role", "combobox");
    const boxId = `sg-${Math.random().toString(36).slice(2, 8)}`;
    input.setAttribute("aria-controls", boxId);
    const cache = new Map();
    let box = null;
    let hit = [];
    let at = -1;
    let taking = false;
    // Whether the field has the focus, by its own events (a window without the focus has none to read).
    let on = false;
    const load = async () => {
      const args = scope();
      const key = `${repo()}|${JSON.stringify(args)}`;
      if (!cache.has(key)) cache.set(key, host.git.authors({ repo: repo(), ...args }).then((r) => r.authors || [], () => []));
      return cache.get(key);
    };
    const close = () => {
      box?.remove();
      box = null;
      at = -1;
      input.setAttribute("aria-expanded", "false");
    };
    const take = (a) => {
      taking = true;
      input.value = a.name;
      close();
      input.dispatchEvent(new Event("input"));
      taking = false;
    };
    const draw = () => {
      if (!hit.length || !on) return close();
      if (!box) {
        box = el("div", "g-menu sg");
        box.id = boxId;
        box.setAttribute("role", "listbox");
        // Inside the screen, so its icons and marks are drawn as the screen's are.
        (root || document.body).append(box);
        input.setAttribute("aria-expanded", "true");
      }
      const r = (input.closest(".hx-l") || input).getBoundingClientRect();
      Object.assign(box.style, { position: "fixed", left: `${Math.round(r.left)}px`, top: `${Math.round(r.bottom + 4)}px`, minWidth: `${Math.round(Math.max(r.width, 260))}px` });
      const q = input.value.trim().toLowerCase();
      box.replaceChildren(...hit.map((a, i) => {
        const b = el("button", `g-mi sg-i${i === at ? " on" : ""}`, U.avatar(a.name), el("span", "sg-t", marked("sg-n", a.name, q), el("span", "sg-e", `${a.email} · ${T("commitsN", { n: a.commits })}`)));
        b.type = "button";
        b.id = `${boxId}-${i}`;
        b.tabIndex = -1;
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", String(i === at));
        // Before the field loses the focus.
        b.addEventListener("mousedown", (e) => (e.preventDefault(), take(a)));
        return b;
      }));
    };
    const show = async () => {
      if (taking) return;
      const all = await load();
      const q = input.value.trim().toLowerCase();
      hit = all.filter((a) => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)).slice(0, 8);
      // The name typed in full is taken: nothing left to suggest.
      if (hit.length === 1 && hit[0].name.toLowerCase() === q) hit = [];
      at = Math.min(at, hit.length - 1);
      draw();
      at >= 0 ? input.setAttribute("aria-activedescendant", `${boxId}-${at}`) : input.removeAttribute("aria-activedescendant");
    };
    input.addEventListener("focus", () => ((on = true), show()));
    // A press anywhere else closes it, as the field may keep the focus in a window without it.
    document.addEventListener("pointerdown", (e) => box && !box.contains(e.target) && e.target !== input && ((on = false), close()), true);
    input.addEventListener("input", show);
    input.addEventListener("blur", () => ((on = false), setTimeout(() => !on && close(), 120)));
    input.addEventListener("keydown", (e) => {
      if (!box) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        at = (at + (e.key === "ArrowDown" ? 1 : -1) + hit.length) % hit.length;
        draw();
        input.setAttribute("aria-activedescendant", `${boxId}-${at}`);
      } else if (e.key === "Enter" && at >= 0) (e.preventDefault(), e.stopPropagation(), take(hit[at]));
      else if (e.key === "Escape") (e.preventDefault(), e.stopImmediatePropagation(), close());
    });
  }

  function histBar(st, run) {
    if (st.hbar) return st.hbar;
    let wait = 0;
    const later = () => {
      clearTimeout(wait);
      wait = setTimeout(() => ((st.hq = q.value.trim()), (st.ha = a.value.trim()), run()), 300);
    };
    const field = (cls, ph) => {
      const f = el("input", `hx-f ${cls}`);
      f.type = "search";
      f.placeholder = ph;
      f.spellcheck = false;
      f.autocomplete = "off";
      f.setAttribute("aria-label", ph);
      f.addEventListener("input", later);
      f.addEventListener("keydown", (e) => e.key === "Escape" && f.value && (e.stopPropagation(), (f.value = ""), later()));
      return f;
    };
    const q = field("fb-q", T("searchMessages"));
    const a = field("fb-a", T("scope_author"));
    suggestAuthors(a);
    const count = el("span", "fb-n");
    const bar = el("div", "fh-hd hb", el("label", "hx-l fb-ql", U.ico("search"), q), el("label", "hx-l fb-al", U.ico("user"), a), count, histSwitch());
    st.hbar = bar;
    bar.say = (list, more) => {
      const on = !!(st.hq || st.ha);
      count.textContent = !on ? "" : !list.length ? T("foundNone") : T(more ? "foundMore" : list.length === 1 ? "foundOne" : "foundN", { n: list.length });
    };
    return bar;
  }

  /** `fn` draws anew what holds `bar`: the field that had the focus has it again, its caret kept. */
  function keepBar(bar, fn) {
    const f = bar.contains(document.activeElement) ? document.activeElement : null;
    const at = f ? [f.selectionStart, f.selectionEnd] : null;
    fn();
    if (f && f.isConnected && document.activeElement !== f) {
      f.focus();
      try {
        f.setSelectionRange(...at);
      } catch {}
    }
  }

  /**
   * Where what the commit picked changed shows, beside × of its bar: below the list, beside it,
   * or on the whole pane (the list and its bar out of the way until × or Esc). V.histLay, kept,
   * every history following it at once.
   */
  function layButtons() {
    const seg = el("div", "g-seg fh-lay");
    for (const [k, icon, tip] of [["below", "below", "layBelow"], ["beside", "beside", "layBeside"], ["full", "full", "layFull"]]) {
      const b = U.iconBtn(icon, T(tip), () => {
        V.histLay = k;
        host.storage.set("histLay", k).catch(() => {});
        for (const f of document.querySelectorAll(".fh")) layOf(f);
        for (const x of document.querySelectorAll(".fh-lay button")) x.setAttribute("aria-pressed", String(x.dataset.lay === k));
      });
      b.dataset.lay = k;
      b.setAttribute("aria-pressed", String(V.histLay === k));
      seg.append(b);
    }
    return seg;
  }

  /** A history's pane laid out as V.histLay says. */
  function layOf(node) {
    node.classList.toggle("lay-beside", V.histLay === "beside");
    node.classList.toggle("lay-full", V.histLay === "full");
  }

  /** The switch between a commit on two lines and on one (V.histDense, kept), every history following it at once. */
  function histSwitch() {
    const seg = el("div", "g-seg fh-v");
    for (const [k, icon] of [[false, "rows"], [true, "list"]]) {
      const b = U.iconBtn(icon, T(k ? "histDense" : "histFull"), () => {
        V.histDense = k;
        host.storage.set("histDense", k).catch(() => {});
        for (const l of document.querySelectorAll(".fh-l")) l.classList.toggle("dense", k);
        // A branch's history draws its graph again, its rows another height now.
        if (V.tab === "branches" && V.br.sel && V.br.hon) branchLog(...V.br.hon);
        for (const x of document.querySelectorAll(".fh-v button")) x.setAttribute("aria-pressed", String((x.dataset.dense === "1") === k));
      });
      b.dataset.dense = k ? "1" : "0";
      b.setAttribute("aria-pressed", String(V.histDense === k));
      seg.append(b);
    }
    return seg;
  }

  /**
   * The row `key` of `list` picked, the one before no more: a pick changes two rows, and drawing
   * a list of hundreds again for it was seen as a hitch. False when the row is not there.
   */
  function markPicked(list, rows, key) {
    const all = [...list.querySelectorAll(rows)];
    const now = all.find((r) => r.dataset.key === key);
    if (!now) return false;
    const from = GitMove.markOf(list, `${rows}[aria-selected=true]`);
    for (const r of all) {
      const on = r === now;
      if ((r.getAttribute("aria-selected") === "true") !== on) r.setAttribute("aria-selected", String(on));
      if (r.tabIndex !== (on ? 0 : -1)) r.tabIndex = on ? 0 : -1;
    }
    GitMove.glide(list, `${rows}[aria-selected=true]`, from);
    return true;
  }

  function commitRow(c, g, lanes, selected, onPick, hl = {}) {
    const id = c.id.slice(0, 7);
    const merge = c.parents?.length > 1;
    const dot = c.refs.some((r) => r === "HEAD" || r.startsWith("HEAD -> ")) ? "h" : merge ? "m" : "";
    const up = hl.out?.has(c.id) ? el("span", "cr-up", U.ico("up")) : null;
    if (up) up.title = T("notPushed");
    const row = el(
      "div",
      `cr${merge ? " mg" : ""}${hl.coming ? " in" : ""}`,
      g ? graphCell(g, lanes, hl.rowH, dot) : null,
      hl.icons ? null : U.avatar(c.author),
      // In Commits' list, narrow, the branches are on the second line: the message has the first to itself.
      el("div", "cr-b", el("div", "cr-s", ...(hl.icons ? refChips(c.refs, 3) : []), marked("cr-t", c.subject, hl.subject), up), hl.icons
        // A history's row: who, when and which, each after its mark, in columns of their own.
        ? el("div", "cr-m cr-mi", el("span", "cr-a", U.avatar(c.author), el("span", "", c.author)), el("span", "cr-w", U.ico("clock"), el("span", "", U.rel(c.time))), el("span", "cr-h", U.ico("hash"), el("span", "mono", id)))
        : el("div", "cr-m", marked("", c.author, hl.author), el("span", "", U.rel(c.time)), marked("mono", id, hl.id && c.id.startsWith(hl.id) ? hl.id.slice(0, 7) : ""), c.refs.length ? el("span", "cr-rs", ...refChips(c.refs, 2)) : null)),
    );
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(selected));
    row.tabIndex = selected ? 0 : -1;
    row.dataset.key = c.id;
    row.title = `${c.subject}\n${c.author} · ${U.when(c.time)}`;
    row.addEventListener("click", () => onPick(c));
    return row;
  }

  /** The filters of Commits, besides the branch: each a field, all of them together. */
  const FILTERS = ["search", "author", "file", "since", "until", "id"];
  /** The words' field looks in the message, a file or folder, or the code: its button's icon for each. */
  const SCOPE_ICON = { message: "commit", file: "file", code: "hunk" };
  const filtered = (H) => FILTERS.some((k) => H[k]);

  function buildHistory() {
    const H = V.hist;
    let typing = 0;
    const run = () => (clearTimeout(typing), loadHistory(true), drawFilters());
    // A field of the bar: typed into, it filters after a pause (the code on Enter); Esc clears it.
    const field = (key, cls, type = "search") => {
      const f = el("input", `hx-f ${cls}`);
      f.type = type;
      f.dataset.key = key;
      // Which filter it fills is its data-key, read at each key: the words' field fills the
      // message, the code or the file, as its button says.
      f.addEventListener(type === "date" ? "change" : "input", () => {
        const key = f.dataset.key;
        H[key] = f.value.trim();
        clearTimeout(typing);
        if (type === "date") return run();
        // At once, before the pause that waits for the rest of the word: the search is on its way.
        if (!(key === "search" && H.scope === "code")) (node.classList.add("busy"), (typing = setTimeout(run, 300)));
      });
      f.addEventListener("keydown", (e) => {
        if (e.key === "Enter") run();
        if (e.key === "Escape" && f.value) (e.preventDefault(), e.stopPropagation(), (f.value = ""), (H[f.dataset.key] = ""), run());
      });
      return f;
    };
    // First, which commits: the branch checked out, another branch or tag, or every branch.
    const branch = el("button", "bp hx-br");
    branch.type = "button";
    branch.addEventListener("click", async () => {
      const all = await branches();
      const pick = (ref, every) => ((H.ref = ref), (H.all = every), (H.sel = null), (H.detail = null), run(), remember());
      U.menu(branch, [
        { label: T("allBranches"), icon: "branch", checked: H.all ? true : undefined, run: () => pick(null, true) },
        "-",
        ...branchList({ all, kinds: ["local", "remote", "tag"], checked: (x) => !H.all && (H.ref ? x.name === H.ref : x.current), pick: (x) => pick(x.current ? null : x.name, false) }),
      ], { wide: true });
    });
    // The words: in the message, or (its button) a file or folder, or the code a change added or
    // took away.
    const find = field("search", "hx-q");
    const scope = el("button", "hs-sc");
    scope.type = "button";
    scope.addEventListener("click", () =>
      U.menu(scope, ["message", "file", "code"].map((k) => ({ label: T(`scope_${k}`), icon: SCOPE_ICON[k], hint: T(`hint_${k}`), checked: (H.scope || "message") === k ? true : undefined, run: () => {
        // What is typed goes with the field to the filter it fills now.
        const was = find.dataset.key;
        H.scope = k;
        const now = k === "file" ? "file" : "search";
        if (was !== now) (H[now] = H[was]), (H[was] = "");
        drawFilters();
        find.focus();
        if (find.value.trim()) run();
      } })), { wide: true }),
    );
    const author = field("author", "hx-a");
    // Who wrote the commits, suggested as the name is typed (the most commits first): read once
    // for the repository and the branches looked at, when the field is first used.
    suggestAuthors(author, () => ({ all: !!H.all }));
    const since = field("since", "hx-d", "date");
    const until = field("until", "hx-d", "date");
    const id = field("id", "hx-i");
    const count = el("div", "hs-n");
    const clear = U.btn(T("clearFilters"), () => {
      for (const k of FILTERS) H[k] = "";
      for (const f of [find, author, since, until, id]) f.value = "";
      run();
    }, "sm quiet hx-clear", "close");
    // Ctrl+F in Commits: to the words.
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && V.tab === "history" && !V.home) (e.preventDefault(), find.focus(), find.select());
    });
    const list = el("div", "hs-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".cr");
    const info = el("div", "ci");
    const rv = review();
    const detail = el("div", "hd", info, rv.node);
    // The filter bar across the place, as Azure DevOps has it over its commits: the branch first,
    // then a commit's id (given, it is that commit whatever the rest says: the rest dims and waits),
    // then the words, the author, a file, the days, all of them together; how many were found; a
    // moving line under it while git looks.
    const rest = [
      el("div", "hs-q", scope, find),
      el("label", "hx-l", U.ico("blame"), author),
      el("label", "hx-l hx-dl", el("span", "", T("fromDay")), since),
      el("label", "hx-l hx-dl", el("span", "", T("toDay")), until),
    ];
    const bar = el(
      "div",
      "hx-b",
      branch,
      el("label", "hx-l hx-il", el("span", "hx-hash", "#"), id),
      ...rest,
      el("span", "g-grow"),
      count,
      clear,
      el("div", "hx-run"),
    );
    const node = el("div", "cols hx", bar, el("aside", "hs", list), detail);
    function drawFilters() {
      const k = H.scope || "message";
      U.put(scope, U.ico(SCOPE_ICON[k]), U.ico("chevron"));
      find.dataset.key = k === "file" ? "file" : "search";
      scope.title = `${T("searchIn")}: ${T(`scope_${k}`)}`;
      find.placeholder = T(`find_${k}`);
      find.setAttribute("aria-label", T(`find_${k}`));
      author.placeholder = T("scope_author");
      author.setAttribute("aria-label", T("find_author"));
      id.placeholder = T("scope_id");
      id.setAttribute("aria-label", T("find_id"));
      since.setAttribute("aria-label", T("fromDay"));
      until.setAttribute("aria-label", T("toDay"));
      for (const f of [find, author, since, until, id]) if (f.value !== (H[f.dataset.key] || "")) f.value = H[f.dataset.key] || "";
      const label = H.all ? T("allBranches") : H.ref || Git.branchOf(S.status);
      U.put(branch, U.ico("branch"), el("span", "bp-l", label), U.ico("chevron"));
      branch.title = branch.dataset.label = label;
      clear.hidden = !filtered(H);
      byId();
    }
    // A commit's id given: the branch and the other filters say nothing then; they dim, kept as
    // typed, and come back when the id is cleared.
    function byId() {
      const on = !!id.value.trim();
      for (const n of [branch, ...rest]) {
        n.classList.toggle("off", on);
        n.title = on ? T("offById") : n === branch ? branch.dataset.label || "" : "";
        for (const c of n.matches("button,input") ? [n] : n.querySelectorAll("button,input")) c.disabled = on;
      }
    }
    id.addEventListener("input", byId);
    drawFilters();
    return { node, list, info, rv, detail, count, find, clear, drawFilters };
  }

  /**
   * What the branch checked out and the one it follows have that the other has not, as Visual
   * Studio's Incoming and Outgoing: the commits to pull (`H.inc`, in a group of their own over the
   * list) and the ids of those not pushed (`H.out`, marked ↑). Asked only for a side the status
   * counts any on, and again when that changes (`sideKey`).
   */
  const sideKey = () => {
    const st = S.status;
    return st ? `${S.repo}|${st.oid}|${st.upstream}|${st.gone}|${st.ahead}|${st.behind}` : "";
  };
  /** The commits of the branch checked out, nothing narrowing them: where the two sides are said. */
  const ownList = (H) => !H.ref && !filtered(H);
  function readSides() {
    const H = V.hist;
    const key = sideKey();
    if (H.sides === key) return null;
    if (H.sidesAsked === key) return H.sidesWait;
    H.sidesAsked = key;
    const st = S.status;
    const up = st?.upstream && !st.gone ? st.upstream : null;
    const log = (args) => host.git.log({ repo: repo(), ...args }).then((r) => r.commits || [], () => []);
    return (H.sidesWait = Promise.all([up && st.behind ? log({ ref: up, base: "HEAD", limit: 200 }) : [], up && st.ahead ? log({ base: up, limit: 500 }) : []]).then(([inc, out]) => {
      // Asked again meanwhile, for a branch that moved: this answer tells of what was.
      if (H.sidesAsked === key) Object.assign(H, { sides: key, inc, out: new Set(out.map((c) => c.id)) });
    }));
  }
  /** A fetch, a push from a terminal: the counts moved, the commits did not. */
  const freshSides = () => (ownList(V.hist) ? readSides()?.then(() => V.tab === "history" && V.hist.loaded && drawHistory()) : null);

  async function loadHistory(reset) {
    const H = V.hist;
    if (H.loading && !reset) return;
    H.loading = true;
    const scope = H.scope || "message";
    const asked = `${repo()}|${H.all}|${H.ref}|${scope}|${FILTERS.map((k) => H[k] || "").join("|")}|${++H.turn}`;
    H.asked = asked;
    P.history.drawFilters?.();
    // Searching: the line moves and the list that is there dims, until the answer.
    if (reset) P.history.node.classList.add("busy");
    // The list that is there stays until the new one came: a reading never blanks it.
    if (!H.commits.length) drawHistory();
    // The commit shown under the list is nearly always known before it: asked beside it.
    if (reset && !H.detail && !filtered(H) && !H.all && !isAhead(`show ${repo()}`)) {
      put(`show ${repo()}`, host.git.show({ repo: repo(), commit: H.sel || H.ref || "HEAD" }));
    }
    // Beside the list, so it is drawn once, whole.
    const sides = reset && ownList(H) ? readSides() : null;
    let r = null;
    try {
      if (H.id) {
        // One commit by its id (or a branch, a tag): it, or none.
        const c = await host.git.show({ repo: repo(), commit: H.id.trim() }).catch(() => null);
        r = { commits: c ? [{ id: c.id, parents: c.parents, author: c.author, email: c.email, time: c.time, refs: c.refs, subject: c.message.split("\n")[0] }] : [], more: false };
      } else {
        const by = {
          ...(H.search ? (scope === "code" ? { code: H.search } : { search: H.search }) : {}),
          ...(H.author ? { author: H.author } : {}),
          // Part of a path, any case: a name, a folder, as typed.
          ...(H.file ? { file: H.file } : {}),
          ...(H.since ? { since: H.since } : {}),
          ...(H.until ? { until: H.until } : {}),
          ...(H.all ? { all: true } : H.ref ? { ref: H.ref } : {}),
        };
        r = await ask("log", { repo: repo(), ...by, skip: reset ? 0 : H.commits.length, limit: 100 });
      }
    } catch (e) {
      U.fail(e);
    }
    await sides;
    if (H.asked !== asked) return;
    H.loading = false;
    H.loaded = true;
    P.history.node.classList.remove("busy");
    const narrowed = filtered(H);
    if (r) {
      if (reset) Object.assign(H, { commits: [], rows: [], lanes: [] });
      // A search shows commits that are not each other's parents: no graph to draw.
      if (!narrowed) H.rows.push(...graph(r.commits, H.lanes));
      H.commits.push(...r.commits);
      H.more = r.more;
    }
    // What the filters found, said over the list: none, or how many.
    P.history.count.textContent = H.id && H.loaded ? (H.commits.length ? T("idFound", { id: H.commits[0].id.slice(0, 7) }) : T("idNone")) : narrowed && H.loaded ? (H.commits.length ? T(H.more ? "foundMore" : H.commits.length === 1 ? "foundOne" : "foundN", { n: H.commits.length }) : T("foundNone")) : "";
    // A commit named by a short id (a branch's tip) is found by its start.
    const hit = H.sel && [...H.commits, ...H.inc].find((c) => c.id === H.sel || c.id.startsWith(H.sel));
    // The commit Open commit asked for (a line of Blame, a file's history, a branch's tip) stays
    // the one shown when it is further back than the commits read so far: the newest one was
    // shown in its place, and its menu (Revert, Reset to here) acted on that one.
    H.sel = hit ? hit.id : H.sel && H.sel === H.want ? H.sel : H.commits[0]?.id ?? null;
    drawHistory();
    return showCommit();
  }

  function drawHistory() {
    const H = V.hist;
    const h = P.history;
    const lanes = H.rows.reduce((n, g) => Math.max(n, g.width), 1);
    const hl = histMarks();
    // The commit shown below marks what a new search matched too.
    const hk = JSON.stringify(hl);
    if (H.detail && H.detail.id === H.sel && h.info.dataset.hl !== hk) (h.info.dataset.hl = hk), commitInfo(h.info, H.detail, commitItems(H.detail), hl);
    const pick = (x) => ((H.sel = x.id), markPicked(h.list, ".cr", x.id) || drawHistory(), showCommit(), remember());
    const own = ownList(H) && H.sides === sideKey();
    const out = own ? H.out : null;
    const rows = H.commits.map((c, i) => commitRow(c, H.rows[i], lanes, c.id === H.sel, pick, { ...hl, out }));
    // Every branch's commits have the remote's among them: no group of their own there.
    if (own && !H.all && (H.inc.length || out.size)) {
      const st = S.status;
      rows.unshift(el("div", "hs-g", el("span", "hs-gt", T("onThisPc")), ...(st.ahead ? [el("span", "sy out", U.ico("up"), T("outgoing", { n: st.ahead })), el("span", "g-grow"), U.btn(T("push"), () => !S.busy && syncNow("push"), "xs hot", "up")] : [])));
      if (H.inc.length) {
        const fold = el("button", "hs-gt", twisty(!!H.inOpen), el("span", "sy in", U.ico("down"), T("incoming", { n: st.behind })));
        fold.type = "button";
        fold.setAttribute("aria-expanded", String(!!H.inOpen));
        fold.addEventListener("click", () => ((H.inOpen = !H.inOpen), drawHistory(), h.list.querySelector("button.hs-gt")?.focus(), GitMove.turn(h.list.querySelector(".hs-gt .tr-tw"), H.inOpen)));
        // No line joins them to the list under them: they are not in this branch yet.
        const alone = { col: 0, tops: [], passes: [], bottoms: [], width: 1 };
        rows.unshift(el("div", "hs-g", fold, el("span", "g-grow"), U.btn(T("pull"), () => !S.busy && syncNow("pull"), "xs in", "down")), ...(H.inOpen ? H.inc.map((c) => commitRow(c, alone, lanes, c.id === H.sel, pick, { coming: true })) : []));
      }
    }
    if (H.more) rows.push(U.btn(T("loadMore"), () => loadHistory(false), "hs-more"));
    if (!rows.length) rows.push(el("div", "dm", H.loading ? T("loading") : T("noHistory")));
    const top = h.list.scrollTop;
    const bare = !h.list.querySelector(".cr");
    host.ui.keepFocus(h.list, () => h.list.replaceChildren(...rows));
    h.list.scrollTop = top;
    // They came after the place was opened: in, one after the other.
    if (bare && !HOLD.node) GitMove.cascade(h.list.querySelectorAll(".cr"), { step: 10, max: 20 });
  }

  /**
   * What the filters of Commits matched, to be marked: the words in the message (not code, which
   * is in the diff), the author's name, the id's start. Git matched them as plain text, any case.
   */
  function histMarks() {
    const H = V.hist;
    const lo = (v) => (v || "").trim().toLowerCase();
    return { subject: (H.scope || "message") === "message" ? lo(H.search) : "", author: lo(H.author), id: lo(H.id) };
  }

  /** The head of a commit's detail: its message, who and when, its id, and what can be done with it. `hl` as commitRow's. */
  function commitInfo(box, c, items, hl = {}) {
    const [subject, ...rest] = c.message.split("\n");
    const body = rest.join("\n").trim();
    const id = U.btn(c.id.slice(0, 10), () => host.clipboard.write(c.id).then(() => U.note(T("copied")), U.fail), "xs mono", "copy");
    id.title = T("copyId");
    U.put(
      box,
      U.avatar(c.author),
      el("div", "ci-h", Object.assign(el("h2", "ci-s", ...marks(subject, hl.subject)), { title: subject }), items ? U.iconBtn("dots", T("more"), (e, b) => U.menu(b, items, { right: true })) : null),
      body ? el("pre", "ci-b", ...marks(body, hl.subject)) : null,
      el("div", "ci-m", el("b", "", ...marks(c.author, hl.author)), el("span", "", U.when(c.time)), id, c.parents.length > 1 ? el("span", "rc", U.ico("merge"), T("mergeCommit")) : null, ...refChips(c.refs)),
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
      c = await take(`show ${repo()}`)?.catch(() => null);
      if (H.sel !== id) return;
      if (c?.id !== id) c = await host.git.show({ repo: repo(), commit: id });
    } catch (e) {
      U.fail(e);
    }
    if (H.sel !== id || !c) return;
    H.detail = c;
    h.info.dataset.hl = JSON.stringify(histMarks());
    commitInfo(h.info, c, commitItems(c), histMarks());
    return h.rv.set(c.files, (f) => changeTarget(`c:${c.id}`, f, { of: "commit", commit: c.id }));
  }

  /** What can be done with commit `c` (`{ id }`): its ⋯ menu in Commits, and a right-click on it. */
  function commitItems(c) {
    const branch = S.status?.branch;
    const short = c.id.slice(0, 7);
    const act = (what, more) => () => op(null, (rid) => host.git.act({ repo: rid, do: what, ref: c.id, ...more })).then((ok) => ok && stale());
    return [
      { label: T("copyId"), icon: "copy", run: () => host.clipboard.write(c.id).then(() => U.note(T("copied")), U.fail) },
      c.subject && { label: T("copyMessage"), icon: "copy", run: () => host.clipboard.write(c.subject).then(() => U.note(T("copied")), U.fail) },
      "-",
      { label: T("branchHere"), icon: "branch", run: () => newBranch(c.id) },
      { label: T("checkoutCommit"), icon: "swap", run: () => checkout({ name: c.id, kind: "tag" }) },
      "-",
      { label: T("cherryPick", { branch: branch || "HEAD" }), icon: "cherry", run: act("cherry-pick") },
      { label: T("revert"), icon: "undo", run: act("revert") },
      branch && {
        label: T("resetTo", { branch }),
        icon: "reset",
        danger: true,
        run: async () => {
          const a = await U.ask(T("resetQ", { branch, id: short }), { ok: T("resetKeep"), also: { label: T("resetHard"), danger: true } });
          if (!a) return;
          if (!a.also) return act("reset", { mode: "mixed" })();
          if (await U.ask(T("resetHardQ", { branch, id: short }), { ok: T("resetOk"), danger: true })) act("reset", { mode: "hard" })();
        },
      },
    ];
  }

  /** What can be done with branch or tag `x`: `all` adds what the branch's head has as buttons (check it out, merge it). */
  /**
   * The web page where a pull request of branch `x` is made, on the remote's site: Azure DevOps,
   * GitHub or GitLab, read from the remote's address (https or ssh); null for another.
   */
  function prUrl(remote, x, base) {
    if (!remote) return null;
    let u = remote.trim().replace(/\.git$/, "");
    // ssh: git@host:path, and Azure's git@ssh.dev.azure.com:v3/org/project/repo.
    const ssh = u.match(/^(?:ssh:\/\/)?[^@/]+@([^:/]+)[:/](.+)$/);
    if (ssh) {
      const [, h, p] = ssh;
      if (/ssh\.dev\.azure\.com$/.test(h)) {
        const [, org, proj, repo] = p.split("/");
        u = `https://dev.azure.com/${org}/${proj}/_git/${repo}`;
      } else u = `https://${h}/${p}`;
    }
    u = u.replace(/^(https?:\/\/)[^@/]+@/, "$1");
    if (!/^https?:\/\//.test(u)) return null;
    const head = x.kind === "remote" ? x.name.slice(x.name.indexOf("/") + 1) : (x.upstream ? x.upstream.slice(x.upstream.indexOf("/") + 1) : x.name);
    const into = base ? base.replace(/^[^/]+\//, (m) => ((V.br.remotes || []).includes(m.slice(0, -1)) ? "" : m)) : "";
    const q = encodeURIComponent;
    if (/dev\.azure\.com|visualstudio\.com/.test(u)) return `${u}/pullrequestcreate?sourceRef=${q(head)}${into ? `&targetRef=${q(into)}` : ""}`;
    // A branch's name in GitHub's path: its slashes kept, the rest encoded (fix#12 is not fix).
    const qp = (n) => q(n).replace(/%2F/g, "/");
    if (/github\.com/.test(u)) return `${u}/compare/${into ? `${qp(into)}...` : ""}${qp(head)}?expand=1`;
    if (/gitlab/.test(u)) return `${u}/-/merge_requests/new?merge_request[source_branch]=${q(head)}${into ? `&merge_request[target_branch]=${q(into)}` : ""}`;
    return null;
  }

  /** New pull request of branch `x`: the remote's own page for it, in the browser. */
  async function newPR(x) {
    try {
      const s = sums.get(repo()) || (await host.git.summary({ repo: repo() }));
      const url = prUrl(s?.remote, x, tableBase());
      if (!url) return U.note(T("noPrSite"), "err");
      await host.openUrl(url);
    } catch (e) {
      U.fail(e);
    }
  }

  /**
   * The branch the table counts Behind | Ahead from, and the one it marks Default: the compare
   * branch set from a branch's menu, else the default branch set there, else the remote's own.
   */
  function tableBase() {
    const B = V.br;
    return B.cmpBase || B.defBase || B.stats?.base || null;
  }

  /** Set as compare branch, Set as default branch: kept for the repository (host.storage). */
  function setBase(which, name) {
    const B = V.br;
    bases.set(repo(), Promise.resolve({ cmp: which === "cmp" ? name : B.cmpBase ?? null, def: which === "cmp" ? B.defBase ?? null : name }));
    B[which === "cmp" ? "cmpBase" : "defBase"] = name;
    host.storage.set(`${which}Base:${repo()}`, name).catch(() => {});
    B.statsKey = null;
    U.note(T(which === "cmp" ? "compareSet" : "defaultSet", { branch: name }));
    if (V.tab === "branches" && !B.sel) drawTable();
  }

  function branchItems(x, all, table) {
    const B = V.br;
    const cur = (B.list || []).find((y) => y.current);
    const curName = cur?.name || "HEAD";
    const after = (ok) => ok && stale();
    // As Azure DevOps groups them: make, look and compare, move, name, then delete.
    return [
      { label: T("newBranchFrom", { from: x.name }), icon: "plus", run: () => newBranch(x.name) },
      x.kind !== "tag" && { label: T("newPullRequest"), icon: "merge", run: () => newPR(x) },
      "-",
      { label: T("browseBranch"), icon: "file", run: () => (browse(x.current ? null : x.name), setTab("files")) },
      all && { label: T("branchHistory"), icon: "commit", run: () => (Object.assign(V.br, { sel: x.name, view: "history" }), setTab("branches")) },
      all && { label: x.current ? T("compareWith", { branch: x.name }) : T("compareWithCurrent", { branch: curName }), icon: "compare", run: () => compareFrom(x.name) },
      table && x.kind !== "tag" && { label: T("setCompareBranch"), icon: "compare", run: () => setBase("cmp", x.name) },
      table && x.kind !== "tag" && { label: T("setDefaultBranch"), icon: "branch", run: () => setBase("def", x.name) },
      "-",
      all && !x.current && { label: T("checkout"), icon: "swap", run: () => checkout(x) },
      all && !x.current && cur && { label: T("mergeInto", { branch: curName }), icon: "merge", run: () => op(null, (id) => host.git.act({ repo: id, do: "merge", ref: x.name }), said(T("mergeCommit"))).then(after) },
      !x.current && cur && { label: T("rebaseOnto", { branch: curName }), icon: "rebase", run: () => op(null, (id) => host.git.act({ repo: id, do: "rebase", ref: x.name })).then(after) },
      "-",
      all && { label: T("copyName"), icon: "copy", run: () => host.clipboard.write(x.name).then(() => U.note(T("copied")), U.fail) },
      x.kind === "local" && {
        label: T("rename"),
        icon: "pen",
        run: async () => {
          const a = await U.ask(T("renameTo", { name: x.name }), { ok: T("renameOk"), input: { label: T("branchName"), value: x.name } });
          if (a?.value && a.value !== x.name) op(null, (id) => host.git.branch({ repo: id, do: "rename", name: x.name, to: a.value })).then((ok) => ok && ((B.sel = a.value), stale()));
        },
      },
      x.kind !== "tag" && !x.current && "-",
      x.kind === "local" && !x.current && { label: T("deleteBranch"), icon: "trash", danger: true, run: () => deleteBranch(x) },
      x.kind === "remote" && {
        label: T("deleteBranch"),
        icon: "trash",
        danger: true,
        run: async () => (await U.ask(T("deleteRemoteQ", { name: x.name }), { ok: T("deleteOk"), danger: true })) && op(null, (id) => host.git.branch({ repo: id, do: "deleteRemote", name: x.name })).then(after),
      },
    ];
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
    // Every branch as a table, as Azure DevOps lists them: shown while no branch is picked.
    const tq = el("input", "hx-f bt-q");
    tq.type = "search";
    tq.placeholder = T("searchBranch");
    tq.setAttribute("aria-label", T("searchBranch"));
    tq.addEventListener("input", () => ((V.br.tq = tq.value.trim().toLowerCase()), drawTable()));
    const ttabs = el("nav", "it btb-t");
    ttabs.setAttribute("role", "tablist");
    const tbody = el("div", "btb-b");
    const tcount = el("span", "btb-n");
    const table = el(
      "div",
      "btb",
      el("div", "btb-h", el("h2", "", T("branchesTitle")), tcount, el("span", "g-grow"), el("label", "hx-l btb-s", U.ico("search"), tq), U.btn(T("newBranch"), () => newBranch(null), "primary", "plus")),
      ttabs,
      tbody,
    );
    return { node: el("div", "cols", el("aside", "hs", el("div", "hs-h", find, U.btn(T("newBranch"), () => newBranch(null), "sm", "plus")), list), el("div", "hd", head, body), table), list, head, body, rv, commits, table, ttabs, tbody, tcount };
  }

  /** The compare and default branches set for each repository, read once: `{ cmp, def }`. */
  const bases = new Map();
  function basesOf(id) {
    if (!bases.has(id)) {
      const get = (k) => host.storage.get(`${k}:${id}`).then((v) => (typeof v === "string" ? v : null), () => null);
      bases.set(id, Promise.all([get("cmpBase"), get("defBase")]).then(([cmp, def]) => ({ cmp, def })));
    }
    return bases.get(id);
  }
  /** What the table of repository `id` shows (git.branchStats), counted from the branch set for it. */
  async function tableStats(id) {
    const { cmp, def } = await basesOf(id);
    return host.git.branchStats({ repo: id, ...(cmp || def ? { base: cmp || def } : {}) });
  }

  /** Back to the table of every branch. */
  function allBranches() {
    V.br.sel = null;
    drawBranches();
    showBranch();
    remember();
  }

  /** A branch of the table opened: its page, its history first. */
  function openBranch(name) {
    const B = V.br;
    B.sel = name;
    B.base = null;
    B.view = "history";
    drawBranches();
    showBranch();
    remember();
  }

  /**
   * The table of every branch, as Azure DevOps has it: tabs (All, Local, Remote, Stale), a search,
   * New branch; the branches in folders by the parts of their names (fix/, origin/…), each with its
   * latest commit, its author and date, how far it is behind and ahead of the default branch
   * (git.branchStats), Compare on hover and its menu. A click opens the branch.
   */
  async function drawTable() {
    const B = V.br;
    const b = P.branches;
    const id = repo();
    const set = await basesOf(id);
    if (id !== repo() || B.sel) return;
    B.cmpBase = set.cmp;
    B.defBase = set.def;
    const want = B.cmpBase || B.defBase || null;
    const key = `${repo()}|${S.status?.oid || ""}|${want || ""}`;
    if (B.statsKey !== key) {
      B.statsKey = key;
      B.stats = null;
      b.tbody.replaceChildren(loading());
      try {
        const got = await (B.statsWait = take(`table ${id}`) || tableStats(id));
        // An answer for a repository or a base no longer looked at is dropped, not kept.
        if (B.statsKey !== key) return;
        B.stats = got;
      } catch (e) {
        if (B.statsKey === key) b.tbody.replaceChildren(el("div", "dm warn", e?.message || String(e)));
        return;
      }
      if (B.statsKey !== key) return;
    }
    // Drawn again while it is read: done when that is.
    if (!B.stats) return void (await B.statsWait?.catch(() => {}));
    tableRows();
  }
  /** The table as it was read: its tabs, then its folders and branches. */
  function tableRows() {
    const B = V.br;
    const b = P.branches;
    const fmt = (n) => (host.format?.number ? host.format.number(n, { digits: 0 }) : String(n));
    const all = B.stats.branches || [];
    const base = B.stats.base;
    // Default: the one set, else the remote's; Compare: the one set when it is another.
    const def = B.defBase || (B.cmpBase ? null : base);
    const cmpB = B.cmpBase && B.cmpBase !== def ? B.cmpBase : null;
    const cur = S.status?.branch;
    const old = Date.now() / 1000 - 90 * 86400;
    const tabs = { all: all, local: all.filter((x) => x.kind === "local"), remote: all.filter((x) => x.kind === "remote"), stale: all.filter((x) => x.time && x.time < old) };
    const tab = tabs[B.tt] ? B.tt : "all";
    b.ttabs.replaceChildren(...Object.keys(tabs).map((k) => {
      const t = el("button", "it-b", T(`bt_${k}`), el("span", "cs-n", String(tabs[k].length)));
      t.type = "button";
      t.setAttribute("role", "tab");
      t.setAttribute("aria-selected", String(k === tab));
      t.dataset.tt = k;
      t.addEventListener("click", () => {
        const from = GitMove.markOf(b.ttabs, ".it-b[aria-selected=true]");
        const way = Math.sign(Object.keys(tabs).indexOf(k) - Object.keys(tabs).indexOf(tab));
        B.tt = k;
        tableRows();
        GitMove.glide(b.ttabs, ".it-b[aria-selected=true]", from, true);
        GitMove.enter(b.tbody, { x: 14 * way, from: 0.2, ms: 200 });
      });
      return t;
    }));
    const q = B.tq || "";
    const list = tabs[tab].filter((x) => !q || x.name.toLowerCase().includes(q));
    b.tcount.textContent = base ? T("comparedWith", { base }) : "";
    // The folders: a name's parts but the last.
    // What is here comes before what is on a remote, and in each level the branches before the
    // folders, the one checked out first, then the default one: what is looked for most is on top.
    const known = new Map((B.list || []).map((x) => [x.name, x]));
    const rank = (x) => (x.name === cur ? 0 : x.name === def ? 1 : 2);
    const root = { dirs: new Map(), leaves: [] };
    for (const x of list) {
      const parts = x.name.split("/");
      let n = root;
      for (const p of parts.slice(0, -1)) {
        if (!n.dirs.has(p)) n.dirs.set(p, { dirs: new Map(), leaves: [], remote: x.kind === "remote" });
        n = n.dirs.get(p);
      }
      n.leaves.push(x);
    }
    const count = (n) => n.leaves.length + [...n.dirs.values()].reduce((a, d) => a + count(d), 0);
    const top = Math.max(1, ...list.map((x) => Math.max(x.ahead || 0, x.behind || 0)));
    const bar = (n) => `${n ? Math.max(6, Math.round((Math.log10(1 + n) / Math.log10(1 + top)) * 100)) : 0}%`;
    const rows = [];
    const walk = (n, depth, path) => {
      leaves(n, depth);
      for (const [name, d] of [...n.dirs].sort((a, c) => a[1].remote - c[1].remote || a[0].localeCompare(c[0]))) {
        const p = `${path}${name}/`;
        const open = !!q || !B.tfold?.has(p);
        const r = el("div", "btr btr-d", el("div", "btc btc-n", twisty(open), U.ico("folder"), el("span", "btn-n", name), el("span", "cs-n", String(count(d)))));
        r.style.setProperty("--d", depth);
        r.dataset.key = p;
        r.tabIndex = 0;
        r.setAttribute("role", "row");
        r.setAttribute("aria-expanded", String(open));
        const fold = () => {
          B.tfold ??= new Set();
          B.tfold.has(p) ? B.tfold.delete(p) : B.tfold.add(p);
          GitMove.rows(b.tbody, ".btr[data-key]", tableRows);
          const now = b.tbody.querySelector(`.btr-d[data-key="${CSS.escape(p)}"]`);
          now?.focus();
          GitMove.turn(now?.querySelector(".tr-tw"), !B.tfold.has(p));
        };
        r.addEventListener("click", fold);
        r.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " " || (e.key === "ArrowLeft" && open) || (e.key === "ArrowRight" && !open)) && (e.preventDefault(), fold()));
        rows.push(r);
        if (open) walk(d, depth + 1, p);
      }
    };
    const leaves = (n, depth) => {
      for (const x of [...n.leaves].sort((a, c) => rank(a) - rank(c) || a.name.localeCompare(c.name))) {
        const leaf = x.name.slice(x.name.lastIndexOf("/") + 1);
        const isBase = x.name === base;
        const cmp = U.btn(T("fileCompare"), () => compareFrom(x.name), "sm quiet btr-cmp");
        const more = U.iconBtn("dots", T("more"), async (e, btn) => {
          const full = (await branches()).find((y) => y.name === x.name);
          if (full) U.menu(btn, branchItems(full, true, true), { right: true });
        });
        const id = el("button", "btc-id mono", x.id);
        id.type = "button";
        id.title = T("openCommit");
        id.addEventListener("click", (e) => (e.stopPropagation(), openCommit(x.id)));
        const full = known.get(x.name);
        const zero = (v) => (v ? "" : " z");
        const ba = isBase ? el("div", "btc btc-ba") : el("div", "btc btc-ba",
          el("span", `ba-b${zero(x.behind)}`, el("i", "", ""), x.behind == null ? "" : fmt(x.behind)),
          el("span", `ba-a${zero(x.ahead)}`, x.ahead == null ? "" : fmt(x.ahead), el("i", "", "")));
        if (!isBase) {
          ba.querySelector(".ba-b i").style.width = bar(x.behind);
          ba.querySelector(".ba-a i").style.width = bar(x.ahead);
          ba.title = T("behindAhead", { behind: x.behind ?? "?", ahead: x.ahead ?? "?", base });
        }
        const r = el(
          "div",
          `btr${x.name === cur ? " cur" : ""}`,
          el("div", "btc btc-n", el("span", "tr-gap"), U.ico(x.kind === "remote" ? "cloud" : "branch"), el("span", "btn-n", leaf), ...(x.kind === "local" ? apart(full) : []), x.name === cur ? el("span", "rc head", T("current")) : null, x.name === def ? el("span", "rc", T("defaultBranch")) : null, x.name === cmpB ? el("span", "rc", T("compareChip")) : null, isBase ? null : cmp),
          el("div", "btc btc-c", id, full?.subject ? el("span", "btc-m", full.subject) : null),
          el("div", "btc btc-a", x.author ? U.avatar(x.author) : null, el("span", "", x.author)),
          el("div", "btc btc-t", U.rel(x.time)),
          ba,
          el("div", "btc btc-x", more),
        );
        r.style.setProperty("--d", depth);
        r.title = x.name;
        r.dataset.key = x.name;
        r.querySelector(".btc-t").title = U.when(x.time);
        if (full?.subject) r.querySelector(".btc-m").title = full.subject;
        r.addEventListener("click", (e) => !e.target.closest("button") && openBranch(x.name));
        r.tabIndex = 0;
        r.setAttribute("role", "row");
        r.addEventListener("keydown", (e) => e.target === r && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), openBranch(x.name)));
        rows.push(r);
      }
    };
    walk(root, 0, "");
    const head = el("div", "btr btr-h", ...["thBranch", "thCommit", "thAuthor", "thDate", "thBehindAhead", ""].map((k, i) => el("div", `btc${i === 4 ? " btc-ba" : ""}`, k ? T(k) : "")));
    const sc = b.tbody.scrollTop;
    b.tbody.setAttribute("role", "table");
    b.tbody.setAttribute("aria-label", T("branchesTitle"));
    head.setAttribute("role", "row");
    b.tbody.replaceChildren(head, ...(rows.length ? rows : [el("div", "dm", T("noBranches"))]));
    b.tbody.scrollTop = sc;
  }

  async function loadBranches(force) {
    const B = V.br;
    // The table needs nothing of the list: asked for beside it.
    if (!B.sel && !isAhead(`table ${repo()}`)) {
      put(`table ${repo()}`, tableStats(repo()));
    }
    await branches(force);
    // Nothing picked, or what was picked gone: the table of every branch.
    if (B.sel && !B.list.some((b) => b.name === B.sel)) B.sel = null;
    drawBranches();
    return showBranch();
  }

  function drawBranches() {
    const B = V.br;
    const b = P.branches;
    const hit = (B.list || []).filter((x) => !B.filter || x.name.toLowerCase().includes(B.filter));
    const out = [];
    for (const kind of ["local", "remote", "tag"]) {
      const of = hit.filter((x) => x.kind === kind);
      if (!of.length) continue;
      // A group folds and opens on its heading, as Visual Studio's tree does; while a search is
      // typed every group is open, so nothing found is hidden.
      const open = !!B.filter || !B.fold.has(kind);
      const cs = el("button", "cs cs-fold", twisty(open), el("span", "cs-t", T(kind === "tag" ? "tags" : kind)), el("span", "cs-n", String(of.length)));
      cs.type = "button";
      cs.dataset.kind = kind;
      cs.setAttribute("aria-expanded", String(open));
      cs.disabled = !!B.filter;
      cs.addEventListener("click", () => foldBranches(kind));
      out.push(cs);
      if (!open) continue;
      for (const x of of.slice(0, 300)) {
        const row = el(
          "div",
          "br",
          U.ico(kind === "tag" ? "tag" : kind === "remote" ? "cloud" : "branch"),
          marked("br-n", x.name, B.filter),
          x.current ? el("span", "rc head", T("current")) : null,
          x.gone ? el("span", "rc warn", T("gone")) : null,
          ...apart(x),
          el("span", "br-t", U.rel(x.time)),
        );
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(x.name === B.sel));
        row.tabIndex = x.name === B.sel ? 0 : -1;
        row.dataset.key = x.name;
        row.title = `${x.name}\n${x.subject}\n${x.author} · ${U.when(x.time)}`;
        row.addEventListener("click", () => ((B.sel = x.name), (B.base = null), drawBranches(), showBranch(), remember()));
        row.addEventListener("dblclick", () => !x.current && checkout(x));
        out.push(row);
      }
    }
    if (!out.length) out.push(el("div", "dm", B.list ? T("noBranches") : T("loading")));
    const top = b.list.scrollTop;
    host.ui.keepFocus(b.list, () => b.list.replaceChildren(...out));
    b.list.scrollTop = top;
  }

  /** Folds or opens one group of the branches' list: local, remote or tag. */
  function foldBranches(kind) {
    const f = V.br.fold;
    f.has(kind) ? f.delete(kind) : f.add(kind);
    drawBranches();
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

  /** A branch's name over its page, a click on it a list of the others to go to (it narrows as typed). */
  function namePicker(x) {
    const b = el("button", "bh-pick", el("h2", "", x.name), U.ico("chevron"));
    b.type = "button";
    b.title = T("otherBranch");
    b.addEventListener("click", async () => U.menu(b, branchList({ all: await branches(), kinds: ["local", "remote"], checked: (y) => y.name === x.name, pick: (y) => openBranch(y.name) }), { wide: true }));
    return b;
  }

  /** "Branches /" before a branch's name: back to the table of every branch. */
  function crumbUp() {
    const up = el("button", "bh-up", T("branchesTitle"));
    up.type = "button";
    up.addEventListener("click", allBranches);
    return el("span", "bh-c", up, el("span", "bh-sl", "/"));
  }

  /** The branch picked, or the table of every branch, what is there kept until it is read. */
  const showBranch = (way, also) => steady(() => {
    // Into a branch from the table, back out to it, or from one of its tabs to another.
    const page = P.branches.node.classList.contains("bpage");
    if (way) toward(16 * way, 0, P.branches.body, also);
    else if (V.br.list && page !== !!V.br.sel) toward(page ? -18 : 18, 0);
    return drawBranch();
  });
  async function drawBranch() {
    const B = V.br;
    const b = P.branches;
    // A comparison still being read is no longer what is shown, unless this draw asks for the
    // same one again: its answer came after the user had gone to History or back to the table,
    // and drew the comparison over them.
    B.asked = null;
    const x = (B.list || []).find((y) => y.name === B.sel);
    b.node.classList.toggle("tbl", !x);
    // A branch's page has the pane to itself: the table is the list of branches, its name a picker.
    b.node.classList.toggle("bpage", !!x);
    if (!x) return drawTable();
    const cur = B.list.find((y) => y.current);
    const curName = cur?.name || "HEAD";
    const base = baseFor(x);
    const acts = [];
    const after = (ok) => ok && stale();
    if (!x.current) acts.push(U.btn(T("checkout"), () => checkout(x), "sm primary"));
    if (!x.current && cur) acts.push(U.btn(T("mergeInto", { branch: curName }), () => op(null, (id) => host.git.act({ repo: id, do: "merge", ref: x.name }), said(T("mergeCommit"))).then(after), "sm"));
    const items = branchItems(x, false);
    acts.push(U.iconBtn("dots", T("more"), (e, btn) => U.menu(btn, items, { right: true })));
    // Looking at a branch is its history first; comparing it is a tab of its own, run only when
    // asked for (a remote's branch against the one checked out can be thousands of files).
    const view = ["content", "compare"].includes(B.view) ? B.view : "history";
    // Comparing, the other side is named in the header, by the branch's own name: this one
    // against that one (picked from a list that narrows as it is typed), ⇄ turning it round.
    const comparing = view === "compare" && !!base;
    const pick = comparing ? branchPicker(base, { exclude: x.name, pick: (y) => ((B.base = y.name), showBranch(), remember()) }) : null;
    const flip = comparing ? U.iconBtn("swap", T("swapSides"), () => ((B.flip = !B.flip), showBranch(), remember()), `bx-flip${B.flip ? " on" : ""}`) : null;
    flip?.setAttribute("aria-pressed", String(!!B.flip));
    const me = [U.ico(x.kind === "tag" ? "tag" : x.kind === "remote" ? "cloud" : "branch"), namePicker(x), x.current ? el("span", "rc head", T("current")) : null];
    const vs = el("span", "bh-vs", T("against"));
    U.put(
      b.head,
      // One line: the branch, where it pushes (dim), what can be done. Its latest commit is the
      // first of History below, so it is not said here too.
      el(
        "div",
        "bh-t",
        crumbUp(),
        ...(!comparing ? me : B.flip ? [pick, vs, ...me] : [...me, vs, pick]),
        flip,
        !comparing && x.upstream ? el("span", "bh-us", `→ ${x.upstream}`) : null,
        ...(!comparing ? apart(x) : []),
        el("span", "g-grow"),
        ...acts,
      ),
    );
    const tabs = el("nav", "it bt");
    tabs.setAttribute("role", "tablist");
    for (const [k, label] of [["content", T("fileContent")], ["history", T("fileHistory")], ["compare", T("fileCompare")]]) {
      const bt = el("button", "it-b", label);
      bt.type = "button";
      bt.dataset.bv = k;
      bt.setAttribute("role", "tab");
      bt.setAttribute("aria-selected", String(k === view));
      bt.addEventListener("click", () => {
        const from = GitMove.markOf(tabs, ".it-b[aria-selected=true]");
        const order = ["content", "history", "compare"];
        B.view = k;
        showBranch(Math.sign(order.indexOf(k) - order.indexOf(view)), () => {
          const now = b.body.querySelector(".it.bt");
          if (now) GitMove.glide(now, ".it-b[aria-selected=true]", from, true);
        });
        remember();
      });
      tabs.append(bt);
    }
    // A comparison still being read is no longer waited for: its answer drew over the History
    // or Content moved to meanwhile.
    B.asked = null;
    if (view === "history") return branchLog(x, tabs);
    if (view === "content") return branchTree(x, tabs);
    if (!base) return b.body.replaceChildren(tabs, el("div", "dm", T("noUpstream")));

    // The comparison's own bar, under the header that names its two sides: how far apart, then
    // files or commits, and what is compared.
    // The two sides, in the order they are compared: `head` against `base`.
    const [head, against] = B.flip ? [base, x.name] : [x.name, base];
    // The two sides as chips, ⇄ between them; how far apart, once read; then what to see (files or
    // commits, their counts once read) and, in a menu of its own, what is compared.
    const ahead = el("span", "bx-ab up");
    const behind = el("span", "bx-ab down");
    const sum = el("span", "bx-s", T("loading"));
    const filesN = el("span", "bx-c");
    const commitsN = el("span", "bx-c");
    const part = el("div", "g-seg bx-part");
    for (const [v, label, n] of [["files", T("filesTab"), filesN], ["commits", T("commitsTab"), commitsN]]) {
      const bt = el("button", "", label, n);
      bt.type = "button";
      bt.setAttribute("aria-pressed", String(v === B.part));
      bt.addEventListener("click", () => ((B.part = v), showBranch()));
      part.append(bt);
    }
    const how = el("button", "btn sm quiet bx-how", el("span", "", B.mergeBase ? T("sincePart") : T("direct")), U.ico("chevron"));
    how.type = "button";
    how.title = B.mergeBase ? T("sincePartHint") : T("directHint");
    how.addEventListener("click", () => U.menu(how, [
      { label: T("sincePart"), hint: T("sincePartHint"), checked: B.mergeBase, run: () => ((B.mergeBase = true), showBranch()) },
      { label: T("direct"), hint: T("directHint"), checked: !B.mergeBase, run: () => ((B.mergeBase = false), showBranch()) },
    ], { right: true, wide: true }));
    // In the tabs' own row, at its right: one row less over the files.
    const bar = el("div", "bx bx-in", ahead, behind, sum, el("span", "g-grow"), part, how);
    tabs.append(bar);
    const asked = `${repo()}|${head}|${against}|${B.mergeBase}|${B.part}`;
    B.asked = asked;
    // The bar at once; what is under it when git has answered, so a pick never blanks the pane.
    if (b.body.firstChild?.querySelector?.(".bx")) b.body.firstChild.replaceWith(tabs);
    else b.body.replaceChildren(tabs);
    let cmp = null;
    let log = null;
    try {
      [cmp, log] = await Promise.all([
        host.git.compare({ repo: repo(), base: against, head, mergeBase: B.mergeBase }),
        B.part === "commits" ? host.git.log({ repo: repo(), base: against, ref: head, limit: 200 }) : null,
      ]);
    } catch (e) {
      if (B.asked === asked) b.body.replaceChildren(tabs, el("div", "dm warn", e?.message || String(e)));
      return;
    }
    if (B.asked !== asked) return;
    const n = (v) => (host.format?.number ? host.format.number(v, { digits: 0 }) : String(v));
    sum.textContent = !cmp.ahead && !cmp.behind ? T("cmpSame") : "";
    ahead.replaceChildren(...(cmp.ahead ? [U.ico("up"), T("cmpAhead", { n: n(cmp.ahead) })] : []));
    behind.replaceChildren(...(cmp.behind ? [U.ico("down"), T("cmpBehind", { n: n(cmp.behind) })] : []));
    filesN.textContent = n(cmp.files?.length || 0);
    commitsN.textContent = n(cmp.ahead || 0);
    if (B.part === "commits") {
      const rows = (log?.commits || []).map((c) => commitRow(c, null, 0, false, () => ((V.hist.sel = c.id), (V.hist.detail = null), (V.hist.all = true), setTab("history"))));
      b.commits.replaceChildren(...(rows.length ? rows : [el("div", "dm", T("cmpSame"))]));
      b.body.replaceChildren(tabs, b.commits);
    } else {
      b.body.replaceChildren(tabs, b.rv.node);
      return b.rv.set(cmp.files, (f) => changeTarget(`r:${against}:${head}:${B.mergeBase}`, f, { of: "range", base: against, head, mergeBase: B.mergeBase }));
    }
  }

  /**
   * A branch's folders and files, as it has them committed, without checking it out: a folder a
   * click goes into (the path over them goes back up); a file opens in Files, on this branch.
   */
  async function branchTree(x, tabs) {
    const B = V.br;
    const b = P.branches;
    if (B.treeOf !== x.name) (B.treeOf = x.name), (B.path = "");
    const path = B.path || "";
    const key = `${repo()}|${x.name}|${x.id}|${path}`;
    B.treeKey = key;
    if (!b.body.querySelector(".fd")) b.body.replaceChildren(tabs, loading());
    let got;
    try {
      got = await host.git.tree({ repo: repo(), ref: x.name, ...(path ? { path } : {}) });
    } catch (e) {
      if (B.treeKey === key) b.body.replaceChildren(tabs, el("div", "dm warn", e?.message || String(e)));
      return;
    }
    if (B.treeKey !== key) return;
    const go = (to) => ((B.path = to), branchTree(x, tabs));
    const crumb = el("nav", "dv-t fs-crumb bt-crumb");
    const parts = path ? path.split("/") : [];
    const seg = (label, to) => {
      const s2 = el("button", "fc-seg", label);
      s2.type = "button";
      s2.addEventListener("click", () => go(to));
      return s2;
    };
    // The path on the tabs' row, once inside a folder; at the top there is nothing to say.
    crumb.append(seg(U.ico("repo"), ""));
    parts.forEach((name, i) => crumb.append(el("span", "fc-sep", "/"), i === parts.length - 1 ? el("b", "fc-here", name) : seg(name, parts.slice(0, i + 1).join("/"))));
    tabs.querySelector(".bt-crumb")?.remove();
    if (parts.length) tabs.append(crumb);
    const rows = got.entries.map((e) => {
      const to = path ? `${path}/${e.name}` : e.name;
      const isDir = e.kind === "dir";
      const row = el("button", `fd-r${isDir ? " dir" : ""}`, U.ico(isDir ? "folder" : e.kind === "link" ? "link" : e.kind === "module" ? "repo" : "file"), el("span", "fd-n", e.name), el("span", "fd-s", isDir ? "" : size(e.size)));
      row.type = "button";
      row.title = to;
      // The branch the row is of, for its right-click menu (contextItems).
      row.dataset.ref = x.name;
      if (x.current) row.dataset.current = "";
      row.addEventListener("click", () => {
        if (isDir) return go(to);
        // In Files, on this branch, at this file.
        browse(x.current ? null : x.name);
        goFile(to, "content");
      });
      return row;
    });
    if (!rows.length) rows.push(el("div", "dm", T("emptyTree")));
    const table = el("div", "dv-b fv bt-tree", el("div", "fd", el("div", "fd-r fd-h", el("span", ""), el("span", "fd-n", T("colName")), el("span", "fd-s", T("statSize"))), ...rows, got.more ? el("div", "cl-more", T("moreEntries")) : null));
    b.body.replaceChildren(tabs, table);
  }

  /** A branch's commits, the latest first; a click shows what one changed below, × or Esc closes it. */
  async function branchLog(x, tabs) {
    const B = V.br;
    const b = P.branches;
    B.hon = [x, tabs];
    const hbar = histBar(B, () => branchLog(...B.hon));
    // What is typed in the bar narrows it: the words in the messages, the author.
    const by = { ...(B.hq ? { search: B.hq } : {}), ...(B.ha ? { author: B.ha } : {}) };
    const key = `${repo()}|${x.name}|${x.id}|${B.hq || ""}|${B.ha || ""}`;
    if (B.logKey !== key) {
      B.logKey = key;
      B.log = null;
      B.logSel = null;
      keepBar(hbar, () => b.body.replaceChildren(tabs, el("div", "fh", hbar, loading())));
      let r;
      try {
        r = await host.git.log({ repo: repo(), ref: x.name, ...by, limit: 200 });
      } catch (e) {
        if (B.logKey === key) keepBar(hbar, () => b.body.replaceChildren(tabs, el("div", "fh", hbar, el("div", "dm warn", e?.message || String(e)))));
        return;
      }
      if (B.logKey !== key) return;
      B.log = r.commits || [];
      B.logMore = r.more;
    }
    if (!B.log) return;
    const list = el("div", `fh-l${V.histDense ? " dense" : ""}`);
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".cr");
    const pick = (c) => ((B.logSel = B.logSel === c.id ? null : c.id), branchLog(x, tabs));
    // The graph, as Commits draws it, while nothing narrows the list (commits found are not each
    // other's parents), its rows as high as the list's.
    const rowsG = B.hq || B.ha ? [] : graph(B.log, []);
    const width = rowsG.reduce((n, g) => Math.max(n, g.width), 1);
    // Beside what a commit changed the rows are two lines again, whatever the switch says (screen.css).
    const rowH = V.histDense && !(B.logSel && V.histLay === "beside") ? 30 : 48;
    list.append(...B.log.map((c, i) => commitRow(c, rowsG[i] || null, width, c.id === B.logSel, pick, { icons: true, subject: B.hq, rowH })));
    if (!B.log.length) list.append(el("div", "dm", T("foundNone")));
    hbar.say(B.log, B.logMore);
    // Past the first 200: the next, as the list is scrolled to its end or Load more is clicked.
    moreAtEnd(list, B.logMore, async () => {
      const r = await host.git.log({ repo: repo(), ref: x.name, ...by, skip: B.log.length, limit: 200 });
      if (B.logKey !== key) return;
      B.log = [...B.log, ...(r.commits || [])];
      B.logMore = r.more;
      branchLog(x, tabs);
    });
    const c = B.log.find((y) => y.id === B.logSel);
    const wrap = el("div", `fh${c ? " open" : ""}`, hbar, list);
    layOf(wrap);
    const close = () => ((B.logSel = null), branchLog(x, tabs));
    wrap.addEventListener("keydown", (e) => e.key === "Escape" && B.logSel && (e.preventDefault(), close()));
    const top = b.body.querySelector(".fh-l")?.scrollTop || 0;
    if (c) {
      const shut = U.iconBtn("close", T("closeDiff"), close);
      const bar = el("div", "bl-h", el("span", "fh-t", el("span", "mono", c.id.slice(0, 7)), " ", c.subject), U.btn(T("openCommit"), () => openCommit(c.id), "sm quiet", "commit"), layButtons(), shut);
      wrap.append(bar, b.rv.node);
      const id = c.id;
      host.git.show({ repo: repo(), commit: id }).then((d) => {
        if (B.logSel === id) b.rv.set(d.files, (f) => changeTarget(`c:${id}`, f, { of: "commit", commit: id }));
      }, U.fail);
    }
    keepBar(hbar, () => host.ui.keepFocus(b.body, () => b.body.replaceChildren(tabs, wrap)));
    list.scrollTop = top;
  }

  async function deleteBranch(x) {
    if (!(await U.ask(T("deleteBranchQ", { name: x.name }), { ok: T("deleteOk"), danger: true }))) return;
    try {
      await Git.run(null, (id) => (AHEAD.clear(), host.git.branch({ repo: id, do: "delete", name: x.name })));
    } catch (e) {
      // Git keeps a branch whose commits are nowhere else, unless told twice.
      if (!/not fully merged/i.test(e?.message || "")) return U.fail(e);
      if (!(await U.ask(T("deleteForceQ", { name: x.name }), { ok: T("deleteOk"), danger: true }))) return;
      if (!(await op(null, (id) => host.git.branch({ repo: id, do: "delete", name: x.name, force: true })))) return;
    }
    reread();
  }

  // ---- Stashes ----
  function buildStashes() {
    const list = el("div", "sb-l");
    list.setAttribute("role", "listbox");
    U.listKeys(list, ".cr");
    const head = el("div", "bh");
    const rv = review();
    const detail = el("div", "hd", head, rv.node);
    detail.hidden = true;
    return { list, head, rv, detail };
  }

  async function loadStashes() {
    const Z = V.st;
    const id = repo();
    try {
      const list = (await ask("stash", { repo: id, do: "list" })).stashes || [];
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

  /** Runs `what` on stash `s`, by its number while that number still names it (`oid`). */
  const stashAct = (s) => (what, done) => () => op(null, (id) => host.git.stash({ repo: id, do: what, index: s.index, oid: s.oid }), done && said(done)).then((ok) => ok && stale());
  function stashItems(s) {
    const act = stashAct(s);
    return [
      { label: T("stashPop"), icon: "up", run: act("pop") },
      { label: T("stashApply"), icon: "copy", run: act("apply") },
      "-",
      { label: T("stashDrop"), icon: "trash", danger: true, run: async () => (await U.ask(T("stashDropQ"), { ok: T("deleteOk"), danger: true })) && act("drop")() },
    ];
  }

  /** The right of Changes: the file's diff, or the stash picked under the lists. */
  function showChangesPane() {
    const stash = !V.chEdit && !!V.st.pane && !!(V.st.list || []).some((y) => y.index === V.st.sel);
    P.changes.ed.hidden = !V.chEdit;
    P.changes.v.node.hidden = stash || !!V.chEdit;
    P.stashes.detail.hidden = !stash;
    for (const r of P.changes.lists.querySelectorAll(".fr")) if (stash) r.setAttribute("aria-selected", "false");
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
      // A stash picked shows in the pane on the right, in place of the file's diff.
      row.setAttribute("aria-selected", String(s.index === Z.sel && !!Z.pane));
      row.addEventListener("click", () => ((Z.sel = s.index), (Z.pane = true), drawStashes(), showChangesPane()));
      return row;
    });
    z.list.replaceChildren(...rows);
    // No stash, no box: the button beside Commit says what a stash is.
    P.changes.box.hidden = !rows.length;
    P.changes.count.textContent = String(rows.length);
    const s = (Z.list || []).find((y) => y.index === Z.sel);
    if (!s) (Z.pane = false), showChangesPane();
    if (!s) return;
    const ref = `stash@{${s.index}}`;
    // By its number, while that number still names this stash (`oid`): one pushed from a terminal
    // meanwhile moves the numbers.
    const act = stashAct(s);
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

  // ---- A right-click ----
  /**
   * The app's own menu for what was right-clicked, as Visual Studio's Git window has it: a file or
   * folder, a changed file, a commit, a branch or tag, a stash, a repository on Home; Copy first
   * when text is selected. Nowhere is the webview's own menu shown (Inspect, Reload), but in a field.
   */
  let ctxAnchor = null;
  function menuAt(x, y, items) {
    if (!ctxAnchor) {
      ctxAnchor = el("span", "ctx-a");
      document.body.append(ctxAnchor);
    }
    ctxAnchor.style.left = `${x}px`;
    ctxAnchor.style.top = `${y}px`;
    U.closeMenu();
    // No line first, last, or twice in a row once the items left out are gone.
    const clean = [];
    for (const it of items.filter(Boolean)) if (it !== "-" || (clean.length && clean.at(-1) !== "-")) clean.push(it);
    while (clean.at(-1) === "-") clean.pop();
    U.menu(ctxAnchor, clean, { wide: true });
  }
  const copyItem = (label, text) => ({ label, icon: "copy", run: () => host.clipboard.write(text).then(() => U.note(T("copied")), U.fail) });

  /** Files at `path`, its tab `it` (content, history, compare, blame). */
  function goFile(path, it, isDir) {
    V.fs.it = it;
    if (V.tab !== "files") setTab("files");
    if (isDir) pickDir(path);
    else {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) V.fs.open.add(parts.slice(0, i).join("/"));
      pickTreeFile(path, null);
      (async () => {
        for (let i = 1; i < parts.length; i++) if (!(await readDir(parts.slice(0, i).join("/")))) return;
        drawFiles();
      })();
    }
  }

  /** A file or folder of the repository, wherever it is listed. */
  /** The text of `path` to the clipboard: as commit or branch `ref` has it, or the working folder's (null). */
  async function copyContent(path, ref) {
    try {
      const got = ref == null ? await host.git.file({ repo: repo(), path, work: true }) : await host.git.file({ repo: repo(), ref, path });
      if (got.binary || got.text == null) return U.note(T("binaryFile", { size: size(got.size) }), "err");
      await host.clipboard.write(got.text);
      U.note(got.cut ? T("copiedPart") : T("copiedContent", { name: GitDiff.split(path)[0] }));
    } catch (e) {
      U.fail(e);
    }
  }

  /** A file or folder; `ref`: which version Copy file content takes (undefined: none offered, null: the working folder's). */
  /**
   * `at`: the branch Files is taken to before an item opens the path there (null: the one checked
   * out; not given: Files stays where it is).
   */
  function pathItems(path, isDir, inFiles, ref, at) {
    const [name] = GitDiff.split(path);
    const go = (it, dir) => {
      if (at !== undefined) browse(at);
      goFile(path, it, dir);
    };
    return [
      !inFiles && { label: T(isDir ? "openFolder" : "openFile"), icon: isDir ? "folder" : "file", run: () => go("content", isDir) },
      inFiles && !isDir && { label: T("fileContent"), icon: "file", run: () => go("content") },
      { label: T("fileHistory"), icon: "commit", run: () => go("history", isDir) },
      !isDir && { label: T("fileCompare"), icon: "compare", run: () => go("compare") },
      !isDir && { label: T("fileBlame"), icon: "blame", run: () => go("blame") },
      "-",
      copyItem(T("copyPath"), path),
      copyItem(T(isDir ? "copyName" : "copyFileName"), name),
      !isDir && ref !== undefined && { label: T("copyContent"), icon: "copy", run: () => copyContent(path, ref) },
      { label: T("showFolder"), icon: "folder", run: () => host.git.open({ repo: repo(), path }).catch(U.fail) },
    ];
  }

  /** A changed file in Changes: what can be done to it there, then what any file has. */
  function changeItems(key) {
    const staged = key.startsWith("s:");
    const path = key.slice(2);
    const { conflicts, staged: st, unstaged } = Git.lists(S.status);
    const f = (staged ? st : [...conflicts, ...unstaged]).find((x) => x.path === path);
    if (!f) return [];
    const gone = (staged ? f.x : f.y) === "D";
    return [
      f.conflict ? { label: T("markResolved"), icon: "check", run: () => stage([f]) } : staged ? { label: T("unstage"), icon: "minus", run: () => unstage([f]) } : { label: T("stage"), icon: "plus", run: () => stage([f]) },
      !staged && !f.conflict && { label: T(f.x === "?" ? "deleteFile" : "discard"), icon: "undo", danger: true, run: () => discard([f]) },
      "-",
      // As Visual Studio's Git Changes: its diff (Compare with Unmodified), its editor, Code.
      { label: T("showDiff"), icon: "compare", run: () => ((V.chEdit = null), (V.sel = { path, staged }), drawChanges()) },
      editable(f, staged) && { label: T("edit"), icon: "pen", run: () => ((V.chEdit = null), (V.sel = { path, staged }), drawChanges(), openChangeEditor(f, 1)) },
      !gone && { label: T("openInCode"), icon: "pen", run: () => openWith(path, "code") },
      "-",
      { label: T("ignoreFile"), icon: "close", run: () => ignoreFiles([f]) },
      "-",
      ...(gone || f.x === "?" ? [copyItem(T("copyPath"), path), { label: T("showFolder"), icon: "folder", run: () => host.git.open({ repo: repo(), path }).catch(U.fail) }] : pathItems(path, false, false, null)),
    ];
  }

  /** Ignores `files` from now on (.gitignore), those git tracks taken out of it, kept on disk. */
  async function ignoreFiles(files) {
    const [one] = files;
    const tracked = files.some((f) => f.x !== "?" && f.x !== "A");
    if (!(await U.ask(T(tracked ? "ignoreTrackedQ" : "ignoreQ", { name: one.path }), { ok: T("ignoreOk") }))) return;
    op(null, (id) => host.git.ignore({ repo: id, paths: files.map((f) => f.path) }), T("ignored", { name: GitDiff.split(one.path)[0] }));
  }

  /**
   * A right-click in what a file holds: its text in Files, its blame, a diff anywhere. The line
   * under the pointer to copy, then what any file has (its path, name and content as that
   * version has it), and in Files on the branch checked out its editor and Code. Null elsewhere.
   */
  function contentItems(t) {
    const line = t.closest(".fl, .dl, .dl2, .bl");
    // The text of the line, the side under the pointer in a diff side by side.
    const code = line && (line.classList.contains("dl2") ? t.closest(".dc") : line.querySelector(".dc"));
    const copyLine = code ? copyItem(T("copyLine"), code.textContent) : null;
    // Files: the file picked, its text or its blame.
    if (t.closest(".cols:not([hidden]) .fv, .cols:not([hidden]) .fb") && P.files.node.contains(t) && V.fs.sel && V.fs.entry?.kind !== "dir") {
      const path = V.fs.sel;
      const here = !V.fs.ref || V.fs.ref === S.status?.branch;
      if (t.closest(".ed")) return null;
      return [
        copyLine,
        copyLine && "-",
        here && { label: T("edit"), icon: "pen", run: () => startEdit(path) },
        here && { label: T("openInCode"), icon: "pen", run: () => openWith(path, "code") },
        here && "-",
        ...pathItems(path, false, true, V.fs.ref || S.status?.branch || "HEAD"),
      ];
    }
    // A diff: the file of the pane it is in, the version that pane shows.
    const v = viewers.find((x) => x.node.contains(t) && x.target);
    if (v && t.closest(".dv-b")) {
      const f = v.target.file;
      return [copyLine, copyLine && "-", ...pathItems(f.path, false, false, f.status === "D" ? undefined : v.target.contentRef ?? null)];
    }
    return null;
  }

  /** What the right-click is on, and its menu; null when it is on nothing of the app's. */
  function contextItems(t) {
    const row = (sel) => t.closest(sel);
    let n;
    const inner = contentItems(t);
    if (inner) return inner;
    if ((n = row(".fs-l .tr"))) return pathItems(n.dataset.key, n.classList.contains("dir"), true, V.fs.ref || S.status?.branch || "HEAD");
    // A row of a branch's Content is that branch's: its items open the path in Files on that
    // branch, as a click on the row does. Taken for a row of Files, History, Compare and Blame
    // opened the file as the branch checked out has it, and Copy content copied that one's.
    if ((n = row(".bt-tree .fd-r:not(.fd-h)"))) return pathItems(n.title, n.classList.contains("dir"), true, n.dataset.ref, "current" in n.dataset ? null : n.dataset.ref);
    if ((n = row(".fd-r:not(.fd-h)"))) return pathItems(n.title, n.classList.contains("dir"), true, V.fs.ref || S.status?.branch || "HEAD");
    if ((n = row(".cl-lists .sb .cr"))) {
      const sv = (V.st.list || []).find((y) => String(y.index) === n.dataset.key);
      return sv ? stashItems(sv) : null;
    }
    if ((n = row(".cl-lists .fr"))) return changeItems(n.dataset.key);
    if ((n = row(".rv-l .fr"))) return pathItems(n.dataset.key, false, false, n.dataset.ref || null);
    if ((n = row(".btr[data-key]:not(.btr-d):not(.btr-h)"))) {
      const x = (V.br.list || []).find((y) => y.name === n.dataset.key);
      return x ? branchItems(x, true, true) : null;
    }
    if ((n = row(".br"))) {
      const x = (V.br.list || []).find((y) => y.name === n.dataset.key);
      return x ? branchItems(x, true) : null;
    }
    if ((n = row(".cr"))) {
      const id = n.dataset.key;
      const c = [...V.hist.commits, ...V.hist.inc, ...(V.fs.hist || [])].find((y) => y.id === id) || { id };
      return [n.closest(".hs-l") ? null : { label: T("openCommit"), icon: "commit", run: () => openCommit(id) }, ...commitItems(c)];
    }
    if ((n = row("[data-repo]"))) {
      const r = S.repos.find((y) => y.id === n.dataset.repo);
      if (!r) return null;
      return [
        !r.missing && { label: T("openRepo"), icon: "repo", run: () => n.click() },
        { label: T("showFolder"), icon: "folder", disabled: r.missing, run: () => host.git.open({ repo: r.id }).catch(U.fail) },
        copyItem(T("copyPath"), r.path),
        "-",
        { label: T("removeRepo"), icon: "trash", run: () => removeRepo(r) },
      ];
    }
    return null;
  }

  function onContext(e, x, y) {
    const t = e.target instanceof Element ? e.target : null;
    // Where text is typed, the webview's own Cut, Copy and Paste.
    if (t?.closest("input, textarea, select")) return;
    e.preventDefault();
    if (!t) return;
    const picked = String(globalThis.getSelection?.() ?? "").trim();
    const items = contextItems(t) || [];
    if (picked) items.unshift(copyItem(T("copy"), picked), "-");
    if (items.length) menuAt(x, y, items);
  }

  // ---- Back and forward ----
  /**
   * Where the user has been, as a browser keeps it: each place is the repository, Home, the place
   * on the rail and what was picked in it. Back and forward put one back; going somewhere new
   * after going back drops what was ahead.
   */
  const NAV = { list: [], at: -1, busy: false };
  const NAV_MAX = 100;
  function here() {
    const F = V.fs;
    return { repo: S.repo, home: V.home, tab: V.tab, ref: F.ref, sel: F.sel, dir: F.entry?.kind === "dir", it: F.it, hsel: V.hist.sel, bsel: V.br.sel, bbase: V.br.base, bflip: !!V.br.flip, bview: V.br.view || "history" };
  }
  /** Notes where the user is now, unless it is where they were. */
  function remember() {
    if (NAV.busy || !P) return;
    const now = here();
    const last = NAV.list[NAV.at];
    if (last && JSON.stringify(last) === JSON.stringify(now)) return;
    NAV.list.splice(NAV.at + 1);
    NAV.list.push(now);
    if (NAV.list.length > NAV_MAX) NAV.list.shift();
    NAV.at = NAV.list.length - 1;
    drawNav();
  }
  function drawNav() {
    if (!P?.back) return;
    P.back.disabled = NAV.at <= 0;
    P.fwd.disabled = NAV.at >= NAV.list.length - 1;
  }
  /** One step back (-1) or forward (1). */
  async function go(step) {
    if (!(await leaveEdit())) return;
    const i = NAV.at + step;
    if (NAV.busy || i < 0 || i >= NAV.list.length) return;
    NAV.at = i;
    drawNav();
    NAV.busy = true;
    NAV.step = step;
    try {
      await restore(NAV.list[i]);
    } finally {
      NAV.busy = false;
      drawNav();
    }
  }
  async function restore(s) {
    if (s.repo && s.repo !== S.repo && S.repos.some((r) => r.id === s.repo)) {
      V.home = false;
      await Git.select(s.repo);
    }
    // The picture waits for all of it; going back again does not wait for what is still read.
    await new Promise((ok, no) => steady(() => (toward(0, 0), putBack(s)).then((rest) => (ok(), Promise.all(rest.of)), no)));
  }
  /** Puts place `s` back; `{ of }`: what is still being read for it. */
  async function putBack(s) {
    V.home = s.home;
    if (s.home) loadSummaries();
    const F = V.fs;
    if (F.ref !== s.ref) (F.ref = s.ref), resetFiles(true);
    F.sel = s.sel;
    F.entry = s.dir ? { kind: "dir" } : F.entry?.kind === "dir" ? null : F.entry;
    F.it = s.it;
    const parts = s.sel ? s.sel.split("/") : [];
    for (let k = 1; k < parts.length + (s.dir ? 1 : 0); k++) F.open.add(parts.slice(0, k).join("/"));
    // Left before its commits were read, Commits had none picked yet: the latest, as then.
    const hsel = s.hsel ?? V.hist.commits[0]?.id ?? null;
    if (V.hist.sel !== hsel) Object.assign(V.hist, { sel: hsel, detail: null });
    V.br.sel = s.bsel;
    V.br.base = s.bbase ?? null;
    V.br.flip = !!s.bflip;
    V.br.view = s.bview || "history";
    V.tab = s.tab;
    host.storage.set("tab", s.tab).catch(() => {});
    draw();
    const of = [openTab()];
    if (s.home) return { of };
    if (V.tab === "files") {
      const folders = parts.slice(0, parts.length - (s.dir ? 0 : 1)).map((_, i) => parts.slice(0, i + 1).join("/"));
      if ((await inLanes(folders, (p) => readDir(p))).some((got) => !got)) return { of };
      drawFiles();
      of.push(showTreeFile());
    }
    if (V.tab === "history" && V.hist.loaded) (drawHistory(), of.push(showCommit()));
    return { of };
  }

  // ---- The screen whole ----
  /** HEAD moved, or a branch or a stash came or went: the lists that are not on screen are read when they are. */
  function stale() {
    // The change that ran moved HEAD, and the status read after it had the lists read again
    // (changed): a second time only emptied and filled them once more.
    if (fresh) return;
    reread();
  }
  function reread() {
    steady(forget);
  }
  /** Drops what was read of the repository, and reads what the tab in front shows. */
  function forget() {
    // The branch checked out moved: its files are read again; a branch picked by name too, as a
    // commit, a fetch or a pull may have moved it.
    resetFiles(true);
    V.fs.shown = null;
    V.br.list = null;
    V.br.statsKey = null;
    dropLog();
    V.hist.detail = null;
    V.st.list = null;
    V.st.shown = null;
    return openTab();
  }
  /** The commits read are no longer the ones to show, nor those still being read. */
  function dropLog() {
    Object.assign(V.hist, { loaded: false, loading: false, asked: null, sides: null, sidesAsked: null });
    P.history.node.classList.remove("busy");
  }

  function reloadAll() {
    AHEAD.clear();
    reread();
    return Git.load();
  }

  /** Reads what the tab in front shows, unless it is read already. Done when it is on screen. */
  async function openTab() {
    if (!S.status || V.home) return;
    if (V.tab === "files") return loadFiles();
    if (V.tab === "history" && !V.hist.loaded && !V.hist.loading) return loadHistory(true);
    if (V.tab === "history" && V.hist.loaded) return freshSides();
    if (V.tab === "branches") return V.br.list ? (drawBranches(), showBranch()) : loadBranches(true);
    if (V.tab === "changes") return Promise.all([V.st.list ? drawStashes() : loadStashes(), P.changes.v.drawing]);
  }

  function setTab(tab) {
    const way = V.home ? 0 : Math.sign(TABS.indexOf(tab) - TABS.indexOf(V.tab));
    steady(() => {
      if (way) toward(0, 16 * way);
      V.tab = tab;
      host.storage.set("tab", tab).catch(() => {});
      draw();
      return openTab();
    }, 400);
    remember();
  }

  /** The screen in place of its tabs: no git, no repository, a folder that is gone, a first reading. */
  function blank() {
    const add = () => U.btn(T("addRepo"), addRepo, "primary", "plus");
    const empty = (icon, title, text, ...actions) => el("div", "g-empty", el("div", "g-empty-icon", U.ico(icon)), el("h2", "", title), el("p", "", text), el("div", "g-empty-actions", ...actions));
    if (!S.ready) return loading();
    if (!S.git) return empty("warn", T("noGit"), T("noGitHint"), U.btn(T("getGit"), () => host.openUrl("https://git-scm.com/download/win").catch(() => {}), "primary"));
    if (V.home && S.repos.length) return drawHome();
    const r = Git.current();
    if (!r) return empty("repo", T("noRepos"), T("noReposHint"), add());
    if (r.missing) return empty("warn", T("missing"), r.path, U.btn(T("removeRepo"), () => removeRepo(r)), add());
    if (!S.status) return S.error ? empty("warn", T("failed"), S.error.message || String(S.error), U.btn(T("refresh"), reloadAll)) : loading();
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
    // One repository to another: the first one's look stays until the second is read.
    if (other && seen && !st) (hold(), toward(0, 14));
    seen = now;
    if (other) {
      // Another repository: nothing of the one before is kept, nor an answer still to come of it.
      dropLog();
      Object.assign(V.hist, { commits: [], rows: [], lanes: [], inc: [], out: new Set(), more: false, loaded: false, sel: null, detail: null, all: false, ref: null, search: "", author: "", file: "", since: "", until: "", id: "" });
      P.history.drawFilters?.();
      Object.assign(V.br, { list: null, remotes: [], sel: null, base: null, stats: null, statsKey: null, log: null, logKey: null });
      Object.assign(V.st, { list: null, sel: null, shown: null, pane: false });
      V.fs.ref = null;
      V.fs.shown = null;
      // Nor an editor open on a file of the same name there, with the other repository's text,
      // nor a commit to amend with the other's last message.
      V.fs.editing = null;
      V.fs.edit = null;
      if (V.amend) P.changes.msg.value = "";
      V.amend = false;
      resetFiles(false);
      V.sel = null;
      // Nor on screen: a pane never shows one repository's file under another's name.
      P.changes.v.show(null);
      P.files.list.replaceChildren();
      P.files.box.replaceChildren();
      for (const t of [P.history, P.stashes]) (t.list.replaceChildren(), (t.detail.hidden = true));
      P.changes.v.node.hidden = false;
      for (const t of [P.history, P.branches, P.stashes]) t.rv.set([], () => null);
      P.branches.list.replaceChildren();
      P.branches.head.replaceChildren();
      P.branches.body.replaceChildren();
      for (const k of ["ttabs", "tbody"]) P.branches[k].replaceChildren();
    }
    const r = Git.current();
    draw();
    // Another repository, its status being read: what is on screen is asked for beside it.
    if (other && !st && r && !r.missing && S.git) readAhead(S.repo);
    // Another repository, read: where the user now is.
    if (other && st) remember();
    if (moved && st) (fresh = true), reread();
    else if (st && V.tab === "history" && !V.home && V.hist.loaded) freshSides();
    // None to wait for: it could not be read, is gone, or was the last one.
    else if (!st && (S.error || !r || r.missing || !S.git)) lift();
  }

  function tick() {
    if (host.visible === false || document.hidden || S.busy) return;
    Git.refresh();
    // A file edited again changes no status, but its stamp (svc/git), and its diff is then read
    // again (drawChanges). From a host that gives none, the diff is asked for each time.
    if (S.status?.stamp == null && V.tab === "changes" && P.changes.v.target && P.blank.hidden && !V.chEdit) P.changes.v.again({ quiet: true });
  }

  function mount(node) {
    root = node;
    const homeBtn = U.iconBtn("home", T("home"), () => openHome(!V.home), "gh-home");
    const back = U.iconBtn("left", T("back"), () => go(-1), "gh-nav");
    const fwd = U.iconBtn("right", T("forward"), () => go(1), "gh-nav");
    // Alt+Left and Alt+Right, and the mouse's own back and forward buttons, as in a browser.
    document.addEventListener("keydown", (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") (e.preventDefault(), go(e.key === "ArrowLeft" ? -1 : 1));
    });
    // A menu asked by the keyboard (the Menu key) comes at 0,0: under the row then, as Shift+F10's.
    document.addEventListener("contextmenu", (e) => {
      if (!e.clientX && !e.clientY && e.target instanceof Element) {
        const r = e.target.getBoundingClientRect();
        return onContext(e, r.left + 16, r.bottom);
      }
      onContext(e, e.clientX, e.clientY);
    });
    // The menu key and Shift+F10: the menu of the row that has the focus, under it.
    document.addEventListener("keydown", (e) => {
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
      const t = document.activeElement;
      if (!t || t === document.body || t.closest("input, textarea, select")) return;
      const r = t.getBoundingClientRect();
      onContext({ target: t, preventDefault: () => e.preventDefault() }, r.left + 16, r.bottom);
    });
    document.addEventListener("mouseup", (e) => {
      if (e.button === 3 || e.button === 4) (e.preventDefault(), go(e.button === 3 ? -1 : 1));
    });
    const repoBtn = el("button", "gh-b");
    repoBtn.type = "button";
    repoBtn.addEventListener("click", (e) => repoMenu(e, repoBtn));
    const branchBtn = el("button", "gh-b gh-br");
    branchBtn.type = "button";
    branchBtn.addEventListener("click", (e) => branchMenu(e, branchBtn));
    // The rail: the places of a repository, as icons down the left edge, named on hover.
    const rail = el("nav", "gr");
    rail.setAttribute("aria-label", T("places"));
    const counts = {};
    for (const t of TABS) {
      counts[t] = el("span", "gr-n");
      const label = T(`tab${t[0].toUpperCase()}${t.slice(1)}`);
      const b = el("button", "gr-b", U.ico(RAIL[t]), counts[t]);
      b.type = "button";
      b.dataset.tab = t;
      b.title = label;
      b.setAttribute("aria-label", label);
      // The rail's Branches clicked while there: back to the table of every branch. Only the rail:
      // Compare and History of a branch's menu go to Branches at that branch.
      b.addEventListener("click", () => (t === "branches" && V.tab === "branches" && !V.home && (V.br.sel = null), setTab(t)));
      if (t === "changes") rail.append(el("span", "gr-sp"));
      rail.append(b);
    }
    const sync = el("div", "gh-sync");
    const notes = el("div", "gnotes");
    U.mountNotes(notes);
    const stashes = buildStashes();
    const wrap = el("div", "gw");
    P = { home: homeBtn, back, fwd, files: buildFiles(), repo: repoBtn, branch: branchBtn, sync, rail, wrap, counts, blank: el("div", "gblank"), stashes, changes: buildChanges(stashes, branchBtn, sync), history: buildHistory(), branches: buildBranches() };
    P.body = el("div", "gb", P.blank, ...TABS.map((t) => P[t].node));
    P.run = el("i", "g-run");
    wrap.append(rail, P.body);
    root.replaceChildren(el("div", "gs", el("header", "gh", homeBtn, repoBtn, back, fwd, P.run), wrap, notes));
    Git.on(changed);
    // The host's clock, which stops while nobody sees the screen: every third second.
    let beat = 0;
    host.onTick("second", () => ++beat % (POLL / 1000) === 0 && tick());
    host.onVisibility?.((v) => v && tick());
    Promise.all([host.storage.get("view").catch(() => null), host.storage.get("tab").catch(() => null), host.storage.get("homeView").catch(() => null), host.storage.get("histDense").catch(() => null), host.storage.get("histLay").catch(() => null)]).then(([view, tab, homeView, dense, lay]) => {
      if (["below", "beside", "full"].includes(lay)) V.histLay = lay;
      if (homeView === "list" || homeView === "grid") V.homeView = homeView;
      if (typeof dense === "boolean") V.histDense = dense;
      if (view && typeof view.split === "boolean") V.split = view.split;
      // Stashes had a tab of their own; they are under Changes now.
      if (tab === "stashes") V.tab = "changes";
      else if (TABS.includes(tab)) V.tab = tab;
      draw();
      openTab();
    });
    draw();
  }

  /** What a click does, for the tests (the dev host's DOM runs no listeners). */
  const act = {
    tab: setTab,
    home: (on) => openHome(on),
    open: (path) => toggleDir(path),
    pick: (path) => pickTreeFile(path, null),
    edit: (path) => startEdit(path),
    editChange: (path, line) => {
      const f = Git.lists(S.status).unstaged.find((x) => x.path === path);
      return f && openChangeEditor(f, line);
    },
    dir: (path) => pickDir(path),
    item: showItem,
    homeView: (k) => ((V.homeView = k), draw()),
    // Filters for the tests: `search(scope, q)` puts q in that field, the others cleared.
    search: (scope, q) => {
      for (const k of FILTERS) V.hist[k] = "";
      if (scope === "message" || scope === "code") (V.hist.scope = scope), (V.hist.search = q);
      else if (scope === "file") (V.hist.scope = "file"), (V.hist.file = q);
      else V.hist[scope] = q;
      return loadHistory(true);
    },
    filter: (o) => (Object.assign(V.hist, o), loadHistory(true)),
    commit: (id) => openCommit(id),
    // What a right-click on `selector` would offer: the labels, "-" between groups.
    context: (selector, i = 0) => {
      const t = document.querySelectorAll(selector)[i];
      return t ? (contextItems(t) || []).filter(Boolean).map((it) => (it === "-" ? "-" : it.label)) : null;
    },
    browse,
    checkout: async (name) => checkout((await branches()).find((x) => x.name === name)),
    fold: foldBranches,
    prUrl: (remote, x, base) => prUrl(remote, x, base),
    findBranch: (q) => ((V.br.filter = q.toLowerCase()), drawBranches()),
    back: () => go(-1),
    forward: () => go(1),
    nav: () => ({ at: NAV.at, n: NAV.list.length }),
  };
  return { mount, draw, graph, state: V, act };
})();
