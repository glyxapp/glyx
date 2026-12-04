// What Reading log works out, apart from the page (a module of its own, so a test imports it).

/** The pages of each month of `year` (twelve, empty ones too), from books with a `done` date. */
export function monthsOf(books, year) {
  const out = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, "0")}`, pages: 0 }));
  for (const b of books) {
    const m = /^(\d{4})-(\d{2})/.exec(b.done || "");
    if (m && m[1] === String(year)) out[Number(m[2]) - 1].pages += b.pages || 0;
  }
  return out;
}

/** "Dế Mèn, 120" or "Dế Mèn 120 trang" as { title, pages }; null when it is not one. */
export function parseBook(text, parseNumber) {
  const m = /^(.*?)[,;\s]+([\d.,]+)\s*(trang|pages?|p)?\s*$/i.exec(String(text).trim());
  if (!m || !m[1].trim()) return null;
  const pages = parseNumber(m[2]);
  return pages > 0 ? { title: m[1].trim(), pages: Math.round(pages) } : null;
}
