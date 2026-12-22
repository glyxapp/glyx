const STR = {
  untitled: { en: "(untitled)", vi: "(không có tiêu đề)" },
  badFeed: { en: "not a valid RSS or Atom feed", vi: "không phải nguồn RSS hay Atom hợp lệ" },
  aPage: { en: "a web page, not a feed; in Settings, type the site's address and pick its feed", vi: "đây là trang web, không phải feed; trong Cài đặt, gõ địa chỉ trang rồi chọn feed của nó" },
  feedElsewhere: { en: "a web page whose feed is at {url}; put that address in Settings", vi: "đây là trang web, feed của nó ở {url}; dùng địa chỉ đó trong Cài đặt" },
  noFeeds: { en: "No feeds for this source; pick another one in Settings", vi: "Không có nguồn tin nào cho lựa chọn này; chọn lại trong Cài đặt" },
  failed: { en: "{n} feeds failed: {list}", vi: "{n} nguồn không tải được: {list}" },
  failed1: { en: "1 feed failed: {list}", vi: "1 nguồn không tải được: {list}" },
  noItems: { en: "No items", vi: "Không có tin" },
  allHidden: { en: "All stories are hidden", vi: "Đã ẩn hết tin" },
  hide: { en: "Hide this story", vi: "Ẩn tin này" },
  unhide: { en: "Show this story again", vi: "Hiện lại tin này" },
  comments: { en: "{n} comments", vi: "{n} bình luận" },
  comment1: { en: "1 comment", vi: "1 bình luận" },
  upNext: { en: "Up next", vi: "Tiếp theo" },
  story: { en: "Story {n}", vi: "Tin {n}" },
  prevStory: { en: "Previous story", vi: "Tin trước" },
  nextStory: { en: "Next story", vi: "Tin sau" },
  fresh: { en: "{n} new", vi: "{n} tin mới" },
  hidden: { en: "{n} hidden", vi: "{n} tin đã ẩn" },
  back: { en: "Back to stories", vi: "Về danh sách tin" },
  more: { en: "More stories", vi: "Thêm tin" },
  moreTip: { en: "Show one more page of stories", vi: "Hiện thêm một trang tin" },
  prevPage: { en: "Previous page", vi: "Trang trước" },
  nextPage: { en: "Next page", vi: "Trang sau" },
  save: { en: "Save", vi: "Lưu tin" },
  unsave: { en: "Remove from saved", vi: "Bỏ lưu" },
  later: { en: "Read later", vi: "Đọc sau" },
  unlater: { en: "Remove from Read later", vi: "Bỏ khỏi Đọc sau" },
  savedN: { en: "{n} saved", vi: "{n} tin đã lưu" },
  toRead: { en: "{n} to read", vi: "{n} tin chờ đọc" },
  noSaved: { en: "No saved stories. Save one with its bookmark or its menu", vi: "Chưa lưu tin nào. Lưu một tin bằng nút đánh dấu hoặc menu của nó" },
  noLater: { en: "Nothing to read later. Add a story with its clock or its menu", vi: "Chưa có tin nào để đọc sau. Thêm một tin bằng nút đồng hồ hoặc menu của nó" },
  isSaved: { en: "Saved", vi: "Đã lưu" },
  inLater: { en: "In Read later", vi: "Trong Đọc sau" },
  read: { en: "Read", vi: "Đã đọc" },
};
const T = host.strings(STR);
const el = host.el;

// Formatters for host.locale, made on first use: the locale comes with the host's context.
const formats = new Map();
const fmt = (n, opts = {}) => {
  const key = `${host.locale} ${JSON.stringify(opts)}`;
  if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(host.locale, opts));
  return formats.get(key).format(n);
};

// The buttons written in index.html, named in the widget's language.
function nameButtons() {
  const name = (node, key) => {
    node.title = T(key);
    if (node.hasAttribute("aria-label")) node.setAttribute("aria-label", T(key));
  };
  name(document.getElementById("slidePrev"), "prevStory");
  name(document.getElementById("slideNext"), "nextStory");
  name(document.getElementById("more"), "moreTip");
  document.getElementById("more").textContent = T("more");
  for (const b of document.querySelectorAll(".pager .prev")) name(b, "prevPage");
  for (const b of document.querySelectorAll(".pager .next")) name(b, "nextPage");
}

function firstText(el, ...names) {
  for (const name of names) {
    const node = el.getElementsByTagName(name)[0];
    const text = node && node.textContent.trim();
    if (text) return text;
  }
  return "";
}

// Many feeds escape titles twice (or send Atom type="html"), so "&#8217;" or "<b>" reach us as text.
function plainTitle(text) {
  if (!text || !/[&<]/.test(text)) return text;
  return leftoverEntities(new DOMParser().parseFromString(text, "text/html").body.textContent.trim());
}

