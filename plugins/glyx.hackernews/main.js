const API = "https://hacker-news.firebaseio.com/v0";
const discussion = (id) => `https://news.ycombinator.com/item?id=${id}`;
const FEEDS = { top: "Top", new: "New", best: "Best", ask: "Ask", show: "Show", job: "Jobs" };

const STR = {
  none: { en: "No stories", vi: "Không có bài nào" },
  points: { en: "{n} points", vi: "{n} điểm" },
  comments: { en: "{n} comments", vi: "{n} bình luận" },
  by: { en: "by", vi: "bởi" },
  byWho: { en: "by {who}", vi: "bởi {who}" },
  unread: { en: "No story of this feed could be read", vi: "Không đọc được bài nào của chuyên mục này" },
  save: { en: "Save", vi: "Lưu bài" },
  unsave: { en: "Remove from saved", vi: "Bỏ lưu" },
  savedN: { en: "{n} saved", vi: "{n} bài đã lưu" },
  back: { en: "Back to stories", vi: "Về danh sách bài" },
  noSaved: { en: "No saved stories. Save one with its bookmark or its menu", vi: "Chưa lưu bài nào. Lưu một bài bằng nút đánh dấu hoặc menu của nó" },
};
const T = host.strings(STR);
const el = host.el;
const count = (n) => (n || 0).toLocaleString(host.locale);

function link(text, href, className) {
  const a = el("a", className, text);
  a.href = href;
  return a;
}

/** "35m", "6h", "4d" in English, "35 phút", "6 giờ", "4 ngày" in Vietnamese, at `now` (ms). */
function ago(epoch, now) {
  const s = now / 1000 - epoch;
  const [n, unit] = s < 3600 ? [Math.max(1, Math.round(s / 60)), "minute"] : s < 86400 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"];
  return new Intl.NumberFormat(host.locale, { style: "unit", unit, unitDisplay: "narrow" }).format(n);
}

/** An age that the minute tick keeps current (data-t, its epoch). */
function age(cls, epoch, now) {
  const node = el("span", cls, ago(epoch, now));
  node.dataset.t = epoch;
  return node;
}

const domain = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

// The feed is an option: the host draws its tabs in the title row (manifest.actions) and saves
// a pick to glyx.yml, so it is still the same feed after a restart.
const DEFAULTS = { limit: 20, feed: "top", hotScore: 300, order: "feed" };
let cfg = DEFAULTS;
const options = (config) => Object.assign({}, DEFAULTS, config);
const feedOf = (c) => (FEEDS[c.feed] ? c.feed : "top");
// The source always loads the most stories the options allow; `limit` cuts them when drawn, so
// changing it loads nothing.
const FETCH = 30;

const SVG = "http://www.w3.org/2000/svg";
function bubble() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M3 2.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 2.5V11.5H3A1.5 1.5 0 0 1 1.5 10V4A1.5 1.5 0 0 1 3 2.5z");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

/** A bookmark, filled when the story is saved. */
function bookmark() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M4.5 2.5h7v11L8 11l-3.5 2.5z");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

// Stories opened (id -> when, ms) are shared by every Hacker News widget and grey out; the host
// drops them after 7 days, and all but the newest 500. Saved stories (id -> the story) are the
// user's own, kept with enough to draw them once they have left the feed (docs/widget-data.md §6.1).
const marks = (name) => hn?.state[name]?.value || {};
const isRead = (id) => Object.hasOwn(marks("read"), String(id));
const isSaved = (id) => Object.hasOwn(marks("saved"), String(id));
/** What a saved story keeps: what its row shows. */
const keepOf = ({ id, type, title, url, score, descendants, by, time }) => ({ id, type, title, url, score, descendants, by, time });

function markRead(id) {
  hn?.state.read.patch({ [String(id)]: Date.now() }).catch(() => {});
}
function setSaved(id, on) {
  const key = String(id);
  if (!hn || on === isSaved(key)) return;
  const s = on && [...(hn.data || []), ...Object.values(marks("saved"))].find((x) => String(x.id) === key);
  if (on && !s) return;
  hn.state.saved.patch({ [key]: on ? { ...keepOf(s), at: Date.now() } : null }).catch(() => {});
}

/** The saved stories, the last saved first. */
const savedStories = () => Object.values(marks("saved")).filter((s) => s && typeof s === "object" && s.id != null).sort((a, b) => (b.at || 0) - (a.at || 0));

/** A story's place in a shuffle: the same for the same seed and id, so the order stays across
 * loads and restarts until Reshuffle, and a new story falls in anywhere. */
