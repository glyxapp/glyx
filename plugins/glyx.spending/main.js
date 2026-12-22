// Spending: a small book of what you spend (and earn), kept as a state the host holds (manifest
// state "entries", like To-do's list): every widget with the same book name, and the command
// palette's "chi …", write to it on the host one change at a time. An entry is typed as it is said,
// "35k phở", "1,2tr tiền điện", "+15tr lương"; its category is guessed from its words, or named
// with #. Nothing leaves this computer.
let entries = [];
let cfg = { book: "default", budget: null, monthStart: 1 };

const STR = {
  ph: { en: "35k pho, 1.2m electricity, +15m salary", vi: "35k phở, 1,2tr tiền điện, +15tr lương" },
  spent: { en: "Spent this month", vi: "Đã chi tháng này" },
  ofBudget: { en: "of {b}", vi: "/ {b}" },
  left: { en: "{v} left", vi: "còn {v}" },
  over: { en: "{v} over", vi: "vượt {v}" },
  today: { en: "Today {v}", vi: "Hôm nay {v}" },
  income: { en: "In {v}", vi: "Thu {v}" },
  perDay: { en: "{v} a day left", vi: "{v}/ngày cho những ngày còn lại" },
  empty: { en: "Nothing yet. Type what you spent above: 35k pho", vi: "Chưa có khoản nào. Gõ khoản chi ở trên: 35k phở" },
  howTo: { en: "Start with an amount: 35k, 1.2m, 150000, or +15m for money in", vi: "Bắt đầu bằng số tiền: 35k, 1,2tr, 150000, hoặc +15tr cho khoản thu" },
  added: { en: "{v} · {cat}", vi: "{v} · {cat}" },
  deleted: { en: "Entry deleted", vi: "Đã xoá khoản" },
  undo: { en: "Undo", vi: "Hoàn tác" },
  delete: { en: "Delete", vi: "Xoá" },
  notOpen: { en: "The book is not open yet", vi: "Sổ chưa mở" },
  todayW: { en: "today", vi: "hôm nay" },
  yesterday: { en: "yesterday", vi: "hôm qua" },
};
const T = host.strings(STR);
const el = host.el;

// ---- Categories ----

/** Each category: its emoji, its name, and the words or phrases (without accents, by commas) that put an entry in it. */
const CATS = {
  food: { emoji: "🍜", name: { en: "Food", vi: "Ăn uống" }, words: "an, an sang, an trua, an toi, pho, com, bun, mien, chao, banh, banh mi, lau, nuong, cafe, ca phe, caphe, coffee, tra da, tra sua, trasua, bia, nhau, tiec, food, lunch, dinner, breakfast, snack, highlands, phuc long, starbucks, kfc, lotteria, jollibee, pizza, grabfood, shopeefood, baemin, sieu thi, di cho, rau, thit, trai cay" },
  transport: { emoji: "🛵", name: { en: "Getting around", vi: "Đi lại" }, words: "xang, do xang, grab, be bike, be car, gojek, xanh sm, taxi, bus, xe buyt, ve tau, may bay, ve may bay, gui xe, vetc, phi duong, do xe, sua xe, rua xe, uber, parking, fuel, petrol, flight, train" },
  bills: { emoji: "💡", name: { en: "Bills", vi: "Hoá đơn" }, words: "dien, tien dien, nuoc, tien nuoc, internet, wifi, net, cuoc mang, dien thoai, cuoc dien thoai, 4g, 5g, gas, thue nha, tien nha, tien phong, chung cu, phi quan ly, truyen hinh, fpt, viettel, vnpt, netflix, spotify, youtube, icloud, google one, chatgpt, claude, rent, bill, electricity, water, phone" },
  shopping: { emoji: "🛍️", name: { en: "Shopping", vi: "Mua sắm" }, words: "mua, ao, quan ao, quan jean, giay, dep, tui, shopee, lazada, tiki, tiktok shop, my pham, son, kem duong, laptop, tai nghe, do gia dung, clothes, shoes" },
  fun: { emoji: "🎬", name: { en: "Fun", vi: "Giải trí" }, words: "phim, xem phim, cgv, lotte, cinema, game, steam, karaoke, du lich, khach san, homestay, concert, the thao, gym, bong da, movie, travel, hotel" },
  health: { emoji: "💊", name: { en: "Health", vi: "Sức khoẻ" }, words: "thuoc, kham, kham benh, benh vien, nha khoa, rang, bao hiem, vitamin, pharmacy, doctor, medicine" },
  learning: { emoji: "📚", name: { en: "Learning", vi: "Học tập" }, words: "sach, hoc, hoc phi, khoa hoc, ielts, toeic, course, book, udemy, coursera, lop" },
  family: { emoji: "🏠", name: { en: "Family, gifts", vi: "Gia đình, quà" }, words: "qua, mung, dam cuoi, sinh nhat, hieu, li xi, ly xi, bo me, tien sua, bim, gift, wedding" },
  other: { emoji: "📦", name: { en: "Other", vi: "Khác" }, words: "" },
  income: { emoji: "💰", name: { en: "Money in", vi: "Khoản thu" }, words: "" },
};
const catName = (id) => host.t(CATS[id]?.name || CATS.other.name);

