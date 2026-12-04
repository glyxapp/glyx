// Glyx charts (docs/sdk-kit.md §3): lines over time and bars that rise and fall, drawn in SVG in
// the theme's colours, with a hover readout. Optional: a page that wants them loads it after the
// SDK, <script src="/_sdk/glyx-charts.js"></script>, and finds `GlyxCharts` (types in
// glyx-sdk.d.ts). Nothing here calls the host; numbers and days are written with host.format
// when the SDK is there, else by Intl.
//
//   const chart = GlyxCharts.line(el, {
//     x: days,                                   // what each point is (a day, a label)
//     series: [{ name: "Value", values }, { name: "Cost", values: costs, dash: true }],
//     band: [0, 1],                              // the gain (up) and loss (down) between two series
//     format: (v) => host.format.money(v, "VND", { short: true }),
//   });
//   chart.update({ ... });  chart.destroy();
//
//   GlyxCharts.bars(el, { labels, values, format });   // above zero in --up, below in --down
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = ["var(--accent)", "var(--series-4)", "var(--series-3)", "var(--series-5)", "var(--series-6)", "var(--series-2)"];

  function svg(tag, attrs = {}, ...kids) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
    n.append(...kids);
    return n;
  }
  const div = (cls, ...kids) => {
    const n = document.createElement("div");
    n.className = cls;
    n.append(...kids.filter((k) => k != null && k !== ""));
    return n;
  };
  const span = (cls, text) => Object.assign(document.createElement("span"), { className: cls || "", textContent: text });
  const plain = (v) => (typeof v !== "number" || !Number.isFinite(v) ? "–"
    : globalThis.host?.format ? globalThis.host.format.number(v) : new Intl.NumberFormat(globalThis.host?.locale || undefined, { maximumFractionDigits: 2 }).format(v));

  /** Round steps (1, 2, 2.5, 5 × 10ⁿ) from the one at or below `lo` to the one at or above `hi`. */
  function ticks(lo, hi, n = 4) {
    if (!(hi > lo)) return [lo];
    const raw = (hi - lo) / n;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const out = [];
    for (let v = Math.floor(lo / step) * step; v < hi + step * (1 - 1e-9); v += step) out.push(+v.toFixed(10));
    return out;
  }
  /** About `n` of `count` points to name on the x axis: the first, the last, evenly between. */
  function xTicks(count, n) {
    if (count <= 1) return [0];
    const step = Math.max(1, Math.round((count - 1) / n));
    const out = [];
    for (let i = 0; i < count; i += step) out.push(i);
    if (count - 1 - out[out.length - 1] < step / 2) out.pop();
    out.push(count - 1);
    return out;
  }

  /** The hover readout over a chart: a title, and a line per [label, value, class]. */
  function tip(box, x, y, title, lines) {
    let t = box.querySelector(".g-tip");
    if (!t) box.append((t = div("g-tip")));
    t.replaceChildren(Object.assign(document.createElement("b"), { textContent: title }), ...lines.map(([k, v, c]) => div("", span("", k), span(c || "", v))));
    t.hidden = false;
    const bw = box.clientWidth;
    const tw = t.offsetWidth;
    t.style.left = `${Math.min(Math.max(4, x + 14 > bw - tw ? x - tw - 14 : x + 14), bw - tw - 4)}px`;
    t.style.top = `${Math.max(0, y - 10)}px`;
  }
  const hideTip = (box) => {
    const t = box.querySelector(".g-tip");
    if (t) t.hidden = true;
  };
  const tone = (v) => (v > 0 ? "g-up" : v < 0 ? "g-down" : "");

  /** Draws `draw(box, opts)` into `el` now and again at each change of its width. */
  function mount(el, opts, draw) {
    const box = div("g-chart");
    el.replaceChildren(box);
    let current = opts;
    let width = 0;
    const redraw = () => draw(box, current);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      if (box.clientWidth !== width) {
        width = box.clientWidth;
        redraw();
      }
    }) : null;
    ro?.observe(box);
    redraw();
    return {
      update(next) {
        current = Object.assign({}, current, next);
        redraw();
      },
      destroy() {
        ro?.disconnect();
        box.remove();
      },
    };
  }

  /**
   * Lines over the same x: each series a line (null leaves a gap), an optional band filled between
   * two of them (`band: [upper, lower]`, --up where the first is above, --down below), a legend, a
   * crosshair and the values at the point under the pointer.
   */
  function drawLine(box, o) {
    const x = o.x || [];
    const series = (o.series || []).map((s, i) => Object.assign({ color: COLORS[i % COLORS.length] }, s));
    const fmt = o.format || plain;
    const xFmt = o.xFormat || ((v) => String(v));
    const W = Math.max(240, box.clientWidth || 600);
    const H = o.height || 220;
    const m = { l: o.left ?? 62, r: 12, t: 10, b: 24 };
    const all = series.flatMap((s) => s.values).filter((v) => typeof v === "number" && Number.isFinite(v));
    box.replaceChildren();
    if (series.length > 1 || o.legend) {
      box.append(div("g-legend", ...series.map((s) => {
        const key = document.createElement("i");
        key.style.borderTopColor = s.color;
        if (s.dash) key.style.borderTopStyle = "dashed";
        return div("", key, s.name || "");
      })));
    }
    if (!x.length || !all.length) return void box.append(div("g-ax", o.empty || ""));
    let lo = Math.min(...all, o.zero ? 0 : Infinity);
    let hi = Math.max(...all, o.zero ? 0 : -Infinity);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
    if (!o.zero) {
      lo -= pad;
      hi += pad;
    }
    const ys = ticks(lo, hi, o.ticks || 4);
    lo = Math.min(lo, ys[0]);
    hi = Math.max(hi, ys[ys.length - 1]);
    const X = (i) => m.l + (x.length === 1 ? (W - m.l - m.r) / 2 : (i / (x.length - 1)) * (W - m.l - m.r));
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo || 1)) * (H - m.t - m.b);
    const path = (values) => {
      let d = "";
      let pen = false;
      values.forEach((v, i) => {
        if (typeof v !== "number" || !Number.isFinite(v)) return (pen = false);
        d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
        pen = true;
      });
      return d;
    };
    const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": o.label || series.map((s) => s.name).join(", ") },
      ...ys.map((v) => svg("g", {}, svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === 0 && o.zero ? "g-zero" : "g-grid" }), svg("text", { x: m.l - 8, y: Y(v) + 4, class: "g-ax", "text-anchor": "end" }, (o.axisFormat || fmt)(v)))),
      ...xTicks(x.length, Math.max(2, Math.floor(W / 110))).map((i) => svg("text", { x: X(i), y: H - 6, class: "g-ax", "text-anchor": i === 0 ? "start" : i === x.length - 1 ? "end" : "middle" }, xFmt(x[i], i))));
    // The band between two series: the area between them, clipped above and below the second.
    if (Array.isArray(o.band) && series[o.band[0]] && series[o.band[1]]) {
      const up = series[o.band[0]].values;
      const down = series[o.band[1]].values;
      if (up.every(Number.isFinite) && down.every(Number.isFinite)) {
        const id = `g${Math.random().toString(36).slice(2, 8)}`;
        const line = (vals) => vals.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
        const area = `${line(up)}${down.map((_, i) => `L${X(down.length - 1 - i).toFixed(1)},${Y(down[down.length - 1 - i]).toFixed(1)}`).join("")}Z`;
        const last = x.length - 1;
        g.append(svg("defs", {},
          svg("clipPath", { id: `${id}a` }, svg("path", { d: `${line(down)}L${X(last)},${m.t}L${X(0)},${m.t}Z` })),
          svg("clipPath", { id: `${id}b` }, svg("path", { d: `${line(down)}L${X(last)},${H - m.b}L${X(0)},${H - m.b}Z` }))));
        const fill = (cls, clip) => {
          const p = svg("path", { d: area, "clip-path": `url(#${id}${clip})` });
          p.style.fill = `color-mix(in srgb,var(${cls}) 22%,transparent)`;
          return p;
        };
        g.append(fill("--up", "a"), fill("--down", "b"));
      }
    }
    for (const s of [...series].reverse()) {
      const p = svg("path", { d: path(s.values) });
      Object.assign(p.style, { fill: "none", stroke: s.color, strokeWidth: String(s.width || 2), strokeLinejoin: "round", strokeLinecap: "round" });
      if (s.dash) p.style.strokeDasharray = "4 4";
      g.append(p);
    }
    const hair = svg("line", { y1: m.t, y2: H - m.b, class: "g-hair", visibility: "hidden" });
    const dots = series.map((s) => {
      const c = svg("circle", { r: 4, visibility: "hidden" });
      Object.assign(c.style, { fill: s.color, stroke: "var(--surface-2)", strokeWidth: "2" });
      return c;
    });
    g.append(hair, ...dots);
    box.append(g);
    g.addEventListener("pointermove", (e) => {
      const r = g.getBoundingClientRect();
      const i = Math.max(0, Math.min(x.length - 1, Math.round(((((e.clientX - r.left) / r.width) * W - m.l) / (W - m.l - m.r)) * (x.length - 1))));
      hair.setAttribute("visibility", "visible");
      hair.setAttribute("x1", X(i));
      hair.setAttribute("x2", X(i));
      series.forEach((s, j) => {
        const v = s.values[i];
        const ok = typeof v === "number" && Number.isFinite(v);
        dots[j].setAttribute("visibility", ok ? "visible" : "hidden");
        if (ok) {
          dots[j].setAttribute("cx", X(i));
          dots[j].setAttribute("cy", Y(v));
        }
      });
      const lines = series.map((s) => [s.name || "", fmt(s.values[i])]);
      if (o.extra) lines.push(...o.extra(i));
      tip(box, (X(i) / W) * r.width, (m.t / H) * r.height + 10, (o.tipFormat || xFmt)(x[i], i), lines);
    });
    g.addEventListener("pointerleave", () => {
      hair.setAttribute("visibility", "hidden");
      dots.forEach((d) => d.setAttribute("visibility", "hidden"));
      hideTip(box);
    });
  }

  /**
   * Bars from zero, one per label: above in --up, below in --down (`colors: "sign"`, the default),
   * or one colour (`color`); rounded at the end away from zero; the bar under the pointer read out.
   */
  function drawBars(box, o) {
    const labels = o.labels || [];
    const values = o.values || [];
    const fmt = o.format || plain;
    box.replaceChildren();
    if (!values.length) return void box.append(div("g-ax", o.empty || ""));
    const W = Math.max(240, box.clientWidth || 600);
    const H = o.height || 150;
    const m = { l: o.left ?? 62, r: 12, t: 8, b: 8 };
    let lo = Math.min(0, ...values.filter(Number.isFinite));
    let hi = Math.max(0, ...values.filter(Number.isFinite));
    if (lo === hi) hi = 1;
    const ys = ticks(lo, hi, o.ticks || 3);
    lo = Math.min(lo, ys[0]);
    hi = Math.max(hi, ys[ys.length - 1]);
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
    const slot = (W - m.l - m.r) / values.length;
    const gap = slot > 6 ? 2 : slot > 3 ? 1 : 0;
    const bw = Math.max(1, Math.min(o.maxWidth || 18, slot - gap));
    const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": o.label || "" },
      ...ys.map((v) => svg("g", {}, svg("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: v === 0 ? "g-zero" : "g-grid" }), svg("text", { x: m.l - 8, y: Y(v) + 4, class: "g-ax", "text-anchor": "end" }, v === 0 ? "0" : (o.axisFormat || fmt)(v)))));
    const bars = values.map((v, i) => {
      const n = Number.isFinite(v) ? v : 0;
      const x = m.l + i * slot + (slot - bw) / 2;
      const y0 = Y(0);
      const h = Math.max(n ? 1 : 0, Math.abs(Y(n) - y0));
      const r = Math.min(3, bw / 2, h);
      const up = n >= 0;
      const end = up ? y0 - h : y0 + h;
      const d = up
        ? `M${x},${y0}V${end + r}Q${x},${end} ${x + r},${end}H${x + bw - r}Q${x + bw},${end} ${x + bw},${end + r}V${y0}Z`
        : `M${x},${y0}V${end - r}Q${x},${end} ${x + r},${end}H${x + bw - r}Q${x + bw},${end} ${x + bw},${end - r}V${y0}Z`;
      const p = svg("path", { d });
      p.style.fill = o.color || (n > 0 ? "var(--up)" : n < 0 ? "var(--down)" : "var(--faint)");
      p.style.transition = "opacity .1s";
      g.append(p);
      return p;
    });
    box.append(g);
    g.addEventListener("pointermove", (e) => {
      const r = g.getBoundingClientRect();
      const i = Math.max(0, Math.min(values.length - 1, Math.floor(((((e.clientX - r.left) / r.width) * W) - m.l) / slot)));
      bars.forEach((b, j) => (b.style.opacity = j === i ? "1" : ".35"));
      const lines = [[o.name || "", fmt(values[i]), o.color ? "" : tone(values[i])]];
      if (o.extra) lines.push(...o.extra(i));
      tip(box, ((m.l + (i + 0.5) * slot) / W) * r.width, (Math.min(Y(values[i] || 0), Y(0)) / H) * r.height, String(labels[i] ?? ""), lines);
    });
    g.addEventListener("pointerleave", () => {
      bars.forEach((b) => (b.style.opacity = "1"));
      hideTip(box);
    });
  }

  globalThis.GlyxCharts = Object.freeze({
    line: (el, opts) => mount(el, opts, drawLine),
    bars: (el, opts) => mount(el, opts, drawBars),
    ticks,
    xTicks,
  });
})();
