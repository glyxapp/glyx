// Makes base/<lang>.tsv, the full word lists of the Vocabulary packs, from the sources fetch.mjs
// downloads (tools/vocab/sources, not committed). The rows have the columns of the hand-written
// lists next to this file; build.mjs reads both, and a hand-written row takes the place of the
// base row of the same word. Run it again after fetch.mjs or after editing vi-extra/<lang>.tsv:
//
//     node tools/vocab/import.mjs
//
// Where each column comes from:
//   en  words and levels: CEFR-J 1.5 (A1–B2) and Octanove C1/C2; IPA: ipa-dict en_US;
//       Vietnamese and an example: vi.wiktionary (wiktextract).
//   zh  words, levels, pinyin, part of speech, measure word, English: complete-hsk-vocabulary
//       (HSK 3.0, CC-CEDICT); Vietnamese: CVDICT; Hán Việt: hanviet-pinyin-wordlist, Unihan.
//   ja  words, levels, readings, English: open-anki-jlpt-decks (tanos.co.uk lists); Vietnamese:
//       vi.wiktionary where it has the word; Hán Việt: as zh, through Unihan's old forms.
// vi-extra/<lang>.tsv (key, vi, by) gives a Vietnamese meaning the dictionaries lack, translated
// by hand or by a model (named in `by`), and wins over theirs. Keys as build.mjs matches rows:
// en `word/pos`, zh `simplified|pinyin` (no spaces, lower case), ja `word|reading`.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "sources");
const OUT = path.join(HERE, "base");
const src = (rel) => path.join(SRC, rel);
const read = (rel) => fs.readFileSync(src(rel), "utf8").replace(/^\uFEFF/, "").normalize("NFC");

/** Rows of a CSV text (quoted cells may hold commas and doubled quotes). */
function csv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Extra Vietnamese meanings: key -> vi. */
function extra(lang) {
  const file = path.join(HERE, "vi-extra", `${lang}.tsv`);
  if (!fs.existsSync(file)) return new Map();
  const lines = fs.readFileSync(file, "utf8").normalize("NFC").split(/\r?\n/).slice(1);
  return new Map(lines.map((l) => l.split("\t")).filter((c) => c[0] && c[1]).map((c) => [c[0].trim(), c[1].trim()]));
}

/** Short meanings: the senses' first glosses, without tags, cross-references and repeats. */
function gloss(list, skip, max = 60) {
  const parts = [];
  for (let g of list) {
    g = g.replace(/\s+/g, " ").trim().replace(/[.。]+$/, "").replace(/^\([^()]*\)\s*/, "");
    if (!g || skip.test(g)) continue;
    for (let p of g.split(/;\s*/)) {
      p = p.trim();
      if (p && /^\p{Lu}\p{Ll}/u.test(p)) p = p[0].toLowerCase() + p.slice(1);
      if (p && !parts.includes(p)) parts.push(p);
    }
  }
  let out = "";
  for (const p of parts) {
    const next = out ? `${out}; ${p}` : p;
    if (out && next.length > max) break;
    out = next;
  }
  return out.length > max * 1.5 ? out.slice(0, out.lastIndexOf(" ", max)) + "…" : out;
}
const SKIP_VI = /^(như |xem |viết tắt|dạng |số nhiều|quá khứ|phân từ|biến thể|cũng viết|họ [A-ZĐ]|tên riêng)/i;
const SKIP_EN = /^(variant of|old variant|see |surname |CL:|abbr\. |also written|used in |\(Tw\))/i;

const tsvCell = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();
function writeTsv(lang, head, rows) {
  fs.mkdirSync(OUT, { recursive: true });
  const text = [head.join("\t"), ...rows.map((r) => head.map((h) => tsvCell(r[h])).join("\t"))].join("\n") + "\n";
  fs.writeFileSync(path.join(OUT, `${lang}.tsv`), text);
}
const stat = (lang, rows, cols) => console.log(`${lang}: ${rows.length} words; ${cols.map((c) => `${rows.filter((r) => r[c]).length} with ${c}`).join(", ")}`);

// ---- vi.wiktionary ----

