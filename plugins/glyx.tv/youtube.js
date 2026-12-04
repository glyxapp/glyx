// YouTube for the set: what a link points at, search, a channel's newest videos, a video's name.
// All through host.fetch (the host reaches www.youtube.com, never this page). Search reads the
// results page as youtube.com serves it, so it needs no key; with a YouTube Data API key in the
// options it asks the API instead, which does not change when the site does.

const YT = "https://www.youtube.com";
const HEADERS = { "Accept-Language": "en" };
const VIDEO = /^[\w-]{11}$/;
const CHANNEL = /^UC[\w-]{22}$/;

/**
 * What a channel's link points at: a video (watch?v=, youtu.be/, /shorts/, /live/, /embed/, a bare
 * id), a playlist (/playlist?list=, a list id) or a YouTube channel (/channel/UC…, /@handle, /c/…,
 * /user/…), which plays its newest videos. null when it is none of them.
 */
function parseLink(link) {
  const s = String(link || "").trim();
  if (VIDEO.test(s)) return { kind: "video", id: s };
  if (CHANNEL.test(s)) return { kind: "channel", id: s };
  if (/^(PL|UU|OL|FL|RD|LL)[\w-]{10,62}$/.test(s)) return { kind: "playlist", id: s };
  if (/^@[\w.-]{3,30}$/.test(s)) return { kind: "channel", handle: s };
  let u;
  try {
    u = new URL(/^https?:/i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const v = u.searchParams.get("v");
  const list = u.searchParams.get("list");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1).split("/")[0];
    return VIDEO.test(id) ? { kind: "video", id } : null;
  }
  if (!/^(youtube\.com|youtube-nocookie\.com)$/.test(host)) return null;
  if (v && VIDEO.test(v)) return { kind: "video", id: v };
  const path = decodeURIComponent(u.pathname);
  const m = path.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/);
  if (m) return { kind: "video", id: m[1] };
  if (list && /^[\w-]{12,64}$/.test(list)) return { kind: "playlist", id: list };
  const ch = path.match(/^\/channel\/(UC[\w-]{22})/);
  if (ch) return { kind: "channel", id: ch[1] };
  const named = path.match(/^\/(@[\w.-]{3,30}|c\/[^/]+|user\/[^/]+)/);
  if (named) return { kind: "channel", handle: named[1] };
  return null;
}

/** A link to what `t` is, for glyx.yml. */
function linkOf(t) {
  if (t.kind === "video") return `${YT}/watch?v=${t.id}`;
  if (t.kind === "playlist") return `${YT}/playlist?list=${t.id}`;
  return t.id ? `${YT}/channel/${t.id}` : `${YT}/${t.handle}`;
}

const thumbOf = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

// The UC id of each @handle, /c/ or /user/ channel, kept in the plugin's storage as { id, at }
// (shared by its widgets and the search panel) and here. Its page is about 1 MB, which the host's
// cache used to hold for a month and copy into this page on every refresh, for the id alone. A
// handle can move to another channel, so a kept id is read again after a month, as the host's
// cache did, and sooner (at most daily) when its channel's feed is gone.
const DAY = 864e5;
const MONTH = 30 * DAY;
const ids = new Map(); // handle -> { p: Promise of { id, at }, until: when to look it up again }
const tried = new Map(); // handle -> when this page last read its page, found an id or not
const idKey = (handle) => `channel.${host.hash(handle)}`;

/** A channel's UC id: as written, or read from its page (an @handle, /c/, /user/) and kept. */
function channelId(t) {
  return t.id ? Promise.resolve(t.id) : entry(t.handle).then((e) => e.id);
}

function entry(handle) {
  const c = ids.get(handle);
  return c && Date.now() < c.until ? c.p : track(handle, lookUp(handle));
}

/**
 * Holds `p` as the handle's id: one promise per handle, so the widget's channels and the panel
 * asking at once share one fetch. A month after the id was read, or a day after a read that found
 * none (a kept id standing in), it is looked up again; a lookup with no id at all is not held.
 */
