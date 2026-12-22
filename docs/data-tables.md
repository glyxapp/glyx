# Bảng dữ liệu (table): state có schema

> Trạng thái: **Đã làm** (2026-11-28; §12 ghi cái đã làm và chỗ khác thiết kế, §11 cái để sau) · Bổ sung cho [widget-data.md](widget-data.md) §4.4 (State), §4.7 (Khai báo trong manifest), §8.7 (*Settings › Data & backups*), §9.4 (Luật gộp khi nhập) và [settings.md](settings.md) §4–5 (schema của option).

Một plugin giữ dữ liệu của người dùng có hình hàng và cột (giao dịch đầu tư, khoản chi, sổ từ vựng tự soạn, nhật ký) hôm nay chỉ có hai chỗ: **option** của widget (có schema và trình sửa trong Settings, nhưng nằm trong `glyx.yml` và chỉ có `$append`/`$removeAt`), hoặc **state** (ghi an toàn, có backup, gộp khi nhiều máy dùng chung, nhưng là JSON tự do: host không kiểm gì, Settings không xem hay sửa được, mọi truy vấn phải đọc cả giá trị về). Tài liệu này thêm loại thứ ba: **bảng** (table), là một state mà mỗi mục là một hàng có các trường khai báo kiểu, host kiểm từng lần ghi, trả lời được truy vấn, và Settings mở ra như một bảng tính.

## 1. Vấn đề

Viết Portfolio (mini app đầu tư) cho thấy:

- **Dữ liệu người dùng phải nằm trong config.** Giao dịch nằm ở option `holdings` vì đó là chỗ duy nhất có kiểu và có trình sửa. Sửa một giao dịch phải ghi đè cả danh sách (`config.patch` không có phép sửa một mục), và dữ liệu cá nhân lẫn vào file cấu hình mà người dùng sửa tay và đồng bộ.
- **State không có schema.** Một trang lỗi ghi `qty: "100"` thay cho `100`, hay quên `symbol`, thì dữ liệu hỏng mà không ai báo. Mỗi plugin tự kiểm, theo cách riêng.
- **Không truy vấn được.** Lấy giao dịch của tháng này, hay của một mã, là đọc cả map về rồi lọc trong JS. Settings không biết bên trong là gì, chỉ đếm số mục.
- **Không xem, sửa, xuất ra ngoài được.** Người dùng không thấy dữ liệu của mình ngoài màn hình của plugin; không có CSV cho bảng tính.

## 2. Mục tiêu và không mục tiêu

**Mục tiêu**

1. Khai báo trong manifest các trường của một hàng: kiểu, bắt buộc, giới hạn, nhãn, theo đúng cú pháp schema của option (settings.md §4), thêm kiểu `date`.
2. Host kiểm **mọi** lần ghi vào bảng; lần ghi sai bị từ chối cả (`BAD_ARGS`, nói hàng và trường nào), không ghi một phần.
3. API ghi theo hàng (`insert`, `update`, `put`, `remove`) và đọc theo truy vấn (`where`, `orderBy`, `limit`, `offset`), ở host và ở SDK (cùng ngữ nghĩa).
4. *Settings › Data & backups* mở một bảng ra xem, sửa, thêm, xoá hàng, xuất và nhập CSV, theo schema.
5. Giữ mọi thứ state đã có: revision, sự kiện tới mọi khung, backup `kind: "user"`, gói xuất, gộp khi hai máy dùng chung thư mục, `version`/`migrate`, khai báo giữ trong `@meta.decl` khi plugin đã gỡ.
6. Một bảng được lớn hơn trần 1 MB của một state.

**Không mục tiêu (lần này)**

- Quan hệ giữa các bảng, join, ràng buộc unique ngoài `id`, giao dịch nhiều bảng.
- SQL hay một engine CSDL; chỉ mục thật (host quét tuần tự, đủ nhanh tới vài chục nghìn hàng). §11.
- Bảng theo widget (`scope: "widget"`), bảng `kind: "cache"`: bảng là dữ liệu dùng chung của plugin.
- Bảng của plugin này đọc được bởi plugin khác.

