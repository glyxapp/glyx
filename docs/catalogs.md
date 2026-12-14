# Catalog ngoài glyx.org

> Trạng thái: **Đã làm (v1).** 2026-11-10 · Liên quan: [catalog.rs](../src-tauri/src/catalog.rs), [import/mod.rs](../src-tauri/src/import/mod.rs) (`gallery_catalog`, `stage_now`), [gallery.js](../src/gallery.js), [app-settings.js](../src/app-settings.js) (trang Gallery), [DESIGN.md](DESIGN.md) §7.2, §9.4.

Gallery của Glyx hiện chỉ đọc một catalog: `https://glyx.org/catalog/catalog.json`. Ai muốn phát hành template hay widget của riêng mình (một công ty cho nhân viên, một cộng đồng, một tác giả có nhiều plugin) chỉ có cách gửi link `glyx://` lẻ hoặc file. Người dùng không duyệt được, không thấy bản cập nhật, và mọi gói đều bị cảnh báo "chưa xác minh" như nhau.

Tính năng này cho người dùng **thêm catalog khác** vào Gallery. Catalog thêm vào có cùng định dạng với catalog của glyx.org. Template và widget của nó hiện chung trong Gallery và Add widget, có ghi rõ nguồn.

## 1. Thuật ngữ

- **Gói** (package): một `.zip` có `manifest.json`, mang tới một hay nhiều loại widget. Trong catalog nằm ở danh sách `sources`; UI trước đây gọi là "widget source", nay gọi theo thứ nó mang tới ([extension-kinds.md](extension-kinds.md)).
- **Catalog**: một file `catalog.json` liệt kê template, widget (setup dựng sẵn) và gói (`sources`), kèm link `glyx://` để dùng. glyx.org là catalog **chính thức**; các catalog người dùng thêm là catalog **ngoài**.

## 2. Nguyên tắc

1. **Chỉ người dùng thêm được catalog, trên chính máy đó.** Danh sách nằm trong `state/prefs.json`, không nằm trong `glyx.yml`. Một template, bundle hay link `glyx://` được chia sẻ không thể tự thêm catalog: catalog quyết định gói nào được coi là "đã xác minh", nên nó không được đi theo file của người khác.
2. **Catalog không thay hộp thoại cài.** Mọi thứ trong catalog ngoài vẫn đi qua link `glyx://` và hộp thoại xác nhận của import (`import-ui.js`), với đủ kiểm tra như hôm nay.
3. **Catalog không ký thì không bảo lãnh gói nào.** Gói từ catalog ngoài không ký vẫn cài được, nhưng có cảnh báo như gói lẻ. Chỉ catalog có chữ ký khớp với public key người dùng nhập lúc thêm mới bảo lãnh được.
4. **glyx.org luôn đứng đầu và không gỡ được.** Catalog ngoài hỏng hay offline không làm hỏng Gallery.
5. **Cùng luật mạng với import**: chỉ HTTPS, chỉ host công khai (`download`, `PublicOnly`).

## 3. Lưu trữ

`<data>\state\prefs.json`:

```json
{
  "catalogs": [
    { "url": "https://plugins.example.com/catalog.json", "name": "Example Co", "pubkey": "RWQ…base64…" }
  ]
}
```

- `url`: địa chỉ `catalog.json`, HTTPS, host công khai. Không trùng nhau, không phải địa chỉ của glyx.org.
- `name`: lấy từ trường `name` của catalog lúc thêm (tối đa 40 ký tự), không có thì là tên host.
- `pubkey` (không bắt buộc): public key minisign, dạng base64 như `tauri signer generate` in ra (giống `plugins.updater.pubkey`). Có key thì catalog phải có `catalog.json.sig` khớp, lúc thêm cũng như mỗi lần đọc.
- Tối đa 8 catalog ngoài.

## 4. Định dạng catalog

Giống catalog của glyx.org (repo `glyxapp/website`, `tools/build.py`), thêm một trường tuỳ chọn:

