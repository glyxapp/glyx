// The command palette (docs/extension-kinds.md §5): Ctrl+K in Glyx, Ctrl+Shift+G from any app
// (window.rs). Type to find, Enter to run: Glyx's own commands (a page, Add widget, Settings, the
// Gallery, a mini app's screen, light or dark) and those packages bring (manifest.contributes.
// commands), which run in a widget of the package: its card, or a hidden frame (run-command.js),
// a mini app's own instance when it has no card, so the dashboard need not show the widget's
// page. A command with `input` asks for text first; one with a `prefix` runs from one line,
// "note: call Nam back" (commands.js). A package's command keeps the palette until it answers,
// and on failure keeps the text to try again.
//
// Quick (Ctrl+Shift+G from another app, `{ quick: true }`): once a package's command is done, or
// on Esc, Glyx goes back to how it was and that app has the focus again (window.rs palette_back);
// a mini app opened from it opens in its window. Glyx's own rows (a page, Settings) stay in Glyx.
// Left idle while the user goes elsewhere, it becomes Glyx's own: a later Esc only closes it. Esc
// while a command runs closes it but stays in Glyx until the answer, so a failure is seen.

import { toggleAssistant } from "./assistant.js";
import { h, trapFocus } from "./dom.js";
import { text, allText } from "./text.js";
import { appCommands, appCfg, commandTarget } from "./apps.js";
import { prefixMatches, firstPrefix } from "./commands.js";
import { t } from "./i18n.js";

let open = null;

/**
 * `env`: { invoke, layout(), goPage(i), addWidget(), settings(), gallery(), launcher(), theme(),
 * refresh(), openApp(id, surface) (a card's id or an app's own instance's; resolves "window",
 * "page" or null as screen.js openScreen), runCommand(widgetId,
 * commandId, text) (resolves { ok, say, open }, run-command.js), notify(text), back() and hide()
 * (window.rs palette_back: with the focus back to the other app, or not), stay() (a command failed
 * after Esc: Glyx shows, window.rs palette_stay) }. `quick`: opened by
 * Ctrl+Shift+G from another app; a second opening while one is open adds it.
 */
