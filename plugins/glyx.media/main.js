// What is playing, from Windows' media controls through the host (host.media, svc/media.rs):
// read on the widget's refresh (every 2 s), the progress moved on each second in between while
// it plays, and play / pause / previous / next sent back to the app that plays. The cover comes
// only when it is not the one the page holds (`have`), and is painted only when it changed.
const STR = {
  nothing: { en: "Nothing is playing", vi: "Không có gì đang phát" },
  hint: { en: "Play music or a video in any app", vi: "Phát nhạc hay video trong app bất kỳ" },
  play: { en: "Play", vi: "Phát" },
  pause: { en: "Pause", vi: "Tạm dừng" },
  next: { en: "Next", vi: "Bài tiếp" },
  previous: { en: "Previous", vi: "Bài trước" },
  paused: { en: "Paused", vi: "Đã tạm dừng" },
  unknown: { en: "Unknown title", vi: "Không rõ tên" },
};
const T = host.strings(STR);

const $ = (id) => document.getElementById(id);
let now = null;
/** The cover the host sent last and its key; a reading without `cover` means it is still this one. */
let cover = { key: null, url: "" };
/** The images #art and #bg show: setting one again, a data URL of up to 530 KB, decodes it again. */
const painted = {};
function paint(id, url) {
  if (painted[id] === url) return;
  painted[id] = url;
  $(id).style.backgroundImage = url ? `url("${url}")` : "";
}
/** The second tick, held only while the track plays: paused, the bar does not move. */
let stopTick = null;
function ticking(on) {
  if (on && !stopTick) stopTick = host.onTick("second", progress);
  else if (!on && stopTick) {
    stopTick();
    stopTick = null;
  }
}

/** Where the track is now, in ms: as Windows last said, plus the time since while it plays. */
function positionOf(m) {
  if (m.positionMs == null) return null;
  const since = m.status === "playing" && m.updatedAt ? Math.max(0, Date.now() - m.updatedAt) : 0;
  const pos = m.positionMs + since;
  return m.durationMs ? Math.min(pos, m.durationMs) : pos;
}
const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
};

function progress() {
  const m = now;
  const bar = $("bar");
  const pos = m ? positionOf(m) : null;
  const show = !!(m && m.durationMs && pos != null);
  $("prog").hidden = !show;
  if (!show) return;
  bar.style.width = `${(pos / m.durationMs) * 100}%`;
  $("pos").textContent = clock(pos);
  $("dur").textContent = clock(m.durationMs);
}

function draw(m, cfg) {
  now = m;
  const playing = m?.status === "playing";
  document.documentElement.toggleAttribute("data-playing", playing);
  $("empty").hidden = !!m;
  $("np").hidden = !m;
  $("nothing").textContent = T("nothing");
  $("hint").textContent = T("hint");
  ticking(playing);
  if (!m) {
    paint("bg", "");
    return;
  }
  const url = cover.url;
  paint("art", url);
  $("art").classList.toggle("none", !url);
  paint("bg", url && cfg.backdrop !== false ? url : "");
  $("title").textContent = m.title || T("unknown");
  $("artist").textContent = [m.artist, m.album].filter(Boolean).join(" · ");
  $("app").textContent = [m.app, playing ? "" : T("paused")].filter(Boolean).join(" · ");
  $("np").title = [m.title, m.artist, m.album, m.app].filter(Boolean).join(" · ");
  const btn = (id, on, label) => {
    $(id).disabled = !on;
    $(id).setAttribute("aria-label", label);
    $(id).title = label;
  };
  btn("prev", m.canPrevious, T("previous"));
  btn("next", m.canNext, T("next"));
  btn("toggle", playing ? m.canPause : m.canPlay || m.canPause, playing ? T("pause") : T("play"));
  progress();
}

function glanceOf(m) {
  if (!m) return { emoji: "🎵", text: "–", sub: T("nothing"), stage: "none" };
  const playing = m.status === "playing";
  return {
    emoji: playing ? "🎵" : "⏸️",
    text: playing ? "▶" : "❚❚",
    stage: playing ? "now" : "idle",
    sub: `${m.title || T("unknown")}${m.artist ? `\n${m.artist}` : ""}`,
    tooltip: [m.title, m.artist, m.app].filter(Boolean).join(" · "),
  };
}

let cfg = {};
async function read() {
  const m = await host.media(cover.key ? { have: cover.key } : undefined);
  if (m && m.cover !== undefined) cover = { key: m.coverKey || null, url: m.cover || "" };
  draw(m, cfg);
  host.glance(glanceOf(m));
}

/** A button: the command, then what plays again a moment later, when the app has answered. */
async function send(action) {
  try {
    await host.media.command(action);
  } finally {
    setTimeout(() => read().catch(() => {}), 350);
  }
}
$("toggle").addEventListener("click", () => send("toggle"));
$("prev").addEventListener("click", () => send("previous"));
$("next").addEventListener("click", () => send("next"));

host.setHeader({ refresh: false });
host.onRefresh(async (reason) => {
  if (reason === "init" || reason === "config") cfg = (await host.config()) || {};
  await read();
});
