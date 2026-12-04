// The set's panel (host.openPanel): find a video, the newest videos of the YouTube channels on
// the set, add one by its link, and the channels as a list. The panel has no player (host.video
// plays on the card only): Play closes it and the card tunes in (onPanelResult in main.js); Add
// puts a channel on the set (host.config.patch, one item at a time) and the panel stays.

const P = {
  search: { en: "Search", vi: "Tìm kiếm" },
  latest: { en: "New videos", vi: "Video mới" },
  add: { en: "Add link", vi: "Thêm liên kết" },
  channels: { en: "Channels", vi: "Kênh" },
  findPh: { en: "Search YouTube", vi: "Tìm trên YouTube" },
  play: { en: "Play", vi: "Phát" },
  addCh: { en: "Add", vi: "Thêm" },
  onSet: { en: "On the set", vi: "Đã có" },
  newest: { en: "New videos", vi: "Video mới" },
  noHit: { en: "Nothing found", vi: "Không tìm thấy gì" },
  searchFail: { en: "YouTube did not answer. Try again, or add a YouTube Data API key in Settings", vi: "YouTube không trả lời. Thử lại, hoặc thêm API key YouTube Data trong Cài đặt" },
  live: { en: "LIVE", vi: "TRỰC TIẾP" },
  playlist: { en: "Playlist", vi: "Danh sách phát" },
  channel: { en: "Channel", vi: "Kênh" },
  noChannels: { en: "Add a YouTube channel to the set (search for it, or paste its link) to see its new videos here", vi: "Thêm một kênh YouTube vào TV (tìm hoặc dán liên kết) để xem video mới của kênh ở đây" },
  isNew: { en: "NEW", vi: "MỚI" },
  feedFail: { en: "Could not read {name}", vi: "Không đọc được {name}" },
  allCh: { en: "All channels", vi: "Tất cả kênh" },
  linkPh: { en: "Paste a YouTube link: video, live, playlist or channel", vi: "Dán liên kết YouTube: video, trực tiếp, danh sách phát hoặc kênh" },
  namePh: { en: "Name (optional)", vi: "Tên (không bắt buộc)" },
  notYt: { en: "That is not a YouTube link", vi: "Đó không phải liên kết YouTube" },
  checking: { en: "Checking…", vi: "Đang kiểm tra…" },
  addToSet: { en: "Add to the set", vi: "Thêm vào TV" },
  playNow: { en: "Play now", vi: "Phát ngay" },
  added: { en: "Added as channel {n}", vi: "Đã thêm thành kênh {n}" },
  failed: { en: "Channel not saved, try again", vi: "Chưa lưu được kênh, hãy thử lại" },
  remove: { en: "Remove", vi: "Gỡ" },
  noneYet: { en: "No channels yet", vi: "Chưa có kênh nào" },
  ago: { en: "{t} ago", vi: "{t} trước" },
  style: { en: "TV style", vi: "Kiểu TV" },
  inUse: { en: "In use", vi: "Đang dùng" },
  useIt: { en: "Use this style", vi: "Dùng kiểu này" },
  scan: { en: "Scanlines and curved glass over the picture", vi: "Vạch quét và kính cong trên hình" },
  scanAbout: { en: "Old sets only: the Modern and Starship screens have their own", vi: "Chỉ các TV cổ: màn Hiện đại và Tàu vũ trụ có kiểu riêng" },
  sound: { en: "A sound when changing channel", vi: "Âm thanh khi chuyển kênh" },
  soundAbout: { en: "Static on an old set, a chirp on the Starship, none on the Modern", vi: "Tiếng nhiễu ở TV cổ, tiếng bíp ở Tàu vũ trụ, im lặng ở Hiện đại" },
  effects: { en: "Effects", vi: "Hiệu ứng" },
  wood: { en: "Wood", vi: "Gỗ" },
  space: { en: "Starship", vi: "Tàu vũ trụ" },
  silver: { en: "Silver", vi: "Bạc" },
  mono: { en: "Black and white", vi: "Đen trắng" },
  modern: { en: "Modern", vi: "Hiện đại" },
  modernAbout: { en: "A flat 16:9 screen in a thin frame, no scanlines", vi: "Màn phẳng 16:9 viền mỏng, không vạch quét" },
  woodAbout: { en: "A 70s console set in a walnut cabinet", vi: "TV tủ gỗ óc chó thập niên 70" },
  spaceAbout: { en: "A starship's viewscreen: a holo picture in a dark hull", vi: "Màn hình trên tàu vũ trụ: hình hologram trong vỏ kim loại tối" },
  silverAbout: { en: "An 80s set in silver plastic with a black bezel", vi: "TV thập niên 80 vỏ nhựa bạc, viền đen" },
  monoAbout: { en: "A black and white set, the picture in grey", vi: "TV đen trắng, hình màu xám" },
};
const PT = host.strings(P);
const node = host.el;

