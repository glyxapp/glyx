// The battery as the host reads it with the rest of the system (svc/system.rs `battery`, from
// Windows' GetSystemPowerStatus), and its last half hour from the source's samples. The notices
// are sent by the widget's runner only (one page a widget), when a reading crosses the line.
const STR = {
  charging: { en: "Charging", vi: "Đang sạc" },
  plugged: { en: "Plugged in", vi: "Đang cắm sạc" },
  full: { en: "Full, plugged in", vi: "Đã đầy, đang cắm sạc" },
  onBattery: { en: "On battery", vi: "Đang dùng pin" },
  left: { en: "{t} left", vi: "còn {t}" },
  saver: { en: "Battery saver on", vi: "Đang bật tiết kiệm pin" },
  none: { en: "This computer has no battery", vi: "Máy này không có pin" },
  hm: { en: "{h} h {m} min", vi: "{h} giờ {m} phút" },
  m: { en: "{m} min", vi: "{m} phút" },
  lowTitle: { en: "Battery low: {p}%", vi: "Pin yếu: {p}%" },
  lowBody: { en: "Plug in the charger soon.", vi: "Hãy cắm sạc sớm." },
  fullTitle: { en: "Battery full", vi: "Pin đã đầy" },
  fullBody: { en: "You can unplug the charger.", vi: "Có thể rút sạc." },
  past: { en: "Last {n} min", vi: "{n} phút qua" },
};
const T = host.strings(STR);

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** "2 h 15 min", "40 min". */
function duration(secs) {
  const m = Math.round(secs / 60);
  return m >= 60 ? T("hm", { h: Math.floor(m / 60), m: m % 60 }) : T("m", { m });
}

/** What the battery is doing, in a few words. */
function stateOf(b) {
  if (b.charging) return T("charging");
  if (b.plugged) return b.percent >= 99 ? T("full") : T("plugged");
  return T("onBattery");
}
/** The level's tone: low under `lowAt`, warning under twice that, else fine. */
const toneOf = (b, cfg) => (b.charging || b.plugged ? "ok" : b.percent <= (cfg.lowAt || 20) ? "err" : b.percent <= 2 * (cfg.lowAt || 20) ? "warn" : "ok");

function drawChart(history) {
  const box = document.getElementById("chart");
  const pts = history.filter((h) => typeof h.bat === "number");
  if (pts.length < 2) return box.replaceChildren();
  const t0 = pts[0].t;
  const span = pts.at(-1).t - t0 || 1;
  const xy = pts.map((h) => `${(((h.t - t0) / span) * 100).toFixed(2)},${(39 - (h.bat / 100) * 37).toFixed(2)}`).join("L");
  const s = svg("svg", { viewBox: "0 0 100 40", preserveAspectRatio: "none" });
  s.append(svg("path", { class: "area", d: `M0,40L${xy}L100,40Z` }), svg("path", { class: "line", d: `M${xy}`, "vector-effect": "non-scaling-stroke" }));
  box.replaceChildren(s);
  document.getElementById("past").textContent = T("past", { n: Math.max(1, Math.round(span / 60000)) });
}

function draw(now, history, cfg) {
  const b = now.battery;
  document.getElementById("none").hidden = !!b;
  document.getElementById("none").textContent = T("none");
  document.getElementById("main").hidden = !b;
  if (!b) return;
  const p = b.percent ?? 0;
  const tone = toneOf(b, cfg);
  document.documentElement.dataset.tone = tone;
  document.getElementById("fill").style.width = `${p}%`;
  document.getElementById("bolt").hidden = !b.charging;
  document.getElementById("pct").textContent = b.percent == null ? "–" : String(p);
  document.getElementById("state").textContent = stateOf(b);
  const left = !b.plugged && b.secondsLeft ? T("left", { t: duration(b.secondsLeft) }) : "";
  document.getElementById("left").textContent = [left, b.saver ? T("saver") : ""].filter(Boolean).join(" · ");
  drawChart(history);
}

function glanceOf(now, cfg) {
  const b = now?.battery;
  if (!b || b.percent == null) return null;
  const tone = toneOf(b, cfg);
  const left = !b.plugged && b.secondsLeft ? ` · ${T("left", { t: duration(b.secondsLeft) })}` : "";
  return {
    emoji: b.charging ? "⚡" : "🔋",
    text: `${b.percent}%`,
    sub: `${stateOf(b)}${left}`,
    progress: b.percent,
    level: tone === "err" ? "error" : tone,
  };
}

host.widget({
  source: { from: "system", args: () => ({ history: { window: "30m", max: 120 } }) },
  render({ data, config }) {
    if (data?.now) draw(data.now, data.history || [], config);
  },
  glance: ({ data, config }) => glanceOf(data?.now, config),
  // Notices when a reading crosses the line, from the widget's runner only.
  onData({ data, prev, config, runner }) {
    const b = data?.now?.battery;
    const was = prev?.now?.battery;
    if (!runner || !b || !was || b.percent == null || was.percent == null) return;
    const low = config.lowAt || 20;
    if (!b.plugged && b.percent <= low && (was.percent > low || was.plugged)) host.notify(T("lowTitle", { p: b.percent }), T("lowBody"));
    if (config.notifyFull && b.plugged && b.percent >= 100 && was.percent < 100) host.notify(T("fullTitle"), T("fullBody"));
  },
});
