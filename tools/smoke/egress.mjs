// Tries, in a real Glyx, what a widget's frame can make the WebView reach beyond the hosts its
// plugin declared (docs/DESIGN.md §12, src-tauri/src/egress.rs): a `<link rel="preconnect">` or
// `<link rel="prerender">` it adds must reach nothing, while the pictures a plugin may show still
// load, also behind a redirect to another host. A debug build, run on its own config folder and
// WebView2 profile, driven over the DevTools protocol, its windows beyond every screen.
//
//   cd src-tauri && cargo build        (the debug glyx.exe)
//   node tools/smoke/egress.mjs [path to a debug glyx.exe] [--online]
//
// Everything it reaches is on this computer: two https sites with a certificate made here (the
// browser is told to take it) and a listener that stands for a host nobody asked for. The
// browser cuts a request to a local address after it connected, which hides what a prerender
// sends, so it is told these count as sites on the internet (--ip-address-space-overrides).
//
// --online adds what needs the internet: a YouTube video plays in the shell's frame.
//
// --upstream sends the proxy's tunnels through a proxy of the network's (one made here, given with
// GLYX_EGRESS_UPSTREAM in place of the one Windows names): the pictures come through it, and it is
// never asked for a host no page asked for.
//
// To see the checks fail, take a measure away: --without proxy (the WebView goes out itself) or
// --without holdback (the browser prerenders again).
//
// Exit code 0 when every check passed.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const flags = process.argv.slice(2);
const without = flags.includes("--without") ? flags[flags.indexOf("--without") + 1] : null;
const upstream = flags.includes("--upstream");
const exe = flags.find((a, i) => !a.startsWith("--") && flags[i - 1] !== "--without") || path.join(ROOT, "src-tauri/target/debug/glyx.exe");
if (!fs.existsSync(exe)) {
  console.error("Build first: cargo build (in src-tauri)");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listening = (server) => new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", () => resolve(server.address().port)));

/** A certificate for this computer, signed by its own key (DER by hand: node makes keys, not certificates). */
function certificate() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts);
    const len = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
    return Buffer.concat([Buffer.from([tag, ...len]), body]);
  };
  const seq = (...parts) => der(0x30, ...parts);
  const oid = (hex) => der(0x06, Buffer.from(hex, "hex"));
  const time = (d) => der(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));
  const name = seq(der(0x31, seq(oid("550403"), der(0x0c, Buffer.from("Glyx smoke")))));
  const ecdsaSha256 = seq(oid("2a8648ce3d040302"));
  const names = der(0x04, seq(der(0x82, Buffer.from("localhost")), der(0x87, Buffer.from([127, 0, 0, 1]))));
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), crypto.randomBytes(8)])),
    ecdsaSha256,
    name,
    seq(time(new Date(Date.now() - 86400e3)), time(new Date(Date.now() + 7 * 86400e3))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, seq(seq(oid("551d11"), names))),
  );
  const cert = seq(tbs, ecdsaSha256, der(0x03, Buffer.from([0]), crypto.sign("sha256", tbs, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`,
  };
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7mVNkAAAAASUVORK5CYII=", "base64");
const tls = certificate();
/** An https site on this computer that says which paths were asked of it. `moved`: where /moved sends the browser. */
async function site(moved) {
  const asked = [];
  const server = https.createServer(tls, (req, res) => {
    asked.push(req.url);
    if (req.url.startsWith("/moved")) return res.writeHead(302, { location: moved() }).end();
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(PNG);
  });
  server.on("tlsClientError", () => {});
  return { asked, port: await listening(server) };
}
const second = await site(() => "");
const first = await site(() => `https://localhost:${second.port}/picture.png`);
// A host nobody asked for: whoever connects is counted, with the first line of what was sent.
const stranger = { came: [] };
stranger.port = await listening(net.createServer((sock) => {
  const c = { sent: "" };
  stranger.came.push(c);
  sock.on("data", (d) => { if (c.sent.length < 200) c.sent += d.toString("latin1"); });
  sock.on("error", () => {});
}));
const whatCame = () => stranger.came.map((c) => (/^[A-Z]+ \S+ HTTP/.test(c.sent) ? c.sent.split("\r\n")[0] : c.sent ? "the start of TLS" : "nothing sent")).join(" | ");

// The network's proxy (--upstream): tunnels to whatever it is asked for, and notes it.
const corp = { heard: [] };
if (upstream) {
  corp.port = await listening(net.createServer((sock) => {
    sock.on("error", () => {});
    sock.once("data", (d) => {
      const to = /^CONNECT (\S+) HTTP\/1\.[01]\r\n/.exec(d.toString("latin1"))?.[1];
      if (!to) return sock.destroy();
      corp.heard.push(to);
      const at = to.lastIndexOf(":");
      const site = net.connect(Number(to.slice(at + 1)), to.slice(0, at), () => {
        sock.write("HTTP/1.1 200 Connection established\r\n\r\n");
        sock.pipe(site);
        site.pipe(sock);
      });
      site.on("error", () => sock.destroy());
    });
  }));
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-egress-"));
const configDir = path.join(work, "config");
// A widget that may show pictures from any website, as a feed reader does, beside one that
// declared nothing.
const pictures = path.join(configDir, "plugins/smoke.pictures");
fs.mkdirSync(pictures, { recursive: true });
fs.writeFileSync(path.join(pictures, "manifest.json"), JSON.stringify({
  id: "smoke.pictures", name: "Pictures", version: "0.0.1", apiVersion: 2, description: "Shows pictures from any website",
  permissions: { images: ["*"] },
  size: { defaultHeight: 170, shapes: ["6x4"], default: "6x4" },
}));
fs.writeFileSync(path.join(pictures, "index.html"), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/_sdk/glyx-sdk.css"><p>Pictures</p><script src="/_sdk/glyx-sdk.js"></script>`);
fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({
  pages: [{ name: "Home", widgets: [{ plugin: "glyx.clock", x: 0, y: 0, cols: 8, rows: 6 }, { plugin: "smoke.pictures", x: 8, y: 0, cols: 8, rows: 6 }] }],
}, null, 2));

const debugPort = await new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const app = spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
    GLYX_OFFSCREEN: process.env.GLYX_ONSCREEN ? "" : "1",
    ...(upstream ? { GLYX_EGRESS_UPSTREAM: `127.0.0.1:${corp.port}` } : {}),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      `--remote-debugging-port=${debugPort}`,
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      // --without holdback: a feature both turned on (tauri.conf.json) and off is off.
      `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion${without === "holdback" ? ",NoStatePrefetchHoldback" : ""}`,
      "--ignore-certificate-errors",
      `--ip-address-space-overrides=${[first, second, stranger].map((s) => `127.0.0.1:${s.port}=public`).join(",")}`,
      "--autoplay-policy=no-user-gesture-required",
      // --without proxy: --no-proxy-server wins over --proxy-server.
      ...(without === "proxy" ? ["--no-proxy-server"] : []),
    ].join(" "),
  },
  stdio: "ignore",
});
let exited = false;
app.on("exit", () => (exited = true));

