# Tự dựng máy chủ đồng bộ

*[English](self-host-sync-server.md)*

Glyx đồng bộ được các máy của bạn qua một máy chủ nhỏ, `glyx-sync`. Hướng dẫn này chạy nó ở nhà, trên bất kỳ máy nào có Docker, và đưa nó ra Internet qua **Cloudflare Tunnel**: không phải mở cổng nào trên router, máy chủ có địa chỉ `https://` kèm chứng chỉ, và không tốn tiền.

Những gì máy chủ giữ đều đã được niêm (mã hoá) trên máy của bạn trước khi gửi đi, bằng một khoá máy chủ không bao giờ có. Người chạy máy chủ thấy tên đăng nhập, tên các máy, lúc chúng kết nối và mỗi nhóm giữ bao nhiêu, không thấy dữ liệu. Xem thêm [README của máy chủ](../../src-tauri/crates/sync-server/README.md).

Không có máy chủ, hay không có tên miền trên Cloudflare? Glyx cũng đồng bộ được qua một thư mục dùng chung: xem [Đồng bộ qua một thư mục](sync-through-a-folder.vi.md).

Giao diện của Glyx và Cloudflare bằng tiếng Anh, nên tên các nút và mục dưới đây giữ nguyên như trên màn hình.

## Trước khi bắt đầu

- **Một máy luôn bật**: Linux, NAS, hay Windows/macOS có Docker Desktop. Docker 24 trở lên, có `docker compose`. Máy chủ cần rất ít: vài chục MB bộ nhớ, và chỗ trên đĩa cho những gì các nhóm giữ.
- **Một tên miền trên Cloudflare** (nameserver là của Cloudflare), và một tài khoản Cloudflare Zero Trust miễn phí.
- **Mã nguồn của Glyx**, để lấy thư mục của máy chủ: `git clone https://github.com/glyxapp/glyx`, hoặc tải ZIP từ GitHub.

## 1. Tạo tunnel

1. Trong dashboard của Cloudflare, mở **Zero Trust › Networks › Tunnels**, chọn **Create a tunnel**, loại **Cloudflared**.
2. Đặt tên, ví dụ `glyx-sync`.
3. Ở *Install and run a connector*, chép lệnh cho Docker và chỉ giữ chuỗi dài sau `--token`: đó là token của tunnel. Đừng chạy lệnh đó: compose sẽ chạy cloudflared cho bạn.
4. Sang **Public hostname**: một tên miền con (`sync`) và tên miền của bạn, **Type** `HTTP`, **URL** `glyx-sync:8080`. Lưu lại.

## 2. Chạy máy chủ

Trên máy sẽ chạy nó:

```
cd glyx/src-tauri/crates/sync-server
cp .env.example .env
```

Mở `.env` và dán token vào sau `TUNNEL_TOKEN=`. Các dòng còn lại quyết định ai được dùng máy chủ (bên dưới). Rồi:

```
docker compose up -d --build
```

Lần build đầu mất vài phút. `docker compose logs` phải có dòng `glyx-sync listens on 0.0.0.0:8080` và, từ cloudflared, `Registered tunnel connection`. Mở `https://sync.tên-miền-của-bạn/` trong trình duyệt: trang tài khoản hiện ra.

## 3. Nối Glyx vào

Trên máy đầu tiên, *Settings › Sync*: chọn **Your own server**, để nguyên **Start a new group** và gõ `https://sync.tên-miền-của-bạn`, rồi tạo tài khoản hoặc đi không cần tài khoản. Giữ kỹ recovery key nó hiện ra. Trên các máy khác, chọn **Your own server**, **Join a group** và cùng địa chỉ đó: đăng nhập, hoặc gõ mã mời tạo ở máy đầu tiên (*Computers › Add a computer*).

## Ai được dùng

Sửa trong `.env`, rồi chạy lại `docker compose up -d`:

| | |
|---|---|
| `GLYX_SIGNUP=closed` | không cho tạo tài khoản mới. Tạo tài khoản của bạn trước, rồi đóng lại. |
| `GLYX_ANONYMOUS=off` | không cho tạo nhóm không có tài khoản. |
| `GLYX_QUOTA_MB=100` | mỗi nhóm giữ được tối đa bao nhiêu. Dữ liệu của widget thường dưới 10 MB. |
| `GLYX_HISTORY_DAYS=30` | giá trị trước mỗi lần đổi được giữ bao lâu, để lấy lại được. |

