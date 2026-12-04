// A widget's video player (host.video, permissions.video): the shell's own frame over the card,
// where the widget's page says its screen is. A plugin's page is sandboxed with allow-scripts
// only, and a YouTube player does not run in a frame nested in one (it needs storage and an
// origin to send as its referrer), so the page cannot hold the player itself. It draws its
// screen, tells where it is, and drives the player through the host: load, play, pause, volume.
// The page never reaches YouTube; the host checks each id against the plugin's permission.
//
// The player takes no pointer: clicks and the wheel fall through to the page under it, whose
// controls drive it. It shows once it plays (or stands paused), so the page's own screen (static,
// a test card) is what shows while a channel loads or fails.

import { h } from "./dom.js";
import { t } from "./i18n.js";

const ORIGIN = "https://www.youtube-nocookie.com";
const STATES = { "-1": "unstarted", 0: "ended", 1: "playing", 2: "paused", 3: "buffering", 5: "cued" };
const COMMANDS = { play: "playVideo", pause: "pauseVideo", mute: "mute", unmute: "unMute", volume: "setVolume", seek: "seekTo", next: "nextVideo", previous: "previousVideo" };

let env = null;
/** Players by the window of their YouTube frame, to route what YouTube posts. */
const byFrame = new Map();

/** `e`: { invoke, post(w, msg) }. */
export function initVideo(e) {
  env = e;
  addEventListener("message", heard);
}

/**
 * Answers a host.video call of widget `w`'s page: "video.load" (checked by the host against the
 * plugin's permission), "video.place", "video.command", "video.hide". Only a card has a player.
 */
export async function videoCall(w, method, args, from) {
  if (from !== "card") throw { code: "UNSUPPORTED", message: "host.video plays on the dashboard's card only" };
  switch (method) {
    case "video.load": {
      const asked = w.frame;
      await env.invoke("plugin_call", { instanceId: w.id, method, args, frame: asked });
      // The host's check took a while: the card may have gone, or its page loaded again (whose
      // player, if it wants one, it asks for itself). A player is put over a card that is there.
      if (w.frame !== asked || !w.el?.isConnected) return null;
      load(player(w), args);
      return null;
    }
    case "video.place":
      place(player(w), args);
      return null;
    case "video.command": {
      const p = w.video;
      const func = COMMANDS[args?.name];
      if (!func) throw { code: "BAD_ARGS", message: `"${args?.name}" is not a video command` };
      if (!p?.loaded) return null;
      const n = Number(args.value);
      if (func === "setVolume") command(p, func, [Math.max(0, Math.min(100, Math.round(n) || 0))]);
      else if (func === "seekTo") command(p, func, [Math.max(0, n || 0), true]);
      else command(p, func);
      // Muted or unmuted by the page: no longer the host's own mute (autoMuted).
      if (func === "mute" || func === "unMute") {
        p.autoMuted = false;
        // YouTube tells the new mute with its next delivery; until then it is what was asked.
        p.info.muted = func === "mute";
        tellState(p);
      }
      return null;
    }
    case "video.osd":
      osd(player(w), args);
      return null;
    case "video.hide":
      dropVideo(w);
      return null;
  }
  throw { code: "BAD_ARGS", message: `Unknown method ${method}` };
}

/** Takes the player away: the page loaded again, or asked it to go. */
export function dropVideo(w) {
  const p = w.video;
  if (!p) return;
  p.watch.disconnect();
  if (p.frame) byFrame.delete(p.frame.contentWindow);
  clearInterval(p.listen);
  clearTimeout(p.kick);
  clearTimeout(p.reveal);
  p.reveal = 0;
  p.box.remove();
  w.video = null;
}

/**
 * Whether card `w` is out of sight: not laid out, or under another card of its stack, which is
 * only `visibility: hidden` (actions.css .stack-off), so it keeps its size and its frame runs.
 */
const outOfSight = (w) => !w.el.isConnected || !w.el.offsetWidth || w.el.classList.contains("stack-off");

/**
 * Card `w` went out of sight or came back (its stack turned, it was laid out again): a player out
 * of sight pauses, and plays on once it shows again if that pause was this one's. A page that
 * said `pauseHidden: false` (its widget plays in the background) is left playing.
 */
export function videoSight(w) {
  const p = w.video;
  if (!p) return;
  if (p.pauseHidden && outOfSight(w)) {
    // Buffering counts: it plays on as soon as its data comes.
    if (p.playing || p.buffering) {
      p.sightPaused = true;
      command(p, "pauseVideo");
    }
  } else if (p.sightPaused) {
    p.sightPaused = false;
    command(p, "playVideo");
  }
}

