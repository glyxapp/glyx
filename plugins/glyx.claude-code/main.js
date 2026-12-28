// Claude Code's sessions, as the host reads them from what Glyx's hooks wrote down
// (svc/ai_usage/claude_hooks.rs): a list with those that wait for the user first, the same in one
// line for the pill, and a notification when it becomes the user's turn.
const STR = {
  why: { en: "Claude Code can tell Glyx when a session asks for you or is done.", vi: "Claude Code có thể báo cho Glyx khi một phiên cần bạn hoặc đã xong." },
  connect: { en: "Connect", vi: "Kết nối" },
  confirming: { en: "Waiting for confirmation…", vi: "Đang chờ xác nhận…" },
  setupShort: { en: "Not connected to Claude Code", vi: "Chưa kết nối với Claude Code" },
  none: { en: "No session yet. One shows here from its next prompt.", vi: "Chưa có phiên nào. Phiên sẽ hiện ở đây từ câu lệnh kế tiếp." },
  noneShort: { en: "No session", vi: "Không có phiên nào" },
  working: { en: "Working", vi: "Đang làm" },
  permission: { en: "Asks for permission", vi: "Đang xin quyền" },
  question: { en: "Has a question", vi: "Đang hỏi bạn" },
  failed: { en: "Stopped on an error", vi: "Dừng vì lỗi" },
  done: { en: "Done", vi: "Đã xong" },
  quiet: { en: "Quiet", vi: "Đang im" },
  more: { en: "{n} more", vi: "thêm {n} phiên" },
  now: { en: "now", vi: "vừa xong" },
  m: { en: "{n} min", vi: "{n} phút" },
  h: { en: "{n} h", vi: "{n} giờ" },
  someProject: { en: "Claude Code", vi: "Claude Code" },
  open: { en: "Go back to Claude Code to answer.", vi: "Quay lại Claude Code để trả lời." },
  failedBody: { en: "Claude Code could not finish the request.", vi: "Claude Code không hoàn thành được yêu cầu." },
  doneBody: { en: "Worked for {t}.", vi: "Đã làm trong {t}." },
};
const T = host.strings(STR);
const { el } = host;
const $ = (id) => document.getElementById(id);

/** The order of the list: who waits for the user, then who works, then the rest. */
const RANK = { permission: 0, question: 0, failed: 1, working: 2, done: 3, quiet: 4 };
const ICON = { permission: "✋", question: "💬", failed: "⚠️", working: "✳️", done: "✅", quiet: "💤" };
/** "long" of notifyDone: seconds between the prompt and the end. */
const LONG = 60;
/** What happened longer ago is not news: Glyx was closed, or the widget was just added. */
const NEWS = 60;

const name = (s) => s.project || T("someProject");
const sorted = (list) => [...list].sort((a, b) => (RANK[a.state] ?? 9) - (RANK[b.state] ?? 9) || b.at - a.at);

/** "now", "5 min", "2 h", from seconds. */
function span(secs) {
  const m = Math.floor(secs / 60);
  return m < 1 ? T("now") : m < 60 ? T("m", { n: m }) : T("h", { n: Math.floor(m / 60) });
}

function draw(data, now) {
  const list = sorted(data.sessions);
  $("setup").hidden = data.on;
  $("none").hidden = !data.on || !!list.length;
  $("list").hidden = !data.on || !list.length;
  $("why").textContent = T("why");
  $("on").textContent = T("connect");
  $("none").textContent = T("none");
  $("list").replaceChildren(...list.map((s) => {
    const li = el("li", "", el("i", "dot"), el("span", "proj", name(s)), el("span", "what", T(s.state)), el("span", "ago", span(now / 1000 - s.at)));
    li.dataset.s = s.state;
    return li;
  }));
}

/** The pill: the session that matters most, how many more, and what the smart pill goes by. */
function glanceOf(data, now) {
  if (!data) return null;
  if (!data.on) return { emoji: "✳️", text: "–", sub: T("setupShort"), stage: "none" };
  const list = sorted(data.sessions);
  const s = list[0];
  if (!s) return { emoji: "✳️", text: "–", sub: T("noneShort"), stage: "none" };
  const asks = s.state === "permission" || s.state === "question";
  const fresh = now / 1000 - s.at < 10 * 60;
  return {
    emoji: ICON[s.state],
    text: asks || s.state === "failed" ? "!" : s.state === "done" ? "✓" : String(list.filter((x) => x.state === s.state).length),
    sub: `${T(s.state)}\n${name(s)}${list.length > 1 ? ` · ${T("more", { n: list.length - 1 })}` : ""}`,
    level: s.state === "failed" ? "error" : asks ? "warn" : "ok",
    stage: asks || (s.state === "failed" && fresh) ? "alert" : s.state === "working" ? "now" : s.state === "done" && fresh ? "soon" : "idle",
  };
}

/**
 * The notifications a reading brings: [title, body] for each session that changed since `was`.
 * `began`: when each session started working, by id, kept here between readings.
 */
function news(was, data, config, now, began) {
  const before = new Map((was?.sessions || []).map((s) => [s.id, s]));
  const out = [];
  for (const s of data.sessions) {
    const old = before.get(s.id);
    if (s.state === "working" && !(old?.state === "permission" || old?.state === "question")) began.set(s.id, s.at);
    if (!was || (old && old.state === s.state && old.at === s.at) || now / 1000 - s.at > NEWS) continue;
    const title = `${name(s)}: ${T(s.state)}`;
    if (s.state === "permission" || s.state === "question") config.notifyAsk !== false && out.push([title, T("open")]);
    else if (s.state === "failed") config.notifyAsk !== false && out.push([title, T("failedBody")]);
    else if (s.state === "done") {
      const secs = began.has(s.id) ? s.at - began.get(s.id) : 0;
      if (config.notifyDone === "always" || ((config.notifyDone ?? "long") === "long" && secs >= LONG)) out.push([title, secs >= LONG ? T("doneBody", { t: span(secs) }) : ""]);
    }
  }
  return out;
}

const began = new Map();
const widget = host.widget({
  source: { load: () => host.claudeSessions.status(), shared: true },
  tick: "minute",
  render({ data, now }) {
    if (!data) return;
    draw(data, +now);
    // The smallest cards show one line and no button: the ⋯ menu connects too.
    host.actions.update("on", { hidden: data.on });
    host.actions.update("off", { hidden: !data.on });
  },
  glance: ({ data, now }) => glanceOf(data, +now),
  // From the widget's one runner, so two pages of it do not say it twice.
  onData({ data, prev, config, runner }) {
    if (!data) return;
    const said = news(prev, data, config, Date.now(), began);
    if (runner) for (const [title, body] of said) host.notify(title, body);
  },
});

async function setup(on) {
  $("on").disabled = true;
  $("on").textContent = T("confirming");
  try {
    await host.claudeSessions.setup({ on });
  } catch (err) {
    host.setStatus("error", err.message);
  } finally {
    $("on").disabled = false;
    $("on").textContent = T("connect");
    host.refresh();
  }
}
$("on").addEventListener("click", () => setup(true));
host.actions.on("on", () => setup(true));
host.actions.on("off", () => setup(false));
