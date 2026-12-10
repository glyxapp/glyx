// How each writing system is drawn: the word with its reading above it (pinyin over each Han
// character, furigana over kanji), the reading on a line of its own, tones, Hán Việt, the
// meaning in the learner's language and the example with the word marked. Pure DOM builders,
// shared by the card, the grid and the panel (main.js). Everything is built with createElement.
window.VocabWriting = (() => {
  const HAN = /\p{Script=Han}/u;

  function el(tag, cls, ...children) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.append(...children.filter((c) => c != null && c !== false));
    return n;
  }

  const traditional = (pack, cfg) => pack.id === "zh" && cfg.script === "traditional";
  /** The BCP 47 tag of text in the language being learnt. */
  const tagOf = (pack, cfg) => (traditional(pack, cfg) ? pack.langAlt : pack.lang);
  /** The word as written: traditional characters when asked for and the word has them. */
  const written = (e, pack, cfg) => (traditional(pack, cfg) && e.wt ? e.wt : e.w);

  /** [char, syllable, tone] for each character of a Chinese word; non-Han characters get none. */
  function syllables(e, text) {
    const syl = (e.r || "").split(" ");
    const tones = e.t || "";
    let k = 0;
    return [...text].map((c) => (HAN.test(c) ? [c, syl[k], tones[k++]] : [c, null, null]));
  }

  /** The word, with its reading over it when `ruby` (Chinese and Japanese). */
  function headword(e, pack, cfg, { ruby = true } = {}) {
    const text = written(e, pack, cfg);
    const span = el("span", "w");
    span.lang = tagOf(pack, cfg);
    if (pack.script === "Hani") {
      for (const [c, s, t] of syllables(e, text)) {
        if (!s) {
          span.append(c);
          continue;
        }
        const cls = cfg.toneColors ? `t${t}` : "";
        span.append(ruby && cfg.reading !== "off" ? el("ruby", cls, c, rt(s, pack)) : el("span", cls, c));
      }
    } else if (pack.script === "Jpan" && ruby && e.f && cfg.reading !== "off") {
      span.append(...furigana(e.f));
    } else span.textContent = text;
    return span;
  }

  function rt(text, pack) {
    const n = el("rt", "", text);
    n.lang = pack.readingLang;
    return n;
  }

  /** Furigana segments: a string stays text, [base, reading] is ruby. */
  function furigana(f) {
    return f.map((seg) => {
      if (typeof seg === "string") return document.createTextNode(seg);
      const r = el("rt", "", seg[1]);
      r.lang = "ja";
      return el("ruby", "", seg[0], r);
    });
  }

  /** The reading as plain text: IPA, pinyin by word (xuésheng), or kana (and romaji). */
  function readingText(e, pack, cfg) {
    if (pack.script === "Hani") return (e.r || "").replace(/ /g, "");
    if (pack.script === "Jpan") return cfg.romanization && e.rm ? `${e.r} · ${e.rm}` : e.r || "";
    return e.ipa || "";
  }

  /** The reading on a line of its own, with the tones coloured for Chinese. */
  function readingNode(e, pack, cfg) {
    const span = el("span", "rd");
    if (pack.script === "Hani") {
      span.lang = pack.readingLang;
      for (const [, s, t] of syllables(e, e.w)) if (s) span.append(cfg.toneColors ? el("span", `t${t}`, s) : s);
    } else {
      span.lang = pack.script === "Jpan" ? "ja" : pack.readingLang;
      span.textContent = readingText(e, pack, cfg);
    }
    return span;
  }

  /** The language meanings are shown in: the option, or the app's language. */
  const meaningLang = (cfg) => (cfg.meaning && cfg.meaning !== "auto" ? cfg.meaning : host.locale.split("-")[0]);

  /** { text, lang, fallback }: the meaning in that language, else English, else the first one. */
  function meaning(m, cfg) {
    const want = meaningLang(cfg);
    const lang = m?.[want] ? want : m?.en ? "en" : Object.keys(m || {})[0];
    return { text: lang ? m[lang] : "", lang: lang || want, fallback: !!lang && lang !== want };
  }

  /** The meaning as a node: text with its lang, and an "EN" tag when it is not in the wanted language. */
  function meaningNode(m, cfg, cls = "mn") {
    const { text, lang, fallback } = meaning(m, cfg);
    const span = el("span", cls, text);
    span.lang = lang;
    if (fallback) span.append(el("span", "fb", lang.toUpperCase()));
    return span;
  }

  /** Hán Việt of the word, shown only with Vietnamese meanings and when the option is on. */
  const hanViet = (e, cfg) => (cfg.hanViet && e.hv && meaningLang(cfg) === "vi" ? e.hv : "");

  /** [[character, Hán Việt, reading], …] for the panel's table of characters. */
  function characters(e, pack, cfg) {
    const hv = (e.hv || "").split(" ");
    const text = written(e, pack, cfg);
    if (pack.script === "Hani") return syllables(e, text).filter(([, s]) => s).map(([c, s], i) => [c, hv[i] || "", s]);
    const kanji = [...e.w].filter((c) => HAN.test(c));
    const reading = new Map((e.f || []).filter((s) => typeof s !== "string" && [...s[0]].length === 1).map((s) => [s[0], s[1]]));
    return kanji.map((c, i) => [c, hv[i] || "", reading.get(c) || ""]);
  }

  /**
   * The example sentence: traditional characters when asked for, furigana for Japanese, and the
   * word marked wherever it shows in plain text (English: with its endings, "bananas").
   */
  function sentence(x, e, pack, cfg) {
    const span = el("span", "");
    span.lang = tagOf(pack, cfg);
    const text = traditional(pack, cfg) && x.st ? x.st : x.s;
    const re = wordPattern(written(e, pack, cfg), pack);
    if (pack.script === "Jpan" && x.f) {
      span.append(...markRuby(x.f, x.h || e.w));
      return span;
    }
    span.append(...text.split(re).map((part, i) => (i % 2 ? el("b", "", part) : document.createTextNode(part))));
    return span;
  }

  /**
   * The word in a sentence, as a capturing pattern. English: a whole word, with its usual endings
   * (bananas, cries, making), so "car" does not mark "careful". Elsewhere the characters as written.
   */
  function wordPattern(word, pack) {
    const w = reEscape(word);
    if (pack.script !== "Latn") return new RegExp(`(${w})`, "gu");
    const stems = [w];
    if (/[^aeiou]y$/i.test(word)) stems.push(`${w.slice(0, -1)}i`);
    if (/e$/i.test(word)) stems.push(w.slice(0, -1));
    return new RegExp(`(?<!\\p{L})((?:${stems.join("|")})(?:s|es|ed|d|ing|er|est|ly)?)(?!\\p{L})`, "giu");
  }

  /**
   * Furigana segments with `word` marked: found in the sentence's base text, then every segment
   * it covers is wrapped, a plain one split at the edges. A conjugated verb (食べます for 食べる)
   * is found by its kanji and the kana up to where it changes.
   */
  function markRuby(f, word) {
    const base = f.map((seg) => (typeof seg === "string" ? seg : seg[0])).join("");
    let at = base.indexOf(word);
    let len = word.length;
    for (let cut = word.length - 1; at < 0 && cut > 0 && HAN.test(word); cut--) {
      at = base.indexOf(word.slice(0, cut));
      len = cut;
    }
    if (at < 0) return furigana(f);
    const out = [];
    let pos = 0;
    for (const seg of f) {
      const text = typeof seg === "string" ? seg : seg[0];
      const [from, to] = [pos, pos + text.length];
      pos = to;
      const a = Math.max(from, at);
      const b = Math.min(to, at + len);
      if (a >= b) {
        out.push(...furigana([seg]));
      } else if (typeof seg !== "string") {
        out.push(el("b", "", ...furigana([seg])));
      } else {
        if (a > from) out.push(document.createTextNode(text.slice(0, a - from)));
        out.push(el("b", "", text.slice(a - from, b - from)));
        if (b < to) out.push(document.createTextNode(text.slice(b - from)));
      }
    }
    return out;
  }
  const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /** What is spoken for the word: the characters as written, kana for Japanese (a kanji read wrongly is worse than none). */
  const spoken = (e, pack, cfg) => (pack.script === "Jpan" ? e.r || e.w : written(e, pack, cfg));
  const spokenSentence = (x, pack, cfg) => (traditional(pack, cfg) && x.st ? x.st : x.s);

  /** Lower case with no accents or tone marks, so "xuesheng" finds 学生 and "tao" finds "táo". */
  const fold = (s) => (s || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
  function searchKey(e) {
    const parts = [e.w, e.wt, e.r, e.rm, e.ipa, e.hv, ...Object.values(e.m || {})];
    const key = fold(parts.filter(Boolean).join(" "));
    // Pinyin by word as well as by syllable: "xue sheng" and "xuesheng".
    return e.r && e.t ? `${key} ${fold(e.r.replace(/ /g, ""))}` : key;
  }

  /** Shrinks the font of `node` until it fits its box, down to `min` px; past that it is cut with an ellipsis. */
  function fitText(node, min = 14) {
    node.style.fontSize = "";
    let size = parseFloat(getComputedStyle(node).fontSize);
    while (node.scrollWidth > node.clientWidth + 1 && size > min) {
      size = Math.max(min, size - 2);
      node.style.fontSize = `${size}px`;
    }
    node.style.textOverflow = node.scrollWidth > node.clientWidth + 1 ? "ellipsis" : "";
  }

  const POS = {
    n: { en: "noun", vi: "danh từ" }, v: { en: "verb", vi: "động từ" }, adj: { en: "adj", vi: "tính từ" }, adv: { en: "adv", vi: "trạng từ" },
    pron: { en: "pronoun", vi: "đại từ" }, num: { en: "number", vi: "số từ" }, mw: { en: "measure word", vi: "lượng từ" },
    prep: { en: "prep", vi: "giới từ" }, conj: { en: "conj", vi: "liên từ" }, det: { en: "det", vi: "hạn định từ" },
    part: { en: "particle", vi: "trợ từ" }, intj: { en: "interjection", vi: "thán từ" }, aux: { en: "auxiliary", vi: "trợ động từ" },
    phr: { en: "phrase", vi: "cụm từ" },
  };
  const CLASSES = {
    ichidan: { en: "ru-verb", vi: "động từ nhóm 2" }, godan: { en: "u-verb", vi: "động từ nhóm 1" },
    suru: { en: "suru verb", vi: "động từ nhóm 3" }, kuru: { en: "kuru verb", vi: "động từ nhóm 3" },
    i: { en: "i-adjective", vi: "tính từ đuôi i" }, na: { en: "na-adjective", vi: "tính từ đuôi na" },
  };
  /** The part of speech in the app's language; Japanese verbs and adjectives say their group. */
  const posLabel = (e) => host.t(CLASSES[e.cls] || POS[e.p] || e.p || "");

  return { el, tagOf, written, headword, readingText, readingNode, meaning, meaningNode, meaningLang, hanViet, characters, sentence, spoken, spokenSentence, fold, searchKey, fitText, posLabel };
})();