function rank(seed, id) {
  let h = (seed ^ 2166136261) >>> 0;
  for (const c of String(id)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const newSeed = () => (Math.random() * 2 ** 32) >>> 0;
/** The stories of the feed as shown: as ranked, or shuffled with `order: shuffle`, then cut to `limit`. */
function arrange(data, c, seed) {
  const all = (data || []).slice();
  if (c.order === "shuffle") {
    const at = new Map(all.map((s) => [s, rank(seed >>> 0, s.id)]));
    all.sort((a, b) => at.get(a) - at.get(b));
  }
  return all.slice(0, c.limit);
}

// Saved stories in place of the feed (the title row's "N saved"), for this page only.
let showSaved = false;

function story(s, i, now) {
  const href = s.url || discussion(s.id);
  const site = s.url ? domain(s.url) : "";
  const job = s.type === "job";
  const comments = job ? null : link("", discussion(s.id), "cm");
  if (comments) {
    comments.append(bubble(), count(s.descendants));
    comments.title = T("comments", { n: count(s.descendants) });
  }
  const saved = isSaved(s.id);
  // Save or unsave: in the meta line, shown when the row is pointed at or reached by Tab, and
  // always (filled) once saved.
  const save = el("button", "sv", bookmark());
  save.type = "button";
  save.title = T(saved ? "unsave" : "save");
  save.setAttribute("aria-label", save.title);
  save.setAttribute("aria-pressed", String(saved));
  save.addEventListener("click", (e) => {
    e.preventDefault();
    setSaved(s.id, !isSaved(s.id));
  });
  const meta = el("div", "m",
    job ? null : el("b", "pts", count(s.score)),
    comments,
    age("age", s.time, now),
    s.by ? el("span", "by", s.by) : null,
    save);
  // "by" is drawn before the name by CSS (index.html), from here so it can be translated.
  if (s.by) meta.querySelector(".by").dataset.by = T("by");
  const title = el("div", "t", link(s.title, href, "title"), site ? el("small", "site", site) : null);
  const li = el("li", job || s.score < cfg.hotScore ? "" : "hot", el("span", "n", String(i + 1)), el("div", "story", title, meta));
  li.classList.toggle("read", isRead(s.id));
  li.classList.toggle("saved", saved);
  li.title = [s.title, [job ? "" : T("points", { n: count(s.score) }), s.by ? T("byWho", { who: s.by }) : "", job ? "" : T("comments", { n: count(s.descendants) })].filter(Boolean).join(" · ")].join("\n");
  // The host's item menu: Save or unsave and Open on Hacker News (manifest itemActions), and
  // Open, Copy link and Copy (the title) for the story itself.
  Object.assign(li.dataset, { item: s.id, url: href, copy: s.title, itemActions: `${saved ? "unsave" : "save"} hn` });
  return li;
}

// Narrow and tall, a title takes up to two lines. When that leaves a fixed card short of about
// 6 stories (13 in a whole column, docs/widget-sizes.md §5.14), the stories from the bottom up
// take one line instead, as few as give the most stories, so the card is not left with a gap
// at its foot.
function fitTitles() {
  const items = [...document.querySelectorAll("#items > li")];
  const oneFrom = (i) => items.forEach((li, k) => li.classList.toggle("one", k >= i));
  oneFrom(items.length);
  host.fit();
  const { w, h, fixed } = host.size;
  if (!fixed || w !== "narrow" || (h !== "tall" && h !== "screen") || host.variant === "compact") return;
  const want = Math.min(items.length, h === "screen" ? 13 : 6);
  const shown = () => items.filter((li) => !li.hasAttribute("data-cut")).length;
  let best = { from: items.length, n: shown() };
  for (let i = best.n - 1; i >= 0 && best.n < want; i--) {
    oneFrom(i);
    host.fit();
    if (shown() > best.n) best = { from: i, n: shown() };
  }
  oneFrom(best.from);
  host.fit();
}
// The size and theme reach render (changed "size", "theme"); a window resize within one class
// does not, and changes the room too.
addEventListener("resize", fitTitles);

/** The top story's tooltip: its title, then its site, points, comments and author. */
function topTitle(top) {
  const job = top.type === "job";
  return [top.title, [top.url ? domain(top.url) : "", job ? "" : T("points", { n: count(top.score) }), job ? "" : T("comments", { n: count(top.descendants) }), top.by ? T("byWho", { who: top.by }) : ""].filter(Boolean).join(" · ")].join("\n");
}

/**
 * The widget one line tall or mini wide (index.html .gl): the top story with its points; half
 * wide, its comments and age too and the next titles after it, as a ticker. Each opens its
 * story, as its title in the list does. The same summary goes to the tray and pills (glance).
 */
function drawGlance(items, now) {
  const gl = document.getElementById("gl");
  const [top, ...rest] = items;
  if (!top) {
    gl.replaceChildren(el("span", "empty", T("none")));
    return;
  }
  const job = top.type === "job";
  const first = el("a", `gl-top${job || top.score < cfg.hotScore ? "" : " hot"}`,
    job ? null : el("b", "pts", count(top.score)),
    el("span", "gl-t", top.title),
    job ? null : el("span", "gl-cm", bubble(), count(top.descendants)),
    age("gl-age", top.time, now));
  first.href = top.url || discussion(top.id);
  first.title = topTitle(top);
  // The item menu looks for a link inside the item, and these items are the links.
  Object.assign(first.dataset, { item: top.id, url: first.href, copy: top.title, itemActions: `${isSaved(top.id) ? "unsave" : "save"} hn` });
  first.classList.toggle("read", isRead(top.id));
  const next = rest.slice(0, 3).map((s, i) => {
    const a = el("a", "gl-next", el("span", "n", String(i + 2)), el("span", "gl-t", s.title));
    a.href = s.url || discussion(s.id);
    a.title = s.title;
    Object.assign(a.dataset, { item: s.id, url: a.href, copy: s.title, itemActions: `${isSaved(s.id) ? "unsave" : "save"} hn` });
    a.classList.toggle("read", isRead(s.id));
    return a;
  });
  gl.replaceChildren(first, ...next);
}

function draw(items, now) {
  // Saved stories keep to the top of a fixed card rather than share its height.
  document.getElementById("items").classList.toggle("view", showSaved);
  document.getElementById("items").replaceChildren(
    ...(items.length ? items.map((s, i) => story(s, i, now)) : [el("li", "empty", T(showSaved ? "noSaved" : "none"))]),
  );
  drawGlance(items, now);
  fitTitles();
}

/**
 * A feed's stories (docs/widget-data.md §6.1): its ids, then its first items. The host keeps
 * them per feed, so the last stories of a feed are drawn at once on the next start, and when its
 * tab is picked again, while the new ones load; their ages are counted from now, so they stay
 * true. A story that cannot be read is left out; when none can be, the stories shown stay
 * (host.reject) and the card says why.
 */
async function stories({ config, fetchJson }) {
  const ids = await fetchJson(`${API}/${feedOf(config)}stories.json`, { cacheTtl: "5m" });
  const read = await Promise.all(ids.slice(0, FETCH).map((id) => fetchJson(`${API}/item/${id}.json`, { cacheTtl: "15m" }).catch(() => null)));
  if (read.length && read.every((s) => s == null)) return host.reject(T("unread"));
  return read.filter((s) => s && !s.deleted && !s.dead)
    // Only what the card shows: an item's kids and text would fill the cache.
    .map(({ id, type, title, url, score, descendants, by, time }) => ({ id, type, title, url, score, descendants, by, time }));
}

/** Saved, its count or Back, and Reshuffle in the title row; the feed's tabs while the feed shows. */
function titleRow() {
  const n = savedStories().length;
  if (showSaved && !n) showSaved = false;
  host.actions.update("saved", { hidden: !n && !showSaved, text: showSaved ? T("back") : T("savedN", { n: count(n) }) });
  host.actions.update("reshuffle", { hidden: showSaved || cfg.order !== "shuffle" });
  host.actions.update("feed", { hidden: showSaved || cfg.showTabs === false });
}

const hn = host.widget({
  // Every 10 minutes by default (manifest refresh), as before.
  source: { key: feedOf, load: stories, keep: "1d" },
  state: {
    // Each mark's value is when it was made (ms), and so is a saved story's `at`.
    read: { default: {}, atOf: (at) => (typeof at === "number" ? at : null) },
    saved: { default: {}, atOf: (v) => (typeof v?.at === "number" ? v.at : null) },
    // This widget's shuffle (`order: shuffle`), made once and kept until Reshuffle.
    seed: { default: newSeed },
  },
  // The ages ("6h") between refreshes.
  tick: "minute",
  render({ data, config, state, changed, now }) {
    cfg = options(config);
    // A feed picked in the tabs (or any new option) shows that feed.
    if (changed.includes("config")) showSaved = false;
    // The minute tick moves the ages on; a new size or theme (a text size zooms the page) changes
    // the room; a load starting or ending changes nothing drawn.
    if (changed.every((c) => ["now", "size", "theme", "status"].includes(c))) {
      if (changed.includes("now")) for (const node of document.querySelectorAll("[data-t]")) node.textContent = ago(Number(node.dataset.t), now.getTime());
      if (changed.includes("size") || changed.includes("theme")) fitTitles();
      return;
    }
    titleRow();
    // A story opened here or in another widget only greys out.
    if (changed.every((c) => c === "state.read")) {
      for (const node of document.querySelectorAll("[data-item]")) node.classList.toggle("read", isRead(node.dataset.item));
      return;
    }
    if (showSaved) return draw(savedStories(), now.getTime());
    // Nothing of this feed yet: the list stays as it is until its stories come.
    if (data) draw(arrange(data, cfg, state.seed.value), now.getTime());
  },
  glance({ data, config, state }) {
    const top = data && arrange(data, options(config), state.seed.value)[0];
    if (!top) return null;
    return { text: top.type === "job" ? "" : String(top.score), sub: top.title, tooltip: topTitle(top) };
  },
});

host.items.on("hn", (id) => host.openUrl(discussion(id)).catch(() => {}));
host.items.on("save", (id) => setSaved(id, true));
host.items.on("unsave", (id) => setSaved(id, false));
host.actions.on("saved", () => {
  showSaved = !showSaved;
  hn.invalidate("saved");
});
// A new order of the stories: another seed for this widget, kept until the next reshuffle.
host.actions.on("reshuffle", () => hn.state.seed.set(newSeed()).catch(() => {}));
// Opening a story or its comments, from the list or the glance, marks it read.
document.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  const id = a?.closest("[data-item]")?.dataset.item;
  if (id) markRead(id);
});
