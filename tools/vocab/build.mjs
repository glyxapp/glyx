// Builds the Vocabulary widget's words (docs/packs.md): the starter that ships in the plugin
// (packages/cleon.vocab/packs: each language's first level) and the packs downloaded when a widget
// needs them (dist/packs: each language's every level, and the pictures), listed with their
// SHA-256 in src-tauri/packs.lock.json, which the app is built with.
// The words: the hand-written lists next to this file (en.tsv, zh.tsv, ja.tsv), and the full
// lists import.mjs makes from the open sources (base/<lang>.tsv); a hand-written row takes the
// place of the base row of the same word, and comes first in its level. Each language's level
// system, voice and credits are in packs.json. Every hand-written row is checked first (readings
// line up with the characters, furigana joins back to the word, ids stay stable); any problem is
// listed and nothing is written. A base row that fails a check, or has no meaning yet, is left out
// and counted.
// The pictures (Fluent Emoji, MIT) come from sources/fluent-emoji (fetch.mjs --art); without it
// the picture packs are left out.
// Usage: node tools/vocab/build.mjs [--check]
//   --check  validates only, for CI.
// Ids already published are in ids.lock.json: one that disappears fails the build unless
// renames.json maps it to its new id, so the words a user marked known keep their mark.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "packages/cleon.vocab/packs");
const DIST = path.join(ROOT, "dist/packs");
const PACK_LOCK = path.join(ROOT, "src-tauri/packs.lock.json");
const FLUENT = path.join(HERE, "sources/fluent-emoji/assets");
const PLUGIN = "cleon.vocab";
const MANIFEST = path.join(ROOT, "packages/cleon.vocab/manifest.json");
const CHECK = process.argv.includes("--check");

const META = JSON.parse(fs.readFileSync(path.join(HERE, "packs.json"), "utf8"));
const LOCK_FILE = path.join(HERE, "ids.lock.json");
const LOCK = fs.existsSync(LOCK_FILE) ? JSON.parse(fs.readFileSync(LOCK_FILE, "utf8")) : {};
const RENAMES_FILE = path.join(HERE, "renames.json");
const RENAMES = fs.existsSync(RENAMES_FILE) ? JSON.parse(fs.readFileSync(RENAMES_FILE, "utf8")) : {};
const POS = new Set(["n", "v", "adj", "adv", "pron", "num", "mw", "prep", "conj", "det", "part", "intj", "aux", "phr"]);
const CLASSES = new Set(["ichidan", "godan", "suru", "kuru", "i", "na"]);
const HAN = /\p{Script=Han}/u;
const KANJI = /[\p{Script=Han}々ヶ〆]/u;

const problems = [];
const fail = (where, msg) => problems.push(`${where}: ${msg}`);

/** Rows of a TSV file as objects keyed by its header; cells trimmed, NFC. */
function readTsv(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "").normalize("NFC");
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines.shift().split("\t").map((h) => h.trim());
  return lines.map((line, i) => {
    const cells = line.split("\t");
    if (cells.length !== head.length) fail(`${path.basename(file)}:${i + 2}`, `${cells.length} cells, the header has ${head.length}`);
    const row = Object.fromEntries(head.map((h, j) => [h, (cells[j] ?? "").trim()]));
    row._at = `${path.basename(file)}:${i + 2}`;
    return row;
  });
}

const meanings = (vi, en) => Object.fromEntries([["vi", vi], ["en", en]].filter(([, v]) => v));
const tokens = (s) => s.split(/\s+/).filter(Boolean);
const hanCount = (s) => [...s].filter((c) => HAN.test(c)).length;

// ---- Pinyin ----

