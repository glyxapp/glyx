// A TV, in the look the user picks: old sets, a modern screen, a starship's viewscreen. The
// picture is the host's YouTube player (host.video), put over the screen this
// page draws: a sandboxed page cannot run the player itself. What the page draws shows while a
// channel tunes in (static), when it cannot play (a test card) and when the set is off.
//
// The channel, volume and power are the widget's own state, so the set comes back as it was left.
// The same page is the widget's panel (panel.js): search, new videos, add a link, the channels.
// What a link points at and what YouTube has are in youtube.js.

const STR = {
  none: { en: "Add channels in Settings", vi: "Thêm kênh trong Cài đặt" },
  bad: { en: "Not a YouTube link", vi: "Không phải liên kết YouTube" },
  gone: { en: "Video not found", vi: "Không tìm thấy video" },
  blocked: { en: "This video can't play outside YouTube", vi: "Video này không phát được ngoài YouTube" },
  noSignal: { en: "No signal", vi: "Không có tín hiệu" },
  unsupported: { en: "Open on the dashboard to watch", vi: "Mở trên dashboard để xem" },
  added: { en: "Added channel {n}", vi: "Đã thêm kênh {n}" },
  have: { en: "Already channel {n}", vi: "Đã có ở kênh {n}" },
  failed: { en: "Channel not saved, try again", vi: "Chưa lưu được kênh, hãy thử lại" },
  mute: { en: "MUTE", vi: "TẮT TIẾNG" },
  noChannel: { en: "Channel not found", vi: "Không tìm thấy kênh" },};
const T = host.strings(STR);

const $ = (id) => document.getElementById(id);
const tv = $("tv");
const screen = $("screen");

let cfg = {};
let channels = [];
let st = null; // host.state("tv")
// What the set shows now: the state's value, with this page's changes on it at once, so the set
// works the same when the state cannot be read or written.
let set = { ch: 0, vol: 60, muted: false, power: true };
let tuned = ""; // what the player has: "<kind>:<id or handle>"
// A video picked in the panel, played without being a channel; ◀ ▶ go back to the channels.
let guest = null;
let player = { state: "loading" };
let pausedByHide = false;

const now = () => set;
function save(patch) {
  set = { ...set, ...patch };
  st?.patch(patch).catch((e) => host.log("warn", "tv state not saved", e?.code || String(e)));
}
const pad = (n) => String(n).padStart(2, "0");
const mod = (n, m) => ((n % m) + m) % m;
const keyOf = (t) => (t ? `${t.kind}:${t.id || t.handle}` : "");

// ---- What the screen shows under the picture ----------------------------------------------

