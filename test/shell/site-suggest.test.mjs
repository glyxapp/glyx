// node --test test/shell/site-suggest.test.mjs
// The settings form's suggestions for a status page option and a server option
// (src/site-suggest.js): a company's name or site typed where a status page goes and the pages the
// app found (status_find); the servers the app found on this computer and its network
// (server_find), and an address typed without its scheme.
import test from "node:test";
import assert from "node:assert/strict";
import { addressOf, formSuggest, serverSuggest, statusQuery, statusSuggest } from "../../src/site-suggest.js";

const STATUS = { type: "url[]", suggest: "status" };
const SERVER = { type: "url", suggest: "server" };

test("a status page is looked for by a site or a name of three letters or more", () => {
  assert.equal(statusQuery("zoom.us"), "zoom.us");
  assert.equal(statusQuery(" https://www.zoom.us/pricing "), "zoom.us");
  assert.equal(statusQuery("Zoom"), "Zoom");
  assert.equal(statusQuery("monday com"), "monday com");
  for (const not of ["", "zo", "zoom!", "ftp://zoom.us", "a/b"]) assert.equal(statusQuery(not), null, not);
});

test("the pages found are picks; the app is asked once per text; it says when it finds none", async () => {
  const calls = [];
  const answers = { "zoom.us": [{ url: "https://www.zoomstatus.com", title: "Zoom" }], nothing: [], "https://status.claude.com/": [{ url: "https://status.claude.com", title: "Claude" }] };
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    if (args.text === "broken") throw new Error("offline");
    return answers[args.text.toLowerCase()];
  };
  const s = statusSuggest(invoke, "en");
  assert.equal(s.delay("custom", STATUS), 600);
  assert.equal(s.busy("custom", STATUS, "zoom.us"), "Looking for a status page for zoom.us…");
  assert.equal(s.busy("custom", STATUS, "zo"), null);
  assert.deepEqual(await s.find("custom", STATUS, "zoom.us"), [{ label: "Zoom", detail: "https://www.zoomstatus.com", value: "https://www.zoomstatus.com" }]);
  await s.find("custom", STATUS, "ZOOM.US");
  assert.deepEqual(calls, [["status_find", { text: "zoom.us" }]]);
  assert.deepEqual(await s.find("custom", STATUS, "nothing"), [{ label: "No status page found for nothing", note: true }]);
  assert.deepEqual(await s.find("custom", STATUS, "broken"), [{ label: "Could not look for broken", note: true }]);
  // A page's own address typed: nothing to offer instead.
  assert.deepEqual(await s.find("custom", STATUS, "https://status.claude.com/"), []);
  // Other options are not its.
  assert.deepEqual(await s.find("feeds", { type: "url[]", suggest: "feed" }, "zoom.us"), []);
  assert.equal(statusSuggest(invoke, "vi").busy("custom", STATUS, "Zoom"), "Đang tìm trang trạng thái của Zoom…");
});

test("an address typed without its scheme is written out: http for this network, https for a site", () => {
  assert.equal(addressOf("192.168.1.10:8006"), "http://192.168.1.10:8006");
  assert.equal(addressOf("localhost:3000/health"), "http://localhost:3000/health");
  assert.equal(addressOf("nas.local"), "http://nas.local");
  assert.equal(addressOf("example.com"), "https://example.com");
  assert.equal(addressOf("api.example.com/v1/ping"), "https://api.example.com/v1/ping");
  for (const not of ["", "git", "https://example.com", "example.c", "two words.com", "ftp://x.example"]) assert.equal(addressOf(not), null, not);
});

test("the servers found are asked for once a minute, named, filtered by what is typed; a typed address comes first", async () => {
  let calls = 0;
  let answer;
  const invoke = (cmd) => {
    assert.equal(cmd, "server_find");
    calls++;
    return new Promise((r) => (answer = r));
  };
  const s = serverSuggest(invoke, "en");
  assert.equal(s.min("targets", SERVER), 0);
  assert.equal(s.min("targets", STATUS), undefined);
  const first = s.find("targets", SERVER, "");
  // Until the first look is done, it says what it does.
  assert.equal(s.busy("targets", SERVER, ""), "Looking for servers on this PC and your network…");
  answer([
    { kind: "local", url: "http://localhost:5173", port: 5173, process: "node.exe", folder: "shop" },
    { kind: "local", url: "http://localhost:8000", port: 8000, process: "python.exe", folder: "" },
    { kind: "lan", url: "http://192.168.1.1", ip: "192.168.1.1", port: 80, name: null, vendor: "TP-Link", role: "router" },
    { kind: "lan", url: "https://192.168.1.10:8006", ip: "192.168.1.10", port: 8006, name: "pve.home", vendor: null, role: null },
  ]);
  assert.deepEqual(await first, [
    { label: "shop", detail: "This PC · localhost:5173 · node.exe", value: "http://localhost:5173", set: { name: "shop" } },
    { label: "python", detail: "This PC · localhost:8000 · python.exe", value: "http://localhost:8000", set: { name: "python" } },
    { label: "Router (TP-Link)", detail: "Your network · 192.168.1.1", value: "http://192.168.1.1", set: { name: "Router (TP-Link)" } },
    { label: "pve.home", detail: "Your network · 192.168.1.10:8006", value: "https://192.168.1.10:8006", set: { name: "pve.home" } },
  ]);
  assert.equal(s.busy("targets", SERVER, ""), null);
  assert.deepEqual((await s.find("targets", SERVER, "router")).map((x) => x.label), ["Router (TP-Link)"]);
  // An address typed: written out first, then the servers it matches; the one found is not doubled.
  assert.deepEqual((await s.find("targets", SERVER, "192.168.1.10:8006")).map((x) => x.value), ["http://192.168.1.10:8006", "https://192.168.1.10:8006"]);
  assert.deepEqual((await s.find("targets", SERVER, "localhost:5173")).map((x) => x.value), ["http://localhost:5173"]);
  assert.equal(calls, 1);
  assert.deepEqual(await s.find("targets", STATUS, ""), []);
});

test("the drawer's suggest answers for every kind: the least characters and the pause come from the kind's own", () => {
  const s = formSuggest(async () => [], "w1", "en");
  assert.equal(s.min("targets", SERVER), 0);
  assert.equal(s.min("custom", STATUS), undefined);
  assert.equal(s.delay("custom", STATUS), 600);
  assert.equal(s.delay("feeds", { suggest: "feed" }), 600);
  assert.equal(s.delay("targets", SERVER), 150);
  assert.deepEqual(s.linked("location", { suggest: "place" }), ["latitude", "longitude"]);
});
