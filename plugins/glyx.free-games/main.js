// Free games from GamerPower's public API (https://www.gamerpower.com/api-read): what is free to
// keep now on the stores chosen, with what it usually costs and when the offer ends. One request
// per load; the host keeps the last answer a week for when the API cannot be reached. GamerPower
// asks to be credited, which the footer does.
const API = "https://www.gamerpower.com/api";

const STR = {
  free: { en: "Free", vi: "Miễn phí" },
  isNew: { en: "New", vi: "Mới" },
  endsIn: { en: "ends in {n} days", vi: "còn {n} ngày" },
  endsTomorrow: { en: "ends tomorrow", vi: "hết ngày mai" },
  endsToday: { en: "ends today", vi: "hết hôm nay" },
  noEnd: { en: "while it lasts", vi: "đến khi hết" },
  none: { en: "Nothing free on these stores right now", vi: "Hiện chưa có game miễn phí ở các cửa hàng này" },
  count: { en: "{n} free now", vi: "{n} đang miễn phí" },
  credit: { en: "Giveaways by GamerPower", vi: "Dữ liệu từ GamerPower" },
  bad: { en: "GamerPower sent nothing readable", vi: "GamerPower không trả về dữ liệu đọc được" },
  worth: { en: "Usually {v}", vi: "Giá gốc {v}" },
  claimed: { en: "{n} claimed", vi: "{n} người đã nhận" },
};
const T = host.strings(STR);
const el = host.el;

const DAY = 86400000;

// The store a giveaway is on, from its platforms ("PC, Epic Games Store"): the first that is not
// "PC", in a short name for its chip.
const STORES = [
  ["Epic Games Store", "Epic"],
  ["Steam", "Steam"],
  ["GOG", "GOG"],
  ["itch.io", "itch.io"],
  ["Ubisoft", "Ubisoft"],
  ["Battle.net", "Battle.net"],
  ["Origin", "EA"],
  ["DRM-Free", "DRM-free"],
  ["Playstation 5", "PS5"],
  ["Playstation 4", "PS4"],
  ["Xbox Series X|S", "Xbox"],
  ["Xbox One", "Xbox"],
  ["Nintendo Switch", "Switch"],
  ["Android", "Android"],
  ["iOS", "iOS"],
];
function storeOf(platforms) {
  const list = String(platforms || "").split(",").map((s) => s.trim());
  for (const [name, short] of STORES) if (list.includes(name)) return short;
  return list.find((s) => s && s !== "PC") || list[0] || "";
}

/** "Bread and Fred (Epic Games) Giveaway" → "Bread and Fred". */
const titleOf = (t) =>
  String(t || "")
    .replace(/\s*\((?:[^()]*)\)\s*(?:Key\s+)?Giveaway\s*$/i, "")
    .replace(/\s+(?:Key\s+)?Giveaway\s*$/i, "")
    .trim();

/** GamerPower's "2026-12-03 23:59:00" (no zone: read as UTC) as ms, or null for "N/A". */
function timeOf(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(s || "").trim());
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) : null;
}

/** "$14.99" kept as written; "N/A" and "$0.00" are no price. */
const worthOf = (w) => (/^\D?\s*0+(?:[.,]0+)?$|^N\/?A$/i.test(String(w || "").trim()) ? "" : String(w || "").trim());

/** A giveaway as the widget keeps it. */
function itemOf(g) {
  return {
    id: g.id,
    title: titleOf(g.title),
    store: storeOf(g.platforms),
    worth: worthOf(g.worth),
    image: g.thumbnail || "",
    url: g.open_giveaway_url || g.gamerpower_url || "",
    ends: timeOf(g.end_date),
    published: timeOf(g.published_date),
    users: Number(g.users) || 0,
  };
}