const snow = $("snow");
const ctx = snow.getContext("2d");
const img = ctx.createImageData(snow.width, snow.height);
let snowing = 0;
let roll = 0;
function drawSnow() {
  const d = img.data;
  roll = (roll + 1.3) % snow.height;
  for (let y = 0; y < snow.height; y++) {
    // A brighter band rolls down, as on a set that has lost the sync.
    const band = Math.abs(y - roll) < 6 ? 40 : 0;
    for (let x = 0; x < snow.width; x++) {
      const i = (y * snow.width + x) * 4;
      const g = Math.min(255, Math.random() * 235 + band) | 0;
      d[i] = d[i + 1] = d[i + 2] = g;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
function setSnow(on) {
  if (on && !snowing) {
    let last = 0;
    const loop = (t) => {
      // Nobody sees it (the window in the tray, the card parked or under another): it stops, and
      // starts again when seen (host.onVisibility below).
      if (host.visible === false) return void (snowing = 0);
      // About 30 frames a second is enough for static, and half the work.
      if (t - last > 30) (last = t), drawSnow();
      snowing = requestAnimationFrame(loop);
    };
    snowing = requestAnimationFrame(loop);
  } else if (!on && snowing) {
    cancelAnimationFrame(snowing);
    snowing = 0;
  }
}
host.onVisibility?.((seen) => seen && tv.dataset.show === "snow" && setSnow(true));

/**
 * "snow" (tuning in), "card" (a test card saying why), "off", "picture" (the player shows), or
 * "still" (a still of the channel, where there is no player).
 */
function show(what, why = "") {
  tv.dataset.show = what;
  $("why").textContent = why;
  // While the picture shows, the static is under it: not drawn.
  setSnow(what === "snow");
  tv.classList.toggle("live", what === "picture");
}

// A hiss of static when the channel changes, made here: no sound file to fetch.
let audio = null;
function hiss() {
  if (!cfg.staticSound || now().muted || host.variant === "modern") return;
  try {
    audio ??= new AudioContext();
    // The starship's screen chirps: a short rising tone, not a tube's hiss.
    if (host.variant === "space") {
      const o = audio.createOscillator();
      const g = audio.createGain();
      const t = audio.currentTime;
      o.type = "sine";
      o.frequency.setValueAtTime(660, t);
      o.frequency.exponentialRampToValueAtTime(1320, t + 0.12);
      g.gain.setValueAtTime(0.06 * (now().vol / 100), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(audio.destination);
      o.start(t);
      return o.stop(t + 0.25);
    }
    const len = Math.floor(audio.sampleRate * 0.35);
    const buf = audio.createBuffer(1, len, audio.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = audio.createBufferSource();
    const gain = audio.createGain();
    gain.gain.value = 0.12 * (now().vol / 100);
    src.buffer = buf;
    src.connect(gain).connect(audio.destination);
    src.start();
  } catch {
    // No sound: the static still shows.
  }
}

// ---- The set ------------------------------------------------------------------------------

/** What plays is named on the set only when the option says so (`showName`). */
const named = () => cfg.showName === true;

function drawPanel() {
  const s = now();
  const c = guest || channels[s.ch];
  $("num").textContent = !s.power ? "--" : guest ? (named() ? "▶" : "AV") : channels.length ? pad(s.ch + 1) : "--";
  $("name").textContent = s.power && named() ? c?.title || player.title || "" : "";
  tv.classList.toggle("names", named());
  tv.classList.toggle("paused", player.state === "paused");
  $("pp").title = $("pp").ariaLabel = player.state === "paused" ? "Play" : "Pause";
  const lv = s.muted ? 0 : s.vol;
  $("kvol").style.setProperty("--a", `${-135 + lv * 2.7}deg`);
  $("kvol").style.setProperty("--p", String(lv));
  $("kvol").dataset.v = String(lv);
  $("vwheel").style.setProperty("--v", String(lv));
  if (document.activeElement !== vslide) vslide.value = String(lv);
  vslide.style.setProperty("--v", `${lv}%`);
  [...$("leds").children].forEach((led, i) => led.classList.toggle("lit", s.vol > i * 10));
  tv.classList.toggle("muted", !!s.muted);
  $("volLabel").textContent = s.muted ? "MUTE" : "VOL";
  tv.dataset.power = s.power ? "on" : "off";
  if (host.variant === "space") drawHud(s, c, lv);
  host.glance(s.power && c ? { text: c.title || pad(s.ch + 1), sub: player.title && player.title !== c.title ? player.title : "" } : null);
}

/** The starship's HUD line and the telemetry crawling under its console. */
function drawHud(s, c, lv) {
  const ch = guest ? "AV" : channels.length ? `CH ${pad(s.ch + 1)}` : "CH --";
  const name = named() ? (c?.title || player.title || "").toUpperCase() : "";
  $("hudCh").textContent = s.power ? `VIEWSCREEN ▸ ${ch}` : "VIEWSCREEN ▸ STANDBY";
  $("hudName").textContent = s.power ? name : "";
  // A stardate: the year and how far through it, to two places.
  const d = new Date();
  const start = new Date(d.getFullYear(), 0, 1);
  const stardate = (d.getFullYear() + (d - start) / 3.156e10).toFixed(2);
  const line = [s.power ? "COMMS LINK STABLE" : "COMMS LINK OFFLINE", `SECTOR ${guest ? "AV" : pad(s.ch + 1)}`, name, `STARDATE ${stardate}`, s.muted ? "AUDIO MUTED" : `AUDIO ${lv}%`, `${channels.length} CHANNELS IN RANGE`]
    .filter(Boolean).join("  ·  ");
  const t = $("ticker");
  if (t.dataset.line !== line) (t.dataset.line = line), (t.textContent = `${line}  ·  ${line}  ·  `);
}

/** Tunes in channel `i` (wrapping round): static, then the picture once the player plays. */
async function tune(i, { osd = true, force = false } = {}) {
  const s = now();
  if (!s.power) return;
  guest = null;
  if (!channels.length) {
    tuned = "";
    await host.video.hide().catch(() => {});
    show("card", T("none"));
    return drawPanel();
  }
  const ch = mod(i, channels.length);
  if (ch !== s.ch) save({ ch });
  const c = channels[ch];
  if (osd) host.video.osd(`CH ${pad(ch + 1)}`).catch(() => {});
  if (!c.target) {
    tuned = "";
    await host.video.hide().catch(() => {});
    show("card", T("bad"));
    return drawPanel();
  }
  await play(c.target, force);
}

/** Plays a video picked in the panel, off the channels: the set shows ▶ and its name. */
async function playGuest(target, title) {
  if (!now().power) save({ power: true });
  guest = { target, title };
  host.video.osd(named() ? `▶ ${title || ""}`.trim() : "AV").catch(() => {});
  await play(target, true);
}

/** Loads `target` into the host's player: a YouTube channel as its uploads, newest first. */
async function play(target, force = false) {
  const key = keyOf(target);
  // The same channel: only the options may have changed (Scanlines, pause when hidden).
  if (key === tuned && !force) {
    placeScreen();
    return drawPanel();
  }
  tuned = key;
  player = { state: "loading" };
  show("snow");
  hiss();
  drawPanel();
  const s = now();
  let t;
  try {
    t = await yt.playable(target);
  } catch (e) {
    if (tuned !== key) return;
    tuned = "";
    // What the channel before played stops: the set shows this one's card, not the last picture.
    await host.video.hide().catch(() => {});
    show("card", T("noChannel"));
    return host.log("warn", "channel not found", e?.code || String(e));
  }
  if (tuned !== key) return;
  try {
    await host.video.load({ kind: t.kind, id: t.id, volume: s.vol, muted: s.muted });
    placeScreen();
  } catch (e) {
    if (tuned !== key) return;
    tuned = "";
    if (e?.code !== "UNSUPPORTED") await host.video.hide().catch(() => {});
    // No player here (the Widget lab, the preview of a new widget): the channel's still.
    const still = e?.code === "UNSUPPORTED" ? await stillOf(target, t) : "";
    if (tuned !== "") return;
    if (still) {
      $("still").src = still;
      show("still");
    } else {
      show("card", e?.code === "UNSUPPORTED" ? T("unsupported") : T("noSignal"));
    }
    if (e?.code !== "UNSUPPORTED") host.log("warn", "video not loaded", e?.code || String(e));
  }
}

/** A still of what `target` plays (`t`, as the player takes it): a video's, a channel's newest. */
async function stillOf(target, t) {
  if (t.kind === "video") return yt.thumbOf(t.id);
  if (target.kind === "channel") {
    const [v] = await yt.latest(target).catch(() => []);
    return v ? yt.thumbOf(v.id) : "";
  }
  return "";
}

// A flat screen: scanlines off, or a modern set, which never had them.
const plain = () => cfg.scanlines === false || host.variant === "modern";

// The host keeps its player over the screen as the card changes size (glyx-sdk.js videoScreen).
function placeScreen() {
  const r = getComputedStyle(screen).borderTopLeftRadius.split(" ")[0];
  const radius = r.endsWith("%") ? (parseFloat(r) / 100) * screen.offsetWidth : parseFloat(r) || 0;
  // Covered by another card of its stack, the set pauses as it does with Glyx hidden, unless the
  // option says to play on in the background.
  host.video.screen(now().power ? screen : null, { look: host.variant === "space" ? "holo" : plain() ? "plain" : "crt", radius, mono: host.variant === "mono", pauseHidden: cfg.pauseHidden !== false }).catch(() => {});
}

async function power(on) {
  save({ power: on });
  if (on) {
    tuned = "";
    await tune(now().ch);
  } else {
    tuned = "";
    player = { state: "off" };
    tv.classList.add("switching-off");
    setTimeout(() => tv.classList.remove("switching-off"), 500);
    show("off");
    await host.video.hide().catch(() => {});
    drawPanel();
  }
}

/**
 * Sets the volume, 0–100 (0 mutes). `keep` false while a knob is dragged: the player and the set
 * follow at once, the state is written when it is let go.
 */
function setVolume(v, { osd = true, keep = true } = {}) {
  const vol = Math.max(0, Math.min(100, Math.round(v)));
  const muted = vol === 0;
  const was = set;
  if (keep) save({ vol, muted });
  else set = { ...set, vol, muted };
  if (vol !== was.vol || muted !== was.muted) {
    host.video.volume(vol).catch(() => {});
    if (muted !== !!was.muted || !muted) (muted ? host.video.mute() : host.video.unmute()).catch(() => {});
  }
  if (osd) host.video.osd(muted ? T("mute") : `VOL ${"▮".repeat(Math.round(vol / 10))}${"▯".repeat(10 - Math.round(vol / 10))}`, 1500).catch(() => {});
  drawPanel();
}

function toggleMute() {
  const s = now();
  if (s.muted) {
    const vol = s.vol || 40;
    save({ muted: false, vol });
    host.video.volume(vol).catch(() => {});
    host.video.unmute().catch(() => {});
    host.video.osd(`VOL ${"▮".repeat(Math.round(vol / 10))}${"▯".repeat(10 - Math.round(vol / 10))}`).catch(() => {});
  } else {
    save({ muted: true });
    host.video.mute().catch(() => {});
    host.video.osd(T("mute")).catch(() => {});
  }
  drawPanel();
}

host.video.onState((s) => {
  player = s;
  // The host started it muted (it would not start with sound): the knob shows it. Only that
  // mute: a delivery still saying muted just after an unmute does not mute the set again.
  if (s.autoMuted && s.muted && !set.muted && s.state === "playing") save({ muted: true });
  if (!now().power) return;
  // The picture is on the screen once the host shows it; static until then.
  if ((s.state === "playing" || s.state === "paused") && s.shown !== false) show("picture");
  else if (s.state === "playing" || s.state === "paused") show("snow");
  else if (s.state === "error") {
    const code = s.error;
    show("card", code === 100 || code === 2 ? T("gone") : code === 101 || code === 150 || code === 153 ? T("blocked") : T("noSignal"));
  } else if (tv.dataset.show !== "card") show("snow");
  drawPanel();
});

// ---- Controls -----------------------------------------------------------------------------

// From a video picked in the panel, ▶ goes back to the channel the set was on, ◀ to the one before.
const step = (d) => (guest ? tune(now().ch + Math.min(0, d), { force: true }) : tune(now().ch + d));
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
// Each set has the volume control of its time (index.html .vol-ctl): a knob (Wood), a thumbwheel
// (Space age), − + buttons (Silver), a fader (Black and white), a thin slider (Modern). All of
// them, and the wheel over any of them, set the same volume; the VOL label mutes.
const level = () => (set.muted ? 0 : set.vol);

/** The knob and the thumbwheel turn as they are dragged, up or right louder; `click` on a tap. */
function dragVolume(el, click) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const from = { x: e.clientX, y: e.clientY, vol: level() };
    let dragged = false;
    const move = (ev) => {
      const d = from.y - ev.clientY + (ev.clientX - from.x);
      if (!dragged && Math.abs(d) < 3) return;
      dragged = true;
      setVolume(from.vol + d * 0.8, { keep: false });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      if (dragged) save({ vol: set.vol, muted: set.muted });
      else click?.();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  });
}
dragVolume($("kvol"), toggleMute);
dragVolume($("vwheel"));

// − and +: a step a press, and on while held.
for (const [id, d] of [["vdown", -5], ["vup", 5]]) {
  const b = $(id);
  let timer = 0;
  const stop = () => {
    clearInterval(timer);
    if (timer) save({ vol: set.vol, muted: set.muted });
    timer = 0;
  };
  b.addEventListener("pointerdown", (e) => {
    // A second finger on a button already held adds nothing (and would leave the first one's timer running).
    if (e.button !== 0 || timer) return;
    setVolume(level() + d, { keep: false });
    timer = setInterval(() => setVolume(level() + d, { keep: false }), 140);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, stop);
  b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setVolume(level() + d)));
}

// The fader and the slider: the player follows as they move, the state is written when let go.
const vslide = $("vslide");
vslide.addEventListener("input", () => setVolume(Number(vslide.value), { keep: false }));
vslide.addEventListener("change", () => save({ vol: set.vol, muted: set.muted }));

$("volLabel").onclick = () => toggleMute();
for (const id of ["kvol", "vwheel"]) {
  $(id).addEventListener("keydown", (e) => {
    if (id === "kvol" && (e.key === "Enter" || e.key === " ")) return e.preventDefault(), toggleMute();
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (d) e.preventDefault(), setVolume(level() + d * 5);
  });
}
$("power").onclick = () => power(!now().power);
// Pause covers the picture with its still and PAUSE (the host's cover), never YouTube's own screen.
$("pp").onclick = () => {
  if (!now().power) return;
  if (player.state === "paused") host.video.play().catch(() => {});
  else host.video.pause().catch(() => {});
};
// A click on the screen turns a set that is off on; it never pauses the picture.
screen.onclick = () => !now().power && power(true);

// The wheel over the volume control turns it; over the screen or the channel buttons, the channel. A burst of wheel events
// (a touchpad) moves one channel, not ten.
let wheelAt = 0;
function wheel(e, what) {
  e.preventDefault();
  e.stopPropagation();
  const d = e.deltaY > 0 ? -1 : 1;
  if (what === "vol") return setVolume((now().muted ? 0 : now().vol) + d * 5);
  if (e.timeStamp - wheelAt < 250) return;
  wheelAt = e.timeStamp;
  step(-d);
}
screen.addEventListener("wheel", (e) => wheel(e, "ch"), { passive: false });
$("volCtl").addEventListener("wheel", (e) => wheel(e, "vol"), { passive: false });
for (const id of ["prev", "next"]) $(id).addEventListener("wheel", (e) => wheel(e, "ch"), { passive: false });

// The window hidden: the set pauses, and plays again when it shows, if it paused it.
document.addEventListener("visibilitychange", () => {
  if (!cfg.pauseHidden || !now().power) return;
  if (document.hidden && player.state === "playing") {
    pausedByHide = true;
    host.video.pause().catch(() => {});
  } else if (!document.hidden && pausedByHide) {
    pausedByHide = false;
    host.video.play().catch(() => {});
  }
});

// A YouTube link dropped on the set becomes its next channel (host.config.patch, a list op).
host.onDrop(async ({ value }) => {
  const target = yt.parseLink(value);
  if (!target) return host.toast(T("bad"));
  const at = channels.findIndex((c) => keyOf(c.target) === keyOf(target));
  if (at >= 0) {
    host.toast(T("have", { n: pad(at + 1) }));
    return tune(at);
  }
  try {
    await host.config.patch({ channels: { $append: { url: yt.linkOf(target), title: "" } } });
    host.toast(T("added", { n: pad(channels.length + 1) }));
  } catch (e) {
    if (e?.code !== "NOT_SAVED") host.toast(T("failed"));
  }
});

// ---- Start, and the options changed ---------------------------------------------------------

// Focused, the set stands alone on the desktop: no card or window round it (a bare focus).
host.setHeader({ refresh: false, focus: "bare" });
const ready = host.state("tv", { default: set }).then((h) => {
  st = h;
  set = { ...set, ...h.value };
  // Another page of this widget changed it (its card loaded twice): this one follows.
  h.onChange((v, { by }) => {
    if (by === "self") return;
    const was = set.seen;
    set = { ...set, ...v };
    // The panel showed the new videos: the badge goes.
    if (set.seen !== was && host.mode !== "panel") countNew().catch(() => {});
  });
});

// The panel: Play tunes in what was picked; a channel picked from the list, that channel.
host.onPanelResult((r) => {
  const p = r?.play;
  if (p) {
    const t = p.kind === "channel" ? { kind: "channel", id: p.id, handle: p.handle } : { kind: p.kind === "playlist" ? "playlist" : "video", id: p.id };
    playGuest(t, p.title);
  } else if (typeof r?.style === "string") {
    // Saved as a pick in the ⋯ menu would be; the page loads again in the new look.
    host.actions.choose("style", r.style);
  } else if (Number.isInteger(r?.tune)) {
    if (!now().power) save({ power: true });
    tune(r.tune, { force: true });
  }
});

/**
 * How many videos the YouTube channels on the set put up since the panel's New videos last
 * showed them: the ★ button's badge. The first time, the newest so far count as seen.
 */
async function countNew() {
  const subs = channels.filter((c) => c.target?.kind === "channel");
  if (!subs.length) return host.actions.update("latest", { badge: null });
  const lists = await Promise.all(subs.map((c) => yt.latest(c.target).catch(() => [])));
  const times = lists.flat().map((v) => v.published);
  if (!times.length) return;
  if (!set.seen) return save({ seen: Math.max(...times) });
  const n = times.filter((t) => t > set.seen).length;
  host.actions.update("latest", { badge: n ? (n > 99 ? "99+" : n) : null });
}

host.onRefresh(async (reason) => {
  await ready.catch(() => {});
  if (host.mode === "panel") return renderPanel(reason, await host.config(), st);
  const first = !Object.keys(cfg).length;
  cfg = await host.config();
  channels = (cfg.channels || []).map((c) => ({ title: (c?.title || "").trim(), target: yt.parseLink(c?.url) }));
  // A channel removed or moved above the one on: the set stays on what it plays, which is now
  // at another number, instead of tuning to the one that took its place.
  if (tuned && !guest && keyOf(channels[now().ch]?.target) !== tuned) {
    const at = channels.findIndex((c) => keyOf(c.target) === tuned);
    if (at >= 0) save({ ch: at });
  }
  tv.classList.toggle("flat", plain());
  tv.dataset.look = host.variant || "modern";
  countNew().catch(() => {});
  // Muted from the start: the first time the set is on, or every start when the option says so.
  if (first && cfg.startMuted && !now().muted) save({ muted: true });
  // Run off its page (the tray, a pill): no screen and no player, so no static nor its hiss;
  // what is on goes to the glance.
  if (host.mode === "headless") return drawPanel();
  if (!now().power) {
    show("off");
    return drawPanel();
  }
  // A video picked in the panel plays on; only the screen's look may have changed.
  if (guest) return placeScreen();
  await tune(now().ch, { osd: first });
});
