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

test("the card lists the devices, each with its latest news", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  const card = root(p);
  assert.match(card, /Pixel 8 của An/);
  assert.match(card, /LAPTOP-HOA/);
  assert.match(card, /Gửi…/);
  // The file received from the phone is its latest news, and it is unread.
  assert.match(card, /Pixel 8 của An1IMG_2041\.jpg/);
  assert.match(card, /iPadVắng · thấy/);
  assert.doesNotMatch(card, /null|undefined|NaN|192\.168/, "no address reaches the page");
});

test("the screen says it is visible, lists the devices, and a file sent goes from asking to done", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  assert.match(p.run('document.querySelector(".status").textContent'), /DEV-PC đang hiện trong mạng này/);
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (p, text) => p.run(`{ const i = document.querySelector(".input"); i.value = ${JSON.stringify(text)}; document.querySelector(".composer").requestSubmit(); }`);
const pick = (p, name) => p.run(`[...document.querySelectorAll(".side button")].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`);
const thread = (p) => p.run('document.querySelector(".thread").textContent');

test("text to a phone goes, shows as delivered, and its answer comes into the conversation", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  // The phone is picked first (no paired computer yet): a text, as LocalSend takes it.
  assert.match(p.run('document.querySelector(".input").placeholder'), /Tin nhắn tới Pixel 8 của An/);
  assert.match(root(p), /LocalSend nhận đây là một tin nhắn/);
  say(p, "Chào An");
  await p.settle();
  assert.match(thread(p), /Chào An/);
  assert.match(thread(p), /Đã nhận/);
  // The dev host answers a moment later: the page takes it from the inbox, once.
  await wait(1600);
  await p.settle();
  assert.match(thread(p), /Đã nhận: Chào An/);
  const kept = await (await p.host.state("chat", { key: "chat:a1b2c3d4e5f60718", default: [] })).get();
  assert.deepEqual(kept.filter((i) => i.kind === "text").map((i) => [i.dir, i.text]), [["out", "Chào An"], ["in", "Đã nhận: Chào An"]]);
  assert.equal((await p.host.lan.inbox()).length, 0, "taken, not given twice");
});

test("a Glyx computer is paired before it is messaged", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  pick(p, "LAPTOP-HOA");
  await p.settle();
  assert.ok(p.run('document.querySelector(".input").disabled'), "no message before pairing");
  assert.match(root(p), /hai màn hình hiện một mã để so/);
  const pairBtn = 'const b = [...document.querySelectorAll(".conv-head button")].find((b) => b.textContent === "Ghép đôi")';
  assert.ok(p.run(`{ ${pairBtn}; !!b }`));
  p.run(`{ ${pairBtn}; b.click(); }`);
  await wait(300);
  await p.settle();
  assert.match(root(p), /Đã ghép đôi/);
  assert.ok(!p.run('document.querySelector(".input").disabled'));
  assert.match(p.run('document.querySelector(".input").placeholder'), /Nhắn cho LAPTOP-HOA/);
  assert.match(root(p), /Huỷ ghép đôi/);
});

test("a scope the manifest does not ask for is refused", async () => {
  const p = await mockHost(DIR);
  await assert.rejects(p.host.lan.peers().then(() => p.host.lan.pickAndSend("nope")), /not around/);
  const manifest = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(`${DIR}/manifest.json`, "utf8")));
  assert.deepEqual(manifest.permissions.lan, ["peers", "messages", "files"]);
});

test("the palette's send messages a device by name, and says why it cannot", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  const ok = await p.command("send", "pixel: tới chưa?");
  assert.ok(ok.ok !== false, JSON.stringify(ok));
  assert.match(ok.say, /Đã gửi tới Pixel 8 của An/);
  const kept = await (await p.host.state("chat", { key: "chat:a1b2c3d4e5f60718", default: [] })).get();
  assert.equal(kept.at(-1).text, "tới chưa?");
  assert.match((await p.command("send", "LAPTOP-HOA: hi")).say, /ghép đôi với LAPTOP-HOA trước/, "a Glyx computer not paired");
  assert.match((await p.command("send", "máy lạ: hi")).say, /Không có máy nào tên "máy lạ"/);
  assert.match((await p.command("send", "chỉ có chữ")).say, /dấu hai chấm/);
});

