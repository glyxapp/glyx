// Argon2id (RFC 9106) in plain JavaScript, for the sign-in page of glyx-sync: the password is stretched in the browser, as Glyx does it, so the server never sees it.
//
// No WebAssembly, no BigInt and nothing loaded from elsewhere: a 64-bit word is two 32-bit halves, the low one first, and the
// memory is one Uint32Array of 256 halves (1024 bytes) a block. Version 0x13, without a secret key and without associated data.

// --- BLAKE2b (RFC 7693), unkeyed. Argon2 hashes its inputs, its first blocks and its last one with it. ---

const IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);

// The order the message words are taken in, round by round. Rounds 10 and 11 reuse rows 0 and 1.
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
].map((row) => row.map((i) => i * 2));

const TWO32 = 4294967296;

/** A 32-bit number as four bytes, the lowest first, at `at` of `bytes`. */
function putLe32(bytes, at, n) {
  bytes[at] = n;
  bytes[at + 1] = n >>> 8;
  bytes[at + 2] = n >>> 16;
  bytes[at + 3] = n >>> 24;
}

/** The four bytes at `at` of `bytes` as a 32-bit number, the lowest byte first. */
function getLe32(bytes, at) {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

/** BLAKE2b's mixing of four words of `v` with the message words at `x` and `y` of `m`. All are offsets of a low half. */
function mix(v, a, b, c, d, m, x, y) {
  let s = v[a] + v[b] + m[x];
  let ah = (v[a + 1] + v[b + 1] + m[x + 1] + Math.floor(s / TWO32)) >>> 0;
  let al = s >>> 0;
  let dl = (v[d + 1] ^ ah) >>> 0;
  let dh = (v[d] ^ al) >>> 0;
  s = v[c] + dl;
  let ch = (v[c + 1] + dh + Math.floor(s / TWO32)) >>> 0;
  let cl = s >>> 0;
  let tl = v[b] ^ cl;
  let th = v[b + 1] ^ ch;
  const bl = ((tl >>> 24) | (th << 8)) >>> 0;
  const bh = ((th >>> 24) | (tl << 8)) >>> 0;
  s = al + bl + m[y];
  ah = (ah + bh + m[y + 1] + Math.floor(s / TWO32)) >>> 0;
  al = s >>> 0;
  tl = dl ^ al;
  th = dh ^ ah;
  dl = ((tl >>> 16) | (th << 16)) >>> 0;
  dh = ((th >>> 16) | (tl << 16)) >>> 0;
  s = cl + dl;
  ch = (ch + dh + Math.floor(s / TWO32)) >>> 0;
  cl = s >>> 0;
  tl = bl ^ cl;
  th = bh ^ ch;
  v[a] = al;
  v[a + 1] = ah;
  v[b] = (tl << 1) | (th >>> 31);
  v[b + 1] = (th << 1) | (tl >>> 31);
  v[c] = cl;
  v[c + 1] = ch;
  v[d] = dl;
  v[d + 1] = dh;
}

/** One 128-byte block at `at` of `bytes` into the state `h`. `count` is how many bytes were hashed up to its end. */
function absorb(h, bytes, at, count, last) {
  const m = new Uint32Array(32);
  const v = new Uint32Array(32);
  for (let i = 0; i < 32; i++) m[i] = getLe32(bytes, at + i * 4);
  v.set(h);
  v.set(IV, 16);
  v[24] ^= count;
  v[25] ^= Math.floor(count / TWO32);
  if (last) {
    v[28] = ~v[28];
    v[29] = ~v[29];
  }
  for (let round = 0; round < 12; round++) {
    const s = SIGMA[round % 10];
    mix(v, 0, 8, 16, 24, m, s[0], s[1]);
    mix(v, 2, 10, 18, 26, m, s[2], s[3]);
    mix(v, 4, 12, 20, 28, m, s[4], s[5]);
    mix(v, 6, 14, 22, 30, m, s[6], s[7]);
    mix(v, 0, 10, 20, 30, m, s[8], s[9]);
    mix(v, 2, 12, 22, 24, m, s[10], s[11]);
    mix(v, 4, 14, 16, 26, m, s[12], s[13]);
    mix(v, 6, 8, 18, 28, m, s[14], s[15]);
  }
  for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
}

/**
 * BLAKE2b of `input`, `outLen` bytes long (1 to 64), without a key.
 * @param {Uint8Array} input
 * @param {number} outLen
 * @returns {Uint8Array}
 */
export function blake2b(input, outLen) {
  if (!(input instanceof Uint8Array)) throw new TypeError("blake2b: the input is a Uint8Array.");
  if (!Number.isInteger(outLen) || outLen < 1 || outLen > 64) throw new RangeError("blake2b: the length is 1 to 64 bytes.");
  const h = new Uint32Array(IV);
  h[0] ^= 0x01010000 ^ outLen;
  // The last block is always hashed apart, even a full one, and an empty input is one block of zeros.
  let at = 0;
  for (; input.length - at > 128; at += 128) absorb(h, input, at, at + 128, false);
  const tail = new Uint8Array(128);
  tail.set(input.subarray(at));
  absorb(h, tail, 0, input.length, true);
  const full = new Uint8Array(64);
  for (let i = 0; i < 16; i++) putLe32(full, i * 4, h[i]);
  return full.slice(0, outLen);
}

/** Argon2's hash of any length, H' of RFC 9106 §3.3: BLAKE2b up to 64 bytes, and beyond that a chain of them, 32 bytes kept of each but the last. */
function longHash(input, length) {
  const first = new Uint8Array(4 + input.length);
  putLe32(first, 0, length);
  first.set(input, 4);
  if (length <= 64) return blake2b(first, length);
  const out = new Uint8Array(length);
  let v = blake2b(first, 64);
  let at = 0;
  for (; length - at > 64; at += 32) {
    if (at) v = blake2b(v, 64);
    out.set(v.subarray(0, 32), at);
  }
  out.set(blake2b(v, length - at), at);
  return out;
}

// --- The memory. A block is 128 words, 256 halves; every offset below is the offset of a half in the one array. ---

/** The high 32 bits of a 32 × 32-bit product of unsigned numbers, as a signed 32-bit number. */
function mulHi(a, b) {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
  const m1 = Math.imul(a1, b0);
  const m2 = Math.imul(a0, b1);
  const carry = (Math.imul(a0, b0) >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  return (Math.imul(a1, b1) + (m1 >>> 16) + (m2 >>> 16) + (carry >>> 16)) | 0;
}

/**
 * BLAKE2b's mixing with Argon2's addition, x + y + 2 · lo(x) · lo(y), on four words of `z`.
 * The low halves add up as plain numbers, exact below 2^53, and what passes 2^32 is carried into the high halves.
 */
function gb(z, a, b, c, d) {
  let al = z[a];
  let ah = z[a + 1];
  let bl = z[b];
  let bh = z[b + 1];
  let cl = z[c];
  let ch = z[c + 1];
  let dl = z[d];
  let dh = z[d + 1];
  let p = Math.imul(al, bl);
  let s = (al >>> 0) + (bl >>> 0) + ((p << 1) >>> 0);
  ah = (ah + bh + ((mulHi(al, bl) << 1) | (p >>> 31)) + ((s / TWO32) | 0)) | 0;
  al = s | 0;
  // d = (d ^ a) turned right by 32 bits: the halves change places.
  let x = dl ^ al;
  dl = dh ^ ah;
  dh = x;
  p = Math.imul(cl, dl);
  s = (cl >>> 0) + (dl >>> 0) + ((p << 1) >>> 0);
  ch = (ch + dh + ((mulHi(cl, dl) << 1) | (p >>> 31)) + ((s / TWO32) | 0)) | 0;
  cl = s | 0;
  // b = (b ^ c) turned right by 24 bits.
  x = bl ^ cl;
  bh ^= ch;
  bl = (x >>> 24) | (bh << 8);
  bh = (bh >>> 24) | (x << 8);
  p = Math.imul(al, bl);
  s = (al >>> 0) + (bl >>> 0) + ((p << 1) >>> 0);
  ah = (ah + bh + ((mulHi(al, bl) << 1) | (p >>> 31)) + ((s / TWO32) | 0)) | 0;
  al = s | 0;
  // d = (d ^ a) turned right by 16 bits.
  x = dl ^ al;
  dh ^= ah;
  dl = (x >>> 16) | (dh << 16);
  dh = (dh >>> 16) | (x << 16);
  p = Math.imul(cl, dl);
  s = (cl >>> 0) + (dl >>> 0) + ((p << 1) >>> 0);
  ch = (ch + dh + ((mulHi(cl, dl) << 1) | (p >>> 31)) + ((s / TWO32) | 0)) | 0;
  cl = s | 0;
  // b = (b ^ c) turned right by 63 bits, which is left by one.
  x = bl ^ cl;
  bh ^= ch;
  z[a] = al;
  z[a + 1] = ah;
  z[b] = (x << 1) | (bh >>> 31);
  z[b + 1] = (bh << 1) | (x >>> 31);
  z[c] = cl;
  z[c + 1] = ch;
  z[d] = dl;
  z[d + 1] = dh;
}

// The block being permuted. One for the whole module: compress() is done with it before anything else can run.
const Z = new Int32Array(256);

/**
 * Argon2's compression G: the block at `cur` becomes G(prev, ref), XORed onto what it held when `xor` (every pass after the first).
 * `cur` may be `ref`, never `prev`.
 */
function compress(mem, prev, ref, cur, xor) {
  const z = Z;
  if (xor) {
    for (let i = 0; i < 256; i++) {
      const r = mem[prev + i] ^ mem[ref + i];
      z[i] = r;
      mem[cur + i] ^= r;
    }
  } else {
    for (let i = 0; i < 256; i++) {
      const r = mem[prev + i] ^ mem[ref + i];
      z[i] = r;
      mem[cur + i] = r;
    }
  }
  // The permutation P on each of the eight rows of sixteen words, then on each of the eight columns of pairs of words.
  for (let o = 0; o < 256; o += 32) {
    gb(z, o, o + 8, o + 16, o + 24);
    gb(z, o + 2, o + 10, o + 18, o + 26);
    gb(z, o + 4, o + 12, o + 20, o + 28);
    gb(z, o + 6, o + 14, o + 22, o + 30);
    gb(z, o, o + 10, o + 20, o + 30);
    gb(z, o + 2, o + 12, o + 22, o + 24);
    gb(z, o + 4, o + 14, o + 16, o + 26);
    gb(z, o + 6, o + 8, o + 18, o + 28);
  }
  for (let o = 0; o < 32; o += 4) {
    gb(z, o, o + 64, o + 128, o + 192);
    gb(z, o + 2, o + 66, o + 130, o + 194);
    gb(z, o + 32, o + 96, o + 160, o + 224);
    gb(z, o + 34, o + 98, o + 162, o + 226);
    gb(z, o, o + 66, o + 160, o + 226);
    gb(z, o + 2, o + 96, o + 162, o + 192);
    gb(z, o + 32, o + 98, o + 128, o + 194);
    gb(z, o + 34, o + 64, o + 130, o + 224);
  }
  for (let i = 0; i < 256; i++) mem[cur + i] ^= z[i];
}

/**
 * The next 128 addresses of a segment whose blocks are chosen without looking at the memory (RFC 9106 §3.4.1.2).
 * Three blocks after the lanes serve it: one of zeros at `spare`, then the counter block, then the addresses.
 */
function nextAddresses(mem, spare) {
  mem[spare + 256 + 12]++;
  compress(mem, spare, spare + 256, spare + 512, false);
  compress(mem, spare, spare + 512, spare + 512, false);
}

/** Sets a segment's counter block, and its first addresses where the segment starts at its third block. `c` is the shape of the memory. */
function beginSegment(mem, c, pass, slice, lane) {
  if (pass > 0 || slice > 1) return;
  const input = c.spare + 256;
  mem.fill(0, input, input + 256);
  mem[input] = pass;
  mem[input + 2] = lane;
  mem[input + 4] = slice;
  mem[input + 6] = c.blocks;
  mem[input + 8] = c.passes;
  mem[input + 10] = 2;
  if (slice === 0) nextAddresses(mem, c.spare);
}

/**
 * Fills the blocks `from` up to `to` of one segment: a quarter of a lane, in one pass. Argon2id picks the block to mix in
 * from a counter in the first half of the first pass, and from the block just written everywhere else.
 */
function fillSegment(mem, c, pass, slice, lane, from, to) {
  const { lanes, segLen, laneLen, spare } = c;
  const fromCounter = pass === 0 && slice < 2;
  const addresses = spare + 512;
  // The blocks a block may refer to: those written before this segment, of this pass or the one before.
  const before = pass === 0 ? slice * segLen : laneLen - segLen;
  const start = pass === 0 || slice === 3 ? 0 : (slice + 1) * segLen;
  const first = lane * laneLen;
  let cur = first + slice * segLen + from;
  let prev = cur === first ? first + laneLen - 1 : cur - 1;
  for (let i = from; i < to; i++, prev = cur++) {
    let j1;
    let j2;
    if (fromCounter) {
      if ((i & 127) === 0) nextAddresses(mem, spare);
      j1 = mem[addresses + (i & 127) * 2];
      j2 = mem[addresses + (i & 127) * 2 + 1];
    } else {
      j1 = mem[prev * 256];
      j2 = mem[prev * 256 + 1];
    }
    // The first segment of all knows no other lane yet. In another lane the segment being written is out of reach, and
    // so is the block before it while its own first block is written; in this lane, everything up to the block before.
    const refLane = pass === 0 && slice === 0 ? lane : j2 % lanes;
    const area = before + (refLane === lane ? i - 1 : i === 0 ? -1 : 0);
    const far = mulHi(area, mulHi(j1, j1) >>> 0) >>> 0;
    const ref = refLane * laneLen + ((start + area - 1 - far) % laneLen);
    compress(mem, prev * 256, ref * 256, cur * 256, pass > 0);
  }
}

// How many blocks are filled at a stretch, and after how many milliseconds of them the page gets a turn.
const STRETCH = 256;
const TURN_MS = 30;

/**
 * Argon2id of a password: `m` KiB of memory, `t` passes over it, `p` lanes (filled one after another here, which gives the
 * same bytes as side by side). The page gets a turn every few milliseconds, and `onProgress` hears how far it is, 0 to 1.
 * @param {{ password: Uint8Array, salt: Uint8Array, m: number, t: number, p: number, length?: number, onProgress?: (done: number) => void }} o
 * @returns {Promise<Uint8Array>}
 */
export async function argon2id(o) {
  const { password, salt, m, t, p, length = 32, onProgress } = o;
  if (!(password instanceof Uint8Array) || !(salt instanceof Uint8Array)) throw new TypeError("argon2id: the password and the salt are Uint8Arrays.");
  const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (!whole(p, 1, 0xffffff)) throw new RangeError("argon2id: p is 1 lane or more.");
  if (!whole(t, 1, 0xffffffff)) throw new RangeError("argon2id: t is 1 pass or more.");
  if (!whole(m, 8 * p, 0x7fffff)) throw new RangeError("argon2id: m is at least 8 KiB a lane, and less than 8 GiB.");
  if (!whole(length, 4, 1024)) throw new RangeError("argon2id: the length is 4 to 1024 bytes.");

  // Every lane is four segments of the same length, so the memory is m rounded down to a multiple of 4p blocks.
  const segLen = Math.floor(m / (4 * p));
  const laneLen = segLen * 4;
  const blocks = laneLen * p;
  const c = { lanes: p, passes: t, segLen, laneLen, blocks, spare: blocks * 256 };
  const mem = new Uint32Array((blocks + 3) * 256);

  // H0: everything that goes in, each field after its length. The two empty ones at the end are the key and the associated data.
  const fields = new Uint8Array(40 + password.length + salt.length);
  [p, length, m, t, 0x13, 2, password.length].forEach((n, i) => putLe32(fields, i * 4, n));
  fields.set(password, 28);
  putLe32(fields, 28 + password.length, salt.length);
  fields.set(salt, 32 + password.length);
  const seed = new Uint8Array(72);
  seed.set(blake2b(fields, 64));
  fields.fill(0);

  // The first two blocks of each lane come from H0, the number of the block and the number of the lane.
  for (let lane = 0; lane < p; lane++) {
    for (let j = 0; j < 2; j++) {
      putLe32(seed, 64, j);
      putLe32(seed, 68, lane);
      const bytes = longHash(seed, 1024);
      const at = (lane * laneLen + j) * 256;
      for (let i = 0; i < 256; i++) mem[at + i] = getLe32(bytes, i * 4);
    }
  }
  seed.fill(0);

  const total = t * blocks;
  let done = 0;
  let turn = Date.now();
  for (let pass = 0; pass < t; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      for (let lane = 0; lane < p; lane++) {
        beginSegment(mem, c, pass, slice, lane);
        for (let from = pass === 0 && slice === 0 ? 2 : 0, to; from < segLen; from = to) {
          to = Math.min(segLen, from + STRETCH);
          fillSegment(mem, c, pass, slice, lane, from, to);
          if (Date.now() - turn < TURN_MS) continue;
          if (onProgress) onProgress((done + to) / total);
          await new Promise((resolve) => setTimeout(resolve, 0));
          turn = Date.now();
        }
        done += segLen;
      }
    }
  }

  // The answer is the hash of the last blocks of all lanes, XORed together. The memory held the password's trace: it is wiped.
  const last = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) {
    let word = 0;
    for (let lane = 0; lane < p; lane++) word ^= mem[((lane + 1) * laneLen - 1) * 256 + i];
    putLe32(last, i * 4, word);
  }
  mem.fill(0);
  Z.fill(0);
  const out = longHash(last, length);
  last.fill(0);
  if (onProgress) onProgress(1);
  return out;
}
