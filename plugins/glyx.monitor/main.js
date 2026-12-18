// Checks kept per target for the history strip and uptime figure.
const KEEP = 30;
// A check is the widget's source, one part per address, shared by every monitor widget that
// checks it the same way (docs/widget-data.md §6.1). Two that check one address in other ways
// (HEAD and GET) at about the same time record one check, not two, so the history and "down
// after N" stay right. The history is the plugin's state "history", by address; one no widget
// has checked for 7 days goes (its maxAge in manifest.state). Every widget of an address tells
// for itself, by its own `notify` and `failAfter`, whether a check took it down or back up; the
// state "alerted" keeps what was told last of each address, so one notification goes for all.
const SAME_CHECK_MS = 10_000;

const STR = {
  timeout: { en: "timeout", vi: "hết thời gian chờ" },
  blocked: { en: "blocked", vi: "bị chặn" },
  failed: { en: "down", vi: "lỗi" },
  down: { en: "{who} down", vi: "{who} lỗi" },
  slow: { en: "{who} slow", vi: "{who} chậm" },
  backUp: { en: "{who} back up", vi: "{who} chạy lại" },
  targets: { en: "{n} targets", vi: "{n} địa chỉ" },
  andMore: { en: "{names} and {n} more", vi: "{names} và {n} địa chỉ khác" },
  noAnswer: { en: "no answer", vi: "không phản hồi" },
  slowAbove: { en: "Slow above {ms}", vi: "Chậm khi trên {ms}" },
  mean: { en: "Mean", vi: "Trung bình" },
  peak: { en: "Peak", vi: "Cao nhất" },
  failedN: { en: "Failed", vi: "Lỗi" },
  upIn: { en: "Up in {n} of the last {total} checks", vi: "Chạy {n}/{total} lần kiểm tra gần nhất" },
  minAgo: { en: "{n} min ago", vi: "{n} phút trước" },
  hAgo: { en: "{n} h ago", vi: "{n} giờ trước" },
  now: { en: "now", vi: "bây giờ" },
  none: { en: "No targets yet", vi: "Chưa có địa chỉ nào" },
  allUp: { en: "All targets up", vi: "Tất cả đều chạy" },
  up: { en: "up", vi: "chạy" },
  avg: { en: "avg {ms}", vi: "TB {ms}" },
  latency: { en: "Latency now", vi: "Độ trễ" },
  slowest: { en: "Slowest now · {name}", vi: "Chậm nhất · {name}" },
  failedChecks: { en: "Failed checks", vi: "Lần lỗi" },
  uptime: { en: "Uptime", vi: "Tỉ lệ chạy" },
  nDown: { en: "{n} down", vi: "{n} lỗi" },
  allUpShort: { en: "all up", vi: "tất cả chạy" },
  nSlow: { en: "{n} slow", vi: "{n} chậm" },
  upOf: { en: "{n} / {total} up", vi: "{n} / {total} chạy" },
  checked: { en: "checked {time}", vi: "kiểm tra lúc {time}" },
  howTo: { en: "Add targets in the widget's settings: a well-known service, a server on this PC or your network, or any address", vi: "Thêm địa chỉ trong cài đặt widget: một dịch vụ quen thuộc, một máy chủ trên máy này hay trong mạng, hoặc địa chỉ bất kỳ" },
};
const T = host.strings(STR);
const el = host.el;

/** One check of `target` with the load's `fetch`: never fails, a target down is a result. */
async function probe(target, method, fetch) {
  const t = Date.now();
  try {
    // A redirect (http to https, apex to www) is an answer: the site is up. Following it would
    // also need the other host allowed, which only the address in the settings is.
    const init = { method, cacheTtl: "0", redirect: "manual" };
    let r = await fetch(target.url, init);
    // Some servers reject HEAD; retry once with GET.
    if (method === "HEAD" && (r.status === 405 || r.status === 501)) {
      r = await fetch(target.url, { ...init, method: "GET" });
    }
    const up = r.status < 500;
    return { t, up, ms: r.elapsedMs, status: r.status, label: up ? `${r.elapsedMs} ms` : `HTTP ${r.status}` };
  } catch (e) {
    // The load was stopped (its key changed): no check to keep.
    if (e.code === "ABORTED") throw e;
    const label = T({ TIMEOUT: "timeout", NET_BLOCKED: "blocked" }[e.code] || "failed");
    return { t, up: false, label, detail: e.message };
  }
}