/** "Phở bò" → "pho bo": what category words are matched against. */
const plainText = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase();

/** The category of a note: a #tag that names one, else the category of the longest phrase in it. */
function guessCat(note) {
  const t = plainText(note);
  const tag = /#([a-z]+)/.exec(t)?.[1];
  if (tag) {
    const hit = Object.keys(CATS).find((id) => id.startsWith(tag) || plainText(host.t(CATS[id].name)).replace(/[^a-z]/g, "").startsWith(tag));
    if (hit) return hit;
  }
  // The note's words between spaces, so a phrase matches whole words only ("phi duong" in "phi
  // duong cao toc", never "phi" alone in "hoc phi"). The longest phrase found wins, so "hoc phi"
  // (learning) beats "phi duong"'s neighbours and "tien dien" (bills) beats "dien".
  const line = ` ${t.replace(/#[a-z]+/g, " ").split(/[^a-z0-9]+/).filter(Boolean).join(" ")} `;
  let best = null;
  for (const [id, c] of Object.entries(CATS)) {
    if (!c.words) continue;
    for (const phrase of c.words.split(",").map((w) => w.trim()).filter(Boolean)) {
      if (line.includes(` ${phrase} `) && (!best || phrase.length > best.len)) best = { id, len: phrase.length };
    }
  }
  if (best) return best.id;
  return "other";
}

// ---- Reading what is typed ----

/**
 * "35k phở", "1,2tr tiền điện", "1tr2 cafe", "150.000 grab", "+15tr lương", "phở 35k":
 * `{ amount, income, note, cat }`, amount in đồng; null when no amount is in it.
 */
function parseEntry(text) {
  const s = String(text ?? "").trim();
  // An amount: a sign, digits with . or , groups or a decimal, then a unit: k, nghìn/ngàn, tr/triệu/m, tỷ/b.
  // A unit of one letter touches its digits ("5 m vải 200k" is 200k, not 5 million); a word may
  // stand apart ("35 nghìn"). Of the numbers in the line the amount is the first with a unit
  // ("2 bát phở 70k" was 2 ₫), else the first of a thousand or more, else the first.
  const re = /(^|\s)([+-]?)(\d+(?:[.,]\d+)*)(?:(?:(k|m|b)|\s*(nghìn|nghin|ngàn|ngan|tr|triệu|trieu|tỷ|ty))(\d{1,3})?)?(?=\s|$)/gi;
  const all = [...s.matchAll(re)].map((x) => Object.assign([x[0], x[1], x[2], x[3], x[4] || x[5], x[6]], { index: x.index }));
  const m = all.find((x) => x[4]) || all.find((x) => Number(x[3].replace(/[.,]/g, "")) >= 1000) || all[0];
  if (!m) return null;
  const unit = (m[4] || "").toLowerCase();
  const mult = /^(k|nghìn|nghin|ngàn|ngan)$/.test(unit) ? 1e3 : /^(tr|triệu|trieu|m)$/.test(unit) ? 1e6 : /^(tỷ|ty|b)$/.test(unit) ? 1e9 : 1;
  let digits = m[3];
  let n;
  if (mult === 1) {
    // No unit: a whole number of đồng, its groups by . or , ("150.000").
    n = Number(digits.replace(/[.,]/g, ""));
  } else {
    // With a unit: "1,2tr" and "1.2m" are decimals; "1tr2" is 1.2 million.
    n = Number(digits.replace(",", "."));
    if (m[5]) n += Number(`0.${m[5]}`);
  }
  if (!Number.isFinite(n) || n <= 0) return null;
  const amount = Math.round(n * mult);
  const note = (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
  const income = m[2] === "+";
  return { amount, income, note, cat: income ? "income" : guessCat(note) };
}

// ---- Dates ----

/** The parts of a time in the user's zone: { y, m, d } (m 1-12). */
function ymd(t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month, d: p.day };
}
const dayKey = (t) => {
  const { y, m, d } = ymd(t);
  return y * 10000 + m * 100 + d;
};
/**
 * The month `t` is in, starting on day `start`: `{ from, to }` as day keys (to excluded), and how
 * many days it has and are left including today.
 */