```json
{
  "version": 1,
  "name": "Example Co",
  "templates": [ { "name": "…", "link": "glyx://import?url=…", "preview": "previews/a.png", "count": 4, "widgets": ["…"] } ],
  "widgets":   [ { "name": "…", "plugin": "example.tickets", "link": "glyx://add?url=…" } ],
  "sources":   [ { "id": "example.tickets", "version": "1.2.0", "sha256": "…", "link": "glyx://install?url=https://plugins.example.com/example.tickets.zip", "permissions": ["…"] } ]
}
```

- Phải là object có ít nhất một trong ba mảng `templates`, `widgets`, `sources`. Tối đa 2 MB, mỗi mảng tối đa 500 mục; mục thừa bị bỏ.
- `preview` và `file` viết tương đối được hiểu theo địa chỉ catalog. Preview không phải HTTPS bị bỏ.
- Mục có `link` không phải `glyx://` bị bỏ.

## 5. Đọc catalog

`catalog::read_all` đọc glyx.org và mọi catalog ngoài song song. Mỗi catalog có cache riêng 10 phút như hiện nay. Kết quả của mỗi catalog: document, trạng thái chữ ký, hoặc lỗi.

- glyx.org: ký bằng release key, như cũ.
- Catalog ngoài có `pubkey`: kiểm `.sig` bằng key đó. Không có `.sig` hay chữ ký sai thì catalog vẫn hiện, nhưng coi như không ký, và Settings báo lỗi.
- Catalog ngoài không có `pubkey`: không ký, không tải `.sig`.

`gallery_catalog` trả về một catalog gộp:

- `templates`, `widgets`, `sources`: glyx.org trước, rồi từng catalog ngoài theo thứ tự trong prefs. Mỗi mục có thêm `catalog: { url, name, official }`.
- `catalogs`: `[{ url, name, official, signed: { ok, why }, error }]`, mỗi catalog một dòng.
- `signed`: trạng thái chữ ký của glyx.org, giữ cho tương thích.

Chỉ lỗi khi **mọi** catalog đều không đọc được.

## 6. Xác minh khi cài

`stage_from` chờ `read_all` tối đa 10 giây, rồi `catalog::verdict_all`:

| Kết quả | Khi nào | Hộp thoại |
|---|---|---|
| Listed(tên) | Một catalog **có ký** liệt kê đúng sha256, id và version | "✓ From the Glyx gallery…" hoặc "✓ Listed by Example Co's signed catalog…" |
| Changed | Gói tải từ địa chỉ mà một catalog có ký ghi cho mục có sha256, nhưng sha256 khác | Từ chối, không cài gì |
| Unlisted | Không catalog có ký nào nhận | Cảnh báo "chưa xác minh" như cũ; nếu một catalog ngoài không ký liệt kê nó thì cảnh báo ghi thêm tên catalog đó |
| Unknown | Không đọc được catalog có ký nào | Cảnh báo kèm lý do, như cũ |

glyx.org được xét trước: gói glyx.org nhận thì ghi "From the Glyx gallery". `summary.verified` là `"gallery"` cho glyx.org, `{ "catalog": "<tên>" }` cho catalog ngoài.

Link `glyx://install` trong mọi catalog đều kèm `&sha256=` khi mục có sha256 (`sourceLink`), nên gói bị đổi trên đường vẫn bị từ chối, kể cả với catalog không ký.

## 7. Giao diện

**Settings › Gallery**, nhóm mới **Catalogs**:

- Dòng đầu: glyx.org, "Official · signed", không có nút gỡ.
- Mỗi catalog ngoài một dòng: tên, URL, trạng thái (*Signed* / *Not signed* / lỗi đọc gần nhất), nút *Remove*.
- *Add catalog…*: mở hộp thoại nhập URL và public key (tuỳ chọn, ẩn sau "Signed catalog"). Glyx tải thử ngay: URL sai, không phải catalog, chữ ký không khớp thì báo tại chỗ và không lưu. Thêm thành công thì ghi ngay vào prefs (không đợi *Save*, như *Check automatically*), rồi xoá cache catalog.
- Ghi chú dưới nhóm: catalog ngoài do người khác quản lý; Glyx vẫn hỏi trước khi cài, nhưng chỉ thêm catalog của người bạn tin.

**Gallery**:

