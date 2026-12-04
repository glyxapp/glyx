// node --test test/sync-web/kdf.test.mjs
// The sign-in page of glyx-sync makes the same key from a password as Glyx does (src-tauri/src/svc/sync/crypto.rs
// `password_keys`): SHA-256, HMAC and HKDF against Node's own, and the key against one the Rust side made.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, hkdfSync } from "node:crypto";
import { authKey, b64, derive, hmac, sha256, unb64 } from "../../src-tauri/crates/sync-server/web/kdf.js";

const bytes = (n, seed = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);
const hex = (b) => Buffer.from(b).toString("hex");

test("SHA-256 and HMAC-SHA256 are Node's, at every length around a block's end", () => {
  for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
    assert.equal(hex(sha256(bytes(n))), createHash("sha256").update(bytes(n)).digest("hex"), `sha256 of ${n} bytes`);
  }
  for (const k of [0, 1, 32, 64, 65, 200]) {
    assert.equal(hex(hmac(bytes(k, 3), bytes(77))), createHmac("sha256", bytes(k, 3)).update(bytes(77)).digest("hex"), `hmac with a key of ${k} bytes`);
  }
});

test("a key for one purpose is HKDF-SHA256 with Glyx's salt", () => {
  for (const info of ["auth", "wrap"]) {
    const want = Buffer.from(hkdfSync("sha256", bytes(32), "glyx-sync-1", info, 32)).toString("hex");
    assert.equal(hex(derive(bytes(32), info)), want, info);
  }
  assert.notEqual(hex(derive(bytes(32), "auth")), hex(derive(bytes(32), "wrap")));
  assert.deepEqual([...unb64(b64(bytes(40)))], [...bytes(40)]);
});

test("the key a login is checked by is the one Glyx makes from the same password, salt and costs", async () => {
  // The same constant is asserted of src-tauri's `password_keys("correct horse battery", Kdf { m: 256, t: 1, p: 1,
  // salt: 00..0f })` in svc/sync/crypto.rs: the two sides make one key.
  const kdf = { alg: "argon2id", salt: b64(Uint8Array.from({ length: 16 }, (_, i) => i)), m: 256, t: 1, p: 1 };
  const low = { m: 256, t: 1 };
  const seen = [];
  const key = await authKey("correct horse battery", kdf, (done) => seen.push(done), low);
  assert.equal(hex(key), "816f26387ad20aeb29710f4c2446742b5bdde4e4225a2b821f15fb1debad1bda");
  assert.equal(seen.at(-1), 1);
  // The same again gives the same; another password, another key.
  assert.equal(hex(await authKey("correct horse battery", kdf, undefined, low)), hex(key));
  assert.notEqual(hex(await authKey("correct horse batterz", kdf, undefined, low)), hex(key));
  // Costs below what Glyx asks for are refused: a server that names them would get a key it can guess the password from.
  await assert.rejects(authKey("correct horse battery", kdf), /weaker/);
  await assert.rejects(authKey("x", { ...kdf, alg: "pbkdf2" }, undefined, low), /does not know/);
  await assert.rejects(authKey("x", { ...kdf, salt: b64(new Uint8Array(4)) }, undefined, low), /salt/);
});