// Some escape three times, VietNamNet among them (`&amp;apos;` inside CDATA), so the HTML pass
// above leaves "&apos;". What is left is decoded once more: entities only, tags stay text.
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function leftoverEntities(text) {
  if (!text || !text.includes("&")) return text;
  return text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? m;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

function firstImgInHtml(html) {
  if (!html || !html.includes("<img")) return "";
  const img = new DOMParser().parseFromString(html, "text/html").querySelector("img[src]");
  return (img && img.getAttribute("src")) || "";
}

function findImage(el) {
  for (const name of ["media:thumbnail", "media:content"]) {
    for (const node of el.getElementsByTagName(name)) {
      const type = node.getAttribute("type") || node.getAttribute("medium") || "image";
      if (/image/i.test(type) && node.getAttribute("url")) return node.getAttribute("url");
    }
  }
  for (const node of [...el.getElementsByTagName("enclosure"), ...el.getElementsByTagName("link")]) {
    const rel = node.getAttribute("rel");
    if (node.tagName === "link" && rel !== "enclosure") continue;
    if (/^image\//i.test(node.getAttribute("type") || "")) return node.getAttribute("url") || node.getAttribute("href");
  }
  return firstImgInHtml(firstText(el, "content:encoded", "description", "content", "summary"));
}

// The story's own text, as plain text: the feed's description or summary. hnrss only lists the
// links and counts there, so those are read into `points` and `comments` instead.
function summaryOf(html, title) {
  if (!html) return {};
  const text = leftoverEntities(/[&<]/.test(html) ? new DOMParser().parseFromString(html, "text/html").body.textContent : html).replace(/\s+/g, " ").trim();
  const num = (re) => {
    const m = re.exec(text);
    return m ? +m[1] : undefined;
  };
  const points = num(/Points:\s*(\d+)/);
  const comments = num(/# Comments:\s*(\d+)/);
  let summary = text.replace(/\s*Article URL:.*$/, "").trim();
  if (!summary || summary === title) summary = "";
  return { summary: summary.length > 400 ? `${summary.slice(0, 400)}…` : summary, points, comments };
}

const siteOf = (link) => {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

// A feed's own name ("Hacker News: Front Page" becomes "Hacker News"), when it is short.
function feedName(doc) {
  const node = [...doc.documentElement.children].find((n) => n.localName === "title") || doc.querySelector("channel > title");
  const name = (node?.textContent || "").trim().split(/:\s/)[0];
  return name.length <= 24 ? name : "";
}

function story(fields, raw) {
  const extra = summaryOf(raw, fields.title);
  return { ...fields, ...extra, comments: extra.comments ?? fields.comments, site: siteOf(fields.link) };
}

/** Whether `body` is a web page rather than a feed (an address the user typed for a site). */
function isPage(body) {
  return /^\s*(<!doctype html|<html)/i.test(body.replace(/^\uFEFF/, "").slice(0, 512));
}

/** The first feed a web page links to with `<link rel="alternate" type="…">`, absolute against
 * `base`, or null. */
function pageFeed(html, base) {
  const head = html.split(/<body[\s>]/i)[0];
  for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
    const attr = (name) => {
      const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
      return m ? (m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, "&") : "";
    };
    if (!/(^|\s)alternate(\s|$)/i.test(attr("rel"))) continue;
    if (!/^application\/(rss|atom|rdf)\+xml$|^application\/feed\+json$/i.test(attr("type").trim())) continue;
    try {
      const url = new URL(attr("href").trim(), base);
      if (/^https?:$/.test(url.protocol)) return url.href;
    } catch {}
  }
  return null;
}

/** The feed's text at `url`: when the address is a web page, the feed the page links to, if this
 * widget may reach it (one on the page's own site), else an error that names it. */
async function feedText(fetch, url) {
  const r = await fetch(url, { cacheTtl: "10m" });
  if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "HTTP_ERROR" });
  if (!isPage(r.text)) return r.text;
  const link = pageFeed(r.text, r.url || url);
  if (!link || link === url) throw new Error(T("aPage"));
  try {
    const f = await fetch(link, { cacheTtl: "10m" });
    if (f.status >= 400) throw Object.assign(new Error(`HTTP ${f.status}`), { code: "HTTP_ERROR" });
    if (isPage(f.text)) throw new Error(T("aPage"));
    return f.text;
  } catch (e) {
    if (e && e.code === "NET_BLOCKED") throw new Error(T("feedElsewhere", { url: link }));
    throw e;
  }
}

/** { name, items } of an RSS, Atom or JSON feed. */
function parseFeed(body) {
  const text = body.trimStart();
  if (text.startsWith("{")) {
    const feed = JSON.parse(text);
    return {
      name: (feed.title || "").length <= 24 ? feed.title || "" : "",
      items: (feed.items || []).map((i) => story({
        title: plainTitle(i.title || i.summary) || "",
        link: i.url || i.external_url || "",
        date: new Date(i.date_published || i.date_modified || 0),
        image: i.image || i.banner_image || firstImgInHtml(i.content_html),
      }, i.summary || i.content_text || i.content_html)),
    };
  }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(T("badFeed"));
  const count = (e) => {
    const n = parseInt(firstText(e, "slash:comments", "thr:total"), 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const items = [...doc.getElementsByTagName("item")];
  if (items.length) {
    return {
      name: feedName(doc),
      items: items.map((i) => story({
        title: plainTitle(firstText(i, "title")) || "",
        link: firstText(i, "link", "guid"),
        date: new Date(firstText(i, "pubDate", "dc:date", "date") || 0),
        image: findImage(i),
        comments: count(i),
      }, firstText(i, "description", "content:encoded"))),
    };
  }
  return {
    name: feedName(doc),
    items: [...doc.getElementsByTagName("entry")].map((e) => {
      const links = [...e.getElementsByTagName("link")];
      const link = links.find((l) => (l.getAttribute("rel") || "alternate") === "alternate") || links[0];
      return story({
        title: plainTitle(firstText(e, "title")) || "",
        link: (link && link.getAttribute("href")) || "",
        date: new Date(firstText(e, "published", "updated") || 0),
        image: findImage(e),
        comments: count(e),
      }, firstText(e, "summary", "content"));
    }),
  };
}

// The locale's shortest form: "5m", "3h", "2d" in English, "5 phút" in Vietnamese.
function ago(date) {
  const s = (Date.now() - date) / 1000;
  if (!(s >= 0)) return "";
  const unit = (n, unit) => fmt(n, { style: "unit", unit, unitDisplay: "narrow" });
  if (s < 3600) return unit(Math.max(1, Math.round(s / 60)), "minute");
  if (s < 86400) return unit(Math.round(s / 3600), "hour");
  return unit(Math.round(s / 86400), "day");
}

// How long ago moves on with the clock (the widget's minute tick), in place: drawing the stories
// again would turn the page back or restart a slide.
function updateAges() {
  for (const w of document.querySelectorAll(".when[data-at]")) w.textContent = ago(+w.dataset.at);
}

// Each paper keeps one of the theme's series colours, so the eye can tell sources apart.
function sourceColor(name) {
  let h = 0;
  for (const ch of name || "") h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return `var(--series-${1 + (h % 6)})`;
}

// How a story is labelled: by its paper; by the site it links to when every story comes from
// one feed that links out (Hacker News), so the same feed name is not repeated on every row;
// by nothing when they all come from one paper. render() and renderSlides() set it.
let labelBy = "source";
function labelsOf(items) {
  const one = (key) => new Set(items.map(key)).size <= 1;
  return !one((it) => it.source) ? "source" : one((it) => it.site) ? "none" : "site";
}
function setLabels(items) {
  labelBy = labelsOf(items);
}
const labelOf = (it, by = labelBy) => (by === "source" ? it.source : by === "site" ? it.site : "");
const colorOf = (it) => sourceColor(labelOf(it) || it.source);

// Label, how many other papers ran the story and how long ago, as parts that CSS can pick
// from (a narrow headline keeps the time only).
function metaParts(it) {
  const when = ago(it.date);
  const label = labelOf(it);
  const at = when ? el("span", "when", when) : "";
  if (at) at.dataset.at = String(+it.date);
  return [label ? el("b", "", label) : "", it.more ? el("span", "more", ` +${it.more}`) : "", at];
}

const commentsText = (n) => (n === 1 ? T("comment1") : T("comments", { n: fmt(n) }));

// Points and comments, from feeds that have them (Hacker News).
function statParts(it) {
  const out = [];
  if (it.points != null) out.push(el("span", "pts", `▲ ${fmt(it.points)}`));
  // "0 comments" says something next to points only.
  if (it.comments > 0 || (it.comments === 0 && it.points != null)) out.push(el("span", "cm", commentsText(it.comments)));
  return out;
}

function metaLine(it) {
  const meta = el("div", "m");
  meta.append(...metaParts(it), ...statParts(it));
  return meta;
}

// Points large at the right of a list row, warmer the more there are.
function scoreBox(it) {
  const box = el("span", `score${it.points >= 300 ? " hot" : it.points >= 100 ? " warm" : ""}`);
  box.append(el("b", "", `▲ ${fmt(it.points)}`));
  if (it.comments != null) box.append(el("small", "", commentsText(it.comments)));
  return box;
}

// `measure` builds the item only to see how tall it is: no image is loaded (thumbnails
// have a fixed size, so the image does not change the height).
function thumb(it, onFail, measure) {
  const img = el("img", "thumb");
  img.alt = "";
  if (measure) return img;
  img.src = it.image;
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.onerror = () => {
    img.remove();
    onFail();
  };
  return img;
}

function listItem(it, showImage, measure) {
  const li = el("li");
  // A short widget has no room for the line under the headline: the source leads it instead.
  const lede = el("span", "src");
  lede.append(...metaParts(it));
  const a = el("a", "title");
  a.append(lede, titleOf(it));
  if (/^https?:/i.test(it.link)) a.href = it.link;
  li.append(a, metaLine(it));
  if (it.points != null) {
    li.classList.add("has-score");
    li.append(scoreBox(it));
  }
  if (showImage) {
    li.classList.add("has-thumb");
    li.prepend(thumb(it, () => li.classList.remove("has-thumb"), measure));
  }
  return li;
}

function gridCard(it, showImage, measure) {
  const li = el("li", "card");
  const a = el("a");
  if (/^https?:/i.test(it.link)) a.href = it.link;
  const body = el("div", "body");
  const meta = el("div", "m");
  meta.append(...metaParts(it));
  body.append(meta, el("div", "title", titleOf(it)));
  // A text-only card shows the story's own text when it has room for it (index.html).
  if (it.summary) body.append(el("div", "sum", it.summary));
  const stats = statParts(it);
  if (stats.length) {
    const line = el("div", "stats");
    line.append(...stats);
    body.append(line);
  }
  a.append(body);
  if (showImage) {
    li.classList.add("has-thumb");
    a.prepend(thumb(it, () => li.classList.remove("has-thumb"), measure));
  }
  li.append(a);
  return li;
}

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Lower case, without Vietnamese diacritics or punctuation, padded with spaces for whole-word
 * matching. Letters and digits of any script are kept (with the marks a script writes its vowels
 * and tones in): kept as a-z0-9 alone, every title of a Japanese, Russian or Arabic feed folded to
 * nothing, and the feed was one story with the rest counted under it.
 */
function fold(text) {
  const words = String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
  return ` ${words} `;
}

// A story without a title keeps an empty one, named only when drawn (titleOf), so its key and the
// cache do not depend on the locale; "(untitled)" is the key such a story always had.
const keyOf = (it) => it.link || it.title || "(untitled)";
const titleOf = (it) => it.title || T("untitled");

host.items.on("hide", (key) => setHidden(key, true));
host.items.on("unhide", (key) => setHidden(key, false));
host.items.on("save", (key) => setSaved(key, true));
host.items.on("unsave", (key) => setSaved(key, false));
host.items.on("later", (key) => setLater(key, true));
host.items.on("unlater", (key) => setLater(key, false));

// Hidden and opened stories, link -> when (ms): states every RSS widget shares (manifest.state),
// so a story hidden in one is hidden in all; the host drops marks older than 30 days, and all
// but the newest 400. A change from any widget draws here again (an opened one only greys out).
// Saved stories (link -> the story) and Read later (a list, newest first) are the user's own:
// shared too, never dropped by the host, kept with enough of the story to draw it once it has
// left the feed (docs/widget-data.md §7.1).
const marks = (name) => w?.state[name]?.value || {};
const isHidden = (key) => Object.hasOwn(marks("hidden"), key);
const isOpened = (key) => Object.hasOwn(marks("opened"), key);
const isSaved = (key) => Object.hasOwn(marks("saved"), key);
const laterItems = () => (Array.isArray(w?.state.later?.value) ? w.state.later.value : []);
const laterOf = (key) => laterItems().find((x) => x.key === key) || null;
// Read later done more than a week ago leaves the list (onData).
const DONE_KEEP = 7 * 864e5;

// Undo, newest last: a story hidden, unsaved or taken out of Read later, with what it was.
let undo = [];
function canUndo(u) {
  if (u.kind === "hide") return isHidden(u.key) && view.items.some((it) => keyOf(it) === u.key);
  if (u.kind === "saved") return !isSaved(u.key);
  return !laterOf(u.item.key);
}

function setHidden(key, on) {
  if (on) undo.push({ kind: "hide", key });
  else undo = undo.filter((u) => !(u.kind === "hide" && u.key === key));
  w.state.hidden.patch({ [key]: on ? Date.now() : null }).catch(() => {});
}

function markRead(key) {
  w.state.opened.patch({ [key]: Date.now() }).catch(() => {});
  // A story opened from Read later, or from the feed while it is in Read later, is done there.
  const later = laterOf(key);
  if (later && !later.done) w.state.later.ops([{ op: "update", id: later.id, patch: { done: Date.now() } }]).catch(() => {});
}

/** What a saved or Read later story keeps of a story: enough to draw it without its feed. */
function keepOf(it) {
  const out = { title: it.title || "", link: it.link || "", source: it.source || "", site: it.site || "" };
  if (/^https:/i.test(it.image || "")) out.image = it.image;
  if (Number.isFinite(+it.date) && +it.date > 0) out.date = +it.date;
  return out;
}
/** The story of `key`: in the feed, else as saved, else as in Read later. */
function storyOf(key) {
  const fed = view.items.find((it) => keyOf(it) === key);
  if (fed) return fed;
  const saved = marks("saved")[key];
  return saved ? { ...saved } : laterOf(key);
}

function setSaved(key, on) {
  if (!w) return;
  if (on) {
    const it = storyOf(key);
    if (it && !isSaved(key)) w.state.saved.patch({ [key]: { ...keepOf(it), at: Date.now() } }).catch(() => {});
    return;
  }
  const was = marks("saved")[key];
  if (!was) return;
  undo.push({ kind: "saved", key, value: was });
  w.state.saved.patch({ [key]: null }).catch(() => {});
}

function setLater(key, on) {
  if (!w) return;
  const was = laterOf(key);
  if (on) {
    const it = storyOf(key);
    // An id already there is left as it is (a list's insert), so twice does not add it twice.
    if (it && !was) w.state.later.ops([{ op: "insert", item: { id: short(key), key, ...keepOf(it), at: Date.now() }, at: "start" }]).catch(() => {});
    return;
  }
  if (!was) return;
  undo.push({ kind: "later", item: was, at: laterItems().indexOf(was) });
  w.state.later.ops([{ op: "remove", ids: [was.id] }]).catch(() => {});
}

function undoLast() {
  while (undo.length) {
    const u = undo.pop();
    if (!canUndo(u)) continue;
    if (u.kind === "hide") setHidden(u.key, false);
    else if (u.kind === "saved") w.state.saved.patch({ [u.key]: u.value }).catch(() => {});
    else w.state.later.ops([{ op: "insert", item: u.item, at: Math.max(0, u.at) }]).catch(() => {});
    return;
  }
}

/** The item menu's actions for a story: Save, Read later, and Hide or Show again on the feed. */
function itemActionsOf(key, feed = true) {
  const out = [isSaved(key) ? "unsave" : "save", laterOf(key) ? "unlater" : "later"];
  if (feed) out.push(isHidden(key) ? "unhide" : "hide");
  return out.join(" ");
}

// A story opened, saved or put in Read later here or elsewhere only changes its marks on a slide
// or the ticker: drawing again would restart them.
function markOpened() {
  for (const n of document.querySelectorAll("[data-item]")) {
    n.classList.toggle("read", isOpened(n.dataset.item) || !!laterOf(n.dataset.item)?.done);
    if (n.matches(".slide, .tk")) n.dataset.itemActions = itemActionsOf(n.dataset.item);
  }
}

const hasImage = (it) => view.showImages && view.layout !== "headlines" && /^https:/i.test(it.image || "");

const SVG = "http://www.w3.org/2000/svg";
/** A bookmark (saved), a clock (Read later) or a tick (read), drawn in the text colour. */
function icon(name) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `i-${name}`);
  const add = (tag, attrs) => {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
  };
  if (name === "saved") add("path", { d: "M7 4h10v16l-5-3.6L7 20z" });
  else if (name === "later") {
    add("circle", { cx: "12", cy: "12", r: "8" });
    add("path", { d: "M12 8v4.2l2.8 1.8" });
  } else add("path", { d: "M5 12.5l4.5 4.5L19 7.5" });
  return svg;
}

/** Small marks before a story's label: saved, in Read later, read there. */
function flagsOf(key) {
  const later = laterOf(key);
  const parts = [];
  if (isSaved(key)) parts.push([icon("saved"), T("isSaved")]);
  if (later) parts.push(later.done ? [icon("done"), T("read")] : [icon("later"), T("inLater")]);
  if (!parts.length) return null;
  const span = el("span", "flags");
  span.title = parts.map(([, t]) => t).join(" · ");
  span.append(...parts.map(([i]) => i));
  return span;
}

/** A button of a story's actions (index.html .acts), shown over its right edge when pointed at. */
function actButton(cls, content, title, onclick, pressed) {
  const b = el("button", `x ${cls}`);
  b.type = "button";
  b.append(content);
  b.title = title;
  b.setAttribute("aria-label", title);
  if (pressed != null) b.setAttribute("aria-pressed", String(pressed));
  b.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onclick();
  };
  return b;
}