function player(w) {
  if (w.video) return w.video;
  const glass = h("div", { class: "w-video-glass" });
  // Paused, YouTube draws its own play button and "More videos" over the picture: covered by the
  // video's still and a VCR's PAUSE.
  const cover = h("div", { class: "w-video-cover" }, h("span", {}, "❚❚ PAUSE"));
  const box = h("div", { class: "w-video", hidden: true }, cover, glass);
  w.el.append(box);
  const p = { w, box, glass, cover, still: "", frame: null, loaded: null, rect: null, shown: true, pauseHidden: true, playing: false, info: {}, told: "", listen: 0 };
  // The card and its page change size (a resize, the header shown on hover): the screen moves.
  p.watch = new ResizeObserver(() => {
    layout(p);
    videoSight(w);
  });
  p.watch.observe(w.el);
  p.watch.observe(w.iframe);
  return (w.video = p);
}

function load(p, { kind = "video", id, start = 0, muted = false, volume = null }) {
  if (p.frame) byFrame.delete(p.frame.contentWindow);
  p.frame?.remove();
  clearInterval(p.listen);
  clearTimeout(p.kick);
  clearTimeout(p.reveal);
  p.reveal = 0;
  const q = new URLSearchParams({
    enablejsapi: "1", autoplay: "1", controls: "0", disablekb: "1", fs: "0", iv_load_policy: "3",
    playsinline: "1", rel: "0", origin: location.origin, mute: muted ? "1" : "0",
  });
  if (start > 0) q.set("start", String(Math.floor(start)));
  // One video plays round again, as a channel would; a playlist goes on to its next.
  if (kind === "playlist") q.set("list", id);
  else q.set("loop", "1"), q.set("playlist", id);
  const src = `${ORIGIN}/embed/${kind === "playlist" ? "videoseries" : id}?${q}`;
  const frame = h("iframe", { src, title: t("Video"), allow: "autoplay; encrypted-media", referrerpolicy: "strict-origin-when-cross-origin", tabindex: "-1" });
  p.box.prepend(frame);
  p.frame = frame;
  p.loaded = { kind, id, volume };
  p.ready = false;
  p.playing = false;
  p.buffering = false;
  p.autoMuted = false;
  p.sightPaused = false;
  p.info = {};
  p.told = "";
  byFrame.set(frame.contentWindow, p);
  p.box.classList.remove("on", "starting", "paused");
  // A video's still is known now; a playlist's comes with its first video.
  if (kind === "video") setStill(p, id);
  // YouTube posts its events only to a page that said it listens; it may not hear the first.
  const hello = () => frame.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), ORIGIN);
  frame.addEventListener("load", hello);
  // Until it answers; a frame that never does (offline) stops being asked once it is gone.
  p.listen = setInterval(() => (p.ready || !frame.isConnected ? clearInterval(p.listen) : hello()), 400);
  tell(p, { state: "loading" });
  layout(p);
}

/**
 * args: { rect: { x, y, width, height } as fractions of the page, radius (px), look: "crt" | "holo" |
 * "plain", mono (the picture in grey), pauseHidden (paused under another card, videoSight), shown }.
 */
function place(p, { rect = null, radius = 0, look = "plain", mono = false, pauseHidden = true, shown = true } = {}) {
  const f = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  p.rect = rect && { x: f(rect.x), y: f(rect.y), width: f(rect.width), height: f(rect.height) };
  p.radius = Math.max(0, Math.min(200, Number(radius) || 0));
  p.box.classList.toggle("crt", look === "crt");
  p.box.classList.toggle("holo", look === "holo");
  p.box.classList.toggle("mono", mono === true);
  p.shown = shown !== false;
  p.pauseHidden = pauseHidden !== false;
  layout(p);
  // Turned off while it stood paused under another card: it plays on.
  videoSight(p.w);
}

/** A line of text over the picture for a moment, as a set shows its channel: { text, ms }. */
function osd(p, { text = "", ms = 2500 } = {}) {
  clearTimeout(p.osdTimer);
  p.osd ??= p.box.appendChild(h("div", { class: "w-video-osd" }));
  p.osd.textContent = String(text).slice(0, 80);
  p.osd.hidden = !p.osd.textContent;
  p.osdTimer = setTimeout(() => (p.osd.hidden = true), Math.max(300, Math.min(10000, Number(ms) || 2500)));
}

function layout(p) {
  const { box, rect } = p;
  const frame = p.w.iframe;
  if (!rect || !frame.isConnected) return void (box.hidden = true);
  const w = frame.clientWidth;
  const hgt = frame.clientHeight;
  Object.assign(box.style, {
    left: `${frame.offsetLeft + rect.x * w}px`,
    top: `${frame.offsetTop + rect.y * hgt}px`,
    width: `${rect.width * w}px`,
    height: `${rect.height * hgt}px`,
    borderRadius: `${p.radius}px`,
  });
  box.hidden = !p.shown || !p.frame;
}

