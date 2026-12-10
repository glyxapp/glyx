# Gói dữ liệu (pack)

> Trạng thái: **v0.3** · 2026-11-04 · Đã có cho Vocabulary. Bổ sung cho DESIGN.md §7.2 (cài plugin), §9.4 (import), [widget-data.md](widget-data.md) §4.3 (nguồn). Code: `src-tauri/src/packs.rs`, `host.packs` (SDK), `tools/vocab/`.

Một số widget có phần dữ liệu tách được khỏi code: từ của Vocab, hình minh hoạ, theme, ảnh nền, font, danh sách kênh của Retro TV. Tài liệu này chốt dữ liệu nào đi trong bộ cài, dữ liệu nào thành một **pack** người dùng chọn tải, và pack được tải, lưu, đọc, cấu hình ra sao.

Nguyên tắc: **người dùng chỉ có trên máy những gì họ dùng.** Ai chỉ học tiếng Nhật thì không phải tải từ tiếng Anh, tiếng Trung hay hình minh hoạ.

Ký hiệu: **[có]** đã có trong code, **[đề xuất]** chưa làm.

---

## 1. Dữ liệu của Vocab

**[có]** Danh sách đầy đủ dựng từ nguồn mở (`tools/vocab/import.mjs` → `tools/vocab/base/<lang>.tsv`, có commit), cộng các dòng viết tay (`tools/vocab/<lang>.tsv`, thắng dòng base của cùng từ và đứng đầu cấp). Nguồn tải bằng `tools/vocab/fetch.mjs` vào `tools/vocab/sources/` (không commit), mỗi nguồn ghim một phiên bản:

| Ngôn ngữ | Từ, cấp, cách đọc | Nghĩa tiếng Việt | Hán Việt |
|---|---|---|---|
| Anh | CEFR-J 1.5 (A1–B2), Octanove C1/C2; IPA: ipa-dict | vi.wiktionary (wiktextract), kèm câu ví dụ | — |
| Trung | complete-hsk-vocabulary (HSK 3.0, nghĩa Anh từ CC-CEDICT) | CVDICT | hanviet-pinyin-wordlist, Unihan |
| Nhật | open-anki-jlpt-decks (danh sách tanos.co.uk, nghĩa Anh) | vi.wiktionary khi có (ít) | như Trung, qua dạng chữ cũ của Unihan |

Giấy phép từng nguồn: THIRD_PARTY_NOTICES.md (Word lists). Pack tiếng Anh và tiếng Trung mang dữ liệu CC BY-SA, nên là CC BY-SA 4.0, tách khỏi code MIT.

Số từ (build hôm nay):

| | Tổng | Có nghĩa Việt | Chờ nghĩa | Bị loại khi kiểm |
|---|---|---|---|---|
| Anh A1–C2 | 9 777 | 9 777 | 0 | 0 |
| Trung HSK 1–9 | 10 973 | 10 973 | 0 | 0 |
| Nhật N5–N1 | 7 694 | 7 694 | 0 | 0 |

Nghĩa từ điển thiếu nằm trong `tools/vocab/vi-extra/<lang>.tsv` (`key`, `vi`, `by`), thắng từ điển ở lần `import.mjs` sau. Hôm nay có 8 190 nghĩa ở đó, `by` = `claude-opus-5-5`, viết bằng model từ từ gốc, cách đọc, Hán Việt và nghĩa tiếng Anh của nguồn: 7 113 tiếng Nhật (gần hết tiếng Nhật, vì không có từ điển Nhật–Việt mở), 865 tiếng Anh (Wiktionary không có từ loại đó), 212 tiếng Trung. Sửa tay một nghĩa thì đổi `by` thành `hand`. Từ chưa có nghĩa nào thì chờ; từ chỉ có nghĩa tiếng Anh vẫn vào pack.

Hình: chỉ các từ viết tay có emoji (148 emoji, 146 có trong Fluent Emoji; thiếu cờ 🇨🇳 🇯🇵, widget hiện emoji thay).

## 2. Vocab: bộ cài nhỏ, gói chọn tải

### 2.1 Cỡ [có]

