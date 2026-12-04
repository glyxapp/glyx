# Linux and macOS

Notes for later (2026-11-03). Not yet test-built on Linux/macOS; what follows comes from reading the source code. Mark `[x]` when done, with the commit next to it.

## Current state

Tauri 2 and every plugin in use (tray, autostart, global-shortcut, updater, deep-link, notification, dialog, opener, single-instance) run on all three systems. Windows-only code (the `windows` crate, `webview2-com`) sits behind `#[cfg(windows)]` and always has a `#[cfg(not(windows))]` branch, so `cargo build` should in theory pass. Plugin URLs are already split by webview (`bridge.rs` `layout_get` and `lab_open`: `plugin://localhost` outside Windows). The home path already falls back from `USERPROFILE` → `HOME`.

It runs, but with features missing: the `not(windows)` branches are only stubs for now.

## A. To build and release

- [ ] **A1. Bundle targets.** `tauri.conf.json` has only `nsis`. Add `deb`, `appimage` (maybe `rpm`) for Linux; `app`, `dmg` for macOS.
- [ ] **A2. CI.** `ci.yml` and `release.yml` run only on `windows-latest`. Add a matrix with `ubuntu-22.04` (installing `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`) and `macos-latest` (universal: `aarch64` + `x86_64`).
- [ ] **A3. Updater.** `latest.json` must also have `linux-x86_64`, `darwin-aarch64`, `darwin-x86_64`.
- [ ] **A4. macOS signing.** Needs an Apple Developer ID, signing and notarizing; without it Gatekeeper blocks the app.
- [ ] **A5. Data location.** `locations.rs` `default_dir` takes `%APPDATA%`; check that the fallback branch gives `~/.config/Glyx` (Linux) and `~/Library/Application Support/Glyx` (macOS). The path of Claude Code's statusline also depends on this.
- [ ] **A6. Clippy/tests on all three systems**: unused imports and variables in `not(windows)` branches easily break `-D warnings`.

## B. Features that are stubs

| | Feature | Windows uses | Linux / macOS should use | Effort |
|---|---|---|---|---|
| - [ ] B1 | Storing secrets (`svc/secret.rs`, `mod store`, `not(windows)` branch) | Credential Manager | the `keyring` crate (Secret Service / Keychain) | small |
| - [ ] B2 | Clipboard (`svc/clipboard.rs` `write_text`) | Win32 clipboard | `tauri-plugin-clipboard-manager` or `arboard` | small |
| - [ ] B3 | Light/dark theme (`label.rs` `uses_light_theme`) | registry | Tauri's `Window::theme()`; on Linux the `org.freedesktop.appearance` portal | small |
| - [ ] B4 | **Claude usage on macOS** | `~/.claude/.credentials.json` | Claude Code on Mac stores the token in the Keychain (entry `Claude Code-credentials`); read it with `security find-generic-password` or `keyring`. Almost certainly broken now | small |
| - [ ] B5 | Text in the tray icon (`label.rs` `draw_icon`) | GDI draws the icon | Draw RGBA in pure Rust (e.g. `tiny-skia` + an embedded font) then `set_icon`, shared by all three systems. macOS also has `set_title` (text next to the icon in the menu bar) | medium |
| - [ ] B6 | Taskbar progress bar | `ProgressBarState` | Tauri supports it on macOS (Dock) and Linux (Unity launcher, only some DEs) | small |
| - [ ] B7 | Keystroke counting (`svc/keys.rs`) | Raw Input | macOS: `CGEventTap`, needs the Input Monitoring permission. X11: XInput2/XRecord. Wayland: no legitimate way (other than reading `/dev/input`, which needs the `input` group); leave it off | medium–large |
| - [ ] B8 | Reducing memory when hidden (`window.rs` `tune_webview`) | WebView2 MemoryUsageTargetLevel | No equivalent; skip | – |
| - [ ] B9 | Overlay pills (`overlay/mod.rs`) | GDI + layered window | See section C | large |

## C. Overlay pills outside Windows

Doable, except GNOME on Wayland.

A pill needs four things: a borderless, transparent window; always above other apps; positioning itself (drag, snap to screen edges, remember its place); turning click-through on and off.

| System | Possible | How |
|---|---|---|
| **macOS** | Yes, fully | A borderless `NSPanel`, `level = .floating` (or `.statusBar`), `collectionBehavior = canJoinAllSpaces \| fullScreenAuxiliary` to show on every Space and next to full-screen apps, `ignoresMouseEvents` for click-through, drawn with Core Graphics / `CATextLayer`. Use the `objc2-app-kit` crate. |
| **Linux X11** | Yes, fully | An ARGB window (32-bit visual), `_NET_WM_WINDOW_TYPE_DOCK` or `_NET_WM_STATE_ABOVE` + `SKIP_TASKBAR`, its own coordinates, click-through with an empty XShape input region. Use `x11rb`, draw with `tiny-skia`. |
| **Wayland, KDE / Sway / Hyprland / niri…** | Yes | Ordinary Wayland apps may not position themselves or stay on top. The `wlr-layer-shell` protocol is needed (the `overlay` layer, anchored to an edge + margin); click-through with an empty input region. Drag and drop has to recompute the margin itself. The `smithay-client-toolkit` crate. |
| **Wayland, GNOME** | No | Mutter does not support layer-shell, and does not let apps position themselves or stay always on top. The only ways left are writing a dedicated GNOME Shell extension, or running the app under XWayland (`GDK_BACKEND=x11`) to use the X11 branch: works, but may be off when the screen is scaled. |

Approach:
- Move pill drawing (text, color by `Level`, blinking) from GDI to `tiny-skia`, making one RGBA bitmap shared by every platform; each system keeps only the window part.
- Do not use a Tauri/WebView window for pills: each pill would become a WebView, against the goal "as light as a tray icon" (DESIGN §13.1).
- Order: macOS → X11 → layer-shell. On GNOME Wayland, hide the pills option and state the reason in Settings.

## Suggested order

1. A1–A3, A5, A6: Linux runs, CI is green (about a day).
2. B1–B4, B6: cheap, widely shared.
3. B5: a tray icon with text, sharing a renderer with C.
4. A4 + a macOS release.
5. C, then B7.
