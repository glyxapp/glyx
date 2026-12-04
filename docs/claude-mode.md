# Chế độ Claude (glyx.claude-mode)

[English](claude-mode.en.md)

Mini app chuyển Claude Code giữa **hạn mức của gói (subscription)** và **API key**.

## Vì sao cần

Claude Code dùng `ANTHROPIC_API_KEY` bất cứ khi nào thấy biến này, kể cả khi đã đăng nhập gói, và tính tiền vào key. Muốn dùng gói thì phải gỡ key; muốn dùng credit API thì đặt lại. App làm việc đó bằng một cú bấm.

## Claude Code tìm key ở đâu

Theo thứ tự ưu tiên:

1. `env.ANTHROPIC_API_KEY` trong `~/.claude/settings.json` (hoặc `CLAUDE_CONFIG_DIR`): được nạp vào môi trường lúc khởi động, thắng mọi biến khác.
2. Biến môi trường Windows của người dùng (`HKCU\Environment`).
3. Biến môi trường Windows của cả máy (`HKLM\...\Session Manager\Environment`).

Ngoài ra `apiKeyHelper` trong settings.json cũng làm Claude Code dùng key; app báo nó có ở đó nhưng không sửa.

## App làm gì

- **API key**: đặt key vào nơi người dùng chọn (tuỳ chọn `place`: `settings`, mặc định, hoặc `user`) và gỡ khỏi nơi còn lại, để chỉ có một nguồn.
- **Subscription**: gỡ key khỏi settings.json và biến người dùng. Biến của cả máy cần quyền quản trị: app chỉ báo và đưa lệnh PowerShell để tự chạy.
- Key được giữ trong Windows Credential Manager (`Glyx/glyx.claude-mode/@claude/apiKey`) nên chuyển lại không phải dán. Nếu chưa giữ key nào, lúc chuyển sang Subscription app cất key đang dùng vào đó trước khi gỡ.
- Trang chỉ thấy 4 ký tự cuối của key; key đi vào host một chiều (`claudeAuth.set`, `claudeAuth.saveKey`).
- Trang app còn có **mức dùng** đáng tin cậy: hạn mức 5 giờ và tuần của gói lấy từ API usage của Anthropic (chỉ khi `source` là `server`, không hiện số ước tính), và token 7 ngày đếm từ nhật ký Claude Code trên máy (cả hai chế độ, không tính cache read), qua `host.aiUsage`. Không có chi phí API: không có nguồn chính xác nếu không có admin key của Console.

| Nơi đặt | Ai thấy key | Khi nào có tác dụng |
|---|---|---|
| settings.json | Chỉ Claude Code | Phiên Claude Code mới, ngay |
| Biến Windows (người dùng) | Mọi chương trình (SDK, script) | Chương trình mở sau khi đổi; terminal, VS Code, app Claude đang mở phải mở lại |

Phiên Claude Code đang chạy giữ chế độ lúc nó khởi động. Chạy `/status` trong Claude Code để xem đang dùng nguồn nào. Lần đầu dùng một key mới, Claude Code có thể hỏi có dùng key này không.

## Phía host

`src-tauri/src/svc/ai_usage/claude_auth.rs`, các method `claudeAuth.status|set|saveKey|forgetKey` (bridge/feeds.rs). Chỉ gói `glyx.*` đi kèm Glyx khai báo `ai.usage: ["claude"]` gọi được (`perm::check_ai_usage_privileged`), như `aiUsage.setup`. Không có trong `glyx-sdk.d.ts`.