// `brief`: a headline in the column beside a grid's cards.
function item(it, measure, brief) {
  const grid = view.layout === "grid" && !brief;
  const showImage = hasImage(it) && !brief;
  const li = grid ? gridCard(it, showImage, measure) : listItem(it, showImage, measure);
  const key = keyOf(it);
  const feed = view.mode === "feed" || view.mode === "hidden";
  const hiddenNow = feed && isHidden(key);
  const later = laterOf(key);
  // An item for the host's menu: Save, Read later, Hide or Show again, Open, Copy link, Copy (the headline).
  li.dataset.item = key;
  li.dataset.itemActions = hiddenNow ? "unhide" : itemActionsOf(key, feed);
  li.dataset.copy = titleOf(it);
  li.style.setProperty("--src", colorOf(it));
  li.classList.toggle("is-hidden", hiddenNow);
  li.classList.toggle("read", isOpened(key) || !!later?.done);
  li.classList.toggle("new", view.mode === "feed" && (fresh.has(key) || marked.has(key)) && !hiddenNow);
  const flags = !hiddenNow && flagsOf(key);
  if (flags) {
    // On the line under the headline, and on the label leading it when that line is not shown.
    li.querySelector(".m")?.prepend(flags);
    li.querySelector("a.title .src")?.prepend(flags.cloneNode(true));
  }
  li.querySelector("a[href]")?.addEventListener("click", () => {
    fresh.delete(key);
    marked.delete(key);
    li.classList.add("read");
    li.classList.remove("new");
    showFresh();
    markRead(key);
  });
  const acts = el("span", "acts");
  if (hiddenNow) acts.append(actButton("unhide", "↺", T("unhide"), () => setHidden(key, false)));
  else {
    // A story read there is still in Read later (with its tick) until it is taken out or a week passes.
    const inLater = !!later;
    acts.append(
      actButton("ab lt", icon("later"), T(inLater ? "unlater" : "later"), () => setLater(key, !inLater), inLater),
      actButton("ab sv", icon("saved"), T(isSaved(key) ? "unsave" : "save"), () => setSaved(key, !isSaved(key)), isSaved(key)),
    );
    if (view.mode === "feed") acts.append(actButton("hide", "×", T("hide"), () => setHidden(key, true)));
  }
  li.append(acts);
  return li;
}

