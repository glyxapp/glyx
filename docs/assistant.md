# Assistant: tách khỏi Companion

Trạng thái: **đã làm** (2026-12-03), trừ Gallery hai nhóm (§10). Thay phần Assistant của extension-kinds.md §4.5.

## 1. Vấn đề

Hôm nay Assistant và Beagle là hai *companion* tranh một chỗ (`companion:` trong `glyx.yml`, instance `@companion`): mỗi lúc chỉ một cái chạy.

- Người dùng muốn cả hai: pet để vui, Assistant để làm việc. Chọn Beagle là mất Assistant.
- Settings › Companion đổi hẳn theo lựa chọn: với Assistant là nhà cung cấp AI, key, model, quyền xem dữ liệu; với pet là vài công tắc. Quyền riêng tư nằm lẫn trong phần trang trí.
- Assistant sẽ làm thêm việc với chính Glyx (tool calling, §8). Khi đó nó là một phần của Glyx, không phải một nhân vật để thay.
- Assistant là một nút tròn nổi trên dashboard, cùng lớp với pet, nên hai cái không thể cùng phủ dashboard nếu không làm lại cách nhận con trỏ (`companion.js`).

## 2. Đã chốt trong bản này

| | Companion | Assistant |
|---|---|---|
| Là gì | Pet, nhân vật để chơi (Beagle) | Trợ lý AI, hỏi đáp; sau này làm việc với Glyx |
| `glyx.yml` | `companion:` (như hôm nay) | `assistant:` (mới) |
| Instance | `@companion` | `@assistant` (mới) |
| Ở đâu | Phủ dashboard, nhận con trỏ chỗ nó vẽ | Ngăn kéo bên phải, mở khi cần (§4) |
| Settings | Settings › Companion: chọn pet và option của nó | Settings › Assistant (mới): AI, key, quyền xem (§5) |
| Cùng lúc | Một pet | Một assistant, chạy cùng pet |

Manifest **không đổi**: một gói vẫn khai `contributes.companions: [{ class: "assistant" }]`. Host xếp gói có `class: "assistant"` vào chỗ Assistant, còn lại vào chỗ Companion. Gói của người khác đã viết theo 1.0 vẫn chạy.

## 3. Config và host

```yaml
assistant:
  plugin: glyx.assistant      # gói có class "assistant"
  config: { provider: anthropic }
  share: [todo-1, "@app:glyx.notes"]   # như companion.share hôm nay
  hidden: true                # tắt, giữ option
```

- `config.rs`: `Config.assistant: Option<CompanionCfg>` (cùng kiểu, không có `where`). `ASSISTANT_ID = "@assistant"`.
- `state.rs`: `build_assistant` như `build_companion`, kiểm `class == "assistant"`; `build_companion` từ chối gói class `assistant` ("đây là một assistant, chọn ở Settings › Assistant").
- `perm.rs`, `bridge.rs` (`saved_options`, `config.patch`), `acts.rs`: `@assistant` được đối xử như `@companion` hôm nay.
- `layout_get` trả thêm `assistant` (như `companion_card`). Sync (`svc/sync/board.rs`) và import (`import/diff.rs`) mang `assistant` như mang `companion`; key không bao giờ đi theo.
- SDK **không đổi**: trang assistant vẫn gọi `host.companion.shared()` và `host.companion.save()`, host trả lời cho `@assistant`. `host.companion.hit` của nó không còn tác dụng (ngăn kéo nhận con trỏ cả vùng).

## 4. Assistant ở đâu

- Một **ngăn kéo bên phải**, rộng ~380 px, như panel của widget (`panel.js`, `.wpanel`): trang assistant chạy trong đó, không phủ dashboard.
- Mở bằng: nút ✦ trên thanh tiêu đề (chỉ hiện khi đã có assistant), Ctrl+K → *Ask the assistant*, và phím tắt `Ctrl+J` trong Glyx.
- Frame nạp ở lần mở đầu và ở lại tới khi Glyx tắt (đóng ngăn kéo thì chỉ ẩn), nên cuộc trò chuyện còn nguyên khi mở lại. Không mở lần nào thì không tốn frame.
- Esc, ✕ hoặc bấm lại ✦ thì đóng. Mở trên mini app hay lưới Mini apps cũng được: ngăn kéo nằm trên cùng.
- Phản ứng với sự kiện ("Hết giờ rồi") **bỏ** khỏi Assistant: widget đã tự báo, còn pet vẫn nghe `events` (Beagle sủa).

## 5. Settings

