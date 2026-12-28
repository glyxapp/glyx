# Install and uninstall

Glyx ships an NSIS installer, `Glyx_x.y.z_x64-setup.exe`, made by Tauri (`bundle.targets: ["nsis"]`). In-app updates run this same installer (docs/updates.en.md). The Microsoft Store uses a build of the same installer that carries WebView2 along (§3).

## 1. Why a per-user NSIS installer

- `installMode: "currentUser"`: installs into `%LOCALAPPDATA%\Glyx`, writes the registry under HKCU, needs no admin rights. The updater installs over the top in passive mode without a UAC prompt.
- An installer is needed because: Tauri's updater on Windows downloads and runs `setup.exe`; the `glyx://` scheme is registered at install; the built-in `plugins/` and `sdk/` sit next to the exe; WebView2 is downloaded if the computer does not have it; there are shortcuts and an entry in *Installed apps*.
- No MSI: it only helps when a business pushes the app through GPO/Intune, and an MSI installs for the whole computer.
- No portable build: it would not update itself, would not receive `glyx://`, and Claude Code's statusline would break when the user moves the folder.

The user's data is not in the install folder: it is in `%APPDATA%\Glyx` (or the folder chosen in Settings › Folders). Installing over the top and updating both keep the data as it is.

## 2. Installer hooks

`src-tauri/windows/hooks.nsh` (`bundle.windows.nsis.installerHooks`) only decides when things run; the real work is done by the exe (`src-tauri/src/installer.rs`):

