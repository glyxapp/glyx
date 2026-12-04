// node --test test/sdk/cleon.uptime.test.mjs
// Uptime alert (packages/cleon.uptime), a service: its frame is headless, where the SDK never
// calls a widget's render, so it must start from the refreshes the shell sends a hidden frame
// ("init", then "config"). The page's script runs in a bare VM with a host that records its calls.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../../packages/cleon.uptime/index.html", import.meta.url), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");

function load(config, status = 200) {
  const calls = { fetch: [], glance: [], notify: [], intervals: [] };
  const refresh = [];
  const win = {
    URL, JSON, Math, Number, console,
    setInterval: (fn, ms) => (calls.intervals.push(ms), calls.intervals.length),
    clearInterval() {},
    host: {
      // A render would never run in a headless frame: the page must not depend on it.
      widget: () => ({}),
      onRefresh: (cb) => refresh.push(cb),
      config: () => Promise.resolve(config.current),
      fetch: (url) => (calls.fetch.push(url), Promise.resolve({ status: status.current ?? status, elapsedMs: 12 })),
      glance: (g) => (calls.glance.push(g), Promise.resolve()),
      notify: (t) => (calls.notify.push(t), Promise.resolve()),
    },
  };
  vm.createContext(win);
  vm.runInContext(script, win);
  const fire = (reason) => Promise.all(refresh.map((cb) => cb(reason)));
  return { calls, fire };
}

test("Uptime: checks on the first refresh of its hidden frame, and again when its options change", async () => {
  const config = { current: { url: "https://example.com/health", every: 2 } };
  const status = { current: 200 };
  const { calls, fire } = load(config, status);
  await fire("init");
  assert.deepEqual(calls.fetch, ["https://example.com/health"]);
  assert.equal(calls.glance.at(-1).text, "Up");
  assert.deepEqual(calls.intervals, [120000]);
  // Not its options: nothing new.
  await fire("interval");
  await fire("config");
  assert.equal(calls.fetch.length, 1);
  // Down, after an option change: checked at once, and told.
  status.current = 503;
  config.current = { url: "https://example.com/health", every: 5 };
  await fire("config");
  assert.equal(calls.fetch.length, 2);
  assert.equal(calls.glance.at(-1).text, "Down");
  assert.deepEqual(calls.notify, ["example.com is down"]);
  assert.deepEqual(calls.intervals, [120000, 300000]);
});
