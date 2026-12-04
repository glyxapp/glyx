// Draws the icons of the native menus (the tray's, src-tauri/src/window.rs, and a pill's,
// src-tauri/src/overlay) from the sprite in src/index.html, the one the shell's own menus use, so
// both kinds of menu show the same drawings. Each is 32×32 RGBA (muda shows it at 16×16) in a
// colour of its own, a middle tone that keeps 3:1 against a light menu and a dark one alike (the
// theme a menu takes cannot be told beforehand), written as raw pixels to
// src-tauri/icons/menu/<name>.rgba (include_bytes!, no image decoder in the app).
//
//   node tools/menu-icons.mjs        (needs Google Chrome or Microsoft Edge)
//
// Add a name to ICONS when a native menu item needs one, then run it again.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src-tauri/icons/menu");
/** Sprite id → [file name, colour]. Each colour is at least 3:1 against #f9f9f9 and #2c2c2c. */
const ICONS = {
  "m-eye": ["eye", "#3b82f6"], "m-eye-off": ["eye-off", "#7c8494"], "m-pointer": ["pointer", "#3b82f6"], "m-pill": ["pill", "#9b6cf0"],
  "m-file": ["file", "#0e918e"], "m-folder": ["folder", "#c08418"], "m-download": ["download", "#22a05a"], "m-power": ["power", "#e5484d"],
  refresh: ["refresh", "#1e88c8"], edit: ["edit", "#c97612"], "w-paw": ["paw", "#c07a35"], "w-chat": ["chat", "#d0508a"],
};
const SIZE = 32;

const html = fs.readFileSync(path.join(ROOT, "src/index.html"), "utf8");
const symbols = Object.fromEntries(Object.keys(ICONS).map((id) => {
  const open = `<symbol id="${id}" viewBox="0 0 24 24">`;
  const at = html.indexOf(open);
  if (at < 0) throw new Error(`no symbol ${id} in src/index.html`);
  return [id, html.slice(at + open.length, html.indexOf("</symbol>", at))];
}));

const browser = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
  .find((p) => fs.existsSync(p));
if (!browser) throw new Error("needs Google Chrome or Microsoft Edge");
const port = 9400 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-menu-icons-"));
const proc = spawn(browser, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
    await sleep(200);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const answer = new Promise((r) => (ws.onmessage = (m) => r(JSON.parse(m.data))));
  // In the page: each drawing as an SVG image on a canvas, read back as RGBA (not premultiplied).
  const expression = `(async () => {
    const out = {};
    const inks = ${JSON.stringify(Object.fromEntries(Object.entries(ICONS).map(([id, [, ink]]) => [id, ink])))};
    for (const [id, body] of Object.entries(${JSON.stringify(symbols)})) {
      const ink = inks[id];
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24" fill="none" stroke="' + ink +
        '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + body.replaceAll("currentColor", ink) + '</svg>';
      const img = new Image();
      img.src = "data:image/svg+xml;base64," + btoa(svg);
      await img.decode();
      const cv = Object.assign(document.createElement("canvas"), { width: ${SIZE}, height: ${SIZE} });
      const g = cv.getContext("2d");
      g.drawImage(img, 0, 0, ${SIZE}, ${SIZE});
      const px = g.getImageData(0, 0, ${SIZE}, ${SIZE}).data;
      let s = "";
      for (let i = 0; i < px.length; i++) s += String.fromCharCode(px[i]);
      out[id] = btoa(s);
    }
    return out;
  })()`;
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  const drawn = (await answer).result.result.value;
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith(".rgba")) fs.rmSync(path.join(OUT, f));
  for (const [id, b64] of Object.entries(drawn)) fs.writeFileSync(path.join(OUT, `${ICONS[id][0]}.rgba`), Buffer.from(b64, "base64"));
  console.log(`${Object.keys(drawn).length} icons in ${path.relative(ROOT, OUT)}`);
  ws.close();
} finally {
  proc.kill();
  await sleep(400);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
