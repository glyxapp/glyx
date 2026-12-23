// The Git app's own pieces of interface, shared by its tabs (screen.js): icons, a menu under a
// button, a question in the page (a discard is asked many times a minute, more than host.confirm
// allows), the line that says what just happened, a row of a file list, and the diff itself,
// inline or side by side. Global `GitUi`.
const GitUi = (() => {
  "use strict";
  const el = host.el;
  const T = GitT;
  const SVG = "http://www.w3.org/2000/svg";

  // 16 px line icons, drawn on a 24 grid.
  const ICONS = {
    branch: "M6 4v12M6 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 4a2.5 2.5 0 1 0 0-.01M18 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 11c0 4-6 3-12 6",
    repo: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    down: "M12 4v15M6 13l6 6 6-6",
    up: "M12 20V5M6 11l6-6 6 6",
    fetch: "M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4",
    plus: "M12 5v14M5 12h14",
    minus: "M5 12h14",
    undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
    dots: "M5 12h.01M12 12h.01M19 12h.01",
    chevron: "M6 9l6 6 6-6",
    check: "M5 12.5l4.5 4.5L19 7.5",
    copy: "M9 9h10v11H9zM5 15V4h10",
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
    prev: "M6 15l6-6 6 6",
    next: "M6 9l6 6 6-6",
    folder: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    stash: "M4 7h16v4H4zM6 11v8h12v-8M10 15h4",
    close: "M6 6l12 12M18 6 6 18",
    tag: "M3 12V4h8l10 10-8 8zM7.5 8h.01",
    cloud: "M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5 3.75 3.75 0 0 1 17.5 18z",
    warn: "M12 4 2.5 20h19zM12 10v5M12 17.5h.01",
    home: "M4 11 12 4l8 7M6 9.5V20h4.5v-5.5h3V20H18V9.5",
    edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
    commit: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM3 12h5M16 12h5",
    compare: "M7 4v16M17 4v16M7 8h10M7 16h10",
    grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
    disk: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
    file: "M7 3h7l5 5v13H7zM14 3v5h5",
    right: "M9 6l6 6-6 6",
    left: "M15 6l-6 6 6 6",
    merge: "M7 4v16M7 8c0 5 10 3 10 9v3M7 4a2 2 0 1 0 0-.01",
    rebase: "M6 4v16M18 4v6c0 3-3 4-6 4H6M15 7l3-3 3 3",
    swap: "M4 8h14l-4-4M20 16H6l4 4",
    trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
    pen: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
    reset: "M4 12a8 8 0 1 0 2.3-5.7L4 8.6M4 4v4.6h4.6",
    cherry: "M8 16a3 3 0 1 0 0 .01M16 18a3 3 0 1 0 0 .01M8 13c1-5 4-8 9-9M16 15c-1-4-1-8 1-11",
    blame: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c1-4 4-6 7-6s6 2 7 6",
    hunk: "M5 5h14v14H5zM9 12h6",
    below: "M4 5h16v14H4zM4 12h16",
    beside: "M4 5h16v14H4zM11 5v14",
    full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c1-4 4-6 7-6s6 2 7 6",
    clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
    hash: "M10 4 8 20M16 4l-2 16M5 9h15M4 15h15",
    rows: "M4 6h16M4 10h10M4 15h16M4 19h10",
    link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  };

  function ico(name) {
    const s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    // Which icon it is, for the colours of kinds (screen.css: a folder, a branch, a remote's).
    s.setAttribute("data-i", name);
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", ICONS[name] || "");
    // Three points as thin as a line are hardly seen.
    if (name === "dots") p.setAttribute("stroke-width", "3.4");
    s.append(p);
    return s;
  }

  /** A colour of its own for a name (a person's, a repository's), as a hue: the same wherever it is named. */
  const hueOf = (name) => {
    // FNV-1a, onto twelve hues well apart: a sum taken % 360 gave the people of one team three greens.
    let h = 2166136261;
    for (const c of String(name ?? "")) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return String((((h ^ (h >>> 15)) >>> 0) % 12) * 30);
  };

  /**
   * Who wrote a commit, as a disc: their initials on their colour. The initials are drawn by the
   * stylesheet (`data-n`), so the name beside it is all that is read, copied or searched.
   */
  function avatar(name) {
    const words = String(name ?? "").trim().split(/[\s._-]+/).filter(Boolean);
    const first = (w) => [...w][0];
    const caps = words[0]?.match(/\p{Lu}/gu) || [];
    const two = words.length > 1 ? first(words[0]) + first(words.at(-1)) : caps.length > 1 ? caps[0] + caps[1] : [...(words[0] || "?")].slice(0, 2).join("");
    const a = el("span", "av");
    a.setAttribute("aria-hidden", "true");
    a.dataset.n = two.toUpperCase();
    a.style.setProperty("--hue", hueOf(name));
    return a;
  }

  /** `node` with `kids` in place of what it held; null, false and "" are left out (replaceChildren would write "null"). */
  const put = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k != null && k !== false && k !== ""));

  /** A button of text, with an icon before it when named. */
  function btn(text, run, cls, icon) {
    const b = el("button", `btn ${cls || ""}`.trim(), icon ? ico(icon) : null, text);
    b.type = "button";
    if (run) b.addEventListener("click", (e) => (e.stopPropagation(), run(e, b)));
    return b;
  }

  /** A button of an icon alone, named for a screen reader and on hover. */
  function iconBtn(icon, label, run, cls) {
    const b = el("button", `g-icon-btn sm ${cls || ""}`.trim(), ico(icon));
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    if (run) b.addEventListener("click", (e) => (e.stopPropagation(), run(e, b)));
    return b;
  }

  // ---- A menu under a button ----
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.node.remove();
    openMenu.anchor?.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", openMenu.away, true);
    document.removeEventListener("keydown", openMenu.keys, true);
    const a = openMenu.anchor;
    openMenu = null;
    return a;
  }

  /**
   * Opens a menu under `anchor`. An item: `{ label, run, icon?, danger?, disabled?, checked?, hint? }`,
   * "-" for a line, or a node (a filter field, a heading) placed as it is. Returns the menu's node.
   */
  function menu(anchor, items, { wide = false, right = false } = {}) {
    if (openMenu?.anchor === anchor) return closeMenu(), null;
    closeMenu();
    const node = el("div", `g-menu gm${wide ? " wide" : ""}`);
    node.setAttribute("role", "menu");
    // Every row keeps the room of an icon once one has one: the labels stay in one column.
    const iconed = items.some((it) => it && it !== "-" && !it.nodeType && (it.icon || it.checked != null));
    for (const it of items) {
      if (!it) continue;
      // A line only between rows: none first, none twice, none last (taken off below).
      if (it === "-") {
        if (node.lastChild && node.lastChild.tagName !== "HR") node.append(el("hr"));
      } else if (it.nodeType) node.append(it);
      else {
        const b = el("button", `g-mi${it.danger ? " danger" : ""}`, it.checked ? ico("check") : it.icon ? ico(it.icon) : iconed ? el("span", "gm-gap") : null, el("span", "gm-l", it.label), it.hint ? el("span", "gm-h", it.hint) : null);
        b.type = "button";
        b.setAttribute("role", "menuitem");
        b.disabled = !!it.disabled;
        b.addEventListener("click", () => (closeMenu(), it.run()));
        node.append(b);
      }
    }
    if (node.lastChild?.tagName === "HR") node.lastChild.remove();
    document.body.append(node);
    const r = anchor.getBoundingClientRect();
    const w = node.offsetWidth || 220;
    const h = node.offsetHeight || 0;
    const vw = document.documentElement.clientWidth || 1200;
    const vh = document.documentElement.clientHeight || 800;
    const left = Math.max(6, Math.min(right ? r.right - w : r.left, vw - w - 6));
    // Under the button; above it when there is no room below.
    const top = r.bottom + 4 + h > vh - 6 && r.top - 4 - h > 6 ? r.top - 4 - h : r.bottom + 4;
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
    node.style.maxHeight = `${Math.max(160, vh - top - 8)}px`;
    // It grows out of its button (screen.css g-pop).
    node.style.transformOrigin = `${Math.max(0, Math.min(w, r.left + r.width / 2 - left))}px ${top < r.top ? "100%" : "0"}`;
    anchor.setAttribute("aria-expanded", "true");
    const away = (e) => !node.contains(e.target) && e.target !== anchor && !anchor.contains(e.target) && closeMenu();
    const keys = (e) => {
      if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), closeMenu()?.focus());
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const all = [...node.querySelectorAll(".g-mi:not(:disabled)")];
      if (!all.length) return;
      e.preventDefault();
      const i = all.indexOf(document.activeElement);
      all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", keys, true);
    openMenu = { node, anchor, away, keys };
    (node.querySelector("input") || node.querySelector(".g-mi:not(:disabled)"))?.focus();
    return node;
  }

  // ---- A question in the page ----
  /**
   * Asks `text` in a dialog of the page. `{ ok, danger, input: { label, value, placeholder },
   * check: { label, value }, also: { label, danger } }`. Resolves null when cancelled; else
   * `{ value, checked, also }`: what was typed, the checkbox, and whether the second button
   * (`also`) was the one clicked.
   */
  function ask(text, o = {}) {
    return new Promise((resolve) => {
      const form = el("form", "ga-form");
      const d = el("dialog", "ga", form);
      let input = null;
      let check = null;
      form.append(el("p", "ga-text", text));
      if (o.input) {
        input = el("input");
        input.type = "text";
        input.value = o.input.value || "";
        input.placeholder = o.input.placeholder || "";
        input.spellcheck = false;
        input.autocomplete = "off";
        form.append(el("label", "g-field", el("span", "", o.input.label || ""), input));
      }
      if (o.check) {
        check = el("input");
        check.type = "checkbox";
        check.checked = !!o.check.value;
        form.append(el("label", "ga-check", check, el("span", "", o.check.label)));
      }
      const done = (r) => {
        d.close?.();
        d.remove();
        resolve(r);
      };
      const answer = (also) => ({ value: input ? input.value.trim() : "", checked: check ? check.checked : false, also });
      const ok = btn(o.ok || "OK", null, o.danger ? "danger" : "primary");
      ok.type = "submit";
      const row = el("div", "ga-row", btn(T("cancel"), () => done(null)), o.also ? btn(o.also.label, () => done(answer(true)), o.also.danger ? "danger" : "") : null, ok);
      form.append(row);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (input && o.input.required !== false && !input.value.trim()) return input.focus();
        done(answer(false));
      });
      d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
      document.body.append(d);
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
      (input || ok).focus();
      input?.select?.();
    });
  }

  // ---- What just happened ----
  let noteBox = null;
  let noteTimer = 0;
  /** Says `text` at the foot of the screen: a moment for something done, until dismissed for a failure. */
  function note(text, kind = "ok") {
    if (!noteBox) return;
    clearTimeout(noteTimer);
    if (!text) return GitMove.leave(noteBox.firstElementChild, { y: 6 });
    const close = iconBtn("close", T("cancel"), () => note(""));
    noteBox.replaceChildren(el("div", `gn ${kind}`, kind === "err" ? ico("warn") : ico("check"), el("pre", "gn-t", text), close));
    host.ui?.announce?.(text, { assertive: kind === "err" });
    if (kind !== "err") noteTimer = setTimeout(() => note(""), 3500);
  }
  /** A failure of a call, in git's own words. */
  function fail(e) {
    if (e?.code === "CANCELLED") return;
    note(e?.message || String(e), "err");
  }
  const mountNotes = (box) => (noteBox = box);

  const rel = (secs) => (secs ? host.format.relative(secs * 1000) : "");
  const when = (secs) => (secs ? host.format.date(secs * 1000, { time: true }) : "");

  /** The letter of a file's state, tinted by what it says. */
  function tag(letter) {
    const s = el("span", `ft ft-${letter === "?" ? "N" : letter}`, letter === "?" ? "U" : letter);
    s.title = T(`s${letter}`) || letter;
    return s;
  }

  /**
   * A row of a file list: the file's name, the folder it is in (dim), buttons that show on hover
   * or focus, and its state's letter. `o`: `{ letter, selected, actions: [node], counts: [added,
   * deleted], onPick, key }`.
   */
  function fileRow(f, o) {
    const [name, dir] = GitDiff.split(f.path);
    const row = el("div", "fr", el("span", "fr-n", name), el("span", "fr-d", dir));
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", o.selected ? "true" : "false");
    row.tabIndex = o.selected ? 0 : -1;
    row.dataset.key = o.key;
    row.title = f.orig ? `${f.path}\n${T("renamedFrom", { name: f.orig })}` : f.path;
    if (o.actions?.length) row.append(el("span", "fr-a", ...o.actions));
    if (o.counts && o.counts[0] != null) row.append(el("span", "fr-c", el("b", "g-up", `+${o.counts[0]}`), " ", el("b", "g-down", `−${o.counts[1]}`)));
    row.append(tag(o.letter));
    row.addEventListener("click", () => o.onPick(f));
    return row;
  }

  /** Arrow keys move through the rows of a list (`.fr`, `.cr`…), picking as they go. */
  function listKeys(list, selector) {
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (e.target.closest("input,textarea,select")) return;
      const rows = [...list.querySelectorAll(selector)];
      const i = rows.findIndex((r) => r.getAttribute("aria-selected") === "true");
      const next = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (!next) return;
      e.preventDefault();
      next.click();
      // The list is drawn again by the pick: the row of the same key takes the focus.
      const key = next.dataset.key;
      requestAnimationFrame(() => {
        const now = [...list.querySelectorAll(selector)].find((r) => r.dataset.key === key);
        now?.focus();
        now?.scrollIntoView?.({ block: "nearest" });
      });
    });
  }

  // ---- The diff ----
  /** Lines drawn at once; the rest on a click. */
  const LINES = 3000;

  function marked(parts, cls) {
    const c = el("span", "dc");
    if (!parts) return c;
    c.append(parts[0], el("span", cls, parts[1]), parts[2]);
    return c;
  }
  const clean = (text) => (text.endsWith("\r") ? text.slice(0, -1) : text);

  function lineInline(l, other) {
    const kind = l.t === "+" ? "add" : l.t === "-" ? "del" : l.t === "\\" ? "meta" : "ctx";
    if (l.t === "\\") return el("div", "dl meta", el("span", "dn"), el("span", "dn"), el("span", "ds"), el("span", "dc", T("noNewline")));
    const text = clean(l.text);
    let code = null;
    if (other) {
      const parts = l.t === "-" ? GitDiff.inline(text, clean(other.text)) : GitDiff.inline(clean(other.text), text);
      if (parts) code = marked(l.t === "-" ? parts[0] : parts[1], "dx");
    }
    return el("div", `dl ${kind}`, el("span", "dn", l.o ?? ""), el("span", "dn", l.n ?? ""), el("span", "ds", l.t === " " ? "" : l.t), code || el("span", "dc", text));
  }

  function cellSplit(l, side, parts) {
    if (!l) return [el("span", "dn none"), el("span", "dc none")];
    const kind = l.t === " " ? "ctx" : side === "l" ? "del" : "add";
    const code = parts ? marked(parts, "dx") : el("span", "dc", clean(l.text));
    code.classList.add(kind);
    return [el("span", `dn ${kind}`, (side === "l" ? l.o : l.n) ?? ""), code];
  }

  function lineSplit(r) {
    const parts = r.changed ? GitDiff.inline(clean(r.left.text), clean(r.right.text)) : null;
    return el("div", "dl2", ...cellSplit(r.left, "l", parts?.[0]), ...cellSplit(r.right, "r", parts?.[1]));
  }

  /**
   * Draws the parsed `files` (GitDiff.parse) into `box`. `o`: `{ split, cut, hunkActions(file,
   * hunk) -> [{ label, run, danger }], empty }`. A file with no hunk says why (binary, a rename
   * with nothing changed, nothing at all).
   */
  function diff(box, files, o = {}) {
    const out = [];
    if (o.cut) out.push(el("div", "dm warn", T("tooLarge")));
    const shown = files.filter((f) => f.hunks.length || f.binary || f.head.length);
    if (!shown.length) out.push(el("div", "dm", o.empty || T("noDiff")));
    let budget = LINES;
    const later = [];
    let widest = 0;
    for (const f of shown) for (const h of f.hunks) widest = Math.max(widest, h.oldStart + h.oldLines, h.newStart + h.newLines);
    for (const f of shown) {
      if (f.binary) out.push(el("div", "dm", T("binary")));
      else if (!f.hunks.length) out.push(el("div", "dm", T("noDiff")));
      for (const h of f.hunks) {
        // A hunk of a file renamed, copied or with its mode changed carries those lines with it:
        // unstaged on its own it would undo the rename for all the file's hunks. The file whole.
        const whole = f.head.some((l) => /^(rename|copy) (from|to) |^(old|new) mode /.test(l));
        const acts = whole ? [] : (o.hunkActions?.(f, h) || []).map((a) => btn(a.label, a.run, `xs${a.danger ? " danger" : ""}`));
        // The head stays in view when a long line is scrolled sideways (.dh-in is as wide as the pane).
        const head = el("div", "dh", el("div", "dh-in", el("span", "dh-at", h.head.replace(/^(@@[^@]*@@).*$/, "$1")), el("span", "dh-s", h.section), acts.length ? el("span", "dh-a", ...acts) : null));
        const body = el("div", o.split ? "dls split" : "dls");
        const pairs = o.split ? null : GitDiff.pairs(h);
        const lines = o.split ? GitDiff.rows(h).map((r) => () => lineSplit(r)) : h.lines.map((l) => () => lineInline(l, pairs.get(l)));
        const now = lines.splice(0, Math.max(0, budget));
        budget -= now.length;
        body.append(...now.map((make) => make()));
        if (lines.length) later.push([body, lines]);
        out.push(el("section", "dk", head, body));
      }
    }
    const rest = later.reduce((n, [, l]) => n + l.length, 0);
    if (rest) {
      const more = btn(T("showRest", { n: host.format.number(rest) }), () => {
        for (const [body, lines] of later) body.append(...lines.map((make) => make()));
        more.remove();
      }, "dmore");
      out.push(more);
    }
    box.style.setProperty("--nw", `${String(widest || 1).length + 1}ch`);
    box.classList.toggle("is-split", !!o.split);
    box.replaceChildren(...out);
  }

  return { put, ico, hueOf, avatar, btn, iconBtn, menu, closeMenu, ask, note, fail, mountNotes, rel, when, tag, fileRow, listKeys, diff };
})();