const WIKI_POS = { noun: "n", verb: "v", adj: "adj", adv: "adv", prep: "prep", conj: "conj", pron: "pron", intj: "intj", num: "num", det: "det", article: "det", particle: "part", phrase: "phr" };
/** English word and part of speech -> { vi, example }; Japanese word -> Vietnamese words. */
const wikiEn = new Map();
const wikiJa = new Map();
{
  const lines = readline.createInterface({ input: fs.createReadStream(src("wiktionary/vi-extract.jsonl.gz")).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  const addJa = (word, vi) => {
    if (!word || !vi) return;
    if (!wikiJa.has(word)) wikiJa.set(word, []);
    if (!wikiJa.get(word).includes(vi)) wikiJa.get(word).push(vi);
  };
  for await (const line of lines) {
    if (!line.includes('"lang_code": "en"') && !line.includes('"lang_code": "ja"')) continue;
    const d = JSON.parse(line.normalize("NFC"));
    if (d.lang_code === "en" && WIKI_POS[d.pos]) {
      const key = `${d.word}\t${WIKI_POS[d.pos]}`;
      if (wikiEn.has(key)) continue;
      const vi = gloss((d.senses || []).map((s) => s.glosses?.[0] || ""), SKIP_VI);
      const ex = (d.senses || []).flatMap((s) => s.examples || []).find((x) => x.translation && x.text.split(/\s+/).length >= 3 && x.text.length <= 70 && x.text.toLowerCase().includes(d.word.toLowerCase()));
      if (vi) wikiEn.set(key, { vi, example: ex ? { s: ex.text.trim(), vi: ex.translation.trim() } : null });
    } else if (d.lang_code === "vi" && d.pos !== "name") {
      // A Vietnamese word whose translations name a Japanese one: that is its meaning in Vietnamese.
      for (const t of d.translations || []) if (t.lang_code === "ja") addJa(t.word?.trim(), d.word);
    } else if (d.lang_code === "ja" && d.pos !== "name" && d.pos !== "romanization") {
      addJa(d.word, gloss((d.senses || []).map((s) => s.glosses?.[0] || ""), SKIP_VI));
    }
  }
}

// ---- Hán Việt ----

const hanviet = new Map();
for (const [ch, hv, py] of csv(read("hanviet/hanviet.csv")).slice(1)) {
  const reading = (hv.match(/'([^']+)'/) || [])[1];
  if (!reading) continue;
  if (!hanviet.has(ch)) hanviet.set(ch, []);
  hanviet.get(ch).push({ reading, pinyin: py.toLowerCase().replace("u:", "v") });
}
const variants = new Map();
const kVietnamese = new Map();
const cp = (u) => String.fromCodePoint(parseInt(u.slice(2), 16));
for (const line of read("unihan/x/Unihan_Variants.txt").split("\n")) {
  const [u, field, value] = line.split("\t");
  if (!u.startsWith("U+") || !["kTraditionalVariant", "kJapaneseOldVariant", "kSemanticVariant", "kZVariant"].includes(field)) continue;
  const ch = cp(u);
  if (!variants.has(ch)) variants.set(ch, []);
  for (const v of value.trim().split(/\s+/)) variants.get(ch).push(cp(v.split("<")[0]));
}
for (const line of read("unihan/x/Unihan_Readings.txt").split("\n")) {
  const [u, field, value] = line.split("\t");
  if (u.startsWith("U+") && field === "kVietnamese") kVietnamese.set(cp(u), value.trim().split(/\s+/)[0]);
}
/** The Hán Việt reading of character `ch` (said `pinyin`, numbered, when known), or "". */
function hv(ch, pinyin) {
  for (const c of [ch, ...(variants.get(ch) || [])]) {
    const rows = hanviet.get(c);
    if (!rows) continue;
    return ((pinyin && rows.find((r) => r.pinyin === pinyin)) || rows[0]).reading;
  }
  return kVietnamese.get(ch) || "";
}
const HAN = /\p{Script=Han}/u;

// ---- English ----
{
  const POS = { noun: "n", verb: "v", adjective: "adj", adverb: "adv", pronoun: "pron", preposition: "prep", determiner: "det", conjunction: "conj", number: "num", interjection: "intj", "modal auxiliary": "aux", "be-verb": "v", "do-verb": "v", "have-verb": "v", "infinitive-to": "part", vern: "v" };
  const ipa = new Map();
  for (const line of read("ipa/en_US.txt").split("\n")) {
    const [w, p] = line.split("\t");
    if (w && p && !ipa.has(w)) ipa.set(w, p.split(",")[0].trim());
  }
  const more = extra("en");
  const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];
  const rows = new Map();
  for (const file of ["cefrj/cefrj-vocabulary-profile-1.5.csv", "cefrj/octanove-vocabulary-profile-c1c2-1.0.csv"]) {
    for (const [head, pos0, level] of csv(read(file)).slice(1)) {
      const word = head.split("/")[0].trim();
      const pos = POS[pos0?.trim()];
      if (!word || !pos || !LEVELS.includes(level)) continue;
      const key = `${word}/${pos}`;
      if (rows.has(key) && LEVELS.indexOf(rows.get(key).level) <= LEVELS.indexOf(level)) continue;
      const w = wikiEn.get(`${word}\t${pos === "aux" ? "v" : pos}`) || wikiEn.get(`${word.toLowerCase()}\t${pos}`);
      rows.set(key, {
        word, pos, level, ipa: ipa.get(word.toLowerCase()) || "",
        vi: more.get(key) || w?.vi || "",
        example: w?.example?.s || "", example_vi: w?.example?.vi || "",
      });
    }
  }
  const list = [...rows.values()].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  writeTsv("en", ["word", "pos", "level", "emoji", "ipa", "vi", "en", "example", "example_vi"], list);
  stat("en", list, ["vi", "ipa", "example"]);
}

// ---- Chinese ----
{
  const POS = { n: "n", nr: "n", ns: "n", nt: "n", nz: "n", t: "n", s: "n", f: "n", v: "v", vd: "v", vn: "v", a: "adj", ad: "adj", an: "adj", b: "adj", d: "adv", r: "pron", m: "num", q: "mw", p: "prep", c: "conj", u: "part", y: "part", e: "intj", o: "intj", i: "phr", l: "phr" };
  const cvdict = new Map();
  for (const line of read("cvdict/CVDICT.u8").split("\n")) {
    const m = line.match(/^(\S+) (\S+) \[([^\]]+)\] \/(.*)\/\s*$/);
    if (!m) continue;
    if (!cvdict.has(m[2])) cvdict.set(m[2], []);
    cvdict.get(m[2]).push({ pinyin: m[3].toLowerCase().replace(/u:/g, "v").replace(/\s+/g, " "), glosses: m[4].split("/") });
  }
  const more = extra("zh");
  // Each character's readings, without tones: 着 -> zhao, zhe, zhuo.
  const plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/v/g, "u");
  const readings = new Map([["儿", new Set(["r", "er"])]]);
  for (const [w, list] of cvdict) {
    if ([...w].length !== 1) continue;
    if (!readings.has(w)) readings.set(w, new Set());
    for (const d of list) readings.get(w).add(plain(d.pinyin.replace(/\d/g, "")));
  }
  /**
   * The source's pinyin as build.mjs reads it: one syllable per character, apart. The source runs
   * some together (这时候 "zhè shíhòu"), writes erhua as "r5" and ü as "u:"; the run-together ones
   * are cut where the characters' own readings fit.
   */
  function syllables(word, y) {
    y = y.replace(/u:/g, "ü").replace(/˙/g, "").replace(/\d/g, "").normalize("NFC").trim();
    const chars = [...word].filter((c) => HAN.test(c));
    if (y.split(/\s+/).length === chars.length) return y.replace(/\s+/g, " ");
    const letters = [...y.replace(/\s+/g, "")];
    const bare = letters.map((c) => plain(c));
    const cut = (i, at) => {
      if (i === chars.length) return at === letters.length ? [] : null;
      for (const r of readings.get(chars[i]) || []) {
        if (r && bare.slice(at, at + r.length).join("") === r) {
          const rest = cut(i + 1, at + r.length);
          if (rest) return [letters.slice(at, at + r.length).join(""), ...rest];
        }
      }
      return null;
    };
    return cut(0, 0)?.join(" ") || y;
  }
  /** A tone-marked syllable numbered as hanviet.csv writes it: lüè -> lve4. */
  const toNumbered = (s) => {
    const marks = { 1: /[āēīōūǖ]/, 2: /[áéíóúǘ]/, 3: /[ǎěǐǒǔǚ]/, 4: /[àèìòùǜ]/ };
    const tone = Object.keys(marks).find((t) => marks[t].test(s)) || "5";
    return s.normalize("NFD").replace(/\u0308/g, "\u0000").replace(/\p{M}/gu, "").replace(/u\u0000/g, "v").toLowerCase() + tone;
  };
  const list = [];
  for (let i = 1; i <= 7; i++) {
    const level = i < 7 ? String(i) : "7-9";
    const entries = JSON.parse(read(`hsk/hsk-${i}.min.json`)).sort((a, b) => (a.q ?? 1e9) - (b.q ?? 1e9));
    for (const e of entries) {
      const f = e.f?.[0];
      if (!f) continue;
      const w = e.s;
      const numbered = f.i.n.toLowerCase().replace(/u:/g, "v").replace(/\s+/g, " ");
      const dict = cvdict.get(w) || [];
      const vi = gloss(((dict.find((d) => d.pinyin === numbered) || dict[0])?.glosses || []).map((g) => g.replace(/\S+\[[^\]]+\]/g, "").trim()), SKIP_VI);
      // One Hán Việt syllable per character, read as the word reads it.
      const pinyin = syllables(w, f.i.y);
      const chars = [...w].map((c, k) => [c, [...f.t][k] || c]).filter(([c]) => HAN.test(c));
      let syl = numbered.split(" ");
      if (syl.length !== chars.length) syl = pinyin.split(" ").map(toNumbered);
      const hvs = chars.length === syl.length ? chars.map(([, t], k) => hv(t, syl[k])) : [];
      list.push({
        simplified: w, traditional: f.t !== w ? f.t : "", pinyin, pos: POS[e.p?.[0]] || "", hsk: level,
        mw: f.c?.[0] || "", hanviet: hvs.length && hvs.every(Boolean) ? hvs.join(" ") : "",
        // Keyed as build.mjs matches rows: the word and its pinyin without spaces.
        vi: more.get(`${w}|${pinyin.replace(/\s+/g, "").toLowerCase()}`) || more.get(w) || vi, en: gloss(f.m || [], SKIP_EN, 70),
      });
    }
  }
  writeTsv("zh", ["simplified", "traditional", "pinyin", "pos", "hsk", "mw", "emoji", "hanviet", "vi", "en", "example", "example_trad", "example_pinyin", "example_vi", "example_en"], list);
  stat("zh", list, ["vi", "en", "hanviet", "pos"]);
}