Máy chủ chỉ cho gia đình dùng: tạo các tài khoản xong thì đặt `GLYX_SIGNUP=closed` và `GLYX_ANONYMOUS=off`.

## Đăng nhập bằng GitHub hay Google (tuỳ chọn)

Trang của máy chủ có thể cho người dùng đăng nhập bằng GitHub hay Google bên cạnh mật khẩu, và tạo tài khoản theo cách đó. Mật khẩu của họ vẫn là thứ mở dữ liệu trong Glyx: nhà cung cấp chỉ đăng nhập họ vào trang.

**GitHub:** trên GitHub, vào *Settings › Developer settings › OAuth Apps › New OAuth App*: đặt tên tuỳ ý, homepage là `https://sync.tên-miền-của-bạn`, callback URL là `https://sync.tên-miền-của-bạn/sso/github/back`. Rồi bấm *Generate a new client secret*, và trong `.env` đặt `GLYX_URL=https://sync.tên-miền-của-bạn`, Client ID vào `GLYX_SSO_GITHUB_ID`, secret vào `GLYX_SSO_GITHUB_SECRET`.

**Google:**

1. Trong [Google Cloud Console](https://console.cloud.google.com/apis/credentials), chọn *Create credentials › OAuth client ID*, loại *Web application*. Ở *Authorized redirect URIs* thêm `https://sync.tên-miền-của-bạn/sso/google/back`. (Lần đầu Google sẽ bắt dựng consent screen: tên ứng dụng và email của bạn là đủ.)
2. Trong `.env`: `GLYX_URL=https://sync.tên-miền-của-bạn`, cùng ID và secret của client vào `GLYX_SSO_GOOGLE_ID` và `GLYX_SSO_GOOGLE_SECRET`.
3. `docker compose up -d --build`. Trang giờ có nút *Continue with Google*.

Nhà cung cấp khác (Microsoft Entra, Keycloak, Authentik…) làm tương tự với `GLYX_SSO_OIDC_ISSUER`, `GLYX_SSO_OIDC_ID`, `GLYX_SSO_OIDC_SECRET` và `GLYX_SSO_OIDC_NAME`, redirect URI là `https://sync.tên-miền-của-bạn/sso/oidc/back`.

## Giữ cho an toàn

- **Sao lưu volume** `glyx-sync-data` (dừng máy chủ rồi chép ra): `docker run --rm -v sync-server_glyx-sync-data:/data -v "$PWD":/out alpine tar czf /out/glyx-sync-backup.tgz -C /data .` (tên volume bắt đầu bằng tên thư mục; `docker volume ls` cho biết). Mất máy chủ thì không mất dữ liệu, vì mỗi máy có bản của nó, nhưng tài khoản và mã mời nằm trên máy chủ.
- **Giữ kín `.env`**: ai có token là chạy được tunnel của bạn.
- **Cập nhật**: kéo mã nguồn mới, rồi `docker compose up -d --build`. Dữ liệu vẫn ở trong volume.
- **Trong Cloudflare**, để nguyên phần cache (Cloudflare không cache câu trả lời của máy chủ), và nếu bạn đã bật *Bot Fight Mode* hay challenge cho cả tên miền thì bỏ nó cho tên miền con này: Glyx không phải trình duyệt nên không trả lời được challenge.

## Khi không chạy

- **Glyx báo không tới được máy chủ**: mở địa chỉ trong trình duyệt. Trang lỗi `1033` của Cloudflare nghĩa là cloudflared không chạy hoặc token sai (`docker compose logs cloudflared`); `502` nghĩa là URL của public hostname không phải `glyx-sync:8080`.
- **`429` và "too many tries"**: sai mật khẩu hay mã mời nhiều lần từ một địa chỉ, chờ mười phút. Máy chủ đếm theo từng địa chỉ vì compose cho nó biết địa chỉ của cloudflared (`--proxy`); giữ dòng đó nếu bạn sửa `compose.yml`.
- **Không dùng Cloudflare**: reverse proxy nào có HTTPS cũng được; README có ví dụ với Caddy.
