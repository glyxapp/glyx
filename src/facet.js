// Facet (docs/brand/design-language.md): the coloured icons and the mark, drawn for the skin in
// use. Every skin shares the same glyphs, so an icon is known in any skin; each skin gives them
// its own frame and material (a crystal hexagon on Glyx, a glass tile on Liquid Glass, molten
// metal on Forge, an ink drawing on Paper...), and the mark the same material. Pure: strings of
// SVG from a skin id, a glyph and whether the scheme is dark. The look of each skin was chosen on
// docs/brand/concepts/theme-samples.html.

/** The glyphs: filled pieces on a 48 grid (k: body, body2, accent, cut), an optional `mark`
 *  stroked over them, and the same thing as `line` on a 24 grid for the skins drawn in lines. */
export const GLYPHS = {
  code: {
    fill: [{ d: "M12 11h24a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4z", k: "body" }, { d: "M19.5 35.5h9a1.75 1.75 0 0 1 0 3.5h-9" +
      "a1.75 1.75 0 0 1 0-3.5z", k: "accent" }],
    mark: "M19.5 17.5l-4.5 4.5 4.5 4.5M28.5 17.5l4.5 4.5-4.5 4.5M26 16.5l-4 11",
    line: "M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM9.5 21h5M9.5 9.5L7.5 11.5l2 2M14.5 9.5l2 2-2 2",
  },
  sparkle: {
    fill: [{ d: "M23 6l4.4 12.1L39.5 22.5l-12.1 4.4L23 39l-4.4-12.1L6.5 22.5l12.1-4.4z", k: "body" }, { d: "M37 30.5l1.5 3.8 3.8 1.5-3.8 1.5L37 41.1" +
      "l-1.5-3.8-3.8-1.5 3.8-1.5z", k: "accent" }],
    line: "M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9zM18.5 16v4M16.5 18h4",
  },
  briefcase: {
    fill: [{ d: "M18 13.5v-3a3.5 3.5 0 0 1 3.5-3.5h5a3.5 3.5 0 0 1 3.5 3.5v3h-3.4v-3h-5.2v3z", k: "body2" }, { d: "M12 14h24a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V18" +
      "a4 4 0 0 1 4-4z", k: "body" }, { d: "M8 24.5h32v2H8z", k: "cut" }, { d: "M20.5 22h7v7h-7z", k: "accent" }],
    line: "M6.5 7.5h11a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17M10.5 12.5v1.5h3v-1.5",
  },
  chart: {
    fill: [{ d: "M9.5 30h6.5v9h-6.5z", k: "body2" }, { d: "M20.8 24h6.5v15h-6.5z", k: "body2" }, { d: "M32 16h6.5v23H32z", k: "body" }],
    mark: "M10 22.5l8.5-7.5 6 5 10.5-10M30 9.5h5.5V15",
    line: "M4 20h16M4.5 15l4.5-5 3.5 3.5L19.5 6M15 6h4.5v4.5",
  },
  book: {
    fill: [{ d: "M8.5 13.5c5.2-1.4 10-.9 14 2.2v19.8c-4-3-8.8-3.6-14-2.2z", k: "body" }, { d: "M39.5 13.5c-5.2-1.4-10-.9-14 2.2v19.8c4-3 8.8-3.6 14-2.2" +
      "z", k: "body2" }, { d: "M31 14.2h4.2v9.6l-2.1-1.7-2.1 1.7z", k: "accent" }],
    line: "M12 6.5c-1.8-1.6-4.6-2.2-7.5-2v13c2.9-.2 5.7.4 7.5 2 1.8-1.6 4.6-2.2 7.5-2v-13c-2.9-.2-5.7.4-7.5 2zM12 6.5v13",
  },
  home: {
    fill: [{ d: "M24 7.5l16.6 13.2a2 2 0 0 1-1.2 3.6H37.5V38a2 2 0 0 1-2 2h-23a2 2 0 0 1-2-2V24.3H8.6a2 2 0 0 1-1.2-3.6z", k: "body" }, { d: "M20.5 26.5h7v6.5h-7z", k: "accent" }],
    line: "M4 11l8-6.5 8 6.5M6 9.5v10h12v-10M10 19.5v-5h4v5",
  },
  gamepad: {
    fill: [{ d: "M15 14h18a8 8 0 0 1 7.8 9.6l-1.7 7.6a4.2 4.2 0 0 1-7.4 1.8L28.6 29h-9.2l-3.1 4a4.2 4.2 0 0 1-7.4-1.8l-1.7-7.6A8 8 0 0 1 15 14z", k: "body" }, { d: "M15 18.5h3v3h3" +
      "v3h-3v3h-3v-3h-3v-3h3z", k: "cut" }, { d: "M31.2 17.6a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 1 1 0-4.6zM35 22a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 1 1 0-4.6z", k: "accent" }],
    line: "M7.5 7.5h9a4.5 4.5 0 0 1 4.4 5.4l-.8 3.8a2.3 2.3 0 0 1-4 1L14.4 15.5H9.6l-1.7 2.2a2.3 2.3 0 0 1-4-1l-.8-3.8A4.5 4.5 0 0 1 7.5 7.5zM8 10.5v3M6.5 12h3M15.5 11h.01M17.5 13h.01",
  },
  moon: {
    fill: [{ d: "M27 8.5a15.5 15.5 0 1 0 12.5 25A12.5 12.5 0 0 1 27 8.5z", k: "body" }, { d: "M35 10l1.4 3.4 3.4 1.4-3.4 1.4L35 19.6l-1.4-3.4-3.4-1.4 3.4-1.4z", k: "accent" }],
    line: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5zM18 3.5v3M16.5 5h3",
  },
  clock: {
    fill: [{ d: "M24 8a16 16 0 1 1 0 32 16 16 0 1 1 0-32z", k: "body" }, { d: "M24 21.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5z", k: "accent" }],
    mark: "M24 14.5V24l6.5 4",
    line: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 1 1 0-17zM12 7.5V12l3 2",
  },
  calendar: {
    fill: [{ d: "M13 12h22a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z", k: "body" },
      { d: "M13 12h22a4 4 0 0 1 4 4v4H9v-4a4 4 0 0 1 4-4z", k: "body2" }, { d: "M16 7.5h3v8h-3zM29 7.5h3v8h-3z", k: "body2" }, { d: "M15.5 25h6v6h-6z", k: "accent" }],
    line: "M5 6.5h14a2 2 0 0 1 2 2v10.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2zM3 10.5h18M8 4v4M16 4v4",
  },
  hourglass: {
    fill: [{ d: "M13 7h22v5c0 5.5-5.4 8.6-8.4 12 3 3.4 8.4 6.5 8.4 12v5H13v-5c0-5.5 5.4-8.6 8.4-12-3-3.4-8.4-6.5-8.4-12z", k: "body" },
      { d: "M17.5 38.5c0-3.5 3.5-5.5 6.5-7.5 3 2 6.5 4 6.5 7.5z", k: "accent" }, { d: "M11 6h26v3H11zM11 39h26v3H11z", k: "body2" }],
    line: "M7 3.5h10M7 20.5h10M8 3.5c0 4 4 5.5 4 8.5S8 16.5 8 20.5M16 3.5c0 4-4 5.5-4 8.5s4 4.5 4 8.5",
  },
  news: {
    fill: [{ d: "M10 10h24v28H13a3 3 0 0 1-3-3z", k: "body" }, { d: "M34 17h4v18a3 3 0 0 1-6 0V17z", k: "body2" },
      { d: "M14 15h15v6H14z", k: "accent" }, { d: "M14 25h16v2.4H14zM14 30h16v2.4H14z", k: "cut" }],
    line: "M5 4.5h12v15H6a2 2 0 0 1-2-2V5.5M17 8.5h3v9a2 2 0 0 1-2 2M7.5 8.5h6M7.5 12h6M7.5 15.5h4",
  },
  check: {
    fill: [{ d: "M14 9h20a5 5 0 0 1 5 5v20a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5V14a5 5 0 0 1 5-5z", k: "body" }, { d: "M33 7l3.5 3.5L33 14l-3.5-3.5z", k: "accent" }],
    mark: "M16 24.5l5.5 5.5L32 18",
    line: "M5.5 3.5h13a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2zM8 12.5l3 3 5-6",
  },
  grid: {
    fill: [{ d: "M10 10h12v12H10z", k: "body" }, { d: "M26 10h12v12H26z", k: "body2" }, { d: "M10 26h12v12H10z", k: "body2" }, { d: "M26 26h12v12H26z", k: "accent" }],
    line: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  },
  coin: {
    fill: [{ d: "M24 8a16 16 0 1 1 0 32 16 16 0 1 1 0-32z", k: "body" }, { d: "M24 12.5a11.5 11.5 0 1 1 0 23 11.5 11.5 0 1 1 0-23z", k: "body2" }],
    mark: "M24 16.5v15M28 19.5c-.9-1.2-2.2-1.8-4-1.8-2.4 0-4 1.2-4 3 0 4.4 8.2 2.2 8.2 6.5 0 1.9-1.8 3.1-4.2 3.1-1.9 0-3.4-.6-4.4-1.8",
    line: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 1 1 0-17zM12 7v10M14.5 9c-.6-.8-1.4-1.1-2.5-1.1-1.4 0-2.5.7-2.5 1.8 0 2.6 5 1.3 5 3.8 0 1.1-1.1 1.8-2.5 1.8-1.1 0-2-.4-2.6-1.1",
  },
  card: {
    fill: [{ d: "M12 13h24a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V17a4 4 0 0 1 4-4z", k: "body" }, { d: "M8 18.5h32v4.5H8z", k: "cut" }, { d: "M13 27h9v3.5h-9z", k: "accent" }],
    line: "M5 6.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM3 10.5h18M6.5 15h4",
  },
  note: {
    fill: [{ d: "M12 7h17l9 9v22a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V10a3 3 0 0 1 3-3z", k: "body" }, { d: "M29 7v7a2 2 0 0 0 2 2h7z", k: "body2" },
      { d: "M14 22h18v2.6H14zM14 28h18v2.6H14z", k: "cut" }, { d: "M14 34h10v2.6H14z", k: "accent" }],
    line: "M5.5 3.5h9l4 4v13h-13zM14.5 3.5v4h4M8.5 11.5h7M8.5 15h7M8.5 18.5h4",
  },
  music: {
    fill: [{ d: "M19 13.5l17-4.5v21.5a5 5 0 1 1-3-4.6V15l-11 2.9v15.6a5 5 0 1 1-3-4.6z", k: "body" }, { d: "M8 9l1.2 3 3 1.2-3 1.2L8 17.4l-1.2-3-3-1.2 3-1.2z", k: "accent" }],
    line: "M9 18.5V6l11-2.5V16M9 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z",
  },
  tv: {
    fill: [{ d: "M13 14h22a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V19a5 5 0 0 1 5-5z", k: "body" }, { d: "M14 19h16v14H14z", k: "body2" }, { d: "M33.5 21" +
      "a2 2 0 1 1 0 4 2 2 0 1 1 0-4z", k: "accent" }],
    mark: "M18 7.5l6 6 6-6",
    line: "M6.5 7.5h11a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM8.5 3.5l3.5 4 3.5-4",
  },
  lock: {
    fill: [{ d: "M16 22v-5a8 8 0 0 1 16 0v5h-4v-5a4 4 0 0 0-8 0v5z", k: "body2" }, { d: "M14 21h20a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V24a3 3 0 0 1 3-3z", k: "body" },
      { d: "M24 26.5a2.5 2.5 0 0 1 1.3 4.6V35h-2.6v-3.9a2.5 2.5 0 0 1 1.3-4.6z", k: "accent" }],
    line: "M6.5 10.5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2",
  },
  bug: {
    fill: [{ d: "M24 15c7 0 11 6 11 13s-4.5 11-11 11-11-4-11-11 4-13 11-13z", k: "body" }, { d: "M18 16.5a6 6 0 0 1 12 0z", k: "body2" },
      { d: "M23.2 17h1.6v21.5h-1.6z", k: "cut" }, { d: "M18.5 24a2 2 0 1 1 0 4 2 2 0 1 1 0-4zM29.5 29a2 2 0 1 1 0 4 2 2 0 1 1 0-4z", k: "accent" }],
    mark: "M13 26H8.5M13.5 33.5L9.5 36.5M35 26h4.5M34.5 33.5l4 3M19 11.5L16 8.5M29 11.5l3-3",
    line: "M12 7c3.5 0 5.5 3 5.5 6.5S15.5 20 12 20s-5.5-3-5.5-6.5S8.5 7 12 7zM9 7.5l-2-2M15 7.5l2-2M6.5 12H3.5M20.5 12h-3M6.5 16.5l-2.5 2M17.5 16.5l2.5 2M12 7v13",
  },
  battery: {
    fill: [{ d: "M12 15h22a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V19a4 4 0 0 1 4-4z", k: "body" }, { d: "M38 20.5h3.5v7H38z", k: "body2" },
      { d: "M25 17.5l-6.5 8h5l-2.5 5 7-8.5h-5z", k: "accent" }],
    line: "M5 7.5h12a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM21 10.5v3M11.5 8.5l-2 3.5h3l-2 3.5",
  },
  ball: {
    fill: [{ d: "M24 8a16 16 0 1 1 0 32 16 16 0 1 1 0-32z", k: "body" }, { d: "M24 17.5l6 4.4-2.3 7h-7.4L18 21.9z", k: "accent" }],
    mark: "M24 8.5v9M30 21.9l8.5-2.5M27.7 28.9l5 7M20.3 28.9l-5 7M18 21.9l-8.5-2.5",
    line: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 1 1 0-17zM12 8.5l3 2.2-1.1 3.5h-3.8L9 10.7zM12 3.5v5M15 10.7l4.3-1.3M13.9 14.2l2.6 3.5M10.1 14.2l-2.6 3.5M9 10.7L4.7 9.4",
  },
  image: {
    fill: [{ d: "M11 11h26a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4z", k: "body" },
      { d: "M7 31l9.5-9.5 7.5 7.5 5-4.5L41 33v0a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4z", k: "body2" }, { d: "M32 15.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 1 1 0-7z", k: "accent" }],
    line: "M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM3 15l5-5 4 4 3-2 6 4.5M16 9.5h.01",
  },
  chip: {
    fill: [{ d: "M15 12h18a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V15a3 3 0 0 1 3-3z", k: "body" }, { d: "M18.5 18.5h11v11h-11z", k: "accent" }],
    mark: "M18 7v4M24 7v4M30 7v4M18 37v4M24 37v4M30 37v4M7 18h4M7 24h4M7 30h4M37 18h4M37 24h4M37 30h4",
    line: "M7 7h10v10H7zM10 10h4v4h-4zM9.5 3.5V7M14.5 3.5V7M9.5 17v3.5M14.5 17v3.5M3.5 9.5H7M3.5 14.5H7M17 9.5h3.5M17 14.5h3.5",
  },
};

