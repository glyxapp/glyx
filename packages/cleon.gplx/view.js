// A question as the card and the screen show it, and the icons. Loaded after core.js; the only
// global is GplxView.
const GplxView = (() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    q: { en: "Question {n}", vi: "Câu {n}" },
    critical: { en: "Critical", vi: "Điểm liệt" },
    criticalTip: { en: "A wrong answer to it fails the test, whatever the score", vi: "Trả lời sai câu này là trượt, dù được bao nhiêu điểm" },
    ch: { en: "Chapter {r}", vi: "Chương {r}" },
    right: { en: "Right", vi: "Đúng" },
    wrongIs: { en: "Wrong: the answer is {k}", vi: "Sai: đáp án đúng là {k}" },
    none: { en: "Not answered: the answer is {k}", vi: "Chưa trả lời: đáp án đúng là {k}" },
    answer: { en: "The answer is {k}", vi: "Đáp án đúng là {k}" },
    // The pictures have no description of their own yet (data.js): said so, rather than a name
    // that sounds like one.
    pic: { en: "Picture of question {n}, not described yet", vi: "Hình của câu {n}, chưa có mô tả" },
  });

  const PATHS = {
    moto: "M2.5 16.5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M15.5 16.5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M5.5 16.5h6.5l3.5-7H10M15.5 9.5l3 7M15.5 9.5l-1.2-3h2.7M7 12h4",
    trike: "M2.7 17a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0 -4.6 0M16.7 17a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0 -4.6 0M2.5 8.5h8.5v5.5H2.5zM11 14h4.5l2.2-6h2.3M14 8h3.5M7.3 17h9.4",
    truck: "M2.5 6.5h11v9.5h-11zM13.5 9.5h4l3 3.5V16h-7zM4.7 17.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0M15.2 17.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0",
    lorry: "M1.5 6h13v10h-13zM14.5 9h3.5l3 3.5V16h-6.5zM2.9 17.6a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M6.700000000000001 17.6a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M16.4 17.6a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0",
    bus: "M4 5h16a1.5 1.5 0 0 1 1.5 1.5V16h-19V6.5A1.5 1.5 0 0 1 4 5zM2.5 11h19M7 5v6M12 5v6M17 5v6M5.4 17.6a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M15.4 17.6a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0",
    trailer: "M1.5 14.5V12l1.8-3.5h5l2 3.5v2.5zM10.3 13.5h2.2M12.5 8.5h9.5v6h-9.5zM3.0 16a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0M6.800000000000001 16a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0M15.7 16a1.5 1.5 0 1 0 3.0 0a1.5 1.5 0 1 0 -3.0 0",
    car: "M5 16.5h14M6.5 16.5V19M17.5 16.5V19M4.5 16.5v-4l2-5.2A1.5 1.5 0 0 1 7.9 6.3h8.2a1.5 1.5 0 0 1 1.4 1l2 5.2v4M4.5 12.5h15M7.5 14.5h.01M16.5 14.5h.01",
    alert: "M12 4 21 19.5H3zM12 10v4.2M12 17h.01",
    x: "M6 6l12 12M18 6 6 18",
    check: "M4.5 12.5 9.5 17.5 19.5 7",
    bookmark: "M6.5 3.5h11v17L12 16.5l-5.5 4z",
    dot: "M12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z",
    list: "M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
    shuffle: "M3.5 7.5h3.2c2 0 3.2 1 4.3 2.8l2 3.4c1.1 1.8 2.3 2.8 4.3 2.8h3.2M17 13.5l3.5 3-3.5 3M3.5 16.5h3.2c1.4 0 2.4-.5 3.3-1.5M14 8.9c.9-.9 1.8-1.4 3.3-1.4h3.2M17 4.5l3.5 3-3.5 3",
    play: "M8 5.5v13l10.5-6.5z",
    down: "M7 10l5 5 5-5",
    left: "M14.5 6 8.5 12l6 6",
    right: "M9.5 6l6 6-6 6",
    clock: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM12 7.5V12l3 2",
    image: "M4.5 5.5h15v13h-15zM4.5 15l4-4 4 4 2.5-2.5 4.5 4.5M15 9.5h.01",
    search: "M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM16 16l4 4",
    book: "M4.5 5.5c2.5-1 5-1 7.5.5 2.5-1.5 5-1.5 7.5-.5v13c-2.5-1-5-1-7.5.5-2.5-1.5-5-1.5-7.5-.5zM12 6v13",
    redo: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
    more: "M5.5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2zM12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2zM18.5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z",
  };
  /** An icon of PATHS as an <svg>, line drawn at 1.8 as the shell's (index.html svg.i). */
  function icon(name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "i");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", PATHS[name] || "");
    svg.append(p);
    return svg;
  }

  /**
   * Question n for licence `c`. `mode`:
   *   "study": choices to click; once `pick` is set, the right one green and a wrong pick red.
   *     With `reveal`, the right one shows before anything is picked.
   *   "exam": the pick filled, and changed by another click; nothing said of right or wrong.
   *   "review": as study once answered; no pick is a wrong one, the right one shown.
   * `onPick(k)` hears a click on choice k (1-based). `head` adds elements to the head (a mark);
   * `label` replaces "Question n" (a test's "Question 3/30"); `quiet` leaves out the critical
   * chip, which the real test does not show.
   */
  function question(n, { c, mode = "study", pick = null, reveal = false, onPick = null, head = [], card = false, label = null, quiet = false } = {}) {
    const q = Gplx.question(n);
    const crit = c && Gplx.isCritical(c, n);
    const shown = mode === "review" || (mode === "study" && (pick != null || reveal));
    const chapter = Gplx.chapters()[q.chapter - 1];
    const top = el("div", "q-head", el("span", "q-num", label || T("q", { n })));
    if (crit && !quiet) {
      const chip = el("span", "g-chip crit", icon("alert"), T("critical"));
      chip.title = T("criticalTip");
      top.append(chip);
    }
    // The questions, their choices and the chapters are in Vietnamese whatever the UI's language,
    // so a screen reader reads them with a Vietnamese voice (WCAG 3.1.2).
    const ch = el("span", "q-ch", `${T("ch", { r: Gplx.ROMAN[q.chapter] })} · `, el("span", "", chapter.title));
    ch.lastChild.lang = "vi";
    ch.title = chapter.title;
    top.append(ch, ...head);
    const text = el("p", "q-text", q.text);
    text.lang = "vi";
    const parts = [top, text];
    if (q.img) {
      const img = el("img", "q-img");
      img.src = q.img.src;
      img.width = q.img.w;
      img.height = q.img.h;
      img.alt = T("pic", { n });
      img.decoding = "async";
      // Twice the size it has on the book's page: shown a little smaller, so a sign stays a sign.
      if (!card) img.style.maxWidth = `min(100%, ${Math.round(q.img.w * 0.85)}px)`;
      else img.dataset.keep = "1"; // the first to go from a card too small for it all
      parts.push(img);
    }
    const ol = el("ol", "choices");
    ol.lang = "vi";
    q.choices.forEach((text, i) => {
      const k = i + 1;
      const mark = el("span", "mark");
      const b = el("button", "ch", el("span", "k", k), el("span", "", text), mark);
      b.type = "button";
      b.dataset.k = k;
      // Found again after a redraw, so the focus stays on it (host.ui.keepFocus).
      b.dataset.key = `pick-${k}`;
      if (mode === "exam") {
        if (pick === k) b.classList.add("picked");
        b.setAttribute("aria-pressed", String(pick === k));
      } else if (shown) {
        b.disabled = true;
        if (k === q.right) {
          b.classList.add("right");
          mark.append(icon("check"));
        } else if (k === pick) {
          b.classList.add("wrong");
          mark.append(icon("x"));
        }
      }
      if (onPick && !b.disabled) b.addEventListener("click", () => onPick(k));
      ol.append(el("li", "", b));
    });
    parts.push(ol);
    if (shown) {
      const [line, cls] = said(n, pick, mode);
      // Not a live region: one made with its text already in it is not read. The screen says
      // the answer with host.ui.announce when it is given.
      parts.push(el("div", `verdict-line ${cls}`, line));
    }
    const box = el("article", "q", ...parts);
    box.dataset.n = n;
    return box;
  }

  /** What is said of an answer, and its tone: [line, "ok" | "bad"]. */
  function said(n, pick, mode = "study") {
    const q = Gplx.question(n);
    if (pick == null) return mode === "review" ? [T("none", { k: q.right }), "bad"] : [T("answer", { k: q.right }), "ok"];
    if (pick === q.right) return [T("right"), "ok"];
    return [T("wrongIs", { k: q.right }), "bad"];
  }

  /** The time left or taken, as m:ss. */
  const clock = (secs) => `${Math.floor(Math.max(0, secs) / 60)}:${String(Math.floor(Math.max(0, secs) % 60)).padStart(2, "0")}`;

  return { icon, question, clock, said };
})();
