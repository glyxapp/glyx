# Chỉ mục tin (news index)

> Trạng thái: **Bản phác, chưa làm.** Sau 1.0 · 2026-11-09 · Liên quan: `plugins/glyx.rss/` ([main.js](../plugins/glyx.rss/main.js), [catalog.js](../plugins/glyx.rss/catalog.js)), [PRIVACY.md](../PRIVACY.md), [DESIGN.md](DESIGN.md) §1 ("Không có server").

Một worker của Glyx đọc feed của các báo trong catalog, tìm những tin cùng một sự kiện và chủ đề của từng tin, rồi xuất **một file chỉ mục chung cho mọi người**. File chỉ chứa *cấu trúc nhóm*: link nào đi với link nào, thuộc chủ đề gì. Không có tiêu đề, tóm tắt, ảnh, kể cả URL dạng chữ. Widget RSS vẫn tự tải feed từ báo như hiện nay, rồi dùng chỉ mục để gộp và phân loại những tin nó đã có.

Ranh giới pháp lý của thiết kế này nằm ở mục 2. Mọi lựa chọn bên dưới đều phải giữ được nó.

## 1. Vấn đề

- Widget gộp tin trùng bằng cách so tiêu đề đã bỏ dấu (`prepare`, `main.js`, khoá `fold(it.title)`). Hai báo đặt hai tiêu đề khác nhau cho cùng một sự kiện thì vẫn thành hai dòng. Đó là trường hợp thường gặp: "Giá vàng hôm nay 9/11 tăng mạnh" và "Vàng miếng SJC lập đỉnh mới".
- Chủ đề chỉ có khi người dùng chọn `source: category` hoặc `topic`, và lấy theo mục của báo. Với `source: all` (trang chủ của sáu báo), tin không có chủ đề, nên không lọc hay nhóm theo chủ đề được.
- Làm việc này ngay trên máy (mục 10, giai đoạn 3) thì chỉ thấy được những feed mà widget đó tải. Worker thấy cả catalog nên gộp tốt hơn: một tin đăng ở trang chủ VnExpress và ở mục Kinh doanh của Tuổi Trẻ vẫn được nhận ra là một.

## 2. Ranh giới pháp lý

Không phải tư vấn pháp lý. **Cần luật sư Việt Nam xem lại trước khi bật cho người dùng** (mục 11).

Theo NĐ 147/2024, trang hoặc ứng dụng *cung cấp thông tin tổng hợp* cho công chúng phải có giấy phép, có thỏa thuận bằng văn bản với từng cơ quan báo chí nguồn, chỉ được trích nguyên văn. Cá nhân không xin được giấy phép này. Thiết kế này tránh việc **cung cấp thông tin**: server của Glyx không phát nội dung báo cho ai cả.

Quy tắc cứng. Đổi quy tắc nào thì phải xem lại toàn bộ mục này:

1. **Chỉ mục không chứa nội dung báo**: không tiêu đề, tóm tắt, ảnh, tên tác giả, giờ đăng. Link được băm (mục 5.2), nên file không chứa cả URL.
2. **Không có chữ do máy viết**: không tóm tắt, không tiêu đề nhóm do AI sinh. Nhãn chủ đề lấy từ danh sách cố định của catalog (`thoi-su`, `kinh-doanh`, …). Widget dịch nhãn bằng chuỗi i18n của chính nó.
3. **Người dùng đọc từ báo**: mọi tiêu đề, tóm tắt, ảnh trên màn hình vẫn do máy người dùng tải trực tiếp từ báo, như hôm nay. Bấm vào tin vẫn mở bài gốc.
4. **Server không giữ nội dung báo**: văn bản của tin chỉ nằm trong bộ nhớ trong một lần chạy. Thứ được lưu giữa các lần chạy chỉ là dấu vân tay (MinHash) và mã băm link, giữ tối đa 48 giờ (mục 6.3).
5. **Tôn trọng báo**: đọc `robots.txt` và điều khoản RSS của từng báo trước khi đưa vào chỉ mục. Báo nào cấm đọc tự động hoặc cấm dùng trong ứng dụng bên thứ ba thì không có trong chỉ mục (vẫn có trong catalog nếu chỉ cấm phần đó). Báo yêu cầu bỏ ra thì bỏ trong 48 giờ (mục 9).
6. **Không theo dõi người dùng**: cùng một file cho mọi người, phát qua CDN. Server không biết ai đọc feed nào, đọc tin nào.

## 3. Tổng quan

