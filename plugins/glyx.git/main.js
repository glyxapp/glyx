// The Git app's card: the repository in front (or the one its option names), the branch, what
// waits to be pushed and pulled, and the files changed, read from the host at each refresh
// (host.git.status, store.js). A click opens the app's screen (screen.js, host.mode "panel"),
// which this page is too when the host says so. Loaded last.
(() => {
  "use strict";
  const el = host.el;
  const T = GitT;
  const S = Git.state;
  const root = document.getElementById("root");
  // Known once the host has said where the page is: asked at each draw, never while loading.
  const panel = () => host.mode === "panel";
  const open = () => host.openApp?.();
  host.actions.on("open", open);

  /** What the card says in a line: `3 staged · 22 changed`, or that nothing changed. */
  function summary(status) {
    const { conflicts, staged, unstaged } = Git.lists(status);
    const parts = [];
    if (conflicts.length) parts.push(T("cardConflicts", { n: conflicts.length }));
    if (staged.length) parts.push(T("cardStaged", { n: staged.length }));
    if (unstaged.length) parts.push(T("cardChanged", { n: unstaged.length + (status.more || 0) }));
    return parts.length ? parts.join(" · ") : T("cardClean");
  }

  function notice(title, hint, button) {
    const b = el("button", "btn primary", button || T("cardOpen"));
    b.type = "button";
    b.addEventListener("click", (e) => (e.stopPropagation(), open()));
    const text = el("span", "", hint);
    text.dataset.keep = "1";
    return el("div", "first", el("b", "", title), text, b);
  }

  let drawn = "";
  function draw() {
    const r = Git.current();
    const st = S.status;
    const key = JSON.stringify([S.ready, S.git, r, st, S.error?.message]);
    if (key === drawn) return;
    drawn = key;
    host.setStatus?.("ok");
    if (!S.ready) return root.replaceChildren(el("div", "empty", T("loading")));
    if (!S.git) return root.replaceChildren(notice(T("noGit"), T("noGitHint")));
    if (!r) return root.replaceChildren(notice(T("noRepos"), T("noReposHint"), T("addRepo")));
    if (r.missing) return root.replaceChildren(notice(r.name, T("missing")));
    if (!st) {
      if (S.error) host.setStatus?.("error", S.error.message);
      return root.replaceChildren(el("div", "empty", S.error ? S.error.message : T("loading")));
    }
    // The last reading failed (git stopped answering, the folder became another account's): said,
    // over the status read before, which is no longer known to be so.
    if (S.error) host.setStatus?.("error", S.error.message);
    const sync = el("span", "k-sync");
    if (st.behind) sync.append(el("span", "k-c", `↓${st.behind}`));
    if (st.ahead) sync.append(el("span", "k-c", `↑${st.ahead}`));
    const { conflicts, staged, unstaged } = Git.lists(st);
    const files = el("ul", "k-files");
    files.dataset.part = "collection";
    files.dataset.minH = "short";
    files.setAttribute("data-fit", "");
    // What needs the eye first: conflicts, then what is not staged yet, then what is.
    const seen = new Set();
    for (const [f, letter] of [...conflicts.map((f) => [f, "U"]), ...unstaged.map((f) => [f, f.x === "?" ? "?" : f.y]), ...staged.map((f) => [f, f.x])]) {
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      const [name, dir] = GitDiff.split(f.path);
      const li = el("li", "", GitUi.tag(letter), el("span", "k-n", name), el("span", "k-d", dir));
      li.title = f.path;
      files.append(li);
    }
    const branch = el("div", "k-branch", GitUi.ico("branch"), el("b", "", Git.branchOf(st)), sync);
    branch.dataset.part = "hero";
    const sum = el("div", `k-sum${st.files.length ? "" : " ok"}${conflicts.length ? " err" : ""}`, st.doing ? `${T("doing", { what: st.doing })} · ` : "", summary(st));
    sum.dataset.part = "summary";
    const name = el("div", "k-repo", r.name);
    name.dataset.part = "context";
    name.dataset.minH = "short";
    GitUi.put(root, name, branch, sum, files.children.length ? files : null);
  }

  /** Tray and pills: the number of files changed (a check when none), the repository and branch under it. */
  function glanceOf() {
    const r = Git.current();
    const st = S.status;
    if (!r || !st) return null;
    const n = st.files.length + (st.more || 0);
    const { conflicts } = Git.lists(st);
    const where = `${r.name} · ${Git.branchOf(st)}${st.ahead ? ` ↑${st.ahead}` : ""}${st.behind ? ` ↓${st.behind}` : ""}`;
    return { emoji: "🌿", text: n ? String(n) : "✓", sub: `${where}\n${summary(st)}`, level: conflicts.length ? "error" : "ok" };
  }

  Git.on(() => {
    if (panel()) return;
    draw();
    host.glance?.(glanceOf())?.catch?.(() => {});
  });
  root.addEventListener("click", (e) => !panel() && !e.target.closest("button,a") && open());

  let named = null;
  let screen = false;
  host.widget({
    render({ config }) {
      // The screen draws itself (screen.js); it shows the repository in front, whatever the card's option.
      if (panel()) {
        if (screen) return;
        screen = true;
        document.documentElement.classList.add("screen");
        GitScreen.mount(root);
        Git.load();
        return;
      }
      const name = String(config?.repo || "");
      if (name !== named) {
        named = name;
        Git.load(name);
      }
      draw();
    },
  });
  // The card's refresh (15 s by default, and the button): the list of repositories again on the
  // button, the status alone on the clock.
  host.onRefresh?.((reason) => {
    if (panel()) return;
    return reason === "manual" || reason === "resume" ? Git.load(named) : Git.refresh();
  });
})();
