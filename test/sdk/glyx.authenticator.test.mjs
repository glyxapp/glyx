// node --test test/sdk/glyx.authenticator.test.mjs
// Authenticator (plugins/glyx.authenticator): the card and the app's screen run, the accounts
// come from host.otp and never with a secret, codes read in two halves, the filter finds by
// issuer or name. The codes themselves are the host's, tested in src-tauri/src/svc/otp/tests.rs.
import test from "node:test";
import assert from "node:assert";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "plugins/glyx.authenticator";

test("the card and the screen run, and a page gets names and codes, never a secret", async () => {
  for (const mode of ["card", "panel"]) {
    const p = await mockHost(DIR, { mode });
    await p.host.otp.add({ link: "otpauth://totp/GitHub:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub" });
    await p.host.otp.add({ issuer: "Google", label: "", secret: "gezd gnbv gy3t qojq", digits: 8 });
    await p.run("Otp.load()");
    await p.settle();
    const list = JSON.parse(p.run("JSON.stringify(Otp.accounts)"));
    assert.deepEqual(list.map((a) => [a.issuer, a.label, a.digits]), [["GitHub", "me@example.com", 6], ["Google", "", 8]], mode);
    assert.ok(list.every((a) => /^\d+$/.test(a.code) && a.code.length === a.digits && a.until > Date.now() / 1000), mode);
    assert.ok(!JSON.stringify(list).includes("JBSWY3DP"), "no secret reaches the page");
    assert.ok(!p.posts.some((m) => m.type === "status" && m.status === "error"), `${mode}: no error`);
  }
});

test("the same key twice is one account", async () => {
  const p = await mockHost(DIR);
  await p.host.otp.add({ issuer: "A", secret: "JBSWY3DPEHPK3PXP" });
  const again = await p.host.otp.add({ issuer: "B", secret: "JBSWY3DPEHPK3PXP" });
  assert.equal(again.added.length, 0);
  assert.deepEqual(again.duplicates.map((d) => d.issuer), ["B"]);
});

test("codes are read in two halves, and the filter finds every word", async () => {
  const p = await mockHost(DIR);
  assert.equal(p.run('Otp.spaced("123456")'), "123 456");
  assert.equal(p.run('Otp.spaced("12345678")'), "1234 5678");
  assert.equal(p.run('Otp.spaced("1234567")'), "123 4567");
  const found = p.run(`JSON.stringify(Otp.filter([{ issuer: "GitHub", label: "work" }, { issuer: "GitLab", label: "home" }, { issuer: "Google", label: "work" }], "g work"))`);
  assert.deepEqual(JSON.parse(found).map((a) => a.issuer), ["GitHub", "Google"]);
});

test("the app's lock and a code's own lock are apart: a reveal shows that code and nothing else", async () => {
  const p = await mockHost(DIR, { mode: "panel" });
  await p.host.otp.add({ issuer: "Bank", secret: "JBSWY3DPEHPK3PXP" });
  await p.host.otp.add({ issuer: "Mail", secret: "GEZDGNBVGY3TQOJQ" });
  const codes = async () => (await p.host.otp.codes()).accounts.map((a) => [a.issuer, a.code !== null, a.guard]);
  const bank = (await p.host.otp.codes()).accounts[0].id;
  await p.host.lock.guard({ item: bank, on: true });
  assert.deepEqual(await codes(), [["Bank", false, true], ["Mail", true, false]], "its own lock, the app's off");
  await p.host.lock.reveal({ item: bank });
  assert.deepEqual(await codes(), [["Bank", true, true], ["Mail", true, false]], "revealed");
  await p.host.lock.setup({ on: true, autoLock: 5 });
  await p.host.lock.lock();
  assert.deepEqual(await codes(), [["Bank", false, true], ["Mail", false, false]], "both closed");
  await p.host.lock.reveal({ item: bank });
  assert.deepEqual(await codes(), [["Bank", true, true], ["Mail", false, false]], "a reveal opens that code, not the app");
  await p.host.lock.lock();
  await p.host.lock.unlock();
  assert.deepEqual(await codes(), [["Bank", false, true], ["Mail", true, false]], "the app open does not show a code under its own lock");
  await p.host.otp.remove({ id: bank });
  assert.deepEqual((await p.host.lock.status()).items, [], "an account's lock goes with it");
  assert.ok(p.said.some(([k]) => k === "Windows Hello"), "Windows Hello was asked");
  await p.run("Otp.load()");
  await p.settle();
  assert.ok(!p.posts.some((m) => m.type === "status" && m.status === "error"));
});

test("an error is said as what happened and what to do next, the host's words kept for the tooltip", async () => {
  for (const [locale, words] of [["en-US", /not a secret key.*A–Z/], ["vi-VN", /không phải khoá bí mật/i]]) {
    const p = await mockHost(DIR, { locale });
    const text = p.run('Otp.errorText(new Error("the secret is not base32 (letters A to Z and digits 2 to 7)"))');
    assert.match(text, words, locale);
    assert.equal(p.run('Otp.errorDetail(new Error("boom"))'), "boom");
    // One the page does not know says what could not be done, not the host's raw message.
    assert.equal(p.run('Otp.errorText(new Error("boom"), "Could not move")'), "Could not move");
    assert.doesNotMatch(p.run('Otp.errorText(new Error("boom"))'), /boom/);
    assert.match(p.run('Otp.errorText(new Error("at most 200 accounts"))'), /200/);
  }
});
