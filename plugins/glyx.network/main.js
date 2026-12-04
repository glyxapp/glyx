// The network as the host reads it with the rest of the system (svc/system.rs, `net` of the
// `system` source): bytes per second down and up since the reading before, summed over the
// adapters that are not virtual, and the last minutes of both in the source's history.
const STR = {
  down: { en: "Download", vi: "Tải xuống" },
  up: { en: "Upload", vi: "Tải lên" },
  since: { en: "Since Windows started: ↓ {rx} · ↑ {tx}", vi: "Từ khi bật máy: ↓ {rx} · ↑ {tx}" },
  peak: { en: "Peak ↓ {v}", vi: "Cao nhất ↓ {v}" },
  offline: { en: "No network", vi: "Không có mạng" },
};
const T = host.strings(STR);
const el = host.el;

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
const fmt = (v, digits) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);

/**
 * A speed of `bytes` per second as [number, unit]: in bits by 1000 (Mbps, as a speed test says
 * it) or in bytes by 1024 (MB/s, as Windows shows a download). Three figures at most.
 */
function speed(bytes, unit) {
  const bits = unit !== "bytes";
  let v = bits ? bytes * 8 : bytes;
  const step = bits ? 1000 : 1024;
  const units = bits ? ["bps", "Kbps", "Mbps", "Gbps"] : ["B/s", "KB/s", "MB/s", "GB/s"];
  let i = 0;
  while (v >= step * 0.995 && i < units.length - 1) (v /= step), i++;
  return [fmt(v, i === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 2), units[i]];
}
const speedText = (b, unit) => speed(b, unit).join(" ");
/** The same in 4 characters for the tray: "850K", "21M", "2.7M". */
function compact(bytes, unit) {
  const bits = unit !== "bytes";
  let v = bits ? bytes * 8 : bytes;
  const step = bits ? 1000 : 1024;
  let i = 0;
  while (v >= step * 0.995 && i < 3) (v /= step), i++;
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)}${["", "K", "M", "G"][i]}`;
}
/** Bytes moved, by 1024: "61,2 GB". */
function size(b) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (b >= 1024 && i < units.length - 1) (b /= 1024), i++;
  return `${fmt(b, i < 2 ? 0 : 1)} ${units[i]}`;
}

function drawChart(history, unit) {
  const box = document.getElementById("chart");
  const pts = history.filter((h) => typeof h.rx === "number");
  if (pts.length < 2) return box.replaceChildren();
  const top = Math.max(1, ...pts.map((h) => Math.max(h.rx, h.tx)));
  const t0 = pts[0].t;
  const span = pts.at(-1).t - t0 || 1;
  const line = (k) => pts.map((h) => `${(((h.t - t0) / span) * 100).toFixed(2)},${(39 - (h[k] / top) * 36).toFixed(2)}`).join("L");
  const s = svg("svg", { viewBox: "0 0 100 40", preserveAspectRatio: "none" });
  s.append(
    svg("path", { class: "a-rx", d: `M0,40L${line("rx")}L100,40Z` }),
    svg("path", { class: "l-tx", d: `M${line("tx")}`, "vector-effect": "non-scaling-stroke" }),
    svg("path", { class: "l-rx", d: `M${line("rx")}`, "vector-effect": "non-scaling-stroke" }),
  );
  const peak = Math.max(...pts.map((h) => h.rx));
  box.replaceChildren(s, el("span", "c-top", speedText(top, unit)), el("span", "c-peak", T("peak", { v: speedText(peak, unit) })));
}

function draw(now, history, cfg) {
  const net = now.net;
  const unit = cfg.unit || "bits";
  const off = !net || !net.iface;
  document.getElementById("offline").hidden = !off;
  document.getElementById("offline").textContent = T("offline");
  for (const [k, id] of [["rx", "rx"], ["tx", "tx"]]) {
    const [v, u] = speed(net?.[k] || 0, unit);
    document.getElementById(id).textContent = v;
    document.getElementById(`${id}U`).textContent = u;
  }
  document.getElementById("rxL").textContent = T("down");
  document.getElementById("txL").textContent = T("up");
  document.getElementById("iface").textContent = net?.iface ? [net.iface, net.ip].filter(Boolean).join(" · ") : "";
  document.getElementById("totals").textContent = net ? T("since", { rx: size(net.rxTotal), tx: size(net.txTotal) }) : "";
  drawChart(history, unit);
}

/** Tray and pills: the download speed in 4 characters ("21M", "850K"), both speeds under it. */
function glanceOf(now, cfg) {
  const net = now?.net;
  if (!net) return null;
  const unit = cfg.unit || "bits";
  return {
    emoji: "📶",
    text: net.iface ? compact(net.rx, unit) : "–",
    sub: net.iface ? `↓ ${speedText(net.rx, unit)} · ↑ ${speedText(net.tx, unit)}\n${[net.iface, net.ip].filter(Boolean).join(" · ")}` : T("offline"),
    level: net.iface ? "ok" : "warn",
  };
}

// The app's side (views "internet", "lan" and "ports", and the app's screen) is NetView's
// (net.js): it reads the host's network watch, not the system source, which is then turned off
// (`args` false).
const inet = (config) => host.mode === "panel" || (config?.view && config.view !== "speed");
const speedParts = () => document.querySelectorAll("body > [data-part]");
const inetRoot = document.getElementById("inet");
let shown = null;

function draw2() {
  // The screen is drawn again on every answer of the host (every 2 s on Internet): the focus goes
  // back to the control that had it (by its id or data-key), not to the page.
  if (host.mode === "panel") return host.ui ? host.ui.keepFocus(inetRoot, () => NetView.screen(inetRoot)) : NetView.screen(inetRoot);
  NetView.card(inetRoot);
  host.glance(NetView.glance());
}

function show(config) {
  const on = inet(config);
  if (on !== shown) {
    shown = on;
    document.documentElement.classList.toggle("inet", on);
    document.documentElement.classList.toggle("panel", host.mode === "panel");
    for (const p of speedParts()) p.hidden = on;
    inetRoot.hidden = !on;
  }
  if (!on) return NetView.stop();
  NetView.start({ mode: host.mode === "panel" ? "panel" : "card", config, onChange: draw2 });
}

// A card of the app's views opens the app's screen on its tab.
inetRoot.addEventListener("click", async (e) => {
  if (host.mode === "panel" || e.target.closest("a,button,input,label")) return;
  await host.storage.set("tab", NetView.tabOfView()).catch(() => {});
  host.openApp?.();
});

host.widget({
  // Read with the rest of the system on the widget's refresh (2 s by default), the chart's window
  // of the host's samples (`args` gets { config, now }); nothing for the app's views.
  source: { from: "system", args: ({ config }) => (inet(config) ? false : { history: { window: config.window || "5m", max: 150 } }) },
  render({ data, config }) {
    show(config);
    if (inet(config)) return draw2();
    if (data?.now) draw(data.now, data.history || [], config);
  },
  glance: ({ data, config }) => (inet(config) ? NetView.glance() : glanceOf(data?.now, config)),
});