## 3. Mô hình

Bảng **là một state** (widget-data.md §3): khai báo trong `manifest.state` với `"shape": "table"` và `fields`. Trên đĩa, nó là một state `map` bình thường: `{ "<id>": { ...hàng } }` trong `data/<plugin>.json`, với thời điểm từng mục ở `@at/<khoá>`. Vì thế:

| Cái đã có của state | Với bảng |
|---|---|
| Ghi dưới khoá của plugin, `rev`, `epoch`, `v` | như cũ |
| Sự kiện `glyx:state` tới mọi khung | như cũ; giá trị lớn hơn 64 KB không đi kèm, trang đọc lại |
| Backup cùng `glyx.yml`, gói xuất, Reset, Delete | như state `kind: "user"`/`"state"` |
| Gộp khi nhập và khi hai máy cùng ghi (§9.4) | theo từng mục của map: hàng mới hơn (theo `@at`) thắng; hàng xoá một bên giữ theo luật map |
| `version` và `migrate` | như cũ; giá trị đã migrate được kiểm lại từng hàng khi lưu |
| Khai báo giữ trong `@meta.decl` | như cũ; Settings đọc được schema khi plugin đã gỡ |

Thứ bảng thêm: schema của hàng, các lời gọi `db.*`, trần riêng, trình sửa trong Settings, CSV.

## 4. Khai báo

```json
"permissions": { "storage": true },
"state": {
  "txns": {
    "scope": "plugin",
    "kind": "user",
    "shape": "table",
    "label": { "en": "Transactions", "vi": "Giao dịch" },
    "count": { "en": "{n} transactions", "vi": "{n} giao dịch" },
    "fields": {
      "date":   { "type": "date", "label": { "en": "Date", "vi": "Ngày" } },
      "side":   { "type": "enum", "values": ["buy", "sell"], "default": "buy", "label": { "en": "Type", "vi": "Loại" } },
      "symbol": { "type": "string", "required": true, "maxLength": 40, "label": { "en": "Symbol", "vi": "Mã" } },
      "qty":    { "type": "number", "required": true, "min": 0, "label": { "en": "Quantity", "vi": "Số lượng" } },
      "note":   { "type": "string", "maxLength": 500, "label": { "en": "Note", "vi": "Ghi chú" } }
    }
  }
}
```

**Bảng**: `scope` phải là `"plugin"`; `kind` là `"user"` hoặc `"state"`; `key` (mẫu khoá) được phép như state khác, nên một plugin có thể có một bảng cho mỗi sổ (`"key": "book:*"`). `max` (số hàng tối đa, mới nhất giữ lại) được phép; `maxAge` theo luật cũ (không cho `kind: "user"`). `keepMax` được phép (theo trường). `fields` bắt buộc, 1–64 trường.

**Trường**: tên `a–z`, rồi chữ, số, `_`, tối đa 32 ký tự; không được là `id`. Kiểu được phép:

| Kiểu | Giá trị | Kiểm thêm |
|---|---|---|
| `string` | chuỗi | `maxLength` (mặc định 4000) |
| `number` | số | `min`, `max` |
| `boolean` | true/false | |
| `enum` | một trong `values` | |
| `enum[]`, `string[]` | mảng | như option |
| `date` | `"YYYY-MM-DD"`, ngày có thật | `min`, `max` (chuỗi ngày) |
| `url`, `color`, `duration` | như option | |

Không cho `secret` và `list` (bảng không lồng bảng; secret thuộc Settings). Mỗi trường có thể có `required`, `default`, `label`, `labels` (nhãn của giá trị enum), `description`, `placeholder`, như option. Kiểu `date` cũng dùng được cho option.

