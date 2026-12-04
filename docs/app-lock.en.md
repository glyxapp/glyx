# App lock

> Status: **Done** (2026-11-29) · Code: `src-tauri/src/svc/lock/` (`mod.rs`, `hello.rs`, `vault.rs`), `src-tauri/src/bridge/lock.rs`. First app to use it: [Authenticator](authenticator.en.md).

A lock mechanism shared by Glyx's mini apps, so each app does not have to build its own. The host keeps the lock state; the page only asks and displays. It is opened in one of **two ways**, depending on which the user turns on:

- **Windows Hello**: the Windows PIN, fingerprint or face, when sitting at the computer;
- **A Glyx PIN**: 6 to 32 characters, for when there is no Windows Hello (a Remote Desktop session, a computer with no Windows PIN set). The shell asks for it in its own dialog (`src/pin.js`); the plugin page never sees it.

Either way opens the same **vault key** (§3), so adding or removing a way does not re-encrypt the data. There are **two separate locks**:

| | Whole-app lock | Per-item lock |
|---|---|---|
| On/off | `lock.setup { on }` | `lock.guard { item, on }` |
| Open | `lock.unlock()`: the whole app, for `autoLock` minutes | `lock.reveal({ item })`: only that item, for `passSeconds` seconds |
| Does opening one open the other | no: an open app still does not show items with their own lock | no: reveal does not open the app |
| Data sealed | everything of the app, while it is on | that item, always, even with the whole-app lock off |
| Who keeps the list | the host | the host (not the app) |

## 1. What the host keeps, per plugin

| | Where | Notes |
|---|---|---|
| App lock on/off, `autoLock`, `passSeconds`, the list of locked items, the check blob, the vault key wrapped for each way to open, the count of wrong PINs | Credential Manager, `Glyx/<plugin>/@lock/config` | not in `glyx.yml` or in backups |
| Until when the app lock is open, with the vault key | memory | a Glyx restart locks it |
| Items being viewed: until when, with the vault key for that item alone | memory | `lock.lock` clears them at once |
| The Windows Hello key | Windows (`KeyCredentialManager`), named `Glyx/<plugin>/@lock` | a dev build with its own config folder uses `GlyxDev/<hash>/…` |

`autoLock`: 1, 5, 15, 60 minutes, or 0 (locks only on clicking Lock or when Glyx quits). `passSeconds`: 10, 30, 60, 300. The time counts from the Windows Hello prompt and is not extended by activity: a widget asks for codes every few seconds, so extending on calls would never lock.

## 2. API (`host.lock`, only for apps shipped with Glyx that declare `permissions.lock`)

| Command | Arguments | Does |
|---|---|---|
| `lock.status` | | `{ available, on, unlocked, until, autoLock, passSeconds, items, revealed, ways: { hello, pin }, way, pinWait }` |
| `lock.unlock` | `{ with? }` | unlocks the whole app. If the app lock is off, nothing is asked |
| `lock.reveal` | `{ item, with? }` | shows only that item for `passSeconds`. Refused for an item without its own lock |
| `lock.lock` | | closes the app lock and every item being viewed |
| `lock.guard` | `{ item, on, with? }` | locks one item on its own or removes that lock; both ask (locking: to seal; removing: it must be the user) |
| `lock.setup` | `{ on?, autoLock?, passSeconds?, pin?: "set" \| "remove", hello?, with? }` | turns the app lock on/off (seals or opens the data), changes times, sets/changes/removes the PIN, turns Windows Hello as a way to open on/off |

`with` is `"hello"` or `"pin"`; left empty, it follows `way`: Windows Hello if it is a way to open and the computer has it, otherwise the PIN. With `"pin"`, the shell asks for the PIN in its dialog and then adds `pinCode` (and `newPinCode` when setting a PIN, typed twice) to the call; any `pinCode`/`newPinCode` the page set itself is dropped first (`src/pin.js` `clean`, in `frame-calls.js`, `screen-window.js`, `lab.js`). Setting the first PIN needs no way to open; changing the PIN needs opening with an existing way. The last way to open cannot be removed while sealed data remains.

`perm::check_lock`: only `glyx.*` plugins loaded from the built-in folder. Packages the user installs are not allowed, because they could raise the Windows Hello dialog over and over under Glyx's name. Opening it to outside plugins is later work, with a rate limit.

**The lock only says when; what is withheld is the host's part for each app.** The host asks the lock through `app_on`, `app_key`, `locked_item`, `pass_key`; the app is never given data while the lock is closed (Authenticator: `otp.codes` returns `code: null`). When a lock changes, the lock service calls the app's sealing part with a `Change { key, app, items }`: seal everything if `app`, otherwise only the items in `items`. An item deleted from the app drops its lock (`drop_item`), with no Windows Hello needed. Next step for other apps: shared sealed state (`kind: "sealed"`), so an app does not need its own sealing part.

