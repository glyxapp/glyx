// Loads sdk/lunar.js in a sandbox, with its internals exposed for checking.
// `hko: true` switches it to the Hong Kong Observatory's convention: UTC+8 from 1929 (no UTC+7 era).
import vm from "node:vm";
import fs from "node:fs";

export function loadLunar(file = new URL("../../sdk/lunar.js", import.meta.url), { hko = false } = {}) {
  let src = fs.readFileSync(file, "utf8");
  const exportAll = "globalThis.Lunar = Object.freeze({ fromSolar, toSolar, describe, newMoon, lunationOf, dayNumber, ttMinusUt, sunLongitude, zone, termAt, monthStart });";
  src = src.replace("globalThis.Lunar = Object.freeze({ fromSolar, toSolar, describe });", exportAll);
  if (hko) src = src.replace("jd >= UTC7_FROM ? 7 :", "false ? 7 :");
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.Lunar;
}