```
           mỗi 10 phút                              mỗi 10 phút (cacheTtl)
 ┌───────────────────────────┐   vi.json   ┌──────────────┐    ┌──────────────────────┐
 │ Worker (Cloudflare cron)  │ ──────────▶ │ R2 + CDN     │ ─▶ │ Widget RSS (máy user)│
 │  đọc ~70 feed của catalog │             │ news.glyx.org│    │  ghép theo link băm  │
 │  vân tay, gộp, chủ đề     │             └──────────────┘    └──────────┬───────────┘
 └─────────────┬─────────────┘                                            │ như hôm nay
               │ trạng thái 48 h (chỉ băm và vân tay)                     ▼
               ▼                                                   feed của các báo
          R2: state.json
```

## 4. Phạm vi

- Chỉ feed trong catalog (`PAPERS`, `CATEGORIES`, `TOPICS` của `catalog.js`), khoảng 70 URL sau khi bỏ trùng. Feed người dùng tự nhập **không bao giờ** gửi lên server. Chúng được gộp ngay trên máy (giai đoạn 3).
- Một chỉ mục cho tin tiếng Việt (`vi.json`) và một cho tin tiếng Anh của catalog (`en.json`, chỉ `vnexpress-intl` và `tuoitrenews`). Hai thứ tiếng không gộp với nhau.

## 5. Định dạng chỉ mục

### 5.1 File

`https://news.glyx.org/v1/vi.json`, gzip, `Cache-Control: public, max-age=300`.

```json
{
  "v": 1,
  "at": 1762675200000,
  "papers": ["vnexpress", "tuoitre", "thanhnien"],
  "groups": [
    { "t": "kinh-doanh", "p": 5, "l": ["k7f3q9x2m1abc", "c0d9e8f7a6b5d", "…"] },
    { "t": "the-thao",   "p": 1, "l": ["z9y8x7w6v5u4t"] }
  ]
}
```

| Trường | Nghĩa |
|---|---|
| `v` | Phiên bản định dạng. Widget bỏ qua file có `v` lạ. |
| `at` | Lúc worker chạy xong (ms). File cũ hơn 3 giờ thì widget không dùng. |
| `papers` | Các báo có trong chỉ mục lần này (mục 2 quy tắc 5). Báo không có tên ở đây thì widget không chờ chỉ mục cho tin của báo đó. |
| `groups[].t` | Chủ đề, một khoá của `CATEGORIES` hoặc `TOPICS`, hoặc không có khi chưa biết. |
| `groups[].p` | Số báo khác nhau trong nhóm, để widget xếp "tin nhiều báo đăng" mà không phải đếm. |
| `groups[].l` | Mã băm link (mục 5.2) của mọi tin trong nhóm. Nhóm một tin vẫn được ghi để mang chủ đề. |

Không có id nhóm ổn định: nhóm được tính lại mỗi lần chạy. Widget không lưu gì theo nhóm, chỉ theo link như hôm nay (`keyOf`).

Cỡ ước tính: khoảng 2.500 link trong 48 giờ, 13 byte mỗi mã kèm dấu nháy và phẩy, cộng phần nhóm, khoảng 40 KB, gzip khoảng 25 KB (mã băm nén kém). Giới hạn cứng 512 KB: widget không đọc file lớn hơn.

### 5.2 Khoá của link

Server và widget phải ra **cùng một khoá** cho cùng một bài, nên cùng dùng một module `plugins/glyx.rss/linkkey.js`:

1. Chuẩn hoá URL: `https`, host chữ thường, bỏ `www.`, bỏ `#…`, bỏ tham số `utm_*`, `fbclid`, `gclid`, `rss`, `from`, bỏ `/` ở cuối.
2. Băm: 64 bit đầu của SHA-256 trên chuỗi đã chuẩn hoá, ghi base32 không đệm (13 ký tự). Trong widget dùng `crypto.subtle.digest`, trên worker dùng Web Crypto, giống nhau.

Đụng mã ở 64 bit với vài nghìn link là không đáng kể. Có đụng thì chỉ gộp nhầm hai tin, không lộ gì.

### 5.3 Vì sao chỉ mục không thể chèn nội dung

Widget chỉ dùng chỉ mục để **sắp xếp và gộp những tin nó đã tự tải**. Mã băm không khớp tin nào của widget thì bị bỏ qua. Vì vậy một chỉ mục sai, cũ, hay bị thay thế (glyx.org bị chiếm) chỉ có thể gộp nhầm hoặc gắn nhầm chủ đề. Nó không thể thêm tin, đổi tiêu đề hay đổi link. Vì thế v1 không ký file (khác catalog gallery, DESIGN.md §6). Muốn ký thì dùng lại khoá `minisign` của catalog, `vi.json.sig`.

