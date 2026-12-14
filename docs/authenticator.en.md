# Authenticator (glyx.authenticator)

> Status: **Done** (2026-11-29) · Code: `src-tauri/src/svc/otp.rs`, `src-tauri/src/bridge/otp.rs`, `plugins/glyx.authenticator/`.

Two-step sign-in codes (TOTP, RFC 6238) like an authenticator app on a phone: GitHub, Google, Microsoft, AWS, banks, any site that offers a QR code to scan. A widget shows every account with its code and a countdown ring, click to copy; a mini app of the same name adds, renames, reorders and deletes.

## 1. Secrets never reach the page

Glyx's general rule ([DESIGN.en.md](DESIGN.en.md) §12: plugin pages do not hold secrets) holds here too, so the codes are computed by the host:

- Each account is **one record in Windows Credential Manager**, `Glyx/glyx.authenticator/@otp/<id>`, holding both the secret and the names (JSON: `issuer`, `label`, `secret` base32, `algo`, `digits`, `period`, `order`, `added`). Nothing is in `glyx.yml`, in the plugin's storage, or in a backup bundle. `svc/secret.rs` `record_*`; uninstalling with "Delete the application data" deletes them along with every other secret (`delete_all`).
- The host reads the records once and keeps them in memory (`otp::book()`), updating them with each change.
- `otp.codes` returns for each account: `id`, `issuer`, `label`, `digits`, `period`, `algo`, `code`, `next` (the next code) and `until` (epoch seconds when the code expires), along with the host's `now`. Never the secret.
- QR codes are read **in the host** (`rqrr`): from the screen (`otp.scan { from: "screen" }`, GDI captures each screen, and Glyx's own windows are left out of the capture with `WDA_EXCLUDEFROMCAPTURE` so Glyx does not cover the QR code itself; on Windows older than 10 2004 they are hidden for a moment), from an image in the clipboard (`{ from: "clipboard" }`, Ctrl+V or the paste-image button: the host reads CF_DIB) or from grey pixels the page sends (`{ from: "image", w, h, grey }`, a dropped or picked image). The host adds the accounts in the code right away and returns only their names, so the `otpauth://` link in the QR does not pass through the page. A secret typed by hand or a pasted link is seen by the page, since the user types it there.

## 2. Permission

`permissions.otp: true`, and only for plugins shipped with Glyx (id `glyx.*`, loaded from the built-in plugin folder): `perm::check_otp`. A package the user installs that declares `otp` is refused. `host.otp` is in the SDK but not in `glyx-sdk.d.ts` (INTERNAL in `test/sdk/contract.test.mjs`), like `aiUsage.*`. Preview pages (Widget lab, draft options) can read codes but not write (`READ_ONLY`).

| Command | Arguments | Returns |
|---|---|---|
| `otp.codes` | | `{ now, accounts }` |
| `otp.add` | `{ link }` or `{ secret, issuer, label, algo?, digits?, period? }` | `{ added, duplicates }` |
| `otp.scan` | `{ from: "screen" }` or `{ from: "image", w, h, grey }` | as `otp.add`, plus `found`, `skipped`, `reason` |
| `otp.rename` | `{ id, issuer, label }` | |
| `otp.remove` | `{ id }` | whether it was deleted |
| `otp.reorder` | `{ ids }` | |

## 3. Accepted input

- `otpauth://totp/Issuer:account?secret=…&issuer=…&algorithm=…&digits=…&period=…`. The `issuer` parameter wins over the label's prefix. SHA1, SHA256, SHA512; 6 to 8 digits; a period of 1 to 300 seconds.
- `otpauth-migration://offline?data=…`: Google Authenticator's export code (protobuf `MigrationPayload`, parsed by hand in `parse_migration`), several accounts at once. HOTP accounts in it are skipped.
- `otpauth://hotp/…` is refused with an explanation: time-based codes only.
- A base32 secret typed by hand accepts lower case, spaces, dashes, `=`. It is stored in normalised form, so one secret written two ways is a duplicate (`duplicates`).
- At most 200 accounts.

## 4. Interface

- **Widget**: a badge (the issuer's first letter, a color of its own from the name), issuer and account, the code split in two halves (`123 456`), a ring of the seconds left. In the last few seconds the code turns amber and the next code shows (the `next` option). Click to copy. The `hide` option blurs the code until hover. From half width it splits into 2 columns; the mini size keeps only a small badge and the code. With more than 5 accounts, when tall enough, there is a filter box.
- **Mini app**: a large list, rename, move up and down, delete (asking first, because losing the secret means using recovery codes); an *Add account* sheet with three ways as tabs: QR code (on screen, or a picture pasted, dropped or chosen; Google Authenticator's export too), secret key, link. With no account yet, the page shows those three as cards. Ctrl+V anywhere: an image is read for a QR, `otpauth…` is added.
- The page asks `otp.codes` again when a code expires, and every 5 seconds (3 seconds in the app) to see accounts added on the other page.

## 5. Locks

Authenticator uses the two shared, separate locks ([app-lock.en.md](app-lock.en.md)):

- **Whole-app lock** (`lock.setup { on }`, opened with `lock.unlock()`): codes show only after unlocking with Windows Hello or the Glyx PIN, for a few minutes; the TOTP keys are sealed, so the record in Credential Manager holds only `sealed`. While closed, `otp.codes` returns names without codes, and adding accounts (`otp.add`, `otp.scan`) is refused: the page unlocks first, then adds.
- **Per-code lock** (`lock.guard { item: id }`, viewed with `lock.reveal({ item: id })`): that code is always sealed, even with the whole-app lock off, and shows only for `passSeconds` after being opened on its own. Viewing that code does not open the app; an open app does not show that code either. Deleting the account takes its lock along.
- On the page: a locked code shows `🔒 ••• •••`; clicking it unlocks in the default way (Windows Hello, or the Glyx PIN dialog) and then copies: a code with its own lock opens only that code, other codes open the whole app. The Lock section has a "Cách mở khoá" (Ways to unlock) part to turn on Windows Hello and set/change/remove the PIN.

## 6. Tests

- `cargo test otp`: RFC 6238 vectors (SHA1/256/512), base32, links, Google export (protobuf built by hand), the account book on a fake store, and a version 3 QR code drawn by a small encoder in the test, read back into accounts.
- `cargo test reads_the_screens -- --ignored --nocapture`: captures the real screens and prints the number of QR codes found (put a QR code on screen before running).
- Dev host (`tools/plugin-dev`): `otp.*` simulated in memory, codes computed with WebCrypto; no QR reading.