| Ở đâu | Nội dung | Cỡ |
|---|---|---|
| Trong plugin (bộ cài) | cấp đầu mỗi ngôn ngữ: A1 1 164 từ, HSK 1 513, N5 676 | ~430 KB |
| `cleon.vocab-en` | A1–C2 | 439 KB zip |
| `cleon.vocab-zh` | HSK 1–9 | 688 KB zip |
| `cleon.vocab-ja` | N5–N1 | 402 KB zip |
| `cleon.vocab-art-flat` | hình Fluent Emoji phẳng của mọi emoji trong các danh sách | 168 KB zip |
| `cleon.vocab-art-color` | cùng các hình, bản màu | 470 KB zip |

Hình dùng chung cho mọi ngôn ngữ (tên file là mã emoji: `flat/1f34e.svg`), nên là pack riêng.

### 2.2 Chọn ở đâu

| Lúc | Ở đâu | Ra sao |
|---|---|---|
| **[có]** Chọn *Ngôn ngữ muốn học* | tuỳ chọn của widget | giá trị chưa có pack hiện *· 0.3 MB download*; lưu tuỳ chọn thì host tải pack. Trong lúc tải widget dùng cấp đầu có sẵn; cấp chưa có hiện "Đang tải bộ từ…", lỗi thì "Không tải được…, Glyx sẽ thử lại khi có mạng" |
| **[có]** Chọn *Kiểu hình* (`art: emoji \| flat \| color`, khi bật *Hiện hình*) | tuỳ chọn của widget | `flat`/`color` tải pack hình tương ứng; chưa có thì widget hiện emoji |
| **[có]** Bất cứ lúc nào | Settings › Data & backups › *Downloaded packs* | từng pack: cỡ, trạng thái, *Download* / *Try again* / *Remove* (chỉ pack không widget nào dùng) |
| **[đề xuất]** Thêm widget Vocab lần đầu | hộp thoại thêm widget | ô chọn ngôn ngữ và hình kèm cỡ tải |

### 2.3 Vì sao không chọn trong trình cài đặt

Đã cân nhắc trang *Components* của NSIS (☐ English ☐ 中文 ☐ 日本語 ☐ Hình):

- Bộ cài vẫn phải chứa mọi gói, nên người dùng **vẫn tải hết**; chỉ đỡ chỗ trên đĩa.
- Bộ cập nhật (`tauri-plugin-updater`) chạy lại bộ cài ở chế độ im lặng và thay `plugins/`; phải nhớ lựa chọn trong registry và đọc lại mỗi lần, nếu không cập nhật sẽ cài lại hết hoặc xoá mất gói.
- Muốn thêm ngôn ngữ sau khi cài thì vẫn phải có đường tải trong app.

Nên chọn trong app: không tải thừa, cập nhật app không đụng tới pack (pack nằm trong thư mục data), và chỉ một đường để bảo trì.

## 3. Khi nào dữ liệu thành pack

Một trong các điều:

1. **Người dùng chỉ cần một phần:** từng ngôn ngữ của Vocab, hình minh hoạ.
2. **Nặng:** hình màu, audio phát âm, ảnh nền, video.
3. **Người khác đóng góp:** tiếng Hàn (TOPIK), tiếng Pháp (DELF), nghĩa bằng ngôn ngữ khác ngoài tiếng Việt; theme hay bộ kênh của cộng đồng.
4. **Đổi nhanh hơn nhịp phát hành app.**

Dữ liệu nhỏ mà ai dùng widget cũng cần (cấp đầu của Vocab, danh sách thành phố của Weather…) thì ở lại trong plugin.

## 4. Thiết kế pack

### 4.1 Một pack là gì [có]

Một `.zip` có `manifest.json` ở gốc:

```json
{
  "id": "cleon.vocab-ja",
  "kind": "pack",
  "for": "cleon.vocab",
  "version": "5eda342b4c26",
  "name": { "en": "Japanese", "vi": "Tiếng Nhật" },
  "provides": { "language": ["ja"] },
  "credit": [{ "text": "…", "url": "…" }]
}
```