## 6. Worker

### 6.1 Chạy ở đâu

**Cloudflare Workers, Cron Trigger mỗi 10 phút**, ghi vào bucket R2 gắn tên miền `news.glyx.org`. Lý do:

- Gói miễn phí đủ dùng. Người dùng tải file từ R2 qua CDN, không gọi vào Worker, nên không tốn lượt Worker theo số người dùng.
- Không cần máy chủ để quản lý.

Phương án khác: GitHub Actions `schedule` cộng `actions/deploy-pages`. Không tốn gì và nằm cùng chỗ với glyx.org. Nhưng cron của Actions hay trễ 10–30 phút, và mỗi lần là một lần deploy Pages. Câu hỏi mở Q1.

Code ở `services/news-index/` trong repo này, để dùng chung `catalog` và `linkkey.js` với widget. Thử bằng `node --test` như phần còn lại (`test/news-index/`).

### 6.2 Một lần chạy

1. **Danh sách feed.** Mọi URL của catalog, bỏ trùng, trừ báo trong danh sách loại trừ (`services/news-index/excluded.json`, mục 9). Mỗi feed nhớ nó thuộc mục nào của báo (`CATEGORIES`/`TOPICS`), hay là trang chủ.
2. **Tải.** Tối đa 6 feed cùng lúc, timeout 15 s. Dùng `If-None-Match`/`If-Modified-Since` với ETag của lần trước, nên feed không đổi chỉ tốn một phản hồi 304. User agent `GlyxNewsIndex/1 (+https://glyx.org/news-index)`. `robots.txt` của mỗi host được đọc lại mỗi ngày. URL bị `Disallow` cho user agent này hoặc `*` thì bỏ.
3. **Đọc.** Dùng lại `parseFeed` và `leftoverEntities` của widget (tách ra module chung, mục 10). Với mỗi tin: link, tiêu đề, tóm tắt, giờ đăng. Chỉ nằm trong bộ nhớ.
4. **Vân tay.** Từ tiêu đề cộng 300 ký tự đầu của tóm tắt, đã `fold` (bỏ dấu, chữ thường): lấy các cặp âm tiết liền nhau ("gia vang", "vang hom"…). Tiếng Việt viết rời từng âm tiết, nên cặp âm tiết gần với từ hơn âm tiết đơn. Bỏ các cặp quá phổ biến (danh sách dừng, mục 6.4). Băm thành chữ ký MinHash 64 giá trị.
5. **Gộp.** LSH 16 dải × 4 hàng để tìm ứng viên, rồi hai tin cùng nhóm khi độ giống Jaccard ước tính ≥ 0,35 **và** giờ đăng cách nhau dưới 36 giờ. Gộp bắc cầu bằng union-find, nhưng một nhóm không quá 30 tin (quá thì tách theo ngưỡng 0,5), để tránh một chuỗi "giá vàng" dài cả tuần thành một nhóm.
6. **Chủ đề** của mỗi nhóm, theo thứ tự:
   1. Mục của báo: tin đến từ feed mục `kinh-doanh` thì mang `kinh-doanh`. Nhóm có nhiều mục thì lấy mục nhiều phiếu nhất, hòa thì lấy mục của tin cũ nhất.
   2. Nhóm chỉ có tin từ trang chủ: bộ phân loại (mục 6.4). Chỉ gắn khi độ tin cậy ≥ 0,7, không thì để trống.
7. **Ghi.** `v1/vi.json` và `v1/en.json`, rồi `state.json` (mục 6.3). Ghi file mới rồi mới đổi tên, để không ai tải phải file dở.

Ước lượng tải cho các báo: khoảng 70 feed × 144 lần/ngày ≈ 10.000 request/ngày, chia cho 21 báo, phần lớn là 304. Nếu quá nhiều thì đổi feed trang chủ 10 phút một lần, feed mục 30 phút một lần.

### 6.3 Trạng thái giữa các lần chạy

`state.json` trong R2 (không công khai):

```json
{
  "etag": { "<url feed>": "\"abc\"" },
  "robots": { "vnexpress.net": { "at": 1762600000000, "disallow": ["/admin"] } },
  "items": { "<mã link>": { "at": 1762670000000, "f": "<url feed>", "sig": "<64 × u32, base64>" } }
}
```

