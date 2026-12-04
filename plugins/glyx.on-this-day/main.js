// What happened on today's date in history, from Wikipedia. English comes from Wikipedia's "On
// this day" feed (en.wikipedia.org/api/rest_v1/feed/onthisday), whose entries carry their pages
// with a thumbnail each. Vietnamese Wikipedia is not in that feed (it answers 404, "The language
// you have requested is not yet supported", and `all` comes back empty), so its day is read from
// the wiki itself: the article "9 tháng 11" for events, births, deaths and holidays, the main
// page's "Ngày này năm xưa" box for the selected ones (its templates expanded, as it picks some
// entries by the year), and the pictures of the pages they link from one pageimages query.
//
// Not a data widget (`"kind": "data"`, like glyx.rates): that one maps one JSON response to text,
// while this needs two sources, wikitext parsing, a second request for pictures, a day that
// follows host.timeZone and an Another button.
const EN = "https://en.wikipedia.org";
const VI = "https://vi.wikipedia.org";
const TYPES = ["selected", "events", "births", "deaths", "holidays"];
/** Entries kept per day: English births run to 200, far more than a card can show. */
const MAX = 120;

const STR = {
  selected: { en: "Selected", vi: "Chọn lọc" },
  events: { en: "Events", vi: "Sự kiện" },
  births: { en: "Births", vi: "Ngày sinh" },
  deaths: { en: "Deaths", vi: "Ngày mất" },
  holidays: { en: "Holidays", vi: "Ngày lễ" },
  bc: { en: "{n} BC", vi: "{n} TCN" },
  ago: { en: "{n} years ago", vi: "{n} năm trước" },
  agoOne: { en: "a year ago", vi: "1 năm trước" },
  thisYear: { en: "this year", vi: "năm nay" },
  none: { en: "Wikipedia lists none for {day}", vi: "Wikipedia chưa có mục nào cho {day}" },
  bad: { en: "Wikipedia sent nothing for this day", vi: "Wikipedia không trả về gì cho ngày này" },
  credit: { en: "Wikipedia · CC BY-SA", vi: "Wikipedia · CC BY-SA" },
  open: { en: "Open on Wikipedia", vi: "Mở trên Wikipedia" },
};
const T = host.strings(STR);
const el = host.el;

const langOf = (cfg) => (cfg.language === "en" || cfg.language === "vi" ? cfg.language : /^vi\b/i.test(host.locale) ? "vi" : "en");
const typeOf = (cfg) => (TYPES.includes(cfg.type) ? cfg.type : "selected");
const pad = (n) => String(n).padStart(2, "0");

/** The parts of a moment's date where the user is: { year, month, day } as numbers. */
function partsOf(now, timeZone) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)) p[x.type] = x.value;
  return { year: +p.year, month: +p.month, day: +p.day };
}
/** Today's month and day in host.timeZone, "11-09": the day the widget shows, and part of its key. */
function dayKey(now = new Date(), timeZone = host.timeZone) {
  const p = partsOf(now, timeZone);
  return `${pad(p.month)}-${pad(p.day)}`;
}
const monthDay = (key) => key.split("-").map(Number);
/** "9 November", "9 tháng 11". 2000 was a leap year, so 29 February has a date. */
function dayName(key, locale = host.locale) {
  const [m, d] = monthDay(key);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" }).format(Date.UTC(2000, m - 1, d));
}
/** "11/9", "9/11": short enough for the tray. */
function dayShort(key, locale = host.locale) {
  const [m, d] = monthDay(key);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", timeZone: "UTC" }).format(Date.UTC(2000, m - 1, d));
}
/** The day's own article, where every list comes from: "November_9", "9_tháng_11". */
function dayUrl(lang, key) {
  const [m, d] = monthDay(key);
  if (lang === "vi") return `${VI}/wiki/${encodeURIComponent(`${d}_tháng_${m}`)}`;
  const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(Date.UTC(2000, m - 1, 1));
  return `${EN}/wiki/${month}_${d}`;
}
const pageUrl = (base, title) => `${base}/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/")}`;

