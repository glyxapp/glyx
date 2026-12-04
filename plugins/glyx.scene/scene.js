// The widget's picture (index.html #scene, scene.css): a cabin by a lake, mountains and
// a city across the water, painted (scene/land/*.webp: one panorama for each light), under a
// sky painted too (scene/sky/*.webp, the sun and the moon), put together here to follow the
// place's clock and weather. The paintings are made by tools/weather/scene.py from
// docs/weather-scene. state() says what the picture shows for a moment and its conditions
// (pure, tested in test/sdk/glyx.scene.test.mjs); create() draws it. Everything that moves is
// a CSS animation of transform or opacity, so the picture costs nothing while it is still, and
// is paused while the card is not seen.
(function (root) {
  "use strict";
  const DAY = 86400e3;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const css = (c) => `rgb(${c.map((v) => Math.round(clamp(v, 0, 255))).join(" ")})`;

  // The sky's colours by the sun's height `h` (-1 midnight, 0 on the horizon, 1 noon): from its
  // top to the horizon, and the deck of cloud over it when overcast.
  const NAMES = ["top", "mid", "low", "cloud"];
  const STOPS = [
    [-0.3, "070b1e", "0f1638", "1d2650", "2a3358"],
    [-0.1, "141a45", "3b3270", "a05a86", "5a4a80"],
    [0.02, "2f4a8c", "b9739a", "ffb37a", "f0a890"],
    [0.18, "4f86cf", "a9c4e6", "ffe0a8", "fff0dc"],
    [0.45, "3d8be0", "7dbcf2", "cfeafc", "ffffff"],
  ].map(([h, ...cs]) => [h, cs.map(hex)]);

  // Where things are in the cabin's half of the panorama (its right half), as fractions of that
  // half's width and of the height: the chimney the smoke rises from, the fire pit, the bulbs
  // along the porch, the lights that glow at night (with their size, of the height), the open
  // water that glints.
  const CABIN = {
    smoke: [0.736, 0.598],
    fire: [0.539, 0.87],
    bulbs: [[0.548, 0.728], [0.568, 0.732], [0.588, 0.733], [0.608, 0.732], [0.628, 0.728]],
    lights: [[0.68, 0.757, 0.07], [0.643, 0.748, 0.045], [0.357, 0.77, 0.05]],
    glints: [[0.31, 0.69], [0.41, 0.71], [0.47, 0.675], [0.36, 0.735]],
    // Two swans in the middle of the lake: where each sets out (its waterline), how far it
    // swims before turning back (of the half's width), and its painting's width over its height.
    swans: [[0.27, 0.7, 0.2, 1.22], [0.215, 0.706, 0.2, 1.58]],
    // Who lives here: butterflies over the flowers by day (with their colours), an owl in the
    // right-hand pine by night.
    butterflies: [[0.52, 0.8, "#ffb347"], [0.87, 0.775, "#fff6e0"]],
    owl: [0.945, 0.684],
  };
  // The far side, on the same scale (left of the cabin's half is below 0): the waterfall (its
  // foot, and its height), the pavilion's lantern, the TV tower's light, the lamps along the
  // bridge, some windows in the city; the mist among the peaks (with its width, of the height);
  // where a fish jumps, the sailboat (where it sets out and how
  // far it sails).
  const FAR = {
    waterfall: [-0.606, 0.62, 0.06],
    pavilion: [-0.314, 0.533],
    beacon: [0.779, 0.486],
    bridge: [[0.4, 0.601], [0.43, 0.597], [0.46, 0.597], [0.49, 0.602]],
    windows: [[0.63, 0.585], [0.72, 0.535], [0.86, 0.515], [0.96, 0.55]],
    mist: [[-0.86, 0.598, 0.5], [-0.22, 0.6, 0.6], [0.36, 0.602, 0.3]],
    fish: [[0.4, 0.712], [-0.4, 0.7]],
    boat: [0.6, 0.655, -0.9],
  };
  // The paintings of the land (scene/land/<name>.webp), each with the colour of its ground where
  // the picture ends; the painted clouds (scene/cloud-<n>.webp) by their width over their
  // height: what tools/weather/scene.py printed. The first three are near clouds, full and
  // overhead; the last three far ones, flat banks low over the far shore (src/clouds.png's rows).
  const GROUND = { day: "438521", dawn: "35722c", golden: "3e4c18", night: "012035", "snow-day": "9dc0f3", "snow-night": "2052a9" };
  const CLOUDS = [1.5, 1.19, 1.82, 3.53, 4.99, 8.82];
  const NEAR = 3;

  function palette(h) {
    const k = STOPS.findIndex(([at]) => h < at);
    if (k === 0) return STOPS[0][1];
    if (k < 0) return STOPS[STOPS.length - 1][1];
    const [h0, a] = STOPS[k - 1];
    const [h1, b] = STOPS[k];
    return a.map((c, i) => mix(c, b[i], (h - h0) / (h1 - h0)));
  }

  /** A colour under cloud: towards a cool grey of its own lightness by `grey`, darker by `dim`. */
  function tone(c, grey, dim) {
    const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    return mix(c, [l * 0.96, l * 0.99, l * 1.06], grey).map((v) => v * (1 - dim * 0.5));
  }

  /**
   * The paintings for the sun's height `h`: `a` under `b`, which shows by `t` (0 to 1). Day
   * turns to night through the low sun's light, the dawn's in the `morning` and the sunset's
   * after noon; under snow, straight from one to the other. A painting that was not made gives
   * way to the nearest one that was (`have`: their names).
   */
  function plates(h, snow, morning = false, have = Object.keys(GROUND)) {
    const or = (name, other) => (have.includes(name) ? name : other);
    const day = snow ? or("snow-day", "day") : "day";
    const night = snow ? or("snow-night", or("night", day)) : or("night", "day");
    const low = snow ? null : morning ? or("dawn", or("golden", null)) : or("golden", null);
    const fade = (a, b, from, to) => ({ a, b, t: clamp((from - h) / (from - to), 0, 1) });
    if (!low) return fade(day, night, 0.2, -0.15);
    return h > 0.08 ? fade(day, low, 0.24, 0.08) : fade(low, night, 0, -0.2);
  }

  /**
   * Where the sun or the moon is at `clock`: `h` its height (see STOPS), `f` how far it is along
   * its way across (0 rising, 1 setting). All times are ms on one clock, the place's. Without a
   * sunrise before a sunset that day (polar day or night), the height is `isDay`'s.
   */
  function orbit({ clock, sunrise, sunset, prevSunset, nextSunrise, isDay }) {
    if (!(sunset > sunrise) || !Number.isFinite(clock)) return { h: isDay ? 0.7 : -0.7, f: 0.5, orb: isDay ? "sun" : "moon" };
    if (clock >= sunrise && clock < sunset) {
      const f = (clock - sunrise) / (sunset - sunrise);
      return { h: Math.sin(Math.PI * f), f, orb: "sun" };
    }
    const before = clock < sunrise;
    const from = before ? (prevSunset < sunrise ? prevSunset : sunset - DAY) : sunset;
    const to = before ? sunrise : (nextSunrise > sunset ? nextSunrise : sunrise + DAY);
    const f = clamp((clock - from) / (to - from), 0, 1);
    return { h: -Math.sin(Math.PI * f), f, orb: "moon" };
  }

  /** The moon's age at `ms`, 0 to 1: 0 new, 0.5 full (from the new moon of 2000-01-06 18:14 UTC). */
  function moonPhase(ms) {
    const p = ((ms / DAY - 10962.76) / 29.530588853) % 1;
    return p < 0 ? p + 1 : p;
  }

  /**
   * What the picture shows. `kind` and `intensity` are main.js ambientOf()'s, `code` the WMO code
   * (how much of the sky the clouds take), `wind` in km/h, `temp` in °C, `humidity` in %.
   */
  function state(input) {
    const { kind = "clear", intensity = 0.65, code = 0, wind = 0, temp = null, humidity = null } = input;
    const { h, f, orb } = orbit(input);
    const cover = { clear: code === 1 ? 0.2 : 0, clouds: code === 2 ? 0.5 : 1, fog: 0.7, drizzle: 0.85 }[kind] ?? 1;
    const grey = { clear: code === 1 ? 0.05 : 0, clouds: code === 2 ? 0.15 : 0.6, fog: 0.55, drizzle: 0.65, rain: 0.75, snow: 0.6, storm: 0.85 }[kind] ?? 0;
    const dim = { clouds: code === 2 ? 0 : 0.12, fog: 0.05, drizzle: 0.18, rain: 0.25 + 0.2 * intensity, snow: 0.08, storm: 0.7 }[kind] ?? 0;
    const precip = ["drizzle", "rain", "snow", "storm"].includes(kind) ? (kind === "storm" ? "rain" : kind) : "";
    const dry = kind === "clear" || kind === "clouds";
    const snow = kind === "snow";
    // How much of the day's light there is, for what has a day and a night colour of its own.
    const light = clamp((h + 0.1) / 0.35, 0, 1);
    const sun = orb === "sun";
    // The half of the day the dawn belongs to: the sun rising, or the night before it does.
    const morning = sun ? f < 0.5 : f >= 0.5;

    const colors = Object.fromEntries(palette(h).map((c, i) => [NAMES[i], tone(c, grey, dim)]));
    // Rain clouds are darker than the sky they hang in.
    colors.cloud = mix(colors.cloud, tone(hex("5b6478"), 0, dim), grey * 0.7);
    // The sun is red on the horizon and pales as it climbs.
    colors.sun = h < 0.3 ? mix(hex("ff6a3a"), hex("fff1b8"), clamp(h / 0.3, 0, 1) ** 0.7) : hex("fff1b8");
    colors.fog = mix(hex("3a4468"), hex("eef2f6"), light);
    // The light the clouds are lit by, at their tops and at their bases (their white is
    // multiplied by it, scene.css .sc-clouds): white by day; under a low sun gold on top and rose
    // beneath, as the painted dawn and sunset skies have them; blue-grey at night; grey in rain.
    const warm = clamp(1 - Math.abs(h - 0.02) / 0.38, 0, 1) * (1 - grey);
    const dark = (c) => mix(c, hex("4c5578"), clamp((0.05 - h) / 0.3, 0, 1) * 0.85);
    // Rain clouds are heavy and slate-grey, lighter on top than beneath.
    const wetTop = (c) => mix(c, hex("aab0bc"), grey * 0.9);
    const wetBase = (c) => mix(c, hex("5d6474"), grey * 0.9);
    colors.ctop = dark(wetTop(mix(hex("ffffff"), hex("ffc27a"), warm)));
    colors.cbase = dark(wetBase(mix(hex("f4f2ff"), hex("e2688f"), warm)));

    // The land under cloud: its paintings lose colour and light (a CSS filter), and so does the
    // ground that continues them, by the same sum.
    const land = plates(h, snow, morning);
    const sat = 1 - grey * 0.55;
    const bright = 1 - dim * 0.45;
    const ground = mix(hex(GROUND[land.a]), hex(GROUND[land.b]), land.t);
    const lum = 0.2126 * ground[0] + 0.7152 * ground[1] + 0.0722 * ground[2];
    colors.ground = ground.map((v) => (lum + (v - lum) * sat) * bright);

    const orbOp = kind === "fog" ? 0.35 : clamp(1 - cover * 1.1 + (cover <= 0.5 ? 0.15 : 0), 0, 1);
    // How low the sun is: 1 on the horizon, 0 from a little way up.
    const low = sun ? clamp(1 - h / 0.35, 0, 1) : 0;
    const stars = kind === "fog" ? 0 : clamp((-h - 0.05) / 0.2, 0, 1) * (1 - cover) ** 1.5;

    return {
      h, f, orb, kind, precip, intensity, cover, grey, dim, snow, land, sat, bright, orbOp, stars, morning,
      // Rising and setting, the sun looks a little larger.
      orbSize: 1 + low * 0.3,
      // The water glints under the sun and, fainter, under the moon; the lights of the place
      // glow from dusk to dawn; a clear night has its shooting stars.
      glint: precip || kind === "fog" ? 0 : orbOp * (sun ? clamp(h / 0.15, 0, 1) : 0.45) * (snow ? 0 : 1),
      // The colour of the light on the water: gold low down, white high up, silver under the moon.
      pathColor: sun ? mix(hex("ffc46b"), hex("fff8e6"), clamp(h / 0.45, 0, 1)) : hex("dfe8ff"),
      lights: h < -0.04,
      shoot: stars > 0.6,
      phase: moonPhase(input.clock),
      night: h < 0,
      // How much light the clouds have besides their colour (colors.ctop, cbase): less at night
      // and under rain. (They keep the sun's last light a while after it set.)
      cloudLight: (0.28 + 0.72 * clamp((h + 0.25) / 0.3, 0, 1)) * (1 - grey * 0.3 - dim * 0.35),
      // The painted skies, one over the other: the day's, the dawn's or the sunset's (which, by
      // the half of the day) by `skyLow`, the night's by `skyNight`, the overcast one by
      // `skyOver`, as dark as the hour and the weather make it.
      // (Within about an hour of sunrise and sunset: past that the sky is the day's.)
      skyLow: clamp((0.3 - h) / 0.22, 0, 1),
      skyNight: clamp((0.02 - h) / 0.22, 0, 1),
      skyOver: clamp(grey * 1.25, 0, 1),
      skyOverLight: (0.22 + 0.78 * light) * (1 - dim * 0.5),
      skyLight: 1 - dim * 0.35,
      // How low the sun is, for its painting: the pale disc of the day gives way to the warm one.
      low,
      // The glow on the horizon: around the low sun, and after it set or before it rises (where).
      glow: (sun ? clamp(1 - h / 0.3, 0, 1) * 0.6 : clamp(1 + h / 0.25, 0, 1) * 0.4) * (1 - grey),
      glowF: sun ? f : f < 0.5 ? 1 : 0,
      glowColor: sun ? hex("ffae6b") : hex("c86a8f"),
      storm: kind === "storm",
      fog: kind === "fog" ? 0.9 : 0,
      // Haze over the far shore: some when the air is humid, most of it in fog, which takes the
      // distance first.
      haze: kind === "fog" ? 0.85 : clamp(((humidity ?? 0) - 55) / 45, 0, 1) * 0.35,
      smoke: temp != null && temp < 16,
      // Who is about: the swans on the lake until dark, unless it storms or the lake is freezing;
      // birds and butterflies by day, when it is dry (butterflies want warmth and little wind);
      // bats from dusk, fireflies on warm nights, the owl whenever the night is quiet.
      swans: h > -0.05 && !snow && kind !== "storm" && !(kind === "rain" && intensity >= 0.6),
      flies: h < -0.15 && dry && temp != null && temp >= 20,
      birds: h > 0.12 && dry && wind < 35,
      butterflies: h > 0.2 && dry && wind < 25 && (temp == null || temp >= 15),
      bats: h < -0.02 && dry && wind < 35,
      owl: h < -0.15 && kind !== "storm" && !(kind === "rain" && intensity >= 0.6),
      // On the water by day: a fish that jumps now and then, a sailboat out unless it storms,
      // rains hard or snows. The mist among the peaks, most at dawn and in fog.
      fish: h > 0.05 && !snow && (dry || kind === "drizzle"),
      boat: h > 0.02 && !snow && kind !== "storm" && !(kind === "rain" && intensity >= 0.6),
      mist: kind === "fog" ? 0.95 : clamp((0.3 + (morning && h > -0.1 && h < 0.45 ? 0.45 : 0) + clamp(((humidity ?? 0) - 60) / 40, 0, 1) * 0.3) * (h < -0.1 ? 0.6 : 1), 0, 1),
      // The slant of what falls (degrees, snow drifts further; the smoke leans with it), and
      // the seconds a cloud takes to cross a card as wide as it is tall.
      slant: clamp(wind * (snow ? 1.2 : 0.9), 0, snow ? 35 : 28),
      drift: clamp(260 - wind * 7, 45, 260),
      colors,
    };
  }

  // The moon's lit part in a disc of radius 9: the limb on the lit side, then the terminator, an
  // ellipse as wide as the phase makes it. Drawn waxing (lit on the right); waning is mirrored.
  function moonPath(phase) {
    const q = phase < 0.5 ? phase : 1 - phase;
    const rx = (9 * Math.abs(Math.cos(2 * Math.PI * q))).toFixed(2);
    return `M0 -9A9 9 0 0 1 0 9A${rx} 9 0 0 ${q > 0.25 ? 1 : 0} 0 -9Z`;
  }

  // A painting as wide as the card needs it: the panorama at the right (three times as wide as
  // tall, the cabin in its right half); to its left, for the widest cards, its left half (the
  // lake's bare shore under the mountains) again, every other one mirrored, so each edge meets
  // itself.
  const STRIP = `<div class="sc-strip">${'<i></i><i class="sc-m"></i>'.repeat(2)}<i class="sc-p"></i></div>`;
  const FLIES = [[12, 0.2], [30, 0.12], [47, 0.17], [58, 0.1], [90, 0.19]];
  // Something at (x, y) of the cabin's half, `size` of the height across: a point there, with
  // the thing centred on it (scene.css .sc-at), so the thing's own animation is free to move it.
  const at = ([x, y, size], cls, style = "", inner = "") => `<b class="sc-at" style="right:calc(var(--pr) + var(--pw) * ${((1 - x) / 2).toFixed(4)});bottom:calc(var(--ph) * ${(0.92 - y).toFixed(3)});--s:calc(var(--ph) * ${size})"><i class="${cls}" style="${style}">${inner}</i></b>`;
  // Small drawings in the pictures' manner: dark outline, clean colour.
  const SVG = (box, body) => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;
  const BOAT = SVG("-12 -22 24 26", `<path d="M1 -20L1 -2L-9 -2Z" fill="#fff" stroke="#24304a" stroke-width="1.2" stroke-linejoin="round"/><path d="M3 -15L3 -2L9 -2Z" fill="#ffd27a" stroke="#24304a" stroke-width="1.2" stroke-linejoin="round"/><path d="M-11 0H11L7 4H-7Z" fill="#c9443a" stroke="#24304a" stroke-width="1.2" stroke-linejoin="round"/>`);
  const BUTTERFLY = SVG("-10 -8 20 16", `<g class="sc-wl"><path d="M0 -1C-3 -8 -10 -8 -9 -2C-8 1 -4 1 0 0Z"/><path d="M0 0C-3 1 -8 3 -6 6C-4 8 -1 4 0 1Z"/></g><g class="sc-wr"><path d="M0 -1C3 -8 10 -8 9 -2C8 1 4 1 0 0Z"/><path d="M0 0C3 1 8 3 6 6C4 8 1 4 0 1Z"/></g><path d="M0 -4V5" stroke="#3a2a1a" stroke-width="1.3" stroke-linecap="round"/>`);
  const FISH = SVG("-8 -4 16 8", `<path d="M-6 0Q-2 -4 3 -1L7 -4L6 0L7 4L3 1Q-2 4 -6 0Z" fill="#ffb347" stroke="#3a2a1a" stroke-width=".9" stroke-linejoin="round"/><circle cx="-3.4" cy="-.6" r=".7" fill="#1a1a2a"/>`);
  /** What moves in the painting: its smoke, its lights and its fire at night, the swans, the glints on its water. */
  function details() {
    const p = CABIN;
    const q = FAR;
    return [
      // The far side: the waterfall and its spray, mist drifting among the peaks.
      at([q.waterfall[0], q.waterfall[1], q.waterfall[2]], "sc-wfall"),
      at([q.waterfall[0], q.waterfall[1] + 0.004, 0.022], "sc-spray"),
      ...q.mist.map(([x, y, w], i) => at([x, y, 0.05], "sc-wisp", `--w:${(w / 0.05).toFixed(1)};animation-duration:${38 + i * 11}s;animation-delay:-${i * 13}s`)),
      // At night the lanterns of the pavilion and the bridge, the city's windows, the tower's red light.
      at([...q.pavilion, 0.03], "sc-light sc-far"),
      ...q.bridge.map((b, i) => at([...b, 0.014], "sc-light sc-far", `animation-delay:-${(i * 0.6).toFixed(1)}s;animation-duration:${(1.9 + (i % 2) * 0.8).toFixed(1)}s`)),
      ...q.windows.map((w, i) => at([...w, 0.007], "sc-win", `animation-delay:-${(i * 7).toFixed(1)}s;animation-duration:${(19 + (i % 2) * 8).toFixed(1)}s`)),
      at([...q.beacon, 0.008], "sc-beacon"),
      // On the lake: a fish jumping now and then, the sailboat.
      ...q.fish.map((f, i) => at([...f, 0.032], "sc-fish", `animation-delay:-${i * 9}s;animation-duration:${23 + i * 6}s`, FISH)),
      ...q.fish.map((f, i) => at([f[0] + 0.012, f[1], 0.03], "sc-splash", `animation-delay:-${i * 9}s;animation-duration:${23 + i * 6}s`)),
      at([q.boat[0], q.boat[1], 0.04], "sc-boat", `--far:calc(var(--pw) * ${(q.boat[2] / 2).toFixed(3)})`, BOAT),
      ...(p.smoke ? [0, 2, 4].map((d) => at([...p.smoke, 0.024], "sc-smoke", `animation-delay:-${d}s`)) : []),
      ...(p.lights || []).map((l, i) => at(l, "sc-light", `animation-delay:-${(i * 1.3).toFixed(1)}s`)),
      ...(p.bulbs || []).map((l, i) => at([...l, 0.03], "sc-light", `animation-delay:-${(i * 0.8).toFixed(1)}s;animation-duration:${(2.2 + (i % 2) * 0.9).toFixed(1)}s`)),
      ...(p.fire ? [at([...p.fire, 0.13], "sc-light sc-fire"), ...[0, 1.3].map((d2, i) => at([p.fire[0] + (i - 0.5) * 0.006, p.fire[1] - 0.012, 0.006], "sc-light sc-spark", `animation-delay:-${d2}s`))] : []),
      ...(p.butterflies || []).map(([x, y, colour], i) => at([x, y, 0.026], "sc-bfly", `--bc:${colour};animation-delay:-${i * 3.1}s;animation-duration:${9 + i * 2.5}s`, BUTTERFLY)),
      ...(p.owl ? [at([...p.owl, 0.034], "sc-owl")] : []),
      ...(p.swans || []).map(([x, y, far, ratio], i) => at([x, y, 0.075 * (i ? 1.25 : 1)], "sc-swan", `--far:calc(var(--pw) * ${(far / 2).toFixed(3)});aspect-ratio:${ratio};background-image:url(scene/swan-${i + 1}.webp);animation-duration:${150 + i * 14}s`)),
      ...(p.glints || []).map((g, i) => at([...g, 0.03], "sc-ring", `animation-delay:-${(i * 0.37).toFixed(2)}s`)),
      ...(p.glints || []).map((g, i) => at([...g, 0.012], "sc-glint", `animation-delay:-${(i * 0.7).toFixed(1)}s;animation-duration:${(2.6 + (i % 3) * 0.7).toFixed(1)}s`)),
    ].join("");
  }
  const TEMPLATE = `<div class="sc-land">
<div class="sc-sky">${["day", "dawn", "golden", "night", "overcast"].map((n) => `<i class="sc-sky-${n}" style="background-image:url(scene/sky/${n}.webp)"></i>`).join("")}</div>
<div class="sc-stars"><i></i><i></i></div>
<div class="sc-glow"></div>
<div class="sc-shoot"></div>
<div class="sc-orb"><div class="sc-sun"><i></i><i class="sc-sun-low"></i></div><svg class="sc-moon" viewBox="-10 -10 20 20" aria-hidden="true"><defs><clipPath id="sc-lit"><path class="sc-moon-lit"/></clipPath></defs><image class="sc-moon-dark" href="scene/moon.webp" x="-9" y="-9" width="18" height="18"/><image href="scene/moon.webp" x="-9" y="-9" width="18" height="18" clip-path="url(#sc-lit)"/></svg></div>
<div class="sc-deck"></div>
<div class="sc-clouds"></div>
${[[[0, 0, 1], [58, -32, 0.8], [66, 46, 0.7]], [[0, 0, 0.9], [-50, -30, 0.75], [-62, 40, 0.8], [-110, 8, 0.7]]].map((flock) => `<div class="sc-birds">${flock.map(([x, y, k], i) => `<svg viewBox="-9 -6 18 12" style="left:${x}%;top:${y}%;width:${k * 42}%" aria-hidden="true"><path style="animation-delay:-${i * 0.23}s"/></svg>`).join("")}</div>`).join("")}
<div class="sc-bats">${[0, 1].map((i) => `<i style="animation-duration:${11 + i * 4}s;animation-delay:-${i * 5.3}s"><svg viewBox="-13 -8 26 16" aria-hidden="true"><path style="animation-delay:-${i * 0.11}s"/></svg></i>`).join("")}</div>
<div class="sc-plates">${STRIP}${STRIP}</div>
<div class="sc-refl"><div class="sc-clouds sc-rclouds"></div><div class="sc-sparkle"><i></i><i></i></div></div>
<div class="sc-haze"></div>
<div class="sc-details"></div>
<div class="sc-flies">${FLIES.map(([x, y], i) => `<i style="left:${x}%;bottom:calc(var(--ph) * ${y});animation-delay:-${i * 1.7}s,-${i * 0.9}s"></i>`).join("")}</div>
<div class="sc-fog"><i></i><i></i></div>
</div>
<div class="sc-precip"><i></i><i></i><i></i></div>
<div class="sc-flash"></div>
<div class="sc-shade"></div>`;

  /** A small seeded generator, so the clouds are where they were when the picture is drawn again. */
  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** The picture in `el`: update(input) shows state(input), paused(bool) stills or moves it. */
  function create(el) {
    let last = null;
    let cloudKey = "";
    let plateKey = "";
    const part = (cls) => el.querySelector(cls);
    // A wide card has room for more clouds, and they have further to go.
    const wide = () => clamp(el.clientWidth / Math.max(1, el.clientHeight) / 1.1, 1, 3.2);

    function clouds(s) {
      const span = wide();
      const count = s.cover <= 0 || !CLOUDS.length ? 0 : Math.round((1.5 + s.cover * 5) * span);
      const key = `${count}/${Math.round(s.drift)}/${s.cover >= 0.85}/${s.kind === "fog"}`;
      if (key === cloudKey) return;
      cloudKey = key;
      const rnd = seeded(7);
      const overcast = s.cover >= 0.85;
      // Each cloud has a distance, and everything follows from it, as in a real sky: the far
      // ones are flat banks low over the far shore (behind the mountains), small, pale and slow;
      // the near ones full and high overhead, large and quicker. Drawn far to near.
      const html = Array.from({ length: count }, () => rnd()).sort((a, b) => a - b).map((d) => {
        const far = d < (overcast ? 0.25 : 0.45);
        // How near, 0 to 1, within its group.
        const k = far ? d / (overcast ? 0.25 : 0.45) : (d - (overcast ? 0.25 : 0.45)) / (overcast ? 0.75 : 0.55);
        const dur = s.drift * span ** 0.6 * (far ? 2.6 - k * 0.8 : 1.3 - k * 0.5) * (0.9 + rnd() * 0.2);
        // Of the sky down to the skyline (--hz): far ones just over it, near ones high.
        const top = far ? 0.92 - k * 0.16 - rnd() * 0.04 : 0.42 - k * 0.38 - rnd() * 0.04;
        const n = far ? NEAR + Math.floor(rnd() * (CLOUDS.length - NEAR)) : Math.floor(rnd() * NEAR);
        const height = far ? 4 + k * 4 + rnd() * 2 : (overcast ? 17 : 13) + k * 13 + rnd() * 3;
        const size = `height:clamp(${far ? 6 : 16}px,${height.toFixed(1)}cqh,${far ? 34 : 84}px);aspect-ratio:${CLOUDS[n]};--img:url(scene/cloud-${n + 1}.webp)`;
        // In fog they are only shapes in the haze.
        const opacity = (far ? 0.62 + k * 0.22 : overcast ? 0.75 + k * 0.15 : 0.9 + k * 0.1) * (s.kind === "fog" ? 0.4 : 1);
        return `<i style="top:calc(var(--hz) * ${top.toFixed(3)});${size};opacity:${opacity.toFixed(2)};animation-duration:${dur.toFixed(0)}s;animation-delay:-${(rnd() * dur).toFixed(0)}s"></i>`;
      }).join("");
      // The lake reflects them: the same clouds, upside down (scene.css .sc-rclouds).
      part(".sc-clouds").innerHTML = html;
      part(".sc-rclouds").innerHTML = html;
    }

    function update(input) {
      if (!el.firstChild) {
        el.innerHTML = TEMPLATE;
        part(".sc-details").innerHTML = details();
      }
      const s = state(input);
      last = input;
      const set = (k, v) => el.style.setProperty(k, v);
      for (const [name, c] of Object.entries(s.colors)) set(`--c-${name}`, css(c));
      set("--c-glow", css(s.glowColor));
      set("--orb-f", s.f.toFixed(4));
      set("--orb-h", Math.abs(s.h).toFixed(4));
      set("--orb-op", s.orbOp.toFixed(2));
      set("--orb-s", s.orbSize.toFixed(3));
      set("--glint", s.glint.toFixed(2));
      set("--c-path", css(s.pathColor));
      set("--glow-f", s.glowF.toFixed(4));
      set("--glow", s.glow.toFixed(2));
      set("--stars", s.stars.toFixed(2));
      set("--deck", clamp((s.cover - 0.5) * 2, 0, 1).toFixed(2));
      set("--fog", s.fog.toFixed(2));
      set("--haze", s.haze.toFixed(2));
      set("--slant", `${s.slant.toFixed(1)}deg`);
      set("--lean", `${(s.slant / 2).toFixed(1)}px`);
      set("--fall", (1.25 - s.intensity * 0.5).toFixed(2));
      set("--land-f", `saturate(${s.sat.toFixed(2)}) brightness(${s.bright.toFixed(2)})`);
      set("--land-t", s.land.t.toFixed(3));
      set("--cloud-f", `brightness(${(0.75 + 0.25 * s.cloudLight).toFixed(2)}) saturate(${(1 - s.grey * 0.85).toFixed(2)})`);
      set("--sky-g", (s.morning ? 0 : s.skyLow).toFixed(3));
      set("--sky-d", (s.morning ? s.skyLow : 0).toFixed(3));
      set("--sky-n", s.skyNight.toFixed(3));
      set("--sky-o", s.skyOver.toFixed(3));
      set("--sky-ob", s.skyOverLight.toFixed(2));
      set("--sky-b", s.skyLight.toFixed(2));
      set("--low", s.low.toFixed(3));
      set("--mist", s.mist.toFixed(2));
      // The paintings change a few times a day: the lower strip shows `a`, the upper one `b`.
      if (plateKey !== `${s.land.a}/${s.land.b}`) {
        plateKey = `${s.land.a}/${s.land.b}`;
        el.querySelectorAll(".sc-strip").forEach((strip, k) => {
          for (const tile of strip.children) tile.style.backgroundImage = `url(scene/land/${k ? s.land.b : s.land.a}.webp)`;
        });
      }
      el.dataset.orb = s.orb;
      el.dataset.precip = s.precip;
      el.dataset.heavy = s.intensity >= 0.6 ? "1" : "";
      for (const k of ["swans", "storm", "smoke", "flies", "birds", "butterflies", "bats", "owl", "night", "lights", "shoot", "fish", "boat"]) el.toggleAttribute(`data-${k}`, !!s[k]);
      el.toggleAttribute("data-fog", s.fog > 0);
      const moon = part(".sc-moon-lit");
      moon.setAttribute("d", moonPath(s.phase));
      moon.setAttribute("transform", s.phase < 0.5 ? "" : "scale(-1 1)");
      clouds(s);
      return s;
    }

    if (typeof ResizeObserver === "function") new ResizeObserver(() => last && el.firstChild && clouds(state(last))).observe(el);
    return { update, paused: (still) => el.toggleAttribute("data-paused", !!still) };
  }

  root.WeatherScene = { state, orbit, plates, moonPhase, moonPath, create, paintings: Object.keys(GROUND) };
})(typeof globalThis !== "undefined" ? globalThis : this);
