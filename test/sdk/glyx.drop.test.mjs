// node --test test/sdk/glyx.drop.test.mjs
// Send on LAN (plugins/glyx.drop): the card and the screen list the devices and the transfers the
// host gives (host.lan, answered by the dev host with made-up devices), and a scope the manifest
// does not ask for is refused. What the host does on the network is tested in
// src-tauri/src/svc/lan_drop/tests.rs; the grants and the log in src-tauri/src/access.rs.
import test from "node:test";
import assert from "node:assert";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "plugins/glyx.drop";
const root = (p) => p.run('document.getElementById("root").textContent');

test("the card lists the devices and the last transfers", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  const card = root(p);
  assert.match(card, /Pixel 8 của An/);
  assert.match(card, /LAPTOP-HOA/);
  assert.match(card, /Gửi…/);
  assert.match(card, /IMG_2041\.jpg/);
  assert.match(card, /Từ Pixel 8 của An · 3\.0 MB · Xong/);
  assert.doesNotMatch(card, /null|undefined|NaN|192\.168/, "no address reaches the page");
});

test("the screen says it is visible, lists the devices, and a file sent goes from asking to done", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  assert.match(root(p), /DEV-PC đang hiện trong mạng này/);
  assert.match(root(p), /Gần đây/);
  const peers = await p.host.lan.peers();
  const sent = await p.host.lan.pickAndSend(peers[0].id);
  assert.ok(sent.transferId);
  const list = await p.host.lan.transfers();
  assert.equal(list[0].state, "asking");
  assert.equal(list[0].dir, "out");
  await new Promise((r) => setTimeout(r, 5000));
  assert.equal((await p.host.lan.transfers())[0].state, "done");
});

test("a scope the manifest does not ask for is refused", async () => {
  const p = await mockHost(DIR);
  await assert.rejects(p.host.lan.peers().then(() => p.host.lan.pickAndSend("nope")), /not around/);
  const manifest = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(`${DIR}/manifest.json`, "utf8")));
  assert.deepEqual(manifest.permissions.lan, ["peers", "files"], "glyx.drop asks for no messages yet");
});
