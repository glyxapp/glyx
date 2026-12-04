// node --test test/sdk/glyx.notes-editor.test.mjs
// Notes 0.3's pure parts, with no DOM: the editor's colouring (md.js tokens, fences, overlay),
// find (foldMap, findAll, excerpt), the info panel's and the list's facts (outline, taskStats,
// tagsOf, linksOf, summary, stats, moveDone, groupOf), ~~strike~~, and every formatting transform
// of fmt.js as the one edit it makes.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const DIR = "../../plugins/glyx.notes/";
const ctx = vm.createContext({ Intl, console, Date });
for (const f of ["md.js", "fmt.js"]) vm.runInContext(read(`${DIR}${f}`), ctx, { filename: f });
const Md = vm.runInContext("NotesMd", ctx);
const Fmt = vm.runInContext("NotesFmt", ctx);
const plain = (v) => JSON.parse(JSON.stringify(v));
/** `v` with edit `e` applied. */
const apply = (v, e) => (e ? v.slice(0, e.a) + e.text + v.slice(e.b) : v);
/** A transform on `v` with the selection marked by | (caret) or « » (a range): the new text with its selection marked the same way. */
function run(name, marked, opt) {
  let v = marked;
  let s;
  let e;
  if (v.includes("«")) {
    s = v.indexOf("«");
    v = v.replace("«", "");
    e = v.indexOf("»");
    v = v.replace("»", "");
  } else {
    s = e = v.indexOf("|");
    v = v.replace("|", "");
  }
  const r = Fmt[name](v, s, e, opt);
  if (!r) return null;
  const out = apply(v, r);
  const [a, b] = r.sel;
  return a === b ? `${out.slice(0, a)}|${out.slice(a)}` : `${out.slice(0, a)}«${out.slice(a, b)}»${out.slice(b)}`;
}

test("Notes editor: tokens are lossless, cut only at ASCII marks, never inside a letter", () => {
  const parts = ["#", "##", " ", "-", "*", "_", "~~", "`", "[", "]", "(", ")", "[ ]", "[x]", ">", "1.", "https://a.b/c#d", "#tag", "#việt", "Việt", "Việt", "ằ", "😀", "👨‍👩‍👧", "日本", "**", "\t", "C#", "#1", "a", "đ"];
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  for (let i = 0; i < 5000; i++) {
    const line = Array.from({ length: 1 + rnd(12) }, () => parts[rnd(parts.length)]).join(rnd(3) ? "" : " ");
    for (const c of [0, 1, 2]) {
      const { toks } = Md.tokens(line, c);
      assert.equal(toks.map((t) => t[1]).join(""), line, line);
      // No token starts with an accent or a joiner, nor ends inside a pair.
      for (const [, t] of toks) {
        assert.ok(!/^[\p{M}‍️]/u.test(t), `${JSON.stringify(t)} in ${JSON.stringify(line)}`);
        assert.ok(!/[\ud800-\udbff]$/.test(t), `${JSON.stringify(t)} in ${JSON.stringify(line)}`);
      }
    }
  }
});

