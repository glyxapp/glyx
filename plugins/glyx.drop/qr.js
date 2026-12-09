// A QR code for a short text (a link a phone opens), drawn as SVG: byte mode, error correction
// level M, versions 1 to 10 (up to 213 bytes), the mask with the lowest penalty (ISO/IEC 18004).
// Written for the Network app's links (plugins/glyx.network/qr.js, of which this is a copy: a
// plugin loads only its own files); here it draws a share's link (docs/lan-drop.md §5.3).
//
// Loaded before net.js; its one global is Qr: Qr.matrix(text) → rows of booleans (dark = true),
// Qr.svg(text) → an <svg> element with a quiet zone of 4 modules.
const Qr = (() => {
  "use strict";
  // Level M, by version (index 0 unused): error correction codewords per block, and blocks.
  const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const FORMAT_M = 0;

  // GF(256) with the polynomial 0x11D.
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) (EXP[i] = x), (LOG[x] = i);
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function generator(degree) {
    let g = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(g.length + 1).fill(0);
      for (let j = 0; j < g.length; j++) (next[j] ^= g[j]), (next[j + 1] ^= mul(g[j], EXP[i]));
      g = next;
    }
    return g;
  }
  function remainder(data, degree) {
    const g = generator(degree);
    const r = new Array(degree).fill(0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      for (let i = 0; i < degree; i++) r[i] ^= mul(g[i + 1], f);
    }
    return r;
  }

  const size = (v) => v * 4 + 17;
  function rawModules(v) {
    let n = (16 * v + 128) * v + 64;
    if (v >= 2) {
      const a = Math.floor(v / 7) + 2;
      n -= (25 * a - 10) * a - 55;
      if (v >= 7) n -= 36;
    }
    return n;
  }
  function alignments(v) {
    if (v === 1) return [];
    const a = Math.floor(v / 7) + 2;
    const step = Math.floor((v * 8 + a * 3 + 5) / (a * 4 - 4)) * 2;
    const out = [6];
    for (let i = 0, pos = size(v) - 7; i < a - 1; i++, pos -= step) out.splice(1, 0, pos);
    return out;
  }
  const dataCodewords = (v) => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[v] * BLOCKS[v];

  /** The codewords for `bytes` in version `v`: data with its padding, then error correction, interleaved. */
  function codewords(bytes, v) {
    const bits = [];
    const put = (val, n) => {
      for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    put(4, 4);
    put(bytes.length, v < 10 ? 8 : 16);
    for (const b of bytes) put(b, 8);
    const cap = dataCodewords(v) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

    const nb = BLOCKS[v];
    const ecc = ECC_PER_BLOCK[v];
    const raw = Math.floor(rawModules(v) / 8);
    const shortLen = Math.floor(raw / nb);
    const shorts = nb - (raw % nb);
    const blocks = [];
    for (let i = 0, k = 0; i < nb; i++) {
      const len = shortLen - ecc + (i < shorts ? 0 : 1);
      const d = data.slice(k, k + len);
      k += len;
      blocks.push({ d, e: remainder(d, ecc) });
    }
    const out = [];
    for (let i = 0; i <= shortLen - ecc; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
    for (let i = 0; i < ecc; i++) for (const b of blocks) out.push(b.e[i]);
    return out;
  }

  function matrix(text) {
    const bytes = [...new TextEncoder().encode(String(text))];
    let v = 1;
    while (v <= 10 && dataCodewords(v) < bytes.length + (v < 10 ? 2 : 3)) v++;
    if (v > 10) throw new Error("too long for a QR code here");
    const n = size(v);
    const dark = Array.from({ length: n }, () => new Array(n).fill(false));
    const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (x, y, on) => {
      dark[y][x] = on;
      fixed[y][x] = true;
    };
    // Timing lines, finders with their separators, alignments, the dark module.
    for (let i = 0; i < n; i++) set(6, i, i % 2 === 0), set(i, 6, i % 2 === 0);
    for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, d !== 2 && d !== 4);
        }
    }
    const al = alignments(v);
    for (const ay of al)
      for (const ax of al) {
        if ((ax === 6 && ay === 6) || (ax === 6 && ay === n - 7) || (ax === n - 7 && ay === 6)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    // Room for the format (written after the mask) and the version.
    const format = (mask) => {
      const data = (FORMAT_M << 3) | mask;
      let r = data;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const bits = ((data << 10) | r) ^ 0x5412;
      const bit = (i) => ((bits >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6));
      set(8, 8, bit(7));
      set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
      set(8, n - 8, true);
    };
    format(0);
    if (v >= 7) {
      let r = v;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const bits = (v << 12) | r;
      for (let i = 0; i < 18; i++) {
        const on = ((bits >>> i) & 1) === 1;
        const a = n - 11 + (i % 3);
        const b = Math.floor(i / 3);
        set(a, b, on);
        set(b, a, on);
      }
    }
    // The codewords, two columns at a time, upwards then downwards, from the right.
    const cw = codewords(bytes, v);
    let i = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++)
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const up = ((right + 1) & 2) === 0;
          const y = up ? n - 1 - vert : vert;
          if (fixed[y][x]) continue;
          if (i < cw.length * 8) dark[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
    }
    // The mask with the lowest penalty.
    const MASKS = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    const apply = (m) => {
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[m](x, y)) dark[y][x] = !dark[y][x];
    };
    let best = 0;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      apply(m);
      format(m);
      const s = penalty(dark);
      if (s < bestScore) (bestScore = s), (best = m);
      apply(m);
    }
    apply(best);
    format(best);
    return dark;
  }

  function penalty(g) {
    const n = g.length;
    let score = 0;
    const lines = [];
    for (let i = 0; i < n; i++) lines.push(g[i], g.map((row) => row[i]));
    for (const line of lines) {
      // Runs of five or more of one colour.
      let run = 1;
      for (let i = 1; i <= n; i++) {
        if (i < n && line[i] === line[i - 1]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      // Patterns that look like a finder: 1011101 with four light on one side.
      const s = line.map((d) => (d ? "1" : "0")).join("");
      for (const pat of ["10111010000", "00001011101"]) for (let k = s.indexOf(pat); k >= 0; k = s.indexOf(pat, k + 1)) score += 40;
    }
    // 2×2 blocks of one colour.
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (g[y][x] === g[y][x + 1] && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 1][x + 1]) score += 3;
    // Far from half dark.
    const darkCount = g.reduce((a, row) => a + row.filter(Boolean).length, 0);
    score += Math.floor(Math.abs(darkCount * 20 - n * n * 10) / (n * n)) * 10;
    return score;
  }

  /** An <svg> of the code, one path of the dark modules, with a quiet zone of 4. */
  function svg(text) {
    const m = matrix(text);
    const n = m.length + 8;
    let d = "";
    m.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x + 4},${y + 4}h1v1h-1z`)));
    const NS = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", `0 0 ${n} ${n}`);
    s.setAttribute("shape-rendering", "crispEdges");
    s.setAttribute("class", "qr");
    const bg = document.createElementNS(NS, "rect");
    bg.setAttribute("width", n);
    bg.setAttribute("height", n);
    bg.setAttribute("class", "qr-bg");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", "qr-fg");
    s.append(bg, p);
    return s;
  }

  return { matrix, svg };
})();
