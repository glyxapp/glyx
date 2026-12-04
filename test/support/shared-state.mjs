// One declared state on a fake host with a handle for each page that has it open, for the
// widgets' tests of two frames writing at the same moment (docs/widget-data.md §4.4.1). A write
// goes to the host's value as the host applies it: set replaces it whole, patch and ops change
// an entry or an item of it, update is a compare-and-set of what the host has then. The page
// that wrote sees the host's answer; any other page keeps the value it last heard of until its
// hear(), as a frame does until the host's event reaches it. So a test has two pages change
// different parts, neither having heard of the other, and reads what the host is left with.
//
//   const days = sharedState({}, { shape: "map" });
//   const a = days.handle();     // for one page's fake host
//   const b = days.handle();     // for the other's
//   ...both pages write...
//   days.value                   // what the host holds
//
// The merges are the SDK's own (mergePatch, mapPatch and applyOps of sdk/glyx-sdk.js), taken as
// they are written there, not written again here.
import { readFileSync } from "node:fs";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const taken = ["mergePatch", "mapPatch", "applyOps"].map((name) => {
  const src = SDK.match(new RegExp(`\\n  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\r?\\n`))?.[0];
  if (!src) throw new Error(`test/support/shared-state.mjs: function ${name} was not found in sdk/glyx-sdk.js`);
  return src;
});
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const { mergePatch, mapPatch, applyOps } = new Function("copy", "isObject", `${taken.join("\n")}; return { mergePatch, mapPatch, applyOps };`)(copy, isObject);

/**
 * A state holding `value`, of `shape` ("value", "map", "set" or "list"). `writes` are the writes
 * the host took, as [op, argument]; `refuse` (a code) makes it take none: they reject with it.
 */
export function sharedState(value = null, { shape = "value" } = {}) {
  const state = { value: copy(value), rev: 1, writes: [], refuse: null, handle };

  function handle() {
    const h = { value: copy(state.value), listeners: [] };
    // What every write does: refused, or applied to the host's value, which this page then sees.
    const write = (op, arg, apply) => {
      if (state.refuse) return Promise.reject(Object.assign(new Error(state.refuse), { code: state.refuse }));
      state.value = copy(apply(copy(state.value)));
      state.rev++;
      state.writes.push([op, copy(arg)]);
      h.value = copy(state.value);
      return Promise.resolve();
    };
    h.set = (v) => write("set", v, () => v);
    h.patch = (p) => write("patch", p, (now) => (shape === "map" ? mapPatch(now, p) : mergePatch(now, p)));
    h.ops = (ops) => write("ops", ops, (now) => applyOps(now, ops, shape));
    // As the SDK's: it reads the host's value first, so `fn` runs a moment later, on that value,
    // and nothing shows on the page before the host has answered.
    h.update = async (fn) => {
      await null;
      const next = state.refuse ? null : fn(copy(state.value));
      return write("update", next, () => next);
    };
    /** The host's event reaches this page: its copy is the host's value, and its listeners hear. */
    h.hear = (by = "widget") => {
      h.value = copy(state.value);
      for (const cb of h.listeners) cb(h.value, { rev: state.rev, by });
    };
    h.onChange = (cb) => (h.listeners.push(cb), () => h.listeners.splice(h.listeners.indexOf(cb), 1));
    h.close = () => {};
    return h;
  }
  return state;
}