test("Notes editor: each line kind and mark has its class", () => {
  const t = (l, c) => plain(Md.tokens(l, c));
  assert.deepEqual(t("# Head"), { cls: "h1", toks: [["mk", "# "], ["", "Head"]] });
  assert.equal(t("#### Deep").cls, "h3");
  assert.equal(t("#NoSpace").cls, "");
  assert.deepEqual(t("#NoSpace").toks, [["tag", "#NoSpace"]]);
  assert.deepEqual(t("- [x] done **it**"), { cls: "task done", toks: [["tmk", "- "], ["cb", "[x]"], ["", " "], ["tx", "done "], ["tx mk", "**"], ["tx b", "it"], ["tx mk", "**"]] });
  assert.equal(t("- [ ] open").cls, "task");
  assert.deepEqual(t("  - item"), { cls: "ul", toks: [["", "  "], ["bul", "-"], ["", " item"]] });
  assert.deepEqual(t("12. twelve").toks, [["num", "12."], ["", " twelve"]]);
  assert.equal(t("12. twelve").cls, "ol");
  assert.equal(t("> quoted").cls, "quote");
  assert.equal(t("---").cls, "hr");
  assert.deepEqual(t("a ~~gone~~ `x` _i_"), { cls: "", toks: [["", "a "], ["mk", "~~"], ["s", "gone"], ["mk", "~~"], ["", " "], ["mk", "`"], ["code", "x"], ["mk", "`"], ["", " "], ["mk", "_"], ["i", "i"], ["mk", "_"]] });
  assert.deepEqual(t("[docs](https://x.y/z) and https://a.b."), { cls: "", toks: [["mk", "[", "https://x.y/z"], ["lk", "docs", "https://x.y/z"], ["mk", "](", "https://x.y/z"], ["url", "https://x.y/z", "https://x.y/z"], ["mk", ")", "https://x.y/z"], ["", " and "], ["lk", "https://a.b", "https://a.b"], ["", "."]] });
  // Tags need a letter; C# and an address's #part are none.
  assert.deepEqual(t("C# #1 #việt https://a.b/#frag").toks, [["", "C# #1 "], ["tag", "#việt"], ["", " "], ["lk", "https://a.b/#frag", "https://a.b/#frag"]]);
  // Fences: their own lines are marks, what is inside them is code, with nothing coloured in it.
  assert.deepEqual(plain(Md.fences(["a", "```js", "**x**", "```", "b", "```", "open"])), [0, 1, 2, 1, 0, 1, 2]);
  assert.deepEqual(t("**x** #t", 2), { cls: "fence", toks: [["", "**x** #t"]] });
  assert.deepEqual(t("```js", 1), { cls: "fmk", toks: [["mk", "```js"]] });
  assert.deepEqual(t("", 0), { cls: "", toks: [] });
});

test("Notes editor: a done task's marks stay faint, and italic (_x_ and *x*) is drawn slanted", () => {
  // Both italics are one class, on any line kind, a done task's too.
  for (const l of ["_it_", "*it*", "- _it_", "- [x] _it_", "# _it_"]) assert.ok(Md.tokens(l).toks.some(([c, s]) => /\bi\b/.test(c) && s === "it"), l);
  // The screen's styles are a file of their own, which a card never reads (main.js loadScreen).
  const css = read(`${DIR}screen.css`);
  const rule = (sel) => {
    const i = css.indexOf(`${sel}{`);
    assert.ok(i >= 0, sel);
    return { at: i, body: css.slice(i + sel.length + 1, css.indexOf("}", i)) };
  };
  // A done task's text is dim and struck; its ** _ ~~ ` marks are as faint as on any line (a rule
  // after it, as specific): they were dim like the words, so read as typed text.
  const done = rule(".l.done .tx");
  const marks = rule(".l.done .tx.mk");
  assert.ok(marks.at > done.at);
  assert.match(marks.body, /color:var\(--faint\)/);
  assert.match(rule(".l .mk,.l .tmk").body, /color:var\(--faint\)/);
  // Italic: the mirror may draw a slant from upright letters (Segoe UI Variable has none, and
  // with no synthesis, or an angle given, Chromium draws it upright), the field never; the probe
  // asks for the very style the rule sets.
  assert.match(rule(".sc .ed .ed-mir").body, /^font-synthesis:style$/);
  assert.ok(rule(".sc .ed .ed-mir").at > css.indexOf("font-synthesis:none"));
  assert.match(rule("html[data-oblique] .ed-mir .i").body, /^font-style:oblique$/);
  assert.match(read(`${DIR}editor.js`), /b\.style\.fontStyle = "oblique";/);
});

test("Notes editor: find's overlay cuts at its hits, never inside a letter", () => {
  const toks = Md.tokens("ab **Việt** cd").toks;
  // A hit that ends between e and its accents is taken on to the end of the letter.
  const out = plain(Md.overlay(toks, 100, [[103, 108, "hit"]]));
  assert.equal(out.map((p) => p[1]).join(""), "ab **Việt** cd");
  const hit = out.filter((p) => p[3] === "hit").map((p) => p[1]).join("");
  assert.equal(hit, "**Việ");
  assert.deepEqual(out.find((p) => p[1].startsWith("Vi")).slice(0, 1), ["b"]);
  // The current hit wins over a hit, the composition over both.
  const r = plain(Md.overlay([["", "abcdef"]], 0, [[0, 6, "hit"], [1, 3, "cur"], [2, 4, "comp"]]));
  assert.deepEqual(r.map((p) => [p[1], p[3]]), [["a", "hit"], ["b", "cur"], ["c", "comp"], ["d", "comp"], ["ef", "hit"]]);
  // An emoji with joiners stays whole.
  const fam = "x👨‍👩‍👧y";
  const e = plain(Md.overlay([["", fam]], 0, [[1, 3, "hit"]]));
  assert.equal(e.find((p) => p[3] === "hit")[1], "👨‍👩‍👧");
});

