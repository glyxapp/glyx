// The page around a plugin in tools/plugin-dev (docs/sdk-kit.md §4): it plays the shell for one
// iframe that runs the plugin with the real SDK, as Glyx does: sandboxed (scripts and forms),
// told its theme, its context and to start, its calls answered by host-core.mjs. What the plugin
// keeps (options, states, storage) stays in this browser's localStorage, per plugin.
import { devHost, contextFor } from "/host-core.mjs";

const $ = (id) => document.getElementById(id);
const manifest = await (await fetch("/manifest.json")).json();
const sdk = await (await fetch("/_sdk/glyx-sdk.js")).text();
const KEY = `glyx-dev:${manifest.id}`;
const read = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(`${KEY}:${k}`)) ?? d;
  } catch {
    return d;
  }
};
const keep = (k, v) => {
  try {
    localStorage.setItem(`${KEY}:${k}`, JSON.stringify(v));
  } catch {}
};
const TRACE = new URLSearchParams(location.search).get("trace") === "1";
const prefs = Object.assign({ mode: "card", size: "6x8", scheme: "dark", lang: "vi-VN" }, read("prefs", {}));
/** The plugin's name in the language tried, as Glyx picks it (src/text.js): it may be { en, vi }. */
const nameOf = () => {
  const n = manifest.name;
  return n && typeof n === "object" ? n[prefs.lang] ?? n[prefs.lang.slice(0, 2)] ?? n.en ?? Object.values(n)[0] ?? "" : n ?? "";
};

// The theme's tokens Glyx pushes (the SDK's CSS has the dark ones as fallbacks).
const THEMES = {
  dark: { "--surface": "#171b25", "--surface-2": "#1e2330", "--hover": "#242a39", "--border": "#283041", "--text": "#dde2ee", "--dim": "#99a1b4", "--faint": "#828ca2", "--accent": "#7aa2f7", "--on-accent": "#0c1020", "--up": "#7fd18b", "--down": "#f2777a", "--grid-line": "rgba(138,147,168,.18)" },
  // As src/shell.css [data-theme="light"], so a check in the harness measures what Glyx shows.
  light: { "--surface": "#ffffff", "--surface-2": "#f3f5f9", "--hover": "#eceff6", "--border": "#e0e4ec", "--text": "#1c2130", "--dim": "#565f73", "--faint": "#666f84", "--accent": "#2f5fcc", "--accent-soft": "rgba(47,95,204,.1)", "--on-accent": "#ffffff", "--ok": "#1e7a3e", "--warn": "#8a6400", "--err": "#c0392b", "--err-soft": "rgba(192,57,43,.08)", "--series-1": "#2f5fcc", "--series-2": "#2f9e55", "--series-3": "#b7860b", "--series-4": "#8a5cd0", "--series-5": "#d9692a", "--series-6": "#1f97a8", "--up": "#1e7a3e", "--down": "#c0392b", "--grid-line": "rgba(100,112,134,.18)" },
};

const logBox = $("log");
function log(kind, what, cls = "") {
  const line = document.createElement("div");
  line.className = cls;
  line.textContent = `${new Date().toLocaleTimeString()} ${kind}: ${what}`;
  logBox.prepend(line);
}

let frame = null;
const post = (msg) => frame?.contentWindow?.postMessage(Object.assign({ glyx: 1 }, msg), "*");
const host = devHost(manifest, {
  sdk,
  config: read("config", {}),
  store: read("store", {}),
  instance: "dev-1",
  send: (e) => post(e),
  log: (k, w) => log(k, w),
  confirm: (text) => window.confirm(text),
  saved: (store) => keep("store", store),
  configSaved: (config) => keep("config", config),
  fetch: async (url, init) => {
    const r = await fetch("/api/fetch", { method: "POST", body: JSON.stringify({ url, method: init.method, headers: init.headers, body: init.body }) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: r.status === 403 ? "PERMISSION_DENIED" : "NETWORK" });
    return j;
  },
});

// The screen's route: where the manifest says it opens, then where host.openPanel takes it.
let route = null;

function context() {
  const [cols, rows] = prefs.size.split("x").map(Number);
  const panel = prefs.mode === "panel";
  const w = panel ? Math.min(1600, innerWidth - 360) : cols * 44;
  const h = panel ? innerHeight - 110 : rows * 38;
  return { w, h, ctx: contextFor({ mode: prefs.mode, locale: prefs.lang, cols, rows, px: [w, h], surface: panel ? "page" : null, apiVersion: manifest.apiVersion, route: panel ? route || { name: manifest.contributes?.apps?.[0]?.screen?.route || "main", params: {} } : null }) };
}