- `items` không có tiêu đề hay tóm tắt (mục 2 quy tắc 4), chỉ giờ đăng, feed nguồn và chữ ký MinHash, đủ để gộp tin mới với tin của những lần chạy trước.
- Tin có `at` quá 48 giờ thì bị bỏ. Chỉ mục cũng chỉ chứa tin trong 48 giờ. Widget giữ tối đa 60 tin mỗi feed (`trim`), nên ít khi có tin cũ hơn.
- Cỡ: 2.500 tin × khoảng 380 byte ≈ 1 MB. R2 đọc và ghi một lần mỗi lần chạy.

### 6.4 Bộ phân loại chủ đề

- **Naive Bayes đa thức trên cặp âm tiết**, học từ chính tin của feed mục. Đó là nhãn do báo tự gắn, không cần ai gán tay.
- Học lại mỗi ngày, từ các tin của 7 ngày trong `items`. Để học được, `items` phải giữ thêm danh sách mã băm cặp âm tiết của mỗi tin (u32), vẫn không có chữ. Mô hình là bảng trọng số `mã cặp → chủ đề`, giữ trong R2, không công khai.
- Danh sách dừng: những cặp có mặt ở hơn 5 % số tin trong 7 ngày, tính lại cùng lúc.
- Đây là việc khai thác văn bản để học, ở vùng mà luật Việt Nam chưa có điều khoản riêng. Không có bộ phân loại thì chỉ mất chủ đề của tin trang chủ (mục 6.2, bước 6, ý 2). Nên **giai đoạn 1 làm không có nó**, rồi hỏi luật sư cùng lúc với phần còn lại (Q4).

### 6.5 Lỗi

- Một feed lỗi: giữ tin của nó trong `items` như lần trước, ghi vào nhật ký của Worker. Một báo lỗi quá 6 giờ liền thì báo đó không còn trong `papers`, để widget không chờ.
- Cả lần chạy lỗi: không ghi gì, file cũ vẫn ở đó. Widget tự bỏ nó khi quá 3 giờ (mục 5.1).
- Cảnh báo: một Worker kiểm `at` của `vi.json` mỗi giờ, gửi email khi quá 1 giờ.

## 7. Widget

### 7.1 Tải chỉ mục

Chỉ mục là một phần nữa của nguồn (`source.each`), cạnh các feed:

```js
each: (cfg) => [
  ...feedsOf(cfg).map((f) => ({ key: f.url })),
  ...(usesIndex(cfg) ? [{ key: INDEX_URL[lang(cfg)], index: true }] : []),
],
```

- `usesIndex`: `source` khác `feeds` (chỉ báo trong catalog) và `group` khác `off` (mục 7.3).
- `cacheTtl: "10m"`, `keep: "1d"`. Lỗi tải chỉ mục không làm widget lỗi: phần đó trả `null`, không hiện dòng "feed lỗi" (`showFailed` bỏ qua phần `index`).
- Mọi widget RSS cùng thứ tiếng dùng chung một bản đệm (cùng key), như feed hôm nay.
- `manifest.json`: thêm `news.glyx.org` vào `permissions.net`.

### 7.2 Gộp

`prepare` hôm nay gộp theo tiêu đề đã `fold`. Thay bằng:

1. Tính khoá link (mục 5.2) cho mọi tin. Băm bất đồng bộ, nên làm trong `source.load` của từng feed và lưu vào tin (`it.lk`), để `prepare` vẫn đồng bộ.
2. Chỉ mục có và mới (`at` dưới 3 giờ): dựng `Map<mã link, nhóm>`. Tin cùng nhóm thành một dòng. Dòng hiện tin **mới nhất** của nhóm, như hôm nay, và `more` = số tin khác trong nhóm *mà widget có*. Nếu người dùng chỉ chọn hai báo thì "+1" không đếm báo họ không chọn.
3. Tin không có trong chỉ mục, hoặc không có chỉ mục: gộp theo tiêu đề như cũ.
4. Chủ đề: `it.topic` = `t` của nhóm, hoặc mục của feed (`resolveFeeds` đã biết, thêm vào `{ url, name, topic }`).

Gộp chạy trên máy, chỉ với tin widget có. Thứ tự, ẩn, đã mở, lưu và Đọc sau đều theo link như hôm nay, không đổi gì trong `state`.

### 7.3 Cấu hình và giao diện

```yaml
group: story     # off | story | topic
```

| Giá trị | Hiện |
|---|---|
| `off` | Như hôm nay: gộp theo tiêu đề, không tải chỉ mục |
| `story` (mặc định khi dùng catalog) | Gộp tin cùng sự kiện. Số `+N` thành nút: bấm thì mở panel `others` liệt kê các báo khác cùng tin, tiêu đề của từng báo đọc từ feed mà widget đã tải |
| `topic` | Như `story`, cộng tiêu đề nhóm theo chủ đề (Thời sự, Kinh doanh…), chủ đề nhiều tin trước. Tin không có chủ đề vào nhóm "Khác" ở cuối |