test("Notes editor: find folds accents unless asked for them, maps every hit back to the note", () => {
  const text = "Việt viet VIỆT Việt đi Đi di";
  const hits = (q, o) => plain(Md.findAll(text, q, o)).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(hits("viet"), ["Việt", "viet", "VIỆT", "Việt"]);
  // With accents of its own, the query matches them exactly (precomposed or not).
  assert.deepEqual(hits("Việt"), ["Việt", "VIỆT", "Việt"]);
  assert.deepEqual(hits("Việt", { matchCase: true }), ["Việt", "Việt"]);
  assert.deepEqual(hits("di"), ["đi", "Đi", "di"]);
  assert.deepEqual(hits("đi"), ["đi", "Đi"]);
  assert.deepEqual(hits("VIET", { matchCase: true }), ["VIỆT"]);
  // Whole words: a letter (Vietnamese ones too) on either side is no edge.
  assert.deepEqual(plain(Md.findAll("an ăn bàn an", "an", { word: true })), [[0, 2], [3, 5], [10, 12]]);
  assert.deepEqual(plain(Md.findAll("an ăn bàn an", "ăn", { word: true })), [[3, 5]]);
  assert.deepEqual(plain(Md.findAll("xviệt việt", "việt", { word: true })), [[6, 10]]);
  // Each offset is the start or end of a letter in the note.
  for (const [a, b] of Md.findAll(text, "e")) {
    assert.ok(!/^\p{M}/u.test(text.slice(a)), String(a));
    assert.ok(!/^\p{M}/u.test(text.slice(b)), String(b));
  }
  assert.equal(Md.findAll("aaaa".repeat(400), "a").length, 1000);
  assert.deepEqual(plain(Md.findAll("", "a")), []);
  assert.deepEqual(plain(Md.findAll("abc", "")), []);
  const ex = plain(Md.excerpt(`${"word ".repeat(20)}then đồ ăn here`, "do an"));
  assert.ok(ex.s.startsWith("…"));
  assert.deepEqual(ex.marks.map(([a, b]) => ex.s.slice(a, b)), ["đồ", "ăn"]);
  assert.deepEqual(plain(Md.excerpt("nothing", "zzz")), { s: "", marks: [] });
});