- **Chỉ dữ liệu**: `json`, `svg`, `png`, `webp`, `woff2`. File khác, path thoát ra ngoài, quá 5 000 file hay quá 64 MB sau giải nén thì cả pack bị từ chối (`packs.rs`, `unpack`). Lý do: gói khởi đầu trong plugin là `.js` chạy bằng `<script>`; một pack ở dạng đó sẽ là code chạy với mọi quyền của plugin.
- `version`: 12 hex đầu của SHA-256 trên nội dung (tên và byte từng file), không phải của zip: nén lại không bắt ai tải lại.
- `provides`: giá trị tuỳ chọn mà pack phục vụ (§4.5).
- Zip dựng tất định (tên xếp thứ tự, ngày cố định) bởi `tools/vocab/build.mjs`.

### 4.2 Pack chính thức [có]

- `build.mjs` ghi `src-tauri/packs.lock.json`: `id`, `for`, `version`, `file`, `size`, `sha256`, `name`, `provides`. File này được nhúng vào app lúc build (`include_str!`).
- Release workflow: `fetch.mjs --art --no-words`, `build.mjs` (lock và zip cùng một lần dựng), build app, rồi `gh release upload` các zip vào release. App tải từ `https://github.com/glyxapp/glyx/releases/download/v<phiên bản app>/<file>`, qua `import::download` (chỉ HTTPS tới host public, kiểm cả sau redirect, tối đa 32 MB), và từ chối nếu SHA-256 lệch lock.
- Bản dev: đọc file trong `dist/packs` của repo (hay `GLYX_PACKS_DIR` nếu đặt) thay vì tải.
- Mọi bản Glyx đều tải được pack chính thức (không cần Advanced): không code, không quyền, URL và hash cố định trong app.
- **[đề xuất]** Pack ngoài (`glyx://install?url=…` với zip `kind: "pack"`, gallery có tab Packs).

### 4.3 Khi nào tải [có]

`packs::ensure` chạy lúc khởi động, sau mỗi lần nạp lại glyx.yml (`config::reload`) và khi có mạng lại (`net_state`). Nó tính các pack mà tuỳ chọn của widget cần (`wanted`: mỗi widget, trừ instance riêng `@app:` của mini app vì nó chạy cho mọi app đã cài dù có thẻ hay không; mỗi tuỳ chọn có `"packs": true`, giá trị viết hay mặc định, pack chính thức của plugin đó `provides` giá trị ấy) rồi tải pack chưa có hoặc khác `version`. Không gì khác gọi tải, trừ nút *Download* trong Settings.

- Đang tải thì không tải lần hai. Lỗi thì lần nạp lại kế tiếp chỉ thử lại sau 30 giây, có mạng trở lại hay bấm *Try again* thì thử ngay; ngoài ra host tự thử lại sau 30 giây, 60 giây và 120 giây (mạng chưa sẵn sàng lúc đăng nhập), rồi thôi.
- Mỗi lần bắt đầu, xong hay lỗi: host phát `glyx:packs` `{ plugin }`; shell chuyển `{ event: "packs" }` tới mọi trang của plugin đó (thẻ, panel) và báo cửa sổ Settings.

### 4.4 Lưu [có]

```
<thư mục data>\packs\<plugin>\<pack>\manifest.json, …
```

- Ngoài thư mục cài app, nên cập nhật hay cài lại app không xoá pack. Ghi vào thư mục tạm rồi đổi tên (`import::install_dir`), bản cũ chỉ bị bỏ khi bản mới đã vào chỗ.
- Bản cũ đọc được tới khi bản mới tải xong (trạng thái `update`).
- Gỡ pack (Settings): chỉ khi không widget nào cần; xoá thư mục. **Không** xoá state: Vocab giữ `known:<lang>`, `learning:<lang>` theo ngôn ngữ, nên tải lại là còn nguyên. Id từ ổn định nhờ `ids.lock.json` và `renamed`, giữa gói khởi đầu và pack cũng vậy.
- Thư mục data chỉ đọc thì cài hay gỡ bị từ chối `READ_ONLY`.

### 4.5 Đọc [có]

```ts
host.packs.list(): Promise<PackList>   // installed: [...]; offered: [{ id, name, version, size, provides, state, error, used }]
host.packs.read(pack, path): Promise<unknown>   // một file JSON của pack (≤ 8 MB); NOT_FOUND, TOO_LARGE
host.packs.url(pack, path): string     // "_packs/<pack>/<path>", cho <img>, @font-face
host.packs.onChange(cb): () => void    // tải bắt đầu, xong, lỗi; pack bị gỡ
```

