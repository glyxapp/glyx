# Brief cho GPT: bộ icon Facet

> Lượt 1 và 2 không còn cần: phong cách đã chốt và đã vẽ bằng SVG trong `src/facet.js` (design-language.md §5.2). Lượt 3 (minh hoạ điểm) vẫn dùng được, nhưng nên nêu skin cần vẽ và chất liệu của nó trong bảng §5.2.

Theo [../design-language.md](../design-language.md) mục 5. Ba lượt, dán từng khối vào ChatGPT (tạo ảnh). Lượt 1 chọn hướng; lượt 2 vẽ đủ bộ theo hướng đã chọn; lượt 3 là minh hoạ điểm. Đính kèm `../glyx-mark.png` (mark 1024 px) ở cả ba lượt để GPT thấy phong cách của mark.

Ảnh GPT trả về là bản phác hướng. Hướng được chọn sẽ được vẽ lại thành SVG 48×48 trong repo (design-language.md §9 bước 3).

## Lượt 1: ba hướng phong cách

```
I'm attaching the logo of "Glyx", a small Windows desktop app that turns the desktop into a dashboard of widgets (clock, calendar, weather, stock and gold prices, server status, AI usage, to-dos, news, games, football scores). The logo is an icosahedron seen face-on: 20 faces, each a rounded hexagon tile, with thin gaps between tiles, colored by one smooth gradient (cyan, blue, violet, pink, orange, yellow) and lit softly from the top left.

I need an ICON STYLE for the app's colored category icons that belongs to this logo, to replace emoji that look cheap. Call the style "Facet".

Draw the same 4 icons in 3 clearly different Facet directions, one row per direction:
1. a code symbol "</>" on a small screen
2. an open book
3. a game controller
4. a crescent moon with a small star

Rules for every direction:
- Each icon sits in a rounded square tile (corner radius about 28% of its side). The tile is a pale tint of the icon's color; the icon inside is solid.
- The object is built from flat planes of color: 2 tones of one hue for its form (light face, dark face, light from the top left) plus at most one small accent in the neighbouring hue of the gradient. No outlines.
- Thin gaps between the pieces, like the gaps between the logo's tiles.
- Rounded corners everywhere; no sharp 90-degree corners.
- Face-on or a shallow isometric tilt (15-20 degrees), never full 3D perspective.
- No glossy gradients, no white highlights, no soft drop shadows, no texture, no text.
- Must stay readable at 20 px: few, large pieces.

Directions to try: (A) flat face-on, minimal, 3-4 pieces per icon; (B) shallow isometric blocks, like small 3D tiles; (C) faceted low-poly, the object cut into a few triangular/hexagonal facets like the logo.

Colors: code = violet #8B3DFF, book = yellow #FFC400, controller = pink #FF2D9A, moon = cyan #00D4FF.

OUTPUT: one image on a dark navy background (#0B1026). For each direction: the 4 icons at 96 px in a row, then the same 4 at 24 px under them, and the direction's letter. Then repeat the whole sheet on a light background (#F5F7FB) below it.
```

## Lượt 2: đủ bộ theo hướng đã chọn

Thay `<A|B|C>` bằng hướng đã chọn ở lượt 1, đính kèm ảnh lượt 1 và khoanh hướng đó.

```
Using direction <A|B|C> from the attached sheet (and the attached Glyx logo), draw the full Facet icon set with exactly the same rules: rounded-square tile tinted with the icon's color, the object in flat planes (2 tones + at most 1 small accent of the neighbouring gradient hue), thin gaps between pieces, light from the top left, rounded corners, no outlines, no gloss, no shadow, no text, readable at 20 px.

Row 1, what the computer is used for:
- Coding: "</>" on a small screen. Violet #8B3DFF.
- AI tools: a four-pointed star built from four facets. Violet #8B3DFF with a pink #FF2D9A accent.
- Office work: a briefcase. Blue #2563FF.
- Investing: three rising bars, the tallest with an up arrow. Blue #2563FF with a cyan accent.
- Studying: an open book. Yellow #FFC400.
- Family: a house roof with a lit window. Orange #FF7A00.
- Games: a game controller. Pink #FF2D9A.
- Calm: a crescent moon with a small star. Cyan #00D4FF.

Row 2, widget groups:
- Time: a round clock. Cyan #00D4FF.
- Data: a small line chart on a card. Blue #2563FF.
- Productivity: a checkbox with a tick. Violet #8B3DFF.
- Fun: a small retro TV. Pink #FF2D9A.
- System: a computer chip. Orange #FF7A00.
- News: a folded newspaper. Yellow #FFC400.

All 14 icons must look like one family: same tile size, same corner radius, same number of tones, same light, same gap width, same visual weight.

OUTPUT: one image, dark navy background (#0B1026): both rows at 128 px with the name under each; under them the same 14 icons at 32 px and at 20 px. Then the same sheet on a light background (#F5F7FB).
```

## Lượt 3: minh hoạ điểm

```
In the same Facet style as the attached icon set (flat planes, 2-3 tones per hue, thin gaps between pieces, light from the top left, rounded corners, shallow isometric at most, no outlines, no gloss, no shadows, no people, no hands, no text), draw 4 small spot illustrations for the Glyx app, each on a transparent-looking plain background, about 320 x 240:

1. Welcome: a tidy desk seen at a shallow isometric angle, a monitor with a few floating widget tiles (a clock, a small chart, a checklist) rising from it like hexagon tiles from the Glyx logo.
2. Empty list: an empty tray with a single small sparkle above it.
3. Offline: two hexagon tiles joined by a cable that is unplugged in the middle.
4. All done: a checklist card with every box ticked and a small confetti of hexagons.

Palette: the gradient cyan #00D4FF, blue #2563FF, violet #8B3DFF, pink #FF2D9A, orange #FF7A00, yellow #FFC400, used sparingly (at most 3 hues per illustration), plus navy #0B1026 and soft whites.

OUTPUT: the 4 illustrations in a 2 x 2 grid, once on dark navy (#0B1026) and once on light (#F5F7FB).
```

## Sau khi có ảnh

1. Lưu ảnh vào `concepts/gpt/facet-*.png`, ghi hướng đã chọn vào design-language.md §9.
2. Vẽ lại từng icon thành SVG 48×48: tối đa 6 mảng màu, mỗi mảng `fill="var(--c1)"`… để skin đổi được; khe giữa mảng 1,5 đơn vị.
3. Kiểm ở 20, 28, 40 px trên nền sáng và tối trước khi thay vào app.