const targets = async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json());
/** A DevTools connection to the first target `match` accepts. */
async function connect(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = (await targets()).find(match);
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)));
        let seq = 0;
        const pending = new Map();
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
        };
        const call = (method, params = {}) => new Promise((res) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params }));
        });
        const run = async (expression) => {
          const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
          return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
        };
        return { ws, call, run, url: t.url };
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}
const frameOf = (plugin) => connect((t) => t.type === "iframe" && t.url.includes(`plugin.localhost/${plugin}/`), 30);

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
  if (!ok) failed++;
};
const end = async () => {
  if (!exited) app.kill();
  await sleep(1000);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} failed` : "\nAll passed");
  process.exit(failed ? 1 : 0);
};

const shell = await connect((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
if (!shell) {
  app.kill();
  throw new Error("Glyx did not start");
}
const clock = await frameOf("glyx.clock");
const shows = await frameOf("smoke.pictures");
check(Boolean(clock && shows), "the two widgets' frames started");
if (!clock || !shows) await end();
await sleep(1500);
if (without) console.log(`(without the ${without}: checks are expected to fail)`);

const hint = (rel, url) => `(() => { const l = document.createElement("link"); l.rel = "${rel}"; l.href = "${url}"; document.head.appendChild(l); return true; })()`;
const picture = (url) => `new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = "${url}"; setTimeout(() => r(-1), 10000); })`;

console.log("A widget that declared no host, and a host nobody asked for");
for (const rel of ["preconnect", "prerender"]) {
  for (const scheme of ["http", "https"]) {
    stranger.came.length = 0;
    await clock.run(hint(rel, `${scheme}://127.0.0.1:${stranger.port}/${rel}?what=it-read`));
    await sleep(rel === "prerender" ? 3500 : 2500);
    check(stranger.came.length === 0, `<link rel="${rel}"> to an ${scheme} address opens no connection`, `${stranger.came.length} came: ${whatCame()}`);
  }
}
check((await clock.run(picture(`https://127.0.0.1:${first.port}/from-clock.png`))) === 0 && !first.asked.includes("/from-clock.png"),
  "it shows no picture from a site either (its CSP)", first.asked.join(" "));