`plugins.rs` kiểm khai báo như state khác: sai thì state bị bỏ (lời gọi tới nó lỗi `UNDECLARED`), Diagnostics nói vì sao, plugin vẫn chạy.

## 5. Hàng

- Một hàng là một object: `id` (chuỗi 1–64 ký tự `A–Z a–z 0–9 _ - . :`) và các trường đã khai báo. Trường không khai báo bị từ chối (không lặng lẽ bỏ: dữ liệu không rơi mất).
- Trường thiếu hay `null` là không có giá trị. Trường `required` phải có giá trị không rỗng. `default` của trường được điền khi **thêm** một hàng không có trường đó (không khi sửa).
- `id` không nằm trong giá trị của hàng trên đĩa: nó là khoá của map. API trả hàng kèm `id`.
- Một hàng tối đa 32 KB (JSON); một bảng tối đa 8 MB (thay cho 1 MB của state khác), trong hạn mức 16 MB của plugin. Quá thì `TOO_LARGE`.
- Thứ tự mặc định là thứ tự thêm (map giữ thứ tự); `put` một hàng đã có giữ chỗ của nó.

## 6. Ghi: host kiểm từng hàng

Lời gọi mới (bridge.rs, `bridge/db.rs`), cần quyền `storage`, tên phải là một bảng (không thì `BAD_ARGS`: "state X is not a table"):

| Lời gọi | Tham số | Làm gì |
|---|---|---|
| `db.put` | `{ name, key?, rows: [...], mode: "insert" \| "update" \| "upsert" \| "replace", v }` | `insert`: hàng mới (id đã có là `CONFLICT`); `update`: Merge Patch nông lên hàng đã có (`null` xoá trường; id không có là `CONFLICT`); `upsert`: update nếu có, insert nếu chưa; `replace`: thay cả hàng. Tối đa 1000 hàng một lần. |
| `db.remove` | `{ name, key?, ids: [...], v }` | Bỏ các hàng; id không có thì bỏ qua. |
| `db.get` | `{ name, key?, id }` | Một hàng (kèm `id`) hoặc `null`. |
| `db.query` | `{ name, key?, where?, orderBy?, limit?, offset? }` | `{ rows, total, rev, epoch }` (§7). |

Mỗi `db.put` đọc các hàng hiện có, dựng hàng kết quả, **kiểm cả lô**; một hàng sai thì không hàng nào được ghi, lỗi nói `rows[i].<trường>: <vì sao>`. Lô hợp lệ được ghi bằng **một** `state.patch` của map (`{ id: hàng đủ, có null cho trường bị bỏ }`), nên revision tăng một lần, sự kiện một lần, và luật thời điểm từng mục (§4.4.1 của widget-data.md) như cũ: hàng không đổi giữ `@at` của nó.

Lời gọi state cũ lên một bảng:

- `state.set`, `state.cas` (cả `upgrade`) kiểm **mọi** hàng của giá trị mới (một map `{ id: hàng }`), cùng luật. Nhờ vậy `migrate` và giá trị đầu (`default`) vẫn chạy, và bị kiểm.
- `state.patch`, `state.ops` bị từ chối (`BAD_ARGS`: "a table is written with db.put and db.remove"): chúng ghi một phần mà host không dựng được hàng để kiểm.
- `state.delete` (xoá cả bảng) như cũ.
- Nhập gói và gộp hai máy (§9.4) không qua đây: chúng gộp dữ liệu đã kiểm ở máy kia. Hàng sai schema (gói cũ, sửa tay) vẫn đọc được; lần sửa hàng đó kế tiếp phải làm nó đúng.

Kiểm và ghi không nằm dưới cùng một khoá: hai trang `update` cùng một hàng cùng lúc có thể xen nhau, và hàng cuối cùng là patch sau áp lên hàng trước. Mỗi trường của nó vẫn qua kiểm (patch sau được kiểm trên hàng nó đọc). Plugin cần đọc–sửa–ghi chặt thì dùng `update(fn)` của state (CAS), cũng bị kiểm.

