// The exercises of a study session (practice.js draws them): which kind of question each word
// gets, chosen by its box (study.js), and the question itself: the options, the tiles, the gap.
// Pure functions over the pack's words and plain values, no DOM: everything the drawing needs is
// in what choose() returns, kept in `study.ex`, so a redraw shows the same question. A step's
// randomness comes from rng(seedOf(level, day, round, word, step)), so it is the same after a
// redraw and after Undo.
//
// Tiers: A (recognise: pick the meaning, the word for a picture, the word heard) while a word is
// new to the session, got wrong in it, or in box 0-1; B (produce with help: the word for a
// meaning, the gap in a sentence, build it from tiles, its tones, or type it) at box 2; C (type
// it: from its meaning, from hearing it, into a sentence) from box 3, the only answers that can
// carry a word to known (main.js grade). A tier with nothing it can ask falls to the one below,
// and A to "meaning"; a level too small for three wrong options falls to the 0.6 card.
window.VocabDrills = (() => {
  const STR = {
    meaning: { en: "Pick the meaning", vi: "Chọn nghĩa đúng" },
    picture: { en: "Which word is it?", vi: "Hình này là từ nào?" },
    hear: { en: "What did you hear?", vi: "Bạn vừa nghe từ gì?" },
    word: { en: "Which word means this?", vi: "Từ nào có nghĩa này?" },
    cloze: { en: "Fill the gap", vi: "Điền vào chỗ trống" },
    tiles: { en: "Build the word", vi: "Xếp chữ thành từ" },
    tone: { en: "Which tones?", vi: "Thanh điệu nào?" },
    recall: { en: "Type the word", vi: "Gõ từ" },
    dictation: { en: "Type what you hear", vi: "Nghe và gõ lại" },
    clozeType: { en: "Type the missing word", vi: "Gõ từ còn thiếu" },
    intro: { en: "New word", vi: "Từ mới" },
  };
  const T = host.strings(STR);

  /**
   * Every kind: its tier, its icon (a line icon by name, main.js glyph), and whether the answer
   * is typed. intro and card are never chosen.
   */
  const KINDS = {
    meaning: { tier: "A", icon: "target", typed: false },
    picture: { tier: "A", icon: "image", typed: false },
    hear: { tier: "A", icon: "ear", typed: false },
    word: { tier: "B", icon: "bubble", typed: false },
    cloze: { tier: "B", icon: "pen", typed: false },
    tiles: { tier: "B", icon: "puzzle", typed: false },
    tone: { tier: "B", icon: "music", typed: false },
    recall: { tier: "B", icon: "keyboard", typed: true },
    dictation: { tier: "C", icon: "headphones", typed: true },
    clozeType: { tier: "C", icon: "pen", typed: true },
    intro: { tier: "", icon: "sparkle", typed: false },
    card: { tier: "", icon: "", typed: false },
  };
  const TIERS = { A: ["meaning", "picture", "hear"], B: ["word", "cloze", "tiles", "tone", "recall"], C: ["recall", "dictation", "clozeType"] };
  /** The kinds whose options are words (the others' are meanings). */
  const WORD_OPTS = new Set(["picture", "hear", "word", "cloze"]);
  const CHOICE = new Set(["meaning", "picture", "hear", "word", "cloze"]);
  const LISTEN = new Set(["hear", "dictation"]);

  /** mulberry32: a function giving numbers in [0, 1) from a 32-bit seed. */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** 32-bit FNV-1a over the parts joined by "/". */
  function seedOf(...parts) {
    let h = 2166136261;
    for (const c of parts.join("/")) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return h >>> 0;
  }
  function shuffle(list, rand) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  const fold = (ctx, s) => (ctx.fold ? ctx.fold(s) : String(s || "").toLowerCase());
  const writtenOf = (ctx, e) => (ctx.written ? ctx.written(e) : e.w);
  const meaningOf = (ctx, e) => (ctx.meaning ? ctx.meaning(e) : e.m?.en || "");
  const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
  const KATA = /\p{Script=Katakana}/u;
  const HAN = /\p{Script=Han}/u;
  /** An IPA transcription as heard: no slashes, stress marks, syllable dots or spaces (sun and son are both "sən"). */
  const sound = (ipa) => String(ipa || "").replace(/[/ˈˌ.\s]/g, "");
  /** Two words that sound the same (English, by their IPA): either may be what was heard. */
  const homophones = (a, b) => !!a?.ipa && !!b?.ipa && sound(a.ipa) === sound(b.ipa);

  /** The meaning's parts as compared: folded, without brackets, one per ";" or ",". */
  const partsMemo = new Map();
  function parts(ctx, m) {
    const key = String(m || "");
    let got = partsMemo.get(key);
    if (!got) {
      got = key.split(/[;,]/).map((p) => fold(ctx, p.replace(/\([^)]*\)/g, " ")).replace(/[^\p{L}\p{N}]+/gu, " ").trim()).filter(Boolean);
      // A level's meanings, in two languages: a few thousand at most.
      if (partsMemo.size > 20000) partsMemo.clear();
      partsMemo.set(key, got);
    }
    return got;
  }
  /** One part is the other, or holds it as whole words ("tôi" in "chúng tôi"). */
  const holds = (a, b) => ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
  function sameMeaning(ctx, a, b) {
    const pa = parts(ctx, a);
    const pb = parts(ctx, b);
    return pa.some((x) => pb.some((y) => holds(x, y)));
  }

  /** A meaning's ";"-parts as an option shows them: without glosses in brackets. */
  const senses = (m) => {
    const full = String(m || "").trim();
    // Inner brackets first ("bốn bánh ((thường) bốn ngựa)"), before the split ("cổ (người; chai)").
    let s = full;
    for (let i = 0; i < 3 && /\([^()]*\)/.test(s); i++) s = s.replace(/\s*\([^()]*\)\s*/g, " ");
    // A bracket left open or closed (a pack's "; peace) hoà ước") takes its side of the gloss along.
    const out = s.split(";").map((p) => p.replace(/^[^(]*\)/, "").replace(/\([^)]*$/, "").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "")).filter(Boolean);
    return out.length ? out : full ? [full] : [];
  };
  /** How many parts every option of a step shows: as many as the answer has, two at most. */
  const optionParts = (m) => Math.max(1, Math.min(2, senses(m).length));
  /**
   * The first `parts` ";"-parts of a meaning (every option of a step the same number, so none
   * stands out by its length or a trailing "…"), glosses in brackets left out, at most `max`
   * characters (48; the quick quiz passes Infinity and lets its CSS clamp); the whole of it as
   * the title.
   */
  function optionText(m, parts = 2, max = 48) {
    const full = String(m || "");
    let text = senses(full).slice(0, parts).join("; ");
    if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
    return { text, title: full };
  }

  const charLen = (s) => [...String(s || "")].length;

  /**
   * `n` ids of other words of the level to stand beside `e` as wrong options: of the same part of
   * speech (Japanese: the same class, or a reading as long within one), never written the same,
   * read or sounding the same (listening: sun beside son would make both right), or meaning the
   * same or one holding the other; of a similar length first, as written and as shown (an answer
   * twice as short as the rest gives itself away); from the whole level when too few. No two show
   * the same text (`show`: "word" or "meaning").
   */
  function distractors(e, words, n, ctx, rand, { listen = false, show = "meaning" } = {}) {
    const latin = ctx.pack?.script === "Latn";
    const jpan = ctx.pack?.script === "Jpan";
    const w0 = writtenOf(ctx, e);
    const m0 = meaningOf(ctx, e);
    const np = optionParts(m0);
    const shown = (x) => (show === "word" ? writtenOf(ctx, x) : optionText(meaningOf(ctx, x), np).text);
    // Meanings in one language: a word without one in the language asked shows another (English,
    // Vietnamese), which would stand out from the rest.
    const lang0 = ctx.meaningLangOf ? ctx.meaningLangOf(e) : null;
    const seen = new Set([fold(ctx, shown(e))]);
    const ok = (x) => {
      if (!x || x === e || x.id === e.id) return false;
      const w = writtenOf(ctx, x);
      if (!w || w === w0 || fold(ctx, w) === fold(ctx, w0)) return false;
      if ((listen || jpan) && x.r && e.r && fold(ctx, x.r) === fold(ctx, e.r)) return false;
      if (listen && homophones(x, e)) return false;
      const m = meaningOf(ctx, x);
      if (!m || sameMeaning(ctx, m, m0)) return false;
      return !lang0 || ctx.meaningLangOf(x) === lang0;
    };
    const near = (x) => {
      const a = latin ? w0.length : charLen(w0);
      const b = latin ? writtenOf(ctx, x).length : charLen(writtenOf(ctx, x));
      return latin ? Math.abs(a - b) <= 2 : a === b;
    };
    const kin = (x) => {
      if (jpan) {
        if (e.cls) return x.cls === e.cls;
        return Math.abs(charLen(x.r) - charLen(e.r)) <= 1 && (!e.p || x.p === e.p);
      }
      return !e.p || x.p === e.p;
    };
    // The option's text from half as long as the answer's to half again as long.
    const len0 = charLen(shown(e));
    const close = (x) => {
      const l = charLen(shown(x));
      return l >= len0 * 0.5 && l <= len0 * 1.5;
    };
    const pool = words.filter(ok);
    const out = [];
    const take = (list) => {
      for (const x of shuffle(list, rand)) {
        if (out.length >= n) return;
        const key = fold(ctx, shown(x));
        if (!key || seen.has(key) || out.includes(x.id)) continue;
        // Two options meaning one thing would both be right.
        if (out.some((id) => sameMeaning(ctx, meaningOf(ctx, words.find((y) => y.id === id) || {}), meaningOf(ctx, x)))) continue;
        seen.add(key);
        out.push(x.id);
      }
    };
    const same = pool.filter(kin);
    const fit = same.filter(close);
    take(fit.filter(near));
    take(fit);
    take(same.filter(near));
    take(same);
    take(pool.filter(close));
    take(pool);
    return out;
  }

  /**
   * The gap of a sentence for `e`, or null when the word is not in it exactly as written, or is in
   * it twice ("hand in hand": the other one would give the answer away).
   */
  function cloze(e, pack, cfg, ctx = {}) {
    const x = e.x;
    if (!x?.s) return null;
    const lang = ctx.meaningLang || "";
    const tr = lang && lang !== pack.id ? x.m?.[lang] || "" : "";
    let text = x.s;
    let word = e.w;
    let at = -1;
    if (pack.script === "Latn") {
      if (!/\p{L}/u.test(e.w)) return null;
      const esc = e.w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "iu");
      const m = re.exec(text);
      if (!m) return null;
      at = m.index;
      word = m[0];
      if (re.test(text.slice(at + word.length))) return null;
    } else if (pack.script === "Hani") {
      word = cfg?.script === "traditional" && e.wt ? e.wt : e.w;
      text = cfg?.script === "traditional" && x.st ? x.st : x.s;
      at = text.indexOf(word);
    } else {
      at = text.indexOf(e.w);
    }
    if (at < 0 || (pack.script !== "Latn" && text.indexOf(word, at + 1) >= 0)) return null;
    return { before: text.slice(0, at), after: text.slice(at + word.length), at, len: charLen(word), word, translation: tr, f: pack.script === "Jpan" && Array.isArray(x.f) };
  }

  /** The tones of a Chinese word, one per syllable ([3, 5] for 我们), or null. */
  const tones = (e) => (/^[1-5]{1,3}$/.test(e?.t || "") ? [...e.t].map(Number) : null);

  /** The reading of a Japanese word as tiles: kana one by one, or two by two from seven up. */
  function kanaChunks(r) {
    const k = [...r];
    if (k.length < 7) return k;
    const out = [];
    for (let i = 0; i < k.length; i += 2) out.push(k.slice(i, i + 2).join(""));
    return out;
  }

  const freq = new WeakMap();
  /** The letters of the level's words with how often each comes, for English decoys. */
  function letters(words) {
    if (!freq.has(words)) {
      const n = new Map();
      for (const w of words) for (const c of String(w.w || "").toLowerCase()) if (/\p{L}/u.test(c)) n.set(c, (n.get(c) || 0) + 1);
      freq.set(words, [...n.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
    }
    return freq.get(words);
  }

  /** The word's tiles: its letters (characters, kana) shuffled, with two decoys. */
  function tiles(e, pack, cfg, words, rand, ctx = {}) {
    let answer;
    let decoys = [];
    if (pack.script === "Latn") {
      answer = [...e.w];
      const table = letters(words);
      const total = table.reduce((s, [, n]) => s + n, 0);
      for (let guard = 0; decoys.length < 2 && guard < 50; guard++) {
        let r = rand() * total;
        let c = table[0]?.[0] || "e";
        for (const [l, n] of table) if ((r -= n) < 0) {
          c = l;
          break;
        }
        // The word's case: a capital word gets capital decoys only at its start, so none here.
        if (!decoys.includes(c)) decoys.push(c);
      }
    } else if (pack.script === "Hani") {
      answer = [...writtenOf(ctx, e) || e.w];
      const mine = new Set(answer);
      const chars = [];
      for (const w of words) for (const c of writtenOf(ctx, w) || w.w || "") if (HAN.test(c) && !mine.has(c) && !chars.includes(c)) chars.push(c);
      decoys = shuffle(chars, rand).slice(0, 2);
    } else {
      answer = kanaChunks(e.r || "");
      const size = charLen(answer[0]);
      const mine = new Set(answer);
      // Decoys in the answer's script (katakana for テレビ): one in the other would show itself.
      const kata = KATA.test(e.r || "");
      const chunks = [];
      const other = [];
      for (const w of words) {
        if (!w.r || w === e || !KANA.test(w.r)) continue;
        const into = KATA.test(w.r) === kata ? chunks : other;
        for (const c of size > 1 ? kanaChunks(w.r).filter((x) => charLen(x) === size) : [...w.r]) if (!mine.has(c) && !chunks.includes(c) && !other.includes(c)) into.push(c);
        if (chunks.length > 80) break;
      }
      decoys = shuffle(chunks, rand).slice(0, 2);
      if (decoys.length < 2) decoys = shuffle([...chunks, ...other], rand).slice(0, 2);
    }
    let order = shuffle([...answer, ...decoys], rand);
    // Never already in order.
    for (let i = 0; i < 4 && order.slice(0, answer.length).join("") === answer.join(""); i++) order = shuffle(order, rand);
    return { tiles: order.map((t) => ({ t })), slots: answer.length, answer };
  }

  /** Whether `kind` can be asked of word `e` (`ctx`: pack, cfg, box, recallable, voice, listen, words, written, meaning). */
  function eligible(kind, e, ctx) {
    const { pack, cfg = {} } = ctx;
    const latin = pack.script === "Latn";
    const listens = !!ctx.voice && ctx.listen !== false;
    const hasMeaning = !!meaningOf(ctx, e);
    switch (kind) {
      case "meaning": return hasMeaning;
      case "picture": return !!(cfg.picture && e.e);
      case "hear": return listens;
      case "word": return hasMeaning;
      case "cloze": return !!cloze(e, pack, cfg, ctx);
      case "tiles":
        if (latin) return /^\p{L}{3,10}$/u.test(e.w || "");
        if (pack.script === "Hani") return charLen(writtenOf(ctx, e)) >= 2 && charLen(writtenOf(ctx, e)) <= 4 && [...writtenOf(ctx, e)].every((c) => HAN.test(c));
        return cfg.reading !== "off" && KANA.test(e.r || "") && charLen(e.r) >= 2 && charLen(e.r) <= 8;
      case "tone": return pack.script === "Hani" && cfg.reading !== "off" && !!tones(e);
      case "recall": return !!ctx.recallable && hasMeaning;
      case "dictation": return !!ctx.recallable && listens;
      case "clozeType": return latin && !!ctx.recallable && !!cloze(e, pack, cfg, ctx);
      default: return false;
    }
  }

  /** "A", "B" or "C": recognise while the word is new to the session, missed in it, or in box 0-1. */
  const tierOf = ({ box = 0, met = false, again = false } = {}) => (met || again || box <= 1 ? "A" : box === 2 ? "B" : "C");

  /** The question of kind `kind` for `e`, or null when it cannot be built (too few options). */
  function make(kind, e, ctx, rand) {
    const ex = { kind, id: e.id, opts: null, answer: e.id, tiles: null, slots: 0, tones: null, cloze: null, hint: 0, picked: null, placed: [], toneIn: [] };
    if (CHOICE.has(kind)) {
      const others = distractors(e, ctx.words || [], 3, ctx, rand, { listen: LISTEN.has(kind), show: WORD_OPTS.has(kind) ? "word" : "meaning" });
      if (others.length < 3) return null;
      ex.opts = shuffle([e.id, ...others], rand);
    }
    if (kind === "cloze" || kind === "clozeType") {
      ex.cloze = cloze(e, ctx.pack, ctx.cfg || {}, ctx);
      if (!ex.cloze) return null;
    }
    if (kind === "tiles") Object.assign(ex, tiles(e, ctx.pack, ctx.cfg || {}, ctx.words || [], rand, ctx));
    if (kind === "tone") {
      ex.tones = tones(e);
      if (!ex.tones) return null;
    }
    return ex;
  }

  /**
   * The question for `e`: a kind of its tier at random (typing the word weighs double in C), not
   * the kind of the step before when another can be asked, from a tier below if need be (under A,
   * "word"; never for the word's own tier C, whose typed answer is what makes it known), so a tier
   * with one kind it can ask does not ask it every time; a tier with nothing falls to the one
   * below; at the bottom "meaning", and with too few words for options the 0.6 card.
   */
  function choose(e, ctx, prevKind, rand) {
    const t = tierOf(ctx);
    const chain = t === "C" ? ["C", "B", "A"] : t === "B" ? ["B", "A"] : ["A"];
    const skip = new Set(ctx.exclude || []);
    const can = (k) => !skip.has(k) && eligible(k, e, ctx);
    /** One of `kinds` at random that can be built, or null. */
    const pick = (tier, kinds) => {
      while (kinds.length) {
        const weights = kinds.map((k) => (tier === "C" && k === "recall" ? 2 : 1));
        let r = rand() * weights.reduce((a, b) => a + b, 0);
        let kind = kinds[kinds.length - 1];
        for (let i = 0; i < kinds.length; i++) if ((r -= weights[i]) < 0) {
          kind = kinds[i];
          break;
        }
        const ex = make(kind, e, ctx, rand);
        if (ex) return ex;
        kinds = kinds.filter((k) => k !== kind);
      }
      return null;
    };
    for (let i = 0; i < chain.length; i++) {
      const tier = chain[i];
      const kinds = TIERS[tier].filter(can);
      if (!kinds.length) continue;
      const ex = pick(tier, kinds.filter((k) => k !== prevKind));
      if (ex) return ex;
      if (!kinds.includes(prevKind)) continue;
      // The word's own tier C asks again what it asked before rather than a choice from below:
      // a choice never carries a word to known (practice.js cap), so it would hold back a word
      // ready for it (one typed kind only: recall for Chinese and Japanese with no voice).
      if (tier === "C" && i === 0) {
        const again = pick(tier, [prevKind]);
        if (again) return again;
      }
      // Only the kind of the step before is left in this tier: another from below first.
      for (const low of chain.slice(i + 1)) {
        const other = pick(low, TIERS[low].filter((k) => k !== prevKind && can(k)));
        if (other) return other;
      }
      if (tier === "A" && prevKind !== "word" && can("word")) {
        const w = make("word", e, ctx, rand);
        if (w) return w;
      }
      const same = pick(tier, [prevKind]);
      if (same) return same;
    }
    const ex = meaningOf(ctx, e) ? make("meaning", e, ctx, rand) : null;
    if (ex) return ex;
    return { kind: "card", id: e.id };
  }

  /** "right" or "wrong" for an answer: an option's index, the tiles or tones placed, a typed check. */
  function outcome(ex, input) {
    if (KINDS[ex.kind]?.typed) return input === "ok" || input === "typo" ? "right" : "wrong";
    if (ex.kind === "tiles") return (input || []).join("") === (ex.answer || []).join("") ? "right" : "wrong";
    if (ex.kind === "tone") return (input || []).length === ex.tones.length && input.every((t, i) => t === ex.tones[i]) ? "right" : "wrong";
    return ex.opts?.[input] === ex.answer ? "right" : "wrong";
  }

  /** The grade an answer earns: wrong or given up "again", right with a hint "hard", else "good". */
  function gradeOf(result, hinted = false) {
    if (result === "wrong" || result === "gaveup") return "again";
    if (hinted && result === "right") return "hard";
    return "good";
  }

  const label = (kind) => (STR[kind] ? T(kind) : "");

  return { STR, KINDS, TIERS, CHOICE, WORD_OPTS, LISTEN, rng, seedOf, shuffle, eligible, tierOf, choose, make, distractors, optionText, optionParts, homophones, sameMeaning, tiles, cloze, tones, outcome, gradeOf, label };
})();