/** The request for the options: one store through /giveaways, several through /filter. */
function urlOf(cfg) {
  const platforms = (cfg.platforms || []).filter(Boolean);
  const type = cfg.type || "game";
  const sort = cfg.sort || "date";
  const q = new URLSearchParams({ type, "sort-by": sort });
  if (platforms.length > 1) {
    q.set("platform", platforms.join("."));
    return `${API}/filter?${q}`;
  }
  if (platforms.length === 1) q.set("platform", platforms[0]);
  return `${API}/giveaways?${q}`;
}

/**
 * GamerPower's answer: a list of giveaways, or `{ status: 0, status_message }` when none match
 * (it says "No category found" then), which is an empty list, not an error.
 */
function parse(json) {
  if (Array.isArray(json)) return json.filter((g) => g && g.id != null && g.title && (g.status || "Active") === "Active").map(itemOf);
  if (json && typeof json === "object" && "status_message" in json) return [];
  throw new Error(T("bad"));
}

async function load({ config, fetch }) {
  const res = await fetch(urlOf(config), { cacheTtl: "10m" });
  // 201 is how GamerPower says "no giveaways" on some endpoints.
  if (res.status === 201 || res.status === 404) return { at: Date.now(), items: [] };
  if (res.status !== 200) throw new Error(`GamerPower: HTTP ${res.status}`);
  let json;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new Error(T("bad"));
  }
  return { at: Date.now(), items: parse(json) };
}

/** When the offer ends, as its row says it; days counted in the user's day. */
function endText(ends, now = Date.now()) {
  if (!ends) return T("noEnd");
  const n = Math.floor((ends - now) / DAY);
  if (n <= 0) return T("endsToday");
  if (n === 1) return T("endsTomorrow");
  return T("endsIn", { n });
}
const isNew = (it, now = Date.now()) => !!it.published && now - it.published < 2 * DAY;

function draw(data, cfg) {
  const now = Date.now();
  const items = data.items || [];
  const pics = cfg.pictures !== false;
  document.body.classList.toggle("nopics", !pics);
  document.getElementById("none").hidden = !!items.length;
  document.getElementById("none").textContent = T("none");
  document.getElementById("rows").replaceChildren(
    ...items.map((it) => {
      const a = el("a", "row");
      if (it.url) a.href = it.url;
      if (pics && it.image) {
        const img = el("img", "pic");
        img.src = it.image;
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("error", () => img.remove());
        a.append(img);
      }
      const top = el("span", "t", it.title);
      const meta = el("span", "m",
        it.store ? el("span", "store", it.store) : "",
        isNew(it, now) ? el("span", "new", T("isNew")) : "",
        el("span", "end", endText(it.ends, now)));
      const price = el("span", "price", it.worth ? el("s", "", it.worth) : "", el("b", "", T("free")));
      a.append(el("span", "txt", top, meta), price);
      a.title = [it.title, it.worth ? T("worth", { v: it.worth }) : "", endText(it.ends, now), it.users ? T("claimed", { n: it.users.toLocaleString(host.locale) }) : ""].filter(Boolean).join("\n");
      return el("li", "", a);
    }),
  );
  const foot = document.getElementById("foot");
  const link = el("a", "", T("credit"));
  link.href = "https://www.gamerpower.com";
  foot.replaceChildren(items.length ? `${T("count", { n: items.length })} · ` : "", link);
}

function glanceOf(data) {
  if (!data) return null;
  const items = data.items || [];
  const first = items[0];
  return {
    emoji: "🎮",
    text: String(items.length),
    sub: first ? `${T("count", { n: items.length })}\n${first.title}` : T("none"),
    tooltip: items.map((it) => `${it.title} (${it.store})`).join("\n") || T("none"),
  };
}

host.widget({
  source: {
    key: (c) => [urlOf(c)],
    load,
    keep: "7d",
  },
  // The days left on each offer move on.
  tick: "hour",
  render({ data, config }) {
    if (!data) return;
    draw(data, config);
  },
  glance: ({ data }) => glanceOf(data),
});
