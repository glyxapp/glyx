# Send on the LAN (chat and files between computers on one network)

> Status: **Phases 1 to 4 built, and what phase 3 left (2026-12-10); files, text and share by link tried with a phone** (2026-12-09). Phase 1: `svc/lan_drop/` (LocalSend v2: discovery, receiving and sending files, the certificate, safe storage), `access.rs` (grants and the log), `host.lan.*` for any plugin with `permissions.lan`, Settings › Local network, `plugins/glyx.drop`; files went both ways with LocalSend on a phone (the phone asks for the sender's certificate: Glyx shows its own). Phase 2: `svc/lan_drop/chat.rs` (pairing by a 6-digit code, messages, the waiting queue, text to and from LocalSend), `lan.pair`, `lan.unpair`, `lan.send`, `lan.inbox` and the `message` and `sent` events, and `glyx.drop` as a chat: devices on the left, the conversation with messages and files on the right, kept in its `chat:<device>` state. Tried: text to a LocalSend device in the app; pairing and messages between two Glyx in loopback tests only, not yet on two computers. The server asks every device for its certificate (optional): a request on Glyx's routes is from that certificate, never from a body. Phase 3: with `always` it keeps receiving with Glyx hidden in the tray (tried); a message for the built-in app and files received whole become a Windows notification while no Glyx window is in front (`Config::news`); the tray has *Receive on the local network* (`always` ↔ `off`, kept in step with Settings); the card's glance (transfers going, else what is unread) can be a pill; the palette's `send` ("LAPTOP-HOA: on my way") messages a device. **Not in phase 3:** buttons on the notification (Tauri's notification plugin has none on Windows: the ask stays the host's dialog), dropping files (§6.8: WebView2 gives a page no path, and the window's own drag-drop is off for the pages' links and text), pairing within a sync group (§3.4), the card's `view` option. Phase 4: `svc/lan_drop/share.rs`, *Share by link* (`lan.share`, `lan.shareStatus`, `lan.shareStop`): its own plain HTTP port (53318, another when taken) for 15 minutes, a page of the host's with no script, a 6-digit PIN in the QR's link (10 wrong ones end it), LocalSend's `prepare-download` and `download` too; the QR is the Network app's `qr.js`, copied. PRIVACY.md says what goes on the LAN (§7.5). Since (2026-12-10): files dropped on the app (§6.8) go as `lan.sendFiles` (the page hands the bytes to the host in 2 MB pieces, `lan.stage`/`stageChunk`/`sendStaged`, 2 GB at once, staged in `state\lan-drop\staged\` until the transfer ends) and Glyx asks in its own dialog, since no picker of Windows chose them; computers of one sync group pair without a code (§3.4), each proving the group's LAN key (from its newest key generation, HMAC bound to both certificates, `/api/glyx/v1/pair/group`); received files are remembered in `chat.json` (opened again after a restart), with the pairing history; Settings › Local network lists the paired computers (Unpair), the blocked devices (Unblock), the ones on the network now (Block) and the pairing history; `glyx.drop` has *All files* across devices. Still not: buttons on the notification, the card's `view` option. Unlike the design: events reach a page through one long call (`lan.wait`, wrapped by the SDK as `lan.on`) rather than a push from the host; at `off` a UDP multicast socket still opens to find devices (no TCP port); the incoming-file ask is a Windows dialog the host opens. **Not in phase 1:** a checkbox per scope in the install dialog (§6.3; today all are on, turned off in Settings), blocking and unblocking devices in Settings (the host already keeps a `blocked` list), dropping files (§6.8), allowing one given Public network (§7.2). · Planned code: `src-tauri/src/svc/lan_drop/`, `src-tauri/src/bridge/lan.rs`, `src-tauri/src/access.rs`, `plugins/glyx.drop/`. · Related: [network-app.en.md](network-app.en.md) (a built-in mini app of the same kind, QR, LAN scan), [extension-kinds.en.md](extension-kinds.en.md) §3 (mini apps), §5 (`services`), [sync.en.md](sync.en.md) §4.5 (device keys), [notification-inbox.en.md](notification-inbox.en.md), [DESIGN.en.md](DESIGN.en.md) §4 (permissions), §14 (performance budget), [PRIVACY.md](../PRIVACY.md).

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
        │ host.lan.*  (public SDK API, the `lan` permission, §6)
src-tauri/src/bridge/lan.rs ── src-tauri/src/access.rs  (grants, access log)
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

A fingerprint is no secret: it is in every announce and `register` a device sends, and anyone on the network can write it in one of their own. So an announcement never makes a device known over HTTPS one reached over plain HTTP (where no certificate is checked), and a device this computer trusts (paired, or in `textsFrom`/`filesFrom`) is only ever reached over HTTPS with its certificate checked, whatever its entry says (node.rs `add_peer`, `to`). Another address announced for it only makes the next connection fail, as it would with the real device away: what waits for it keeps waiting.

### 3.3 Pairing two Glyx computers

1. Computer A clicks *Pair* on computer B in the list.
2. Both screens show **the same 6-digit code**, derived from both fingerprints and two random values exchanged over TLS (a short-authentication-string comparison: someone in the middle cannot make both sides get the same code).
3. The user sees the codes match and clicks *Match* on both. Each side stores the other's fingerprint, name and when they paired. The answering side stores it as its own user clicks *Match*; when the asking side's user then cancels, or lets the two minutes pass, the asker tells it so (`POST /api/glyx/v1/pair/undo`, by its certificate) and the answering side lets go, so neither keeps the other. A Glyx older than this route keeps what it stored.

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
| `POST /api/localsend/v2/prepare-upload` | Takes the file list (`id`, `fileName`, `size`, `fileType`, `sha256?`, `preview?`). Unknown device: ask the user (a notification with *Accept* / *Decline*, and on the screen if open), up to 60 s. Accepted: `sessionId` and a `token` per file. Declined: `403`. Another session with this device: `409`. Too many asks: `429`. At most 3 of these questions are on screen at once (and 3 pairing questions): a dialog keeps its place until it is answered or closed, though the wait for it ended, and one more ask is declined. *Accept* clicked on a dialog nobody waits for any more says so. |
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

- **Between two paired Glyx computers**: a Glyx route on the same server, `POST /api/glyx/v1/message`, body `{ plugin, id, data, at }`, accepted only from a paired fingerprint (unknown: `403`) and handed only to the plugin of the same id here if it has the `messages` scope for that device (§6.3; otherwise `404`). `glyx.drop`'s messages are `{ text, replyTo? }`. Body at most 64 KB. Received: `204`; the sender marks it *Delivered*. If the other is offline the message waits on the sender and goes when the device is seen again (up to 7 days).
- **To a LocalSend device**: text goes as a `text/plain` file with the text as `preview`, the way the LocalSend app sends text. *Check against the real LocalSend app* before settling: the spec does not say, it only has the `preview` field.
- **Text from LocalSend** (a small `text/plain` file with `preview`): shown as a message in the chat rather than a file, once the user has accepted it like any file from an unknown device.
- **Always from this device** (2026-12-15): when the device sending a text shows a TLS certificate that is the one it names (`who` = `info.fingerprint`, node.rs), the dialog has a third button, *Always from this device*. Chosen, the fingerprint goes into `lanDrop.textsFrom`, and that device's texts go straight into the chat from then on, unasked; while no Glyx window is in front they are a Windows notification (`News::Message`). A device that shows no certificate, or another than the one it names, is not offered it: anyone can write a fingerprint in a body. Files likewise: the dialog for files has that button for a proven device, kept in `lanDrop.filesFrom`; that device's files come in at once, still checked for room and by sha256 and marked as from elsewhere, and told when whole as any are. Fingerprints are read in small letters (`Info::cleaned`): LocalSend writes them in capitals, a certificate's comes out small. Settings › Local network has *Without asking*, each device said to be texts, files or both; *Ask again* takes it off both (`lan_ask_again`). The log has a line for each LAN request, with *with a certificate* when the sender showed one.

Text is never shown as HTML: the page draws it with `textContent`; links open only on the user's click, through `host.openUrl`.

### 5.3 Share by link (LocalSend v2, download)

For someone with nothing installed: the user picks files, Glyx opens a download session and shows a QR code (reusing the Network app's `qr.js`) and `http://<ip>:<port>`. The browser on the other side opens a small download page Glyx serves, which calls `POST /api/localsend/v2/prepare-download` then `GET /api/localsend/v2/download?sessionId=&fileId=`.

- **Plain HTTP**, no TLS: browsers refuse self-signed certificates. So a download session has a **6-digit PIN by default** (`?pin=`), shown beside the QR, and closes after 15 minutes or on *Stop sharing*, which also cuts a download under way.
- Only the chosen files, only in that session. This HTTP server is its own port, open only while sharing.

## 6. SDK: `host.lan.*`, the `lan` permission, the access log

Changed from the first draft (2026-12-09): this is a **public SDK API**, not only for the built-in app. Packages the user installs can use it, provided the host and shell keep every dangerous part, the user sees each scope granted, can take back each scope, and can see what a plugin did. `glyx.drop` is only the first plugin on it.

### 6.1 Who holds what

| Host and shell hold (no plugin reaches them) | A plugin does through `host.lan.*` |
|---|---|
| Turning listening on or off; private networks only; port; certificate | See nearby and paired devices |
| The **incoming-file ask** and the **pairing code**, drawn by the shell: no plugin can click *Accept* or *Match* for the user | Ask to send files: the shell opens the file picker, the plugin gets `ref`s, never paths |
| The folder, name cleaning, Mark-of-the-Web | Send and receive on **the plugin's own channel** with paired devices |
| Pairing, unpairing, blocking | Hear events: a device comes or goes, progress, a message, a file received |
| Each plugin's grants, the access log (§6.4, §6.5) | |

No call lets a plugin turn listening on, change the folder, pair or accept a file. Those live in Settings › Permissions › Local network (§6.6) and in the shell's dialogs. A plugin can only **ask** (2026-12-15): `lan.askReceive()` from a click opens Glyx's dialog (*While the app is open* / *Always* / *Not now*), and only the user's answer turns listening on. `glyx.drop` has a *Let others send…* button beside its status line, *Stop receiving* while it receives. A permission the user turned off is asked back with `host.permissions.request` (DESIGN.md §4.3).

### 6.2 Scopes (`permissions.lan`)

The manifest declares a list of scopes, not one switch:

```json
"permissions": { "lan": ["peers", "messages", "files"] }
```

| Scope | Allows | The install dialog says |
|---|---|---|
| `peers` | The device list: name, kind, paired or not, online or not. **No IP, MAC or fingerprint**: each device is an opaque id that differs per plugin, so two plugins cannot match them up | See the names of nearby devices on your local network |
| `messages` | Send and receive JSON (up to 64 KB a message) with **the same plugin** on paired devices. Needs `peers` | Message itself on paired devices |
| `files` | Ask to send files the user picks; hear files received (name, size, from which device) and open them. Needs `peers` | Send files you pick to other devices, and see files you received |

A scope not in the manifest is never had. An unknown scope is reported to the author and not granted (as `Permissions`' `unknown` today).

### 6.3 Explicit grants from the user

Today a plugin's permissions are all or nothing: agreeing at install gives everything. For `lan`, Glyx keeps **what was granted** to each plugin, apart from the manifest, in this computer's `state\access.json` (not synced: each computer decides):

```json
{ "glyx.drop": { "lan": { "peers": true, "messages": true, "files": true, "devices": "paired" } },
  "acme.todo": { "lan": { "peers": true, "messages": false, "devices": ["k3f9…", "a01c…"] } } }
```

- **At install** (or an update adding scopes): each scope is a line with a checkbox in the install dialog, checked by default. Unchecking one leaves that scope out and still installs.
- **`devices`**: `"paired"` (every paired device, the default) or a list of devices. A device outside the list is not in that plugin's `peers()`, and messages from it are not handed over.
- **An update asking for more scopes** asks again, for the new scopes only. A scope the user turned off is not turned back on by an update.
- **Taking a scope back is immediate**: pending calls are cancelled, later calls answer `DENIED` with `reason: "revoked"`, so the plugin can say so rather than show a general error.
- Removing a plugin removes its grants.

The mechanism is generic (`src-tauri/src/access.rs`), not `lan`-only: this phase only `lan` uses it. Bringing other sensitive permissions under it (`net.lan`, `clipboard`, `media`, `keys`, `commands`) is its own work, in §11.

### 6.4 The access log

Each thing a plugin does through `lan` is recorded, so the user can see which plugin did what, with which device, when:

| Recorded | Example |
|---|---|
| Listing devices | `acme.todo` listed devices, 14:02 (merged: 37 times since 13:10) |
| Sending, receiving a message | `acme.todo` sent 3 messages to *An's laptop* (sizes, no content) |
| Asking to send a file, the outcome | `glyx.drop` asked to send *report.pdf* (2.1 MB) to *An's Pixel*: the user picked it, delivered |
| Refused | `acme.todo` messaged a device it may not reach: refused |
| Grants changed | The user turned off `acme.todo`'s `messages` |

- **No content**: no message text, no file content; only the kind of action, the device, sizes, the outcome.
- **Merged**: same plugin, action, device and outcome within 10 minutes is one line with a count, so asking for the list every few seconds does not fill the log.
- **Kept 30 days**, at most 5000 lines, in this computer's `state\access-log.jsonl`. A *Clear log* button. The file is written whole again every 10,000 lines added to it, so a plugin calling in a loop cannot grow it; what a call names is kept short (a name 64 characters, a text 200), and a call of something the manifest never declared is not logged.
- The host writes it, not the plugin: a plugin cannot read, change or turn off the log.

### 6.5 The grants and log screens

Settings has a **Permissions** group of its own in the list on the left (`src/access-settings.js`), on the same data (`access_cmd.rs`):

- **Local network** (§6.6), with a *Devices on the network* part added (*Devices by address* until 2026-12-15): each plugin's `net.lan` switch.
- **Keyboard** (`keys`), **What is playing** (`media`), **Clipboard** (`clipboard`), **Commands** (`commands`, a switch per command): each page lists the plugins that ask for it, a switch for each, and that kind's activity.
- **By plugin**: pick a plugin and see all it may do: what can be turned off (switches), what goes with the plugin (only uninstalling takes it back: `storage`, the hosts in `net`, `notify`…), and its own activity, with *Clear log*. A widget's settings have a *Turn some off…* button that opens it there.

Turning one off makes the next call return `REVOKED`, logged; turning off `keys` for the last plugin that counts keys stops Glyx listening to the keyboard. *Allowed devices* is in a plugin's detail under the Overview table, for one that asks for `lan`: *Every device*, or *Only the devices ticked* (starting with the paired ones). A device it may not reach is not in its `peers()`, cannot be sent or messaged, its transfers and received files do not show, and its messages are dropped, logged. Unpairing or blocking a device takes it out of every list.

### 6.6 Settings › Permissions › Local network

A tab of Settings › Permissions since 2026-12-15 (docs/settings.md §7.2), a page of its own before.

The shell's, which no plugin draws:

- *Let others send to me*: `off` / `open` / `always` (§7.1); this computer's name; the folder.
- Paired devices (unpair), blocked devices (unblock), *Pair with another device* (§3.3).
- Plugins with `lan` (opening their grants, §6.5), and *Activity* (§6.4).

### 6.7 Calls

Full types in `glyx-sdk.d.ts`; `supports("lan")`. Every call checks the granted scopes (§6.3) before acting, and is logged (§6.4).

| Call | Scope | Does |
|---|---|---|
| `lan.status()` | any | `{ receiving, network: "private" \| "public" \| "none", name }`; no IP |
| `lan.peers()` | `peers` | `[{ id, name, kind, paired, online }]`, the allowed devices only |
| `lan.pickAndSend(peer, { multiple? })` | `files` | The shell opens the file picker, then sends. Needs a user click (`NO_GESTURE` otherwise). Returns `transferId` |
| `lan.pair(peer)` | `messages` | Pairs with a Glyx computer found now; both users compare the code in Glyx's own dialog. Needs a click. `{ paired }` |
| `lan.unpair(peer)` | `messages` | This computer forgets it; the other then refuses its messages. Needs a click |
| `lan.send(peer, data)` | `messages` | JSON to the same plugin on a paired Glyx computer, or `{ text }` to a LocalSend device (from `glyx.drop` only: a LocalSend device has no pairing); resolves when it arrived (`delivered`) or was queued (`queued`, then a `sent` event) |
| `lan.inbox()` | `messages` | The messages that came for this plugin, taken: the page keeps them (they are not handed twice) |
| `lan.askReceive()` | any | Asks that others can send here: Glyx asks in its own dialog (`open`, `always` or no); `{ receive }`. Not asked while receiving. On a click; on a Public network `OFFLINE` |
| `lan.stopReceiving()` | any | Stops receiving (`off`), sending goes on; no question. On a click |
| `lan.cancel(transferId)` | `files` | |
| `lan.open(fileId, { reveal? })` | `files` | Opens a received file, or shows it in Explorer; needs a click. A file Windows would run (`.exe`, `.msi`, `.bat`, `.ps1`, `.js`, `.lnk`, `.iso`…, bridge/lan.rs `RUNS`) is always shown in Explorer, for the user to start |
| `lan.preview(fileId)` | `files` | A received picture (JPEG, PNG, GIF, WebP, BMP by its first bytes, 8 MB at most): `{ type, data }` in base64 for a `data:` address; `null` for any other file. No path. `glyx.drop` shows up to 4 in a file's block, opened on a click |
| `lan.on(event, cb)` | per event | `peers`, `transfer` (progress, done, failed), `message` (`{ from, data, at }`), `received` (a file) |

The host **pushes** events to an open page. While the plugin is not open, messages wait in the host up to 7 days, 200 per plugin, and are handed over when its page opens.

### 6.8 Dropping files

`onDrop` takes only `url` and `text` today. Add kind `file` for plugins with the `files` scope: the shell hears Tauri's drag-drop, turns each path into a host `ref`, and hands the page `{ kind: "file", files: [{ ref, name, size }], target }`. `lan.sendRefs(peer, refs)` sends them. The page still never sees a path.

### 6.9 `glyx.drop`'s data

| Table | Fields | `sync` |
|---|---|---|
| `messages` | `peer`, `dir` (in/out), `text`, `at`, `state` (waiting, delivered, failed) | `local` |
| `transfers` | `peer`, `dir`, `name`, `size`, `fileId`, `at`, `state` | `local` |

`local`: each computer's history stays on it. Received files are not in Glyx's data, only their names and where they are.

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
- Body limits on every JSON route (64 KB), files per session (1000), concurrent connections (32; more wait).
- (2026-12-16) A device the user lets in without asking (*Always from this device*) has a budget of its own, 60 a minute, not the asks'. An ask whose sender goes before the user answers lets the device's address go, and its transfer ends as cancelled (`Asking`, node.rs). A transfer that fails (damaged, cut, too long) ends its session at once, and so does a file that sends nothing for a minute or a session nothing of which moved for five: its device may send again. Pairing: at most 3 started a minute, by all devices, and one question on screen at a time. The table of devices keeps at most 256, and forgets one not seen for 30 minutes unless paired; an announce is answered with a `register` at most once in 10 s per device and address. With *Always*, the node looks at the network again every half minute (the address, Public or not). Stopping it ends the connections it serves, not only the listener. With this computer's subnet known, only devices of that subnet reach the server, not every private address of a routed network.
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
| 1 | HTTPS server, discovery, receiving and sending files per LocalSend; levels `off` and `open`; safe storage (§5.1); `host.lan.*` with scopes `peers` and `files`, grants and the access log (`access.rs`, §6.3, §6.4), the shell-drawn incoming ask, Settings › Local network and the grants page (§6.5, §6.6); `glyx.drop` with the device list and transfer list | Files go both ways with the LocalSend app on a phone; with `glyx.drop`'s `files` turned off it is refused, and the log says so |
| 2 | Pairing by code, scope `messages`, Glyx ↔ Glyx messages, text ↔ LocalSend; the chat; the conversation kept per device (`chat:<device>`). **Built**; `devices` (a plugin's chosen devices) later | Two Glyx computers chat and send files in one conversation |
| 3 | Level `always`, notifications with buttons, tray, pill, card, file drop (§6.2), the `send` command; automatic pairing within a sync group (§3.4). **Built**: `always` in the tray, notifications (no buttons), the tray switch, the glance, `send`; not yet: file drop, sync pairing | Files arrive while the app is hidden in the tray |
| 4 | Share by link and QR (§5.3). **Built** | A phone with nothing installed downloads a file |
| Done (2026-12-14) | Bring `net.lan`, `clipboard`, `media`, `keys`, `commands` under the same grants and log (§6.3, §6.5) | Every sensitive permission can be taken back one by one and is logged |

## 12. Questions to settle

1. Name: *Quick send*, *LAN Drop*, or a tab of the Network app? (Proposed: its own app; Network is for looking at the network, this is for using it.)
2. Default `off` or `open`? `open` means opening the app is enough to receive, but also that opening the app opens a port without anyone clicking anything.
3. Port: exactly LocalSend's 53317 (needed for phones to find and call it), or only the default, changeable?
4. Should chat history follow sync across one's own computers? (Proposed: no.)
5. ~~Every plugin, or only this app?~~ Settled 2026-12-09: open the SDK now, with explicit grants and the access log (§6).