## 3. Encryption (vault)

- **One random vault key** (32 bytes, `getrandom`) for both locks, created the first time it is needed: turning on the app lock, locking the first item, or setting the first PIN. With it a check blob; at every opening, the key must open the check blob.
- The vault key is **wrapped** (sealed) once for each way to open:
  - Windows Hello: wrapped with SHA-256(challenge ‖ the signature of the Windows Hello key over a fixed challenge). When turned on, Windows Hello creates the user's RSA key and **signs twice**; PKCS#1 v1.5 signatures are deterministic, so two different signatures are refused, so that nothing is ever wrapped with a key that cannot be got back.
  - Glyx PIN: wrapped with PBKDF2-HMAC-SHA256(PIN, a random 16-byte salt, 600 000 rounds), run through Windows CNG (`BCryptDeriveKeyPBKDF2`): about 0.3 seconds per try in every build (the fallback Rust version gives the same result and takes a few seconds in a debug build).
- Wrong PIN: the first 5 tries have no wait; after that each try waits 30 seconds, doubling each time, up to 1 hour. The count of wrong tries is stored with the config, so restarting Glyx does not clear it. A correct PIN resets the count.
- v2 records (before the PIN existed, the vault key was the Windows Hello key itself) can still be read: Windows Hello opens them directly.
- Sealing: encrypt-then-MAC using only HMAC-SHA256: keystream `HMAC(k_enc, nonce ‖ n)`, tag `HMAC(k_mac, version ‖ nonce ‖ ciphertext)`, a random 16-byte nonce (`getrandom`). Blob: `1 ‖ nonce ‖ ciphertext ‖ tag`, base64.
- Sealed data is opened only for immediate use (Authenticator: to compute a code) and is not kept in memory.
- When no lock remains (app lock off, no item locked) and there is no PIN, everything has been opened back to plain form; the vault, the check blob and the Windows Hello key are deleted. A PIN the user set is kept for the next lock.
- An error partway (a cancel, a different signature, a failed write): nothing changes; data is written back only after every lock has been opened.

## 4. Threat model

| Who | No lock | App lock on, or the item has its own lock |
|---|---|---|
| Someone else using the computer while you are signed in | sees the codes | needs your PIN/fingerprint |
| Another program running as the same Windows user | can read Credential Manager (DPAPI only guards against other users) | sees only sealed blobs; the vault key is in Glyx's memory only while open or being viewed |
| Another Windows user, or the disk taken to another computer | cannot read (DPAPI) | cannot read |
| Malware reading Glyx's memory while open | can read | can read |

| Someone guessing the Glyx PIN | | 5 free tries, then growing waits; anyone who can read Credential Manager can guess offline, each try costing 600 000 PBKDF2 rounds, so a long PIN with letters is safer |

The trade-off: **losing every way to open** (forgetting the PIN and Windows Hello being reset) means sealed data can no longer be opened. The lock screen says so plainly and advises turning on both ways; the user should keep each site's recovery codes.

Without Windows Hello (a Remote Desktop session, a computer with no Windows PIN set), use the Glyx PIN. With no way at all, the lock cannot be turned on, since it could not be opened again.

## 5. Tests

- `cargo test lock`: a fake Windows Hello (counts prompts, simulates a cancel, a changed signature, a reset key, no Hello). Two separate locks: reveal does not open the app, an open app does not show items with their own lock, `lock` closes both; one vault key for both. PIN: without Windows Hello both locks can still be set and opened; PIN and Windows Hello open the same vault, one way can be removed while the other remains, the last way cannot; wrong PINs wait longer each time, kept across runs; after Windows Hello is reset the PIN still opens.
- `cargo test vault`: PBKDF2 against standard vectors, a vault key wrapped for two ways opens from either, seal and open, changing any byte means it does not open. `cargo test pin_try_time -- --ignored --nocapture`: how long one PIN try takes.
- `node --test test/shell/pin.test.mjs`: a page's PIN is dropped from every call; which calls need to ask for the PIN; a mini app window asks by itself and then continues the call.
- `cargo test otp`: Authenticator with the app lock: only sealed blobs are stored, with the lock closed there are no codes and no account can be added, after a restart it opens with Windows Hello, turned off it goes back to before. A code with its own lock: sealed on its own when the app lock is off, shown only in its reveal, whether the app is open or closed.
- `cargo test hello_here -- --ignored --nocapture`: whether this computer has Windows Hello.
- Dev host (`tools/plugin-dev`): a fake `lock.*`; Windows Hello always agrees and writes to the log.
