// node --test test/sync-web/argon2id.test.mjs
// The sign-in page's Argon2id (src-tauri/crates/sync-server/web/argon2id.js) against the Rust crate Glyx itself stretches a
// password with: every expected value below was printed by argon2 0.5.3 (Algorithm::Argon2id, Version::V0x13,
// hash_password_into), and the BLAKE2b ones by blake2 0.10.6. GLYX_SLOW=1 also runs 64 MiB in 3 passes and says how long it took.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { argon2id, blake2b } from "../../src-tauri/crates/sync-server/web/argon2id.js";

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const utf8 = (text) => new TextEncoder().encode(text);

// The bytes 00 01 … 0f, and a password that is not ASCII: 17 bytes of UTF-8.
const SALT = Uint8Array.from({ length: 16 }, (_, i) => i);
const PASSWORD = utf8("password");
const VIET = utf8("mật khẩu dài");

const VECTORS = [
  { name: "the least memory: 8 KiB, 1 pass, 1 lane", password: PASSWORD, salt: SALT, m: 8, t: 1, p: 1, length: 32,
    out: "3a008963c65f7ffa7331a90babd1fd17ea9f03bd05356b857ceb43f7b7080adc" },
  { name: "4 lanes of the least memory, 3 passes, a password that is not ASCII", password: VIET, salt: SALT, m: 32, t: 3, p: 4, length: 32,
    out: "7221496c488ed18ec148bb7b967abbcd6bb5513d9b4663445ec1a8ef3b74f465" },
  { name: "what Glyx's test builds ask for: 256 KiB, 1 pass, 1 lane", password: PASSWORD, salt: SALT, m: 256, t: 1, p: 1, length: 32,
    out: "371f8f38470f858bcb8253be2b5efb3c8254db33e0498b644aab1e8acad7071a" },
  { name: "1 MiB, 2 passes, 2 lanes, 64 bytes out", password: VIET, salt: utf8("0123456789abcdef"), m: 1024, t: 2, p: 2, length: 64,
    out: "ea700ad1cf3857f77bd3118826b0e4b8a257be26d06e229bf7fe9269ff059c2ee58ceaf052de95eeac4e266f9a2558332f999bcde0ced07647075c8493e6facd" },
  { name: "100 bytes out, a chain of hashes", password: PASSWORD, salt: SALT, m: 64, t: 2, p: 1, length: 100,
    out: "d13c3789d65f67f34e11cdd0f9008d513cef028714f9690db4c6d471dbd2c3d2e50b99e3aa22235b7b0c94a56f43d57b19c5a94f7c420f380848180250f60094"
      + "89ba2eb569a5b41cfae1c51ddd3869c8488c355898dd2736c886ea48ebb464e78c877867" },
  { name: "the shortest answer, 4 bytes, and a salt of 8", password: PASSWORD, salt: utf8("saltsalt"), m: 8, t: 1, p: 1, length: 4, out: "176b8b8b" },
  { name: "65 bytes out, one more than a single hash gives", password: PASSWORD, salt: SALT, m: 16, t: 1, p: 2, length: 65,
    out: "6a3fd9d7cc512b72323fde0b19e56baec499151049a0e076dfda01cd255a5c79f2067fc201767140b5f30dc0eaaf55f9b278314e617c1f8f3f5ac1c9136c8d7409" },
  { name: "2 MiB in one lane: segments longer than a block of addresses", password: PASSWORD, salt: SALT, m: 2048, t: 1, p: 1, length: 32,
    out: "1019b461704cc957c287dcb7a727c7f103663805f1c2f09d290c7ed9618c4a0d" },
  { name: "memory that is not a multiple of the lanes: 1027 KiB, 3 passes, 8 lanes, 96 bytes out", password: VIET, salt: SALT, m: 1027, t: 3, p: 8, length: 96,
    out: "317c656bc670ec52d16b781c8271916054d7d8910002b4eaa08052c6f53ddb1d83d20d39d6377305a0f9a6100ad8dd7e1ef0eb0fe1d51181cf16dcb67a666c00"
      + "1d74c302ef15e22ed83e011ad8a200c13470d1840f05119a9edd01454972a1ec" },
];

// 1024 bytes out of an empty password, 67 KiB in 3 lanes, 2 passes: too long to write here, so its two ends are kept, and
// the BLAKE2b-512 of the whole of it, which Node's own BLAKE2b works out again here.
const LONGEST = {
  head: "e800b1dbc1c80f0bfb2e926158ddf5e1637f6d129d52e446f4543b8686694ba9",
  tail: "5a1a5c2a52daff9ac66df422482f3510f2887942233759c147f99b53e40e8618",
  digest: "8ba01afcdd1981f8978f0107b3cc68a1c6815a03fdc56dcf5f291175405d2c7094232ae865cd9f27c4ab6b19c895b62a5727386b98aff0c32cc2a340c61bbb0e",
};

