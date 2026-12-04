// The word map: every word of the level as one small square, coloured by how well it is known
// (new, then the three boxes of learning in the accent, then the known boxes in green), in the
// level's order, so a level reads as a picture of the way through it. Drawn on a canvas (a
// level holds up to a few thousand words: one node, painted in a few milliseconds), from the
// theme's tokens read off the page, so dark, light and every skin colour it.
//
// Three places show it: the Words tab's Map view (big squares; hover or the arrow keys say the
// word, a click or Enter opens it, the search and the filter dim what they leave out), a card at
// the side of Home (small squares, a click opens the Map), and the study screen's side column.
// It reads the review states and writes nothing.
//
// Also here, as the screens share them: the memory meter of a word (six bars), and the keys of
// a screen folded into a <details> that opens on a click (the list of keys was a card of its own
// on every page, always open).
window.VocabMap = (() => {
  const STR = {
    map: { en: "Word map", vi: "Bản đồ từ" },
    list: { en: "List", vi: "Danh sách" },
    openMap: { en: "Open the map", vi: "Xem bản đồ" },
    neu: { en: "New", vi: "Mới" },
    learning: { en: "Learning", vi: "Đang học" },
    known: { en: "Known", vi: "Đã thuộc" },
    strong: { en: "Long-term", vi: "Nhớ lâu" },
    pct: { en: "{n}% known", vi: "Đã thuộc {n}%" },
    ofLevel: { en: "{k} of {t} words of {level}", vi: "{k}/{t} từ của {level}" },
    mapLabel: { en: "Word map of {level}: {k} known, {l} learning, {n} new. Arrow keys move, Enter opens the word", vi: "Bản đồ từ {level}: {k} đã thuộc, {l} đang học, {n} mới. Phím mũi tên để di chuyển, Enter để mở từ" },
    mapHint: { en: "Each square is a word, in the level's order. Hover to see it, click to open it", vi: "Mỗi ô là một từ, theo thứ tự của cấp. Rê chuột để xem, bấm để mở" },
    box: { en: "Memory {b}/6", vi: "Độ nhớ {b}/6" },
    keys: { en: "Shortcuts", vi: "Phím tắt" },
    empty: { en: "The map lights up as you learn", vi: "Bản đồ sẽ sáng lên khi bạn học" },
    tipLine: { en: "{w}, {m}, {s}", vi: "{w}, {m}, {s}" },
    matches: { en: "{n} match", vi: "{n} từ khớp" },
  };
  const T = host.strings(STR);
  const Q = () => window.VocabStudy;

  /** A word's place on the map: 0 new, 1-3 learning (its box), 4-6 known (its box). */
  function stage(id, srs = srsNow()) {
    const v = srs[id];
    const b = Q()?.valid(v) ? Q().boxOf(v) : 0;
    if (known.has(id)) return Math.min(6, Math.max(4, b));
    if (b >= 4) return Math.min(6, b);
    if (b > 0 || learning.has(id)) return Math.max(1, Math.min(3, b));
    return 0;
  }
  const groupOf = (s) => (s === 0 ? "neu" : s <= 3 ? "learning" : s < 6 ? "known" : "strong");
  /** The list's filter, as the stages it keeps. */
  const keeps = (filter, s) => filter === "all" || filter === "difficult" || (filter === "new" ? s === 0 : filter === "learning" ? s >= 1 && s <= 3 : filter === "known" ? s >= 4 : true);

  /** Counts of the level's words by group. */
  function counts(list = words) {
    const srs = srsNow();
    const c = { neu: 0, learning: 0, known: 0, strong: 0, total: list.length };
    for (const w of list) c[groupOf(stage(w.id, srs))]++;
    return c;
  }

  // ---- Colours, from the theme ----

  let probe = null;
  /** A token as [r, g, b] (computed by the page, so a skin's value counts). */
  function rgbOf(expr) {
    if (!probe) {
      probe = document.createElement("i");
      probe.style.display = "none";
      document.body.append(probe);
    }
    probe.style.color = "";
    probe.style.color = expr;
    const m = getComputedStyle(probe).color.match(/[\d.]+/g) || [128, 128, 128];
    return m.slice(0, 3).map(Number);
  }
  const mix = (a, b, t) => `rgb(${a.map((x, i) => Math.round(x * t + b[i] * (1 - t))).join(",")})`;
  /** The seven stages' colours, and the page's. */
  function palette() {
    const surface = rgbOf("var(--surface)");
    const accent = rgbOf("var(--accent)");
    const ok = rgbOf("var(--ok)");
    const faint = rgbOf("var(--faint)");
    return {
      stages: [mix(faint, surface, 0.22), mix(accent, surface, 0.38), mix(accent, surface, 0.66), mix(accent, surface, 0.95), mix(ok, surface, 0.55), mix(ok, surface, 0.8), mix(ok, surface, 1)],
      text: `rgb(${rgbOf("var(--text)").join(",")})`,
      accent: `rgb(${accent.join(",")})`,
    };
  }

  // ---- The canvas ----

  /**
   * Paints `ids` on `cv` as squares of `cell` px, `gap` apart, as wide as its box; `dim(id)`
   * fades a square, `cur` is outlined. Returns the grid's columns.
   */
  function paint(cv, ids, { cell, gap, dim = null, cur = -1, srs = srsNow() }) {
    const w = Math.max(cell, cv.parentElement?.clientWidth || cv.clientWidth || 200);
    const pitch = cell + gap;
    const cols = Math.max(1, Math.floor((w + gap) / pitch));
    const rows = Math.max(1, Math.ceil(ids.length / cols));
    const h = rows * pitch - gap;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(cols * pitch * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${cols * pitch - gap}px`;
    cv.style.height = `${h}px`;
    const g = cv.getContext?.("2d");
    if (!g) return cols;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cols * pitch, h);
    const p = palette();
    const r = Math.min(3, cell / 4);
    for (let i = 0; i < ids.length; i++) {
      const x = (i % cols) * pitch;
      const y = Math.floor(i / cols) * pitch;
      g.globalAlpha = dim?.(ids[i]) ? 0.16 : 1;
      g.fillStyle = p.stages[stage(ids[i], srs)];
      g.beginPath();
      g.roundRect ? g.roundRect(x, y, cell, cell, r) : g.rect(x, y, cell, cell);
      g.fill();
    }
    g.globalAlpha = 1;
    if (cur >= 0 && cur < ids.length) {
      g.strokeStyle = p.text;
      g.lineWidth = 2;
      g.strokeRect((cur % cols) * pitch - 1.5, Math.floor(cur / cols) * pitch - 1.5, cell + 3, cell + 3);
    }
    return cols;
  }

  /** The stacked bar of the groups and their legend (`pick(group)` makes each a button). */
  function bar(c) {
    const b = el("div", "wm-bar");
    for (const k of ["strong", "known", "learning", "neu"]) {
      if (!c[k]) continue;
      const i = el("i", `wm-${k}`);
      i.style.flexGrow = String(c[k]);
      b.append(i);
    }
    b.setAttribute("aria-hidden", "true");
    return b;
  }
  function legend(c, pick = null, on = "all") {
    const row = el("div", "wm-legend");
    const groups = [["neu", "new"], ["learning", "learning"], ["known", "known"], ["strong", "known"]];
    for (const [k, filter] of groups) {
      const label = [el("i", `wm-sw wm-${k}`), el("span", "", T(k)), el("b", "", fmt(c[k]))];
      if (!pick) row.append(el("span", "wm-key", ...label));
      else {
        const b = button("", () => pick(on === filter ? "all" : filter), "wm-key");
        b.append(...label);
        b.setAttribute("aria-pressed", String(on === filter && k !== "strong"));
        b.dataset.key = `leg:${k}`;
        row.append(b);
      }
    }
    return row;
  }

  // ---- Home's card and the study screen's side ----

  const openMap = () => {
    panel.view = "map";
    panel.detail = null;
    panel.level = null;
    host.openPanel("all");
  };

  /** Home's side card: the level as a small map, how much of it is known, and Open the map. */
  function card({ cell = 5, gap = 2, wide = false, fit = false } = {}) {
    const c = counts();
    const k = c.known + c.strong;
    const pct = c.total ? Math.round((k / c.total) * 100) : 0;
    const cv = el("canvas", "wm-mini");
    cv.dataset.cell = String(cell);
    cv.dataset.gap = String(gap);
    // fit: the squares as large as the box lets every word fit, by its height and its width.
    if (fit) cv.dataset.fit = "1";
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", T("mapLabel", { level: lvl.label, k: fmt(k), l: fmt(c.learning), n: fmt(c.neu) }));
    const wrap = button("", openMap, `wm-minibtn${fit ? " fit" : ""}`);
    wrap.title = T("openMap");
    wrap.append(cv);
    const go = button(`${T("openMap")} ›`, openMap, "btn link hm-all");
    // 0% in the text's colour: green is for something known (a green 0 read as good news).
    const head = el("div", "wm-head", el("b", `wm-pct${pct ? "" : " zero"}`, `${fmt(pct)}%`), el("span", "", T("ofLevel", { k: fmt(k), t: fmt(c.total), level: lvl.label })));
    const title = el("h3", "", el("span", "wm-ttl", ico("map"), el("span", "", T("map"))));
    // Nothing studied yet: a thousand grey squares say nothing, and took half the column. The
    // bar stays, with what the map will be.
    if (!k && !c.learning) {
      title.append(go);
      return el("section", "hm-card wm-card empty", title, head, bar(c), el("p", "hm-faint wm-empty", T("empty")));
    }
    // Across a page: the numbers and the legend in one line over the map.
    if (wide) return el("section", "hm-card wm-card wide", el("div", "wm-row", title, head, legend(c), go), bar(c), wrap);
    title.append(go);
    return el("section", "hm-card wm-card", title, head, bar(c), wrap, legend(c));
  }

  /** The largest squares (and their gap) that put `n` of them in a box `w` by `h`. */
  function fitCell(n, w, h) {
    for (let cell = 22; cell > 3; cell--) {
      const gap = Math.max(2, Math.round(cell * 0.28));
      const cols = Math.max(1, Math.floor((w + gap) / (cell + gap)));
      if (Math.ceil(n / cols) * (cell + gap) - gap <= h) return { cell, gap };
    }
    return { cell: 3, gap: 1 };
  }

  /** The small maps in `box`, painted once laid out, and again when their width changes. */
  const sized = new WeakSet();
  function after(box) {
    for (const cv of box.querySelectorAll("canvas.wm-mini")) {
      const ids = words.map((w) => w.id);
      const fit = !!cv.dataset.fit;
      const draw = () => {
        if (!cv.isConnected) return;
        const box = cv.parentElement;
        paint(cv, ids, fit ? fitCell(ids.length, box?.clientWidth || 0, box?.clientHeight || 0) : { cell: Number(cv.dataset.cell) || 5, gap: Number(cv.dataset.gap) || 2 });
      };
      draw();
      if (!sized.has(cv) && "ResizeObserver" in window) {
        sized.add(cv);
        const at = () => `${cv.parentElement?.clientWidth}x${fit ? cv.parentElement?.clientHeight : ""}`;
        let was = at();
        new ResizeObserver(() => {
          if (at() !== was) {
            was = at();
            draw();
          }
        }).observe(cv.parentElement || cv);
      }
    }
  }

  /** The study screen's side: the level's words as a small map with the counts. */
  function side() {
    const c = counts();
    const cv = el("canvas", "wm-mini");
    cv.dataset.cell = "4";
    cv.dataset.gap = "1.5";
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", T("mapLabel", { level: lvl.label, k: fmt(c.known + c.strong), l: fmt(c.learning), n: fmt(c.neu) }));
    const wrap = button("", openMap, "wm-minibtn");
    wrap.title = T("openMap");
    wrap.append(cv);
    // Nothing studied yet: the bar and what the map will be, as on Home.
    if (!c.known && !c.strong && !c.learning) return el("section", "wm-side", el("h3", "", `${lvl.label} · ${T("map")}`), bar(c), el("p", "hm-faint wm-empty", T("empty")));
    return el("section", "wm-side", el("h3", "", `${lvl.label} · ${T("map")}`), bar(c), wrap, legend(c));
  }

  // ---- The Words tab's Map view ----

  const view = { cur: -1, tip: null };

  /**
   * The Map in place of the list: the level's words in `list`, with what the search (`needle`)
   * and the filter leave out faded, and its own legend that filters.
   */
  function big(list, label, open, refilter) {
    const c = counts(list);
    const k = c.known + c.strong;
    const pct = c.total ? Math.round((k / c.total) * 100) : 0;
    const ids = list.map((w) => w.id);
    const srs = srsNow();
    const own = new Map(list.map((w) => [w.id, w]));
    // The search is read at each paint: typing repaints the map, the box keeps its focus.
    let needle = "";
    const hit = (id) => keeps(panel.filter, stage(id, srs)) && (!needle || S.searchKey(own.get(id)).includes(needle));
    const top = el("div", "wm-top",
      el("div", "wm-hero", el("b", `wm-pct big${pct ? "" : " zero"}`, `${fmt(pct)}%`), el("div", "wm-hsub", el("span", "", T("pct", { n: fmt(pct) })), el("span", "", T("ofLevel", { k: fmt(k), t: fmt(c.total), level: label })))),
      el("div", "wm-hright", bar(c), legend(c, refilter, panel.filter)));
    const cv = el("canvas", "wm-big");
    cv.tabIndex = 0;
    // Moved through with the arrows, a word said at each step (showTip): not a still picture.
    cv.setAttribute("role", "application");
    cv.setAttribute("aria-roledescription", T("map"));
    cv.setAttribute("aria-label", T("mapLabel", { level: label, k: fmt(k), l: fmt(c.learning), n: fmt(c.neu) }));
    const tip = el("div", "wm-tip");
    tip.hidden = true;
    const stageBox = el("div", "wm-stage", cv, tip);
    const note = el("p", "wm-hint");
    const sec = el("section", "wm-view", top, stageBox, note);
    let cols = 1;
    const cell = () => (host.size?.w === "full" ? 15 : host.size?.w === "half" ? 13 : 11);
    const GAP = 3;
    const draw = () => {
      if (!cv.isConnected) return;
      needle = S.fold(panel.query.trim());
      const narrowed = needle || panel.filter !== "all";
      const fits = narrowed ? new Set(ids.filter(hit)) : null;
      cols = paint(cv, ids, { cell: cell(), gap: GAP, dim: fits && ((id) => !fits.has(id)), cur: view.cur, srs });
      note.textContent = narrowed ? T("matches", { n: fmt(fits.size) }) : T("mapHint");
    };
    const at = (ev) => {
      const r = cv.getBoundingClientRect();
      const pitch = cell() + GAP;
      const x = Math.floor((ev.clientX - r.left) / pitch);
      const y = Math.floor((ev.clientY - r.top) / pitch);
      if (x < 0 || x >= cols || y < 0) return -1;
      const i = y * cols + x;
      return i < ids.length ? i : -1;
    };
    const showTip = (i) => {
      if (i < 0) return void (tip.hidden = true);
      const w = list[i];
      const s = stage(w.id, srs);
      const pic = picOf(w) ? picInto(el("span", "wm-tpic emo"), w) : null;
      const m = S.meaning(w.m, cfg);
      const mn = el("span", "wm-tmn", m.text);
      mn.lang = m.lang;
      const head = S.headword(w, pack, cfg);
      tip.replaceChildren(pic || "", el("div", "wm-ttxt", head, mn, el("span", `wm-tst wm-${groupOf(s)}`, `${T(groupOf(s))}${s ? ` · ${T("box", { b: s })}` : ""}`)));
      tip.hidden = false;
      // The arrow keys' word, said: the tooltip alone was seen, never heard.
      if (i === view.cur) announce(T("tipLine", { w: S.written(w, pack, cfg), m: m.text, s: `${T(groupOf(s))}${s ? ` · ${T("box", { b: s })}` : ""}` }));
      const pitch = cell() + GAP;
      // The canvas is centred in its box: the tip is placed in the box.
      const x = cv.offsetLeft + (i % cols) * pitch + cell() / 2;
      const y = Math.floor(i / cols) * pitch;
      const wbox = stageBox.clientWidth;
      tip.style.left = `${Math.max(0, Math.min(wbox - tip.offsetWidth, x - tip.offsetWidth / 2))}px`;
      tip.style.top = `${y - tip.offsetHeight - 8 < 0 ? y + cell() + 8 : y - tip.offsetHeight - 8}px`;
    };
    cv.addEventListener("pointermove", (ev) => showTip(at(ev)));
    cv.addEventListener("pointerleave", () => view.cur < 0 && (tip.hidden = true));
    cv.addEventListener("click", (ev) => {
      const i = at(ev);
      if (i >= 0) open(list[i]);
    });
    cv.addEventListener("keydown", (ev) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: -Infinity, End: Infinity }[ev.key];
      if (step != null) {
        ev.preventDefault();
        ev.stopPropagation();
        view.cur = Math.max(0, Math.min(ids.length - 1, (view.cur < 0 ? 0 : view.cur) + step));
        draw();
        showTip(view.cur);
        return;
      }
      if (ev.key === "Enter" && view.cur >= 0) {
        ev.preventDefault();
        ev.stopPropagation();
        open(list[view.cur]);
      }
    });
    cv.addEventListener("blur", () => {
      view.cur = -1;
      tip.hidden = true;
      draw();
    });
    sec._wmDraw = draw;
    return sec;
  }
  /** After the Map is in the page: paint it, and again as the window's width changes. */
  function afterBig(box) {
    const sec = box.querySelector(".wm-view");
    if (!sec?._wmDraw) return;
    sec._wmDraw();
    if ("ResizeObserver" in window && !sized.has(sec)) {
      sized.add(sec);
      let w = sec.clientWidth;
      new ResizeObserver(() => {
        if (sec.clientWidth !== w) {
          w = sec.clientWidth;
          sec._wmDraw();
        }
      }).observe(sec);
    }
  }

  /** List · Map, for the Words tab's bar. */
  function toggle(redraw) {
    const seg = el("div", "g-seg wm-seg");
    for (const [k, label, icon] of [["list", "list", "☰"], ["map", "map", "▦"]]) {
      const b = button("", () => {
        if ((panel.view || "list") === k) return;
        panel.view = k;
        view.cur = -1;
        redraw();
      }, "");
      const si = el("span", "wm-si", icon);
      si.setAttribute("aria-hidden", "true");
      b.append(si, el("span", "", T(label)));
      b.setAttribute("aria-pressed", String((panel.view || "list") === k));
      b.dataset.key = `view:${k}`;
      seg.append(b);
    }
    return seg;
  }

  // ---- Shared bits ----

  /** A word's memory as six small bars in the map's colours (the word list's rows). */
  function meter(id) {
    const s = stage(id);
    const m = el("span", `wm-meter wm-${groupOf(s)}`);
    for (let i = 1; i <= 6; i++) m.append(el("i", i <= s ? "on" : ""));
    m.title = s ? `${T(groupOf(s))} · ${T("box", { b: s })}` : T("neu");
    m.setAttribute("role", "img");
    m.setAttribute("aria-label", m.title);
    return m;
  }

  /** A screen's keys, folded: the title opens them. */
  function keys(list, cls = "hm-card hm-keys") {
    const d = el("details", `${cls} wm-keys`);
    d.append(el("summary", "", ico("keyboard"), el("span", "", T("keys"))), el("dl", "st-keys", ...list.flatMap(([k, t]) => [el("dt", "", el("kbd", "", k)), el("dd", "", t)])));
    return d;
  }

  return { STR, stage, counts, fitCell, card, side, after, big, afterBig, toggle, meter, keys, openMap };
})();
