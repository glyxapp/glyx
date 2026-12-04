// Glyx's PIN for an app's lock (docs/app-lock.md): asked by the shell, never by the page. A
// lock.* call that says `with: "pin"` (or sets a PIN, `pin: "set"`) waits here for a dialog of
// the shell's own, in the main window (frame-calls.js) or a mini app's window (screen-calls.js),
// and goes to the host with the PIN added (`pinCode`, `newPinCode`). What a page put in those
// fields itself is taken out of every call first, so a page can neither see a PIN nor try one.

import { t } from "./i18n.js";

/** The fields only the shell puts in a call. */
const SECRET = ["pinCode", "newPinCode"];
const LOCK = new Set(["lock.unlock", "lock.reveal", "lock.guard", "lock.setup"]);
/** As svc/lock PIN_MIN, PIN_MAX. */
export const PIN_MIN = 6;
const PIN_MAX = 32;

/** Call `m` with no PIN of the page's in it. */
export function clean(m) {
  const a = m?.args;
  if (!a || typeof a !== "object" || !SECRET.some((k) => k in a)) return m;
  const args = { ...a };
  for (const k of SECRET) delete args[k];
  return { ...m, args };
}

/**
 * What call `m` needs of the user: null, or { kind: "enter" } (the PIN, to open the lock) or
 * { kind: "new", current } (a new PIN typed twice; `current`: the PIN it has, to open it first).
 */
export function pinAsk(m) {
  if (!m || !LOCK.has(m.method)) return null;
  const a = m.args ?? {};
  if (m.method === "lock.setup" && a.pin === "set") return { kind: "new", current: a.with === "pin" };
  return a.with === "pin" ? { kind: "enter" } : null;
}

/** Call `m` with what the dialog gave: { pinCode?, newPinCode? }. */
export const withPins = (m, got) => ({ ...clean(m), args: { ...(clean(m).args ?? {}), ...got } });

/** What is wrong with `pin` typed as a new one, or "". */
export function pinProblem(pin, again) {
  const n = [...pin].length;
  if (n < PIN_MIN || n > PIN_MAX) return t("A PIN is {min} to {max} characters.", { min: PIN_MIN, max: PIN_MAX });
  if (pin !== again) return t("The two PINs are not the same.");
  return "";
}

/**
 * The fields of the dialog for `need`, made with `make(tag, cls, text)`. Returns { nodes, read },
 * `read()` giving { pinCode?, newPinCode? } or { problem }.
 */
export function pinFields(need, make) {
  const field = (label, name) => {
    const input = make("input", "pin-input");
    Object.assign(input, { type: "password", name, autocomplete: "off", spellcheck: false, maxLength: PIN_MAX });
    input.setAttribute("inputmode", "numeric");
    input.setAttribute("aria-label", label);
    const row = make("label", "pin-field");
    row.append(make("span", "", label), input);
    return { row, input };
  };
  const rows = [];
  const cur = need.kind === "enter" || need.current ? field(need.kind === "enter" ? t("PIN") : t("Current PIN"), "pin") : null;
  const next = need.kind === "new" ? [field(t("New PIN"), "new"), field(t("New PIN again"), "again")] : [];
  if (cur) rows.push(cur.row);
  rows.push(...next.map((f) => f.row));
  const read = () => {
    const got = {};
    if (cur) {
      if (!cur.input.value) return { problem: t("Type the PIN.") };
      got.pinCode = cur.input.value;
    }
    if (next.length) {
      const problem = pinProblem(next[0].input.value, next[1].input.value);
      if (problem) return { problem };
      got.newPinCode = next[0].input.value;
    }
    return got;
  };
  return { nodes: rows, read, first: (cur || next[0]).input };
}

/** The dialog's words for `need` of app `app`. */
export function pinText(need, app) {
  if (need.kind === "enter") return t("{app}: type your Glyx PIN to open it.", { app });
  return need.current
    ? t("{app}: type the PIN it has, then the new one twice.", { app })
    : t("{app}: choose a Glyx PIN to lock it with ({min} or more digits or letters). Forget it with no other way set up, and what it locked cannot be opened again.", { app, min: PIN_MIN });
}
