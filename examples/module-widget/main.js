// Reading log: an example of a plugin written as ES modules (docs/sdk-kit.md §5).
//
// - The SDK comes as a module: `import { host } from "/_sdk/glyx-sdk.mjs"` (it loads the same
//   SDK a <script> would, and hands out its `host`). Types: glyx-sdk.d.ts, for an editor that
//   reads JSDoc.
// - The books are a table (manifest state "books", docs/data-tables.md): the host checks each
//   row, Settings › Data opens them and saves them as CSV; `book: Dế Mèn, 120` from the command
//   palette adds one.
// - Numbers and dates by host.format; the chart by GlyxCharts (/_sdk/glyx-charts.js), in the
//   theme's colours.
import { host } from "/_sdk/glyx-sdk.mjs";
import { monthsOf, parseBook } from "./book.js";

const T = host.strings({
  books: { en: "Books this year", vi: "Sách năm nay" },
  pages: { en: "Pages", vi: "Số trang" },
  all: { en: "{n} in all", vi: "Tất cả {n}" },
  last: { en: "Last: {title}", vi: "Gần nhất: {title}" },
  perMonth: { en: "Pages read", vi: "Số trang đã đọc" },
  how: { en: "Title, then pages: Dế Mèn, 120", vi: "Tên sách, rồi số trang: Dế Mèn, 120" },
  added: { en: "Logged {title}", vi: "Đã ghi {title}" },
});
const $ = (id) => document.getElementById(id);
let chart = null;

const widget = host.widget({
  state: { books: { default: {} } },
  tick: "hour",
  render({ state, now }) {
    const rows = state.books.rows;
    const year = String(now.getFullYear());
    const thisYear = state.books.query({ where: { done: { prefix: year } }, orderBy: "-done" });
    const pages = thisYear.rows.reduce((n, b) => n + b.pages, 0);
    $("booksL").textContent = T("books");
    $("books").textContent = host.format.number(thisYear.total);
    $("booksS").textContent = thisYear.rows[0] ? T("last", { title: thisYear.rows[0].title }) : T("all", { n: host.format.number(rows.length) });
    $("pagesL").textContent = T("pages");
    $("pages").textContent = host.format.number(pages);
    $("pagesS").textContent = T("all", { n: host.format.number(rows.reduce((n, b) => n + b.pages, 0)) });
    const months = monthsOf(thisYear.rows, year);
    const opts = {
      labels: months.map((m) => host.format.date(`${m.month}-01`, { style: "long" }).replace(/^\d+\s*/, "")),
      values: months.map((m) => m.pages),
      name: T("perMonth"),
      color: "var(--accent)",
      format: (v) => host.format.number(v, { digits: 0 }),
      height: 140,
    };
    if (chart) chart.update(opts);
    else chart = GlyxCharts.bars($("chart"), opts);
  },
});

host.commands.on("add", async ({ text }) => {
  const book = parseBook(text, host.format.parseNumber);
  if (!book) return { ok: false, say: T("how") };
  try {
    await widget.state.books.insert({ ...book, done: new Date().toISOString().slice(0, 10) });
  } catch (e) {
    return { ok: false, say: String(e.message).replace(/^rows\[0\]\./, "") };
  }
  return { say: T("added", { title: book.title }) };
});
