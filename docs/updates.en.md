# App updates

Glyx checks for new versions itself and installs one when the user clicks *Update & restart*. This uses `tauri-plugin-updater`; releases are on the GitHub Releases of `glyxapp/glyx`.

## 1. How it works

```
Glyx (Rust, updater.rs)
  ├─ GET https://github.com/glyxapp/glyx/releases/latest/download/latest.json
  │     { version, notes, platforms: { windows-x86_64: { url, signature } } }
  ├─ version newer than the running one → event glyx:update { state: "available", version, notes }
  └─ Update & restart → download the NSIS installer → check the signature with pubkey → run the installer (passive)
        → the installer closes Glyx, installs over it, opens it again
```

- Every request goes from Rust, so the shell needs no extra IPC permission and the CSP stays as it is.
- Automatic check: first 30 seconds after opening, then at most once every 6 hours. The loop wakes every hour and compares against real time, so a computer that slept overnight still checks when it wakes. It never installs by itself.
- Turning off the automatic check: Settings > About & updates > *Check automatically*. Stored in `state/prefs.json` (`autoUpdateCheck`), not in `glyx.yml`, because it is each computer's own choice (settings.en.md §2).
- Manual check: Settings > About & updates > *Check now*, or tray menu > *Check for updates*.
- When there is a new version, a bar under the title bar shows *Glyx x.y.z is available* with an install button. Closed with ✕, that version does not show again in this session.
- The widgets and mini apps the user installed are checked on the same schedule and switch, on a clock of their own (a *Check now* of Glyx's does not put theirs off): only the Gallery's catalogs are read again, no package is downloaded. See [catalogs.en.md §8](catalogs.en.md).

### IPC commands

| Command | In | Out |
|---|---|---|
| `update_status` | — | `Status` |
| `update_check` | — | `Status` after the check finishes |
| `update_install` | — | does not return on success (the app quits to install); errors `BUSY` / `NO_UPDATE` / `INTERNAL` |
| `update_auto_check` | `{ enable: bool \| null }` | `bool` |

`Status` = `{ current, state, version, notes, downloaded, total, lastCheck, error, autoCheck }`, with `state` one of `idle | checking | available | downloading | installing | error`. Every change is sent through the `glyx:update` event. A check started from the tray also sends `glyx:update-checked`, so the shell reports even when there is nothing new.

## 2. One-time setup

1. Create the key pair that signs updates:

   ```bash
   npx tauri signer generate -w ~/.tauri/glyx.key
   ```

2. Paste the content of `~/.tauri/glyx.key.pub` into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, in place of `REPLACE_WITH_UPDATER_PUBLIC_KEY`. The release workflow stops if this placeholder is still there.
3. Add to GitHub > Settings > Secrets and variables > Actions:
   - `TAURI_SIGNING_PRIVATE_KEY`: the content of `~/.tauri/glyx.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password set when creating the key

> Keep the private key safe and back it up. If the key is lost, no installed copy will ever receive an update again; users have to download the new version by hand.

This key also signs the gallery catalog on glyx.org (`catalog/catalog.json.sig`, `src-tauri/src/catalog.rs`): the app checks the signature with that same `plugins.updater.pubkey`, then compares a downloaded widget source package with the sha256 the catalog records. In the website repo, `python tools/build.py` re-signs the catalog whenever it changes, with `TAURI_SIGNING_PRIVATE_KEY_PATH` (or `TAURI_SIGNING_PRIVATE_KEY`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in the environment. With an unsigned or wrongly signed catalog the gallery still works, but every package installed is "unverified".

Without the key's password at hand, `python tools/publish.py` in the website repo does it all on GitHub with the secrets of this repository: it builds the catalog, pushes it to a branch of its own, runs *Actions › Sign catalog* (`.github/workflows/sign-catalog.yml`) on that commit, takes the signature only when the run signed that very `catalog.json` and it matches `plugins.updater.pubkey` (`tools/sign-from-ci.py`), then pushes the catalog and its signature to main together, so glyx.org never serves one without the other. What the catalog is built from has to be committed first.

This key is not an Authenticode code-signing certificate. Without Authenticode, Windows SmartScreen still warns at the first install, but the updater works normally.

## 3. Releasing a version

Work goes to the `dev` branch (the default branch; pull requests and Dependabot's land there too). `main` is what is released: it only takes `dev`, as a fast-forward, once CI passed on that commit, and a ruleset refuses anything else on it (a commit CI has not passed, a force-push, deleting it).

1. On `dev`, raise the version in all three places: `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json`. Write the `## [x.y.z] - <date>` section in `CHANGELOG.md`: the workflow takes exactly that section as the release notes, and stops if it is missing.
2. Commit and push `dev`, and wait for CI to pass on it. Then take it to `main` and tag there:

   ```bash
   git push origin dev:main
   git tag v0.2.0 origin/main
   git push origin v0.2.0
   ```

   The release workflow stops on a tag whose commit `main` does not have.

3. The `.github/workflows/release.yml` workflow builds the installer with `--config src-tauri/tauri.release.conf.json` (turning on `createUpdaterArtifacts`), signs the files, then creates a **draft Release** holding `Glyx_x.y.z_x64-setup.exe`, the `.sig` file and `latest.json`, along with the Microsoft Store build `Glyx_x.y.z_x64-store-setup.exe` (docs/install.en.md §3). If the `GLYX_SIGN` variable is set, the files are Authenticode-signed first (docs/install.en.md §4).
4. Read the draft release again (the release notes come from CHANGELOG), then click *Publish*. The path `releases/latest/download/latest.json` points only to a published release that is not a pre-release, so installed copies receive the update only from this point.

`npm run build` on a local computer does not turn on `createUpdaterArtifacts`, so it still builds without the private key.

## 4. Testing the update flow

1. Build and install version `1.0.0` with `npx tauri build --config src-tauri/tauri.release.conf.json`, with `TAURI_SIGNING_PRIVATE_KEY` set in the environment before building.
2. Release `1.0.1` as in §3. If you do not want anyone to receive it yet, point `endpoints` at a `latest.json` of your own for the moment.
3. Open version `1.0.0`, choose *Check now* then *Update & restart*. Check that Glyx closes, reopens by itself with `1.0.1` after installing, and that `glyx.yml`, `state/`, `data/` are all intact.

## 5. Notes

- The installer overwrites the install folder, which holds the built-in `plugins/` and `sdk/`. Anything of the user's must be in `%APPDATA%\Glyx\` (config, `state/`, `data/`, `plugins/` of the Advanced edition).
- Two editions: only Advanced is released at present (the default feature in `Cargo.toml`). When Minimal is released too, each edition needs its own `latest.json` (different endpoints, chosen by feature at build time). Otherwise a Minimal install would be updated to Advanced, or the other way round.
- The release repo must be public. With a private repo, the app cannot download release files without a token.
- Cost: the plugin, GitHub Releases and Actions (public repo) are all free. The only thing that may cost money is an Authenticode certificate, and it is optional.

## 6. Going back

`rollback.rs` covers a new version that installs and then does not start.

- Just before installing, Glyx writes `update.json` (from which version, to which) and keeps the installer it downloaded, its signature already checked, in `%LOCALAPPDATA%\app.glyx.desktop\updates\`. Only the installers of the running version and of the one about to be installed are kept.
- The new version counts each of its starts. Once its dashboard has been up for 10 seconds it counts as working, and the counting stops.
- At the third start in a row after two that never got that far, a Windows message box comes before anything else and asks whether to go back to the version before. Yes runs the kept installer (only if its SHA-256 still matches); with none kept, it opens that version's download page. No tries again, and it asks again after two more failures.
- The automatic check does not offer the abandoned version again. *Check now* still finds it.

Limits:
- The first update made with this has no installer of the running version yet, so the box can only open the download page.
- An exe Windows cannot load at all counts nothing.
- Data does not go back: the old version reads `glyx.yml` and `data/` as the new one left them.
