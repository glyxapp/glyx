const STR = {
  memory: { en: "Memory", vi: "Bộ nhớ" },
  collecting: { en: "collecting · 5 min", vi: "đang ghi · 5 phút" },
  free: { en: "{size} free", vi: "còn {size}" },
  disk: { en: "Disk {disk}", vi: "Ổ {disk}" },
  avg: { en: "avg {v}%", vi: "TB {v}%" },
  peak: { en: "peak {v}%", vi: "đỉnh {v}%" },
  cores: { en: "{n} cores", vi: "{n} nhân" },
  threads: { en: "{n} threads", vi: "{n} luồng" },
  upShort: { en: "up {d}d {h}h", vi: "chạy {d} ngày {h} giờ" },
  upShortH: { en: "up {h}h {m}m", vi: "chạy {h} giờ {m} phút" },
  upLong: { en: "{d}d {h}h {m}m", vi: "{d} ngày {h} giờ {m} phút" },
  upLongH: { en: "{h}h {m}m", vi: "{h} giờ {m} phút" },
  uptime: { en: "Uptime", vi: "Đã chạy" },
  processor: { en: "Processor", vi: "Bộ xử lý" },
  clock: { en: "Base clock", vi: "Xung nhịp" },
  memFree: { en: "Memory free", vi: "Bộ nhớ còn trống" },
  hotCpu: { en: "CPU at {v}% for a minute", vi: "CPU ở mức {v}% suốt một phút" },
  hotRam: { en: "Memory at {v}%", vi: "Bộ nhớ đã dùng {v}%" },
  hotDisk: { en: "{disk} {v}% full", vi: "{disk} đã đầy {v}%" },
};
const T = host.strings(STR);
const el = host.el;
/** `v` with `d` decimals, in the widget's language (19.4 or 19,4). */
const num = (v, d = 0) => new Intl.NumberFormat(host.locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

const GB = 1024 ** 3;
const gb = (bytes) => `${num(bytes / GB, bytes >= 100 * GB ? 0 : 1)} GB`;
const ghz = (mhz) => `${num(mhz / 1000, 1)} GHz`;

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
const clampPct = (v) => Math.min(100, Math.max(0, v));

/**
 * Area chart of recent readings, newest on the right, padded to HISTORY slots, on a scale of 0
 * to `top`. Until the history is full, a dashed line carries the oldest reading to the left edge
 * and, while most of the window is still empty, a note says so. The area fades down from the
 * series colour (a gradient per kind: there is one trace of each on the page).
 */
function spark(kind, values, { top = 100, filling } = {}) {
  const svg = svgEl("svg", { viewBox: `0 0 ${HISTORY - 1} 100`, preserveAspectRatio: "none" });
  const fade = svgEl("linearGradient", { id: `fade-${kind}`, x1: 0, y1: 0, x2: 0, y2: 1 });
  fade.append(svgEl("stop", { offset: 0, class: "s0" }), svgEl("stop", { offset: 1, class: "s1" }));
  svg.append(fade);
  const off = Math.max(0, HISTORY - values.length);
  const y = (v) => (100 - (Math.min(top, Math.max(0, v)) / top) * 100).toFixed(1);
  const pts = values.map((v, i) => `${off + i},${y(v)}`);
  if (values.length && off) svg.append(svgEl("path", { d: `M0,${y(values[0])}H${off}`, class: "guide", "vector-effect": "non-scaling-stroke" }));
  if (pts.length >= 2) {
    svg.append(
      svgEl("path", { d: `M${off},100L${pts.join("L")}L${HISTORY - 1},100Z`, fill: `url(#fade-${kind})` }),
      svgEl("path", { d: `M${pts.join("L")}`, class: "line", "vector-effect": "non-scaling-stroke" }),
    );
  }
  return el("div", "spark", svg, el("span", "s-top", `${top}%`), filling ? el("span", "s-wait", T("collecting")) : null);
}

/** The top of the CPU scale: 25, 50 or 100%, with room above the recent peak. */
const scaleTop = (peak) => [25, 50].find((t) => peak * 1.2 <= t) ?? 100;

/** A ring filled to `pct`, for the mini square. */
function ring(pct) {
  const svg = svgEl("svg", { class: "ring", viewBox: "0 0 36 36" });
  svg.append(
    svgEl("circle", { class: "track", cx: 18, cy: 18, r: 16 }),
    svgEl("circle", { class: "arc", cx: 18, cy: 18, r: 16, pathLength: 100, "stroke-dasharray": `${clampPct(pct).toFixed(1)} 100` }),
  );
  return svg;
}

const heat = (pct) => (pct >= 95 ? "hot" : pct >= 80 ? "warn" : "");

const bar = (pct) => {
  const fill = el("i");
  fill.style.width = `${clampPct(pct)}%`;
  return el("div", "bar", fill);
};

/**
 * A usage tile (`kind`: cpu, ram or disk): the CSS lays it out as a row or as a block. `more`
 * extends the note where the tile is wide; `trace` is its spark().
 */
function tile(kind, name, pct, { note, more, trace } = {}) {
  return el("div", `tile ${kind} ${heat(pct)}`,
    el("span", "t-name", name),
    note ? el("span", "t-note", note, more ? el("span", "more", ` · ${more}`) : null) : null,
    el("b", "t-val", num(pct), el("small", "", "%")),
    bar(pct),
    trace);
}

/** A glance cell: name, value and a bar, or a ring in the mini square. */
function cell(kind, name, pct) {
  return el("div", `cell ${kind} ${heat(pct)}`, ring(pct), el("span", "c-name", name), el("b", "c-val", `${num(pct)}%`), bar(pct));
}

function uptime(secs, long) {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (long) return T(d ? "upLong" : "upLongH", { d, h, m });
  return T(d ? "upShort" : "upShortH", { d, h, m });
}

const ICON_COLOR = "#4cc2ff";
const CPU_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${ICON_COLOR}" stroke-width="2" stroke-linecap="round"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="${ICON_COLOR}"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>`;
const RAM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${ICON_COLOR}" stroke-width="2" stroke-linecap="round"><rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 11v2M10 11v2M14 11v2M18 11v2M5 17v3M19 17v3"/></svg>`;

const level = (pct) => (pct >= 95 ? "error" : pct >= 85 ? "warn" : "ok");

// Recent CPU readings for `cpuGraph: spark`: the last 12, about a minute at the default 5 s.
const SPARK_LEN = 12;
// The widget's own charts: the last 60 readings of five minutes, five minutes at the default 5 s.
// The host keeps them with the time of each reading, one ring for every System widget, and in its
// cache, so a restart draws the last minutes at once (docs/widget-data.md §7.5).
const HISTORY = 60;
const WINDOW = 5 * 60 * 1000;

function cpuNote(s, detail) {
  if (detail === "threads" && s.cpuThreads) return T("threads", { n: s.cpuThreads });
  if (detail === "clock" && s.cpuMhz) return ghz(s.cpuMhz);
  return undefined;
}

/**
 * Channels for glyx.yml: "cpu", "ram", and "" (both in one pill). The channel goes inside the
 * glance: host.glance reads it from there when setting (its second argument only clears).
 */
function labels(s, history, cfg, icons) {
  const cpu = Math.round(s.cpu);
  const ram = Math.round((s.memUsed / s.memTotal) * 100);
  const ramNote = `${num(s.memUsed / GB, 1)}/${num(s.memTotal / GB, 1)} GB`;
  const cpuRow = {
    name: "CPU",
    value: `${cpu}%`,
    progress: cpu,
    level: level(cpu),
    note: cpuNote(s, cfg.cpuDetail),
    spark: cfg.cpuGraph === "spark" ? history.slice(-SPARK_LEN).map((r) => r.cpu) : undefined,
  };
  const ramRow = { name: "RAM", value: `${ram}%`, progress: ram, level: level(ram), note: ramNote };
  const tooltip = `CPU ${cpu}%${cpuRow.note ? ` · ${cpuRow.note}` : ""}\nRAM ${ram}% · ${ramNote}`;
  // The tray and pills show them only when glyx.yml names this widget there; "" also names the card.
  return [
    { icon: icons.cpu, text: `${cpu}%`, tooltip, rows: [cpuRow, ramRow] },
    { channel: "cpu", icon: icons.cpu, text: `${cpu}%`, tooltip, rows: [cpuRow] },
    { channel: "ram", icon: icons.ram, text: `${ram}%`, tooltip, rows: [ramRow] },
  ];
}

function cpuInfo(s) {
  return [cores(s), s.cpuMhz && ghz(s.cpuMhz)].filter(Boolean).join(" · ");
}

const cores = (s) => [s.cpuCores && T("cores", { n: s.cpuCores }), s.cpuThreads && T("threads", { n: s.cpuThreads })].filter(Boolean).join(" · ");

/**
 * Asks for attention while something is at 95% or more: memory or a disk at once, the CPU only
 * when it has stayed there for a minute (a build or an update spikes it for a few seconds).
 */
function presence(history, cpuPct, memPct, disks) {
  const now = Date.now();
  let cpuHot = false;
  // A gap in the readings (the app was closed, history restored from the cache) ends the run.
  for (let i = history.length - 1; i >= 0 && history[i].cpu >= 95; i--) {
    if (i < history.length - 1 && history[i + 1].t - history[i].t > 90_000) break;
    if (now - history[i].t >= 60_000) {
      cpuHot = true;
      break;
    }
  }
  const why = [
    cpuHot && T("hotCpu", { v: num(cpuPct) }),
    memPct >= 95 && T("hotRam", { v: num(memPct) }),
    ...disks.filter((d) => d.pct >= 95).map((d) => T("hotDisk", { disk: d.mount, v: num(d.pct) })),
  ].filter(Boolean);
  return [why.length ? "alert" : "normal", { level: "error", reason: why.join(" · ") }];
}

/** The attention presence() worked out, told to the host only when it changes. */
let asked = "";
function ask(args) {
  const json = JSON.stringify(args);
  if (json === asked) return;
  asked = json;
  host.setPresence(...args);
}

/**
 * Each disk once: a disk filling up (from 80%) first, fullest first; then the system disk, the
 * rest in mount order. Wherever disks are cut (a glance, a short card), the one that needs a look stays.
 */
function disksOf(s) {
  const seen = new Set();
  const system = (d) => /^c:/i.test(d.mount) || d.mount === "/";
  const rank = (d) => (d.pct >= 80 ? 2 : system(d) ? 1 : 0);
  return s.disks.filter((d) => !seen.has(d.mount) && seen.add(d.mount))
    .map((d) => ({ ...d, mount: d.mount.replace(/\\$/, ""), pct: ((d.total - d.available) / d.total) * 100 }))
    .sort((a, b) => rank(b) - rank(a) || (rank(a) === 2 ? b.pct - a.pct : 0));
}

function draw(s, history) {
  const memPct = (s.memUsed / s.memTotal) * 100;
  const disks = disksOf(s);
  const cpus = history.map((r) => r.cpu);
  const avg = cpus.reduce((a, b) => a + b, 0) / cpus.length;
  const peak = Math.max(...cpus);
  const filling = history.length < HISTORY && Date.now() - history[0].t < WINDOW * 0.8;
  const diskTile = (d) => {
    // "Disk S:", and the volume's name when it says more than the letter ("S: S" said nothing).
    const bare = (x) => String(x || "").replace(/[:\\/]+$/, "").toLowerCase();
    const title = d.name && bare(d.name) !== bare(d.mount) ? ` · ${d.name}` : "";
    return tile("disk", `${T("disk", { disk: d.mount })}${title}`, d.pct, { note: T("free", { size: gb(d.available) }) });
  };
  document.getElementById("glance").replaceChildren(
    cell("cpu", "CPU", s.cpu),
    cell("ram", "RAM", memPct),
    ...disks.map((d) => cell("disk", d.mount, d.pct)),
  );
  document.getElementById("live").replaceChildren(
    tile("cpu", "CPU", s.cpu, {
      note: T("avg", { v: num(avg) }), more: T("peak", { v: num(peak) }),
      trace: spark("cpu", cpus, { top: scaleTop(peak), filling }),
    }),
    tile("ram", T("memory"), memPct, {
      note: `${num(s.memUsed / GB, 1)} / ${gb(s.memTotal)}`, more: T("free", { size: gb(s.memTotal - s.memUsed) }),
      trace: spark("ram", history.map((r) => r.ram), { filling }),
    }),
    // The first disk as a third block, for a narrow and short card (6×4).
    disks.length ? diskTile(disks[0]) : null,
  );
  document.getElementById("disks").replaceChildren(...disks.map(diskTile));
  const row = (name, value) => el("li", "", el("span", "", name), el("b", "", value));
  document.getElementById("facts").replaceChildren(...[
    row(T("uptime"), uptime(s.uptime, true)),
    s.cpuCores || s.cpuThreads ? row(T("processor"), cores(s)) : null,
    s.cpuMhz ? row(T("clock"), ghz(s.cpuMhz)) : null,
    row(T("memFree"), gb(s.memTotal - s.memUsed)),
  ].filter(Boolean));
  const foot = document.getElementById("uptime");
  foot.textContent = foot.title = [uptime(s.uptime), cpuInfo(s)].filter(Boolean).join(" · ");
}

host.widget({
  // The host reads the system for every System widget at once (svc/provided.rs), on the widget's
  // refresh in glyx.yml or the manifest's (5 s, at least 2 s), also while it is on another page.
  source: { from: "system", args: () => ({ history: { window: "5m", max: HISTORY } }) },
  icons: { cpu: CPU_SVG, ram: RAM_SVG },
  render({ data }) {
    if (data?.history.length) draw(data.now, data.history);
  },
  // The card's or its hidden frame's (never a panel's, so one per widget), also while it is on
  // another page with a pill (its page does not draw then). The alert too: it follows the data
  // held as well as each reading, so a page loaded again asks at once.
  glance: ({ data, config, icons }) => {
    if (!data) return null;
    if (data.history.length) ask(presence(data.history, data.now.cpu, (data.now.memUsed / data.now.memTotal) * 100, disksOf(data.now)));
    return labels(data.now, data.history, config, icons);
  },
});
