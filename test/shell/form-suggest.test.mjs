// node --test test/shell/form-suggest.test.mjs
// The settings form's suggestions under a text option or a list's rows (src/form.js): an
// option's own `choices`, shown when its empty field gets the focus and filtered as the user
// types, and the app's (`suggest`), asked when the typing pauses and shown first.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";
import { renderForm } from "../../src/form.js";

const CHOICES = [
  { value: "https://www.theverge.com/rss/index.xml", label: "The Verge", detail: { en: "Tech", vi: "Công nghệ" } },
  { value: "https://dantri.com.vn/rss/home.rss", label: "Dân Trí", detail: { en: "Vietnam", vi: "Việt Nam" } },
  { value: "https://www.nasa.gov/news-release/feed/", label: "NASA", detail: { en: "Science", vi: "Khoa học" } },
];

/** A form for `schema` in the document, and every value it reported. */
function form(schema, value = {}, suggest = null, lang = "en") {
  const dom = fakeDom();
  const restore = dom.install();
  const changes = [];
  const f = renderForm(schema, value, (v) => changes.push(v), lang, null, null, suggest);
  dom.document.body.append(f.el);
  return { f, changes, restore, items: () => f.el.querySelectorAll(".f-sugg-item"), list: () => f.el.querySelector(".f-sugg") };
}

/** Types `text` into `input` as a person would: its value, then its input event. */
function type(input, text) {
  input.value = text;
  input.fire("input");
}

test("an empty field's focus shows every choice; typing narrows them, accents and case aside; a pick sets the option", (t) => {
  const { f, changes, restore, items, list } = form({ feed: { type: "url", choices: CHOICES } });
  t.after(restore);
  const input = f.el.querySelector("input");
  input.focus();
  input.fire("focus");
  assert.equal(list().hidden, false);
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["The Verge", "Dân Trí", "NASA"]);
  // What it is and where it comes from, under the name.
  assert.equal(items()[0].querySelector("span").textContent, "Tech · theverge.com");

  type(input, "dan TRI");
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["Dân Trí"]);
  // Its subject in either language finds it.
  type(input, "khoa hoc");
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["NASA"]);
  type(input, "nothing like it");
  assert.equal(list().hidden, true);

  type(input, "verge");
  items()[0].click();
  assert.equal(input.value, "https://www.theverge.com/rss/index.xml");
  assert.deepEqual(changes.at(-1), { feed: "https://www.theverge.com/rss/index.xml" });
  assert.equal(list().hidden, true);
});

test("in a list, a pick fills its row, and choices other rows hold are not offered again", (t) => {
  const schema = { feeds: { type: "url[]", default: [], choices: CHOICES } };
  const { f, changes, restore, items } = form(schema, { feeds: ["https://dantri.com.vn/rss/home.rss", ""] });
  t.after(restore);
  const rows = f.el.querySelectorAll(".f-item input");
  assert.equal(rows.length, 2);
  rows[1].focus();
  rows[1].fire("focus");
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["The Verge", "NASA"]);
  items()[1].click();
  assert.equal(rows[1].value, "https://www.nasa.gov/news-release/feed/");
  assert.deepEqual(changes.at(-1), { feeds: ["https://dantri.com.vn/rss/home.rss", "https://www.nasa.gov/news-release/feed/"] });
  // A row that holds something shows nothing on focus.
  rows[0].fire("focus");
  assert.ok(f.el.querySelectorAll(".f-sugg").every((l) => l.hidden));
});

test("the app's suggestions come after the pause, first, with what it says while it looks; a note is not picked", async (t) => {
  const asked = [];
  const suggest = {
    linked: () => [],
    delay: () => 0,
    busy: (key, spec, text) => (text.includes(".") ? `Looking on ${text}` : null),
    async find(key, spec, text) {
      asked.push([key, text]);
      return text === "nasa.gov"
        ? [{ label: "NASA feed", detail: "https://www.nasa.gov/news-release/feed/", value: "https://www.nasa.gov/news-release/feed/" }, { label: "Other", value: "https://www.nasa.gov/other" }]
        : [{ label: "No feed found", note: true }];
    },
  };
  const schema = { feeds: { type: "url[]", default: [], suggest: "feed", choices: CHOICES } };
  const { f, changes, restore, items } = form(schema, { feeds: [""] }, suggest);
  t.after(restore);
  const input = f.el.querySelector(".f-item input");
  input.focus();
  type(input, "nasa.gov");
  // At once: what it says while looking, then the choices that match.
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["Looking on nasa.gov", "NASA"]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, [["feeds", "nasa.gov"]]);
  // The app's first; the choice it found too is shown once.
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["NASA feed", "Other"]);
  input.fire("keydown", { key: "ArrowDown" });
  input.fire("keydown", { key: "Enter" });
  assert.deepEqual(changes.at(-1), { feeds: ["https://www.nasa.gov/news-release/feed/"] });

  type(input, "x.example");
  await new Promise((r) => setTimeout(r, 5));
  const note = items()[0];
  assert.equal(note.getAttribute("aria-disabled"), "true");
  note.click();
  assert.equal(input.value, "x.example");
  // Arrows skip a note: there is nothing to mark.
  input.fire("keydown", { key: "ArrowDown" });
  assert.equal(note.getAttribute("aria-selected"), "false");
});

