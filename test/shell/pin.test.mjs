// node --test test/shell/pin.test.mjs
// Glyx's PIN for an app's lock (src/pin.js): the shell asks for it, never the page. A PIN a page
// put in a call is taken out; a lock call that says `with: "pin"` waits for the shell's dialog
// and goes on with it; one that sets a PIN asks for it twice, and for the old one to open first.
import test from "node:test";
import assert from "node:assert/strict";
import { clean, pinAsk, withPins, pinProblem } from "../../src/pin.js";
import { dialog } from "../../src/screen-calls.js";

const call = (method, args) => ({ glyx: 1, id: 7, method, args });

test("a page's own PIN never goes on, in any call", () => {
  const m = call("lock.unlock", { with: "pin", pinCode: "123456", newPinCode: "x" });
  assert.deepEqual(clean(m).args, { with: "pin" });
  assert.deepEqual(clean(call("otp.codes", { pinCode: "1" })).args, {});
  const plain = call("lock.status", null);
  assert.equal(clean(plain), plain, "a call with none is left as it is");
});

test("what a lock call needs of the user", () => {
  assert.deepEqual(pinAsk(call("lock.unlock", { with: "pin" })), { kind: "enter" });
  assert.deepEqual(pinAsk(call("lock.reveal", { item: "a", with: "pin" })), { kind: "enter" });
  assert.deepEqual(pinAsk(call("lock.guard", { item: "a", on: true, with: "pin" })), { kind: "enter" });
  assert.equal(pinAsk(call("lock.unlock", { with: "hello" })), null, "Windows Hello draws its own");
  assert.equal(pinAsk(call("lock.unlock", {})), null);
  assert.deepEqual(pinAsk(call("lock.setup", { pin: "set" })), { kind: "new", current: false }, "a first PIN");
  assert.deepEqual(pinAsk(call("lock.setup", { pin: "set", with: "pin" })), { kind: "new", current: true }, "a new one, the old one first");
  assert.deepEqual(pinAsk(call("lock.setup", { pin: "set", with: "hello" })), { kind: "new", current: false });
  assert.equal(pinAsk(call("otp.add", { with: "pin" })), null, "only the lock's calls");
  assert.deepEqual(withPins(call("lock.unlock", { with: "pin", pinCode: "page" }), { pinCode: "shell" }).args, { with: "pin", pinCode: "shell" });
});

test("a new PIN is 6 to 32 characters, typed the same twice", () => {
  assert.match(pinProblem("12345", "12345"), /6 to 32/);
  assert.match(pinProblem("123456", "123457"), /not the same/);
  assert.equal(pinProblem("123456", "123456"), "");
  assert.equal(pinProblem("mật khẩu dài", "mật khẩu dài"), "");
});

test("a mini app's window asks for the PIN itself and makes the call with it", async () => {
  const limits = { limited() {}, once: (_, f) => f() };
  let asked = null;
  const ui = { pin: async (need) => ((asked = need), { pinCode: "246810" }) };
  const r = await dialog(call("lock.unlock", { with: "pin" }), ui, limits);
  assert.deepEqual(asked, { kind: "enter" });
  assert.deepEqual(r.call.args, { with: "pin", pinCode: "246810" });
  const no = await dialog(call("lock.unlock", { with: "pin" }), { pin: async () => null }, limits);
  assert.equal(no.ok, false);
  assert.equal(no.error.code, "CANCELLED");
  assert.equal(await dialog(call("lock.unlock", { with: "hello" }), ui, limits), null, "Windows Hello: nothing for the window to ask");
});
