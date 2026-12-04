// The strip under the title bar when sync needs the person (docs/sync.md §10: a sync trouble is
// said like a save that failed, unsaved.js): this computer was removed from its group, it lacks
// the group's key, the server is full, a change waits for the person (one of data, or of the
// dashboard that would remove the comments of glyx.yml), data here is in a space this computer is
// not in, or nothing went through for a long while. One button opens Settings › Sync; ✕ hides it until the trouble is another one.
// The host tells it when the status changes in what the strip says (glyx:sync-status); it also
// asks (sync_status, which never waits for the network) every 2 minutes, for a long time offline
// to be said, and when the window comes back; Settings › Sync tells it what it read too
// (noteSyncStatus), so the strip follows what is done there at once.

import { h, icon } from "./dom.js";
import { t } from "./i18n.js";

/** Offline for longer than this, with sync on: said. */
export const OFFLINE_LONG_MS = 15 * 60_000;
const POLL_MS = 120_000;

/** "20 minutes", "3 hours", "2 days". */
const span = (ms) => {
  if (ms < 3_600_000) {
    const n = Math.round(ms / 60_000);
    return n === 1 ? t("{n} minute", { n }) : t("{n} minutes", { n });
  }
  if (ms < 86_400_000) {
    const n = Math.round(ms / 3_600_000);
    return n === 1 ? t("{n} hour", { n }) : t("{n} hours", { n });
  }
  const n = Math.round(ms / 86_400_000);
  return n === 1 ? t("{n} day", { n }) : t("{n} days", { n });
};

/**
 * What the strip says for a sync status (sync_status), or null when there is nothing to say.
 * `since`: when this window first saw it offline, for a run in which no round went through yet
 * (the status's `last` is that of this run only).
 * @returns {{ kind: string, text: string } | null}
 */
export function syncTrouble(status, now = Date.now(), since = 0) {
  if (!status || !status.state || status.state === "off") return null;
  const error = status.error || "";
  // The host says why (`reason`); the words of the error are read for a host from before it did.
  const reason = status.reason || null;
  if (status.state === "removed" || reason === "removed") {
    return { kind: "removed", text: t("This computer was removed from your sync group, so it no longer syncs. Its data stays here.") };
  }
  if (reason === "keys" || /newest key|sync keys are missing/i.test(error)) {
    return { kind: "keys", text: t("This computer is missing a sync key, so it cannot open what your other computers send. Join the group again to fix it.") };
  }
  if (reason === "quota" || /group is full/i.test(error)) {
    return { kind: "quota", text: t("The sync server is full, so your latest changes are not sent. They wait on this computer.") };
  }
  if (status.held > 0 || status.state === "held") {
    return { kind: "held", text: t("A change from another computer would remove much of your data. Glyx is holding it until you decide.") };
  }
  if (status.review && status.paused) return { kind: "review", text: t("Sync is waiting for you: see what joining adds, then start syncing.") };
  if (status.boardHeld) {
    return { kind: "board", text: t("A change to the dashboard from {name} would remove the comments in glyx.yml. It waits until you decide.", { name: status.boardHeld }) };
  }
  if (status.boardReplaced?.length) {
    const r = status.boardReplaced[0];
    const v = { page: r.page, by: r.by };
    const text = r.how === "deleted_here" ? t("The page \"{page}\" you deleted here was changed on {by}, so it is back. Keep it, or delete it again.", v)
      : r.how === "deleted_there" ? t("The page \"{page}\" you changed here was deleted on {by}. Keep theirs, or put yours back.", v)
      : r.page ? t("The page \"{page}\" was changed on {by} while you changed it here. Keep theirs, or put yours back.", v)
      : t("The dashboard's settings were changed on {by} while you changed them here. Keep theirs, or put yours back.", v);
    return { kind: "board-replaced", text };
  }
  if (status.outside > 0) {
    return { kind: "outside", text: t("Some data here was moved to a space this computer is not in, so it no longer syncs. Keep it here or delete it.") };
  }
  if (status.state === "offline" && !status.paused) {
    const from = status.last || status.lastOk || since;
    if (from && now - from > OFFLINE_LONG_MS) {
      const v = { span: span(now - from) };
      const text = status.member?.folder ? t("Glyx has not reached the sync folder for {span}. Your changes wait on this computer.", v)
        : t("Glyx has not reached the sync server for {span}. Your changes wait on this computer.", v);
      return { kind: "offline", text };
    }
  }
  return null;
}

/** The status the strip was last given, for Settings › Sync to pass on. */
let draw = null;

/** A status read elsewhere (Settings › Sync): the strip follows it now, not at its next look. */
export function noteSyncStatus(status) {
  draw?.(status);
}

/**
 * Starts the strip. `env`: { invoke, listen?, settings(page) }; `doc`, `win`: the window's.
 * Returns { update(status), poll(), stop() }.
 */
export function watchSync(env, doc = document, win = globalThis) {
  let bar = null;
  let dismissed = null;
  let offlineSince = 0;
  const hide = () => bar && (bar.hidden = true);
  const update = (status) => {
    const now = Date.now();
    offlineSince = status?.state === "offline" ? offlineSince || now : 0;
    const trouble = syncTrouble(status, now, offlineSince);
    if (dismissed && trouble?.kind !== dismissed) dismissed = null;
    if (!trouble || trouble.kind === dismissed) return void hide();
    if (!bar) {
      bar = h("div", { class: "banner warn", id: "syncBar", role: "status" });
      const after = doc.getElementById("dataBar") || doc.getElementById("banner");
      if (after) after.after(bar);
      else doc.body.append(bar);
    }
    bar.replaceChildren(h("div", { class: "banner-body" }, h("div", { class: "banner-row" }, h("span", {}, trouble.text),
      h("button", { class: "btn small primary", onclick: () => env.settings("sync") }, t("Open Sync settings")))),
    h("button", { class: "ibtn", title: t("Hide until something changes"), "aria-label": t("Hide"), onclick: () => ((dismissed = trouble.kind), hide()) }, icon("x")));
    bar.dataset.kind = trouble.kind;
    bar.hidden = false;
  };
  const poll = () => env.invoke("sync_status").then(update, () => {});
  draw = update;
  const unlisten = env.listen?.("glyx:sync-status", (e) => update(e.payload));
  const timer = setInterval(poll, POLL_MS);
  const back = () => doc.hidden || poll();
  win.addEventListener?.("focus", back);
  doc.addEventListener?.("visibilitychange", back);
  // Not in the way of the first paint: a first look a moment after.
  const first = setTimeout(poll, 1500);
  return {
    update,
    poll,
    stop() {
      clearInterval(timer);
      clearTimeout(first);
      Promise.resolve(unlisten).then((f) => typeof f === "function" && f(), () => {});
      win.removeEventListener?.("focus", back);
      doc.removeEventListener?.("visibilitychange", back);
      if (draw === update) draw = null;
    },
  };
}