function monthOf(t, start = 1) {
  const { y, m, d } = ymd(t);
  let sy = y;
  let sm = m;
  if (d < start) (sm -= 1), sm < 1 && ((sm = 12), (sy -= 1));
  let ey = sy;
  let em = sm + 1;
  if (em > 12) (em = 1), (ey += 1);
  const from = sy * 10000 + sm * 100 + start;
  const to = ey * 10000 + em * 100 + start;
  const days = Math.round((Date.UTC(ey, em - 1, start) - Date.UTC(sy, sm - 1, start)) / 864e5);
  const left = Math.round((Date.UTC(ey, em - 1, start) - Date.UTC(y, m - 1, d)) / 864e5);
  return { from, to, days, left };
}

// ---- Sums ----

/** This month's spending, income, today, by category (largest first), and against the budget. */
function summary(list, conf, now = Date.now()) {
  const mo = monthOf(now, Math.min(28, Math.max(1, Math.round(Number(conf.monthStart) || 1))));
  const today = dayKey(now);
  let spent = 0;
  let income = 0;
  let todaySpent = 0;
  const byCat = {};
  for (const e of list) {
    const k = dayKey(e.at);
    if (k < mo.from || k >= mo.to) continue;
    if (e.income) {
      income += e.amount;
      continue;
    }
    spent += e.amount;
    if (k === today) todaySpent += e.amount;
    byCat[e.cat || "other"] = (byCat[e.cat || "other"] || 0) + e.amount;
  }
  const budget = Number(conf.budget) > 0 ? Number(conf.budget) : null;
  return {
    spent,
    income,
    today: todaySpent,
    cats: Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([id, v]) => ({ id, v, share: spent ? v / spent : 0 })),
    budget,
    left: budget != null ? budget - spent : null,
    perDay: budget != null && mo.left > 0 ? Math.max(0, budget - spent) / mo.left : null,
    month: mo,
  };
}

// ---- Words ----

/** Đồng the way they are said: "35k", "1,2tr", "15tr", "1,25 tỷ"; full when `full`. */
function vnd(v, { full = false } = {}) {
  const n = Math.round(v);
  const nf = (x, d) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: d }).format(x);
  if (full) return `${nf(n, 0)} ₫`;
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e9) return `${sign}${nf(a / 1e9, 2)} ${host.t({ en: "B", vi: "tỷ" })}`;
  if (a >= 1e6) return `${sign}${nf(a / 1e6, a >= 1e8 ? 0 : 1)}${host.t({ en: "M", vi: "tr" })}`;
  if (a >= 1e3) return `${sign}${nf(a / 1e3, a >= 1e5 ? 0 : 1)}k`;
  return `${sign}${nf(a, 0)}₫`;
}
/** "today", "yesterday", "Mon 23/11". */
function dayText(t, now = Date.now()) {
  const k = dayKey(t);
  if (k === dayKey(now)) return T("todayW");
  if (k === dayKey(now - 864e5)) return T("yesterday");
  const { m, d } = ymd(t);
  const wd = new Intl.DateTimeFormat(host.locale, { weekday: host.t({ en: "short", vi: "narrow" }), timeZone: host.timeZone }).format(t);
  return `${wd} ${host.t({ en: `${m}/${d}`, vi: `${d}/${m}` })}`;
}

// ---- Writing ----

function write(ops) {
  return w.state.entries ? w.state.entries.ops(ops) : Promise.reject(new Error(T("notOpen")));
}

/** A new entry at the top of the book from a typed line; resolves with it once saved. Throws when the line has no amount. */
function add(text) {
  const p = parseEntry(text);
  if (!p) throw new Error(T("howTo"));
  const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), amount: p.amount, income: p.income, note: p.note.slice(0, 120), cat: p.cat };
  return write([{ op: "insert", item, at: "start" }]).then(() => item);
}

function remove(id) {
  const before = entries;
  const i = before.findIndex((e) => e.id === id);
  if (i < 0) return;
  write([{ op: "remove", ids: [id] }]).catch(() => {});
  host.toast(T("deleted"), { action: T("undo") }).then((undo) => {
    if (undo) write([{ op: "insert", item: before[i], at: i === 0 ? "start" : { after: before[i - 1].id } }]).catch(() => {});
  });
}

host.items.on("delete", remove);
// "Add spending" (manifest.contributes.commands), from the palette: "chi 35k phở".
host.commands?.on("add", async ({ text }) => {
  const item = await add(text);
  return { say: T("added", { v: (item.income ? "+" : "") + vnd(item.amount), cat: catName(item.cat) }) };
});

// ---- Drawing ----

const COLORS = { food: "#e0a82e", transport: "#7aa2f7", bills: "#bb9af7", shopping: "#f7768e", fun: "#2ac3de", health: "#7fd18b", learning: "#ff9e64", family: "#e879b9", other: "var(--faint)" };

