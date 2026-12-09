# Send on the LAN (chat and files between computers on one network)

> Status: **Proposed** (2026-12-09), nothing built yet. · Planned code: `src-tauri/src/svc/lan_drop/`, `src-tauri/src/bridge/drop.rs`, `plugins/glyx.drop/`. · Related: [network-app.en.md](network-app.en.md) (a built-in mini app of the same kind, QR, LAN scan), [extension-kinds.en.md](extension-kinds.en.md) §3 (mini apps), §5 (`services`), [sync.en.md](sync.en.md) §4.5 (device keys), [notification-inbox.en.md](notification-inbox.en.md), [DESIGN.en.md](DESIGN.en.md) §4 (permissions), §14 (performance budget), [PRIVACY.md](../PRIVACY.md).

A mini app that comes with Glyx for **sending files and messages to other devices on the same network**: the computer next to you, a colleague's laptop, your own phone. No server, no account, nothing goes to the Internet.

Three things decide its shape:

1. **It talks to devices without Glyx.** Most files go to or from a phone. So file transfer follows the **LocalSend v2 protocol** (open source, apps for Windows, macOS, Linux, Android, iOS). Glyx sends to and receives from anything running LocalSend, and a device with no app at all can download through a browser (§5.3).
2. **Off until the user turns it on.** This is the first time Glyx opens a port for other machines to call. By default nothing listens; when on, it listens on private networks only (§7).
3. **The host does the work, the page only draws**, as in the Network app: listening, discovery and transfer are a Rust service; the page shows the list, the chat and the progress.

**No Bluetooth** (§10).

## 1. What the user does

| Task | How |
|---|---|
| Send a file to the computer next to you | Open the app, pick the device under *Nearby*, drop the file in (or *Choose files*). The other side clicks *Accept*. |
| Send a file from a phone to the computer | Open LocalSend on the phone; the Glyx computer is in its list. Glyx asks *Accept 3 photos (12 MB) from "An's Pixel"?* |
| Hand a file to someone with nothing installed | *Share by link*: Glyx shows a QR code and `http://192.168.1.20:53317`; they open it in a browser and download (§5.3). |
| Send a line, a link, a code snippet | The input under the chat. Between two Glyx computers it is a message; to a LocalSend device it is a text (§5.2). |
| Send without opening the app | The `send` command in the palette, *Send to…* in the tray for the copied file, dropping a file on the app's pill. |

### 1.1 Screen

Two columns like the other mini apps (`g-page`, `g-nav`):

- **Left**: *Paired* devices (a dot when online), then *Nearby* devices (found on the network, not paired), one line each: name, kind (computer, phone, browser), address. When empty, `g-empty` says why: receiving is off, the network is Public, or no one is around.
- **Right**: the conversation with the selected device. Messages and files in time order; a file is a block with its name, size, progress bar, *Open*, *Show in folder*, *Cancel*. Input at the bottom, an attach button, drop files anywhere in the column.
- **Header**: this computer's name (what others see), the *Let others send to me* switch (§7.1), *Share by link*.

### 1.2 Card

One widget, option `view`:

| `view` | Content |
|---|---|
| `nearby` (default) | How many devices are around, the first few, a drop zone: drop on a device to send |
| `recent` | The latest files and messages; a received file opens with one click |

Pill: unread messages, or progress while transferring.

## 2. Architecture

```
plugins/glyx.drop  (page: list, chat, progress)
        │ host.drop.*  (bridge calls, built-in app only)
src-tauri/src/bridge/drop.rs
        │
src-tauri/src/svc/lan_drop/
  mod.rs       on/off, status, events pushed to the page
  proto.rs     LocalSend v2 JSON and Glyx's extension (pure, testable)
  discover.rs  UDP multicast 224.0.0.167:53317, /register, /24 scan when asked
  server.rs    HTTPS server: receive files, receive messages, share by link
  send.rs      client: prepare-upload, chunked upload, cancel
  store.rs     .part files, sha256 check, rename, Mark-of-the-Web
  trust.rs     this computer's certificate, paired devices, pairing codes
  tests.rs
```