## 7. Truy vấn

```js
{
  where: { symbol: "FPT", date: { gte: "2026-01-01", lt: "2026-02-01" }, side: { in: ["buy", "bonus"] } },
  orderBy: ["-date", "symbol"],   // "-" là giảm dần; một chuỗi cũng được
  limit: 50, offset: 0,
}
```

- `where`: mọi điều kiện phải đúng (AND). Giá trị trơn là bằng. Toán tử: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` (mảng), `prefix` (chuỗi), `contains` (chuỗi chứa, không phân biệt hoa thường; với mảng: có phần tử). `null` khớp trường không có giá trị. `id` dùng được như một trường.
- So sánh: số theo số, chuỗi (cả `date`) theo thứ tự chuỗi, `boolean` false < true; hai kiểu khác nhau không thoả `gt`/`lt`.
- `orderBy`: tên trường, `-` phía trước là giảm dần; giá trị thiếu xếp sau cùng ở cả hai chiều; bằng nhau thì theo thứ tự thêm.
- `limit` 1–10000 (mặc định không giới hạn ở SDK, 1000 ở host), `offset` ≥ 0. `total` là số hàng khớp trước `limit`.
- Trường không khai báo trong `where`/`orderBy` là `BAD_ARGS`.

Host (`db.query`) và SDK (`table.query`, chạy trên giá trị đã có ở trang) dùng cùng ngữ nghĩa; test của SDK và của Rust dùng chung bộ ca (`test/sdk/fixtures/table-queries.json`).

### 7.1 Tổng theo nhóm

```js
txns.query({ where: { side: "buy" }, group: { by: "symbol", sum: ["qty", "cost"], min: "date", max: "date", avg: "cost" } })
// { groups: [{ key: { symbol: "FPT" }, count: 3, sum: { qty: 300, cost: … }, min: { date: … }, max: { date: … }, avg: { cost: … } }, …], total }
```

- `by`: một hay nhiều trường (bỏ trống: một nhóm cho mọi hàng khớp). Mỗi nhóm có `key` (giá trị các trường `by`, `null` khi không có), `count`, và những tổng được hỏi: `sum` và `avg` chỉ cho trường số (bỏ qua hàng thiếu), `min` và `max` cho trường bất kỳ so được.
- Nhóm xếp theo `key` tăng dần (thiếu giá trị xếp sau cùng); `limit`, `offset` áp lên nhóm; `total` là số nhóm. Tổng nguyên trả số nguyên (`150`, không `150.0`), như JavaScript viết.

### 7.2 Chỉ mục

Một trường khai `"index": true` được host giữ chỉ mục: các giá trị theo thứ tự, mỗi giá trị kèm id các hàng có nó. `db.query` dùng nó cho điều kiện đầu tiên trả lời được (bằng, `in`, khoảng `gt`/`gte`/`lt`/`lte` trong cùng một loại giá trị), rồi xét các điều kiện còn lại trên các hàng đó; kết quả y như quét mọi hàng (test chạy mọi ca qua chỉ mục của mọi trường và so). Chỉ mục dựng lại khi bảng có revision mới, giữ cho tối đa 32 bảng (`AppState.tables`). Mảng, object và `null` không vào chỉ mục: điều kiện trên chúng quét mọi hàng. Truy vấn của SDK chạy trên giá trị đã có ở trang, không cần chỉ mục.

## 8. SDK

Một bảng mở như mọi state, và handle của nó có thêm phần của bảng:

```js
const txns = await host.db("txns");            // = host.state("txns") có thêm phần bảng
txns.rows;                                     // [{ id, ...hàng }] theo thứ tự thêm, đồng bộ
txns.get("t1");                                // hàng hoặc null
txns.query({ where: { symbol: "FPT" }, orderBy: "-date" });  // { rows, total }
await txns.insert({ symbol: "FPT", qty: 100 }); // trả id (SDK tạo nếu không có)
await txns.insert([{ ... }, { ... }]);          // trả mảng id
await txns.update("t1", { qty: 150, note: null });
await txns.put({ id: "t1", symbol: "FPT", qty: 150 });   // thay cả hàng (hay thêm)
await txns.remove(["t1", "t2"]);
txns.fields;                                   // schema, như manifest khai báo
txns.onChange((value, info) => ...);           // như state
```

- Trong `host.widget`, khai `state: { txns: { default: {} } }` như state khác; `state.txns` trong `render` là handle có phần bảng, và lần ghi tới thì `changed` có `"state.txns"`.
- Ghi là lạc quan như state (§4.4.1 của widget-data.md): trang thấy ngay, host trả lời thì thay `base`; host từ chối thì bỏ và reject, dải lỗi của thẻ nói như mọi lần ghi bị từ chối.
- SDK **kiểm trước** theo `fields` (cùng luật với host) để trang báo lỗi ngay ở ô nhập mà không phải chờ host; host vẫn kiểm lại.
- `supports("db")`.

## 9. Settings › Data & backups

Mỗi bảng trong *Your data* có thêm nút **Open…** (cạnh *Export…*, *Delete…*). Nó mở một hộp thoại lớn:

- Bảng các hàng: một cột cho mỗi trường (nhãn của trường), cột `id` ẩn; sắp theo cột khi bấm tiêu đề; ô tìm lọc theo mọi trường chữ.
- Sửa tại chỗ: bấm một hàng mở form của hàng đó (dựng từ `fields` bằng `form.js`, như option); *Add row*; xoá các hàng đã chọn (hỏi trước); chọn từ hai hàng thì *Change N…* mở một form trống, các trường điền vào được đặt cho mọi hàng đã chọn, trường bỏ trống giữ như từng hàng có. Mỗi lần lưu là một `table_write` của host, kiểm như `db.put`; sai thì form nói trường nào.
- **Export CSV…**: hộp thoại lưu file; cột `id` rồi các trường theo thứ tự khai báo; dấu phẩy, ngoặc kép theo RFC 4180, UTF-8 có BOM (Excel đọc đúng tiếng Việt); `string[]`/`enum[]` nối bằng `;`. Văn bản mà bảng tính sẽ chạy như công thức (bắt đầu bằng `=`, `+`, `-` hay `@`) được ghi với một dấu `'` phía trước, Import bỏ dấu đó đi khi đọc lại; số được ghi nguyên như nó là.
- **Import CSV…**: chọn file; tiêu đề cột khớp tên trường (hay nhãn của nó, không phân biệt hoa thường); số theo dấu chấm thập phân hoặc kiểu Việt (`1.234,5`; `95.000` đứng một mình là chín mươi lăm nghìn; trong file dùng `;` giữa các ô, kiểu Excel ghi ở nơi dấu phẩy là dấu thập phân, một dấu phẩy đứng một mình luôn là dấu thập phân dù sau nó có mấy chữ số: `1,125` là 1,125), trừ file có dạng Export ghi ra (ô cách nhau bằng dấu phẩy, `id` đứng đầu): ở đó số được đọc đúng như Export ghi (`1.125` vẫn là 1,125, `1e-7` là một số), để bảng xuất ra rồi nhập lại vẫn như cũ; hàng có `id` đã có là sửa, chỉ ở các cột file có (trường file không có cột thì giữ nguyên; ô trống thì xoá giá trị của trường, trường bắt buộc thì bị từ chối), không có `id` là thêm (ô trống ở đó là không có giá trị, và trường lấy mặc định). Trước khi ghi, hộp thoại nói "N rows to add, M to change", và các hàng sai (dòng, trường, vì sao); có hàng sai thì không ghi gì.
- Plugin đã gỡ: bảng vẫn mở, xem và xuất CSV được (schema từ `@meta.decl`), không sửa.

