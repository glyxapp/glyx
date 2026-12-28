# Brief vẽ tranh cho widget Weather scene (`glyx.scene`)

**Đất, trời và mây đang dùng là bộ vẽ lại, chia năm lớp: xem [Bản chia lớp](#bản-chia-lớp) ở cuối.** Các mục trước đó là bộ đầu tiên; widget còn giữ của bộ ấy mặt trời, mặt trăng và hai con thiên nga.

Mọi hình trong `plugins/glyx.scene/scene/` là tranh vẽ bằng Codex CLI (`codex exec`, tính năng tạo ảnh) từ các prompt dưới đây, rồi `python tools/weather/scene.py` cắt, ghép và đổi sang WebP. Vẽ bằng ChatGPT cũng được: dán từng prompt, đính kèm đúng ảnh ghi ở tiêu đề. Ảnh gốc (PNG) nằm ở `docs/weather-scene/src/`, ngoài thư mục plugin nên không đóng gói theo app. Thư mục đó **không có trong git** (chỉ giữ trên máy người vẽ, cũng như `src-painted/`): repo chỉ có kết quả, các WebP trong `plugins/glyx.scene/scene/`. Vì vậy một bản clone mới không chạy được `tools/weather/scene.py` (nó đọc mọi ảnh từ `src/`); muốn dựng lại thì phải vẽ lại ảnh gốc theo các prompt dưới đây, hoặc lấy bản sao từ máy người vẽ. Sửa widget mà không đổi tranh thì không cần chạy script.

Cách chạy một prompt: lưu nó thành file, thêm lên đầu một dòng bảo Codex dùng công cụ tạo ảnh và lưu kết quả vào đúng đường dẫn ghi ở tiêu đề, rồi `codex exec -s workspace-write -i <ảnh đính kèm> < prompt.txt` trong `docs/weather-scene/`.

## Phong cách hiện tại: tranh minh hoạ kiểu game

Bộ tranh đang dùng được vẽ lại theo kiểu tranh quảng bá game mobile châu Á: nét viền rõ, mảng màu sạch, đổ bóng cel nhẹ, màu tươi. Ảnh mẫu phong cách (`src/style-ref.png`) là một ảnh quảng cáo của người khác, chỉ dùng để Codex bắt nét vẽ; nó không được commit, cũng không được dùng trong app. Bố cục giữ nguyên như bộ tranh sơn dầu trước (các mục bên dưới, bản cũ lưu ở `docs/weather-scene/src-painted/`, không commit), nên toạ độ trong `scene.js` không đổi. Thứ tự vẽ:

### 1. Đổi phong cách bản ngày → `src/pano/noon.png` (đính kèm `src-painted/pano/noon.png` và `src/style-ref.png`)

```
Two images are attached.

IMAGE 1 (src/pano/noon.png) is the LAYOUT: a sheet for an animated weather widget. Its UPPER HALF is a wide panorama of a lakeside: on the right a cosy wooden cabin with its yard, one dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains. Its LOWER HALF is empty, transparent padding. The sky above the mountains and roofs is empty and transparent.

IMAGE 2 (src/style-ref.png) is the STYLE reference only: a bright, cute, stylized Asian mobile-game key-art illustration. Copy its LOOK, not its content: clean confident outlines, flat clean colour areas with soft cel shading, vivid saturated but harmonious colours (cyan-blue water, fresh leaf greens, warm wood), crisp readable shapes, cheerful even daylight, rich but tidy detail, layered depth with distant scenery a little lighter and bluer. Do NOT copy its landmarks, people, text, badges or logo.

Repaint IMAGE 1 in the style of IMAGE 2, at midday:
- keep the composition exactly: the panorama in the upper half only, same horizon, same mountains on the left with the saddle, same city on the right with its lower roofs, same island, little sailboat, lily pads, fallen log, the cabin with everything on and around it, the dock and rowboat, the path, the pines;
- the cabin and its yard stay the focal point: the most detail, the warmest colour, flowers in its boxes, a cosy storybook feel;
- the city across the water: clean stylized modern towers in soft blue-white, like the reference's city, not cluttered;
- the mountains: stylized rounded green peaks with a few soft snowy tops far away, like the reference.

Keep the sky EMPTY and TRANSPARENT (real PNG alpha) with a clean silhouette along the mountains and roofs: nothing painted in the sky. The lower half stays empty and transparent. Same size, 1536 x 1024. No text, no people, no animals, no vehicles.
```
### 2. Núi và thành phố đẹp hơn → `src/pano/noon.png` (đính kèm kết quả bước 1 và `src/style-ref.png`)

```
Two images are attached.

IMAGE 1 (src/cute/noon.png) is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside at midday, in a bright, cute, stylized mobile-game illustration style (clean outlines, flat colour with soft cel shading, vivid colours). Its LOWER HALF is empty, transparent padding, and the sky above the land is empty and transparent.

IMAGE 2 (src/style-ref.png) is the style and richness reference: look at how its far scenery is drawn (layered karst peaks with mist between them, distant snowy mountains, a curving bridge, a lively waterfront city).

Edit IMAGE 1. The near shore, the lake, the cabin and everything on and around it, the pines, the dock and rowboat, the island and the little sailboat stay EXACTLY as they are. Repaint only the FAR SHORE, which today is too plain and repetitive:

1. THE MOUNTAINS (everything left of the city): make them a beautiful, varied range in the reference's style, with real depth in three or four layers:
   - in front, along the far shore: rounded green hills with soft forest, a few steep limestone karst peaks rising out of the water and shore (like Guilin / Ha Long), small wisps of white mist between them;
   - behind: taller blue-green ridges, lighter and bluer with distance;
   - at the very back: two or three majestic snow-capped peaks with crisp white snow, not all the same height;
   - a thin waterfall on one cliff, a tiny pagoda or pavilion on one hilltop, a few small terraced fields on a slope: small touches, not clutter;
   - vary the rhythm: no row of same-sized bumps; some groups close together, some open valleys.
   Keep a clear low SADDLE (a gap between two higher peaks) at about 60% of the width of the picture, where the sun will rise.

2. THE CITY (the right end, behind the cabin): make it a charming, characterful waterfront skyline in the reference's style:
   - towers of different heights, shapes and tops (a slender spire, a stepped tower, a rounded top, a TV tower), in soft white, pale blue and a few warm cream and peach tones, with neat window grids and some glass catching light;
   - in front of them along the water: a low waterfront promenade with trees, a few low buildings with coloured roofs, and an elegant arched bridge reaching toward the city from the left;
   - their reflections in the lake below them;
   - keep its roofs LOWER at about 90% of the width of the picture, where the sun will set.
   The city must stay smaller and quieter than the cabin: the cabin remains the focal point.

The far shore must stay a band of the same height as now (it must not climb higher than the tallest mountains do now, nor cover the lake). Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with a clean silhouette: nothing painted in the sky (no sun, no clouds, no birds). The lower half stays empty and transparent. Same size, 1536 x 1024. No text, no people, no animals, no vehicles.
```
### 3. Bầu trời ban ngày → `src/sky/day.png` (đính kèm `src-painted/sky/day.png` và `src/style-ref.png`)

```
Two images are attached.

IMAGE 1 (src/sky/day.png) is a daytime sky backdrop for an animated weather widget: only sky, no land, no clouds that matter, a gradient from deeper blue at the top to pale near the horizon at the bottom.

IMAGE 2 (src/style-ref.png) is the STYLE reference only: a bright, cute, stylized Asian mobile-game key-art illustration. Copy only the look of its sky: clear vivid cyan-to-azure blue, clean and luminous, a little lighter and warmer near the horizon, with a few faint flat stylized wisps at most.

Repaint IMAGE 1 in that style. Same size and aspect as IMAGE 1, sky only: no land, no sun, no moon, no birds, no big clouds (the widget draws those), no text. Fully opaque.
```

Các bản ánh sáng khác đính kèm `src/pano/noon.png` (tuyết đêm: `src/pano/snow-day.png`); bầu trời và hình nhỏ đính kèm `src/pano/noon.png` và `src/style-ref.png`.

### → `src/pano/dawn.png`

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, one dock and a rowboat; across the water a waterfront city with a TV tower and an arched bridge; on the left the shore, pines, and a far shore of limestone karst peaks with mist, a waterfall, a hill with a small pavilion and terraced fields, and snowy mountains behind); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the far shore and its silhouette, the city, the bridge, the lake, the island and the little sailboat, the pines, the cabin with its chimney, weathervane, porch, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Keep the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes. No text, no people, no animals, no vehicles. Repaint only the light: early morning just after sunrise, the sun low OVER THE MOUNTAINS on the left. Fresh, clear light from the left: the karst peaks and mountains in soft blue-lilac with a bright primrose-gold rim on their left edges, wisps of white mist on the water and between the peaks, the city on the right pale and soft, catching a little pink on its left-facing walls, the lake mirroring pale pink, peach and sky blue, dew-fresh greens, soft long shadows reaching to the right. Cheerful and fresh, like a game's morning scene; no lights on, the fire pit cold.
```
### → `src/pano/golden.png`

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, one dock and a rowboat; across the water a waterfront city with a TV tower and an arched bridge; on the left the shore, pines, and a far shore of limestone karst peaks with mist, a waterfall, a hill with a small pavilion and terraced fields, and snowy mountains behind); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the far shore and its silhouette, the city, the bridge, the lake, the island and the little sailboat, the pines, the cabin with its chimney, weathervane, porch, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Keep the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes. No text, no people, no animals, no vehicles. Repaint only the light: late afternoon turning to sunset, the sun low BEHIND THE CITY on the right. Warm low light from the right: the city towers in warm silhouette with golden rims and glinting windows, the karst peaks and mountains on the left catching peach and gold on their right-facing slopes and falling into soft violet shade, the lake mirroring apricot, rose and gold, long shadows reaching to the left, the cabin and pines glowing warm on their right sides. Warm and lovely like a game's sunset scene, but harmonious, not burnt; the fire pit not yet lit.
```
### → `src/pano/night.png`

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, one dock and a rowboat; across the water a waterfront city with a TV tower and an arched bridge; on the left the shore, pines, and a far shore of limestone karst peaks with mist, a waterfall, a hill with a small pavilion and terraced fields, and snowy mountains behind); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the far shore and its silhouette, the city, the bridge, the lake, the island and the little sailboat, the pines, the cabin with its chimney, weathervane, porch, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Keep the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes. No text, no people, no animals, no vehicles. Repaint only the light: a clear night. Deep blue and indigo moonlit tones, the karst peaks and mountains as layered blue silhouettes, the snow on the far peaks faintly silver, calm dark water with a cool sheen; the cabin's windows glowing warm yellow, the festoon bulbs along the porch lit like small warm stars, the lantern by the door lit, a small campfire burning in the fire pit casting a warm pool of light on the stools and ground, a small lantern lit on the dock, a warm lantern glowing in the hilltop pavilion; the city lit with many warm and white windows, the TV tower and the arched bridge lined with small lights, their reflections shimmering on the dark water. Cosy and magical like a game's night scene.
```
### → `src/pano/snow-day.png`

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, one dock and a rowboat; across the water a waterfront city with a TV tower and an arched bridge; on the left the shore, pines, and a far shore of limestone karst peaks with mist, a waterfall, a hill with a small pavilion and terraced fields, and snowy mountains behind); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the far shore and its silhouette, the city, the bridge, the lake, the island and the little sailboat, the pines, the cabin with its chimney, weathervane, porch, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Keep the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes. No text, no people, no animals, no vehicles. Change only the season: winter under a soft overcast sky. Clean white snow on the ground, on the cabin roof and the firewood shelter, on the pine branches, on the dock, the log stools and the vegetable patch, on the karst peaks, the pavilion roof, the terraced fields and all the mountains, on the city's roofs and the bridge; the lake edge partly frozen with pale blue ice; cool, soft, even light, the snow white with pale blue shading; the fire pit cold. No falling snow.
```
### → `src/pano/snow-night.png`

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside under snow (on the right a cosy wooden cabin with its yard, one dock and a rowboat; across the water a waterfront city with a TV tower and an arched bridge; on the left the shore, pines, and a far shore of limestone karst peaks with mist, a waterfall, a hill with a small pavilion and terraced fields, and snowy mountains behind); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the far shore and its silhouette, the city, the bridge, the lake, the island and the little sailboat, the pines, the cabin with its chimney, weathervane, porch, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Keep the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes. No text, no people, no animals, no vehicles. Repaint only the light of this winter scene: a clear winter night. Deep blue tones, the snow softly lit silver-blue by the moon, the karst peaks and mountains as layered blue silhouettes; the cabin's windows glowing warm yellow, the festoon bulbs along the porch lit like small warm stars, the lantern by the door lit, a small campfire burning in the fire pit casting a warm pool of light on the stools and the snow, a small lantern lit on the dock, a warm lantern in the hilltop pavilion; the city lit with many warm and white windows, the TV tower and the bridge lined with small lights, their reflections shimmering on the dark water.
```
### → `src/sky/dawn.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a lakeside, attached for style reference only: do not paint any of it) is drawn in front of it. In the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes; a second attached picture shows the look wanted (copy only its style, nothing of its content). The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. Do NOT paint the sun's disc (it is added separately). A fresh, lovely dawn: the light coming up low on the horizon at 28% from the left edge: a bright primrose-yellow glow there, easing outward into peach and soft pink, then lilac, then a clear fresh blue toward the top and the far right. A few small, flat stylized cloud wisps with pink-gold undersides. Large areas of clean, smooth, luminous sky; cheerful, not fiery.
```
### → `src/sky/golden.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a lakeside, attached for style reference only: do not paint any of it) is drawn in front of it. In the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes; a second attached picture shows the look wanted (copy only its style, nothing of its content). The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. Do NOT paint the sun's disc (it is added separately). A warm, beautiful sunset: the light low on the horizon at 72% from the left edge: a golden-apricot glow there, easing outward into peach, coral pink and rose, then violet, then a deep calm blue toward the top and the far left. A few long, flat stylized cloud bars near the horizon with glowing gold-pink undersides and violet tops. Clean, luminous, harmonious; not burnt or muddy.
```
### → `src/sky/night.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a lakeside, attached for style reference only: do not paint any of it) is drawn in front of it. In the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes; a second attached picture shows the look wanted (copy only its style, nothing of its content). The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. A clear, deep night sky: indigo and navy, a little lighter and bluer toward the horizon. Many stars of varied size, a few brighter ones drawn as small neat four-pointed sparkles, and a soft, faint band of the Milky Way crossing diagonally. Do NOT paint the moon (it is added separately). Quiet and magical.
```
### → `src/sky/overcast.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a lakeside, attached for style reference only: do not paint any of it) is drawn in front of it. In the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes; a second attached picture shows the look wanted (copy only its style, nothing of its content). The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. A fully overcast sky: soft layered grey clouds from edge to edge, drawn as clean stylized rounded cloud shapes with gentle cel-shaded volume, a little lighter near the horizon, slightly darker at the top. Neutral cool grey with a hint of blue, no blue gaps, no rain streaks, no sun.
```
### → `src/orbs.png`

```
A sprite sheet for an animated weather widget, in the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes (the attached pictures are for style reference only: do not paint any of their content). Three separate round objects in ONE ROW, far apart, none touching another or the image edges, on a fully TRANSPARENT background (real PNG alpha; if you cannot, flat pure green #00FF00). No faces, no outlines on the glow.
1. LEFT: the midday sun: a small, bright warm-white disc with a clean soft-yellow edge, and a soft, smooth, pale-yellow bloom of light around it fading evenly to nothing. At most a few very soft short rays inside the bloom.
2. MIDDLE: the low sun of dawn and dusk: a disc of the same size, a luminous golden-apricot, a touch rosier toward its lower edge, with a wide, soft, smooth bloom of warm light around it fading evenly to nothing. Not red, not fiery.
3. RIGHT: the full moon: a pale cream-white disc with a few soft, neatly drawn grey-blue craters and maria, a clean round edge, NO halo.
Nothing else: no sky colour, no clouds, no stars, no text. Size 1536 x 1024.
```
### → `src/swans.png`

```
A sprite sheet for an animated weather widget, in the same bright, cute, stylized mobile-game illustration style as the attached picture: clean confident outlines, flat clean colour areas with soft cel shading, vivid but harmonious colours, crisp readable shapes (the attached pictures are for style reference only: do not paint any of their content). TWO separate white swans swimming, each seen exactly from the side and facing RIGHT, far apart in one row, not touching each other or the image edges, on a fully TRANSPARENT background (real PNG alpha; if you cannot, flat pure green #00FF00).
- Cute but graceful, like the animals in a cosy mobile game: an elegant S-curved neck, orange bill with a black knob, a small friendly eye, clean white plumage with soft pale-blue cel shading and slightly raised wings, a clean outline.
- The first swan a little larger, its neck upright; the second a little smaller, its neck curved lower.
- Each sits on a flat waterline: paint only the part above the water plus a very short, pale ripple line at the waterline; NO reflection, no water colour, no splash.
Nothing else in the image. Size 1536 x 1024.
```
### → `src/clouds.png` (đính kèm `src/pano/noon.png`, `src/sky/day.png`, `src/style-ref.png` và bản mây trước)

Mây chia theo khoảng cách để có thị sai: hàng trên ba đám gần, hàng dưới ba dải xa (`scene.js` `CLOUDS`, `NEAR`). Không có nét viền: chúng ở xa, phải tan vào trời. Màu trắng của chúng được nhân với ánh sáng của giờ (`colors.ctop`, `cbase`), nên chỉ vẽ một bản.

```
Four images are attached: IMAGE 1 is a lakeside panorama (the land of an animated weather widget), IMAGE 2 is the sky it sits under, IMAGE 3 is the style reference (look at how ITS SKY AND CLOUDS are painted: soft, luminous, airy, with depth), IMAGE 4 is the current cloud sheet, which does not work: its clouds all look alike, sit in the sky like separate stickers, and give no sense of distance.

Paint a NEW sprite sheet of 6 separate clouds for this sky, designed for PARALLAX, in two depth groups, in the manner of the clouds of IMAGE 3 and in harmony with IMAGE 1 and IMAGE 2:

TOP ROW, three NEAR clouds (overhead, closest to the viewer): large, full, fluffy cumulus made of rounded puffs with clear volume; luminous white tops, undersides softly shaded in pale lavender-blue and periwinkle with a hint of warm cream where light hits; soft, slightly feathered edges, NO outline. One medium, one large, one long.

BOTTOM ROW, three FAR clouds (low over the distant mountains, far away): much flatter and wider, thin horizontal banks and stretched wisps, small puffs only along their tops; paler and bluer (aerial perspective: they take on the sky's blue), lower contrast, softer and more transparent edges, NO outline. Different lengths.

All six must clearly belong to one sky, one light (sun from the upper left), one hand: same palette, same softness, same brush. Clear empty space between all of them; none touching another or the image edges. Fully TRANSPARENT background (real PNG alpha); the soft edges fade into real transparency. No sky colour, no sun, no ground, no text. Size 1536 x 1024.
```

Bộ tranh sơn dầu trước đây vẽ theo các prompt dưới đây; bố cục của nó vẫn là bố cục của bộ hiện tại.

## Bố cục và quỹ đạo mặt trời

`python tools/weather/guide.py` vẽ `layout-guide.png`: các dải theo chiều cao (trời trống, bờ xa, hồ, bờ gần, cỏ) và đường đi của mặt trời như widget vẽ nó trên nửa tranh có căn nhà: mọc trên núi bên trái, lặn sau thành phố bên phải. Bờ xa được bố cục theo đó: một chỗ trũng giữa hai dãy núi nơi mặt trời mọc, dãy nhà thấp nơi mặt trời lặn. `scene.css` đặt mặt trời theo cùng các mốc ấy (`--x0`, `--x1`, `--hz`).

## Phần đất: một dải toàn cảnh

Tranh là một dải rộng gấp ba chiều cao: nửa phải là căn nhà (`src/main/day.png`), nửa trái là bờ hồ trống nối tiếp nó (`src/fill/day.png`, lật gương để hai nửa gặp nhau ở mép chung). Công cụ ghép hai nửa thành `src/pano/day.png` (dải toàn cảnh nằm ở nửa trên của tờ 1536 x 1024, nửa dưới để trống); các bản ánh sáng khác vẽ lại từ tờ này, nên hai nửa luôn cùng một ánh sáng.

### 1. Căn nhà bên hồ núi → `src/lake/day.png` (đính kèm `layout-guide.png`)

```
Paint a landscape plate for an animated weather widget. I attach a layout guide: follow its zones exactly (they are fractions of the image height).

SUBJECT
A quiet mountain lake seen from its near shore. A small cosy wooden cabin with a stone chimney, a porch and two windows stands on the grassy near shore, centre-right. Tall pines in a group on the left and one or two on the far right. A short wooden dock with a little rowboat on the lake. Wildflowers and a footpath near the cabin. Across the water: a forested far shore and two or three ranges of soft layered mountains fading into haze. The mood is calm, restful, a place to breathe.

STYLE
Hand-painted gouache illustration, like a background from a gentle animated film: soft edges, visible brushwork, rich but natural colours, clear atmospheric perspective (far layers paler and bluer). Not photorealistic, not flat vector, not pixel art, no outlines.

LIGHT
Midday, soft diffuse daylight from above, no strong directional shadows, no sun glare or sun streak on the water (the water softly mirrors the mountains only). This same plate will be shown under clear, cloudy and rainy skies.

LAYOUT (strict)
- Size 1536 x 1024, landscape.
- The top 42% of the image is sky and must be EMPTY and fully TRANSPARENT (PNG with alpha). If you cannot output transparency, fill the sky with flat pure green #00FF00 with a clean hard edge against the mountains. Nothing may be painted in the sky: no sun, moon, stars, clouds, birds, mist or glow.
- Mountain peaks stay below the 42% line. Mountains and far forest: 42-60%. Lake: 60-76%. Near shore with the cabin, pines, dock end and path: 76-88%.
- The bottom 12% is plain grass only, slightly darker, with no important detail (interface elements cover it).
- The scene runs edge to edge: it will be cropped on the left and right, so no vignette, no frame, no border, and nothing essential closer than 5% to the side edges. The cabin sits at about 62% from the left.
- No text, no watermark, no people, no animals.
```

### 2. Thêm chi tiết quanh căn nhà → `src/lake/day.png` (đính kèm chính nó)

```
Edit the attached image (a plate for an animated weather widget: a wooden cabin by a mountain lake). The cabin and the ground around it look a little bare: make the place feel lived-in and cosy by ADDING details, while keeping everything that is already there exactly where it is (the cabin's shape, size and position, its stone chimney, the pines, the dock and rowboat, the lake, the mountains, the path, the grass).

ADD, all in the RIGHT half of the image, around the cabin:
- a string of small round festoon bulbs hanging in a gentle curve along the porch eave (unlit by day);
- a wooden rocking chair on the porch, and a lantern hanging by the door;
- flower boxes full of red and white flowers under both windows;
- a neat stack of split firewood against the cabin's right wall, under a small lean-to roof;
- on the grass in front of the cabin, a little to its left (around 50-56% from the left edge, between the dock and the path): a small stone-ringed fire pit with a few logs laid in it (not burning) and two log stools beside it;
- a short clothesline or a small wooden signpost is NOT wanted; instead a little vegetable patch with a low wicker fence to the right of the cabin, before the right-hand pines;
- a small weathervane on the roof ridge, and a birdhouse on a post near the flowers.
Keep it tasteful and uncluttered: small, charming details, not a busy yard. Nothing new in the left half of the image (that half is tiled to fill wide cards).

Keep the sky area EMPTY and TRANSPARENT exactly as in the attached image (real PNG alpha, same silhouette of the mountains): nothing painted in the sky. Same size, 1536 x 1024. Same hand-painted gouache style, same midday soft light. No text, no people, no animals.
```

### 3. Nửa núi, nửa thành phố → `src/main/day.png` (đính kèm `src/lake/day.png` và `layout-guide.png`)

```
Two images are attached. The FIRST is a plate for an animated weather widget: a cosy wooden cabin by a mountain lake. The SECOND is a layout guide: follow it.

Edit the first image. Keep the whole foreground and the lake EXACTLY as they are: the cabin with everything on and around it (chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes, firewood, fire pit and log stools, birdhouse, vegetable patch), the pines on the left and right, the one dock with its rowboat, the path, the flowers, the grass, the water.

Change only the far side of the lake, as the guide shows:
- LEFT HALF: mountains and forested shore, as now, but shaped so that there is a low saddle between two ridges at about 30% from the left edge: the sun rises there.
- RIGHT HALF: in place of the mountains, a city across the water, seen from far away: a soft skyline of mid-rise blocks and a few taller towers of varied shapes, with clearly LOWER roofs around 74% from the left edge (the sun sets there, between the taller towers on either side), a thin band of trees along its waterfront. Pale blue-grey with atmospheric perspective so it sits well behind the cabin, yet with crisp rooftops. The mountains run down gently into the city around the middle of the image, so the two halves read as one far shore.
- The red arc and circles of the guide are the sun's path, drawn later by the widget: do NOT paint them, nor any sun.
- Nothing on the far shore rises above 42% of the image height. The lake softly mirrors the far shore. Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style, same soft midday light. No text, no people, no animals, no vehicles.
```

### 4. Bờ hồ nối dài → `src/fill/day.png` (đính kèm `src/main/day.png`)

```
Edit the attached image (a plate for an animated weather widget: a cabin by a lake, mountains on the left of the far shore and a city on the right). Make a companion plate that continues the same lakeside to the side, with NOTHING man-made in it.

- Keep the LEFT 28% of the image EXACTLY as it is (the group of pines, the grass, the water and the mountains behind them), pixel for pixel as far as you can: this edge joins the other plate.
- Remove the cabin and everything around it (porch, firewood, fire pit, stools, birdhouse, vegetable patch, path), the dock and the rowboat. In their place: the same grassy shore running on, with wildflowers, a few reeds at the water's edge, one or two mossy rocks, and two or three more pines of different sizes spaced along the shore, leaving wide views of open water between them.
- Remove the city: the far shore is forested hills and mountains all the way across, soft and hazy, of gently varied heights.
- The right-hand pines may stay or change, but the right edge must be an ordinary stretch of shore, lake and mountains (it joins a mirror image of itself). Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style, same soft midday light. No text, no people, no animals, no vehicles.
```

### 5. Giản lược mảng lặp, nhấn căn nhà → `src/main/day.png` (đính kèm chính nó)

```
Edit the attached image (a plate for an animated weather widget: a cosy wooden cabin by a lake, mountains on the left of the far shore and a city on the right). This is an art-direction pass: the composition, the positions and the sizes of everything stay as they are; what changes is how much is said where. Two aims.

1. SIMPLIFY WHAT REPEATS. Wherever the picture repeats one kind of thing, paint it as a few broad, simple masses with very little inner detail, the way a confident painter blocks in a background:
- the pines on the left: only THREE pines, of clearly different sizes, each a simple layered shape in two or three tones, no needle-by-needle texture; the pines on the right: two, as simple;
- the far forest along the shore: one soft, blended band of greens, no rows of individual treetops;
- the mountains: broad flat planes in two or three quiet tones;
- the city: fewer, larger, simpler blocks grouped as one pale, quiet silhouette, with hardly any windows drawn;
- the grass: broad smooth washes of green, with only a few tufts;
- the water: smooth, with a few long, soft reflections.

2. GIVE THE PICTURE A FOCAL POINT: THE CABIN. All the detail, the richest colour and the strongest contrast of the picture belong to the cabin and its yard, and nowhere else:
- keep everything on and around it, crisply painted: stone chimney, weathervane, porch with its rocking chair, festoon bulbs and lantern, flower boxes, firewood, the fire pit with its two log stools, the birdhouse, the vegetable patch, the one dock with its rowboat;
- warm honey-coloured wood, deep clear shadows under the roof and porch, a bright rim of sunlight along the roof edge and the chimney;
- a gentle pool of brighter sunlight on the cabin and its yard, while the edges of the picture are a little quieter and cooler;
- one accent colour, red, used only here: the flowers in the window boxes and the rowboat;
- the wildflowers gathered around the cabin and along the path, and the path a little lighter, leading the eye to the door.

The far shore keeps its outline: a low saddle between two ridges at about 30% from the left edge, clearly lower roofs at about 74%, nothing above 42% of the image height. Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Hand-painted gouache, soft midday light. No text, no people, no animals, no vehicles.
```

### 6. Bờ hồ nối dài, vẽ lại cho hợp → `src/fill/day.png` (đính kèm `src/main/day.png` mới)

```
Edit the attached image (a plate for an animated weather widget: a cabin by a lake, simply painted, with the cabin as its focal point). Make a companion plate that continues the same lakeside to the side: a QUIET, EMPTY stretch with nothing man-made, painted even more simply, so that it never competes with the cabin's plate.

- Keep the LEFT 12% of the image EXACTLY as it is (grass, water, far shore, and whatever of the pines falls there): this edge joins the other plate.
- Remove the cabin and everything around it (porch, firewood, fire pit, stools, birdhouse, vegetable patch, path, flowers), the dock and the rowboat. In their place the same grassy shore runs on: broad smooth washes of green, a single mossy rock, a few reeds at the water's edge.
- Remove the city: the far shore is the same soft band of forest under broad, simple mountains of gently varied heights, all the way across.
- Trees: only TWO more pines in the whole plate besides those at the left edge, of different sizes, far apart, each a simple layered shape; long, open, restful views of water between them.
- No red anywhere, no bright accents: muted, a little cooler than the cabin's plate.
- The right edge must be an ordinary stretch of shore, lake and mountains (it joins a mirror image of itself). Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Hand-painted gouache, soft midday light. No text, no people, no animals, no vehicles.
```

Bước build cũng nhấn tâm điểm: quanh căn nhà tranh giữ nguyên độ đậm, càng xa càng dịu màu và giảm tương phản (`FOCUS`, `QUIET` trong `tools/weather/scene.py`; `VIVID` là mức tăng màu chung).

### 7. Thêm lại chi tiết vừa phải → `src/main/day.png` (đính kèm chính nó)

```
Edit the attached image (a plate for an animated weather widget: a cosy wooden cabin by a lake, mountains on the left of the far shore and a city on the right, the cabin its focal point). It has become a little too plain. Keep the composition, every position and size, the cabin and its yard exactly as they are, and the cabin as the clear focal point (the most detail, colour and contrast stay there). ENRICH THE REST MODERATELY, with the varied, hand-made detail a painter adds in a second pass, never a mechanical repetition:
- the pines: keep the same few trees, but give each its own character: layered boughs with a few lighter tips and darker hollows, a glimpse of trunk, slightly different greens from tree to tree;
- the far forest: still one soft band, but with a gently uneven top where a few taller trees stand out, and two or three subtle changes of green;
- the mountains: a few soft ridges, slopes and patches of forest and scree, with a little pale haze in the valleys;
- the city: still pale and quiet, but with a hint of floors and windows on the nearer buildings and varied rooftops (a setback, a spire, a water tank), so it reads as a real city far away;
- the water: gentle ripples near the shore, a few long soft reflections of the mountains and buildings, a small patch of lily pads and a few reeds near the left bank;
- the grass: some variety, tufts, a scatter of small wildflowers in white, yellow and lilac, a few stones along the water's edge, a fallen log near the left pines;
- one or two small touches of life in the middle distance: a tiny white sailboat far out on the lake, a small wooded island.
No new red anywhere (red stays the cabin's accent: its flowers and the rowboat). The far shore keeps its outline. Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops, exactly the silhouette of the attached image: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Hand-painted gouache, soft midday light. No text, no people, no animals, no vehicles.
```

### 8. Cũng vậy cho bờ hồ nối dài → `src/fill/day.png` (đính kèm chính nó)

```
Edit the attached image (a plate for an animated weather widget: the quiet, empty stretch of lakeside that continues a cabin's plate to the side). It has become a little too plain. Keep the composition, and keep the LEFT 12% of the image EXACTLY as it is (that edge joins the other plate); the right edge stays an ordinary stretch of shore, lake and mountains. ENRICH THE REST MODERATELY, with the varied, hand-made detail a painter adds in a second pass, never a mechanical repetition, and never so much that it competes with the cabin's plate:
- the pines: the same few trees, each with its own character: layered boughs with a few lighter tips and darker hollows, a glimpse of trunk, slightly different greens;
- the far forest: one soft band with a gently uneven top where a few taller trees stand out;
- the mountains: a few soft ridges, slopes and patches of forest, a little pale haze in the valleys, one higher, paler peak far away;
- the water: gentle ripples near the shore, long soft reflections, a patch of lily pads, reeds and a few cattails at the water's edge;
- the shore: tufts of grass, a scatter of small wildflowers in white, yellow and lilac, a few mossy rocks, a small sandy spit, a low leafy bush or two, a weathered fence post or a fallen log.
Nothing man-made beyond that, no red, no bright accents: muted and a little cool. Keep the sky area EMPTY and TRANSPARENT (real PNG alpha) with a CLEAN HARD EDGE along the ridges and rooftops, exactly the silhouette of the attached image: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Hand-painted gouache, soft midday light. No text, no people, no animals, no vehicles.
```

Chạy `python tools/weather/scene.py` để có `src/pano/day.png`, rồi:

### Ban ngày, liền một mạch → `src/pano/noon.png` (đính kèm `src/pano/day.png`)

Hai nửa vẽ riêng nên bản ngày ghép từ chúng lộ đường nối ở giữa; bản này vẽ lại nó thành một bức, và là bản ngày được dùng.

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding.

The panorama was assembled from two separately painted plates, and the join shows as a vertical line down its middle: the left half is duller and darker than the right, and the lake, the grass, the far forest and the mountains do not quite meet. Repaint it as ONE continuous picture in soft midday light:
- make the water, the grass, the far forest and the mountains run unbroken across the middle, with no line, no step in colour or brightness, and no mirrored-looking pair of pines at the join (let the pines there differ naturally in size and spacing);
- take the colour of the RIGHT half as the reference: clear, fresh greens and a clear blue lake, carried across the whole width, a little quieter and cooler toward the far left;
- the cabin and its yard stay exactly as they are and stay the focal point: the most detail, the warmest colour and the strongest contrast, a gentle pool of sunlight on them, red only in its flower boxes and the rowboat.

Keep the sheet's layout exactly: the panorama in the upper half only, every other shape and position in it as it is (the mountains, the skyline, the island, the little sailboat, the lily pads, the fallen log, the cabin with everything on and around it, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles.
```

### Bình minh → `src/pano/dawn.png` (đính kèm `src/pano/day.png`)

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the mountains, the skyline, the lake, the pines, the cabin with its chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its two log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles. Paint with the restraint of a fine landscape painting: harmonious, natural colour, nothing garish or over-saturated. Repaint only the light: early morning just after sunrise, the sun low OVER THE MOUNTAINS on the left. Cool, fresh, clear light coming from the left: the mountains in soft blue-lilac with a pale primrose rim, a thin veil of mist lying on the water and along the far shore, the city on the right pale and hazy, catching a little shell-pink on its left-facing walls, the water mirroring pale pink and blue, dew-fresh greens, long soft shadows reaching to the right across the grass. Quiet and understated; no lights on, the fire pit cold.
```

### Hoàng hôn → `src/pano/golden.png` (đính kèm `src/pano/day.png`)

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the mountains, the skyline, the lake, the pines, the cabin with its chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its two log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles. Paint with the restraint of a fine landscape painting: harmonious, natural colour, nothing garish or over-saturated. Repaint only the light: late afternoon turning to sunset, the sun low BEHIND THE CITY on the right. Soft, warm, low light coming from the right: the city in gentle silhouette with a warm rim and a few soft glints in its glass, the mountains on the left catching a muted peach light on their right-facing slopes and falling into soft mauve shadow, the water mirroring pale apricot and rose, long soft shadows reaching to the left across the grass, the cabin and pines warm on their right sides. Understated and serene; the fire pit not yet lit.
```

### Ban đêm → `src/pano/night.png` (đính kèm `src/pano/day.png`)

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the mountains, the skyline, the lake, the pines, the cabin with its chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its two log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles. Paint with the restraint of a fine landscape painting: harmonious, natural colour, nothing garish or over-saturated. Repaint only the light: a clear night. Deep blue moonlit tones, the mountains as soft dark-blue silhouettes, calm dark water with a faint cool sheen; the cabin's windows glowing warm yellow, the festoon bulbs along the porch lit like small warm stars, the lantern by the door lit, a small campfire burning in the fire pit and casting a soft warm pool of light on the stools and the ground around it, a small lantern lit on the dock; many small warm lit windows in the distant city, their reflections shimmering faintly on the dark water.
```

### Tuyết, ban ngày → `src/pano/snow-day.png` (đính kèm `src/pano/day.png`)

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the mountains, the skyline, the lake, the pines, the cabin with its chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its two log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles. Paint with the restraint of a fine landscape painting: harmonious, natural colour, nothing garish or over-saturated. Change only the season: winter under an overcast sky. Snow on the ground, on the cabin roof and the firewood shelter, on the pine branches, on the dock, the log stools and the vegetable patch, on the mountains and on the city's roofs; the lake edge partly frozen; cool, soft, flat light, muted colours; the fire pit cold. No falling snow.
```

### Tuyết, ban đêm → `src/pano/snow-night.png` (đính kèm `src/pano/snow-day.png`)

```
Edit the attached image. It is a sheet for an animated weather widget: its UPPER HALF is a wide panorama of a lakeside under snow (on the right a cosy wooden cabin with its yard, a dock and a rowboat, a city across the water behind it; on the left the bare shore, pines and mountains); its LOWER HALF is empty, transparent padding. Keep the sheet's layout exactly: the panorama in the upper half only, every shape, position and edge in it identical (the mountains, the skyline, the lake, the pines, the cabin with its chimney, weathervane, porch, rocking chair, festoon bulbs, lantern, flower boxes and firewood, the fire pit and its two log stools, the birdhouse, the vegetable patch, the dock and rowboat, the path); the lower half stays empty and transparent. Keep the sky above the mountains and roofs EMPTY and TRANSPARENT (real PNG alpha) with the same clean silhouette: nothing painted in the sky, no sun, moon, stars, clouds, haze band or glow. Same size, 1536 x 1024. Same hand-painted gouache style. No text, no people, no animals, no vehicles. Paint with the restraint of a fine landscape painting: harmonious, natural colour, nothing garish or over-saturated. Repaint only the light of this winter scene: a clear winter night. Deep blue tones, the snow softly lit by the moon, the mountains as soft dark-blue silhouettes; the cabin's windows glowing warm yellow, the festoon bulbs along the porch lit like small warm stars, the lantern by the door lit, a small campfire burning in the fire pit and casting a soft warm pool of light on the stools and the snow around it, a small lantern lit on the dock; many small warm lit windows in the distant city, their reflections shimmering faintly on the dark water.
```

Bản đổi ánh sáng có thể vẽ thêm thứ gì đó lên trời (một dải sương trên núi): công cụ cắt trời của nó theo đường chân trời của bản ngày.

## Bầu trời, mặt trời, mặt trăng, mây, thiên nga

Đính kèm `src/lake/day.png` để giữ phong cách. Vầng sáng của bầu trời hoàng hôn nằm ở 72% bề ngang, của bình minh ở 28%, sát mép dưới: đúng chỗ mặt trời lặn và mọc.

### `src/sky/day.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a cabin by a lake, attached for style reference only: do not paint any of it) is drawn in front of it. Same hand-painted gouache style as the attached image: soft edges, visible brushwork, rich natural colours. The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. A clear, restful midday sky: a deeper blue at the top easing down to a pale, slightly hazy blue-white at the horizon. A few faint, thin wisps of cirrus high up, nothing more. Do NOT paint the sun (it is added separately) and no sun glare.
```

### `src/sky/dawn.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a cabin by a lake, attached for style reference only: do not paint any of it) is drawn in front of it. Same hand-painted gouache style as the attached image: soft edges, visible brushwork. The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. Do NOT paint the sun's disc (it is added separately). A dawn, UNDERSTATED and elegant, cooler and fresher than a sunset: restrained, harmonious colour, nothing garish. The light is coming up low on the horizon at 28% from the left edge: a soft, pale primrose-yellow glow there, easing outward into a delicate shell pink and pale lilac, then a clear, cool, pale blue toward the top and the far right. A thin veil of morning mist along the horizon, and a very few fine, high wisps of cloud, faintly pink. Large areas of clean, smooth, luminous sky. Quiet, fresh, hopeful; no fiery reds, no orange, no dramatic streaks.
```

### `src/sky/golden.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a cabin by a lake, attached for style reference only: do not paint any of it) is drawn in front of it. Same hand-painted gouache style as the attached image: soft edges, visible brushwork. The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. Do NOT paint the sun's disc (it is added separately). A sunset, UNDERSTATED and elegant, the kind a landscape painter would choose: restrained, harmonious colour, nothing garish or saturated. The light is low on the horizon at 72% from the left edge: a soft, pale apricot-gold glow there, easing outward into muted peach and dusty rose, then a quiet mauve-grey, then a calm slate blue toward the top and the far left. Only a few clouds: thin, delicate, horizontal wisps and one or two soft bars near the horizon, their undersides gently touched with warm light, their tops cool grey-violet. Large areas of clean, smooth, luminous sky. Subtle, airy, serene; no fiery reds, no hot orange, no dramatic streaks.
```

### `src/sky/night.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a cabin by a lake, attached for style reference only: do not paint any of it) is drawn in front of it. Same hand-painted gouache style as the attached image: soft edges, visible brushwork, rich natural colours. The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. A clear, deep night sky: indigo and navy, a little lighter and bluer toward the horizon. Many stars of varied size and brightness, a few of them clearly brighter, and a soft, faint band of the Milky Way crossing diagonally. Do NOT paint the moon (it is added separately). Quiet and vast.
```

### `src/sky/overcast.png`

```
Paint a SKY ONLY, a backdrop for an animated weather widget whose land (a cabin by a lake, attached for style reference only: do not paint any of it) is drawn in front of it. Same hand-painted gouache style as the attached image: soft edges, visible brushwork, rich natural colours. The image is filled edge to edge with sky, 1536 x 1024; the BOTTOM EDGE of the image is the horizon (the land will cover the lowest part). No land, no water, no trees, no buildings, no birds, no planes, no text, no frame, no vignette. A fully overcast sky: soft layered grey clouds from edge to edge with gentle painterly volume, a little lighter and smoother near the horizon, slightly darker and heavier at the top. Neutral cool grey, no blue gaps, no rain streaks, no sun.
```

### `src/orbs.png`: mặt trời ban ngày, mặt trời lúc thấp, trăng tròn

```
A sprite sheet for an animated weather widget, in the same hand-painted gouache style as the attached image (attached for style reference only: do not paint any of it). Three separate round objects in ONE ROW, far apart, none touching another or the image edges, on a fully TRANSPARENT background (real PNG alpha; if you cannot, flat pure green #00FF00). They are painted with restraint, like a fine landscape painting, NOT like a cartoon or an icon: no rays, no spikes, no outlines, no faces.
1. LEFT: the midday sun: a small, pale warm-white disc with a soft, smooth, pale-yellow bloom of light around it, fading evenly to nothing.
2. MIDDLE: the low sun of dawn and dusk: a disc of the same size, a soft luminous apricot-gold, a touch deeper and rosier toward its lower edge, with a wide, very soft, smooth bloom of pale warm light around it fading evenly to nothing. Gentle, not red, not fiery, no rays.
3. RIGHT: the full moon: a pale cream-white disc with subtle soft grey maria, softly shaded, with NO halo and a clean round edge.
Nothing else: no sky colour, no clouds, no stars, no text. Size 1536 x 1024.
```

### `src/swans.png`: hai con thiên nga

```
A sprite sheet for an animated weather widget, in the same hand-painted gouache style as the attached image (attached for style reference only: do not paint any of it). TWO separate white swans swimming, each seen exactly from the side and facing RIGHT, far apart in one row, not touching each other or the image edges, on a fully TRANSPARENT background (real PNG alpha; if you cannot, flat pure green #00FF00).
- Carefully and gracefully drawn: an elegant S-curved neck, orange bill with a black knob, softly shaded white plumage with slightly raised wings, a clean silhouette.
- The first swan a little larger, its neck upright; the second a little smaller, its neck curved lower.
- Each sits on a flat waterline: paint only the part above the water plus a very short, soft, pale ripple line at the waterline; NO reflection, no water colour, no splash.
Nothing else in the image. Size 1536 x 1024.
```

### `src/clouds.png`: sáu đám mây

```
A sprite sheet of 6 separate clouds for the same widget, in the same hand-painted gouache style: soft, fluffy cumulus clouds seen from the side, each with a flatter base and a softly shaded underside (light grey-blue shading, white tops). Vary them: two small, two medium, two long and low. Arrange them in a 3 x 2 grid with clear empty space between them, none touching another or the image edges. Fully TRANSPARENT background (PNG with alpha); if you cannot, use flat pure green #00FF00. No sky colour, no sun, no ground. Size 1536 x 1024.
```

## Sau đó

(Của bộ đầu tiên. Script nay ghi vào `src/built/`, không ghi đè tranh của widget.) Chạy `python tools/weather/scene.py`, chép những gì nó in ra vào `plugins/glyx.scene/scene.js`: `ground` vào `GROUND`, `clouds` vào `CLOUDS`, `swans` vào tỉ lệ của `CABIN.swans`. Vẽ lại căn nhà thì xem lại các toạ độ trong `CABIN` (ống khói, bếp lửa, dây đèn, cửa sổ, đèn bến thuyền, chỗ cú đậu) theo bản đêm. Thiếu bản ánh sáng nào cảnh vẫn chạy (`plates()` lấy bản gần nhất); chỉ bản ngày là bắt buộc.

## Bản chia lớp

Bộ đang dùng: vẽ lại toàn cảnh bằng Codex (model `gpt-6.3-astra`, công cụ tạo ảnh) ở sáu ánh sáng, khổ 2172 × 724, rồi cắt thành năm lớp theo độ xa để thuyền, mây và sương đi vào giữa các lớp.

| Tệp trong `scene/land/` | Lớp | Hàng của toàn cảnh 1536 × 512 |
|---|---|---|
| `mtn-<ánh sáng>.webp` | núi tuyết | 224–336 |
| `hill-<ánh sáng>.webp` | đồi và thành phố | 224–336 |
| `<ánh sáng>.webp` | mặt hồ, liền, không có gì trên đó | 320–480 |
| `isle-<ánh sáng>.webp` | đảo | 288–370 |
| `near-<ánh sáng>.webp` | bờ gần, cây, căn nhà | 240–512 |

- Đường chân nước ở hàng 326. Đổi hàng cắt của một lớp thì đổi cả chỗ đặt nó trong `scene.css` (`.sc-l-<lớp>`).
- Mọi tệp rộng 2304 px và đã làm nét sẵn, vì trình duyệt thu nhỏ về cỡ thẻ sẽ làm mềm đi. Riêng mặt hồ được khử hạt.
- Cây là chín cây vẽ rời, chọn ba (thông đỏ, phong tán tròn, anh đào), đổi màu theo cảnh rồi đặt vào. Sáu ánh sáng lấy màu theo bảng đo từ sáu bức toàn cảnh.
- Mặt đất đứng yên: đã thử cho các lớp trượt lệch nhau (thị sai) và đong đưa, nhìn chóng mặt nên bỏ. Chỉ những gì tự nó đi mới chuyển động, và chỉ bằng `transform` và `opacity`.
- Mây, thuyền, tàu và chim là tranh, xem [Mây, thuyền, chim](#mây-thuyền-chim). Máy bay, khinh khí cầu, tia chớp là SVG viết trong `scene.js`. Mỗi loại thuyền có tốc độ riêng: tàu khách nhanh nhất, thuyền buồm nâu chậm nhất.

Prompt, ảnh gốc và script cắt lớp (`paint_scene.py`, `lights.py`, `blend_big.py`, `depth.py`, `detail.py`) cũng **không có trong git**, chỉ giữ trên máy người vẽ, trong `src-layers/`. `depth.py` dựng lại toàn bộ năm lớp trong khoảng 40 giây.

## Mây, thuyền, chim

Bộ đang dùng, thay mây ở các mục trên và thuyền, chim SVG. Mỗi prompt đính kèm một ảnh ghép năm lớp đất ban ngày trên nền trời ngày, vẽ ra ba tấm 1536 × 1024 nền trong suốt. `python tools/weather/movers.py <thư mục chứa ba tấm>` cắt chúng vào `scene/` và in tỉ lệ để chép vào `CLOUDS`. Ảnh gốc cũng không có trong git.

- Chim: hai đàn nét cách điệu viết trong `scene.js` (`BEAT`) và một đàn cò trắng là tranh. Đều là tám khung của một nhịp đập cánh, chạy bằng `steps()` (`scene.css` `sc-beat`): hơn ba nhịp rồi lượn. Chim phải giống hệt nhau ở mọi khung, chỉ cánh đổi.
- Thuyền cắt ngang mặt nước; bóng dưới hồ do CSS làm. Bản đêm của tàu khách (`boat-3-lit`) do script làm từ bản ngày.

### `clouds.png`

```
Paint a sprite sheet of 6 separate daytime clouds for this sky, in a bright, polished, painterly mobile-game / anime-background manner. They must NOT look like round lumps, eggs, balls or cauliflower piles. Each one is a REAL spread-out cloud: long, stretched by the wind along the horizontal, several puffs of very different sizes strung out sideways, a broken airy silhouette with gaps of sky, a flat soft base, thin feathered wisps trailing off at both ends, small loose tufts drifting beside it. Luminous white tops lit from the upper left, soft pale lavender-blue undersides, soft edges, NO outline.
ROW 1: two large NEAR clouds, each about 3 times as wide as tall.
ROW 2: one large NEAR cloud about 4 times as wide as tall, and one FAR low bank about 5 times as wide as tall.
ROW 3: two FAR thin banks and stretched wisps, 6 to 8 times as wide as tall, paler, bluer, softer.
Every one a clearly different silhouette. Wide empty space between them (at least 60 px, both across and between rows); none touching another or an edge. Fully TRANSPARENT background (real PNG alpha), soft edges fading into real transparency; if you cannot, a flat pure green #00FF00 background. No sky colour, sun, ground or text. 1536 x 1024.
```

### `boats.png`

```
A sprite sheet of 3 separate boats for the lake in the picture, painterly, polished, detailed mobile-game / anime-background style, warm sun from the upper left, soft shading, no thick black outlines. Each is seen from the side, very slightly from above and turned a little (three-quarter view), bow pointing RIGHT, floating level.
1. A graceful classic wooden sailing yacht: varnished mahogany hull with a cream stripe, tall mast, a full, billowing cream-white mainsail with fine seams and a curved white-and-coral jib, rigging lines, small pennant.
2. A traditional Vietnamese / Ha Long style sailing junk, smaller: dark wooden hull, small cabin, two or three ribbed fan-shaped sails in warm ochre-red.
3. A charming wooden lake tour boat: long low white-and-teal hull, varnished cabin with a row of large windows, curved canopy roof, little flag at the stern, a few potted flowers, railings.
Paint each only ABOVE its waterline, the bottom of the hull ending in a clean, nearly straight horizontal line. NO water, NO reflection, NO wake, NO shadow, no people, no text. Large in the frame, side by side in one row, wide empty space (at least 60 px) between them and to the edges. Fully TRANSPARENT background (real PNG alpha), sails opaque; if you cannot, a flat pure green #00FF00 background. 1536 x 1024.
```

### `birds.png`

```
An animation sprite sheet of ONE white egret in flight, side view, flying to the RIGHT: 8 frames of one full wing beat, in a grid of 4 columns by 2 rows, equal cells, read left to right then the second row. Neck folded back, long yellow bill forward, long dark legs trailing straight behind. The body, head, bill and legs are IDENTICAL in every frame: same size, same angle (level), same place in its cell. Only the wings change, anatomically right, long and broad, with bent wrists and spread flight feathers:
frame 1 wings raised high, fully open; frame 2 coming down, 45 degrees above the body; frame 3 level, stretched out; frame 4 45 degrees below; frame 5 at the lowest, tips under the body; frame 6 rising, the wrists leading and the tips hanging down, wings partly folded; frame 7 level, half folded, tips still low; frame 8 raised above, tips opening upwards.
Clean, simple, graceful shapes that read when the bird is only 30 pixels wide; white with soft blue-grey shading underneath, no outline. Keep each frame well inside its cell with clear space around. Fully TRANSPARENT background (real PNG alpha); if you cannot, a flat pure green #00FF00 background. No text, numbers, grid lines. 1536 x 1024.
```
