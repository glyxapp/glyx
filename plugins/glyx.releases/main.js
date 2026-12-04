// State: `seen` (the release last opened per repo, shared by every Releases widget, at `seen2`);
// source: each repo's releases, which the host keeps and loads once for every widget of it.
const API = "https://api.github.com/repos";

const STR = {
  minutes: { en: "{n}m ago", vi: "{n} phút trước" },
  hours: { en: "{n}h ago", vi: "{n} giờ trước" },
  days: { en: "{n}d ago", vi: "{n} ngày trước" },
  major: { en: "major", vi: "bản lớn" },
  minor: { en: "minor", vi: "bản nhỏ" },
  patch: { en: "patch", vi: "bản vá" },
  pre: { en: "pre-release", vi: "bản thử" },
  in24h: { en: "+{n} in 24h", vi: "+{n} trong 24 giờ" },
  moreNew: { en: "+{n} new", vi: "+{n} mới" },
  fresh: { en: "new", vi: "mới" },
  newList: { en: "{n} new: {list}", vi: "{n} bản mới: {list}" },
  earlier: { en: "Earlier", vi: "Trước đó" },
  notes: { en: "Release notes", vi: "Ghi chú phát hành" },
  none: { en: "No releases", vi: "Chưa có bản phát hành" },
  notFound: { en: "repository not found", vi: "không tìm thấy repo" },
  rateLimit: { en: "GitHub rate limit, try again later", vi: "GitHub đang giới hạn lượt gọi, thử lại sau" },
  noneYet: { en: "no releases yet", vi: "chưa có bản phát hành" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);

const dateText = (date) => new Intl.DateTimeFormat(host.locale, { day: "numeric", month: "short", year: "numeric", timeZone: host.timeZone }).format(date);
function ago(date) {
  const s = (Date.now() - date) / 1000;
  if (s < 3600) return T("minutes", { n: num(Math.max(1, Math.round(s / 60))) });
  if (s < 86400) return T("hours", { n: num(Math.round(s / 3600)) });
  if (s < 86400 * 60) return T("days", { n: num(Math.round(s / 86400)) });
  return dateText(date);
}
// The age of a release, kept up to date by the minute tick.
function agoOf(date) {
  const span = el("span", "ago", ago(date));
  span.dataset.at = String(+date);
  return span;
}

// A tag's version numbers ("tauri-v2.12.5" is [2, 12, 5]) and the package before them ("tauri-"),
// which tells a monorepo's packages apart.
const versionOf = (tag) => (tag.match(/\d+(?:\.\d+)*/)?.[0] || "").split(".").filter(Boolean).map(Number);
const packageOf = (tag) => tag.replace(/v?\d+(?:\.\d+)*.*$/i, "");
const PRE = /-(alpha|beta|rc|pre|preview|next|canary|nightly|dev)\b/i;
function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
}

/** The kind of a release by its version: "major" (8.0.0), "minor" (8.3.0) or "patch" (8.3.5). */
function bump(tag) {
  const [, minor = 0, ...rest] = versionOf(tag);
  // A build number ("b6123") has no kind.
  if (versionOf(tag).length < 2) return "";
  return rest.some(Boolean) ? "patch" : minor ? "minor" : "major";
}