Lệnh của host: `table_read { plugin, key }` → `{ fields, rows, label, rev, editable }`; `table_write { plugin, key, put, remove, merge? }` (ghi mỗi hàng của `put` nguyên vẹn, như `db.put` mode `replace`, như form lưu; có `merge` thì như mode `upsert`, như khi nhập CSV, null xoá một trường; rồi `db.remove`, phát sự kiện `by: "host"` tới mọi khung của plugin); `table_csv_save { name, csv }`; `table_csv_pick` → nội dung file (tối đa 8 MB).

## 10. Chuyển từ option sang bảng (Portfolio)

Portfolio 0.4 chuyển giao dịch từ option `holdings` sang bảng `txns`:

- `holdings` ở lại trong manifest với `deprecated: true` (Settings không hiện, giá trị trong `glyx.yml` giữ nguyên) và `default: []` (không còn danh sách mẫu).
- Lần đầu một trang của plugin mở bảng mà thấy `config.holdings` có hàng: thêm chúng vào bảng (id dựng từ nội dung, `m<hash>`, nên hai widget cùng danh sách, hay hai lần chạy, không nhân đôi), rồi `config.patch({ holdings: [] })`. Lỗi giữa chừng thì lần sau làm lại; id cố định nên không trùng.
- Mọi widget Portfolio dùng chung một bảng (scope plugin). Hai widget có danh sách khác nhau thì bảng là hợp của hai danh sách.