/**
 * The glyph a glance's emoji stands for (the SDK's `emoji`, frame-calls.js), so the tray and the
 * pills draw it in the skin's material; an emoji not here stays an emoji.
 */
export const EMOJI_GLYPH = {
  "📅": "calendar", "🗓️": "calendar", "⏳": "hourglass", "⌛": "hourglass", "⏰": "clock", "🕐": "clock", "🎉": "sparkle", "✨": "sparkle",
  "⚽": "ball", "📰": "news", "📜": "news", "✅": "check", "☑️": "check", "🪙": "coin", "💰": "coin", "💱": "coin",
  "📊": "chart", "📈": "chart", "📶": "chart", "💹": "chart", "💼": "briefcase", "💳": "card", "💸": "card",
  "📚": "book", "📖": "book", "📝": "note", "📋": "note", "🏠": "home", "🏡": "home", "🎵": "music", "🎶": "music",
  "🎮": "gamepad", "🎬": "tv", "📺": "tv", "🔒": "lock", "🐞": "bug", "🐛": "bug", "🔋": "battery", "⚡": "battery",
  "🖼️": "image", "🌙": "moon", "🌛": "moon", "💻": "code", "⌨️": "code", "🐙": "code", "🦊": "code", "🤖": "sparkle",
};

/** The brand's pair of hues for the i-th icon of a set, on the Glyx skin (design-language.md §3). */
const BRAND = [["#7C3AED", "#C026D3"], ["#8B3DFF", "#FF2D9A"], ["#2563FF", "#00B4FF"], ["#00B4FF", "#2563FF"], ["#FFC400", "#FF7A00"], ["#FF7A00", "#FF2D9A"], ["#FF2D9A", "#FF7" +
  "A00"], ["#00D4FF", "#2563FF"]];