function track(handle, p) {
  const c = { p, until: Infinity };
  ids.set(handle, c);
  p.then(
    (e) => (c.until = Math.max(e.at + MONTH, (tried.get(handle) || 0) + DAY)),
    () => ids.get(handle) === c && ids.delete(handle),
  );
  return p;
}

/** The id kept in storage for `handle` as { id, at }, or null. */
async function kept(handle) {
  const v = await host.storage.get(idKey(handle)).catch(() => null);
  const e = typeof v === "string" ? { id: v, at: 0 } : v; // the bare id kept before { id, at }
  return CHANNEL.test(e?.id || "") ? { id: e.id, at: Number(e.at) || 0 } : null;
}

async function lookUp(handle) {
  const e = await kept(handle);
  return e && Date.now() - e.at < MONTH ? e : readPage(handle, e);
}

/**
 * Reads the handle's page for its id and keeps it with the time. When the page gives none (offline,
 * a consent page), `old` stands and stays kept, so a good id is never lost to a failed read.
 */
async function readPage(handle, old) {
  tried.set(handle, Date.now());
  let id;
  try {
    // Not cached by the host: only the id is wanted, and it is kept below.
    const r = await host.fetch(`${YT}/${encodeURI(handle)}`, { headers: HEADERS, cacheTtl: "0" });
    id = r.text.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1]
      || r.text.match(/"(?:channelId|externalId)":"(UC[\w-]{22})"/)?.[1];
  } catch (e) {
    if (!old) throw e;
  }
  if (!id) {
    if (old) return old;
    throw Object.assign(new Error("channel not found"), { code: "NOT_FOUND" });
  }
  const e = { id, at: Date.now() };
  await host.storage.set(idKey(handle), e).catch(() => {});
  return e;
}

/**
 * After the kept channel's feed answered 404: the handle may have moved, so its page is read again,
 * but at most once a day (the host does not cache a 404, and a closed channel or one with no public
 * videos answers it on every refresh). Callers at once share the one read.
 */
async function recheck(handle) {
  const was = await entry(handle);
  if (Date.now() - Math.max(was.at, tried.get(handle) || 0) < DAY) return entry(handle);
  tried.set(handle, Date.now());
  return track(handle, (async () => {
    // Another widget's page may have read it again already.
    const now = await kept(handle);
    return now && Date.now() - now.at < DAY ? now : readPage(handle, now || was);
  })());
}

/**
 * What the player takes for `t`: a video or playlist as it is; a channel as its uploads, a
 * playlist YouTube keeps of every channel ("UU" and the rest of its id), newest first.
 */
async function playable(t) {
  if (t.kind !== "channel") return t;
  return { kind: "playlist", id: `UU${(await channelId(t)).slice(2)}` };
}

/** A channel's newest videos (its feed: 15, newest first): { id, title, author, published }. */
async function latest(t, ttl = "15m") {
  const feed = (id) => host.fetch(`${YT}/feeds/videos.xml?channel_id=${id}`, { cacheTtl: ttl });
  let id = await channelId(t);
  let r = await feed(id);
  // The handle may have moved to another channel since its id was kept: read its page again.
  if (r.status === 404 && t.handle) {
    const now = (await recheck(t.handle)).id;
    if (now !== id) r = await feed((id = now));
  }
  if (r.status !== 200) throw Object.assign(new Error(`feed ${r.status}`), { code: "HTTP" });
  const doc = new DOMParser().parseFromString(r.text, "application/xml");
  const text = (node, tag) => node.getElementsByTagName(tag)[0]?.textContent?.trim() || "";
  const author = text(doc, "name");
  return [...doc.getElementsByTagName("entry")].map((e) => ({
    kind: "video",
    id: text(e, "yt:videoId"),
    title: text(e, "title"),
    author: text(e, "name") || author,
    channel: id,
    published: Date.parse(text(e, "published")) || 0,
  })).filter((v) => VIDEO.test(v.id));
}