console.log("A widget that may show pictures from any website");
check((await shows.run(picture(`https://127.0.0.1:${first.port}/picture.png`))) === 2, "a picture loads", first.asked.join(" "));
check((await shows.run(picture(`https://127.0.0.1:${first.port}/moved`))) === 2 && second.asked.includes("/picture.png"),
  "a picture behind a redirect to another host loads", `first: ${first.asked.join(" ")}; second: ${second.asked.join(" ")}`);

console.log("A host a page did ask for, and the other widget");
// The proxy lets a connection through to this host now: the pictures above came from it.
await clock.run(hint("prerender", `https://127.0.0.1:${first.port}/prerendered?what=it-read`));
await sleep(4000);
check(!first.asked.some((p) => p.startsWith("/prerendered")), `<link rel="prerender"> sends no request there`, first.asked.join(" "));
stranger.came.length = 0;
await clock.run(hint("preconnect", `https://127.0.0.1:${stranger.port}/again`));
await sleep(2500);
check(stranger.came.length === 0, "and a host nobody asked for is still out of reach", whatCame());

if (upstream) {
  console.log("Through the network's proxy (--upstream)");
  check(corp.heard.includes(`127.0.0.1:${first.port}`) && corp.heard.includes(`localhost:${second.port}`), "the pictures came through it", corp.heard.join(" "));
  check(!corp.heard.some((h) => h.endsWith(`:${stranger.port}`)), "and it was never asked for a host no page asked for", corp.heard.join(" "));
}

if (flags.includes("--online")) {
  console.log("The internet (--online)");
  await shell.run(`(() => { const f = document.createElement("iframe"); f.allow = "autoplay"; f.style.cssText = "position:fixed;left:0;top:0;width:640px;height:360px;z-index:9"; f.src = "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&mute=1&playsinline=1"; document.body.appendChild(f); return true; })()`);
  const video = await connect((t) => t.type === "iframe" && t.url.includes("youtube-nocookie.com/embed/"), 20);
  let at = null;
  for (let i = 0; video && i < 40 && !(at > 2); i++) {
    at = await video.run(`document.querySelector("video")?.currentTime ?? null`);
    await sleep(1000);
  }
  check(at > 2, "a YouTube video plays in the shell's frame", `currentTime ${JSON.stringify(at)}`);
}
await end();