/** A year as shown: "1989", "44 BC". Never grouped ("1,989"). */
const yearText = (y) => (y == null ? "" : y < 0 ? T("bc", { n: String(-y) }) : String(y));
/** How long ago a year was, from this year where the user is; there was no year 0. */
function agoText(y, thisYear) {
  if (y == null || !thisYear) return "";
  const n = y < 0 ? thisYear - y - 1 : thisYear - y;
  if (n < 0) return "";
  if (n === 0) return T("thisYear");
  if (n === 1) return T("agoOne");
  return T("ago", { n: new Intl.NumberFormat(host.locale).format(n) });
}

// --- Text -------------------------------------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", minus: "−", hellip: "…", thinsp: " ", lrm: "", rlm: "" };
/** Decodes HTML entities, named (the common ones) and numbered. */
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

/** Wikitext as plain text: links become their words, templates, references, comments and markup go. */
function plain(raw) {
  let s = String(raw ?? "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<ref\b[^>]*\/>/gi, "")
    .replace(/<ref\b[^>]*>[\s\S]*?(?:<\/ref>|$)/gi, "");
  // Templates nest ({{lang|{{IPA|…}}}}): strip the innermost until none is left.
  for (let i = 0; i < 6 && s.includes("{{"); i++) s = s.replace(/\{\{[^{}]*\}\}/g, "");
  s = s
    .replace(/\[\[(?:file|image|tập tin|hình|media):[^[\]]*(?:\[\[[^\]]*\]\][^[\]]*)*\]\]/gi, "")
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/g, "$1")
    .replace(/\[(?:https?:)?\/\/[^\]]*\]/g, "")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\{\{|\}\}|\[\[|\]\]/g, "");
  return squash(decode(s));
}

// Links that name a date, a year or another namespace, never the subject of an entry.
const NOT_SUBJECT = /^(?:\d{1,4}(?:\s*TCN)?|\d{1,2} tháng \d{1,2}|tháng \d{1,2}|năm \d{1,4}(?:\s*TCN)?|thập niên \d+|thế kỷ .+)$/i;
const NAMESPACE = /^:?(?:file|image|tập tin|hình|media|thể loại|category|wikipedia|wp|bản mẫu|template|commons|wikt|wiktionary|en|vi|s|d):/i;

/**
 * The pages an entry's wikitext links to, the likely subject first: the main page marks it bold
 * ('''[[…]]'''), the day's article does not, and its first link is then the subject.
 */
function subjects(raw) {
  const bold = [];
  const rest = [];
  for (const m of String(raw ?? "").matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    const title = squash(decode(m[1].split("#")[0])).replace(/_/g, " ");
    if (!title || NOT_SUBJECT.test(title) || NAMESPACE.test(title)) continue;
    const list = raw.slice(Math.max(0, m.index - 3), m.index) === "'''" ? bold : rest;
    if (!bold.includes(title) && !rest.includes(title)) list.push(title);
  }
  return [...bold, ...rest];
}