const ROUTES = ["search", "latest", "add", "channels", "style"];
const LOOKS = ["modern", "space", "wood", "silver", "mono"];
let pcfg = {};
let view = "";
let stHandle = null;

function btn(text, cls, onclick, title) {
  const b = node("button", `btn ${cls || ""}`, text);
  b.type = "button";
  b.onclick = onclick;
  if (title) b.title = title;
  return b;
}
const box = () => document.getElementById("pv");
const listed = () => (pcfg.channels || []).map((c) => yt.parseLink(c?.url));
const sameTarget = (a, b) => a && b && a.kind === b.kind && ((a.id && a.id === b.id) || (a.handle && a.handle === b.handle));
const onSet = (t) => listed().findIndex((x) => sameTarget(x, t));

function ago(ms) {
  // A video whose feed gave no date (kept as 0) has no age, rather than 56 years.
  if (!(ms > 0)) return "";
  const s = Math.max(1, (Date.now() - ms) / 1000);
  const [n, unit] = s < 3600 ? [s / 60, "minute"] : s < 86400 ? [s / 3600, "hour"] : [s / 86400, "day"];
  return PT("ago", { t: new Intl.NumberFormat(host.locale, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 0 }).format(Math.max(1, Math.round(n))) });
}

/** Puts `t` on the set as its last channel; resolves the channel number, or null when not saved. */
async function addChannel(t, title) {
  try {
    await host.config.patch({ channels: { $append: { url: yt.linkOf(t), title: title || "" } } });
    pcfg = await host.config();
    const n = (pcfg.channels || []).length;
    host.toast(PT("added", { n: String(n).padStart(2, "0") }));
    return n;
  } catch (e) {
    if (e?.code !== "NOT_SAVED") host.toast(PT("failed"));
    return null;
  }
}

/** Plays `t` on the card: the panel closes. */
const playOnSet = (t, title) => host.closePanel({ play: { kind: t.kind, id: t.id, handle: t.handle, title: title || "" } });

/** A row of a list of videos: thumbnail, title, line under it, Play and Add. */
function row(hit, extra) {
  const thumb = hit.thumb ? Object.assign(node("img", hit.kind === "channel" ? "th round" : "th"), { src: hit.thumb, alt: "", loading: "lazy" }) : node("span", "th");
  const tags = [hit.live ? node("span", "tag live", PT("live")) : null, hit.kind === "playlist" ? node("span", "tag", PT("playlist")) : null,
    hit.kind === "channel" ? node("span", "tag", PT("channel")) : null, extra?.isNew ? node("span", "tag new", PT("isNew")) : null];
  const at = onSet(hit);
  const add = at >= 0 ? node("span", "on", PT("onSet")) : btn(PT("addCh"), "", async (e) => {
    e.currentTarget.disabled = true;
    if ((await addChannel(hit, hit.title)) == null) e.currentTarget.disabled = false;
    else e.currentTarget.replaceWith(node("span", "on", PT("onSet")));
  });
  const acts = node("div", "acts",
    hit.kind === "channel" ? btn(PT("newest"), "", () => host.openPanel("latest", { id: hit.id, title: hit.title })) : btn(`▶ ${PT("play")}`, "primary", () => playOnSet(hit, hit.title)),
    add);
  return node("li", "hit", thumb, node("div", "who", node("b", "", hit.title), node("small", "", ...tags, hit.sub || "")), acts);
}

// ---- Search ---------------------------------------------------------------------------------

let searchTimer = 0;
let lastQuery = "";
function searchView() {
  const input = node("input", "find");
  input.type = "search";
  input.placeholder = PT("findPh");
  input.value = lastQuery;
  const hits = node("ul", "hits");
  const find = async () => {
    const q = input.value.trim();
    lastQuery = q;
    if (!q) return hits.replaceChildren();
    hits.dataset.busy = "";
    try {
      const found = await yt.search(q, pcfg.apiKey || "");
      if (q !== lastQuery) return;
      hits.replaceChildren(...(found.length ? found.map((h) => row(h)) : [node("li", "empty", PT("noHit"))]));
    } catch (e) {
      host.log("warn", "search failed", e?.code || String(e));
      hits.replaceChildren(node("li", "empty", PT("searchFail")));
    } finally {
      delete hits.dataset.busy;
    }
  };
  input.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(find, 400);
  };
  input.onkeydown = (e) => e.key === "Enter" && (clearTimeout(searchTimer), find());
  box().replaceChildren(input, hits);
  input.focus();
  if (lastQuery) find();
}

// ---- New videos -------------------------------------------------------------------------------