const TONES = { 1: "āēīōūǖĀĒĪŌŪǕ", 2: "áéíóúǘÁÉÍÓÚǗ", 3: "ǎěǐǒǔǚǍĚǏǑǓǙ", 4: "àèìòùǜÀÈÌÒÙǛ" };
/** The tone of a tone-marked syllable, 1-4, or 5 when it has no mark (neutral). */
function toneOf(syllable) {
  for (const [t, marks] of Object.entries(TONES)) if ([...syllable].some((c) => marks.includes(c))) return Number(t);
  return 5;
}
const PINYIN = /^(?:[bpmfdtnlgkhjqxzcsrwy]|zh|ch|sh)?[aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+(?:n|ng|r)?$|^(?:m|n|ng|hm|hng|r|er|ēr|ér|ěr|èr)$/i;

// ---- Furigana (Anki notation: 食[た]べる, 今日[きょう]) ----

/** Segments of `s`: plain strings and [base, ruby] pairs; a [..] covers the run of kanji before it. */
function parseFurigana(s, where) {
  const out = [];
  let plain = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "[") {
      plain += s[i];
      continue;
    }
    const end = s.indexOf("]", i);
    if (end < 0) {
      fail(where, `"[" without "]" in ${s}`);
      return null;
    }
    const chars = [...plain];
    let k = chars.length;
    while (k > 0 && KANJI.test(chars[k - 1])) k--;
    if (k === chars.length) {
      fail(where, `a reading with no kanji before it in ${s}`);
      return null;
    }
    if (k) out.push(chars.slice(0, k).join(""));
    out.push([chars.slice(k).join(""), s.slice(i + 1, end)]);
    plain = "";
    i = end;
  }
  if (plain) out.push(plain);
  // Neighbouring plain strings are one segment.
  return out.reduce((a, seg) => (typeof seg === "string" && typeof a.at(-1) === "string" ? (a[a.length - 1] += seg, a) : (a.push(seg), a)), []);
}
const bases = (f) => f.map((x) => (typeof x === "string" ? x : x[0])).join("");
const readingOf = (f) => f.map((x) => (typeof x === "string" ? x : x[1])).join("");
const toHiragana = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

// ---- Romaji (Hepburn, long vowels as written: せんせい sensei, がっこう gakkou) ----

const KANA = {
  あ: "a", い: "i", う: "u", え: "e", お: "o", か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko", さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to", な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no", は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo", や: "ya", ゆ: "yu", よ: "yo", ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro", わ: "wa", を: "o", ん: "n",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go", ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo", だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo", ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po", ゔ: "vu",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
};
const SMALL = { ゃ: "a", ゅ: "u", ょ: "o" };
function romaji(kana) {
  const s = [...toHiragana(kana)];
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "っ") {
      const next = romaji(s.slice(i + 1, i + 2).join(""));
      out += next.startsWith("ch") ? "t" : next[0] && !"aeiou".includes(next[0]) ? next[0] : "";
      continue;
    }
    if (c === "ー") {
      out += out.at(-1) || "";
      continue;
    }
    if (SMALL[s[i + 1]] && KANA[c]) {
      const base = KANA[c];
      out += (/^(shi|chi|ji)$/.test(base) ? base.slice(0, -1) : base.slice(0, -1) + "y") + SMALL[s[i + 1]];
      i++;
      continue;
    }
    if (c === "ん") {
      out += /^[aeiouy]/.test(romaji(s.slice(i + 1, i + 2).join(""))) ? "n'" : "n";
      continue;
    }
    out += KANA[c] ?? c;
  }
  return out;
}

// ---- Rows to entries, per language ----

/** Hán Việt tokens: one per Han character, lower case; "?" marks one still to be reviewed. */
function hanViet(value, chars, where) {
  if (!value) return undefined;
  const t = tokens(value.toLowerCase());
  if (t.length !== chars) fail(where, `Hán Việt "${value}" has ${t.length} tokens for ${chars} characters`);
  if (t.some((x) => x.endsWith("?"))) fail(where, `Hán Việt "${value}" is not reviewed yet (a token ends in "?")`);
  return t.join(" ");
}

function example(row, extra = {}) {
  if (!row.example) return undefined;
  const x = { s: row.example, ...extra };
  const m = meanings(row.example_vi, row.example_en);
  if (Object.keys(m).length) x.m = m;
  return x;
}