/** The release's name when it says more than its tag: "Lithium LTS", not "Rust 1.99.1". */
function nameOf(rel, repo) {
  const version = versionOf(rel.tag_name).join(".");
  const name = (rel.name || "")
    .replace(/\d{4}-\d{2}-\d{2},?/, "")
    .replace(/,?\s*@\S+.*$/, "")
    .replace(/\bversion\b/i, "")
    .replace(rel.tag_name, "")
    .replace(new RegExp(`v?${version.replace(/\./g, "\\.")}\\S*`, "i"), "")
    .replace(/[()'"]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,:·-]+|[\s,:·-]+$/g, "");
  const plain = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const isDate = !Number.isNaN(Date.parse(name.replace(/(\d)(st|nd|rd|th)\b/, "$1")));
  return name.length > 1 && !isDate && ![repo.split("/")[1], packageOf(rel.tag_name)].some((t) => plain(t) === plain(name)) ? name : "";
}

// Notes that only point elsewhere ("Please refer to CHANGELOG.md for details", "For release
// notes, see the announcement"): no better than a link to the release.
const POINTER = /^(please\s+)?(see|refer|read|check|view|visit|find|for\s+(the\s+)?(full|complete|detailed|more|release|details|changes)|full|complete|release notes|changelog|notes)\b/i;
const pointer = (text) => text.length < 140 && POINTER.test(text) && /changelog|notes|announce|blog|details|here|changes/i.test(text);

/** The first lines of the release notes that read as text (a paragraph, or the first item of a
 * list): no heading, HTML, code, folded block or bare link. Notes that are only a link, or only
 * point to one, give that link instead of text. */
function notesOf(body) {
  const href = (body || "").match(/https?:\/\/[^\s)>\]]+/)?.[0] || "";
  const clean = (line) => line
    .replace(/^[*+-]\s+/, "")
    .replace(/\\?\[\[`?[0-9a-f]{7,}`?\]\([^)]*\)\\?\]\s*-?\s*/gi, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\(?#\d+\)?/g, "")
    .replace(/\s+by @\S+.*$/, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,:;]|$)/g, "$1$2")
    .replace(/`|\\(?=\S)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  let code = false;
  let folded = 0;
  let text = "";
  for (const raw of (body || "").split(/\r?\n/)) {
    const line = raw.trim();
    folded += (line.match(/<details(?![^>]*\bopen\b)/gi) || []).length - (line.match(/<\/details/gi) || []).length;
    // A paragraph found goes on to its next line, up to an empty line or a list item.
    if (text) {
      if (!line || /^([*+-]\s|#|<|>|```|\|)/.test(line) || text.length > 200) break;
      text += ` ${clean(line)}`;
      continue;
    }
    if (line.startsWith("```")) {
      code = !code;
      continue;
    }
    if (code || folded > 0 || !line || /^(#|<|>|---|\|)/.test(line)) continue;
    if (/^https?:\/\/\S+$/.test(line)) return { text: "", link: line };
    const first = clean(line);
    if (!/[a-z]{3,}\W+[a-z]{2,}/i.test(first) || /^<?https?:\/\/\S+>?$/.test(first)) continue;
    if (/^[*+-]\s/.test(line)) return { text: first, link: "" };
    text = first;
  }
  return pointer(text) ? { text: "", link: href } : { text, link: "" };
}

/**
 * Recent releases of a repo, newest first, with dates in ms: { repo, all, top (the tag where
 * the repo is now), more, burst }. Unauthenticated GitHub allows 60 calls an hour, so cache for
 * long; a rate limit is not tried again for 15 minutes, or what GitHub says (svc/source.rs).
 */
async function releases(repo, prereleases, fetch) {
  const r = await fetch(`${API}/${repo}/releases?per_page=10`, {
    headers: { accept: "application/vnd.github+json" },
    cacheTtl: "30m",
  });
  if (r.status === 404) throw new Error(T("notFound"));
  if (r.status === 403 || r.status === 429) throw Object.assign(new Error(T("rateLimit")), { code: "RATE_LIMITED", retryAfter: Number(r.headers?.["retry-after"]) || undefined });
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  const pre = (x) => x.prerelease || PRE.test(x.tag_name);
  const published = JSON.parse(r.text).filter((x) => !x.draft);
  // A repo that only publishes pre-releases (llama.cpp builds) shows them anyway.
  const stable = published.filter((x) => !pre(x));
  const list = prereleases || !stable.length ? published : stable;
  if (!list[0]) throw new Error(T("noneYet"));
  // A monorepo releases many packages: only its main one (tags that are just a version), or
  // else the one its newest release is of.
  const pkg = list.some((x) => packageOf(x.tag_name) === "") ? "" : packageOf(list[0].tag_name);
  const all = list.filter((x) => packageOf(x.tag_name) === pkg).map((rel) => ({
    repo,
    tag: rel.tag_name,
    name: nameOf(rel, repo),
    ...(({ text, link }) => ({ notes: text, notesLink: link }))(notesOf(rel.body)),
    url: rel.html_url,
    date: +new Date(rel.published_at || rel.created_at),
    pre: pre(rel),
    bump: bump(rel.tag_name),
    owner: repo.split("/")[0],
  }));
  // Newest first; where the repo is now is its highest version (a backport to an older line
  // can be published after it).
  all.sort((a, b) => b.date - a.date);
  const top = all.reduce((best, r) => (compare(versionOf(r.tag), versionOf(best.tag)) > 0 ? r : best), all[0]);
  // A repo that publishes builds by the hour (llama.cpp: all of its last releases within a few
  // days) would fill the history with them: only its newest, with the number of others from
  // the day before it.
  const day = all.filter((r) => r !== top && top.date - r.date < 86400000).length;
  const burst = all.length >= 5 && top.date - all.at(-1).date < 3 * 86400000;
  return { repo, all, top: top.tag, more: burst ? day : 0, burst };
}