export async function openPalette(env, { quick = false, text: typed = "" } = {}) {
  if (open) return open.focus(quick, typed);
  let plugins = {};
  try {
    plugins = (await env.invoke("plugin_manifests")) || {};
  } catch {}
  // Opened again while that was read (Ctrl+K twice, or Ctrl+Shift+G then Ctrl+K): one palette.
  if (open) return open.focus(quick, typed);
  const items = commandsOf(env, plugins);
  const prefix = firstPrefix(plugins);
  const PLACEHOLDER = prefix ? t("Type a command, or {prefix}: …", { prefix }) : t("Type a command");
  const HINT = t("↑↓ to choose · Enter to run · Esc to close");
  // A combobox over its list, as screen readers know it: the row chosen is the input's active
  // descendant, so the focus stays in the input while the arrows move through the rows.
  const q = h("input", { class: "pl-q", type: "search", placeholder: PLACEHOLDER, "aria-label": t("Command"), spellcheck: "false", autocomplete: "off",
    role: "combobox", "aria-controls": "pl-list", "aria-expanded": "true", "aria-autocomplete": "list", "aria-haspopup": "listbox" });
  const list = h("div", { class: "pl-list", id: "pl-list", role: "listbox", "aria-label": t("Commands") });
  const hint = h("div", { class: "pl-hint", id: "pl-hint" }, HINT);
  q.setAttribute("aria-describedby", "pl-hint");
  const box = h("div", { class: "pl", role: "dialog", "aria-modal": "true", "aria-label": t("Command palette") }, q, list, hint);
  trapFocus(box);
  // Where the focus was, for when the palette closes.
  const back = document.activeElement;
  const scrim = h("div", { class: "pl-scrim", onclick: () => close(true) });
  let shown = [];
  let at = 0;
  /** The command waiting for its text, once one with `input` was picked. */
  let asking = null;
  /** A package's command running: the palette waits for its answer. */
  let busy = null;
  /** The last run failed: { item, typed, say, late }; Enter runs it again (not when it may have
   * been done: `late`, no answer in time), typing goes back to the list. */
  let failed = null;
  /** Esc while a command ran, quick: the way back waits for its answer. */
  let held = false;
  /** The main window lost the focus since this palette opened (the user went elsewhere). */
  let away = false;
  const me = {};
  // Left idle while the user is in another app, a quick palette is Glyx's own: clicked or Esc
  // later, it only closes (going back would hide Glyx as the user reaches it). A frame of Glyx's
  // taking the focus blurs the window too, but leaves the document with it.
  const onBlur = () => setTimeout(() => {
    if (document.hasFocus?.()) return;
    away = true;
    if (open === me && !busy) quick = false;
  }, 0);
  globalThis.addEventListener?.("blur", onBlur);
  const unlisten = () => globalThis.removeEventListener?.("blur", onBlur);

  /** One row the user cannot pick: a state, not a command. */
  const state = (title, note = "", cls = "") => h("div", { class: `pl-item on${cls}`, role: "status" }, h("b", {}, title), note ? h("span", {}, note) : "");

  function draw() {
    q.readOnly = !!busy;
    q.setAttribute("aria-activedescendant", "");
    hint.textContent = busy ? t("Esc to close") : failed?.late ? t("Check {pkg} before trying again · Esc to close", failed.item) : failed ? t("Enter to try again · Esc to close") : HINT;
    if (busy) return list.replaceChildren(state(t("Sending to {pkg}…", busy), busy.title));
    if (failed) return list.replaceChildren(state(failedText(failed), "", " err"));
    if (asking) {
      list.replaceChildren(state(asking.title, asking.input.optional ? t("Enter to run, with or without text") : t("Type, then Enter")));
      return;
    }
    // A prefix's rows ("note: …") and the commands the words find, less those same ones. The
    // prefix's come first when the user clearly meant one: a colon after the word, or no other
    // row the words find; else after them, so "ghi chú hôm nay" or "today" (a page) still finds
    // its row first, not a capture of the rest.
    const quickRows = prefixRows(env, plugins, q.value);
    const taken = new Set(quickRows.map((r) => r.key));
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const wordRows = items.filter((i) => !taken.has(i.key) && words.every((w) => i.find.includes(w)));
    const first = quickRows.some((r) => r.colon) || !wordRows.length;
    shown = (first ? [...quickRows, ...wordRows] : [...wordRows, ...quickRows]).slice(0, 50);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((i, n) => h("div", {
      class: `pl-item${n === at ? " on" : ""}${i.disabled ? " off" : ""}`, role: "option", id: `pl-opt-${n}`, "aria-selected": String(n === at), "aria-disabled": i.disabled ? "true" : null,
      onmousemove: () => { if (at !== n) { at = n; draw(); } },
      onclick: () => run(i),
    }, h("b", {}, i.title), i.note ? h("span", { class: "pl-note" }, i.note) : "")) : [h("div", { class: "pl-empty" }, t("No command matches."))]));
    q.setAttribute("aria-activedescendant", shown.length ? `pl-opt-${at}` : "");
    list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }

  function run(i) {
    if (!i || i.disabled || busy) return;
    if (i.input && !asking && !i.prefixed) {
      asking = i;
      q.value = "";
      q.placeholder = text(i.input.placeholder) || t("Text");
      return draw();
    }
    const typed = i.prefixed ? i.text : q.value.trim();
    if (asking && !typed && !asking.input.optional) return;
    if (i.pkg) return send(i, typed);
    close();
    // A mini app's screen from another app opens in its window, and Glyx goes back to how it was.
    if (i.app && quick && opensInWindow(env, i.app)) return openWindow(i.app);
    i.run(typed);
  }

  /**
   * Opens `id`'s mini app in its window from a quick palette: once the window is up, the main one
   * goes back to how it was (the focus stays on the new window); opened on a page instead (the
   * cap's dialog), Glyx stays; not opened, the focus goes back to the other app.
   */
  async function openWindow(id) {
    let where = null;
    try {
      where = await env.openApp(id, "window");
    } catch {}
    if (where === "window") env.hide?.();
    else if (where !== "page") env.back?.();
  }

  /**
   * Runs a package's command and waits for its answer (run-command.js): done, the palette closes
   * and opens its app, goes back to the other app, or says what it did; not done, it stays with
   * the text kept. Closed while it ran (Esc), a failure still says so, with the text, and a quick
   * palette goes back only once it is done.
   */
  async function send(i, typed) {
    const raw = q.value;
    busy = i;
    failed = null;
    draw();
    let r;
    try {
      r = await i.run(typed);
    } catch (e) {
      r = { ok: false, say: String(e?.message || e || "") };
    }
    const say = r?.say || (r?.ok ? "" : t("{pkg} could not do it.", i));
    if (open !== me) {
      unlisten();
      const back = held;
      held = false;
      busy = null;
      // Another palette opened since has the way back now (or Glyx is the user's): left alone.
      const mine = back && !open;
      if (r?.ok) {
        // Gone elsewhere since: only the main window goes back, the focus stays where the user is.
        if (mine) away ? env.hide?.() : env.back?.();
        return;
      }
      // Glyx stays and shows (the way back was held), so this is seen, and the text is not lost.
      if (mine) env.stay?.();
      return env.notify?.(`${failedText({ item: i, say, late: !!r?.late })}${typed ? ` (“${typed}”)` : ""}`);
    }
    busy = null;
    if (!r?.ok) {
      failed = { item: i, typed, say, late: !!r?.late };
      q.value = raw;
      draw();
      // The user went back to their app while it ran (success is silent): Glyx shows, with the
      // failure and the text, and the palette is its own now (palette_stay drops the way back).
      if (quick && away) {
        env.stay?.();
        quick = false;
      }
      return q.focus();
    }
    close();
    if (r.open && quick && opensInWindow(env, i.target)) await openWindow(i.target);
    else if (r.open) env.openApp(i.target);
    // Gone elsewhere while it ran: only the main window goes back, the focus stays where the user is.
    else if (quick) away ? env.hide?.() : env.back?.();
    else if (say) env.notify?.(say);
  }

  q.oninput = () => {
    at = 0;
    if (failed) failed = null;
    draw();
  };
  q.onkeydown = (e) => {
    // An IME still composing (Vietnamese Telex) takes Enter and Esc to commit or cancel first.
    if (e.isComposing || e.keyCode === 229) return;
    // The keys the palette takes stay in it: the Esc listeners of what is under it (a mini app's
    // screen, the launcher, the Gallery) are on window or document, and close() has already
    // taken .pl away by the time the key bubbles there, so their own check cannot see it.
    if (["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length || asking || busy || failed) return;
      at = (at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (busy || failed?.late) return;
      if (failed) return send(failed.item, failed.typed);
      run(asking || shown[at]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (asking && !busy && !failed) {
        asking = null;
        q.value = "";
        q.placeholder = PLACEHOLDER;
        draw();
      } else close(true);
    }
  };

  /**
   * Takes the palette away; `goBack` (Esc, the scrim) goes back to the other app when quick, or,
   * while a command runs, once it answers (send).
   */
  function close(goBack = false) {
    if (open !== me) return;
    const inside = box.contains?.(document.activeElement);
    box.remove();
    scrim.remove();
    open = null;
    // The focus goes back where it was (a quick palette's way back is the other app's).
    if (inside && back?.isConnected) back.focus?.();
    if (goBack && quick && busy) return (held = true);
    if (!busy) unlisten();
    if (goBack && quick) env.back?.();
  }
  document.getElementById("win").append(scrim, box);
  /** Text typed in for the user (a jump list task, "note: "), the caret after it; not while a command waits or runs. */
  const type = (said) => {
    if (!said || asking || busy) return;
    q.value = String(said).slice(0, 200);
    at = 0;
    failed = null;
    draw();
    q.setSelectionRange?.(q.value.length, q.value.length);
  };
  me.focus = (more = false, said = "") => {
    // Ctrl+Shift+G again, from another app: quick again, with the way back just recorded.
    if (more) (quick = true), (away = false);
    q.focus();
    type(said);
  };
  me.close = close;
  open = me;
  draw();
  q.focus();
  type(typed);
}

/** What a failed run says: a command that did not answer in time may have done it all the same. */
function failedText(f) {
  return f.late ? t("No answer from {pkg}: it may have done it", f.item) : t("Not done: {say}", f);
}

/** Whether `id`'s mini app has a window of its own (else it opens on the dashboard, which must then stay). */
function opensInWindow(env, id) {
  return (appCfg(env.layout(), id)?.app?.surfaces || []).includes("window");
}

/** A package command's row: run in its target (apps.js commandTarget), or why it cannot. */
function packageRow(env, layout, pid, m, c) {
  const target = commandTarget(layout, pid);
  const why = target?.error ? t("needs setup first") : t("add its widget first");
  const pkg = text(m.name) || pid;
  return {
    title: text(c.label) || c.id, key: `${pid}/${c.id}`, pkg, target: target?.id || null, disabled: !target?.id,
    note: target?.id ? pkg : `${pkg}: ${why}`, run: (typed) => env.runCommand(target.id, c.id, typed),
  };
}

/** The rows a prefix typed gives ("note: call Nam back"): each runs with that text, without asking. */
function prefixRows(env, plugins, typed) {
  const layout = env.layout();
  return prefixMatches(typed, plugins).map(({ pid, cmd, text: said, colon }) => {
    const row = packageRow(env, layout, pid, plugins[pid], cmd);
    // The package is always named: another may claim the same word.
    return { ...row, prefixed: true, text: said, colon, note: row.disabled ? row.note : said ? `${row.pkg} · “${said}”` : row.pkg };
  });
}

/** Every command there is now: Glyx's, then the packages'. */
function commandsOf(env, plugins) {
  const layout = env.layout();
  const out = [];
  const add = (title, run, note = "", extra = {}) => out.push({ title, run, note, find: `${title} ${note}`.toLowerCase(), ...extra });
  (layout?.pages || []).forEach((p, i) => add(p.name ? t("Go to {name}", p) : t("Go to page {n}", { n: i + 1 }), () => env.goPage(i), t("Page")));
  // The assistant's drawer (assistant.js), while there is one.
  if (layout?.assistant) add(t("Ask the assistant"), () => toggleAssistant(true), "Glyx");
  add(t("Add a widget to this page"), () => env.addWidget(), "Glyx");
  add(t("Open Settings"), () => env.settings(), "Glyx");
  add(t("Open the Gallery"), () => env.gallery(), "Glyx");
  add(t("Mini apps"), () => env.launcher(), "Glyx");
  add(t("Switch light or dark"), () => env.theme(), "Glyx");
  add(t("Refresh every widget"), () => env.refresh(), "Glyx");
  // Mini apps' screens: one per app installed, as its card or with none as its own instance.
  for (const a of appCommands(layout, text)) add(t("Open {name}", a), () => env.openApp(a.id), a.note, { disabled: a.disabled, app: a.id });
  // The packages' commands, each run in the first widget of its package that runs, else in its
  // app's own instance (apps.js commandTarget).
  for (const [pid, m] of Object.entries(plugins)) {
    for (const c of m.contributes?.commands || []) {
      const row = packageRow(env, layout, pid, m, c);
      // Its label and its plugin's name in every language: "notes" finds Ghi chú's commands.
      const find = [row.title, row.note, allText(c.label), allText(m.texts?.name)].join(" ").toLowerCase();
      add(row.title, row.run, row.note, { ...row, input: c.input || null, find });
    }
  }
  return out;
}
