// node docs/brand/concepts/theme-samples.build.mjs
// Writes theme-samples.html from theme-samples.tpl.html, with the paths of the small mark
// (../glyx-mark-small.svg) inlined, each with its fill and the centre of its points, so the page
// opens as a file without a server.
import { readFileSync, writeFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url);
const svg = readFileSync(here("../glyx-mark-small.svg"), "utf8");
const mark = [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9A-Fa-f]{6})"\/>/g)].map(([, d, fill]) => {
  const nums = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const xs = nums.filter((_, i) => i % 2 === 0);
  const ys = nums.filter((_, i) => i % 2 === 1);
  const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  return { d, fill, cx: Math.round(avg(xs)), cy: Math.round(avg(ys)) };
});
if (mark.length !== 10) throw new Error(`expected the mark's 10 tiles, found ${mark.length}`);
const tpl = readFileSync(here("theme-samples.tpl.html"), "utf8");
writeFileSync(here("theme-samples.html"), tpl.replace("/*MARK*/[]", JSON.stringify(mark)));
console.log("theme-samples.html:", mark.length, "tiles");