function render() {
  const list = document.getElementById("items");
  const { layout, perPage } = view;
  // One line tall (6x2, 12x2) every variant is a ticker, one story at a time (renderTicker), of
  // the feed. Saved and Read later are lists in every other layout, slides too.
  const ticker = host.size.h === "line" && host.mode !== "panel";
  const special = view.mode !== "feed" && !ticker;
  const slides = layout === "slides" && !ticker && !special;
  document.body.classList.toggle("is-ticker", ticker);
  document.body.classList.toggle("is-slides", slides);
  document.getElementById("slides").hidden = !slides;
  document.getElementById("ticker").hidden = !ticker;
  if (!slides) clearTimeout(slideState.timer);
  if (!ticker) {
    clearTimeout(tickState.timer);
    tickState.hover = false;
    document.getElementById("ticker").classList.remove("paused");
  }
  // List / Grid in the title row switches the variant; headlines and slides have no such choice.
  host.actions.update("layout", { hidden: layout !== "list" && layout !== "grid", value: layout });
  if (slides || ticker) {
    for (const id of ["fresh", "page", "hidden", "undo"]) host.actions.update(id, { hidden: true });
    viewActions(ticker);
    if (ticker) renderTicker();
    else renderSlides();
    return;
  }
  list.className = layout === "grid" ? "grid" : layout === "headlines" ? "list headlines" : "list";
  // Hidden, saved and Read later keep their stories at the top, not spread over a fixed card.
  list.classList.toggle("view", view.mode !== "feed");

  const hiddenItems = view.items.filter((it) => isHidden(keyOf(it)));
  if (!hiddenItems.length && view.mode === "hidden") view.mode = "feed";
  // A widget with a fixed height (docs/grid.md) pages by what fits in it, so every story is
  // reachable and nothing scrolls. Otherwise hidden stories make room for the next ones, up to
  // the configured number of pages; More stories adds a page at a time. Hidden, saved and Read
  // later show all of theirs, page by page.
  const fixed = host.size.fixed;
  const visible = view.items.filter((it) => !isHidden(keyOf(it)));
  const limit = fixed ? Infinity : perPage * (view.pages + view.extra);
  const shown = view.mode === "hidden" ? hiddenItems : view.mode === "saved" ? savedStories() : view.mode === "later" ? laterStories() : visible.slice(0, limit);
  setLabels(shown);
  list.style.minHeight = "";
  // gridPages sets the rows and the lead's span; a list or a grid that grows to its stories has none.
  for (const prop of ["max-height", "grid-template-rows", "--lead-cols", "--lead-rows"]) list.style.removeProperty(prop);
  list.classList.toggle("lead", layout === "grid" && innerWidth >= 440);
  const slices = !shown.length ? [[0, 0]] : fixed ? (layout === "grid" ? gridPages(list, shown) : fitPages(list, shown)) : Array.from({ length: Math.ceil(shown.length / perPage) }, (_, p) => [p * perPage, Math.min(shown.length, (p + 1) * perPage)]);
  const pages = slices.length;
  view.page = Math.max(0, Math.min(view.page, pages - 1));
  const draw = (p, measure) => {
    const [from, to, cards = to - from] = slices[p];
    drawPage(list, shown.slice(from, to), cards, measure);
  };

  if (!shown.length) list.replaceChildren(el("li", "empty", T(view.mode === "saved" ? "noSaved" : view.mode === "later" ? "noLater" : view.items.length ? "allHidden" : "noItems")));
  else {
    // Every page is as tall as the tallest one, so turning a page does not move the widgets below.
    let tallest = 0;
    if (pages > 1 && !fixed) {
      for (let p = 0; p < pages; p++) {
        draw(p, true);
        tallest = Math.max(tallest, list.offsetHeight);
      }
    }
    draw(view.page, false);
    // Cards without a picture fit their headline to the card (a fixed grid's rows share its height).
    // Points share the label's line in a card (index.html), so only the lead's can make room.
    if (fixed && layout === "grid") {
      for (const body of list.querySelectorAll(".card:not(.has-thumb) .body")) {
        const lead = list.classList.contains("lead") && body.closest(".card") === list.firstElementChild;
        fitText(body, [".sum", lead && ".stats", ".title"].filter(Boolean).map((s) => body.querySelector(s)));
      }
    }
    if (tallest) list.style.minHeight = `${tallest}px`;
  }

  const pageText = `${view.page + 1} / ${pages}`;
  host.actions.update("page", { hidden: pages < 2, text: pageText, first: view.page === 0, last: view.page >= pages - 1 });
  for (const pager of document.querySelectorAll(".pager")) {
    pager.hidden = pages < 2;
    pager.querySelector(".pageNo").textContent = pageText;
    pager.querySelector(".prev").disabled = view.page === 0;
    pager.querySelector(".next").disabled = view.page >= pages - 1;
  }
  document.getElementById("more").hidden = fixed || view.mode !== "feed" || visible.length <= limit || view.page < pages - 1;
  showFresh();
  host.actions.update("hidden", { hidden: !hiddenItems.length || (view.mode !== "feed" && view.mode !== "hidden"), text: view.mode === "hidden" ? T("back") : T("hidden", { n: fmt(hiddenItems.length) }) });
  host.actions.update("undo", { hidden: view.mode === "hidden" || !undo.some(canUndo) });
  viewActions(false);
}

