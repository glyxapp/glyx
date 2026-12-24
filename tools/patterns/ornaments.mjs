// Draws the still ornaments of the skins (src/themes/ornaments.css): the foreground of their scene,
// the print on their cards, the edge of the title bar and the figure on the Clock. Each skin's are
// in tools/patterns/skins/<id>.mjs; Grove's plants are grove.mjs.
//
//   node tools/patterns/ornaments.mjs [skin…]      (writes src/themes/patterns/<skin>-*.svg)

import fs from "node:fs";
import path from "node:path";

const HERE = import.meta.dirname;
const OUT = path.resolve(HERE, "../../src/themes/patterns");
const only = process.argv.slice(2);
for (const file of fs.readdirSync(path.join(HERE, "skins"))) {
  const skin = path.basename(file, ".mjs");
  if (only.length && !only.includes(skin)) continue;
  const { default: drawings } = await import(`./skins/${file}`);
  for (const [name, body] of Object.entries(drawings)) fs.writeFileSync(path.join(OUT, `${skin}-${name}.svg`), body);
}
