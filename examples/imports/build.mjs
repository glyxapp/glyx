// Builds the example imports into out/: the widget source packages (.zip) and a catalog for the
// in-app Gallery with inline glyx:// links, which a dev Glyx reads from GLYX_CATALOG_FILE.
//
//   node examples/imports/build.mjs
//
// See README.md here for what each example shows.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const HERE = import.meta.dirname;
const OUT = path.join(HERE, "out");
fs.mkdirSync(OUT, { recursive: true });

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
/** `base64url(deflate-raw(text))`, as glyx://import?c= and glyx://add?w= carry it (import.rs). */
export const inline = (text) => zlib.deflateRawSync(Buffer.from(text, "utf8"), { level: 9 }).toString("base64url");

/** A zip of `files` ([name, bytes]), stored without compression: enough for a package. */
function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, "utf8");
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // names in UTF-8
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(n.length, 26);
    local.push(head, n, data);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, n);
    offset += head.length + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

// Widget sources: sources/<id>@<version>/ becomes out/<id>-<version>.zip.
const packages = {};
for (const dir of fs.readdirSync(path.join(HERE, "sources"))) {
  const root = path.join(HERE, "sources", dir);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const bytes = zip(fs.readdirSync(root).sort().map((f) => [f, fs.readFileSync(path.join(root, f))]));
  const file = `${manifest.id}-${manifest.version}.zip`;
  fs.writeFileSync(path.join(OUT, file), bytes);
  packages[manifest.version] = { manifest, file, sha256: sha256(bytes) };
}

// The Pomodoro source on glyx.org, with the SHA-256 of what it serves now, so its gallery link
// names it (import.rs from_link refuses a download that is not that one).
const POMODORO = "https://glyx.org/catalog/sources/cleon.pomodoro.zip";
let pomodoro = null;
try {
  pomodoro = sha256(Buffer.from(await (await fetch(POMODORO)).arrayBuffer()));
} catch (e) {
  console.warn(`Cannot reach glyx.org (${e.message}); its Pomodoro is listed without a sha256.`);
}

const template = fs.readFileSync(path.join(HERE, "template.yml"), "utf8");
const widget = fs.readFileSync(path.join(HERE, "widget.json"), "utf8");
const hello = packages["1.1.0"];
const catalog = {
  version: 1,
  templates: [{
    id: "example", name: "Example: Today and Focus", description: "Clock and to-do on one page, a 50-minute focus timer on another.",
    tags: ["example"], pages: ["Today", "Focus"], widgets: ["Clock", "Timer", "To-do"], count: 3,
    link: `glyx://import?c=${inline(template)}`,
  }, {
    id: "not-a-template", name: "Example: no pages", description: "A config without pages. Glyx refuses it rather than remove every page.",
    tags: ["example"], pages: [], widgets: [], count: 0,
    link: `glyx://import?c=${inline(fs.readFileSync(path.join(HERE, "not-a-template.yml"), "utf8"))}`,
  }, {
    id: "widget-as-template", name: "Example: a widget behind an import link", description: "Glyx adds it as a widget instead of using it as a template.",
    tags: ["example"], pages: [], widgets: ["Timer"], count: 1,
    link: `glyx://import?c=${inline(widget)}`,
  }],
  widgets: [{
    id: "deep-work", name: "Deep work", description: "50-minute focus rounds with 10-minute breaks.",
    tags: ["focus"], plugin: "glyx.timer", pluginName: "Timer", builtin: true,
    link: `glyx://add?w=${inline(widget)}`,
  }],
  sources: [{
    id: "cleon.pomodoro", author: "Cleon", tags: ["focus"], name: "Pomodoro", version: "1.0.0",
    description: "A focus timer from glyx.org; its link names the SHA-256 of the package.", permissions: [],
    link: `glyx://install?url=${POMODORO}`, ...(pomodoro && { sha256: pomodoro }),
  }, {
    // Not hosted anywhere: install it from out/ with "Import a file…". Listed so the gallery
    // shows Install, Update from 1.0.0 or Installed as the installed version changes.
    id: hello.manifest.id, author: "Example", tags: ["example"], name: hello.manifest.name, version: hello.manifest.version,
    description: hello.manifest.description,
    permissions: ["Connect to api.github.com", "Keep its own data on this PC", "Show notifications"],
    link: `glyx://install?url=https://example.invalid/${hello.file}`, sha256: hello.sha256,
  }],
};
fs.writeFileSync(path.join(OUT, "catalog.json"), JSON.stringify(catalog, null, 2) + "\n");

console.log(`Wrote ${path.relative(process.cwd(), OUT)}: catalog.json, ${Object.values(packages).map((p) => p.file).join(", ")}`);
if (pomodoro) console.log(`cleon.pomodoro sha256 ${pomodoro}`);