function draw(now = Date.now()) {
  const s = summary(entries, cfg, now);
  document.getElementById("spent").textContent = vnd(s.spent);
  document.getElementById("spent").title = vnd(s.spent, { full: true });
  document.getElementById("lbl").textContent = T("spent");
  document.getElementById("of").textContent = s.budget != null ? T("ofBudget", { b: vnd(s.budget) }) : "";
  const bar = document.getElementById("bud");
  bar.hidden = s.budget == null;
  if (s.budget != null) {
    const p = Math.min(1, s.spent / s.budget);
    bar.firstElementChild.style.width = `${(p * 100).toFixed(1)}%`;
    // Spent ahead of the month's days: amber; over: red.
    const gone = 1 - s.month.left / s.month.days;
    bar.className = `bud ${s.left < 0 ? "over" : p > gone + 0.1 ? "ahead" : ""}`;
  }
  const facts = [T("today", { v: vnd(s.today) })];
  if (s.left != null) facts.push(s.left >= 0 ? T("left", { v: vnd(s.left) }) : T("over", { v: vnd(-s.left) }));
  if (s.income) facts.push(T("income", { v: vnd(s.income) }));
  document.getElementById("facts").textContent = facts.join(" · ");
  document.getElementById("facts").title = s.perDay != null ? T("perDay", { v: vnd(s.perDay) }) : "";

  document.getElementById("cats").replaceChildren(...s.cats.map((c) => {
    const li = el("li", "", el("span", "ce", CATS[c.id]?.emoji || "📦"), el("span", "cn", catName(c.id)));
    const b = el("span", "cb", el("i"));
    b.firstChild.style.width = `${(c.share * 100).toFixed(1)}%`;
    b.firstChild.style.background = COLORS[c.id] || "var(--accent)";
    li.append(b, el("b", "", vnd(c.v)));
    li.title = `${catName(c.id)}: ${vnd(c.v, { full: true })} (${Math.round(c.share * 100)}%)`;
    return li;
  }));

  const list = document.getElementById("rows");
  list.replaceChildren(...entries.slice(0, 40).map((e) => {
    const li = el("li", e.income ? "in" : "");
    li.dataset.item = e.id;
    li.dataset.copy = `${e.income ? "+" : ""}${vnd(e.amount)} ${e.note}`.trim();
    const del = el("button", "del", "×");
    del.type = "button";
    del.setAttribute("aria-label", T("delete"));
    del.addEventListener("click", () => remove(e.id));
    li.append(el("span", "ce", CATS[e.cat]?.emoji || "📦"), el("span", "nt", e.note || catName(e.cat), el("small", "", dayText(e.at, now))), el("b", "", `${e.income ? "+" : "−"}${vnd(e.amount)}`), del);
    li.title = `${vnd(e.amount, { full: true })} · ${catName(e.cat)} · ${new Intl.DateTimeFormat(host.locale, { dateStyle: "medium", timeStyle: "short", timeZone: host.timeZone }).format(e.at)}`;
    return li;
  }));
  list.dataset.empty = T("empty");
  document.body.classList.toggle("none", !entries.length);
}

/** The tray and pills: spent this month, and today's and what is left of the budget. */
function glanceOf(list, conf) {
  const s = summary(list, conf);
  const text = vnd(s.spent).replace(/\s/g, "").slice(0, 5);
  return {
    emoji: "💸",
    text,
    sub: [T("today", { v: vnd(s.today) }), s.left != null ? (s.left >= 0 ? T("left", { v: vnd(s.left) }) : T("over", { v: vnd(-s.left) })) : ""].filter(Boolean).join("\n"),
    ...(s.budget ? { progress: Math.min(100, (s.spent / s.budget) * 100), level: s.left < 0 ? "error" : "ok" } : {}),
  };
}

const input = document.getElementById("input");
input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const text = input.value.trim();
  if (!text) return;
  let saving;
  try {
    saving = add(text);
  } catch (err) {
    input.setCustomValidity?.(err.message);
    input.title = err.message;
    input.classList.add("bad");
    return;
  }
  input.value = "";
  saving.catch(() => {
    if (!input.value) input.value = text;
  });
});
input.addEventListener("input", () => {
  input.classList.remove("bad");
  input.title = "";
  // What the line will be saved as, under the box.
  const p = parseEntry(input.value);
  document.getElementById("preview").textContent = p ? `${p.income ? "+" : "−"}${vnd(p.amount, { full: true })} · ${CATS[p.cat].emoji} ${catName(p.cat)}` : "";
});

host.setHeader?.({ refresh: false });
const w = host.widget({
  state: {
    entries: { key: (c) => `spend:${String(c.book || "default").trim()}`, default: [], atOf: (e) => e?.at ?? null },
  },
  // Today and the month roll over.
  tick: "hour",
  glance: ({ state, config }) => glanceOf(state.entries.value || [], config),
  render({ state, config, first }) {
    entries = state.entries.value || [];
    cfg = Object.assign(cfg, config);
    if (first) input.placeholder = T("ph");
    draw();
  },
});
