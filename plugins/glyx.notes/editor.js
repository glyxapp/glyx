// The Notes editor: the screen's textarea (#sc-pad) over a mirror that draws the same text in
// colour. The textarea keeps everything that matters for typing (the input method, undo, paste,
// maxlength, the caret and the selection): its own text is transparent and the mirror under it
// shows each line's Markdown marks faint, headings, bold, links, tags, task boxes and bullets.
// Both sit stacked in one box as tall as the text, scrolled together by .ed-scroll, so they can
// never scroll apart; the textarea never scrolls itself.
//
// Both layers lay out alike (one CSS rule, kerning and ligatures off, spans cut only at ASCII
// marks). Should they ever differ (a font fallback, a skin), the drift valve sees the textarea's
// height leave the mirror's and falls back to the plain textarea for the session: colours lost,
// never a caret out of place. The plain textarea is also what a page without layout (the tests'
// DOM) gets. Nothing here runs until the screen calls create().
const NotesEditor = (() => {
  const ZOOM = [0.85, 0.93, 1, 1.1, 1.2, 1.35, 1.5];
  const PROBE = "Ẩn Việt quick ABC 0123";
  const laidOut = () => typeof getComputedStyle === "function" && typeof requestAnimationFrame === "function";
  const raf = (fn) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : fn());
  const lineOf = (text, at) => {
    let n = 0;
    for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++;
    return n;
  };

  /**
   * The editor over `ta` (the textarea), drawing into `mir`; `scroll` scrolls both, `stack`
   * holds them, `ed` is the whole box. onCaret() runs (once a frame) when the caret or the
   * selection moves; onZoom(dir) on Ctrl+wheel; onPointer({ kind: "cb", line } | { kind:
   * "link", url }) when a task box, or a link with Ctrl held, is clicked.
   */
  function create({ ed, scroll, stack, mir, ta, onCaret = () => {}, onZoom = () => {}, onPointer = () => {} }) {
    const real = laidOut();
    let plain = true;
    let faulty = false;
    let prefs = { wrap: true, ln: false, zoom: 2, hl: true };
    let sigs = [];
    let text = "";
    let hits = [];
    let cur = -1;
    let comp = null; // { start, len } while an input method composes
    let checked = false;
    let misses = 0;
    let quiet = 0; // frames left with no valve check (a resize reflows both layers)
    let caretAt = -1; // the line drawn as the caret's
    let pending = false;
    let moving = false;
    let fenced = { text: null, ctx: [] }; // the fence state of each line of the text last seen

    /** The fence state of each line of `t` (split as `lines` when given), kept for the next ask. */
    function fencesOf(t, lines) {
      if (fenced.text !== t) fenced = { text: t, ctx: NotesMd.fences(lines || t.split("\n")) };
      return fenced.ctx;
    }

    function setPlain(on) {
      plain = on;
      stack.dataset.hl = on ? "off" : "on";
      sigs = [];
      mir.replaceChildren?.();
      if (!on) render(ta.value);
    }

    function span(cls, s, href) {
      const n = document.createElement("span");
      n.className = cls;
      n.textContent = s;
      if (href) n.dataset.href = href;
      return n;
    }

    function lineNode(l, ctx, isCur, ranges, from) {
      const d = document.createElement("div");
      const { cls, toks } = NotesMd.tokens(l, ctx);
      d.className = `l${cls ? ` ${cls}` : ""}${isCur ? " cur" : ""}`;
      if (!l) {
        d.append(document.createElement("br"));
        return d;
      }
      const pieces = ranges.length ? NotesMd.overlay(toks, from, ranges) : toks;
      for (const [c, s, href, wrap] of pieces) {
        let n = c ? span(c, s, href) : document.createTextNode(s);
        if (wrap) {
          const w = document.createElement(wrap === "comp" ? "span" : "mark");
          w.className = wrap === "cur" ? "hit cur" : wrap;
          w.append(n);
          n = w;
        }
        d.append(n);
      }
      return d;
    }

    /** Draws `t` in the mirror: only the lines whose text, fence, caret mark or hits changed. */
    function render(t = ta.value) {
      text = t;
      if (plain) return;
      const lines = t.split("\n");
      const ctx = fencesOf(t, lines);
      caretAt = document.activeElement === ta ? lineOf(t, ta.selectionStart) : -1;
      const ranges = hits.map(([a, b], i) => [a, b, i === cur ? "cur" : "hit"]);
      if (comp && comp.len) ranges.push([comp.start, comp.start + comp.len, "comp"]);
      ranges.sort((x, y) => x[0] - y[0]);
      const next = new Array(lines.length);
      const per = new Array(lines.length);
      const starts = new Array(lines.length);
      let off = 0;
      let k = 0;
      for (let i = 0; i < lines.length; i++) {
        const end = off + lines[i].length;
        while (k < ranges.length && ranges[k][1] <= off && ranges[k][0] < off) k++;
        const mine = [];
        for (let j = k; j < ranges.length && ranges[j][0] <= end; j++) if (ranges[j][1] > off && ranges[j][0] < end) mine.push(ranges[j]);
        per[i] = mine;
        starts[i] = off;
        next[i] = `${lines[i]}\u0000${ctx[i]}${i === caretAt ? "c" : ""}${mine.map((r) => `${r[0] - off},${r[1] - off},${r[2]}`).join(";")}`;
        off = end + 1;
      }
      let p = 0;
      while (p < next.length && p < sigs.length && next[p] === sigs[p]) p++;
      let q = 0;
      while (q < next.length - p && q < sigs.length - p && next[next.length - 1 - q] === sigs[sigs.length - 1 - q]) q++;
      const kids = mir.children;
      if (kids.length !== sigs.length) {
        // Something else touched the mirror: drawn whole.
        mir.replaceChildren();
        sigs = [];
        p = 0;
        q = 0;
      }
      const stop = sigs.length - q;
      for (let i = stop - 1; i >= p; i--) kids[i].remove();
      const before = mir.children[p] || null;
      const frag = document.createDocumentFragment();
      for (let i = p; i < next.length - q; i++) frag.append(lineNode(lines[i], ctx[i], i === caretAt, per[i], starts[i]));
      mir.insertBefore(frag, before);
      sigs = next;
      stack.style.setProperty("--digits", String(Math.max(2, String(lines.length).length)));
      if (real) raf(valve);
    }

    // What lays text out: both layers must agree on each (a skin's rule, or a field's own style,
    // reaching one of them shows as text that no longer sits under the caret).
    const LAYOUT = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "lineHeight", "letterSpacing", "wordSpacing", "paddingTop", "paddingLeft", "paddingRight",
      "borderLeftWidth", "borderTopWidth", "whiteSpace", "overflowWrap", "wordBreak", "tabSize", "textIndent", "fontKerning", "fontFeatureSettings", "fontVariantLigatures", "textTransform"];
    function sameStyle() {
      const a = getComputedStyle(ta);
      const b = getComputedStyle(mir);
      const off = LAYOUT.find((k) => a[k] !== b[k]);
      return off ? `${off} ${a[off]} / ${b[off]}` : "";
    }

    /** The textarea as tall as the mirror, with nothing to scroll inside, laid out by the same style: else the layers drifted. */
    function valve() {
      if (plain || faulty) return;
      if (quiet > 0) {
        quiet--;
        return;
      }
      const style = sameStyle();
      const ok = !style && Math.abs(ta.scrollHeight - ta.clientHeight) <= 1 && Math.abs(ta.offsetHeight - mir.offsetHeight) <= 1;
      misses = ok ? 0 : misses + 1;
      // A style apart is a fault at once; a height apart twice in a row (not a frame mid-resize).
      if (misses < 2 && !style) return;
      faulty = true;
      console.warn(`Notes: the coloured layer drifted from the text (${style || `${ta.scrollHeight} / ${ta.clientHeight} / ${mir.offsetHeight}`}), plain text for this session`);
      setPlain(true);
      ed.dataset.drift = "1";
    }

    /** Whether italic as an oblique slant keeps every letter's width (then it is drawn so). */
    function probe() {
      const box = document.createElement("div");
      box.className = "ed-mir ed-probe";
      box.setAttribute("aria-hidden", "true");
      const l = document.createElement("div");
      l.className = "l";
      const a = span("", PROBE);
      const b = span("", PROBE);
      b.style.fontStyle = "oblique";
      l.append(a, document.createElement("br"), b);
      box.append(l);
      stack.append(box);
      const same = Math.abs(a.getBoundingClientRect().width - b.getBoundingClientRect().width) <= 0.1;
      box.remove();
      document.documentElement.toggleAttribute("data-oblique", same);
    }

    function caretMoved() {
      if (!plain && document.activeElement === ta && lineOf(ta.value, ta.selectionStart) !== caretAt) render(ta.value);
      onCaret();
    }
    function schedule() {
      if (pending) return;
      pending = true;
      raf(() => {
        pending = false;
        caretMoved();
      });
    }

    /** What is under (x, y): a task box (not on the caret's line, which shows its marks), or with `ctrl` a link. */
    function hitTest(x, y, ctrl = false) {
      if (plain) return null;
      for (const n of mir.querySelectorAll(ctrl ? ".cb, [data-href]" : ".cb")) {
        const line = n.closest(".l");
        if (n.classList.contains("cb") && line.classList.contains("cur")) continue;
        const r = n.getBoundingClientRect();
        if (x < r.left - 2 || x > r.right + 2 || y < r.top || y > r.bottom) continue;
        if (n.classList.contains("cb")) return { kind: "cb", line: Array.prototype.indexOf.call(mir.children, line) };
        if (/^https?:\/\//i.test(n.dataset.href || "")) return { kind: "link", url: n.dataset.href };
      }
      return null;
    }

    function wire() {
      for (const t of ["keyup", "mouseup", "select", "focus", "blur"]) ta.addEventListener(t, schedule);
      document.addEventListener("selectionchange", () => document.activeElement === ta && schedule());
      ta.addEventListener("compositionstart", () => {
        comp = { start: ta.selectionStart, len: 0 };
        ed.toggleAttribute("data-composing", true);
      });
      ta.addEventListener("compositionend", () => {
        comp = null;
        ed.toggleAttribute("data-composing", false);
        render(ta.value);
      });
      ta.addEventListener("blur", () => {
        // An input method that never says it ended.
        if (!comp) return;
        comp = null;
        ed.toggleAttribute("data-composing", false);
        render(ta.value);
      });
      // Before the screen's own input handler draws: the length of the text being composed.
      ta.addEventListener("input", (e) => {
        if (!comp || !(e.isComposing || e.inputType === "insertCompositionText")) return;
        comp.len = String(e.data || "").length;
        if (checked) return;
        checked = true;
        // An input method that does not put its text in the field while composing: the field's
        // own text shows then, the mirror's hides (swap).
        if (ta.value.slice(comp.start, comp.start + comp.len) !== String(e.data || "")) ed.toggleAttribute("data-swap", true);
      });
      ta.addEventListener("scroll", () => {
        if (plain || (!ta.scrollTop && !ta.scrollLeft)) return;
        ta.scrollTop = 0;
        ta.scrollLeft = 0;
      });
      ta.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const hit = hitTest(e.clientX, e.clientY, e.ctrlKey || e.metaKey);
        if (!hit) return;
        e.preventDefault();
        onPointer(hit);
      });
      ta.addEventListener("mousemove", (e) => {
        if (moving) return;
        moving = true;
        raf(() => {
          moving = false;
          ta.style.cursor = hitTest(e.clientX, e.clientY, e.ctrlKey || e.metaKey) ? "pointer" : "";
        });
      });
      const ctrl = (e) => ed.toggleAttribute("data-ctrl", !!(e.ctrlKey || e.metaKey));
      document.addEventListener("keydown", ctrl);
      document.addEventListener("keyup", ctrl);
      ed.addEventListener("wheel", (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        onZoom(e.deltaY < 0 ? 1 : -1);
      }, { passive: false });
      if (typeof ResizeObserver === "function") new ResizeObserver(() => (quiet = 2)).observe(scroll);
      document.fonts?.ready?.then(() => {
        probe();
        quiet = 2;
      });
    }

    if (real) {
      wire();
      probe();
    } else {
      // No layout here: the caret's news from the events the page sees.
      for (const t of ["keyup", "mouseup", "select", "focus"]) ta.addEventListener?.(t, schedule);
    }

    const api = {
      render,
      /** Find's hits [[a, b]] and the current one's index, drawn over the text. */
      setHits(h, c = -1) {
        hits = h || [];
        cur = c;
        render(text);
      },
      setPrefs(p) {
        prefs = { ...prefs, ...p };
        stack.dataset.wrap = prefs.wrap ? "on" : "off";
        ta.wrap = prefs.wrap ? "soft" : "off";
        stack.toggleAttribute("data-ln", !!prefs.ln);
        ed.style.setProperty("--ed-zoom", String(ZOOM[prefs.zoom] ?? 1));
        quiet = 2;
        const off = !real || faulty || prefs.hl === false;
        stack.dataset.hl = plain ? "off" : "on";
        if (off !== plain) setPlain(off);
      },
      hitTest,
      /** The top of line `i` in the scrolled box. */
      lineTop(i) {
        if (plain) return i * (parseFloat(globalThis.getComputedStyle?.(ta)?.lineHeight) || 23);
        return mir.children[i]?.offsetTop ?? 0;
      },
      /** Scrolls line `i` to `frac` of the way down the view. */
      reveal(i, frac = 1 / 3) {
        const box = plain ? ta : scroll;
        if (!box || !real) return;
        box.scrollTop = Math.max(0, api.lineTop(i) - box.clientHeight * frac);
      },
      caretLine: () => lineOf(ta.value, ta.selectionStart),
      /** Line `i`'s tokens and line classes (its text `line` when the caller has it), for the
       *  toolbar's pressed states: the fences as the last draw found them, not the text again. */
      tokensAt(i, line) {
        const v = ta.value;
        if (line == null) line = v.split("\n")[i] ?? "";
        return NotesMd.tokens(line, fencesOf(v)[i] ?? 0);
      },
      caretMoved: schedule,
      get plain() {
        return plain;
      },
      get composing() {
        return !!comp;
      },
      ZOOM,
    };
    api.setPrefs({});
    return api;
  }

  return Object.freeze({ create, ZOOM });
})();
