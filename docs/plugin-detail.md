# Trang chi tiết của plugin

> Trạng thái: **đã làm** (2026-12-15). · Code: `src/plugin-detail.js` (trang), `src/locales/vi/plugin-detail.js`, kiểu trong `src/gallery.css` (`.pd-*`); `screenshots` trong `src-tauri/src/plugins.rs`, câu chữ quyền của plugin đã cài trong `gallery_installed` (`import/mod.rs` `describe_permissions`). · Liên quan: [settings.md](settings.md) §7.4–7.5 (Add widget), [catalogs.md](catalogs.md) (Gallery), [DESIGN.md](DESIGN.md) §4.2 (manifest), [widget-architecture.md](widget-architecture.md) §13.25 (chữ theo ngôn ngữ).

Thẻ ở Add widget và Gallery chỉ còn một câu (`summary`). Trang chi tiết là chỗ xem hết về một plugin trước khi thêm hay cài, và sau đó.

## 1. Mở từ đâu

- **Add widget:** bấm tên plugin trên thẻ. Nút *Thêm* của trang và của từng thiết lập dựng sẵn thêm như ở thẻ (qua bước chọn cỡ); plugin chưa cài thì *Cài đặt* như thẻ.
- **Gallery:** bấm tên ở tab Widget, Mini app, Thú cưng, Dịch vụ & lệnh, Skin (mẫu trang thì thẻ đã đủ). Chưa cài thì có *Cài đặt*.
- **Mục Giới thiệu của widget** (drawer): tên plugin ở dòng *Plugin*.
- **Mini apps:** ⋯ của một app › *Chi tiết*; trang có nút mở app.

## 2. Trang có gì

Theo thứ tự, phần nào không có thì bỏ:

1. **Đầu trang:** tên (tiêu đề hộp), `summary`, các nhãn (loại: Widget, Mini app, Thú cưng, Dịch vụ hoặc lệnh, Skin; phiên bản; *Có sẵn trong Glyx* / *Đã cài* / *Chưa cài*; số thẻ đang có trên các trang; dung lượng tải nếu chưa cài), rồi các nút (*Thêm*, *Cài đặt*, *Mở {app}*, *Quyền…*).
2. **Hình ảnh:** một hàng cuộn ngang, ô 16:10. Plugin đã cài có widget: chính nó chạy ở từng kiểu hiển thị (variant), cỡ chuẩn của kiểu đó (`layouts.standard`, không có thì `size.default`), bằng một instance của Widget lab như thẻ Add widget. Sau đó là `screenshots` của gói, rồi ảnh của catalog (preview của gói, ảnh của các widget dựng sẵn ◆). Bấm một ảnh để xem to, bấm lần nữa hay Esc để đóng.
3. **Giới thiệu:** `description` đầy đủ.
4. **Kiểu hiển thị:** các variant với nhãn và mô tả (khi có từ hai kiểu).
5. **Thiết lập dựng sẵn:** preset của plugin (mỗi cái có *Thêm* khi mở từ Add widget) và widget dựng sẵn ◆ từ glyx.org, cũng có *Thêm*: từ Add widget thì thêm như chip của thẻ (`settings.js` `addSetup`, qua bước chọn cỡ; plugin chưa cài thì nút là *Cài…*); từ nơi khác thì qua bảng tóm tắt nhập như Thư viện (`gallery_open`), khi plugin đã cài.
6. **Mẫu trang có nó:** mẫu trang của catalog có plugin này, với *Thêm mẫu*.
7. **Mini app:** tên app và nơi nó mở (trong Glyx, trong cửa sổ riêng).
8. **Lệnh và dịch vụ:** nhãn lệnh, tiền tố gõ nhanh (`note:`), dịch vụ chạy nền.
9. **Những gì nó được làm:** câu chữ của hộp thoại cài (đã cài: `describe_permissions` qua `hostText`; chưa cài: `permissions` của catalog).
10. id của plugin, chữ nhỏ.

## 3. Dữ liệu

- **Đã cài:** manifest như shell nhận (`plugin_manifests`, `Manifest::for_shell`: tên, `summary`, `description` theo ngôn ngữ, `screenshots` hợp lệ) và `gallery_installed` (đi kèm Glyx hay không, số thẻ đang dùng, `permissions` bằng chữ).
- **Chưa cài:** mục `sources` của catalog (gallery.js `loadCatalog`, đã `localize`).
- **`screenshots` trong manifest:** `[{ "src": "shots/month.webp", "caption"?: chữ hoặc { en, vi } }]`, file trong gói (webp, png, jpg), tối đa 8. Đường dẫn tuyệt đối, có `..` hay `:`, sai đuôi hay caption không phải chữ thì không hiện và host báo tác giả; file thiếu cũng báo. Ảnh lấy từ `http://plugin.localhost/<id>/<src>` như ảnh preview của thú cưng.
- **Catalog cần thêm** (repo glyxapp/website, `tools/build.py`, chưa làm): `summary`, `screenshots` (đường dẫn như `preview`) cho mỗi `sources`, và `plugins` (id các plugin) cho mỗi `templates`, để trang có ảnh của gói chưa cài và mục *Mẫu trang có nó*. Không có thì các phần đó bỏ trống.

## 4. Chưa làm

- Hình ảnh chạy trực tiếp khi mở từ Gallery: Gallery không có môi trường của Widget lab, nên chỉ có ảnh tĩnh.
- Nhật ký thay đổi, tác giả (manifest có `author` nhưng host không giữ).
