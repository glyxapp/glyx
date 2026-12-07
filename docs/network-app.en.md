# Network (glyx.network as a mini app)

> Status: **Rounds 1–3 done, round 4 partly done** (2026-11-29): three tabs Internet, Local network, This computer; cards `internet`, `lan`, `ports`; the `port` command; QR to open on a phone; connection and Wi-Fi signal, "why is it slow", a speed test on click, the measured cost of running in the background, tool and project names beside ports, device names (§6). · Code: `src-tauri/src/svc/netwatch/` (`mod.rs` records outages and cost, `track.rs` pure logic, `probe.rs` ICMP/TCP/route out, `lan.rs` ports/command lines/ARP/DNS names/stopping processes, `link.rs` Wi-Fi or cable, `speed.rs` speed test, `tests.rs`), `src-tauri/src/bridge/netinfo.rs`, `plugins/glyx.network/` (`net.js` cards and screen, `qr.js` QR encoder).
>
> Seen in the real app (a debug build running off screen, 2026-11-29): the three tabs show the computer's real figures, and the QR code on screen was decoded by zxing to the right link. · Related: [extension-kinds.en.md](extension-kinds.en.md) §3 (mini apps), [widget-data.en.md](widget-data.en.md) §4.3.4 (sources provided by the host), [DESIGN.en.md](DESIGN.en.md) §4 (permissions), §14 (performance budget).

Merges two related ideas into one mini app: **"is my home network all right"** (Internet, LAN) and **"what servers is my computer running"** (open ports). Both read Windows's network tables; split apart, each app would lack half of the other's information (a port listening on `0.0.0.0` is where the two meet).

A requirement throughout: **running in the background costs almost nothing**. Only one part runs in the background (recording outages, §3); everything else runs when the user looks or types a command.

## 1. The three sides of the app

| Tab | Answers | In the background | Group of users |
|---|---|---|---|
| **Internet** | Is the connection dropping, and when; is it slow at home or abroad; at what hours is it congested | Yes, very light (§3) | C, H, I |
| **Local network** | Which devices are on the LAN, are there unknown devices | No | H |
| **This computer** | Which ports are open, which process holds them, can they be opened on a phone | No | A |

### 1.1 Cards

The package has one widget (`extension-kinds.md` §3.6: at most one widget per package), whose side is chosen with the `view` option:

| `view` | Content | Preset in the Gallery |
|---|---|---|
| `speed` (default) | Current up/down speed and the last few minutes, like today's widget | Network speed |
| `internet` | Domestic and international ping; status; number of outages this week | Internet |
| `lan` | Number of devices, the first few devices, the "New" label | Local network |
| `ports` | Listening ports, a QR button on ports open to the LAN | Open ports |

`speed` is the default so that the user's existing card does not change after an update. The `unit` and `window` options stay as they are, used only by `speed`.

### 1.2 Screen

Three tabs as in the table above. The mockup was approved in the design session of 2026-11-29; the settled points:

