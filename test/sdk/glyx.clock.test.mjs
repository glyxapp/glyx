// node --test test/sdk/glyx.clock.test.mjs
// The Clock draws every second when it shows seconds: a tick sets the text of the nodes it has and
// adds or removes none (the SDK measures the page again whenever nodes change), and the date, the
// day's line and the zones are drawn again only when the minute or the options change.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const source = readFileSync(new URL("../../plugins/glyx.clock/main.js", import.meta.url), "utf8");

/** The page with elements that keep their children and count how often they are replaced. */
function load({ config, variant = "digital" }) {
  const els = new Map();
  const text = (value) => ({ nodeType: 3, nodeValue: value });
  function el(tag = "div") {
    const n = {
      tag, dataset: {}, style: {}, childNodes: [], replaced: 0, className: "", attrs: {}, hidden: false, title: "",
      classList: { toggle() {} },
      append(...c) {
        n.childNodes.push(...c.map((x) => (typeof x === "string" ? text(x) : x)));
      },
      replaceChildren(...c) {
        n.replaced++;
        n.childNodes = [];
        n.append(...c);
      },
      setAttribute: (k, v) => (n.attrs[k] = v),
      querySelector: (sel) => n.childNodes.find((c) => c.className === sel.slice(1)) ?? null,
      get firstChild() {
        return n.childNodes[0] ?? null;
      },
      get textContent() {
        return n.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
      },
      set textContent(v) {
        n.childNodes = v ? [text(String(v))] : [];
      },
    };
    return n;
  }
  const byId = (id) => els.get(id) ?? (els.set(id, el()), els.get(id));
  let now = Date.UTC(2026, 10, 17, 9, 30, 5);
  class FakeDate extends Date {
    constructor(...a) {
      super(...(a.length ? a : [now]));
    }
    static now = () => now;
  }
  let def;
  const built = [];
  const win = {
    Date: FakeDate, Math, JSON, Object, Number, String, Array, Map, Node: { TEXT_NODE: 3 },
    Intl: { DateTimeFormat: class extends Intl.DateTimeFormat { constructor(...a) { super(...a); built.push(a); } } },
    document: { getElementById: byId, querySelector: () => el(), createElement: el, createElementNS: el },
    host: { t: (s) => s.en, locale: "en", timeZone: "UTC", variant, onTheme() {}, widget: (d) => (def = d) },
  };
  vm.runInNewContext(source, hostHelpers(win));
  const draw = () => def.render({ config });
  return { byId, draw, built, tick: (ms) => (now += ms) };
}

test("a second's tick sets text and replaces no node", () => {
  const p = load({ config: { hour24: true, seconds: true, zones: [{ tz: "Asia/Ho_Chi_Minh" }] } });
  p.draw();
  const time = p.byId("time");
  const zones = p.byId("zones");
  assert.equal(time.textContent, "09:30:05");
  assert.equal(p.byId("date").textContent, "Tuesday, November 17");
  assert.equal(zones.childNodes.length, 1);
  const [timeDrawn, zonesDrawn, formats] = [time.replaced, zones.replaced, p.built.length];
  p.tick(1000);
  p.draw();
  assert.equal(time.textContent, "09:30:06");
  assert.equal(time.replaced, timeDrawn, "the time's nodes stay");
  assert.equal(zones.replaced, zonesDrawn, "the zones are not drawn again within the minute");
  assert.equal(p.built.length, formats, "no formatter is built again");
  p.tick(54000);
  p.draw();
  assert.equal(time.textContent, "09:31:00");
  assert.equal(zones.replaced, zonesDrawn + 1, "the zones follow the minute");
});

test("an option that changes what is drawn draws it again at once", () => {
  const config = { hour24: true, seconds: true, zones: [] };
  const p = load({ config });
  p.draw();
  const time = p.byId("time");
  config.hour24 = false;
  p.draw();
  assert.equal(time.textContent, "09:30:05AM", "the time with its AM / PM part");
  assert.equal(time.childNodes.length, 3);
  config.zones = [{ tz: "Europe/Paris" }];
  p.draw();
  assert.equal(p.byId("zones").childNodes.length, 1);
  config.seconds = false;
  p.draw();
  assert.equal(time.textContent, "09:30AM");
});
