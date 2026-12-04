// node --test test/shell/place-suggest.test.mjs
// The settings form's suggestions for a place option (src/place-suggest.js): Open-Meteo's
// geocoding asked as the widget being set up, its answer as picks that fill the place's name and
// coordinates.
import test from "node:test";
import assert from "node:assert/strict";
import { placeSuggest, places } from "../../src/place-suggest.js";

const VINH = [
  { name: "Vinh", admin1: "Tỉnh Nghệ An", country: "Việt Nam", latitude: 18.67337, longitude: 105.69232 },
  { name: "Vĩnh Long", admin1: "Vinh Long", country: "Việt Nam", latitude: 10.25369, longitude: 105.97232 },
  { name: "Thành phố Hồ Chí Minh", admin1: "Thành phố Hồ Chí Minh", country: "Việt Nam", latitude: 10.82302, longitude: 106.62965 },
];

test("each place is a pick: its name, where it is, and the name and coordinates it fills", () => {
  const out = places(VINH, "location");
  assert.deepEqual(out[0], { label: "Vinh", detail: "Tỉnh Nghệ An, Việt Nam", set: { location: "Vinh", latitude: 18.6734, longitude: 105.6923 } });
  // A province of the same name as the place is not said twice.
  assert.equal(out[2].detail, "Việt Nam");
});

test("places without coordinates or a name are left out, and the same place once", () => {
  const out = places([{ name: "X" }, { latitude: 1, longitude: 2 }, VINH[0], { ...VINH[0], latitude: 18.7 }], "location");
  assert.deepEqual(out.map((p) => p.label), ["Vinh"]);
  assert.deepEqual(places(undefined, "location"), []);
});

test("it asks as the widget, in the user's language, once per text, and says what typing empties", async () => {
  const calls = [];
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    return { status: 200, text: JSON.stringify({ results: VINH }) };
  };
  const s = placeSuggest(invoke, "weather-2", "vi-VN");
  const spec = { type: "string", suggest: "place" };
  const out = await s.find("location", spec, " Vinh ");
  assert.equal(out.length, 3);
  assert.equal(calls.length, 1);
  const [cmd, { instanceId, method, args, frame }] = calls[0];
  assert.equal(cmd, "plugin_call");
  assert.equal(instanceId, "weather-2");
  assert.equal(method, "fetch");
  assert.equal(frame, null);
  const url = new URL(args.url);
  assert.equal(url.origin + url.pathname, "https://geocoding-api.open-meteo.com/v1/search");
  assert.equal(url.searchParams.get("name"), "Vinh");
  assert.equal(url.searchParams.get("language"), "vi");
  // The same text again is not asked again.
  await s.find("location", spec, "vinh");
  assert.equal(calls.length, 1);
  assert.deepEqual(s.linked("location", spec), ["latitude", "longitude"]);
  // Other options are not places.
  assert.deepEqual(await s.find("units", { type: "string" }, "Vinh"), []);
  assert.deepEqual(s.linked("units", { type: "string" }), []);
});

test("an error status is no suggestions; a refused call fails, and is asked again next time", async () => {
  assert.deepEqual(await placeSuggest(async () => ({ status: 500, text: "" }), "w").find("location", { suggest: "place" }, "Hue"), []);
  let n = 0;
  const s = placeSuggest(async () => {
    n++;
    throw new Error("denied");
  }, "w");
  await assert.rejects(s.find("location", { suggest: "place" }, "Hue"));
  await assert.rejects(s.find("location", { suggest: "place" }, "Hue"));
  assert.equal(n, 2);
});