- Thẻ của catalog ngoài có dòng nhỏ "from Example Co" (thêm "· not signed" nếu không ký). Ô tìm kiếm khớp cả tên catalog.
- Khi có catalog ngoài, hàng chip có thêm bộ lọc catalog (All / glyx.org / Example Co …).
- CSP chỉ cho ảnh từ glyx.org, nên preview của catalog ngoài do Rust tải (`gallery_preview`: HTTPS công khai, tối đa 1 MB, chỉ PNG/JPEG/WebP/GIF theo magic bytes) và trả về `data:` URI.
- Chân Gallery: "From glyx.org and N other catalogs."; catalog nào đọc lỗi thì ghi tên và lý do.

**Add widget** (`settings.js`): đọc catalog gộp như trước. Một plugin có ở nhiều catalog thì lấy mục đầu tiên (glyx.org trước).

## 8. Kiểm tra cập nhật

Widget và mini app người dùng cài (trong thư mục plugin của người dùng) được kiểm tra cùng nhịp với bản thân Glyx (`updater.rs` `start`): 30 giây sau khi khởi động, sau đó tối đa 6 giờ một lần, theo công tắc **Check automatically** ở Settings › About & updates. Plugin đi kèm Glyx thì cập nhật cùng app nên không được kiểm tra. Bản Glyx không cài được package (không có `edition-advanced`) thì không kiểm tra gì.

- Mỗi lần kiểm tra chỉ đọc lại các catalog (mục 5, dùng chung cache 10 phút với Gallery): mỗi catalog một `catalog.json` và `.sig` của nó. Không tải package nào.
- `plugin_updates.rs` giữ các mục `sources` có `id`, `version` và link `glyx://`. Với mỗi plugin đã cài, nó lấy phiên bản mới nhất mà một catalog liệt kê (bằng nhau thì lấy catalog đứng trước, glyx.org trước) và báo nếu mới hơn bản đang cài (`plugins.rs` `cmp_version`). Phép so được làm lại mỗi lần hỏi, nên bản vừa cài xong sẽ không còn được báo.
- Đọc lỗi (mất mạng, catalog không trả lời) thì giữ kết quả cũ và ghi log, không báo lỗi lên giao diện.
- Cập nhật được cài như nút Update của Gallery: `gallery_open` với link của mục (kèm `sha256`), qua hộp thoại cài và bước xác minh ở mục 6.

**Giao diện:**
- Settings › About & updates có thêm một dòng dưới dòng của Glyx: số bản cập nhật, mỗi plugin một hàng (`bản đang có → bản mới`, kèm "from <catalog>" nếu không phải glyx.org) và nút Update. Nút **Check now** kiểm tra cả Glyx lẫn plugin. Link About & updates trong danh sách hiện số lượng.
- Dashboard: thanh update hiện "N widgets and mini apps have an update." với nút Show (mở About & updates) và ✕. Bấm ✕ thì ẩn cho tới khi có bản mới khác. Thanh này nhường chỗ cho bản cập nhật của Glyx.

## 9. Lệnh

| Lệnh | Việc |
|---|---|
| `catalog_list` | `[{ url, name, signed }]` từ prefs |
| `catalog_add { url, pubkey? }` | Tải, kiểm tra, lưu; trả về dòng mới |
| `catalog_remove { url }` | Bỏ khỏi prefs, xoá cache |
| `gallery_catalog` | Catalog gộp (mục 5) |
| `gallery_preview { url }` | Ảnh preview dạng `data:` URI |
| `plugin_updates` | `{ updates: [{ id, name, have, version, link, catalog }], lastCheck, checking, canInstall }` |
| `plugin_updates_check` | Đọc lại các catalog rồi trả về như `plugin_updates` |

`catalog_add` và `catalog_remove` phát `glyx:catalogs` để Gallery đang mở đọc lại. Mỗi lần kiểm tra cập nhật (lúc bắt đầu và lúc xong) phát `glyx:plugin-updates`.

## 10. Để sau

- Link `glyx://catalog?url=…` để một website mời thêm catalog, đi qua hộp thoại xác nhận riêng.
- Huy hiệu "Update" ở Add widget.
- Bộ công cụ `build.py` dùng riêng cho người khác tự dựng catalog.
