// A plugin in a browser, without Glyx (docs/sdk-kit.md §4):
//
//   node tools/plugin-dev/server.mjs packages/cleon.portfolio [port]
//
// then open http://localhost:5170. The plugin's page runs the real SDK in a sandboxed iframe, as
// in Glyx; the page around it plays the shell (harness.js, with host-core.mjs answering the
// SDK's calls): card or screen, its size, dark or light, Vietnamese or English, a command to run,
// and a log of what the plugin asked (toasts, notifications, alarms). Its options and states are
// kept in the browser. Requests go out through this server, only to the hosts the manifest's
// permissions.net names.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const HERE = import.meta.dirname;
const dir = path.resolve(process.argv[2] || ".");
const port = Number(process.argv[3] || 5170);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" };

const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
const net = manifest.permissions?.net || [];

/** A file under `base`, never above it. */
async function file(base, rel) {
  const p = path.resolve(base, `.${decodeURIComponent(rel)}`);
  if (p !== base && !p.startsWith(base + path.sep)) return null;
  try {
    if (!(await stat(p)).isFile()) return null;
    return { body: await readFile(p), type: TYPES[path.extname(p)] || "application/octet-stream" };
  } catch {
    return null;
  }
}

async function proxy(req, res) {
  const body = JSON.parse(await new Promise((r) => {
    let s = "";
    req.on("data", (c) => (s += c)).on("end", () => r(s || "{}"));
  }));
  let url;
  try {
    url = new URL(body.url);
  } catch {
    return send(res, 400, { error: "invalid URL" });
  }
  if (!["http:", "https:"].includes(url.protocol) || (!net.includes("*") && !net.includes(url.host))) return send(res, 403, { error: `"${url.host}" is not in permissions.net` });
  try {
    const r = await fetch(url, { method: body.method || "GET", headers: body.headers || {}, body: body.body ?? undefined });
    send(res, 200, { status: r.status, text: await r.text(), headers: Object.fromEntries(r.headers) });
  } catch (e) {
    send(res, 502, { error: String(e?.message || e) });
  }
}

function send(res, status, json) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(json));
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/fetch" && req.method === "POST") return proxy(req, res);
  let got = null;
  if (u.pathname === "/") got = await file(HERE, "/harness.html");
  else if (["/harness.js", "/host-core.mjs", "/samples.mjs", "/fake-git.mjs"].includes(u.pathname)) got = await file(HERE, u.pathname);
  else if (u.pathname === "/manifest.json") got = await file(dir, "/manifest.json");
  else if (u.pathname.startsWith("/_sdk/")) got = await file(path.join(ROOT, "sdk"), u.pathname.slice(5));
  else if (u.pathname.startsWith("/p/")) got = await file(dir, u.pathname.slice(2));
  if (!got) {
    res.writeHead(404);
    return res.end("not found");
  }
  res.writeHead(200, { "content-type": got.type, "cache-control": "no-store" });
  res.end(got.body);
}).listen(port, () => console.log(`${manifest.name?.en ?? manifest.name} (${manifest.id}) on http://localhost:${port}`));