test("the card's glance says what is unread, for a pill", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  await p.settle();
  // The file from the phone is unread news: "1", then the line under it.
  const g = p.posts.filter((x) => x.type === "glance").at(-1);
  assert.ok(g, "a glance was set");
  assert.equal(g.text, "1 1 tin mới từ Pixel 8 của An");
});

test("share by link shows the QR, the address and the PIN, and stops", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  const shareBtn = '[...document.querySelectorAll(".g-apphead button")].find((b) => b.textContent.includes("Chia sẻ bằng link"))';
  p.run(`${shareBtn}.click()`);
  await p.settle();
  const panel = p.run('document.querySelector(".sharing").textContent');
  assert.ok(!p.run('document.querySelector(".sharing").hidden'));
  assert.match(panel, /http:\/\/192\.168\.1\.20:53318\//);
  assert.match(panel, /482913/);
  assert.match(panel, /Báo cáo Q4\.pdf · 2\.3 MB/);
  assert.match(panel, /chưa ai tải/);
  assert.match(panel, /đã tải 1 lần/);
  assert.ok(p.run('document.querySelector(".qr svg")'), "a QR code is drawn");
  assert.match(p.run('document.querySelector(".g-apphead").textContent'), /Đang chia sẻ · 2 tệp/);
  p.run('[...document.querySelectorAll(".sharebox button")].find((b) => b.textContent === "Dừng chia sẻ").click()');
  await p.settle();
  assert.match(p.run('document.querySelector(".sharing").textContent'), /Đã dừng/);
  assert.equal((await p.host.lan.shareStatus()).ended, "stopped");
});

test("All files lists every file of every device, with who it went to or came from", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  pick(p, "Tất cả tệp");
  await p.settle();
  const view = p.run('document.querySelector(".allfiles").textContent');
  assert.ok(!p.run('document.querySelector(".allfiles").hidden'));
  assert.match(view, /IMG_2041\.jpg/);
  assert.match(view, /Từ Pixel 8 của An · /);
  assert.match(view, /Mở thư mục/, "a received file opens again from here");
});

test("files dropped on the page go to the host in pieces, then to the device", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  // A File as a drop gives it: a name, a size, slice() to read.
  const file = (name, text) => ({ name, size: text.length, slice: (a, b) => ({ arrayBuffer: async () => new TextEncoder().encode(text.slice(a, b)).buffer }) });
  const seen = [];
  const r = await p.host.lan.sendFiles("a1b2c3d4e5f60718", [file("a.txt", "hello"), file("b.txt", "")], { onProgress: (s, t) => seen.push([s, t]) });
  assert.ok(r.transferId);
  assert.deepEqual(seen, [[5, 5]], "progress by the bytes handed over");
  assert.deepEqual(await p.host.lan.sendFiles("a1b2c3d4e5f60718", []), { cancelled: true });
});

test("sending only, the screen asks Glyx to let others send; receiving, it stops", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN", lanReceive: "off" });
  await p.settle();
  const recv = () => p.run('[document.querySelector(".recv").textContent, document.querySelector(".recv").hidden]');
  assert.match(p.run('document.querySelector(".status").textContent'), /DEV-PC chỉ gửi đi/);
  assert.deepEqual(recv(), ["Cho máy khác gửi tới…", false]);
  // Glyx asks its user (the dev host's says While the app is open); the page only hears the answer.
  p.run('document.querySelector(".recv").click()');
  await p.settle();
  assert.match(p.run('document.querySelector(".status").textContent'), /DEV-PC đang hiện trong mạng này/);
  assert.equal((await p.host.lan.status()).receive, "open");
  assert.deepEqual(recv(), ["Dừng nhận", false]);
  p.run('document.querySelector(".recv").click()');
  await p.settle();
  assert.equal((await p.host.lan.status()).receive, "off");
  assert.deepEqual(recv(), ["Cho máy khác gửi tới…", false]);
});

test("a permission is asked back only when the manifest declares it", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  const list = await p.host.permissions.list();
  assert.deepEqual(list.map((x) => `${x.perm} ${x.scope}`).sort(), ["lan files", "lan messages", "lan peers"]);
  assert.deepEqual(await p.host.permissions.request("lan", "files"), { granted: true });
  // Not in its manifest: only a version that declares it gets it, through the install dialog.
  await assert.rejects(p.host.permissions.request("keys"), { code: "UNDECLARED" });
  assert.ok(p.host.supports("permissions") && p.host.supports("lan.receive"));
});