/** The host of an address for its name; a malformed one is shown as written, not thrown. */
function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Failed checks in a row at the end of `checks`. */
function downRun(checks) {
  let n = 0;
  while (n < checks.length && !checks[checks.length - 1 - n].up) n++;
  return n;
}

/**
 * Whether `checks` (the last one just made) take `target` down or back up: down means `after`
 * failed checks in a row, so a single blip stays quiet; "back up" is only said for targets that
 * were reported down. With the time of the first failed check of that run (the outage it is about).
 */
function turned(target, check, checks, after) {
  const item = { name: target.name || hostOf(target.url), detail: `${target.url} · ${check.label}` };
  const run = downRun(checks);
  if (run === after) return ["down", item, checks[checks.length - run].t];
  const before = checks.slice(0, -1);
  const was = downRun(before);
  if (run === 0 && was >= after) return ["back", item, before[before.length - was].t];
  return null;
}

/**
 * `checks` (an address's history) with `check`, null when it is not one to keep: another way of
 * checking the address made one just before. The page that checked writes it; the others may
 * hear of the check before or after its write, and see the same.
 */
function withCheck(checks, check) {
  const last = checks[checks.length - 1];
  if (last && last.t === check.t) return checks;
  if (last && check.t - last.t < SAME_CHECK_MS) return null;
  return [...checks.slice(-(KEEP - 1)), { t: check.t, up: check.up, ms: check.ms }];
}

// Whether `x` (a target that went down or came back) is news: the same was not told yet of this
// outage (`x.since`, its first failed check). What was told of an earlier one never hides it, so
// an address that came back while no card notified (notify off, failAfter raised) still tells
// its next outage.
const untold = (alerted, x) => {
  const last = alerted[x.url];
  return !last || last.up !== (x.what === "back") || !(last.t >= x.since);
};

/**
 * Of `told`, what no other page told yet, marked told in the state "alerted" in one write that
 * only lands on the value it read: two widgets of an address that turn at once send one.
 */
async function claim(alerted, told) {
  if (!told.some((x) => untold(alerted.value, x))) return [];
  let won = [];
  const none = new Error("told already");
  try {
    await alerted.update((v) => {
      won = told.filter((x) => untold(v, x));
      // Nothing left to tell: no write, which every page would hear.
      if (!won.length) throw none;
      for (const x of won) v[x.url] = { up: x.what === "back", t: x.t };
      return v;
    });
  } catch (e) {
    if (e !== none) throw e;
  }
  return won;
}

/**
 * One notification for the targets that just went down and one for those back up, so losing
 * the network does not raise one per server.
 */
function alerts({ down, back }) {
  // One target: its address and result; several: their names.
  const send = (items, what) => {
    if (!items.length) return;
    const names = items.map((x) => x.name);
    const body = items.length === 1 ? items[0].detail
      : names.length > 4 ? T("andMore", { names: names.slice(0, 4).join(", "), n: names.length - 4 }) : names.join(", ");
    host.notify(T(what, { who: items.length > 1 ? T("targets", { n: items.length }) : names[0] }), body).catch(() => {});
  };
  send(down, "down");
  send(back, "backUp");
}

const state = (r, slowMs) => (!r.up ? "down" : r.ms > slowMs ? "slow" : "");