- **Internet**: three ping tiles (domestic, international, router) labelled Good/Slow/Down; a 7 days × 24 hours strip, each outage a red tick, a summary line "3 times, 14 minutes in all, longest 9 minutes, Thursday 21:40"; a ping chart by hour (7-day average, two lines); an explanatory line when international is slow while domestic is normal ("Possibly the international cable route, not your home network"). The **Speed test** button runs a speed test when clicked (§5.3).
- **Local network** (named *Home network* until 2026-12-07: at work it lists the office's devices): a device table (name, IP, maker, seen at), the "New" label, a Scan again button; naming a device.
- **This computer**: a port table (port, process, listening on), a button to open it in the browser, a button to stop the process (asks first), a QR button (§4.2); filter "Dev servers only".

**Left out on purpose:** a *speed* chart by hour. It would need periodic speed tests, hundreds of MB each time. Ping by hour shows the same thing (which hours are congested) at almost zero cost.

## 2. The host does the work, the page only draws

The background part is **a Rust thread in the host** (`svc/netwatch`), not a JS service (`contributes.services` runs in a hidden WebView frame, costing the RAM of a whole page). The pure logic (classification, hourly aggregation, 30-day trimming) is in `track.rs`, testable without a network; Windows calls are in `probe.rs`.

The page **asks directly** for `netinfo.status` / `netinfo.history` at its own pace (status: card 30 seconds, screen 5 seconds; hours: card 10 minutes, screen 1 minute; no asking while the page is hidden), not through a source provided by the host (`svc/provided.rs`): each request only reads the host's memory, and a separate push source is not worth the effort. In the `internet` view and on the screen, the `system` source of the `speed` view is turned off by `args` returning `false` (SDK: `false` means no source for now), so the host does not read the CPU every 2 seconds for a card that does not draw it.

Reading ports, the ARP table and Wi-Fi signal are one-off `iphlpapi` / `wlanapi` calls, made when the page asks.

### 2.1 Permissions

`permissions.netinfo: true`, only for plugins shipped with Glyx (`glyx.*` loaded from the built-in plugin folder), like `otp` ([authenticator.en.md](authenticator.en.md) §2): the list of processes, ports and devices on the LAN is sensitive information, not opened to packages the user installs. `host.netinfo` is left out of `glyx-sdk.d.ts` (INTERNAL in `test/sdk/contract.test.mjs`). The speed test uses `net` as usual.

| Command | Arguments | Returns |
|---|---|---|
| `netinfo.status` | | current ping (gateway, domestic, international), status, adapter, LAN IP, whether the connection is metered |
| `netinfo.history` | `{ days }` (≤ 30) | outages `{ from, to, level }`, average ping by hour |
| `netinfo.ports` | `{ devOnly? }` | `{ port, proto, addr, pid, process, path }` |
| `netinfo.kill` | `{ pid }` | whether it stopped; only processes of the same user, and the shell asks first in its own dialog |
| `netinfo.devices` | `{ scan? }` | the ARP table; only `scan: true` sends packets out to the LAN (§4.3) |
| `netinfo.wifi` | | SSID, band, channel, strength (round 2) |

Preview pages (Widget lab, draft options) can read, but cannot call `kill` (`READ_ONLY`).

## 3. Recording outages: the only part that runs in the background

### 3.1 Listen first, measure after

1. **On each reading, ask for the route out first** (`GetBestRoute`): no route means the computer is off the network (`offline`); a changed router means another network, and the reference points are chosen again (§3.3). Round 1 does not yet listen to Windows's network change event (`NetworkStatusChanged`): an outage is seen at most a minute late, enough for recording.
2. **Sparse ping.** Every 60 seconds, measure three targets (§3.3): the gateway and domestic with one 64-byte ICMP packet through `IcmpSendEcho2` (no admin rights needed); international with the TCP handshake time to port 443, closed at once with RST (`SO_LINGER` 0, no TLS, 4 packets), because the chosen international servers do not answer ICMP.
3. **Dense ping when in doubt.** When a target fails to answer twice in a row, switch to once every 5 seconds until it answers again or 2 minutes pass, to pin down the start and end to within a few seconds; then back to 60 seconds.

### 3.2 Classification

| Gateway | Domestic | International | `level` | Message for the user |
|---|---|---|---|---|
| down | | | `local` | Lost connection to the router (Wi-Fi, network cable) |
| up | down | down | `isp` | The router is running, the provider has lost the Internet |
| up | up | down | `intl` | International connection lost, domestic normal |

An outage is **two failed readings in a row**, counted from the first; it ends at the first reading that gets an answer. In the meantime the level closer to the computer wins (losing the router and then the provider is `local`). Slow international (not down) is not an outage: the screen looks for it in the hours, a day when international averages twice a midweek day and over 60 ms while domestic is unchanged (`cableDay` in `net.js`), and mentions it only when the two can be told apart on this network (§3.3).
| adapter with no network | | | `offline` | The computer is not connected (not counted as an outage) |

Sleep, hibernation and deliberately changing networks are not counted as outages.

### 3.3 Ping targets

Measured from an office computer in Vietnam, 2026-11-29 (ms, a few measurements):

| Target | How measured | Result |
|---|---|---|
| Viettel DNS `203.113.131.1` | ICMP, TCP 53 | 1–3 |
| `vnexpress.net`, `tuoitre.vn` | TCP 443 | 2–12 |
| VNPT DNS `203.162.4.191` | ICMP, TCP 53 | 28–34 (another provider) |
| `1.1.1.1` | ICMP, TCP 443 | 21–34 |
| `8.8.8.8` | ICMP, TCP 443 | 44–55 |
| AWS Singapore (`dynamodb.ap-southeast-1.amazonaws.com`, `ec2.ap-southeast-1…`) | TCP 443 | 38–51 |
| AWS Tokyo (`ec2.ap-northeast-1.amazonaws.com`) | TCP 443 | 93–127 |
| DNS given by DHCP | | `10.x` (the company's internal DNS) |

The takeaway: where `1.1.1.1` and `8.8.8.8` sit depends on the provider's routing, so they are neither a domestic nor an international reference point; the DHCP DNS is usually the router or an internal machine; another provider's server can be ten times slower than your own provider's. So **do not assume a location; measure, then choose**:

- **Domestic**: a built-in list of candidates, made of the public DNS servers of Viettel, VNPT, FPT and a few large sites with servers in the country. At startup and on every network change, measure each candidate 3 times, take **the fastest candidate as the reference point**, and the second fastest as the fallback. If no candidate is under 25 ms, this network has no domestic reference point: the Internet tab shows only international and says clearly why.
- **International**: AWS Singapore (`dynamodb.ap-southeast-1.amazonaws.com`, a regional endpoint, not anycast, which latency-to-AWS-region sites commonly use), falling back to AWS Tokyo. International counts as down only when neither answers; the fallback is measured only when the main point fails.
- **Self-check**: the international point must be at least 15 ms slower than the domestic point (median over an hour). Otherwise the two cannot be told apart on this network (VPN, odd routing), and the "international slow" line is not shown.
- The user can set their own reference points (the advanced option `targets`), for example a company server abroad.

### 3.4 Storage

- Individual pings are not stored. **Events** (`{ from, to, level }`) and the **hourly average** of each target (min, average, number of lost packets) are stored.
- Aggregated in memory, **one line appended** to `<data>\state\netwatch.jsonl`: the current hour every 15 minutes, an outage at its start and at its end. On reading back, the later line for the same hour or the same outage wins; an outage still open (Glyx stopped midway) is closed at the last hour that has measurements. The whole file is rewritten (30 days, older parts dropped) once when the watch starts.
- On/off lives in this computer's prefs (`state\prefs.json`, `netwatch.record`). If unset, it is turned on the first time the app asks; when Glyx restarts it carries on if it was on (`resume` in `main.rs`). With a read-only data folder, it is kept in memory and logged once.
- Not in `glyx.yml`, not in the backup bundle (the history of one computer, one network).

### 3.5 Further savings

- A metered network (`ConnectionCost.NetworkCostType` other than `Unrestricted`, for example a 4G hotspot): ping once every 5 minutes, no dense ping.
- Windows battery saver: as above.
- Turned off entirely in the app's Settings (*Ghi lại khi mất mạng*, Record outages). When off, the Internet tab has only current figures.

### 3.6 Budget

Estimated from the design, **not yet measured over a real day of running**. The app's screen states the current measuring pace at the bottom of the page ("measuring every minute, about 30 KB an hour", or every 5 minutes when saving). One real reading on an office computer, 2026-11-29: router 0 ms, Viettel chosen as the domestic point (2 ms), AWS Singapore 39 ms, the whole reading (choosing points included) under 3 seconds.

| | Estimate | From |
|---|---|---|
| Network | ~30 KB/hour (~0.7 MB/day); ~6 KB/hour on a metered network | every minute: 2 ICMP round trips (~150 bytes each) and one TCP handshake (4 packets, ~240 bytes), plus the rare dense ping; measuring to choose points on a network change, a few KB |
| CPU | ~0 % | one timer every 60 seconds, a few system calls each time |
| Disk | ~10 KB/day, plus one file rewrite (~60 KB) when Glyx starts | 4 lines an hour (~100 bytes per line), plus 2 lines per outage; a 30-day file ~60 KB |
| RAM | a few hundred KB | 30 days of hourly averages, no raw samples kept |

## 4. Not in the background

### 4.1 The `port` command in the command palette

- `contributes.commands`, prefix `port`: `port 3000` returns the process holding the port (name, PID, path, running since when). Enter opens `http://localhost:3000`, Ctrl+Delete stops it (asks first), and a line *Mở trên điện thoại* (Open on phone) (§4.2). `port` without a number lists every listening port.
- Each keystroke is one `GetExtendedTcpTable` (under 1 ms), and nothing runs between keystrokes.
- The project name beside the process ("vite · Glyx"): taken from the process's command line (`NtQueryInformationProcess`, same user). Another process's working folder is much harder to read; do it if the command line is not enough, drop it if it costs too much effort.
- The `ports` card reads again only while shown (Glyx already pauses widgets nobody is looking at), every 5 seconds.

### 4.2 Opening on a phone with a QR code

- The QR button lights up only for ports listening on `0.0.0.0` or the LAN IP. For a port listening only on `127.0.0.1`, a hint shows: the phone cannot reach it, run the dev server with `--host` (Vite), `0.0.0.0` (most other servers).
- The URL uses the LAN IP of the adapter that has the default route; on a computer with several adapters (VPN, Hyper-V, WSL), the user chooses.
- The QR code is generated in the page on click. This needs a real QR encoder in the plugin (the encoder in Authenticator's tests is only good enough for tests); it can be shared with the VietQR idea later.
- Windows Firewall may block the port even when the server listens on `0.0.0.0`: show a line "Can't open it? Check Windows Firewall" under the code; never change the firewall automatically.

### 4.3 Local network

- By default, only Windows's **ARP table** is read (`GetIpNetTable2`): no packets sent, and the devices the computer has talked to recently are visible.
- **Scan again** (on click, or when the tab is first opened in a day): ping the adapter's whole /24 range, at most 254 small packets, then read ARP again. No scheduled scans.
- A "New" device: a MAC never seen before; the list of seen MACs and the names the user sets are kept in the plugin's storage. Phones use a random MAC per network, so they may show "New" once after a change.
- Maker from the MAC's OUI: the full list is over 1 MB, too large for a plugin. Ship a short list of a few hundred common makers (routers, phones, TVs, NAS), and leave the rest empty.

### 4.4 Connection tools (2026-12-07)

On Internet, a **Connection** part under the figures: the link in a line (Wi-Fi or cable, signal, link speed), then IP address/prefix, router, DNS servers, MAC and public IP, each with a copy button; the router has an open button (`http://<router>/`). The host reads them only while the tab is open (`netinfo.tool { do: "adapter" }`, every 30 s: `GetAdaptersAddresses` for the default route's interface; `svc/netwatch/tools.rs`). **Public IP** is asked for on a click only (`do: "public"`, one request to `speed.cloudflare.com/meta`, kept 2 minutes). **Flush DNS** (`do: "flushdns"`) calls `DnsFlushResolverCache` in dnsapi.dll: on recent Windows `ipconfig /flushdns` needs an administrator, the call does not; never from a preview. **Copy all** puts the connection as text for a technician. The tab fits a 1280 × 800 window without scrolling: the outages and the ping by hour side by side from 1060 px, the outages one line each (the why in the tooltip, 4 at most), what running costs one line at the foot.

### 4.5 A device's services, and the Tools tab (2026-12-07)

**Local network**: a click on a device (its IP is the button) shows it in a column beside the list: IP and MAC to copy, a ping (4 echoes) and which of the usual services it offers (`netinfo.tool { do: "services", ip }`: a TCP handshake to 80, 443, 8080, 8443, 5000, 8006, 22, 3389, 445, 9100, 631, 554, 0.8 s each, at once). Only a device of a private range or of this computer's /24 is tried (some networks number theirs in public ranges, 182.20.1.x), never an address on the Internet. A web service opens in the browser; the others copy how to reach them (`ssh 192.168.1.20`, `mstsc /v:…`, `\192.168.1.20`, `rtsp://…`). Nothing is tried until a device is picked, and once a minute at most.

**Tools**, a fourth tab, so Internet still fits without scrolling (a 945 × 720 window too: the outages and the ping by hour side by side from 880 px, the addresses wrap rather than cut): *Check an address* (a name or an address typed, a URL cut to its host): **Ping** (4 echoes), **Trace route** (ICMP with a TTL from 1 to 30, 1 s each, stops at the address or after 5 silent hops, each router's DNS name), **DNS lookup** (Windows' resolver, its time), **Check port** (one TCP handshake, 3 s). *Which DNS server is fastest* is Connection's **Compare DNS** on Internet, a box over the tab (closed by ×, Escape, a click outside): this computer's DNS servers, the provider's (the domestic mark of §3.3) and Cloudflare, Google and Quad9, asked google.com, facebook.com, youtube.com and vnexpress.net twice (the first round fills their caches), the middle time of the second; the advice names a server only when it saves 10 ms and a third of the time, and says where Windows changes it (Glyx does not: that needs an administrator).

## 5. Later rounds

1. **Wi-Fi signal** (`WlanQueryInterface`): SSID, 2.4/5 GHz band, channel, strength; suggest switching band when weak.
2. **"Why is the network slow?"**: a button that walks through Wi-Fi → router → DNS → domestic → international, using the very data of §3, and points to the slow link.
3. **Speed test on click**, measured to Cloudflare (`speed.cloudflare.com`, the download/upload endpoints Cloudflare's own speed test page uses) through `host.fetch`, with the `net` permission for that domain. Increase the transfer size until the measurement is stable enough, capped at 25 MB down and 10 MB up; on a metered network ask first, stating the MB. The result says "to Cloudflare": it is the plan's speed to a nearby point, not to everywhere. Never run on a schedule. These endpoints have no official documentation: if Cloudflare changes or blocks them, the button reports that it cannot measure, without silently switching to another source.
4. **Notifications**: connection lost and back (after 1 minute, so flapping is not reported), an unknown device, a new port open to the LAN. Only the first is on by default.
5. **Assistant** reads `netinfo.history` when the user allows it, to answer "when was the network slow yesterday".
6. Device names through mDNS/SSDP, Wake-on-LAN, sharing Wi-Fi by QR (the password read from Windows's Wi-Fi profile, which must be unlocked with [app lock](app-lock.en.md)), Docker container ports.

## 6. Order of work

| Round | Work |
|---|---|
| 1 ✓ | `svc/netwatch` (§3) and `netinfo.status/history/setup`; manifest raised to `apiVersion` 3 with an app and a screen; the `view` option with `speed` + `internet` (the Internet preset); the screen has only the Internet part, no tabs yet. Left from this round: the `targets` option (§3.3), listening for network change events (§3.1) |
| 2 ✓ | `netinfo.ports/kill`, the `port` command, the `ports` view, the This computer tab, QR. The project name beside the process is not done: only the process name, PID and start time |
| 3 ✓ | `netinfo.devices`, the `lan` view, the Local network tab; "New" devices by MACs seen (`storage` `seenMacs`; the first time, every device counts as known). Naming devices is not done |
| extra ✓ | The Internet tab has data as soon as it opens: current speed (`host.system()`), the ping line of the last few minutes (the host keeps 30 minutes in memory, not written to disk). **While the screen is open, the host measures every 10 seconds** (`netinfo.status { live: true }`), and 15 seconds after it closes it goes back to every minute |
| 4 (partly) ✓ | **Connection** (`link.rs`: `GetBestInterface` + `GetIfEntry2`, Wi-Fi through `WlanQueryInterface`: network name, signal %, band, link speed; Windows 11 hides the network name from apps without location permission, so then only "Wi-Fi" shows) in `status.link`. **Why is it slow** needs no button: one line under the three tiles, from the three points themselves (router slow or down → Wi-Fi/router; router fast, domestic slow → provider; only international slow → international cable; Wi-Fi signal < 40 %), silent for 45 seconds around a speed test. **The speed test** is done by the host (`speed.rs`, `netinfo.speedtest`), not through `host.fetch`: 8 pings, then a download over 4 connections for 8 seconds and an upload over 3 connections for 6 seconds, capped at 250 MB and 100 MB (the 25/10 MB caps of §5.3 last only 2 seconds at 100 Mbps, giving figures below the real ones); on a metered network it asks first; the last test is kept in `storage` `lastTest`. **The cost of running in the background** is measured for real (`status.cost`): bytes per measurement × measurements at the background pace, the measuring thread's CPU, bytes written to disk per day. **Names beside ports**: the host reads the process's command line and working folder (PEB, `ReadProcessMemory`), and the page infers the tool (a package in `node_modules`, `python -m`, `-jar`, well-known programs), the project (the folder above `node_modules`, or the working folder), and how it is exposed to the network (`vite --host`…). **Device names**: the name in the router's DNS (`GetNameInfoW`, kept for 10 minutes), or the name the user sets (`storage` `devs`, replacing `seenMacs`); an unknown device keeps the "New" label until it is marked known or named. Remaining: notifications, Assistant, mDNS/Wake-on-LAN |

Testing: the §3.2 state machine with fake ping sequences (gateway down, provider down, slow international, sleep midway) in `svc/netwatch/tests.rs`; hourly aggregation and 30-day trimming; the plugin dev host (`tools/plugin-dev/host-core.mjs`) returns fake `netinfo.*` to run the screen without a real network; measuring the §3.6 budget on a debug build running for a day.

## 7. Settled (2026-11-29)

1. **Ping reference points**: measure, then choose, no assumptions (§3.3). Domestic is the fastest candidate in the Viettel/VNPT/FPT list plus a few domestic sites; international is AWS Singapore, falling back to AWS Tokyo, measured with a TCP 443 handshake; a self-check of the ≥ 15 ms difference; the user can set their own points. One TCP handshake a minute to a public AWS endpoint is negligible traffic for them.
2. **Speed test**: Cloudflare, only on click (§5.3). Ruled out: Ookla (its terms do not let other apps call its servers), M-Lab NDT (publishes results with the tester's IP as open data, against Glyx's rule of exposing nothing about the user), fast.com (non-public API, needs a token taken from the page).
3. **`netinfo` only for plugins shipped with Glyx.** Nobody outside Glyx needs it yet, and once opened it cannot be taken back. Look again when a package really needs it, and then open only `status`, `history` (no processes, ports or devices).
4. **The name stays *Network***, in Vietnamese *Mạng* if the package's `name` accepts `{ en, vi }` like preset names; if not yet, keep *Network*. The package description changes to cover all three sides (Internet, home network, open ports) for the launcher and the Gallery.
