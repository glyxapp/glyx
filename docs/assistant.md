# Assistant: chỗ riêng, cạnh pet

Trạng thái: **đã làm** (2026-12-03), trừ chỗ cho assistant ở Gallery (§10). Thay phần Assistant của extension-kinds.md §4.5.

## 1. Vấn đề

Assistant và Beagle từng tranh một chỗ, nhân vật duy nhất trên dashboard: mỗi lúc chỉ một cái chạy.

- Người dùng muốn cả hai: pet để vui, Assistant để làm việc. Chọn Beagle là mất Assistant.
- Một trang Settings đổi hẳn theo lựa chọn: với Assistant là nhà cung cấp AI, key, model, quyền xem dữ liệu; với pet là vài công tắc. Quyền riêng tư nằm lẫn trong phần trang trí.
- Assistant sẽ làm thêm việc với chính Glyx (tool calling, §8). Khi đó nó là một phần của Glyx, không phải một nhân vật để thay.
- Assistant từng là một nút tròn nổi trên dashboard, cùng lớp với pet, nên hai cái không thể cùng phủ dashboard nếu không làm lại cách nhận con trỏ (`pet.js`).

## 2. Đã chốt trong bản này

| | Pet | Assistant |
|---|---|---|
| Là gì | Nhân vật để chơi (Beagle) | Trợ lý AI, hỏi đáp; sau này làm việc với Glyx |
| Manifest | `contributes.pets` | `contributes.assistants` |
| `glyx.yml` | `pet:` | `assistant:` |
| Instance | `@pet` | `@assistant` |
| Ở đâu | Phủ dashboard, nhận con trỏ chỗ nó vẽ | Ngăn kéo bên phải, mở khi cần (§4) |
| Settings | Settings › Pet: chọn pet và option của nó | Settings › Assistant: AI, key, quyền xem (§5) |
| Cùng lúc | Một pet | Một assistant, chạy cùng pet |

Mỗi thứ là một loại riêng trong manifest: một gói mang `contributes.pets` hoặc `contributes.assistants` (`{ id, entry, name? }`), không cả hai, và `kinds` của nó là `pet` hoặc `assistant` (extension-kinds.md §4.1). Host xếp gói mang assistant vào chỗ Assistant, gói mang pet vào chỗ pet.

## 3. Config và host

```yaml
assistant:
  plugin: glyx.assistant      # gói mang `contributes.assistants`
  config: { provider: anthropic }
  share: [todo-1, "@app:glyx.notes"]   # các widget và app nó được đọc
  hidden: true                # tắt, giữ option
```

- `config.rs`: `Config.assistant: Option<SlotCfg>`, cùng kiểu với `Config.pet`. `ASSISTANT_ID = "@assistant"`.
- `state.rs`: `build_assistant` như `build_pet`, kiểm gói có mang assistant (`Manifest::assistant()`); `build_pet` từ chối gói không mang pet ("a pet (an assistant is chosen in Settings › Assistant)").
- `perm.rs`, `bridge.rs` (`saved_options`, `config.patch`), `acts.rs`: `@assistant` được đối xử như `@pet`.
- `layout_get` trả thêm `assistant`, như trả `pet`. Sync (`svc/sync/board.rs`) và import (`import/diff.rs`) mang `assistant` như mang `pet`; key không bao giờ đi theo.
- SDK: trang assistant gọi `host.assistant.shared()` và `host.assistant.save()`, host trả lời cho `@assistant`. Nó không có `hit`: ngăn kéo nhận con trỏ cả vùng.

## 4. Assistant ở đâu

- Một **ngăn kéo bên phải**, rộng ~380 px, như panel của widget (`panel.js`, `.wpanel`): trang assistant chạy trong đó, không phủ dashboard.
- Mở bằng: nút ✦ trên thanh tiêu đề (chỉ hiện khi đã có assistant), Ctrl+K → *Ask the assistant*, và phím tắt `Ctrl+J` trong Glyx.
- Frame nạp ở lần mở đầu và ở lại tới khi Glyx tắt (đóng ngăn kéo thì chỉ ẩn), nên cuộc trò chuyện còn nguyên khi mở lại. Không mở lần nào thì không tốn frame.
- Esc, ✕ hoặc bấm lại ✦ thì đóng. Mở trên mini app hay lưới Mini apps cũng được: ngăn kéo nằm trên cùng.
- Phản ứng với sự kiện ("Hết giờ rồi") **bỏ** khỏi Assistant: widget đã tự báo, còn pet vẫn nghe `events` (Beagle sủa).

## 5. Settings

- **Settings › Assistant** (`src/pet-settings.js` `assistantPage`): bật/tắt (công tắc khi chỉ cài một assistant, danh sách khi có nhiều); option của gói (AI, key, model trong *Show advanced*); *What the assistant can see*. Lưu bằng Save của Settings.
- **Settings › Pet** (`petPage`): chỉ có pet, chọn trong một album thẻ. Mô tả: "Một nhân vật sống trên dashboard, phía trên các thẻ." Album chỉ liệt kê gói mang pet.
- Gallery: tab *Pets* liệt kê pet; assistant chưa có tab (§10).

## 6. File cũ (1.0.0 đã phát hành)

- Đọc: `glyx.yml` không có `assistant:` mà `companion:` của file cũ (đọc thành `pet:`, `config.rs` `legacy_pet`) trỏ tới gói mang assistant thì Glyx coi đó là assistant, và không có pet. Không ghi lại file lúc đọc (giữ chú thích của người dùng).
- Ghi: lần Save đầu ở Settings › Assistant hoặc Pet ghi `/assistant` (và `/pet`) và bỏ `/companion` cũ trong một lần ghi.
- Key: đọc ở `@assistant`, không có thì ở `@companion`, nơi 1.0.0 đã lưu (`config::LEGACY_COMPANION_ID`, Credential Manager, `state.rs` `assistant_secret`). Lần lưu key đầu ghi vào `@assistant` và xoá bản cũ.
- Sync: máy cũ (1.0.0) nhận `assistant:` thì bỏ qua như khoá lạ (cảnh báo); máy mới đọc `companion:` của máy cũ thành `pet:`, rồi theo quy tắc trên.

## 7. Làm theo thứ tự

1. Host: `assistant` trong config, `@assistant`, đọc file cũ, key dự phòng; test Rust (config, state, bridge, sync, import).
2. Shell: ngăn kéo assistant, nút ✦, Ctrl+J, lệnh palette; `pet.js` chỉ còn pet.
3. Settings › Assistant, Settings › Pet chỉ pet.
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
- Shell: `src/assistant.js` (ngăn, ✦, Ctrl+J, Esc), `pet.js` `mountPet`, `share.js` theo chỗ, `palette.js` *Ask the assistant*, `pet-settings.js` `assistantPage`. Smoke: ngăn mở và đóng; Beagle là pet.
- Khác: trong trang assistant, Esc và Ctrl+J gọi `host.closePanel()` (trang giữ phím), ngăn đóng theo. `host.mode` là `"assistant"`.
- Khác: key cũ chỉ bị xoá khi lưu hay xoá key ở Settings › Assistant, không xoá lúc đọc (để một Glyx cũ trên cùng máy vẫn thấy).
- Chưa làm: chỗ cho assistant ở Gallery. `kinds` của catalog có `assistant`, nhưng Gallery chỉ có tab *Pets*, liệt kê `pet`.
- Lớp pet ẩn đi trong lúc Settings, Gallery, Widget lab hay một hộp thoại mở (nó được vẽ trên chúng).