const BUILD = {
  en(row) {
    const id = `${row.word}/${row.pos}`;
    const ipa = row.ipa.replace(/ɫ/g, "l").replace(/ɹ/g, "r");
    const e = { id, w: row.word, p: row.pos, ipa: ipa || undefined, e: row.emoji || undefined, m: meanings(row.vi, row.en), x: example(row) };
    return [row.level.toLowerCase(), e];
  },
  zh(row) {
    const at = row._at;
    const w = row.simplified;
    const n = hanCount(w);
    const syl = tokens(row.pinyin);
    if (syl.length !== n) fail(at, `pinyin "${row.pinyin}" has ${syl.length} syllables for ${n} characters in ${w}`);
    for (const s of syl) if (!PINYIN.test(s.normalize("NFC"))) fail(at, `"${s}" is not a pinyin syllable`);
    if (row.traditional && [...row.traditional].length !== [...w].length) fail(at, `traditional ${row.traditional} is not as long as ${w}`);
    const x = example(row, {
      ...(row.example_trad && row.example_trad !== row.example ? { st: row.example_trad } : {}),
      ...(row.example_pinyin ? { r: row.example_pinyin } : {}),
    });
    if (row.example && !row.example.includes(w)) fail(at, `the example does not use ${w}`);
    const e = {
      id: w, w, wt: row.traditional && row.traditional !== w ? row.traditional : undefined,
      r: syl.join(" "), t: syl.map(toneOf).join(""), hv: hanViet(row.hanviet, n, at),
      p: row.pos, mw: row.mw || undefined, e: row.emoji || undefined, m: meanings(row.vi, row.en), x,
    };
    return [row.hsk, e];
  },
  ja(row) {
    const at = row._at;
    const w = row.word;
    const r = row.reading;
    let f;
    if (row.furigana) {
      f = parseFurigana(row.furigana, at);
      if (f && bases(f) !== w) fail(at, `furigana ${row.furigana} reads as ${bases(f)}, not ${w}`);
      if (f && toHiragana(readingOf(f)) !== toHiragana(r)) fail(at, `furigana ${row.furigana} reads ${readingOf(f)}, the reading is ${r}`);
    } else if ([...w].some((c) => KANJI.test(c))) fail(at, `${w} has kanji but no furigana`);
    if (row.class && !CLASSES.has(row.class)) fail(at, `class "${row.class}" is not one of ${[...CLASSES].join(", ")}`);
    let x = example(row);
    if (x && row.example_furigana) {
      const xf = parseFurigana(row.example_furigana, at);
      if (xf && bases(xf) !== row.example) fail(at, `example furigana reads as ${bases(xf)}, not ${row.example}`);
      if (xf?.some((seg) => typeof seg === "string" && KANJI.test(seg))) fail(at, `example furigana leaves a kanji without a reading`);
      if (xf) x.f = xf;
    } else if (x && KANJI.test(row.example)) fail(at, "the example has kanji but no example_furigana");
    const kanji = [...w].filter((c) => HAN.test(c)).length;
    const e = {
      // romaji: for a reading that does not follow the kana (こんにちは is konnichiwa).
      id: w, w, r, f, rm: row.romaji || romaji(r), p: row.pos, cls: row.class || undefined, hv: hanViet(row.hanviet, kanji, at),
      e: row.emoji || undefined, m: meanings(row.vi, row.en), x,
    };
    return [row.jlpt.toLowerCase(), e];
  },
};