/** Saved stories, the last saved first. */
function savedStories() {
  return Object.values(marks("saved"))
    .filter((v) => v && typeof v === "object")
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .map((v) => ({ ...v, title: v.title || "", link: v.link || "", date: v.date ?? NaN }));
}
/** Read later as listed (the last added first), those read after the rest. */
function laterStories() {
  const items = laterItems().filter((x) => x && typeof x === "object" && x.key);
  return [...items.filter((x) => !x.done), ...items.filter((x) => x.done)].map((x) => ({ ...x, date: x.date ?? NaN }));
}

/** Read later, Saved and Reshuffle in the title row: each shows while it has stories; the one open says Back. */
function viewActions(ticker) {
  const nSaved = savedStories().length;
  const later = laterStories();
  const toRead = later.filter((x) => !x.done).length;
  const open = ticker ? "feed" : view.mode;
  host.actions.update("later", {
    hidden: ticker || (open !== "later" && (open !== "feed" || !later.length)),
    text: open === "later" ? T("back") : toRead ? T("toRead", { n: fmt(toRead) }) : T("later"),
  });
  host.actions.update("saved", {
    hidden: ticker || (open !== "saved" && (open !== "feed" || !nSaved)),
    text: open === "saved" ? T("back") : T("savedN", { n: fmt(nSaved) }),
  });
  host.actions.update("reshuffle", { hidden: ticker || open !== "feed" || view.order !== "shuffle" });
}

/** Opens a view of the stories (hidden, saved, Read later), or goes back to the feed. */
function openView(mode) {
  view.mode = view.mode === mode ? "feed" : mode;
  view.page = 0;
  render();
}

/**
 * Pages of `items` that each fill the widget's frame without going past it: stories are added
 * to a page until the next one would not fit. Each page has at least one story. When only one
 * fits (a short widget), the list tightens (index.html .tight, then one line a headline)
 * until two do.
 */
function fitPages(list, items) {
  for (const level of ["", "tight", "tighter"]) {
    if (level) list.classList.add(level);
    const out = fillPages(list, items);
    if (items.length < 2 || out[0][1] - out[0][0] > 1 || level === "tighter") return out;
  }
}

function fillPages(list, items) {
  const over = () => document.body.getBoundingClientRect().bottom > innerHeight + 0.5;
  const out = [];
  let i = 0;
  while (i < items.length) {
    const start = i;
    list.replaceChildren();
    while (i < items.length) {
      list.append(item(items[i], true));
      if (i > start && over()) {
        list.lastChild.remove();
        break;
      }
      i++;
    }
    out.push([start, i]);
  }
  return out;
}

// slides: the stories shown (with an image first), the one on screen and the timer that moves on.
const SLIDE_MS = 8000;
const slideState = { at: 0, keys: [], items: [], timer: 0, hover: false };

function renderSlides() {
  const box = document.getElementById("slides");
  const visible = view.items.filter((it) => !isHidden(keyOf(it)));
  // Stories with an image make the slides; text-only ones come after them, on the accent colour.
  const pick = [...visible.filter((it) => /^https:/i.test(it.image || "")), ...visible.filter((it) => !/^https:/i.test(it.image || ""))].slice(0, Math.max(3, Math.min(view.perPage, 15)));
  const keys = pick.map(keyOf);
  setLabels(pick);
  slideState.items = pick;
  // Stay on the same story across a refresh when it is still there.
  const was = slideState.keys[slideState.at];
  slideState.keys = keys;
  slideState.at = Math.max(0, keys.indexOf(was));
  for (const s of box.querySelectorAll(".slide, .slides > .x, .empty")) s.remove();
  if (!pick.length) {
    box.prepend(el("div", "empty slide on text", visible.length ? "" : T(view.items.length ? "allHidden" : "noItems")));
    document.getElementById("bars").replaceChildren();
    return;
  }
  box.prepend(...pick.map((it) => {
    const a = el("a", "slide");
    a.style.setProperty("--src", colorOf(it));
    if (/^https?:/i.test(it.link)) a.href = a.dataset.url = it.link;
    const key = keyOf(it);
    // The host's menu, as on a list item: Save, Read later, Hide, Open, Copy link, Copy. The slide is the link
    // itself, so data-url names it.
    a.dataset.item = key;
    a.dataset.itemActions = itemActionsOf(key);
    a.dataset.copy = titleOf(it);
    a.classList.toggle("read", isOpened(key) || !!laterOf(key)?.done);
    if (/^https:/i.test(it.image || "")) {
      const img = el("img");
      img.alt = "";
      img.src = it.image;
      img.referrerPolicy = "no-referrer";
      img.onerror = () => {
        img.remove();
        a.classList.add("text");
        if (a.classList.contains("on")) showSlide(slideState.at);
      };
      a.append(img);
    } else a.classList.add("text");
    const src = el("div", "src");
    src.append(...metaParts(it));
    const cap = el("div", "cap");
    cap.append(src, el("div", "t", titleOf(it)));
    // The story's own text and its points, where the slide has room (index.html, fitSlide).
    if (it.summary) cap.append(el("div", "sum", it.summary));
    const stats = statParts(it);
    if (stats.length) {
      const line = el("div", "stats");
      line.append(...stats);
      cap.append(line);
    }
    a.append(cap);
    a.addEventListener("click", () => {
      a.classList.add("read");
      markRead(key);
    });
    return a;
  }));
  const x = el("button", "x", "×");
  x.type = "button";
  x.title = T("hide");
  x.onclick = () => setHidden(slideState.keys[slideState.at], true);
  box.append(x);
  document.getElementById("bars").replaceChildren(...pick.map((_, i) => {
    const b = el("button");
    b.type = "button";
    b.title = T("story", { n: i + 1 });
    b.append(el("i"));
    b.onclick = () => showSlide(i);
    return b;
  }));
  box.style.setProperty("--slide-ms", `${SLIDE_MS}ms`);
  // A strip far wider than tall (24x8, any short one) puts the picture beside the text rather
  // than under it, so it is not blown up and cropped to a band.
  const r = box.getBoundingClientRect();
  box.classList.toggle("split", r.width > r.height * 2.5);
  box.classList.toggle("roomy", r.height >= 220);
  showSlide(slideState.at);
  showFresh();
}