/** The repos of a config, as `owner/name`. */
const reposOf = (cfg) => (cfg.repos || []).map((r) => String(r).trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "")).filter(Boolean);

/**
 * What the widget shows of `data` (each repo's releases): the newest release of every repo
 * first, then the ones before them, `limit` in all. A busy repo does not fill the list: each
 * shows its share of it, and at least three; one that publishes builds by the hour, only its
 * newest, with the number of others from the day before it.
 */
function listOf(data, cfg) {
  const repos = reposOf(cfg);
  const limit = cfg.limit || 15;
  const keep = Math.max(3, Math.ceil(limit / Math.max(1, repos.length)));
  const ok = [...new Set(repos)].map((repo) => data?.[repo]).filter((x) => x?.all?.length).map((x) => {
    const top = x.all.find((r) => r.tag === x.top) || x.all[0];
    return { repo: x.repo, all: x.all, top: x.more ? { ...top, more: x.more } : top, earlier: x.burst ? [] : x.all.filter((r) => r !== top).slice(0, keep - 1) };
  });
  const byRepo = new Map(ok.map((x) => [x.repo, x.all]));
  const latest = ok.map((x) => x.top).sort((a, b) => b.date - a.date);
  const earlier = ok.flatMap((x) => x.earlier).sort((a, b) => b.date - a.date);
  return { byRepo, latest, shown: [...latest, ...earlier].slice(0, limit) };
}

/**
 * Whether release `r` is new: published after the one last opened of its repo (`seen`, { repo:
 * { tag, date } }). A mark carried over from before dates were kept has date 0: then, as
 * before, the repo's newest release is new until it is the one marked.
 */
function isNewIn(byRepo, seen, r) {
  const all = byRepo.get(r.repo);
  if (!all) return false;
  const mark = seen?.[r.repo];
  const read = mark && all.find((x) => x.tag === mark.tag);
  if (read) return r.date > read.date;
  if (mark?.date) return r.date > mark.date;
  return r.tag === all[0].tag && r.tag !== mark?.tag;
}

const SVG = "http://www.w3.org/2000/svg";
function tagIcon() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M2 2.75v4.5L8.75 14 14 8.75 7.25 2H2.75zM5 4.25a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5z");
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

function avatarOf(owner) {
  const avatar = el("img", "av");
  avatar.alt = "";
  avatar.referrerPolicy = "no-referrer";
  avatar.src = `https://github.com/${owner}.png?size=56`;
  avatar.onerror = () => (avatar.style.visibility = "hidden");
  return avatar;
}

// What is drawn: byRepo, the releases of each repo; shown, the rows; latest, each repo's newest.
let byRepo = new Map();
let shown = [];
let latest = [];
const rows = [];

const seenNow = () => w.state.seen.value || {};
const isNew = (r) => isNewIn(byRepo, seenNow(), r);
/** A mark of release `r` as opened; the host keeps the later of two marks of a repo (keepMax). */
const markOf = (r) => ({ tag: r.tag, date: r.date });

function markRead(r) {
  if (!isNew(r)) return;
  // Shown at once; the click goes on to the SDK, which opens the link it was on.
  w.state.seen.patch({ [r.repo]: markOf(r) }).catch(() => {});
}