test("a picture received shows in the conversation, from the host's preview, and opens on a click", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  // The phone's conversation (no paired computer yet, so it is picked first) holds IMG_2041.jpg.
  await p.settle();
  const shown = () => p.run(`[...document.querySelectorAll(".thread .pic")].map((b) => ({ hidden: b.hidden, src: b.querySelector("img").src.slice(0, 22), alt: b.querySelector("img").alt }))`);
  assert.deepEqual(shown(), [{ hidden: false, src: "data:image/png;base64,", alt: "IMG_2041.jpg" }]);
  p.run(`document.querySelector(".thread .pic").click()`);
  await p.settle();
  assert.ok(p.said.some(([k, w]) => k === "lan" && w === "open r0"), "opened with its app");
  // Not a picture by the host's word: nothing shown, no address made up.
  assert.equal(await p.host.lan.preview("nope"), null);
});

const PHONE = "a1b2c3d4e5f60718";
/** A conversation of `n` old texts with the phone, oldest first. */
const full = (n) => ({ states: { [`chat:${PHONE}`]: { rev: 1, epoch: "dev", v: 1, value: Array.from({ length: n }, (_, i) => ({ id: `old-${i}`, dir: "out", kind: "text", text: `old ${i}`, at: 1_700_000_000_000 + i, state: "delivered" })) } } });

test("a full conversation (2000 items) still takes what is sent and what comes back: the oldest go", async () => {
  const MAX = JSON.parse((await import("node:fs")).readFileSync(new URL(`../../${DIR}/manifest.json`, import.meta.url), "utf8")).state.chat.max;
  const store = full(MAX);
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN", store });
  await p.settle();
  // The dev host refuses what is the user's past `max`, as Glyx does: written whole, it would be.
  const h = await p.host.state("chat", { key: `chat:${PHONE}`, default: [] });
  await assert.rejects(h.set([...h.value, { id: "x", text: "x" }]), { code: "QUOTA_EXCEEDED" });
  say(p, "Chào An");
  await p.settle();
  await wait(1600);
  await p.settle();
  const kept = store.states[`chat:${PHONE}`].value;
  assert.equal(kept.length, MAX, "still at most max");
  const added = kept.filter((i) => !i.id.startsWith("old-"));
  assert.deepEqual(added.filter((i) => i.kind === "text").map((i) => [i.dir, i.text]), [["out", "Chào An"], ["in", "Đã nhận: Chào An"]], "the text sent and the one that came back are both kept");
  assert.ok(added.some((i) => i.kind === "file"), "as is the file the phone sent before, written as it ended");
  // As many of the oldest made room, and only they: the rest are there, in their order.
  const old = kept.filter((i) => i.id.startsWith("old-")).map((i) => i.id);
  assert.deepEqual(old, Array.from({ length: MAX - added.length }, (_, i) => `old-${i + added.length}`));
  assert.match(thread(p), /Đã nhận: Chào An/);
});

test("a write the host refuses is not tried again at every redraw, and what came in is kept to write later", async () => {
  // The data folder read-only from the start: the file the phone sent (a transfer that ended) and
  // the answer that comes in cannot be written. A refused write shows, then is taken back, and
  // that change redraws the page: it used to write again at once, refused again, without end.
  let refused = 0;
  const p = await mockHost(DIR, {
    mode: "panel", locale: "vi-VN",
    refuse: (method, args) => (method === "state.ops" && args?.name === "chat" ? (refused++, "READ_ONLY") : null),
  });
  await p.settle();
  await p.host.lan.send(PHONE, { text: "Chào An" });
  await wait(1600);
  await p.settle();
  await wait(500);
  const after = refused;
  assert.ok(after >= 1 && after <= 3, `each tried once, not at every redraw (${after})`);
  await wait(1500);
  assert.equal(refused, after, "and not again within the retry's wait");
  assert.equal((await p.host.lan.inbox()).length, 0, "taken from the host's inbox: the page keeps it now");
});