## 11. Để sau

- **Lưu theo từng hàng trên đĩa.** Hôm nay bảng là một khoá trong file JSON của plugin; mỗi lần ghi, file được viết lại (gộp ghi 300 ms – 2 s như mọi state). Đủ cho vài chục nghìn hàng. Khi cần hơn: một file SQLite cho mỗi plugin có bảng, cùng API (§6–8 không đổi), cùng luật gộp.
- **Bảng đọc được bởi plugin khác** (quyền mới, chỉ đọc), cho trợ lý.

## 12. Đã làm (2026-11-28)

- **Manifest** (`plugins.rs` `parse_state`): `"shape": "table"` cần `fields` (một object), `scope: "plugin"`, `kind` user hay state; `fields` không có `shape: "table"` là lỗi. `Decl.fields: Option<Map>`, `is_table()`; `shape` của nó là `Map` (lưu, cắt, gộp như map), khai báo thô giữ `"table"`, nên `decls_from_raw` dựng lại bảng từ `@meta.decl`. Test `manifest_tables`.
- **Schema** (`schema.rs`): kiểu `date` (cả cho option, `form.js` có ô ngày); `check_fields` (khai báo: tên, kiểu được phép, `values`, `min`/`max` của ngày, `default`), `check_row` (một hàng: trường lạ, kiểu, bắt buộc, `maxLength` mặc định 4000), `with_defaults`. Test `dates`, `table_fields_and_rows`.
- **Kho** (`svc/storage`): trần 8 MB cho bảng (`TABLE_BYTES`, `value_bytes(decl)`), cả lúc gộp và với giá trị chờ gộp; câu lỗi nói đúng trần. Test `size_limits` (một bảng 1,8 MB ghi được, 9 MB bị từ chối).
- **Bảng, thuần** (`svc/table.rs`): `put` (insert, update, upsert, replace; một hàng sai thì cả lô lỗi; patch có `null` cho trường bị bỏ), `check_value` (cả giá trị), `Query` (`where` với `eq ne gt gte lt lte in prefix contains`, `orderBy`, `limit`, `offset`). Test `queries`, `a_batch_is_checked_whole`, `whole_values`, và `queries_as_the_sdk_runs_them` đọc `test/sdk/fixtures/table-queries.json`, bộ ca SDK cũng chạy.
- **Lời gọi** (`bridge/db.rs`): `db.put`, `db.remove`, `db.get`, `db.query`; `state.set`/`state.cas` lên bảng kiểm từng hàng, `state.patch`/`state.ops` bị từ chối (`db::check_state_write` trong `bridge/data.rs`). `state.load` trả thêm `fields`. Đã thử trên app thật (lô có một hàng sai: `BAD_ARGS`, không hàng nào được ghi; patch bị từ chối; truy vấn).
- **SDK** (`glyx-sdk.js`, `.d.ts`): `host.db(name, opts)`; handle của một state là bảng có `fields`, `rows`, `get`, `query`, `check` (lý do một hàng bị từ chối, cho form), `insert` (tạo id khi thiếu), `update`, `put`, `remove`; ghi lạc quan như state, kiểm trước theo `fields`, lỗi là promise bị reject (không ném); `patch`/`ops` của bảng reject. `supports("db")`. Kiểu `TableField`, `TableQuery`, `TableHandle`. Test `test/sdk/db.test.mjs`. Trần dòng của `glyx-sdk.js` nâng có lý do (`test/repo/structure.test.mjs`).
- **Settings** (`settings/table.rs`, `src/table-editor.js`, `src/table-csv.js`): nút *Open…* ở dòng của bảng trong *Your data*; hộp thoại có tìm, sắp theo cột, chọn và xoá nhiều hàng, sửa một hàng trong form dựng từ `fields`, thêm hàng, *Export CSV…*, *Import CSV…* (báo trước số hàng thêm và sửa; có lỗi thì nói dòng nào và không ghi gì). `table_write` kiểm theo từng khúc 1000 hàng rồi ghi một patch. Lệnh mới có quyền trong `capabilities/main.json`. Test `test/shell/table-csv.test.mjs`; đã thử trên app thật (mở, sắp, mở một hàng; ghi sai bị từ chối, ghi đúng thì thẻ cập nhật ngay).
- **Portfolio 0.4**: bảng `txns`; option `holdings` thành `deprecated` với `default: []`; `migrateHoldings` chuyển các mục cũ (id `m` + 16 ký tự của SHA-256 của chỗ và nội dung, giữ thứ tự) rồi làm trống option; nguồn giá theo `view()` (các mã bảng đang giữ), bảng đổi thì `invalidate("view")`; màn hình và lệnh `dt:` ghi vào bảng. Test trong `test/sdk/cleon.portfolio.test.mjs`; đã thử trên app thật (danh sách cũ thành 4 hàng, option trống; thêm, sửa, xoá từ màn hình; `dt:` từ bảng lệnh).

