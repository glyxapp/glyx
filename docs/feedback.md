# Góp ý

Người dùng góp ý ở trang [glyx.org/feedback/](https://glyx.org/feedback/), có hai thứ tiếng Anh và Việt. App mở trang này từ menu tray (*Send feedback*) và từ *Settings › About & updates › Feedback*.

## 1. Các kênh

| Kênh | Dành cho | Đi về đâu |
|---|---|---|
| Góp ý nhanh (form trên trang) | Mọi người, nhất là người không có tài khoản GitHub | Google Form → Google Sheet, ẩn danh nếu không điền email |
| Góp ý nhanh kèm ảnh, ẩn danh | Ai muốn gửi ảnh chụp màn hình mà không đăng nhập | Cloudflare Worker ở `feedback.glyx.org` (`glyx-website/workers/feedback`): ảnh vào Workers KV, giữ 180 ngày, góp ý kèm link ảnh vào cùng Google Form. Đang bật (`CONFIG.upload`) |
| Biểu mẫu có ảnh (Google Form thứ hai) | Gửi ảnh khi tắt worker (`CONFIG.upload` để trống) | Google Form có câu *Tải tệp lên*: Google bắt đăng nhập, ảnh vào Drive của chủ form. Trang dẫn sang kèm nội dung đã gõ và phiên bản |
| Email | Câu chuyện dài, ảnh chụp, điều riêng tư | `feedback@glyx.org`, Cloudflare Email Routing chuyển về hộp thư của người làm Glyx |
| GitHub Issues: mẫu *Bug report*, *Idea* | Người dùng chuyên | `glyxapp/glyx`. Mẫu Bug được điền sẵn phiên bản khi người dùng mở trang từ app |
| GitHub Discussions | Hỏi đáp, khoe widget/skin | Chỉ hiện khi `CONFIG.discussions` là `true`, sau khi bật Discussions cho repo |
| Báo lỗi bảo mật | Mọi người | GitHub Security Advisories, gửi riêng tư (SECURITY.md) |

Trang chọn issue mới trên GitHub (`.github/ISSUE_TEMPLATE/config.yml`) cũng dẫn tới trang góp ý cho ai không muốn dùng GitHub.

## 2. App gửi gì

`feedback.rs` mở đúng một địa chỉ cố định, `https://glyx.org/feedback/?from=app&v=<phiên bản>&lang=<en|vi>`, có thêm `&kind=` nếu biết loại góp ý. App không gửi gì khác: không log, không cấu hình, không định danh máy. Trang điền sẵn phiên bản vào ô *Phiên bản Glyx*; người dùng sửa được, chọn bản khác trong danh sách release lấy từ GitHub, hoặc xoá trống trước khi gửi.

## 3. Tạo Google Form

Làm một lần, bằng tài khoản Google của người nhận góp ý.

1. Vào [forms.new](https://forms.new) và đặt tên là "Glyx feedback".
2. Thêm năm câu hỏi, tất cả để kiểu *Short answer* hoặc *Paragraph*, không bắt buộc. Đừng dùng kiểu trắc nghiệm, vì giá trị trang gửi lên sẽ không khớp lựa chọn nào:
   - `Kind` (Short answer)
   - `Message` (Paragraph)
   - `Contact` (Short answer)
   - `Version` (Short answer)
   - `Attachments` (Paragraph): worker ghi link ảnh vào đây
3. ⚙ *Settings › Responses*: **tắt** *Collect email addresses* và **tắt** *Limit to 1 response*. Nếu bật một trong hai, Google bắt đăng nhập và form không còn ẩn danh, đồng thời trang không gửi được.
4. ⋮ › *Get pre-filled link*. Điền đúng các chữ `KIND`, `MESSAGE`, `CONTACT`, `VERSION` vào bốn câu đầu (để trống `Attachments`), bấm *Get link* rồi *Copy link*.
5. Trong repo `glyx-website`, mở `feedback/index.html`, dán link vào `CONFIG.form` (đầu khối `<script>` thứ hai) rồi publish.
6. Thử: mở glyx.org/feedback/ và gửi một góp ý. Nó phải hiện trong tab *Responses* của form. Muốn xem dạng bảng thì bấm *Link to Sheets*.

Trang đọc mã form và mã từng câu (`entry.…`) từ link điền sẵn, nên đổi thứ tự hay đổi tên câu hỏi không làm hỏng gì. Chỉ cần làm lại bước 4–5 khi thêm hoặc xoá câu hỏi.

### Biểu mẫu có ảnh

Một Google Form thứ hai, "Glyx feedback with screenshots", gồm `Message` (Paragraph), `Screenshots` (*File upload*, chỉ nhận *Image*, tối đa 5 tệp, mỗi tệp 10 MB) và `Version` (Short answer). Lấy link điền sẵn như bước 4, với `MESSAGE` và `VERSION`, rồi dán vào `CONFIG.shotsForm`. Trang chỉ hiện lối này khi chưa có worker.

### Worker nhận ảnh ẩn danh

Cách triển khai nằm trong `glyx-website/workers/feedback/README.md` (`wrangler deploy`, tự gắn tên miền `feedback.glyx.org`). Dùng KV chứ không dùng R2, vì R2 cần thẻ thanh toán. Ở gói Workers Free, mọi hạn mức đều là trần cứng: vượt thì yêu cầu bị từ chối, không tính tiền. Mã các câu hỏi của form nằm trong `wrangler.toml` của worker. Khi thêm hoặc bớt câu hỏi, sửa cả ở đó.

## 4. Chống spam

Trang có một ô ẩn (honeypot) mà chỉ bot mới điền, và không cho gửi lại trong 30 giây. Google Form tự chặn khi gửi quá dày. Worker giới hạn 5 góp ý mỗi phút cho một kết nối, chỉ nhận ảnh thật (kiểm tra theo các byte đầu tệp), và bật được Turnstile (`TURNSTILE_SECRET` cùng `CONFIG.turnstile`). Đổi cách gửi không cần sửa app, vì app chỉ mở trang.

## 5. Xử lý góp ý

Mỗi tuần đọc Sheet một lần. Góp ý nào cần làm thì chép thành issue trên GitHub, gắn nhãn `from-feedback`, và không chép email của người gửi vào issue.