function command(p, func, args = []) {
  p.frame?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }), ORIGIN);
}

function heard(e) {
  if (e.origin !== ORIGIN) return;
  const p = byFrame.get(e.source);
  if (!p) return;
  if (!p.box.isConnected) return void byFrame.delete(e.source);
  let m;
  try {
    m = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  if (!m || typeof m !== "object") return;
  if (m.event === "onReady" || m.event === "initialDelivery") {
    if (!p.ready) {
      // A player that would not start with sound (the webview's autoplay rules) starts muted;
      // the page hears `muted` and can say so.
      clearTimeout(p.kick);
      clearTimeout(p.reveal);
      p.reveal = 0;
      p.kick = setTimeout(() => {
        if (["playing", "paused", "buffering"].includes(STATES[p.info.playerState])) return;
        // Out of sight it starts once it shows (videoSight), not now.
        if (p.pauseHidden && outOfSight(p.w)) return void (p.sightPaused = true);
        p.autoMuted = true;
        command(p, "mute");
        command(p, "playVideo");
      }, 2500);
    }
    p.ready = true;
    if (p.loaded?.volume != null) command(p, "setVolume", [p.loaded.volume]);
  } else if (m.event === "onError") {
    p.box.classList.remove("on");
    return void tell(p, { state: "error", error: Number(m.info) || 0 });
  } else if (m.event === "onStateChange") {
    p.info.playerState = m.info;
  }
  if (m.event === "infoDelivery" && m.info && typeof m.info === "object") Object.assign(p.info, m.info);
  const state = STATES[p.info.playerState] ?? "loading";
  p.playing = state === "playing";
  p.buffering = state === "buffering";
  // It autoplays: one that starts (or waits for data) under another card of its stack waits for its turn.
  if (p.playing || p.buffering) videoSight(p.w);
  // YouTube shows its own buttons over the first seconds of a video that starts to play: the
  // screen "warms up" meanwhile, the video's still brightening as an old tube's picture did, and
  // the live picture shows once they are gone. Paused, it shows at once (under the pause cover).
  if (state === "paused") {
    clearTimeout(p.reveal);
    p.reveal = 0;
    p.box.classList.remove("starting");
    p.box.classList.add("on");
  } else if (state === "buffering" && p.box.classList.contains("on")) {
    // Its buttons show again while it waits for data: covered the same way until it plays on.
    clearTimeout(p.reveal);
    p.reveal = 0;
    p.box.classList.add("starting");
  } else if (state === "playing") {
    if (!p.box.classList.contains("on")) p.box.classList.add("on", "starting");
    // Covered (it starts, or it waited for data): uncovered once its buttons are gone.
    if (p.box.classList.contains("starting") && !p.reveal) {
      p.reveal = setTimeout(() => {
        p.reveal = 0;
        p.box.classList.remove("starting");
      }, WARM_MS);
    }
  }
  tellState(p);
}

/** How long YouTube's own buttons stay over a video that starts to play (measured: about 4 s). */
const WARM_MS = 4200;

/** The still of what plays now, for the warm-up and the pause cover: YouTube's thumbnail of it. */
function setStill(p, id) {
  if (id === p.still) return;
  p.still = id;
  p.cover.style.backgroundImage = `url("https://i.ytimg.com/vi/${id}/hqdefault.jpg")`;
}

function tellState(p) {
  const state = STATES[p.info.playerState] ?? "loading";
  const v = p.info.videoData || {};
  if (/^[\w-]{11}$/.test(v.video_id || "")) setStill(p, v.video_id);
  p.box.classList.toggle("paused", state === "paused");
  tell(p, {
    state,
    title: typeof v.title === "string" ? v.title.slice(0, 300) : null,
    videoId: typeof v.video_id === "string" ? v.video_id : null,
    index: Number.isInteger(p.info.playlistIndex) ? p.info.playlistIndex : null,
    time: Math.floor(Number(p.info.currentTime) || 0),
    duration: Math.floor(Number(p.info.duration) || 0),
    volume: Number.isFinite(p.info.volume) ? p.info.volume : null,
    muted: p.info.muted === true,
    autoMuted: p.autoMuted === true,
    // Whether its picture is on the screen yet (the page keeps its own screen until then).
    shown: p.box.classList.contains("on"),
  });
}

/** Posts what the player does to the page, when it changed (the time by the second). */
function tell(p, data) {
  const key = JSON.stringify(data);
  if (key === p.told) return;
  p.told = key;
  env.post(p.w, { event: "video", data });
}