// The "new" marks, the glance row and the mark-all button, after `seen` changed.
function marked() {
  for (const [li, x] of rows) li.classList.toggle("new", isNew(x));
  drawGlance();
  const n = shown.filter(isNew).length;
  host.actions.update("seen", { hidden: !n, badge: n || null });
}

function draw(data, cfg, failed) {
  ({ byRepo, latest, shown } = listOf(data, cfg));
  rows.length = 0;
  document.getElementById("rows").replaceChildren(
    ...shown.map((r, i) => {
      const li = el("li", [isNew(r) ? "new" : "", r.pre ? "pre" : "", r.bump, i >= latest.length ? "old" : "", i === latest.length ? "earlier" : ""].filter(Boolean).join(" "));
      if (i === latest.length) li.dataset.label = T("earlier");
      // An item for the host's menu: Open, Copy link.
      li.dataset.item = `${r.repo}@${r.tag}`;
      li.dataset.url = r.url;
      const avatar = avatarOf(r.owner);
      const [owner, name] = r.repo.split("/");
      const repo = el("a", "repo", el("small", "", `${owner}/`), name);
      repo.dataset.new = T("fresh");
      const tag = el("a", "tag", tagIcon(), el("span", "", r.tag));
      repo.href = tag.href = r.url;
      li.addEventListener("click", () => markRead(r));
      li.title = [r.repo, r.tag, dateText(r.date)].join(" · ");
      const meta = el("div", "m",
        agoOf(r.date),
        r.pre ? el("span", "kind pre", T("pre")) : r.bump ? el("span", `kind ${r.bump}`, T(r.bump)) : null,
        r.more ? el("span", "more", T("in24h", { n: num(r.more) })) : null,
        r.name ? el("span", "name", r.name) : null);
      // Half wide and tall: the start of the notes, or a link to them where they are elsewhere.
      let notes = r.notes ? el("div", "notes", r.notes) : null;
      if (!notes) {
        const at = r.notesLink ? (r.notesLink.match(/^https?:\/\/(?:www\.)?([^/]+)/)?.[1] || "") : "";
        notes = el("a", "notes more-notes", T("notes"), at && at !== "github.com" ? el("small", "", at) : null, el("span", "", "↗"));
        notes.href = r.notesLink || r.url;
      }
      li.append(avatar, repo, tag, meta, notes);
      rows.push([li, r]);
      return li;
    }),
  );
  marked();

  const notice = document.getElementById("notice");
  notice.hidden = !failed.length;
  notice.textContent = failed.join("; ");
}

// The glance row's hover title, which holds an age too: the minute tick sets it again.
let glTitle = () => "";

// One line tall or mini wide (index.html .gl): the newest release not yet seen, else the
// newest, as a row; mini wide, how many are new. A click opens that release and marks it
// read, as a click on its row does. The same summary goes to the tray and pills (glanceOf).
function drawGlance() {
  const gl = document.getElementById("gl");
  const fresh = shown.filter(isNew);
  const r = fresh[0] || latest[0];
  if (!r) {
    gl.removeAttribute("href");
    gl.onclick = null;
    glTitle = () => "";
    gl.title = "";
    gl.replaceChildren(el("span", "empty", T("none")));
    return;
  }
  const [owner, name] = r.repo.split("/");
  const names = [...new Set(fresh.map((x) => x.repo.split("/")[1]))];
  const others = fresh.filter((x) => x !== r).length;
  const repo = el("span", "repo", el("small", "", `${owner}/`), name);
  repo.dataset.new = T("fresh");
  const line = el("span", ["gl-rel", isNew(r) ? "new" : "", r.pre ? "pre" : "", r.bump].filter(Boolean).join(" "),
    avatarOf(r.owner),
    repo,
    el("span", "tag", tagIcon(), el("span", "", r.tag)),
    el("span", "m",
      agoOf(r.date),
      r.pre ? el("span", "kind pre", T("pre")) : r.bump ? el("span", `kind ${r.bump}`, T(r.bump)) : null,
      others ? el("span", "gl-more", T("moreNew", { n: num(others) })) : null,
      r.name ? el("span", "name", r.name) : null));
  const count = fresh.length ? el("span", "gl-count", el("b", "gl-n", num(fresh.length)), el("span", "", el("em", "", T("fresh")), el("small", "", names.join(", ")))) : null;
  gl.href = r.url;
  gl.onclick = () => markRead(r);
  const list = fresh.length ? T("newList", { n: num(fresh.length), list: fresh.map((x) => `${x.repo} ${x.tag}`).join(", ") }) : "";
  glTitle = () => [list, [r.repo, r.tag, ago(r.date)].join(" · ")].filter(Boolean).join("\n");
  gl.title = glTitle();
  gl.replaceChildren(...[count, line].filter(Boolean));
}