test("Notes editor: outline, tasks, tags, links, stats and the list's summary", () => {
  const text = "# Plan\nIntro line with #Work and C# and #1\n## Steps\n- [x] one #work\n- [ ] two `#code`\n  - [x] two.a\n```\n# not a heading\n- [ ] not a task #nope\n```\n### Last\nhttps://a.b/x#frag and [docs](https://d.e/f) and https://a.b/x#frag.";
  assert.deepEqual(plain(Md.outline(text)), [{ level: 1, line: 0, text: "Plan" }, { level: 2, line: 2, text: "Steps" }, { level: 3, line: 10, text: "Last" }]);
  assert.deepEqual(plain(Md.taskStats(text)), { done: 2, total: 3 });
  assert.deepEqual(plain(Md.tagsOf(text)), ["Work"]);
  assert.deepEqual(plain(Md.tagsOf("#Heading and #việt #Viet #viet")), ["Heading", "việt"]);
  assert.deepEqual(plain(Md.linksOf(text)), [{ url: "https://a.b/x#frag", text: "https://a.b/x#frag" }, { url: "https://d.e/f", text: "docs" }]);
  assert.deepEqual(plain(Md.summary(text)), { snip: "Intro line with #Work and C# and #1", tasks: [2, 3], tags: ["Work"] });
  assert.deepEqual(plain(Md.summary("only a head")), {});
  assert.equal(Md.summary(`h\n${"x".repeat(300)}`).snip.length, 60);
  assert.deepEqual(plain(Md.summary(`h\n${Array.from({ length: 8 }, (_, i) => `#t${"x".repeat(40)}${i}`).join(" ")}`).tags.map((t) => t.length)), [32, 32, 32]);
  assert.deepEqual(plain(Md.stats("one two\n\nthree")), { words: 3, chars: 14, lines: 2, minutes: 1 });
  assert.deepEqual(plain(Md.stats("")), { words: 0, chars: 0, lines: 0, minutes: 0 });
});

test("Notes editor: done tasks move to the end of their list, nesting and order kept, as one edit", () => {
  const text = "# T\n- [x] a\n  - [ ] a1\n- [ ] b\n- [x] c\n  - [x] c1\n  - [ ] c2\n- [ ] d\n\n- [x] other\n- [ ] list";
  const all = apply(text, Md.moveDone(text));
  assert.equal(all, "# T\n- [ ] b\n- [ ] d\n- [x] a\n  - [ ] a1\n- [x] c\n  - [ ] c2\n  - [x] c1\n\n- [ ] list\n- [x] other");
  // Only the list the caret is in.
  const one = apply(text, Md.moveDone(text, 10));
  assert.equal(one, "# T\n- [x] a\n  - [ ] a1\n- [ ] b\n- [x] c\n  - [x] c1\n  - [ ] c2\n- [ ] d\n\n- [ ] list\n- [x] other");
  assert.equal(Md.moveDone("- [ ] a\n- [x] b"), null);
  // Ticking one box changes one character.
  assert.deepEqual(plain(Md.toggleTaskAt("x\n  - [ ] y", 1)), { a: 7, b: 8, text: "x" });
  assert.deepEqual(plain(Md.toggleTaskAt("- [X] y", 0)), { a: 3, b: 4, text: " " });
  assert.equal(Md.toggleTaskAt("plain", 0), null);
});

test("Notes editor: the list's groups follow calendar days in the time zone", () => {
  const tz = "Asia/Ho_Chi_Minh"; // UTC+7
  const now = Date.UTC(2026, 10, 11, 2); // 09:00 on 11 Nov there
  const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h, m);
  assert.equal(Md.groupOf(at(10, 17, 0), now, tz), "today"); // 00:00 on the 11th
  assert.equal(Md.groupOf(at(10, 16, 59), now, tz), "yesterday"); // 23:59 on the 10th
  assert.equal(Md.groupOf(at(9, 17), now, tz), "yesterday");
  assert.equal(Md.groupOf(at(9, 16), now, tz), "week");
  assert.equal(Md.groupOf(at(4, 2), now, tz), "week"); // 7 days
  assert.equal(Md.groupOf(at(3, 2), now, tz), "month");
  assert.equal(Md.groupOf(Date.UTC(2026, 9, 12, 2), now, tz), "month"); // 30 days
  assert.equal(Md.groupOf(Date.UTC(2026, 9, 11, 2), now, tz), "m:2026-10");
  assert.equal(Md.groupOf(Date.UTC(2025, 11, 31, 18), now, tz), "m:2026-01");
  assert.equal(Md.groupOf(now + 3600e3, now, tz), "today");
});

test("Notes editor: ~~strike~~ in the preview's tokens and the plain line; heads without it unchanged", () => {
  assert.deepEqual(plain(Md.inline("a ~~b~~ c")), [{ t: "text", s: "a " }, { t: "s", kids: [{ t: "text", s: "b" }] }, { t: "text", s: " c" }]);
  assert.equal(Md.headOf("~~old~~ plan"), "old plan");
  for (const [text, head] of [["# Shopping\n- milk", "Shopping"], ["  - [ ] **eggs** _now_", "eggs now"], ["```\ncode\n```\nafter", "code"], ["---\n> quoted [link](https://x.y)", "quoted link"], ["snake_case_name", "snake_case_name"]]) {
    assert.equal(Md.headOf(text), head, text);
  }
});

test("Notes editor: bold, italic, strike and code wrap the selection or the word, and come off again", () => {
  assert.equal(run("wrap", "- «milk»", { mark: "**" }), "- **«milk»**");
  assert.equal(run("wrap", "- **«milk»**", { mark: "**" }), "- «milk»");
  assert.equal(run("wrap", "- «**milk**»", { mark: "**" }), "- «milk»");
  assert.equal(run("wrap", "hel|lo world", { mark: "_" }), "_hel|lo_ world");
  assert.equal(run("wrap", "_hel|lo_ world", { mark: "_" }), "hel|lo world");
  assert.equal(run("wrap", "a | b", { mark: "~~" }), "a ~~|~~ b");
  assert.equal(run("wrap", "a ~~|~~ b", { mark: "~~" }), "a | b");
  // Spaces stay outside the marks.
  assert.equal(run("wrap", "a« word »b", { mark: "`" }), "a `«word»` b");
  // Line by line, the marks of a heading or a list item outside the pair.
  assert.equal(run("wrap", "«one\n- two\n# three»", { mark: "**" }), "«**one**\n- **two**\n# **three**»");
  assert.equal(run("wrap", "«**one**\n- **two**»", { mark: "**" }), "«one\n- two»");
  assert.equal(Fmt.wrap("x".repeat(20000), 0, 0, { mark: "**" }), null);
});

test("Notes editor: headings, lists and ticks over the selected lines", () => {
  assert.equal(run("heading", "ab|c", { level: 2 }), "## ab|c");
  assert.equal(run("heading", "## ab|c", { level: 2 }), "ab|c");
  assert.equal(run("heading", "# ab|c", { level: 3 }), "### ab|c");
  assert.equal(run("heading", "### ab|c", { level: 0 }), "ab|c");
  assert.equal(run("heading", "«a\n\nb»", { level: 1 }), "«# a\n\n# b»");
  assert.equal(run("list", "«a\nb\n\nc»", { kind: "ol" }), "«1. a\n2. b\n\n3. c»");
  assert.equal(run("list", "«- a\n- b»", { kind: "ul" }), "«a\nb»");
  assert.equal(run("list", "«- a\n1. b»", { kind: "task" }), "«- [ ] a\n- [ ] b»");
  assert.equal(run("list", "|", { kind: "task" }), "- [ ] |");
  assert.equal(run("list", "  wo|rd", { kind: "ul" }), "  - wo|rd");
  assert.equal(run("done", "«- [ ] a\n- [x] b\nc»"), "«- [x] a\n- [x] b\n- [ ] c»");
  assert.equal(run("done", "«- [x] a\n- [x] b»"), "«- [ ] a\n- [ ] b»");
  assert.equal(run("done", "- [ ] t|ask"), "- [x] t|ask");
});

test("Notes editor: indent, outdent, link, rule, date, duplicate and move", () => {
  assert.equal(run("indent", "«- a\n- b»"), "«  - a\n  - b»");
  assert.equal(run("indent", "a|b"), "  a|b");
  assert.equal(run("outdent", "«  - a\n- b»"), "«- a\n- b»");
  assert.equal(run("outdent", "a|"), null);
  assert.equal(run("outdent", " \tx|"), "\tx|");
  assert.equal(run("link", "see «this»"), "see [this](|)");
  assert.equal(run("link", "«https://x.y»"), "[|](https://x.y)");
  assert.equal(run("link", "a|b"), "a[|]()b");
  assert.equal(run("link", "«a\nb»"), null);
  assert.equal(run("rule", "ab|c"), "abc\n\n---\n|");
  assert.equal(run("rule", "a\n|\nb"), "a\n---\n|b");
  assert.equal(run("rule", "a\n|"), "a\n---\n|");
  assert.equal(run("stamp", "a«b»c", { str: "11 Nov 2026, 09:00" }), "a11 Nov 2026, 09:00|c");
  assert.equal(run("duplicate", "a\nb|"), "a\nb\nb|");
  assert.equal(run("move", "a\nb|\nc", { dir: -1 }), "b|\na\nc");
  assert.equal(run("move", "a\nb|\nc", { dir: 1 }), "a\nc\nb|");
  assert.equal(run("move", "a|\nb", { dir: -1 }), null);
  assert.equal(run("move", "a\nb|", { dir: 1 }), null);
  // A note that starts with an empty line: the caret at 0 is on it, and the line under it moves above it.
  assert.equal(run("duplicate", "|\nb"), "\n|\nb");
  assert.equal(run("move", "\nb|", { dir: -1 }), "b|\n");
  assert.equal(Fmt.stamp("x".repeat(19999), 0, 0, { str: "ab" }), null);
  assert.ok(Fmt.stamp("x".repeat(19999), 0, 0, { str: "ab", max: Infinity }));
});


test("Notes editor: replace all is one edit, the caret kept by the words around it", () => {
  const v = "a x b x c";
  const e = Fmt.replaceAll(v, [[2, 3], [6, 7]], "yy", { caret: 8 });
  assert.equal(apply(v, e), "a yy b yy c");
  assert.deepEqual(plain(e.sel), [10, 10]);
  assert.deepEqual(plain(Fmt.replaceAll(v, [[2, 3]], "", { caret: 3 }).sel), [2, 2]);
  assert.equal(Fmt.replaceAll(v, [], "z"), null);
});