async function latestView(params) {
  const all = (pcfg.channels || []).map((c) => ({ title: c?.title || "", t: yt.parseLink(c?.url) })).filter((c) => c.t?.kind === "channel");
  const one = params?.id ? [{ title: params.title || "", t: { kind: "channel", id: params.id } }] : all;
  const hits = node("ul", "hits");
  const head = node("div", "bar", params?.id ? node("b", "", params.title || "") : null, params?.id && all.length ? btn(PT("allCh"), "link", () => host.openPanel("latest")) : null,
    params?.id && onSet({ kind: "channel", id: params.id }) < 0 ? btn(`+ ${PT("addCh")}`, "", () => addChannel({ kind: "channel", id: params.id }, params.title)) : null);
  box().replaceChildren(head, hits);
  if (!one.length) return hits.append(node("li", "empty", PT("noChannels")));
  hits.dataset.busy = "";
  const seen = stHandle?.value?.seen || 0;
  const lists = await Promise.all(one.map((c) => yt.latest(c.t).catch(() => {
    hits.append(node("li", "empty", PT("feedFail", { name: c.title || c.t.handle || c.t.id })));
    return [];
  })));
  delete hits.dataset.busy;
  const videos = lists.flat().sort((a, b) => b.published - a.published).slice(0, 40);
  hits.prepend(...videos.map((v) => row({ ...v, thumb: yt.thumbOf(v.id), sub: [v.author, ago(v.published)].filter(Boolean).join(" · ") }, { isNew: !params?.id && seen > 0 && v.published > seen })));
  // Seen now: the card's badge goes.
  if (!params?.id && videos.length) stHandle?.patch({ seen: Math.max(seen, videos[0].published) }).catch(() => {});
}

// ---- Add by link --------------------------------------------------------------------------------

function addView() {
  const link = node("input", "find");
  link.placeholder = PT("linkPh");
  const name = node("input", "find small");
  name.placeholder = PT("namePh");
  const preview = node("div", "preview");
  const addBtn = btn(PT("addToSet"), "primary", () => go("add"));
  const playBtn = btn(`▶ ${PT("playNow")}`, "", () => go("play"));
  let target = null;
  let timer = 0;
  const check = async () => {
    target = yt.parseLink(link.value);
    addBtn.disabled = playBtn.disabled = !target;
    if (!link.value.trim()) return preview.replaceChildren();
    if (!target) return preview.replaceChildren(node("p", "warn", PT("notYt")));
    preview.replaceChildren(node("p", "dim", PT("checking")));
    const t = target;
    const info = t.kind === "channel" ? null : await yt.describe(t);
    if (t !== target) return;
    const tag = { video: null, playlist: PT("playlist"), channel: PT("channel") }[t.kind];
    if (info?.title && !name.value) name.placeholder = info.title;
    preview.replaceChildren(node("div", "hit",
      t.kind === "video" ? Object.assign(node("img", "th"), { src: yt.thumbOf(t.id), alt: "" }) : node("span", "th"),
      node("div", "who", node("b", "", info?.title || t.handle || t.id), node("small", "", tag ? node("span", "tag", tag) : null, info?.author || ""))));
  };
  const go = async (what) => {
    if (!target) return;
    const title = name.value.trim() || (name.placeholder !== PT("namePh") ? name.placeholder : "");
    if (what === "play") return playOnSet(target, title);
    const at = onSet(target);
    if (at >= 0) return host.closePanel({ tune: at });
    if ((await addChannel(target, title)) != null) {
      link.value = name.value = "";
      name.placeholder = PT("namePh");
      check();
    }
  };
  link.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(check, 250);
  };
  link.onkeydown = name.onkeydown = (e) => e.key === "Enter" && go("add");
  addBtn.disabled = playBtn.disabled = true;
  box().replaceChildren(link, name, preview, node("div", "acts end", playBtn, addBtn));
  link.focus();
}

// ---- Channels ---------------------------------------------------------------------------------

function channelsView() {
  const list = (pcfg.channels || []).map((c, i) => ({ c, i, t: yt.parseLink(c?.url) }));
  const ul = node("ul", "hits");
  if (!list.length) ul.append(node("li", "empty", PT("noneYet")));
  for (const { c, i, t } of list) {
    const tag = t ? { video: null, playlist: PT("playlist"), channel: PT("channel") }[t.kind] : PT("notYt");
    ul.append(node("li", "hit",
      node("span", "num", String(i + 1).padStart(2, "0")),
      t?.kind === "video" ? Object.assign(node("img", "th"), { src: yt.thumbOf(t.id), alt: "", loading: "lazy" }) : node("span", "th"),
      node("div", "who", node("b", "", c.title || t?.handle || t?.id || c.url), node("small", "", tag ? node("span", "tag", tag) : null, c.url)),
      node("div", "acts",
        t ? btn(`▶ ${PT("play")}`, "primary", () => host.closePanel({ tune: i })) : null,
        btn("✕", "link", async () => {
          try {
            await host.config.patch({ channels: { $removeAt: i, $expect: { url: c.url } } });
          } catch (e) {
            if (e?.code !== "NOT_SAVED") host.toast(PT("failed"));
          }
          pcfg = await host.config();
          channelsView();
        }, PT("remove")))));
  }
  box().replaceChildren(ul);
}