/** A year as Vietnamese Wikipedia writes it: "1989", "44 TCN"; null for anything else. */
function viYear(s) {
  const m = squash(decode(s)).match(/^(\d{1,4})(\s*TCN)?$/i);
  return m ? (m[2] ? -Number(m[1]) : Number(m[1])) : null;
}
// A year at the start of an entry: linked ([[1989]], [[Năm 1946|1946]]) or written out (1946).
const YEAR_AT = /^\s*(?:\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|(\d{1,4}(?:\s*TCN)?)(?=[\s:–—_-]|&|$))/;
// What separates the year from the text: a dash in any of its spellings, a colon, an underscore.
const SEP = /^\s*(?:&ndash;|&mdash;|&#8211;|[–—−:_-])\s*/i;

/**
 * Entries of a wikitext list, as Vietnamese Wikipedia writes them: "* [[1989]] – text". A year
 * alone on its line ("*[[1997]]") is shared by the "**" lines under it. Entries without a year
 * (holidays) keep none. Each has its text and the pages it links, the subject first.
 */
function parseList(wikitext) {
  const out = [];
  let parentYear = null;
  for (const line of String(wikitext ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const m = line.match(/^(\*+)\s*(.*)$/);
    if (!m) continue;
    const depth = m[1].length;
    let rest = m[2];
    let year = null;
    const y = rest.match(YEAR_AT);
    if (y) {
      const v = y[3] != null ? viYear(y[3]) : viYear(y[2] ?? "") ?? viYear(y[1]);
      if (v != null) {
        year = v;
        rest = rest.slice(y[0].length);
      }
    }
    if (year != null || depth > 1) rest = rest.replace(SEP, "");
    if (depth === 1) parentYear = year;
    else if (year == null) year = parentYear;
    // A dash left at the start once the markup went ("* [[ ]] – …") is no part of the entry.
    const text = plain(rest).replace(/^[–—−:_-]\s*/, "");
    if (!text) continue;
    out.push({ year, text, subjects: subjects(rest) });
  }
  return out;
}

// The day's article: its sections by their heading, as each day's article names them.
const HEADINGS = [[/sự kiện/i, "events"], [/sinh/i, "births"], [/mất/i, "deaths"], [/lễ|kỷ niệm/i, "holidays"]];
/** The lists of a day's article, by kind; headings it has no kind for (Lịch sử, Tham khảo) are left out. */
function parseDay(wikitext) {
  const out = {};
  let kind = null;
  let buf = [];
  const flush = () => {
    if (kind) out[kind] = (out[kind] || []).concat(parseList(buf.join("\n")));
    buf = [];
  };
  for (const line of String(wikitext ?? "").split("\n")) {
    const h = line.match(/^==([^=].*?)==\s*$/);
    if (h) {
      flush();
      const name = plain(h[1]);
      kind = HEADINGS.find(([re]) => re.test(name))?.[1] || null;
    } else buf.push(line);
  }
  flush();
  return out;
}

/** Newest first, entries without a year (holidays) last, the source's order otherwise kept. */
const byYear = (list) => list.map((it, i) => [it, i]).sort(([a, i], [b, j]) => (b.year ?? -1e9) - (a.year ?? -1e9) || i - j).map(([it]) => it);

// --- Loading ------------------------------------------------------------------------------------

/**
 * Entries of the English feed: its text, year, and of its pages the subject and a picture. The
 * feed does not mark the subject; the page named after the event ("1989 … ") is it when there is
 * one, else the first page, which is the person for births and deaths.
 */
function fromFeed(json, type, day) {
  const list = json?.[type];
  if (!Array.isArray(list)) throw new Error(T("bad"));
  const out = [];
  for (const it of list) {
    const text = squash(it?.text);
    if (!text) continue;
    const year = Number.isFinite(it.year) ? it.year : null;
    const pages = (Array.isArray(it.pages) ? it.pages : []).filter((p) => p && (p.titles?.normalized || p.title));
    const named = year != null && year > 0 ? pages.find((p) => new RegExp(`(^|\\D)${year}(\\D|$)`).test(p.titles?.normalized || "")) : null;
    const main = named || pages[0] || null;
    const thumb = (p) => p?.thumbnail?.source || "";
    const title = main ? squash(main.titles?.normalized || String(main.title).replace(/_/g, " ")) : "";
    out.push({
      year,
      text,
      title,
      url: main?.content_urls?.desktop?.page || (title ? pageUrl(EN, title) : dayUrl("en", day)),
      pic: thumb(main) || thumb(pages.find(thumb)),
    });
  }
  return out;
}

/** api.php on Vietnamese Wikipedia, answering JSON. */
const viApi = (params) => `${VI}/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;

/** Looks up a title as asked in a query's answer, through its normalizing and redirects. */
function resolver(json) {
  const q = json?.query;
  if (!q) return null;
  const pages = new Map((q.pages || []).map((p) => [p.title, p]));
  const norm = new Map((q.normalized || []).map((n) => [n.from, n.to]));
  const redir = new Map((q.redirects || []).map((n) => [n.from, n.to]));
  return (title) => {
    let t = norm.get(title) ?? title;
    t = redir.get(t) ?? t;
    const p = pages.get(t);
    return p && !p.missing && !p.invalid ? p : null;
  };
}

/**
 * The subject page and picture of each Vietnamese entry, in one query of at most 50 titles: the
 * first two pages of every entry (the first is often a red link: "Trận Posada"). The entry links
 * to the first that exists; without the answer, to its first page unchecked.
 */
async function withPictures(get, items, day) {
  const titles = [];
  for (const round of [0, 1]) for (const it of items) {
    const t = it.subjects[round];
    if (t && !titles.includes(t) && titles.length < 50) titles.push(t);
  }
  const find = titles.length
    ? resolver(await get(viApi({ action: "query", prop: "pageimages", piprop: "thumbnail", pithumbsize: "330", pilimit: "50", redirects: "1", titles: titles.join("|") })).catch(() => null))
    : null;
  return items.map((it) => {
    const found = find ? it.subjects.map(find).filter(Boolean) : [];
    const main = found[0] || null;
    const title = main ? main.title : find ? "" : it.subjects[0] || "";
    return {
      year: it.year,
      text: it.text,
      title,
      url: title ? pageUrl(VI, title) : dayUrl("vi", day),
      pic: main?.thumbnail?.source || found.find((p) => p.thumbnail)?.thumbnail?.source || "",
    };
  });
}

/**
 * A Vietnamese day: the main page's selection for "selected" (falling back to the day's events
 * when the wiki has none for the date), the day's article for the rest.
 */
async function loadVi(get, type, day) {
  const [m, d] = monthDay(day);
  let items = [];
  if (type === "selected") {
    const page = `Wikipedia:Ngày này năm xưa/${pad(m)}/${pad(d)}`;
    const j = await get(viApi({ action: "expandtemplates", prop: "wikitext", title: page, text: `{{:${page}}}` })).catch(() => null);
    items = parseList(j?.expandtemplates?.wikitext);
  }
  if (!items.length) {
    const j = await get(viApi({ action: "parse", prop: "wikitext", redirects: "1", page: `${d} tháng ${m}` }));
    if (typeof j?.parse?.wikitext !== "string") throw new Error(T("bad"));
    items = parseDay(j.parse.wikitext)[type === "selected" ? "events" : type] || [];
  }
  return withPictures(get, byYear(items).slice(0, MAX), day);
}

/** One day's entries of one kind, in one language. */
async function load({ config, view, fetchJson }) {
  const lang = langOf(config);
  const type = typeOf(config);
  const day = typeof view === "string" && /^\d\d-\d\d$/.test(view) ? view : dayKey();
  // The lists change a few times a day at most; the host's cache spares Wikipedia a request per widget.
  const get = (url) => fetchJson(url, { cacheTtl: "6h" });
  const [mm, dd] = day.split("-");
  const items = lang === "vi"
    ? await loadVi(get, type, day)
    : byYear(fromFeed(await get(`${EN}/api/rest_v1/feed/onthisday/${type}/${mm}/${dd}`), type, day)).slice(0, MAX);
  return { lang, type, day, items };
}

// --- Picking ------------------------------------------------------------------------------------

/** A small seeded random number generator (mulberry32) from a string. */
function seeded(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * The order the entries take the big place in: shuffled by the day and kind, so a day shows the
 * same entry first on every computer and after a restart, and Another walks through them all.
 * With pictures on, entries with one come first.
 */
function orderOf(data, pictures) {
  const rnd = seeded(`${data.lang}/${data.type}/${data.day}`);
  const idx = data.items.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return pictures ? [...idx.filter((i) => data.items[i].pic), ...idx.filter((i) => !data.items[i].pic)] : idx;
}

// The view: how many times Another was pressed on this day and kind; a new day starts again.
let picks = 0;
let picksFor = "";
function featuredOf(data, cfg) {
  if (!data?.items?.length) return null;
  const k = `${data.lang}/${data.type}/${data.day}`;
  if (k !== picksFor) {
    picksFor = k;
    picks = 0;
  }
  const order = orderOf(data, cfg.pictures !== false);
  return data.items[order[picks % order.length]];
}

// --- Drawing ------------------------------------------------------------------------------------

function picture(src) {
  const img = el("img");
  img.alt = "";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.src = src;
  // A picture the CSP or the network refuses leaves no broken icon behind.
  img.onerror = () => {
    img.closest(".f-pic")?.setAttribute("hidden", "");
    img.remove();
  };
  return img;
}

function draw(data, cfg, now) {
  const items = data.items;
  const pics = cfg.pictures !== false;
  const thisYear = partsOf(now, host.timeZone).year;
  const f = featuredOf(data, cfg);
  host.actions.update("another", { disabled: items.length < 2 });
  document.documentElement.toggleAttribute("data-noyear", !!f && f.year == null);

  const none = document.getElementById("none");
  none.hidden = !!f;
  none.textContent = T("none", { day: dayName(data.day) });
  const feat = document.getElementById("feat");
  feat.hidden = !f;
  if (f) {
    feat.href = f.url;
    feat.title = [f.title, T("open")].filter(Boolean).join(" · ");
    feat.dataset.item = "featured";
    feat.dataset.url = f.url;
    // Without a year the day takes the year's place, so the line above it only says the kind.
    document.getElementById("fWhen").textContent = f.year != null ? `${dayName(data.day)} · ${T(data.type)}` : T(data.type);
    document.getElementById("fYear").textContent = f.year != null ? yearText(f.year) : dayName(data.day);
    document.getElementById("fAgo").textContent = agoText(f.year, thisYear);
    document.getElementById("fText").textContent = f.text;
    const pic = document.getElementById("fPic");
    pic.hidden = !(pics && f.pic);
    pic.replaceChildren(...(pics && f.pic ? [picture(f.pic)] : []));
  }

  const rest = items.filter((it) => it !== f);
  document.getElementById("rows").replaceChildren(
    ...rest.map((it, i) => {
      const a = el("a", "row", it.year != null ? el("span", "y", yearText(it.year)) : el("span", "y dot", "•"), el("span", "t", it.text));
      a.href = it.url;
      a.title = [it.title, T("open")].filter(Boolean).join(" · ");
      const li = el("li", "", a);
      li.dataset.item = String(i);
      li.dataset.url = it.url;
      return li;
    }),
  );

  const foot = document.getElementById("foot");
  const link = el("a", "", T("credit"));
  link.href = dayUrl(data.lang, data.day);
  link.title = T("open");
  foot.replaceChildren(el("span", "f-day", `${dayName(data.day)} · ${T(data.type)} · `), link);
}

/** The tray's and pills' line: the year big, the entry under it. */
function glanceOf(data, cfg) {
  const f = featuredOf(data, cfg);
  if (!f) return null;
  const head = f.year != null ? yearText(f.year) : dayShort(data.day);
  const sub = f.text.length > 78 ? `${f.text.slice(0, 77).trimEnd()}…` : f.text;
  const tip = `${dayName(data.day)}${f.year != null ? `, ${yearText(f.year)}` : ""}: ${f.text}`;
  return { emoji: "📜", text: head, sub, tooltip: tip.length > 120 ? `${tip.slice(0, 119)}…` : tip };
}

// The day the source is keyed by; checked each minute, so the widget turns the page at midnight
// where the user is (host.timeZone), not where Wikipedia is.
let shownDay = dayKey();

const w = host.widget({
  source: {
    key: (c, { view }) => [langOf(c), typeOf(c), view || shownDay],
    load,
    keep: "7d",
  },
  view: () => shownDay,
  tick: "minute",
  onTick({ now }) {
    const day = dayKey(now);
    if (day !== shownDay) {
      shownDay = day;
      w.invalidate("view");
    }
  },
  render({ data, config, now, changed }) {
    if (changed.length && changed.every((c) => c === "now")) return;
    if (!data) return;
    draw(data, config, now);
  },
  glance: ({ data, config }) => glanceOf(data, config),
});

host.actions.on("another", () => {
  picks++;
  w.invalidate("pick");
});
