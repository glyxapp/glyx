// The shell's words in the language of Windows, as the widgets get theirs (host.js LOCALE,
// host.locale): English as the code writes it, Vietnamese from src/locales/vi/, looked up by the
// English text. A text with no translation shows in English. `{name}` in a text takes the value
// of `vars.name`, so a sentence keeps its order in each language.
//
//   t("Delete page \"{name}\"?", { name })      t("Save")
//
// The words of a language are loaded only on a computer that speaks it, before any module that
// imports this one runs (a top-level await): an English Windows loads none of them.
//
// What the host (Rust) writes is English, and stays so in its log: hostText() puts a message of
// it shown to the user in this language, by its exact English or by a pattern whose {name} parts
// match any text (src/locales/vi/host.js); host.js `invoke` does so for every error it returns.
//
// The page's own static words (index.html) carry `data-t`: their title, aria-label and
// placeholder, and with data-t="text" their text, are put in this language once, as this loads.

/** The languages the shell has words for besides English, and where they are. */
const LANGUAGES = { vi: () => Promise.all([import("./locales/vi/index.js"), import("./locales/vi/host.js")]) };

const lang = String(globalThis.navigator?.language || "en").toLowerCase().split("-")[0];
let words = null;
/** The host's messages: by exact English, and the patterns of those with {names}: [regex, names, translation]. */
let hostWords = null;
let hostPatterns = [];

async function load(l) {
  const [shell, host] = await LANGUAGES[l]();
  words = shell.default;
  hostWords = host.default;
  hostPatterns = Object.entries(hostWords).filter(([en]) => /\{\w+\}/.test(en)).map(([en, tr]) => {
    const names = [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const re = en.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)");
    return [new RegExp(`^${re}$`), names, tr];
  });
}
if (LANGUAGES[lang]) {
  try {
    await load(lang);
  } catch (e) {
    console.error("the shell's words in", lang, "did not load:", e);
  }
}

/** `en` in this computer's language, `{name}` in it filled from `vars`. */
export function t(en, vars) {
  let s = words?.[en] ?? en;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** A message the host wrote, in this computer's language; one with no translation as it came. */
export function hostText(msg) {
  if (!hostWords || typeof msg !== "string") return msg;
  if (Object.hasOwn(hostWords, msg)) return hostWords[msg];
  for (const [re, names, tr] of hostPatterns) {
    const m = re.exec(msg);
    // What fills it may be a message of the host's too ("The sync server is full ({e})").
    if (m) return tr.replace(/\{(\w+)\}/g, (all, k) => (names.includes(k) ? hostText(m[names.indexOf(k) + 1]) : all));
  }
  return msg;
}

/** An error the host returned (`{ code, message }`, or a string), its message in this computer's language. */
export function hostError(e) {
  if (!hostWords) return e;
  if (typeof e === "string") return hostText(e);
  if (e && typeof e.message === "string") {
    const message = hostText(e.message);
    if (message !== e.message) {
      try {
        e.message = message;
      } catch {
        return { ...e, code: e.code, message };
      }
    }
  }
  return e;
}

/** The language the shell speaks: "vi", or "en" for every other. */
export const shellLanguage = () => (words ? lang : "en");

/** Speaks `l` from now on ("en" or one of LANGUAGES): for tests. */
export async function useLanguage(l) {
  if (LANGUAGES[l]) return load(l);
  words = hostWords = null;
  hostPatterns = [];
}

/** Puts the static words of `root` (elements with data-t) in this language. */
export function translateStatic(root = globalThis.document) {
  if (!words || !root?.querySelectorAll) return;
  for (const el of root.querySelectorAll("[data-t]")) {
    for (const a of ["title", "aria-label", "placeholder"]) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
    if (el.dataset.t === "text") el.textContent = t(el.textContent.trim());
  }
}

translateStatic();
