// The weather behind the dashboard (docs/themes.md §6): rain, storm, snow, clouds and fog drawn
// on a canvas in the skin's decoration, in the skin's colours (--wx-* in skins.css), from what
// glyx.weather says (host.ambient). Phosphor's rain falls as characters. Drawn at about 30
// frames a second with few pieces: the window is drawn without the GPU. From docs/ui/themes.html.

const FRAME_MS = 33;

/** Pieces per kind at full intensity. */
const COUNT = { drizzle: 70, rain: 140, storm: 220, snow: 100, clouds: 8, fog: 5 };

/**
 * Draws on `canvas` (sized to its box). `set({ kind, intensity, colors, matrix })` changes what
 * falls; kind null or "clear" draws nothing; `stop()` ends it.
 */
export function weatherFx(canvas, flash) {
  const cx = canvas.getContext("2d");
  let parts = [], raf = 0, last = 0, want = null, bolt = null;

  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  }

  function spawn(k, W, H, init) {
    const r = Math.random, c = want.colors;
    if (k === "rain" || k === "storm" || k === "drizzle")
      return { x: r() * (W + 300), y: init ? r() * H : -30, l: (k === "drizzle" ? 6 : 12) + r() * 18, v: (k === "storm" ? 17 : k === "drizzle" ? 7 : 11) + r() * 6, c: c.rain[(r() * c.rain.length) | 0] };
    if (k === "snow") return { x: r() * W, y: init ? r() * H : -20, s: 1.5 + r() * 2.8, v: 0.5 + r() * 1.1, p: r() * 6.28 };
    if (k === "clouds") return { x: r() * W, y: r() * H * 0.7, w: 320 + r() * 420, h: 0.3 + r() * 0.2, v: 0.15 + r() * 0.35 };
    return { y: r() * H, h: 160 + r() * 200, p: r() * 6.28, v: 0.002 + r() * 0.003 };
  }

  function setup() {
    cancelAnimationFrame(raf);
    raf = 0;
    size();
    cx.clearRect(0, 0, canvas.width, canvas.height);
    parts = [];
    bolt = null;
    if (!want || !want.kind || want.kind === "clear") return;
    const { kind: k, intensity } = want, W = canvas.width, H = canvas.height;
    if ((k === "rain" || k === "drizzle" || k === "storm") && want.matrix) {
      for (let x = 0; x < W; x += k === "drizzle" ? 36 : 18) parts.push({ x, y: Math.random() * H, v: 3 + Math.random() * 5 });
    } else {
      const n = Math.round((COUNT[k] || 0) * (0.4 + 0.6 * intensity));
      for (let i = 0; i < n; i++) parts.push(spawn(k, W, H, true));
    }
    if (parts.length) raf = requestAnimationFrame(frame);
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (t - last < FRAME_MS) return;
    const dt = Math.min(3, (t - last) / 16.7);
    last = t;
    const W = canvas.width, H = canvas.height, k = want.kind, c = want.colors;
    if (want.matrix && (k === "rain" || k === "drizzle" || k === "storm")) {
      cx.globalCompositeOperation = "destination-out";
      cx.fillStyle = "rgba(0,0,0,.14)";
      cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = "source-over";
      cx.globalAlpha = 0.45;
      cx.font = "15px 'JetBrains Mono Variable', monospace";
      cx.fillStyle = c.accent;
      for (const p of parts) {
        cx.fillText(String.fromCharCode(0x30a0 + Math.random() * 96), p.x, p.y);
        p.y += p.v * 3 * dt;
        if (p.y > H) p.y = -20;
      }
      cx.globalAlpha = 1;
      return;
    }
    cx.clearRect(0, 0, W, H);
    if (k === "rain" || k === "storm" || k === "drizzle") {
      cx.lineWidth = 1.2;
      cx.lineCap = "round";
      cx.globalAlpha = 0.75;
      for (const p of parts) {
        cx.strokeStyle = p.c;
        cx.beginPath();
        cx.moveTo(p.x, p.y);
        cx.lineTo(p.x - p.l * 0.22, p.y + p.l);
        cx.stroke();
        p.y += p.v * dt;
        p.x -= p.v * 0.22 * dt;
        if (p.y > H) Object.assign(p, spawn(k, W, H, false));
      }
      cx.globalAlpha = 1;
      if (k === "storm") {
        if (!bolt && Math.random() < 0.004 * dt) lightning(W, H);
        if (bolt) {
          cx.save();
          cx.strokeStyle = "rgba(235,245,255,.95)";
          cx.lineWidth = 2.4;
          cx.beginPath();
          bolt.pts.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y)));
          cx.stroke();
          cx.restore();
          if (--bolt.t <= 0) bolt = null;
        }
      }
    } else if (k === "snow") {
      cx.fillStyle = c.snow;
      for (const p of parts) {
        p.p += 0.02 * dt;
        p.y += p.v * dt;
        p.x += Math.sin(p.p) * 0.6 * dt;
        if (c.flake) {
          cx.font = `${p.s * 5}px sans-serif`;
          cx.fillText(c.flake, p.x, p.y);
        } else {
          cx.beginPath();
          cx.arc(p.x, p.y, p.s, 0, 6.28);
          cx.fill();
        }
        if (p.y > H) Object.assign(p, spawn(k, W, H, false));
      }
    } else if (k === "clouds") {
      for (const p of parts) {
        cx.save();
        cx.translate(p.x, p.y);
        cx.scale(1, p.h);
        const g = cx.createRadialGradient(0, 0, 0, 0, 0, p.w / 2);
        g.addColorStop(0, c.cloud);
        g.addColorStop(1, "rgba(0,0,0,0)");
        cx.fillStyle = g;
        cx.beginPath();
        cx.arc(0, 0, p.w / 2, 0, 6.28);
        cx.fill();
        cx.restore();
        p.x += p.v * dt;
        if (p.x - p.w / 2 > W) p.x = -p.w / 2;
      }
    } else if (k === "fog") {
      for (const p of parts) {
        p.p += p.v * dt;
        const y = p.y + Math.sin(p.p) * 40;
        const g = cx.createLinearGradient(0, y - p.h / 2, 0, y + p.h / 2);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(0.5, c.fog);
        g.addColorStop(1, "rgba(0,0,0,0)");
        cx.fillStyle = g;
        cx.fillRect(0, y - p.h / 2, W, p.h);
      }
    }
  }

  function lightning(W, H) {
    let x = W * (0.15 + Math.random() * 0.7), y = 0;
    const pts = [[x, y]];
    while (y < H * 0.5) {
      y += 20 + Math.random() * 40;
      x += (Math.random() - 0.5) * 60;
      pts.push([x, y]);
    }
    bolt = { pts, t: 4 };
    flash?.animate([{ opacity: 0 }, { opacity: 0.4 }, { opacity: 0.1 }, { opacity: 0.3 }, { opacity: 0 }], { duration: 500 });
  }

  return {
    set(next) {
      const same = want && next && want.kind === next.kind && want.intensity === next.intensity && JSON.stringify(want.colors) === JSON.stringify(next.colors) && want.matrix === next.matrix;
      want = next;
      if (!same || (next && !raf)) setup();
    },
    stop() {
      want = null;
      setup();
    },
    /** Stands still as drawn (`still`), or falls on from there: the scenery at rest (effects.js). */
    rest(still) {
      if (still) raf = void cancelAnimationFrame(raf) || 0;
      else if (!raf && parts.length) raf = requestAnimationFrame(frame);
    },
    resize: () => want && setup(),
  };
}