test("BLAKE2b-512 agrees with the reference: empty, abc, exactly one block, and more than two", () => {
  assert.equal(hex(blake2b(new Uint8Array(0), 64)),
    "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce");
  assert.equal(hex(blake2b(utf8("abc"), 64)),
    "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923");
  assert.equal(hex(blake2b(Uint8Array.from({ length: 128 }, (_, i) => i), 64)),
    "2319e3789c47e2daa5fe807f61bec2a1a6537fa03f19ff32e87eecbfd64b7e0e8ccff439ac333b040f19b0c4ddd11a61e24ac1fe0f10a039806c5dcc0da3d115");
  assert.equal(hex(blake2b(Uint8Array.from({ length: 300 }, (_, i) => i % 251), 64)),
    "3a482b7748b0bdc43c3d00c080890c10e57a9aa5618f78b86067eb7eaae4942acd96d827accbc16958364ae5b0df6105bbd3b15445092eba1137b5f69c1070f1");
  assert.throws(() => blake2b(utf8("abc"), 65), RangeError);
  assert.throws(() => blake2b("abc", 64), TypeError);
});

test("BLAKE2b-512 agrees with Node's at every length around the ends of its blocks", () => {
  for (const length of [1, 63, 64, 111, 112, 127, 129, 255, 256, 257, 1000, 1024, 1028]) {
    const input = Uint8Array.from({ length }, (_, i) => (i * 7 + length) & 255);
    assert.equal(hex(blake2b(input, 64)), createHash("blake2b512").update(input).digest("hex"), `${length} bytes`);
  }
});

for (const v of VECTORS) {
  test(`Argon2id agrees with the Rust crate: ${v.name}`, async () => {
    const { password, salt, m, t, p, length } = v;
    assert.equal(hex(await argon2id({ password, salt, m, t, p, length })), v.out);
  });
}

test("Argon2id agrees with the Rust crate: 1024 bytes out, the longest, of an empty password", async () => {
  const out = await argon2id({ password: new Uint8Array(0), salt: SALT, m: 67, t: 2, p: 3, length: 1024 });
  assert.equal(out.length, 1024);
  assert.equal(hex(out.subarray(0, 32)), LONGEST.head);
  assert.equal(hex(out.subarray(992)), LONGEST.tail);
  assert.equal(createHash("blake2b512").update(out).digest("hex"), LONGEST.digest);
});

test("the length is 32 bytes when none is named, and the inputs are left as they were", async () => {
  const password = PASSWORD.slice();
  const salt = SALT.slice();
  const out = await argon2id({ password, salt, m: 256, t: 1, p: 1 });
  assert.equal(hex(out), VECTORS[2].out);
  assert.deepEqual([password, salt], [PASSWORD, SALT]);
});

test("two at once do not disturb each other, and each hears its progress rise to 1", async () => {
  const heard = [[], []];
  // 8 MiB each: long enough for both to give the page a turn, so their blocks are filled in turns.
  const [a, b] = await Promise.all([
    argon2id({ password: PASSWORD, salt: SALT, m: 8192, t: 2, p: 1, onProgress: (done) => heard[0].push(done) }),
    argon2id({ password: VIET, salt: SALT, m: 8192, t: 2, p: 2, onProgress: (done) => heard[1].push(done) }),
  ]);
  assert.equal(hex(a), "937638fd13ac494fa6fd1cc6b6e8006c577546db9fc516ecfd8dd6a982b1c2eb");
  assert.equal(hex(b), "72208f1d37996cc0ff35ae5eefd314100df41d738cf0aa033fc47c8df8e11989");
  for (const steps of heard) {
    assert.equal(steps.at(-1), 1);
    assert.ok(steps.every((done, i) => done > 0 && done <= 1 && (i === 0 || done >= steps[i - 1])), `progress goes up: ${steps.join(" ")}`);
  }
});

test("costs outside what Argon2 allows are refused before any memory is taken", async () => {
  const ok = { password: PASSWORD, salt: SALT, m: 8, t: 1, p: 1 };
  for (const bad of [{ m: 7 }, { m: 15, p: 2 }, { m: 8.5 }, { t: 0 }, { p: 0 }, { length: 3 }, { length: 1025 }, { m: 2 ** 23 }]) {
    await assert.rejects(argon2id({ ...ok, ...bad }), RangeError, JSON.stringify(bad));
  }
  await assert.rejects(argon2id({ ...ok, password: "password" }), TypeError);
  await assert.rejects(argon2id({ ...ok, salt: [...SALT] }), TypeError);
});

test("64 MiB in 3 passes, what Glyx asks of an account's password (GLYX_SLOW=1)", { skip: process.env.GLYX_SLOW !== "1" }, async (t) => {
  const start = performance.now();
  const out = await argon2id({ password: VIET, salt: SALT, m: 65536, t: 3, p: 1, length: 32 });
  t.diagnostic(`Argon2id, 64 MiB, 3 passes, 1 lane: ${Math.round(performance.now() - start)} ms`);
  assert.equal(hex(out), "db0ef1e74e9206515ce8a9b9b1205cb001c832942603bb3e4341efef360610eb");
});