// ---- Zip (deterministic: sorted names, fixed dates, so a pack with the same files is the same zip) ----

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const byName = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of [...files].sort(byName)) {
    const n = Buffer.from(name, "utf8");
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const deflate = packed.length < data.length;
    const body = deflate ? packed : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    locals.push(local, n, body);
    central.push(c, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ---- Build ----

const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
const lockOut = {};
const written = [];
const summary = [];
/** The packs to publish: { id, files: [[name, Buffer]], name, provides, credit }. */
const packs = [];
const emojis = new Set();
const json = (v) => Buffer.from(`${JSON.stringify(v)}\n`);

/** The word a row is, to match a hand-written row with its base row. */
const KEY = {
  en: (r) => `${r.word}/${r.pos}`,
  zh: (r) => `${r.simplified}|${r.pinyin.replace(/\s+/g, "").toLowerCase()}`,
  ja: (r) => `${r.word}|${r.reading}`,
};

for (const [pack, meta] of Object.entries(META)) {
  const file = path.join(HERE, `${pack}.tsv`);
  if (!fs.existsSync(file)) {
    fail(pack, `${path.basename(file)} is missing`);
    continue;
  }
  const hand = readTsv(file);
  const baseFile = path.join(HERE, "base", `${pack}.tsv`);
  const handKeys = new Set(hand.map(KEY[pack]));
  const base = fs.existsSync(baseFile) ? readTsv(baseFile).filter((r) => !handKeys.has(KEY[pack](r))) : [];
  const levels = new Map(meta.levels.map((l) => [l.id, []]));
  const ids = new Map();
  let waiting = 0;
  let rejected = 0;
  const rejects = [];
  for (const row of [...hand.map((r) => ({ ...r, _hand: true })), ...base]) {
    const at = row._at;
    // A base row with no meaning yet waits for one (vi-extra); one that fails a check is left out.
    if (!row._hand && !row.vi && !row.en) {
      waiting++;
      continue;
    }
    const before = problems.length;
    const [level, entry] = BUILD[pack](row);
    if (!levels.has(level)) fail(at, `level "${level}" is not one of ${[...levels.keys()].join(", ")}`);
    if (!POS.has(entry.p) && (row._hand || entry.p)) fail(at, `pos "${entry.p}" is not one of ${[...POS].join(" ")}`);
    if (!Object.keys(entry.m).length) fail(at, "no meaning");
    // Two words written alike: the second gets its reading in its id.
    if (ids.has(entry.id)) entry.id = `${entry.id}~${pack === "zh" ? entry.r.replace(/\s/g, "") : entry.r}`;
    if (ids.has(entry.id)) fail(at, `id ${entry.id} is also on ${ids.get(entry.id)}`);
    if (!row._hand && problems.length > before) {
      rejected++;
      if (rejects.length < 3) rejects.push(problems[before]);
      problems.length = before;
      continue;
    }
    if (!levels.has(level)) continue;
    ids.set(entry.id, at);
    if (entry.e) emojis.add(entry.e);
    levels.get(level).push(JSON.parse(JSON.stringify(entry)));
  }

  // An id once published stays, or is renamed: known words are stored by id.
  const renames = RENAMES[pack] || {};
  for (const id of LOCK[pack] || []) {
    if (ids.has(id)) continue;
    if (renames[id] && ids.has(renames[id])) continue;
    fail(pack, `id "${id}" was published and is gone; add it to renames.json with its new id`);
  }
  lockOut[pack] = [...new Set([...(LOCK[pack] || []), ...ids.keys()])].sort();

  // The manifest offers exactly the levels that have words.
  const have = meta.levels.filter((l) => levels.get(l.id).length);
  const offered = manifest.config?.[meta.system]?.values || [];
  if (JSON.stringify(have.map((l) => l.id)) !== JSON.stringify(offered)) fail("manifest.json", `config.${meta.system}.values is ${JSON.stringify(offered)}; the levels with words are ${JSON.stringify(have.map((l) => l.id))}`);
  const tabs = Object.keys(manifest.actions?.[meta.system]?.options || {});
  if (JSON.stringify(have.map((l) => l.id)) !== JSON.stringify(tabs)) fail("manifest.json", `actions.${meta.system}.options has ${JSON.stringify(tabs)}; the levels with words are ${JSON.stringify(have.map((l) => l.id))}`);

  // The full pack has every level; the starter in the plugin has the first, and says what the
  // others are and which pack has them.
  const id = `${PLUGIN}-${pack}`;
  const info = Object.fromEntries(Object.entries(meta).filter(([k]) => k !== "levels"));
  const levelsMeta = have.map((l) => ({ ...l, count: levels.get(l.id).length }));
  const files = [["pack.json", json({ format: 1, id: pack, ...info, levels: levelsMeta, renamed: renames })]];
  for (const l of have) files.push([`${meta.system}-${l.id}.json`, json({ words: levels.get(l.id) })]);
  packs.push({ id, files, name: meta.name, provides: { language: [pack] }, credit: meta.credit });

  const starter = { format: 1, id: pack, ...info, levels: levelsMeta.map((l, i) => ({ ...l, here: i === 0 })), renamed: renames, full: id };
  written.push([path.join(pack, "pack.js"), `(window.GLYX_VOCAB ||= {})[${JSON.stringify(pack)}] = ${JSON.stringify(starter, null, 1)};\n`]);
  const first = have[0];
  if (first) {
    const body = levels.get(first.id).map((w) => JSON.stringify(w)).join(",\n");
    written.push([path.join(pack, `${meta.system}-${first.id}.js`), `(window.GLYX_VOCAB ||= {})[${JSON.stringify(`${pack}/${meta.system}-${first.id}`)}] = { "words": [\n${body}\n]};\n`]);
  }
  for (const l of have) {
    const words = levels.get(l.id);
    const vi = words.filter((w) => w.m.vi).length;
    summary.push(`${pack}/${meta.system}-${l.id}: ${words.length} words (${vi} in Vietnamese, ${words.filter((w) => w.e).length} with a picture)${l === first ? ", in the plugin" : ""}`);
  }
  if (waiting || rejected) summary.push(`${pack}: ${waiting} base words wait for a meaning; ${rejected} left out by a check${rejects.length ? `, e.g. ${rejects.join(" | ")}` : ""}`);
}
const languages = manifest.config?.language?.values || [];
if (JSON.stringify(languages) !== JSON.stringify(Object.keys(META))) fail("manifest.json", `config.language.values is ${JSON.stringify(languages)}; the packs are ${JSON.stringify(Object.keys(META))}`);

// ---- Pictures: the Fluent Emoji of every word that has an emoji, flat and in colour ----

/** An emoji's file name: its code points in hex, without variation selectors (🍎 -> 1f34e). */
const emojiName = (e) => [...e].map((c) => c.codePointAt(0)).filter((c) => c !== 0xfe0f && c !== 0xfe0e).map((c) => c.toString(16)).join("-");
if (fs.existsSync(FLUENT)) {
  const dirs = new Map();
  for (const dir of fs.readdirSync(FLUENT)) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(FLUENT, dir, "metadata.json"), "utf8"));
      dirs.set(emojiName(m.glyph), path.join(FLUENT, dir));
    } catch {}
  }
  const styles = { flat: [], color: [] };
  const missing = [];
  for (const e of [...emojis].sort()) {
    const name = emojiName(e);
    const dir = dirs.get(name);
    if (!dir) {
      missing.push(e);
      continue;
    }
    for (const [style, folder] of [["flat", "Flat"], ["color", "Color"]]) {
      const at = [path.join(dir, folder), path.join(dir, "Default", folder)].find((d) => fs.existsSync(d));
      const svg = at && fs.readdirSync(at).find((f) => f.endsWith(".svg"));
      if (svg) styles[style].push([`${style}/${name}.svg`, fs.readFileSync(path.join(at, svg))]);
    }
  }
  for (const [style, files] of Object.entries(styles)) {
    packs.push({
      id: `${PLUGIN}-art-${style}`,
      files,
      name: style === "flat" ? { en: "Pictures, flat", vi: "Hình minh hoạ, phẳng" } : { en: "Pictures, in colour", vi: "Hình minh hoạ, màu" },
      provides: { art: [style] },
      credit: [{ text: "Fluent Emoji, Microsoft (MIT)", url: "https://github.com/microsoft/fluentui-emoji" }],
    });
  }
  summary.push(`pictures: ${styles.flat.length} of ${emojis.size} emoji${missing.length ? `; not in Fluent Emoji: ${missing.join(" ")}` : ""}`);
} else {
  summary.push("pictures: sources/fluent-emoji is missing (node tools/vocab/fetch.mjs --art); the picture packs are left out");
}