// ---- TV style -----------------------------------------------------------------------------------

/**
 * The set in look `look`, small: a copy of the card's set (index.html #tv) with what it plays now
 * on its screen, or the test card. Its own container, so it lays out as a 12×8 card does.
 */
function preview(look, thumb) {
  const set = document.getElementById("tv").cloneNode(true);
  for (const e of [set, ...set.querySelectorAll("[id]")]) e.removeAttribute("id");
  set.dataset.look = look;
  set.dataset.power = "on";
  set.dataset.show = thumb ? "picture" : "card";
  set.classList.toggle("flat", pcfg.scanlines === false || look === "modern");
  set.removeAttribute("data-drop");
  const screen = set.querySelector(".screen");
  screen.removeAttribute("title");
  screen.querySelector("canvas").remove();
  if (thumb) screen.prepend(Object.assign(node("img", look === "mono" ? "shot mono" : "shot"), { src: thumb, alt: "" }));
  set.querySelector(".card span").textContent = "";
  const n = (pcfg.channels || []).length ? String((stHandle?.value?.ch ?? 0) + 1).padStart(2, "0") : "--";
  set.querySelector(".lcd b").textContent = n;
  set.querySelector(".lcd span").textContent = PT(look);
  for (const b of set.querySelectorAll("button")) b.tabIndex = -1;
  set.inert = true;
  return node("div", "look-box", set);
}

function styleView() {
  const now = host.variant || "modern";
  // What the set plays now, on every preview's screen.
  const ch = (pcfg.channels || [])[stHandle?.value?.ch ?? 0];
  const t = yt.parseLink(ch?.url);
  const thumb = t?.kind === "video" ? yt.thumbOf(t.id) : "";
  const grid = node("div", "looks", ...LOOKS.map((look) => {
    const on = look === now;
    const item = node("button", `look${on ? " on" : ""}`, preview(look, thumb),
      node("div", "look-name", node("b", "", PT(look)), on ? node("span", "tag new", PT("inUse")) : null),
      node("small", "", PT(`${look}About`)));
    item.type = "button";
    item.title = on ? PT("inUse") : PT("useIt");
    item.onclick = () => (on ? host.closePanel(null) : host.closePanel({ style: look }));
    return item;
  }));
  // Effects, apart from the sets: options of their own, on whichever set is in use.
  const toggle = (key, label, about, after) => {
    const input = node("input");
    input.type = "checkbox";
    input.checked = pcfg[key] !== false;
    input.onchange = async () => {
      try {
        await host.config.patch({ [key]: input.checked });
        pcfg = await host.config();
      } catch {
        input.checked = !input.checked;
      }
      after?.(input.checked);
    };
    return node("label", "check", input, node("span", "", node("b", "", PT(label)), node("small", "", PT(about))));
  };
  const scan = toggle("scanlines", "scan", "scanAbout", (on) => {
    for (const s of document.querySelectorAll(".looks .tv")) s.classList.toggle("flat", !on || s.dataset.look === "modern");
  });
  box().replaceChildren(
    node("h3", "sect", PT("style")), grid,
    node("h3", "sect", PT("effects")), node("div", "checks", scan, toggle("staticSound", "sound", "soundAbout")),
  );
}

// ---- The panel ----------------------------------------------------------------------------------

/** Draws the panel at its route; `reason` "route" or the first draw changes the view, else it stays. */
async function renderPanel(reason, cfg, handle) {
  pcfg = cfg;
  stHandle = handle;
  const name = ROUTES.includes(host.route?.name) ? host.route.name : "search";
  const tabs = document.getElementById("ptabs");
  if (!tabs.children.length) {
    tabs.append(...ROUTES.map((r) => {
      const b = btn(PT(r), "tab", () => host.openPanel(r));
      b.dataset.route = r;
      return b;
    }));
  }
  for (const b of tabs.children) b.classList.toggle("on", b.dataset.route === name);
  const key = `${name} ${JSON.stringify(host.route?.params ?? null)}`;
  // A tick or a refresh of the options: the search field and its results stay as they are.
  if (key === view && reason !== "config") return;
  if (key === view && name === "search") return;
  view = key;
  if (name === "search") searchView();
  else if (name === "latest") await latestView(host.route?.params);
  else if (name === "add") addView();
  else if (name === "style") styleView();
  else channelsView();
}

window.renderPanel = renderPanel;