| When | Command | Does |
|---|---|---|
| Before uninstalling, unless updating | `glyx --uninstall` | Closes Glyx if it is still running. If Claude Code's statusline is running **this very exe**, removes it and restores the previous statusline (`statusline::disable`), takes out the Claude Code widget's hooks (`claude_hooks::disable`), then writes `claude-statusline-uninstalled.json` to `%APPDATA%\Glyx`. A statusline pointing at another Glyx (a dev build) is left alone. Deletes the mini app shortcuts Glyx put on the desktop (⤓ on the app's tile), because with the exe gone they open nothing (`app_launch::remove_shortcuts`). |
| As above, with *Delete the application data* ticked | `glyx --uninstall --purge` | As above, plus: deletes every `Glyx/*` secret in Credential Manager and the `%APPDATA%\Glyx` folder. A folder the user chose is not deleted, since it may be shared with another computer. |
| After installing (updates included) | `glyx --installed` | If there is a `claude-statusline-uninstalled.json` written within the last hour, turns the statusline and the hooks it took out back on, pointing at the new exe. This file is always deleted. |

The `--installed` step is for running a new installer over an old version and choosing "uninstall the old version first": the uninstaller has then taken the statusline away, so the installer gives it back. The updater does not run the uninstaller, so nothing changes on update.

Tauri's uninstaller does the rest by itself: removes the autostart entry (`HKCU\...\Run\Glyx`), the `glyx://` scheme, the shortcuts, and (when ticked) `%APPDATA%\app.glyx.desktop` and `%LOCALAPPDATA%\app.glyx.desktop` (the WebView2 profile).

### Trying it

In a virtual machine or Windows Sandbox (the installer is per user, so a test install on a real computer replaces the version in use):

1. Install, turn on the Claude Code statusline from the Claude usage widget, uninstall: `~/.claude/settings.json` is back as it was.
2. Install, turn on the statusline, run the installer of another version and choose to uninstall the old one: the statusline is still on, pointing at the new exe.
3. Uninstall with *Delete the application data* ticked: `%APPDATA%\Glyx` and the `Glyx/...` entries in Credential Manager are gone.

The flags can be tried on their own without installing, by pointing `APPDATA` and `CLAUDE_CONFIG_DIR` at a temporary folder. Except `--purge`: Credential Manager belongs to the whole user.

## 3. Microsoft Store

Glyx goes on the Store as a **Win32 (EXE) app**: the Store only keeps a link to the installer, and install and update work as with the build downloaded from GitHub. No MSIX: Tauri has no MSIX target, and running under MSIX would mean turning off the updater, switching autostart to `StartupTask` and changing how Claude Code calls the statusline.

### Already in the repo

- `src-tauri/tauri.microsoftstore.conf.json`: the installer carries the offline WebView2 installer (`webviewInstallMode: offlineInstaller`), because the Store requires an installer that downloads nothing more when run. The file is about 214 MB, against 6.3 MB for the normal build. No updater files are made.
- `release.yml`, step *Microsoft Store installer*: builds this version after the normal one, signs it like the normal one (§4), and attaches it to the same release as `Glyx_x.y.z_x64-store-setup.exe`. `latest.json` still points at the normal build, so a Store install updates itself to the normal build (the same app, lighter).
- A local test build: `npx tauri bundle --bundles nsis --config src-tauri/tauri.release.conf.json --config src-tauri/tauri.microsoftstore.conf.json` (after one `npx tauri build`).
- `publisher` ("Cleon") differs from `productName` ("Glyx"), as Tauri requires for the Store.

### Still pending

1. **Authenticode signing (required).** The Store does not re-sign EXE installers; the installer must be signed with a certificate from a CA in the Microsoft Trusted Root Program, or it is rejected. See §4.
2. **Partner Center account.** Register as an individual developer (free at present), then *Apps and games › New product › EXE or MSI app* and reserve the name "Glyx".
3. **Packages.** For each version: paste the link `https://github.com/glyxapp/glyx/releases/download/vX.Y.Z/Glyx_X.Y.Z_x64-store-setup.exe` (a per-version link whose content does not change), the silent install argument `/S` (upper case), architecture x64, languages en and vi. The link must point to a published release.
4. **Store listing.** Description, at least one screenshot, icon, age rating (the IARC questionnaire), a public privacy policy link (PRIVACY.md on glyx.org), a support page (glyx.org or GitHub Issues).
5. **Notes for the reviewers** (*Notes for certification*): Glyx
   - counts keystrokes system-wide (the `keys` widget, counting presses only, recording no keys);
   - reads Claude Code's and Codex's OAuth tokens on the computer to show usage, and edits `~/.claude/settings.json` when the user turns on the statusline (asking first, with a backup);
   - installs widget sources (HTML/JS running in a sandbox) from glyx.org, `glyx://` links or `.zip` files, asking and showing the SHA-256 before installing;
   - updates itself from GitHub Releases, with a signature check.

Partner Center's requirements change over time; read the *Microsoft Store Policies* again before submitting.

## 4. Authenticode signing

`tauri.release.conf.json` sets `bundle.windows.signCommand` to `src-tauri/windows/sign.ps1`. Tauri calls this script for each file: `glyx.exe`, NSIS's plugin DLLs, the uninstaller and `setup.exe`, before making the updater signature (so the `.sig` matches the signed file). The script picks how to sign from the `GLYX_SIGN` variable:

| `GLYX_SIGN` | Does |
|---|---|
| not set | Leaves the files as they are, unsigned (a local build, or a release before there is a certificate) |
| `signtool` | `signtool sign /sha1 $GLYX_SIGN_THUMBPRINT /fd sha256 /tr $GLYX_SIGN_TIMESTAMP`: the certificate must be in `Cert:\CurrentUser\My` (a USB token, or a cloud key such as Certum SimplySign when signed in) |
| `log` | Only prints the names of the files it would sign, to check the hook |

In `release.yml` these three variables come from the repo's *Settings › Secrets and variables › Actions › Variables*.

Since 2023, signing keys must live in hardware (a token, an HSM or a cloud service) and can no longer be exported to a `.pfx` file. So a GitHub Actions runner cannot sign by itself unless the provider offers remote signing.

### Choosing a provider (looked up on 2026-11-04; check again before signing up)

| | Cost | Name shown at install | Signing in CI | Notes |
|---|---|---|---|---|
| **SignPath Foundation** | Free for open-source projects (OSI licence, public repo, MFA for every member) | "SignPath Foundation" | Yes, through SignPath's GitHub Action | Signs by uploading the whole artifact to SignPath, not by calling per file. The flow has to change: `tauri build --no-bundle`, sign `glyx.exe`, `tauri bundle`, sign `setup.exe`, then remake the `.sig` (`tauri signer sign`) and `latest.json`. The uninstaller inside setup.exe cannot be signed. SignPath must be credited on the download page. |
| **Certum Open Source (SimplySign)** | About €49–69 for the first year | "Open Source Developer, <real name>" | Hard: SimplySign needs a desktop app and an OTP code | Best fit with `GLYX_SIGN=signtool` when building the release on one's own computer. Certificate lifetimes were shortened from 03/2026. |
| OV certificate with cloud signing (e.g. SSL.com eSigner) | About $150–300/year | Real name (individual) or company name | Yes, per file with a command-line tool | Needs one more branch in `sign.ps1`. |
| Azure Artifact Signing | Cheap | | | Individuals only in the US and Canada, organisations in the US, Canada, EU, UK: not usable. |

SmartScreen may still warn with a new OV certificate until the signed build has enough downloads; the certificate only removes the "Unknown publisher" line right away.

## 5. Checking a download

From the release after 1.9.6, each release also has `SHA256SUMS`, and GitHub signs an attestation (build provenance) saying that those files came out of the `release.yml` workflow at the tag's own commit. With the [GitHub CLI](https://cli.github.com):

```powershell
gh attestation verify Glyx_x.y.z_x64-setup.exe --repo glyxapp/glyx
```

The attestation does not replace an Authenticode signature: SmartScreen does not read it. The `provenance` job is apart from the build job, because the build runs third-party code and must not be able to sign; it downloads the files from the draft, checks them against the checksums the build job worked out, and only then signs.
