# Dữ liệu của widget: props, state, render

> Trạng thái: **Đã làm, đợt 0–8** (12.1–12.8 ghi cái đã làm và chỗ khác thiết kế; phần còn mở ở 12.8 và 13) · 2026-11-02 · Bổ sung cho [widget-architecture.md](widget-architecture.md) §7 (Trạng thái), §8 (Dữ liệu, refresh và cỡ), §13.3 (Dữ liệu và trạng thái), và [settings.md](settings.md) §2 (Bốn tầng lưu trữ).

Tài liệu này chốt mô hình dữ liệu của widget theo kiểu React: **props** là cấu hình cộng dữ liệu từ nguồn (host giữ lịch làm mới, bộ nhớ đệm, dữ liệu cũ khi lỗi), **state** là dữ liệu widget tự giữ (theo widget hoặc theo plugin; loại `user`, `state`, `cache`), và **render = f(props, state)**. Nó mô tả API, vòng đời của nguồn, của state và của một bản widget, cách áp vào 17 plugin dựng sẵn, phần host phải làm, màn *Settings › Data & backups* mới, và thứ tự làm.

Đọc kèm: [DESIGN.md](DESIGN.md) §4 (manifest, quyền, SDK), [settings.md](settings.md) §2 (thư mục config và data), [widget-architecture.md](widget-architecture.md) §6 (panel), §13.3a (bộ nhớ đệm lúc mở app), §13.3b (tick), §13.3e (nhiều bản một widget).

Ký hiệu: **[có]** đã có trong code, **[đề xuất]** chưa làm (lúc viết; sau đợt 8 các bước của 4.9 và 5.1.1 đều đã có, trừ phần ghi rõ). Đường dẫn file tính từ gốc repo; `file:dòng` là dòng của code lúc viết, nên nhiều chỗ đã lệch.

Không gò plugin vào React hay DOM ảo. `render` vẫn là một hàm tự sửa DOM thật, tự đo, tự vẽ lại; SDK chỉ quyết định **khi nào** gọi nó và **với gì**.

---

## 1. Bối cảnh

### 1.1 Những gì đang có

| Thứ | Ở đâu | Cư xử | |
|---|---|---|---|
| `host.storage` | `sdk/glyx-sdk.js:564-574`, `src-tauri/src/bridge.rs:157-169` | KV của plugin, cần quyền `storage`. Khoá chung, hoặc `@w/<id>/<k>` với `scope: "widget"` (`bridge.rs:356-366`). Khoá 1–128 **byte** UTF-8 (`k.len() <= 128`, `bridge.rs:368-373`; `todo:Việc nhà` tốn 16 byte cho 13 ký tự), khoá bắt đầu bằng `@` là của host. | **[có]** |
| `host.storage.onChange` | `src/main.js:1321-1325`, `glyx-sdk.js:475-476` | Sau một `set`/`delete` khoá chung, shell báo `{event:"storage", key}` cho các widget **khác** đang chạy của plugin trên trang đang mở. Chỉ có khoá, bên nhận phải đọc lại. | **[có]** |
| `host.cache` | `bridge.rs:170-177`, `glyx-sdk.js:579-582` | Dữ liệu cuối của một widget: `@cache/<id>/<k>` = `{value, at}`, không cần quyền. SDK nuốt lỗi của `cache.set` (`glyx-sdk.js:581`). | **[có]** |
| File lưu | `src-tauri/src/svc/storage/` | Một file `data/<plugin>.json` mỗi plugin, đọc lười lần gọi đầu (`storage.rs:76-88`), mỗi lần ghi viết lại cả file qua tmp + rename (`storage.rs:27-39, 95-101`). Quota 1 MB cho **mọi thứ** của plugin: khoá chung, `@w/`, `@cache/` (`storage.rs:11, 31`). File hỏng được đổi tên `.damaged` (`storage.rs:81-84`). | **[có]** |
| Cache mạng | `src-tauri/src/svc/net.rs` | Trong bộ nhớ, TTL mặc định 60 s, 5 s khi `fresh`, gộp request cùng URL, chỉ giữ status < 400, mất khi tắt app, không trả dữ liệu cũ khi lỗi (`net.rs:19-22, 129-150`). Timeout 15 s, kết nối 8 s (`net.rs:107-108`). | **[có]** |
| Refresh | `glyx-sdk.js:50-89`, `src-tauri/src/scheduler.rs` | Lý do `init` > `config` > `manual` > `interval`; một lần chạy một refresh; quá 90 s thành lỗi. Scheduler mỗi giây, jitter ±10 %, lần đầu sau một chu kỳ (`scheduler.rs:42-47, 57-64`). Cửa sổ ẩn thì chỉ widget có route nhãn chạy (`scheduler.rs:31-33`). | **[có]** |
| Tick | `glyx-sdk.js:116-145, 584-589` | Hẹn giờ trong SDK, căn đầu giây/phút, dừng khi trang ẩn, bù một lần khi hiện lại, không huỷ đăng ký được. | **[có]** |
| Dọn khi bỏ widget | `src-tauri/src/settings/`, `storage.rs:54-65` | Chỉ khi lưu từ Settings hoặc import: so cặp `(plugin, id)` trước/sau, xoá `@cache/<id>/` và `@w/<id>/`. Khoá chung ở lại. | **[có]** |
| *Settings › Data & backups* | `settings/, 596-607`, `src/app-settings.js:376-412` | Mỗi plugin một dòng: cỡ file, "đang dùng" hay "không còn trên dashboard", nút *Clear* xoá **cả file**. Backup chỉ có `glyx.yml` (`settings/`). | **[có]** |

### 1.2 Vấn đề

**V1. Mỗi plugin tự viết lại vòng "lấy, đệm, vẽ ngay, lỗi thì giữ cũ".** Weather (`plugins/glyx.weather/main.js:341-374`), RSS (`plugins/glyx.rss/main.js:927-936, 1006`), Hacker News (`plugins/glyx.hackernews/main.js:170-183`), Releases (`plugins/glyx.releases/main.js:351-377`), Markets (`plugins/glyx.markets/main.js:173-190`), System (`plugins/glyx.system/main.js:125-142`), Claude/ChatGPT usage (`plugins/glyx.claude-usage/main.js:490-497`), data widget (`sdk/data-widget.js:293, 309-325`). Mỗi bản tự kiểm "dữ liệu đệm có khớp cấu hình không" bằng một khoá riêng (`feedsKey` của RSS, `{feed}` của HN, `{range, keys}` của Markets), tự hồi sinh `Date`, tự viết câu "lỗi, đang hiện dữ liệu lúc HH:MM". Data widget còn đệm view đã định dạng theo locale, không khoá theo cấu hình (`data-widget.js:83, 95, 293, 312-318`).

**V2. Đọc–sửa–ghi tự viết, vẫn mất cập nhật.** Host chỉ có `get` và `set` rời (`bridge.rs:157-168`), không có merge hay so-và-đổi. Vocab giữ `pending` và chuỗi `saving` (`packages/cleon.vocab/main.js:174-200`), To-do có `queue` (`plugins/glyx.todo/main.js:65-81`), Releases có `inTurn` (`plugins/glyx.releases/main.js:207-208`). Cả ba chỉ tuần tự **trong một trang**; hai widget, hoặc thẻ và panel của nó, vẫn xen nhau giữa `get` và `set` và làm mất một dấu.

**V3. Panel ghi, thẻ của nó không biết.** Panel gọi qua `answer(w, …)` với chính `w` của thẻ (`src/panel.js:64`). Shell bỏ qua người gửi khi phát `storage` (`o !== w`, `src/main.js:1324`), và panel không nằm trong `byId`, nên thẻ không nghe được panel của mình, còn panel không nghe ai. Vocab phải dò lại ở `pointerenter`, `onPanelResult`, tick phút và refresh 10 phút (`packages/cleon.vocab/main.js:731, 768-784`).

**V4. Dữ liệu quý và bộ nhớ đệm lẫn vào nhau.** Cùng một file, cùng quota, cùng nút *Clear*. Từ đã thuộc của Vocab, việc của To-do nằm cạnh 40 KB tin đệm của RSS. Ghi đệm có thể đẩy ghi dữ liệu người dùng vào `QUOTA_EXCEEDED`, còn lỗi ghi đệm thì bị nuốt (`glyx-sdk.js:581`). Settings không biết "63 từ đã thuộc", chỉ biết "34 KB".

**V5. Dữ liệu plugin không có backup, không đi theo config.** Backup chỉ chép `glyx.yml` (`settings/`). Import một file chỉ thay config (`src-tauri/src/import/mod.rs`; lúc viết là `import.rs:628-675`, nay đã tách thành `import/`). Thư mục data là của một máy (settings.md §2.1). Sang máy khác thì mất việc To-do, từ đã thuộc, tin đã ẩn. Bookmarks thì ngược lại: link nằm trong config nên đi theo (`plugins/glyx.bookmarks/manifest.json:15-31`).

**V6. Lỗi đánh số lại id làm tráo dữ liệu (lỗi đang có).** Hai RSS không có `id` trên một trang: A là `rss-1`, B là `rss-2` (`src-tauri/src/state.rs:244-271`). Bỏ A trong drawer chỉ gửi `{op:"remove", path:"/pages/0/widgets/0"}` (`src/settings.js:1313`), không ghim id của B. Sau khi lưu, B thành `rss-1`. `delete_removed_storage` thấy trước `{rss-1, rss-2}`, sau `{rss-1}`, nên xoá `@w/rss-2/` và `@cache/rss-2/`, là dữ liệu thật của B, và B đọc dữ liệu của A ở `@w/rss-1/` (`settings/, 209-213`). Sửa tay mà đảo thứ tự widget không có id cũng tráo như vậy (chú thích ở `settings/`).

**V7. Không có lịch sống còn của dữ liệu.** Khoá theo tham số không bao giờ được dọn: `seen:<danh sách URL>` của RSS cho mọi bộ feed từng dùng, `layout:<feeds>` cũ, `todo:<tên cũ>` khi đổi `list`, instance `lab~<plugin>~<hash>` của Widget lab (`bridge.rs:517-553`; `widget_keys` không chứa id lab, `settings/`). Khoá `seen:${feedsKey}` có thể dài quá 128 byte và hỏng âm thầm vì lỗi bị bắt (`plugins/glyx.rss/main.js:994, 1005`).

**V8. Bỏ widget là mất ngay, không Undo.** Drawer hỏi xác nhận rồi xoá (`src/settings.js:1310-1316`); `settings_apply` xoá `@w` và `@cache` ngay (`settings/`). Khôi phục backup config đem widget về nhưng không đem dữ liệu về (`settings/`).

**V9. Plugin cập nhật mà không có phiên bản dữ liệu.** Manifest không có schema lưu trữ hay version dữ liệu (`src-tauri/src/plugins.rs:15-80`). Cài đè đổi thư mục tại chỗ (`import/mod.rs`; lúc viết là `import.rs:693-723`), nhưng `reuse()` giữ iframe cũ chạy code cũ (`src/main.js:381-382`). Đổi tên plugin `glyx.ai-usage` thành `claude`/`chatgpt` để lại `glyx.ai-usage.json` mồ côi (`src-tauri/src/config.rs:453-492`).

**V10. Widget không ở trang đang mở thì không chạy.** `renderPage` chỉ dựng trang hiện tại (`src/main.js:324-378`), tick của widget khác trang bị bỏ (`main.js:1098-1100`), kể cả widget đang cấp nhãn cho tray hay pill.

### 1.3 Số liệu thật

`%APPDATA%\Glyx\data\glyx.rss.json` trên máy dev: **625 KB, 61 % quota**.

| Khoá | Cỡ | Loại thật |
|---|---|---|
| `@w/rss-N/seen` | 14–45 KB mỗi widget | state (đánh dấu "mới") |
| `@cache/rss-N/stories` | 30–40 KB mỗi widget | cache |
| `seen:<URL nối bằng dấu cách>` | tới 34 KB mỗi bộ feed | state, phần lớn mồ côi |
| `hidden`, `opened` | vài KB | state có hạn 30 ngày / 400 mục |
| `layout:<feeds>` | nhỏ | rác từ bản cũ |
| `@cache/lab~glyx.rss…/…` | 30–40 KB mỗi preview | rác của Widget lab |

Thêm bốn, năm widget RSS nữa là `QUOTA_EXCEEDED`, và vì mọi lệnh ghi đều kết thúc bằng `.catch(() => {})` nên người dùng không thấy gì. `glyx.markets.json` 5 KB, `glyx.rates.json` 0,6 KB, `glyx.releases.json` 161 B.

---

## 2. Mục tiêu và không mục tiêu

### 2.1 Mục tiêu

| # | Mục tiêu | Đo bằng |
|---|---|---|
| M1 | Plugin **khai báo** nguồn và state; host lo lịch, đệm, dữ liệu cũ khi lỗi, đồng bộ giữa các bản. | RSS, Weather, HN bỏ được toàn bộ code `cache.get/set`, so khoá đệm, hồi sinh ngày (mục 7). |
| M2 | Ghi state là **nguyên tử trên host**, mọi khung của plugin thấy ngay, kể cả thẻ của chính panel vừa ghi. | Vocab bỏ `pending`, `saving`, `catchUp`; test hai khung cùng `add` 1000 lần không mất mục (mục 11). |
| M3 | Host biết **loại** của từng khoá: `user` đáng giá, `state` vị trí UI, `cache` dựng lại được. | Settings hiện "63 từ đã thuộc", xoá cache không đụng `user`, reset từng widget. |
| M4 | Dữ liệu `user` có backup cùng config, xuất/nhập được, sống qua đổi máy. | Gói `.glyx.json` mang config + `user`; khôi phục backup đem việc To-do về. |
| M5 | Id của bản widget là ổn định do host giữ; bỏ, chuyển trang, nhân bản không tráo dữ liệu. | Test V6 đỏ hôm nay, xanh sau đợt 1. |
| M6 | Không phá gì: thêm vào apiVersion 2, `host.supports()` để dò, API cũ chạy tiếp và được viết lại trên lớp mới. | 17 plugin dựng sẵn chạy không sửa sau đợt 1–3. |
| M7 | Cache tách quota khỏi `user`/`state`; host tự cắt theo `maxAge`/`max`. | Cùng dashboard dev, `glyx.rss.json` dưới 150 KB. |

### 2.2 Không mục tiêu

- **Không DOM ảo, không JSX, không framework.** `render` là hàm thường sửa DOM thật. Plugin nào thích tự vẽ theo sự kiện (`onRefresh`, `onSize`) vẫn được.
- **Không đồng bộ qua mạng.** Không có máy chủ Glyx. Đổi máy là xuất/nhập gói, hoặc thư mục config đồng bộ (OneDrive) mang theo backup.
- **Không cơ sở dữ liệu.** Vẫn là JSON KV mỗi plugin; chỉ thêm phép ghi nguyên tử và tách file theo loại.
- **Không chạy `load` của plugin trong Rust.** "Host sở hữu nguồn" nghĩa là host giữ lịch, đệm, trạng thái và gộp yêu cầu; `load` vẫn chạy trong trang plugin (RSS cần `DOMParser` và `catalog.js`, `plugins/glyx.rss/main.js:125-168`). Ngoại lệ là nguồn do host cung cấp sẵn (`system`, `keys`, `aiUsage`, mục 4.3.4).
- **Không mã hoá dữ liệu plugin.** Secret vẫn ở Credential Manager (settings.md §2).
- **Không bắt plugin bên thứ ba chuyển.** Plugin chỉ dùng `storage`/`cache` vẫn chạy, Settings xếp khoá của nó vào "Dữ liệu khác".

---

## 3. Mô hình

### 3.1 Bốn thứ

| Thứ | Là gì | Ai sở hữu | Sống ở | Ví dụ |
|---|---|---|---|---|
| **props.config** | Cấu hình của bản widget | người dùng (qua Settings / `glyx.yml`) | `glyx.yml` | feed, mã chứng khoán, `limit`, `list` |
| **props.data** | Dữ liệu lấy từ một nguồn theo config | **host** giữ lịch, đệm, trạng thái; plugin cung cấp `load` | cache của host (file `cache/<plugin>.json`) | tin RSS, dự báo, giá, snapshot CPU |
| **state** | Dữ liệu widget tự sinh ra | **plugin** đổi; host lưu, gộp, phát, cắt | file data của plugin (hoặc cache, nếu `kind: "cache"`) | từ đã thuộc, việc To-do, tin đã ẩn, trang đang xem |
| **view** | Trạng thái phiên, chỉ trong bộ nhớ | plugin | biến JS | slide đang chiếu, ô đang sửa, stack Undo |

`render(props, state, view)` vẽ. Từ `render` không gọi mạng, không ghi state, không thông báo. Việc phụ (ghi state theo dữ liệu mới, notify) đi qua **effect** (`onData`, mục 4.5).

### 3.2 Luồng một chiều

```
                 ┌──────────────── glyx.yml ─────────────────┐
                 │ config (props)    id ổn định của bản      │
                 └───────┬───────────────────────────────────┘
                         │ config, configRev
                         ▼
 ┌─ HOST (Rust + shell) ───────────────────────────────────────────────────────┐
 │                                                                             │
 │  Lịch nguồn ──► "đến lượt (key, lý do)" ──► khung chạy load ───────────┐    │
 │   every, keep, backoff, resume/online,     (một khung cho mỗi key)     │    │
 │   gộp theo (plugin, nguồn, hash(key))                                  │    │
 │                                                                        ▼    │
 │  Cache nguồn  cache/<plugin>.json  {key, at, data, error, errAt} ◄── source.put
 │        │                                                                    │
 │        │ phát "source" tới mọi khung có cùng key                            │
 │        ▼                                                                    │
 │  Kho state   data/<plugin>.json    @meta, khoá khai báo, @at/…              │
 │        ▲   state.patch / ops / cas (nguyên tử, dưới khoá Mutex)             │
 │        │   phát "state" {name, key, value, rev} tới MỌI khung của plugin    │
 └────────┼───────────────────────────────────┬────────────────────────────────┘
          │                                   │ data, status, state, changed
          │                                   ▼
 ┌─ PLUGIN (iframe, SDK host.widget) ──────────────────────────────────────────┐
 │  sự kiện người dùng ──► state.X.patch(...) ─┘                               │
 │                                                                             │
 │  render({ data, status, config, state, view, size, now, changed })          │
 │     └► sửa DOM thật, đo, glance                                             │
 │  onData({ data, prev, state }) ──► state.X.patch(...)   (effect, không vẽ)  │
 └─────────────────────────────────────────────────────────────────────────────┘
```

Ba quy tắc:

1. **Dữ liệu đi xuống, ý định đi lên.** Plugin không tự sửa bản sao của `data` hay `state` rồi vẽ; nó gửi `patch`, SDK áp ngay vào bản sao cục bộ (lạc quan), host áp vào bản lưu rồi phát giá trị đã gộp cho mọi khung, kể cả khung gửi.
2. **Một nguồn sự thật cho mỗi thứ.** Config: `glyx.yml`. Data: cache của host. State: kho state của host. View: trang plugin.
3. **Render chạy lại được bất cứ lúc nào.** Cùng input thì cùng DOM. SDK có thể gọi lại khi đổi cỡ, theme, `now`, mà không gọi mạng (widget-architecture.md §8).

### 3.3 Phạm vi × loại

`scope` nói **ai dùng chung**, `kind` nói **quý tới đâu**.

| | `kind: "user"` | `kind: "state"` | `kind: "cache"` |
|---|---|---|---|
| Nghĩa | Người dùng tạo ra, mất là tiếc | Vị trí UI, hạt giống, dấu đã xem; mất thì phiền nhẹ | Dựng lại được từ nguồn hay từ `user` |
| `scope: "plugin"` | từ đã thuộc (Vocab), việc (To-do), tin đã lưu (RSS) | tin đã ẩn/đã mở (RSS), bản đã xem (Releases), lịch sử Monitor, ngưỡng đã báo (AI), từ của ngày (Vocab: có `past` 7 ngày và chuỗi chọn theo hôm qua, không dựng lại được) | (hiếm) bản tính sẵn từ `user`, dựng lại được |
| `scope: "widget"` | (hiếm) danh sách riêng của một bản | trang đang xem, vị trí thẻ (Vocab `at:`), hạt giống xáo, đồng hồ đang chạy (Timer) | lịch sử 5 phút của System |
| Lưu ở | `data/<plugin>.json` | `data/<plugin>.json` | `cache/<plugin>.json` |
| Quota | chung 16 MB với `state`, **không bao giờ bị host tự xoá** | chung 16 MB với `user`; host cắt theo `maxAge`/`max` | 4 MB riêng, host được xoá cũ nhất khi đầy |
| Backup cùng config | **có** | không | không |
| Xuất/nhập (`.glyx.json`) | **có**, có luật gộp | tuỳ chọn ("kèm vị trí và dấu đã xem") | không |
| *Clear cache* | giữ | giữ | xoá |
| *Reset widget* | giữ (trừ khi `scope: "widget"` và người dùng chọn) | xoá phần `scope: "widget"` | xoá phần của widget |
| Khi bỏ widget | `scope: "widget"`: vào thùng rác 7 ngày | `scope: "widget"`: vào thùng rác 7 ngày (Undo trả lại `seen`, `page` của RSS) | `scope: "widget"`: xoá |

Dữ liệu nguồn (props.data) luôn là `cache`, theo `(plugin, nguồn, hash(key))`, không theo bản.

### 3.4 Phân loại một khoá mới

Giống quy tắc ở settings.md §2, hỏi theo thứ tự:

1. Lấy lại được từ mạng hay tính lại được từ dữ liệu khác? Có → **nguồn** (nếu theo config) hoặc `kind: "cache"`.
2. Người dùng bỏ công tạo ra (gõ, đánh dấu, lưu) và mất thì tiếc? Có → `kind: "user"`.
3. Còn lại → `kind: "state"`. Nếu nó lớn dần theo thời gian thì phải có `maxAge` hoặc `max`.
4. Mọi bản của plugin cần thấy cùng giá trị? Có → `scope: "plugin"`. Không → `scope: "widget"`.
5. Chỉ cần trong phiên (Undo, slide đang chiếu, ô đang sửa)? → biến JS, không khai báo.

Ví dụ: dấu "đã đọc" của RSS là `state` (tiếc một chút, tự hết hạn sau 30 ngày); "đọc sau" là `user` (người dùng chủ động lưu). Lịch sử Monitor là `state` có `max: 30`. Đồng hồ Timer đang chạy là `state` theo widget **không có** `maxAge`.

### 3.5 Config nào vào khoá nguồn

`key(config)` chỉ trả các trường **làm đổi yêu cầu mạng**. Trường chỉ đổi cách vẽ thì không vào khoá, để đổi chúng chỉ vẽ lại.

| Plugin | Vào `key` | Không vào `key` (chỉ `render`) |
|---|---|---|
| RSS | mỗi URL đã giải (`resolveFeeds`) là một phần (`each`); `key` để mặc định (rỗng, 4.3.2) | `mute`, `limit`, `pages`, `showImages`, variant |
| Hacker News | `feed` | `limit` (lấy 30, cắt khi vẽ), `hotScore`, `showTabs` |
| Markets | `range`, mỗi mã là một phần (`each`) | `name` của mã, thứ tự |
| Weather | toạ độ hoặc tên nơi, `units` | variant, số ngày hiện |
| Releases | `prereleases`, mỗi repo là một phần | `limit` |
| Rates (data widget) | URL đã điền option, header | locale, `decimals` |

Hệ quả: đổi `mute` của RSS không tải lại feed; đổi tab HN qua lại vẽ ngay từ cache vì host giữ vài khoá cho mỗi bản (mục 5.2.6).

---

## 4. API

Mọi thứ dưới đây **[có]** (đợt 1–8) trong `sdk/glyx-sdk.d.ts` và `sdk/glyx-sdk.js` (có từ apiVersion 2; host hiện nói 3, `API_VERSION` ở `plugins.rs`); chỗ code khác phác thảo ở đây ghi ở 12.x. Plugin dò bằng `host.supports("widget")`. Các khối `ts` dưới đây theo `sdk/glyx-sdk.d.ts`, chú thích dịch và viết gọn; d.ts là hợp đồng, khi lệch thì d.ts đúng.

Chữ `key` có bốn nghĩa trong tài liệu này, phân biệt theo chỗ đứng: (1) `SourceDef.key(config)` trả giá trị bất kỳ, host **băm** thành khoá cache nguồn; (2) `StateDef.key(config)` trả **chuỗi** là khoá lưu của state; (3) `"key": "known:*"` trong `manifest.state` là **mẫu** khớp các khoá lưu đó; (4) `key` của một phần trong `each` (khoá phần, `partKey`). Tương tự, `kind` của manifest plugin (`"kind": "data"`) khác `kind` của một state (`user` / `state` / `cache`); "state loại `state`" là dấu và vị trí UI (3.3).

### 4.1 `host.widget(def)`

```ts
/** Khai báo widget theo mô hình props/state/render (docs/widget-data.md). Gọi một lần, ở đầu trang. */
widget<C = WidgetConfig, D = unknown, S extends StateShape = {}>(def: WidgetDef<C, D, S>): WidgetHandle<C, D, S>;

export type WidgetSize = GlyxHost["size"];
export type WidgetConfig = Record<string, unknown>;
export type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> | null } : T;

export interface WidgetDef<C, D, S extends StateShape> {
  /** Một nguồn (thường gặp). Không có thì widget không có props.data. Với `each`, D = Record<partKey, P> (4.3). */
  source?: SourceDef<C, D, any>;
  /** [đợt 5] Nhiều nguồn có tên; render nhận `sources[name]`. Không dùng cùng `source`. */
  sources?: SourceDefs<C>;   // Record<string, SourceDef<C, any, any>>
  /** State có tên. Tên phải có trong manifest.state: code chỉ thêm hàm và default (4.4). */
  state?: { [K in keyof S]: StateDef<C, S[K]> };
  /** Nhịp vẽ lại theo đồng hồ, không gọi mạng. Hàm thì được tính lại khi config, variant hay một state đổi (Timer tick theo giây khi đang chạy). */
  tick?: TickUnit | null | ((ctx: { config: C; variant: string | null; state: StateHandles<S> }) => TickUnit | null);
  /** View (biến JS của plugin) mà `SourceDef.key` cần, ví dụ cấp đang chọn trong panel. SDK đọc lại khi `invalidate("view")`. */
  view?(): unknown;
  /** Vẽ. Sửa DOM thật. Không ghi state, không gọi mạng, không thông báo. */
  render(args: RenderArgs<C, D, S>): void;
  /** Tóm tắt cho tray/pill/mini, tách khỏi render để chạy cả khi khung ẩn (mục 5.1.4). Đồng bộ, thuần. */
  glance?(args: GlanceArgs<C, D, S>): Glance | Glance[] | null;
  /** SVG cho glance: SDK gọi `host.label.svg` cho từng mục một lần trước glance đầu, rồi đưa vào `GlanceArgs.icons`. */
  icons?: Record<string, string>;
  /** Việc phụ sau một lần load thành công, và sau mỗi lần host đẩy nguồn host (4.3.4): ghi state theo dữ liệu, notify. */
  onData?(args: DataEffectArgs<C, D, S>): void | Promise<void>;
  /** Việc phụ khi một state đổi (từ bất kỳ khung nào). */
  onState?(args: StateEffectArgs<C, D, S>): void | Promise<void>;
  /** Việc phụ theo đồng hồ (mỗi `tick`, kể cả khi khung ẩn hay headless): qua ngày, tự xoay thẻ. */
  onTick?(args: TickEffectArgs<C, D, S>): void | Promise<void>;
  /** Một alarm của widget này tới giờ (`host.alarm.set`, 6.2), đúng giờ, kể cả khi cửa sổ ẩn: chuông hết giờ. */
  onAlarm?(args: AlarmEffectArgs<C, D, S>): void | Promise<void>;
  /** true thì SDK hoãn render (ví dụ đang sửa một dòng). SDK gọi lại sau focusout/pointerup, chậm nhất sau 30 s. */
  hold?(): boolean;
}

export type TickUnit = "second" | "minute" | "hour" | "day";

export interface WidgetHandle<C, D, S extends StateShape> {
  /** Các state, giống args.state trong render. */
  readonly state: StateHandles<S>;
  /** Config hiện tại (đã qua cổng khởi động), cho handler ngoài render. */
  readonly config: C;
  /** Dữ liệu nguồn đang vẽ (cho handler ngoài render: item action, nút). */
  readonly data: D | null;
  readonly status: SourceStatus;
  /** Yêu cầu làm mới nguồn (như nút ↻). fresh mặc định true. */
  refresh(opts?: { fresh?: boolean; source?: string }): Promise<void>;
  /** Vẽ lại ngay với input hiện tại (sau khi view đổi). "view" còn tính lại khoá nguồn có dùng `view`. */
  invalidate(reason?: string): void;
}
```

Thêm một tiện ích nhỏ, `host.hash(text: string, bytes = 8): string`: SHA-256 cắt `bytes` byte, mã base64url không padding (8 byte → 11 ký tự). Nó đồng bộ, nên SDK tự cài SHA-256 bằng JS thuần (`crypto.subtle` chỉ có bản bất đồng bộ) và nhớ khoảng 1000 kết quả gần nhất, vì RSS băm mỗi tin mỗi lần vẽ. Plugin dùng nó để rút khoá dài (URL tin, danh sách feed) thành khoá ngắn ổn định.

`host.widget` thay cho `onRefresh` + `onSize` + `onTheme` + `storage.onChange` + `cache` + `onTick`. Việc theo đồng hồ đi vào `def.onTick`, không vào `render`. Plugin vẫn được gọi thêm các API cũ (`actions.on`, `items.on`, `onDrop`, `openPanel`); handler của chúng chỉ đổi `state` hoặc view rồi `invalidate()`. Handler của chúng không bao giờ chạy trước khi cổng khởi động mở (4.6).

### 4.2 Đối số của render

```ts
export interface RenderArgs<C, D, S extends StateShape> {
  /** Dữ liệu của `source`, hoặc null khi chưa có gì (lần đầu, không có cache). Với `each`: `{ [partKey]: P }`, chỉ có các phần đã có dữ liệu. */
  data: D | null;
  /** Trạng thái của `source`. */
  status: SourceStatus;
  /** Khi khai báo `sources`: dữ liệu và trạng thái từng nguồn. */
  sources: Record<string, { data: unknown | null; status: SourceStatus }>;
  config: C;
  variant: string | null;
  /** "card" trên dashboard, "panel" trong panel. Render không bao giờ chạy ở khung headless (4.6). */
  mode: "card" | "panel";
  route: { name: string; params: unknown } | null;
  size: WidgetSize;            // như host.size hôm nay
  state: StateHandles<S>;      // .value đọc đồng bộ, đã tải xong
  now: Date;                   // thời điểm của lần vẽ này, theo tick
  locale: string;
  timeZone: string;
  /** Lần vẽ đầu tiên của trang này. */
  first: boolean;
  /** Vì sao vẽ lại, gộp từ mọi thay đổi kể từ lần vẽ trước. */
  changed: Changed[];
}

export type Changed =
  | "init" | "data" | "status" | "config" | "variant" | "size" | "theme"
  | "now" | "mode" | "route" | "view"
  | `state.${string}` | `data.${string}`   // data.<tên nguồn> khi dùng `sources`; data.<part> khi dùng `each`
  | (string & {});

export interface SourceStatus {
  /** Đang chạy load (lần đầu hoặc làm mới). Dữ liệu cũ vẫn ở `data`. */
  loading: boolean;
  /** Dữ liệu đang hiện không còn mới: từ cache chưa được xác nhận trong phiên này và cũ hơn `every`, hoặc lần load cuối lỗi. */
  stale: boolean;
  /** Lỗi của lần load cuối, null nếu nó thành công. Dữ liệu cũ (nếu còn trong `keep`) vẫn ở `data`. */
  error: { code: string; message: string; at: number } | null;
  /** Thời điểm của dữ liệu đang hiện (epoch ms), null khi không có. */
  at: number | null;
  /** Dữ liệu tới từ đâu. */
  from: "none" | "cache" | "load";
  /** Lý do của lần load đang/vừa chạy. */
  reason: RefreshReason | null;
  /** Lần làm mới tiếp theo theo lịch (epoch ms), null khi không có lịch. */
  next: number | null;
  /** Với `each`: trạng thái từng phần, theo khoá phần. */
  parts?: Record<string, Omit<SourceStatus, "parts">>;
}
```

Với `each`, trạng thái chung được gộp từ `parts`:

| Trường | Gộp |
|---|---|
| `loading` | có phần đang chạy |
| `error` | không phần nào có dữ liệu mà có phần lỗi: lỗi của phần lỗi gần nhất. Có phần lỗi mà vẫn còn dữ liệu: `{code: "PARTIAL", message: "k/n phần lỗi", at}`. Không phần nào lỗi: null |
| `stale` | có phần đang hiện mà `stale` |
| `at` | `at` **cũ nhất** trong các phần đang hiện |
| `from` | `"load"` nếu mọi phần đang hiện đã được xác nhận trong phiên, còn lại `"cache"`; không phần nào có dữ liệu: `"none"` |
| `next` | `next` sớm nhất |

`PARTIAL` cho chấm xanh (dữ liệu vẫn dùng được) và không có dải lỗi; plugin muốn nói "2 feed lỗi" thì đọc `Object.values(status.parts).filter((p) => p.error)`.

Bảng ánh xạ sang chấm và dải lỗi của host (widget-architecture.md §9), SDK tự gửi `setStatus` theo bảng này, plugin không gọi:

| `data` | `loading` | `error` | `stale` | Chấm | Dải lỗi | Gợi ý cho render |
|---|---|---|---|---|---|---|
| null | true | null | – | vàng | không | khung xương |
| null | false | có | – | đỏ | lỗi + Retry | thông báo, nguyên nhân |
| có | true | – | – | vàng | không | vẽ bình thường |
| có | false | null | false | xanh | không | vẽ bình thường |
| có | false | null | true | xanh nhạt | không | "as of HH:MM" ở footer |
| có | false | có | true | đỏ | "Lỗi. Đang hiện dữ liệu lúc HH:MM" (host viết) | vẽ bình thường |

Câu "Showing the data of …" mà Weather (`main.js:369-373`) và data widget (`data-widget.js:319-325`) tự ghép do host viết từ `status.error` và `status.at`.

### 4.3 Nguồn

```ts
/**
 * D: dữ liệu mà render, onData, glance nhận. P: dữ liệu của một lần `load`.
 * Không có `each`: P = D. Có `each`: D = Record<partKey, P>, và `load`, `trim`, `valid`, `revive`, `prev` làm trên một phần P.
 */
export interface SourceDef<C, D, P = D> {
  /**
   * Lấy dữ liệu. Chạy trong trang plugin. Trả dữ liệu JSON thuần (không Date, không Map): `P` là "full".
   * Lấy được một phần: trả `host.partial(data, message)`. Có dữ liệu mà không tốt bằng cái cũ: `host.reject(message)`.
   * Ném lỗi thì host giữ dữ liệu cũ.
   */
  load?(ctx: LoadCtx<C, P>): Promise<P | LoadResult<P>>;
  /** Nguồn do host cung cấp, không cần `load` (mục 4.3.4). */
  from?: HostSource;
  /** Tham số cho nguồn host: một giá trị, hoặc hàm của config và now, tính lại mỗi tick và mỗi lần host đẩy (đổi thì khoá nguồn đổi, ví dụ qua ngày). */
  args?: unknown | ((ctx: { config: C; now: Date }) => unknown);
  /**
   * Các trường làm đổi yêu cầu. Mặc định: cả config; với `each`: rỗng (khoá phần đủ). Host băm (SHA-256, 16 hex)
   * nên dài bao nhiêu cũng được. Trả `null` thì nguồn không chạy (panel chưa mở). `view` là `def.view()`.
   */
  key?: (config: C, ctx: { route: WidgetRoute; variant: string | null; view: unknown }) => unknown;
  /** Chia nguồn thành phần (repo, feed, mã). Mỗi phần có cache, lỗi, keep riêng. */
  each?: (config: C) => Array<{ key: string; [k: string]: unknown }>;
  /**
   * Chu kỳ mặc định. Thứ tự thắng: `refresh:` của bản trong glyx.yml > `every` > `manifest.refresh.default`.
   * Chỉ đặt `every` khi nguồn không theo `refresh` của manifest. "0" = chỉ khi init/manual/config/route.
   */
  every?: Duration;
  /** Giữ dữ liệu cũ dùng được bao lâu khi lỗi hoặc offline. Mặc định "1d". "forever" cho dữ liệu tĩnh. */
  keep?: Duration | "forever";
  /** Sau bao lâu thì `status.stale` (khi không lỗi). Mặc định = chu kỳ thật (sau luật thắng ở trên); chu kỳ "0" thì không bao giờ. */
  staleAfter?: Duration;
  /** Cắt dữ liệu trước khi lưu cache (RSS giữ 60 tin). Dữ liệu trong bộ nhớ vẫn đủ. */
  trim?(data: P): P;
  /** Dữ liệu cache vẫn còn dùng được lúc `now`? (Weather: dự báo đã hết giờ cuối thì không.) */
  valid?(data: P, ctx: { at: number; now: Date; config: C }): boolean;
  /** [đợt 6] Sửa dữ liệu cache theo `now` trước khi vẽ (AI usage: cửa sổ đã qua resetsAt về 0). Tính lại mỗi phút. */
  revive?(data: P, ctx: { at: number | null; now: Date; config: C }): P;
  /**
   * Cái mà chính dữ liệu nói là lỗi ở nguồn của nó (AI usage: API quota lỗi): hiện ở dòng lỗi của thẻ,
   * dữ liệu vẫn vẽ, `status.error.code` là `FAULT`. null khi không có gì lỗi.
   */
  fault?(data: P, ctx: { config: C }): string | null;
  /**
   * Dùng chung giữa các bản cùng plugin có cùng key. Mặc định true; luôn false khi plugin không có `storage`.
   * Hàm thì quyết theo config: false cho request mang secret, vì stand-in của secret giống nhau cho mọi token.
   */
  shared?: boolean | ((config: C) => boolean);
}

export interface LoadCtx<C, P> {
  config: C;
  /** host.fetch mang `fresh` và `signal` của lần chạy này. Hàm phụ phải nhận nó qua tham số. */
  fetch: GlyxHost["fetch"];
  fetchJson: GlyxHost["fetchJson"];
  /** Dữ liệu trước đó của key này (với `each`: của phần này), để lấy phần thiếu. */
  prev: P | null;
  /** Với `each`: phần đang lấy. */
  part?: { key: string; [k: string]: unknown };
  /** `def.view()` lúc tính khoá của lần chạy này. */
  view: unknown;
  reason: RefreshReason;
  fresh: boolean;
  /**
   * Bị huỷ khi khoá đổi, khi lease hết (5.2.5) hoặc quá 90 s. `ctx.fetch` gọi sau khi huỷ ném `ABORTED`;
   * request đang bay không dừng được (host.fetch không có đường huỷ), nhưng SDK bỏ kết quả của load bị huỷ.
   */
  signal: AbortSignal;
}

declare const LOAD_RESULT: unique symbol;
/** Do `host.partial(data, message)` và `host.reject(message)` tạo; plugin không tự dựng. */
export interface LoadResult<P> {
  readonly [LOAD_RESULT]: true;
  data?: P;
  /** "partial": được dùng nhưng status.error ghi lỗi phụ. "reject": không tốt bằng cái cũ, giữ cũ, coi như lỗi. */
  quality: "partial" | "reject";
  error: string;
}

export type Duration = string;   // "30s", "10m", "1h", "1d", "30d"
export type HostSource = "system" | "keys" | "aiUsage" | "clock";
export type SourceDefs<C> = Record<string, SourceDef<C, any, any>>;
export type WidgetRoute = { name: string; params: unknown } | null;
```

Không có `remember` (số khoá cũ giữ cho mỗi bản, thiết kế ở bản nháp): host đã giữ mục của khoá cũ trong file cache tới khi không khung nào dùng **và** quá `keep`, nên quay lại một khoá vừa dùng vẽ ngay từ `peek` (12.5).

#### 4.3.1 Ngữ nghĩa

- `load` trả `P` nghĩa là "full". Ném lỗi nghĩa là thất bại; host giữ dữ liệu cũ nếu còn trong `keep`.
- `host.partial(data, message)` cho một nguồn **không** chia phần mà lấy được một phần: dữ liệu mới thay cũ, `status.error` ghi `message`, chấm xanh. Với `each`, mỗi phần tự thành hay lỗi; "3/5 feed được" là trạng thái gộp `PARTIAL` (4.2), thay cho `notice` tự viết của RSS (`plugins/glyx.rss/main.js:1008-1011`).
- `host.reject(message)` cho "id list được nhưng mọi item lỗi" (HN, `plugins/glyx.hackernews/main.js:182`): host giữ dữ liệu cũ và coi như lỗi.
- Với `each`, host gọi `load` mỗi phần (tối đa 6 song song), lưu từng phần. Một phần lỗi giữ dữ liệu cũ của **phần đó**. `data` là `{ [partKey]: P }`. Thêm một mã Markets chỉ lấy một mã (đúng widget-architecture.md §8 dòng 278).
- Dữ liệu phải là JSON. Ngày lưu bằng số ms hoặc chuỗi ISO. `trim` chạy trước khi lưu. Một mục cache quá 512 KB sau `trim` bị từ chối với `TOO_LARGE`, ghi vào log, dữ liệu vẫn dùng trong phiên.

#### 4.3.2 Khoá và cache

- Khoá cache: `(plugin, tên nguồn, sha256(JSON chuẩn hoá của key(config, ctx)))[:16]`, cộng `partKey` với `each`. Không còn giới hạn 128 byte (V7).
- Với `each`, `key` mặc định là rỗng: khoá cache của một phần là `(plugin, nguồn, hash(""), partKey)`, nên đổi một option chỉ dùng khi vẽ (`mute`, `limit` của RSS) không đổi khoá. Plugin đặt `key` khi config đổi **nội dung** của mọi phần (Markets: `key: (c) => c.range`).
- `shared: true` (mặc định): hai bản cùng plugin cùng khoá dùng một mục cache và một lần `load`. Bản nhân đôi vẽ ngay.
- Khoá cũ vẫn trong cache (tới khi không bản nào dùng và quá `keep`): đổi tab HN `top → new → top` vẽ `top` ngay từ cache (không có `remember`, 4.3).
- Cache được dọn khi không bản nào dùng khoá đó **và** quá `keep`, hoặc khi `data\cache\<plugin>.json` vượt 4 MB (cũ nhất trước).

#### 4.3.3 Nhiều nguồn

**[đợt 5]** `sources: { list: {...}, detail: {...} }`. `render` nhận `sources.list.data`. Mỗi nguồn có lịch riêng trong `svc/source.rs` (5.2.2); `refresh:` của bản widget chỉ áp cho nguồn đầu tiên, nguồn khác theo `every` của nó. Nguồn của panel có thể khoá theo `route.params`: `key: (config, { route }) => route?.params?.symbol`; đổi route chỉ tính lại khoá (lý do `route`, 5.2.2), không tải lại nguồn có khoá không đổi. Nguồn khoá theo view thì đọc `ctx.view` (Vocab: cấp đang chọn trong panel, 7.2) và plugin gọi `invalidate("view")` khi view đó đổi. Nguồn có `key` trả `null` thì không chạy (panel chưa mở).

#### 4.3.4 Nguồn do host cung cấp

| `from` | Host làm | `args` | `data` | Thay cho |
|---|---|---|---|---|
| `"system"` | Một bộ lấy mẫu chung, đều nhịp theo chu kỳ (4.3; manifest System: 5 s, tối thiểu 2 s), giữ vòng đệm `history` trong cache của host | `{ history: { window: "5m", max: 60 } }` | `{ now: SystemSnapshot, history: [{t, cpu, ram, rx, tx, bat}] }` (`now.net`, `now.battery`: Network, Battery) | `host.system()` + lịch sử tự ghi của System (`plugins/glyx.system/main.js:122-142`); hết lệch CPU% do nhiều bản cùng hỏi (`src-tauri/src/svc/system.rs:27-30`) |
| `"keys"` | Đẩy khi đang gõ (mỗi giây) và khi qua nửa đêm; số đếm đi theo bước 15 s: bước đang chạy chưa tính, mỗi plugin một lần đọc mỗi bước (`svc/keys.rs` `STEP_SECS`), để trang không biết lúc nào một phím được nhấn | `({ now }) => ({ since: midnight(now) })` | `KeysSnapshot` | `host.keys()` mỗi refresh 1 s (`plugins/glyx.keys/main.js`) |
| `"aiUsage"` | Như `svc/ai_usage/` đang đệm (10 s / 5 phút / 15 s khi fresh, `src-tauri/src/svc/ai_usage/mod.rs:26-29`) | `(config) => ({ tzOffsetMinutes, budget5h, budget7d })` | `AiUsageSnapshot` | `host.aiUsage()` + cache `last` |
| `"clock"` | Không lấy gì, chỉ cấp `now` theo `tick` | – | null | – |

Nguồn host không cần `load`, chạy được cả khi khung không có (mục 5.1.4). Mỗi lần host đẩy, `onData` chạy ở mọi khung có khoá đó, `runner` true ở đúng một khung (khung đầu tiên host thấy của khoá, chuyển sang khung khác khi nó đóng). Chu kỳ của `system` theo luật thắng ở 4.3 (`refresh:` của bản, rồi `manifest.refresh`), nên plugin không đặt `every`. Quyền vẫn như cũ: `system`, `keys`, `ai.usage` trong manifest.

### 4.4 State

State dùng được cả ngoài `host.widget` (đợt 1–2, mục 12), để plugin chuyển dần mà không phải viết lại phần vẽ:

```ts
/**
 * Handle của một state khai báo trong manifest, đã load và migrate xong khi promise trả về.
 * `key`: khoá lưu đã tính (state có mẫu "todo:*"). Khoá đổi (To-do đổi `list`) thì gọi lại host.state với khoá mới;
 * handle cũ vẫn chạy cho khoá cũ, gọi `close()` để thôi nghe.
 */
state<T>(name: string, opts?: { key?: string; default?: T | (() => T); migrate?: StateDef<WidgetConfig, T>["migrate"]; legacy?: StateDef<WidgetConfig, T>["legacy"] }): Promise<StateHandle<T> & { close(): void }>;
```

Ví dụ dùng ở 7.4 (To-do đợt 2).

Một state khai báo `"shape": "table"` cùng `fields` là một **bảng**: map của các hàng có trường khai kiểu, host kiểm mọi lần ghi, có `db.*` (thêm, sửa, xoá, truy vấn) và `host.db(name)`, Settings mở ra xem, sửa, xuất nhập CSV. Xem [data-tables.md](data-tables.md).

```ts
export type StateShape = Record<string, unknown>;

/** Phần khai báo, chỉ trong manifest.state (JSON). Không có khai báo trong code (4.8). */
export interface StateDecl {
  scope: "widget" | "plugin";
  kind: "user" | "state" | "cache";
  /**
   * Hình của giá trị, quyết định phép gộp:
   *  "value": thay cả giá trị (mặc định);
   *  "map":   đối tượng khoá → giá trị, gộp từng mục, null xoá mục; host ghi thời điểm từng mục;
   *  "set":   tập chuỗi/số, phép add/remove;
   *  "list":  mảng đối tượng có `id`, phép insert/update/remove/move theo id.
   */
  shape?: "value" | "map" | "set" | "list";
  // Manifest còn có "key": mẫu khoá ("todo:*"); trong code `key` là hàm (StateDef.key), nên không nằm ở đây.
  /** Phiên bản dữ liệu. Tăng khi đổi hình (đổi hình thì đổi khoá, 5.3.3); migrate chạy trước lần vẽ đầu. */
  version?: number;
  /** "map"/"set"/"list": bỏ mục cũ hơn thế này (theo thời điểm host ghi). */
  maxAge?: Duration;
  /** "map"/"set"/"list": giữ nhiều nhất bấy nhiêu mục, mới nhất trước. */
  max?: number;
  /** "map": khi hai lần ghi cùng mục, giữ giá trị lớn hơn theo trường này (Releases). Áp cả khi nhập gói (9.4). */
  keepMax?: string;
  /** Tên hiện ở Settings. */
  label?: LocalText;
  /** Câu đếm hiện ở Settings, {n} là số mục: { en: "{n} words known", vi: "{n} từ đã thuộc" }. */
  count?: LocalText;
  /** Khi nhân đôi widget: chép state scope widget sang bản mới (mặc định false: bắt đầu từ default). Có từ đợt 8 (12.8). */
  copyOnDuplicate?: boolean;
}

/**
 * Phần của code, cho một tên có trong manifest.state: chỉ `default` và các hàm. Tên không có trong manifest
 * thì mọi lời gọi tới nó lỗi `UNDECLARED` (4.8, 4.9).
 */
export interface StateDef<C, T> {
  /** Giá trị khi chưa lưu gì. Hàm thì chạy một lần rồi lưu (hạt giống ngẫu nhiên). */
  default: T | (() => T);
  /**
   * Khoá lưu, theo config. Mặc định là tên state. Trả chuỗi, ví dụ `todo:${config.list}`; tính **đúng như code cũ
   * tính** khi khai báo trùng khoá cũ (cả `.trim()`). Manifest khai báo mẫu tương ứng ("todo:*") để Settings liệt kê.
   */
  key?: (config: C) => string;
  migrate?(old: unknown, from: number, ctx: { config: C; legacy(key: string): Promise<unknown> }): T | Promise<T>;
  /**
   * Khoá cũ để đọc một lần khi state chưa có gì (đổi từ storage cũ, mục 9.3). Chuỗi có thể chứa `{id}` (id của bản).
   * Đọc qua `state.legacy`, cho phép khoá tới 4096 byte, không ghi, không xoá. Mảng ở ngoài: thử lần lượt, lấy khoá
   * đầu tiên có giá trị, `migrate(value, 0, ctx)`. Hàm trả `string[]`: đọc mọi khoá cùng lúc, `migrate` nhận
   * `{ [khoá]: value }` của các khoá có giá trị (Monitor: `(c) => c.targets.map((t) => `history:${t.url}`)`).
   */
  legacy?: string | ((config: C) => string | string[]) | Array<string | ((config: C) => string)>;
  /** "map"/"set"/"list": thời điểm (ms) của một mục chưa có `@at` (dữ liệu cũ), để cắt theo `maxAge`/`max` (5.3.6). */
  atOf?(item: unknown, id: string): number | null;
}

export type LocalText = string | { en: string; vi?: string; [lang: string]: string | undefined };

export interface StateHandle<T> {
  /** Giá trị hiện tại, đồng bộ: `base` của host với các phép đang chờ áp lên (4.4.1). Đã tải trước lần vẽ đầu. */
  readonly value: T;
  /** Số phiên bản ghi của khoá (của `base`), tăng mỗi lần ghi trên host, không bao giờ giảm. */
  readonly rev: number;
  /** Khoá lưu thật (sau `key(config)`), cho debug. */
  readonly storageKey: string;
  get(): Promise<T>;
  /** Thay cả giá trị. */
  set(value: T): Promise<void>;
  /**
   * Gộp trên host (JSON Merge Patch, RFC 7386): đối tượng gộp đệ quy, null xoá trường, mảng thay hẳn.
   * Với shape "map": { k: v } đặt mục, { k: null } xoá mục.
   */
  patch(p: Partial<T> | Record<string, unknown>): Promise<void>;
  /** "set": thêm/bớt phần tử. "list": các phép theo id. Nguyên tử, áp lên giá trị đang lưu. */
  ops(ops: StateOp[]): Promise<void>;
  /** Đọc–sửa–ghi có so phiên bản: fn chạy trên giá trị mới nhất, thử lại tối đa 5 lần khi CONFLICT. */
  update(fn: (current: T) => T): Promise<void>;
  delete(): Promise<void>;          // về default; rev vẫn tăng
  /**
   * Nghe thay đổi (mọi khung). Trong host.widget thì không cần: render tự chạy với changed "state.<tên>".
   * `by` do SDK tính từ `{instance, frame}` của sự kiện (5.3.5); `"sync"` khi thay đổi tới từ một máy
   * khác của người dùng, và `device` là máy đó (sync.md §11.3).
   */
  onChange(cb: (value: T, info: { rev: number; by: StateChangeBy; device?: { id: string; name: string } | null }) => void): () => void;
  /**
   * State khai `"sync": "device"` (mỗi máy giữ bản của nó, sync.md §6.1, §11.2): bản của mọi máy, máy này
   * đứng đầu (`me`, giá trị là `value`). Chỉ đọc; [] với mọi state khác; một phần tử khi chưa bật đồng bộ.
   */
  readonly devices: { id: string; name: string; me: boolean; value: T | null; at: number | null }[];
  /** Thôi nghe (handle của một khoá trang không còn hiện). */
  close(): void;
}

export type StateChangeBy = "self" | "widget" | "panel" | "other" | "host" | "sync";

export type StateOp =
  | { op: "add"; values: Array<string | number> }                 // set
  | { op: "remove"; values: Array<string | number> }              // set
  | { op: "insert"; item: { id: string; [field: string]: unknown }; at?: number | "start" | "end" | { after: string } }  // list; id đã có: không làm gì
  | { op: "update"; id: string; patch: Record<string, unknown> }  // list; Merge Patch nông: null xoá trường
  | { op: "remove"; ids: string[] }                               // list
  | { op: "move"; id: string; to: number | "start" | "end" | { after: string } };   // list

export type StateHandles<S extends StateShape> = { readonly [K in keyof S]: StateHandle<S[K]> };
```

`insert` với `id` đã có trong danh sách không làm gì (mục cũ giữ chỗ và nội dung), nên bấm "Đọc sau" hai lần không nhân đôi mục và bất biến "một id một mục" mà `update`, `remove`, `move` dựa vào luôn đúng. Muốn thay nội dung thì `update`. `at` mặc định `"end"`.

#### 4.4.1 Ngữ nghĩa ghi

| Phép | Host làm dưới khoá của plugin | Khi nào dùng |
|---|---|---|
| `set(v)` | thay giá trị, `rev += 1` | giá trị nhỏ, một người ghi (vị trí thẻ) |
| `patch(p)` | đọc bản lưu, Merge Patch, cắt theo `maxAge`/`max`, ghi | map dấu (RSS `hidden`), cài đặt lồng |
| `ops([...])` | áp từng phép lên bản lưu; phép không áp được (id không có) bỏ qua, không lỗi | tập (Vocab `known`), danh sách có id (To-do) |
| `update(fn)` | SDK: đọc `{value, rev}` → `fn` → `state.cas(rev, value)`; host từ chối `CONFLICT` nếu `rev` đã đổi; SDK thử lại tối đa 5 lần | luật gộp mà host không có sẵn (ví dụ gộp hai danh sách theo nội dung); Releases "chỉ tiến lên" dùng `keepMax` |
| `host.states.write([{ state, set / cas + rev / patch / ops / delete }, …])` | nhiều state của plugin trong một lần giữ khoá và một lần lưu, được cả hoặc không được gì (`state.write`, tối đa 32, mỗi khoá một lần, không cho `cache`); máy khác nhận chúng cùng nhau (sync.md §7.10) | thân một ghi chú và mục lục nhắc tới nó (Notes, mỗi lần lưu: thân bằng `cas` kèm `rev`, như `update`) |

Bảo đảm:

- Mọi phép ghi trên một plugin đi qua một `Mutex` (như `Storage::with` hôm nay, `storage.rs:76-88`), nên hai khung không bao giờ xen nhau giữa đọc và ghi.
- **`base` và `pending`.** SDK giữ cho mỗi state `base` (giá trị host đã xác nhận, kèm `(epoch, rev)` cao nhất đã thấy) và `pending`, danh sách các phép đã gửi mà chưa có reply. Giá trị hiển thị (`value`) = `pending` áp lần lượt lên `base`. Một phép mới được thêm vào `pending` và vẽ ngay (lạc quan, `changed: ["state.<tên>"]`). Mọi giá trị từ host, dù là reply hay sự kiện `glyx:state` của khung khác, chỉ thay `base` rồi áp lại `pending`; vì reply và app event đi hai kênh không có thứ tự với nhau (`plugin_call` là lệnh async, `bridge.rs:118`), sự kiện của op1 tới trước reply của op2 không làm op2 biến mất. Reply của một phép bỏ nó khỏi `pending`. Phép lỗi bị bỏ khỏi `pending`, SDK vẽ lại, reject về `catch` của plugin, và tự báo lên dòng lỗi của thẻ (`wrote` trong `sdk/glyx-sdk.js`; không nuốt lỗi như `glyx-sdk.js:581`), với **mọi** mã lỗi, vì đa số plugin nuốt lời reject: `READ_ONLY`, `QUOTA_EXCEEDED`, `TOO_LARGE`, `STALE_CODE` hiện nguyên câu của host; `INTERNAL` (lỗi đĩa) và mã SDK chưa biết hiện "Could not save (câu của host). Your last change was not kept." / "Không lưu được (…). Thay đổi vừa rồi chưa được giữ lại."; `TIMEOUT`, `CONFLICT`, `BAD_ARGS`, `UNDECLARED`, `PERMISSION_DENIED` hiện câu đó không kèm câu của host (câu ấy dành cho người viết plugin). `CONFLICT` được thử lại thì không báo gì (bốn lần đầu của `update`, giá trị đầu tiên mà trang khác lưu trước); chỉ lần `update` bỏ cuộc mới báo, và `update` không đọc được bản lưu cũng báo. Dòng báo giữ theo từng state (tên + khoá): nó mất khi một lời ghi sau của **chính state đó** thành công hoặc host thay giá trị của state đó (`by: "host"`), không mất vì lời ghi của state khác; thẻ hiện dòng mới nhất còn đứng. `host.storage.set`/`delete` (API cũ) bị từ chối cũng báo như vậy, theo từng khoá; `host.cache.set` thì không (dữ liệu dựng lại được, chỉ ghi log một lần).
- **Thứ tự.** Các phép của **một** khung tới host đúng thứ tự gửi. Hàng đợi nằm ở **shell** (`answer`, `src/main.js:1307`): SDK đánh `seq` cho mỗi lời ghi và gửi ngay, không chờ reply; shell chuyển tới Rust lần lượt theo `seq` của khung đó. Hàng đợi của shell sống qua việc gỡ iframe (chuyển trang `main.js:369`, đổi variant hay preview `main.js:1342-1348`, tải lại khi plugin đổi), nên lời ghi đã ra khỏi iframe không mất; chỉ lời ghi shell chưa nhận mới mất. Giữa các khung, thứ tự là thứ tự host nhận.
- **`rev` không bao giờ giảm.** `delete`, *Reset*, *Xoá hết*, nhập gói, khôi phục backup đều ghi `rev = rev cũ + 1`. Rev được giữ trong `@meta.rev` cả khi khoá đã bị xoá. Xoá cả file (*Xoá hết*, `Storage::clear`, `storage.rs:68-74`) giữ lại `@meta`, hoặc ghi `@meta.epoch` mới khi không giữ được. SDK so `(epoch, rev)`: khác `epoch` thì luôn thay `base`; cùng `epoch` thì chỉ nhận rev cao hơn. Sự kiện `by: "host"` luôn thay `base`.
- **`v` theo lời ghi.** Mọi lời ghi state (`set`, `patch`, `ops`, `cas`) mang `v` = `version` của khai báo bên gọi (mặc định 1). Host từ chối `STALE_CODE` khi `v < @meta.v[khoá]` và `v` nhỏ hơn `version` của plugin đang cài: khung đang chạy code cũ (cài đè, 5.4) không ghi được giá trị hình cũ lên khoá đã migrate; shell tải lại khung đó (một lần mỗi version của plugin, 12.8). `v` bằng bản đang cài mà vẫn nhỏ hơn `@meta.v` là plugin hạ cấp: `READ_ONLY` (9.5). Ghi qua `storage.*` cũ vào khoá đã khai báo mang `v = 1`.
- `keepMax: "date"` trên `shape: "map"`: khi patch một mục đã có, host giữ giá trị có `date` lớn hơn. Releases dùng `{ [repo]: { tag, date } }` và bỏ `inTurn`.

#### 4.4.2 Lưu trên đĩa

| State | Khoá trong file | File |
|---|---|---|
| `scope: "plugin"`, `key` mặc định | `<tên>` (ví dụ `hidden`) | `data/<plugin>.json` |
| `scope: "plugin"`, `key(config)` | giá trị của `key` (ví dụ `todo:Việc nhà`, `known:en`) | `data/<plugin>.json` |
| `scope: "widget"` | `@w/<id>/<tên hoặc key>` | `data/<plugin>.json` |
| `kind: "cache"` | như trên (`scope: "widget"` cũng là `@w/<id>/…`) | `cache/<plugin>.json` |
| thời điểm từng mục (`map`/`set`/`list`) | `@at/<khoá>` = `{ mục: ms }` (khoá widget: `@at/@w/<id>/<k>`) | cùng file với khoá |
| phiên bản, rev, khai báo | `@meta` = `{ format, epoch, v: {khoá: n}, rev: {khoá: n}, seen: {khoá: {instance, at}}, migrated: {khoá: [id…]}, decl: <manifest.state lúc ghi>, plugin: <version> }` | `data/<plugin>.json` |

Khoá state **trùng với khoá storage cũ** khi giá trị giữ nguyên hình (`hidden`, `opened`, `todo:<list>`, `known:<language>`). Đổi sang mô hình mới nhiều khi không phải chép dữ liệu: khai báo chỉ mô tả cái đang có. Khoá phải được tính **đúng như code cũ tính** (To-do: `(list || "default").trim()`, `plugins/glyx.todo/main.js:312`). State **đổi hình** thì lưu ở khoá mới, đọc khoá cũ một lần qua `legacy` và để khoá cũ yên (5.3.3, 9.5). `@meta.decl` giữ bản chụp khai báo để Settings đọc được kể cả khi plugin đã bị gỡ (mục 5.4).

### 4.5 Effect và glance

```ts
export interface DataEffectArgs<C, D, S extends StateShape> {
  data: D;                  // với `each`: mọi phần đang có, `{ [partKey]: P }`
  prev: D | null;           // dữ liệu trước đó của cùng key (cùng hình với data)
  config: C;
  state: StateHandles<S>;
  source: string;           // tên nguồn
  part?: string;            // với `each`: phần vừa `put` hoặc `fail`
  mode: "card" | "panel" | "headless";
  /** Với `each`: true khi mọi phần của lần claim này đã `put` hoặc `fail`. Không `each`: luôn true. */
  complete: boolean;
  /** true ở đúng một khung cho mỗi lần load (khung đã chạy load), hoặc mỗi lần host đẩy (4.3.4). Dùng cho notify. */
  runner: boolean;
}

export interface TickEffectArgs<C, D, S extends StateShape> {
  now: Date; unit: TickUnit; data: D | null; config: C; state: StateHandles<S>; variant: string | null;
  /** true ở đúng một khung của bản (thẻ, rồi headless, rồi panel): việc phải chạy một lần mỗi tick. */
  runner: boolean;
}

export interface AlarmEffectArgs<C, D, S extends StateShape> {
  /** Tên alarm (`host.alarm.set(name, at, …)`) và giờ hẹn `at` (epoch ms). */
  name: string; at: number;
  now: Date; data: D | null; config: C; state: StateHandles<S>; variant: string | null;
  runner: boolean;
}

export interface StateEffectArgs<C, D, S extends StateShape> {
  name: keyof S & string;
  value: unknown;
  prev: unknown;
  by: StateChangeBy;
  config: C;
  state: StateHandles<S>;
}

// Trong d.ts, tham số của onTick, onAlarm, onState và glance viết thẳng trong WidgetDef; tên ở đây chỉ để đọc.
export interface GlanceArgs<C, D, S extends StateShape> {
  data: D | null; status: SourceStatus; config: C; state: StateHandles<S>; now: Date; variant: string | null;
  /** Glance không chạy trong panel. */
  mode: "card" | "headless";
  /** `def.icons` đã qua host.label.svg (System: `icons.cpu`, `icons.ram`). */
  icons: Record<string, string>;
}
```

- `onData` chạy một lần mỗi khung cho mỗi lần load thành công (với `each`: mỗi phần), và cho mỗi lần host đẩy một nguồn host, **sau** khi state đã cập nhật và **trước** render của lần đó. Ghi state trong `onData` được gộp vào cùng một lần vẽ. Việc cần **mọi** phần (gieo `seen` của RSS) đặt sau `if (complete)`.
- Notify và mọi việc phải chạy đúng một lần mỗi lần kiểm tra (Monitor down/up, AI vượt ngưỡng, cảnh báo CPU của System) đặt trong `onData` sau `if (runner)`, không trong `render`: render bị bỏ khi khung ẩn hay headless.
- `onTick` chạy mỗi `tick` ở mọi khung, kể cả headless và khi cửa sổ ẩn (tick từ host, 5.1.4). Việc ghi state theo giờ (Vocab qua ngày, tự xoay thẻ; Timer hết giờ) đặt ở đây, sau `if (runner)`.
- `glance` thuần và đồng bộ: không DOM, không await. SVG cần cho glance khai ở `def.icons`. SDK so JSON với lần trước, chỉ gửi khi khác (thay cho phần so khoá tự viết của Clock, `plugins/glyx.clock/main.js:143-151`, và RSS, `plugins/glyx.rss/main.js:876-878`). SDK gọi `glance` sau mỗi lần dữ liệu, state hoặc `now` đổi, kể cả khi không vẽ. `Label.text` tối đa 4 ký tự (`sdk/glyx-sdk.d.ts:111`): số ngắn ở `text`, phần còn lại ở `sub`, `progress`, `tooltip`.

### 4.6 Bảo đảm về lần vẽ

1. **Cổng khởi động.** SDK có một cổng: `ready` → `config` (một vòng gọi, `bridge.rs:129`; `context` không mang config, `src/main.js:1085`) → tính khoá → `state.load` + `source.peek` song song → `migrate`/`legacy` → render đầu → cổng mở. Mọi `refresh` tới trước khi cổng mở, kể cả `init` mà shell gửi ngay trong handler `ready` (`src/main.js:1235`, `src/panel.js:51`, `src/lab.js:209`), được giữ lại, gộp theo `WEIGHT` (`glyx-sdk.js:53`), và chỉ chạy `claim` sau render đầu. `onData`, `onState`, `onTick` và handler của `items.on`/`actions.on` không bao giờ chạy trước khi cổng mở (handler tới sớm được giữ lại rồi chạy theo thứ tự), nên không gì thấy `state.X.value` là default khi giá trị thật chưa tải.
2. **Vẽ lần đầu ngay khi có thể.** Trong cổng không có gì chờ mạng: `config`, `state.load`, `source.peek` đều đọc của host.
3. **Gộp.** `schedule(c)` gom thay đổi bằng microtask: mọi thay đổi trong cùng một tác vụ gộp lại, `changed` là hợp. Sau khi gom, SDK **luôn** gọi `glance`, gửi `setStatus` và chạy effect; chỉ `render` chờ `requestAnimationFrame`, và chỉ khi `mode !== "headless"` và `document.visibilityState === "visible"` (rAF không chạy trong iframe `display:none` hay khi cửa sổ thu nhỏ). Render không bao giờ chạy lồng nhau. Render ném lỗi thì SDK log, `setStatus("error", "render: …")`, lần sau vẫn chạy.
4. **`hold()`** true thì SDK giữ lại thay đổi, vẽ khi `hold()` thành false (kiểm lại ở `focusout`, `pointerup`, `keyup`, tối đa 30 s). To-do không còn tự `if (!editing()) render()` (`plugins/glyx.todo/main.js:78, 84`).
5. **Ẩn thì không vẽ.** Khung headless, `document.visibilityState === "hidden"`, hay `context.visible === false` (thành viên ẩn của stack): SDK không gọi `render`, vẫn gọi `glance`, `onData`, `onTick`. Hiện lại thì vẽ một lần với `changed` tích luỹ.
6. **`now`** đổi theo `tick` (căn đầu đơn vị). `changed` chứa `"now"`; render nên chỉ sửa phần phụ thuộc thời gian (tuổi "35m"). SDK không vẽ vì `now` khi không có `tick`.

### 4.7 Khai báo trong manifest

Host và Settings cần biết state **mà không chạy plugin**: để hiện nhãn, đếm, backup đúng loại, dọn đúng chỗ. Nên state khai báo trong `manifest.json`; code chỉ thêm hàm (`default` dạng hàm, `key`, `migrate`).

```json
{
  "id": "glyx.rss",
  "apiVersion": 2,
  "permissions": { "net": ["*"], "storage": true },
  "state": {
    "saved":  { "scope": "plugin", "kind": "user",  "shape": "map", "label": { "en": "Saved stories", "vi": "Tin đã lưu" }, "count": { "en": "{n} saved", "vi": "{n} tin đã lưu" } },
    "later":  { "scope": "plugin", "kind": "user",  "shape": "list", "label": { "en": "Read later", "vi": "Đọc sau" }, "count": { "en": "{n} to read", "vi": "{n} tin chờ đọc" } },
    "hidden": { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "max": 400, "label": { "en": "Hidden stories", "vi": "Tin đã ẩn" } },
    "opened": { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "max": 400, "label": { "en": "Opened stories", "vi": "Tin đã mở" } },
    "seen":   { "scope": "widget", "kind": "state", "key": "seen2", "version": 2 },
    "page":   { "scope": "widget", "kind": "state" }
  },
  "obsolete": ["layout:*", "seen:*", "@w/*/seen"],
  "formerly": []
}
```

`seen` đổi hình (từ `{feeds, keys}` URL đầy đủ sang `{feeds, keys}` băm, 7.1), nên lưu ở khoá mới `@w/<id>/seen2` và đọc `@w/<id>/seen` cũ một lần qua `legacy` (5.3.3).

Vocab, có khoá theo tham số. `pack.id` chính là `config.language` (`packages/cleon.vocab/main.js:92`), còn cấp là `${language}/${system}-${level}` (`levelKey`, `main.js:87`), ví dụ `en/cefr-b1`:

```json
"state": {
  "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "version": 1,
             "label": { "en": "Known words", "vi": "Từ đã thuộc" }, "count": { "en": "{n} words known", "vi": "{n} từ đã thuộc" } },
  "learning": { "scope": "plugin", "kind": "user", "shape": "set", "key": "learning:*",
             "label": { "en": "Learning", "vi": "Đang học" }, "count": { "en": "{n} learning", "vi": "{n} từ đang học" } },
  "daily": { "scope": "plugin", "kind": "state", "key": "daily:*" },
  "voiceHint": { "scope": "plugin", "kind": "state", "key": "voiceHint:*" },
  "at":   { "scope": "widget", "kind": "state", "key": "at:*" },
  "seed": { "scope": "widget", "kind": "state" }
}
```

Khoá thật: `known:<language>` và `learning:<language>` (chung cho mọi cấp của một ngôn ngữ, `main.js:184, 193`), `daily:<language>/<system>-<level>` (`main.js:242`), `@w/<id>/at:<language>/<system>-<level>` (`main.js:169`). `"key": "known:*"` là **mẫu** cho Settings; giá trị thật do `key(config)` trong code trả. Settings liệt kê mỗi khoá khớp mẫu là một dòng ("Từ đã thuộc · English · 63"). `daily` là `state`, không phải `cache`: nó giữ `past` (7 từ của các ngày trước, `main.js:255`) và từ của ngày mai chọn tiếp từ từ của hôm nay (`main.js:248`), nên xoá nó làm mất lịch sử và đổi từ của ngày giữa chừng.

`"obsolete"`: mẫu khoá cũ plugin không dùng nữa; lần quét hằng ngày xoá chúng (9.3). Mẫu không có tiền tố chỉ khớp khoá chung (scope plugin); khoá theo widget phải ghi rõ `@w/*/<mẫu>`. Một khoá khớp mẫu `legacy` của một state đang khai báo chỉ bị quét khi mọi widget trên dashboard có state đó (scope widget) đã có giá trị lưu cho nó (host ghi ở `@meta.migrated` mỗi lần `legacy` được đọc và state được ghi), hoặc sau 90 ngày. Một map chung (scope plugin) mà mỗi khoá cũ là một mục của nó (`history:*` thành `history`, mục là phần `*` khớp) giữ khoá cũ tới khi map có **mục đó**, không phải tới khi map có giá trị, vì mỗi widget mang sang các mục của riêng nó (12.5). Host không bao giờ tự xoá khoá không khai báo mà cũng không nằm trong `obsolete`.

`"formerly": ["glyx.x-old"]`: id cũ của plugin (mục 5.4, V9). Lần đầu thấy plugin, với mỗi id cũ còn `data/<cũ>.json`: host **chép** các khoá khai báo của plugin mới từ file cũ sang file mới, chỉ những khoá file mới chưa có; bỏ `@cache/` và `@w/` của id cũ (id bản đã đổi theo tên ngắn, `state.rs:251`). Nhiều plugin được khai cùng một id cũ (một plugin tách đôi); file cũ chỉ bị xoá khi mọi plugin đã khai nó đã chép, hoặc để Settings › Data dọn. `formerly` chỉ hợp lệ cho plugin dựng sẵn, hoặc cho id cùng tiền tố namespace (`acme.*` cho `acme.x`); plugin bên thứ ba còn phải được người dùng xác nhận lần đầu. Với `glyx.ai-usage` (đã tách thành Claude và ChatGPT, `src-tauri/src/config.rs:456-490`) thì cả hai plugin khai `"formerly": ["glyx.ai-usage"]` và cùng nhận `alerts`.

Data widget (`kind: "data"`) giữ `manifest.source` như hôm nay (`plugins.rs:67-69`); host coi nó là một `SourceDef` với `key` = URL và header đã điền option, `keep: "1d"`. Không có trường mới nào trùng tên `source` trong manifest của plugin có trang.

### 4.8 Kiểm tra manifest (`plugins.rs`)

Thêm `pub state: Map<String, Value>`, `pub obsolete: Vec<String>` và `pub formerly: Vec<String>` vào `Manifest` (`plugins.rs:15-80`), đều `#[serde(default)]`. `state` là `Map<String, Value>` và được kiểm bằng tay trong `check_extras`, vì `read_manifest` làm hỏng cả plugin khi serde lỗi (`plugins.rs:531-536`). Như các vấn đề khác của `check_extras`, một lỗi ở đây là **cảnh báo**, không chặn plugin (`plugins.rs:521-523`; chỉ id, namespace và apiVersion chặn, `plugins.rs:512-519`): state sai bị bỏ khỏi khai báo, lời gọi tới nó lỗi `UNDECLARED`, và Diagnostics hiện cảnh báo. Test `builtin_manifests_are_clean` (`plugins.rs:553-560`) vì thế cũng kiểm khối `state` của plugin dựng sẵn.

| Luật | Lỗi |
|---|---|
| Tên state: `^[a-z][A-Za-z0-9_]{0,31}$`, không quá 32 state | `state "X": name must be …` |
| `scope` ∈ `widget`, `plugin`; `kind` ∈ `user`, `state`, `cache` (bắt buộc cả hai) | `state "X": scope/kind is required` |
| `shape` ∈ `value`, `map`, `set`, `list` | |
| `key`: 1–96 ký tự, không bắt đầu bằng `@`, nhiều nhất một `*`; hai state **cùng scope** không có mẫu chồng nhau (`a:*` và `a:b`, hay một tên trùng mẫu của cái kia): cái khai báo sau bị bỏ. Khác scope thì không đụng nhau (`@w/<id>/` tách khoá widget) | `state "X" and "Y" overlap` |
| `maxAge`: thời lượng ≥ `1m`; `max`: 1–10000; chỉ với `map`/`set`/`list` | |
| `kind: "user"` không được có `maxAge` (host không tự xoá dữ liệu quý) | `state "X": user data cannot expire` |
| `kind` `user` hoặc `state` cần `permissions.storage: true`; `kind: "cache"` với `scope: "plugin"` cũng cần (nó là kho chung giữa các bản). Chỉ `cache` theo widget và cache nguồn không cần (như `host.cache` hôm nay, chỉ theo bản, `bridge.rs:170-176`) | `state "X" needs the "storage" permission` |
| `version`: số nguyên ≥ 1 | |
| `label`, `count`: chuỗi hoặc `{en, …}` ≤ 80 ký tự; `count` phải có `{n}` | |
| `formerly`: id hợp lệ, không trùng plugin đang cài; plugin bên thứ ba chỉ khai id cùng tiền tố namespace (4.7) | |

Không có khai báo trong code. Mọi state phải có trong `manifest.state`; `host.widget({state})` và `host.state(name)` chỉ cho `default` và các hàm. Tên không khai báo (hay bị bỏ vì khai báo sai) bị host từ chối `UNDECLARED` ở mọi lời gọi `state.*` (`bridge.rs`, `target`/`declared`). Bản nháp từng định một lời gọi `state.declare` để code tự khai báo; nó không được làm, nên host và Settings luôn biết đủ state mà không cần chạy plugin.

### 4.9 Mã lỗi

| Mã | Khi nào | |
|---|---|---|
| `QUOTA_EXCEEDED` | ghi `user`/`state` vượt 16 MB, sau khi host đã cắt theo `maxAge`/`max` | **[có]** nghĩa mở rộng |
| `TOO_LARGE` | một giá trị state khai báo > 1 MB, một mục cache > 512 KB | **[có]** nghĩa mở rộng |
| `CONFLICT` | `cas` với `rev` cũ (SDK tự thử lại trong `update`); `widget_restore` khi id đã bị dùng; `config.patch` khi `$expect` không khớp (6.2) | **[có]** nghĩa mở rộng |
| `NOT_SAVED` | `config.patch` không được lưu vì người dùng bấm *Cancel* (hộp thoại mất comment) hoặc lỗi shell đã báo; thử lại sẽ hỏi lại, nên plugin không thử lại | **[có]** |
| `UNDECLARED` | `state.*` với tên không khai báo (hoặc bị bỏ vì khai báo sai, 4.8) | **[có]** |
| `READ_ONLY` | thư mục data đang chuyển, hoặc đang dùng thư mục mặc định thay cho thư mục đã chọn (mục 5.4); hoặc state do bản mới hơn của plugin ghi (plugin hạ cấp, 9.5) | **[có]** |
| `MIGRATE_FAILED` | `migrate` ném lỗi; state giữ nguyên bản cũ, widget báo lỗi, không ghi đè | **[có]** |
| `STALE_CODE` | lời ghi mang `v` nhỏ hơn `@meta.v` của khoá và nhỏ hơn `version` của plugin đang cài (khung chạy code cũ, 4.4.1); shell tải lại khung một lần mỗi version | **[có]** |
| `STALE_LEASE` | `source.put`/`source.fail` với lease đã hết hay đã bị thay (5.2.5); không lưu, không phát | **[có]** |
| `OFFLINE` | không có mạng; `claim` trả `skip` kèm mã này, host không đốt backoff (5.2.3) | **[có]** |
| `ABORTED` | `ctx.fetch` gọi sau khi `signal` của lần load đã huỷ | **[có]** |
| `PARTIAL` | `status.error` của nguồn `each` khi có phần lỗi mà vẫn còn dữ liệu (4.2), hoặc nguồn trả `host.partial(data, message)`; chấm xanh, không dải lỗi. Không phải lỗi ném ra | **[có]** |
| `FAULT` | `status.error` khi `SourceDef.fault(data)` trả một câu: dữ liệu vẫn vẽ, câu ở dòng lỗi của thẻ | **[có]** |
| `REJECTED` | `status.error` khi `load` trả `host.reject(message)`: dữ liệu mới không được dùng, dữ liệu cũ giữ, coi như lỗi | **[có]** |
| `OCCUPIED` | không tới plugin: lệnh `storage_move` của Settings (chuyển thư mục config hay data) khi thư mục đích đã có file của Glyx; shell hỏi có dùng file đó không (`settings/data.rs`, `src/app-settings.js`) | **[có]** |

`ErrorCode` trong `sdk/glyx-sdk.d.ts` có mọi mã trên, cộng các mã chung (`PERMISSION_DENIED`, `NET_BLOCKED`, `RATE_LIMITED`, `BUSY`, `NO_GESTURE`, ...); host sau này có thể thêm mã, nên plugin so với các mã nó xử lý và coi mã khác là lỗi. `RefreshReason` thêm `"resume" | "retry" | "route"` (5.2.2).

Shell chặn vài lời gọi trước khi tới host (`src/frame-calls.js`, `src/ask-limits.js`, `src/screen-calls.js`):

- `toast`, `confirm`, và `openUrl`/`commands.run` không có thao tác của người dùng: mỗi trang chỉ một câu hỏi một lúc (`BUSY`), số lần hỏi mỗi phút có hạn (`RATE_LIMITED`). Áp dụng ở mọi khung, kể cả cửa sổ riêng của mini app.
- `openPanel` chỉ mở từ thẻ có người thấy, sau cú bấm hay phím trong thẻ đó; SDK gửi `gesture` như với `openUrl`.
- Thẻ xem trước (Add widget, ô cỡ trong cài đặt widget, Widget lab) trả `UNSUPPORTED` cho `openUrl`, `commands.run` và `card.add`: người dùng chưa thêm widget đó.
- Trả lời của một lời gọi chỉ tới đúng trang đã gọi; trang đã nạp lại (đổi variant, *Reload*, `STALE_CODE`) không nhận trả lời của trang trước, vì số lời gọi đếm lại từ 1 mỗi lần nạp.

Context gửi cho thẻ có `pet` (true khi pet đang vẽ trên dashboard); SDK chỉ gửi vị trí con trỏ khi đó.

### 4.10 Dò tính năng, và vài API ngoài `host.widget`

`host.supports(name)` trả true khi SDK đang chạy có tính năng đó (`FEATURES` ở đầu `sdk/glyx-sdk.js`). Plugin dò trước khi dùng một tính năng mà Glyx cũ hơn không có:

| Nhóm | Tên |
|---|---|
| Dữ liệu và state | `widget`, `source`, `source.each`, `source.shared`, `sources`, `source.host`, `revive`, `state`, `state.ops`, `state.cas`, `state.collection`, `state.atOf`, `storage.widget`, `cache`, `hash`, `alarm`, `packs` |
| Vẽ, cỡ, nhịp | `card`, `size`, `parts`, `measure`, `tick`, `locale`, `glance`, `presence`, `animate` (`host.animateChanges`), `headless`, `visibility` (`host.visible`, `host.onVisibility`), `refreshed` (trang báo kết quả của ↻, widget-architecture.md §13.26) |
| Header, menu, hộp thoại | `actions`, `actions.choose` (`host.actions.choose`: chọn giá trị của một choice/toggle như người dùng chọn), `panel`, `items`, `toast`, `confirm`, `clipboard`, `drop`, `config.patch`, `config.patch.list` |
| Gói, mini app, pet | `app` (`host.openApp`), `pet`, `emit`, `share`, `commands`, `commands.run`, `video`, `celebrate` (`host.celebrate`: chùm ký hiệu của skin bay trên thẻ) |
| Khác | `strings` (`host.strings(table)`: trả `T(key, vars)`, chữ của trang theo khoá với `{name}` thay bằng `vars.name`); `el` (`host.el(tag, className, ...children)`: phần tử mới, con là phần tử hay chữ, bỏ `null` và `""`); `disposers`: mọi `on…` của host trả một hàm để thôi nghe; `ambient`: `host.ambient`, nội bộ cho Weather (thời tiết cho skin vẽ), không có trong d.ts |

**`host.media`** (quyền `media`, `svc/media.rs`, qua media controls của Windows): `host.media({ have })` trả `MediaSnapshot` của cái đang phát ở bất kỳ app nào (app, tên bài, nghệ sĩ, album, trạng thái, vị trí, ảnh bìa; `have` là `coverKey` trang đang giữ, để host không gửi lại ảnh bìa), hoặc null khi không app nào có phiên media. `host.media.command(action)`, `action` là `"play" | "pause" | "toggle" | "next" | "previous"`, điều khiển phiên đó (`bridge.rs` `media.command`); trả `false` khi không có phiên hay app không làm gì, `BAD_ARGS` với action khác, `PERMISSION_DENIED` khi thiếu quyền.

---

## 5. Vòng đời

### 5.1 Một bản widget

#### 5.1.1 Mở trang, theo thứ tự

| # | Bước | Ai | Hôm nay |
|---|---|---|---|
| 1 | `layout_get` → `renderPage` dựng thẻ của trang đang mở | shell | **[có]** `src/main.js:72-83, 324-378` |
| 2 | Tạo iframe `sandbox="allow-scripts"` | shell | **[có]** `main.js:660-693` |
| 3 | SDK nạp, trang plugin gọi `host.widget(def)` đồng bộ ở đầu script | plugin | **[có]** |
| 4 | `DOMContentLoaded` → SDK gửi `ready` kèm `{ widget: true, sources: [...], state: [...] }` | SDK | `ready` **[có]**; phần khai báo **không làm**: SDK gửi `ready` trơn, khai báo đi theo từng lời gọi (`state.load`, `source.peek`) |
| 5 | Shell gửi `context`, `theme`, rồi **ngay** `refresh "init"`, cùng một handler. SDK giữ `init` lại: cổng khởi động chưa mở (4.6) | shell | **[có]** `main.js:1229-1235`; panel `panel.js:49-51`; lab `lab.js:207-209` |
| 6 | SDK gọi `config` (một vòng, `bridge.rs:129`), tính khoá của mọi nguồn và state theo tham số | SDK → host | `config` **[có]** |
| 7 | SDK gọi `state.load` (mọi state, một lần) và `source.peek` (cache của khoá hiện tại) **song song** | SDK → host | **[có]** |
| 8 | `migrate` các state có `@meta.v` < `version`; đọc `legacy` cho state chưa có gì | SDK | **[có]** |
| 9 | `render({ first: true, changed: ["init"] })` với dữ liệu cache (status `from: "cache"`, `stale` theo tuổi) hoặc `data: null`; `glance`. Cổng mở | SDK | thay `cache.get` tự viết |
| 10 | `init` nhận ở bước 5 được nhả ở đây (cùng mọi refresh tới trong lúc chờ, gộp theo `WEIGHT`). SDK hỏi host `source.claim(key, "init")` | SDK → host | **[có]** |
| 11 | Host trả `run` (khung này chạy `load`, kèm `lease`), `wait` (khung khác đang giữ khoá), hoặc `skip` (cache còn mới hơn nửa chu kỳ, không chạy) | host | **[có]** |
| 12 | `run`: `load` → `source.put` (mang `lease`) → host lưu cache, phát `source` cho mọi khung cùng khoá | SDK → host | |
| 13 | Mọi khung nhận `source` → `onData` → `render({ changed: ["data", "status"] })` → `glance` | SDK | |

Bước 11 `skip` là thay đổi đáng kể: mở app lần hai sau 1 phút không tải lại 30 tin HN nếu chu kỳ là 15 phút. Nút ↻ (`fresh: true`) không bao giờ `skip`.

#### 5.1.2 Sơ đồ lần mở đầu có cache

```
shell              SDK (thẻ rss-1)                  host (Rust)                    mạng
  │ iframe src ──►    │                                 │                              │
  │ ◄── ready ────────│                                 │                              │
  │ context, theme,   │                                 │                              │
  │ refresh "init" ──►│ (giữ init: cổng chưa mở)        │                              │
  │                   │── config ──────────────────────►│                              │
  │                   │◄── {feeds…} ────────────────────│ tính khoá                    │
  │                   │── state.load([hidden,opened,…])►│                              │
  │                   │── source.peek(stories, k1) ────►│                              │
  │                   │◄── {hidden:{…}, rev…} ──────────│                              │
  │                   │◄── {data, at: 08:10} ───────────│                              │
  │                   │ render(first, from:"cache", stale:true); cổng mở; nhả init     │
  │                   │── source.claim(stories,k1,init)►│ (không ai giữ k1)            │
  │                   │◄── run, lease L1 ───────────────│ giữ k1 cho khung f7, 90 s    │
  │                   │ load({fetch}) ──────────────────┼── fetch × 5 feed ───────────►│
  │                   │                                 │◄─────────────────────────────│
  │                   │── source.put(k1, L1, data) ────►│ lưu cache, nhả giữ           │
  │ ◄─────────────────┼─── event source(k1) ────────────│ phát cho rss-1 và rss-3 (k1) │
  │                   │ onData → render(changed:[data,status])                         │
```

#### 5.1.3 Đóng và mở lại

- Chuyển trang: thẻ bị gỡ, iframe mất (`main.js:366-370`). Shell gọi `frame_closed {frame}` (8.4) để host nhả giữ của khung đó. Không có gì phải lưu: state đã ở host, lời ghi đã ra khỏi iframe nằm trong hàng đợi của shell (4.4.1), view là của phiên.
- Mở lại trang: như 5.1.1 từ bước 2. State plugin đã đổi trong lúc vắng (bản khác ghi) được đọc ở bước 7.
- `reuse()` giữ iframe khi `src` và variant không đổi (`main.js:381-397`). Config đổi: shell gửi `refresh "config"` như hôm nay (`main.js:394`). `config` **không** đi qua hàng đợi `runRefresh` (`glyx-sdk.js:57-61`, một refresh đang chạy có thể giữ hàng tới 90 s): SDK gọi `config` ngay, tính lại khoá, `abort()` các load có khoá đổi, `peek` khoá mới, vẽ (cache hoặc `data: null`, không bao giờ dữ liệu của khoá cũ), rồi `claim`. Load đang chạy của khoá không đổi thì để chạy tiếp. State có `key(config)` đổi (To-do đổi `list`): đọc khoá mới, vẽ với `changed: ["config", "state.items"]`.

#### 5.1.4 Khung không hiện

| Trường hợp | Hôm nay | Đề xuất |
|---|---|---|
| Widget ở trang khác, có route nhãn (tray, pill) | không có iframe, tick bị bỏ (`main.js:1098-1100`), nhãn đứng yên | shell dựng **khung headless** (iframe trong một vùng `display:none`, `mode: "headless"`): không vẽ, vẫn `load`, `onData`, `glance` |
| Widget ở trang khác, không route | không chạy | không chạy. Nguồn `shared` của nó có thể vẫn được bản khác cùng khoá làm mới. Mở trang thì vẽ cache ngay |
| Thành viên ẩn của stack | vẫn chạy (`main.js:1151-1153`); `context` chỉ có `stacked` (`main.js:1085`) | vẫn chạy, nhưng `tellContext` gửi thêm `visible` (gửi lại khi `showStack` đổi thành viên hiện), SDK thấy `context.visible: false` và không vẽ |
| Cửa sổ ẩn/thu nhỏ | chỉ widget có route chạy (`scheduler.rs:31-33`); tick SDK dừng (`glyx-sdk.js:134`) | như cũ cho nguồn; widget có route và có `tick` nhận tick từ host (`glyx:clock`, mục 8.4) để `glance` không đứng. `glance` không chờ rAF (4.6), nên vẫn được gửi |
| Nguồn host (`system`, `keys`, `aiUsage`) | – | chạy trong Rust theo lịch, không cần khung. Hàm `glance` của chúng vẫn cần khung headless (nó là JS) |

Khung headless chỉ dựng cho widget có route nhãn. Tối đa 8 khung headless; quá thì cảnh báo ở Diagnostics.

### 5.2 Nguồn

#### 5.2.1 Trạng thái của một khoá nguồn trên host

```
            peek: không có cache                       peek: có cache trong keep
   ┌──────────┐                                     ┌──────────────┐
   │  EMPTY   │                                     │ CACHED       │ (from:"cache")
   └────┬─────┘                                     └──────┬───────┘
        │ claim → run                                      │ claim → run
        ▼                                                  ▼
   ┌──────────┐   put full/partial   ┌──────────┐   lỗi / reject    ┌──────────────┐
   │ LOADING  │ ───────────────────► │   OK     │ ◄────────────────►│ STALE+ERROR  │
   └────┬─────┘                      └────┬─────┘   put thành công  └──────┬───────┘
        │ lỗi, không có gì                │ quá staleAfter                │ quá keep
        ▼                                 ▼                               ▼
   ┌──────────┐                      ┌──────────┐                    ┌──────────┐
   │  ERROR   │                      │  STALE   │                    │  ERROR   │ (data: null)
   └──────────┘                      └──────────┘                    └──────────┘
```

Mỗi mục cache: `{ key: <JSON của key, cắt 512 ký tự để hiện>, at, data, error: {code, message, at} | null, fails: n, users: [id…], used: ms }`.

#### 5.2.2 Lịch

| Lý do | Nguồn gốc | Host làm với khoá | `fresh` |
|---|---|---|---|
"Chu kỳ" dưới đây là chu kỳ thật của nguồn: `refresh:` của bản trong glyx.yml, nếu không có thì `every`, nếu không có thì `manifest.refresh.default` (4.3).

| Lý do | Nguồn gốc | Host làm với khoá | `fresh` |
|---|---|---|---|
| `init` | khung sẵn sàng (`main.js:1235`), panel sẵn sàng (`panel.js:51`); SDK nhả sau cổng khởi động (4.6) | `skip` nếu tuổi < nửa chu kỳ và không lỗi, ngược lại `run`. Chu kỳ "0": `skip` khi có cache trong `keep` | không |
| `interval` | `glyx:tick` của lịch nguồn (`svc/source.rs`, xem dưới) | `run`, trừ khi khung khác đã chạy cùng khoá trong nửa chu kỳ (gộp nhiều bản) | không |
| `manual` + fresh | ↻, F5, `host.refresh()`, `WidgetHandle.refresh()` | luôn `run` | có |
| `manual` không fresh | `host.refresh({fresh:false})` (`glyx-sdk.js:678-683`) | như `init` (`skip` nếu mới) | không |
| `config` | `reuse()` thấy `configRev` đổi (`main.js:394`) | khoá mới: như `init`; khoá không đổi: không chạy, chỉ vẽ lại | không |
| `route` **[mới]** | panel đổi route (`panel.js:69-75`, hôm nay gửi `manual`; sửa thành `route`) | như `config`: chỉ khoá có dùng `route` và đã đổi mới `peek`/`claim` | không |
| `resume` **[mới]** | máy thức dậy, mạng có lại, cửa sổ hiện lại sau > chu kỳ | `run` các khoá có tuổi > chu kỳ, rải trong 0–5 s | không |
| `retry` **[mới]** | backoff sau lỗi, tới `retryAt` | `run` | không |

Hôm nay lịch theo instance và chỉ đọc `inst.refresh` (`scheduler.rs:29-47`). Đề xuất: lịch **nguồn** ở Rust (`svc/source.rs`) theo khoá `(plugin, nguồn, keyHash, part?)`, mỗi khoá một chu kỳ (chu kỳ ngắn nhất trong các bản đang dùng khoá đó), và phát `glyx:tick` `{instance, source, reason: "interval" | "retry"}` tới một khung đang dùng khoá, kể cả lúc tới `retryAt`. `scheduler.rs` giữ vai trò cũ cho plugin không dùng `host.widget`. SDK hỏi `claim` thay vì chạy luôn, nên năm bản RSS cùng bộ feed chỉ tải một lần mỗi chu kỳ. `RefreshReason` thêm `"resume" | "retry" | "route"`; plugin cũ chỉ thấy bốn lý do cũ (SDK đổi `resume`, `retry` thành `interval` và `route` thành `manual` khi gọi `onRefresh`).

#### 5.2.3 Lỗi, backoff, offline

- `load` ném lỗi hoặc trả `reject`: host giữ `data` cũ, ghi `error`, `fails += 1`. Nếu `now - at` > `keep` thì bỏ `data` (render nhận `null` + lỗi).
- Thử lại: 30 s, 1 phút, 2 phút, 5 phút, rồi theo chu kỳ (không quá chu kỳ). `source.fail` trả `{retryAt}`; lịch nguồn ở Rust phát `glyx:tick` `reason: "retry"` lúc đó (5.2.2). Hôm nay widget lỗi phải chờ hết chu kỳ.
- Lỗi `RATE_LIMITED` (Releases, `plugins/glyx.releases/main.js:135-173`): thử lại không sớm hơn `Retry-After` hay 15 phút.
- Offline: shell nghe `online`/`offline` của `window` **[mới]** và báo Rust bằng `net_state {online}` (8.4) mỗi khi đổi. Offline thì host trả `skip` cho `claim` với `status.error = {code:"OFFLINE"}`, không đốt backoff. `online` → lý do `resume`.
- Chấm và dải lỗi theo bảng 4.2. Không còn plugin nào tự viết "Showing the data of".

#### 5.2.4 Ngủ và thức

Hôm nay scheduler dùng `Instant` của tokio (`scheduler.rs:20-47`); sau khi thức, widget quá hạn chạy ở vòng 1 s kế tiếp nếu đồng hồ có đếm thời gian ngủ (chưa kiểm trên Windows), và lần fetch đầu hay lỗi kết nối (`net.rs:107-108`). Không chỗ nào nghe resume, suspend hay online.

Đề xuất:

1. `window.rs` nghe `WM_POWERBROADCAST` (`PBT_APMRESUMEAUTOMATIC`) và phát `glyx:resume`. Scheduler so thêm `SystemTime` để biết đã ngủ bao lâu.
2. Shell nhận `glyx:resume` → chờ 3 s (mạng lên) → gửi `refresh "resume"` cho mọi khung đang chạy.
3. Lần lỗi đầu sau `resume` được thử lại sau 10 s, không tính vào backoff.
4. Tick SDK đã bù khi `visibilitychange` (`glyx-sdk.js:140-145`); thêm bù khi `glyx:resume`.

#### 5.2.5 Nhiều bản, một khoá

```
rss-1 (feeds A,B)   rss-3 (feeds A,B)   rss-2 (feeds C)          host
   │ claim(kAB, interval) ───────────────────────────────────►    │ giữ kAB cho khung f1 (lease L1)
   │                  │ claim(kAB, interval) ─────────────────►   │ đang giữ → wait
   │                  │                  │ claim(kC) ──────────►  │ giữ kC cho khung f2 (lease L2)
   │ put(kAB, L1) ────────────────────────────────────────────►   │ lưu; phát source(kAB)
   │◄── source(kAB) ───────────────────────────────────────────── │
   │                  │◄── source(kAB) ────────────────────────── │
```

- Giữ theo **khung** (`frame`, 8.4), không theo instance: thẻ và panel của cùng bản là hai người giữ khác nhau.
- `source.claim` trả `{decision, lease, startedAt}`; `source.put` và `source.fail` mang `lease`. Host chỉ nhận `put` khi `lease` còn hiệu lực, hoặc khi `startedAt` của lease đó mới hơn `at` của mục cache. Ngược lại trả `STALE_LEASE`, không lưu, không phát: một `put` chậm của người giữ cũ (SDK chỉ ngừng **chờ** sau 90 s, promise vẫn chạy, `glyx-sdk.js:56-79`) không đè được dữ liệu mới hơn.
- Giữ hết hạn sau 90 s (như `REFRESH_LIMIT`, `glyx-sdk.js:56`), hoặc khi khung giữ đóng (`frame_closed`, 8.4). Khi đó host phát `glyx:source {key, claimable: true}`; khung đang `wait` gọi `claim` lại.
- `onData` chạy ở cả hai khung, `runner` chỉ true ở `rss-1`.
- Cache mạng của `net.rs` vẫn gộp request trùng URL (`net.rs:136-147`); lớp nguồn gộp ở mức cao hơn (cả lần `load`, kể cả parse).

#### 5.2.6 Đổi khoá

| Tình huống | Host | Render nhận |
|---|---|---|
| Đổi tab HN `top` → `new`, `new` vẫn còn trong cache (không có `remember`, 4.3) | `peek(new)`; tuổi < `every` thì không chạy | `data` của `new` ngay, `changed: ["config","data"]` |
| Đổi sang khoá chưa từng có | `peek` rỗng → `claim` | `data: null`, `loading: true` (khung xương), **không bao giờ** dữ liệu của khoá cũ |
| Thêm một mã Markets (`each`) | chỉ phần mới `run`; các phần cũ giữ | `data` có đủ phần cũ, phần mới `parts[k].loading` |
| `load` cũ đang chạy khi khoá đổi | `signal.abort()`; SDK bỏ kết quả. Nếu nó vẫn `put` (load không kiểm `signal`), host lưu cho khoá cũ chỉ khi lease còn hiệu lực (5.2.5) | không bị vẽ |

#### 5.2.7 Fresh và nút ↻

↻, F5 và `host.refresh()` là `manual` với `fresh: true` như hôm nay (`glyx-sdk.js:21-25`, `net.rs:20-22`). Với nguồn `shared`, ↻ ở một bản làm mới khoá đó cho mọi bản cùng khoá. Với `each`, ↻ làm mới mọi phần. `host.refresh({fresh:false})` (`glyx-sdk.js:678-683`) là `manual` không fresh: `claim` như `init`, cache còn mới thì chỉ vẽ lại.

### 5.3 State

#### 5.3.1 Từ lúc có tới lúc mất

```
khai báo ──► chưa có gì ──(legacy có?)──► đọc khoá cũ, migrate ──┐
                 │ không                                          │
                 ▼                                                ▼
           default (hàm: chạy, lưu)                      giá trị + @meta.v = version
                                                                  │
                         set / patch / ops / update (nguyên tử) ◄─┤
                                                                  │
                cắt theo maxAge/max (khi ghi, và khi đọc lúc mở) ─┤
                                                                  │
   bỏ widget (scope widget) ─► thùng rác 7 ngày ─► xoá hẳn         │
   Reset widget / Clear cache / Clear plugin (Settings) ──────────┘
```

#### 5.3.2 Giá trị đầu

- Không có gì trong file và không có `legacy`: `default`. `default` là hàm (hạt giống Vocab, `packages/cleon.vocab/main.js:715-719`): SDK chạy, lưu bằng `cas(rev, …)` với `rev` mà `state.load` vừa trả cho khoá (0 khi chưa từng ghi, lớn hơn khi khoá đã bị xoá, vì rev không giảm, 4.4.1). Hai khung cùng lúc: một thắng, khung kia nhận `CONFLICT`, đọc lại giá trị đã lưu, nên mọi khung có cùng một hạt giống.
- `default` là giá trị thì không được lưu: khoá không tồn tại cho tới lần ghi đầu, như hôm nay (`storage.rs:95-97`; test `storage.rs:134-135`).

#### 5.3.3 Phiên bản và migrate

1. Host trả `{value, v, rev}` ở `state.load`; `v` lấy từ `@meta.v[khoá]`, và là 1 khi `@meta.v[khoá]` vắng, bất kể `@meta` có hay không (`@meta` có thể đã được tạo vì một khoá khác).
2. `v < version`: SDK gọi `migrate(value, v, ctx)` rồi `cas(rev, value, version)`. `CONFLICT` (khung khác đã migrate): đọc lại, không chạy lại `migrate` nếu `v` đã bằng `version`.
3. `migrate` ném: `MIGRATE_FAILED`, giá trị cũ giữ nguyên trên đĩa, widget báo lỗi, render không chạy cho tới khi plugin được sửa.
4. `v > version` (hạ cấp plugin): SDK không ghi state đó (chỉ đọc), log cảnh báo. Xem 9.5.
5. Khung chạy code cũ ghi vào khoá đã migrate: lời ghi mang `v` cũ, host từ chối `STALE_CODE` (4.4.1), shell tải lại khung đó.
6. **Đổi hình thì đổi khoá.** Một state tăng `version` mà giá trị đổi hình (code cũ đọc sai) thì lưu ở khoá mới (quy ước: thêm số phiên bản, `seen` → `seen2`), đọc khoá cũ một lần qua `legacy` và **không** ghi hay xoá khoá cũ cho tới khi quét `obsolete` (4.7). Nhờ vậy Glyx hạ cấp chạy plugin dựng sẵn cũ trên khoá cũ đúng hình của nó (9.5), và host không bao giờ phải đoán một giá trị đang ở hình nào. Tăng `version` tại chỗ chỉ dùng khi hình mới đọc được bằng code cũ (thêm trường tuỳ chọn).

Vocab đổi id từ (`pack.renamed`, `packages/cleon.vocab/main.js:180-181`) **không** là migrate theo `version`: gói từ đổi độc lập với plugin, và gói hôm nay không có số phiên bản (`packs/en/pack.js` có `format`, `id`, `renamed` mà không có trường phiên bản). Giữ cách hôm nay: áp `renamed` khi đọc (`renamed(id)`, `main.js:181`), không ghi lại. Muốn dọn id cũ khỏi `known` thì thêm `"version"` vào định dạng gói (và vào script dựng gói), rồi `onData` của nguồn gói từ gọi `state.known.ops([{op:"remove", values: oldIds}, {op:"add", values: newIds}])` một lần cho mỗi phiên bản gói (ghi vào một state mới `packVer:<language>` khai báo khi đó).

#### 5.3.4 Gộp

| Shape | Phép | Ví dụ | Kết quả |
|---|---|---|---|
| `map` | `patch({c: 3, a: null})` trên `{a:1, b:2}` | đặt c, bỏ a | `{b:2, c:3}`; `@at.c` = now, `@at.a` bị xoá |
| `map` + `keepMax:"date"` | `patch({r: {tag:"v1", date: 5}})` trên `{r:{tag:"v2",date:9}}` | Releases không lùi | giữ `v2` |
| `set` | `ops([{op:"add", values:["z"]},{op:"remove", values:["x"]}])` trên `["x","y"]` | đánh dấu đã thuộc | `["y","z"]` |
| `list` | `ops([{op:"update", id:"2", patch:{done:true}}])` trên `[{id:"1"},{id:"2"}]` | tick việc | `[{id:"1"},{id:"2",done:true}]` |
| `list` | `ops([{op:"insert", item:{id:"3"}, at:"start"}])` | thêm việc | `[{id:"3"},{id:"1"},{id:"2"}]` |
| `value` | `patch({page: 2})` trên `{page:1, extra:0}` | Merge Patch | `{page:2, extra:0}` |

`null` trong `patch` luôn là xoá. Muốn lưu `null` thật thì dùng `set`.

#### 5.3.5 Lan truyền

Thay vòng phát `storage` hôm nay (`main.js:1321-1325`):

```
panel của vocab-1 (f9)   thẻ vocab-1 (f4)     thẻ vocab-2 (trang khác)    shell                    host
   │ state.ops(known, add w42) ──────────────────────────────────────────► answer(w, frame f9) ──► áp dưới Mutex
   │                                                                      │◄── {rev: 18, value} ──│
   │◄── reply {rev 18, value} ─────────────────────────────────────────────│                       │
   │                       │◄── event state {known, rev 18, value, instance vocab-1, frame f9} ─│  │
   │                       │ by = "panel" (cùng instance, khác frame); render(changed:["state.known"])
   │                                              (không có khung: lần mở sau đọc rev 18)          │
```

- Rust chỉ biết người gọi qua `instance_id` (`bridge.rs:118-125`), mà thẻ và panel của nó gọi cùng một id (panel đi qua `env.answer(w, …)`, `src/panel.js:64` → `src/main.js:1312`; thẻ lab cùng cỡ dùng chung `lab.id`, `src/lab.js:235`). Vì vậy shell cấp cho mỗi iframe (thẻ, panel, headless, thẻ lab) một `frame` riêng và chèn nó vào mọi `plugin_call`; plugin không chọn được. Rust phát `glyx:state` kèm `{instance, frame}` của lời ghi.
- Người nhận: **mọi** khung đang chạy của plugin: thẻ trong `byId`, panel đang mở (`src/panel.js`), khung headless. Kể cả khung gửi, để mọi khung đi cùng một đường. Widget lab chỉ nhận của lab (5.4).
- `by` do **SDK** tính: cùng `frame` → `"self"`; cùng `instance`, khác `frame` → `"panel"` (panel của chính bản này, hoặc thẻ khi khung nhận là panel); instance khác → `"widget"`; không có `frame` (ghi do sweep, nhập, khôi phục, Settings) → `"host"`; không có `frame` và sự kiện mang `sync` (đồng bộ vừa nhận từ một máy khác, `bridge.rs` `tell_sync`) → `"sync"`, kèm `info.device`. Với SDK, `"sync"` được nhận như `"host"` (thay `base` bất kể `rev`). Sự kiện chỉ mang `devices` (bản của một máy khác của state `"sync": "device"` đổi, `tell_copies`) không đụng tới giá trị: trang nghe `onChange` với giá trị cũ và đọc `state.devices`. Sự kiện chỉ mang `held` (`tell_held`: thứ một máy khác ghi đang chờ trang gộp, vì state khai `"merge": true` hoặc vì khác phiên bản dữ liệu) được xử lý như `held` lúc mở state: trang có `merge(mine, theirs)` thì gọi nó và gửi kết quả bằng `state.merge` kèm `set: true`, không thì gộp theo luật nhập (sync.md §11.2).
- Sự kiện chỉ thay `base` (4.4.1): nhận khi `(epoch, rev)` mới hơn `base`, hoặc khi `by` là `"host"`. Khung gửi đã áp lạc quan và chỉ thay `base` bằng giá trị đã gộp.
- Gói tin mang `value` khi ≤ 64 KB; lớn hơn thì chỉ `{name, key, rev}`, SDK gọi `state.get`.
- State `scope: "widget"` chỉ phát cho các khung của cùng bản (thẻ + panel + headless).
- Plugin cũ dùng `storage.onChange`: SDK vẫn gọi callback với `key` cho mọi thay đổi khoá chung, **trừ** khi `by === "self"` (giữ hành vi cũ, `main.js:1324`), nhưng **có** thẻ của panel gửi và panel đang mở (sửa V3).

#### 5.3.6 Cắt theo `maxAge` và `max`

- Khi ghi: sau khi gộp, host bỏ mục có `@at` < now − `maxAge`, rồi giữ `max` mục có `@at` lớn nhất. Như RSS tự làm hôm nay (`plugins/glyx.rss/main.js:324-339`), nhưng một chỗ cho mọi plugin.
- **Mục chưa có `@at`.** Mọi map, set, list hôm nay đều không có `@at` (RSS `hidden`/`opened`, Vocab `known`, việc To-do, lịch sử Monitor), giá trị do host cũ ghi sau khi hạ cấp cũng vậy. Lần đầu host load một khoá, mỗi mục chưa có `@at` được đóng dấu: theo `atOf(item, key)` của khai báo nếu có và trả số (RSS `hidden`/`opened`: giá trị ms của mục; To-do: `item.at`), không thì theo vị trí trong thứ tự đã lưu, mới nhất trước: `now − index` ms. Không bao giờ cắt một khoá trước khi nó được load và đóng dấu một lần; lần quét hằng ngày bỏ qua khoá chưa đóng dấu.
- Khi đọc ở `state.load`: lọc theo `maxAge` (không ghi), để giá trị đưa ra luôn đúng.
- Một lần quét mỗi ngày (lúc mở app, sau 60 s) ghi lại các khoá đã quá hạn.
- Với `list`, `@at` là lúc mục đổi lần cuối (chèn, hay sửa nội dung; chuyển chỗ không tính); `max` giữ các mục mới nhất theo đó (lịch sử Monitor 30 lần kiểm, `plugins/glyx.monitor/main.js:2, 272-280`, không sửa mục nên vẫn là lúc chèn). Xem 12.4: trước đó là lúc chèn, nên sửa một mục không đi qua gói.
- `kind: "user"` không có `maxAge` (bị chặn ở 4.8); `max` cho `user` là trần cứng: ghi vượt thì lỗi `QUOTA_EXCEEDED` chứ không xoá dữ liệu cũ.

#### 5.3.7 Quota theo loại

| File | Gồm | Trần | Đầy thì |
|---|---|---|---|
| `data/<plugin>/` (mỗi khoá một file, xem dưới) | `user`, `state`, khoá cũ chưa khai báo, `@meta`, `@at` | 16 MB, một giá trị state khai báo tối đa 1 MB | cắt `state` theo `maxAge`/`max`; vẫn đầy → `QUOTA_EXCEEDED`, SDK đưa lên dải lỗi, không nuốt |
| `cache/<plugin>.json` | cache nguồn, `kind: "cache"`, `@cache/<id>/` cũ | 4 MB | xoá mục có `used` cũ nhất tới dưới 3 MB; không bao giờ lỗi |
| `trash/<plugin>.json` | state `scope: "widget"` (`user` và `state`) của widget đã bỏ, cùng `@at`, `@meta.v`/`@meta.rev` của chúng, kèm thời điểm | 1 MB | xoá mục cũ nhất không có dữ liệu người dùng; dữ liệu `user` chưa quá 7 ngày không bao giờ bị xoá vì trần (thùng rác vượt 1 MB và ghi cảnh báo), vì thùng rác là bản duy nhất của nó |

Settings hiện cỡ theo từng loại, từng state, từng widget (8.7).

**Thư mục của plugin** (`svc/storage/disk.rs`). Dữ liệu của một plugin là thư mục `data/<plugin>/`. Đơn vị trên đĩa là *nhóm* của một khoá: khoá, `@at/<khoá>`, `@import/<khoá>` cùng `rev` và `v` của nó trong `@meta`, nên giá trị và `rev` trang so sánh luôn được ghi cùng nhau. `_meta.json` giữ phần còn lại của `@meta`.

- **Khoá nhỏ** (nhóm dưới 4 KB) nằm chung trong 32 file `s_NN.json`, chọn theo hash của khoá: plugin có hàng nghìn khoá nhỏ vẫn chỉ vài chục file (ít file cho Defender quét, ít cluster phí).
- **Khoá lớn** có file riêng `k_<tên>.json` (byte ngoài `[a-z0-9.-]` viết `_xx`, nên `Note` và `note` là hai file trên ổ không phân biệt hoa thường, và không tên nào là thiết bị như `con`; tên dài quá 120 ký tự thì theo hash, `h_<hash>.json`).
- **Mục lớn** (một map, set, list hay `@at` trên 64 KB, trong file riêng) được cắt thành các mảnh `<tên>~<hash>.json`, tên theo nội dung, cắt ở chỗ nội dung quyết định (khoá của map, hash của phần tử list): sửa, thêm hay bớt một mục chỉ đổi mảnh chứa nó. Thứ tự ghi: mảnh mới, file của khoá (liệt kê các mảnh), rồi mới xoá mảnh cũ, nên file của khoá luôn trỏ tới mảnh có thật. Mảnh không ai trỏ tới (lần lưu bị cắt) được dọn khi đọc hết thư mục.
- **Mỗi nhóm ghi kèm `at`** (thời điểm chỉ tăng): lần lưu bị cắt khi một khoá đang chuyển giữa file riêng và file chung có thể để lại hai bản, bản `at` lớn hơn thắng và lần lưu sau dọn bản kia.
- **Ghi:** một lần ghi chỉ ghi nhóm của các khoá nó chạm (`edit` ghi lại khoá nào); nhóm nhỏ thì ghi lại file chung của nó. Các đường khác so mọi nhóm với dấu (fingerprint) lần đọc hay ghi trước và chỉ ghi nhóm khác. Mỗi file ghi qua `.tmp`, `sync_all` rồi đổi tên.
- **Đọc lười:** mở plugin chỉ đọc `_meta.json` và liệt kê file; một khoá được đọc khi cần lần đầu (`File::ensure`), file chung của nó đọc cả. Phần chưa đọc tính vào quota theo cỡ trên đĩa. Các đường quét cả kho (Settings, dọn hằng ngày, thùng rác, backup) đọc hết. Plugin không ai dùng 10 phút và không còn gì chờ lưu thì rời bộ nhớ (`unload_idle`).
- **Khoá theo plugin:** mỗi plugin một `Mutex` riêng (`Storage::slot`), nên plugin này ghi không bắt plugin khác chờ; trong một plugin vẫn lần lượt, và ghi đĩa trong khoá để "ghi dữ liệu người dùng lỗi thì không đổi gì" vẫn đúng. Không đường nào lấy khoá của bảng plugin khi đang giữ khoá một plugin; `freeze` lấy bảng rồi mọi plugin theo thứ tự tên. `adopt` (hai plugin) lấy lần lượt, không bao giờ cùng lúc.
- **Một file hỏng** chỉ mất những gì nó giữ (đổi tên `.damaged`, lần sau `.damaged-<thời điểm>`, không bản nào đè bản trước): một khoá, hay các khoá nhỏ của một file chung; một mảnh thiếu làm mất khoá của nó.

Không dùng SQLite hay DB nhúng: thư mục data có thể là thư mục đồng bộ người dùng chọn (Settings › Folders), nơi file DB dễ hỏng hay xung đột; backup, gói và Settings đều làm việc theo khoá với JSON. Trang vẫn nhận cả giá trị của một state: đọc một phần (`state.range`, `pick`) cần đổi cách SDK giữ state ở trang, chưa làm.

**Chuyển từ một file.** File cũ `data/<plugin>.json` được đọc như trước, và lần lưu đầu ghi cả thư mục ra `data/<plugin>~new/` rồi đổi tên một lần thành `data/<plugin>/`, sau đó đổi file cũ thành `<plugin>.json.v2` (giữ lại, Glyx không xoá). Mở ra thấy cả thư mục lẫn file cũ (lần lưu bị cắt giữa hai bước) thì thư mục thắng, file cũ được để sang bên. `~` không có trong id plugin nên thư mục dở dang không bao giờ bị coi là của một plugin. Hạ về bản Glyx cũ thì bản cũ không thấy thư mục, bắt đầu một file mới; lên lại bản mới thì thư mục thắng.

#### 5.3.8 Ghi gộp xuống đĩa

Hôm nay mỗi `set` viết lại cả file ngay (`storage.rs:27-39`). Monitor ghi mỗi mục tiêu mỗi phút (`plugins/glyx.monitor/main.js:272-280`), System ghi cache mỗi 30 s (`plugins/glyx.system/main.js:134-142`).

Đề xuất: bản trong bộ nhớ đổi ngay (mọi lần đọc thấy giá trị mới); đĩa được ghi sau 300 ms không có ghi mới, trễ tối đa 2 s. `kind: "user"` ghi ngay (không gộp) để không mất khi app sập. Hẹn giờ nằm ở một luồng xả riêng, khởi động trong `AppState::new`, cạnh chỗ tạo `Storage` (`state.rs:151`), và giữ một `Arc<Storage>` (`Storage::new` hôm nay chỉ nhận đường dẫn, `storage.rs:19-21`).

Điểm xả hết, liệt kê đủ: `RunEvent::Exit` (`main.rs:117-119`, cạnh `keys.save()`); trước `app.restart()` của bộ cập nhật (`updater.rs:170`) và của chuyển thư mục (`settings/`); trước `relocate` (`locations.rs:114`, gọi từ `storage_move`, `settings/`).

#### 5.3.9 Xung đột

| Tình huống | Kết quả |
|---|---|
| Hai khung `ops add` cùng lúc | cả hai vào (Mutex) |
| Hai khung `patch` cùng mục `map` | khung tới sau thắng (hoặc `keepMax`) |
| Hai khung `set` cả giá trị | khung tới sau thắng; dùng `update` nếu cần đọc trước |
| `update(fn)` gặp `CONFLICT` 5 lần | ném `CONFLICT`; plugin hiện toast |
| Panel đang sửa, thẻ nhận thay đổi | thẻ vẽ lại; panel `hold()` nếu đang gõ |
| Nhập gói trong lúc widget đang ghi | nhập dưới cùng Mutex; widget nhận `by: "host"` |
| Thư mục data đồng bộ, máy kia ghi một khoá mà máy này không có gì chưa lưu ở khoá đó | bản trên đĩa thay bản trong bộ nhớ (giá trị, `rev`, `v`, `@at`); trang nhận `by: "host"` |
| Máy kia ghi một khoá mà máy này đã đổi và chưa kịp lưu (ghi gộp chờ tới 2 s, hay lần lưu lỗi) | không bỏ bên nào: state khai báo gộp theo luật nhập (9.4), `value` giữ của máy này; khoá chưa khai báo giữ của máy này; `rev` cao hơn cả hai |
| Máy kia xoá một khoá (file mất, hay khoá mất khỏi file chung) | xoá ở đây, trừ khi khoá có thay đổi chưa lưu ở đây |
| Máy kia *Xoá hết* plugin (`epoch` mới trong `_meta.json`) | nhận `epoch` và dữ liệu của máy kia, mọi trang nhận lại giá trị; thay đổi chưa lưu ở đây được giữ và ghi dưới `epoch` mới |
| Hai máy cùng ghi một file, client đồng bộ để lại *bản xung đột* cạnh file thật | không bao giờ đọc như file của khoá; gộp vào như một khoá "đã đổi ở cả hai nơi" (khoá chưa khai báo: bản có `at` mới hơn thắng), lưu, rồi đổi tên thành `<tên>.merged` |
| File đổi ngoài Glyx nhưng chưa đọc được (client đồng bộ còn giữ, chưa tải xong, thiếu mảnh) | những gì nó giữ không được đọc lại và không bị ghi đè cho tới khi đọc được; các khoá khác vẫn chạy |

**Thư mục đồng bộ, hai máy** (`svc/storage/outside.rs`, `disk/look.rs`). Thư mục data có thể nằm trong OneDrive, Dropbox hay Syncthing và Glyx chạy trên hai máy (Settings › Folders), nên file đổi sau lưng kho:

- **Không ghi đè cái chưa thấy.** Mỗi file đã đọc hay đã ghi (`_meta.json`, file chung, file riêng của khoá) được nhớ kèm cỡ, thời điểm sửa, số hiệu của file trên ổ (file index; inode ở hệ khác) và dấu của nội dung. Client đồng bộ ghi file của máy kia ra cạnh rồi đổi tên đè lên, nên file mới là một file khác dù được gán đúng cỡ và thời điểm cũ (client giữ thời điểm của máy kia, ổ FAT chỉ giữ tới 2 s). Một lời ghi, trước khi đổi gì, hỏi đĩa về các file nó có thể thay (file chung của khoá và tên file riêng của khoá: hai `stat`, không liệt kê thư mục); file nào khác đi thì đọc lại và nhận phần đổi trước, rồi lời ghi áp lên trên. Lần lưu không thay hay xoá file nào mà trên đĩa không còn đúng như đã nhớ. Đọc một khoá đã ở trong bộ nhớ không hỏi đĩa.
- **Thấy ngay, không chờ lần ghi sau.** Một watcher (`notify`) trên `data\` chỉ đánh dấu plugin có file đổi; luồng xả (5.3.8) xem lại các file được đánh dấu sau 200 ms yên, dưới khoá của plugin đó. Mỗi phút nó xem lại cả thư mục của các plugin đang ở trong bộ nhớ, phòng khi watcher sót; không dựng được watcher thì 5 s một lần (thư mục `data\` chưa có thì watcher được thử lại 5 s một lần). Watcher chỉ báo những gì đổi từ lúc nó chạy, nên ngay lượt nó vừa dựng được, cả thư mục được xem lại một lần. Lần ghi của chính kho cũng bị đánh dấu, nhưng xem lại chỉ là so cỡ, thời điểm và số hiệu đã nhớ: không đọc lại, không báo trang. Plugin đã rời bộ nhớ (10 phút không dùng) được đọc lại ở lần dùng sau; trang của nó có thể vẫn đang hiện giá trị cũ, nên kho giữ revision và dấu của từng khoá lúc nó rời đi, và khi watcher đánh dấu plugin hay khi plugin được dùng lại thì đọc lại và báo trang đúng những khoá đã khác (`rev` không giảm, như dưới).
- **Trang được báo** như một thay đổi do host (5.3.5, `bridge::tell_host`), ngoài khoá của plugin, cho mọi state khai báo có giá trị hay `rev` đổi.
- **`rev` không giảm trong một `epoch`.** Bản từ đĩa có `rev` không cao hơn bản ở đây mà giá trị khác thì nhận `rev` cao hơn và được ghi lại. Khoá bị xoá ngoài Glyx giữ `rev + 1` trong bộ nhớ (không ghi xuống), để lần ghi sau đi tiếp từ đó.
- **Bản xung đột** là file `.json` bắt đầu như file của kho mà tên không đúng tên kho đặt: OneDrive `k_note-MÁY.json`, Dropbox `k_note (MÁY's conflicted copy 2026-11-24).json`, Google Drive `k_note (1).json`, Syncthing `k_note.sync-conflict-….json`, và cả file riêng mà `key` bên trong không khớp tên file. Tên máy toàn chữ thường (`k_note-laptop.json`) là một tên file khoá hợp lệ: file như vậy cạnh một file khoá đã biết thì được đọc ngay khi watcher báo để biết nó là bản sao, không chờ ai hỏi tới khoá `note-laptop`. Gộp xong và lưu được rồi mới đổi tên `<tên>.merged`; Glyx không xoá nó. Bản chưa đọc được thì chờ. Hai bản không gộp nổi (kết quả vượt trần) thì giữ bản của máy này và để bản kia cạnh file, `<tên>.unmerged`.
- **`_meta.json` đổi ngoài Glyx:** lấy bản trên đĩa (kể cả `epoch` và `format`; `format` mới hơn thì từ đó chỉ đọc, 9.5), giữ `rev`/`v` của các khoá; những mục máy này vừa ghi mà chưa lưu (khai báo, `seen`, dấu của lần quét) được đặt lên trên rồi lưu. File mất thì giữ bản trong bộ nhớ và ghi lại ở lần ghi sau.
- **Giá trị lớn có mảnh (5.3.7).** Mảnh đặt tên theo nội dung, nên khi máy này sửa một phần và xoá mảnh cũ, file của máy kia (đã sửa phần khác) có thể vẫn trỏ tới mảnh đã xoá đó, và client đồng bộ lan việc xoá sang. Phần ấy máy kia không sửa, còn máy này đã sửa: kho nhớ các mảnh nó đã xoá trong phiên, đọc file của máy kia mà bỏ qua chúng, rồi gộp vào bản trong bộ nhớ chứ không lấy thay (bản xung đột cũng vậy, và không bao giờ "mới hơn" bản ở đây). Mảnh khác thiếu quá 10 phút (ba lần xem) cũng được bỏ qua như thế. Mảnh không ai trỏ tới không bị dọn khi còn bản xung đột chờ gộp.
- **Cache và thùng rác** là một file mỗi plugin: file đổi ngoài Glyx mà ở đây không có gì chưa lưu thì đọc lại (`rev` của state `kind: "cache"` không giảm), còn không thì bản của máy này được ghi.

Xoá một mục trong set, map hay list **lan** khi hai máy cùng sửa: mỗi khoá ghi lại mục đã xoá kèm thời điểm (`@meta.gone`), và thời điểm của mục theo đồng hồ của khoá chứ không theo đồng hồ trần của máy (docs/data-safety.md §10). Giới hạn: một file bị ghi đè tại chỗ (không qua đổi tên) mà cỡ và thời điểm sửa y nguyên thì không thấy; hai bản của một khoá ở hai chỗ (file riêng và file chung) vẫn phân xử theo `at` như 5.3.7.

### 5.4 Sự kiện của bản widget

| Sự kiện | Hôm nay | Host làm (đề xuất) | Plugin thấy |
|---|---|---|---|
| **Thêm widget** | ghi `id` nhỏ nhất chưa có trong id **hiện tại** (`settings.js:369-372`), nên id của widget vừa bỏ được dùng lại (`state.rs:283-285`) | id mới bỏ qua cả id còn trong `trash/<plugin>.json` (8.3); id là khoá của mọi state `scope:"widget"` | lần mở đầu: default; nguồn `shared` có thể đã có cache |
| **Nhân đôi** | id mới `<short>-<n>`, không chép `@w`, `@cache`, secret (`settings.js:1252-1276`); chỉ gửi một op `insert` | op `insert` mang thêm `duplicateOf: <id gốc>` (shell gỡ trước khi ghi glyx.yml, 8.3); sau khi lưu, Rust chép `@w/<gốc>/` các state có `copyOnDuplicate`; nguồn `shared` vẽ ngay | vẽ ngay từ cache nguồn; state widget từ default (hoặc bản chép) |
| **Chuyển trang** | ghim id (`settings.js:1294-1295`; `layout-edit.js:888-891`) | như cũ | iframe cũ mất (`frame_closed`); mở trang đích thì chạy 5.1.1 |
| **Bỏ widget** (drawer, Edit layout Done) | xoá `@w`, `@cache`, secret ngay (`settings/, 209-213`) | ghim id (8.3, trong `apply_to_file`); `trash_widget`: `@w/<id>/*` (`user` và `state`), `@at/@w/<id>/*`, `@meta.v`/`@meta.rev` của chúng → `trash/<plugin>.json[id]`; khoá widget trong `cache/` bị xoá; cache nguồn: bỏ id khỏi `users`. Toast *Removed "RSS". Undo* 10 s | – |
| **Undo bỏ** | không có (`main.js:1047-1055` chỉ Undo di chuyển, đổi cỡ) | `widget_restore` chèn lại cấu hình với `id` **tường minh** bằng id trong thùng rác, rồi `restore_widget` trả mọi thứ đã chuyển. Id đã bị dùng: trả `CONFLICT` và đề nghị khôi phục dưới id mới (đổi tiền tố `@w/<cũ>/` → `@w/<mới>/`). Secret: giữ 10 s trong bộ nhớ trước khi xoá khỏi Credential Manager | như mở lại |
| **Khôi phục backup config** | widget về, dữ liệu không; `settings_restore` ghi thẳng file, không ghim id, không dọn (`settings/`) | tính id tự sinh trước và sau như mọi đường thay cả file (8.3); cặp `(plugin,id)` biến mất → `trash/`. *Config và dữ liệu* (8.8): state `user` `scope:"plugin"` được **gộp** theo 9.4 (bản trong backup gộp vào bản hiện có); state `user` `scope:"widget"` được trả cho id có trong backup mà máy này không còn (hoặc lấy từ `trash/` nếu còn) | như mở lại, `by: "host"` |
| **Đánh số lại id** (bỏ widget không có id, chèn trước nó, đổi trang, sửa tay đảo thứ tự) | **tráo dữ liệu** (V6) | `apply_to_file` ghim id tự sinh sẽ đổi của mọi widget, mọi lần áp (8.3). Sửa tay: watcher so trước/sau; id tự sinh đổi → cảnh báo Diagnostics, **không** dọn gì | không bị tráo |
| **Tắt widget** (`hidden: true`) | không có instance, dữ liệu giữ (`state.rs:329-331`; `settings/`) | như cũ | – |
| **Đổi config** | `refresh "config"` (`main.js:394`) | 5.1.3 | `changed: ["config", …]` |
| **Đổi variant** | tải lại iframe (`main.js:1342-1349, 1368`) | như cũ; state giữ | lần mở mới |
| **Xem trước trong drawer** | không có khung preview riêng: `settings_preview` sửa config của `rt.instances[id]` thật (`settings/`) rồi `reloadWidget` tải lại iframe của chính thẻ (`settings.js:1034-1036`; `main.js:1342-1348`); bản thật ghi cache và storage với option chưa lưu | lớp nháp ở **Rust**: `settings_preview` đặt `Instance.store = Draft` cùng config nháp, và trả cả hai về khi nhận `null`. Lớp nháp là một map phủ theo instance trong `Storage`: ghi `state.*` và `source.put` của mọi khung của instance đó vào lớp phủ, đọc rơi xuống kho thật, sự kiện `glyx:state` của lời ghi nháp chỉ tới khung của instance đó. Trong lúc preview, thẻ `inert` (người dùng không tick, không đánh dấu trên thẻ) và panel của nó bị đóng. Đóng drawer, dù Save hay Cancel: Rust bỏ lớp phủ, shell luôn `reloadWidget` khung đã preview để SDK đọc lại từ kho thật; không bao giờ chuyển một khung đang chạy từ Draft sang Real | vẽ như thật; mọi ghi trong lúc preview (gieo `seen`, `migrate`, hạt giống) biến mất khi đóng drawer |
| **Widget lab, thử cỡ khi Add widget** | `lab~<plugin>~<hash>` ghi khoá chung thật và `@cache/lab~…/` không bao giờ được dọn; `lab_open` thêm vào `rt.lab` mà không chỗ nào gỡ (`bridge.rs:523-571`; `state.rs:235`) | kho riêng **theo instance**: lớp phủ trong bộ nhớ trên state của plugin, không có file; cache nguồn được đọc chung nhưng mục của lab là của riêng nó, cũng chỉ trong bộ nhớ; `lab_open` xoá cả hai khi mở lại (12.3). Bản nháp định `lab/<instance>.json` và lệnh `lab_close`; cả hai không làm, vì nhiều thẻ lab dùng chung một instance | như thật |
| **Cập nhật plugin** | cài đè tại chỗ (`import/mod.rs:693-723`), iframe cũ chạy tiếp (`main.js:381-382`) trong khi panel mở sau đó tải `src` mới (`panel.js:18`) | `discover()` so `manifest.version`; đổi thì shell **tải lại** mọi khung của plugin: thẻ, panel đang mở, khung headless, thẻ lab; SDK chạy `migrate` (5.3.3); `@meta.plugin` = version mới. Khung cũ còn sót mà ghi thì bị `STALE_CODE` (4.4.1) | lần mở mới, có migrate |
| **Đổi tên plugin** | file id cũ mồ côi (`config.rs:453-492`) | `formerly` (4.7): **chép** khoá khai báo từ `data/<cũ>.json` sang file mới (khoá chưa có), cho mọi plugin khai cùng id cũ; xoá file cũ khi mọi plugin đã chép; bỏ `@cache/`, `@w/` của id cũ | dữ liệu cũ dưới id mới |
| **Gỡ plugin** (xoá thư mục) | widget bị chặn "Plugin … is not installed" (`state.rs:332-336`); dữ liệu ở lại | như cũ; Settings đọc `@meta.decl` để hiện nhãn, số đếm; nút *Xuất rồi xoá* cho `user` | – |
| **Chuyển thư mục data** | chép, ghi `location.json`, xoá bản cũ, khởi động lại sau 400 ms (`locations.rs:114-172`; `settings/`); ghi trong lúc đó rơi vào thư mục cũ và `persist` tạo lại nó (`storage.rs:97`) | xả mọi ghi đang gộp, đặt kho `READ_ONLY`, rồi chép. Ghi bị `READ_ONLY` trong 400 ms cuối mất cùng trang; toast báo trước khi chuyển | `READ_ONLY` |
| **Thư mục data đã chọn không còn** | dùng mặc định, cảnh báo, hai bản lệch nhau (`locations.rs:57-71`) | kho `READ_ONLY` cho tới khi người dùng chọn: *Thử lại*, *Dùng thư mục mặc định từ giờ*, *Chạy chỉ đọc*. Nguồn vẫn chạy (cache dựng lại được) | `READ_ONLY` khi ghi state; dải lỗi của host giải thích |
| **Nhập config trên máy khác** | chỉ thay config (`replace_file`, `import/mod.rs:641-651`); rekey id có secret; so cặp `(plugin,id)` rồi xoá dữ liệu widget bị bỏ (`import/mod.rs:366-401, 665-673`), nên một widget không `id` trong mẫu nhận `rss-1` và thừa hưởng `@w/rss-1/` của widget cũ | widget không `id` trong mẫu được gán id tường minh mới, không trùng id đang có hay id trong `trash/` (8.3); cặp biến mất → `trash/`. Gói `.glyx.json` (8.8) mang `user` theo id ổn định, đổi theo bảng `rekey`; gộp theo shape (9.4) | dữ liệu đã nhập, `by: "host"` |
| **Xoá dữ liệu plugin** (Settings) | xoá cả file, tải lại widget (`settings/`; `app-settings.js:402-412`) | ba nút riêng: *Xoá cache*, *Reset* (state), *Xoá hết* (gồm `user`, hỏi kèm số đếm "Xoá 63 từ đã thuộc?") | `by: "host"`, render với default |

---

## 6. Các case

### 6.1 Từng plugin dựng sẵn

Khoá hôm nay → chỗ của nó trong mô hình. "–" là không có.

| Plugin | Khoá / dữ liệu hôm nay | Nguồn | State (scope, kind, shape, giới hạn) | View (phiên) |
|---|---|---|---|---|
| **cleon.vocab** | `known:<language>` (`main.js:183-193`); `daily:<language>/<system>-<level>` (`:241-257`); `voiceHint:<language>` (`:489-492`); `@w/<id>/at:<language>/<system>-<level>` (`:169`); `@w/<id>/seed` (`:715-719`) | gói từ cục bộ: `load` nạp `pack.js` + tệp của cấp (`<script>`), `key: language+system+level`, `keep:"forever"`, `every:"0"`; panel khoá theo cấp đang chọn (`view`) | `known` plugin/user/set; **mới** `learning` plugin/user/set; `daily` plugin/state (key `daily:*`); `voiceHint` plugin/state; `at` widget/state (key `at:*`); `seed` widget/state, default hàm | `revealed`, `reviewing`, `flipped`, `page`, ô tìm của panel, cấp đang chọn trong panel (`:58-65, 575-596`) |
| **glyx.rss** | `hidden`, `opened` (`main.js:322-339`); `@w/<id>/seen` (`:1003`); `seen:<feeds>` (`:1005`); `@cache/<id>/stories` (`:1006`); `layout:<feeds>` cũ | `load` theo feed (`each: feed URL`, `key` rỗng, `keep:"1d"`, `trim` 60 tin) | `hidden`, `opened` plugin/state/map 30d/400; `seen` widget/state/value `{feeds, keys}` băm, khoá mới `seen2`, `legacy` = `@w/<id>/seen` rồi `seen:<feeds>`; **mới** `saved` plugin/user/map, `later` plugin/user/list; `page` widget/state | `fresh`, `marked`, `undo`, `extra`, `showHidden`, vị trí slide/ticker (`:881-888, 518-531`) |
| **glyx.hackernews** | `@cache/<id>/stories` (`main.js:170-183`) | `load` ids + items, `key: feed`, `every:"15m"`, `keep:"1d"`; luôn lấy 30, cắt theo `limit` khi vẽ; `host.reject` khi mọi item lỗi | **mới** `read` plugin/state/map 7d/500; `saved` plugin/user/map. Manifest thêm `"storage": true` (hôm nay chỉ có `net`, `manifest.json:9`) | – |
| **glyx.releases** | `seen` `{repo: tag}` (`main.js:197-238`); `@cache/<id>/releases` (`:351-377`) | `each: repo`, `keep:"7d"`, `every` 1h; 403/429 → `RATE_LIMITED` | `seen` plugin/state/map `keepMax:"date"`, giá trị `{tag, date}`, khoá mới `seen2`, `legacy` = `seen` (chuỗi tag) qua `migrate`; mark-first trong `onData` | – |
| **glyx.markets** | `@cache/<id>/quotes` (`main.js:173-190`) | `each: symbol`, `key: range`, `keep:"1d"`; panel: nguồn `detail` khoá theo `route.params` | – | dải biểu đồ trong panel (`box.dataset`, `:428-468`) |
| **glyx.rates** (data) | `@cache/<id>/view` (`sdk/data-widget.js:293`) | `manifest.source` → nguồn host-chạy-trong-trang, `key` = URL + header đã điền; cache dữ liệu **thô**; `model()` chuyển vào render | – | – |
| **glyx.weather** | `@cache/<id>/forecast` (`main.js:341-374`) | `load` geocode + forecast, `key: place+units`, `every:"30m"`, `keep:"7d"`, `valid`: giờ hiện tại còn trong dự báo | – | – |
| **glyx.clock** | – | `from:"clock"` | – | – |
| **glyx.system** | `@cache/<id>/history` (`main.js:127-142`) | `from:"system"`, chu kỳ theo `refresh:` / manifest (5 s, tối thiểu 2 s), `history: {window:"5m", max:60}` | – | `cpuHistory` 12 mẫu chuyển thành `history.slice(-12)` |
| **glyx.keys** | – (dữ liệu ở `state/keys.json`, `src-tauri/src/state.rs:153`) | `from:"keys"`, `args: since = nửa đêm` | – | – |
| **glyx.monitor** | `history:<url>`, `history:index` (`main.js:2-7, 113-122, 272-280`) | `each: target`, `every:"1m"`, `keep:"1h"`, `shared` (mọi bản cùng url) | `history` plugin/state/map theo url, mỗi mục list 30 lần kiểm; `maxAge:"7d"` thay `history:index`; `` legacy: (c) => c.targets.map((t) => `history:${t.url}`) `` (hàm trả mảng, 4.4), `migrate` dựng map từ `{ [khoá]: list }`; `obsolete: ["history:*"]`; notify trong `onData` khi `runner` | – |
| **glyx.claude-usage** | `@cache/<id>/last` (`main.js:490-497`); `alerts` (`:446-469`) | `from:"aiUsage"`, `revive` lùi cửa sổ đã qua `resetsAt`; `tick:"minute"` cho đếm ngược | `alerts` plugin/state/map, khoá theo cửa sổ+reset | đăng nhập: `host.refresh` mỗi 5 s trong 3 phút (giữ) |
| **glyx.chatgpt-usage** | như Claude (`main.js:360-377`) | như Claude | như Claude | – |
| **glyx.todo** | `todo:<list.trim()>` (`main.js:311-313`) | – | `items` plugin/user/list, `key: todo:${(list \|\| "default").trim()}` (cùng khoá, khai báo trùng), `atOf: (it) => it.at` | đang sửa dòng (`hold`) , Undo toast |
| **glyx.bookmarks** | `config.links` (`manifest.json:15-31`) | – | – (vẫn là config, 6.2) | – |
| **glyx.timer** | `@w/<id>/timer:<mode>` (`main.js:96-117`); khoá chung cũ `timer:<mode>` và `timer:<mode>:moved` (`:100-116`) | `from:"clock"`, `tick: running ? "second" : null` | `timer` widget/state, **không** `maxAge`, key `timer:*` (scope widget nên là `@w/<id>/timer:*`, không chồng khoá chung `timer:*`); `legacy` = khoá chung `timer:<mode>` với luật nhận trong 60 s của `timer:<mode>:moved` giữ ở `migrate`; khoá chung vào `obsolete`; **mới** `stats` widget/user `{day, done}` (khoá mới; `timer` giữ `day`/`done` cho code cũ) | – |
| **glyx.calendar** | – | `from:"clock"`, `tick:"minute"` + mốc ngày | – (sự kiện là config) | `shift` |
| **data widget bên thứ ba** | `@cache/<id>/view` | như Rates | – | – |

### 6.2 Ca biên

**Nguồn tần số cao (Keys 1 s khi gõ, System 5 s).** Không đi qua `claim`/`put`/cache file mỗi giây. Nguồn host: Rust đẩy `source` thẳng vào khung, giữ cache trong bộ nhớ, ghi đĩa mỗi 30 s (System history) hoặc không ghi (Keys đã có file riêng). `status.loading` không bật cho lần đẩy (hôm nay SDK đặt `loading` rồi `ok` mỗi lần chạy, kể cả 1 s, `glyx-sdk.js:65, 74`).

**Đồng hồ treo tường (Timer).** State `timer` giữ `endsAt`/`startedAt` tuyệt đối như hôm nay (`plugins/glyx.timer/main.js:74-78`). Render không phát chuông. Hết giờ được phát hiện ở `onTick` (và `onState` khi khung khác đổi `timer`) bằng một hàm thuần `phaseAt(timer, now)`; chuông và notify ở đó, sau `if (runner)` (một khung). **[có, đợt 6]** `host.alarm.set(id, at, {title, body})`: host giữ hạn trong Rust, notify đúng giờ kể cả khi khung bị nén nhịp hay không có; plugin nghe `onAlarm`. Lúc đó Timer bỏ được `setInterval` 200/500 ms (`main.js:373-377`).

**Dữ liệu người dùng nằm trong config (Bookmarks, Calendar).** Giữ trong config. Link là thứ người dùng muốn chia sẻ cùng dashboard (settings.md §1 S1), backup đã có, render đã thuần. Việc còn lại (**[có, đợt 8]**, 12.8): `config.patch` có phép danh sách (`{ links: { $append: {...} } }`, `{ links: { $removeAt: 3, $expect: { url } } }`) để thôi đọc–sửa–ghi cả mảng (`plugins/glyx.bookmarks/main.js:96-125`), và không xoay backup mỗi lần thả link (gộp backup trong 5 phút). `events` của Calendar cần `"quick": true` nếu panel thêm đếm ngược (`docs/widget-architecture.md:374`; bị chặn ở `bridge.rs:263`). Câu hỏi mở 13.4.

**Danh sách lớn gần quota.** RSS: `seen` giữ các **băm 8 byte** của `link` (base64url, 11 ký tự) thay vì URL đầy đủ; 400 mục ≈ 6 KB thay vì 14–45 KB. `stories` ra khỏi file data (sang `cache/`, một mục mỗi bộ feed thay vì mỗi widget). `seen:<feeds>` chỉ còn được đọc một lần làm `legacy`, rồi bị quét: bản mới gieo `seen` từ `data` của nguồn chung khi mọi feed đã về (mọi tin hiện có coi như đã thấy). Ước tính `glyx.rss.json` từ 625 KB xuống dưới 60 KB.

**Hai widget khác config, chung state plugin.** Hai To-do `list: Việc nhà` và `list: Công việc`: `key(config)` khác nên hai khoá khác, mỗi khoá phát riêng. Hai RSS khác bộ feed: chung `hidden`/`opened` (đúng ý: ẩn một tin ở mọi nơi), khác nguồn. Vocab Anh B1 và Anh A2: chung `known:en` (từ đã thuộc theo ngôn ngữ), khác `daily:en/cefr-b1` và `daily:en/cefr-a2`. Vocab Anh và Trung: `known:en` và `known:zh`.

**Mở app lần đầu, offline, không cache.** Không có `data/`, không có `cache/`. State: default. Nguồn: `EMPTY` → `claim` → `skip` với `OFFLINE` (shell đã báo `net_state`, 5.2.3) → render `{data: null, status.error.code: "OFFLINE"}`; dải lỗi "Không có mạng. Glyx thử lại khi có mạng." `online` → `resume` → tải. Widget không nguồn (Clock, To-do, Calendar, Timer) chạy đủ.

**Đổi `list` của To-do.** Khoá cũ `todo:Việc nhà` không mất. Settings › Data liệt kê nó dưới "To-do · Việc nhà · 5 việc · không widget nào dùng" với *Đổi thành Công việc* (gộp `list` theo id) và *Xoá*. Host biết "không widget nào dùng" vì SDK báo khoá đã tính của mọi state khai báo (8.4, `state.keys`); khoá chưa ai báo từ khi nâng cấp thì hiện "chưa rõ", không phải "không dùng" (8.7). Hôm nay khoá cũ mồ côi im lặng.

**Hai khung, một panel: thẻ Vocab và panel của nó cùng đánh dấu.** Cả hai gửi `ops add/remove` tới host; Mutex xếp thứ tự; cả hai nhận `state` với `rev` cuối. Không còn `pending`, `saving`, `readKnown`, `catchUp` (`packages/cleon.vocab/main.js:174-226, 768-784`).

**RSS "N tin mới" qua nhiều lần làm mới và khởi động lại.** Giữ đúng nghĩa hôm nay: "mới" là mới **kể từ lần tải trước**. Hôm nay mỗi lần tải ghi mọi khoá hiện có vào `seen` (`plugins/glyx.rss/main.js:1001-1003`); tin chưa bấm thì vẫn chấm "mới" trong phiên (`fresh`), bấm nút `fresh` chỉ chuyển chúng sang `marked` giữ chấm tới lần tải sau (`main.js:914-919, 996`), và sau khi khởi động lại thì không còn gì mới. `seen` cũng gieo lại khi bộ feed đổi (`mine.feeds === feedsKey`, `main.js:994`). Bản mới: `seen` (widget/state/value) là `{feeds: hash(bộ feed), keys: [băm…]}`; trong `onData` khi `complete` (mọi feed đã về, 4.5), view `fresh` thêm các khoá không có trong `seen.value` đọc **trước** lần ghi, rồi `seen.set({feeds, keys: currentKeys})`. `seen` chưa có, hoặc `feeds` khác bộ feed hiện tại: chỉ gieo, không gì là mới. `fresh` và `marked` vẫn là view của phiên.

**Ghi state theo dữ liệu (Releases đánh dấu repo mới thấy).** `onData({data, state})`: với mỗi repo chưa có trong `seen`, `patch` tag mới nhất. `keepMax:"date"` bảo đảm không lùi. Chạy ở mọi khung nhưng idempotent.

**Thời gian trôi mà dữ liệu đứng (tuổi "35m", đếm ngược).** `tick:"minute"`; render thấy `changed: ["now"]` và chỉ sửa ô tuổi. Plugin vẫn được sửa DOM trực tiếp như hôm nay (`plugins/glyx.hackernews/main.js:187-189`).

**Render cần đo DOM.** HN `fitTitles`, RSS `fitPages`, Markets `roomy` đo sau khi vẽ (`plugins/glyx.hackernews/main.js:98-115`; `plugins/glyx.rss/main.js:489-511, 811-855`). Render vẫn sửa DOM thật nên đo được. `changed` có `"size"`, `"theme"` khi cỡ/theme đổi mà dữ liệu không đổi.

**Quota đầy giữa chừng.** Ghi `user` lỗi `QUOTA_EXCEEDED`: SDK lùi bản cục bộ, dải lỗi "Bộ nhớ của To-do đã đầy (1 MB). Mở Settings › Data." với nút mở thẳng dòng của plugin. Không còn nuốt lỗi.

**Panel ghi config.** Markets "Add" gọi `config.patch` (`plugins/glyx.markets/main.js:384-388`). Không đổi: config không phải state. Shell lưu, thẻ nhận `refresh "config"`, nguồn `each` chỉ lấy mã mới.

---

## 7. Ví dụ thực tế

Mỗi ví dụ là phần dữ liệu đầy đủ của plugin. Hàm vẽ DOM có sẵn (`drawList`, `drawCard`…) giữ nguyên và chỉ được nhắc tên. Số dòng "trước" đếm trên code hiện tại.

### 7.1 RSS: đã lưu, đọc sau, đã ẩn

```js
// plugins/glyx.rss/main.js (phần dữ liệu)
const KEY = (it) => it.link || it.title || "(untitled)";
const short = (k) => host.hash(k, 8);             // băm 8 byte, base64url: 11 ký tự
const SEEN_MAX = 400;
const feedsKey = (c) => resolveFeeds(c).map((f) => f.url).join(" ");
// View của phiên, như hôm nay (main.js:881-888): tin mới chưa bấm, tin đã bấm "mới" giữ chấm tới lần tải sau.
const view = { fresh: new Set(), marked: new Set(), dragging: false };

const w = host.widget({
  source: {
    // `key` để mặc định: với `each` là rỗng, nên đổi mute/limit/pages/showImages không tải lại (4.3.2).
    each: (cfg) => resolveFeeds(cfg).map((f) => ({ key: f.url })),
    async load({ part, fetch }) {
      const r = await fetch(part.key, { cacheTtl: "10m" });
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      const feed = parseFeed(r.text);                       // DOMParser: chạy trong trang
      // Tên nguồn chọn khi vẽ (allItems), để cache của một URL không phụ thuộc config.
      return feed.items.map((it) => ({ ...it, date: +it.date || null, feedName: feed.name || null }));
    },
    every: "10m",
    keep: "1d",
    trim: (items) => items.slice(0, 60),
  },
  state: {
    saved:  { default: {}, atOf: (v) => v?.at ?? null },  // map: key -> {title, link, source, at}
    later:  { default: [] },                                // list: {id, title, link, read}
    hidden: { default: {}, atOf: (ms) => ms },              // map key -> ms, 30d / 400 trong manifest
    opened: { default: {}, atOf: (ms) => ms },
    // Đổi hình (URL đầy đủ → băm) nên ở khoá mới @w/<id>/seen2 (5.3.3); khoá cũ để yên cho bản Glyx cũ.
    // Đọc một lần: @w/<id>/seen ({feeds, keys}) của chính bản này, không có thì khoá chung cũ seen:<feeds>.
    seen:   { key: () => "seen2", default: null, version: 2,
              legacy: ["@w/{id}/seen", (c) => `seen:${feedsKey(c)}`],
              migrate: (old, _from, { config }) => {
                const keys = Array.isArray(old) ? old : old?.feeds === feedsKey(config) ? old.keys : null;
                return Array.isArray(keys) ? { feeds: host.hash(feedsKey(config), 8), keys: keys.map(short) } : null;
              } },
    page:   { default: 0 },
  },
  tick: "minute",
  hold: () => view.dragging,

  // "Mới" là mới kể từ lần tải trước, như hôm nay (main.js:990-1003). Gieo khi mọi feed đã về.
  onData({ data, config, state, complete, mode }) {
    if (!complete || mode === "panel") return;             // một lần cho mỗi bản: thẻ hoặc khung headless
    const feeds = host.hash(feedsKey(config), 8);
    const keys = prepare(allItems(data, config), config).map((it) => short(KEY(it)));
    const before = state.seen.value?.feeds === feeds ? state.seen.value.keys : null;   // đọc trước khi ghi
    view.marked.clear();
    if (before) {
      const old = new Set(before);
      for (const k of keys) if (!old.has(k)) view.fresh.add(k);
    }
    const now = new Set(keys);
    state.seen.set({ feeds, keys: [...keys, ...(before || []).filter((k) => !now.has(k))].slice(0, SEEN_MAX) });
  },

  render({ data, status, config, state, size, changed, now }) {
    if (changed.length === 1 && changed[0] === "state.opened") return markOpened(state.opened.value);
    if (changed.length === 1 && changed[0] === "now") return updateAges(now);
    const items = prepare(allItems(data, config), config, state);   // sắp, bỏ chữ tắt tiếng, gộp trùng: thuần
    drawList(items, { page: state.page.value, fresh: view.fresh, marked: view.marked, saved: state.saved.value, size, now });
    host.actions.update("fresh", { hidden: !view.fresh.size, badge: view.fresh.size || null });
    const failed = Object.values(status.parts || {}).filter((p) => p.error).length;
    showNotice(data && failed ? T("feedsFailed", { n: failed }) : null);   // "2 feed lỗi" (PARTIAL, 4.2)
  },

  glance: ({ data, config }) => glanceOf(allItems(data, config), view.fresh),
});

/** Tin của mọi feed đang cấu hình; feed tự gõ mang tên của nó, báo trong catalog mang tên catalog (main.js:963-964). */
function allItems(data, config) {
  if (!data) return [];
  const custom = !config.source || config.source === "feeds";
  return resolveFeeds(config).flatMap((f) =>
    (data[f.url] || []).map((it) => ({ ...it, source: custom && it.feedName ? it.feedName : f.name })));
}

host.items.on("hide",   (k) => w.state.hidden.patch({ [k]: Date.now() }));
host.items.on("unhide", (k) => w.state.hidden.patch({ [k]: null }));
// items.on chỉ nhận data-item (glyx-sdk.js:470); tin lấy lại từ dữ liệu đang vẽ.
const byKey = (k) => allItems(w.data, w.config).find((it) => KEY(it) === k);
host.items.on("save", (k) => {
  const it = byKey(k);
  if (it) w.state.saved.patch({ [k]: { title: it.title, link: it.link, source: it.source, at: Date.now() } });
});
host.items.on("unsave", (k) => w.state.saved.patch({ [k]: null }));
host.items.on("later", (k) => {
  const it = byKey(k);
  // id đã có thì insert không làm gì (4.4), nên bấm hai lần không nhân đôi.
  if (it) w.state.later.ops([{ op: "insert", item: { id: short(k), title: it.title, link: it.link }, at: "start" }]);
});
host.actions.on("fresh", () => {
  for (const k of view.fresh) view.marked.add(k);
  view.fresh.clear();
  w.state.page.set(0);
});
host.actions.on("page",  (to) => w.state.page.set(Math.max(0, w.state.page.value + (to === "prev" ? -1 : 1))));
document.addEventListener("click", (e) => {
  const k = e.target.closest("[data-item]")?.dataset.item;
  if (k && e.target.closest("a")) w.state.opened.patch({ [k]: Date.now() });
});
```

Manifest thêm khối `state` ở 4.7 và hai `itemActions` `save`, `later`.

| Mất đi | Dòng hôm nay |
|---|---|
| `KEEP_MS`, `KEEP_MAX`, `loadMarks`, `saveMarks`, `storage.onChange` | `main.js:322-349` (28) |
| `CACHE_MAX`, `started`, `drawCached`, hồi sinh `Date` | `main.js:927-936` (10) |
| `allSettled`, gom `failed`, ném khi mọi feed lỗi, `notice` | `main.js:958-972, 1008-1011` (19) |
| đọc/ghi `seen` hai nơi, `seen:<feeds>` dài quá 128 byte | `main.js:990-1006` (17) |
| `.catch(() => {})` nuốt `QUOTA_EXCEEDED` | 6 chỗ |

Khoảng 75 dòng mất, khoảng 55 dòng mới, và có thêm hai tính năng (đã lưu, đọc sau) được backup. Đổi `mute` không tải lại feed. Năm widget cùng báo một bộ feed tải một lần.

### 7.2 Vocab: đã thuộc, đang học, hạt giống xáo

```js
// packages/cleon.vocab/main.js (phần dữ liệu)
// Hệ cấp của mỗi ngôn ngữ: khớp "system" trong packs/<lang>/pack.js và tên option trong manifest (cefr, hsk, jlpt).
// Script dựng gói kiểm bảng này khi thêm ngôn ngữ, vì khoá phải tính được từ config mà không nạp gói.
const SYSTEM = { en: "cefr", zh: "hsk", ja: "jlpt" };
const lang = (c) => c.language || "en";
/** Đúng levelKey() hôm nay (main.js:87): "en/cefr-b1". Option cấp luôn có giá trị (default trong manifest). */
const levelOf = (c, level) => `${lang(c)}/${SYSTEM[lang(c)]}-${level ?? c[SYSTEM[lang(c)]]}`;
// View của phiên: cấp đang xem trong panel (main.js:575-596), thời điểm thẻ đổi lần cuối.
let panelLevel = null;
let lastMove = Date.now();

const w = host.widget({
  view: () => panelLevel,
  source: {
    key: (c, { view }) => levelOf(c, view),          // "en/cefr-b1"; panel chọn cấp khác thì khoá khác
    async load({ config, view }) {                   // <script> cục bộ, không fetch
      const pack = await loadPack(lang(config));     // packs/<lang>/pack.js
      const level = pack.levels.find((l) => l.id === (view ?? config[pack.system])) || pack.levels[0];
      return { pack, level, words: await loadLevel(pack, level) };   // packs/<lang>/<system>-<level>.js
    },
    every: "0",
    keep: "forever",
  },
  state: {
    known:    { key: (c) => `known:${lang(c)}`, default: [] },       // chung mọi cấp của ngôn ngữ (main.js:184)
    learning: { key: (c) => `learning:${lang(c)}`, default: [] },
    daily:    { key: (c) => `daily:${levelOf(c)}`, default: null },  // plugin/state (main.js:242)
    at:       { key: (c) => `at:${levelOf(c)}`, default: null },     // widget/state: @w/<id>/at:en/cefr-b1 (main.js:169)
    seed:     { default: () => (Math.random() * 2 ** 32) >>> 0 },     // widget/state: tạo một lần (main.js:717)
  },
  tick: "minute",

  // Từ của ngày có sẵn ngay khi gói về. rollDaily dùng update(), nên nhiều khung cùng chạy vẫn ra một từ.
  onData: ({ data, state }) => rollDaily(data, state, new Date()),

  // Việc theo giờ, đúng một khung (main.js:775-784): qua ngày thì chọn từ mới, tự xoay thẻ theo `rotate`.
  async onTick({ now, data, state, config, variant, runner }) {
    if (!runner || !data) return;
    await rollDaily(data, state, now);
    const every = { "5m": 5, "15m": 15, "1h": 60 }[config.rotate];
    if (variant === "card" && every && now - lastMove >= every * 60000 - 5000) move(1);
  },

  render({ data, state, config, variant, mode }) {
    if (!data) return drawSkeleton();
    const { pack, level, words } = data;
    const renamed = (id) => pack.renamed?.[id] ?? id;             // áp khi đọc, như main.js:181
    const known = new Set(state.known.value.map(renamed));
    if (mode === "panel") return drawPanel(pack, level, words, known, new Set(state.learning.value.map(renamed)));
    if (variant === "daily") return drawDaily(words, state.daily.value, known);
    const ids = words.map((x) => x.id);
    const order = config.order === "shuffle" ? shuffled(ids, state.seed.value ^ hash(levelOf(config))) : ids;   // main.js:132
    drawCard(words, order, known, renamed(state.at.value));
  },

  // Biến thể grid, như main.js:510-512; thẻ thì hiện từ đang xem như hôm nay. `text` tối đa 4 ký tự.
  glance: ({ data, state }) => {
    if (!data) return null;
    const known = new Set(state.known.value);
    const n = data.words.filter((x) => known.has(x.id)).length;
    return { emoji: "📖", text: data.level.label.replace(/\s/g, "").slice(0, 4), sub: T("known", { n }),
             progress: data.words.length ? Math.round((n / data.words.length) * 100) : 0 };
  },
});

/** Giữ từ của hôm nay; qua ngày thì chọn từ kế tiếp chưa thuộc và đẩy từ cũ vào `past` (main.js:240-257). */
function rollDaily({ words }, state, now) {
  return state.daily.update((d) => (d?.day === today(now) && words.some((x) => x.id === d.id) ? d : nextDaily(d, words, state.known.value, now)));
}
function toggleKnown(id, on) {
  w.state.known.ops([{ op: on ? "add" : "remove", values: [id] }]);
  if (on) w.state.learning.ops([{ op: "remove", values: [id] }]);
}
const toggleLearning = (id, on) => w.state.learning.ops([{ op: on ? "add" : "remove", values: [id] }]);
function move(dir) {
  lastMove = Date.now();
  w.state.at.set(nextId(dir));
}
/** Bộ chọn cấp trong panel: nguồn đổi khoá theo view, thẻ không bị ảnh hưởng. */
function pickLevel(id) {
  panelLevel = id;
  w.invalidate("view");
}
```

Manifest: khối `state` của Vocab ở 4.7.

**Code thật (đợt 8, 12.8)** khác phác thảo trên: gói từ không là nguồn mà nạp bằng `<script>` khi options đổi (`loadFor`, rồi `invalidate("pack")`); không có `learning`; có `voiceHint` (đợt 2); từ của ngày lăn và lưu trong `glance` (chạy cả ở khung headless) và `onTick` của runner; panel đổi cấp tự nạp cấp đó, không qua `view`.

| Mất đi | Dòng hôm nay |
|---|---|
| `pending`, `saving`, `flushKnown`, `readKnown`, `storedKnown` | `main.js:174-200, 219-226` (35) |
| dò lại ở `pointerenter`, `onPanelResult`, tick, refresh 10 phút để bắt ghi của panel | `main.js:731, 768-784` (~20); `manifest.json:10` (`refresh`) bỏ được |
| `storage.onChange` re-roll `daily` | `main.js:755` |
| toast `QUOTA_EXCEEDED` tự viết | `main.js:195-196` (SDK báo) |

Settings › Data hiện "Vocabulary · Từ đã thuộc · English · 63 từ đã thuộc" nhờ `count`. Khoá `known:en`, `daily:en/cefr-b1`, `@w/<id>/at:en/cefr-b1`, `@w/<id>/seed` đúng là khoá hôm nay, nên không chép dữ liệu nào. Số này là cỡ của tập lưu (có thể gồm id đã bỏ khỏi gói); muốn đếm đúng theo gói thì plugin trả `count` qua glance hoặc một API `host.widget({ summary })` sau này (câu hỏi 13.6).

### 7.3 Weather: một nguồn đơn giản

```js
// plugins/glyx.weather/main.js (phần dữ liệu)
let drawnKey = null;                                             // giữ: khoá giờ của lần vẽ trước (view)

host.widget({
  source: {
    key: (c) => [c.location || null, c.latitude ?? null, c.longitude ?? null, c.units || "celsius"],
    async load({ config, fetchJson }) {
      const place = await locate(config, fetchJson);             // geocode, cacheTtl 7d; nhận fetchJson của ctx (4.3)
      const imperial = config.units === "fahrenheit";
      const w = await fetchJson(`https://api.open-meteo.com/v1/forecast?${query(place, imperial)}`, { cacheTtl: "15m" });
      return { place, imperial, w };
    },
    every: "30m",
    keep: "7d",
    valid: ({ w }, { now }) => { const n = nowIn(w, now); return n.hour >= 0 && n.hour < w.hourly.time.length - 1; },
  },
  tick: "minute",
  render({ data, status, now, changed }) {
    if (!data) return drawSkeleton(status);
    const key = nowIn(data.w, now).key;
    if (changed.length === 1 && changed[0] === "now" && key === drawnKey) return;
    drawnKey = key;
    draw(data, now);                                             // draw() hiện có, nhận now thay vì Date.now()
  },
  glance: ({ data, now }) => data && glanceOf(data, now),       // tách khỏi draw (main.js:450-455)
});
```

| Mất đi | Dòng hôm nay |
|---|---|
| `last`, đọc `cache` lúc `init`, `cache.set`, `try/catch` ghép câu "Showing the data of" | `main.js:338-374` (37 → 20) |
| `onTick("minute")` riêng | `main.js:378-380` |
| `draw()` từ chối dự báo hết hạn | `main.js:385-387` thành `valid` |

Đổi nhỏ trong code còn lại: `nowIn(w)` (`main.js:158-160`, đọc `Date.now()`) nhận thêm `now`; `draw()` nhận `now`; `locate()`/`geocode()` (`main.js:117-121`, gọi `host.fetchJson` toàn cục) nhận `fetchJson` qua tham số để mang `fresh` và `signal` của lần chạy. `drawnKey` vẫn là biến của trang (view), không còn là dữ liệu.

Đổi thành phố trong Settings rồi đổi lại: dự báo cũ vẽ ngay, vì mục của khoá cũ còn trong cache tới khi quá `keep` (không cần `remember`, 4.3).

### 7.4 To-do: chỉ có state, không nguồn

```js
// plugins/glyx.todo/main.js (phần dữ liệu)
let drawnDay = null;                                // view: ngày của lần vẽ trước, cho "N hôm nay" (main.js:267-271, 290-293)

const w = host.widget({
  state: {
    // Đúng khoá hôm nay, kể cả trim (main.js:312). list, user; manifest: "key": "todo:*".
    items: { key: (c) => `todo:${(c.list || "default").trim()}`, default: [], atOf: (it) => it.at ?? null },
  },
  tick: "minute",                                   // "5m" ở cuối dòng
  hold: () => document.activeElement?.isContentEditable,
  render({ state, config, changed, now }) {
    if (changed.length === 1 && changed[0] === "now" && dayOf(now) === drawnDay) return updateAges(now);
    drawnDay = dayOf(now);                          // qua ngày: vẽ lại cả danh sách
    drawList(state.items.value, config, now);
  },
  glance: ({ state }) => ({ text: String(state.items.value.filter((i) => !i.done).length), emoji: "✅" }),
});

const items = () => w.state.items;
// Việc mới vào cuối danh sách như hôm nay (main.js:173).
const add = (text) => items().ops([{ op: "insert", item: { id: uid(), text, done: false, at: Date.now() }, at: "end" }]);
const toggle = (id, done) => items().ops([{ op: "update", id, patch: { done, doneAt: done ? Date.now() : null } }]);
const edit = (id, text) => items().ops([{ op: "update", id, patch: { text } }]);
async function remove(ids) {
  const before = items().value;
  await items().ops([{ op: "remove", ids }]);
  if (await host.toast(T("removed", { n: ids.length }), { action: T("undo") })) {
    // Undo: chèn lại đúng chỗ cũ, theo id đứng trước nó.
    const ops = before.flatMap((it, i) => (ids.includes(it.id) ? [{ op: "insert", item: it, at: i === 0 ? "start" : { after: before[i - 1].id } }] : []));
    items().ops(ops);
  }
}
```

| Mất đi | Dòng hôm nay |
|---|---|
| `queue`, `change(fn)`, `reload`, `if (!editing())` | `main.js:65-87` (23) |
| `storage.onChange` + `pointerenter` để theo kịp widget khác | `main.js:297-302` |
| Undo theo vị trí (`index`) dễ lệch khi bản khác vừa thêm | `main.js:141-154` thành chèn theo `after` |

**Code thật (đợt 8, 12.8)** như trên, khác: `glance` cũng có `sub` (việc kế) và `progress`; `hold` là `editing`; `render` chỉ sửa tuổi khi chỉ có `"now"` (qua ngày thì vẽ lại cả), chỉ chia lại cột khi chỉ có `size`; Undo theo `after` đã có từ đợt 2; lời ghi bị từ chối do SDK báo trên dải lỗi, To-do không tự `setStatus`.

`toggle` gửi `doneAt: null`: trong `update`, `patch` là Merge Patch nông nên `null` xoá trường `doneAt` (4.4).

Hai To-do cùng `list` tick cùng lúc không mất cập nhật. Việc To-do có trong backup và gói xuất.

**Đợt 2, trước `host.widget`.** To-do chuyển sang `host.state` mà giữ nguyên phần vẽ và `onRefresh`:

```js
// plugins/glyx.todo/main.js, đợt 2 (mục 12): chỉ host.state
let items = null;
async function open(cfg) {
  items?.close();                                   // khoá đổi (đổi list): handle mới cho khoá mới
  items = await host.state("items", { key: `todo:${(cfg.list || "default").trim()}` });   // đã load xong
  items.onChange(() => { if (!editing()) render(); });   // mọi khung, kể cả panel và thẻ của nó
  render();
}
host.onRefresh(async (reason) => { if (reason === "init" || reason === "config") await open(await host.config()); });
const add = (text) => items.ops([{ op: "insert", item: { id: uid(), text, done: false, at: Date.now() } }]);
```

`queue` và `change(fn)` mất ngay ở đợt 2; `hold`, `changed` và tick đến ở đợt 3.

### 7.5 System: nguồn do host cung cấp

```js
// plugins/glyx.system/main.js (phần dữ liệu)
host.widget({
  // Không đặt `every`: chu kỳ theo `refresh:` của bản (2 s, 10 s…) hoặc manifest (5 s, tối thiểu 2 s).
  source: { from: "system", args: () => ({ history: { window: "5m", max: 60 } }) },
  icons: { cpu: CPU_SVG, ram: RAM_SVG },                 // SDK nạp host.label.svg một lần (main.js:155-156)
  // Cảnh báo CPU/RAM/đĩa chạy theo dữ liệu, cả khi widget ở trang khác (render bị bỏ khi headless).
  // Mỗi bản một lần (thẻ hoặc headless), như presence() hôm nay chạy mỗi refresh (main.js:255).
  onData({ data, mode }) {
    if (mode !== "panel") host.setPresence(...presenceOf(data.history, data.now));   // thuần theo history
  },
  render({ data, config, size }) {
    if (!data) return drawSkeleton();
    draw(data.now, data.history, config, size);          // draw() hiện có
  },
  glance: ({ data, config, icons }) => data && labelsOf(data.now, data.history.slice(-12), config, icons),   // 3 kênh, đồng bộ
});
```

| Mất đi | Dòng hôm nay |
|---|---|
| `cpuHistory`, `history`, `restored`, `remember`, ghi cache mỗi 30 s | `main.js:122-142` (21) |
| `Promise.all([host.system(), host.config(), restored])` | `main.js:208` |
| `icons.cpu ??= await host.label.svg(…)` trong `updateLabels` | `main.js:155-156` thành `def.icons` |

Host giữ một vòng đệm chung: hai widget System không còn làm CPU% lệch nhau (`src-tauri/src/svc/system.rs:27-30`). Lịch sử không phụ thuộc widget có đang hiện hay không. Hàm `glance` được tính từ dữ liệu host đẩy tới khung headless khi widget nằm ở trang khác.

### 7.6 Widget tối thiểu của bên thứ ba: "Câu nói hay"

Một plugin đủ dùng, có nguồn, một state `user` có nhãn và đếm, không viết dòng cache hay lỗi nào.

```json
{
  "id": "acme.quotes",
  "name": "Quotes",
  "version": "1.0.0",
  "apiVersion": 2,
  "entry": "index.html",
  "permissions": { "net": ["api.quotable.io"], "storage": true },
  "refresh": { "default": "1h", "min": "10m" },
  "size": { "shapes": ["6x2", "6x4", "12x4"], "default": "6x4" },
  "config": { "tag": { "type": "string", "default": "", "label": "Topic" } },
  "itemActions": { "fav": { "label": "Favourite" } },
  "state": {
    "favs": { "scope": "plugin", "kind": "user", "shape": "list", "max": 500,
              "label": { "en": "Favourite quotes", "vi": "Câu yêu thích" }, "count": { "en": "{n} favourites", "vi": "{n} câu yêu thích" } }
  }
}
```

```html
<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-sdk.js"></script>
<blockquote data-part="hero" data-item id="q"></blockquote>
<p data-part="footer" id="by"></p>
<script>
const w = host.widget({
  source: {
    key: (c) => c.tag || "",
    load: ({ config, fetchJson }) => fetchJson(`https://api.quotable.io/random${config.tag ? `?tags=${encodeURIComponent(config.tag)}` : ""}`),
    keep: "7d",
  },
  render({ data, status, state }) {
    q.textContent = data ? data.content : status.error ? "–" : "…";
    q.dataset.item = data?._id || "";
    const fav = data && state.favs.value.some((f) => f.id === data._id);
    by.textContent = data ? `${data.author}${fav ? " ★" : ""}` : "";
  },
  glance: ({ data }) => data && { emoji: "💬", sub: data.author, tooltip: data.content },   // text tối đa 4 ký tự: để trống
});
host.items.on("fav", () => {
  const d = w.data;   // dữ liệu đang vẽ
  // Câu đã có thì insert không làm gì (4.4): bấm hai lần không nhân đôi.
  if (d) w.state.favs.ops([{ op: "insert", item: { id: d._id, text: d.content, by: d.author }, at: "start" }]);
});
</script>
```

Không có `onRefresh`, `cache.get`, `cache.set`, `storage.get`, `storage.set`, `setStatus`. Mở app offline thì câu của lần trước hiện ngay, chấm đỏ, dải lỗi do host viết. Câu yêu thích có trong backup, Settings ghi "Quotes · Câu yêu thích · 12 câu yêu thích".

---

## 8. Host

### 8.1 Trên đĩa

```
<data_root>\
├── data\
│   ├── <plugin>\             user + state + khoá cũ chưa khai báo + @meta + @at, mỗi khoá một file (16 MB, 5.3.7)
│   ├── cache\                [mới]
│   │   └── <plugin>.json     cache nguồn + kind cache + @cache/<id>/ cũ          (4 MB, tự dọn)
│   ├── trash\                [mới]
│   │   └── <plugin>.json     { "<id>": { at, keys: {…} } } của widget đã bỏ        (7 ngày)
│   └── overlay.json           (không đổi)
├── data.bak-<ts>\             [mới] bản chép data\ một lần trước định dạng mới (9.5)
├── plugins\, claude-status\   (không đổi)
└── state\ …                   (không đổi; prefs.json, keys.json của Typing, alarms.json, backups.json)

<config_dir>\backup\
├── glyx-<ts>.yml              (không đổi, settings/)
└── data\                      [mới]
    └── <ts>.<máy>.json        bản chụp kind user của một máy, cùng stamp với bản yml ghi cùng lúc (8.8)
```

Chỉ mục của bản chụp (rev của từng khoá lúc chụp lần cuối, để biết có gì đổi) nằm ở `state\backups.json` của thư mục dữ liệu, riêng từng máy (12.4).

`cache\` và `trash\` nằm **trong** `data\`, không cạnh nó (`svc/storage/mod.rs`, `Doc::dir`): thư mục data có thể là thư mục người dùng chia sẻ (Settings › Folders), nơi một `cache\` hay `trash\` ngang hàng có thể là của ai khác, và chuyển thư mục chỉ chép rồi xoá đúng những gì `DATA_ITEMS` kể. Không có thư mục `lab\`: kho của Widget lab là lớp phủ trong bộ nhớ, không bao giờ xuống đĩa (12.3).

Khi thư mục data được đồng bộ giữa hai máy (5.3.9), trong `data\<plugin>\` còn có thể có `<tên>.merged` (bản xung đột của client đồng bộ, đã gộp vào file thật) và `<tên>.unmerged` (bản của máy kia khi hai bản không gộp được). Cả hai không kết thúc bằng `.json` nên không lần liệt kê nào coi là file của kho; Glyx giữ lại và không bao giờ xoá, người dùng tự dọn. `_meta.json`, các file chung và file riêng của khoá được theo dõi (cỡ, thời điểm sửa) để thấy máy kia ghi gì; mảnh `<tên>~<hash>.json` đặt tên theo nội dung nên không cần.

Bản chụp dữ liệu nằm trong thư mục con `backup\data\`, tên không bắt đầu bằng `glyx`, nên `backup_files` (`settings/`, liệt kê mọi tệp `glyx*` làm config khôi phục được), `prune_backups` (`settings/`, giữ 10 tệp `glyx-*`) và `old_backups` (`settings/`) không thấy chúng. Nếu không, Restore một `.data.json` sẽ qua được `config::parse` (`Config` là `#[serde(default)]`, bỏ qua trường lạ, `config.rs:17-24, 311-329`) thành một dashboard rỗng và ghi đè glyx.yml.

`DATA_ITEMS` của `locations.rs` vẫn là `["data", "state", "claude-status", "plugins"]`: `cache` và `trash` đi theo vì nằm trong `data\`. `data.bak-*` không nằm trong danh sách cố định nên ở lại thư mục cũ; Settings liệt kê nó ở *Folders* với nút dọn.

`@meta` trong `data/<plugin>.json`:

```json
"@meta": {
  "format": 2,
  "epoch": "k3v9q2",
  "plugin": "1.4.0",
  "decl": { "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "label": {"en": "Known words", "vi": "Từ đã thuộc"}, "count": {"en": "{n} words known", "vi": "{n} từ đã thuộc"} } },
  "v":   { "known:en": 1 },
  "rev": { "known:en": 18, "hidden": 902, "daily:en/cefr-a1": 4 },
  "seen": { "known:en": { "instance": "vocab-1", "at": 1761900000000 } },
  "migrated": { "@w/*/seen2": ["rss-1", "rss-2"] }
}
```

`rev` nằm trong file để `cas` đúng sau khi khởi động lại, và **không bao giờ giảm**: rev của một khoá đã xoá vẫn ở lại (`daily:en/cefr-a1` ở trên), xoá cả file giữ `@meta` hoặc đổi `epoch` (4.4.1). `format` vắng nghĩa là file của host cũ. `seen` là khoá mà SDK báo đang dùng (8.4, `state.keys`), `migrated` là các bản đã có giá trị cho một state có `legacy` (4.7, `obsolete`). `@meta`, `@at/…` không tính vào cỡ hiện cho người dùng nhưng tính vào quota.

### 8.2 `svc/storage/`

Giữ `Storage` một `Mutex` cho mọi plugin như hôm nay; thêm loại file và phép ghi.

```rust
pub enum Kind { User, State, Cache }             // từ manifest.state, hoặc @meta.decl khi plugin đã gỡ
pub enum Shape { Value, Map, Set, List }

pub struct Decl { scope: Scope, kind: Kind, shape: Shape, key: Option<String>, max_age: Option<Duration>, max: Option<usize>, keep_max: Option<String>, version: u32 }

pub enum Op {                                     // state.ops
    Add(Vec<Value>), Remove(Vec<Value>),          // Set
    Insert { item: Value, at: At }, Update { id: String, patch: Value }, RemoveIds(Vec<String>), Move { id: String, to: At },  // List
}

pub struct Written { pub rev: u64, pub value: Value }

impl Storage {
    pub fn load(&self, plugin: &str, keys: &[(String, &Decl)]) -> Vec<(Value, u32 /*v*/, u64 /*rev*/)>;
    pub fn put(&self, plugin: &str, key: &str, decl: &Decl, value: Value, v: Option<u32>) -> CallResult<Written>;
    pub fn patch(&self, plugin: &str, key: &str, decl: &Decl, patch: &Value) -> CallResult<Written>;   // RFC 7386 + map/keepMax
    pub fn ops(&self, plugin: &str, key: &str, decl: &Decl, ops: &[Op]) -> CallResult<Written>;
    pub fn cas(&self, plugin: &str, key: &str, decl: &Decl, rev: u64, value: Value, v: Option<u32>) -> CallResult<Written>; // CONFLICT
    pub fn sweep(&self, plugin: &str, decls: &[(String, Decl)]) -> Vec<String>;   // cắt maxAge/max, trả khoá đã đổi
    pub fn trash_widget(&self, plugin: &str, id: &str) -> CallResult<()>;         // thay delete_widget
    pub fn restore_widget(&self, plugin: &str, id: &str, as_id: &str) -> CallResult<bool>;   // as_id ≠ id: đổi tiền tố
    pub fn copy_widget(&self, plugin: &str, from: &str, to: &str, names: &[String]) -> CallResult<()>;  // Nhân đôi
    pub fn clear(&self, plugin: &str, what: Clear) -> CallResult<()>;            // giữ @meta; rev các khoá xoá +1
    pub fn usage(&self, plugin: &str) -> Usage;                                   // theo kind, theo khoá, theo widget
    pub fn set_read_only(&self, on: bool);
    pub fn flush(&self);                                                          // điểm xả ở 5.3.8
}
```

Quy tắc:

- Mọi phép ghi: lấy `Mutex`, áp, cắt (`maxAge`/`max`), tính `@at`, tăng `rev`, kiểm quota của **file đích**, rồi đánh dấu bẩn. `kind: "user"` ghi đĩa ngay, còn lại ghi gộp (5.3.8).
- `rev` không bao giờ giảm (4.4.1): `delete` và mọi phép xoá của host ghi `rev + 1` vào `@meta.rev` và giữ nó; `clear` (thay `Storage::clear`, `storage.rs:68-74`, hôm nay xoá cả file) giữ `@meta`.
- `trash_widget(plugin, id)` chuyển `@w/<id>/*`, `@at/@w/<id>/*` và các mục `@meta.v`/`@meta.rev` của chúng vào `trash/<plugin>.json[id]`, và xoá khoá `@w/<id>/` trong `cache/<plugin>.json`. `restore_widget` trả lại đủ (rev cộng 1 so với rev đã chuyển). `delete_widget` hôm nay chỉ khớp `@cache/<id>/` và `@w/<id>/` (`storage.rs:54-65`).
- `set`/`delete` cũ đi qua `put` với `Decl` "không khai báo" (kind `State`, shape `Value`) nếu khoá không khớp khai báo nào, nên vẫn tăng `rev` và vẫn phát.
- Một giá trị state **khai báo** > 1 MB → `TOO_LARGE` (256 KB trước khi dữ liệu thành mỗi khoá một file, 5.3.7). Khoá chưa khai báo (API `storage.*` cũ) tới hết quota 16 MB.
- Đọc lười như cũ (`storage.rs:76-88`); `cache/<plugin>.json` đọc lười riêng, hỏng thì bỏ (không đổi tên `.damaged`: dựng lại được).
- Kho không bao giờ ghi đè một file mà nội dung trên đĩa không còn là cái nó đọc hay ghi lần cuối (thư mục đồng bộ, 5.3.9): `Storage::fresh` hỏi đĩa trước mỗi lời ghi (hai `stat` cho khoá bị chạm, thêm một `stat` sau mỗi file được thay; một lần ghi gộp hỏi lại lúc lưu), `Layout::save` từ chối thay file đã đổi, và `Storage::settle` trên luồng xả nhận phần đổi do watcher đánh dấu (`outside.rs`). `Storage::on_outside` nhận một callback, đặt một lần ở `AppState::init`, để báo trang qua `bridge::tell_host`; kho không giữ `AppHandle`.
- Quota kiểm bằng cỡ đã mã hoá như hôm nay (`storage.rs:30-31`); để không mã hoá cả file mỗi lần ghi, giữ cỡ ước lượng theo khoá và chỉ mã hoá thật khi ghi đĩa.

### 8.3 Id ổn định và sửa V6

Hai phần:

1. **Rust, trong `apply_to_file`** (`settings/`), nên mọi bên gọi đều được che: `settings_apply` (drawer, Edit layout, `config.patch`) và `add_widget` của gallery/import (`import/mod.rs:678-690`, gọi thẳng `apply_to_file`). Trước khi áp `ops`, host gắn một dấu tạm (`"__k": n`) vào mọi đối tượng widget không có `id` và ghi lại id tự sinh của nó (`assign_ids`, `state.rs:243-269`). Áp `ops`. Rồi với mỗi dấu mà id tự sinh đã đổi, đặt `id` bằng id cũ; gỡ mọi dấu trước khi ghi. Làm ở **mọi** lần áp, không chỉ khi có `remove`/`move`/`insert`: `assign_ids` đánh số theo thứ tự qua mọi trang và bỏ qua id đã có, nên bỏ hay chuyển một trang (`/pages/1`), hay `set …/id` cho một widget khác (đổi `taken`) cũng đánh số lại. Nhờ dấu, host so đúng một widget trước và sau thay đổi, không theo vị trí. Bỏ A không làm B thành `rss-1`.
2. **Đường thay cả file.** `settings_restore` (`settings/`, ghi thẳng, không qua `apply_to_file`) và nhập mẫu (`replace_file`, `settings/`; `import/mod.rs:641-651`) tính id tự sinh trước và sau. Widget của mẫu hay backup không có `id` được gán id tường minh mới, không trùng id đang có hay id trong `trash/`, nên không thừa hưởng `@w/` của widget cũ. Cặp `(plugin,id)` biến mất đi vào `trash/` (`trash_widget`), kể cả ở `settings_restore` (hôm nay không dọn gì). Gói `.glyx.json`: bảng đổi tên của `rekey` được áp lên `data.*.entries[].widget` trước khi nhập (8.8); `rekey` hôm nay chỉ trả `Vec<String>` (`import/mod.rs:366`), nên nó trả thêm các cặp (cũ, mới).
3. **So khớp theo id, không theo vị trí.** `delete_removed_storage` (`settings/`) giữ nguyên ý nhưng giờ an toàn vì id không đổi; gọi `trash_widget` thay `delete_widget`.
4. **Id mới không dùng lại id trong thùng rác.** Add widget và Nhân đôi chọn `${short}-${n}` nhỏ nhất chưa có trong id hiện tại (`settings.js:369-372, 1256-1259`), nên id của widget vừa bỏ được cấp lại ngay (chú thích `state.rs:283-285`). Từ nay chúng bỏ qua cả id còn trong `trash/<plugin>.json` (Settings nhận danh sách đó cùng `widgetIds`), và nhập mẫu cũng vậy. `widget_restore` luôn chèn lại cấu hình với `id` tường minh bằng id trong thùng rác; id đó đã bị dùng thì trả `CONFLICT`, Settings đề nghị khôi phục dưới id mới (`restore_widget(…, as_id)` đổi tiền tố `@w/<cũ>/` → `@w/<mới>/`).
5. **Nhân đôi.** Op `insert` của Nhân đôi (`settings.js:1252-1271`) mang thêm `duplicateOf: <id gốc>`; `settings_apply` gỡ trường này trước khi áp, và sau khi lưu gọi `copy_widget(plugin, gốc, mới, các state có copyOnDuplicate)`.

Plugin có state `scope:"widget"` thì mọi đường thêm widget phải ghi `id` (kể cả import mẫu). Sửa tay vẫn được bỏ `id`; watcher (`config.rs:631-664`) không dọn gì, chỉ cảnh báo khi id tự sinh của một widget có dữ liệu `@w/` đổi.

Test hồi quy V6 ở 11.1.

### 8.4 `bridge.rs`: lời gọi mới

Tất cả qua `plugin_call` như hôm nay (`bridge.rs:117-293`). `instance_id` do shell đặt, plugin không chọn (`state.rs:231-238`). `plugin_call` thêm tham số `frame: String`, cũng do shell đặt cho mỗi iframe (thẻ, panel, headless, thẻ lab; ví dụ `"card:12"`, `"panel:13"`), vì thẻ và panel của nó gọi cùng `instance_id` (`src/panel.js:64` → `src/main.js:1312`). Rust không suy ra gì từ `frame` ngoài việc giữ nguồn và gắn nó vào sự kiện.

| Method | Args | Quyền | Trả | Ghi chú |
|---|---|---|---|---|
| `state.load` | `{ names: [{name, key}] }` | `storage` (trừ `cache` theo widget) | `[{value, v, rev, epoch}]` | khoá đã tính `key(config)` ở SDK; host kiểm khoá khớp mẫu khai báo, đóng dấu `@at` lần đầu (5.3.6) |
| `state.keys` | `{ keys: [{name, key}] }` | – | `null` | SDK báo khoá đã tính của mọi state lúc qua cổng và mỗi lần config đổi; host ghi `@meta.seen` (8.7) |
| `state.get` | `{name, key}` | như `state.load` | `{value, v, rev, epoch}` | |
| `state.set` | `{name, key, value, v}` | như trên | `{rev, value}` | `STALE_CODE` khi `v` < `@meta.v` |
| `state.patch` | `{name, key, patch, v}` | như trên | `{rev, value}` | như trên |
| `state.ops` | `{name, key, ops, v}` | như trên | `{rev, value}` | chỉ shape `set`/`list`; như trên |
| `state.cas` | `{name, key, rev, value, v}` | như trên | `{rev, value}` hoặc `CONFLICT` | |
| `state.collection` | `{name, key, collection}` (tên 1–80 ký tự, hoặc `null`) | như trên | `true` nếu đổi | chỉ state của plugin khai `"collection": "label"`; đặt khoá vào một bộ sưu tập (`@meta.col`), người dùng giữ bộ đó khỏi một máy hay đặt nó vào một không gian (docs/sync.md §6.7). SDK: `host.state(...).collection(name)` |
| `state.delete` | `{name, key}` | như trên | `{rev}` | về default; rev vẫn tăng |
| `state.legacy` | `{key}` (≤ 4096 byte, có thể `@w/<id>/…`) | `storage` | giá trị hoặc `null` | chỉ đọc; `@w/` chỉ của chính bản này |
| ~~`state.declare`~~ | – | – | – | **không làm**: state chỉ khai báo trong manifest, tên khác lỗi `UNDECLARED` (4.8) |
| `source.peek` | `{source, key, part?}` | – | `{data, at, error}` hoặc `null` | |
| `source.claim` | `{source, key, part?, reason, fresh}` | – | `{decision: "run" \| "wait" \| "skip", lease?, startedAt?, error?}` | giữ theo `(instance, frame)` trong `AppState.sources`; offline: `skip` + `OFFLINE` |
| `source.put` | `{source, key, part?, lease, data, quality, error?}` | – (giới hạn khi thiếu `storage`, xem dưới) | `null` hoặc `STALE_LEASE` | nhả giữ, lưu, phát |
| `source.fail` | `{source, key, part?, lease, error}` | – | `{retryAt}` hoặc `STALE_LEASE` | nhả giữ, backoff |

Lệnh Tauri mới, do shell gọi (không qua `plugin_call`):

| Lệnh | Khi nào | Làm |
|---|---|---|
| `frame_closed {frame}` | shell gỡ iframe (`renderPage`, `main.js:369`), đổi `src` (`reloadWidget`, đổi variant, `main.js:1342-1348`), đóng panel, gỡ khung headless | nhả mọi giữ nguồn của khung, phát `glyx:source {key, claimable: true}`, bỏ khung khỏi danh sách nhận `runner` |
| `net_state {online}` | `online`/`offline` của `window` đổi | `claim` trả `skip` + `OFFLINE` khi offline; `online` → shell gửi `resume` |
| ~~`lab_close {id}`~~ | – | **không làm** (12.3): nhiều thẻ lab dùng chung một instance; kho lab chỉ trong bộ nhớ, `lab_open` xoá nó khi mở lại |
| `widget_restore {plugin, id, config, at, asId?}` | Undo bỏ widget, *Khôi phục* ở thùng rác | chèn lại cấu hình với `id` tường minh; `CONFLICT` khi id đã bị dùng (8.3) |

Khoá state được ánh xạ ở Rust như `scoped()` hôm nay (`bridge.rs:357-366`): `scope:"widget"` → `@w/<instance>/<key>`. Kiểm: tên phải khai báo (`UNDECLARED`), khoá phải khớp mẫu của tên đó, không bắt đầu bằng `@`, ≤ 128 byte UTF-8 như `key()` hôm nay (`k.len() <= 128`, `bridge.rs:368-373`; khoá state tự đặt nên vẫn giữ giới hạn; khoá nguồn băm nên không bị).

Plugin không có quyền `storage` vẫn dùng được nguồn, nhưng như `host.cache` hôm nay (chỉ theo bản, `bridge.rs:172-176`): `source.put` buộc `shared: false`, chỉ nhận mục có danh sách `users` gồm instance gọi, và tổng cache nguồn của plugin không quá 1 MB. Nhờ vậy nguồn không thành một kho chung giữa các bản cho plugin không xin quyền lưu.

Sau mỗi ghi, Rust phát app event `glyx:state` `{plugin, scope, instance?, frame?, name, key, rev, epoch, value?}` tới cửa sổ `main`; `instance` và `frame` là của lời ghi, vắng khi host tự ghi (sweep, nhập, khôi phục, Settings). Rust **không** tính `by`: SDK tính (5.3.5). Nguồn: `glyx:source` `{plugin, source, keyHash, part?, at, error, instance?, frame?, claimable?}` (không mang `data`; khung gọi `source.peek` nếu cần, hoặc mang `data` khi ≤ 64 KB). Lịch nguồn: `glyx:tick` `{instance, source, reason: "interval" | "retry"}` (5.2.2).

`Instance` mang `store: Real | Draft | Lab` để `state.*` đi đúng kho (5.4). `Draft` do `settings_preview` đặt cùng config nháp (`settings/`) và bỏ khi nhận `null`; lớp nháp là map phủ theo instance trong `Storage`, đọc rơi xuống kho thật. `Lab` là lớp phủ trong bộ nhớ như vậy, không có file (12.3).

### 8.5 `src/main.js`, `src/panel.js` và `src/lab.js`

| Việc | Ở đâu | Thay đổi |
|---|---|---|
| Danh sách khung | `byId` (`main.js:324-378`) | thêm `frames(plugin)`: thẻ trong `byId` + panel đang mở (`panel.js` xuất `openFrame()`) + khung headless; mỗi khung có `frame` riêng (8.4) |
| Gọi host | `answer` (`main.js:1307-1316`) | chèn `frame` của khung gửi vào `plugin_call`; giữ hàng đợi ghi theo khung, chuyển tới Rust lần lượt theo `seq` của SDK, sống qua việc gỡ iframe (4.4.1) |
| Gỡ khung | `renderPage` (`main.js:369`), `reloadWidget` (`main.js:1342-1348`), đóng panel, gỡ headless | gọi `frame_closed {frame}` |
| Phát state | `main.js:1321-1325` | bỏ vòng `o !== w`; nghe `glyx:state` từ Rust, gửi `{event:"state", data}` tới `frames(plugin)` (lọc theo `instance` khi `scope:"widget"`). Plugin cũ: SDK tự đổi thành `storage` event, bỏ khi `by === "self"` |
| Phát nguồn | – | nghe `glyx:source`, gửi `{event:"source", data}` tới khung có `keyHash` đó (SDK báo khoá đang dùng qua `context`) |
| Khung headless | `renderPage` | sau khi dựng trang, với mỗi route nhãn trỏ tới widget không ở trang hiện tại: dựng iframe trong `#headless` (`display:none`), `context.mode = "headless"`; gỡ khi route bỏ hoặc widget lên trang hiện tại |
| Stack | `tellContext` (`main.js:1085`), `showStack` | `context` thêm `visible`; gửi lại khi `showStack` đổi thành viên hiện |
| Panel đổi route | `panel.js:69-75` | gửi `refresh "route"` thay `"manual"` (5.2.2) |
| Widget lab | `lab.js:207-209, 228-239` | lab tự trả lời lời gọi (`invoke("plugin_call", { instanceId: lab.id, … })`), nên lab.js cũng chèn `frame`, nghe `glyx:state`/`glyx:source` của `lab.id` và chuyển tới thẻ lab (không có `lab_close`, 8.4) |
| Tick bị bỏ | `main.js:1098-1100` | `refresh()` tìm cả khung headless |
| Resume, online | – | nghe `glyx:resume` (Rust), `online`/`offline` (window) và gọi `net_state`; gửi `refresh "resume"` sau 3 s |
| Tick khi ẩn | – | Rust phát `glyx:clock` đầu mỗi phút khi cửa sổ ẩn; shell gửi `{event:"tick", unit:"minute"}` cho khung có route nhãn và có `tick`. SDK coi như tick của nó |
| Theme cho panel | `main.js:122` | gửi theme cả cho panel đang mở |
| Tải lại khi plugin đổi | `reuse()` `main.js:381-397` | so thêm `pluginVersion` trong layout (bridge thêm vào card); khác thì không reuse, và tải lại cả panel đang mở, khung headless, thẻ lab của plugin |
| Xem trước | `settingsEnv.reloadWidget` (`main.js:1342-1348`) | thẻ đang preview `inert`, panel của nó đóng; đóng drawer (Save hay Cancel) luôn `reloadWidget` (5.4) |
| Undo bỏ widget | `main.js:1047-1055` | toast Undo cho Remove: gọi `widget_restore {plugin, id, config, at}` (Rust: chèn lại cấu hình với `id` tường minh + `restore_widget`) |
| Trạng thái từ SDK | `main.js:1107-1126` | `setStatus` nhận thêm `{at, stale}` để header vẽ "as of" và "Updated X min ago" theo `status.at` thật |

### 8.6 SDK

`sdk/glyx-sdk.js` thêm `host.widget`; `.d.ts`, `.d.mts`, `.mjs` cập nhật cùng lúc.

Cấu trúc trong SDK:

```
host.widget(def)
 ├─ store      : Map<name, {key, base, pending[], epoch, rev, v, decl}>   (giá trị = pending áp lên base, 4.4.1)
 ├─ sources    : Map<name, {keyHash, data, status, parts, lease}>
 ├─ view       : { changed: Set, scheduled: rAF id, rendering: bool }
 ├─ gate       : { open: false, held: refresh lý do nặng nhất, handlers chờ }    (cổng khởi động, 4.6)
 ├─ on "ready"/context  → config → computeKeys() → Promise.all([state.load, source.peek…]) → migrate/legacy
 │                        → render đầu → gate.open → state.keys → nhả refresh đã giữ (claim) và handler chờ
 ├─ on refresh "config" → KHÔNG qua hàng đợi runRefresh: config → computeKeys → abort load có khoá đổi
 │                        → peek khoá mới → schedule("config") → claim; load của khoá không đổi chạy tiếp
 ├─ on refresh "route"  → như "config" nhưng chỉ tính lại khoá có dùng route
 ├─ onRefresh(reason)   → (init/interval/manual/resume/retry) với mỗi nguồn: claim → run load | wait | skip
 ├─ on event "state"    → by = tính từ {instance, frame}; (epoch,rev) mới hơn hoặc by "host": thay base,
 │                        áp lại pending, schedule("state.<name>"), onState
 ├─ on event "source"   → peek nếu cần, schedule("data"), onData; claimable → claim lại nếu đang wait
 ├─ onSize/onTheme      → schedule("size"/"theme")
 ├─ tick(def.tick)      → schedule("now"), onTick      (tick gỡ được, khác onTick cũ)
 └─ schedule(c)         → changed.add(c); microtask → glance(args), setStatus, effect
                          → render chờ rAF, chỉ khi mode !== "headless", visible và !hold()
```

`render` chờ `requestAnimationFrame`; `glance`, `setStatus` và effect thì không, vì rAF không chạy trong iframe `display:none` (khung headless) hay khi cửa sổ thu nhỏ. SDK hôm nay gửi glance thẳng, không qua rAF (`glyx-sdk.js:220-230`), và giữ như vậy.

Lớp tương thích (API cũ chạy trên đường mới, plugin không phải sửa):

| API cũ | Chạy thành |
|---|---|
| `storage.get/set/delete(key)` | khoá **khớp một state khai báo**: luôn đi đúng file và đường của state đó cho cả `get`, `set`, `delete` (kể cả `kind:"cache"` → file cache; cắt, phát; ghi mang `v = 1`). Khoá **không khai báo**: `get` qua `state.legacy`, `set`/`delete` qua `put` với `Decl` không khai báo, trong `data/`. `state.legacy` chỉ dành cho khoá không khai báo và cho lần đọc `legacy` một lần |
| `storage.widget.*` | như trên với `scope:"widget"` |
| `storage.onChange(cb)` | nghe `state` event, gọi `cb(key)` trừ khi `by === "self"` (SDK tính từ `frame`) |
| `cache.get(k)` | đọc `cache/<plugin>.json` `@cache/<id>/<k>` (host chuyển khoá cũ sang file cache lần đầu mở) |
| `cache.set(k, v)` | ghi vào file cache; lỗi không nuốt mà `console.warn` |
| `onTick(unit, cb)` | giữ; thêm giá trị trả về là hàm huỷ |
| `refresh({fresh})` | như cũ; với `host.widget` thì đi qua `claim` |
| `setStatus(...)` | như cũ; với `host.widget` thì SDK tự đặt, plugin gọi sẽ ghi đè cho tới lần vẽ sau |

`host.supports()` thêm: `"widget"`, `"state"`, `"state.ops"`, `"state.cas"`, `"source"`, `"source.each"`, `"source.shared"`, `"source.host"`, `"headless"`, `"hash"`. `host` thêm `partial(data, message)` và `reject(message)` cho `load` (4.3).

Test SDK bắt buộc cho phần này (11.2): khung `display:none` vẫn gửi `glance` khi data đổi; `refresh "init"` tới trước cổng không chạy `claim` trước render đầu; `refresh "config"` không chờ một load đang chạy. Thêm vào `FEATURES` (`glyx-sdk.js:17`) đúng lúc phần tương ứng của host xong.

### 8.7 *Settings › Data & backups*

Thay khối *Clean up* (`src/app-settings.js:376-400`) bằng khối **Widget data**; giữ *Folders*, *Backups*.

```
┌─ Widget data ──────────────────────────────────────────────────────────────┐
│  Dữ liệu widget tự lưu trên máy này. Dữ liệu của bạn được sao lưu cùng      │
│  glyx.yml; bộ nhớ đệm tự tải lại khi cần.                                   │
│                                                    [Xuất…]  [Nhập…]          │
├────────────────────────────────────────────────────────────────────────────┤
│ ▾ Vocabulary                                     58 KB · 2 widget           │
│     Của bạn                                                                 │
│       Từ đã thuộc · English            63 từ đã thuộc     4 KB   [⋯]        │
│       Từ đã thuộc · 中文               12 từ đã thuộc     1 KB   [⋯]        │
│       Đang học · English               9 từ đang học      1 KB   [⋯]        │
│     Theo widget                                                             │
│       Từ vựng (vocab-1, Trang 1)       vị trí thẻ, hạt giống  1 KB [Reset]  │
│       Từ của ngày (vocab-2, Trang 2)   vị trí thẻ             1 KB [Reset]  │
│     Dấu và vị trí                      từ của ngày, gợi ý giọng 1 KB [Reset]│
│     Bộ nhớ đệm                         gói từ                52 KB [Xoá]    │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ RSS                                            96 KB · 4 widget           │
│     Tin đã lưu 14 · Đọc sau 6 · Tin đã ẩn 212 · Đệm 71 KB                   │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ To-do                                          3 KB · 1 widget            │
│     Việc nhà 5 việc · Công việc 12 việc · ⚠ "Cũ" 3 việc, không widget nào   │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ Typing                                         22 KB (dịch vụ của host)   │
│     Lịch sử gõ 90 ngày                                     [Xuất] [Xoá]     │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ AI usage (glyx.ai-usage) · Không còn trên dashboard   2 KB [Xuất rồi xoá] │
├────────────────────────────────────────────────────────────────────────────┤
│ Thùng rác: 2 widget đã bỏ trong 7 ngày qua           [Xem]  [Dọn ngay]      │
│ Bộ nhớ đệm của mọi widget                    1,8 MB            [Xoá hết]    │
└────────────────────────────────────────────────────────────────────────────┘
```

Menu `⋯` của một dòng *Của bạn*: *Xuất dòng này*, *Đổi tên/gộp vào…* (khoá theo tham số mồ côi, ví dụ To-do "Cũ" → "Việc nhà"), *Xoá…* (hỏi kèm số: "Xoá 63 từ đã thuộc? Không hoàn tác được, trừ khi khôi phục backup.").

Thứ tự trong một plugin: *Của bạn* (`user`), *Theo widget* (`scope:"widget"`, mỗi widget một dòng, tên lấy từ `title` + trang), *Dấu và vị trí* (`state` scope plugin, gộp một dòng, nút *Reset*), *Bộ nhớ đệm* (một dòng, nút *Xoá*), *Dữ liệu khác* (khoá chưa khai báo, chỉ có cỡ và *Xoá*).

Số đếm: `count` của khai báo với `n` = số phần tử (`set`, `list`), số mục (`map`), hoặc ẩn (`value`). Nhãn theo `host.locale` của shell. Plugin đã gỡ: lấy từ `@meta.decl`.

**"Đang dùng" của một khoá theo tham số.** Host không tự tính được khoá nào đang dùng: `key(config)` là hàm JS trong plugin (4.4), manifest chỉ có mẫu `todo:*`, còn `used` hôm nay chỉ theo plugin (`settings/`). Nên SDK báo khoá đã tính của mọi state khai báo bằng `state.keys` (8.4), lúc qua cổng khởi động và mỗi lần config đổi; host ghi `@meta.seen[khoá] = {instance, at}`. Một khoá là "đang dùng" khi một instance đang có trên dashboard đã báo nó. Khoá chưa ai báo kể từ khi nâng cấp là "chưa rõ" (không hiện ⚠, không có *Đổi tên/gộp*) cho tới khi mọi widget của plugin đã chạy ít nhất một lần. Plugin đã cài có app với `screen` (`contributes.apps[].screen`) không bao giờ có "không dùng" cho khoá scope plugin của nó, dù có hay không có thẻ trên dashboard: màn hình của nó hiện các khoá mà không báo (`state.keys` của panel không được ghi), ví dụ mọi `note:<id>` của Notes. Các dòng đó là "chưa rõ": không ⚠, không *Đổi tên/gộp*.

`storage_info` (`settings/`) trả thêm cho mỗi plugin:

```json
{ "id": "plugin:cleon.vocab", "kind": "widget", "plugin": "cleon.vocab", "name": "Vocabulary", "used": true, "installed": true,
  "size": 59392, "byKind": { "user": 6144, "state": 1024, "cache": 52224, "other": 0 },
  "entries": [
    { "name": "known", "key": "known:en", "kind": "user", "scope": "plugin", "label": "Known words", "count": 63, "size": 4096, "used": "yes" },
    { "name": "at", "key": "@w/vocab-1/at:en/cefr-b1", "kind": "state", "scope": "widget", "widget": "vocab-1", "size": 120, "used": "yes" }
  ] }
```

`used` của một mục là `"yes"`, `"no"` hoặc `"unknown"` (xem trên). Dòng plugin có id riêng `plugin:<id>`: hôm nay `widget:<plugin>` nghĩa là xoá cả file (`settings/`), nên tiền tố đó không được dùng lại với nghĩa khác.

`storage_clean` nhận id mới, mỗi tiền tố một nghĩa: `cache:<plugin>` (bộ nhớ đệm), `state:<plugin>` (dấu và vị trí, scope plugin), `reset:<plugin>:<instance>` (reset một widget), `entry:<plugin>:<key>` (một khoá), `all:<plugin>` (như *Clear* hôm nay, gồm `user`), `trash`. `widget:<plugin>` trần (id của frontend cũ) bị từ chối "unknown item", không đoán. Mọi phép xoá giữ `@meta` và tăng rev (4.4.1). Trả các instance cần thông báo; với `host.widget` không cần tải lại iframe: host phát `glyx:state` `by:"host"` và widget vẽ lại với default.

### 8.8 Backup và gói xuất

**Backup cùng config.** `write_with_backup` là hàm tự do, không có `Storage` (`settings/`), được gọi từ `apply_to_file`, `replace_file`, `upgrade_file` và `settings_restore` (`settings/, 400, 388, 318`). Nó thành `write_with_backup(path, dir, old, new, data: Option<&Storage>)`; chỉ `apply_to_file` và `replace_file` truyền `Some`; `upgrade_file` (đổi cột sang lưới) và `settings_restore` không chụp dữ liệu.

- Chỗ: `backup/data/<stamp>.<máy>.json`, cùng stamp với `glyx-<stamp>.yml` ghi cùng lúc; `<máy>` là id ngẫu nhiên của máy chụp (`state/backups.json` `id`), vì thư mục config có thể chung cho nhiều máy, mỗi máy một dữ liệu (12.4). Tên không bắt đầu bằng `glyx` và nằm trong thư mục con, nên `backup_files`, `prune_backups`, `old_backups` không thấy (8.1).
- Khi nào: khi có ít nhất một khoá `user` có `rev` khác lần chụp trước. Rev của lần chụp trước của **máy này** nằm ở `state/backups.json` của thư mục dữ liệu (`{plugin: {khoá: rev}}`), không cạnh bản chụp: thư mục config có thể được nhiều máy đồng bộ chung (12.4).
- Nội dung: phần `user` của mọi plugin, theo id ổn định. Trần 5 MB; quá thì chỉ ghi plugin đổi, và tệp ghi `base: <stamp>` của bản chụp trước nó; khôi phục áp chuỗi từ bản đầy đủ tới bản này.
- Ghép với yml: mỗi `glyx-<stamp>.yml` dùng bản chụp **của máy này** mới nhất có stamp **≤** stamp của nó (phần lớn yml không có bản chụp cùng stamp, vì chỉ chụp khi có đổi). Máy này không có bản nào như vậy (thư mục dữ liệu mất hay làm lại, nên id cũng mất; hoặc máy mới vào thư mục chung) và yml không nằm trong một khoảng tắt của nó thì *Restore* đưa bản mới nhất ≤ stamp của **máy khác**, và nói rõ đó là dữ liệu của một bản cài khác hay máy khác (`backup::restorable`, 12.4).
- Dọn: riêng với yml. Một bản chụp chỉ bị xoá khi không yml nào còn giữ dùng nó (với máy đã chụp nó), trực tiếp hay qua `base`. Tắt công tắc thì *Settings* hỏi có xoá các bản chụp máy này đã để trong thư mục config không; *Clean up* cũng có dòng xoá chúng. Bản mới nhất của mỗi máy khác luôn được giữ (không biết máy đó còn dùng không); *Clean up* có dòng *Data backups from other installs or computers* để xoá chúng.
- *Restore* hỏi: "Khôi phục cả dữ liệu của bạn lúc đó?" với hai nút *Config và dữ liệu*, *Chỉ config*. *Config và dữ liệu* nghĩa là: state `user` `scope:"plugin"` (từ đã thuộc, việc To-do) trong bản chụp được **gộp** vào bản hiện có theo 9.4, không thay, nên không mất gì làm sau lúc chụp (thứ đã xoá sau lúc chụp thì quay lại, như 9.4); state `user` `scope:"widget"` được trả cho id có trong backup mà máy này không còn. Hộp thoại đếm đúng phần sẽ đổi ("thêm 12 từ đã thuộc, 3 việc").

Thư mục config có thể nằm trong OneDrive (settings.md §2.1); dữ liệu `user` vì thế ra khỏi máy. Đây là chủ ý (M4), nhưng có công tắc *Settings › Data › Sao lưu dữ liệu của bạn cùng config* (mặc định bật) cho người không muốn.

**Gói xuất `.glyx.json`.**

```json
{
  "format": "glyx-bundle",
  "version": 1,
  "exported": "2026-11-01T09:12:00Z",
  "app": "1.0.0",
  "config": "<nội dung glyx.yml, nguyên văn>",
  "data": {
    "cleon.vocab": {
      "plugin": "1.4.0",
      "entries": [
        { "name": "known", "scope": "plugin", "key": "known:en", "shape": "set", "v": 1, "value": ["w1", "w9"], "at": { "w1": 1761900000000 } }
      ]
    },
    "glyx.todo": {
      "entries": [ { "name": "items", "scope": "plugin", "key": "todo:Việc nhà", "shape": "list", "value": [ { "id": "t1", "text": "…", "done": false } ] } ]
    },
    "glyx.rss": {
      "entries": [ { "name": "saved", "scope": "plugin", "key": "saved", "shape": "map", "value": { "https://…": { "title": "…" } } },
                   { "name": "page", "scope": "widget", "widget": "rss-2", "key": "page", "value": 3, "optional": true } ]
    }
  }
}
```

- Mặc định chỉ `kind: "user"`. Ô *Kèm vị trí và dấu đã xem* thêm `state` (đánh dấu `optional`). Không bao giờ `cache`, secret, `state/`.
- Thả gói lên cửa sổ đi cùng **lối vào** import hôm nay (`main.js:1681-1706`; `import_file`, `import/mod.rs:610-620`) nhưng rẽ nhánh riêng. Hôm nay `from_bytes` coi mọi đối tượng JSON không có `plugin` là mẫu (`import/mod.rs:94-97`), mẫu thay cả glyx.yml qua `replace_file` (`import/mod.rs:647`), gói thì parse ra một `Config` rỗng vì trường lạ bị bỏ qua (`config.rs:17-24, 311-318`), rồi `delete_removed_storage` chạy cho mọi widget (`import/mod.rs:665-670`): dashboard bị xoá sạch. Nên `from_bytes` nhận `"format": "glyx-bundle"` **trước** nhánh mẫu, thành `Kind::Bundle` với `Pending::Bundle` và màn xem trước riêng liệt kê dữ liệu sẽ nhập theo plugin và số đếm.
- Config trong gói: màn xem trước cho chọn *Chỉ dữ liệu* (mặc định: config hiện tại giữ nguyên, mục `scope:"widget"` chỉ nhận cho widget có cùng id) hoặc *Config và dữ liệu* (config của gói áp như một mẫu: `replace_file` + `rekey`, 8.3). Sau `rekey`, mục `scope:"widget"` đổi `widget` theo các cặp (cũ, mới) mà `rekey` trả thêm (8.3; `import/mod.rs:366-401`); mục có widget không còn trên dashboard bị bỏ.
- Cỡ: tệp thả hôm nay bị chặn ở 4 MB (`MAX_PACKAGE`, `import/mod.rs:28, 613-615`), mà riêng `user` có thể tới 5 MB. Gói có trần riêng 16 MB, kiểm trước khi giải base64.
- Plugin chưa cài: dữ liệu vẫn được ghi vào `data/<plugin>.json` (kèm `@meta.decl` từ gói), dùng khi plugin được cài.

### 8.9 Dịch vụ của host

Typing (`state/keys.json`, `src-tauri/src/svc/keys.rs:235-262`) và Claude status (`claude-status/`) không phải storage plugin. Settings hiện chúng như plugin "dịch vụ" với *Xuất* (JSON) và *Xoá*. Lịch sử gõ là `user` theo nghĩa của mục 3.3 nhưng không vào backup cùng config (dữ liệu hành vi; câu hỏi 13.7).

---

## 9. Tương thích và chuyển đổi

### 9.1 Không đổi apiVersion

Lúc viết, `API_VERSION` giữ 2: mô hình này không cần bản API mới. Nay host nói 3 (`API_VERSION` ở `plugins.rs`; bản 3 thêm `contributes`, extension-kinds.md §2.2), gói của bản 1 và 2 vẫn chạy. Mọi thứ là thêm vào: trường manifest mới (`state`, `formerly`) có `#[serde(default)]`, lời gọi mới, sự kiện mới. Plugin dò bằng `host.supports("widget")` (và các tên ở 8.6). Host cũ không biết `state` trong manifest thì bỏ qua trường lạ (serde mặc định không từ chối trường thừa), plugin mới nên rơi về API cũ:

```js
if (!host.supports?.("widget")) return startLegacy();   // giữ đường cũ cho tới khi bỏ hỗ trợ host cũ
```

Plugin dựng sẵn đi cùng app nên không cần nhánh này.

### 9.2 Hành vi cũ thay đổi

| Hành vi | Trước | Sau | Ảnh hưởng |
|---|---|---|---|
| `storage.onChange` tới thẻ khi panel của nó ghi | không | có | Vocab bỏ được dò lại; plugin khác chỉ đọc thêm một lần |
| `storage.onChange` tới panel | không | có | như trên |
| `cache.set` vượt quota | nuốt im lặng | không bao giờ vượt (file riêng 4 MB, tự dọn) | – |
| `@cache/<id>/` nằm trong `data/<plugin>.json` | có | chuyển sang `cache/<plugin>.json` lúc mở plugin lần đầu | quota user/state rộng ra |
| Bỏ widget xoá `@w` ngay | có | vào thùng rác 7 ngày | – |
| Bỏ widget làm đổi id widget sau nó | có (V6) | không | – |
| Lab ghi vào kho thật | có | không | Lab không còn đánh dấu tin đã đọc thật |
| Panel đổi route | `refresh "manual"` (tải lại mọi nguồn, `panel.js:74-75`) | `refresh "route"` (chỉ khoá có dùng route) | plugin cũ vẫn thấy `manual` |
| Một giá trị `storage.set` lớn | tới hết quota 1 MB (`storage.rs:11, 27-39`) | như cũ cho khoá chưa khai báo; khoá khai báo > 256 KB → `TOO_LARGE` | chỉ plugin đã khai báo state |
| Ghi từ khung chạy code cũ sau khi cài đè | được, có thể ghi hình cũ lên khoá đã migrate | `STALE_CODE`, shell tải lại khung | – |
| Id của widget vừa bỏ | được cấp lại ngay cho widget thêm sau (`settings.js:369-372`) | không cấp lại khi còn trong thùng rác | id tự sinh mới có thể là `rss-3` thay vì `rss-1` |

### 9.3 Đổi từng plugin

| Plugin | Đợt | Khoá cũ → mới | Xong khi |
|---|---|---|---|
| todo | 2 | `todo:<list.trim()>` giữ nguyên (khai báo trùng khoá, tính đúng như `main.js:312`) | hai widget cùng list tick 100 lần xen kẽ không mất; Undo đúng chỗ |
| vocab | 2 | `known:<language>`, `voiceHint:<language>`, `daily:<language>/<system>-<level>`, `@w/*/at:<language>/<system>-<level>`, `@w/*/seed` giữ nguyên (`daily` vẫn là state, 4.7) | panel đánh dấu, thẻ đổi ngay; `refresh` bỏ khỏi manifest |
| rss | 3 | `hidden`, `opened` giữ (`@at` từ giá trị ms qua `atOf`); `seen` sang khoá mới `@w/*/seen2` (băm), `@w/*/seen` và `seen:*` đọc làm `legacy` rồi bị quét theo luật 4.7; `layout:*` xoá; `@cache/*/stories` bỏ (nguồn mới) | file < 150 KB; "N mới" giữ đúng nghĩa hôm nay qua khởi động lại |
| releases | 3 | `seen` `{repo: tag}` → khoá mới `seen2` `{repo: {tag, date}}` (migrate lấy date từ cache nếu có, không thì 0); `seen` cũ để yên cho bản cũ | không lùi tag khi hai widget cùng ghi |
| hackernews, markets, weather, rates (data widget) | 4 | `@cache/*/…` bỏ; HN thêm `"storage": true` vào manifest cùng khối `state` (`read`, `saved`) | mở app offline vẽ cache, dải lỗi do host viết |
| monitor | 4 | `history:<url>` → state `history` map theo url (`legacy` hàm trả mảng khoá, 4.4); `history:index` bỏ (maxAge); `history:*` vào `obsolete` | một lần kiểm cho mọi widget cùng url; notify một lần |
| claude, chatgpt usage | 5 | `@cache/*/last` bỏ; `alerts` giữ; cả hai khai `formerly: ["glyx.ai-usage"]` | nguồn `aiUsage` host; đếm ngược chạy theo tick |
| system, keys, clock | 5 | `@cache/*/history` bỏ | nguồn host; glance sống khi ở trang khác |
| timer | 6 | `@w/*/timer:*` giữ (vẫn giữ `day`/`done` cho code cũ); `stats` là khoá mới; khoá chung `timer:<mode>`, `timer:<mode>:moved` là `legacy` (luật nhận trong 60 s) rồi `obsolete` (đợt 6: không `obsolete`, 12.6) | `host.alarm` báo đúng giờ khi ẩn |
| bookmarks, calendar | – | không đổi (config) | – |

Khoá phải được tính **đúng như code hiện tại** tính (cả `trim`, cả cách nối `levelKey`); một ký tự khác là một khoá khác, và dữ liệu thật thành mồ côi.

Khoá cũ không còn khai báo sau khi plugin chuyển được xoá bởi lần quét hằng ngày **chỉ khi** manifest liệt kê chúng trong `obsolete` (RSS `["layout:*", "seen:*", "@w/*/seen"]`, Monitor `["history:*"]`; Timer `["timer:*"]` theo scope plugin là thiết kế, đợt 6 bỏ, 12.6), và với khoá còn là nguồn `legacy`, chỉ khi luật ở 4.7 cho phép. Host không tự xoá khoá lạ.

### 9.4 Luật gộp khi nhập

| Shape | Luật | Ví dụ |
|---|---|---|
| `set` | hợp | từ đã thuộc của hai máy cộng lại |
| `map` | theo mục; mục có ở cả hai thì giữ mục có `@at` mới hơn (hoặc `keepMax`) | tin đã lưu |
| `list` | theo `id`; trùng id thì mục có `@at` mới hơn; mục chỉ có bên nhập thì chèn theo vị trí tương đối | việc To-do |
| `value` | hỏi: *Giữ của máy này* / *Lấy từ gói* (mặc định giữ) | vị trí thẻ |

Xoá không lan qua gói (gói và bản chụp không mang ghi chú mục đã xoá, và việc nhập không đọc ghi chú của máy này: docs/data-safety.md §10.2): một việc đã xoá ở máy A nhưng còn ở gói từ máy B sẽ quay lại. Ghi rõ trong màn xem trước. Câu hỏi 13.3.

**Phiên bản khác nhau.** Mỗi mục của gói và của bản chụp backup mang `v`. Luật gộp ở bảng trên chỉ áp khi `v` của mục nhập bằng `@meta.v` của cùng khoá trên máy này (hoặc khoá chưa có). Khác nhau thì không gộp trên host, vì `migrate` chỉ chạy trong SDK (5.3.3): host cất mục nhập ở khoá giữ `@import/<khoá>` kèm `v`; lần `state.load` sau, SDK migrate nó lên `version` hiện tại rồi gộp vào khoá thật bằng `state.ops`/`patch` (`by: "host"`) và xoá khoá giữ. Mục có `v` > `version` của plugin đã cài bị từ chối và liệt kê trong màn xem trước là "cần bản plugin mới hơn".

### 9.5 Hạ cấp

- Host mới, plugin cũ: chạy như hôm nay qua lớp tương thích.
- Plugin hạ phiên bản (state `v` > `version`): SDK chỉ đọc state đó, không chạy `migrate`; host từ chối ghi `READ_ONLY` với câu "This data was made by a newer version of the plugin." (`NEWER_PLUGIN`, như mọi câu của host, viết tiếng Anh), dải lỗi của thẻ nói câu đó. Không mất dữ liệu. Phân biệt với `STALE_CODE` (4.4.1): host so `v` của lời ghi với `version` của plugin **đang cài**: `v` nhỏ hơn bản đang cài là khung chạy code cũ (cài đè), `STALE_CODE` và shell tải lại khung; `v` bằng bản đang cài mà nhỏ hơn `@meta.v` là plugin đã hạ cấp, tải lại không giúp gì, nên `READ_ONLY`.
- Glyx hạ phiên bản (host cũ, **và plugin dựng sẵn cũ** đi cùng nó, đọc file mới): `data/<plugin>.json` vẫn là JSON KV phẳng; `@meta`, `@at/…` là khoá `@` mà host cũ không đụng (`bridge.rs:362-363` chặn plugin truy cập). Khoá giữ nguyên hình (`hidden`, `opened`, `known:*`, `todo:*`, `daily:*`, `@w/*/at:*`) dùng được ngay. State đổi hình ở khoá mới (`@w/*/seen2` của RSS, `seen2` của Releases, `stats` của Timer, 5.3.3) không bị code cũ đọc; khoá cũ của chúng (`@w/*/seen`, `seen`) vẫn còn đúng hình cũ cho tới khi bị quét `obsolete`, nên code cũ chạy như trước lúc nâng cấp, chỉ thiếu những gì làm sau nâng cấp. Sau khi khoá cũ đã bị quét, plugin cũ thấy như lần đầu (RSS: không tin nào "mới" ở lần tải đầu; Releases: mọi repo hiện như mới cho tới khi đánh dấu). Cache trong `cache/` bị host cũ bỏ qua: widget mở trống một lần rồi tự tải. `trash/` bị bỏ qua. Muốn trả lại đúng như trước nâng cấp thì khôi phục `data.bak-<ts>/`.
- Bản chép: lần đầu host mới mở một `data/*.json` không có `@meta.format`, nó chép **cả** `data/` sang `<data_root>/data.bak-<ts>/` một lần, trước lần ghi đầu (không xoá tự động; Settings › Data › *Folders* có dòng dọn, 8.1).
- Settings đề nghị khôi phục `data.bak-<ts>/` khi thấy `@meta.format` lớn hơn bản app hiểu (Glyx đã hạ cấp rồi nâng cấp lại qua một bản khác).

---

## 10. Hiệu năng, bảo mật, quyền

### 10.1 Hiệu năng

| Chỗ | Chi phí hôm nay | Sau |
|---|---|---|
| Ghi một khoá | mã hoá + ghi cả file plugin (`storage.rs:30, 38`), đồng bộ | trong bộ nhớ ngay; đĩa gộp 300 ms (trừ `user`) |
| RSS mỗi lần làm mới | ghi `@w/seen` + `seen:<feeds>` + `@cache/stories` ≈ 100 KB | `seen.set` ≈ 5 KB (400 băm), `source.put` vào cache file |
| 5 RSS cùng feed | 5 lần tải + parse + ghi | 1 lần |
| Monitor 10 mục tiêu × 3 widget | 30 lần kiểm, 30 lần ghi file mỗi phút | 10 lần kiểm (`each` chung), 10 phép `ops` gộp thành 1 lần ghi đĩa |
| Phát sự kiện | chỉ khoá, bên nhận đọc lại | mang giá trị ≤ 64 KB, không cần đọc lại |
| Vẽ | mỗi plugin tự quyết, thường vẽ lại cả khi đổi một dấu | gộp theo microtask, render theo rAF; `changed` cho phép sửa một phần |
| Mở app | mỗi widget `cache.get` + `config` + `storage.get` tuần tự | một `config`, rồi một `state.load` + một `source.peek` song song (4.6) |

Không còn trần 20 lời ghi `state.*` đang chờ mỗi khung (bỏ 2026-11-24): lời ghi phải chờ trong iframe thì mất cùng iframe khi nó bị gỡ, và `update()` vượt được lên trước chúng. Mọi lời ghi giờ rời trang ngay theo thứ tự gọi; hàng đợi theo khung của shell (`src/frames.js`) giữ thứ tự và sống qua việc gỡ iframe. Đổi lại, một loạt `patch` liền nhau không còn được gộp trước khi gửi. Render của plugin không bị giới hạn thời gian, nhưng SDK ghi cảnh báo khi một lần vẽ quá 50 ms (Widget lab hiện nó).

### 10.2 Bảo mật

- State `user`/`state` cần quyền `storage` như `host.storage` (`bridge.rs:158`), và `kind:"cache"` theo plugin cũng cần, vì nó là kho chung giữa các bản. Chỉ cache theo widget và nguồn không cần (như `host.cache`, chỉ theo bản, `bridge.rs:170-176`). Không có `storage` thì `source.put` bị giới hạn như `host.cache` (`shared:false`, chỉ mục của chính bản, tổng 1 MB, 8.4), nên nguồn không thành đường lưu chung lách quyền.
- Không có khai báo lúc chạy (`state.declare` không làm, 4.8): mọi state qua kiểm tra lúc `discover()`, tên khác lỗi `UNDECLARED`.
- Plugin chỉ thấy file của mình; `instance_id` do shell đặt (`state.rs:231-238`). `state.legacy` đọc `@w/` chỉ của chính bản gọi.
- Nguồn dùng chung chỉ giữa các bản **cùng plugin**. Không có cache chéo plugin.
- Cache nguồn không chứa secret: `fetch` đã gỡ secret khỏi phản hồi (`bridge.rs:147-153`). Khoá nguồn băm config; config có secret thì `key(config)` nhận stand-in (`secret::hide`, `bridge.rs:129`), nên hash không lộ secret.
- Gói nhập là dữ liệu không tin cậy: chỉ nhận khoá khớp khai báo (hoặc `@meta.decl` trong gói khi plugin chưa cài), mỗi giá trị qua cùng kiểm cỡ và quota, không nhận khoá `@`. Không chạy code nào của gói.
- Bản chụp `backup/data/` trong thư mục config có thể bị đồng bộ: có công tắc tắt (8.8). Secret không bao giờ ở đó.
- Khung headless có cùng quyền và sandbox như thẻ; không thêm quyền nào.
- Nhãn và câu đếm từ manifest được hiện bằng `textContent`, không HTML.

### 10.3 Quyền mới

Không có. `state` dùng lại `storage`. Nguồn host dùng lại `system`, `keys`, `ai.usage`. Plugin không có `storage` không có thêm chỗ lưu chung nào so với hôm nay (10.2). `formerly` của plugin bên thứ ba bị giới hạn theo namespace và cần người dùng xác nhận (4.7), để một plugin không nhận được dữ liệu của plugin khác đã gỡ.

---

## 11. Kiểm thử

### 11.1 Rust

| Test | File | Kiểm |
|---|---|---|
| `merge_patch_rfc7386` | `svc/storage/` | ví dụ của RFC 7386 §3; `null` xoá; mảng thay hẳn |
| `ops_on_set_and_list` | `svc/storage/` | add/remove trùng lặp; insert `after` id không có thì cuối; insert id đã có không làm gì; update id không có bỏ qua; `null` trong `update.patch` xoá trường |
| `rev_never_decreases` | `svc/storage/` | `delete`, `clear`, `trash_widget`/`restore_widget`, nhập: rev của khoá luôn tăng; xoá cả file giữ `@meta` hoặc đổi `epoch` |
| `stale_code_rejected` | `svc/storage/` | ghi với `v` < `@meta.v` → `STALE_CODE`; `@meta.v` vắng = 1 |
| `stamp_missing_at` | `svc/storage/` | mục không có `@at` được đóng dấu theo `atOf`/vị trí ở lần load đầu; sweep bỏ qua khoá chưa đóng dấu |
| `lease_and_frame_closed` | `svc/source.rs` | `put` với lease cũ → `STALE_LEASE`; `frame_closed` nhả giữ và phát `claimable` |
| `apply_pins_auto_ids` | `settings/` | chèn widget không id trước widget khác, bỏ một trang, `set …/id` của widget khác: không id tự sinh nào đổi |
| `trash_ids_not_reused` | `settings/` | id còn trong `trash/` không được cấp cho widget mới; `widget_restore` khi id đã bị dùng → `CONFLICT` |
| `backup_snapshots_hidden` | `settings/` | `backup/data/*.json` không có trong `backup_files`, không bị `prune_backups` đếm |
| `bundle_not_template` | `import/` | tệp `"format":"glyx-bundle"` thành `Kind::Bundle`, không bao giờ `replace_file` một config rỗng |
| `concurrent_ops_lose_nothing` | `svc/storage/` | 8 luồng × 1000 `ops add` → 8000 phần tử |
| `cas_conflict` | `svc/storage/` | `rev` cũ → `CONFLICT`; `rev` sống qua đọc lại file |
| `prune_max_age_and_max` | `svc/storage/` | `@at` cũ bị bỏ; `max` giữ mới nhất; `user` không bao giờ bị cắt |
| `quota_per_kind` | `svc/storage/` | cache đầy không làm ghi `user` lỗi; `user` đầy → `QUOTA_EXCEEDED` |
| `keep_max_field` | `svc/storage/` | Releases không lùi tag |
| `trash_and_restore` | `svc/storage/` | `trash_widget` rồi `restore_widget` trả đủ; quá 7 ngày thì sweep xoá |
| `cache_moves_out_of_data` | `svc/storage/` | `@cache/*` cũ sang `cache/` lần mở đầu; host cũ vẫn đọc được `data/` |
| `remove_does_not_renumber` (V6) | `settings/` | hai RSS không id, bỏ cái đầu: cái sau giữ `rss-2`, `@w/rss-2/` còn nguyên |
| `reorder_by_hand_warns` | `config.rs` | đảo thứ tự hai widget không id có `@w/`: không dọn, có cảnh báo |
| `manifest_state_rules` | `plugins.rs` | mọi luật ở 4.8 |
| `formerly_copies_to_each` | `plugins.rs` / `state.rs` | hai plugin cùng khai `glyx.ai-usage`: mỗi plugin nhận khoá khai báo của mình, file cũ chỉ bị xoá khi cả hai đã chép; plugin bên thứ ba khác namespace bị từ chối |
| `source_claim` | `bridge.rs` (hoặc `svc/source.rs` mới) | một `run` cho nhiều `claim` cùng khoá; hết hạn 90 s; `skip` khi mới |
| `backoff_schedule` | `svc/source.rs` | 30 s, 1 m, 2 m, 5 m, rồi `every`; `RATE_LIMITED` ≥ 15 m |
| `bundle_import_merge` | `import/` | luật 9.4; khoá lạ bị từ chối |
| `read_only_fallback` | `locations.rs` | thư mục đã chọn mất → kho `READ_ONLY` |

### 11.2 SDK

`npm test` (`node --test "test/**/*.test.mjs"`) chạy các test này, cả trong CI. Chúng chạy SDK trong `node:vm` với một `parent` giả trả lời `postMessage` và vài phần tử DOM giả, không cần thư viện DOM.

| Test | Kiểm |
|---|---|
| vẽ lần đầu từ cache trước khi mạng về | thứ tự 5.1.1 |
| gộp thay đổi | 5 `patch` trong một tác vụ → 1 render, `changed` đủ |
| lạc quan rồi lùi | host trả lỗi → phép bị bỏ khỏi `pending`, `value` = `base`, có `setStatus("error")` |
| `base` + `pending` | op1, op2 đang chờ; sự kiện của op1 tới trước reply của op2: op2 không biến mất |
| `rev` cũ bị bỏ | sự kiện `state` với `rev` thấp cùng `epoch` không đè; `epoch` khác hoặc `by: "host"` thì thay |
| cổng khởi động | `refresh "init"` tới ngay sau `ready` không chạy `claim`, `onData` hay handler `items.on` trước render đầu |
| `config` không xếp hàng | `refresh "config"` trong lúc một load chạy 60 s: khoá mới được `peek` và vẽ ngay |
| headless vẫn glance | khung `display:none` (không rAF) vẫn gửi `glance` khi data đổi |
| `each` không đổi khoá vì option vẽ | đổi `mute`/`limit` của RSS không gọi `load` lại |
| `complete` với `each` | `onData` của phần cuối có `complete: true`, các phần trước `false` |
| `hold()` | render chờ tới khi thả |
| `migrate` một lần với hai khung | `CONFLICT` → khung sau không chạy `migrate` lại |
| lớp tương thích | plugin chỉ dùng `storage.*`/`cache.*` chạy như cũ; `onChange` không tới khung gửi |
| khoá nguồn đổi | không bao giờ vẽ dữ liệu khoá cũ |

### 11.3 Widget lab

Lab (`src/lab.js`) thêm bảng **Data**: state khai báo với giá trị, `rev`, cỡ; nguồn với khoá, tuổi, lỗi, nút *Làm như offline*, *Làm lỗi lần sau*, *Làm cũ 1 ngày*; nút *Mở khung thứ hai* để thử đồng bộ hai bản. Kho của lab tách riêng (5.4), nên thử thoải mái.

### 11.4 Kiểm tay

1. Hai To-do cùng list trên hai trang; tick ở trang 1, sang trang 2: đã tick.
2. Vocab: mở panel, đánh dấu 5 từ, đóng: thẻ đã đổi số mà không cần di chuột.
3. Hai RSS không `id` (sửa tay `glyx.yml`); bỏ cái đầu trong drawer; cái còn lại giữ dấu "mới" và trang.
4. Bỏ một To-do theo widget, bấm Undo trên toast: về đúng chỗ, đủ việc.
5. Tắt mạng, mở app: mọi widget có nguồn vẽ dữ liệu lần trước, chấm đỏ, câu "Đang hiện dữ liệu lúc HH:MM". Bật mạng: tự làm mới trong 5 s.
6. Cho máy ngủ 20 phút, đánh thức: widget làm mới trong 10 s, không có dải lỗi kết nối kéo dài.
7. Đổi tab HN `top → new → top`: lần về `top` vẽ ngay.
8. Thêm một mã vào Markets: chỉ một request mới (xem log `fetch`).
9. *Settings › Data*: thấy "63 từ đã thuộc"; *Xoá* bộ nhớ đệm Vocab: từ đã thuộc còn nguyên.
10. Xuất gói, xoá thư mục data, nhập gói: việc To-do, từ đã thuộc, tin đã lưu trở lại.
11. Khôi phục backup config cũ có widget đã bỏ: widget và dữ liệu `user` của nó trở lại.
12. Chuyển thư mục data trong lúc đánh dấu từ liên tục: không có file nào bị ghi lại ở thư mục cũ.
13. Rút ổ chứa thư mục data, mở app: kho chỉ đọc, có lựa chọn, không ghi vào thư mục mặc định.
14. Widget System ở trang 2 được đặt vào pill: pill vẫn cập nhật khi đang xem trang 1.
15. Cập nhật plugin RSS (cài đè): widget tải lại ngay, `seen` cũ chuyển sang v2.

---

## 12. Thứ tự làm

Nhỏ mà dùng được trước. State trước nguồn, nguồn trước render khai báo. Mỗi đợt tự đứng được.

| Đợt | Làm | File | Xong khi |
|---|---|---|---|
| **0. Sửa lỗi đang có** | V6: ghim id trước thao tác cấu trúc (8.3); phát `storage` tới thẻ của panel và tới panel (sửa V3 cho API cũ); lab không ghi kho thật; `cache.set` không nuốt lỗi quota (warn) | `settings/`, `main.js:1321-1325`, `panel.js`, `bridge.rs:517-571`, `glyx-sdk.js:581` | test `remove_does_not_renumber` xanh; Vocab thấy ghi của panel không cần dò |
| **1. Kho state** | `Decl`, `patch`/`ops`/`cas`, `rev`, `@meta`, `@at`, cắt, phát `glyx:state` từ Rust; manifest `state` + kiểm ở `plugins.rs`; lời gọi `state.*`; SDK `state` handle (chưa có `host.widget`) dùng được độc lập: `host.state(name)` | `svc/storage/`, `bridge.rs`, `plugins.rs`, `main.js`, `glyx-sdk.js/.d.ts/.d.mts/.mjs` | test 11.1 phần storage xanh; `host.supports("state")` |
| **2. Tách file, thùng rác, Settings** | `cache/`, `trash/`, quota theo loại, ghi gộp, chuyển `@cache/*`; `storage_info`/`storage_clean` mới; khối *Widget data*; Undo bỏ widget; To-do và Vocab chuyển sang `host.state` | `svc/storage/`, `settings/`, `locations.rs`, `app-settings.js`, `main.js`, `plugins/glyx.todo`, `packages/cleon.vocab` | Settings hiện "63 từ đã thuộc", xoá cache riêng; kiểm tay 1–4, 9 |
| **3. Nguồn** | `source.peek/claim/put/fail` với lease, `frame` và `frame_closed`, cache nguồn, `each`, `shared`, lịch nguồn theo khoá ở Rust (kể cả nhiều nguồn và `retryAt`), backoff, offline (`net_state`), resume; `host.widget` với cổng khởi động, `source` + `state` + `render` + `glance` + `onData` + `onTick`; RSS, Releases chuyển | `svc/source.rs` (mới), `bridge.rs`, `scheduler.rs`, `window.rs`, `main.js`, `panel.js`, `lab.js`, `glyx-sdk.js`, `plugins/glyx.rss`, `plugins/glyx.releases` | kiểm tay 5–8, 15; `glyx.rss.json` < 150 KB |
| **4. Backup và gói** | bản chụp `backup/data/`; *Restore* hỏi dữ liệu và ghim id; gói `.glyx.json` (`Kind::Bundle`) xuất/nhập với luật gộp; `formerly`; `obsolete` | `settings/`, `import/`, `app-settings.js`, `plugins.rs` | kiểm tay 10–11 |
| **5. Phần còn lại** | HN, Markets, Weather, data widget, Monitor chuyển; tick do `host.widget` giữ; bảng Data của Widget lab; tải lại khung khi plugin đổi version | `plugins/*`, `sdk/data-widget.js`, `src/lab.js`, `main.js` | không plugin dựng sẵn nào còn gọi `cache.*` |
| **6. Nguồn host và khung headless** | `from: "system" | "keys" | "aiUsage" | "clock"`; khung headless cho widget có route; `glyx:clock` khi ẩn; `host.alarm`; Timer, System, Keys, Clock, AI usage chuyển | `svc/system.rs`, `svc/keys.rs`, `svc/ai_usage/mod.rs`, `scheduler.rs`, `main.js`, `plugins/*` | kiểm tay 14; pill không đứng khi widget ở trang khác |
| **7. Thư mục data an toàn** | `READ_ONLY` khi chuyển và khi thư mục đã chọn mất | `locations.rs`, `svc/storage/`, `app-settings.js` | kiểm tay 12–13 |

Đợt 0 làm ngay được và không phụ thuộc gì. Đợt 1–2 đã giải V2, V3, V4, V8 cho plugin chỉ có state. Đợt 3 giải V1. Đợt 4 giải V5. Đợt 6 giải V10. Đợt 7 thêm lần quét `maxAge`/`max` hằng ngày còn thiếu của V7, và sửa hai lỗi của thư mục data ở 5.4 (ghi rơi vào thư mục cũ khi chuyển, hai bản lệch nhau khi thư mục đã chọn mất).

Sau mỗi đợt: cập nhật widget-architecture.md §7 (bảng Trạng thái trỏ sang tài liệu này), §13.3e (mặc định scope là `plugin` như code, `bridge.rs:362`, không phải `widget` như dòng 571 đang ghi), và settings.md §2 (cây thư mục thêm `cache\`, `trash\`).

### 12.1 Đợt 1 đã làm

- **Khai báo** (`plugins.rs`): `Manifest` có `state`, `obsolete`, `formerly`. `Manifest::states()` đọc `state` thành `Decl` (`svc/storage/`) và trả cảnh báo theo mọi luật ở 4.8; state sai bị bỏ, plugin vẫn chạy, lời gọi tới nó lỗi `UNDECLARED`. Thêm một cảnh báo không có trong 4.8: trường lạ trong một khai báo (`"maxage"` gõ sai thì không im lặng). Khác 4.8: mẫu `key` đo bằng **byte** (1–96 byte, không phải ký tự), để mọi khoá mẫu sinh ra vừa giới hạn 128 byte của `bridge.rs`. `formerly` chỉ kiểm id hợp lệ, khác id của chính nó, và cùng namespace với plugin bên thứ ba (plugin dựng sẵn nhận ra bằng tiền tố `glyx.`); chưa so với danh sách plugin đang cài vì `check_extras` không biết danh sách đó. `obsolete` chỉ được đọc (dùng ở đợt 4).
- **Kho** (`svc/storage/`): `state_load` và `state_write` (một `enum Write { Set, Patch, Ops, Cas, Delete }` thay cho năm hàm `put`/`patch`/`ops`/`cas` của 8.2), dưới `Mutex` có sẵn. `@meta` = `{format: 2, epoch, v, rev, decl}`; `rev` giữ cả khi khoá bị xoá; `Storage::clear` vẫn xoá cả file nên lần đọc sau có `epoch` mới. `@meta` được tạo trong bộ nhớ ở lần đọc đầu và xuống đĩa cùng lần ghi sau. `@meta.decl` ghi theo từng tên mỗi khi tên đó được ghi, không chụp cả `manifest.state`. `@at/<khoá>` cho map/set/list: mục chưa có giờ được đóng dấu theo vị trí, mới nhất trước (5.3.6), ở lần đọc đầu hoặc lần ghi đầu; `atOf` là hàm của code nên chưa có (đợt 2, khi plugin đầu tiên cần). Cắt theo `maxAge`/`max` khi ghi, lọc theo `maxAge` khi đọc. `kind: "user"` với `max`: lời ghi làm số mục **tăng** quá `max` bị `QUOTA_EXCEEDED`, lời ghi làm giảm vẫn qua, để dữ liệu cũ đã quá trần không bị khoá cứng. `TOO_LARGE` > 256 KB, quota 1 MB như cũ; `delete` không bao giờ bị từ chối vì quota. Quota chỉ từ chối lời ghi làm kho **lớn hơn** khi đã quá 1 MB (so cỡ của khoá, `@at` và `@meta` trước và sau; `storage.set` cũ so cỡ giá trị), nên một kho đã quá trần vẫn xoá bớt được. Lần đọc đầu đóng dấu `@at` nhưng chỉ lưu khi kho vẫn dưới 1 MB; quá thì giữ nguyên file (lần đọc sau đóng dấu lại trong bộ nhớ), để một lần đọc không bao giờ đẩy kho qua quota. Lời ghi lưu đĩa lỗi (đĩa đầy, file bị khoá) trả lại khoá, `@at`, `@meta` như trước, nên lỗi là không đổi gì. Giá trị được chuẩn hoá theo hình: set bỏ phần tử trùng, list bỏ id trùng (giữ cái đầu), sai hình thì `BAD_ARGS`; `patch` vào map mà khoá đang giữ thứ khác (dữ liệu của code cũ) cũng `BAD_ARGS`, không thay bằng `{}`. Id của phần tử set (cho trùng và `@at`) phân biệt kiểu: chuỗi `"1"` và số `1` là hai phần tử; số mang tiền tố `#` trong `@at`, chuỗi bắt đầu bằng `#` thêm một `#`. `*` trong mẫu khoá khớp **ít nhất một** ký tự. `delete_widget` xoá cả `@at/@w/<id>/`.
- **Widget lab**: vẫn là lớp phủ trong bộ nhớ của đợt 0 (`Storage::lab`), chưa là `lab/<instance>.json` (5.4). Lời ghi state của lab chạy trên bản chép của khoá, `@at` và `@meta` rồi vào lớp phủ; file thật không đổi (test `a_lab_preview_never_changes_the_users_state`). Lớp phủ chỉ giữ `rev`/`v` của khoá lab đã ghi, phần còn lại của `@meta` (cả `epoch`) luôn lấy từ kho thật, để `(epoch, rev)` của khoá khác vẫn đi cùng giá trị nó chỉ (test `a_lab_revision_goes_with_its_value`). Lần đọc trong lab không chép gì vào lớp phủ. Sự kiện của lab chỉ tới thẻ lab.
- **Lời gọi** (`bridge.rs`): `state.load`, `state.get`, `state.set`, `state.patch`, `state.ops`, `state.cas`, `state.delete`, `state.legacy`; `plugin_call` thêm `frame`. Khác 8.4: `state.load`/`state.get` trả thêm `name`, `key` (khoá đã giải, là tên khi không có mẫu), `storageKey`, `shape`, `version`: SDK cần `shape` để áp lạc quan đúng phép gộp, và `version` để gắn `v` cho lời ghi (`host.state` không có khai báo trong code). `state.patch`/`state.ops` nhận thêm `default`: giá trị mặc định của trang, host gộp lên nó khi khoá chưa có gì (ví dụ `value` ở 5.3.4 cần `extra: 0` mà host không biết). Mọi lời ghi trả `{rev, epoch, value}` (cả `delete`). `storage.set`/`storage.delete` cũ vào khoá khớp một khai báo (cùng scope) đi đường state với `v = 1`; `storage.set(khoá, null)` là `delete`. Khoá không khai báo giữ đường cũ, không có `rev`. `state.keys`, `state.declare` chưa làm.
- **Sự kiện**: `glyx:state` `{plugin, scope, instance, frame, name, key, rev, epoch, value?}` tới cửa sổ `main` sau mỗi lời ghi; `value` vắng khi > 64 KB (SDK gọi `state.get`).
- **Shell**: `src/frames.js` cấp id khung (`card:n`, đổi mới khi `reloadWidget`; `panel:n`; `lab:n`) và giữ hàng đợi ghi state theo khung. Hàng đợi chờ reply của lời ghi trước rồi mới gửi lời sau, thay cho số `seq` của SDK: `postMessage` của một khung đã tới shell đúng thứ tự gửi. `context` gửi thêm `instance` và `frame` để SDK tính `by`. `main.js` chuyển `glyx:state` tới mọi thẻ của plugin và panel đang mở (`tellPanel` lọc theo `instance` cho `scope: "widget"`); `lab.js` chuyển của `lab.id`. Vòng phát `storage` cũ (`main.js`) giữ nguyên, nên `storage.onChange` chạy như trước; SDK **không** đổi sự kiện `state` thành `storage` (nếu đổi thì callback chạy hai lần). `frame_closed` chưa làm (đợt 3).
- **SDK**: `host.state(name, {key, default, legacy, migrate})` với `base` + `pending` (4.4.1), so `(epoch, rev)`, `by: "host"` luôn thay `base`, `update` thử tối đa 5 lần, `default` dạng hàm chạy một lần mỗi trang, lúc cần đầu tiên: khi mở mà chưa có gì thì lưu bằng `cas`; khi mở đã có giá trị thì chỉ chạy sau một `delete` (của trang này hay trang khác), và giá trị đó chỉ hiện, gửi kèm `patch`/`ops` làm `default`, không tự lưu. `legacy` là chuỗi hoặc mảng chuỗi (`{id}` = id của bản; dạng hàm theo config để `host.widget`), `migrate` có thể async (được `await`), lỗi đồng bộ hay async đều thành `MIGRATE_FAILED`. Lời ghi lỗi bị bỏ khỏi `pending` và reject; chưa gửi `setStatus("error")` (để `host.widget` đợt 3 tự đặt trạng thái). `by: "other"` có trong kiểu nhưng chưa dùng. `supports`: `"state"`, `"state.ops"`, `"state.cas"`. `.d.ts` thêm `StateDecl`, `StateHandle`, `StateOp`, `StateOptions`, `LocalText`, `Duration` và các mã ở 4.9; `.d.mts`/`.mjs` không đổi (`export type *`).
- **Test**: Rust `merge_patch_rfc7386`, `ops_on_set_and_list`, `keep_max_field`, `rev_never_decreases`, `stale_code_rejected`, `cas_conflict`, `stamp_missing_at`, `prune_max_age_and_max`, `size_limits`, `concurrent_ops_lose_nothing` (8 luồng × 100, không phải × 1000: mỗi lời ghi viết lại cả file cho tới khi có ghi gộp ở đợt 2), `a_lab_preview_never_changes_the_users_state`, `a_lab_revision_goes_with_its_value`, `a_read_never_fills_the_store`, `a_store_past_its_quota_can_still_shrink`, `a_write_that_cannot_be_saved_changes_nothing`, `a_map_never_replaces_other_data`, `set_elements_keep_their_type`, `manifest_state_rules`, `state_needs_storage_permission`, `formerly_ids`, `state_targets`, `old_storage_keys_of_a_state`. SDK: `node --test test/sdk/state.test.mjs` chạy `glyx-sdk.js` trong `node:vm` với shell giả, không cần `linkedom`.
- Chưa plugin nào khai báo `state` (đợt 2 chuyển To-do và Vocab).

### 12.2 Đợt 2 đã làm

- **Ba file theo loại** (`svc/storage/`): `Storage::new` nhận thư mục data gốc; mỗi plugin có `data\<plugin>.json` (`user`, `state`, khoá chưa khai báo, `@meta`, `@at`; 1 MB như cũ), `data\cache\<plugin>.json` (`host.cache` `@cache/<id>/…` và state `kind: "cache"`, 4 MB) và `data\trash\<plugin>.json`. File data và file cache của một plugin luôn được đọc cùng nhau, và lúc đó các khoá `@cache/*` trong file data được chuyển sang file cache (một lần; file data vẫn đọc được bằng host cũ), nên `cache.get` lúc khởi động của widget chưa đụng `storage.*` vẫn thấy cache cũ. `get`/`set` cũ tự đi tới file cache cho khoá `@cache/`; `storage.get` của một khoá khai báo `kind: "cache"` đọc qua `state_load`. Khác 8.1: file cache có `@meta` riêng (epoch, `rev`, `v` của state `kind: "cache"`, và `used`: lúc ghi từng khoá), không ghi vào `@meta` của file data, để một lời ghi chỉ chạm một file. Cache hỏng thì bỏ, không đổi tên `.damaged`. Khác 8.1: `cache\` và `trash\` nằm **trong** `data\`, không cạnh nó: thư mục data có thể là thư mục người dùng dùng chung (Settings › Folders, ví dụ `D:\Sync`), nơi `cache\`, `trash\` có thể là của người khác, mà chuyển thư mục data thì chép rồi xoá mọi tên trong `DATA_ITEMS` ở thư mục cũ (và xoá bản chép ở thư mục mới khi lỗi). `DATA_ITEMS` giữ nguyên bốn tên; `data\` mang theo cả hai.
- **Quota theo loại** (5.3.7): file data giữ đúng luật của đợt 1. File cache không bao giờ từ chối vì đầy: quá 4 MB thì xoá khoá cũ nhất tới dưới 3 MB, trừ khoá vừa ghi. Khác 5.3.7: "cũ nhất" là **ghi** lâu nhất (`at` của mục `host.cache`, `@meta.used` của state), không phải dùng lâu nhất, vì đánh dấu lúc đọc thì mỗi lần đọc thành một lời ghi. Một mục cache > 512 KB bị `TOO_LARGE` (4.9). Thùng rác 1 MB, xoá mục cũ nhất. Cỡ được ước lượng theo khoá (`Sizes`): một lời ghi chỉ mã hoá các khoá nó chạm, không mã hoá cả file (8.2); lời ghi khác `edit`/`cache.set` (Settings, thùng rác) đo lại cả file ở lời ghi sau.
- **Ghi gộp** (5.3.8): bộ nhớ đổi ngay; đĩa ghi sau 300 ms không có ghi mới, trễ nhất 2 s, bởi luồng `glyx-storage` (`Storage::start`, gọi trong `AppState::init`; `AppState.storage` thành `Arc<Storage>`). `kind: "user"` ghi ngay, và lỗi lưu thì không đổi gì như đợt 1. Khác 5.3.8: khoá **chưa khai báo** (`storage.set`/`storage.delete` cũ) cũng ghi ngay, vì host không biết đó là dữ liệu người dùng hay dấu; nên Monitor vẫn ghi mỗi phút như cũ cho tới khi nó khai báo state (đợt 5). Lời ghi gộp mà lưu lỗi thì giữ trong bộ nhớ, thử lại sau 2 s, log một lần mỗi lỗi mới, và Settings › Data & backups hiện dòng "Cannot save widget data" (`storage_info.failed`). Điểm xả: `RunEvent::Exit`, trước `app.restart()` của bộ cập nhật, trước `relocate` của `storage_move` (thư mục data), và đầu `storage_info`. Trash và restore ghi ngay.
- **Thùng rác** (8.2, 8.3 mục 3–4): `trash_widget(plugin, id, widget, page)` thay `delete_widget`: chuyển `@w/<id>/…`, `@at/@w/<id>/…` và `@meta.rev`/`@meta.v` của chúng vào `trash\<plugin>.json` dưới `{ "<id>": { at, page, widget, keys, rev, v } }`, bỏ id khỏi `@meta.seen`, xoá khoá của widget trong file cache. Ghi file thùng rác trước file data, lỗi thì trả lại như cũ. Khác 8.1: mục thùng rác giữ thêm `widget` (đối tượng của widget trong glyx.yml) và `page`, để *Restore* trong Settings dựng lại được widget mà không cần shell nhớ; và widget không lưu gì cũng có mục (để id của nó không bị cấp lại trong 7 ngày). Quá 7 ngày bị xoá khi mở app (luồng lưu đọc mọi file thùng rác lúc khởi động), mỗi lần thùng rác của plugin được ghi, và mỗi lần được liệt kê (`trash()`: Settings, `settings_get.trashed`) hay khôi phục (`restore_widget`), nên Glyx chạy ở tray nhiều tuần không còn hiện, cho khôi phục hay giữ id của widget đã quá 7 ngày. `settings::trash_removed` thay `delete_removed_storage` ở `settings_apply` (drawer, Edit layout) và nhập mẫu. Chưa làm: `settings_restore` (khôi phục backup config) vẫn không dọn gì (8.3 mục 2 nói cặp biến mất phải vào thùng rác; để đợt 4 cùng *Restore* hỏi dữ liệu).
- **`widget_restore`** (lệnh Tauri): `{plugin, id, config?, at?: {page, index}, asId?}`; `config`/`at` vắng thì lấy từ thùng rác. Chèn lại với `id` tường minh (`apply_to_file`, kiểm rev), rồi `restore_widget` trả mọi khoá, `@at`, `v`, mỗi `rev` cộng 1 so với lúc đi; `asId` đổi tiền tố `@w/<id>/` → `@w/<asId>/`. Khác 8.4: id đang có trên dashboard → `ID_TAKEN`, không phải `CONFLICT`, vì `apply_to_file` đã trả `CONFLICT` khi glyx.yml đổi trên đĩa; chỉ `ID_TAKEN` làm Settings hỏi rồi khôi phục dưới id mới nhỏ nhất còn trống, `CONFLICT` chỉ báo lỗi. Có comment trong glyx.yml thì trả `COMMENTS_WOULD_BE_LOST` như `settings_apply` (trừ khi đã chọn *Always save*), nhận `dropComments` như nó; shell hỏi rồi thử lại (`settings.js` `restoreWidget`, dùng cho cả Undo và *Restore*). Secret của widget bị bỏ giờ bị xoá sau 10 s (hàng đợi trong `settings/`, xoá nốt khi thoát app), `widget_restore` giữ lại nếu kịp.
- **Id mới bỏ qua thùng rác**: `settings_get` trả `trashed` (id trong mọi thùng rác); Add widget, Nhân đôi (`settings.js` `takenIds`) và Add widget trong Edit layout (`layout-edit.js`) bỏ qua chúng. Edit layout còn bỏ qua mọi id nó có lúc mở: widget bỏ trong phiên chỉ vào thùng rác khi bấm *Done*, nên nếu id của nó được cấp lại trước đó, `trash_removed` thấy cặp `(plugin, id)` cả trước lẫn sau và widget mới nhận dữ liệu, secret của widget cũ. Nhập mẫu: mọi widget không `id` của mẫu được gán id tường minh không trùng id trên dashboard, id trong mẫu hay id trong thùng rác (`settings::pin_new_ids`), và nguồn `label` của mẫu đi theo id mới. Nhập một widget lẻ (gallery, `glyx://`) không có `id` cũng được gán id như Add widget. Đây cũng là sửa cho phát hiện của lần review đợt 0: widget mới không còn thừa hưởng storage hay secret của widget vừa bỏ.
- **`state.keys`** (8.4, 8.7): SDK gửi `{keys: [{name, key}]}` sau mỗi `host.state` mở xong, trừ khi khung là panel (panel Vocab xem cấp khác); host bỏ qua lab và khung `panel:`. Khác 8.1: `@meta.seen[khoá]` là `{ "<instance>": ms }` (mọi widget đã báo khoá đó), không phải một `{instance, at}`, vì hai To-do cùng list báo cùng một khoá; một instance báo khoá khác cho cùng state thì bị bỏ khỏi khoá cũ. Chỉ ghi khi có gì đổi hoặc lần báo trước đã quá 1 giờ, và ghi gộp. Chỉ state `scope: "plugin"` được ghi (khoá theo widget đi theo widget).
- **`storage_info`/`storage_clean`** (8.7): mỗi plugin có file data hoặc cache là một dòng `{id: "plugin:<p>", kind: "widget", plugin, name, installed, used, size, byKind: {user, state, cache, other}, widgets: [{id, title, page}], entries}`. `entries`: mỗi khoá của file data `{key, storageKey, kind, scope, widget?, name?, pattern?, label?, count?, n?, size, used}` (cỡ gồm `@at` của nó), khoá chưa khai báo là `kind: "other"`; cache gộp thành một mục cho mỗi widget và một mục chung. `count` trả nguyên LocalText, Settings ghép `{n}` và chọn ngôn ngữ. `used` của khoá theo mẫu: `"yes"` khi một widget trên dashboard đã báo nó, `"no"` khi không ai báo mà mọi widget trên dashboard đều đã báo khoá của chúng, còn lại `"unknown"`; khoá không mẫu `"yes"` khi plugin có trên dashboard. Plugin đã cài có app `screen` không bao giờ có `"no"` cho khoá scope plugin (`key_used`, xem 8.7). Plugin đã gỡ: khai báo đọc từ `@meta.decl`. Thêm hai mục: `trash` (`widgets: [{plugin, id, at, title, page, size}]`) và `caches` (tổng cache). `storage_clean` nhận `cache:<p>`, `state:<p>`, `reset:<p>:<id>` (state `kind: "state"` theo widget, cùng cache; `user` và khoá chưa khai báo theo widget giữ lại, vì host không phân biệt được khoá `host.storage.widget` của plugin chưa khai báo với dữ liệu người dùng; *Reset* tắt khi widget không có gì để reset), `entry:<p>:<khoá lưu>`, `all:<p>` (xoá file data và cache, epoch mới như `Storage::clear` cũ), `trash`, `caches` và ba mục cũ; `widget:<p>` bị từ chối "unknown item". Mọi phép xoá khoá giữ `@meta` và tăng `rev` của khoá đã khai báo (`Storage::clean`), rồi phát `glyx:state` không `frame` (SDK coi là `by: "host"`, `bridge::tell_host`). Vẫn trả danh sách instance để shell tải lại (trừ cache, thùng rác), cho plugin cũ giữ giá trị trong biến. Khác 8.7: tên id `caches` cho *Xoá hết* bộ nhớ đệm mọi widget (8.7 không đặt tên).
- **Settings** (`app-settings.js`): khối *Widget data* mới giữa *Folders* và *Clean up*; *Clean up* chỉ còn backup cũ, file trạng thái Claude Code, cache WebView2. Mỗi plugin một dòng (cỡ, số widget, tóm tắt "Known words · en 63 · cache 52 KB"), *Show* mở các phần: *Your data* (mỗi khoá `user` một dòng, câu đếm, cảnh báo màu khi không widget nào hiện nó, *Delete…* hỏi kèm số), *Per widget* (*Reset*; widget không còn trên dashboard thì *Delete*), *Marks and places* (*Reset*), *Cache* (*Clear*), *Other data* (*Delete*), *Everything* (*Delete all…*). Rồi *Trash* (*Show* liệt kê từng widget với *Restore*, *Empty*) và *Cache of every widget* (*Clear all*). Chưa có: menu `⋯` với *Xuất dòng này*, *Đổi tên/gộp vào…*, nút *Xuất…/Nhập…* (đợt 4). Chữ tiếng Anh như phần còn lại của Settings; nhãn state theo ngôn ngữ hệ thống (`form.js` `text`).
- **Undo bỏ widget** (8.5): bỏ widget trong drawer (`settings.js` `confirmRemove`) hiện toast *Removed "…". Undo* (`main.js` `settingsEnv.undoRemove`, toast của `dialog.js`), Undo gọi `widget_restore` với vị trí cũ. Chưa có toast cho widget bỏ trong Edit layout (khôi phục ở Settings › Data & backups › Trash).
- **To-do** (7.4, 9.3): `manifest.state.items` (`plugin`, `user`, `list`, `key: "todo:*"`), code dùng `host.state("items", {key: "todo:" + (list || "default").trim()})`; bỏ `queue`, `change(fn)`, `reload`, `storage.onChange`, `pointerenter`. Thêm/sửa/tick/xoá là `ops`; Undo chèn lại theo `{after: id}` thay cho vị trí. Đang sửa một việc thì thay đổi tới chỉ cập nhật `items`, vẽ khi rời ô, dù lần sửa đó làm gì (sửa hay xoá một việc widget khác đã xoá không đổi gì nên tự nó không vẽ). `key` chỉ đổi khi `host.state` mở xong (`wanted` cho lần mở đang chờ); mở lỗi thì đóng handle cũ và để trống list, để không vẽ hay ghi list cũ dưới tên mới. Một list có tên chỉ toàn khoảng trắng cho khoá `todo:` không khớp `todo:*` (`*` cần ít nhất một ký tự, 12.1), widget báo lỗi thay vì đọc khoá đó.
- **Vocab** (7.2, 9.3): `manifest.state` khai `known` (`set`, `user`, `known:*`), `daily` (`daily:*`), `voiceHint` (`voiceHint:*`), `at` (`widget`, `at:*`), `seed` (`widget`); chưa có `learning` (chưa có tính năng). Code mở năm handle sau khi nạp gói (`openStates`, cùng khoá như cũ, không chép dữ liệu); bỏ `pending`, `saving`, `flushKnown`, `storedKnown`, `storage.onChange`. `refresh` của manifest (10 phút) giữ lại tới khi có đồng hồ khi ẩn cửa sổ (8.5, đợt 3): không có nó, scheduler bỏ qua widget và `onTick` dừng khi cửa sổ ẩn, nên từ của ngày trên tray và pill không đổi qua đêm. `toggleKnown` là `ops add/remove`; bỏ đánh dấu xoá cả id cũ trỏ tới từ đó qua `pack.renamed` (code cũ ghi lại cả tập đã đổi tên nên làm việc này ngầm). `rollDaily` dùng `update()` trên giá trị đang lưu, nên hai widget qua ngày cùng lúc ra một từ; lỗi thì vẫn hiện từ đã chọn mà không lưu. `seed` là `default` dạng hàm. Toast "bộ nhớ đầy" giữ lại (SDK chưa tự báo lỗi ghi).
- **Test**: Rust `cache_moves_out_of_data`, `quota_per_kind`, `batched_writes_reach_the_disk`, `trash_and_restore` (gồm `asId` và quá 7 ngày), `a_trash_that_cannot_be_saved_keeps_the_data`, `trashes_what_one_widget_left` (thay `deletes_what_one_widget_left`), `state_keys_say_what_is_used`, `clean_keeps_revisions`, `trash_ids_not_reused` (`fresh_id`, `pin_new_ids`, `ID_TAKEN` của `restore_patch`), `storage_info_rows`, `a_shared_folders_own_cache_and_trash_are_left_alone` (`locations.rs`); `cache_moves_out_of_data` đọc khoá cache trước, `trash_and_restore` kiểm cả hết hạn khi file thùng rác vẫn mở; test cũ đọc file ở `data\` và xả trước khi đọc đĩa. `concurrent_ops_lose_nothing` chạy 8 × 250 lời ghi `kind: "state"` (không phải 8 × 1000: mỗi lời ghi vẫn chép và đo cả tập, bản debug chạy tới 150 s). SDK: "a card says which key it uses, a panel does not".

### 12.3 Đợt 3 đã làm

- **Nguồn trên host** (`svc/source.rs`, mới): `Sources` trong `AppState.sources`, một `Mutex`. Khoá là `(plugin, nguồn, keyHash, part)`, cộng `owner` khi mục là của riêng một bản. Mục cache nằm trong file cache của đợt 2 (`data\cache\<plugin>.json`) ở khoá `@src/<nguồn>/<keyHash>[~<owner>][/<part>]`, giá trị `{data, at, error, errAt, fails, until, users, used, keep}`; ghi qua `Storage::source_set` (như `cache.set`: không bao giờ từ chối vì đầy, mục > 512 KB là `TOO_LARGE`; `evict` xếp mục nguồn theo `used`). Phần sống trong bộ nhớ: mỗi khoá có các khung đang dùng (`frame` → `{instance, every}`), lease, khung đang chờ, `next`, `retryAt`. Lời gọi `source.peek`, `source.claim`, `source.put`, `source.fail` qua `plugin_call` (`bridge.rs`), không cần quyền; lệnh Tauri `frame_closed {frame}` và `net_state {online}` (đăng ký ở `main.rs`).
  - **Chu kỳ** của một khung: `refresh:` của bản trong glyx.yml (`Instance.own_refresh`, mới) > `every` của nguồn > `manifest.refresh.default`; chu kỳ của khoá là chu kỳ ngắn nhất trong các khung đang dùng nó. Lần chạy theo lịch đầu tiên là một chu kỳ (±10 %, như `scheduler.rs`) sau `at` của dữ liệu đang có, hoặc sau lúc đăng ký khi không có. Sau mỗi `put`, `next` = lúc đó + chu kỳ (±10 %).
  - **`claim`**: offline → `skip` + `OFFLINE` (không đốt backoff, không ghi gì); khung khác giữ lease còn hạn → `wait` (khung được ghi vào danh sách chờ); còn lại theo bảng 5.2.2 (`init`/`config`/`route`/`manual` không fresh: `skip` khi dữ liệu không lỗi và trẻ hơn nửa chu kỳ, chu kỳ 0 thì khi còn trong `keep`; `interval`: `skip` khi khung khác vừa chạy trong nửa chu kỳ; `resume`: `skip` khi trẻ hơn một chu kỳ; `retry` và ↻ luôn `run`). Đang bị giới hạn tần suất (`until` của mục còn ở tương lai) thì mọi lý do trừ `retry` và ↻ (`manual` + `fresh`) được `skip` kèm lỗi đã lưu và `retryAt`; `until` nằm trong mục trên đĩa nên sống qua việc thẻ được dựng lại (đổi trang rồi quay lại), và khoá dựng lại lấy nó làm `retryAt`. Khung đã `frame_closed` trong 60 s qua bị từ chối `claim` (`FRAME_CLOSED`): `frame_closed` chạy đồng bộ còn `plugin_call` thì async, nên claim trang cũ gửi ngay trước đó có thể tới sau và làm khung chết thành người dùng, người giữ lease và người nhận tick của khoá mãi mãi. `run` trả `{lease, startedAt, every, next}`; lease hết sau 90 s. Cùng khung `claim` lại thì lease cũ bị thay. Mọi trả lời mang `every` (chu kỳ thật) và `next`, để SDK tính `stale` và `status.next`.
  - **`put`/`fail`** chỉ nhận lease còn sống, hoặc lease đã hết (hết hạn — kể cả lúc vừa hết mà vòng 1 s chưa kịp nhả —, khung đóng, bị thay; nhớ 10 phút) có `startedAt` mới hơn `at` của mục; còn lại `STALE_LEASE`, không lưu, không phát. `put` xoá lỗi, `fails`, `retryAt`, đặt lại `next`, thêm instance vào `users` (tối đa 16). `quality: "partial"` lưu lỗi `PARTIAL` cạnh dữ liệu mới. `fail` tăng `fails`, đặt `retryAt` theo backoff 30 s, 1 phút, 2 phút, 5 phút rồi chu kỳ (không quá chu kỳ; chu kỳ 0 thì cứ 5 phút một lần), `RATE_LIMITED` ít nhất 15 phút, `error.retryAfter` (giây, từ `Retry-After`) nếu dài hơn; dữ liệu quá `keep` bị bỏ. `RATE_LIMITED` hay có `retryAfter` thì ghi `until` = `retryAt` (xem `claim`); `put` xoá nó. Lần lỗi đầu của một khoá trong 60 s sau khi thức hay có mạng lại được thử lại sau 10 s, không tính — trừ khi là giới hạn tần suất, vốn tự nói phải chờ bao lâu.
  - **Lịch** chạy trong vòng 1 s của `scheduler.rs` (`Sources::due`): lease hết hạn → `glyx:source {claimable: true}`; khoá đến hạn → `glyx:tick` một đối tượng `{plugin, instance, frame, source, keyHash, owner, parts, reason: "interval" | "retry"}` tới **một** khung (thẻ trước panel, không bao giờ thẻ lab); các phần khác của cùng khoá sắp đến hạn (trong 10 % chu kỳ) đi cùng, nên một widget tải các phần cùng lúc. Đang chờ `retryAt` thì lịch không chạy khoá đó sớm hơn. Cửa sổ ẩn: khung nhận tick được chọn trong các khung của widget có route nhãn (khay, pill), như `scheduler.rs`; khoá không có khung nào như vậy thì không chạy. (Chọn khung đầu rồi mới xét route thì widget trong khay dùng chung feed với một thẻ thường sẽ đứng yên khi cửa sổ ẩn.) Offline: không có gì đến hạn. `scheduler.rs` bỏ qua các instance đã có khoá nguồn (`Sources::instances`), nên plugin `onRefresh` vẫn nhận tick cũ (mảng id) còn widget khai báo nguồn thì không bị tải hai lần.
  - **Chia sẻ và quyền** (8.4): mặc định `shared: true`. Mục là của riêng bản (`owner`) khi nguồn khai `shared: false`, khi plugin không có `storage` (dù trang xin gì), và với instance lab. Plugin không có `storage`: mọi mục `@src/` của nó tổng tối đa 1 MB, mục ghi lâu nhất đi trước (`source_set(…, room)`).
  - **`keep`** (mặc định 1 ngày, `"forever"`): `peek` không trả dữ liệu quá `keep`; `fail` bỏ nó khỏi mục. Mỗi giờ, mục `@src/` của các file cache đang mở mà không khung nào dùng và đã quá `keep` (tính từ lần ghi cuối) bị xoá. Bỏ widget (`trash_widget`) hay xoá dữ liệu của nó (`Clean::Widget`) xoá luôn mục riêng của nó (`@src/<nguồn>/<keyHash>~<id>[/<part>]`), cùng với `@cache/<id>/`, để mục chết không chiếm 1 MB của plugin không có `storage` và id dùng lại không thừa hưởng dữ liệu cũ.
  - **Sự kiện** `glyx:source {plugin, source, keyHash, part, owner, kind: "put" | "fail" | "release", at, error, instance, frame, claimable?, data?}`; `data` có khi ≤ 64 KB.
- **SDK** (`sdk/glyx-sdk.js`): `host.widget(def)` với `source` (`load`, `key`, `each`, `every`, `keep`, `staleAfter`, `trim`, `valid`, `shared`), `state`, `tick`, `view`, `render`, `glance`, `icons`, `onData`, `onState`, `onTick`, `hold`; trả `WidgetHandle` (`state`, `config`, `data`, `status`, `refresh`, `invalidate`). Cổng khởi động đúng 4.6: `config` → khoá → `state.load` (một lời gọi cho mọi state) + `source.peek` + icon song song → `migrate`/`legacy` → `render` đầu (đồng bộ, khi khung hiện) → mở cổng → `claim` với lý do nặng nhất đã giữ (`config`/`route` tới trước khi hỏi `config` thành `init`; tới sau lúc đã hỏi thì ở cổng làm lại như `refresh "config"`/`"route"` trước, rồi claim các phần còn lại với lý do đã giữ, để tuỳ chọn hay route mới không bị mất) → handler `items.on`/`actions.on`/`onPanelResult` và sự kiện `source` tới sớm chạy theo thứ tự. `refresh "config"`/`"route"` không xếp hàng: đọc config (route: không), tính lại khoá, phần có khoá đổi bị `abort` và `source.leave`, `peek` khoá mới, vẽ (cache hoặc `null`, không bao giờ dữ liệu khoá cũ), `claim` phần mới với lý do đó; state có `key(config)` đổi mở khoá mới. Gộp theo microtask; mỗi lần gom luôn gửi `glance` và `setStatus` (chỉ khi khác lần trước), `render` theo rAF, chỉ khi `visibilityState` không `hidden` và `context.visible !== false`, không bao giờ lồng nhau, ném lỗi thì `setStatus("error", "render: …")`. `hold()` giữ tối đa 30 s, xét lại ở `focusout`/`pointerup`/`keyup`. `status` theo 4.2 (gộp `parts` cho `each`, `PARTIAL` khi còn phần có dữ liệu), ánh xạ sang chấm theo bảng 4.2 và gửi kèm `{at, stale}`. `onData` chạy sau khi dữ liệu đã vào và trước render, `runner` true ở khung đã `put`, `complete` theo từng lần claim. Khung chạy `load` cũng giữ dữ liệu đã qua `trim` như mọi khung khác của khoá (một feed 100 tin không còn là 100 ở khung này, 60 ở khung kia). Sự kiện `source` và trả lời `claim` đi hai đường khác nhau: nếu `put`/`fail` của khung khác tới trước câu trả lời `wait` thì phần coi như xong (không còn `loading`, lần claim được tính xong); nếu `claimable` tới trước thì claim lại. Dữ liệu bị bỏ vì quá `keep` thêm `"data"` vào `changed`. `load` tối đa 6 song song, `ctx.fetch` mang `fresh` của lần đó và ném `ABORTED` sau khi bị huỷ, 90 s thì huỷ (`TIMEOUT`). `host.hash` (SHA-256 thuần JS, base64url, nhớ 1000 kết quả), `host.partial`, `host.reject`; `host.setStatus(status, message, {at, stale})`; `supports`: `"widget"`, `"source"`, `"source.each"`, `"source.shared"`, `"hash"`. Plugin cũ không đổi gì: `onRefresh` nhận `resume`/`retry` thành `interval`, `route` thành `manual`. `.d.ts` thêm `WidgetDef`, `SourceDef`, `LoadCtx`, `LoadResult`, `RenderArgs`, `SourceStatus`, `Changed`, `DataEffectArgs`, `WidgetHandle`; `RefreshReason` thêm `route`, `resume`, `retry`.
- **Shell**: `frames.js` có `frameClosed(frame)`. `main.js` gọi nó cho thẻ rời trang hay bắt đầu lại (`renderPage`) và trước khi `reloadWidget` đổi khung; `panel.js` khi đóng panel; `lab.js` ở `destroy` của `previewCard`. `glyx:source` tới mọi khung của plugin (thẻ, panel; mục có `owner` chỉ tới khung của bản đó; của lab chỉ tới thẻ lab của nó), SDK lọc theo `keyHash`/`part`. `glyx:tick` dạng đối tượng chỉ tới đúng khung (thẻ hoặc panel) với `{event:"refresh", data: reason, source: {source, keyHash, parts}}`; dạng mảng như cũ. `online`/`offline` → `net_state`, lúc mở app cũng gửi; `online` và `glyx:resume` → sau 3 s mọi thẻ và panel nhận `refresh "resume"`. Panel đổi route gửi `refresh "route"`. `setStatus(w, status, message, {at, stale})`: dải lỗi viết "… Showing the data of HH:MM" (ngày khác thì thêm ngày), chấm nhạt và tooltip "As of HH:MM" khi `stale`, "Updated X min ago" theo `at` mới nhất. Theme gửi cả cho panel đang mở. `context.visible` cho thành viên stack (gửi lại khi đổi thẻ hiện). Card mang `pluginVersion`; `reuse()` không giữ khung khi version đổi và đóng panel của plugin đó (kiểm tay 15).
- **RSS** (`plugins/glyx.rss`, 0.4.0): `host.widget` với nguồn `each` theo URL feed (`key` rỗng, `keep: "1d"`, `trim` 60 tin mỗi feed), `hidden`/`opened` (plugin/state/map, 30d/400, cùng khoá cũ) và `seen` (widget/state, khoá mới `seen2`, `version: 2`, giá trị `{feeds: hash(bộ feed), keys: [hash(khoá tin)]}`, `legacy` chỉ `@w/{id}/seen`), `tick: "minute"`, `glance`. "N mới" giữ nghĩa cũ: `onData` khi `complete` so với `seen` đọc trước khi ghi, gieo khi chưa có hay bộ feed đổi. Mọi cách vẽ, mute, phân trang, More, ẩn/hiện lại/Undo, xem tin đã ẩn, tin đã mở xám đi, ảnh, gộp "+N", năm biến thể và ticker giữ nguyên; chỉ "N feed lỗi" đọc từ `status.parts`. Đổi `mute`, `limit`, `pages`, `showImages` hay variant không tải lại. Thay đổi chỉ có `status` (và `now`) chỉ cập nhật dòng "N feed lỗi", không vẽ lại tin, để slide và ticker không chạy lại từ đầu mỗi lần claim. `glance` tự tính cách ghi nhãn (báo/site) từ các tin, vì SDK gửi nó trước khi vẽ. Không có feed: `render` báo lỗi ở mọi lần vẽ, với lỗi của URL hỏng khi có, thay vì "Không có nguồn tin" chung chung.
- **Releases** (`plugins/glyx.releases`, 0.2.0): nguồn `each` theo repo, `key: {prereleases}`, `keep: "7d"`, chu kỳ của manifest (1 giờ); 403/429 → `RATE_LIMITED` kèm `Retry-After`. `load` chỉ trả mọi bản của repo (ngày là ms), `top`, `more`, `burst`; phần "earlier" theo `limit` tính khi vẽ (`listOf`), nên đổi `limit` không tải lại. `seen` → khoá mới `seen2` (plugin/state/map, `keepMax: "date"`, `version: 2`, `{repo: {tag, date}}`), đọc `seen` cũ qua `legacy` với `date: 0`; bỏ `inTurn`, `readSeen`, `markSeen`, `storage.onChange`, `host.cache`. Đánh dấu repo mới thấy trong `onData` (idempotent, `keepMax` chặn lùi). Không còn repo nào thì danh sách trống và dòng glance ghi "No releases", như trước.
- **Test**: Rust `source_claim`, `lease_and_frame_closed`, `offline_skips_without_backoff`, `backoff_schedule`, `schedule_by_key`, `keep_expiry`, `shared_dedupe`, `permission_limits`, `hidden_window_ticks_a_routed_user`, `rate_limit_holds_every_claim`, `a_closed_page_claims_no_more`, `a_lease_that_just_ran_out_still_puts`, `lab_starts_from_the_users_data` (`svc/source.rs`); `trash_and_restore` thêm mục nguồn riêng (`svc/storage/`). SDK `test/sdk/widget.test.mjs` (`node:test` + `node:vm`): `host.hash` so với `node:crypto`, cổng khởi động, gộp, ánh xạ trạng thái, `each`/`complete`/`runner`, chờ rồi `claimable`, khoá đổi, khung ẩn vẫn glance, `hold`, `legacy` theo config, lý do cũ cho `onRefresh`, trạng thái plugin tự đặt giữ qua tick, tuỳ chọn mới trong lúc khởi động, sự kiện tới trước câu trả lời `wait`.

Khác thiết kế, và vì sao:

- **SDK băm khoá nguồn**, không phải host (4.3, 4.3.2): `keyHash` = 16 hex đầu của SHA-256 trên JSON chuẩn hoá (khoá đối tượng xếp thứ tự), tính trong SDK (đã có SHA-256 cho `host.hash`). SDK cần băm để khớp sự kiện với khoá của mình; host chỉ kiểm hình dạng (1–64 ký tự `[A-Za-z0-9_-]`) và không bao giờ thấy giá trị khoá. Vì vậy mục cache không có trường `key` (JSON của khoá để hiện) như 5.2.1.
- **Lời gọi thêm `source.leave {source, key, part?}`**: khung báo thôi dùng một khoá (config đổi, `invalidate("view")`), để lease của nó được nhả ngay và lịch không gửi tick cho khoá nó đã bỏ. 8.4 chỉ có `frame_closed` cho cả khung.
- **`glyx:source` tới mọi khung của plugin**, SDK lọc (8.5 nói "khung có `keyHash` đó", SDK báo khoá qua `context`): đơn giản và không cần shell giữ bảng khoá; mục `owner` vẫn chỉ tới bản đó. Sự kiện thêm `kind` và `owner`; `glyx:tick` thêm `frame`, `keyHash`, `parts`, `owner` để tới đúng khung và đúng phần.
- **Thức dậy** đo bằng đồng hồ tường trong vòng 1 s (bước nhảy > 60 s) và phát `glyx:resume`, không nghe `WM_POWERBROADCAST` (5.2.4): không cần móc vào vòng thông điệp của cửa sổ, và cũng bắt được trường hợp máy treo lâu. `window.rs` không đổi.
- **`put` quá 512 KB** trả `{at: null, error: {code: "TOO_LARGE"}}` thay vì lỗi, để host vẫn phát `claimable` cho khung đang chờ (lease đã dùng); SDK vẫn vẽ dữ liệu đó trong phiên và ghi log.
- **Lab**: mục nguồn của instance lab là của riêng nó và chỉ nằm trong bộ nhớ của `Sources` (không lên đĩa); `peek` rơi xuống mục chung khi lab chưa có. `lab_open` xoá các mục đó cùng lúc với storage của lab (`Sources::lab_clear`), nên mở lại lab bắt đầu từ dữ liệu của người dùng; tối đa 64 mục cho mọi instance lab (xem trước nhiều preset), mục dùng lâu nhất đi trước. Không có `lab/<instance>.json`, không có `lab_close` (5.4, 8.4): nhiều thẻ lab dùng chung một instance nên gỡ instance ở `destroy` của một thẻ sẽ làm hỏng các thẻ còn lại; để đợt có bảng Data của lab. Thẻ lab không bao giờ nhận tick lịch (như `scheduler.rs`, chỉ widget trên dashboard).
- **Chưa làm** (theo §12 là đợt sau, hoặc ngoài phạm vi đợt này): `sources` nhiều nguồn và `remember` (đợt 5), `revive` và nguồn host `from` (đợt 6), khung headless, `glyx:clock`, bảng Data của lab; lớp nháp `Draft` khi xem trước trong drawer (5.4, 8.5 hàng "Xem trước"): xem trước vẫn tải lại thẻ thật, nên một lần xem trước RSS có thể gieo `seen` với bộ feed nháp.
- **RSS** không đặt `every` (§7.1 ví dụ `10m`): giữ chu kỳ 15 phút của manifest như hôm nay. `page` không thành state (vẫn là view của phiên như hôm nay; lưu trang là tính năng mới). `saved`, `later` chưa làm (bước sau). `atOf` chưa có (12.1), nên lần đọc đầu đóng dấu `@at` của `hidden`/`opened` cũ theo vị trí: RSS cũ lưu chúng mới nhất trước, nên `max: 400` giữ đúng các mục mới nhất; `maxAge` 30 ngày của các dấu cũ tính từ lúc nâng cấp. `manifest.obsolete` khai `layout:*`, `seen:*`, `@w/*/seen` nhưng chưa có gì quét (đợt 4); `@cache/<id>/stories` cũ nằm lại trong file cache tới khi bị đẩy ra hay widget bị bỏ. Không còn ném lỗi khi mọi feed lỗi: lỗi gộp của nguồn (lỗi của feed hỏng gần nhất) lên dải lỗi; "Không có nguồn tin" là `setStatus("error")` từ render.
- **Releases**: `migrate` không đọc được `date` từ `@cache/<id>/releases` cũ (`state.legacy` không đọc khoá `@cache/`), nên dấu chuyển sang có `date: 0`; `isNew` khi đó cư xử như cũ (bản mới nhất của repo là mới cho tới khi nó là bản đã đánh dấu), lần bấm sau ghi ngày thật.
- **`complete` khi phần cuối lỗi**: `onData` chỉ chạy cho dữ liệu tới; nếu phần cuối của một lần claim lỗi (hay bị `skip`) mà đã có phần khác mang dữ liệu, SDK gọi `onData` thêm một lần với `complete: true` và không có `part`, để việc cần mọi phần (gieo `seen`) vẫn chạy.
- **`now`** đổi ở mỗi lần vẽ, không chỉ theo `tick`; `changed` chỉ chứa `"now"` khi tick tới. Tick `hour`/`day` căn theo giờ của trang (cùng múi giờ hệ thống như `host.timeZone` hôm nay).
- **Stack**: `context.visible` dừng vẽ của thẻ ẩn; khi hiện lại SDK vẽ một lần với mọi thay đổi tích luỹ.
- **Plugin tự gọi `setStatus`** giữ tới khi trạng thái của nguồn đổi (SDK chỉ gửi trạng thái nguồn khi JSON của nó khác lần gửi trước), không chỉ tới lần gom sau: nếu không, tick phút của RSS không có feed thay lỗi "Không có nguồn tin" bằng "ok". Lỗi `render: …` mất ở lần vẽ đầu tiên không ném (SDK gửi lại trạng thái nguồn trước lần vẽ đó).
- **RSS `seen`** chỉ đọc `@w/{id}/seen` qua `legacy`, không đọc `seen:<feeds>` (§7.1): từ khi nâng cấp không còn gì ghi khoá chung đó, nên một widget mới (thêm, nhân đôi, preset) đọc nó sẽ thấy mọi tin từ lúc nâng cấp là "mới". Widget không có khoá riêng bắt đầu trống, lần tải đầu không đếm gì là mới. Widget cũ chỉ có `seen:<feeds>` (bản rất cũ) mất "mới" một lần.

### 12.4 Đợt 4 đã làm

- **Bản chụp cùng backup config** (`backup.rs`, mới): `write_with_backup(path, dir, old, new, data: Option<&Storage>)`; `apply_to_file` và `replace_file` nhận thêm `data` và mọi bên gọi thật truyền `Some` (`settings_apply`, `widget_restore`, `add_widget` và nhập mẫu của `import/`), `upgrade_file` và `settings_restore` truyền `None`, test truyền `None`. Sau khi ghi `glyx-<stamp>.<ext>`, `backup::snapshot` xả kho (`Storage::flush`), lấy mọi khoá `kind: "user"` của mọi plugin (`Storage::export`) và so `{plugin: {khoá: rev, "@epoch": epoch}}` với `backup\data\index.json`; khác thì ghi `backup\data\<stamp>.json` với **đúng** stamp của yml (cả `-2` khi hai bản trong một giây). Quá 5 MB thì tệp chỉ có plugin đổi và `base: <stamp trước>`; `backup::load` áp chuỗi từ bản đầy đủ (tối đa 64 tầng, vòng lặp là hỏng). Ghép: `backup/glyx-<stamp>.yml` dùng bản chụp mới nhất có stamp ≤ (so theo giây rồi số `-n`). `backup::prune` chạy trong `prune_backups` và sau *Clean up › Old config backups*: giữ bản mà một yml còn giữ dùng, các `base` của nó, và bản mới nhất. Công tắc *Back up your data with the config* (Settings › Data & backups › *Config backups*, mặc định bật, `state\prefs.json` `backupData`, lệnh `data_backup`). Bản chụp không ghi được thì log, không chặn lần lưu.
- **Khai báo của plugin trong kho**: `write_with_backup` chỉ có `&Storage`, nên `Storage::declare` nhận khai báo của plugin đã cài ở mỗi lần quét plugin (`AppState::reload`); plugin đã gỡ đọc từ `@meta.decl` (`plugins::decls_from_raw`, dùng chung với `settings::decls_of`).
- **Restore** (`settings_restore {name, mode}`, `settings_restore_preview {name}`): đọc bản chụp đi cùng *trước* khi ghi (lần dọn có thể xoá nó). Widget không `id` của backup được ghi `id` nó có trong backup (`pin_ids`), trừ file YAML có comment của người dùng (giữ nguyên văn, đánh số vẫn như nhau). Widget biến mất vào thùng rác (`trash_removed`), secret của chúng bị xoá sau 10 s như ở Settings; widget backup đem lại mà đang nằm trong thùng rác được `restore_widget` trả đủ dữ liệu (cả ở *Config only*). `mode: "data"`: `backup::merge` gộp state `user` `scope:"plugin"` theo 9.4; state `user` `scope:"widget"` chỉ cho widget đang có trên dashboard sau khi khôi phục (tức là của backup), và chỉ khoá máy này không có. Preview trả `changes` (theo plugin và state: `added`, `updated`), `widgets`, `untrash`; Settings hỏi *Restore your data from then too?* với *Config and data* / *Config only* / *Cancel* khi có gì để trả, không thì hỏi như cũ.
- **Luật gộp** (`svc/storage/`: `merge_entry`, `merge_in`, `merge_value`, dưới `Mutex` qua `edit_with`, `edit` có thêm khoá phụ): khoá máy này chưa có thì nhận nguyên giá trị, ở `v` của nó, `@at` của gói (thiếu thì đóng dấu theo vị trí); cùng `v` thì set hợp, map theo mục (`@at` mới hơn, hoặc `keepMax`), list theo id (`@at` mới hơn; mục mới chèn sau mục đứng trước nó trong gói mà máy này có, không thì trước mục đứng sau, không thì cuối), value giữ của máy này trừ khi chọn lấy của gói; rồi cắt theo `maxAge`/`max`, kiểm 256 KB và quota, `rev + 1`, `@meta.decl[tên]`. Khác `v` thì vào `@import/<khoá>` = `{v, value, at, take}`; `v` > `version` của plugin đã cài thì `TooNew`, không ghi. Chạy khô (`dry`) cho preview. `trash_widget`/`restore_widget` mang theo `@import/@w/<id>/…`.
- **SDK** (`glyx-sdk.js`): `state.load` trả thêm `held` (giá trị trong `@import/<khoá>`); `openState` mở xong thì `mergeHeld`: `migrate` từ `held.v` lên `version` rồi gọi `state.merge {name, key, value, v}`, host gộp theo 9.4, xoá khoá giữ trong cùng lần ghi và phát `glyx:state` không `frame` (`by: "host"`). `state.legacy` gửi thêm `name` (xem `obsolete`). Test: "a value a bundle brought at an older version is migrated, then merged on the host", "a held value a newer version wrote, or one that fails to merge, waits; the state opens".
- **Gói `.glyx.json`** (`backup::bundle`, `data_export {state?, only?}`): `{format: "glyx-bundle", version: 1, exported, app, config, data: {<plugin>: {plugin: <version>, decl: {tên: khai báo}, entries: [{name, scope, key, widget?, shape, v, value, at?, optional?}]}}}`; mặc định chỉ `user`, `state: true` thêm `kind: "state"` (đánh `optional`); không bao giờ cache, khoá chưa khai báo, secret, `state\`. Hộp lưu file là `tauri-plugin-dialog` phía Rust (`blocking_save_file`, như `storage_pick_folder`), Rust ghi file. `only: [{plugin, key}]` là *Export…* của một dòng: không kèm glyx.yml.
- **Nhập gói** (`import/`): `kind_of` nhận `"format": "glyx-bundle"` **trước** nhánh mẫu → `Kind::Bundle`, `Pending::Bundle((Bundle, rev))`. Trần 16 MB cho mọi file không phải `.zip` (thả lên cửa sổ, dòng lệnh, *Import…*), kiểm trên độ dài base64 trước khi giải (`decode_file`); `.zip` vẫn 4 MB, mẫu và widget vẫn 512 KB trong `prepare`. Màn xem trước (`bundle_summary`): theo plugin số sẽ thêm (`describeChanges` của shell), số widget nhận lại dữ liệu riêng, plugin chưa cài, mục cần bản plugin mới hơn, mục chờ widget chuyển phiên bản, số value khác nhau, và glyx.yml của gói như một mẫu (`prepare(Kind::Template)`). `import_apply {nonce, page, mode, values, optional}`: `mode: "config"` áp glyx.yml của gói như mẫu (`use_template`: `pin_new_ids` + `replace_file` kèm bản chụp), mục `scope:"widget"` đổi `widget` theo cặp của `rekey` (nay trả cả `(cũ, mới)`, `Pending::Template` giữ chúng) và của `pin_new_ids`; mục của widget không có trên dashboard bị bỏ. Trả `Report` để shell báo bằng toast. Plugin chưa cài: dữ liệu vẫn vào `data\<plugin>.json` với `@meta.decl` của gói. *Import…* trong Settings (`data_import_pick`) chọn file rồi đi qua `import::open_file` như file thả lên cửa sổ.
- **`formerly`**: `Manifest::formerly_ids()` (hợp lệ, khác id của nó, plugin dựng sẵn mọi id, bên thứ ba cùng namespace). `Storage::adopt` chép khoá `scope:"plugin"` mà plugin mới khai báo (không `kind: "cache"`, không `@cache/`, `@w/`, `@…`) và file mới chưa có, kèm `@at`, `@meta.v`, `rev` = max(cũ, mới) + 1; file cũ ghi `@meta.copied`, bị xoá cùng file cache của nó khi mọi plugin đã khai id đó (và được phép) đã chép. Plugin dựng sẵn chép ở mỗi lần quét plugin (`backup::adopt_formerly`, `AppState::reload`), plugin bên thứ ba chờ: Diagnostics liệt kê (`settings_get.adopt`) với *Allow* (`data_adopt`). Claude usage và ChatGPT usage **chưa** khai `formerly`: manifest của chúng chưa khai `state` nào (`alerts` vẫn là khoá chưa khai báo), nên không có gì để chép; để đợt 5 cùng lúc chúng khai `alerts`.
- **`obsolete`** (`Manifest::obsolete_patterns`, `Storage::sweep_obsolete`, `backup::sweep`): mẫu không `@` (khoá chung), `@w/*/<khoá>`, và thêm `@cache/*/<khoá>` (mục `host.cache` cũ trong file cache); tối đa một `*`, phải có ký tự khác `*`, mẫu chồng khoá của một state khai báo bị bỏ với cảnh báo (`check_extras`). Quét lúc mở app sau 60 s rồi mỗi 24 h (luồng `glyx-sweep`), chỉ plugin đã có file. RSS khai thêm `@cache/*/stories`, Releases khai `obsolete: ["@cache/*/releases"]` (12.3: hai khoá này nằm lại). Test: `obsolete_sweep`, `obsolete_patterns`.
- **Settings › Data & backups** (`app-settings.js`): dòng *Move your data* (*Export…* hỏi có kèm vị trí và dấu; *Import…*); mỗi dòng *Your data* có *Export…*, *Merge…* (khoá theo mẫu: gộp vào dòng khác cùng state hoặc đặt tên mới, `storage_merge_key`), *Delete…*; công tắc backup; Restore hỏi dữ liệu. Hộp nhập gói ở `main.js` (`bundleBody`): *Data only* / *Config and data* (hiện danh sách thay đổi của glyx.yml khi chọn), *Keep this computer's* / *Take the file's* khi có value khác nhau, ô *Also places and marks*, câu "Deleting does not travel". Chọn lựa là `f-seg` (tô nền), không có vạch màu bên trái.
- **Test**: Rust `snapshot_only_on_rev_change`, `delta_chain_and_pairing`, `pruning_keeps_used_bases`, `restore_merge_counts`, `bundle_round_trip` (`backup.rs`); `merge_rules_per_shape`, `version_mismatch_waits_for_its_page` (khoá giữ, `merge_held`, `TooNew`, thùng rác), `formerly_copies_to_each`, `obsolete_sweep` (`svc/storage/`); `bundle_not_template`, `bundle_size_cap` (`import/`); `backup_snapshots_hidden`, `restore_pins_ids` (`settings/`); `obsolete_patterns`, `formerly_ids` thêm `formerly_ids()` (`plugins.rs`).

Khác thiết kế, và vì sao:

- **SDK gộp khoá giữ bằng một lời gọi `state.merge`**, không bằng `ops`/`patch` (9.4): luật "mục `@at` mới hơn thắng" cần `@at` của gói, mà chỉ host có; một lời gọi cũng xoá khoá giữ trong cùng lần ghi, nên hai khung không gộp hai lần. Khoá máy này **chưa có** thì nhận giá trị ở `v` của gói, không qua khoá giữ: lần `state.load` sau SDK migrate nó như mọi giá trị cũ, và trang đang mở migrate nó khi được báo (`glyx:state` có `v`, xem phần sửa sau lần rà soát thứ hai). `migrate` lỗi khi gộp khoá giữ, hay `held.v` > `version`: khoá giữ ở lại, SDK log cảnh báo, state vẫn mở (không `MIGRATE_FAILED`: dữ liệu nhập không được làm hỏng widget). Khung lab không bao giờ gộp. Widget đang mở khi nhập không tự tải lại: khoá ghi thẳng được báo bằng `glyx:state` của host, khoá giữ được gộp lần widget mở sau.
- **Biết khoá cũ nào là nguồn `legacy`**: `legacy` nằm trong code, host không biết trước. SDK gửi `name` cùng `state.legacy`; khoá khớp một mẫu `obsolete` thì host ghi `@meta.legacy[<mẫu>] = <tên>` (`@w/<id>/` thành `@w/*/`). `@meta.migrated[<tên>]` nhận id của widget (hay `"*"` với state chung) ở **mọi** lần ghi state đó, không chỉ ngay sau lần đọc `legacy`; và lần quét coi một widget là đã có giá trị khi nó có trong `migrated` **hoặc** đang có giá trị lưu, nên widget đã chuyển ở đợt 3 (trước khi có `migrated`) không phải chờ 90 ngày. Khoá cũ chưa ai đọc qua `legacy` (host chưa biết nó là nguồn hay không): khoá của một widget trên dashboard được giữ tới khi widget đó đã ghi một state khai báo nào đó (đã chạy code mới), khoá chung tới khi plugin đã ghi một state khai báo nào đó; khoá `@w/<id>/` của id không còn trên dashboard bị quét khi id đó đã vắng một tuần qua các lần quét (`@meta.absent`, xem phần sửa bên dưới). 90 ngày tính từ lần quét đầu thấy mẫu (`@meta.obsolete[<mẫu>]`). Lần quét `maxAge` hằng ngày của 5.3.6 vẫn chưa có.
- **`formerly`**: "lần đầu thấy plugin" là mỗi lần quét plugin mà plugin chưa có tên trong `@meta.copied` của file cũ (ghi ở file cũ, không ở file mới, để nhiều plugin cùng nhận một file). "Không trùng plugin đang cài" kiểm lúc chép (id cũ còn cài thì bỏ qua) chứ không ở `check_extras`, vì `check_extras` không biết danh sách plugin. Plugin bên thứ ba chỉ có *Allow*, không có *Từ chối*; dữ liệu cũ vẫn hiện ở *Widget data* để xoá.
- **Restore**: state `value` `scope:"plugin"` luôn giữ của máy này (không hỏi như gói). Trả dữ liệu riêng của widget theo **từng khoá** máy này không có, không theo cả widget. `settings_restore` nay cũng xoá secret của widget biến mất (sau 10 s, như Settings). Số đếm của preview là `added + updated`.
- **Định dạng**: bản chụp `{format: "glyx-data", version: 1, stamp, base?, data}` dùng đúng hình mục của gói; `index.json` có thêm `last`; bản chụp nằm trên bản trước ghi plugin đã hết dữ liệu dưới dạng rỗng, để nó không lấy lại từ `base`. `glyx.yml.bak` ghép với bản chụp mới nhất; backup làm tay (không có stamp) không có dữ liệu. Gói thêm `decl` và `plugin` cho mỗi plugin (để máy chưa cài vẫn giữ khai báo), `config: null` khi xuất một dòng.
- **Gói**: một lựa chọn *Keep this computer's* / *Take the file's* cho mọi value khác nhau, không hỏi từng mục. Màn xem trước đếm với *Also places and marks* bật. Trần 16 MB áp cho mọi file không phải `.zip` ở lối vào, vì chỉ biết là gói sau khi đọc.
- **Settings**: menu `⋯` của 8.7 là ba nút (*Export…*, *Merge…*, *Delete…*); *Merge…* chỉ có ở state có mẫu khoá, từ chối hai dòng khác `v` (`CONFLICT`). *Import…* đóng Settings (màn xem trước mở trên dashboard). `storage_info` không liệt kê khoá `@import/` trong `entries` (tính vào cỡ plugin); chúng nằm riêng trong `held` (sửa sau lần rà soát thứ hai).
- **Chưa làm**: tombstone (13.3); `data.bak-<ts>` và gợi ý khôi phục nó (9.5); xuất Typing / Claude status (8.9); trả lời 13.5 tạm là mặc định bật, có công tắc.

Sửa sau khi rà soát đợt 4:

- **Quét `obsolete` không chạy khi chưa biết dashboard** (`backup::dashboard_known`): glyx.yml lỗi (`rt.error`), không đọc được, hay đúng là bản mẫu Glyx vừa ghi vì không tìm thấy file (thư mục đồng bộ chưa về) thì cả lần quét bỏ qua; nếu không, mọi widget trông như đã bị gỡ và khoá cũ của chúng bị xoá trước khi `legacy`/`migrated`/90 ngày kịp có tác dụng. Thêm vào đó, khoá `@w/<id>/` của id vắng mặt chỉ bị quét khi id đã vắng **7 ngày** qua các lần quét: `@meta.absent[<id>] = <lần đầu thấy vắng>`, id quay lại dashboard thì bị gạch, id không còn khoá nào thì bị bỏ khỏi danh sách.
- **Chuỗi bản chụp ngắn** (`DELTAS = 16`): `index.json` ghi `depth` (số `base` dưới bản cuối); bản thứ 16 liên tiếp nằm trên bản trước sẽ được ghi đầy đủ lại, nên `load` không bao giờ chạm trần 64 tầng và `prune` bỏ được chuỗi cũ khi không yml nào còn dùng. `index.json` không có `depth` (bản cũ) thì bản kế là đầy đủ.
- **Tắt công tắc backup** (`index.json` `gaps: [[từ, đến?]]`): khi tắt, lần backup config đầu tiên mà dữ liệu đã khác bản chụp cuối mở một khoảng; lần bật lại và có bản chụp thì đóng nó. `paired` trả `None` cho yml có stamp trong một khoảng (và cho `glyx.yml.bak` khi khoảng đang mở), nên Restore không đem dữ liệu cũ hơn ra làm "dữ liệu của lúc đó". Khoảng đã đóng trước yml cũ nhất còn giữ bị `prune` bỏ. Dòng chú thích *Widget data* chỉ nói "backed up with glyx.yml" khi công tắc bật.
- **Restore không bị bản chụp hỏng chặn**: `settings_restore_preview` trả `{data: false, untrash, dataError}` khi `backup::load` lỗi; `settings_restore` với `mode: "data"` vẫn khôi phục config và trả `dataError`. Shell: preview trả `dataError` thì hỏi như *Config only* (kèm câu dữ liệu lúc đó không khôi phục được), `dataError` sau khi khôi phục thì báo. Lời gọi preview **lỗi** (backup đã bị xoay vòng xoá: "no such backup"; không phải config hợp lệ: `INVALID`) là lỗi của chính backup config: báo lỗi và dựng lại danh sách, không hỏi khôi phục.
- **Khoá giữ không bị ghi đè**: lần nhập/khôi phục thứ hai cùng `v` gộp vào giá trị đang chờ bằng `merge_value` (cả hai `@at`); khác `v` thì chờ cạnh nhau: `@import/<khoá>` là một object khi chỉ có một, là danh sách `[{v, value, at, take}, …]` (xếp theo `v`) khi có nhiều. `state.load` trả `held` y như lưu; SDK gộp từng cái (`state.merge {…, v, from}`), host chỉ xoá cái có `v == from`.
- **`merge_held` kiểm phiên bản**: nhận `v` của trang (bridge đọc `v`, `from` từ args). Giá trị ở đây có `v` lớn hơn của trang (plugin bị hạ cấp, 9.5) → `STALE_CODE`; nhỏ hơn (trang chưa đưa nó lên) → `CONFLICT`; giá trị chờ có `v` lớn hơn trang → `STALE_CODE`; mọi trường hợp đó khoá giữ ở lại. SDK không gọi `mergeHeld` khi `got.v > version`.
- **Xoá kéo theo khoá giữ**: `Clean::Key`, `Clean::Widget`, `Clean::Marks` xoá cả `@import/<khoá>` của mỗi khoá chúng chọn (kể cả khi khoá thật đã không còn), nên dữ liệu đã xoá không quay lại lần widget mở sau. *Merge…* từ chối khi một trong hai dòng còn giá trị chờ.
- **Merge… không làm mất dòng** (`settings::merge_row`, test `merge_row_never_loses_a_row`): chạy khô trước, từ chối (`CONFLICT`) khi khác `v` **hoặc** có value khác nhau (`conflicts > 0`: chỉ một giá trị được ở lại); dòng nguồn chỉ bị xoá khi lần gộp thật là `Merged` không xung đột. Đổi tên sang dòng chưa có vẫn được với mọi hình. Nút *Merge…* chỉ hiện khi `used` khác `"unknown"` (8.7). `storage_info` thêm `shape` cho mỗi mục.
- **Gói qua link và tệp có `format` lạ**: `glyx://import?c=` / `?url=` đi qua `link_kind`: nội dung là gói thì thành `Kind::Bundle` (màn xem trước của gói, mặc định *Data only*), không thành mẫu. `prepare` (mẫu và widget) từ chối mọi tài liệu có khoá `format`: `glyx-data` (bản chụp trong `backup\data\`) chỉ sang Restore, `glyx-bundle` chỉ sang *Import…*, khác thì "định dạng Glyx không biết". Gói qua link vẫn bị trần 512 KB của tải link.
- **Màn xem trước gói**: `Report.held`/`newer` một dòng cho mỗi plugin và state, `rows` đếm số khoá; shell hiện "(N of them)" và đếm phần chờ theo `rows`. Gói chỉ có glyx.yml (chưa có dữ liệu) mặc định *Config and data*, không hiện lựa chọn, nói rõ "It holds no widget data, only a glyx.yml" và bỏ câu về gộp/xoá. Toast sau khi nhập dựng từ `changes`, `held`, `newer` và việc thay glyx.yml ("Replaced glyx.yml; …", "Nothing imported: N parts need a newer version…"); "was here already" chỉ khi không có gì xảy ra.
- **Test thêm**: `chains_stay_short`, `no_snapshot_while_off`, `no_sweep_without_the_users_config`, `one_line_per_state_held_or_too_new` (`backup.rs`); `version_mismatch_waits_for_its_page` mở rộng (gộp vào khoá giữ, hai phiên bản chờ cạnh nhau, `STALE_CODE` khi hạ cấp, `Clean::Key` xoá khoá giữ), `obsolete_sweep` theo luật 7 ngày (`svc/storage/`); `bundle_not_template` mở rộng (link, `glyx-data`, `format` lạ) (`import/`); `merge_row_never_loses_a_row` (`settings/`); SDK "values held at several versions merge one by one; none into what a newer version stored".

Sửa sau lần rà soát thứ hai:

- **Giá trị cũ không hiện ra trang chưa migrate** (`Written.v`, `bridge::tell_host`/`tell_state` thêm `v`; SDK `stateChanged`, `rec.upgrade`): gộp vào khoá máy này chưa có (nhập gói, Restore, *Merge…* sang dòng mới) giữ giá trị ở `v` của nó, như trước, nhưng sự kiện `glyx:state` của host nay mang `v`. Trang đang mở có `migrate` mà thấy `v` < `version` của nó thì migrate rồi `state.cas` (rev của sự kiện) trước khi hiện; `CONFLICT` (trang khác đã lưu bản migrate) thì đọc lại `state.get`. Không có `migrate` thì nhận nguyên như trước. Trước đó trang nhận nguyên bằng `force`, hiện hình cũ, và lần ghi kế tiếp (gửi `v` = `version`, `write_in` chỉ từ chối `v` nhỏ hơn) đóng dấu hình cũ là bản mới, nên `migrate` không bao giờ chạy trên nó. Chọn cách này thay vì đẩy vào khoá giữ vì *Merge…* sang dòng mới cũng cần, và dòng không widget nào hiện không có trang nào để gộp khoá giữ. Test: Rust `written_says_its_data_version`; SDK "a value the host wrote at an older version is migrated and saved before it shows".
- **Sửa một mục list đi qua gói** (`write_in`): `@at` của mục list (như của mục map) được đặt lại khi nội dung mục đổi (`Op::Update`, `set` đổi mục); phần tử set giữ lúc thêm; chuyển chỗ (`Op::Move`) không đổi giờ. Luật list của 9.4 ("`@at` mới hơn thắng") vì thế thấy việc To-do vừa đánh dấu xong là mới hơn bản cũ ở máy kia; trước đó `@at` là lúc chèn, nên sửa không bao giờ đi qua gói và toast nói mọi thứ đã có. `max`/`maxAge` của list cắt theo lúc đổi cuối (5.3.6). Test `an_edited_list_item_travels`.
- **Khoá giữ theo trần của giá trị** (`merge_in`, nhánh khác `v`): giá trị chờ (cả khi gộp vào giá trị đã chờ cùng `v`) được chuẩn hoá, đủ `@at` (`times`), qua `prune` (`max` của `user`: quá thì `QUOTA_EXCEEDED`, `state` thì cắt) và trần 256 KB (`TOO_LARGE`); cả khoá `@import/<khoá>` (mọi phiên bản) cũng tối đa 256 KB. Lỗi thì không gì được giữ, cảnh báo đi vào `Report.warnings`. Trước đó giá trị quá trần chờ mãi (`merge_held` luôn bị `prune` từ chối), đi kèm mọi `state.load` và chiếm quota. Settings liệt kê giá trị chờ riêng (`storage_info` `held: [{key, storageKey, scope, widget?, name?, pattern?, label?, size}]`) dưới dòng *Imported, waiting* với *Drop…* (`storage_clean` `held:<plugin>:<khoá lưu>`, `Clean::Held`: chỉ xoá `@import/<khoá>`, khoá thật ở lại, không trang nào tải lại). Test `a_held_value_keeps_to_the_limits`.
- **Xem trước kiểm quota** (`Storage::merge_dry`, `backup::merge` khi `dry`): chạy khô đo cỡ khoá, `@at`, `@meta`, khoá giữ trước và sau như `edit_with`, cộng phần các mục trước của cùng plugin trong lần gộp đó sẽ thêm, và trả `QUOTA_EXCEEDED` như lần nhập thật; lỗi vào `warnings` của preview (shell hiện như cảnh báo khác). `merge_entry` với `dry` gọi nó. Test `a_preview_counts_the_quota`.
- **Shell nói phần bị từ chối** (`import-ui.js` `importedMessage`, `app-settings.js` `restore`): có `warnings` thì sau khi nhập hiện hộp thoại (không phải toast 200 ký tự) với câu tóm tắt cộng từng cảnh báo, và câu tóm tắt đếm "N parts could not be imported", không bao giờ "was here already". Restore: cảnh báo của preview vào câu hỏi *Config and data*, `data.warnings` của `settings_restore` được báo sau khi khôi phục.
- **Gói không có gì để nhập** (`import-ui.js` `showImport`, `bundleBody`): gói không có dữ liệu mà glyx.yml không dùng được (`config.error`) hoặc giống của máy này (`config.unchanged`) có tiêu đề *Nothing to import* và chỉ *Close*. Gói có dữ liệu mà glyx.yml giống hệt thì không có lựa chọn *Config and data* (chỉ ghi "Its glyx.yml is the same as yours."), vì nhập nó chỉ ghi lại glyx.yml qua `config::to_yaml` và mất comment. Thêm nữa `replace_file` không ghi (không backup, không bản chụp) khi văn bản mới trùng văn bản trên đĩa. Nút huỷ là *Close* mỗi khi hộp không có nút làm.
- **Dữ liệu riêng của widget theo chỗ của nó trong glyx.yml của gói** (`import_apply`, `exported_ids`): với *Config and data*, id của mỗi widget ở máy xuất được đánh số trên glyx.yml của gói **trước** `rekey` (đổi tên một id tường minh làm trống id đó, mà widget không `id` sẽ lấy khi đánh số lại), rồi ghép theo thứ tự với id cuối cùng của widget đó sau `rekey` và `pin_new_ids` (`use_template` trả danh sách id, `settings::instance_ids`); bảng `(plugin, id ở máy xuất) → id ở đây`. Dữ liệu của id không có trong bảng bị bỏ (không còn rơi vào widget khác trùng id). *Data only* vẫn theo id như trước. `Pending::Template` bỏ danh sách đổi tên, `rekey` chỉ trả cảnh báo. Test `bundle_data_follows_its_widgets_by_place`.

Sửa sau lần rà soát thứ ba:

- **`formerly` gộp, không bỏ qua** (`Storage::adopt` → `Adopted {copied, left}`): khoá mà file của plugin mới cũng có (trang đã gieo giá trị mặc định, hay người dùng ghi trước khi bấm *Allow*) được gộp theo 9.4 (`merge_in`, giá trị cũ vào như của một gói, với `@at` và `v` của nó; `newest` là `version` của state). Khác `v` thì chờ trong `@import/<khoá>` của plugin mới như của một gói (tính là đã chép). Value khác nhau (`conflicts`), giá trị của phiên bản mới hơn (`TooNew`) hay không vừa (lỗi) thì ở lại file cũ: file đó ghi `@meta.kept` và chỉ bị xoá khi mọi plugin nhận đã chép **và** `kept` rỗng. `data_adopt` trả `{copied, left, reload}`, Diagnostics hiện toast số phần đã chép và những gì ở lại; plugin dựng sẵn để lại gì thì có cảnh báo. Test `formerly_copies_to_each` mở rộng.
- **Mục không có giờ là cũ khi gộp** (`merge_in`): không `stamp` trước khi so; `merge_value` so với `@at` như đã lưu (thiếu là 0), nên mục của gói mới hơn thắng bản chưa trang nào đọc từ khi có `@at`. Mục còn thiếu giờ sau khi gộp được đóng dấu theo vị trí (`times`) chỉ để `maxAge`/`max` cắt, như một lần đọc. Test `an_item_without_a_time_counts_as_old`.
- **Ghép widget của gói trên glyx.yml đã `migrate`** (`import::runtime_widgets`): `exported_ids` và các id `use_template` trả về đều đánh số trên config sau `config::from_value` (có `migrate`), như dashboard đánh số sau khi nạp lại, nên một widget `glyx.ai-usage` là hai ở cả hai bên; ghép theo thứ tự chỉ giữ cặp cùng plugin. Test `bundle_data_follows_its_widgets_by_place` mở rộng.
- **`pin_ids` đánh số như dashboard** (`config::runtime_ids`): id ghi vào backup được khôi phục lấy từ config đã `migrate` rồi `assign_ids`; widget của plugin đã thay (`glyx.ai-usage`) không được ghim, nên hai widget nó thành vẫn là `claude-usage-n`/`chatgpt-usage-n` như trước khi khôi phục, và preview, lần gộp thật cùng một bộ id. File còn cột được chuyển sang lưới trước khi ghim. Test `restore_pins_ids` mở rộng.
- **Gói có BOM** (`import::without_bom`, `parse_value`): BOM UTF-8 đầu file được bỏ trước `serde_json` (và trong `parse_value`), nên gói lưu bằng Notepad "UTF-8 with BOM" hay PowerShell 5 vẫn nhập được.
- **Restore đếm phần chờ** (`app-settings.js` `restore`): `held` và `newer` của preview đếm theo `rows` như hộp nhập gói; chỉ có `held` thì vẫn hỏi *Config and data* (kèm "N parts merge the next time their widgets open"), `newer` nói phần bị bỏ, và sau khi khôi phục mà `data.held` có phần chờ thì có toast.
- **Merge… vào chính nó**: hộp thoại báo ngay (dòng `d-note warn`) khi tên mới cho ra đúng khoá đang gộp, hay khoá quá 128 byte; `storage_merge_key` trả câu rõ ("That is the row itself…", "That name is too long…") thay vì "unknown item".
- **Giá trị chờ không kẹt khi không có `migrate`** (SDK `openState`): `v` lưu nhỏ hơn `version` của trang, không có `migrate`, mà có giá trị chờ gộp được (`held.v` ≤ `version`) thì trang lưu giá trị như nó là ở `version` của mình trước `mergeHeld`, vì `merge_held` chỉ gộp vào giá trị ở phiên bản của trang (5.3: nâng `version` tại chỗ khi code cũ đọc được hình mới). Không có gì chờ thì vẫn để ở `v` cũ tới lần ghi sau.
- **Migrate không đổi giờ của mục** (`Write::Upgrade`, `state.cas {…, upgrade: true}`): SDK gửi `upgrade` khi lưu giá trị đã đưa lên phiên bản của trang (lúc mở và `rec.upgrade`); khi lần ghi đó nâng `v`, `write_in` để mỗi mục còn lại giữ `@at` cũ dù nội dung đổi, nên giờ mang theo gói (luật "mới hơn thắng") và `maxAge` không bị đặt lại về lúc migrate. Ở cùng `v` thì như `cas`. Test `an_upgrade_keeps_item_times` (Rust) và hai test SDK.

Sửa sau lần rà soát thứ tư:

- **Widget quay lại từ thùng rác không nhận dữ liệu của bản chụp** (`backup::restored_widget`, dùng chung cho `settings_restore_preview` và `settings_restore`): `settings_restore` đọc thùng rác **trước** khi ghi (như preview thấy), và lần gộp *Config and data* bỏ dữ liệu riêng của mọi widget thùng rác đã giữ; widget đó chỉ nhận lại những gì nó mang vào thùng rác. Trước đó khoá người dùng đã xoá trước khi gỡ widget (một `pinned` đã bỏ) quay lại từ bản chụp mà câu hỏi không hề nhắc. Test `restore_leaves_widgets_from_the_trash_as_they_were`.
- **Dọn không xoá khi không đọc được** (`backup::prune`): một bản chụp được giữ mà đọc không được (tệp đồng bộ chưa về hết, bị quét virus giữ) có thể nằm trên bất kỳ bản nào trước nó, nên mọi bản trước nó ở lại lần đó; `base` không còn tệp thì bỏ qua. Trước đó `base` của nó bị xoá và cả chuỗi sau hỏng vĩnh viễn. Test `pruning_keeps_used_bases` mở rộng.
- **Chỉ mục bản chụp là của từng máy** (`backup::INDEX`, `index_path`): `rev`, `last`, `depth`, `gaps` chuyển từ `backup\data\index.json` (trong thư mục config, có thể đồng bộ) sang `state\backups.json` của thư mục dữ liệu, cạnh `backupData`. Hai máy dùng chung thư mục config: máy tắt công tắc không còn mở khoảng trống làm `paired` của máy kia trả `None`, và rev của máy kia không làm máy này chụp thừa. `paired(backup_dir, data_root, name)` chỉ xét khoảng trống của máy này. `last` mà tệp không còn (bị máy khác dọn, thư mục config đổi) thì lần sau chụp đầy đủ dù rev không đổi. Khoảng đã đóng trước yml cũ nhất được bỏ ở lần ghi chỉ mục kế tiếp (không còn ở `prune`, vốn không biết thư mục dữ liệu). `index.json` cũ (chỉ có ở bản dựng thử của đợt 4) bị bỏ qua. Test `computers_sharing_the_config_folder`; `no_snapshot_while_off` sửa theo.
- **`formerly` mang theo khoá giữ** (`Storage::adopt`): `@import/<khoá>` của khoá mà plugin mới khai báo đi theo sau các khoá thật, từng phiên bản qua `merge_in` như lần nhập ở đây (cùng `v` với khoá thì gộp thẳng, khác thì chờ cạnh khoá giữ đã có, `take` giữ nguyên); không vào được (`TooNew`, lỗi) thì ở lại file cũ (`left`/`kept`), nên file cũ không bị xoá khi còn giá trị chờ. Trước đó mọi khoá `@…` bị bỏ qua và file cũ bị xoá. Test `formerly_brings_what_waits_to_merge`.
- **Gói hỏng vẫn là gói** (`import::kind_of`, `says_bundle`, `decode_text`, `read_bundle`): tệp không đọc được như JSON nhưng 4 KB đầu có `"format": "glyx-bundle"`, hay tên kết thúc `.glyx.json`, đi `Kind::Bundle`, nên người dùng thấy lỗi `serde_json` có dòng và cột ("This Glyx data file is damaged (…)"), không phải "larger than 512 KB". Tệp UTF-16 có BOM (PowerShell 5 `>` / `Out-File`) được giải mã, cho gói lẫn mẫu. Test `bundle_not_template` mở rộng.
- **Một cảnh báo cho mỗi lý do** (`backup::merge`): mục bị bỏ hay bị host từ chối gom theo plugin và câu, kèm số dòng ("To-do: "tags" is not something it keeps; left out (60 rows)."); `Report.refused` (JSON `refused`) đếm tổng số mục. Hộp xem trước gói hiện nhiều cảnh báo trong một khung có danh sách (`.imp-warn`); câu sau khi nhập đếm "N parts could not be imported" theo `refused`. Test `one_warning_per_reason`.
- **Gói chỉ có glyx.yml**: `importedMessage(r, replaced, hadData)` nói "Replaced glyx.yml." khi gói không có dữ liệu, không còn "your data was here already".

Sửa sau lần rà soát thứ năm:

- **Bản chụp mang tên máy chụp** (`backup::computer_of`, `new_computer`, `by`): mỗi máy có một id ngẫu nhiên (16 ký tự hex, `RandomState` trộn giờ và pid) trong `state\backups.json` `id`, tạo ở lần chụp đầu. Bản chụp là `backup\data\<stamp>.<id>.json`, tài liệu có thêm `by`; tên `<stamp>.<id>` là thứ `last`, `base`, `paired` và `load` dùng. `paired` (cả nhánh `glyx.yml.bak`) chỉ chọn trong bản chụp của máy này, không có thì `None`; trước đó máy A khôi phục một backup lưu lúc dữ liệu của A không đổi thì được ghép với bản chụp B vừa ghi vào thư mục đồng bộ, và *Config and data* gộp danh sách của B vào A (gộp không lấy gì ra, nên không hoàn tác được). `base` luôn là bản của cùng máy (`last` của máy khác không được dùng). Bản chụp không có id trong tên (chỉ có ở bản dựng thử của đợt 4) bị bỏ qua.
- **Dọn theo từng máy** (`backup::prune(dir, here)`): mỗi yml giữ bản chụp mới nhất ≤ nó **của từng máy** (như `paired` trên máy đó), và bản mới nhất của từng máy; đọc không được thì chỉ giữ các bản trước nó của cùng máy. Trước đó bản của A bị xoá khi yml của nó xoay vòng đi, vì các yml sau ghép với bản mới hơn của B. `here` là thư mục dữ liệu của máy này khi biết (`write_with_backup` khi chụp, *Clean up › Old config backups*): yml nằm trong một khoảng tắt của máy này không giữ bản nào của nó, và khi khoảng đang mở thì bản mới nhất của nó không được giữ riêng, nên tắt công tắc rồi dữ liệu đổi thì bản chụp của máy này đi dần khi các yml trước lúc tắt xoay vòng hết. `prune_backups(dir, here)`.
- **Tắt công tắc hỏi xoá bản đã có** (`backup::mine`, `backup::drop_mine`; `storage_info` thêm mục `{id: "data-backups", kind: "data-backups", count, size}`, `storage_clean` `data-backups`): *Clean up* có dòng *Data backups from this computer* với *Delete*; bỏ chọn *Back up your data with the config* mà máy này còn bản chụp thì hỏi "Also delete the N data backups this computer already made…? They stay in the config folder … until you delete them" (*Delete* / *Keep*). Chỉ xoá bản của máy này; chỉ mục còn mỗi `id`, nên lần chụp sau là đầy đủ và yml trước đó không ghép với gì. Lời gợi ý của công tắc nói việc hỏi này. Trước đó tắt chỉ dừng bản mới, mọi bản đã chụp ở lại thư mục đồng bộ mãi (bản mới nhất luôn được giữ).
- **Test**: `each_computer_restores_its_own_data`, `data_backups_turned_off_can_go` (`backup.rs`); các test bản chụp cũ đọc tên qua `snap`/`stamps`/`pair`; `backup_snapshots_hidden` (`settings/`) tìm tệp `<stamp>.*`.

Sửa sau lần rà soát thứ sáu:

- **Thư mục dữ liệu mất thì bản chụp vẫn dùng được** (`backup::restorable`; `paired` thành riêng tư): `settings_restore_preview` và `settings_restore` (`mode: "data"`) gọi `restorable`, trả `(tên bản chụp, của máy này?)`. Có bản của máy này thì như `paired`; không có (chỉ mục mất, hay mọi bản của máy này đều sau yml đó), và yml không nằm trong khoảng tắt của máy này (với `glyx.yml.bak`: không có khoảng đang mở), thì lấy bản mới nhất ≤ stamp của máy khác (`glyx.yml.bak`: bản mới nhất của máy khác). Preview thêm `own`; `own: false` thì câu hỏi Restore thành "Restore the data backed up with it too? … This computer kept no data backup from then; the one offered was made on <giờ> by another install of Glyx: an earlier one on this computer, or another computer sharing the config folder." (`madeAt` đọc giờ UTC trong tên). Gộp không lấy gì ra, nên người dùng chọn khi đã biết. Trước đó cài lại Windows, thay ổ, hay xoá thư mục dữ liệu (kiểm thử tay 10) làm `paired` trả `None` ở `computer_of`, và mọi bản chụp OneDrive mang về không bao giờ khôi phục được, ngược với M4; thả tệp bản chụp vào cửa sổ thì bị bảo chọn *Config and data* mà Restore không đưa. Hệ quả: máy B mới vào thư mục chung, khôi phục yml trước bản chụp đầu của B, được đưa bản của A, có ghi rõ (test `each_computer_restores_its_own_data` thêm khẳng định).
- **Bản chụp của máy khác xoá được** (`backup::others`, `backup::drop_others`; `storage_info` thêm `{id: "other-data-backups", kind: "other-data-backups", count, size}`, `storage_clean` `other-data-backups`): *Clean up* có dòng *Data backups from other installs or computers* (chỉ khi có) với *Delete*, hỏi rõ rằng máy khác còn dùng thư mục chung thì Restore ở đó chỉ còn glyx.yml. Không có chỉ mục thì mọi bản chụp là của máy khác. `prune` không đổi: không phân biệt được máy còn dùng (dữ liệu không đổi thì không chụp) với bản cài đã mất, nên bản mới nhất của mỗi máy vẫn giữ, và chỉ đi khi người dùng xoá. Không dùng dấu vân tay máy (MachineGuid): cài lại Windows hay thay máy đổi nó, nên không cứu được trường hợp chính.
- Chữ: câu hỏi khi tắt công tắc và nút xoá *Data backups from this computer* nói Restore "cannot bring back this computer's data" / "brings back none of this computer's data" thay vì "glyx.yml only", vì giờ có thể đưa bản của máy khác.
- **Test**: `a_lost_data_folder_leaves_its_snapshots_usable` (`backup.rs`): không chỉ mục thì bản cũ được đưa với `own: false` (cả `glyx.yml.bak`), bản chụp đầu của id mới không che nó cho yml trước đó, gộp đem việc cũ về cạnh việc mới, khoảng tắt chặn việc đưa bản khác, `others`/`drop_others` chỉ xoá bản không phải của máy này.

### 12.5 Đợt 5 đã làm

- **Nhiều nguồn có tên** (4.3.3, `sdk/glyx-sdk.js`): `host.widget({ sources: { <tên>: SourceDef } })`, không dùng cùng `source` (ném lỗi). Mỗi nguồn có khoá, phần, lịch, lỗi riêng; tên là tên nguồn trong cache của host (`@src/<tên>/…`, 1–32 ký tự `[A-Za-z0-9_.-]`). `render` nhận `sources[<tên>] = { data, status }`; `data`/`status` là của nguồn đầu; dữ liệu mới thêm cả `"data"` lẫn `"data.<tên>"` vào `changed`; `onData` mang `source` của nó, và `complete` tính theo lần claim của từng nguồn. Khoá `null` thì nguồn không chạy. Chấm và dải lỗi của thẻ gộp các nguồn đang dùng (khoá khác `null`): vàng khi một nguồn đang tải, đỏ khi một nguồn lỗi mà không có gì để hiện (hay nguồn có dữ liệu bị lỗi), `at` cũ nhất. `WidgetHandle.refresh({ source })` tải một nguồn. Host: lời gọi `source.*` của nguồn sau nguồn đầu mang `first: false`, và chu kỳ của nó là `every` của nó, không có thì `manifest.refresh` (có `min`), không bao giờ `refresh:` của bản (`Caller::period(every, first)`, `Caller.manifest`, `bridge::manifest_refresh`). `supports("sources")`; `.d.ts` thêm `SourceDefs`, `WidgetDef.sources`, `refresh({ source })`.
- **`legacy` dạng hàm** (4.4): `host.widget` đã nhận nó từ đợt 3 (`stateSpec`: hàm trả mảng thì đọc mọi khoá cùng lúc, `migrate` nhận `{ [khoá]: giá trị }` của các khoá có giá trị, từ `0`); đợt này `host.state` cũng nhận (khi state chưa có gì và `legacy` là hàm hay mảng có hàm, SDK đọc `config` một lần rồi tính khoá; `legacyFrom` dùng chung), `.d.ts` của `StateOptions.legacy` thêm hai dạng đó, và có test cho cả hai đường. **Map có `legacy` là hàm trả mảng** (mỗi widget một bộ khoá cũ, như `history:<url>` của Monitor) thì việc mang sang là cộng dồn: widget thua cuộc đua (`CONFLICT`) và widget mở sau khi map đã có giá trị đều đọc khoá cũ của mình, chạy `migrate`, rồi thêm (CAS, thử lại khi `CONFLICT`) các mục map chưa có; mục đã có không bị đè. Giá trị đầu (mang sang hay `default` hàm) được CAS theo `rev` đọc lúc mở, không theo `rec.rev` (sự kiện của trang khác nghe được trong lúc đọc khoá cũ đã đẩy nó lên, nên trước đây trang đến sau ghi đè được giá trị trang kia vừa lưu).
- **Hacker News** (0.3.0): nguồn `load` = ids rồi 30 tin (`FETCH`, luôn 30, cắt theo `limit` khi vẽ nên đổi `limit` không tải lại), `key` = chuyên mục (chuẩn hoá như cũ, chuyên mục lạ là `top`), `keep: "1d"`; mọi tin đọc lỗi (có id mà không đọc được tin nào) → `host.reject`, tin cũ ở lại, dải lỗi "No story of this feed could be read. Showing the data of …". Glance (tray/pill) là `def.glance`; phần `.gl` của trang vẽ trong `render`. Tuổi "6h" chạy theo `tick: "minute"` (chỉ sửa `[data-t]`), `fitTitles` theo `changed` `size`/`theme` (và `resize` của cửa sổ). `obsolete: ["@cache/*/stories"]`.
- **Markets** (0.2.0): hai nguồn. `quotes` cho thẻ: `each` theo mã (`<source>:<symbol>`), `key` = `range` (ngoài panel; trong panel `null`), `keep: "1d"`, closes làm tròn 6 chữ số như cache cũ; thêm một mã chỉ tải mã đó (kiểm tay 8). `detail` cho panel: `key` = `{ symbol, source, range }` khi route là `detail` (ngoài ra `null`), `range` là view (dải 1D…1Y của panel, nhớ theo mã: mã khác bắt đầu ở `range` của widget); bấm một khoảng là `invalidate("view")`, khoảng đã xem vẽ ngay từ cache của host. Trang tìm kiếm vẫn gọi `host.fetchJson` trực tiếp (không phải dữ liệu để giữ). Mạng của `yahoo`/`vn`/`vnBars` nhận `{ fetch, fetchJson }` của lần load. Footer "Today · as of" theo `tick: "minute"`. Glance mỗi kênh (`""` và từng mã) là mảng của `def.glance`, chỉ cho mã đã tải trong phiên (`status.parts[k].from === "load"`), như trước. `obsolete: ["@cache/*/quotes"]`.
- **Weather** (0.3.0): như 7.3: `key` = `[location, latitude, longitude, units]`, `load` = geocode + forecast (`fetchJson` của lần load truyền xuống `locate`/`geocode`), `keep: "7d"`, `valid` = giờ hiện tại của nơi đó nằm trong dự báo, trước giờ cuối (`covers`, đúng điều kiện `draw()` cũ từ chối); `tick: "minute"` vẽ lại khi giờ của nơi đó đổi (`drawnKey`). `nowIn(w, now)`, `draw(data, now)`; phần chung của thẻ và glance tách thành `today()`, glance thành `glanceOf()`. Bỏ `last`, `when()`, câu "Showing the forecast of": host viết. `obsolete: ["@cache/*/forecast"]`.
- **Widget khai báo** (`sdk/data-widget.js`, Exchange rates 0.2.0): `manifest.source` thành nguồn `host.widget` chạy trong trang: `key` = `{ url, headers }` với URL đã điền option và **giá trị** từng header đã băm (`host.hash(v, 16)`), `load` trả phản hồi JSON **thô**, `keep: "1d"`, chu kỳ vẫn là `source.every` (thành `manifest.refresh` ở `fill_data`, như cũ). `model()` chạy khi vẽ, nhớ theo `(data, config)` để `render`, `glance` và `onData` (cảnh báo `setPresence` cả khi thẻ không vẽ) dùng chung. Câu lỗi http/không phải JSON giữ; "Showing the data of" do host viết. Plugin dữ liệu bên thứ ba không phải đổi gì; `Manifest::fill_data` tự thêm `"@cache/*/view"` vào `obsolete` của mọi widget khai báo (test `data_widgets`). Request có stand-in của secret (`__glyx_secret_…__` trong URL hay header) thì nguồn là của riêng widget (`shared` là hàm của config; `SourceDef.shared` nhận hàm), vì stand-in giống nhau với mọi token: hai widget dùng token của hai tài khoản không bao giờ chung một mục. Đổi secret thì tải lại, xem *Secret đổi* bên dưới.
- **Secret đổi** (`sdk/glyx-sdk.js`, `svc::secret::fingerprint`, `bridge.rs`): trang chỉ thấy stand-in, nên không khoá nào theo được token mới. Lời gọi mới `config.secrets` trả dấu vân tay của các secret đã đặt của widget (SipHash có khoá ngẫu nhiên mỗi lần Glyx chạy, `""` khi không có; trang không thử giá trị được, và chỉ so trong một lần chạy). SDK hỏi nó khi mở (không chờ) và ở mỗi `refresh` `"config"` (shell gửi khi `configRev` đổi, mà `configRev` tính trên config đã điền secret); dấu đổi thì mọi phần của mọi nguồn được claim lại với `fresh: true`. Host cũ không biết lời gọi đó: lỗi, bỏ qua.
- **Monitor** (0.4.0): nguồn `each` theo url (`key` = method, `keep: "1h"`, chung cho mọi bản cùng url và method; chu kỳ 1 phút của manifest); một lần kiểm không bao giờ ném (mục tiêu down là một kết quả, như cũ), trừ `ABORTED`. State `history` (plugin/state/map theo url, `maxAge: "7d"` thay `history:index`, mỗi mục là 30 lần kiểm cuối), `` legacy: (c) => listOf(c).map((t) => `history:${t.url}`) `` với `migrate` dựng map; `obsolete: ["history:*"]` (gồm cả `history:index`). Khung `runner` của một phần ghi lần kiểm vào `history` trong `onData` (bỏ nếu cách lần trước dưới 10 s, hai method cùng url; `withCheck`). **Mọi** thẻ có url đó (chạy hay không), hay khung headless của nó khi widget có pill ở trang khác (đợt 6; không phải panel), xét down/back up theo `notify` và `failAfter` **của nó**, trên lịch sử cộng lần kiểm (khung không chạy có thể nghe lần kiểm trước hay sau khi nó được ghi, và thấy cùng kết quả), và gom lại; thẻ có `notify` khi claim `complete` (đợi 1 s để gom các phần nghe lẻ) ghi vào state mới `alerted` (plugin/state/map theo url, `{ up, t }` là điều đã báo cuối cùng, `maxAge: "7d"`) bằng `update` (CAS) những gì chưa ai báo, rồi gửi một thông báo "down" và một "back up" cho chúng. Nên mọi widget cùng url chỉ có một thông báo, và một widget tắt `notify` (hay `failAfter` lớn hơn) không làm widget khác cùng url mất thông báo, dù khung nào chạy lần kiểm. `setPresence` trong `render` và trong `onData` khi `complete`. Tuổi "4 min ago" của dải theo `tick: "minute"`. Mục tiêu chưa kiểm lần nào: lần kiểm cuối trong lịch sử thay, không có thì "…".
- **Widget lab, Data** (11.3, `src/lab.js`, `src/gallery.css`): *Show: Sizes / Data*. *Data* đặt widget ở cỡ *standard* (*Open a second frame*: khung thứ hai cùng instance, để thấy hai trang đi cùng nhau), cạnh bảng **States** (mỗi state các khung lab đã `state.load`, cộng state khai báo không có mẫu khoá; giá trị gập/mở, `rev`, cỡ; đọc bằng `state.get` qua `plugin_call` của instance lab, tức qua lớp phủ của lab) và **Sources** (nguồn, khoá băm, phần, tuổi, cỡ, lỗi kèm số lần, lần thử lại; mỗi giây). Nút: *Act offline* (bật/tắt, tô nền phẳng khi bật), *Fail next load*, *Make 1 day old*. Rust: `Sources::lab_info`, `Sources::lab_act`, lệnh `lab_sources {id, offline?, age?}` (chỉ id `lab~` có trong `rt.lab`; `age` tối đa 30 ngày); `lab_clear` (mở lại lab) bỏ cả cờ offline. `lab_plugins` trả thêm `version`: `glyx:config` mà version của plugin đang mở đổi thì lab mở lại nó (khung mới).
- **Tải lại khi plugin đổi version**: panel đang mở của plugin đó tải lại trang tại route cũ với frame id mới (`reloadPanelOf`, thay `closePanelOf` của 12.3); `panelEnv` tìm widget theo id (`byId`), vì thẻ của nó đã được dựng lại. Thẻ lab: như trên.
- **Test**: Rust `sources_after_the_first`, `lab_data_tab` (`svc/source.rs`), `data_widgets` thêm `obsolete`. SDK: "a legacy function reads the config, and with a list every key of it" (`state.test.mjs`); "a legacy function giving a list reads every key once; migrate gets them by key", "named sources: each keyed on its own; a null key leaves one out; only the first follows the widget's refresh", "each" thêm trường hợp mọi phần lỗi (`widget.test.mjs`); `test/sdk/data-widget.test.mjs` mới (trang của widget khai báo trong `node:vm` với vài phần tử giả): khoá theo URL và header đã băm, phản hồi thô được giữ, vẽ từ cache trước, lỗi http giữ dữ liệu, phản hồi không phải JSON, request có secret là của riêng widget và secret đổi thì tải lại. Sửa sau review: Rust `obsolete_sweep` thêm map chung theo mục, `a_new_secret_shows_as_a_new_fingerprint` (`svc/secret.rs`); SDK "a shared map's old keys follow each widget: every widget adds the entries it carries over" (`state.test.mjs`: hai widget mở cùng lúc, một mở sau, sự kiện nghe được giữa lúc đọc khoá cũ); "Markets: a symbol that failed shows why, not its older quote; no quote, no "as of"" (`widget.test.mjs`: thẻ Markets vẽ vào vài phần tử giả).

Khác thiết kế, và vì sao:

- **Hacker News không đặt `every: "15m"`** (6.1): giữ 10 phút của manifest như hôm nay, như RSS ở 12.3 (tin đọc qua `cacheTtl: "15m"` của `net.rs` nên giữa hai lần tải chỉ danh sách id đổi). Weather (`30m`) và Monitor (`1m`) cũng không đặt `every`: manifest đã là đúng chu kỳ đó.
- **Hacker News chưa có `"storage": true`, `read`, `saved`** (6.1, 9.3): đó là tính năng mới, làm cùng *saved*/*later* của RSS. Việc chuyển không cần quyền đó: không có `storage` thì mục nguồn là của riêng bản (`owner`), tổng tối đa 1 MB cho plugin (12.3), đúng như `host.cache` cũ (mỗi widget một bản); hai widget HN cùng chuyên mục chưa dùng chung một lần tải. Markets, Weather và mọi widget khai báo không có `storage` nên cũng vậy. Monitor có `storage` nên dùng chung theo url (đúng 6.1).
- **`remember: 3` không làm** (4.3): host đã giữ mục của khoá cũ trong file cache tới khi không khung nào dùng **và** quá `keep` (12.3), nên quay lại một khoá vừa dùng đã vẽ ngay từ `peek`, không tải lại khi còn mới hơn nửa chu kỳ (kiểm tay 7: HN top → new → top, lần về không có request nào). `remember` chỉ thêm việc giữ lịch chạy cho khoá cũ, chưa cần.
- **Markets**: `load` của `detail` đọc `host.route` (LoadCtx không mang route; route đổi thì khoá đổi và load cũ bị bỏ, 5.2.6). Thẻ: mã đang tải lần đầu hiện tên với "…" (trước: không vẽ gì tới khi mọi mã về, vì tải chung một lượt); mọi mã lỗi: dải lỗi của host cộng lỗi trên từng dòng (trước: ném lỗi của mã đầu, giữ các dòng cũ). Một mã lỗi khi mã khác tải được (`PARTIAL`) hiện lỗi của nó trên dòng như trước, không hiện giá cũ trong cache (tới 1 ngày) như giá hiện tại; footer "as of" chỉ lấy giờ của các dòng có giá. Mọi mã lỗi mà còn giá cũ (offline) thì giữ giá cũ, vì dải lỗi của thẻ đã nói "Showing the data of"; không mã nào có giá thì footer trống (trước khi sửa: `Math.max(0)` cho ngày 1/1/1970). Footer có `tick` mới (trước không có, "Today" chỉ đổi ở lần refresh sau nửa đêm).
- **Weather `valid`** dùng đúng điều kiện `draw()` cũ (giờ hiện tại < giờ cuối của dự báo), chặt hơn ví dụ 7.3 không: cùng biểu thức.
- **Khoá của widget khai báo**: config của trang chỉ có stand-in của secret (`secret::hide`), nên đổi token không đổi khoá; thay vào đó dấu vân tay `config.secrets` đổi và mọi phần tải lại ngay (`fresh`), dữ liệu của token cũ hiện tới khi lần tải đó xong (lỗi thì dải lỗi của host như mọi lần tải lỗi). Không đưa dấu vân tay vào khoá: khoá ngẫu nhiên mỗi lần chạy sẽ làm mất cache sau mỗi lần mở Glyx. Giá trị header được băm để không giá trị nào, kể cả stand-in, nằm nguyên trong thứ được băm thành khoá; host chỉ thấy băm của khoá (12.3). Cache giữ phản hồi thô (6.1), có thể lớn hơn phần chọn mà `host.cache` cũ giữ: quá 512 KB thì `TOO_LARGE`, chỉ vẽ trong phiên (4.3.1). `obsolete` `@cache/*/view` do host thêm, vì plugin bên thứ ba không sửa manifest của nó.
- **Monitor**: mỗi widget mang lịch sử các url của nó sang `history` (mang sang cộng dồn ở trên), cả khi widget khác đã mang trước; lần quét giữ `history:<url>` tới khi `history` có mục `<url>` (4.7), kể cả khoá chưa trang nào đọc (widget ở trang dashboard chưa mở), tối đa 90 ngày. Thông báo: thêm state `alerted` (không có trong 6.1) để mỗi widget quyết theo tuỳ chọn của nó mà vẫn chỉ một thông báo mỗi url; "back up" của một url chưa từng được báo "down" (vừa nâng cấp khi nó đang down, hay mục đã quá 7 ngày) vẫn được báo. `alerted[url]` là `{up, t}` của lần báo cuối; một "down" (hay "back up") chỉ bị coi là đã báo khi lần báo cuối cùng chiều và `t` không sớm hơn lần kiểm lỗi đầu tiên của đợt down đó, nên một lần chạy lại không ai báo (tắt `notify` lúc đó, hay nâng `failAfter` giữa đợt down) không làm mất "down" của đợt sau (test `Monitor: …` trong `test/sdk/widget.test.mjs`). Offline thật (host trả `skip` + `OFFLINE`) thì không có lần kiểm, không ghi lịch sử và không thông báo "down" (trước: mọi mục tiêu thành down và báo); lỗi kết nối khi có mạng vẫn là một lần kiểm down như cũ. `host.storage` không còn được gọi.
- **SDK, `each` mà mọi phần lỗi** (4.2 bảng gộp): lỗi của phần lỗi gần nhất (chấm đỏ, "… Showing the data of HH:MM"), không còn `PARTIAL`, kể cả khi các phần còn dữ liệu; `PARTIAL` chỉ khi có phần thành. Trước đó Markets, RSS, Monitor mất mạng vẫn xanh, ngược với kiểm tay 5.
- **SDK, glance không gửi từ panel**: khung `mode: "panel"` không gọi `def.glance`; glance của panel (Markets ở panel không có dữ liệu thẻ, glance `null`) sẽ xoá hay đè nhãn tray/pill của thẻ.
- **Lab**: vẫn là lớp phủ trong bộ nhớ của đợt 0/3, không có `lab/<instance>.json` hay `lab_close` (5.4). *Fail next load* làm ở shell: lần `claim` kế tiếp của một khung lab được `run` làm mọi lời gọi ra ngoài (`fetch`, `system`, `keys`, `aiUsage`) của khung đó lỗi `NET_ERROR` cho tới khi nó `put` hay `fail` (với Monitor kết quả là mục tiêu down, vì lần kiểm không ném), và khung đầu tải lại ngay. *Make 1 day old* lùi `at` các mục nguồn của instance lab (mục chung được chép thành mục riêng của lab trong bộ nhớ, mục của người dùng không đổi) rồi dựng lại khung; với `keep: "1d"` dữ liệu đó không còn được vẽ (đúng), nên muốn thấy "dữ liệu cũ" thì bật *Act offline* trước. *Act offline* chỉ làm `claim` của instance lab bị `skip` + `OFFLINE`, không báo `net_state`. Nút ↻ của thẻ lab gửi `fresh: true` như dashboard, và giờ trong "Showing the data of" có ngày khi khác hôm nay, như `main.js`. Lab chỉ vẽ lại khi quay lại app từ app khác (sửa plugin ở app khác rồi quay lại), không khi focus quay về từ một khung của chính lab (bấm trong thẻ rồi bấm nút), vì vẽ lại lúc đó dựng lại khung ngay dưới cú bấm. Việc quay lại do `frames.js` `onAppReturn` nhận ra qua `document.hasFocus()` (đúng cả khi focus ở trong một khung con), xét ở `focus`/`blur` của cửa sổ và mỗi 500 ms: rời app lúc focus đang ở trong một thẻ thì cửa sổ không `blur` nữa, và quay lại thì focus về thẻ chứ không về cửa sổ, nên chỉ nghe `focus` sẽ không bao giờ tải lại file đã sửa. Test `test/shell/frames.test.mjs`. Refresh xin trước khi `claim` đầu của một khung được trả lời (SDK gộp nó vào `init`, host không coi `init` là fresh, hay bỏ nó khi claim đang chạy) được gửi lại nếu host không `run` claim đó, để *Fail next load* ngay sau *Make 1 day old* vẫn làm lỗi lần tải kế. Chuyển *Sizes*/*Data* gỡ hẳn khung của view kia thay vì chỉ ẩn.
- **Còn `host.cache`**: Claude usage, ChatGPT usage, System (`plugins/glyx.claude-usage`, `glyx.chatgpt-usage`, `glyx.system`) chuyển ở đợt 6 cùng nguồn do host cung cấp (`from`), nên "không plugin dựng sẵn nào còn gọi `cache.*`" (bảng 12) chưa đúng sau đợt này. Cũng chưa làm: `revive`, `from`, khung headless, `glyx:clock`, `remember`, lớp `Draft` khi xem trước. (Đợt 6 làm `revive`, `from`, khung headless, `glyx:clock` và chuyển ba plugin đó, 12.6.)
- **Đã thử** trong trình duyệt với host giả (lab giả của scratchpad: `openLab`, `openPanel`, thẻ `previewCard`): HN (cache dùng chung cho hai thẻ, đổi chuyên mục rồi về không request, mọi tin lỗi giữ tin cũ), Weather (ba thẻ một lần tải, lỗi giữ dự báo, dự báo đã hết giờ bị `valid` bỏ), Markets (thêm MSFT: một request; panel `detail`: 1Y tải một lần, về 1D không request, đổi route, tải lại panel khi version đổi), Exchange rates (giữ phản hồi thô, một lần tải cho ba thẻ), Monitor (chuyển lịch sử cũ, chín khung một lần kiểm mỗi url, một thông báo down và một back up), lab Data (offline đỏ có "Showing the data of", Fail next load, Make 1 day old, khung thứ hai đồng bộ, tải lại khi version đổi). Sau review, thêm `mode=multi` cho host giả (mỗi thẻ một instance và tuỳ chọn riêng, chung state và nguồn của plugin): hai widget Monitor có url khác nhau mở cùng lúc đều mang lịch sử sang (30 lần kiểm mỗi url); GitHub chung cho widget tắt `notify` (khung chạy lần kiểm) và widget bật: một "GitHub down" và một "GitHub back up", từ khung kia; hai widget đều bật với `failAfter` 2 và 3: một "down" ở lần lỗi thứ hai, một "back up". Chưa thử trên app thật (Tauri).

### 12.6 Đợt 6 đã làm

- **Nguồn do host cung cấp** (4.3.4, `svc/provided.rs` mới, `Provided` trong `AppState.provided`): `host.widget({ source: { from, args } })` không có `load`. Trang gọi `source.peek`, `source.claim`, `source.leave` như nguồn thường, thêm `from` và `args`; `bridge.rs` thấy `from` thì chuyển cho `Provided` sau khi kiểm quyền của thứ được đọc (`system`, `keys`, `ai.usage`; `clock` không cần quyền). Khoá là băm của `[from, args]` (SDK băm, như 12.3); mục là của chung mọi bản cùng plugin cùng khoá, trừ thẻ Widget lab (mục riêng, chỉ trong bộ nhớ). `peek` ghi khung là người dùng khoá (khung → bản, chu kỳ của bản: `refresh:` trong glyx.yml, không thì `manifest.refresh` có `min`, như `Caller::period` không có `every`) và trả `{data, at, error, every, next, runner}`. `claim` đọc ngay (`Answer::Run`: `bridge::produce` đọc, `Provided::put` giữ và phát) khi là ↻ hay `manual` nào (kể cả không `fresh`), `interval`, `retry`, hay khi host chưa có gì hoặc dữ liệu cũ hơn một chu kỳ; còn lại trả `skip` kèm dữ liệu của host. Trả lời của lần đọc có `decision: "host"`, dữ liệu và `runner`; các khung khác nhận `glyx:source` `{…, kind: "put" | "fail", from, runners: {<bản>: <khung>}, data?}` với `frame` là khung đã hỏi. Đọc lỗi thì dữ liệu cũ ở lại cùng `error`. `status.loading` không bật vì một lần đẩy.
  - **Runner**: mỗi **bản** một khung (khung đầu tiên host thấy của bản mà không phải panel, không thì panel), chuyển sang khung khác của bản khi khung đó đóng (`frame_closed`, `source.leave`). SDK: `runner = runners[context.instance] === context.frame`.
  - **Lịch** trong vòng 1 s của `scheduler.rs`: `Provided::due(now, shown, routed, typing, woken)` trả các khoá đến hạn (chu kỳ ngắn nhất của các khung đang dùng), `bridge::run_provided` đọc mỗi khoá trên một task riêng (AI usage quét log và có thể gọi API, trong `spawn_blocking`). Chu kỳ đổi (chu kỳ ngắn nhất đổi vì một khung `peek` lại với `refresh:` mới, hay một khung có chu kỳ khác tới) thì lần đọc tới là một chu kỳ mới sau lần đọc cuối, ngay nếu đã qua; SDK `peek` lại các phần của nguồn host còn giữ khoá sau `refresh "config"` (`reconfigure`), nên đổi `refresh:` trong glyx.yml hay Settings có hiệu lực ngay như trước đợt 6. Typing: thêm mỗi giây khi đang gõ và ngay ở phím đầu sau một lúc nghỉ (`KeyCounter.wake`), thay cho nhánh `keys` của `scheduler.rs` với widget đã chuyển. Cửa sổ ẩn: chỉ khoá có bản trong tray hay pill. Một lần đọc đang chạy (tối đa 90 s) không bị chạy chồng. `scheduler.rs` bỏ các bản này khỏi tick cũ (`Provided::instances`, không gồm `clock`).
  - **`system`**: một vòng mẫu chung cho mọi khoá (30 phút, tối đa 1800 mẫu `{t, cpu, ram, rx, tx, bat}`: CPU và RAM làm tròn 0,1, mạng tính byte/giây, pin tính %; bản cache cũ không có ba trường sau); một lần đọc trong vòng 1 s sau lần trước dùng lại snapshot của lần đó (CPU% là độ chênh giữa hai lần đọc, `svc/system.rs`), nên hai widget System không còn lệch nhau. Dữ liệu `{now: SystemSnapshot, history}`, `history` là các mẫu trong `args.history.window` (mặc định `5m`), `max` mới nhất (mặc định 60). Ghi file cache nhiều nhất mỗi 30 s và khi khung cuối rời khoá; lần đầu dùng khoá thì các mẫu của bản ghi trong cache vào lại vòng, nên khởi động lại vẽ ngay mấy phút vừa qua.
  - **`keys`**: `KeyCounter::snapshot(since, days)`, `since` (giây) kẹp trong 90 ngày giữ lại; `daysSince` + `tzOffsetMinutes` thêm số đếm theo ngày địa phương (`days`, `words.days`), lấy cả từ số đếm theo giờ của phần quá 90 ngày; không ghi file cache (đã có `state\keys.json`).
  - **`aiUsage`**: `AiUsage::snapshot` với `args` `{tzOffsetMinutes, budget5h, budget7d}`, các nhà cung cấp theo quyền `ai.usage` của plugin, `fresh` theo ↻, thêm `claudeBridge` như lời gọi `aiUsage` cũ (`bridge::ai_usage` dùng chung). Ghi file cache mỗi lần đọc.
  - **`clock`**: không đọc gì, dữ liệu `null`; `args` là `{tick}` (SDK tự đặt theo `def.tick`), để host biết khung nào muốn tick từng giây.
- **`glyx:clock`** (5.1.4, 8.5): khi cửa sổ ẩn, mỗi lần sang phút `{unit: "minute", at, frames: null}` tới mọi khung của widget có route nhãn (thẻ trên trang đang mở hay khung headless); mỗi giây `{unit: "second", at, frames: [...]}` cho khung có route nhãn mà nguồn `clock` đang tick từng giây (Timer đang chạy, Clock có giây). Shell gửi `{event: "tick", data: {unit, at}}`; SDK `fireTick` báo mỗi đơn vị một lần, không bao giờ lùi về đơn vị trước, dù tick tới từ hẹn giờ của trang hay từ host (trang ẩn bị trình duyệt nén hẹn giờ).
- **`host.alarm`** (6.2, `svc/alarm.rs` mới, `state\alarms.json`): `host.alarm.set(name, at, { title, body })` (`at` là ms hay `Date`), `host.alarm.cancel(name)` (trả `false` khi không có), `host.alarm.on(cb)` và `WidgetDef.onAlarm({ name, at, now, data, config, state, variant, runner })`. Báo thức là của bản, theo tên: đặt lại cùng tên là dời; tối đa 16 mỗi bản, trong vòng một năm. Có `title` thì cần quyền `notify` và lúc đổ host hiện thông báo như `notify` (tiền tố tên widget, chung giới hạn 5/phút); không có `title` thì trang chỉ nghe. Vòng của `scheduler.rs` chờ tới báo thức gần nhất nếu sớm hơn 1 s (lệch ~10 ms). Lúc đổ: `glyx:alarm {plugin, instance, name, at}` tới thẻ, khung headless và panel đang mở của bản; trang nghe sau cổng khởi động (4.6), `runner` như `onTick`. Báo thức của widget không còn (bỏ, đổi plugin) bị bỏ lúc đổ. Lưu xuống đĩa mỗi lần đổi (ghi tạm rồi đổi tên); khởi động lại giữ báo thức còn ở tương lai, bỏ cái đã qua trong lúc Glyx tắt (muộn, im lặng, như Timer vẫn làm). Báo thức của thẻ lab chỉ trong bộ nhớ. `supports("alarm")`.
- **Khung headless** (5.1.4, 8.5; `src/headless.js` mới, `src/main.js`): `layout_get` trả thêm `routed` (id các widget trong tray và pill, mỗi id một lần, theo thứ tự route; `bridge::routed_ids`). Sau mỗi `renderPage`, `syncHeadless` dựng một iframe trong `#headless` (`hidden`, `src/index.html`) cho mỗi widget có route mà không nằm trên trang đang mở, đang chạy (không tắt, không bị chặn), tối đa 8 (`headlessWanted`). Khung có `frame` riêng (`headless:N`), nhận `context` `{mode: "headless", visible: false, instance, frame, variant, …}`, `theme`, rồi `refresh "init"`; gọi host như thẻ (`answer`, hàng đợi ghi theo khung). Status, cỡ, chữ glance của nó không đi đâu (không có thẻ); `presence` bắt đầu hay nặng lên thì pill nháy (`pill_alert`). Widget lên trang đang mở, ra khỏi route, hay đổi variant/version thì khung bị gỡ và `frame_closed`; options đổi thì `refresh "config"`. `framesOf(plugin, instance?)` = thẻ trong `byId` + khung headless, dùng cho `glyx:state`, `glyx:source`, `glyx:alarm` và phát `storage` cũ; `refresh()`/`refreshAll()` và tick của nguồn (`onTick`) tìm cả khung headless, nên tick của scheduler cho widget ở trang khác không còn bị bỏ (`main.js` cũ 1098-1100). Settings xem trước tray/pill: `settings_preview_label` phát `glyx:routes` và shell dựng lại khung headless theo bản nháp. Quá 8 widget có route thì Diagnostics cảnh báo (`state.rs` `HEADLESS_MAX`).
- **SDK** (`sdk/glyx-sdk.js`, `.d.ts`): nguồn `from` (không `load`; `defineWidget` từ chối `from` lạ); `args` là giá trị hay hàm `({ config, now })`, tính lại ở mỗi tick và mỗi lần host đẩy: khác thì khoá lại (khoá cũ `source.leave`, khoá mới `peek` + `claim`), như Typing qua nửa đêm. `revive(data, { at, now, config })` chạy trên dữ liệu đưa cho `render`, `glance`, `onData` (cả dữ liệu từ cache), tính lại mỗi phút. `fault(data, { config })` mới (xem dưới). `mode: "headless"` trong `onData`, `glance` và `host.mode`; render không bao giờ chạy ở khung headless (`visible()` đã có từ đợt 3). `tick` dạng hàm nhận thêm `state` và được tính lại khi một state đổi; `restartTick` không đặt lại hẹn giờ khi đơn vị không đổi; đổi đơn vị thì nguồn `clock` khoá lại với `{tick}` mới. `supports`: `"source.host"`, `"revive"`, `"headless"`, `"alarm"`. `.d.ts`: `HostSource`, `SystemReading`, `SourceDef.from/args/revive/fault` (`load` thành tuỳ chọn), `WidgetDef.onAlarm`, `tick` có `state`, `GlyxHost.alarm`, `mode` có `"headless"`.
- **Widget lab**: với *Data: Sample* hay *Error*, `lab.js` trả lời `source.peek`/`claim` của nguồn host thay cho host (mẫu `keys` có sẵn; lỗi `NET_ERROR`), nên host không đẩy số thật vào thẻ đó; `glyx:alarm` của bản lab tới thẻ lab.
- **System** (0.3.0): `source: { from: "system", args: () => ({ history: { window: "5m", max: 60 } }) }`, `icons` (CPU, RAM) thay `host.label.svg` tự gọi; ba glance (`""`, `cpu`, `ram`) là mảng của `def.glance`, vệt CPU của pill là 12 mẫu cuối của `history`; cảnh báo CPU (95% suốt một phút, ngắt khi có khoảng trống > 90 s), RAM, ổ đĩa ≥ 95% tính trong `def.glance` (thẻ hay khung headless, không bao giờ panel, nên mỗi bản một khung; cả khi ở trang khác có pill: khung headless làm pill nháy), chỉ gửi `setPresence` khi khác lần trước của trang. Bỏ `cpuHistory`, `history`, `restored`, `remember`, `host.cache`. `obsolete: ["@cache/*/history"]`. Cách vẽ không đổi.
- **Typing** (0.3.0): `from: "keys"`, `args: ({ now }) => ({ since: <nửa đêm 13 ngày trước> })` (hai tuần như trước), `icons.tray`; glance tính từ dữ liệu (`glanceOf`), kể cả glance lỗi "!"; đếm phím lỗi là `fault` (dải lỗi như trước khi ném) và thẻ vẫn vẽ câu báo.
- **Clock** (0.3.0): `from: "clock"`, `tick: variant === "analog" || config.seconds ? "second" : "minute"` thay hai `onTick` và `follow()`; glance (giờ, ngày, tuần) là `def.glance`.
- **Claude usage, ChatGPT usage** (0.4.0): `from: "aiUsage"`, `args` = `{tzOffsetMinutes, budget5h, budget7d}` (ChatGPT chỉ `tzOffsetMinutes`), `keep: "forever"` (cache cũ không có hạn), `revive` = `drawLast` cũ cho mọi dữ liệu (cửa sổ qua `resetsAt` về 0, `rolledOver`; token hôm nay của ngày khác bị bỏ, `draw` không vẽ dòng đó), `tick: "minute"` cho đếm ngược và nhịp, `fault` = "Couldn't load quota: …" (trước: ném lỗi). Pill là `def.glance` (`label()` thuần, icon từ `icons.mark`); `presence` cũng trong `def.glance` (như System, chỉ gửi khi khác lần trước), thông báo ngưỡng trong `onData` khi `runner`. State `alerts` khai báo (plugin/state/map, `maxAge: "30d"`, cùng khoá và hình cũ: mỗi cửa sổ một mục `{reset, at}`); thông báo sau khi ghi bằng `update` (CAS), nên hai widget cùng hạn mức, hay hai khung của một widget, chỉ báo một lần. `formerly: ["glyx.ai-usage"]`, `obsolete: ["@cache/*/last"]`. Đăng nhập: `host.refresh({ fresh: false })` mỗi 5 s trong 3 phút như cũ (host đọc lại ở mọi `manual`).
- **Timer** (0.3.0): state `timer` (widget/state, key `timer:*`, khoá thật `@w/<id>/timer:<variant>` như cũ), `default: null` (trang dùng `fresh()` theo variant và options); `legacy` = `[timer:<variant>, timer:<variant>:moved]`, `migrate` giữ luật 60 s (lấy khoá chung khi chưa ai chuyển hay chuyển chưa tới 60 s, ghi `timer:<variant>:moved` ở lần chuyển đầu, sau đó bắt đầu mới); khoá chung **không** vào `obsolete` (xem dưới). State mới `stats` (widget/user `{day, done}`), ghi khi số lượt đổi; `timer` vẫn giữ `day`/`done` cho bản cũ; đọc `stats` trước. `source: { from: "clock" }`, `tick: running ? "second" : null`. Hết giờ: báo thức `end` đặt ở mỗi lần chạy (thông báo là câu cũ: "Time's up · 0:05 timer finished", "Focus round done · Next: Short break, 5 min", không bao giờ thêm "— started", xem dưới), huỷ khi dừng, đặt lại, bỏ qua; ngoài các nút, báo thức còn theo timer như trang thấy nó (`syncAlarm` trong `follow()`, ở thẻ hay khung headless, không ở panel; chỉ gửi khi `[endsAt, title, body]` khác lần trước của trang): lượt đang chạy khi trang mở (nâng cấp từ 0.2.0 giữa lượt, Restore, nhập gói) được đặt báo thức, variant khác (Stopwatch, hay Timer chưa chạy) huỷ `end` của variant cũ, options đổi (`notify` tắt) đặt lại với chữ mới; lượt đã quá giờ thì để `ended()` lo (không đặt báo thức đã qua, host từ chối); `onAlarm` (runner) chuyển lượt bằng `update` rồi reo chuông; `onTick` (runner) chỉ làm việc đó khi đã quá giờ 1,5 s mà báo thức chưa tới (trang mở sau khi hết giờ, hay host không có báo thức: khi đó trang tự thông báo như trước). Lượt hết trong lúc Glyx tắt vẫn "muộn": không chuông, không tự chạy tiếp, không thông báo. Glance là `def.glance`. Cách vẽ không đổi.
- **Calendar** (0.3.0): `from: "clock"`, `tick: "minute"`: tick chỉ di thanh hôm nay, vẽ lại khi sang ngày hay sang giờ can chi (như `tick()` cũ); glance là `def.glance`; mũi tên và *Today* gọi `invalidate()`. Bỏ `host.onTick` và hẹn giờ nửa đêm riêng: khi cửa sổ ẩn, widget có route nhận tick phút của host.
- **Không plugin dựng sẵn nào còn gọi `host.cache`** (`grep -rn "host\.cache\|cache\.get\|cache\.set" plugins/` chỉ còn `Map` của `lunar.js`), cũng không còn `host.system()`, `host.keys()`, `host.aiUsage()`: điều kiện "xong" của đợt 5 nay đúng.
- **Test**: Rust `one_system_ring_for_every_widget`, `keys_since_midnight_and_typing`, `ai_usage_push`, `clock_ticks_the_pages_of_a_hidden_window`, `a_new_refresh_is_heard_on_the_next_peek` (`svc/provided.rs`); `fires_once_at_its_time`, `survives_a_restart_if_still_to_come`, `cancel_and_replace_by_name` (`svc/alarm.rs`); `routed_widgets_and_the_headless_cap` (`state.rs`). SDK (`test/sdk/widget.test.mjs`): nguồn host (không `load`, trả lời `claim` và lần đẩy, `runner` theo bản, không vàng khi đẩy, ↻ đọc lại `fresh`), `revive` và `fault`, khung headless (không vẽ, glance và `onData` mỗi lần đẩy), tick của host và của trang báo một lần, `tick` theo state đổi khoá `clock`, `args` theo thời gian đổi khoá, `host.alarm` (đặt, huỷ, `onAlarm` trên runner, tới trước cổng), luật 60 s của Timer (trang Timer trong `node:vm` với host giả ghi lại `def`); sau review: báo thức của Timer theo trang (lượt đang chạy khi mở, `notify` tắt, variant khác huỷ, lượt quá giờ và panel không gửi gì), Monitor báo down từ khung headless và không từ panel; sau review lần hai: Claude/ChatGPT usage xin chú ý từ dữ liệu đang giữ ngay ở glance đầu (không chờ `onData`) và chỉ gửi khi đổi, `refresh "config"` `peek` lại nguồn host trên cùng khoá mà không `claim`. `test/shell/headless.test.mjs` mới: widget nào chạy headless, tối đa 8, khi nào khung được giữ.
- **Đã thử** trong trình duyệt với host giả (`lab/w6-tauri.js` của scratchpad: nguồn host đọc theo lịch và đẩy kèm `runners`, vòng mẫu chung, `glyx:clock` khi "ẩn", báo thức): bảy plugin đã chuyển trong thẻ lab (System cảnh báo ổ 97%, Claude/ChatGPT cảnh báo 86% và một thông báo "Claude 5h quota at 86%", cửa sổ 5h qua `resetsAt` về 0% nhờ `revive` mà không cần lần đọc mới, pill về 41%; Calendar sang tháng; Typing theo tuần; Timer đặt và huỷ báo thức, báo thức "Time's up" đổ đúng giờ và thẻ chuyển "Time's up" cả khi khung không vẽ). Shell thật (`src/index.html` + `main.js`): kiểm tay 14, System ở trang 2 có pill trong khi xem trang 1 chạy trong khung headless `display: none` (không vẽ gì), pill đổi mỗi lần đẩy, runner là khung headless, pill nháy vì ổ đầy; sang trang 2 thì khung headless đóng, thẻ thành runner, và Timer (trang 1, có pill) thành headless; Timer 8 s chạy ở thẻ rồi chuyển trang và "ẩn" cửa sổ: pill đếm 8s → 0s từ khung headless, `glyx:clock` từng giây chỉ tới khung đó và dừng khi hết giờ, báo thức đổ đúng giờ, state về "Time's up". Chưa thử trên app thật (Tauri).

Khác thiết kế, và vì sao:

- **`runner` theo bản, không theo khoá** (4.3.4 nói "khung đầu tiên host thấy của khoá"): `setPresence` là của từng thẻ, nên hai widget System cùng khoá đều phải viền đỏ và nháy pill của mình; theo khoá thì chỉ một widget làm. Việc chỉ được làm một lần cho mọi widget (thông báo ngưỡng của AI usage) dùng `update` (CAS) trên state chung.
- **`SourceDef.fault` mới**: dữ liệu tới được mà nói nơi nó đến lỗi (API hạn mức của AI usage, đếm phím không chạy). Trước đây plugin ném lỗi trong `onRefresh`; `render` thì không được ném (lỗi thành "render: …"), và `host.setStatus` của plugin bị trạng thái nguồn đè ở mỗi lần đẩy (`at` đổi). `status.error = {code: "FAULT"}`, dữ liệu vẫn vẽ; dải lỗi không thêm "Showing the data of" vì dữ liệu là của bây giờ.
- **`tick` dạng hàm nhận `state`** (4.1 chỉ có `config`, `variant`): Timer tick từng giây chỉ khi đang chạy (6.1), mà "đang chạy" là state.
- **`args` của Typing là nửa đêm 13 ngày trước**, không phải nửa đêm hôm nay (bảng 4.3.4): widget vẽ hai tuần (7 ngày và 7 ngày trước đó) như hôm nay. Host không tự tính nửa đêm: trang gửi `since` theo múi giờ của nó, và SDK tính lại `args` ở mỗi tick và mỗi lần đẩy, nên qua nửa đêm khoá đổi ở lần đẩy đầu tiên.
- **Host đọc lại ở mọi `manual`**, cả không `fresh` (5.2.2 cho `manual` không fresh là `skip` nếu mới): đọc của host rẻ và dịch vụ tự đệm (`svc/ai_usage/`: quét 10 s, API 5 phút), còn vòng chờ đăng nhập Claude (`host.refresh({ fresh: false })` mỗi 5 s) cần một lần đọc thật mỗi lần.
- **`system`**: một vòng mẫu lấy theo chu kỳ ngắn nhất trong mọi khoá; `history` của một khoá là các mẫu trong cửa sổ của nó, nên một widget 5 s cạnh một widget 2 s thấy mẫu 2 s (hai widget không lệch nhau là mục tiêu). Ghi đĩa mỗi 30 s (6.2), không mỗi lần đẩy; Typing không ghi đĩa; AI usage ghi mỗi lần đọc (1 phút).
- **`glyx:clock` từng giây chỉ cho khung có nguồn `clock` đang tick từng giây**; widget có `tick: "second"` mà không khai `from: "clock"` chỉ nhận tick phút khi cửa sổ ẩn (8.5 chỉ nói tick phút). Mọi plugin dựng sẵn tick từng giây (Clock, Timer) đều khai `clock`.
- **`host.alarm`**: API `set(name, at, { title, body })`, `cancel(name)`, `on(cb)` + `WidgetDef.onAlarm` (6.2 phác `set(id, at, {title, body})` + `onAlarm`). Báo thức đã qua lúc khởi động bị bỏ, không đổ muộn: Timer coi lượt hết khi Glyx tắt là "muộn" và im lặng, và một thông báo cũ hàng giờ bật lên khi mở máy sẽ gây hiểu nhầm. Báo thức không có `title` không cần quyền.
- **Timer**: thông báo hết giờ là của báo thức (host), không của trang; trang chỉ tự thông báo khi host không có báo thức. Mặt đếm ngược đổi mỗi giây theo đồng hồ tường (trước: lấy mẫu 2 lần/giây), nên chữ số có thể đổi trễ tới 1 s so với ranh giới giây của lượt, và vòng/thanh nhích mỗi giây (vẫn có `transition` 0,25 s của CSS); chuông và thông báo thì đúng giờ (báo thức). Stopwatch giữ một vòng vẽ 200 ms khi đang chạy và trang đang hiện: vòng của nó quét một lần mỗi phút, tick giây sẽ làm nó nhảy 6° mỗi bước; vòng đó chỉ vẽ, không thấy hết giờ, không ghi gì. `migrate` ghi `timer:<variant>:moved` bằng `host.storage.set` (khoá cũ không khai báo), vì luật 60 s cần biết lúc chuyển đầu tiên. Thông báo của báo thức không nói "— started" (0.2.0: "Next: Short break, 5 min — started" khi `autoStart`): host không biết lúc đổ có trang nào chạy để bắt đầu lượt sau, và trang mở sau đó thấy lượt "muộn" và không tự chạy; chỉ khi host không có báo thức (trang tự thông báo, ngay lúc nó bắt đầu lượt sau) mới còn "— started".
- **Timer không có `obsolete`** (bảng 6.1 và 9.3 đưa khoá chung `timer:*` vào): khoá `timer:<variant>` chỉ có trang của variant đó đọc (`legacy`), và trang chưa mở (widget ở trang chưa xem từ khi nâng cấp) thì không ghi chú gì, nên lần quét coi khoá là "chưa ai đọc" và xoá nó ngay khi một widget Timer bất kỳ đã chạy code mới: Stopwatch hay hẹn giờ của trang 2 mất số liệu chỉ có ở khoá chung. Khoá chung chỉ vài trăm byte; giữ lại. Cùng lúc, `ran()` của `Storage::sweep_obsolete` chỉ còn tính khoá có `@meta.rev` (một state khai báo đã ghi) và `migrated`, không tính khoá cũ nằm đúng chỗ một state nay khai báo (như `@w/<id>/timer:pomodoro` của 0.2.0): trước đó chỉ có khoá ấy cũng đủ để coi "code mới đã chạy" (test trong `obsolete_sweep`).
- **Monitor trong khung headless**: down/back up xét ở mọi khung không phải panel (`mode !== "panel"`, trước: chỉ `"card"`), vì khung headless của widget có pill ở trang khác là runner ghi lần kiểm vào `history`; không xét ở đó thì đợt down đó không bao giờ được báo, cả khi mở trang sau (lần kiểm đã nằm trong lịch sử). CAS trên `alerted` vẫn giữ một thông báo. Thấy hết giờ bằng `onTick` chỉ sau 1,5 s, để báo thức (đúng giờ) đổ trước: nếu trang chuyển lượt trước, lượt tự chạy tiếp đặt lại báo thức `end` và thông báo của lượt vừa hết bị mất.
- **AI usage `alerts`** giữ khoá và hình cũ (mỗi cửa sổ một mục `{reset, at}`), không đổi thành khoá theo cửa sổ+reset: hình cũ đã mang reset trong giá trị, và khoá mới thì phải `legacy`. Mục `claude:5h`/`codex:7d` mà `formerly` mang từ `glyx.ai-usage` không khớp tên mới; chúng nằm yên tới khi `maxAge` 30 ngày bỏ đi (một lần báo lại ngay sau khi nâng cấp từ bản rất cũ là có thể).
- **Calendar đã chuyển** (6.1 có `from: "clock"`, bảng 9.3 ghi "không đổi"): rẻ và an toàn, vì `render` cũ đã thuần theo `cfg`, `shift`, `host.size` và glance không dùng DOM; được thêm tick phút từ host khi cửa sổ ẩn (thay hẹn giờ nửa đêm riêng).
- **Khung headless**: chọn 8 theo thứ tự route (tray trước, rồi pill); cảnh báo của Diagnostics tính trên số widget có route chứ không trên trang đang mở (Rust không biết trang nào đang mở), nên có thể báo khi chưa trang nào thật sự có quá 8. Không mở được panel của một widget headless (không có thẻ để bấm). Tick của `scheduler.rs` cho plugin `onRefresh` cũ ở trang khác giờ cũng tới khung headless của nó.
- **`presence` của System, Claude usage, ChatGPT usage tính trong `glance`, không trong `onData`**: `onData` chỉ chạy khi có lần đọc mới, không cho dữ liệu đã có lúc trang mở, mà shell đặt `presence` về thường mỗi lần trang tải lại (`ready`); khi đó host thường trả `skip` (dữ liệu còn trong chu kỳ), nên viền cảnh báo, lý do và pill nháy mất tới một chu kỳ (1 phút với AI usage). `glance` chạy ở mỗi lần đổi trên thẻ và khung headless (không panel), cả với dữ liệu đang giữ và sau mỗi tick phút (`revive`), nên cảnh báo về ngay và cũng tắt khi cửa sổ qua `resetsAt`. Thông báo ngưỡng vẫn ở `onData` (mỗi lần đọc một lần, CAS). Monitor (đợt 5) vẫn đặt `presence` trong `onData`.
- **Lab**: nguồn host không có trong bảng *Data* (`Sources::lab_info` chỉ liệt kê nguồn có `load`); *Act offline* và *Fail next load* không chạm nguồn host (dữ liệu của máy, không qua mạng), chỉ *Data: Error* làm lỗi chúng.
- **Chưa làm**: `remember` (12.5), lớp `Draft` khi xem trước (12.3), `lab/<instance>.json` và `lab_close` (12.3), thư mục data `READ_ONLY` (đợt 7).

### 12.7 Đợt 7 đã làm

- **Thư mục data chỉ đọc** (`locations.rs`): một danh sách tĩnh các thư mục data đang chỉ đọc, mỗi thư mục kèm lý do (`RwLock`, theo thư mục, nên test với thư mục riêng không đụng nhau). Chỉ các mục của `DATA_ITEMS` (`data`, `state`, `claude-status`, `plugins`) bị chặn, không cả thư mục: thư mục config có thể là cùng thư mục và vẫn ghi được. `writing(path)` trả một guard (khoá đọc) giữ suốt lần ghi, hoặc `READ_ONLY` kèm lý do; `set_read_only(root, why)` lấy khoá ghi nên chờ các lần ghi đang chạy xong: khi nó trả về, không gì còn ghi vào thư mục đó. `read_only(path)` cho biết lý do.
- **Mọi chỗ ghi vào thư mục data hỏi `writing`**: `Storage::save_now` (mọi file `data\`, `cache\`, `trash\`); `Alarms::save`, và `Alarms::set` từ chối `READ_ONLY` (trừ thẻ lab, chỉ trong bộ nhớ); `KeyCounter::save` (giữ `dirty`, lưu khi thư mục nhận ghi lại); `save_api_usage` và `prune_claude_status` (`claude-status\`); `save_prefs` của `overlay/mod.rs`; `settings::write_prefs`; `backup::save_index`; cài plugin (`import/mod.rs` `install`); tạo `plugins\` trong `AppState::reload`; *Clean up* `claude-status` và `old-data:`. `data_backup` (công tắc backup dữ liệu) và `widget_restore` (Undo bỏ widget) trả `READ_ONLY` trước khi làm gì.
- **Kho** (`svc/storage/`): `read_only()`; `freeze(why)` xả mọi ghi gộp rồi đặt chỉ đọc dưới cùng `Mutex` của kho, nên không lời ghi nào lọt vào giữa; xả lỗi thì không đặt chỉ đọc và việc chuyển dừng. `set_read_only(why)` đặt hay bỏ, rồi đánh thức luồng xả. Khi chỉ đọc: `state.*` `kind: "user"`/`"state"` bị từ chối trước khi đổi gì (`edit_with`), như `set`/`delete` cũ, `trash_widget`, `restore_widget`, `empty_trash`, `clean`, `clear`, `merge_entry`/`merge_held`, `adopt`. Cache (`host.cache`, `source.put`, state `kind: "cache"`) vẫn đổi trong bộ nhớ và đánh dấu bẩn; luồng xả chờ không hẹn giờ, `flush` không lưu gì; lưu khi thư mục nhận ghi lại, không thì mất khi tắt. Đọc vẫn đóng dấu `@at` trong bộ nhớ. `sweep_obsolete`, `expire`, bản chụp backup (`snapshot_within` trả `false`, index không ghi) và `adopt_formerly` bỏ qua thư mục chỉ đọc; file hỏng không bị đổi tên `.damaged`.
- **Chuyển thư mục data** (`settings/` `storage_move`): `storage.freeze(MOVING)` thay cho `flush`, rồi `relocate`; lỗi (`OCCUPIED`, chép lỗi) thì trả lại trạng thái trước (`before`, có thể là chỉ đọc vì thư mục mất). Thành công thì khởi động lại sau 400 ms (`restart_soon`). Settings hiện toast "Moving the data folder…" sau khi người dùng xác nhận, trước lời gọi. Lời ghi bị `READ_ONLY` trong lúc đó mất cùng trang (5.4).
- **Bỏ widget rồi Undo khi chỉ đọc** (`settings/` `widget_restore`, `restorable`): `glyx.yml` ở thư mục config vẫn nhận ghi, nên bỏ widget vẫn được, nhưng `trash_widget` bị từ chối và `@w/<id>/*` ở yên chỗ cũ. Undo khi đó đặt lại đối tượng của widget vào `glyx.yml`, cùng id, giữ secret, và không gọi `restore_widget` (không có gì trong thùng rác). `READ_ONLY` chỉ khi có mục của widget trong thùng rác (bỏ trước khi chỉ đọc) hay khi khôi phục dưới id khác (dữ liệu phải đi theo).
- **Thư mục data đã chọn không còn** (`locations.rs` `resolve_in`): không còn lặng lẽ dùng thư mục mặc định kèm cảnh báo. `Locations.missing_data` (và `Paths.missing_data`) giữ thư mục đã chọn, `data` là thư mục mặc định (được đọc), và `hold_missing` đặt chỉ đọc ngay đầu `AppState::init`, trước khi gì đọc hay ghi, với `missing_message`. `layout_get` và `storage_info` trả `dataFolder` `{readOnly, missing, defaultDir}` (`settings::data_folder_state`). Lệnh mới `data_folder {action}`: không `action` thì trả trạng thái; `"retry"`: thư mục đã về thì khởi động lại, chưa thì `READ_ONLY` "… is still not available."; `"default"`: bỏ khoá `data` khỏi `location.json` (`forget_data`), bỏ chỉ đọc (cache trong bộ nhớ được lưu), `config::reload` (tạo `plugins\`, chạy `adopt_formerly`, phát `glyx:config`). Shell (`src/main.js`, `#dataBar` trong `src/index.html`): một dải dưới thanh tiêu đề với *Retry*, *Use the default folder* (hỏi trước) và *Run read-only* (ẩn dải cho lần chạy này); sau *default* mọi thẻ tải lại. Settings › Folders: dòng *Data folder not available: read-only* với lý do, *Retry*, *Use default folder* (`env.dataFolder`). `glyx --claude-statusline` không ghi gì khi thư mục data đã chọn mất (`glyx_data_dir`). Thư mục **config** mất vẫn như cũ (mặc định và cảnh báo).
- **SDK** (`sdk/glyx-sdk.js`, `.d.ts`): `READ_ONLY` đã có trong `ErrorCode`; `.d.ts` thêm chú thích ở `StateHandle.set`. Lời ghi state bị `READ_ONLY` (`refusedReadOnly`): phép lạc quan bị bỏ như mọi lỗi và lời gọi reject với câu của host; `console.warn` một lần mỗi trang; với `host.widget`, câu của host lên dải lỗi của thẻ (`W.readOnly`; `sendStatus` cho `status: "error"` khi nguồn không có lỗi nào khác) tới lời ghi state thành công kế tiếp (`stateSaved`). `update` không thử lại `READ_ONLY` (chỉ `CONFLICT`). Lúc mở: giá trị đầu (default dạng hàm, `migrate`, `legacy`, `addMissing`) mà host từ chối thì trang hiện nó mà không lưu (`rec.base`), widget vẫn mở. To-do (dùng `host.state` trực tiếp, tự `setStatus` khi ghi lỗi) bỏ dải lỗi đó khi lời ghi kế tiếp thành công.
- **`data.bak-<ts>`** (9.5, `Storage::keep_old_data`): trước lần ghi đĩa đầu tiên của kho trong phiên (`save_now`, `clear`, lúc `adopt` xoá file cũ), một lần cho mỗi thư mục data (`state\data-bak.json` ghi `{checked, copy}`): có `data\*.json` nào (trừ `overlay.json`) không có `@meta.format` thì mọi file của `data\` (không `cache\`, `trash\`) được chép sang `<data_root>\data.bak-<stamp UTC>\`. Chép lỗi thì xoá bản dở và không ghi dấu (thử lại lần khởi động sau). Không làm khi chỉ đọc (chờ lần ghi đầu đi qua). `@meta.format` lớn hơn 2 khi đọc → `Storage::newer_format()`. `storage_info` trả `oldData` (`[{name, size, files}]`) và `newerFormat`. Settings › Folders: dòng *Data from before the upgrade* cho mỗi bản (*Delete* → `storage_clean` `old-data:<tên>`); khi có `newerFormat` thì thêm cảnh báo *Data from a later version of Glyx* và nút *Put back…* (`data_restore_old`: `freeze`, chép các file của bản đè lên `data\`, khởi động lại).
- **Quét `maxAge`/`max` hằng ngày** (5.3.6, `Storage::expire`, `backup::expire`): trong luồng `glyx-sweep`, ngay sau `sweep` (60 s sau khi mở, rồi mỗi 24 h), cho mọi plugin đã cài: khoá của state không phải `user`, có `maxAge` hoặc `max`, shape có mục, đã đóng dấu `@at` (khoá chưa đóng dấu bỏ qua), trong file đúng loại (`cache` ở file cache), cả khoá `@w/<id>/`. Cắt bằng `prune` như lúc ghi, rev +1, ghi gộp; trang đang hiện được báo qua `bridge::tell_host` như khi Settings xoá. Không làm khi chỉ đọc.
- **CSS**: `.update-bar .spacer{min-width:0}`, `.update-bar .btn{flex:none}`: câu dài xuống dòng thay vì đẩy nút ra ngoài (cửa sổ 800 px).
- **Test**: Rust `read_only_fallback`, `a_move_saves_first_then_takes_no_writes` (`locations.rs`); `every_writer_respects_read_only` (state `user`/`state`/`cache`, `set`/`delete`, thùng rác, `clean`, `clear`, `merge_entry`, cache nguồn, `sweep_obsolete`, bản chụp, alarm, prefs), `old_data_is_copied_once`, `expire_cuts_daily` (`svc/storage/`); `undo_a_remove_while_read_only` (`settings/`). SDK: "READ_ONLY: a refused write goes from the value, says the host's words, and is not tried again" (`state.test.mjs`), "READ_ONLY: the card's error line says why a write was refused, until one goes through" (`widget.test.mjs`).
- **Đã thử** trong trình duyệt với host giả (scratchpad): `lab/w7-tauri.js` (thư mục data mất): dải ba nút ở 800 px và 1280 px; *Retry* khi thư mục chưa về (toast "D:\Glyx is still not available.") và khi đã về (toast khởi động lại); *Run read-only* ẩn dải; Settings › Folders: dòng chỉ đọc, cảnh báo dữ liệu của bản sau, *Put back…* (hỏi, gọi `data_restore_old`), *Delete* bản chép (hỏi, `storage_clean` `old-data:…`, dòng biến mất), *Use default folder* (hỏi, dòng chỉ đọc và dải biến mất); chuyển thư mục data: toast trước `storage_move`. `lab/w8-tauri.js` (host của w6 mà lời ghi state bị `READ_ONLY`): To-do thêm việc bị từ chối, việc không hiện, chấm đỏ, câu của host ở dải lỗi (tooltip ở cỡ nhỏ); ghi lại được thì việc hiện và dải lỗi hết; Timer (`host.widget`): *Start* bị từ chối thì dải lỗi của thẻ nói lý do, *Start* khi đã ghi được thì chạy và dải lỗi hết.

Khác thiết kế, và vì sao:

- **Chỉ đọc theo đường dẫn, trong `locations.rs`** (8.2 phác `Storage::set_read_only`): ngoài kho, alarm, đếm phím, vị trí pill, prefs, index backup, `claude-status\` và `plugins\` cũng ghi vào thư mục data; một danh sách theo thư mục che hết mà không phải truyền một cờ qua từng dịch vụ. `Storage::set_read_only` và `freeze` vẫn có, dựa trên danh sách đó.
- **Thư mục data mất: đọc thư mục mặc định.** Glyx cần đọc một chỗ để chạy; thư mục mặc định (thường trống, hay là bản trước khi chuyển) được đọc, không ghi. Plugin cài thêm nằm ở thư mục đã chọn nên không thấy (widget bị chặn "not installed") tới khi thư mục về.
- **Retry khởi động lại** (5.4 không nói): mọi đường dẫn (kho, plugin, watcher, alarm, đếm phím) đặt lúc khởi động, và kho đã đọc thư mục mặc định vào bộ nhớ; đổi tại chỗ có thể ghi bản trong bộ nhớ đè lên thư mục thật. *Use the default folder* thì không cần: thư mục đang dùng đã là thư mục mặc định.
- **Cache khi chỉ đọc ở trong bộ nhớ** (5.4 "nguồn vẫn chạy"), kể cả state `kind: "cache"`, và được lưu khi thư mục nhận ghi lại. `Alarms::cancel` và báo thức đổ trong lúc chỉ đọc chỉ đổi danh sách trong bộ nhớ.
- **Lý do của `READ_ONLY` là câu cho người dùng** (`MOVING`, `missing_message`), dùng chung cho trang, dải lỗi và Settings.
- **`data.bak` không gồm `cache\` và `trash\`**: 9.5 nói "cả `data\`" khi 8.1 để chúng cạnh `data\`; ở đây chúng nằm trong `data\` (12.2) và host cũ không có. Dấu "đã xem" (`state\data-bak.json`) làm "một lần" theo thư mục: xoá bản chép ở Settings không làm Glyx chép lại, kể cả khi còn file chưa có `format` (plugin chỉ dùng `storage.*` cũ không bao giờ ghi `@meta`). Bản chép làm trước lần ghi đầu của phiên; phiên đầu của Glyx mới chưa ghi gì trước đó, nên đó là đúng các file host cũ để lại.
- **Put back…** chỉ hiện khi có `newerFormat` (9.5); chép đè các file của bản lên `data\`, file bản không có thì giữ; cache giữ nguyên (dựng lại được). Ghi vào file có `format` mới hơn không bị chặn (9.5 không nói).
- **Quét hằng ngày chỉ cho plugin đã cài**, không theo `@meta.decl` của plugin đã gỡ: không có trang nào để báo, và gỡ plugin thì dữ liệu ở yên (5.4).
- **To-do** sửa nhỏ ngoài phạm vi (dải lỗi tự hết); không đổi `version`.
- **Chưa làm**: `remember` (12.5), lớp `Draft` (12.3), `lab/<instance>.json` và `lab_close` (12.3), tombstone (13.3); kiểm tay 12–13 trên app thật (mới thử với test Rust và host giả). `data.bak` và lần quét `maxAge` hằng ngày, ghi là chưa làm ở 12.4, nay đã có.

### 12.8 Đợt 8 đã làm

Đợt này đóng các lỗ hổng mà lần rà soát sau đợt 7 tìm ra; không thêm tính năng cho người dùng.

- **Lời ghi bị từ chối tới người dùng** (4.4.1, 5.3.7, 6.2; `sdk/glyx-sdk.js` `refused`): `QUOTA_EXCEEDED`, `TOO_LARGE`, `STALE_CODE` và `READ_ONLY` (đợt 7) của mọi lời ghi `state.*` (`set`, `patch`, `ops`, `delete`, `update`, lời lưu lúc mở) đều bỏ phép lạc quan khỏi trang như mọi lỗi, `console.warn` một lần mỗi mã, và giữ `{code, message}` tới lời ghi thành công kế tiếp. Với `host.widget` nó đi cùng trạng thái nguồn (`sendStatus`, khi nguồn không có lỗi nào khác) và mang `code`; trang không dùng `host.widget` (`host.state` trực tiếp) tự gửi `setStatus("error")` kèm `code`, rồi `"ok"` khi ghi được lại. Shell (`setStatus` của `main.js`): `QUOTA_EXCEEDED` viết "The storage of <widget> is full (<câu của host>). What you change now is not kept.", `TOO_LARGE` viết "Too large to save (…)", cả hai kèm nút *Open Settings › Data* mở Settings › Data & backups ở đúng dòng của plugin (mở sẵn, cuộn tới, nháy nền một lần, `openAppSettings(env, { page, plugin })`). Thẻ lab nói "Storage full: …" không có nút. Vocab bỏ toast "Storage is full" của nó. Lời ghi từ panel cũng vậy: panel có dải lỗi riêng dưới thanh tiêu đề (`panel.js` `showError`, chữ do shell viết qua `panelEnv.errorText`), nút *Open Settings › Data* đóng panel rồi mở Settings (sửa sau lần rà soát; trước đó panel chỉ đổi màu chấm). Test `test/shell/panel.test.mjs`.
- **`STALE_CODE` tải lại khung** (4.4.1, 5.3.3 #5, 5.4, 9.2): SDK gửi `{type: "stale"}` một lần mỗi trang; shell tải lại thẻ, khung headless, panel đang mở, thẻ lab đó, mỗi khung **một lần cho mỗi version của plugin** (`w.staleFor`, `state.staleFor` của panel, `staled` của thẻ lab). Lần sau vẫn bị từ chối thì dải lỗi nói câu của host, không tải lại nữa.
- **Plugin hạ cấp** (9.5, `svc/storage/` `write_in`): `v < @meta.v` của khoá mà `v` nhỏ hơn `version` của plugin **đang cài** là `STALE_CODE` như trước (khung cũ, tải lại giúp được); `v` bằng bản đang cài thì là plugin đã hạ cấp: `READ_ONLY` với `NEWER_PLUGIN` = "This data was made by a newer version of the plugin.". Đọc vẫn được. 9.5 và 4.9 sửa theo. Test `stale_code_rejected` (thêm phần hạ cấp).
- **Sửa tay đánh số lại id** (5.4, 8.3, `state.rs`): `AppState::reload` giữ config và id trước; `renumbered` so các widget không có `id` giống nhau (plugin, title, options; mỗi bên đúng một cái) mà id tự sinh khác; `Storage::has_widget_data` lọc còn những cái có `@w/<id cũ>/`; `renumber_warning` thêm cảnh báo Diagnostics nêu tên và `cũ → mới`, khuyên ghi `id:` cũ vào glyx.yml. Không chuyển gì. Lưu từ Settings không gây cảnh báo (id đã được ghim trước, `keep_auto_ids`). Test `reorder_by_hand_warns`.
- **Resume rải trong 0–5 s** (5.2.2, `main.js` `resume`): mỗi khung (thẻ, headless) và panel nhận `refresh "resume"` ở một thời điểm ngẫu nhiên trong `RESUME_MS` = 5 s, thay cho mọi khung cùng lúc sau 3 s; resume mới thì rải lại.
- **To-do (0.2.0) và Vocab (0.3.0) lên `host.widget`** (7.2, 7.4):
  - To-do: state `items` (khoá `todo:<list>.trim()` như cũ, `atOf: it.at`), `tick: "minute"`, `hold: editing` (giữ lần vẽ khi đang sửa một dòng; bỏ `held`), `glance` là `glanceOf` (đếm, việc kế, tiến độ; phần `.gl` của DOM vẫn vẽ trong `render`). `render` chỉ cập nhật tuổi khi chỉ có `"now"`, chỉ `layout()` khi chỉ có `size`/`theme`, còn lại vẽ cả. Bỏ `open`, `store`, `refused`, `host.onTick`, `onRefresh`, `onSize`. Tuổi ("5m") đi tiếp khi cửa sổ ẩn nhờ `glyx:clock` (widget có route).
  - Vocab: khoá state tính từ options không cần gói (`SYSTEM = {en: "cefr", zh: "hsk", ja: "jlpt"}`, `levelOf`), đúng khoá cũ. Gói và cấp nạp bằng `<script>` khi options đổi (`loadFor`, `take`, rồi `invalidate("pack")`); `render` và `glance` không vẽ gì của cấp cũ với options mới. `glance` chạy cả ở khung headless (Vocab trong khay/pill ở trang khác) và là nơi từ của ngày được lăn sang ngày mới và lưu (`saveDaily`, `update` như cũ); trang hiện ngay từ đã lăn (`readDaily`) để không thấy từ hôm qua. `onTick` (runner): qua ngày lăn từ của ngày, `rotate` xoay thẻ. Options đổi thì đặt lại `atId`, `revealed`, `reviewing`, trang lưới như cũ; panel không vẽ lại vì `now`, `daily`, `at`, `seed`. Bỏ `refresh` khỏi manifest (điều kiện xong của 9.3), `openStates`, `rollDaily`, `onRefresh`, `host.onTick`, `onSize`, toast quota.
  - `host.onTick` kiểu cũ nghe `glyx:clock` (mỗi đơn vị một lần, không lùi, `fire(t, at)`) và trả hàm thôi nghe (`.d.ts`: `onTick(...): () => void`).
- **Bookmarks (0.1.1) và `config.patch` có phép danh sách** (6.2): `{ links: { $append: item } }`, `{ links: { $removeAt: i, $expect: { url } } }`. `bridge.rs` `list_op` áp lên danh sách trong glyx.yml (không có thì default của option) để kiểm schema, trả op kèm `$default`; shell (`patchConfig`) áp lại lên glyx.yml lúc lưu, nên link thêm từ Settings hay lần thả khác trong lúc đó vẫn còn; `$expect` không khớp là `CONFLICT` (Bookmarks thử lại một lần trên danh sách mới). Không lưu vì người dùng bấm *Cancel* ở hộp thoại "Saving from Settings removes the comments", hoặc `settings_apply` lỗi mà shell đã báo, là `NOT_SAVED` (không phải `CONFLICT`), nên Bookmarks không hỏi lại mà hiện toast "failed" một lần (sửa sau lần rà soát; test SDK "Bookmarks: a remove tries once more on CONFLICT only"). Test `config_list_ops`.
- **Backup config gộp 5 phút** (6.2, `settings/` `write_backed_up`, `COALESCE`): lời ghi của chính widget (`config.patch` → `saveWidget(..., quick)` → `settings_apply { quick }` → `apply_to_file_as`) không tạo `glyx-*.yml` mới khi bản mới nhất chưa quá 5 phút (theo giờ ghi file): bản đó đã giữ chữ từ trước loạt sửa, nên một loạt thả link không đẩy 10 bản cũ (`KEEP_BACKUPS`) ra ngoài. `glyx.yml.bak` vẫn là chữ trước lần ghi đó; bản chụp data vẫn chụp khi data đổi, đóng dấu bây giờ (`free_stamp`: thêm `-2`, `-3` khi giây đó đã có backup hay bản chụp, để bản chụp sau xếp sau backup cùng giây). Nhờ vậy theo luật ghép của đợt 4 (`paired`: bản mới nhất của máy này tại hay trước dấu), backup ghép với bản chụp lúc nó được tạo, `.bak` với bản chụp mới nhất, và `prune` giữ cả hai. Lưu từ Settings, nhập, khôi phục không gộp. Lời ghi của chính widget chỉ dùng chung backup của loạt khi file vẫn là chữ mà lời ghi như vậy trước đó để lại (`RUN_LEFT`, theo đường dẫn, trong bộ nhớ): sau một lần lưu từ Settings, một lần khôi phục, một lần sửa tay hay một lần mở Glyx, lời ghi đầu tiên tạo backup riêng, nếu không chữ mà nó thay sẽ không nằm trong bản nào khi lời ghi thứ hai đè lên `glyx.yml.bak`. Test `quick_edits_share_a_backup`.
- **"Use the default folder" tải lại mọi khung** (`main.js` `reloadEveryFrame`): thẻ, khung headless (`reloadHeadless`), panel đang mở (`reloadPanelOf(null)`), thẻ Widget lab (`reloadLab`).
- **Plugin đã gỡ: *Export, then delete…*** (5.4, 8.7, `app-settings.js` `exportThenDelete`): dòng *Everything* của plugin không còn cài mà có dữ liệu `user` có thêm nút này cạnh *Delete*: hỏi, `data_export` các dòng `user` của nó, và chỉ khi file đã ghi (không huỷ, không lỗi) mới `storage_clean all:<plugin>`.
- **Undo khi bỏ widget ở Edit layout** (`layout-edit.js` `removed`): sau *Done*, toast "Removed "A" and "B". Undo" như drawer; Undo trả từng widget về trang và chỗ cũ (`widget_restore`, theo thứ tự trang và danh sách). `settingsEnv.undoRemove` nhận một hay nhiều. Trang được nhận ra bằng `__pi` (chỉ số của nó trong glyx.yml lúc mở editor, bỏ đi khi lưu như `__id`), không bằng chính đối tượng trang: Undo/Redo của editor và Esc khi kéo thay các trang bằng bản sao từ lịch sử, nên tìm theo đối tượng thì mất hết widget đã bỏ (sửa sau review; `removedWidgets`, test `test/shell/layout-edit.test.mjs`).
- **Lớp nháp khi xem trước** (5.4, tối giản): `settings_preview` có config nháp khác config đã lưu và áp được thì đánh dấu bản là nháp (`AppState.drafts`; drawer xem trước ngay khi mở, config y như đã lưu thì không phải nháp); `plugin_call` của bản đó dùng lớp phủ trong bộ nhớ `draft~<id>` như thẻ lab (`state.*`, `storage.*` cũ, `host.cache`): đọc rơi xuống kho thật, ghi ở lớp phủ. `glyx:state` của lời ghi nháp mang `draft: true` và shell chỉ đưa tới khung của bản đó. Drawer đóng vì bất cứ lý do gì (Save, Cancel, Remove, tắt) đều gửi `settings_preview(null)` sau lời xem trước cuối, và nháp quay về đúng config đã lưu cũng vậy: bỏ lớp phủ, shell tải lại khung. Lưới an toàn: `AppState::reload` (sau mỗi lần lưu glyx.yml hay sửa tay) xoá mọi nháp và lớp phủ của chúng.
- **`copyOnDuplicate`** (4.4, 5.4, 8.3 #5): *Duplicate* trong drawer gửi op `insert` có `duplicateOf: <id gốc>` (`Patch::Insert.duplicate_of`, không ghi vào glyx.yml); `settings_apply` gọi `copy_duplicated` trước `config::reload`: `Storage::copy_widget` chép `@w/<gốc>/<khoá>` của các state `scope: "widget"` có `copyOnDuplicate: true` (cả `@at`, `@meta.v`; rev mới), không đè cái bản mới đã có, `user` lưu ngay. `.d.ts` `StateDecl.copyOnDuplicate`. Test `copy_on_duplicate`.
- **`changed` có `data.<part>`** với `each` (4.2): `dataChanged(W, S, p)`.
- (Đã bỏ 2026-11-24, xem 10.1.) **Giới hạn 10.1**: tối đa 20 lời ghi `state.*` đang trên đường mỗi trang (`MAX_SENT`); quá thì lời ghi chờ, và `patch` cùng state với lời chờ cuối được gộp (map: gộp nông; còn lại Merge Patch ghép được, `composed`; không ghép được thì chờ riêng). Một lần `render` quá 50 ms: `console.warn` và `{type: "slow"}` tới shell, nhiều nhất mỗi phút một lần; thẻ lab hiện "render N ms" ở tiêu đề.
- **Runner của `onTick`/`onAlarm`** (4.5): shell nói trong `context.runner`: thẻ luôn là runner, khung headless cũng (chỉ có khi thẻ không ở trang đang mở), panel chỉ khi bản không có thẻ hay khung headless (`panelEnv.runner`; panel được báo lại context sau mỗi `renderPage`); thẻ lab: thẻ đầu của kệ, *Frame 1* của Data. Shell cũ không nói thì như trước (`mode !== "panel"`).
- **`atOf`** (4.4): `state.load` trả `stamped` (id các mục host vừa đóng dấu giờ vì chưa có, `stamp_ids`); SDK gọi `atOf(item, id)` cho các mục đó, và cho mọi mục của giá trị mang từ `legacy` sang lúc mở, rồi `state.dates {at}`; host (`Storage::state_dates`) đặt `@at` của mục có trong giá trị (giờ tương lai thành bây giờ), không tăng rev; lab không giữ. RSS 0.4.1: `hidden`/`opened` `atOf` = giá trị (ms) của dấu; To-do: `it.at`. Test `dates_from_the_page`.
- **`@meta.plugin`** (5.4, 8.1): mỗi lời ghi state ghi version của plugin đang cài (`Decl.plugin`, rỗng với khai báo đọc lại từ `@meta.decl`).
- **Test SDK của 11.2 còn thiếu** (`test/sdk/state.test.mjs`): lớp tương thích (plugin chỉ `storage.*`/`cache.*`: ghi không quay về chính nó, ghi của trang khác tới `onChange`, `cache.set` đầy chỉ log một lần, SDK không gửi status), migrate một lần với hai khung (`CONFLICT`, khung sau đọc lại không migrate lại), phép bị từ chối gửi `setStatus("error")` kèm mã rồi `"ok"`, `atOf` khi mang từ `legacy`; (`test/sdk/widget.test.mjs`): store đầy và `STALE_CODE` (dải lỗi có mã, `stale` một lần), `data.<part>` và render chậm, 20 lời ghi và gộp patch, runner theo shell và `host.onTick` nghe đồng hồ host rồi thôi, `atOf` theo `stamped`, `refresh "config"` giữa một lần load dài (phần cũ `source.leave`, khoá mới load, dữ liệu của lần load cũ không bao giờ vẽ).
- **Tài liệu**: tiêu đề hết "Draft v0.1"; các dấu **[đề xuất]** của 4.9 và 5.1.1 thành **[có]** (trừ phần khai báo trong `ready`); 4.4.1, 4.9, 9.5 theo luật `STALE_CODE`/`READ_ONLY` mới; 4.8 nói rõ luật chồng mẫu chỉ trong cùng scope; ghi chú đợt 8 sau ví dụ 7.2 và 7.4; `docs/widget-architecture.md` thêm ghi chú đợt 7–8.
- **Đã thử** trong trình duyệt với host giả (`lab/w9-tauri.js` của scratchpad: host của w8 có thêm glyx.yml riêng, `settings_get`/`settings_apply`/`settings_preview`/`widget_restore`/`storage_info`/`data_export`/`storage_clean`, `window.__quota`, `window.__stale`; so với HEAD chạy cùng host giả ở cổng khác): To-do (thêm, đánh dấu xong, chia cột, tuổi; giống hệt HEAD), store đầy (việc thêm bị bỏ, dải lỗi đỏ với nút, nút mở Settings › Data ở dòng To-do), `STALE_CODE` (thẻ tải lại một lần, lần sau dải lỗi), Vocab (đánh dấu thuộc qua action, store đầy: dải lỗi không toast; *daily* ở trang khác có pill chạy headless, từ của ngày lăn và lưu, pill "B1" không bị xoá lúc đầu; qua ngày lăn lại với `past`), `glyx:clock` phút làm tuổi của To-do đi tiếp, Bookmarks (thả link `$append`, *Remove* `$removeAt`/`$expect`, chỗ lệch thì `CONFLICT` rồi thử lại đúng link; `quick: true`), Edit layout bỏ Bookmarks → toast Undo → về đúng chỗ, *Duplicate* Vocab (`duplicateOf`, `seed` và `at` chép sang bản mới), xem trước drawer với cấp nháp (ghi `known`, `at` vào lớp phủ, kho thật không đổi; Cancel bỏ lớp phủ), *Use the default folder* (4 thẻ và khung headless tải lại), *Export, then delete…* (hỏi, xuất, xoá, dòng biến mất). Chưa thử trên app thật (Tauri).

Khác thiết kế, và vì sao:

- **`READ_ONLY` cho plugin hạ cấp chỉ khi `v` bằng bản đang cài** (9.5 nói "state `v` > `version`"): host không biết trang nào chạy bản nào ngoài `v` của lời ghi, nên so với khai báo đang cài; trang cũ hơn bản đang cài vẫn `STALE_CODE` để shell tải lại.
- **Câu của host bằng tiếng Anh** ("This data was made by a newer version of the plugin."): mọi câu khác của host (`READ_ONLY` khi chuyển thư mục, quota) cũng vậy; 9.5 cũ viết tiếng Việt.
- **Dải lỗi store đầy do shell viết**, từ `code` và câu của host, không phải SDK: shell biết tên widget và mở được Settings; trang không. Thẻ lab không có nút (Settings đè lên lab).
- **Vocab không khai báo gói từ là nguồn** (7.2 phác `source.load` nạp gói): nguồn host giữ cache dữ liệu, mà gói (vài trăm KB mỗi cấp) đã có sẵn trong plugin; nạp bằng `<script>` theo options và `invalidate("pack")` đơn giản hơn. Không có state `learning` (7.2): Vocab chưa có "đang học" (bước sau). `voiceHint` giữ như đợt 2. Khi gói từ thành pack tải riêng: [packs.md](packs.md).
- **Từ của ngày lăn trong `glance`** (7.2: `onData`): Vocab không có nguồn nên không có `onData`; `glance` chạy ở thẻ và khung headless sau mỗi thay đổi, không ở panel, đúng nơi cần lăn. `update` (CAS) vẫn giữ một từ cho mọi khung.
- **Gộp backup theo giờ của file backup mới nhất**, không theo một bộ đếm trong bộ nhớ: sống qua khởi động lại, và một backup Settings vừa tạo cũng tính (lần thả link ngay sau đó không thêm bản nữa). Lưu từ Settings không bao giờ gộp.
- **Lớp nháp chỉ cho state và storage cũ**: `source.put` của khung nháp vẫn vào cache nguồn thật (cache dựng lại được; 5.4 muốn cả nó trong lớp phủ). Thẻ không `inert` và panel không đóng trong lúc xem trước (5.4): lời ghi nào cũng vào lớp phủ, nên chỉ mất khi đóng drawer.
- **Undo của Edit layout không gồm widget của trang đã bỏ**: không còn trang để trả về; chúng ở thùng rác, khôi phục từ Settings › Data & backups.
- **`state.dates` là lời gọi riêng**, không phải tham số của `state.cas`: mục cần giờ thật là mục host vừa đóng dấu lúc đọc (cùng khoá với code cũ), không đi qua lời ghi nào.
- (Đã bỏ 2026-11-24, xem 10.1.) **Gộp patch khi quá 20 lời ghi** chỉ gộp với lời đang chờ cuối cùng của cùng state, và chỉ khi Merge Patch ghép được; lời `set`/`ops` chờ riêng theo thứ tự.
- **Cảnh báo render chậm** đi qua `console.warn` và tin nhắn `slow` (thẻ lab hiện), không qua log của host: một plugin chậm sẽ ghi log mỗi phút.

Còn mở: RSS đã lưu/đọc sau, HN đã đọc/đã lưu, Vocab "đang học", xáo lại (bước sau); tombstone (13.3); `remember` (12.5); `lab/<instance>.json` và `lab_close` (12.3); xuất trạng thái Typing/Claude; `state.declare` cho state khai báo trong code (4.8); khai báo trong `ready` (5.1.1 #4); `source.put` của khung nháp vào lớp phủ; Settings đếm từ theo gói (13.6); kiểm tay 12–13 trên app thật.

### 12.9 Tính năng gốc

Những tính năng mà mô hình dữ liệu được làm ra cho chúng (7.1, 7.2, 6.1): tin đã lưu và đọc sau của RSS, bài đã đọc và đã lưu của Hacker News, từ đang học của Vocab, và thứ tự xáo giữ được của cả ba. Không đổi Rust, không đổi SDK: mọi thứ là `manifest.state` cộng code của plugin.

- **RSS** (0.5.0, 7.1):
  - State mới: `saved` (plugin/user/map, khoá là khoá tin `link || title`, giá trị `{title, link, source, site, image?, date?, at}`), `later` (plugin/user/list, mục `{id: hash 8 byte của khoá, key, title, link, source, site, image?, date?, at, done?}`, mới nhất trước), `seed` (widget/state, default dạng hàm). Lưu đủ để vẽ tin khi nó đã rời feed; không lưu `summary`, điểm, bình luận. `atOf` của `saved`/`later` là `at`. Settings › Data: "Tin đã lưu · 12 tin đã lưu", "Đọc sau · 3 tin trong Đọc sau".
  - Trên mỗi tin (danh sách, lưới, tiêu đề, cột tin bên lưới): nhóm nút `.acts` ở mép phải, hiện khi trỏ chuột hay Tab tới (`:focus-within`): đồng hồ (*Read later* / *Remove from Read later*), bookmark (*Save* / *Remove from saved*), × (*Hide*, chỉ ở feed). Trên danh sách nhóm nút nằm trên nền `--surface` để chữ bên dưới không lộ ra. Nút đang bật tô màu nhấn (bookmark đặc), không có vạch màu bên trái. Trạng thái của tin hiện bằng dấu nhỏ trước nhãn nguồn (`.flags`: bookmark, đồng hồ, hay ✓ khi đã đọc trong Đọc sau), ở dòng dưới tiêu đề và ở nhãn dẫn đầu tiêu đề khi thẻ thấp. Cao `short` hay danh sách đã co (`tighter`) chỉ còn ×; Lưu và Đọc sau ở menu của tin (chuột phải, phím Menu). Slide và ticker không có nút mới, chỉ có menu (`data-item-actions` cập nhật tại chỗ khi state đổi, không vẽ lại slide).
  - `itemActions` mới: `save`, `unsave`, `later`, `unlater` (trước `hide`, `unhide`).
  - Xem: `view.mode` = `feed` | `hidden` | `saved` | `later` thay `showHidden`. Thanh tiêu đề có `later` ("3 to read", hay "Read later" khi mọi tin đã đọc) và `saved` ("12 saved"), mỗi nút hiện khi có tin; nút đang mở viết "Back to stories" và các nút xem khác ẩn đi. Saved: tin mới lưu trước; Read later: theo danh sách, tin đã đọc xuống cuối và mờ. Hai danh sách này chia trang như tin đã ẩn (mọi tin, theo trang), không có *More*, không chấm "mới". Biến thể *Slides* khi mở Saved hay Read later vẽ danh sách thường; một dòng (ticker) luôn là feed và ẩn các nút xem. Thẻ cố định không giãn tin của các danh sách này ra hết chiều cao (`.list.view`).
  - Mở một tin (từ feed hay từ Read later) đang có trong Read later thì đánh dấu `done` (`update`), tin vẫn ở trong danh sách với dấu ✓ tới khi người dùng bỏ nó, hoặc tới 7 ngày sau khi đọc: `onData` (khi `complete`) gửi `remove` các mục `done` quá 7 ngày. Host không bao giờ tự xoá `user`, nên việc dọn này ở plugin.
  - Undo chung một ngăn: ẩn tin, bỏ lưu (trả lại giá trị đã lưu), bỏ khỏi Read later (chèn lại đúng chỗ cũ). Nút Undo hiện ở feed, Saved và Read later.
  - `order: newest | shuffle` (mặc định `newest`, như cũ). Xáo theo hạng `rank(seed, khoá tin)` (FNV-1a trộn seed rồi avalanche), không theo hoán vị: cùng seed thì cùng thứ tự qua mọi lần tải và khởi động lại, tin mới chen vào chỗ bất kỳ còn tin cũ giữ thứ tự với nhau. Gộp tin trùng tiêu đề vẫn chạy trên thứ tự mới nhất trước, rồi mới xáo. Nút `reshuffle` (⇄, *Reshuffle* / *Xáo lại*) chỉ hiện khi `order: shuffle` ở feed; nó `seed.set(số mới)` và về trang đầu. Glance (khay, pill) lấy tin đầu theo cùng thứ tự.
- **Hacker News** (0.4.0, 6.1):
  - Manifest thêm `"storage": true` (nên hai widget cùng chuyên mục dùng chung một lần tải, 12.5 ghi chú cuối) và `state`: `read` (plugin/state/map, `maxAge: "7d"`, `max: 500`, id bài → ms), `saved` (plugin/user/map, id → `{id, type, title, url, score, descendants, by, time, at}`), `seed` (widget/state).
  - Mở tiêu đề hay bình luận (click; chuột giữa không mở gì trong khung sandbox nên không ghi), ở danh sách hay ở glance một dòng, ghi `read`; bài đã đọc có tiêu đề màu `--dim` ở mọi widget HN. Thay đổi chỉ có `state.read` chỉ đổi class, không vẽ lại.
  - Nút bookmark ở cuối dòng meta: hiện khi trỏ chuột/Tab tới, luôn hiện (đặc, màu nhấn) khi đã lưu. Biến thể *Compact* hẹp không có dòng meta nên chỉ có menu của bài (`save`/`unsave` thêm vào `itemActions`, trước `hn`).
  - Nút `saved` ("2 saved" / "Back to stories") ở thanh tiêu đề; xem Saved thay danh sách bằng bài đã lưu (mới lưu trước) và ẩn tab chuyên mục; đổi chuyên mục hay tuỳ chọn thì về feed. Thẻ cố định không giãn bài đã lưu ra hết chiều cao.
  - `order: feed | shuffle` (mặc định `feed`). Xáo 30 bài đã tải theo `rank(seed, id)` rồi mới cắt theo `limit`, nên `shuffle` chọn ngẫu nhiên trong 30 bài đầu chứ không chỉ đảo `limit` bài; số thứ tự là vị trí trong danh sách đã xáo. `reshuffle` như RSS.
- **Vocab** (0.4.0, 7.2):
  - `learning` (plugin/user/set, khoá `learning:<language>` như `known`). Một từ ở `known`, ở `learning`, hay không ở đâu ("mới"): `setWord(id, "known" | "learning" | "new")` bỏ từ khỏi tập kia (kèm các id cũ của nó qua `pack.renamed`) rồi thêm vào tập mới, đều bằng `ops`.
  - Thẻ: hành động `learning` (toggle ◐, *Learning* / *Đang học*) cạnh `known` ✓, ẩn ở biến thể lưới; phím `L` trên thẻ (như `K`); từ đang học có ◐ màu nhấn sau từ (như ✓ của từ đã thuộc). Lưới: ô của từ đang học có ◐ ở góc trái. Menu của từ: *Mark as learning* / *Mark as not learning* thêm vào. Chân thẻ: "12 known · 3 learning" (phần sau chỉ khi có).
  - Panel: bộ lọc *All · Learning · New · Known* (thay *All · To learn · Known*: "To learn" cũ gồm cả đang học lẫn mới); mỗi dòng có nút ◐ trước ✓ (bật: nền `--accent-soft`), dòng vào được bằng Tab và Enter mở chi tiết; trang chi tiết có thêm nút *Mark as learning* / *Learning ◐*.
  - Từ của ngày: giữ luật cũ, từ kế tiếp **chưa thuộc** theo thứ tự của cấp, nên đã ưu tiên từ đang học và từ mới hơn từ đã thuộc; không đẩy riêng từ đang học lên trước (từ của ngày chung mọi widget, đẩy lên thì vài từ đang học sẽ lặp lại mỗi mấy ngày).
  - Đã có `order: list | shuffle` và `seed`; thêm `reshuffle` (⇄) hiện ở biến thể thẻ khi `order: shuffle`: `seed.set(số mới)`, và trang bấm nút đưa thẻ về từ đầu của thứ tự mới (`at` là state nên các trang khác theo).
- **Test**: `test/sdk/plugins.test.mjs` (11): thứ tự xáo của RSS (mặc định như cũ, cùng seed cùng thứ tự kể cả khi đầu vào đảo, tin mới chen vào không đổi thứ tự tin cũ, seed khác thứ tự khác); Save/Read later giữ đúng phần của tin, bấm hai lần không thêm, mở tin đánh dấu `done`, Undo trả lại tin bỏ lưu và tin bỏ khỏi Read later đúng chỗ; Saved/Read later vẽ được khi tin đã rời feed, tin đã đọc xuống cuối, menu của tin; dọn `done` quá 7 ngày; khai báo manifest của RSS, HN, Vocab; HN `arrange` (cắt theo `limit`, xáo trong 30), Save giữ đúng trường, bỏ lưu khi bài đã rời feed, `read`; Vocab chuyển known ↔ learning ↔ new (kể cả id đã đổi tên), Reshuffle. Rust không đổi; `builtin_manifests_are_clean` kiểm khối `state` mới.
- **Đã thử** trong trình duyệt với host giả (`lab/w9-tauri.js` của scratchpad, thêm nguồn tải trong trang `fetch`/`source.claim`/`source.put`, `patch` xoá mục `null`, `insert` theo `at`, `actions` dạng map như `bridge.rs`): RSS lưu, đọc sau, nút và dấu trên dòng, "2 to read" / "2 saved", xem Read later, mở tin thì xuống cuối với ✓; HN lưu (bookmark đặc), bài đã mở mờ đi, "2 saved", xem Saved; Vocab ◐ trên thẻ, chân thẻ "0 known · 1 learning", Reshuffle đổi từ và *Up next*, panel lọc Learning / Known; RSS lưới `order: shuffle` với ⇄ (thứ tự đổi), nút trên thẻ lưới; RSS Slides: lưu từ menu (`data-item-actions` đổi tại chỗ), "1 saved" mở danh sách thay slide. Chưa thử trên app thật (Tauri).
- **Khác 7.1 / 6.1 / 7.2**:
  - `count` của `later` là "{n} in Read later" / "{n} tin trong Đọc sau", không phải "{n} to read": Settings đếm mọi mục của list, gồm cả tin đã đọc còn giữ (thanh tiêu đề mới đếm riêng tin chưa đọc).
  - Tin đọc xong trong Read later không bị bỏ ngay mà mang `done` (7.1 phác `read`), tự rời danh sách sau 7 ngày.
  - `page` của RSS vẫn là view của phiên (12.3). Không có nút Lưu/Đọc sau trên slide và ticker (chỉ menu).
  - HN xem Saved không chia trang: danh sách `data-fit` của thẻ cố định cắt phần không vừa; thẻ không cố định thì dài ra.
  - Thứ tự xáo dùng hạng theo khoá thay cho `shuffled(ids, seed)` của Vocab, để tin đến sau không làm xáo trộn tin đã có; Vocab giữ cách cũ (danh sách từ của một cấp không đổi).

---

## 13. Câu hỏi mở

1. **`load` có nên chạy được khi không có khung?** Khung headless tốn một WebView frame mỗi widget có route. Phương án khác: plugin khai báo nguồn dạng dữ liệu (như data widget) để Rust tự chạy. Chỉ hợp với nguồn đơn giản; RSS cần `DOMParser`. Tạm chọn khung headless, giới hạn 8.
2. **Cache nguồn chung theo plugin hay theo bản?** Chọn theo plugin (`shared: true` mặc định) để nhân đôi và nhiều bản cùng khoá nhẹ hơn. Rủi ro: plugin có `load` phụ thuộc thứ ngoài `key` (ví dụ `limit` mà quên đưa vào `key`) sẽ chia dữ liệu sai. Có nên mặc định `shared: false` cho plugin bên thứ ba?
3. **Xoá có lan qua gói nhập không?** Không có tombstone thì việc đã xoá ở máy A quay lại khi nhập gói từ máy B. Thêm tombstone `@del/<khoá>` 30 ngày cho `list`/`map` `user`? Tốn chỗ, nhưng đúng hơn.
4. **Bookmarks và sự kiện Calendar: config hay state `user`?** Đề xuất giữ là config (chia sẻ được, đã có backup). Nếu người dùng muốn "danh sách link của tôi" dùng chung giữa nhiều bản thì cần state `scope:"plugin"`. Chờ nhu cầu thật.
5. **Backup dữ liệu `user` vào thư mục config đồng bộ.** Có người không muốn việc To-do lên OneDrive. Mặc định bật hay tắt?
6. **Đếm cho Settings khi số đếm cần gói từ.** "63 từ đã thuộc" là cỡ tập lưu, có thể gồm id cũ. Đếm đúng cần biết gói. Thêm `summary(state, data)` do plugin trả, host lưu vào `@meta.summary` mỗi lần đổi? Đơn giản và đúng, nhưng Settings sẽ hiện số của lần chạy cuối.
7. **Lịch sử gõ có phải "dữ liệu của bạn" để backup không?** Là dữ liệu hành vi chi tiết theo 15 phút. Đề xuất: không backup cùng config, chỉ xuất tay.
8. **Giới hạn 1 MB cho `user` + `state` có đủ?** Không, với Notes (mọi ghi chú chung 1 MB) và lịch sử dài (Claude usage giữ các tuần đã qua). Đã đổi: mỗi khoá một file (5.3.7), quota 16 MB mỗi plugin, 1 MB một giá trị state.
9. **`render` có nên nhận `prev` (args lần trước)?** Giúp sửa một phần mà không giữ biến toàn cục. Rẻ để thêm; chờ thấy plugin thứ hai cần.
10. **`tick: "day"` theo múi giờ nào?** Theo `host.timeZone` (Settings), như Vocab và To-do đang tính ngày (`packages/cleon.vocab/main.js:231-234`; `plugins/glyx.todo/main.js:63`). Khi người dùng đổi múi giờ giữa ngày, phát `now` ngay.
11. **Plugin bên thứ ba khai báo state mà không có `storage`.** Cho phép `kind: "cache"` theo widget không cần quyền (như `host.cache`; cache theo plugin cần, 4.8); `state` kind `state` có nên cần quyền không, khi nó chỉ là vị trí UI? Đề xuất: vẫn cần, để quyền nói đúng "widget này lưu dữ liệu trên máy".