function showSlide(i) {
  const n = slideState.keys.length;
  if (!n) return;
  slideState.at = ((i % n) + n) % n;
  const box = document.getElementById("slides");
  document.querySelectorAll("#slides .slide").forEach((s, k) => s.classList.toggle("on", k === slideState.at));
  const on = box.querySelector(".slide.on");
  // A story without a picture leaves room for the next few headlines, each one a way to it.
  box.classList.toggle("text-on", !!on?.classList.contains("text"));
  const upnext = document.getElementById("upnext");
  const head = el("div", "uh", T("upNext"));
  // One line each beside a split slide; across the bottom, three, or four when it is wide.
  const count = box.classList.contains("split") || box.clientWidth > 900 ? 4 : 3;
  box.style.setProperty("--next-n", String(count));
  upnext.replaceChildren(head, ...Array.from({ length: Math.min(n - 1, count) }, (_, d) => {
    const k = (slideState.at + d + 1) % n;
    const it = slideState.items[k];
    const b = el("button", "nx");
    b.type = "button";
    b.style.setProperty("--src", colorOf(it));
    const meta = el("span", "m");
    meta.append(...metaParts(it));
    b.append(el("span", "t", titleOf(it)), meta);
    b.onclick = () => showSlide(k);
    return b;
  }));
  // Beside a split slide the column has a set height: headlines that do not fit in it go.
  while (box.classList.contains("split") && upnext.childElementCount > 2 && upnext.scrollHeight > upnext.clientHeight + 1) upnext.lastChild.remove();
  box.style.setProperty("--next-h", `${upnext.offsetHeight}px`);
  if (on) fitSlide(on);
  document.querySelectorAll("#bars button").forEach((b, k) => {
    b.classList.toggle("done", k < slideState.at);
    // A new element restarts the bar's animation.
    b.classList.remove("on");
    b.replaceChildren(el("i"));
    if (k === slideState.at) b.classList.add("on");
  });
  clearTimeout(slideState.timer);
  // Nobody sees the card (the tray, a parked page, under its stack): the story waits (host.onVisibility below).
  if (!slideState.hover && host.visible) slideState.timer = setTimeout(() => showSlide(slideState.at + 1), SLIDE_MS);
}

/**
 * Parts of `box` give up lines in turn, the first first, until `box` holds them; all but the
 * last (the headline) go altogether when even one line of them does not fit.
 */
function fitText(box, parts) {
  parts = parts.filter(Boolean);
  for (const p of parts) p.style.cssText = "";
  // Past the box's bottom padding: scrollHeight leaves that padding out.
  const pad = parseFloat(getComputedStyle(box).paddingBottom) || 0;
  const over = () => {
    const end = box.getBoundingClientRect().bottom - pad + 1;
    return [...box.children].some((c) => c.getClientRects().length && c.getBoundingClientRect().bottom > end);
  };
  parts.forEach((p, i) => {
    let lines = parseInt(getComputedStyle(p).webkitLineClamp, 10) || 1;
    while (over() && lines > 1) p.style.webkitLineClamp = String(--lines);
    if (over() && i < parts.length - 1) p.style.display = "none";
  });
}

const fitSlide = (slide) => {
  const cap = slide.querySelector(".cap");
  fitText(cap, [".sum", ".stats", ".t"].map((s) => cap.querySelector(s)));
};

{
  const box = document.getElementById("slides");
  document.getElementById("slidePrev").onclick = () => showSlide(slideState.at - 1);
  document.getElementById("slideNext").onclick = () => showSlide(slideState.at + 1);
  // Pointing at a slide holds it, so it can be read; leaving starts its time again.
  box.addEventListener("pointerenter", () => {
    slideState.hover = true;
    box.classList.add("paused");
    clearTimeout(slideState.timer);
  });
  box.addEventListener("pointerleave", () => {
    slideState.hover = false;
    box.classList.remove("paused");
    showSlide(slideState.at);
  });
  box.tabIndex = 0;
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") showSlide(slideState.at - 1);
    if (e.key === "ArrowRight") showSlide(slideState.at + 1);
  });
}

// ticker: what every variant shows one line tall. Like slides, the stories shown, the one on
// screen and the timer that moves on; newest first, as the list has them.
const TICK_MS = SLIDE_MS;
const tickState = { at: 0, keys: [], items: [], timer: 0, hover: false };

function renderTicker() {
  const visible = view.items.filter((it) => !isHidden(keyOf(it)));
  const pick = visible.slice(0, Math.max(3, Math.min(view.perPage, 15)));
  const keys = pick.map(keyOf);
  setLabels(pick);
  // Stay on the same story across a refresh; one just hidden leaves its place to the next.
  const was = keys.indexOf(tickState.keys[tickState.at]);
  tickState.at = was >= 0 ? was : Math.max(0, Math.min(tickState.at, keys.length - 1));
  tickState.keys = keys;
  tickState.items = pick;
  if (!pick.length) {
    clearTimeout(tickState.timer);
    document.getElementById("ticker").replaceChildren(el("div", "empty", T(view.items.length ? "allHidden" : "noItems")));
    return;
  }
  showTick(tickState.at);
}

/** Story `i`: its picture when half wide, its label and how long ago over the headline, which of how many. */
function showTick(i) {
  const n = tickState.keys.length;
  if (!n) return;
  tickState.at = ((i % n) + n) % n;
  const it = tickState.items[tickState.at];
  const key = keyOf(it);
  const box = document.getElementById("ticker");
  box.style.setProperty("--src", colorOf(it));
  const tk = el("div", "tk");
  // The host's menu, as on a list item: Save, Read later, Hide, Open, Copy link, Copy.
  tk.dataset.item = key;
  tk.dataset.itemActions = itemActionsOf(key);
  tk.dataset.copy = titleOf(it);
  tk.classList.toggle("read", isOpened(key) || !!laterOf(key)?.done);
  const a = el("a");
  if (/^https?:/i.test(it.link)) a.href = it.link;
  const src = el("span", "src");
  src.append(...metaParts(it));
  const text = el("span", "tx");
  text.append(src, el("span", "t", titleOf(it)));
  a.append(text);
  if (hasImage(it)) a.prepend(thumb(it, () => {}));
  a.addEventListener("click", () => {
    tk.classList.add("read");
    markRead(key);
  });
  tk.append(a);
  if (n > 1) {
    const at = el("button", "at", `${tickState.at + 1}/${n}`);
    at.type = "button";
    at.title = T("nextStory");
    at.onclick = () => showTick(tickState.at + 1);
    tk.append(at);
  }
  const x = el("button", "x", "×");
  x.type = "button";
  x.title = T("hide");
  x.onclick = () => setHidden(key, true);
  tk.append(x);
  box.replaceChildren(tk, ...(n > 1 ? [el("div", "tk-bar")] : []));
  tickOn();
}

/** Starts the story's time again: its bar from empty, the next story after TICK_MS. */
function tickOn() {
  // A new element restarts the bar's animation.
  document.querySelector("#ticker .tk-bar")?.replaceChildren(el("i"));
  clearTimeout(tickState.timer);
  if (!tickState.hover && tickState.keys.length > 1 && host.visible) tickState.timer = setTimeout(() => showTick(tickState.at + 1), TICK_MS);
}

// Slides and the ticker move on only while someone can see them: unseen they keep their story, and
// seen again it gets its whole time.
host.onVisibility(() => {
  clearTimeout(slideState.timer);
  clearTimeout(tickState.timer);
  if (!host.visible) return;
  if (!document.getElementById("slides").hidden) showSlide(slideState.at);
  if (!document.getElementById("ticker").hidden) tickOn();
});

{
  const box = document.getElementById("ticker");
  // Pointing at the ticker holds the story, so it can be read; leaving starts its time again.
  box.addEventListener("pointerenter", () => {
    tickState.hover = true;
    box.classList.add("paused");
    clearTimeout(tickState.timer);
  });
  box.addEventListener("pointerleave", () => {
    tickState.hover = false;
    box.classList.remove("paused");
    tickOn();
  });
  box.tabIndex = 0;
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") showTick(tickState.at - 1);
    if (e.key === "ArrowRight") showTick(tickState.at + 1);
  });
}

/** Smallest card that still shows a headline and, with an image, a strip of it; a feed
 * without pictures has cards of a label, three lines of headline and its points. */
const MIN_CARD = 150;
const MIN_TEXT_CARD = 110;