/** A video's or playlist's name and channel, from YouTube's oEmbed; null when it has none. */
async function describe(t) {
  if (t.kind === "channel") return null;
  try {
    const r = await host.fetchJson(`${YT}/oembed?${new URLSearchParams({ format: "json", url: linkOf(t) })}`, { cacheTtl: "7d" });
    return { title: r.title || "", author: r.author_name || "" };
  } catch {
    return null;
  }
}

/**
 * Videos, channels and playlists for `q`: { kind, id, title, sub, thumb, live }. With `key`, the
 * YouTube Data API; else the results page, read from the data it carries (ytInitialData).
 */
async function search(q, key) {
  if (key) return searchApi(q, key);
  const r = await host.fetch(`${YT}/results?${new URLSearchParams({ search_query: q, hl: "en" })}`, { headers: HEADERS, cacheTtl: "10m" });
  const m = r.text.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw Object.assign(new Error("YouTube did not answer with results"), { code: "PARSE" });
  const out = [];
  const seen = new Set();
  const txt = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join("") ?? "";
  const add = (hit) => {
    if (seen.has(hit.id)) return;
    seen.add(hit.id);
    out.push(hit);
  };
  (function walk(o) {
    if (!o || typeof o !== "object" || out.length >= 30) return;
    if (Array.isArray(o)) return o.forEach(walk);
    for (const [k, v] of Object.entries(o)) {
      if (k === "videoRenderer" && VIDEO.test(v?.videoId)) {
        const live = !v.lengthText;
        add({ kind: "video", id: v.videoId, title: txt(v.title), live, thumb: thumbOf(v.videoId),
          sub: [txt(v.ownerText), live ? "" : txt(v.lengthText), txt(v.viewCountText), txt(v.publishedTimeText)].filter(Boolean).join(" · ") });
      } else if (k === "channelRenderer" && CHANNEL.test(v?.channelId)) {
        const img = v.thumbnail?.thumbnails?.at(-1)?.url || "";
        add({ kind: "channel", id: v.channelId, title: txt(v.title), thumb: img.startsWith("//") ? `https:${img}` : img,
          sub: [txt(v.subscriberCountText), txt(v.videoCountText)].filter(Boolean).join(" · ") });
      } else if (k === "lockupViewModel" && v?.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" && /^[\w-]{12,64}$/.test(v.contentId || "")) {
        const meta = v.metadata?.lockupMetadataViewModel;
        const img = JSON.stringify(v.contentImage || {}).match(/"url":"(https:[^"]+)"/)?.[1] || "";
        add({ kind: "playlist", id: v.contentId, title: meta?.title?.content || "", thumb: img, sub: "" });
      } else walk(v);
    }
  })(JSON.parse(m[1]));
  return out;
}

async function searchApi(q, key) {
  const u = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: "snippet", maxResults: "25", type: "video,channel,playlist", q, key })}`;
  const r = await host.fetch(u, { cacheTtl: "10m" });
  const body = JSON.parse(r.text || "{}");
  if (r.status !== 200) throw Object.assign(new Error(body.error?.message || `YouTube API ${r.status}`), { code: "HTTP" });
  // The API writes titles with HTML entities ("Tom &amp; Jerry").
  const plain = (s) => new DOMParser().parseFromString(s || "", "text/html").documentElement.textContent;
  return (body.items || []).map((it) => {
    const sn = { ...it.snippet, title: plain(it.snippet?.title), channelTitle: plain(it.snippet?.channelTitle) };
    const kind = it.id?.kind?.split("#")[1];
    const id = it.id?.videoId || it.id?.channelId || it.id?.playlistId;
    const live = sn.liveBroadcastContent === "live";
    return { kind, id, title: sn.title || "", sub: [sn.channelTitle, kind === "playlist" ? "Playlist" : ""].filter(Boolean).join(" · "), thumb: sn.thumbnails?.medium?.url || "", live };
  }).filter((h) => h.id && ["video", "channel", "playlist"].includes(h.kind));
}

window.yt = { parseLink, linkOf, thumbOf, channelId, playable, latest, describe, search };
