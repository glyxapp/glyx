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
    swans: [[0.25, 0.748, 0.12, 1.22], [0.212, 0.756, 0.12, 1.58]],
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
  };
  // The paintings of the land, each with the colour of its ground where the picture ends. Each is
  // five pictures, one a distance: scene/land/<name>.webp the lake, mtn-, hill-, isle- and near-
  // the rest. Then the painted clouds (scene/cloud-<n>.webp) by their width over their height
  // (docs/weather-scene/gpt-brief.md says how they are all made). All are
  // drawn out by the wind. The first three are near clouds, overhead; the last three far ones,
  // thin banks low over the far shore.
  const GROUND = { day: "2f6e2f", dawn: "0f4658", golden: "6d481f", night: "011225", "snow-day": "97adf2", "snow-night": "1d3486" };
  const CLOUDS = [3.44, 3.54, 4.12, 8.48, 8.24, 11.67];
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
      // The tour boat goes out at night as well, lit; an airliner high over a sky not closed, a
      // balloon by day in little wind.
      tour: !snow && kind !== "storm" && !(kind === "rain" && intensity >= 0.6),
      plane: dry && cover <= 0.5,
      balloon: h > 0.05 && dry && cover <= 0.5 && wind < 25,
      // Rain with no storm has a faint, far one now and then.
      thunder: kind === "rain",
      mist: kind === "fog" ? 0.95 : clamp((0.3 + (morning && h > -0.1 && h < 0.45 ? 0.45 : 0) + clamp(((humidity ?? 0) - 60) / 40, 0, 1) * 0.3) * (h < -0.1 ? 0.6 : 1), 0, 1),
      // The slant of what falls (degrees, snow drifts further; the smoke leans with it), and
      // the seconds a cloud takes to cross a card as wide as it is tall.
      slant: clamp(wind * (snow ? 1.2 : 0.9), 0, snow ? 35 : 28),
      drift: clamp(125 - wind * 2.6, 45, 125),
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
  const LAYERS = ["mtn", "lake", "hill", "isle", "near"];
  // One distance of the land: its two paintings, the hour's and the next one's over it.
  const layer = (name, inner = "") => `<div class="sc-l sc-l-${name}"><div class="sc-plates">${STRIP}${STRIP}</div>${inner}</div>`;
  // Small pieces of the painting that bend with the wind, measured on the 1536 by 512
  // panorama. The reeds bend further than the pines.
  const branches = [
    [82, 369, 115, 70, 9], [223, 386, 99, 65, 11], [528, 250, 216, 198, 2], [532, 374, 32, 78, 4],
    [788, 290, 126, 160, 2.4], [888, 366, 36, 82, 4], [1340, 421, 154, 80, 7], [1449, 279, 100, 150, 2.5],
  ].map(([x, y, w, h, bend], i) =>
    `<i class="${x + w < 768 ? "sc-west" : ""}${i >= 2 && i <= 5 ? " sc-tree" : ""}" style="--x:${x};--y:${y};width:${(100 * w / 1536).toFixed(3)}%;height:${(100 * h / 512).toFixed(3)}%;--bend:${bend}deg;animation-delay:-${(8 - x / 400 + i % 3 * .17).toFixed(2)}s"><b></b><b></b></i>`
  ).join("");
  const FLIES = [[12, 0.2], [30, 0.12], [47, 0.17], [58, 0.1], [90, 0.19]];
  // Something at (x, y) of the cabin's half, `size` of the height across: a point there, with
  // the thing centred on it (scene.css .sc-at), so the thing's own animation is free to move it.
  const at = ([x, y, size], cls, style = "", inner = "") => `<b class="sc-at${x < -0.1 && cls !== "sc-wisp" ? " sc-west" : ""}" style="right:calc(var(--pr) + var(--pw) * ${((1 - x) / 2).toFixed(4)});bottom:calc(var(--ph) * ${(0.92 - y).toFixed(3)});--s:calc(var(--ph) * ${size})"><i class="${cls}" style="${style}">${inner}</i></b>`;
  // Small drawings in the pictures' manner: dark outline, clean colour.
  const SVG = (box, body) => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;
  const leaf = SVG("0 0 20 12", `<path d="M1 10Q3 -2 19 2Q12 14 1 10" fill="currentColor" stroke="#356d37"/><path d="M1 10Q6 5 15 3Q6 7 5 10Z" fill="#ffef93"/>`);
  // What travels: the boats, painted (tools/weather/movers.py), an airliner, a balloon; all heading right.
  const boat = (name, cls = "") => `<img src="scene/boat-${name}.webp" class="${cls}" alt="" draggable="false">`;
  const YACHT = boat(1);
  const JUNK = boat(2);
  const TOUR = boat("3-lit", "sc-lit") + boat(3);
  // A bird in a stroke, seen from ahead: its wing beat in eight frames, and the first again. The
  // arm leads and the hand follows, so the tips trail the beat; the third frame is the one it
  // glides on (scene.css sc-beat), its wrists up and its tips a little down.
  const BEAT = Array.from({ length: 9 }, (_, f) => {
    const at = (f % 8) * Math.PI / 4;
    const [arm, hand] = f === 2 ? [0.42, -0.2] : [0.1 + 0.62 * Math.cos(at), 0.05 + 0.85 * Math.cos(at - 0.95)];
    const y = 6.4 + 0.7 * Math.cos(at);
    const wrist = [4 * Math.cos(arm), -4 * Math.sin(arm)];
    const tip = [wrist[0] + 4.4 * Math.cos(hand), wrist[1] - 4.4 * Math.sin(hand)];
    const n = (v) => v.toFixed(2);
    const wing = (side) => `M${n(9 + f * 18)} ${n(y)}q${n(side * wrist[0] * 0.55)} ${n(wrist[1] * 0.95)} ${n(side * wrist[0])} ${n(wrist[1])}t${n(side * (tip[0] - wrist[0]))} ${n(tip[1] - wrist[1])}`;
    return wing(-1) + wing(1);
  }).join("");
  const STROKE = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 162 12" width="1296" height="96" fill="none" stroke="#14203a" stroke-opacity=".68" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${BEAT}"/></svg>`)}")`;
  const EGRET = "url(scene/bird.webp)";
  // The flocks: where each bird flies from its leader, in its own widths, and its size. Loose,
  // uneven lines, no two birds beating together.
  const FLOCKS = [
    ["", STROKE, [[0, 0, 1], [-1.2, -0.55, 0.9], [-1.35, 0.7, 0.95], [-2.6, -0.95, 0.82], [-2.9, 1.15, 0.86], [-4.1, 0.75, 0.78]]],
    ["sc-far-flock", STROKE, [[0, 0, 1], [1.4, 0.5, 0.9], [2.5, -0.35, 0.86], [3.6, 0.6, 0.8]]],
    ["sc-egrets", EGRET, [[0, 0, 1], [-1.5, 0.55, 0.92], [-2.6, -0.3, 0.88]]],
  ];
  const flock = ([cls, picture, birds]) => `<div class="sc-birds ${cls}">${birds.map(([x, y, k], i) => {
    // The large egrets beat more slowly.
    const beat = (cls === "sc-egrets" ? 5.2 : 3.4) + (i * 0.37) % 0.9;
    return `<b class="sc-bird" style="left:${(x * 100).toFixed(0)}%;top:${(y * 100).toFixed(0)}%;width:${k * 100}%;--beat:${beat.toFixed(2)}s;--from:-${((i * 1.43 + 0.5) % beat).toFixed(2)}s"><i><u style='background-image:${picture}'></u></i></b>`;
  }).join("")}</div>`;
  const PLANE = SVG("-22 -11 44 20", `<g stroke="#4a5a7c" stroke-width=".5" stroke-linejoin="round"><path d="M4 -2.4L-3 -7H-.4L8.5 -2.4Z" fill="#b9c6da"/><path d="M-15 -2.2L-20.6 -9.6H-16.8L-9.5 -2.6Z" fill="#2f78c8"/><path d="M-19 -1.4Q-17 -2.8 -12 -2.9L10 -2.9Q17.5 -2.4 19.5 .4Q17.5 2.4 9.5 2.5L-9 2.3Q-16 1.4 -19 -1.4Z" fill="#fff"/><path d="M-17.6 -.4Q-14 1.7 -9 2.3L9.5 2.5Q16.5 2.4 19 .9Q8 1.2 -8 .8Q-14 .5 -17.6 -.4Z" fill="#cfd9e8" stroke="none"/><path d="M-13.5 -.6L-20.5 1.6H-17.8L-9 -.1Z" fill="#dfe6f1"/><rect x="-2.6" y="3" width="5.4" height="2.3" rx="1.1" fill="#8fa2bf"/><path d="M4.6 .3L-8.5 7.6H-5L10 .9Z" fill="#e8eef7"/></g><path d="M-9 -1H10" stroke="#3d5f8f" stroke-width=".9" stroke-dasharray=".9 1.1"/><path d="M14.4 -1.7L17 -1.2L16 -.6H14Z" fill="#35527c"/>
    <g class="sc-navlights"><circle cx="-18.6" cy="-8.8" r="1.7" fill="#fff"/><circle cx="-6.6" cy="7" r="1.9" fill="#ff5a4e"/></g>`);
  const BALLOON = SVG("-13 -17 26 38", `<g stroke="#7a3a2c" stroke-width=".6" stroke-linejoin="round"><path d="M-5.4 9L-2.6 14.6M5.4 9L2.6 14.6M0 10V14.6" fill="none"/><path d="M0 -16C-8 -16 -12 -10.4 -12 -4.4C-12 2 -7.4 5.6 -5 9.6H5C7.4 5.6 12 2 12 -4.4C12 -10.4 8 -16 0 -16Z" fill="#f2553d"/><path d="M0 -16C-5 -16 -7.6 -10.4 -7.6 -4.4C-7.6 2 -4.2 6 -3 9.6H3C4.2 6 7.6 2 7.6 -4.4C7.6 -10.4 5 -16 0 -16Z" fill="#ffd257" stroke="none"/><path d="M0 -16C-1.9 -16 -2.8 -10.4 -2.8 -4.4C-2.8 2 -1.5 6 -1.1 9.6H1.1C1.5 6 2.8 2 2.8 -4.4C2.8 -10.4 1.9 -16 0 -16Z" fill="#f2553d" stroke="none"/><path d="M-11.7 -1.8Q0 2.6 11.7 -1.8L11 .6Q0 5 -11 .6Z" fill="#fff" fill-opacity=".85" stroke="none"/><path d="M-10 -9Q-7 -14.6 -1.5 -15.4Q-7.4 -11 -8.4 -4.4Q-10.4 -5 -10 -9Z" fill="#fff" fill-opacity=".35" stroke="none"/><path d="M-3.2 14.6H3.2L2.6 19.2H-2.6Z" fill="#a8703c"/><path d="M-3 16.6H3" stroke="#6d4320"/></g>`);
  // A boat putting out: from (x, y) of the cabin's half, near the shore and hidden by what stands
  // there, away to (x1, y1) on the far waterline, smaller and smaller (to `end` of its size `w`), and
  // gone; then another. Each kind has a pace of its own: the tour boat's motor, the yacht under sail,
  // the heavy junk slowest of all. `t`: the seconds from one to the next; `at`: how far on it starts.
  const voyage = (cls, art, [x, y], [x1, y1], w, end, t, at) => `<div class="sc-lane sc-${cls}${x1 < x ? " sc-back" : ""}${x < -.1 ? " sc-west" : ""}" style="right:calc(var(--pr) + var(--pw) * ${((1 - x) / 2).toFixed(4)} - var(--ph) * ${w / 2});bottom:calc(var(--ph) * ${(.92 - y).toFixed(3)});--w:${w};--dx:calc(var(--ph) * ${((x1 - x) * 1.5).toFixed(3)});--dy:calc(var(--ph) * ${(y1 - y).toFixed(3)});--end:${end};animation-duration:${t}s;animation-delay:${(-t * at).toFixed(1)}s;--rock:${(3 + t / 40).toFixed(1)}s"><i>${art}</i></div>`;
  const BUTTERFLY = SVG("-10 -8 20 16", `<g class="sc-wl"><path d="M0 -1C-3 -8 -10 -8 -9 -2C-8 1 -4 1 0 0Z"/><path d="M0 0C-3 1 -8 3 -6 6C-4 8 -1 4 0 1Z"/></g><g class="sc-wr"><path d="M0 -1C3 -8 10 -8 9 -2C8 1 4 1 0 0Z"/><path d="M0 0C3 1 8 3 6 6C4 8 1 4 0 1Z"/></g><path d="M0 -4V5" stroke="#3a2a1a" stroke-width="1.3" stroke-linecap="round"/>`);
  const FISH = SVG("-8 -4 16 8", `<path d="M-6 0Q-2 -4 3 -1L7 -4L6 0L7 4L3 1Q-2 4 -6 0Z" fill="#ffb347" stroke="#3a2a1a" stroke-width=".9" stroke-linejoin="round"/><circle cx="-3.4" cy="-.6" r=".7" fill="#1a1a2a"/>`);
  // Which distance of the land each thing belongs to: the first it fits (layer(), below).
  const WHERE = [["near", /class="sc-(smoke|light(?! sc-far)|bfly|owl|drop)/], ["isle", /class="sc-swan/], ["lake", /class="sc-(fish|splash|glint)/], ["mtn", /class="sc-wisp/], ["hill", /./]];
  /** What moves in the painting at one distance: the smoke, the lights and the fire at night, the
   *  swans, the glints on the water, the drops off the roof. */
  function details(layer) {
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
      ...(p.smoke ? [0, 2, 4].map((d) => at([...p.smoke, 0.024], "sc-smoke", `animation-delay:-${d}s`)) : []),
      ...(p.lights || []).map((l, i) => at(l, "sc-light", `animation-delay:-${(i * 1.3).toFixed(1)}s`)),
      ...(p.bulbs || []).map((l, i) => at([...l, 0.03], "sc-light", `animation-delay:-${(i * 0.8).toFixed(1)}s;animation-duration:${(2.2 + (i % 2) * 0.9).toFixed(1)}s`)),
      ...(p.fire ? [at([...p.fire, 0.13], "sc-light sc-fire"), ...[0, 1.3].map((d2, i) => at([p.fire[0] + (i - 0.5) * 0.006, p.fire[1] - 0.012, 0.006], "sc-light sc-spark", `animation-delay:-${d2}s`))] : []),
      ...(p.butterflies || []).map(([x, y, colour], i) => at([x, y, 0.026], "sc-bfly", `--bc:${colour};animation-delay:-${i * 3.1}s;animation-duration:${9 + i * 2.5}s`, BUTTERFLY)),
      ...(p.owl ? [at([...p.owl, 0.034], "sc-owl")] : []),
      ...(p.swans || []).map(([x, y, far, ratio], i) => at([x, y, 0.04 * (i ? 1.25 : 1)], "sc-swan", `--far:calc(var(--pw) * ${(far / 2).toFixed(3)});aspect-ratio:${ratio};background-image:url(scene/swan-${i + 1}.webp);animation-duration:${150 + i * 14}s`)),
      // Drops skip off the shingles, the jetty and the path. The eaves shed water too.
      ...[[.549,.655],[.61,.609],[.68,.61],[.786,.655],[.503,.696],
        [.382,.817],[.466,.844],[.597,.887],[.748,.868],[.237,.883],[-.73,.872],[-.415,.873]].map(([x,y], i) =>
        at([x, y, i < 5 ? .034 : .042], "sc-drop", `animation-delay:-${(i * .351).toFixed(2)}s;animation-duration:${(1.31 + i % 5 * .23).toFixed(2)}s`)),
      ...(p.glints || []).map((g, i) => at([...g, 0.012], "sc-glint", `animation-delay:-${(i * 0.7).toFixed(1)}s;animation-duration:${(2.6 + (i % 3) * 0.7).toFixed(1)}s`)),
    ].filter((d) => WHERE.find(([, is]) => is.test(d))[0] === layer).join("");
  }
  // From the underside of the clouds down behind the hills. The thin forks die away first.
  const bolt = SVG("0 0 156 160", `<g fill="none" stroke-linejoin="round" stroke-linecap="round">
    <path stroke="#b3cbff" stroke-width=".9" d="M79 29l11 10 3 12 7 6 5 14 10 5 5 9 14 11 4 9m-33-34 18 1 9 8 9 1 12 9M62 59 52 72 42 75 37 85 24 91 16 105 7 110m35-35-14-1-10 7-10 1M79 98l10 12 7 2 9 16 9 5 3 7"/>
    <path stroke="#d6e6ff" stroke-width=".65" d="M72 34 53 41 49 51 34 58 30 63M57 116l-5 14-10 8-2 12M93 51l14 6 7 10M24 91l-8 1-10 9M89 110l-1 8 11 13 1 6"/>
    <path stroke="#96beff" stroke-width="4" opacity=".32" d="M78 0 75 15 81 26 67 44 69 50 56 66 67 65 63 73 80 98 67 105 57 116 61 132 48 159"/>
    <path stroke="#f4fbff" stroke-width="1.65" d="M78 0 75 15 81 26 72 34 67 44 69 50 56 66 67 65 63 73 71 81 72 88 80 98 67 105 57 116 61 132 54 141 48 159"/>
  </g>`);
  // The rain catches the surface at different distances, on either side of the pines.
  function rings() {
    const rnd = seeded(19);
    return [[.19,.695],[.24,.667],[.29,.738],[.33,.708],[.37,.754],[.42,.702],[.46,.733],[.49,.672],[.825,.721],[.871,.682],
      [-.8,.72],[-.69,.68],[-.63,.737],[-.56,.776],[-.51,.695],[-.44,.728],[-.39,.666],[-.33,.71],[-.22,.666]].map(([x,y]) => {
      const size = .045 + (y - .66) * .46;
      return at([x, y, size.toFixed(3)], "sc-ring", `animation-delay:-${(rnd() * 2).toFixed(2)}s;animation-duration:${(1.1 + rnd() * .95).toFixed(2)}s`);
    }).join("");
  }
  // Broken reflections. The little crests near the far shore are close together. Two
  // drawings of the same stretch of water catch the light in turn.
  const glitter = SVG("0 0 120 72", `<path fill="currentColor" d="
    M40 3l20 -1 19 1 -20 .7z M49 5h17l-8 1z M29 7l26 -1 14 1 -26 1z M75 7h10l-7 1z
    M48 10l13 -1 24 1 -15 1z M34 12l19 -1 8 1 -17 1z M64 13h13l-4 1z
    M45 16l20 -1 12 1 -26 1z M23 16h12l-6 1z M32 19l15 -1 12 1 -22 1z
    M57 22l11 -1 29 1 -20 1z M45 24h17l-11 1.4z M16 27l26 -1 9 1 -21 1z
    M57 29l21 -1 12 1 -28 1.5z M38 32l14 -1 19 1 -14 1.5z M81 34h18l-8 1.4z
    M11 36l20 -1 15 1 -22 1z M52 39l17 -1 18 1 -23 1.6z M21 43l28 -1 9 1 -23 1.4z
    M79 46l10 -1 24 1 -25 1z M47 48l13 -1 19 1 -15 1.5z M12 53l26 -1 11 1 -15 1z
    M56 57l26 -1 9 1 -16 1z M27 63l17 -1 21 1 -23 1z M73 68h26l-9 1.5z"/>
    <path fill="white" d="M42 14h31l-16 1.4z M55 20h22l-12 1.4z M35 29h23l-12 1.4z M59 35h24l-14 1.6z M29 46h21l-11 1.6z M54 52h15l-8 1.6z"/>`);
  const TEMPLATE = `<div class="sc-land">
<div class="sc-sky">${["day", "dawn", "golden", "night", "overcast"].map((n) => `<i class="sc-sky-${n}" style="background-image:url(scene/sky/${n}.webp)"></i>`).join("")}</div>
<div class="sc-stars"><i></i><i></i></div>
<div class="sc-glow"></div>
<div class="sc-shoot"></div><div class="sc-shoot"></div><div class="sc-shoot"></div>
<div class="sc-orb"><div class="sc-sun"><i></i><i class="sc-sun-low"></i></div><svg class="sc-moon" viewBox="-10 -10 20 20" aria-hidden="true"><defs><clipPath id="sc-lit"><path class="sc-moon-lit"/></clipPath></defs><image class="sc-moon-dark" href="scene/moon.webp" x="-9" y="-9" width="18" height="18"/><image href="scene/moon.webp" x="-9" y="-9" width="18" height="18" clip-path="url(#sc-lit)"/></svg></div>
<div class="sc-deck"></div>
<div class="sc-flash">${bolt}</div>
<div class="sc-flight"><div class="sc-plane"><i>${PLANE}</i></div></div>
<div class="sc-clouds"></div>
<div class="sc-float"><i>${BALLOON}</i></div>
${FLOCKS.map(flock).join("")}
<div class="sc-bats">${[0, 1].map((i) => `<i style="animation-duration:${11 + i * 4}s;animation-delay:-${i * 5.3}s"><svg viewBox="-13 -8 26 16" aria-hidden="true"><path style="animation-delay:-${i * 0.11}s"/></svg></i>`).join("")}</div>
${layer("mtn", `<div class="sc-details"></div>`)}
${layer("lake", `<div class="sc-water sc-swell"><div class="sc-waves"><i></i><i></i></div></div><div class="sc-details"></div><div class="sc-rings">${rings()}</div>`)}
<div class="sc-refl"><div class="sc-clouds sc-rclouds"></div>
<div class="sc-water"><div class="sc-path">${glitter}${glitter}</div></div></div>
${layer("hill", `<div class="sc-details"></div>${voyage("tour", TOUR, [.1, .716], [.375, .65], .17, .2, 52, .66)}${voyage("tour sc-late", TOUR, [.1, .716], [.375, .65], .17, .2, 52, .16)}`)}
<div class="sc-shadows"><i></i><i></i></div>
<div class="sc-sunwash"></div>
<div class="sc-haze"></div>
${layer("isle", `${voyage("sail", YACHT, [.6, .76], [.13, .642], .11, .16, 96, .12)}${voyage("sail", JUNK, [-.17, .752], [-.68, .642], .11, .16, 150, .2)}<div class="sc-details"></div>`)}
${layer("near", `<div class="sc-plates sc-branches">${branches}</div><div class="sc-details"></div>`)}
<div class="sc-leaves">${leaf.repeat(4)}</div>
<div class="sc-flies">${FLIES.map(([x, y], i) => `<i style="left:${x}%;bottom:calc(var(--ph) * ${y});animation-delay:-${i * 1.7}s,-${i * 0.9}s"></i>`).join("")}</div>
<div class="sc-fog"><i></i><i></i></div>
</div>
<div class="sc-precip"><i></i><i></i><i></i></div>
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

  // How long the last paintings stay under the new ones (ms).
  const SETTLE = 4000;

  /** The picture in `el`: update(input) shows state(input), paused(bool) stills or moves it. */
  function create(el) {
    let last = null;
    let cloudKey = "";
    // The land (land()): which paintings it has, the one seen, what is to show once read, its
    // pictures being read, and the wait before the old ones go.
    let landKey = "";
    let seen = "";
    let wanted = null;
    let reading = [];
    let settling = 0;
    const part = (cls) => el.querySelector(cls);
    // A wide card has room for more clouds, and they have further to go.
    const wide = () => clamp(el.clientWidth / Math.max(1, el.clientHeight) / 1.1, 1, 3.2);

    /**
     * The paintings of the hour: `a`, and over it `b` showing by `t`; the one that does not show
     * (`t` at 0 or 1, most of the day and the night) is not drawn at all. They change a few times
     * a day: the new ones are read first, then laid over the old, which go once the new are drawn
     * (SETTLE), so the land is never missing meanwhile. Each is set on its own tiles, not through
     * a custom property: the browser reads a picture again whenever a property it comes from is
     * worked out again, which is at every update, and the land would blink each minute.
     */
    function land({ a, b, t }) {
      const lights = [t < 1 ? a : "", t > 0 ? b : ""];
      const key = lights.join("/");
      const url = (name, light) => `scene/land/${name === "lake" ? "" : `${name}-`}${light}.webp`;
      const paint = (under) => {
        for (const name of LAYERS) lights.forEach((light, k) => {
          const pictures = light ? [light, ...(under && under !== light ? [under] : [])].map((l) => `url(${url(name, l)})`).join(",") : "none";
          for (const strip of el.querySelectorAll(`.sc-l-${name} :is(.sc-strip:nth-child(${k + 1}),.sc-branches b:nth-child(${k + 1}))`)) {
            strip.hidden = !light;
            for (const tile of strip.children.length ? strip.children : [strip]) tile.style.backgroundImage = pictures;
          }
        });
      };
      const show = () => {
        el.style.setProperty("--land-t", t.toFixed(3));
        if (landKey !== key) {
          landKey = key;
          clearTimeout(settling);
          paint(seen);
          if (seen) settling = setTimeout(() => {
            reading = [];
            paint();
          }, SETTLE);
        }
        // What the next ones are laid over: the one that shows the most.
        seen = t > 0.5 ? b : a;
      };
      wanted = show;
      if (!landKey || landKey === key) return show();
      reading = lights.filter(Boolean).flatMap((light) => LAYERS.map((name) => Object.assign(new Image(), { src: url(name, light) })));
      Promise.allSettled(reading.map((img) => img.decode())).then(() => {
        if (wanted === show) show();
      });
    }

    function clouds(s) {
      const span = wide();
      el.style.setProperty("--span", span.toFixed(2));
      const count = !CLOUDS.length || s.cover <= 0 && s.night ? 0 : s.cover <= 0 ? Math.round(2.3 * span) : Math.round((1.5 + s.cover * 5) * span);
      const key = `${count}/${Math.round(s.drift)}/${s.cover}/${s.kind === "fog"}`;
      if (key === cloudKey) return;
      cloudKey = key;
      const rnd = seeded(7);
      const overcast = s.cover >= 0.85;
      // Each cloud has a distance, and everything follows from it, as in a real sky: the far
      // ones are flat banks low over the far shore (behind the mountains), small, pale and slow;
      // the near ones full and high overhead, large and quicker. Drawn far to near, some of each in every sky.
      let previous = -1;
      const html = Array.from({ length: count }, (_, i) => (i + rnd()) / count).map((d, index) => {
        const far = d < (overcast ? 0.25 : 0.45);
        // How near, 0 to 1, within its group.
        const k = far ? d / (overcast ? 0.25 : 0.45) : (d - (overcast ? 0.25 : 0.45)) / (overcast ? 0.75 : 0.55);
        const dur = s.drift * span ** 0.6 * (far ? 2.6 - k * 0.8 : 1.3 - k * 0.5) * (0.9 + rnd() * 0.2);
        // Of the sky down to the skyline (--hz): far ones just over it, near ones high.
        const top = far ? 0.92 - k * 0.16 - rnd() * 0.04 : (overcast ? 0.28 : 0.42) - k * 0.38 - rnd() * 0.04;
        let n = far ? NEAR + Math.floor(rnd() * (CLOUDS.length - NEAR)) : Math.floor(rnd() * NEAR);
        if (n === previous) n = (far ? NEAR : 0) + (n + 1) % NEAR;
        previous = n;
        const height = far ? 4 + k * 4 + rnd() * 2 : (overcast ? 17 : 13) + k * 13 + rnd() * 3;
        // Under a grey sky they run together in banks. In fog they are only shapes in the haze.
        const aspect = CLOUDS[n] * (overcast ? 1.15 : 1);
        const size = `height:clamp(${far ? 6 : 16}px,${height.toFixed(1)}cqh,calc(${far ? 34 : 104}px * var(--k,1)));aspect-ratio:${aspect.toFixed(2)};--img:url(scene/cloud-${n + 1}.webp)`;
        const opacity = (far ? 0.62 + k * 0.22 : 0.9 + k * 0.1) * (s.kind === "fog" ? 0.3 : overcast ? 0.48 : 1);
        // Spread along the way: each a golden section on from the last, so none bunch up.
        const phase = (0.36 + index * 0.618 + rnd() * 0.12) % 1;
        return `<i style="top:calc(var(--hz) * ${top.toFixed(3)});${size};opacity:${opacity.toFixed(2)};animation-duration:${dur.toFixed(0)}s;animation-delay:-${(phase * dur).toFixed(0)}s"></i>`;
      }).join("");
      // The lake reflects them: the same clouds, upside down (scene.css .sc-rclouds).
      part(".sc-clouds").innerHTML = html;
      part(".sc-rclouds").innerHTML = overcast ? "" : html;
    }

    function update(input) {
      if (!el.firstChild) {
        el.innerHTML = TEMPLATE;
        for (const [name] of WHERE) part(`.sc-l-${name} .sc-details`).innerHTML = details(name);
      }
      const s = state(input);
      last = input;
      const set = (k, v) => el.style.setProperty(k, v);
      for (const [name, c] of Object.entries(s.colors)) set(`--c-${name}`, css(c));
      set("--c-glow", css(s.glowColor));
      set("--orb-f", s.f.toFixed(4));
      set("--orb-h", Math.abs(s.h).toFixed(4));
      set("--orb-op", (s.fog || s.precip ? s.orbOp : s.orbOp ** .25).toFixed(2));
      set("--orb-s", s.orbSize.toFixed(3));
      set("--glint", s.glint.toFixed(2));
      set("--c-path", css(s.pathColor));
      const wind = clamp((input.wind || 0) / 42, 0, 1);
      const moonlight = Number.isFinite(s.phase) ? Math.sin(Math.PI * s.phase) : 0.7;
      const light = s.fog || s.precip ? 0 : s.orbOp * (s.night ? moonlight * 0.93 : 0.68 + s.low * 0.32);
      set("--shine", light.toFixed(2));
      set("--waves", ((s.night ? 0.15 : 0.31) + wind * 0.24).toFixed(2));
      set("--swell", (1 - wind * 0.55).toFixed(2));
      set("--gust", (wind * (s.snow ? .45 : 1)).toFixed(2));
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
      const fair = s.cover <= 0.5 && !s.night;
      const lift = fair ? 0.15 - s.low * 0.06 : 0;
      set("--cloud-f", `brightness(${(0.75 + 0.25 * s.cloudLight + lift).toFixed(2)}) saturate(${(1 - s.grey * 0.85).toFixed(2)})`);
      set("--sky-g", (s.morning ? 0 : s.skyLow).toFixed(3));
      set("--sky-d", (s.morning ? s.skyLow : 0).toFixed(3));
      set("--sky-n", s.skyNight.toFixed(3));
      set("--sky-o", s.skyOver.toFixed(3));
      set("--sky-ob", s.skyOverLight.toFixed(2));
      set("--sky-b", s.skyLight.toFixed(2));
      set("--low", s.low.toFixed(3));
      set("--mist", s.mist.toFixed(2));
      land(s.land);
      el.dataset.orb = s.orb;
      el.dataset.precip = s.precip;
      el.dataset.heavy = s.intensity >= 0.6 ? "1" : "";
      for (const k of ["swans", "storm", "smoke", "flies", "birds", "butterflies", "bats", "owl", "night", "lights", "shoot", "fish", "boat", "tour", "plane", "balloon", "thunder"]) el.toggleAttribute(`data-${k}`, !!s[k]);
      el.toggleAttribute("data-fog", s.fog > 0);
      el.toggleAttribute("data-shine", light > 0.01);
      el.toggleAttribute("data-shadows", !s.night && !s.snow && !s.precip && !s.fog && s.cover > 0 && s.cover <= 0.5);
      el.toggleAttribute("data-stars", s.stars > 0);
      el.toggleAttribute("data-breeze", wind > .08);
      el.toggleAttribute("data-gust", wind > .74 && !s.night && !s.precip);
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