test("without choices or the app's suggestions a field is plain", (t) => {
  const { f, restore } = form({ feeds: { type: "url[]", default: [""] }, name: { type: "string" } });
  t.after(restore);
  assert.equal(f.el.querySelector(".f-suggest"), null);
});

test("in a list of objects, a pick fills its field and the item's fields still empty; others' values are not offered", async (t) => {
  const SERVICES = [
    { value: "https://github.com", label: "GitHub", set: { name: "GitHub" } },
    { value: "https://pypi.org", label: "PyPI", set: { name: "PyPI" } },
  ];
  // The app's servers, asked as soon as an empty field gets the focus (its `min` is 0).
  const asked = [];
  const suggest = {
    linked: () => [],
    min: () => 0,
    delay: () => 0,
    async find(key, spec, text) {
      asked.push([key, spec.suggest, text]);
      return [{ label: "shop", detail: "This PC · localhost:5173", value: "http://localhost:5173", set: { name: "shop" } }];
    },
  };
  const schema = { targets: { type: "list", item: { name: { type: "string" }, url: { type: "url", suggest: "server", choices: SERVICES } } } };
  const { f, changes, restore, items } = form(schema, { targets: [{ url: "https://pypi.org" }, { name: "Mine" }, {}] }, suggest);
  t.after(restore);
  const urls = f.el.querySelectorAll(".f-item input[type=url]");
  const names = f.el.querySelectorAll(".f-item input[type=text]");
  assert.equal(urls.length, 3);

  // The third row: on focus, its choices at once (not PyPI, the first row's), then the app's first.
  urls[2].focus();
  urls[2].fire("focus");
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["GitHub"]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, [["targets", "server", ""]]);
  assert.deepEqual(items().map((i) => i.querySelector("b").textContent), ["shop", "GitHub"]);
  items()[0].click();
  assert.equal(urls[2].value, "http://localhost:5173");
  assert.equal(names[2].value, "shop");
  assert.deepEqual(changes.at(-1).targets[2], { url: "http://localhost:5173", name: "shop" });

  // The second row has a name of its own: the pick keeps it.
  urls[1].focus();
  urls[1].fire("focus");
  type(urls[1], "git");
  items().find((i) => i.querySelector("b").textContent === "GitHub").click();
  assert.deepEqual(changes.at(-1).targets[1], { name: "Mine", url: "https://github.com" });
  assert.equal(names[1].value, "Mine");
});

test("a field's new error waits while it is typed in, shows once the user leaves it, and one shown goes once fixed", (t) => {
  const { f, restore } = form({ feed: { type: "url" }, other: { type: "url" }, on: { type: "boolean" } });
  t.after(restore);
  const [feed, other, on] = f.el.querySelectorAll("input");
  const row = (input) => input.closest(".f-row");
  const msg = (input) => row(input).querySelector(".f-msg");
  // "zoom.us" is no URL yet, but the user is still typing (a suggestion may come).
  feed.focus();
  type(feed, "zoom.us");
  f.setErrors({ feed: '"zoom.us" is not a valid URL', other: "Required", on: "Wrong" });
  assert.equal(msg(feed).hidden, true);
  assert.equal(row(feed).classList.contains("bad"), false);
  // Another field's error shows at once.
  assert.equal(msg(other).hidden, false);
  assert.equal(msg(on).hidden, false);
  // Leaving the field shows it; moving within the field does not.
  row(feed).fire("focusout", { relatedTarget: feed });
  assert.equal(msg(feed).hidden, true);
  other.focus();
  row(feed).fire("focusout", { relatedTarget: other });
  assert.equal(msg(feed).hidden, false);
  assert.equal(msg(feed).textContent, '"zoom.us" is not a valid URL');
  // Back in it, a shown error follows the typing and goes once fixed.
  feed.focus();
  type(feed, "zoom.usx");
  f.setErrors({ feed: '"zoom.usx" is not a valid URL' });
  assert.equal(msg(feed).textContent, '"zoom.usx" is not a valid URL');
  type(feed, "https://www.zoomstatus.com");
  f.setErrors({});
  assert.equal(msg(feed).hidden, true);
  // A switch is not typed in: its error shows while it has the focus.
  on.focus();
  f.setErrors({ on: "Wrong" });
  assert.equal(msg(on).hidden, false);
});