// ---- helpers ----
const h2 = (h) => {
  const x = h.length === 4 ? `#${[...h.slice(1)].map((c) => c + c).join("")}` : h;
  return [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
};
const rgb = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
/** `x` moved towards `y` by `t` (0..1). */
export const mix = (x, y, t) => rgb(h2(x).map((v, i) => v + (h2(y)[i] - v) * t));
let uid = 0;
const id = (p) => `fx${p}${++uid}`;
const rr = (r) => `M${r} 0h${48 - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${48 - 2 * r}a${r} ${r} 0 0 1-${r} ${r}H${r}a${r} ${r} 0 0 1-${r}-${r}V${r}a${r} ${r} 0 0 1 ${r}-${r}z`;
const HEX = "M21 1.7a6 6 0 0 1 6 0l15.7 9.1a6 6 0 0 1 3 5.2v18a6 6 0 0 1-3 5.2L27 48.3a6 6 0 0 1-6 0L5.3 39.2a6 6 0 0 1-3-5.2V16a6 6 0 0 1 3-5.2z";
const CHAMFER = "M0 0H38L48 10V48H10L0 38z";
const CIRCLE = "M24 1a23 23 0 1 1 0 46 23 23 0 1 1 0-46z";
const LEAF = "M24 2c12 0 22 8 22 21 0 14-10 23-22 23S2 37 2 23C2 10 12 2 24 2z";

function glyph(g, fills, ink, t = "translate(6 6) scale(.75)") {
  const p = g.fill.map((x) => `<path d="${x.d}" fill="${fills[x.k] ?? fills.body}"/>`).join("");
  const m = g.mark ? `<path d="${g.mark}" fill="none" stroke="${ink}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>` : "";
  return `<g transform="${t}">${p}${m}</g>`;
}
function lines(g, stroke, width, glow, t = "translate(8 8) scale(1.333)") {
  const f = glow ? id("w") : null;
  return `${f ? `<defs><filter id="${f}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${glow}" result="b"/><feMerge><feMergeNode in="b"/>` +
    `<feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>` : ""}`
    + `<g transform="${t}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${f ? ` filter="url(#${f})"` : ""}><path d="${g.line}"/></g>`;
}
const shadow = (c, dy, sd, op) => {
  const f = id("s");
  return [f, `<filter id="${f}" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="${dy}" stdDeviation="${sd}" flood-color="${c}" flood-opacity="${op}"/></filter>`];
};
const grad = (a, b, x2 = 1, y2 = 1) => {
  const g = id("g");
  return [g, `<linearGradient id="${g}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`];
};
const whites = (cut) => ({ body: "#fff", body2: "rgba(255,255,255,.8)", accent: "rgba(255,255,255,.55)", cut });

// ---- each skin: how its icons are made, and the material of its mark ----
const SKINS = {
  glyx: {
    icon(g, i) {
      const [a, b] = BRAND[i % BRAND.length];
      const [gg, gd] = grad(a, b); const [s, sd] = shadow(b, 3, 3, .45); const cl = id("c"); const deep = mix(b, "#0B1026", .55);
      return `<defs>${gd}${sd}<clipPath id="${cl}"><path d="${HEX}"/></clipPath></defs><path d="${HEX}" fill="url(#${gg})" filter="url(#${s})"/>`
        + `<g clip-path="url(#${cl})"><path d="M24 24L2 11.3V0h22z" fill="#fff" fill-opacity=".26"/>`
        + `<path d="M24 24v26h24V36.7z" fill="${deep}" fill-opacity=".34"/><path d="M24 24v26H0V36.7z" fill="${deep}" fill-opacity=".16"/></g>`
        + glyph(g, whites(a), a, "translate(9.5 9.5) scale(.6)");
    },
    mark: { kind: "brand" },
  },
  ocean: {
    icon(g) {
      const [gg, gd] = grad("#3ee6d0", "#1b6fd1", .3, 1); const [s, sd] = shadow("#3ee6d0", 2, 3, .35); const hl = id("h");
      return `<defs>${gd}${sd}<radialGradient id="${hl}" cx=".35" cy=".25" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".55"/>` +
        `<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>`
        + `<path d="${CIRCLE}" fill="url(#${gg})" filter="url(#${s})"/><path d="${CIRCLE}" fill="url(#${hl})"/>` +
          `<path d="M11 15a16 16 0 0 1 9-7" stroke="#fff" stroke-opacity=".7" stroke-width="2" fill="none" stroke-linecap="round"/>`
        + glyph(g, { body: "#fff", body2: "rgba(255,255,255,.78)", accent: "#bff8ef", cut: "#2a9fd6" }, "#2a9fd6", "translate(10 10.5) scale(.58)");
    },
    mark: { kind: "tint", a: "#3ee6d0", b: "#1b6fd1", glow: "#3ee6d0" },
  },
  nasa: {
    icon(g) {
      return `<path d="M3 3h42v42H3z" fill="#ffb547" fill-opacity=".06"/><path d="M2 12V2h10M36 2h10v10M46 36v10H36M12 46H2V36" fill="none" stroke="#ffb547" stroke-width="2.2"/>` +
        `<circle cx="41" cy="7" r="1.6" fill="#4fd1ff"/>`
        + lines(g, "#ffb547", 1.6, 1.2);
    },
    mark: { kind: "wire", c: "#ffb547", glow: 6 },
  },
  aurora: {
    icon(g, i) {
      const k = i % 4;
      const [gg, gd] = grad(["#5dffc0", "#3fe0d0", "#7f9cff", "#a07bff"][k], ["#2a8fbf", "#5d6fe0", "#a07bff", "#5dffc0"][k], .2, 1); const [s, sd] = shadow("#5dffc0", 0, 3.5, .45);
      return `<defs>${gd}${sd}</defs><path d="${rr(14)}" fill="url(#${gg})" filter="url(#${s})"/><path d="${rr(14)}" fill="none" stroke="#fff" stroke-opacity=".25"/>`
        + glyph(g, whites("#2f9fc0"), "#2f9fc0", "translate(10 10) scale(.58)");
    },
    mark: { kind: "tint", a: "#5dffc0", b: "#a07bff", glow: "#5dffc0" },
  },
  neon: {
    icon(g, i) {
      const c = i % 2 ? "#2de2e6" : "#ff3fd8";
      const o = i % 2 ? "#ff3fd8" : "#2de2e6";
      return `<path d="${rr(10)}" fill="#1a0630" stroke="${o}" stroke-opacity=".7" stroke-width="1.4"/>${lines(g, c, 2, 1.8)}${lines(g, "#fff", 0.8, 0)}`;
    },
    mark: { kind: "tint", a: "#ff3fd8", b: "#2de2e6", glow: "#ff3fd8", strong: true },
  },
  liquid: {
    icon(g, i, dark) {
      const tint = ["#5b8cff", "#ff9a5a", "#ff5fae", "#9b6bff"][i % 4];
      const body = id("b"), rim = id("r"), spec = id("p"), glow = id("w");
      const [s, sd] = shadow("#000", 5, 5, dark ? .32 : .18); const [gs, gsd] = shadow("#000", 1, 1, .25);
      return `<defs>${sd}${gsd}<linearGradient id="${body}" x1="0" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/>` +
        `<stop offset=".55" stop-color="${tint}" stop-opacity=".22"/><stop offset="1" stop-color="${tint}" stop-opacity=".5"/></linearGradient>`
        + `<linearGradient id="${rim}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".25"/>` +
          `<stop offset="1" stop-color="#fff" stop-opacity=".6"/></linearGradient>`
        + `<radialGradient id="${glow}" cx=".5" cy="1" r=".7"><stop offset="0" stop-color="${tint}" stop-opacity=".75"/>` +
          `<stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient>`
        + `<linearGradient id="${spec}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>` +
          `</linearGradient></defs>`
        + `<g filter="url(#${s})"><path d="${rr(15)}" fill="url(#${body})"/></g><path d="${rr(15)}" fill="url(#${glow})"/>`
        + `<path d="M9 4.5h30a8 8 0 0 1 7 5c-6 3-14 4.5-22 4.5S8 12.5 2.5 9.5A8 8 0 0 1 9 4.5z" fill="url(#${spec})"/>` +
          `<path d="${rr(15)}" fill="none" stroke="url(#${rim})" stroke-width="1.3"/>`
        + `<g filter="url(#${gs})">${glyph(g, { body: "#fff", body2: "rgba(255,255,255,.82)", accent: "rgba(255,255,255,.6)", cut: tint }, tint, "translate(10 10.5) scale(.58)")}</g>`;
    },
    mark: { kind: "glass" },
  },
  mecha: {
    icon(g) {
      const iron = id("i"), hot = id("h"), st = id("p"), glow = id("w");
      return `<defs><linearGradient id="${iron}" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#4b5159"/><stop offset=".5" stop-color="#2d3136"/>` +
        `<stop offset="1" stop-color="#1b1d21"/></linearGradient>`
        + `<linearGradient id="${hot}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".35" stop-color="#ffc61a"/>` +
          `<stop offset=".7" stop-color="#ff6a13"/><stop offset="1" stop-color="#c2300a"/></linearGradient>`
        + `<filter id="${glow}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.8" result="b"/><feFlood flood-color="#ff6a13" flood-opacity=".9"/>` +
          `<feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
        + `<pattern id="${st}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.5" height="5" fill="#ffc61a"/>` +
          `<rect x="2.5" width="2.5" height="5" fill="#111"/></pattern></defs>`
        + `<path d="${CHAMFER}" fill="url(#${iron})"/><path d="M0 38V0H38" fill="none" stroke="#7a828c" stroke-width="1.2"/>` +
          `<path d="M48 10V48H10" fill="none" stroke="#0c0d0f" stroke-width="1.2"/>`
        + `<path d="M10 48L6 44h36v4z" fill="url(#${st})"/><circle cx="5" cy="5" r="1.4" fill="#9aa1aa"/><circle cx="43" cy="14" r="1.4" fill="#9aa1aa"/>`
        + `<g filter="url(#${glow})">${glyph(g, { body: `url(#${hot})`, body2: `url(#${hot})`, accent: "#fff1b8", cut: "#2d3136" }, "#3a1405", "translate(8 7) scale(.66)")}</g>`;
    },
    mark: { kind: "molten" },
  },
  project: {
    icon(g) {
      const P = "M0 0H38L48 10V48H10L0 38z";
      const fill = id("f"), glow = id("w"), sl = id("l");
      const body = (c, t) => glyph(g, { body: c, body2: c, accent: c, cut: "#12060a" }, "#12060a", t);
      return `<defs><linearGradient id="${fill}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a0b1c"/><stop offset=".6" stop-color="#22070f"/>` +
        `<stop offset="1" stop-color="#140810"/></linearGradient>`
        + `<filter id="${glow}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/>` +
          `<feMergeNode in="SourceGraphic"/></feMerge></filter>`
        + `<pattern id="${sl}" width="48" height="3" patternUnits="userSpaceOnUse"><rect width="48" height="1" fill="#00e5ff" fill-opacity=".07"/></pattern></defs>`
        + `<path d="${P}" fill="url(#${fill})"/><path d="${P}" fill="url(#${sl})"/><path d="${P}" fill="none" stroke="#ff2e4d" stroke-opacity=".45" stroke-width="1"/>`
        + `<path d="M38 0L48 10V30" fill="none" stroke="#00e5ff" stroke-width="1.8" filter="url(#${glow})"/>` +
          `<path d="M10 48L0 38V20" fill="none" stroke="#ff2e4d" stroke-width="1.8" filter="url(#${glow})"/><path d="M4 4h9v2.2H4z" fill="#00e5ff"/>`
        + `<g opacity=".6">${body("#00e5ff", "translate(6.8 7) scale(.66)")}</g><g filter="url(#${glow})">${body("#ff2e4d", "translate(8 7) scale(.66)")}</g>`;
    },
    mark: { kind: "glitch" },
  },
  hextech: {
    icon(g) {
      const [gg, gd] = grad("#7fe6ff", "#1677b8", .3, 1); const [s, sd] = shadow("#3fd0ff", 0, 3, .6);
      return `<defs>${gd}${sd}</defs><path d="${HEX}" fill="#3b2f14" stroke="#d8b25a" stroke-width="2"/><g transform="translate(24 24) scale(.78) translate(-24 -24)">` +
        `<path d="${HEX}" fill="url(#${gg})" filter="url(#${s})"/></g>`
        + `<path d="M24 4.5v3M24 40.5v3" stroke="#d8b25a" stroke-width="1.4"/>`
        + glyph(g, { body: "#fff6dc", body2: "rgba(255,246,220,.8)", accent: "#d8b25a", cut: "#1f8fcf" }, "#1677b8", "translate(13 13) scale(.46)");
    },
    mark: { kind: "hextech" },
  },
  phosphor: {
    icon(g) {
      return `<path d="M2 2h44v44H2z" fill="#39ff6a" fill-opacity=".05"/>` +
        `<path d="M8 2H2v44h6M40 2h6v44h-6" fill="none" stroke="#39ff6a" stroke-opacity=".6" stroke-width="1.4"/>${lines(g, "#39ff6a", 1.8, 1.6)}`;
    },
    mark: { kind: "wire", c: "#39ff6a", glow: 8 },
  },
  lofi: {
    icon(g, i) {
      const body = id("b"); const [s, sd] = shadow("#000", 3, 2.5, .5);
      const c = ["#f0b06a", "#f4c98a", "#b5cc96", "#f6d28e"][i % 4];
      return `<defs>${sd}<radialGradient id="${body}" cx=".3" cy=".25" r="1"><stop offset="0" stop-color="${mix(c, "#ffffff", .5)}"/>` +
        `<stop offset=".55" stop-color="${mix(c, "#ffffff", .1)}"/><stop offset="1" stop-color="${mix(c, "#2a1f19", .28)}"/></radialGradient></defs>`
        + `<path d="${rr(12)}" fill="#4a3729" stroke="#7a5d45"/><path d="${rr(12)}" fill="none" stroke="#e8a15c" stroke-opacity=".25" transform="translate(2 2) scale(.917)"/>` +
          `<ellipse cx="24" cy="41.5" rx="12" ry="2" fill="#000" fill-opacity=".35"/>`
        + `<g filter="url(#${s})">${glyph(g, { body: `url(#${body})`, body2: `url(#${body})`, accent: "#f6e3c4", cut: "#4a3729" }, "#3a2b21", "translate(7 6) scale(.71)")}</g>`;
    },
    mark: { kind: "soft", a: "#f0c27a", b: "#c0703a" },
  },
  nature: {
    icon(g, i, dark) {
      const body = id("b"); const [s, sd] = shadow("#4a6a2a", 2.5, 2, .3);
      const c = ["#5f9a4c", "#c4553b", "#d9a441", "#4a7c48"][i % 4];
      const tile = dark ? "#22352a" : "#eef1dc";
      return `<defs>${sd}<radialGradient id="${body}" cx=".3" cy=".25" r="1"><stop offset="0" stop-color="${mix(c, "#ffffff", .4)}"/><stop offset=".55" stop-color="${c}"/>` +
        `<stop offset="1" stop-color="${mix(c, "#1e2a1a", .4)}"/></radialGradient></defs>`
        + `<path d="${LEAF}" fill="${tile}" stroke="${dark ? "#355040" : "#d6dcbc"}"/><path d="M38 6c3 0 5 2 5 5-3 0-5-2-5-5z" fill="#7fae5a"/>`
        + `<g filter="url(#${s})">${glyph(g, { body: `url(#${body})`, body2: `url(#${body})`, accent: "#f6d27a", cut: tile }, "#fffdf6", "translate(8 8) scale(.67)")}</g>`;
    },
    mark: { kind: "soft", a: "#8fc06a", b: "#3f6e3d" },
  },
  tet: {
    icon(g) {
      const body = id("b"); const [s, sd] = shadow("#8a0a1e", 2.5, 2, .35);
      return `<defs>${sd}<radialGradient id="${body}" cx=".3" cy=".25" r="1"><stop offset="0" stop-color="#ff5a5a"/><stop offset=".55" stop-color="#c8102e"/>` +
        `<stop offset="1" stop-color="#7a0716"/></radialGradient></defs>`
        + `<path d="${rr(12)}" fill="#fff3da" stroke="#e2b04a" stroke-width="1.4"/>` +
          `<path d="${rr(12)}" transform="translate(3 3) scale(.875)" fill="none" stroke="#f2c230" stroke-opacity=".45" stroke-width=".9"/>`
        + `<g filter="url(#${s})">${glyph(g, { body: `url(#${body})`, body2: `url(#${body})`, accent: "#f2c230", cut: "#fff3da" }, "#f2c230", "translate(8 8) scale(.67)")}</g>`;
    },
    mark: { kind: "lacquer" },
  },
  mochi: {
    icon(g, i) {
      const ink = "#5b3a5e";
      const [a, b] = [["#ff8fbf", "#b3a6ff"], ["#ffd27a", "#ff8fbf"], ["#b3a6ff", "#ff8fbf"], ["#8fd8ff", "#ffd27a"]][i % 4];
      const fillOf = (k) => (k === "cut" ? "#fff" : k === "accent" ? b : k === "body2" ? mix(a, "#ffffff", 0.3) : a);
      const parts = g.fill.map((x) => `<path d="${x.d}" fill="${fillOf(x.k)}" stroke="${ink}" stroke-width="1.8" stroke-linejoin="round"/>`).join("");
      const out = g.fill.map((x) => `<path d="${x.d}" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>`).join("")
        + (g.mark ? `<path d="${g.mark}" stroke="#fff" stroke-width="9" fill="none" stroke-linecap="round"/>` : "");
      const m = g.mark ? `<path d="${g.mark}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${g.mark}" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` : "";
      const [s, sd] = shadow("#f19cc0", 2.5, 0.3, 0.8);
      return `<defs>${sd}</defs><g transform="rotate(${[-6, 4, -3, 6][i % 4]} 24 24) translate(2 2) scale(.92)"><g filter="url(#${s})">${out}</g>${parts}${m}</g>`
        + `<path d="M41 4l.9 2.3 2.3.9-2.3.9L41 10.4l-.9-2.3-2.3-.9 2.3-.9z" fill="#ffd27a" stroke="${ink}" stroke-width=".8"/>`;
    },
    mark: { kind: "sticker", ink: "#5b3a5e", a: "#ff8fbf", b: "#b3a6ff" },
  },
  paper: {
    icon(g, i, dark) {
      const ink = dark ? "#ececef" : "#17171a";
      return `<path d="${rr(8)}" fill="${dark ? "#2a2a2f" : "#fff"}" stroke="${dark ? "#333339" : "#e4e4e0"}"/>` +
        `<path d="M8 40.5h${[18, 26, 14, 22][i % 4]}" stroke="#2563eb" stroke-opacity=".35" stroke-width="5" stroke-linecap="round"/>`
        + `${lines(g, ink, 1.5, 0)}<circle cx="${[36, 35, 37, 35][i % 4]}" cy="12" r="2.2" fill="#2563eb"/>`;
    },
    mark: { kind: "ink" },
  },
};

/** Whether a skin has a Facet look of its own; any other (a package's) is drawn as Glyx. */
export const hasLook = (skin) => Object.hasOwn(SKINS, skin);
const lookOf = (skin) => SKINS[skin] || SKINS.glyx;

/** The icon `glyphId` as the i-th of a set, for `skin`: an <svg> of 48 x 48. */
export function facetIcon(skin, glyphId, i = 0, { dark = true } = {}) {
  const g = GLYPHS[glyphId];
  if (!g) throw new Error(`no glyph ${glyphId}`);
  return `<svg class="facet" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" overflow="visible">${lookOf(skin).icon(g, i, dark)}</svg>`;
}

/**
 * The mark's tiles from its SVG (docs/brand/glyx-mark-small.svg, the #logo symbol): each path
 * with its fill and the centre of its points, the first the front triangle.
 */
export function markTiles(svgText) {
  return [...svgText.matchAll(/<path d="([^"]+)" fill="(#[0-9A-Fa-f]{6})"\s*(?:\/>|><\/path>)/g)].map(([, d, fill]) => {
    const n = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    return { d, fill, cx: avg(n.filter((_, k) => k % 2 === 0)), cy: avg(n.filter((_, k) => k % 2 === 1)) };
  });
}

/** The mark (`tiles`, from markTiles) in `skin`'s material: the inside of an SVG of 512 x 512. */
export function facetMark(skin, tiles) {
  const m = lookOf(skin).mark;
  const paths = (attr) => tiles.map((p, i) => `<path d="${p.d}" ${attr(i, p)}/>`).join("");
  const t = (p) => Math.max(0, Math.min(1, (p.cx + p.cy - 220) / 520));
  const shade = (c, p, dark) => mix(c, dark, Math.max(0, (p.cy - 256) / 512) * 0.5);
  if (m.kind === "brand") return paths((i, p) => `fill="${p.fill}"`);
  if (m.kind === "tint") {
    const [f, d] = shadow(m.glow, 0, m.strong ? 26 : 18, m.strong ? 0.9 : 0.6);
    return `<defs>${d}</defs><g filter="url(#${f})">${paths((i, p) => `fill="${i === 0 ? mix(mix(m.a, m.b, t(p)), "#ffffff", 0.2) : shade(mix(m.a, m.b, t(p)), p, "#0B1026")}"`)}</g>`;
  }
  if (m.kind === "wire") {
    const [f, d] = shadow(m.c, 0, m.glow, 0.9);
    return `<defs>${d}</defs><g filter="url(#${f})">${paths((i) => `fill="${m.c}" fill-opacity="${i === 0 ? 0.35 : 0.06}" stroke="${m.c}" stroke-width="12" stroke-linejoin="round"`)}</g>`;
  }
  if (m.kind === "glass") {
    const [f, d] = shadow("#000", 14, 16, 0.35);
    const sp = id("p"), cl = id("c");
    const RAIN = ["#5b8cff", "#9b6bff", "#ff5fae", "#ff9a5a", "#ffd166", "#4fd1ff"];
    return `<defs>${d}<linearGradient id="${sp}" x1="0" y1="0" x2=".3" y2="1">`
      + `<stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>`
      + `<clipPath id="${cl}">${paths(() => "")}</clipPath></defs>`
      + `<g filter="url(#${f})">${paths((i, p) => `fill="${i === 0 ? "#ffffff" : RAIN[Math.floor(t(p) * 5.99)]}" fill-opacity="${i === 0 ? 0.9 : 0.42}" `
        + 'stroke="#ffffff" stroke-opacity=".9" stroke-width="6" stroke-linejoin="round"')}</g>`
      + `<rect width="512" height="300" fill="url(#${sp})" clip-path="url(#${cl})"/>`;
  }
  if (m.kind === "molten") {
    const glow = id("w");
    const HOT = ["#fff3c4", "#ffe08a", "#ffc61a", "#ff9a1f", "#ff6a13", "#d9420c", "#a8280a"];
    return `<defs><filter id="${glow}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14" result="b"/>`
      + `<feFlood flood-color="#ff6a13" flood-opacity=".85"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`
      + `<g filter="url(#${glow})">${paths((i, p) => `fill="${i === 0 ? "#fffbe6" : HOT[1 + Math.floor(t(p) * 5.99)]}" stroke="#16181b" stroke-width="12" stroke-linejoin="round"`)}</g>`;
  }
  if (m.kind === "glitch") {
    const glow = id("w");
    const body = (fill, dx, op) => `<g transform="translate(${dx} 0)" opacity="${op}">${paths((i, p) => `fill="${fill(i, p)}"`)}</g>`;
    return `<defs><filter id="${glow}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="10" result="b"/><feMerge><feMergeNode in="b"/>` +
      `<feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`
      + body(() => "#00e5ff", -16, 0.8)
      + `<g filter="url(#${glow})">${body((i, p) => (i === 0 ? "#ffffff" : shade(mix("#ff2e4d", "#8a0a20", t(p)), p, "#07080c")), 0, 1)}</g>`;
  }
  if (m.kind === "hextech") {
    const [f, d] = shadow("#3fd0ff", 0, 16, 0.6);
    const fill = (i, p) => (i === 0 ? "#bff2ff" : shade(mix("#7fe6ff", "#1677b8", t(p)), p, "#08141e"));
    return `<defs>${d}</defs><g filter="url(#${f})">${paths((i, p) => `fill="${fill(i, p)}" stroke="#d8b25a" stroke-width="8" stroke-linejoin="round"`)}</g>`;
  }
  if (m.kind === "soft" || m.kind === "lacquer") {
    const [a, b] = m.kind === "lacquer" ? ["#ff4a4a", "#9a0a20"] : [m.a, m.b];
    const [f, d] = shadow(mix(b, "#000000", 0.4), 14, 12, 0.4);
    const sp = id("p"), cl = id("c");
    const rim = m.kind === "lacquer" ? ' stroke="#f2c230" stroke-width="7" stroke-linejoin="round"' : "";
    return `<defs>${d}<radialGradient id="${sp}" cx=".33" cy=".25" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".55"/>` +
      `<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><clipPath id="${cl}">${paths(() => "")}</clipPath></defs>`
      + `<g filter="url(#${f})">${paths((i, p) => `fill="${i === 0 ? mix(a, "#ffffff", 0.25) : shade(mix(a, b, t(p)), p, "#2a0a06")}"${rim}`)}</g>`
      + `<rect width="512" height="512" fill="url(#${sp})" clip-path="url(#${cl})"/>`;
  }
  if (m.kind === "sticker") {
    const [f, d] = shadow("#f19cc0", 12, 1, 0.9);
    return `<defs>${d}</defs><g transform="rotate(-5 256 256)"><g filter="url(#${f})">${paths(() => 'fill="#fff" stroke="#fff" stroke-width="46" stroke-linejoin="round"')}</g>`
      + `${paths((i, p) => `fill="${i === 0 ? "#ffd27a" : mix(m.a, m.b, t(p))}" stroke="${m.ink}" stroke-width="11" stroke-linejoin="round"`)}</g>`;
  }
  // ink: the mark drawn in lines, the front triangle in the accent.
  return paths((i) => `fill="${i === 0 ? "#2563eb" : "none"}" stroke="currentColor" stroke-width="10" stroke-linejoin="round"`);
}

/** A <span class="facet-ico"> holding glyph `glyphId` drawn for the page's skin (data-skin, data-theme). */
export function facetSpan(glyphId, i = 0, cls = "facet-ico", root = document.documentElement) {
  const span = document.createElement("span");
  span.className = cls;
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = facetIcon(root.dataset?.skin || "glyx", glyphId, i, { dark: root.dataset?.theme !== "light" });
  return span;
}

/** The glyph of each Add widget category (settings.js CATEGORIES) and of "all". */
export const CATEGORY_GLYPH = { all: "grid", time: "clock", news: "news", data: "chart", system: "chip", productivity: "check", other: "grid" };
/** An Add widget category's dot (settings.js), its glyph drawn for the page's skin. */
export const categoryIcon = (k, i = 0) => facetSpan(CATEGORY_GLYPH[k] || "grid", i, "aw-dot facet-dot");
/** The glyph of a Gallery tag (glyx.org catalog), for the tags that have one. */
export const TAG_GLYPH = {
  dev: "code", ai: "sparkle", work: "briefcase", finance: "chart", crypto: "coin", business: "card", learning: "book", study: "book",
  family: "home", home: "home", gaming: "gamepad", pc: "chip", fun: "gamepad", sport: "ball", calm: "moon", night: "moon", minimal: "grid",
  news: "news", morning: "news", focus: "check", ops: "chip", health: "check", space: "sparkle", vietnam: "calendar",
};
/** The glyph of a mini app: Glyx's own by package, any other by its manifest `icon` (a sprite name). */
export const APP_GLYPH = { "glyx.calendar": "calendar", "glyx.notes": "note", "cleon.vocab": "book", "glyx.authenticator": "lock", "glyx.git": "code" };
export const ICON_GLYPH = {
  calendar: "calendar", note: "note", chart: "chart", tv: "tv", clock: "clock", coin: "coin", music: "music", sparkle: "sparkle",
  checklist: "check", keyboard: "code", network: "chart", battery: "battery", hourglass: "hourglass", news: "news", rss: "news",
  pulse: "chart", cpu: "chip", git: "code", bookmark: "note", tag: "note", chat: "sparkle", flame: "sparkle", paw: "sparkle",
  lock: "lock",
};

const pngs = new Map();
/**
 * Glyph `glyphId` in `skin` as a PNG data URL of `size` px, for the tray and the pills (which take
 * a picture, not SVG). Each glyph keeps its place in GLYPHS as its index, so its colours on the
 * Glyx skin stay the same. Browser only.
 */
export function facetPng(skin, glyphId, { dark = true, size = 48 } = {}) {
  const key = `${skin} ${glyphId} ${dark} ${size}`;
  if (!pngs.has(key)) {
    const i = Object.keys(GLYPHS).indexOf(glyphId);
    const svg = facetIcon(skin, glyphId, Math.max(0, i), { dark }).replace('<svg class="facet"', `<svg width="${size}" height="${size}"`);
    pngs.set(key, new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = c.height = size;
        c.getContext("2d").drawImage(img, 0, 0, size, size);
        resolve(c.toDataURL("image/png"));
      };
      img.onerror = () => reject(new Error(`cannot draw ${glyphId}`));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }));
  }
  return pngs.get(key);
}