Thêm `topics: enum[]` ("Chỉ các chủ đề"), dùng được với `source: all`. Đó là cái hôm nay chưa làm được.

### 7.4 Tin tiếng Anh, Hacker News

`english` dùng `en.json`. `glyx.hackernews` không dùng chỉ mục (không cần: mỗi tin một link).

## 8. Quyền riêng tư

- Widget gửi tới `news.glyx.org` đúng một request lấy file chung, không có cấu hình, feed, hay tin nào. Server (R2/CDN) chỉ thấy IP và user agent `Glyx/<version>`, như mọi request khác của widget. Tắt nhật ký truy cập của bucket.
- [PRIVACY.md](../PRIVACY.md) phải sửa trước khi bật:
  - Câu mở đầu "no server of its own" thành: Glyx không có tài khoản, không có telemetry. Thứ duy nhất Glyx tự phát là các file tĩnh, giống nhau cho mọi người: catalog gallery và chỉ mục tin.
  - Thêm dòng bảng: `glyx.rss`, khi gộp tin bật với báo trong catalog → `news.glyx.org` → "A request for the shared story index, the same file for everyone; nothing about your feeds or what you read".
- [DESIGN.md](DESIGN.md) §1 "Không có server" cũng sửa theo.

## 9. Báo, điều khoản và yêu cầu bỏ ra

- Trước khi bật: đọc trang RSS và điều khoản sử dụng của 21 báo trong `PAPERS`, ghi kết quả vào `services/news-index/papers.md`: link điều khoản, ngày đọc, cho phép hay không, ghi chú. Báo không rõ thì hỏi bằng email trước.
- `services/news-index/excluded.json`: các báo không được đưa vào chỉ mục, mỗi dòng một lý do và ngày.
- Trang `glyx.org/news-index`, link từ user agent: giải thích chỉ mục làm gì và không làm gì (mục 2), cách liên hệ để bỏ một báo ra. Cam kết bỏ trong 48 giờ.
- Báo bị bỏ khỏi chỉ mục vẫn hiện bình thường trong widget, chỉ gộp theo tiêu đề như cũ.

## 10. Thứ tự làm

| Giai đoạn | Việc | Xong khi |
|---|---|---|
| **0. Pháp lý** | Mục 9 (điều khoản 21 báo), luật sư xem mục 2 | Có danh sách báo dùng được và ý kiến luật sư |
| **1. Gộp tin** | Tách `parseFeed`, `leftoverEntities`, `fold` và phần dữ liệu của `catalog.js` thành module chung (`catalog.js` hôm nay nạp bằng thẻ `<script>` và dùng biến toàn cục). `linkkey.js` có test. Worker không có bộ phân loại (chủ đề chỉ từ mục báo). Widget: chỉ mục là một phần nguồn, `group: off | story`, panel `others`. PRIVACY.md, DESIGN.md | Hai tiêu đề khác nhau của cùng một tin thành một dòng "+1" trên dashboard thật, tắt mạng thì widget vẫn chạy như cũ |
| **2. Chủ đề** | `group: topic`, `topics`, bộ phân loại (nếu Q4 ổn) | `source: all` lọc được theo chủ đề |
| **3. Feed riêng** | Cùng thuật toán vân tay và gộp chạy ngay trong widget cho `source: feeds` (không server). So với chỉ mục, chỉ gộp được trong feed widget có | Feed tự nhập cũng gộp được tin trùng |

## 11. Câu hỏi mở

| | Câu hỏi | Đề xuất |
|---|---|---|
| Q1 | Cloudflare Worker + R2, hay GitHub Actions + Pages? | Cloudflare (mục 6.1). Cần một tài khoản Cloudflare cho `glyxapp` và trỏ `news.glyx.org` |
| Q2 | `group: story` bật mặc định cho widget đã có, hay chỉ cho widget mới? | Chỉ widget mới. Widget đã có thấy một gợi ý một lần trong Settings, vì bật lên là có thêm một request mới (mục 8) |
| Q3 | Có ký `vi.json` không? | Không ở v1 (mục 5.3) |
| Q4 | Bộ phân loại học từ tin của báo có ổn về pháp lý không? | Hỏi luật sư ở giai đoạn 0. Không ổn thì chỉ dùng mục của báo |
| Q5 | Khi nào cần một pháp nhân (công ty)? | Không cần cho thiết kế này. Cần ngay khi server bắt đầu phát nội dung (mục 2), và khi đó phải xin giấy phép tổng hợp trước |