// ---- Zips, and the lock the app is built with ----

const lockPacks = [];
const zips = [];
for (const p of packs) {
  // The version is the content's: compressing again does not make anyone download it again.
  const version = sha256(Buffer.concat([...p.files].sort(byName).flatMap(([n, d]) => [Buffer.from(`${n}\0${d.length}\0`), d]))).slice(0, 12);
  const files = [["manifest.json", json({ id: p.id, kind: "pack", for: PLUGIN, version, name: p.name, provides: p.provides, credit: p.credit || null })], ...p.files];
  const z = zip(files);
  const file = `${p.id}-${version}.zip`;
  zips.push([file, z]);
  lockPacks.push({ id: p.id, for: PLUGIN, version, file, size: z.length, sha256: sha256(z), name: p.name, provides: p.provides });
  summary.push(`${file}: ${(z.length / 1024).toFixed(0)} KB, ${p.files.length} files`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem${problems.length > 1 ? "s" : ""}; nothing written.`);
  process.exit(1);
}
if (!CHECK) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const [rel, text] of written) {
    fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true });
    fs.writeFileSync(path.join(OUT, rel), text);
  }
  fs.writeFileSync(LOCK_FILE, `${JSON.stringify(lockOut, null, 1)}\n`);
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  for (const [file, z] of zips) fs.writeFileSync(path.join(DIST, file), z);
  fs.writeFileSync(PACK_LOCK, `${JSON.stringify({ packs: lockPacks }, null, 1)}\n`);
}
console.log(summary.join("\n"));