- **Settings › Assistant** (mới, `assistant-settings.js`): bật/tắt; gói assistant (ẩn khi chỉ có một); option của gói (AI, key, model trong *Show advanced*); *What the assistant can see*. Lưu bằng Save của Settings.
- **Settings › Companion**: chỉ còn pet. Mô tả: "Một nhân vật sống trên dashboard, phía trên các thẻ." Danh sách chọn bỏ gói class `assistant`.
- Gallery: tab *Companions* chia hai nhóm, *Pets* và *Assistants*; cài một assistant thì mở Settings › Assistant.

## 6. File cũ (1.0.0 đã phát hành)

- Đọc: `glyx.yml` không có `assistant:` mà `companion.plugin` là gói class `assistant` thì Glyx coi đó là assistant, và không có companion. Không ghi lại file lúc đọc (giữ chú thích của người dùng).
- Ghi: lần Save đầu ở Settings › Assistant hoặc Companion ghi `/assistant` và bỏ `/companion` cũ trong một lần ghi.
- Key: đọc ở `@assistant`, không có thì ở `@companion` (Credential Manager). Lần lưu key đầu ghi vào `@assistant` và xoá bản ở `@companion`.
- Sync: máy cũ (1.0.0) nhận `assistant:` thì bỏ qua như khoá lạ (cảnh báo), vẫn đọc được `companion:` của nó; máy mới đọc cả hai theo quy tắc trên.

## 7. Làm theo thứ tự

1. Host: `assistant` trong config, `@assistant`, đọc file cũ, key dự phòng; test Rust (config, state, bridge, sync, import).
2. Shell: ngăn kéo assistant, nút ✦, Ctrl+J, lệnh palette; `companion.js` chỉ còn pet.
3. Settings › Assistant, Settings › Companion chỉ pet, Gallery hai nhóm.
4. `glyx.assistant` 0.4: bố cục cho ngăn kéo (bỏ nút tròn và bong bóng), bỏ `onEvent`.
5. Smoke: mở ✦, hỏi không có key, đóng bằng Esc; pet và assistant chạy cùng lúc; file cũ có `companion: glyx.assistant`.
6. Docs (extension-kinds §4, settings, code-structure), CHANGELOG, PRIVACY.md.

## 8. Sau đó: Assistant làm việc với Glyx

Không thuộc bản này, ghi để chỗ mới chừa sẵn: Assistant gọi tool (đọc cấu trúc dashboard, đề xuất sửa `glyx.yml`, đề xuất cài gói ở Gallery, chạy lệnh palette). Mọi thay đổi qua hộp xác nhận có diff của Glyx, có Undo; không bao giờ đọc key, sync hay thư mục dữ liệu. Thiết kế riêng sau khi bản này xong.

## 9. Câu hỏi để chốt

1. Nút ✦ trên thanh tiêu đề, hay chỉ Ctrl+K và Ctrl+J (thanh tiêu đề vừa được gọn lại)? Đề xuất: có nút, chỉ khi đã bật assistant.
2. Phím tắt toàn cục (mở assistant từ app khác, như Ctrl+Shift+G mở palette)? Đề xuất: chưa, thêm sau nếu cần.
3. Giữ cuộc trò chuyện qua lần tắt Glyx? Đề xuất: không, như hôm nay (chỉ trong bộ nhớ).

## 10. Đã làm, và chỗ khác bản thiết kế

- Host: `Config.assistant`, `@assistant` (`state.rs` `build_assistant`, `assistant_secret`), `config.rs` `settle_assistant`/`settle_assistant_value` khi chạy, khi Settings đọc (`settings_get`) và khi Settings ghi (`write_patched`), và khi import một mẫu. Test: `state.rs`, `settings/tests.rs`, `import/tests.rs`.
- Shell: `src/assistant.js` (ngăn, ✦, Ctrl+J, Esc), `companion.js` `mount`, `share.js` theo chỗ, `palette.js` *Ask the assistant*, `companion-settings.js` `assistantPage`. Smoke: ngăn mở và đóng; Beagle là companion.
- Khác: trong trang assistant, Esc và Ctrl+J gọi `host.closePanel()` (trang giữ phím), ngăn đóng theo. `host.mode` là `"assistant"`.
- Khác: key cũ ở `@companion` chỉ bị xoá khi lưu hay xoá key ở Settings › Assistant, không xoá lúc đọc (để một Glyx 1.0.0 trên cùng máy vẫn thấy).
- Chưa làm: Gallery hai nhóm *Pets* và *Assistants*. Catalog của glyx.org chỉ có `kinds` và `tags`, không có `class`; cần thêm `class` vào catalog trước.
- Lớp pet ẩn đi trong lúc Settings, Gallery, Widget lab hay một hộp thoại mở (nó được vẽ trên chúng).