function start() {
  const { w, h, ctx } = context();
  document.documentElement.dataset.scheme = prefs.scheme;
  const box = $("frame");
  box.style.width = `${w}px`;
  box.style.height = `${h}px`;
  frame = document.createElement("iframe");
  // As in Glyx. ?sandbox=0 for a browser that loads no sandboxed frame (an embedded one may
  // block them): the page then shares this page's origin, which Glyx never allows.
  if (new URLSearchParams(location.search).get("sandbox") !== "0") frame.sandbox = "allow-scripts allow-forms";
  else log("note", "not sandboxed (?sandbox=0): in Glyx the page has an opaque origin", "err");
  frame.title = nameOf();
  const entry = (prefs.mode === "panel" && manifest.contributes?.apps?.[0]?.screen?.entry) || manifest.entry || "index.html";
  frame.src = `/p/${entry}`;
  frame.onload = () => {
    post({ event: "theme", data: Object.assign({ scheme: prefs.scheme, skin: "glyx" }, THEMES[prefs.scheme]) });
    post({ event: "context", data: ctx });
    post({ event: "refresh", data: "init" });
  };
  box.replaceChildren(frame);
}

addEventListener("message", async (e) => {
  if (!frame || e.source !== frame.contentWindow) return;
  const m = e.data;
  if (!m || m.glyx !== 1) return;
  if (typeof m.id === "number" && m.method) {
    try {
      const result = await host.answer(m.method, m.args, m.method.startsWith("state.") || m.method.startsWith("db.") ? (prefs.mode === "panel" ? "screen:1" : "card:1") : undefined);
      // ?trace=1: every call, the sources' and the states' too.
      const quiet = ["log", "source.peek", "source.claim", "source.put", "state.load", "state.keys", "config"];
      if (TRACE || !quiet.includes(m.method)) log(m.method, JSON.stringify(m.args ?? {}).slice(0, 160), "ok");
      post({ id: m.id, ok: true, result });
    } catch (err) {
      log(m.method, `${err.code || "ERROR"} ${err.message}`, "err");
      post({ id: m.id, ok: false, error: { code: err.code || "INTERNAL", message: String(err.message || err) } });
    }
  } else if (m.type === "status" && m.status === "error") log("status", m.message || "error", "err");
  else if (m.type === "openApp") {
    prefs.mode = "panel";
    $("mode").value = "panel";
    keep("prefs", prefs);
    start();
  } else if (m.type === "openPanel") {
    // As Glyx: the screen moves to the route; the page is told its new context and draws again.
    route = { name: m.route, params: m.params || {} };
    log("openPanel", JSON.stringify(route).slice(0, 160), "ok");
    if (prefs.mode !== "panel") {
      prefs.mode = "panel";
      $("mode").value = "panel";
      keep("prefs", prefs);
      return start();
    }
    post({ event: "context", data: context().ctx });
    post({ event: "refresh", data: "route" });
  } else if (m.type === "commandDone") log("command", `${m.ok ? "ok" : "failed"} ${m.say || ""}`, m.ok ? "" : "err");
});

$("name").textContent = `${nameOf()} · ${manifest.id} ${manifest.version || ""}`;
for (const [id, key] of [["mode", "mode"], ["size", "size"], ["scheme", "scheme"], ["lang", "lang"]]) {
  $(id).value = prefs[key];
  $(id).onchange = () => {
    prefs[key] = $(id).value;
    keep("prefs", prefs);
    start();
  };
}
$("refresh").onclick = () => post({ event: "refresh", data: "manual", fresh: true });
$("reset").onclick = () => {
  for (const k of ["config", "store"]) localStorage.removeItem(`${KEY}:${k}`);
  location.reload();
};
const commands = manifest.contributes?.commands || [];
$("cmd").replaceChildren(...commands.map((c) => Object.assign(document.createElement("option"), { value: c.id, textContent: c.id })));
$("run").disabled = !commands.length;
let seq = 0;
$("run").onclick = () => post({ event: "command", data: { id: $("cmd").value, text: $("cmdText").value, seq: ++seq } });
start();