/** `v` with `d` decimals, in the widget's language (1.2 or 1,2). */
const num = (v, d = 0) => new Intl.NumberFormat(host.locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
// The units stay "ms" and "s": spelled out (mili giây) they would not fit a pill.
const ms = (v) => (v >= 1000 ? `${num(v / 1000, v >= 10_000 ? 0 : 1)} s` : `${Math.round(v)} ms`);
const pct = (v) => `${v >= 99.95 ? num(100) : num(v, 1)}%`;
const clock = (t) => new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(t);

/**
 * The top of a target's chart: about twice its usual latency (the 80th percentile), so the
 * usual checks fill the chart rather than its foot; a spike above it is cut (index.html
 * .strip i.cap), its value in its tooltip and in the figures. Never above the slowest check.
 */
function scale(checks) {
  const times = checks.filter((c) => c.up).map((c) => c.ms || 0).sort((a, b) => a - b);
  if (!times.length) return 1;
  return Math.max(1, Math.min(times[times.length - 1], times[Math.floor((times.length - 1) * 0.8)] * 2));
}

/** One bar per stored check, oldest first; height is latency, colour is the outcome. */
function strip(checks, slowMs) {
  const top = scale(checks);
  const node = el("div", "strip");
  for (let i = 0; i < KEEP - checks.length; i++) node.append(el("i", "none"));
  for (const c of checks) {
    const bar = el("i", state(c, slowMs));
    if (c.up) {
      bar.style.setProperty("--v", Math.min(1, (c.ms || 0) / top).toFixed(3));
      bar.classList.toggle("cap", (c.ms || 0) > top);
    }
    bar.title = `${clock(c.t)} · ${c.up ? ms(c.ms || 0) : T("noAnswer")}`;
    node.append(bar);
  }
  // The slow line, drawn when the strip is tall enough to be a chart and the line is on it.
  if (slowMs <= top) {
    const th = el("span", "th");
    th.style.bottom = `calc(var(--f) + (100% - var(--f)) * ${(slowMs / top).toFixed(3)})`;
    th.title = T("slowAbove", { ms: ms(slowMs) });
    node.append(th);
  }
  return node;
}

/** The last checks of a target, small, for its pill on one line. */
function spark(checks, slowMs) {
  const top = scale(checks);
  return el("span", "spark", ...checks.slice(-14).map((c) => {
    const bar = el("i", state(c, slowMs));
    if (c.up) bar.style.setProperty("--v", Math.min(1, (c.ms || 0) / top).toFixed(3));
    return bar;
  }));
}

/** The figures under a target's chart, over the checks it shows: mean, peak and failed. */
function figures(checks) {
  const times = checks.filter((c) => c.up && c.ms != null).map((c) => c.ms);
  const failed = checks.length - checks.filter((c) => c.up).length;
  const fig = (label, value, cls) => el("div", cls, el("span", "", label), el("b", "", value));
  return el(
    "div",
    "figs",
    fig(T("mean"), times.length ? ms(times.reduce((a, b) => a + b, 0) / times.length) : "–"),
    fig(T("peak"), times.length ? ms(Math.max(...times)) : "–"),
    fig(T("failedN"), num(failed), failed ? "bad" : ""),
  );
}

/**
 * One line with pills (index.html .pills): as many as fit, then "+N" for the rest. When some
 * are left out, the pills lose their bars (.bare) if that lets more of them in.
 */
function fitPills() {
  const box = document.querySelector(".pills");
  if (!box) return;
  const all = [...box.children].filter((p) => !p.classList.contains("more"));
  const more = box.querySelector(".more");
  const fit = () => {
    for (const p of all) p.hidden = false;
    more.hidden = true;
    const wraps = (p) => p.offsetTop > all[0].offsetTop;
    let n = all.length;
    while (n > 1 && (wraps(all[n - 1]) || (!more.hidden && wraps(more)))) {
      all[--n].hidden = true;
      more.hidden = false;
      more.textContent = `+${all.length - n}`;
      more.title = all.slice(n).map((p) => p.title).join("\n");
    }
    return n;
  };
  box.classList.remove("bare");
  if (!all.length || getComputedStyle(box).display === "none") return;
  const n = fit();
  if (n === all.length) return;
  box.classList.add("bare");
  if (fit() > n) return;
  box.classList.remove("bare");
  fit();
}

/**
 * How much room each target has (html[data-room]): few targets in a tall widget get a chart
 * and figures, many get a line each. The first row of each column has no rule above it. One
 * line tall or three cells wide, the widget is its count (index.html .gl, by data-w and data-h).
 */
let roomWas = "";
function room() {
  const root = document.documentElement;
  const zoom = parseFloat(getComputedStyle(root).zoom) || 1;
  fitPills();
  const list = document.getElementById("targets");
  const items = [...list.children];
  const cols = getComputedStyle(list).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
  items.forEach((li, i) => li.classList.toggle("first", i < cols));
  if (!items.length) return;
  // Measured with the summary on top (tall widgets); with more targets than that leaves room
  // for, they go first and the summary moves to the footer (data-crowded).
  root.dataset.room = "normal";
  root.removeAttribute("data-crowded");
  const foot = document.getElementById("summary");
  const sum = document.getElementById("sum");
  // Rects are in the frame's px; the thresholds in px of the page's own text size (its zoom).
  const tall = (node) => node.getBoundingClientRect().height;
  const free = innerHeight - list.getBoundingClientRect().top - tall(foot) - 22 * zoom;
  const rows = Math.ceil(items.length / cols);
  const per = free / rows / zoom;
  const bare = (free + (tall(sum) ? tall(sum) + 4 * zoom : 0)) / rows / zoom;
  const crowded = per < 54;
  const next = per >= 150 ? "roomy" : (crowded ? bare : per) >= 54 ? "normal" : "tight";
  root.dataset.room = next;
  root.toggleAttribute("data-crowded", crowded);
  // Tight, the name column is 92px wide (index.html); when the row has to take from it, the
  // uptime goes first.
  root.removeAttribute("data-squeezed");
  const nm = next === "tight" && list.querySelector(".nm");
  if (nm) root.toggleAttribute("data-squeezed", nm.getBoundingClientRect().width / zoom < 91.5);
  if (`${next}/${crowded}` !== roomWas) {
    roomWas = `${next}/${crowded}`;
    host.fit();
  }
}
addEventListener("resize", room);
host.onSize(() => requestAnimationFrame(room));

const listOf = (cfg) => (cfg.targets || []).filter((t) => t && t.url);
const optionsOf = (cfg) => Object.assign({ method: "HEAD", slowMs: 1000, notify: true, failAfter: 2 }, cfg, { targets: listOf(cfg) });

/**
 * The last check of each target: this session's or the host's (kept an hour), else the last one
 * in its history; null for a target never checked yet.
 */
function resultsOf(targets, data, history) {
  return targets.map((t) => {
    const r = data?.[t.url];
    if (r) return r;
    const last = history[t.url]?.at(-1);
    return last ? { t: last.t, up: last.up, ms: last.ms, label: last.up ? `${last.ms} ms` : T("failed") } : null;
  });
}

/** "4 min ago" or "2 h ago" for the start of a strip, at `now` (ms). */
function sinceText(t, now) {
  const since = Math.max(1, Math.round((now - t) / 60_000));
  return since >= 120 ? T("hAgo", { n: Math.round(since / 60) }) : T("minAgo", { n: since });
}

/** A target down (or slow) asks for attention on the dashboard, and its pill blinks. */
function presence(targets, results, slowMs) {
  const nameOf = (t) => t.name || hostOf(t.url);
  const down = results.filter((r) => r && !r.up).length;
  const slow = results.filter((r) => r && state(r, slowMs) === "slow").length;
  host.setPresence(down || slow ? "alert" : "normal", {
    level: down ? "error" : "warn",
    reason: down ? T("down", { who: targets.filter((_, i) => results[i] && !results[i].up).map(nameOf).join(", ") }) : T("nSlow", { n: slow }),
  });
}

// What the checks this page heard of turned (down, back up) by its own options, told together
// when its claim is complete: [{ what, url, t, since, item }]. `telling`: the timer that tells them.
let turnedNow = [];
let telling = null;

host.widget({
  source: {
    // The method changes what a check is; each address is a part, shared by every widget that
    // checks it so. Every minute (manifest refresh); a check is shown for an hour, then the
    // history's last one stands in for it.
    key: (c) => c.method || "HEAD",
    each: (c) => listOf(c).map((t) => ({ key: t.url, url: t.url })),
    load: ({ part, config, fetch }) => probe(part, config.method || "HEAD", fetch),
    keep: "1h",
  },
  state: {
    history: {
      default: {},
      // The history of each address was a key of its own (history:<url>); read once, all of
      // this widget's addresses at a time ({ [key]: checks }).
      legacy: (c) => listOf(c).map((t) => `history:${t.url}`),
      migrate: (old) => Object.fromEntries(Object.entries(old || {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k.slice("history:".length), v.slice(-KEEP)])),
    },
    // What was told last of each address: { up, t } (docs/widget-data.md §12.5).
    alerted: { default: {} },
  },
  // The strips' ages ("4 min ago") between checks.
  tick: "minute",
  // A check goes into the history from the page that made it. Every card that shows its address,
  // or its hidden frame while it is on another page (§5.1.4), says by its own options whether it
  // went down or came back; once its claim is complete, one that notifies tells what no other told
  // yet. Not a panel: its card says it.
  onData({ data, part, runner, complete, mode, config, state: st }) {
    const { targets, notify, failAfter, slowMs } = optionsOf(config);
    const check = part != null ? data?.[part] : null;
    const checks = check ? st.history.value[part] || [] : null;
    const next = check && withCheck(checks, check);
    if (next) {
      if (runner && next !== checks) st.history.patch({ [part]: next }).catch(() => {});
      const what = mode !== "panel" && turned(targets.find((t) => t.url === part) || { url: part }, check, next, Math.max(1, Math.min(failAfter, KEEP - 1)));
      if (what) turnedNow.push({ what: what[0], url: part, t: check.t, since: what[2], item: what[1] });
    }
    if (!complete) return;
    // A page that did not check hears of the checks one by one, each "complete" when it had not
    // asked for them: what turns within a second goes together.
    if (notify && turnedNow.length && !telling) {
      telling = setTimeout(() => {
        const told = turnedNow;
        turnedNow = [];
        telling = null;
        claim(st.alerted, told)
          .then((won) => alerts({ down: won.filter((x) => x.what === "down").map((x) => x.item), back: won.filter((x) => x.what === "back").map((x) => x.item) }))
          .catch(() => {});
      }, 1000);
    } else if (!notify) turnedNow = [];
    presence(targets, resultsOf(targets, data, st.history.value), slowMs);
  },
  render({ data, config, state: st, now, changed }) {
    // The minute tick: only the strips' ages.
    if (changed.every((c) => c === "now" || c === "status")) {
      for (const node of document.querySelectorAll("[data-t]")) node.textContent = sinceText(Number(node.dataset.t), now.getTime());
      return;
    }
    draw(optionsOf(config), data, st.history.value, now.getTime());
  },
  glance({ data, config, state: st }) {
    const { targets, slowMs } = optionsOf(config);
    if (!targets.length) return null;
    const results = resultsOf(targets, data, st.history.value);
    const checked = results.filter(Boolean);
    const upCount = checked.filter((r) => r.up).length;
    const down = checked.length - upCount;
    const slow = checked.filter((r) => state(r, slowMs) === "slow").length;
    const timed = checked.filter((r) => r.up && r.ms != null);
    const avg = timed.length ? Math.round(timed.reduce((a, r) => a + r.ms, 0) / timed.length) : null;
    // The glance feeds the tray and pills; the widget draws its own small sizes (.gl).
    return {
      text: `${upCount}/${targets.length}`,
      sub: [down ? T("nDown", { n: down }) : T("allUpShort"), avg != null && T("avg", { ms: ms(avg) })].filter(Boolean).join(" · "),
      level: down ? "error" : slow ? "warn" : "ok",
      emoji: down ? "🔴" : "🟢",
    };
  },
});

/** The targets with their last checks and histories, at `now` (ms). */
function draw({ targets, slowMs }, data, history, now) {
  // A target not checked yet counts as neither up nor down.
  const results = resultsOf(targets, data, history).map((r) => r || { up: true, pending: true, label: "…" });
  const histories = targets.map((t) => history[t.url] || []);
  const checkedAt = Math.max(0, ...results.filter((r) => !r.pending).map((r) => r.t || 0));

  const nameOf = (t) => t.name || hostOf(t.url);
  const stateOf = (i) => (results[i].pending ? "" : state(results[i], slowMs));
  document.getElementById("targets").replaceChildren(
    ...targets.map((t, i) => {
      const r = results[i];
      const checks = histories[i];
      const uptime = checks.length ? (checks.filter((c) => c.up).length / checks.length) * 100 : null;
      const li = el("li", stateOf(i));
      li.title = r.detail || (r.status ? `HTTP ${r.status}` : "");
      const name = el("div", "nm", el("b", "", nameOf(t)), el("span", "", t.url.replace(/^https?:\/\//, "")));
      const pill = el("span", `pill ${stateOf(i)}`, r.label);
      const up = el("small", "up", uptime != null ? pct(uptime) : "–");
      up.title = T("upIn", { n: checks.filter((c) => c.up).length, total: checks.length });
      const since = checks.length ? el("span", "", sinceText(checks[0].t, now)) : el("span", "", T("now"));
      if (checks.length) since.dataset.t = checks[0].t;
      const ax = el("div", "ax", since, el("span", "", T("now")));
      li.append(el("span", `dot ${r.up ? "" : "down"}`), name, el("div", "side", up, pill), strip(checks, slowMs), ax, figures(checks));
      return li;
    }),
  );
  const upCount = results.filter((r) => r.up && !r.pending).length;
  const timed = results.filter((r) => r.up && r.ms != null);
  const avg = timed.length ? Math.round(timed.reduce((a, r) => a + r.ms, 0) / timed.length) : null;
  const down = results.filter((r) => !r.up).length;
  const slow = results.filter((_, i) => stateOf(i) === "slow").length;
  const all = histories.flat();
  const uptime = all.length ? (all.filter((c) => c.up).length / all.length) * 100 : null;
  document.body.className = down ? "down" : slow ? "slow" : "";

  // What is wrong, by name when it is one or two targets.
  const which = (s) => {
    const n = targets.filter((_, i) => stateOf(i) === s);
    return n.length <= 2 ? n.map(nameOf).join(", ") : T("targets", { n: n.length });
  };
  const what = !targets.length ? T("none") : down ? T("down", { who: which("down") }) : slow ? T("slow", { who: which("slow") }) : T("allUp");
  const count = () => el("span", "count", el("b", "", `${upCount}/${targets.length}`), el("small", "", T("up")));

  // One line tall or three cells wide (index.html .gl): the count, a square or a pill per
  // target, and the average.
  const tip = (i) => `${nameOf(targets[i])} · ${results[i].label}`;
  const dots = el("span", "dots", ...targets.map((_, i) => Object.assign(el("i", stateOf(i)), { title: tip(i) })));
  // The squares are a block: up to 6 a row, rows of even length.
  dots.style.setProperty("--c", String(Math.ceil(targets.length / Math.ceil(targets.length / 6)) || 1));
  // Pills, the worst first, so those left out for want of room (fitPills) are healthy ones.
  const rank = (i) => ({ down: 0, slow: 1 })[stateOf(i)] ?? 2;
  const order = targets.map((_, i) => i).sort((a, b) => rank(a) - rank(b));
  const pills = el("span", "pills", ...order.map((i) => Object.assign(
    el("span", stateOf(i), el("i", `dot ${stateOf(i)}`), nameOf(targets[i]), spark(histories[i], slowMs), el("b", "", results[i].label)),
    { title: tip(i) },
  )), el("span", "more"));
  document.getElementById("gl").replaceChildren(
    el("span", "sdot"),
    count(),
    el("span", "marks", dots, pills),
    el("span", "avg", avg != null ? T("avg", { ms: ms(avg) }) : what),
  );

  // Tall: the summary on top.
  const stat = (label, value, cls) => el("div", cls, el("span", "", label), el("b", "", value));
  const slowest = timed.length ? timed.reduce((a, r) => (r.ms > a.ms ? r : a)) : null;
  const failed = all.filter((c) => !c.up).length;
  document.getElementById("sum").replaceChildren(
    el("span", "sdot"),
    el("div", "lead", count(), el("div", "what", what)),
    el(
      "div",
      "stats",
      // Latency as it is now (the pills' figures); the per-target figures are over the history.
      // Filtered: a stat with no figure (every target down) would show as "false".
      ...[
        avg != null && stat(T("latency"), ms(avg)),
        slowest && targets.length > 1 && stat(T("slowest", { name: nameOf(targets[results.indexOf(slowest)]) }), ms(slowest.ms), "wide"),
        stat(T("failedChecks"), num(failed), `wide ${failed ? "bad" : ""}`),
        uptime != null && stat(T("uptime"), pct(uptime)),
      ].filter(Boolean),
    ),
  );

  presence(targets, results.map((r) => (r.pending ? null : r)), slowMs);
  document.getElementById("sumL").textContent = targets.length
    ? [T("upOf", { n: upCount, total: targets.length }), avg != null && T("avg", { ms: ms(avg) })].filter(Boolean).join(" · ")
    : T("howTo");
  document.getElementById("sumR").textContent = targets.length && checkedAt ? T("checked", { time: clock(checkedAt) }) : "";
  room();
}
