// What the Git app knows, for its card and its screen: the repositories the user added, the one
// in front, and that one's status as the host last read it (host.git, src-tauri/src/svc/git).
// The repository in front is the plugin's (storage "repo"), so the card follows the screen.
// Global `Git`.
const Git = (() => {
  "use strict";

  const S = {
    /** The first answer came. */
    ready: false,
    /** The version of the git that runs; null when none is installed. */
    git: null,
    repos: [],
    /** The id of the repository in front. */
    repo: null,
    /** Its status (svc/git/parse.rs Status, with `doing`); null before the first answer. */
    status: null,
    /** Why the last reading failed. */
    error: null,
    /** What is under way ("pushing"…), for the screen to say and to hold its buttons. */
    busy: null,
  };
  const listeners = [];
  let wanted = "";
  let asked = 0;
  let shown = "";
  /** The reading under way, if one is: a tick does not start another beside it. */
  let reading = null;
  /** What is under way and says so (`run`'s `busy`), the latest last. */
  const doing = [];

  const emit = () => listeners.slice().forEach((cb) => cb(S));
  const on = (cb) => (listeners.push(cb), () => listeners.splice(listeners.indexOf(cb), 1));
  const current = () => S.repos.find((r) => r.id === S.repo) || null;

  /** The repository to show: the one named (the card's option, by folder name or id), else the last one in front, else the first. */
  function pick(last) {
    const named = wanted && S.repos.find((r) => r.id === wanted || r.name.toLowerCase() === wanted.toLowerCase());
    return (named || S.repos.find((r) => r.id === last) || S.repos[0] || null)?.id ?? null;
  }

  /** Reads the list of repositories and the status of the one in front. `name`: the card's option. */
  async function load(name) {
    wanted = String(name || "").trim();
    try {
      const r = await host.git.repos();
      S.git = r.git;
      S.repos = r.repos || [];
      const last = await host.storage.get("repo").catch(() => null);
      const next = pick(last);
      if (next !== S.repo) (S.repo = next), (S.status = null), (shown = "");
      S.error = null;
    } catch (e) {
      S.error = e;
    }
    S.ready = true;
    emit();
    return refresh();
  }

  /**
   * Reads the status again. Tells the listeners only when something changed, so a reading every
   * few seconds redraws nothing while nothing moves. `force` tells them anyway.
   */
  function refresh(force) {
    // One at a time, but for one asked after a change: a status that takes longer than the ticks
    // between them started another at each, every answer dropped for a later one (the screen
    // stayed on Reading for good) while the readings slowed each other down.
    if (reading && !force) return reading;
    const p = read(force).finally(() => reading === p && (reading = null));
    reading = p;
    return p;
  }

  async function read(force) {
    const id = S.repo;
    const repo = current();
    if (!repo || repo.missing || !S.git) {
      if (force) emit();
      return;
    }
    const mine = ++asked;
    let status = null;
    let error = null;
    try {
      status = await host.git.status({ repo: id });
    } catch (e) {
      error = e;
    }
    // A later reading, or another repository, answered first.
    if (mine !== asked || id !== S.repo) return;
    const key = JSON.stringify([status, error && error.message]);
    if (key === shown && !force) return;
    shown = key;
    if (status) S.status = status;
    S.error = error;
    emit();
  }

  /** Puts repository `id` in front, for the card too. */
  async function select(id) {
    if (id === S.repo) return;
    S.repo = id;
    S.status = null;
    S.error = null;
    shown = "";
    emit();
    host.storage.set("repo", id).catch(() => {});
    await refresh(true);
  }

  /** Windows' folder picker, on a click. The repository added (now in front), or null. */
  async function add() {
    const r = await host.git.addRepo();
    if (!r || r.cancelled || !r.repo) return null;
    S.repos = [r.repo, ...S.repos.filter((x) => x.id !== r.repo.id)];
    await select(r.repo.id);
    emit();
    return r.repo;
  }

  async function remove(id) {
    await host.git.removeRepo({ repo: id });
    S.repos = S.repos.filter((r) => r.id !== id);
    if (S.repo === id) {
      S.repo = null;
      await select(S.repos[0]?.id ?? null);
    }
    emit();
  }

  /**
   * Runs a change to the repository in front (`fn(id)`), saying `busy` meanwhile, then reads the
   * status again whether it went well or not: a merge that stopped half-way changed things too.
   */
  async function run(busy, fn) {
    const id = S.repo;
    // Each says what it is while it runs: one that ends (a file staged) does not say the pull
    // still going is over, nor let Commit through behind it on a status read before it.
    if (busy) doing.push(busy);
    S.busy = doing.at(-1) ?? null;
    emit();
    try {
      return await fn(id);
    } finally {
      if (busy) doing.splice(doing.lastIndexOf(busy), 1);
      S.busy = doing.at(-1) ?? null;
      await refresh(true);
    }
  }

  /** The files of a status in three lists: conflicts, what is staged, what is changed and not staged. */
  function lists(status) {
    const files = status?.files || [];
    return {
      conflicts: files.filter((f) => f.conflict),
      staged: files.filter((f) => !f.conflict && f.x !== "." && f.x !== "?"),
      unstaged: files.filter((f) => !f.conflict && (f.y !== "." || f.x === "?")),
    };
  }

  /** The branch as a status names it: its name, or the commit HEAD is on. */
  function branchOf(status) {
    if (!status) return "";
    if (status.branch) return status.branch;
    return status.oid ? GitT("detached", { id: status.oid.slice(0, 7) }) : GitT("noCommits");
  }

  // Another page of the app put another repository in front.
  host.storage.onChange?.((key) => {
    if (key !== "repo" || wanted) return;
    host.storage.get("repo").then((id) => {
      if (id && id !== S.repo && S.repos.some((r) => r.id === id)) {
        S.repo = id;
        S.status = null;
        shown = "";
        emit();
        refresh(true);
      } else if (id && !S.repos.some((r) => r.id === id)) load(wanted);
    }).catch(() => {});
  });

  return { state: S, on, load, refresh, select, add, remove, run, current, lists, branchOf };
})();