- `state`: `installed`, `update`, `missing`, `downloading`, `failed`. `used`: có widget cần nó.
- Hình và font: `protocol.rs` phục vụ `plugin://<plugin>/_packs/<pack>/<path>` (đuôi trong danh sách §4.1) với CSP riêng `default-src 'none'`, nên mở thẳng một SVG cũng không chạy gì. Plugin chỉ đọc được pack có `for` là chính nó.
- JSON đi qua bridge (`packs.list`, `packs.read`), vì trang plugin có `connect-src 'none'`.
- Vocab: đọc `pack.json` và `<system>-<level>.json` của pack nếu có, không thì gói khởi đầu (`packs/<lang>/pack.js`, cấp đầu; `pack.js` liệt kê mọi cấp, cấp không có trong plugin có `here: false`). Hình: `<img>` từ pack hình khi `art` là `flat`/`color` và pack đã có, lỗi tải hình thì về emoji.

### 4.6 Config [có]

```json
"language": { "type": "enum", "values": ["en", "zh", "ja"], "packs": true },
"art":      { "type": "enum", "values": ["emoji", "flat", "color"], "default": "emoji", "packs": true }
```

- `"packs": true`: host tìm pack chính thức `provides` giá trị (§4.3). Form tuỳ chọn (`form.js`, tham số `packs`) thêm vào nhãn giá trị chưa có pack: *· 0.3 MB download* hoặc *· downloading…*, đọc `packs_list` khi mở drawer.
- Các cấp (`cefr`, `hsk`, `jlpt`) liệt kê đủ trong manifest; `build.mjs` kiểm `values` và `actions.<system>.options` khớp đúng các cấp có từ.
- **[đề xuất]** Giá trị mà pack ngoài mở ra (ngôn ngữ mới) được thêm vào cuối danh sách.

### 4.7 Lệnh của shell [có]

`packs_list` (mọi plugin), `packs_get(plugin, id)` (tải ngay), `packs_remove(plugin, id)` (từ chối khi có widget cần).

## 5. Dùng chung cho widget khác

| Dữ liệu | Hôm nay | Khi pack hoá |
|---|---|---|
| Từ Vocab, hình minh hoạ | pack (§2) | ngôn ngữ mới, nghĩa bằng ngôn ngữ khác, audio |
| Theme, skin (`src/themes`, docs/themes.md) | trong shell | skin cộng đồng: `for: "shell"`, chỉ token và CSS khai báo |
| Ảnh nền (`wallpaper.rs`) | file của người dùng | bộ ảnh nền tải về |
| Font (`sdk/fonts`) | trong SDK | font thêm cho skin |
| Kênh Retro TV (`plugins/glyx.tv`) | trong plugin | bộ kênh theo vùng |

Plugin khác dùng lại được ngay: khai `"packs": true` trên tuỳ chọn, thêm pack vào lock (một script dựng như `tools/vocab/build.mjs`), đọc bằng `host.packs`. Skin có CSS nên cần thêm luật riêng (không `url()` ra ngoài, không `@import`).

## 6. Kiểm thử [có]

- `cargo test`: `packs::tests` (giải nén chỉ file dữ liệu, từ chối pack khác hay code, path an toàn, lock đọc được).
- `node tools/vocab/test-app.mjs`: chạy một Glyx dev cô lập với `GLYX_PACKS_DIR`; kiểm pack cần thì tải và chỉ pack đó, đúng version của lock; widget tiếng Nhật hiện từ N4 (chỉ pack có); widget tiếng Anh vẽ hình phẳng từ pack; pack đang dùng không gỡ được; *Download* và *Remove* trong Settings.

## 7. Câu hỏi mở

- Nghĩa do model viết (`vi-extra/`, 8 190 từ) chưa ai soát; nguồn CEFR có vài từ sai từ loại (`exaggerate/n`, `porten/n`) và JLPT vài nghĩa Anh lệch cách đọc (`目下|めした`), model đã dịch theo từ và cách đọc.
- Gán emoji cho từ base (hôm nay chỉ từ viết tay có hình).
- Pack ngoài: cài ở bản không phải Advanced? Ký minisign hay SHA-256 trong link là đủ?
- Một pack cho nhiều plugin (`for` là danh sách)? Đề xuất: chưa.
