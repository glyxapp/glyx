// Frames of widget pages (docs/widget-data.md §5.3.5): every iframe the shell runs a plugin in
// (a card, a panel, a Widget lab card) gets an id of its own, passed with each of its calls, so
// a page can tell its own state writes from those of other pages of the same widget. And the
// writes of one frame reach the host in the order it sent them (§4.4.1): plugin_call is async on
// the Rust side, so two calls sent at once could otherwise run the other way round.
// And a card's first question, its config, is asked for it while its page still loads (bootFrame).

let count = 0;

/** A new frame id, "card:3", "panel:4", "lab:5". */
export const newFrame = (kind) => `${kind}:${++count}`;

/**
 * What a frame writes: its states (several in one go too, `state.write`), the rows of its tables,
 * and what it keeps in storage and in the cache. The host runs
 * storage and cache writes on threads of their own, so two `storage.set` of one key sent together
 * could land the second first, as two state writes could.
 */
const WRITES = new Set(["state.set", "state.patch", "state.ops", "state.cas", "state.delete", "state.write", "state.merge", "db.put", "db.remove", "storage.set", "storage.delete", "cache.set"]);
/** Whether `method` is a write that waits its turn (inOrder). */
export const isWrite = (method) => WRITES.has(method);
/**
 * frame -> { gen, answer }: the config of the widget a frame is loading, asked of the host when
 * the frame was made. A page's first call is `config`, and nothing of it draws before the answer;
 * asked here, the answer is waiting when the page is up, in place of one more trip to the host
 * while every card of the dashboard starts at once. Used once, by that first call.
 */
const boots = new Map();
/** Counts the times glyx.yml was read again: an answer from before is not the config any more. */
let gen = 0;
let watching = false;

/**
 * A new frame id for a page of widget `instance` about to load, with its config asked for ahead
 * (`invoke`: the shell's). A page loaded again gets a new frame, so a new answer.
 */
export function bootFrame(kind, instance, invoke) {
  const frame = newFrame(kind);
  if (!watching) {
    watching = true;
    window.__TAURI__?.event.listen("glyx:config", () => (gen++, boots.clear()));
  }
  const answer = invoke("plugin_call", { instanceId: instance, method: "config", args: null, frame });
  // Its error is the first call's to hear, if it comes; unheard, it is nobody's.
  answer.catch(() => {});
  boots.set(frame, { gen, answer });
  // A page that never asks (it failed to load, or is not a host.widget page) leaves nothing behind.
  setTimeout(() => boots.get(frame)?.answer === answer && boots.delete(frame), 60000);
  return frame;
}

/** Per key (a frame, or what inTurn was given), the last write sent, which the next one waits for. */
const queues = new Map();
/** The states being read again (`state.get`): a page that saves over what is stored reads it first. */
const reads = new Set();
/**
 * Counts each write queued, and each write and state read answered: one more says a page wrote
 * since it was last read, or may be about to, on the answer it just had.
 */
let stirs = 0;

/**
 * Runs `send` once what was run under `key` before it has been answered, whichever way; resolves
 * or rejects as `send` does. A frame's writes wait under its frame id (inOrder); a save of a
 * widget's own options under a key of that widget (frame-calls.js).
 */
export function inTurn(key, send) {
  stirs++;
  const result = (queues.get(key) || Promise.resolve()).then(send);
  const tail = result.catch(() => {});
  queues.set(key, tail);
  tail.then(() => (stirs++, queues.get(key) === tail && queues.delete(key)));
  return result;
}

/**
 * Runs `send` (a plugin_call) for `method` of `frame`: a write after that frame's earlier writes
 * have been answered, anything else at once. The queue lives here, not in the frame, so writes
 * it sent before its iframe went away (another page, a reload) still reach the host.
 */
export function inOrder(frame, method, send) {
  if (method === "config") {
    const boot = boots.get(frame);
    boots.delete(frame);
    if (boot?.gen === gen) return boot.answer;
  }
  if (WRITES.has(method) && frame) return inTurn(frame, send);
  const answer = send();
  if (method === "state.get") {
    const read = Promise.resolve(answer).catch(() => {}).then(() => (stirs++, reads.delete(read)));
    reads.add(read);
  }
  return answer;
}

/** How far the pages' writing has come (`stirs`): settleFrames waits until it stays the same. */
export const writesStirred = () => stirs;

/**
 * Resolves once every write queued so far, and those queued while it waits, has been answered,
 * and every state read that may come before one:
 * before the window's pages go (frame-session.js settleFrames), one still waiting behind another
 * would never be sent.
 */
export async function written() {
  while (queues.size || reads.size) await Promise.all([...queues.values(), ...reads]);
}

/**
 * The page in `frame` went away or loads again (another page, a reload, a closed panel): the
 * host lets go of what it was loading, so a page waiting for the same key loads it instead of
 * waiting 90 s (docs/widget-data.md §5.1.3).
 */
export function frameClosed(frame) {
  boots.delete(frame);
  if (frame) window.__TAURI__.core.invoke("frame_closed", { frame }).catch(() => {});
}

/**
 * Calls `back` when the app comes back from another app (an editor), whichever of its documents
 * then has focus, and returns a function that stops watching. The window's own focus event is not
 * enough: once a click put focus in one of its frames, leaving the app does not blur the window
 * again, and coming back gives focus to the frame, not the window. `hasFocus()` is true while the
 * page or any frame in it has focus, so it is watched as well, every `ms`. Focus moving between
 * the page and its frames (a click in a card, then on a button) is not leaving the app.
 */
export function onAppReturn(win, back, ms = 500) {
  let away = false;
  const check = () => {
    if (!win.document.hasFocus()) away = true;
    else if (away) {
      away = false;
      back();
    }
  };
  // The blur of a click into a frame may come before the frame has the focus.
  const onBlur = () => setTimeout(check, 0);
  win.addEventListener("focus", check);
  win.addEventListener("blur", onBlur);
  const timer = setInterval(check, ms);
  return () => {
    clearInterval(timer);
    win.removeEventListener("focus", check);
    win.removeEventListener("blur", onBlur);
  };
}
