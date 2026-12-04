// A photo a day filling the card, with its title and the credit its source gives, and the days
// before it behind the title row's ‹ ›. Three sources, none needing a key:
//  - Bing's homepage archive (HPImageArchive.aspx): the last 8 days in one answer, each in a
//    landscape and a portrait cut, a title, a caption and "© photographer/agency".
//  - NASA's Astronomy Picture of the Day, from its feed on science.nasa.gov (the last 30). Not
//    api.nasa.gov/planetary/apod: since APOD moved to science.nasa.gov that API answers every date
//    with the title "NASA Science" and NASA's logo as the picture (checked 2026-11, back to
//    2025-06). The feed gives the picture, title, explanation and copyright of each.
//  - Wikimedia Commons' picture of the day, the `image` of Wikipedia's featured feed, one day per
//    request (any date, so ‹ › reach 30 days back), with its author and license.
const BING = "https://www.bing.com";
const APOD_FEED = "https://science.nasa.gov/feed/apod-basic/";
const SOURCES = ["bing", "apod", "wikimedia"];
const MARKETS = ["en-US", "en-GB", "en-CA", "en-AU", "en-IN", "de-DE", "fr-FR", "es-ES", "it-IT", "pt-BR", "ja-JP", "zh-CN"];
/** How far back ‹ reaches on Wikimedia, which has every day; the others go as far as their answer. */
const WIKIMEDIA_DAYS = 30;
/** Longest caption kept: an APOD explanation runs to 1,500 characters, the card shows three lines. */
const CAPTION = 600;

const STR = {
  bing: { en: "Bing", vi: "Bing" },
  apod: { en: "NASA APOD", vi: "NASA APOD" },
  wikimedia: { en: "Wikimedia Commons", vi: "Wikimedia Commons" },
  video: { en: "Video", vi: "Video" },
  watch: { en: "Today's is a video: watch it on {site}", vi: "Hôm nay là một video: xem trên {site}" },
  failed: { en: "The picture did not load: open it on {site}", vi: "Không tải được ảnh: mở trên {site}" },
  open: { en: "Open on {site}", vi: "Mở trên {site}" },
  bad: { en: "{site} sent no picture", vi: "{site} không trả về ảnh nào" },
  noDay: { en: "{site} has no picture for {day}", vi: "{site} không có ảnh cho ngày {day}" },
};
const T = host.strings(STR);
const el = host.el;

const sourceOf = (cfg) => (SOURCES.includes(cfg.source) ? cfg.source : "bing");
/** Bing's edition: the one chosen, else the user's region when Bing has it, else the United States'. */
function marketOf(cfg, locale = host.locale) {
  if (MARKETS.includes(cfg.market)) return cfg.market;
  return MARKETS.find((m) => m.toLowerCase() === String(locale).toLowerCase()) || "en-US";
}
/** Wikipedia whose feed carries the Commons picture: its caption comes in that language when Commons has one. */
const wikiLangOf = (locale = host.locale) => (/^vi\b/i.test(locale) ? "vi" : "en");