/**
 * A widget's label.set arguments with the glance's emoji (the SDK sends it along) drawn in the
 * skin of the page (`root`), when Facet has a glyph for it; else as they came.
 */
export async function glanceArgs(args, root = globalThis.document?.documentElement) {
  const glyph = EMOJI_GLYPH[args?.emoji];
  if (!glyph || !root || typeof Image === "undefined") return args;
  try {
    return { ...args, icon: await facetPng(root.dataset.skin || "glyx", glyph, { dark: root.dataset.theme !== "light" }) };
  } catch {
    return args;
  }
}

/**
 * The mark (inside of a 512 SVG) as `size` x `size` RGBA in base64, for the host's tray and window
 * icon (label.rs set_brand_icon: Tauri here takes pixels, not PNG). Ink is white on a dark taskbar.
 */
export function markPixels(inner, size = 32, ink = "#ffffff") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}" color="${ink}">${inner}</svg>`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, size, size);
      const px = g.getImageData(0, 0, size, size).data;
      let bin = "";
      for (let k = 0; k < px.length; k += 0x8000) bin += String.fromCharCode(...px.subarray(k, k + 0x8000));
      resolve(btoa(bin));
    };
    img.onerror = () => reject(new Error("cannot draw the mark"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

let brandMark = null;
/**
 * Paints the #logo symbol (the title bar's mark, src/index.html) in `skin`'s material. The
 * symbol as the page was built is kept, and is what Glyx and every skin without a look show.
 * With `invoke`, the host gets the same mark for the tray and the window ("brand-icon:", the
 * app's own icon for Glyx).
 */
export function paintLogo(skin, doc = document, invoke = null) {
  const sym = doc.getElementById("logo");
  if (!sym) return;
  brandMark ??= sym.innerHTML;
  if (sym.dataset.skin === skin) return;
  sym.dataset.skin = skin;
  const own = !hasLook(skin) || lookOf(skin).mark.kind === "brand";
  sym.innerHTML = own ? brandMark : facetMark(skin, markTiles(brandMark));
  if (!invoke) return;
  const send = (spec) => invoke("window_action", { action: `brand-icon:${spec}` }).catch(() => {});
  if (own) send("");
  else markPixels(sym.innerHTML).then((b64) => sym.dataset.skin === skin && send(`32:${b64}`), () => {});
}