/** The page's cards, then (a grid with a column of headlines) the rest as headlines in it. */
function drawPage(list, items, cards, measure) {
  list.replaceChildren(...items.slice(0, cards).map((it) => item(it, measure)));
  if (items.length <= cards) return;
  const aside = el("li", "aside");
  const briefs = el("ul", "briefs");
  briefs.append(...items.slice(cards).map((it) => item(it, measure, true)));
  aside.append(briefs);
  list.append(aside);
}

/**
 * Pages of a fixed-height grid: as many rows of cards as fit the frame at MIN_CARD each, then
 * the rows share the height (index.html). The lead story takes two columns, and two rows when
 * there are three columns beside it. A grid half wide and at most two rows tall, or
 * five columns wide and three rows tall, gives its last column to headlines: as many as fit;
 * the half-wide one then gives the lead its full height.
 */
function gridPages(list, items) {
  list.replaceChildren();
  // Mostly stories without pictures (Hacker News): shorter cards, so more of them fit.
  const text = items.filter(hasImage).length * 2 < items.length;
  list.classList.toggle("text", text);
  const avail = list.getBoundingClientRect().height;
  // The page grows with its content (glyx-sdk.css), so the rows would grow with their cards.
  list.style.maxHeight = `${avail}px`;
  const cols = Math.max(1, getComputedStyle(list).gridTemplateColumns.split(" ").length);
  const min = text ? MIN_TEXT_CARD : MIN_CARD;
  // Short (12x4): one row of cards, without a lead or a column of headlines (index.html).
  const strip = host.size.h === "short";
  const rows = strip ? 1 : Math.max(1, Math.floor((avail + 10) / (min + 10)));
  // Half the page (12 of 24 cells) whatever the window: 12x8 keeps its headlines at 1920 px,
  // where it has four columns and its width class is full.
  const half = host.size.cols ? host.size.cols <= 12 : cols <= 3;
  const aside = !strip && ((cols >= 2 && half && rows <= 2) || (cols >= 5 && rows >= 3));
  const lead = !strip && cols >= 2 && innerWidth >= 440;
  const area = cols - aside;
  const leadCols = Math.min(2, area);
  const leadRows = aside && half ? rows : rows >= 2 && area >= 3 ? 2 : 1;
  list.style.setProperty("--card-rows", String(rows));
  list.style.setProperty("--lead-cols", String(leadCols));
  list.style.setProperty("--lead-rows", String(leadRows));
  // A lead one row tall over two columns gets a taller row than the cards under it.
  if (lead && leadRows === 1 && rows >= 3) list.style.gridTemplateRows = `minmax(0,1.5fr) repeat(${rows - 1},minmax(0,1fr))`;
  list.classList.toggle("lead", lead);
  const cells = area * rows;
  const out = [];
  for (let i = 0; i < items.length; ) {
    const n = Math.min(items.length - i, Math.max(1, cells - (lead ? leadCols * leadRows - 1 : 0)));
    let b = 0;
    if (aside) {
      // Headlines are added while the column still has room for them.
      for (; i + n + b < items.length; b++) {
        drawPage(list, items.slice(i, i + n + b + 1), n, true);
        const col = list.querySelector(".briefs");
        if (col.scrollHeight > col.clientHeight + 0.5) break;
      }
    }
    out.push([i, i + n + b, n]);
    i += n + b;
  }
  return out;
}

const freshCount = () => view.items.filter((it) => fresh.has(keyOf(it)) && !isHidden(keyOf(it))).length;
/** "N new": stories that came in since the widget last loaded them, until it is clicked. */
function showFresh() {
  const n = freshCount();
  host.actions.update("fresh", { hidden: !n || view.mode !== "feed", text: T("fresh", { n: fmt(n) }) });
}

// The card's one-line summary, which names it for screen readers: the newest story not hidden,
// its paper and how many came in since the last load. One line tall the ticker (data-part=glance)
// is the widget's own view of it, so the SDK draws none. The SDK sends it when it changed, also
// while the window is hidden and nothing draws (the tray, a pill).
// The SDK asks for it before it draws, so it works out the labels itself rather than take the
// last draw's.
function glanceOf(items) {
  const visible = items.filter((it) => !isHidden(keyOf(it)));
  const top = visible[0];
  const n = visible.filter((it) => fresh.has(keyOf(it))).length;
  return top
    ? { emoji: "📰", text: titleOf(top), sub: [labelOf(top, labelsOf(visible)) || top.source, n ? T("fresh", { n: fmt(n) }) : ""].filter(Boolean).join("\n") }
    : { emoji: "📰", text: T(items.length ? "allHidden" : "noItems") };
}

// `mode`: the feed, or the stories hidden, saved or in Read later (the title row's buttons).
let view = { items: [], showImages: true, layout: "list", order: "newest", perPage: 10, pages: 1, extra: 0, page: 0, mode: "feed" };
// Stories this widget has seen, so the next load can tell which are new: a state of each widget
// (manifest.state `seen`, at `@w/<id>/seen2`), short hashes of their keys. Kept per widget:
// shared, two widgets of the same feeds found nothing new after the other had loaded.
const SEEN_MAX = 400;
/**
 * The keys kept as seen after a load: every story the widget has now, then those it had before,
 * SEEN_MAX in all, or as many as it has now when that is more. Cut to SEEN_MAX with the current
 * ones among them, a widget of many full feeds forgot the stories past the 400th at each load
 * and counted them as new at the next ("~100 new" every time).
 */
function seenAfter(keys, before) {
  const now = new Set(keys);
  return [...keys, ...(before || []).filter((k) => !now.has(k))].slice(0, Math.max(SEEN_MAX, keys.length));
}
// `fresh` is counted in "N new"; clicking it moves them to `marked`, which keeps their dot until
// the next load.
const fresh = new Set();
const marked = new Set();
// A new width that keeps the size class (a wider window) pages the stories again too.
addEventListener("resize", () => w?.invalidate("size"));
const turn = (by) => {
  view.page += by;
  render();
};
for (const b of document.querySelectorAll(".pager .prev")) b.addEventListener("click", () => turn(-1));
for (const b of document.querySelectorAll(".pager .next")) b.addEventListener("click", () => turn(1));
host.actions.on("page", (to) => turn(to === "prev" ? -1 : 1));
host.actions.on("hidden", () => openView("hidden"));
host.actions.on("saved", () => openView("saved"));
host.actions.on("later", () => openView("later"));
// A new order of the stories: another seed for this widget, kept until the next reshuffle.
host.actions.on("reshuffle", () => {
  view.page = 0;
  w.state.seed.set(newSeed()).catch(() => {});
});
document.getElementById("more").addEventListener("click", () => {
  view.extra += 1;
  view.page = Infinity;
  render();
});
host.actions.on("fresh", () => {
  for (const k of fresh) marked.add(k);
  fresh.clear();
  view.page = 0;
  // Drawn again, and the glance no longer counts them.
  w.invalidate("fresh");
});
host.actions.on("undo", () => undoLast());

const options = (cfg) => ({
  showImages: cfg.showImages !== false,
  // The host already maps the old `layout` option to the variant (manifest.variantFrom).
  layout: host.variant || "list",
  perPage: cfg.limit || 10,
  pages: cfg.pages || 1,
  order: cfg.order === "shuffle" ? "shuffle" : "newest",
});

// The feeds of a config; one the catalog cannot name makes none (Settings checks the URLs).
function feedsOf(cfg) {
  try {
    return resolveFeeds(cfg);
  } catch {
    return [];
  }
}
// Why a config has no feeds: what was wrong with them, else that there are none.
function noFeeds(cfg) {
  try {
    resolveFeeds(cfg);
  } catch (e) {
    return (e && e.message) || T("noFeeds");
  }
  return T("noFeeds");
}
const feedsKey = (cfg) => feedsOf(cfg).map((f) => f.url).join(" ");
const short = (key) => host.hash(key, 8);

