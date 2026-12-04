// node --test test/shell/video.test.mjs
// A card's video player (src/video.js): it is put over the card only if that card is still there,
// with the page that asked for it, once the host checked the video.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.addEventListener = () => {};
const { initVideo, videoCall } = await import("../../src/video.js");

test("a player is not put over a card that went, or whose page loaded again, while the host checked", async () => {
  let release;
  initVideo({ invoke: () => new Promise((r) => (release = r)), post() {} });
  // Its page loaded again meanwhile: a new frame.
  const reloaded = { id: "tv-1", frame: "card:1", el: { isConnected: true, append: () => assert.fail("no player") } };
  const a = videoCall(reloaded, "video.load", { id: "abc" }, "card");
  reloaded.frame = "card:2";
  release(null);
  assert.equal(await a, null);
  // The card went (another page, deleted).
  const gone = { id: "tv-2", frame: "card:3", el: { isConnected: true, append: () => assert.fail("no player") } };
  const b = videoCall(gone, "video.load", { id: "abc" }, "card");
  gone.el.isConnected = false;
  release(null);
  assert.equal(await b, null);
  assert.equal(reloaded.video, undefined);
  assert.equal(gone.video, undefined);
});
