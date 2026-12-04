// From a password to the key an account signs in by, as Glyx makes it (src-tauri/src/svc/sync/crypto.rs `password_keys`):
// Argon2id with the account's salt and costs, then HKDF-SHA256 for the purpose "auth". The server keeps a hash of that key
// and never sees the password. SHA-256 is written out here because a page served over plain http on a home network has no
// crypto.subtle.

import { argon2id } from "./argon2id.js";

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x, n) => (x >>> n) | (x << (32 - n));

/** SHA-256 of `bytes`, 32 bytes. */
export function sha256(bytes) {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  // The message, a 1 bit, zeros, then its length in bits as 64 bits, to a whole number of 64-byte blocks.
  const padded = new Uint8Array((((bytes.length + 8) >> 6) + 1) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(padded.length - 4, (bytes.length << 3) >>> 0);
  const w = new Uint32Array(64);
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [hh, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out = new Uint8Array(32);
  h.forEach((x, i) => new DataView(out.buffer).setUint32(i * 4, x));
  return out;
}

const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** HMAC-SHA256 (RFC 2104). */
export function hmac(key, message) {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  return sha256(join(k.map((b) => b ^ 0x5c), sha256(join(k.map((b) => b ^ 0x36), message))));
}

const utf8 = (text) => new TextEncoder().encode(text);

/** HKDF-SHA256 (RFC 5869) of `key` for one purpose, 32 bytes: Glyx's `derive`, with its salt. */
export function derive(key, info) {
  const prk = hmac(utf8("glyx-sync-1"), key);
  return hmac(prk, join(utf8(info), new Uint8Array([1])));
}

export const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
export const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The least a password is stretched with: what Glyx itself asks for. A server that names less is not signed in to. */
export const FLOOR = { m: 64 * 1024, t: 3 };

/**
 * The key the server checks the login by, from the password and the account's `kdf` ({ alg, salt, m, t, p }, as the
 * server gives it). Throws when the costs are not ones Glyx would take.
 */
export async function authKey(password, kdf, onProgress, floor = FLOOR) {
  if (!kdf || kdf.alg !== "argon2id" || !(kdf.p >= 1 && kdf.p <= 8) || !(kdf.t <= 16) || !(kdf.m <= 1024 * 1024)) {
    throw new Error("This account's password is stretched in a way this page does not know.");
  }
  if (kdf.m < floor.m || kdf.t < floor.t) throw new Error("This server asks for a weaker stretching of the password than Glyx allows. Do not sign in to it.");
  const salt = unb64(kdf.salt);
  if (salt.length < 8) throw new Error("The account's salt is damaged.");
  const master = await argon2id({ password: utf8(password), salt, m: kdf.m, t: kdf.t, p: kdf.p, length: 32, onProgress });
  return derive(master, "auth");
}