/** The stories of every feed configured, newest first; a feed typed in is named by itself
 * ("Hacker News"), a paper from the catalog by the catalog. Dates are ms (NaN when unknown). */
function allItems(data, cfg) {
  if (!data) return [];
  const custom = !cfg.source || cfg.source === "feeds";
  return feedsOf(cfg).flatMap((f) => (data[f.url] || []).map((it) => ({ ...it, date: it.date ?? NaN, source: custom && it.feedName ? it.feedName : f.name })));
}

/** A story's place in a shuffle: the same for the same seed and story, so the order stays across
 * loads and restarts, and a new story falls in anywhere. */
function rank(seed, key) {
  let h = (seed ^ 2166136261) >>> 0;
  for (const c of key) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const newSeed = () => (Math.random() * 2 ** 32) >>> 0;

/** Newest first (or shuffled by `seed` with `order: shuffle`), without muted words; the same
 * headline from several papers once, the newest copy counting the others. */
function prepare(items, cfg, seed = 0) {
  items.sort((a, b) => (+b.date || 0) - (+a.date || 0));
  // A muted word is a whole word, but for a script written without spaces between words
  // (Japanese, Chinese, Thai…), where it mutes wherever it stands.
  const muted = (cfg.mute || []).map(fold).filter((w) => w.trim()).map((w) => (UNSPACED.test(w) ? w.trim() : w));
  const seen = new Map();
  const kept = [];
  for (const it of items) {
    const title = fold(it.title);
    if (muted.some((m) => title.includes(m))) continue;
    // A title with nothing to compare (none at all, or symbols only) is no copy of another such.
    const first = title.trim() ? seen.get(title) : null;
    if (first) {
      first.more = (first.more || 0) + 1;
      continue;
    }
    seen.set(title, it);
    kept.push(it);
  }
  if (cfg.order === "shuffle") {
    const at = new Map(kept.map((it) => [it, rank(seed >>> 0, keyOf(it))]));
    kept.sort((a, b) => at.get(a) - at.get(b));
  }
  return kept;
}

// Some feeds failed: the others show, with a line naming those that did not.
function showFailed(notice, status) {
  const failed = Object.entries(status.parts || {})
    .filter(([, p]) => p.error && p.error.code !== "PARTIAL")
    .map(([url, p]) => `${url}: ${p.error.message}`);
  notice.hidden = !failed.length;
  notice.textContent = failed.length ? T(failed.length === 1 ? "failed1" : "failed", { n: failed.length, list: failed.join("; ") }) : "";
}

const w = host.widget({
  // Each feed is a part of the source, cached by its URL for every RSS widget, so muting a word,
  // the number of stories or pages, or the images are drawn and never loaded again, and widgets
  // of the same feeds load them once (docs/widget-data.md §7.1).
  source: {
    each: (cfg) => feedsOf(cfg).map((f) => ({ key: f.url })),
    async load({ part, fetch }) {
      const feed = parseFeed(await feedText(fetch, part.key));
      return feed.items.map((it) => ({ ...it, date: Number.isFinite(+it.date) ? +it.date : null, feedName: feed.name || null }));
    },
    keep: "1d",
    // Every page of a feed shows the same 60, the one that loaded it too (the SDK keeps to trim).
    trim: (items) => items.slice(0, 60),
  },
  state: {
    // Each mark's value is when it was made: marks kept before states were declared are cut by
    // their own age, not by when the host first saw them (`atOf`).
    hidden: { default: {}, atOf: (at) => (typeof at === "number" ? at : null) },
    opened: { default: {}, atOf: (at) => (typeof at === "number" ? at : null) },
    // The user's own (manifest.state): link -> the story as saved; Read later, the last added first.
    saved: { default: {}, atOf: (v) => (typeof v?.at === "number" ? v.at : null) },
    later: { default: [], atOf: (v) => (typeof v?.at === "number" ? v.at : null) },
    // This widget's shuffle (`order: shuffle`), made once and kept until Reshuffle.
    seed: { default: newSeed },
    // The shape changed (full keys to their hashes), so it is a new key; this widget's own old
    // `@w/<id>/seen` ({ feeds, keys }) is read once and stays as it was for an older Glyx
    // (§5.3.3). Not `seen:<feeds>`, which its feeds shared before: nothing writes it now, so a
    // widget made since would count every story after it as new. Without one, the first load
    // counts nothing new.
    seen: {
      key: () => "seen2",
      default: null,
      legacy: ["@w/{id}/seen"],
      migrate: (old, _from, { config }) => {
        const keys = old?.feeds === feedsKey(config) ? old.keys : null;
        return { feeds: Array.isArray(keys) ? short(feedsKey(config)) : "", keys: Array.isArray(keys) ? keys.map(short) : [] };
      },
    },
  },
  tick: "minute",

  // "New" is new since the last load, as before: when every feed of a load is in, the stories
  // not in `seen` are new, and `seen` becomes what the widget has now. The first load of a
  // widget (or of other feeds) has nothing to compare with, so nothing is new then.
  onData({ data, config, state, complete, mode }) {
    if (!complete || mode === "panel") return;
    const feeds = short(feedsKey(config));
    const items = prepare(allItems(data, config), config);
    const before = state.seen.value?.feeds === feeds && Array.isArray(state.seen.value.keys) ? state.seen.value.keys : null;
    marked.clear();
    if (before) {
      const old = new Set(before);
      for (const it of items) if (!old.has(short(keyOf(it)))) fresh.add(keyOf(it));
    }
    state.seen.set({ feeds, keys: seenAfter(items.map((it) => short(keyOf(it))), before) }).catch(() => {});
    // Read later done a week ago leaves the list (the host never drops the user's own data).
    const done = (Array.isArray(state.later.value) ? state.later.value : []).filter((x) => x?.done && Date.now() - x.done > DONE_KEEP).map((x) => x.id);
    if (done.length) state.later.ops([{ op: "remove", ids: done }]).catch(() => {});
  },

  render({ data, status, config, state, changed, first }) {
    if (first) nameButtons();
    const notice = document.getElementById("notice");
    // No feeds: said on every draw, whatever changed (the SDK keeps it till the source's status
    // changes, which it does not without feeds).
    if (!feedsOf(config).length) {
      notice.hidden = true;
      document.getElementById("items").replaceChildren();
      host.setStatus("error", noFeeds(config));
      return;
    }
    const only = (...kinds) => changed.every((c) => kinds.includes(c));
    if (only("state.opened")) return markOpened();
    // Saved or Read later changed while a slide or the ticker shows: its marks and the title row
    // change, not the story on screen.
    if (only("state.opened", "state.saved", "state.later") && document.body.matches(".is-slides, .is-ticker")) {
      markOpened();
      return viewActions(document.body.classList.contains("is-ticker"));
    }
    if (only("now")) return updateAges();
    // A load that started, was skipped or failed with the data kept: only the notice changes.
    // Drawing the stories again would restart a slide or the ticker.
    if (only("now", "status")) {
      updateAges();
      return showFailed(notice, status);
    }
    // Nothing loaded yet, or every feed failed: the dot and the error line say so. Saved and Read
    // later need no feed.
    if (!data && view.mode === "feed") return;
    view = { ...view, ...options(config), items: prepare(allItems(data, config), config, state.seed.value) };
    render();
    showFailed(notice, status);
  },

  glance: ({ data, config, state }) => (data ? glanceOf(prepare(allItems(data, config), config, state.seed.value)) : null),
});