// The tray's and pills' summary: how many are new, or with nothing new the release the widget
// shows rather than a bare 0. The SDK sends it when it changed, also while nothing draws.
function glanceOf(data, cfg, seen) {
  const list = listOf(data, cfg);
  const fresh = list.shown.filter((r) => isNewIn(list.byRepo, seen, r));
  const r = fresh[0] || list.latest[0];
  if (!r) return null;
  const names = [...new Set(fresh.map((x) => x.repo.split("/")[1]))];
  return fresh.length ? { text: num(fresh.length), sub: `${T("fresh")} · ${names.join(", ")}`, level: "ok" } : { text: r.tag, sub: r.repo.split("/")[1], level: "ok" };
}

// "5m ago" moves on between the hourly refreshes.
function updateAges() {
  for (const span of document.querySelectorAll(".ago[data-at]")) {
    const text = ago(Number(span.dataset.at));
    if (span.textContent !== text) span.textContent = text;
  }
  const gl = document.getElementById("gl");
  const title = glTitle();
  if (gl.title !== title) gl.title = title;
}

let drawn = false;
const w = host.widget({
  // Each repo is a part, kept for a week if GitHub cannot be reached; pre-releases change what
  // every repo shows, so they are the key; the number shown is only drawn (§3.5).
  source: {
    each: (cfg) => reposOf(cfg).map((repo) => ({ key: repo })),
    key: (cfg) => ({ prereleases: !!cfg.prereleases }),
    load: ({ part, config, fetch }) => releases(part.key, config.prereleases, fetch),
    keep: "7d",
  },
  state: {
    // The tag a repo was last opened at, then { tag, date }: the date keeps a mark from going
    // back when two widgets mark at once (keepMax). Read once from `seen`, which stays as it
    // was for an older Glyx; its dates are not known.
    seen: {
      key: () => "seen2",
      default: {},
      legacy: "seen",
      migrate: (old) => Object.fromEntries(Object.entries(old && typeof old === "object" ? old : {}).filter(([, tag]) => typeof tag === "string").map(([repo, tag]) => [repo, { tag, date: 0 }])),
    },
  },
  tick: "minute",

  // Repos seen for the first time start as read: their newest release is marked. Every page
  // may do it; a later mark of the same repo wins on the host.
  onData({ data, state }) {
    const seen = state.seen.value || {};
    const first = {};
    for (const [repo, x] of Object.entries(data || {})) if (!seen[repo] && x?.all?.[0]) first[repo] = markOf(x.all[0]);
    if (Object.keys(first).length) state.seen.patch(first).catch(() => {});
  },

  render({ data, status, config, changed }) {
    if (changed.every((c) => c === "now")) return updateAges();
    if (drawn && changed.every((c) => c === "state.seen")) return marked();
    // No repos: the list empties and the glance row says "No releases", as before.
    if (!reposOf(config).length) {
      draw({}, config, []);
      drawn = true;
      return;
    }
    // Nothing loaded yet, or every repo failed: the dot and the error line say so.
    if (!data) return;
    const failed = Object.entries(status.parts || {})
      .filter(([, p]) => p.error && p.error.code !== "PARTIAL")
      .map(([repo, p]) => `${repo}: ${p.error.message}`);
    draw(data, config, failed);
    drawn = true;
  },

  glance: ({ data, config, state }) => (data ? glanceOf(data, config, state.seen.value) : null),
});

host.actions.on("seen", () => {
  const marks = Object.fromEntries(shown.filter(isNew).map((r) => [r.repo, markOf(byRepo.get(r.repo)[0])]));
  if (Object.keys(marks).length) w.state.seen.patch(marks).catch(() => {});
});
