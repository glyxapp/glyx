// Icons are a letter on a colour picked from the host name, or an emoji: no favicon service
// learns which sites are on your dashboard.

const STR = {
  links: { en: "links", vi: "liên kết" },
  have: { en: "Already in your links", vi: "Đã có trong danh sách liên kết" },
  added: { en: "Added {host}", vi: "Đã thêm {host}" },
  failed: { en: "Links not saved, try again", vi: "Chưa lưu được liên kết, hãy thử lại" },
  empty: { en: "Add links in Settings", vi: "Thêm liên kết trong Cài đặt" },
};
const T = host.strings(STR);
const el = host.el;

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

function hue(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function icon(link, title) {
  if (link.icon && /\p{Extended_Pictographic}/u.test(link.icon)) return el("span", "ic emoji", link.icon);
  return el("span", "ic", (link.icon || title).trim().charAt(0).toUpperCase());
}

// The largest look that fits the card (index.html data-look). One line tall: the links with
// their title and host, or their title, while every title fits whole, else icons. Mini: icons
// that shrink before a row goes. List, half wide or more: tiles that grow with the card, then
// tiles with the host beside the title, then plain rows, then a long group in columns. Else
// bigger icons and the host under each title while there is room, so a few links fill the
// card; grid, half wide and tall, first the groups one under another. When even the smallest
// look is too big for a fixed card, the links that end below it are left out (data-over), and
// a group with none left goes too; the first link always stays.
//
// Measured against the frame, not the body, which grows with the links of a card that is not
// fixed. And by the links themselves, since the groups of a fixed card are as tall as it.
function limit() {
  const body = document.body;
  const zoom = body.getBoundingClientRect().width / body.offsetWidth || 1;
  return innerHeight - parseFloat(getComputedStyle(body).paddingBottom) * zoom + 0.5;
}
const overflows = () => [...document.querySelectorAll(".group h3, .group li:not([data-over])")].some((e) => e.getBoundingClientRect().bottom > limit());
const truncated = () => [...document.querySelectorAll(".group li:not([data-over]) :is(a,.t,.host)")].some((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1);
function looks() {
  const { w, h } = host.size;
  if (h === "line") return ["hosts", "chips", "icons"];
  if (w === "mini") return ["lg", "md", "sm"];
  const wide = w === "half" || w === "full";
  if (host.variant === "grid") return [...(wide && (h === "tall" || h === "screen") ? ["wide"] : []), "xxl", "xl", "lg", "md", ...(wide ? ["sm"] : [])];
  return wide ? ["card-l", "card-m", "card-s", "rows", "flow"] : ["xxl", "xl", "lg", "md"];
}
function fitLook() {
  const root = document.documentElement;
  const { h, fixed } = host.size;
  const all = looks();
  for (const o of document.querySelectorAll("[data-over]")) delete o.dataset.over;
  for (const c of document.querySelectorAll("[data-fit]>[data-cut]")) delete c.dataset.cut;
  delete root.dataset.look;
  // Of the looks that show the most links (all, mostly), the first.
  const shown = () => [...document.querySelectorAll(".group li")].filter((li) => li.getBoundingClientRect().bottom <= limit()).length;
  let best = null;
  for (const look of all) {
    root.dataset.look = look;
    if (h === "line" ? !truncated() : !overflows()) break;
    const n = shown();
    if (!best || n > best.n) best = { look, n };
    if (look === all.at(-1)) root.dataset.look = h === "line" ? look : best.look;
  }
  // A few passes: links in columns move up when the ones below them go.
  for (let pass = 0; fixed && pass < 4 && overflows(); pass++) {
    const below = [...document.querySelectorAll(".group li:not([data-over])")].slice(1).filter((li) => li.getBoundingClientRect().bottom > limit());
    if (!below.length) break;
    for (const li of below) li.dataset.over = "";
    for (const g of document.querySelectorAll(".group")) if (!g.querySelector("li:not([data-over])")) g.dataset.over = "";
  }
  host.fit();
}
host.onSize(fitLook);
addEventListener("resize", fitLook);

host.setHeader({ refresh: false });

// Changes go to the list in glyx.yml (host.config.patch) as one link added or taken out (list ops,
// docs/widget-data.md §6.2), applied to the list as glyx.yml has it when it is saved: a link
// Settings or another drop added meanwhile stays. A change not saved says so.
const current = async () => (await host.config()).links || [];
async function save(op) {
  try {
    await host.config.patch({ links: op });
    return true;
  } catch (e) {
    if (e?.code === "CONFLICT") return null;
    host.log("warn", "links not saved", e?.code || String(e));
    host.toast(T("failed"));
    return false;
  }
}

// A link dropped on the widget is added to its list.
host.onDrop(async ({ value }) => {
  const links = await current();
  if (links.some((l) => l?.url === value)) return host.toast(T("have"));
  if (await save({ $append: { url: value, title: hostOf(value) } })) host.toast(T("added", { host: hostOf(value) }));
});
// An item is "<place> <url>": the link at that place while it is still the one ($expect), else
// the first with that URL, so a remove after the list changed never takes another link.
host.items.on("remove", async (item) => {
  const cut = item.indexOf(" ");
  const at = Number(item.slice(0, cut));
  const url = item.slice(cut + 1);
  for (let tries = 0; tries < 2; tries++) {
    const links = tries ? await current() : null;
    const k = !links ? at : links[at]?.url === url ? at : links.findIndex((l) => l?.url === url);
    if (k < 0) return;
    // CONFLICT: the list moved since it was drawn; once more on the list as it is now.
    const saved = await save({ $removeAt: k, $expect: { url } });
    if (saved !== null) return;
  }
  host.toast(T("failed"));
});

host.onRefresh(async () => {
  const links = await current();
  const groups = new Map();
  links.forEach((link, at) => {
    if (!link || !/^https?:/i.test(link.url || "")) return;
    const name = (link.group || "").trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ ...link, at });
  });
  const blocks = [...groups].map(([name, items]) => {
    const ul = el("ul", "", ...items.map((link) => {
      const title = link.title || hostOf(link.url);
      const a = el("a", "", icon(link, title), el("span", "tx", el("span", "t", title), el("small", "host", hostOf(link.url))));
      a.href = link.url;
      a.title = link.url;
      a.style.setProperty("--h", hue(hostOf(link.url) || title));
      const li = el("li", "", a);
      // An item for the host's menu: Remove, Open, Copy link.
      li.dataset.item = `${link.at} ${link.url}`;
      return li;
    }));
    const section = el("section", "group", name ? el("h3", "", name, el("small", "", items.length.toLocaleString(host.locale))) : null, ul);
    section.style.setProperty("--n", String(items.length));
    return section;
  });
  const list = document.getElementById("groups");
  // The longest group: as many rows (list) or tiles a row (grid) as the others get.
  list.style.setProperty("--most", String(Math.max(1, ...[...groups.values()].map((g) => g.length))));
  list.replaceChildren(
    ...(blocks.length ? blocks : [el("div", "empty", T("empty"))]),
  );
  fitLook();
  // Names the card for screen readers: how many links, in which groups. Its one-line and mini
  // views are the links themselves (index.html), not this summary.
  const count = [...groups.values()].reduce((n, g) => n + g.length, 0);
  host.glance(count ? { text: count.toLocaleString(host.locale), sub: [T("links"), ...[...groups.keys()].filter(Boolean)].join(" · ") } : null);
});
