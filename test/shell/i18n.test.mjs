// The shell's words in Vietnamese (src/i18n.js, src/locales/vi/): every text the code puts
// through t() has a translation, with the same {names} in it; no translation is of a text the
// code no longer has; every file of the folder is in its index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replaceAll("\r\n", "\n");
const sources = () => {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(new URL(dir, root), { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== "locales") walk(`${dir}${e.name}/`);
      else if (e.name.endsWith(".js") && `${dir}${e.name}` !== "src/i18n.js") out.push(`${dir}${e.name}`);
    }
  };
  walk("src/");
  return out.concat(["src/index.html"]);
};

/** The texts put through t("…") (or '…', or `…` with no ${}) in `code`. */
function texts(code) {
  const out = [];
  for (const m of code.matchAll(/(?<![\w.$])t\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$])*`)/g)) {
    const q = m[1];
    if (q[0] === '"') out.push(JSON.parse(q));
    else out.push(q.slice(1, -1).replace(/\\(.)/g, "$1"));
  }
  return out;
}

/** The static words of index.html (data-t): their attributes and text. */
function staticTexts(html) {
  const out = [];
  for (const m of html.matchAll(/<[^>]*\bdata-t(?:="text")?[^>]*>([^<]*)/g)) {
    for (const a of m[0].matchAll(/\b(?:title|aria-label|placeholder)="([^"]*)"/g)) out.push(a[1]);
    if (/data-t="text"/.test(m[0]) && m[1].trim()) out.push(m[1].trim());
  }
  return out;
}

// host.js is the host's messages (hostText), checked against the Rust below, not against t().
const files = readdirSync(new URL("src/locales/vi/", root)).filter((f) => f.endsWith(".js") && f !== "index.js" && f !== "host.js");
const dicts = Object.fromEntries(await Promise.all(files.map(async (f) => [f, (await import(new URL(`src/locales/vi/${f}`, root))).default])));
const all = Object.assign({}, ...Object.values(dicts));
const used = new Set(sources().flatMap((p) => (p.endsWith(".html") ? staticTexts(read(p)) : texts(read(p)))));
const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("every text the shell puts through t() has its Vietnamese", () => {
  const missing = [...used].filter((s) => !(s in all));
  assert.deepEqual(missing, [], `no translation in src/locales/vi/ for:\n${missing.join("\n")}`);
});

test("a translation has the same {names} as its English, and is not empty", () => {
  for (const [f, d] of Object.entries(dicts)) {
    for (const [en, vi] of Object.entries(d)) {
      assert.equal(typeof vi, "string", `${f}: "${en}"`);
      assert.ok(vi.trim(), `${f}: "${en}" is empty`);
      assert.deepEqual(names(vi), names(en), `${f}: "${en}"`);
    }
  }
});

test("no translation is of a text the shell no longer has, and two files agree on one they share", () => {
  for (const [f, d] of Object.entries(dicts)) {
    const stale = Object.keys(d).filter((en) => !used.has(en));
    assert.deepEqual(stale, [], `${f} translates what nothing asks for`);
    for (const [g, e] of Object.entries(dicts)) for (const en of Object.keys(d)) if (g !== f && en in e) assert.equal(e[en], d[en], `${f} and ${g}: "${en}"`);
  }
});

test("every file of src/locales/vi is in its index", () => {
  const index = read("src/locales/vi/index.js");
  for (const f of files) assert.match(index, new RegExp(`from "\\./${f.replace(".", "\\.")}"`), f);
});

test("t() speaks the language of Windows: English by default, Vietnamese when asked, {names} filled", async () => {
  const { t, useLanguage, shellLanguage } = await import(new URL("src/i18n.js", root));
  await useLanguage("en");
  assert.equal(t("Delete page \"{name}\"?", { name: "Home" }), 'Delete page "Home"?');
  assert.equal(shellLanguage(), "en");
  await useLanguage("vi");
  const [en, vi] = Object.entries(all)[0] || ["x", "x"];
  assert.equal(t(en), vi);
  assert.equal(t("A text with no translation"), "A text with no translation");
  await useLanguage("en");
});