The service runs only while the user has receiving on or the screen is open (§7.1). Listening with no one sending, it only waits on two sockets: no timer, no packets on a schedule (§8).

### 2.1 New crates

Nothing here serves yet. To add:

| Crate | For | Note |
|---|---|---|
| `hyper` 1 (`server`, `http1` only) + `hyper-util` | HTTP server | Not `axum`: about 8 routes, written by hand to stay small |
| `tokio-rustls` | TLS for the server | `rustls` is already in (feature `ring`) |
| `rcgen` | This computer's self-signed certificate | Once, kept in `state\` |
| `tokio` features `io-util`, `fs`, `macros` | Chunked file IO | |

`socket2` (multicast), `ring` (sha256), `tauri-plugin-dialog` (file and folder pickers) and `tauri-plugin-notification` are already in. Measure the binary before and after (DESIGN.md §14); the aim is under 1 MB added.

### 2.2 The LocalSend protocol: source and limits

- **Spec**: [github.com/localsend/protocol](https://github.com/localsend/protocol) (v2; its examples say `version: "2.0"`). That repository has no license (checked 2026-12-09), so Glyx follows the protocol (routes, JSON fields, port, multicast address) but **copies none of its wording or examples** into docs, comments or tests. This document summarises it in its own words.
- **Code**: the LocalSend app ([github.com/localsend/localsend](https://github.com/localsend/localsend)) is Apache-2.0. Glyx writes its side from scratch, in Rust, and **copies none of the app's code**. If a piece ever has to be copied, its license and NOTICE go into `THIRD_PARTY_NOTICES.md` in the same commit.
- **Name**: the app, README and site may say *"works with LocalSend"* or *"LocalSend-compatible"*. No LocalSend logo, no app name like it, nothing that reads as LocalSend certifying or partnering with Glyx.
- **Credit**: when phase 1 ships, add a line to `THIRD_PARTY_NOTICES.md` saying Glyx follows the LocalSend protocol, with a link to the spec, even though nothing is copied.

## 3. Identity and trust

### 3.1 This computer

- **Name**: the Windows computer name by default, editable in the header. It is LocalSend's `alias`.
- **Certificate**: a key pair and self-signed certificate (rcgen), made the first time receiving is turned on, kept in `state\lan-drop\`. `fingerprint` = SHA-256 of the certificate, as LocalSend specifies for HTTPS.
- Nothing that identifies the user goes out: no account name, no sync id.

### 3.2 Three levels of trust

| Level | Who | May |
|---|---|---|
| **Unknown** | Any device on the LAN | Send files: Glyx **always asks** the user. Messages from unknown devices are refused (§5.2). |
| **Paired** | A device the user confirmed by code (§3.3) | Message both ways. Files still ask, unless *Accept automatically from this device* is on. |
| **Mine** | A computer in the same sync group (sync.md §4) | As paired, paired automatically (§3.4). |

Trust is tied to the **certificate fingerprint**, not the IP or name: IPs change with DHCP and anyone can pick a name. A paired device with a new certificate shows as unknown, with a warning *"An's Pixel" has a new key*.

### 3.3 Pairing two Glyx computers

1. Computer A clicks *Pair* on computer B in the list.
2. Both screens show **the same 6-digit code**, derived from both fingerprints and two random values exchanged over TLS (a short-authentication-string comparison: someone in the middle cannot make both sides get the same code).
3. The user sees the codes match and clicks *Match* on both. Each side stores the other's fingerprint, name and when they paired.

Unpairing on one side is enough: the other gets refused and shows it as unknown again.

### 3.4 Computers in one sync group

Computers in one sync group already trust each other through their Ed25519 device keys (`svc/sync/crypto.rs`). Each signs the fingerprint of its LAN certificate with that key and puts the signature in a sync block (`device` layer, sync.md §6.1). When a device on the LAN has a fingerprint matching a valid signature of a group member, Glyx pairs it without a code. Phase 3 (§11); without it, pairing by code still works.

## 4. Discovery

As LocalSend v2 does, so a phone running LocalSend sees Glyx and the other way round:

- **When turned on, and when the network changes** (another adapter, another IP, from `svc/netwatch`'s events): send one announce to `224.0.0.167:53317` with `alias`, `version: "2.0"`, `deviceModel`, `deviceType: "desktop"`, `fingerprint`, `port`, `protocol: "https"`, `download`, `announce: true`.
- **Listen to the group**: on another device's announce, answer with `POST /api/localsend/v2/register` to it (fallback: a UDP reply with `announce: false`). Packets carrying our own fingerprint are ignored.
- **When the user clicks *Search again*** (and multicast found no one after a few seconds): send `/register` to every address of the /24, as LocalSend does when multicast is blocked. That is a LAN scan, so it happens only on a click, like the Network app's Rescan (network-app.md §4.3).

Devices found stay in memory; only paired ones are written to disk. Nothing is sent on a schedule: a device joining the network announces itself and Glyx answers it.

## 5. Transfer

### 5.1 Files (LocalSend v2, upload)

**Receiving** (Glyx is the server):

| Route | Does |
|---|---|
| `POST /api/localsend/v2/prepare-upload` | Takes the file list (`id`, `fileName`, `size`, `fileType`, `sha256?`, `preview?`). Unknown device: ask the user (a notification with *Accept* / *Decline*, and on the screen if open), up to 60 s. Accepted: `sessionId` and a `token` per file. Declined: `403`. Another session with this device: `409`. Too many asks: `429`. |
| `POST /api/localsend/v2/upload?sessionId=&fileId=&token=` | The body is the file. Written to a `.part` file in chunks, never held in RAM. Wrong token or wrong IP for the session: `403`. `sha256` given and not matching: `422`, the `.part` deleted. |
| `POST /api/localsend/v2/cancel?sessionId=` | Stops; deletes the session's `.part` files. |

**Sending** (Glyx is the client): `prepare-upload` to the other device, then `upload` each file (up to 3 in parallel), read from disk in chunks. Progress is pushed to the page. Glyx always sends `sha256` so the receiver can check.

**Storing received files** (`store.rs`):

- Default folder `Downloads\Glyx`, changeable in the app's options.
- **File names are untrusted**: strip every path part (`..`, `\`, `/`, drive letters), characters Windows forbids, device names (`CON`, `NUL`…), trailing spaces and dots; cut names that are too long. On a clash add ` (2)`; never overwrite.
- Check free space before accepting; if short, tell the user instead of receiving half.
- When done, rename `.part` to the real name and set the **Mark-of-the-Web** (`Zone.Identifier`, `ZoneId=3`), so Windows and SmartScreen treat a file from another machine as one from the Internet.
- Glyx never opens a received file by itself. *Open* is the user's click.

### 5.2 Messages

LocalSend v2's spec has no messages. So:

- **Between two paired Glyx computers**: a Glyx route on the same server, `POST /api/glyx/v1/message`, body `{ id, text, at, replyTo? }`, accepted only from a paired fingerprint (unknown: `403`). Body at most 64 KB. Received: `204`; the sender marks it *Delivered*. If the other is offline the message waits on the sender and goes when the device is seen again (up to 7 days).
- **To a LocalSend device**: text goes as a `text/plain` file with the text as `preview`, the way the LocalSend app sends text. *Check against the real LocalSend app* before settling: the spec does not say, it only has the `preview` field.
- **Text from LocalSend** (a small `text/plain` file with `preview`): shown as a message in the chat rather than a file, once the user has accepted it like any file from an unknown device.

Text is never shown as HTML: the page draws it with `textContent`; links open only on the user's click, through `host.openUrl`.

### 5.3 Share by link (LocalSend v2, download)

For someone with nothing installed: the user picks files, Glyx opens a download session and shows a QR code (reusing the Network app's `qr.js`) and `http://<ip>:<port>`. The browser on the other side opens a small download page Glyx serves, which calls `POST /api/localsend/v2/prepare-download` then `GET /api/localsend/v2/download?sessionId=&fileId=`.

- **Plain HTTP**, no TLS: browsers refuse self-signed certificates. So a download session has a **6-digit PIN by default** (`?pin=`), shown beside the QR, and closes after 15 minutes or on *Stop sharing*.
- Only the chosen files, only in that session. This HTTP server is its own port, open only while sharing.

## 6. Page and SDK

### 6.1 `host.drop.*`

Only for the app that comes with Glyx, like `netinfo` (`perm::check_drop` modelled on `check_netinfo`): this app opens a port and writes files to disk, so it is not open to packages the user installs. Not in `glyx-sdk.d.ts` (INTERNAL in `test/sdk/contract.test.mjs`).

| Call | Args | Returns / does |
|---|---|---|
| `drop.status` | | on or off, why not listening (Public network, port taken, firewall), name, short fingerprint |
| `drop.setup` | `{ receive: "off" \| "open" \| "always", name?, folder? }` | §7.1 |
| `drop.peers` | `{ rescan? }` | paired and nearby devices; `rescan: true` scans the /24 (§4) |
| `drop.pick` | `{ folder? }` | the Windows file picker; returns `[{ ref, name, size }]`. The page never sees a path, only `ref` |
| `drop.send` | `{ peer, refs }` | opens a send session; returns `transferId` |
| `drop.message` | `{ peer, text }` | sends a message (§5.2) |
| `drop.answer` | `{ transferId, accept }` | answers an incoming ask |
| `drop.cancel` | `{ transferId }` | |
| `drop.pair` / `drop.confirmPair` / `drop.unpair` | | §3.3 |
| `drop.share` / `drop.stopShare` | `{ refs }` | §5.3; returns the link and PIN |
| `drop.open` | `{ fileId, reveal? }` | opens a received file, or shows it in Explorer |

The host **pushes** events (`drop.onEvent`): a device appears or leaves, an incoming ask, progress (at most 4 a second per session), done, failed, a message arrived.

### 6.2 Dropping files

`onDrop` takes only `url` and `text` today. Add kind `file`: the shell listens to Tauri's drag-drop on the window, turns each path into a host `ref` (as `drop.pick` does), and hands the page `{ kind: "file", files: [{ ref, name, size }], target }`. The plugin's page still never sees a path. Opening it to every plugin is a decision of its own; at first only this app gets it.

### 6.3 The page's data

| Table | Fields | `sync` |
|---|---|---|
| `messages` | `peer` (fingerprint), `dir` (in/out), `text`, `at`, `state` (waiting, delivered, failed) | `local` |
| `transfers` | `peer`, `dir`, `name`, `size`, `fileId` (the host's), `at`, `state` | `local` |

`local`: each computer's history stays on it, not through sync. Received files are not in Glyx's data, only their names and where they are.

## 7. Safety and privacy

### 7.1 When it listens

The *Let others send to me* switch has three levels:

| Level | Listens | Default |
|---|---|---|
| `off` | Never. Sending still works: discovery only while the screen is open, no port opened | ✓ |
| `open` | While the app's screen is open | |
| `always` | Whenever Glyx runs, also hidden in the tray; incoming asks become Windows notifications | |

The tray has *Receive files: on/off* to turn it off quickly.

### 7.2 Private networks only

- Listen on the address of the adapter with the default route, **not** `0.0.0.0` or every adapter (VPN, Hyper-V, WSL are not opened along with it).
- On a network Windows calls **Public** (café, airport Wi-Fi) it does not listen, and the screen says why, with a link to Windows' network settings. The user can allow one network (remembered by Wi-Fi name or gateway MAC), never every Public network at once.
- The server refuses connections from addresses outside that adapter's subnet.

### 7.3 Firewall

The first time a port opens, Windows Defender Firewall asks. Glyx says so beforehand on the screen (*Windows will ask to let Glyx accept connections on private networks*), and only *Private networks* should be ticked. The installer adds no firewall rule: until the user turns receiving on, no port is open.

### 7.4 Abuse

- Incoming asks from unknown devices: at most 1 pending per device, 5 a minute in all; past that `429`, and the user is not disturbed.
- *Block this device* on an ask: remember the fingerprint, `403` without asking from then on.
- Body limits on every JSON route (64 KB), files per session (1000), concurrent connections.
- No route lists this computer's files, other than a share session the user opened (§5.3).

### 7.5 PRIVACY.md

Add a section: when on, this computer announces its name and kind on the LAN; what is sent and where; where received files go; nothing goes to the Internet.

## 8. Budget

| When | Cost |
|---|---|
| `off`, screen closed | No thread, no socket |
| Listening, no one sending | Two waiting sockets (UDP multicast, TCP); no timer. Measure RAM and CPU the way the Network app measures its background cost (network-app.md §3.6) and show it at the foot of the screen |
| Transferring | 256 KB chunks; RAM does not grow with file size |

## 9. Tests

- `proto.rs`: JSON in and out matches the LocalSend spec's examples; hostile names (`..\..\x`, `CON.txt`, `a:b`, 300 characters); the pairing code comes out the same on both sides and differs when a fingerprint changes.
- `tests.rs`: two services in one process on loopback: find each other, pair, send 0 bytes, 1 byte, 200 MB (flat RAM), wrong sha256 (`422`), cancel midway (no `.part` left), unknown device messaging (`403`), too many asks (`429`).
- By hand: Glyx ↔ the LocalSend app on Android and iOS, Glyx ↔ Glyx on two real computers, share by link to a phone with nothing installed, a Public network, the firewall the first time.

## 10. Bluetooth: not doing it

- File transfer over Bluetooth on Windows is OBEX Object Push: slow (usually under 200 KB/s), needs Bluetooth pairing first, iPhones do not support it.
- Bluetooth LE suits short messages, not files, and needs a WinRT layer of its own.
- Needing to send with no shared Wi-Fi is rare. If it comes up, Wi-Fi Direct or Windows' hotspot is the direction to look at, not Bluetooth.

## 11. Order

| Phase | Includes | Done when |
|---|---|---|
| 1 | HTTPS server, discovery, receiving and sending files per LocalSend; levels `off` and `open`; device list and transfer list; safe storage (§5.1) | Files go both ways with the LocalSend app on a phone |
| 2 | Pairing by code, Glyx ↔ Glyx messages, text ↔ LocalSend; the chat; the `messages` table | Two Glyx computers chat and send files in one conversation |
| 3 | Level `always`, notifications with buttons, tray, pill, card, file drop (§6.2), the `send` command; automatic pairing within a sync group (§3.4) | Files arrive while the app is hidden in the tray |
| 4 | Share by link and QR (§5.3) | A phone with nothing installed downloads a file |

## 12. Questions to settle

1. Name: *Quick send*, *LAN Drop*, or a tab of the Network app? (Proposed: its own app; Network is for looking at the network, this is for using it.)
2. Default `off` or `open`? `open` means opening the app is enough to receive, but also that opening the app opens a port without anyone clicking anything.
3. Port: exactly LocalSend's 53317 (needed for phones to find and call it), or only the default, changeable?
4. Should chat history follow sync across one's own computers? (Proposed: no.)
5. `onDrop` kind `file` for every plugin, or only this app?
