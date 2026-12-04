// GitHub through its GraphQL API, with the widget's token (a secret: the page only holds its
// stand-in, the host puts the token in on the way to api.github.com). One search per section the
// widget shows, in one request: pull requests waiting for your review, your own with their checks
// and review decision, issues assigned to you, and where you are mentioned.
const API = "https://api.github.com/graphql";
const SECTIONS = {
  review: { q: "is:open is:pr review-requested:@me archived:false", title: { en: "Review requested", vi: "Cần bạn review" } },
  mine: { q: "is:open is:pr author:@me archived:false", title: { en: "Your pull requests", vi: "PR của bạn" } },
  assigned: { q: "is:open is:issue assignee:@me archived:false", title: { en: "Assigned to you", vi: "Giao cho bạn" } },
  mentioned: { q: "is:open mentions:@me archived:false", title: { en: "Mentioned", vi: "Nhắc tới bạn" } },
};

const STR = {
  minutes: { en: "{n}m", vi: "{n} phút" },
  hours: { en: "{n}h", vi: "{n} giờ" },
  days: { en: "{n}d", vi: "{n} ngày" },
  now: { en: "now", vi: "vừa xong" },
  draft: { en: "Draft", vi: "Nháp" },
  approved: { en: "Approved", vi: "Đã duyệt" },
  changes: { en: "Changes requested", vi: "Cần sửa" },
  required: { en: "Review required", vi: "Chờ review" },
  ciOk: { en: "Checks passed", vi: "CI đã qua" },
  ciFail: { en: "Checks failed", vi: "CI lỗi" },
  ciRun: { en: "Checks running", vi: "CI đang chạy" },
  allClear: { en: "Nothing waiting for you", vi: "Không có gì chờ bạn" },
  badToken: { en: "GitHub refused the token: check it in the widget's settings", vi: "GitHub từ chối token: kiểm tra lại trong cài đặt widget" },
  rateLimit: { en: "GitHub rate limit, try again later", vi: "GitHub đang giới hạn lượt gọi, thử lại sau" },
  toReview: { en: "{n} to review", vi: "{n} cần review" },
  yours: { en: "{n} of yours", vi: "{n} PR của bạn" },
  issues: { en: "{n} issues", vi: "{n} issue" },
  failed: { en: "{n} with failing checks", vi: "{n} PR lỗi CI" },
  signedAs: { en: "@{login}", vi: "@{login}" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);

function ago(t) {
  // An item with no date (kept as 0) has no age, rather than 56 years.
  if (!(t > 0)) return "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return T("now");
  if (m < 60) return T("minutes", { n: num(m) });
  if (m < 48 * 60) return T("hours", { n: num(Math.floor(m / 60)) });
  return T("days", { n: num(Math.floor(m / 1440)) });
}

const sectionsOf = (cfg) => (cfg.sections?.length ? cfg.sections : ["review", "mine", "assigned"]).filter((s) => SECTIONS[s]);

const FIELDS = "number title url updatedAt repository { nameWithOwner } author { login avatarUrl(size: 56) } comments { totalCount }";
const QUERY = (names) => `query(${names.map((n) => `$${n}: String!`).join(", ")}, $first: Int!) {
  viewer { login }
  ${names.map((n) => `${n}: search(query: $${n}, type: ISSUE, first: $first) { issueCount nodes { ...pr ...issue } }`).join("\n  ")}
}
fragment pr on PullRequest { ${FIELDS} isDraft reviewDecision commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
fragment issue on Issue { ${FIELDS} labels(first: 3) { nodes { name color } } }`;

/** An item as the widget keeps it: small, with dates in ms. */
function itemOf(n) {
  const pr = "isDraft" in n;
  return {
    pr,
    repo: n.repository?.nameWithOwner || "",
    number: n.number,
    title: n.title,
    url: n.url,
    at: Date.parse(n.updatedAt) || 0,
    author: n.author?.login || "",
    avatar: n.author?.avatarUrl || "",
    comments: n.comments?.totalCount || 0,
    ...(pr
      ? { draft: n.isDraft, review: n.reviewDecision || "", ci: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state || "" }
      : { labels: (n.labels?.nodes || []).map((l) => ({ name: l.name, color: l.color })) }),
  };
}

async function load({ config, fetch }) {
  const names = sectionsOf(config);
  const extra = String(config.filter || "").trim();
  const variables = { first: Math.min(30, Math.max(1, config.limit || 10)) };
  for (const n of names) variables[n] = `${SECTIONS[n].q} ${extra} sort:updated-desc`.replace(/\s+/g, " ");
  const r = await fetch(API, {
    method: "POST",
    headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json", accept: "application/vnd.github+json" },
    body: JSON.stringify({ query: QUERY(names), variables }),
    cacheTtl: "0",
  });
  if (r.status === 401) throw new Error(T("badToken"));
  if (r.status === 403 || r.status === 429) throw Object.assign(new Error(T("rateLimit")), { code: "RATE_LIMITED", retryAfter: Number(r.headers?.["retry-after"]) || undefined });
  if (r.status >= 400) throw new Error(`GitHub: HTTP ${r.status}`);
  const body = JSON.parse(r.text);
  if (!body.data) throw new Error(`GitHub: ${body.errors?.[0]?.message || "no data"}`);
  const sections = {};
  for (const n of names) {
    const s = body.data[n];
    sections[n] = { count: s?.issueCount || 0, items: (s?.nodes || []).filter((x) => x && x.url).map(itemOf) };
  }
  return { login: body.data.viewer?.login || "", sections };
}

const CI = {
  SUCCESS: ["ok", "✓", "ciOk"],
  FAILURE: ["fail", "✕", "ciFail"],
  ERROR: ["fail", "✕", "ciFail"],
  PENDING: ["run", "●", "ciRun"],
  EXPECTED: ["run", "●", "ciRun"],
};
const REVIEW = { APPROVED: ["ok", "approved"], CHANGES_REQUESTED: ["fail", "changes"], REVIEW_REQUIRED: ["", "required"] };

function avatarOf(item) {
  const img = el("img", "av");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  if (item.avatar) img.src = item.avatar;
  img.onerror = () => (img.style.visibility = "hidden");
  return img;
}

function row(item) {
  const li = el("li", item.pr ? "pr" : "issue");
  li.dataset.item = item.url;
  li.dataset.url = item.url;
  const a = el("a", "row");
  a.href = item.url;
  const [owner, name] = item.repo.split("/");
  const ci = CI[item.ci];
  const rev = REVIEW[item.review];
  const age = el("span", "ago", ago(item.at));
  age.dataset.at = String(item.at);
  const meta = el("div", "m",
    el("span", "repo", el("small", "", `${owner}/`), `${name}#${item.number}`),
    item.draft ? el("span", "tag", T("draft")) : rev ? el("span", `tag ${rev[0]}`, T(rev[1])) : null,
    ...(item.labels || []).map((l) => {
      const chip = el("span", "label", l.name);
      chip.style.setProperty("--c", `#${l.color}`);
      return chip;
    }),
    age,
    item.comments ? el("span", "cm", `💬 ${num(item.comments)}`) : null);
  const status = ci ? el("span", `ci ${ci[0]}`, ci[1]) : el("span", "ci", "");
  if (ci) status.title = T(ci[2]);
  a.append(avatarOf(item), el("span", "t", item.title), status, meta);
  a.title = `${item.repo}#${item.number} · ${item.title}${item.author ? ` · @${item.author}` : ""}`;
  li.append(a);
  return li;
}

function draw(data, cfg) {
  const list = document.getElementById("rows");
  const names = sectionsOf(cfg).filter((n) => data.sections[n]);
  const out = [];
  for (const n of names) {
    const s = data.sections[n];
    if (!s.items.length) continue;
    out.push(el("li", "sep", host.t(SECTIONS[n].title), el("b", "", num(s.count))));
    out.push(...s.items.map(row));
  }
  list.replaceChildren(...out);
  document.getElementById("clear").hidden = out.length > 0;
  document.getElementById("clearText").textContent = T("allClear");
  document.getElementById("who").textContent = data.login ? T("signedAs", { login: data.login }) : "";
}

/** How many wait for you, for the tray and pills and the card's own glance view. */
function glanceOf(data) {
  if (!data) return null;
  const s = data.sections;
  const review = s.review?.count || 0;
  const mine = s.mine?.items || [];
  const failed = mine.filter((i) => CI[i.ci]?.[0] === "fail").length;
  const parts = [
    s.review ? T("toReview", { n: num(review) }) : "",
    s.mine ? T("yours", { n: num(s.mine.count) }) : "",
    s.assigned ? T("issues", { n: num(s.assigned.count) }) : "",
  ].filter(Boolean);
  return {
    emoji: "🐙",
    text: num(s.review ? review : (s.mine?.count || 0)),
    sub: `${parts.join(" · ")}${failed ? `\n${T("failed", { n: num(failed) })}` : ""}`,
    level: failed ? "error" : review ? "warn" : "ok",
    tooltip: parts.join(" · "),
  };
}

function updateAges() {
  for (const span of document.querySelectorAll(".ago[data-at]")) {
    const text = ago(Number(span.dataset.at));
    if (span.textContent !== text) span.textContent = text;
  }
}

host.widget({
  // The token (its fingerprint, the SDK's), the sections and the filter decide what is asked.
  source: {
    key: (c) => [sectionsOf(c), String(c.filter || "").trim(), c.limit || 10],
    load,
    keep: "1d",
  },
  tick: "minute",
  render({ data, config, changed }) {
    if (!data) return;
    if (changed.every((c) => c === "now")) return updateAges();
    draw(data, config);
  },
  glance: ({ data }) => glanceOf(data),
});