// ---- Japanese ----
{
  const KANJI = /[\p{Script=Han}々ヶ〆]/u;
  const KANA = /^[\u3041-\u3096\u30a1-\u30fcー]+$/u;
  const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  /** 食べる + たべる -> 食[た]べる; null when the kana around the kanji do not match the reading. */
  function furigana(word, reading) {
    const runs = [...word].reduce((a, c) => {
      const k = KANJI.test(c);
      if (a.length && a.at(-1).k === k) a.at(-1).s += c;
      else a.push({ k, s: c });
      return a;
    }, []);
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = hira(reading).match(new RegExp(`^${runs.map((r) => (r.k ? "(.+?)" : esc(hira(r.s)))).join("")}$`, "u"));
    if (!m) return null;
    let g = 0;
    let at = 0;
    let out = "";
    for (const r of runs) {
      if (r.k) {
        const len = m[++g].length;
        out += `${r.s}[${reading.slice(at, at + len)}]`;
        at += len;
      } else {
        out += r.s;
        at += r.s.length;
      }
    }
    return out;
  }
  const more = extra("ja");
  const seen = new Set();
  const list = [];
  let skipped = 0;
  for (const level of ["n5", "n4", "n3", "n2", "n1"]) {
    for (const [word0, reading0, meaning] of csv(read(`jlpt/${level}.csv`)).slice(1)) {
      const word = word0.trim();
      const reading = reading0.trim();
      if (!word || !KANA.test(reading) || ![...word].every((c) => KANJI.test(c) || KANA.test(c))) {
        skipped++;
        continue;
      }
      const f = [...word].some((c) => KANJI.test(c)) ? furigana(word, reading) : "";
      if (f === null) {
        skipped++;
        continue;
      }
      const key = `${word}|${reading}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hvs = [...word].filter((c) => HAN.test(c)).map((c) => hv(c));
      const vi = more.get(key) || (wikiJa.get(word) || (word === reading ? [] : wikiJa.get(reading) || [])).slice(0, 2).join("; ");
      list.push({
        word, reading, furigana: f, pos: /^to /i.test(meaning.trim()) ? "v" : "", jlpt: level.toUpperCase(),
        hanviet: hvs.length && hvs.every(Boolean) ? hvs.join(" ") : "", vi, en: gloss(meaning.replace(/、/g, ", ").split(/;\s*/), SKIP_EN, 70),
      });
    }
  }
  writeTsv("ja", ["word", "reading", "furigana", "pos", "class", "jlpt", "emoji", "hanviet", "vi", "en", "example", "example_furigana", "example_vi", "example_en", "romaji"], list);
  stat("ja", list, ["vi", "en", "hanviet", "furigana"]);
  console.log(`ja: ${skipped} rows of the source skipped (not plain kana and kanji, or a reading that does not fit)`);
}