const pad = (n) => String(n).padStart(2, "0");
/** Today's date where the user is (host.timeZone), "2026-11-09". */
function todayOf(now = new Date(), timeZone = host.timeZone) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}
/** A calendar date some days before another, both "YYYY-MM-DD". */
function daysBefore(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
const dateOf = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
/** "8 Nov", "8 thg 11": the pager's text. */
const dayShort = (iso, locale = host.locale) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(dateOf(iso));
const dayLong = (iso, locale = host.locale) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(dateOf(iso));
/** "11/8", "8/11": short enough for the tray. */
const dayTiny = (iso, locale = host.locale) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", timeZone: "UTC" }).format(dateOf(iso));

// --- Text ---------------------------------------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©" };
function decode(s) {
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** HTML as one line of text: tags dropped (a <br> is a space), entities decoded. */
const textOf = (html) => squash(decode(String(html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "")));
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const https = (u) => (/^https:\/\//i.test(String(u || "")) ? String(u) : "");

// --- Sources ------------------------------------------------------------------------------------

/** "Lanterns for Diwali, Mumbai (© Dinodia Photo/Getty Images)": the caption and the credit. */
function splitCopyright(text) {
  const s = squash(text);
  const m = s.match(/^(.*?)\s*\((©[^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/);
  return m ? { caption: m[1], credit: m[2] } : { caption: s, credit: "" };
}

/** Bing's archive, newest first. Some editions (vi-VN) title every picture "Info": the caption is the title then. */
function fromBing(json) {
  const list = Array.isArray(json?.images) ? json.images : [];
  const out = [];
  for (const i of list) {
    const sd = String(i?.startdate || "");
    const base = String(i?.urlbase || "");
    if (!/^\d{8}$/.test(sd) || !base.startsWith("/")) continue;
    let { caption, credit } = splitCopyright(i.copyright);
    let title = squash(i.title);
    if (!title || /^info$/i.test(title)) [title, caption] = [caption, ""];
    out.push({
      date: `${sd.slice(0, 4)}-${sd.slice(4, 6)}-${sd.slice(6, 8)}`,
      title,
      caption,
      credit,
      image: `${BING}${base}_1920x1080.jpg`,
      portrait: `${BING}${base}_1080x1920.jpg`,
      page: https(i.copyrightlink) || BING,
      video: false,
    });
  }
  if (!out.length) throw new Error(T("bad", { site: T("bing") }));
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** The text of an XML element (CDATA unwrapped, not decoded), or "". */
function xmlField(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  if (!m) return "";
  return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
}
/**
 * A picture on science.nasa.gov's image service at a card's size: its own query asks for the
 * full file (7200 px wide for some), so it is asked for 1600 px at most instead.
 */
function apodImage(url) {
  const u = https(url);
  if (!u || /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(u)) return "";
  if (/\/\/assets\.science\.nasa\.gov\/dynamicimage\//i.test(u)) return `${u.split("?")[0]}?w=1600&h=1600&fit=clip`;
  return u;
}
/** APOD's date: the day it was published in Washington, where APOD's day turns. */
function apodDate(pubDate) {
  const t = Date.parse(pubDate);
  if (!Number.isFinite(t)) return "";
  return todayOf(new Date(t), "America/New_York");
}
/** APOD's feed, newest first. One without a picture (a video) keeps its page, to be watched there. */
function fromApod(xml) {
  const out = [];
  for (const chunk of String(xml ?? "").split(/<item[\s>]/).slice(1)) {
    const item = chunk.split("</item>")[0];
    const title = textOf(xmlField(item, "title"));
    const date = apodDate(textOf(xmlField(item, "pubDate")));
    if (!title || !date) continue;
    const image = apodImage(decode(xmlField(item, "apod:hdurl").trim()));
    const copyright = textOf(xmlField(item, "apod:copyright")).replace(/^(image\s+)?credit\s*(&|and)?\s*(copyright)?\s*:\s*/i, "");
    const credit = textOf(xmlField(item, "apod:credit")).replace(/^(image\s+)?credit\s*(&|and)?\s*(copyright)?\s*:\s*/i, "");
    const caption = textOf(xmlField(item, "apod:explanation") || xmlField(item, "description"))
      .replace(/^explanation:\s*/i, "")
      .replace(/\s*tomorrow's picture:.*$/i, "");
    out.push({
      date,
      title,
      caption: cut(caption, CAPTION),
      credit: copyright ? `© ${copyright}` : credit,
      image,
      page: https(decode(xmlField(item, "link").trim())) || "https://science.nasa.gov/apod/",
      video: !image,
    });
  }
  if (!out.length) throw new Error(T("bad", { site: T("apod") }));
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Commons' picture at a card's size. Its thumbnail is 960 px; Wikimedia serves fixed widths
 * (1280 is one, 1600 is refused), and the original can be 7,000 px wide.
 */
function commonsImage(im) {
  const full = im?.image;
  const thumb = https(im?.thumbnail?.source);
  if (full?.width && full.width <= 1280 && https(full.source)) return full.source;
  if (thumb && /\/\d+px-[^/]+$/.test(thumb.split("?")[0])) return thumb.replace(/\/\d+px-/, "/1280px-");
  if (thumb) return thumb;
  return full?.width && full.width <= 2560 ? https(full.source) : "";
}
/** The picture of a day from Wikipedia's featured feed. */
function fromWikimedia(json, date, lang) {
  const im = json?.image;
  if (!im?.title) throw new Error(T("noDay", { site: T("wikimedia"), day: dayLong(date) }));
  const caps = im.structured?.captions || {};
  const credit = [cut(squash(im.artist?.text), 100), squash(im.license?.type)].filter(Boolean).join(" · ");
  return [{
    date,
    title: squash(String(im.title).replace(/^file:/i, "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_/g, " ")),
    caption: cut(squash((lang !== "en" && caps[lang]) || im.description?.text || caps.en || ""), CAPTION),
    credit,
    image: commonsImage(im),
    page: https(im.file_page) || `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(im.title).replace(/ /g, "_"))}`,
    video: /\.(webm|ogv|ogg|mpe?g|mp4)$/i.test(im.title),
  }];
}

/** The days of a source, newest first (Wikimedia: the one day the view points at). */
async function load({ config, view, fetch, fetchJson }) {
  const source = sourceOf(config);
  const v = viewOf(view);
  if (source === "bing") {
    const json = await fetchJson(`${BING}/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=${marketOf(config)}`, { cacheTtl: "1h" });
    return { source, days: fromBing(json) };
  }
  if (source === "apod") {
    const r = await fetch(APOD_FEED, { cacheTtl: "1h" });
    if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "HTTP_ERROR" });
    return { source, days: fromApod(r.text) };
  }
  const date = daysBefore(v.today, v.offset);
  const lang = wikiLangOf();
  const json = await fetchJson(`https://${lang}.wikipedia.org/api/rest_v1/feed/featured/${date.replace(/-/g, "/")}`, { cacheTtl: date === v.today ? "1h" : "1d" });
  return { source, days: fromWikimedia(json, date, lang) };
}

// --- View ---------------------------------------------------------------------------------------

// The day shown: today where the user is, and how many days back ‹ went (a view of the session:
// a restart, or a new day, shows the newest again).
let today = todayOf();
let offset = 0;
const viewOf = (v) => ({ today: v?.today || today, offset: Math.max(0, Number(v?.offset) || 0) });

/** The source's key: Bing's edition, or the Commons day; today too, so a new day loads anew. */
function keyOf(cfg, view) {
  const v = viewOf(view);
  const source = sourceOf(cfg);
  if (source === "wikimedia") return [source, wikiLangOf(), daysBefore(v.today, v.offset)];
  return [source, source === "bing" ? marketOf(cfg) : "", v.today];
}

/** The day shown of the data, and whether ‹ and › can move from it. */
function shownOf(data, view) {
  const v = viewOf(view);
  const days = data?.days || [];
  if (!days.length) return null;
  if (data.source === "wikimedia") return { day: days[0], older: v.offset < WIKIMEDIA_DAYS - 1, newer: v.offset > 0 };
  const i = Math.min(v.offset, days.length - 1);
  return { day: days[i], older: i < days.length - 1, newer: i > 0 };
}

// --- Drawing ------------------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const siteOf = (source) => T(source);
let drawnSrc = "";

function draw(data, cfg, size) {
  const shown = shownOf(data, { today, offset });
  if (!shown) return;
  // Bing's offset may point past the days it has (a source that sent fewer): it lands on the oldest.
  if (data.source !== "wikimedia" && offset > data.days.length - 1) offset = data.days.length - 1;
  const { day } = shown;
  const site = siteOf(data.source);
  document.documentElement.dataset.caption = cfg.caption === "hover" ? "hover" : "always";
  document.documentElement.toggleAttribute("data-ready", true);

  host.actions.update("day", { text: dayShort(day.date), first: !shown.older, last: !shown.newer, disabled: !shown.older && !shown.newer });
  host.actions.update("open", { disabled: !day.page });

  const pic = $("pic");
  pic.href = day.page;
  pic.title = [day.title, day.credit, T("open", { site })].filter(Boolean).join("\n");
  pic.dataset.item = day.date;
  pic.dataset.url = day.page;
  // Bing has a portrait cut: a card taller than wide shows it rather than a sliver of the landscape.
  const px = size?.px;
  const src = day.portrait && px && px.height > px.width * 1.15 ? day.portrait : day.image;
  const img = $("img");
  const ph = $("ph");
  const failed = () => {
    img.classList.remove("on");
    ph.hidden = false;
    ph.replaceChildren(el("b", "", day.video ? "▶" : "◌"), el("span", "", T(day.video ? "watch" : "failed", { site })));
  };
  if (!src) {
    drawnSrc = "";
    img.removeAttribute("src");
    failed();
  } else if (src !== drawnSrc) {
    drawnSrc = src;
    ph.hidden = true;
    img.classList.remove("on");
    img.onload = () => img.classList.add("on");
    img.onerror = failed;
    img.src = src;
  }
  // The same picture drawn again (a resize, the caption option): it and its placeholder stay.
  $("badge").hidden = !(day.video && src);
  $("badge").textContent = `▶ ${T("video")}`;

  $("cTitle").textContent = day.title;
  $("cText").textContent = day.caption;
  $("cText").hidden = !day.caption;
  $("cCredit").textContent = [day.credit, site, dayLong(day.date)].filter(Boolean).join(" · ");
}

/** The tray's and pills' line: the day, the title, the credit in the tooltip. */
function glanceOf(data) {
  const shown = shownOf(data, { today, offset });
  if (!shown) return null;
  const { day } = shown;
  const tip = [day.title, day.credit].filter(Boolean).join("\n");
  return { emoji: "🖼️", text: dayTiny(day.date), sub: cut(day.title, 78), tooltip: cut(tip, 120) };
}

const w = host.widget({
  source: {
    key: (c, { view }) => keyOf(c, view),
    load,
    keep: "7d",
  },
  view: () => ({ today, offset }),
  // A new day where the user is: the newest picture again.
  tick: "minute",
  onTick({ now }) {
    const t = todayOf(now);
    if (t !== today) {
      today = t;
      offset = 0;
      w.invalidate("view");
    }
  },
  render({ data, config, size, changed }) {
    if (changed.length && changed.every((c) => c === "now")) return;
    if (!data) return;
    draw(data, config, size);
  },
  glance: ({ data }) => glanceOf(data),
});

/** ‹ goes a day back, › a day forward, as far as the source has days. */
function turn(by) {
  const shown = shownOf(w.data, { today, offset });
  if (!shown) return;
  if (by > 0 ? !shown.older : !shown.newer) return;
  offset = Math.max(0, offset + by);
  // A Commons day is a load of its own: the pager says where it goes while it comes.
  if (w.data.source === "wikimedia") host.actions.update("day", { text: dayShort(daysBefore(today, offset)) });
  w.invalidate("view");
}
host.actions.on("day", (to) => turn(to === "prev" ? 1 : -1));
host.actions.on("open", () => {
  const shown = shownOf(w.data, { today, offset });
  if (shown?.day.page) host.openUrl(shown.day.page).catch(() => {});
});
