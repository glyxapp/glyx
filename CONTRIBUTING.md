# Contributing to Glyx

Thanks for wanting to help. Glyx is young and run by one person, so a short note first saves us both time.

## Before you start

- **A bug:** open an issue with the *Bug report* form. Say what you did, what you saw, your Windows version and Glyx's version (*Settings › About*), and attach the end of `%LOCALAPPDATA%\app.glyx.desktop\logs\glyx.log` if it has errors.
- **A security problem:** do not open an issue. See [SECURITY.md](SECURITY.md).
- **A new widget, mini app or skin:** it can live in its own package, installed from a link or a file, with no change to Glyx itself. See *Write a widget* in the [README](README.md#write-a-widget) and [docs/sdk-kit.en.md](docs/sdk-kit.en.md). Open an issue with the *Idea* form if it should come with Glyx.
- **A larger change to Glyx:** open an issue first and say what you have in mind, so we can agree on the shape before you write it.

Small fixes (a typo, a wrong word, an obvious bug) can go straight to a pull request.

## Set up

You need Windows 10 or 11, [Rust](https://rustup.rs) (rustup installs the version in `src-tauri/rust-toolchain.toml`), [Node.js](https://nodejs.org) 22+ and the WebView2 runtime (part of Windows 11).

```bash
npm install
npm run dev      # Glyx with hot reload of the shell
```

`npm run dev` relinks `glyx.exe`, so quit any Glyx that is running first (right-click its tray icon, *Quit*).

To work on one widget without Glyx, run it in a browser with the real SDK and a fake host:

```bash
node tools/plugin-dev/server.mjs plugins/glyx.clock 5170
```

Where code goes and how it is named: [docs/code-structure.en.md](docs/code-structure.en.md). The design, the security model (§12) and the performance budget (§14): [docs/DESIGN.en.md](docs/DESIGN.en.md).

## Check your change

Run what CI runs (`.github/workflows/ci.yml`) before you open a pull request:

```bash
npm test                                   # shell, SDK and built-in widgets
node tools/vocab/build.mjs --check         # if you touched Vocabulary's word lists
cd src-tauri
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
```

For a change to how the app behaves, also try it in the real app. `node tools/smoke/app-smoke.mjs` starts a debug build on a folder of its own (your dashboard is never touched) and walks through the dashboard, Settings and the panels; build it first with `cargo build` in `src-tauri`.

## Pull requests

- Open them against `dev`, the default branch. `main` is what is released and only takes `dev` once it is checked.
- One change per pull request, with tests for what it fixes or adds.
- Keep to what is there: the code's style, its names, the shared controls of `sdk/glyx-sdk.css` and the skins' tokens rather than new colours.
- What a user sees goes into [CHANGELOG.md](CHANGELOG.md), under the next version, written for people installing Glyx.
- Text the user reads is in English and Vietnamese. Add both, or say in the pull request which one is missing.
- Design documents in `docs/` are written in Vietnamese with an English copy beside them (`name.en.md`). Change both, or say which one you could not.
- A new request to the network, a new file read or written, or a new permission goes into [PRIVACY.md](PRIVACY.md).

By opening a pull request you agree that your contribution is licensed under the [MIT License](LICENSE), as the rest of Glyx is.

## Conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
