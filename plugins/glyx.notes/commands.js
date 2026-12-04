// The screen's commands, in one table: the toolbar's buttons, the ⋯ menu, the keys, the
// tooltips and the keyboard shortcuts sheet are all built from COMMANDS, so none can say
// something the others do not. Each entry:
//   { id, icon | glyph, label (a STR key), keys: [{ key | code, ctrl, shift, alt, native }],
//     group, pri (1-4: the narrowest width its button shows at; none: not on the bar),
//     area: "editor" (keys only from the note's field) | "global", menu (always in ⋯),
//     fmt (needs an editable note), keep (on the bar while there are no notes yet),
//     pressed(st), enabled(st), run(ctx) }
// A `native` key is the field's own (Ctrl+X, Ctrl+Z…): shown, never taken. Digits and
// punctuation are matched on e.code, so they work on any keyboard layout; AltGr never matches.
//
// The bar collapses by CSS alone (container queries on data-pri) and the ⋯ menu shows exactly
// the buttons the bar hides, by the inverse rules. Nothing here runs until build().
const NotesCommands = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const C = (o) => ({ area: "global", keys: [], ...o });
  const wrapCmd = (id, glyph, label, mark, keys, pri, tok, icon) => C({ id, glyph, icon, label, keys, group: "format", pri, area: "editor", fmt: true, pressed: (st) => st.tok.has(tok), run: (c) => c.fmt("wrap", { mark }) });
  const listCmd = (id, icon, label, kind, code, pri) => C({ id, icon, label, keys: [{ code, ctrl: 1, shift: 1 }], group: "lists", pri, area: "editor", fmt: true, pressed: (st) => st.kind === kind, run: (c) => c.fmt("list", { kind }) });

  const COMMANDS = [
    C({ id: "side", icon: "panel", label: "cList", keys: [{ code: "Backslash", ctrl: 1 }], group: "file", pri: 1, keep: true, el: "sc-back", pressed: (st) => st.side, run: (c) => c.toggleSide() }),
    C({ id: "new", icon: "plus", label: "newNote", keys: [{ key: "n", ctrl: 1 }, { key: "n", alt: 1 }], group: "file", pri: 1, keep: true, run: (c) => c.newNote() }),
    C({ id: "today", icon: "cal", label: "today", keys: [{ key: "t", alt: 1 }], group: "file", pri: 2, keep: true, run: (c) => c.today() }),
    C({ id: "save", icon: "save", label: "cSave", keys: [{ key: "s", ctrl: 1 }], group: "file", pri: 2, dot: true, enabled: (st) => st.note, run: (c) => c.saveNow() }),
    C({ id: "cut", icon: "cut", label: "cCut", keys: [{ key: "x", ctrl: 1, native: 1 }], group: "edit", pri: 3, area: "editor", fmt: true, enabled: (st) => st.sel, run: (c) => c.cut() }),
    C({ id: "copy", icon: "copy", label: "cCopy", keys: [{ key: "c", ctrl: 1, native: 1 }], group: "edit", pri: 3, area: "editor", enabled: (st) => st.sel, run: (c) => c.copy() }),
    // Paste is the field's own Ctrl+V: the page cannot read the clipboard unless the frame allows it, and then the ⋯ menu has it.
    C({ id: "paste", icon: "paste", label: "cPaste", keys: [{ key: "v", ctrl: 1, native: 1 }], group: "edit", area: "editor", fmt: true, run: (c) => c.paste() }),
    C({ id: "undo", icon: "undo", label: "cUndo", keys: [{ key: "z", ctrl: 1, native: 1 }], group: "edit", pri: 1, area: "editor", enabled: (st) => st.note && !st.loading, run: (c) => c.undo() }),
    C({ id: "redo", icon: "redo", label: "cRedo", keys: [{ key: "y", ctrl: 1, native: 1 }, { key: "z", ctrl: 1, shift: 1, native: 1 }], group: "edit", pri: 1, area: "editor", enabled: (st) => st.note && !st.loading, run: (c) => c.redo() }),
    C({ id: "find", icon: "search", label: "cFind", keys: [{ key: "f", ctrl: 1 }], group: "find", pri: 1, enabled: (st) => st.note, pressed: (st) => st.find, run: (c) => c.find(false) }),
    C({ id: "replace", icon: "replace", label: "cReplace", keys: [{ key: "h", ctrl: 1 }], group: "find", pri: 2, enabled: (st) => st.note && !st.read, run: (c) => c.find(true) }),
    C({ id: "heading", glyph: "H", dd: true, label: "cHeading", group: "format", pri: 1, area: "editor", fmt: true, pressed: (st) => st.level > 0, run: (c) => c.headingMenu() }),
    C({ id: "p", label: "cPara", keys: [{ code: "Digit0", ctrl: 1 }], group: "format", sub: "heading", area: "editor", fmt: true, level: 0, run: (c) => c.fmt("heading", { level: 0 }) }),
    C({ id: "h1", label: "cH1", keys: [{ code: "Digit1", ctrl: 1 }], group: "format", sub: "heading", area: "editor", fmt: true, level: 1, run: (c) => c.fmt("heading", { level: 1 }) }),
    C({ id: "h2", label: "cH2", keys: [{ code: "Digit2", ctrl: 1 }], group: "format", sub: "heading", area: "editor", fmt: true, level: 2, run: (c) => c.fmt("heading", { level: 2 }) }),
    C({ id: "h3", label: "cH3", keys: [{ code: "Digit3", ctrl: 1 }], group: "format", sub: "heading", area: "editor", fmt: true, level: 3, run: (c) => c.fmt("heading", { level: 3 }) }),
    wrapCmd("bold", "B", "cBold", "**", [{ key: "b", ctrl: 1 }], 1, "b"),
    wrapCmd("italic", "I", "cItalic", "_", [{ key: "i", ctrl: 1 }], 1, "i"),
    wrapCmd("strike", "S", "cStrike", "~~", [{ key: "x", ctrl: 1, shift: 1 }], 3, "s"),
    wrapCmd("code", null, "cCode", "`", [{ code: "Backquote", ctrl: 1 }], 2, "code", "code"),
    C({ id: "link", icon: "link", label: "cLink", keys: [{ key: "k", ctrl: 1 }], group: "format", pri: 2, area: "editor", fmt: true, pressed: (st) => st.tok.has("lk"), run: (c) => c.fmt("link") }),
    listCmd("ul", "ul", "cUl", "ul", "Digit8", 2),
    listCmd("ol", "ol", "cOl", "ol", "Digit7", 2),
    listCmd("task", "task", "cTask", "task", "Digit9", 1),
    C({ id: "done", icon: "check", label: "cDone", keys: [{ key: "Enter", ctrl: 1 }], group: "lists", pri: 4, area: "editor", fmt: true, run: (c) => c.fmt("done") }),
    C({ id: "outdent", icon: "outdent", label: "cOutdent", keys: [{ code: "BracketLeft", ctrl: 1 }], group: "lists", pri: 3, area: "editor", fmt: true, run: (c) => c.fmt("outdent") }),
    C({ id: "indent", icon: "indent", label: "cIndent", keys: [{ code: "BracketRight", ctrl: 1 }], group: "lists", pri: 3, area: "editor", fmt: true, run: (c) => c.fmt("indent") }),
    C({ id: "rule", icon: "rule", label: "cRule", group: "lists", pri: 4, area: "editor", fmt: true, run: (c) => c.fmt("rule") }),
    C({ id: "date", icon: "clock", label: "cDate", keys: [{ key: "F5" }, { key: "d", alt: 1, shift: 1 }], group: "lists", pri: 4, area: "editor", fmt: true, run: (c) => c.stamp() }),
    C({ id: "wrap", icon: "wrap", label: "cWrap", keys: [{ key: "z", alt: 1 }], group: "view", pri: 3, pressed: (st) => st.wrap, run: (c) => c.toggle("wrap") }),
    C({ id: "zoomOut", icon: "zoomout", label: "cZoomOut", keys: [{ code: "Minus", ctrl: 1, alt: 1 }], group: "view", pri: 4, enabled: (st) => st.zoom > 0, run: (c) => c.zoom(-1) }),
    C({ id: "zoomIn", icon: "zoomin", label: "cZoomIn", keys: [{ code: "Equal", ctrl: 1, alt: 1 }], group: "view", pri: 4, enabled: (st) => st.zoom < NotesEditor.ZOOM.length - 1, run: (c) => c.zoom(1) }),
    C({ id: "zoomReset", label: "cZoomReset", keys: [{ code: "Digit0", ctrl: 1, alt: 1 }], group: "view", run: (c) => c.zoom(0) }),
    C({ id: "ln", icon: "ln", label: "cLn", group: "view", pri: 4, pressed: (st) => st.ln, run: (c) => c.toggle("ln") }),
    C({ id: "read", icon: "book", label: "preview", keys: [{ key: "e", ctrl: 1 }], group: "view", pri: 3, el: "sc-preview-btn", enabled: (st) => st.note, pressed: (st) => st.read, run: (c) => c.toggleRead() }),
    C({ id: "outline", icon: "outline", label: "cOutline", keys: [{ key: "o", ctrl: 1, shift: 1 }], group: "right", pri: 2, enabled: (st) => st.note, run: (c) => c.outline() }),
    C({ id: "pin", icon: "pin", label: "pin", keys: [{ key: "p", alt: 1 }], group: "right", pri: 2, el: "sc-pin", enabled: (st) => st.note, pressed: (st) => st.pin, run: (c) => c.togglePin() }),
    C({ id: "info", icon: "info", label: "cInfo", keys: [{ key: "i", alt: 1 }], group: "right", pri: 1, enabled: (st) => st.note, pressed: (st) => st.info, run: (c) => c.toggleInfo() }),
    // The ⋯ menu's own.
    C({ id: "copyAll", icon: "copy", label: "cCopyAll", group: "note", menu: true, enabled: (st) => st.note, run: (c) => c.copyAll() }),
    C({ id: "rename", icon: "pencil", label: "cRename", keys: [{ key: "F2" }], group: "note", menu: true, enabled: (st) => st.note, run: (c) => c.rename() }),
    C({ id: "moveDone", icon: "movedone", label: "cMoveDone", group: "note", menu: true, area: "editor", fmt: true, enabled: (st) => st.tasks, run: (c) => c.moveDone() }),
    // The caret's line (or the selection's) to another package (send.js); the note is left as it is.
    C({ id: "toTodo", icon: "task", label: "cToTodo", keys: [{ key: "t", ctrl: 1, shift: 1 }], group: "note", menu: true, area: "editor", enabled: (st) => st.task, run: (c) => c.sendTask() }),
    C({ id: "toCal", icon: "cal", label: "cToCal", keys: [{ key: "l", ctrl: 1, shift: 1 }], group: "note", menu: true, area: "editor", enabled: (st) => st.dated, run: (c) => c.sendDate() }),
    // The note as a card of its own on a page the user picks (host.addCard); its name is the card's title.
    C({ id: "dash", icon: "dash", label: "cDash", group: "note", menu: true, enabled: (st) => st.dash, run: (c) => void c.toDashboard() }),
    // The Assistant may read the note in full (share.js), once Notes is allowed in Settings › Assistant.
    C({ id: "ai", icon: "spark", label: "cAi", group: "note", menu: true, check: true, enabled: (st) => st.note, pressed: (st) => st.ai, run: (c) => void c.toggleAi() }),
    C({ id: "hl", icon: "palette", label: "cHl", group: "note", menu: true, check: true, pressed: (st) => st.hl, run: (c) => c.toggle("hl") }),
    C({ id: "keys", icon: "keyboard", label: "cKeys", keys: [{ key: "F1" }], group: "note", menu: true, run: (c) => c.sheet() }),
    C({ id: "del", icon: "trash", label: "remove", group: "note", menu: true, el: "sc-del", danger: true, enabled: (st) => st.note, run: (c) => c.del() }),
    // Keys only.
    C({ id: "searchNotes", label: "cSearch", keys: [{ key: "f", ctrl: 1, shift: 1 }], group: "nav", run: (c) => c.searchNotes() }),
    C({ id: "prev", label: "cPrev", keys: [{ key: "ArrowUp", alt: 1 }, { key: "PageUp", ctrl: 1 }], group: "nav", run: (c) => c.step(-1) }),
    C({ id: "next", label: "cNext", keys: [{ key: "ArrowDown", alt: 1 }, { key: "PageDown", ctrl: 1 }], group: "nav", run: (c) => c.step(1) }),
    C({ id: "findNext", label: "cFindNext", keys: [{ key: "F3" }], group: "nav", run: (c) => c.findStep(1) }),
    C({ id: "findPrev", label: "cFindPrev", keys: [{ key: "F3", shift: 1 }], group: "nav", run: (c) => c.findStep(-1) }),
    C({ id: "tools", label: "cTools", keys: [{ key: "F10", alt: 1 }], group: "nav", run: (c) => c.toolbar() }),
    C({ id: "dup", label: "cDup", keys: [{ key: "d", ctrl: 1 }], group: "nav", area: "editor", fmt: true, run: (c) => c.fmt("duplicate") }),
    C({ id: "up", label: "cUp", keys: [{ key: "ArrowUp", ctrl: 1, shift: 1 }], group: "nav", area: "editor", fmt: true, run: (c) => c.fmt("move", { dir: -1 }) }),
    C({ id: "down", label: "cDown", keys: [{ key: "ArrowDown", ctrl: 1, shift: 1 }], group: "nav", area: "editor", fmt: true, run: (c) => c.fmt("move", { dir: 1 }) }),
  ];
  const BY = new Map(COMMANDS.map((c) => [c.id, c]));
  const GROUPS = { file: "gFile", edit: "gEdit", find: "gFind", format: "gFormat", lists: "gLists", view: "gView", right: "gNote", note: "gNote", nav: "gNav" };
  const CODE_KEY = { Backslash: "\\", Backquote: "`", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=" };
  const keyName = (k) => {
    if (k.code) return CODE_KEY[k.code] ?? k.code.replace(/^Digit/, "");
    return { ArrowUp: "↑", ArrowDown: "↓", PageUp: "PgUp", PageDown: "PgDn" }[k.key] ?? (k.key.length === 1 ? k.key.toUpperCase() : k.key);
  };
  const keyText = (k) => [k.ctrl && "Ctrl", k.alt && "Alt", k.shift && "Shift", keyName(k)].filter(Boolean).join("+");

  let ctx = null;
  let tbar = null;
  let menu = null;
  let hmenu = null;
  let canPaste = false;
  let opener = null;
  const btns = new Map(); // id → [the bar's button, the menu's item]

  const icon = (name) => {
    const svg = document.createElementNS ? document.createElementNS(NS, "svg") : document.createElement("svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS ? document.createElementNS(NS, "use") : document.createElement("use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };
  const el = host.el;
  // The kit's menu line (.g-menu hr), a separator to a screen reader.
  const sep = () => el("hr", "msep");
  const tip = (cmd, label = T(cmd.label)) => {
    const k = cmd.keys.find((x) => !x.hide);
    return k ? `${label} (${keyText(k)})` : label;
  };

  function button(cmd) {
    // The kit's small icon button (28 px), with the editor's own .tb on top.
    const b = el("button", `tb g-icon-btn sm${cmd.glyph ? " txt" : ""}${cmd.dd ? " dd" : ""}`);
    b.type = "button";
    b.tabIndex = -1;
    b.dataset.cmd = cmd.id;
    b.dataset.pri = String(cmd.pri);
    if (cmd.el) b.id = cmd.el;
    if (cmd.keep) b.dataset.keep = "";
    if (cmd.glyph) b.append(el("span", `g g-${cmd.id}`, cmd.glyph));
    else b.append(icon(cmd.icon));
    if (cmd.dd) {
      b.append(icon("chev"));
      b.setAttribute("aria-haspopup", "menu");
      b.setAttribute("aria-expanded", "false");
    }
    if (cmd.dot) b.append(el("i", "tdot"));
    b.title = tip(cmd);
    b.setAttribute("aria-label", b.title);
    return b;
  }

  function item(cmd, role = "menuitem") {
    const b = el("button", `mi g-mi${cmd.danger ? " danger" : ""}`);
    b.type = "button";
    b.tabIndex = -1;
    b.dataset.cmd = cmd.id;
    // A toggle (wrap, line numbers, the read view, pin…) says in the menu whether it is on.
    b.setAttribute("role", role === "menuitem" && (cmd.check || cmd.pressed) ? "menuitemcheckbox" : role);
    if (cmd.pri) b.dataset.pri = String(cmd.pri);
    if (cmd.el && !cmd.pri) b.id = cmd.el;
    b.append(cmd.icon ? icon(cmd.icon) : el("span", "mg", cmd.glyph || ""), el("span", "ml", T(cmd.label)));
    const k = cmd.keys.find((x) => !x.hide);
    if (k) b.append(el("span", "mkey", keyText(k)));
    return b;
  }

  /** The toolbar into `bar`, the ⋯ menu into `more`, the heading menu into `heads`; `c` runs them (the screen). */
  function build({ bar, more, heads, ctx: c }) {
    ctx = c;
    tbar = bar;
    menu = more;
    hmenu = heads;
    canPaste = !!(globalThis.document?.featurePolicy?.allowsFeature?.("clipboard-read") && globalThis.navigator?.clipboard?.readText);
    more.hidden = true;
    heads.hidden = true;
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", T("toolbar"));
    const kids = [];
    let group = null;
    for (const cmd of COMMANDS) {
      if (!cmd.pri) continue;
      if (cmd.group !== group) {
        if (cmd.group === "right") kids.push(el("span", "tspring"));
        else if (group) {
          const pris = COMMANDS.filter((x) => x.group === cmd.group && x.pri).map((x) => x.pri);
          const s = el("span", "tsep");
          s.dataset.pri = String(Math.min(...pris));
          kids.push(s);
        }
        group = cmd.group;
      }
      const b = button(cmd);
      btns.set(cmd.id, [b, null]);
      kids.push(b);
    }
    const dots = button({ id: "more", icon: "more", label: "cMore", keys: [], pri: 1 });
    dots.id = "sc-more";
    dots.setAttribute("aria-haspopup", "menu");
    dots.setAttribute("aria-expanded", "false");
    kids.push(dots);
    bar.replaceChildren(...kids);
    (kids.find((k) => k.dataset?.cmd) || dots).tabIndex = 0;

    // ⋯: what the bar hides at this width (by group), then the menu's own.
    more.setAttribute("role", "menu");
    more.setAttribute("aria-label", T("cMore"));
    const items = [];
    let head = null;
    group = null;
    for (const cmd of COMMANDS) {
      if (!cmd.pri || cmd.pri < 2 || cmd.dd) continue;
      if (cmd.group !== group) {
        group = cmd.group;
        const pris = COMMANDS.filter((x) => x.group === group && x.pri >= 2 && !x.dd).map((x) => x.pri);
        const name = T(GROUPS[group]);
        // Two groups in a row under one name: one heading, shown while either has an item here.
        if (head && head.textContent === name) head.dataset.pri = String(Math.max(Number(head.dataset.pri), ...pris));
        else {
          head = el("div", "mh", name);
          head.dataset.pri = String(Math.max(...pris));
          head.setAttribute("role", "presentation");
          items.push(head);
        }
      }
      const it = item(cmd);
      btns.get(cmd.id)[1] = it;
      items.push(it);
    }
    items.push(sep());
    if (canPaste) {
      const it = item(BY.get("paste"));
      btns.set("paste", [null, it]);
      items.push(it);
    } else {
      const hint = item({ id: "pasteHint", icon: "paste", label: "cPasteHint", keys: [] });
      hint.disabled = true;
      hint.setAttribute("aria-disabled", "true");
      items.push(hint);
    }
    for (const cmd of COMMANDS.filter((x) => x.menu)) {
      if (cmd.id === "del") items.push(sep());
      const it = item(cmd);
      btns.set(cmd.id, [null, it]);
      items.push(it);
    }
    more.replaceChildren(...items);

    heads.setAttribute("role", "menu");
    heads.setAttribute("aria-label", T("cHeading"));
    heads.replaceChildren(...COMMANDS.filter((x) => x.sub === "heading").map((cmd) => {
      const it = item({ ...cmd, glyph: cmd.level ? `H${cmd.level}` : "¶" }, "menuitemradio");
      it.classList.add(`mh${cmd.level}`);
      btns.set(cmd.id, [null, it]);
      return it;
    }));

    bar.addEventListener("keydown", onBarKey);
    for (const m of [more, heads]) m.addEventListener("keydown", onMenuKey);
    document.addEventListener("pointerdown", (e) => {
      for (const m of [menu, hmenu]) if (!m.hidden && !m.contains(e.target) && !opener?.contains?.(e.target)) closeMenu(m, false);
    });
    refresh();
  }

  const disabled = (cmd, st) => (cmd.fmt && !st.editable) || (cmd.enabled && !cmd.enabled(st));

  /** The pressed and enabled states, from the screen's state now. */
  function refresh() {
    if (!ctx) return;
    const st = ctx.state();
    for (const [id, [b, m]] of btns) {
      const cmd = BY.get(id);
      const off = disabled(cmd, st);
      const on = cmd.pressed ? !!cmd.pressed(st) : null;
      let label = T(cmd.label);
      if (id === "pin" && st.pin) label = T("unpin");
      if (id === "read" && st.read) label = T("edit");
      for (const n of [b, m]) {
        if (!n) continue;
        n.setAttribute("aria-disabled", String(!!off));
        n.disabled = id === "del" ? !!off : false;
        if (on != null && n === b) n.setAttribute("aria-pressed", String(on));
        if (on != null && n === m) n.setAttribute("aria-checked", String(on));
        if (cmd.sub === "heading") n.setAttribute("aria-checked", String(st.level === cmd.level));
      }
      if (b) {
        const t = tip(cmd, label);
        if (b.title !== t) {
          b.title = t;
          b.setAttribute("aria-label", t);
        }
        if (id === "heading") b.querySelector?.(".g")?.replaceChildren(st.level ? `H${st.level}` : "H");
        if (id === "save") b.dataset.state = st.failed ? "err" : st.dirty ? "dirty" : "";
      }
      if (m) m.querySelector?.(".ml")?.replaceChildren(label);
    }
  }

  /** The command a key press asks for: none while an input method composes, nor with AltGr. */
  function match(e, inEditor = false) {
    if (e.isComposing || e.keyCode === 229 || e.getModifierState?.("AltGraph")) return null;
    const ctrl = !!(e.ctrlKey || e.metaKey);
    for (const cmd of COMMANDS) {
      if (cmd.area === "editor" && !inEditor) continue;
      for (const k of cmd.keys) {
        if (k.native || !!k.ctrl !== ctrl || !!k.shift !== !!e.shiftKey || !!k.alt !== !!e.altKey) continue;
        if (k.code ? e.code === k.code || (!e.code && e.key === (CODE_KEY[k.code] ?? k.code.replace(/^Digit/, ""))) : String(e.key).toLowerCase() === k.key.toLowerCase()) return cmd;
      }
    }
    return null;
  }

  /** Runs `cmd` (an entry or its id) unless it is disabled now. */
  function run(cmd) {
    cmd = typeof cmd === "string" ? BY.get(cmd) : cmd;
    if (!cmd || !ctx) return false;
    if (disabled(cmd, ctx.state())) return false;
    if (cmd.area === "editor") ctx.prepare();
    cmd.run(ctx);
    refresh();
    return true;
  }

  /** A click on a button of the bar or an item of a menu (the screen's delegated click). */
  function click(t) {
    if (t.classList.contains("mi")) return onMenuItem(t);
    roam(t);
    if (t.id === "sc-more") return toggleMenu(menu, t);
    run(t.dataset.cmd);
  }

  const shown = (n) => n.offsetParent !== null && !n.hidden;
  const barButtons = () => [...tbar.querySelectorAll(".tb")].filter(shown);
  function roam(b) {
    for (const x of tbar.querySelectorAll(".tb")) x.tabIndex = x === b ? 0 : -1;
  }

  function onBarKey(e) {
    const list = barButtons();
    const i = list.indexOf(document.activeElement);
    const go = (n) => {
      e.preventDefault();
      const b = list[(n + list.length) % list.length];
      roam(b);
      b?.focus();
    };
    if (e.key === "ArrowRight") return go(i + 1);
    if (e.key === "ArrowLeft") return go(i - 1);
    if (e.key === "Home") return go(0);
    if (e.key === "End") return go(list.length - 1);
    if ((e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") && document.activeElement?.getAttribute?.("aria-haspopup")) {
      e.preventDefault();
      e.stopPropagation();
      const b = document.activeElement;
      return b.id === "sc-more" ? openMenu(menu, b) : run(b.dataset.cmd);
    }
  }

  /** Focuses the toolbar (Alt+F10): its roving button. */
  function focusBar() {
    const list = barButtons();
    (list.find((b) => b.tabIndex === 0) || list[0])?.focus();
  }

  const menuItems = (m) => [...m.querySelectorAll(".mi")].filter((n) => shown(n) && !n.disabled);

  function openMenu(m, anchor) {
    for (const x of [menu, hmenu]) if (x !== m && !x.hidden) closeMenu(x, false);
    refresh();
    opener = anchor;
    m.hidden = false;
    anchor?.setAttribute("aria-expanded", "true");
    place(m, anchor);
    menuItems(m)[0]?.focus();
  }
  function closeMenu(m, refocus = true) {
    if (m.hidden) return false;
    m.hidden = true;
    opener?.setAttribute("aria-expanded", "false");
    const back = opener;
    opener = null;
    if (refocus) back?.focus();
    return true;
  }
  const toggleMenu = (m, anchor) => (m.hidden ? openMenu(m, anchor) : closeMenu(m));
  /** Closes an open menu; whether one was. */
  const closeMenus = () => closeMenu(menu) || closeMenu(hmenu);

  /** Under its button, inside the screen's frame; above it when there is no room below. */
  function place(m, anchor) {
    const sc = m.parentElement?.getBoundingClientRect?.();
    const a = anchor?.getBoundingClientRect?.();
    if (!sc || !a || !sc.width) return;
    // Below its button, scrolling when it is taller than the room there; above it only when
    // there is more room above (a button near the bottom).
    const below = sc.bottom - a.bottom - 6;
    const above = a.top - sc.top - 6;
    m.style.maxHeight = "none";
    const full = m.getBoundingClientRect();
    const down = full.height <= below || below >= above;
    const h = Math.min(full.height, down ? below : above);
    m.style.maxHeight = `${Math.max(80, h)}px`;
    m.style.left = `${Math.max(4, Math.min(a.left - sc.left, sc.width - full.width - 4))}px`;
    m.style.top = `${down ? a.bottom - sc.top + 2 : a.top - sc.top - h - 2}px`;
  }

  function onMenuItem(it) {
    if (it.disabled) return;
    const m = menu.contains(it) ? menu : hmenu;
    const cmd = BY.get(it.dataset.cmd);
    closeMenu(m, !cmd || cmd.area !== "editor");
    run(cmd);
  }

  function onMenuKey(e) {
    const m = e.currentTarget;
    const list = menuItems(m);
    const i = list.indexOf(document.activeElement);
    const go = (n) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    e.stopPropagation();
    if (e.key === "ArrowDown") return go(i + 1);
    if (e.key === "ArrowUp") return go(i - 1);
    if (e.key === "Home") return go(0);
    if (e.key === "End") return go(list.length - 1);
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      return closeMenu(m);
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      return document.activeElement?.click?.();
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase();
      const from = list.slice(i + 1).concat(list.slice(0, i + 1));
      const hit = from.find((n) => n.querySelector(".ml")?.textContent.trim().toLowerCase().startsWith(k));
      if (hit) {
        e.preventDefault();
        hit.focus();
      }
    }
  }

  /** The heading menu, under its button. */
  function headingMenu() {
    const b = btns.get("heading")?.[0];
    toggleMenu(hmenu, b);
  }

  /** The keyboard shortcuts sheet (F1) in `box`: every key of the table, by group, and the field's own. */
  function sheet(box) {
    const groups = new Map();
    for (const cmd of COMMANDS) {
      const keys = cmd.keys.filter((k) => !k.hide);
      if (!keys.length) continue;
      const g = GROUPS[cmd.group];
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push([T(cmd.label), keys.map(keyText)]);
    }
    groups.get("gLists")?.push([T("cEnter"), ["Enter"]], [T("cTab"), ["Tab", "Shift+Tab"]]);
    groups.get("gNav")?.push([T("cCtrlClick"), [T("keyCtrlClick")]], [T("cClose"), ["Esc"]]);
    const head = el("div", "sh-head");
    const close = el("button", "tb g-icon-btn sm");
    close.type = "button";
    close.dataset.sheet = "close";
    close.append(icon("x"));
    close.title = `${T("cClose")} (Esc)`;
    close.setAttribute("aria-label", close.title);
    head.append(el("h2", "", T("cKeys")), close);
    const body = el("div", "sh-body");
    for (const [g, rows] of groups) {
      const sec = el("section");
      sec.append(el("h3", "", T(g)));
      for (const [label, keys] of rows) {
        const row = el("div", "sh-row");
        // Each key the kit's kbd, the others after a slash.
        const ks = el("span", "sh-keys");
        keys.forEach((k, i) => (i ? ks.append("/", el("kbd", "", k)) : ks.append(el("kbd", "", k))));
        row.append(el("span", "", label), ks);
        sec.append(row);
      }
      body.append(sec);
    }
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", T("cKeys"));
    box.replaceChildren(head, body);
    return close;
  }

  return Object.freeze({ COMMANDS, build, refresh, match, run, click, keyText, focusBar, closeMenus, headingMenu, sheet, get canPaste() { return canPaste; } });
})();