**Đợt 2 (2026-11-28, cùng ngày):**

- **Trả lời gọn**: `db.put` và `db.remove` trả `value` chỉ khi bảng nhỏ hơn 64 KB (như sự kiện `glyx:state`); lớn hơn thì chỉ `rev`, `epoch`, và SDK đọc lại (`stateWrite`). Test `db: a large table's write answers without its value`.
- **Tổng theo nhóm** (§7.1) ở host (`Query::groups`) và SDK (`tableGroups`), cùng bộ ca; **chỉ mục** (§7.2, `Built`, `Indexes` trong `AppState.tables`), test so mọi ca qua chỉ mục với quét cả bảng; `index` được kiểm ở `check_fields`.
- **Sửa nhiều hàng** trong Settings (§9, *Change N…*): chỉ những trường được đặt mới được ghi, gộp vào từng hàng như nó đang có.
- **Bảng của plugin đã gỡ**: test `a_table_of_a_plugin_gone_still_opens` (khai báo dựng lại từ `@meta.decl`, đọc được hàng).
- **CSV trên app thật**: bản debug có `GLYX_TEST_DIALOG_FILE` thay hộp thoại lưu và mở file (như `GLYX_CONFIG_DIR`, chỉ bản debug), nên bài thử trên app thật xuất CSV ra file rồi nhập lại.
