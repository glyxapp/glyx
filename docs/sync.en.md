# Sync between computers

*[Tiếng Việt](sync.md) is the original. This translation was made on 2026-11-30; when the two differ, the Vietnamese one holds, and a change to one goes into the other in the same commit.*

> Status: **The minimum version is done** (2026-11-30; §16 records what was done, where it differs from the design, and what remains); the part before §16 is the target design, revision 3. Revision 2: the account is the main path; adding a computer does not need both computers on at once (§4.4); device management (§5); shared data, each computer's own data (§6). Revision 3, after a review of revision 2: fixes six gaps (the erase command from the web §5.3 and §5.5, collections §6.7, the comments of `glyx.yml` §6.4, the order of lists §7.9, writing many keys at once §7.10, how long notes of deleted items are kept §7.6); adds identifying a computer (§5.6, §5.7), hardening security (§4.7), bandwidth (§7.11), reliability (§7.12); and settles a **minimum version** (§14.1). §15 holds the questions still to settle. · Builds on [widget-data.md](widget-data.md) §5.3.9 (two computers on one folder), §9.4 (merge rules) and [data-safety.md](data-safety.md) §4 (sealing), §10 (deleted items, the clock of a key).

Today two computers share data by putting Glyx's folder in OneDrive, Dropbox or Syncthing. The store already picks up files changed from outside and merges them item by item, deletes included. This document designs **Glyx's own sync service**: the host pushes and pulls each key itself, with end-to-end encryption, an account and a device list, through a small server anyone can run themselves.

## 1. Why it is needed, when a synced folder already exists

| Putting the folder in OneDrive | Consequence |
|---|---|
| The whole data folder goes along, including each computer's own files in `state\` (keystroke counts, pill position, wallpaper, network incident log, backup index) | the two computers overwrite each other in the files that are not merged |
| No notion of "this data belongs to this computer only": either everything is shared, or nothing | personal finances end up on the office computer; the token counts of the two computers overwrite each other |
| The sync client knows nothing about `rev`: when two computers write one file, it leaves a *conflict copy* | Glyx has to recognise each sync client's file names to merge them back (`disk/look.rs`) |
| Data sits in the clear on a third party's server, except state declared `sealed` | the user has to trust the provider |
| No list of computers; a lost computer cannot be cut off | no control |
| A sync client has to be installed and signed in on both computers | not usable on an office computer that bans personal OneDrive |

## 2. Goals and non-goals

**Goals**

1. **The account is the main path**, and it gives more than keeping a code for you (§4.2). **It works without an account too** (§4.3), with the same engine and the same server.
2. **Adding a computer does not need both computers on at once.** Daytime at the office, evening at home: sign in, or use an *invite code* that lives for several days (§4.4).
3. **Real device management**: each computer has its own identity and keys, can be seen, renamed and **removed** (access cut at once and keys changed), even from a browser when no computer is at hand (§5).
4. **Shared data and each computer's own data** are part of the model, not an exception: shared by every computer, per computer but visible to the other computers, or only on this computer; the user chooses, per computer, which computer gets what (§6).
5. **End-to-end encryption.** The server sees only encrypted blocks and hashed names; a computer not invited into a *space* cannot read that space, cryptographically, even on the same account.
6. **The server can be self-hosted**, as a single executable or a Docker image, with every feature, accounts included.
7. **Near real time**, survives losing the network, reuses the existing merge rules; a plugin does nothing for its data to go along.

**Non-goals (first phase)**

- Sharing a space with **other people** (a family sharing one to-do list). The key model in §4.5 does not prevent it; the interface and permissions are not designed yet.
- Collaborative editing at the same time, character by character. Notes still merge three-way by line, as today.
- A phone app. The account's web console (§5.5) only manages devices; it does not read data.

## 3. Overview

The core is a **host service** (`svc/sync/`), not a mini app: a plugin sees only its own data; merging has to run under each plugin's lock with `rev`, `@at`, `@meta.gone`; sync has to live through the window being hidden, through Quit, through shutdown; and keys have to be in Credential Manager.

```
  plugin page ──state.*──► svc/storage ──saved keys' groups────► svc/sync ──encrypt with the space's key─────┐
                              ▲                                     ▲                                        ▼
        glyx:state by:"sync" ─┤ apply remote groups (outside.rs)    │ class, what each computer gets (§6)  Transport
                              └─────────────── pull ◄───────────────┴──────────────────────────────────────┤
                                                                                                           ▼
   account · devices · invite codes · keyrings · version history ◄──────────────── glyx-sync server (can be self-hosted)
                                                                              (or: folder, WebDAV; no account)
```

| Part | Where |
|---|---|
| Engine: push queue, pull loop, index, merge, fuse | `src-tauri/src/svc/sync/` |
| Identity: account, devices, spaces, keys | `svc/sync/identity.rs`, `keys.rs`; private keys in Credential Manager |
| Transport | `svc/sync/transport/` behind a trait (§8) |
| Server and web console | `src-tauri/crates/sync-server/` (same workspace, same license) |
| Interface | *Settings › Sync* (`src/sync-settings.js`), *Devices*, per-computer choices |
| The plugin side | manifest `sync`, SDK `devices`, `merge`, `by: "sync"` (§11) |

## 4. Accounts, devices, spaces

### 4.1 Three concepts

- **Account**: one person. An email and a password, or a username on a self-hosted server.
- **Device**: one Glyx install. It has an id, a name, a key pair of its own that never leaves the computer, and a server access token that can be revoked.
- **Space**: a set of data that travels together, with **its own key**. Each device is a member of some spaces. By default there is only one, *Everything*, and every computer is in it. Add *Personal* with only the home computer as a member, and the office computer does not download, and cannot decrypt, what belongs to it (§6.3).

### 4.2 What an account gives

| | Why it needs an account |
|---|---|
| **Add a computer by signing in**, with nothing to carry over | the root key is kept for you, wrapped with the password (§4.5) |
| **Manage devices from a browser**: see the list, remove a lost computer when no computer is at hand | it needs an identity outside the computers |
| **Email alerts** when a new computer joins, when a computer is removed | |
| **Version history**: the server keeps earlier versions of each block (30 days); get yesterday's note back from any computer | a quota per person |
| **Backup off the computer**: the daily data snapshot (data-safety.md §2) is pushed up, kept as 7 days, 4 weeks, 6 months | a quota per person |
| **Several spaces**, and later inviting other people into a space | it needs to know who is who |
| **Change server, change plan** without pairing the computers again | |

The server never has a password, a key or data in the clear. What it knows: the email, the device list (computer names encrypted), the size and time of the blocks, IP addresses.

### 4.3 Without an account

An **anonymous group**: the same model of devices and spaces, no email. Its root is the *recovery key* (§4.5), shown once at creation. Lost: the web console, email alerts, and the "forgot everything, still get back in with the password" path. Still there: sync, the device list in the app, removing computers, invite codes, version history if the server turns it on. An anonymous group **can be upgraded to an account** later without syncing again.

Transports without a server (folder, WebDAV) run only in this mode (§8).

### 4.4 Adding a computer

Three ways, none of which needs the other computer to be on:

| Way | What to bring | How long it lives | When to use it |
|---|---|---|---|
| **Sign in** | email, password, and a 6-digit code sent to the email | always | there is an account |
| **Invite code** | 14 characters, for example `K7QF-M9XW-3HT8-4C` | **7 days** (choose 1, 7 or 30 days), single use | no account; or not wanting to type the password on an unfamiliar computer |
| **Recovery key** | 26 characters or a saved file | forever | every computer lost, password forgotten |

**The "morning at the office, evening at home" scenario.** At the office: *Settings › Sync › Devices › Add a computer* → choose the spaces the new computer may join → Glyx shows the invite code and its expiry. Back home in the evening: *Join* → type the code → preview what will be merged (§7.6) → done. It does not matter that the office computer is already off: the invite code is a block on the server, not a session between two computers.

How an invite code works: the computer that makes it generates a random code `c` (64 bits). From `c` come a *name* (for the server to look it up by) and, through PBKDF2 with 600,000 rounds, a *wrapping key*. It pushes up a block: the keys of the chosen spaces and an enrolment ticket, all wrapped with that key, with an expiry and a use count. The new computer types `c`, downloads the block by name, opens it, and enrols itself. The server deletes the block after it is used, and limits wrong guesses per IP address. Someone who gets the server's whole store still has to try 2^64 codes, at 600,000 rounds each.

An unexpired invite code shows in the device list as a *Waiting* row, and can be cancelled.

### 4.5 Keys

```
password ──Argon2id─► login key (the server keeps a hash)
                └──► wrapping key ──open──► ACCOUNT KEY (AK) ──open──► key of each space (SK_s, per generation e)
recovery key ───────────────────────open──► AK                             │
invite code ───────────────────────────────────────────────────open────────┤ (only the chosen spaces)
device's private key ──────────────────────────────────────────open────────┘ (only the spaces it is a member of)
                                                                           ▼
                                                  SK_s ──HKDF──► block encryption key, block name hashing key
```

- **Device key**: generated on the computer at enrolment; the private key is in Credential Manager (`Glyx/@host/@sync/device`), the public key on the server. Two pairs: X25519 to receive the space keys wrapped to it, Ed25519 to **sign every call** to the server (§5.6). This is the computer's identity; no hardware fingerprint goes into it.
- **Space key** `SK_s`: 256 random bits, with a *generation* (raised each time a member is removed, §5.3). The space's *keyring*, a block on the server, holds the `SK_s` of each generation still needed, wrapped separately to the public key of **each member device**.
- **Account key** `AK`: opens every space. It sits on the server under two wrappings (password, recovery key) and **no device holds it**: at sign-in, `AK` is opened in memory, used to wrap the chosen `SK`s to this computer's key, then dropped. So the office computer, even on the same account, has no path to the *Personal* space if that space was not chosen at its enrolment.
- **Recovery key**: 128 random bits, shown once when the account or group is created (26 characters, printable, can be saved as a file, as `svc/seal.rs` already does). For an anonymous group it is the only root.
- **The computer's data key** (data-safety.md §4.1, for `sealed` state on disk) goes with the *Everything* space: a computer that joins later receives that key; a computer that already has its own key reseals its files once, with a safety backup first.

The cryptographic primitives come from `ring`, already in the dependency tree through `rustls`: X25519, Ed25519, HKDF-SHA256, ChaCha20-Poly1305 for blocks (faster than the vault's HMAC stream on blocks of several MB), PBKDF2 for invite codes (64 random bits are enough already; the slow function only adds cost). **The account password uses Argon2id** (the `argon2` crate, 64 MB of memory, parameters stored with the wrapped key so they can be raised later): `AK` wrapped with the password sits on the server, so the password is the only thing in this system that can be guessed offline when the server's store leaks, and PBKDF2 is much cheaper on a GPU. No new cryptography is written.

### 4.6 Changing and forgetting the password

- **Changing the password** (knowing the old password, or from a signed-in computer that has the recovery key): wrap `AK` again. No data block has to be encrypted again.
- **Forgotten password**: an email can reset the **sign-in**, not the **key**. The recovery key is needed to open `AK` and wrap it again. With neither, the computers already in keep syncing normally (they have their own `SK`s), but no computer can be added by signing in until one computer creates a new `AK` and puts the `SK`s it holds into it. A space whose key no computer still holds is lost: that is the price of end-to-end encryption, and the account creation screen has to say so plainly before it lets the user go on.

### 4.7 Hardening sign-in

- **No password.** An account can sign in with a passkey (WebAuthn), which on Windows is Windows Hello. The passkey's PRF extension gives a stable secret per passkey, used as a third *wrapping key* for `AK` beside the password and the recovery key: there is nothing to forget, and no fake page can trick it out of the user. The password stays the default path in the first phase; the passkey is one more wrapping and does not change the model.
- **Second step.** A code by email is the default. TOTP is optional, with a reminder: do not keep the TOTP code of the Glyx account itself only in Glyx's Authenticator on one computer.
- **Approving new computers, per space.** A space can set *New computers need approval*: a computer that signs in with the right password still does not receive that space's key until a member computer approves it. Approval does not need both computers at once (the member computer wraps the key to the new computer's public key the next time it opens), but it waits until then, so it is off by default for *Everything* and an option for sensitive spaces. With it, a leaked password no longer means everything leaks.

### 4.8 Signing in with a provider, beside the password

A server may let the account page sign in with a provider: GitHub, Google, or any OpenID Connect provider its owner sets up (`GLYX_SSO_*`, the server's README). It is off unless set up, and it changes neither the keys nor Glyx:

- **The password stays the account's key.** It wraps the group's root (§4.5), and a provider gives no secret that could. An account made through a provider on the page sets a password there too; Glyx signs in with the login and that password, as with any account. A provider cannot reset a forgotten password: the recovery key does, in Glyx (§4.6).
- **A provider's session is the page's only.** It shows the account and removes a computer (§5.5), and signs out. It does not make a group, let a computer in by the login, change the password, the second step or the email: those still take the password. So someone who takes over the provider's account sees the computers and can remove one, and reads nothing.
- **The second step is asked as for the password.** An account with an authenticator is asked its code after the provider, too.
- **What the server keeps:** the provider's id, its issuer, the person's `sub` there and the verified email it gave (shown on the page). No token of the provider. The server trades the code for the ID token itself (authorization code with PKCE, its own secret, over TLS) and checks its issuer, audience, time and nonce; with GitHub, which has no ID token, it asks GitHub's API with the access token it got and keeps the numeric id, which a renamed login keeps.
- An account connects a provider on the page (*Sign-in on this page › Connect*), and disconnects one, after a sign-in **with the password** of the last ten minutes (`PASSWORD_NEEDED` for a session a provider made: whoever holds that provider's account alone could else connect one of their own, and stay after the first is disconnected); one person connects to one account.
- **A sign-in belongs to the browser it began in.** As the browser leaves for the provider the server gives it a cookie (`glyx_sso`: HttpOnly, SameSite=Lax, ten minutes; Secure when the server's address is HTTPS); the way back, and the ticket the page then takes up, are that browser's alone. A ticket passed on in a link (`/#sso=…`) is, in any other browser, a sign-in that has run out.

## 5. Device management

### 5.1 A device

| Field | Notes |
|---|---|
| `id` | 128 random bits, generated at enrolment; also the computer id of the backup index (`state\backups.json`) from then on |
| Name | the Windows computer name by default, can be changed; encrypted on the server |
| Public keys | the two keys of §4.5; the server only accepts calls signed by a computer that has not been removed |
| Machine mark | a keyed hash of a few hardware signals, only as a hint (§5.6) |
| Joined by | sign-in, invite code (made by which computer), recovery key; when |
| Member of | the spaces |
| Last seen, Glyx version, how many blocks not yet received | to know whether the other computer has the new version yet |
| State | *active*, *paused* (stopped itself), *removed*, *wipe pending* |

### 5.2 In the app: *Settings › Sync › Devices*

```
┌─ Devices ──────────────────────────────────────────────────────────────────────────┐
│ ● HOME-PC (this computer)     Everything, Personal     up to date          [Rename]│
│ ● OFFICE-LAPTOP               Everything               2 h ago · 3 behind    [⋯]   │
│ ○ Waiting: invite K7QF-····   Everything               expires in 6 days   [Cancel]│
│                                                                  [Add a computer…] │
└────────────────────────────────────────────────────────────────────────────────────┘
   ⋯ : Rename · Change what it gets… · This computer replaces it… · Remove… · Remove and erase…
```

### 5.3 Removing a computer

*Remove* does three things, in order:

1. **The server stops accepting the signature** of that computer at once: it can no longer download anything, not even ciphertext.
2. **Moves to a new key generation** in every space that computer is a member of: the computer doing the removal generates a new-generation `SK`, wraps it to the remaining members, and pushes the new keyring. From then on every block is written with the new key. Old blocks are encrypted again gradually in the background (the removed computer already had them in the clear, so there is no hurry).
   **Who "the remaining members" are** (2026-12-16): the server lists the computers, and could list one of its own. Each generation in the keyring marks its members (`members`: for each computer, an HMAC with that generation's key of its id and X25519 public key, `crypto::member_tag`), which only a holder of the key can make: the first computer marks itself when it makes the group, a computer that comes in marks itself as it comes in (and at its first look if that mark did not reach the server), and the computer that moves the key on marks every computer it wraps the new generation to. The new generation is wrapped only to the computers the newest generation the mover holds marks; one the server lists that nobody marked gets nothing, nor does a removed computer the server would list again (its mark is in a generation before). A keyring from before marks is taken as it is once, by a computer that was a member before marks (its state file says nothing of `marked`): the first such computer to look marks itself and the computers listed then; after that (`marked`, kept with the membership) a keyring without marks wraps the new generation to the mover alone. A computer that comes in marks itself alone, whatever keyring the server shows it (2026-12-22, §16.8). An invite also carries the group's root public key, which a computer coming in by it checks against the one the server gives (`client.rs` `enroll`). Making or changing a space offers only the marked computers (`client.rs` `marked_of`, `service/spaces.rs` `publics`).

   **In a folder** (2026-12-16) anyone who can write to it can write its files, so the same is asked of them: a removal mark `r/<device>.json` is a member's word only with `tags`, one per generation the remover held (`crypto::removal_tag` of the computer's id, when, and whether to erase), checked with a generation the reader holds (`member.rs` `removal`). A removed computer stops, and erases, only on such a mark (`FolderLine::still_in`, `erase_asked`). A mark without tags (as a Glyx before wrote it), or a record's `removed`, counts only for a computer neither tagged now nor ever known on this computer as a member, so taking a member's tag off and marking it takes nobody out. A new root in `glyx-sync.json` (the group's code changed, `new_code`) is taken only with `root_tag` (`crypto::root_tag` with the generation `root_epoch` names); otherwise the next generation stays wrapped to the root this computer knows. A folder invite carries the root too, checked against the group's file. Since 2026-12-22 (§16.8) a generation the reader holds is not enough for any of these: a computer removed from the group still holds the ones from before its removal, so a mark's tag and a root's tag count only under a generation from the step of the last removal the reader knows of on, and a new generation is taken only from a computer the reader counts a member.
3. **Writes to the device log**, and sends an email if there is an account.

Data already on the removed computer stays there. Two commands can go with the removal, very different in who may give them:

| Command | What the receiving computer does | Who can give it |
|---|---|---|
| **Sign out** (*sign out*) | deletes its sync keys and stops; **the data stays** | the server, on request from the app or from the web. A forged one does no more than the removal itself |
| **Erase** (*erase*) | deletes the keys and the data of the synced spaces (does not touch `local` data, local backups, files outside Glyx) | **only a member computer**, with a proof only a holder of the space's key can make (`crypto::removal_tag`: the computer's id, when, and the order), after the user confirms with Windows Hello (§5.6). The receiving computer checks it with the newest generation of the key it holds before it acts; with none, or one that does not check, it is removed and its data stays (§16.8) |

An erase command is never the server's word: if it were, whoever took over the server or the account password could erase the data on every computer with one call. The dialog has to tell the truth: a computer that never opens again, or has been taken off the network, cannot be erased by anyone; the erase command is for a lost computer and does not stop someone acting on purpose. (Until 2026-12-22 it was the server's word, for a group on a server: the server's `ERASE` answer alone had the removed computer erase; §16.8 says how it is checked now.)

Removing from the **web console** (no computer at hand) does step 1 and the **sign out** command; step 2 waits for the first member computer to open, which does it itself and reports. The web cannot give the erase command: it has no key to sign with.

### 5.4 A new computer joins

Every member computer shows a strip: "OFFICE-LAPTOP joined 21:04, with an invite made on HOME-PC. [OK] [Not me: remove it]". A computer that joins without anyone inviting it is a sign of a leaked password or code; the second button runs §5.3 and asks the user to change the password.

### 5.5 Web console

Served by `glyx-sync`, for accounts: the device list and the unexpired invite codes, removing and signing out a computer, the log, the quota, changing the email, deleting the account. It has **no** key, so it cannot read data, cannot change the members of a space, cannot create invite codes, and cannot give the command to erase the data on a computer (§5.3).

### 5.6 Identifying a computer: keys, not fingerprints

"This computer is OFFICE-LAPTOP" means it **can sign** with the private key enrolled under that name. Every call to the server carries an Ed25519 signature over the method, the path, the hash of the body, the time and a nonce; the server keeps the public key and rejects signatures from removed computers. There is no token to steal from a log or a proxy and use again.

A hardware fingerprint cannot serve as an identity:

| Signal | Why not |
|---|---|
| `MachineGuid` in the registry | changes when Windows is reinstalled; cloned virtual machines share it; any program can read it |
| The motherboard UUID (SMBIOS) | some vendors leave it blank or duplicate it; a new motherboard changes it |
| Disk serial, MAC address, computer name | disks get replaced, network cards changed, Wi-Fi uses random MAC addresses, users rename computers |

What they have in common: they are things that **can be read**, so anyone who knows the value can pass as that computer; and they are not stable in the way needed (a reinstall changes them, a disk clone duplicates them). Sending them to the server would also give away an identifier that can be tracked across every service.

They are still useful as a **hint**. The *machine mark* = an HMAC, with a key derived from `AK` (anonymous group: from the recovery key), of `MachineGuid` and the motherboard UUID. The server cannot match it against any other service, and two accounts on the same computer give two different marks. It is used for exactly two things:

- **Recognising the old computer after a reinstall** (§5.7): a hint the user confirms, never automatic.
- **Detecting a clone**: when two places sign with the same device key but with different marks (a copied disk, a cloned virtual machine), both are stopped, the other computers are told, and one of the two has to enrol again. A nonce that repeats or goes backwards is the same sign.

**Keys tied to hardware.** To have a key that cannot be copied off the computer, let the TPM hold it, rather than reading a fingerprint. Glyx already went this way for the app lock (Windows Hello's `KeyCredentialManager`, `svc/lock/hello.rs`). Using it for every call does not fit: Windows may ask for a PIN or a fingerprint each time, and sync runs in the background all the time. So there are two levels:

| Action | Signed with |
|---|---|
| Push, pull, report status | the device key in Credential Manager, asking no one |
| Remove another computer, give an erase command, add a computer to a space, change members, create an invite code for a space that requires approval | also the signature of the computer's Hello key (or Glyx's PIN on a computer without Hello), which means someone is sitting at the computer |

Software running as the user can read Credential Manager and sync as that computer (§13), but cannot remove other computers or erase their data on its own.

### 5.7 This computer replaces an old one

Reinstalling Windows, replacing the disk, or restoring from an old backup all lose the device key: Glyx sees a new computer, and the *per computer* class data of the previous install (§6.1) becomes the data of a computer nobody uses any more. At enrolment, if the machine mark matches an existing device, Glyx asks: "This looks like OFFICE-LAPTOP, last seen 3 days ago. Is this that computer?" On yes, the new computer **replaces** the old one: it takes its name, its space memberships, its *What this computer gets* choices and its per-computer data (and from then on keeps writing into the right place), while the old computer's key is removed as in §5.3. Without a matching mark it can still be done by hand: *⋯ › This computer replaces it…*. It is always a question: two computers from the same vendor batch can share a UUID.

## 6. Shared data and each computer's own data

### 6.1 Three classes

| Class | Lives on | Who sees it | Examples |
|---|---|---|---|
| **Shared** (`shared`) | every member computer of the space | the same value, merged by the rules of §7.4 | notes, tasks, transactions, words learned |
| **Per computer** (`device`) | **its own copy** on each computer, synced | this computer edits its copy; other computers' copies **can be read, not edited** | Claude tokens per day, key presses, Monitor's check history, typing records |
| **Local** (`local`) | this computer only, never leaves it | no other computer | cache, "already warned" marks, window position, the open tab |

The *per computer* class is what is missing entirely today, and is why the data of two computers overwrite each other. Example: the `days` of Claude usage is "tokens per day", read from the logs of **this computer**. Synced as shared data, for the same day the later write wins, and the other computer's number disappears. As each computer's own data there is nothing to merge, there is never a conflict, and the card can show "Today: 1.2 M at home + 3.4 M at the office".

On disk: this computer's copy stays at its key as today (no data to move, the page reads and writes as before); the copies of other computers arrive as read-only keys `@dev/<computer id>/<key>`. When a computer is removed, its copy stays as history, until the user deletes it in *Settings › Data*.

### 6.2 Who decides the class

1. **The plugin proposes** in its manifest (`"sync": "shared" | "device" | "local"`, §11.1). The default follows `kind`: `user` is `shared`, `state` is `local`, `cache` is always `local`.
2. **Where it goes is a space** ([profiles.en.md](profiles.en.md) §6.6), and what the user sees of it is a table (2026-12-22): *Settings › Sync › Manage synced data* has a column for each computer, this one first, and a row for each plugin and each of its collections. The page has no word for a space: what is ticked for every computer is in *Everything*, so a computer added later gets it too; what is ticked for some is in the space of exactly those, one the group has already or one made then (`Spread`, `spread` in `service/spaces.rs`, command `sync_spread`). It is the group's choice, the same on every computer, and a boundary of keys.

```
┌─ Manage synced data ────────────────────────────────────────────────────────────────┐
│ ○ Sync everything      ● Customize what syncs                                       │
│                             OFFICE        LAPTOP       HOME                         │
│ Dashboard                    [x]           [x]          [x]       (always)          │
│ Notes                        [x]           [x]          [x]                         │
│   ▸ Notebook "Work"          [x]           [x]          [ ]                         │
│ Portfolio                    [x]           [ ]          [ ]                         │
│ Claude usage                 [x]           [x]          [x]       (its own numbers) │
│ HOME no longer gets Notes › Work, and asks whether to keep…    [Discard] [Apply]    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Ticks wait for *Apply*, which says in words what will happen and sends them all at once: Windows Hello asks one time, and nothing passes through a space nobody asked for. This computer's own box is always ticked, as data moves only from a computer that has it. A space is never given other members for a tick, as other data may be in it. With sync off (*Customize…* in the setup) or alone in the group, one column stands for the computers added later; what is unticked there before sync starts is put in this computer's own space before the first round (`start_keeping`, `sync_start`'s `here`), so it is never sent for every computer.

The child rows ("Notebook Work") are *collections* the plugin declares (§6.7); when the plugin declares none, the choice is only for the whole plugin. Each computer's own (`device`, Claude usage) is in *Everything* and has no choice (§16.7, 10).

Before, each computer turned a plugin or a collection off on its own (*Don't bring here*, *Keep here only*): a choice of the client, no boundary, unknown to a computer joining later. A switch left off still holds on that computer (`off`, `offCollections` of its state file), and its row says so: this computer's box is unticked, and ticking it syncs it here again.

Moved to a space a computer is not in (its box unticked in the table), the data no longer syncs there, and that computer asks whether to keep or delete its copy (§16.7, 8).

### 6.3 Spaces: separating work and personal with keys

A space has its own key, and each row of data belongs to exactly one space (by default *Everything*). Move Portfolio and the "Home" notebook of Notes to *Personal*, which the office computer is not a member of: that computer has no key, so it cannot download them, cannot open them, and sees nothing even if the company's admins copy the whole drive.

- Creating a space, renaming it, changing its members: from a member computer. Adding a computer to a space it is not in yet: a member computer wraps the key to it (the two need not be open at the same time: the key is wrapped to its public key, and it receives it the next time it starts), or that computer itself, after typing the password.
- Moving a row of data between two spaces means encrypting it again with the other key and deleting the old blocks; a computer that is no longer a member deletes its local copy.
- The first phase has only *Everything*; the key model allows several spaces from the first day, so that the format does not have to change later.

### 6.4 Dashboard

`glyx.yml` is not a single block: it is made of parts with different classes.

| Part of `glyx.yml` | Default | Why |
|---|---|---|
| The pages and the widgets on them | shared, can be turned off **per page** | the office computer often has an extra "Work" page; the home one has a "Home" page |
| `theme`, `profiles` | shared, always | `moments` are each computer's own ([profiles.en.md](profiles.en.md) §6.2) |
| `window` (window mode, always on top), `label` (tray, pill) | this computer's own | depends on the screen and the habits of each place |
| `services`, `apps`, `pet`, `assistant` | shared | |

- **Per page.** A page with `sync: false` in `glyx.yml` is on this computer only: it is not sent, and the `@w/<id>` data of the widgets on it is local too. Shared pages are **one block per page**, so two computers editing two different pages do not collide (far better than the whole file winning or losing). The order of the shared pages is a list merged by id; a computer's own pages slot in exactly where they stand on that computer.
- **The first time** a computer shares the dashboard (it joins, or it updates from a Glyx whose *Dashboard* switch was off; there is no switch now), its pages become a profile of its own with ids, and the shared settings it meets keep its profiles after the others': the dashboards sit side by side ([profiles.en.md](profiles.en.md) §6.5).
- What this needs: pages have a stable `id` (written to the file like the ids of widgets, `pin_ids`), and widget ids created on two computers do not collide (a random suffix in place of a counter, widget-data.md §8.3).
- **`glyx.yml` on each computer is still the source, and is the user's file.** Sync does not rebuild the file from the blocks: a page changed on the other computer is applied to the file here by the same editor Settings uses (`settings/patch.rs`), touching only that page, through `write_with_backup`. A page's block is its content, without comments: **comments belong to the file on each computer and do not travel**, and comments in the parts not touched are kept as they are. A change that arrives and cannot be applied without dropping the comments of that page follows the rule Settings already uses (`dropComments` in the computer's prefs): if *Always save* was chosen, it is applied; if not, the dashboard of this computer stops receiving for now, with a banner "A change from HOME-PC would drop the comments in this page. [Apply] [Keep mine]". When the file here is edited by hand, the config watcher sees it as today, and the block of each page that changed is pushed.
- Two computers edit **the same page**: the later write wins, and the value that lost becomes a dated backup on the computer that lost, with a banner "This page was changed on OFFICE-LAPTOP. [Keep theirs] [Put mine back]".
- **Options of each computer.** A widget option can be right on one computer only: the drive of System, the city of Weather, the screen of Wallpaper. The manifest marks the option `"device": true`; the user can also turn on "Only on this computer" for any option in the widget's Settings panel. That value lives in the computer's `state\device-config.json` and overlays the shared value when the config loads; the shared `glyx.yml` does not change. An option kept here and then emptied stays empty here (a text as `""`, a list as `[]`) though `glyx.yml` has a value; a number or a choice has no empty value, and emptying it goes back to the shared one. One the manifest marks, at its default with nothing saved anywhere, is no change to save.

### 6.5 Defaults for what exists today

| Thing | Default class |
|---|---|
| State `kind: "user"`, `scope: "plugin"` | shared |
| State `kind: "state"`, `scope: "plugin"` | local; the plugin raises it with `sync` |
| State `scope: "widget"` (`@w/<id>/…`) | follows the page that holds the widget |
| Tokens and API keys of widgets | local; *Sync* is a separate choice, always encrypted |
| Authenticator accounts | local (§15) |
| The list of added plugins (id, version, source, SHA-256) | shared; the other computer is invited to install, and the trust dialog still asks on each computer |
| Key presses (`state\keys.json`), network records, the host's AI usage | per computer, once those services are connected (later) |
| `state\prefs.json`, pill position, wallpaper, backup index, backups, trash, cache, `@import/…`, undeclared keys | local, cannot be changed |

### 6.6 Built-in plugins to review

Before sync is turned on, each `user` state of a built-in plugin must be asked: *is this value the person's, or the computer's?* Found so far: `weeks` and `days` of Claude usage and ChatGPT usage, `history` of Monitor, `devs` and `lastTest` of Network are **per computer**. Declared wrongly as shared, sync loses the numbers instead of keeping them. A repo test should require every `user` state of a built-in plugin to declare `sync` explicitly.

### 6.7 Collections: choosing below the level of a plugin

The host sees only keys (`note:k3f9`) and does not know which notebook a note is in, so on its own it can offer a choice only per whole plugin or per key. To choose "the Work notebook on the office computer, the Home notebook not", the plugin tags each key with a **collection**:

- The plugin declares in its manifest which state holds the list of collections (`"collections": "notebooks"`: a map `{ id: { name } }`, itself shared data), and when it opens a state with a parameterised key, it says which collection that key is in (§11.1). The host writes the tag next to the key's `rev` (`@meta.col[<key>]`), so it travels with the key's group.
- *What this computer gets* and the assignment to a **space** (§6.3) both go by collection: a collection belongs to exactly one space; moving a note to another notebook changes its tag, and if that notebook is in another space, the block is encrypted again with the key of that space.
- Keys without a tag are in the plugin's default collection. Plugins that can use it right away: To-do (`todo:<list>`: one collection per list) and Notes (per notebook).

### 6.8 Two computers on different plugin versions

Data at a different data version `v` waits in `@import/<key>` until the plugin on this computer is updated (§7.4). Waiting silently is data loss in the user's eyes, so: the plugin's row in *Settings › Sync* says "Waiting for Notes 1.5 on this computer (HOME-PC has it)" with an update button, and the list of added plugins travels with sync (§6.5) so that both computers move to the same version.

## 7. Engine

### 7.1 The unit: a key's group

What is pushed is exactly what the store writes to disk for one key (`disk.rs` `build`): the value, `@at/<key>`, `rev`, `v`, `gone`, plus `plugin`, `key`, the plugin's `epoch` and the id of the computer that wrote it. One block per key:

```
name  = HMAC(the space's name key, class ‖ [computer id] ‖ plugin ‖ key)     (the server does not know which key is whose plugin's)
body  = ChaCha20-Poly1305(SK of generation e, zstd(JSON of the group)), with the generation number and the format number
```

A `device` block carries the computer id in its name, so each computer writes only its own blocks, and no block ever has two writers. A group larger than 256 KB is split into chunks (§7.11). Added to these: one `@meta` block for each plugin (epoch, the `decl` declaration, version), and the blocks of the dashboard (§6.4).

### 7.2 Index (`state\sync.json`, one per computer)

For each block: the block's write on the server that this computer last saw (`seq`), and the mark of the local copy at that moment (`epoch`, `rev`, a hash of the content). From these follow: *has it changed here*, *has it changed there*, and the cursor for the next pull. If the index is lost, it is rebuilt by one full sync, with no data lost.

### 7.3 Push

The store tells the engine each time a key's group is saved (a callback like `on_outside`; the store knows nothing about the network). The engine looks up the class and this computer's choice (§6.2), gathers for 1 s (`user`) or 5 s (the rest), then: builds the group under the plugin's lock, encrypts it, `put(name, body, if-version = seq seen)`. Rejected because the other computer wrote first: pull, merge, push again.

A push never blocks a write of the page. Offline, the block stays in the dirty queue (derived from the index, so it survives a restart) and is tried again at a growing interval.

### 7.4 Pull and merge

For each `shared` block changed remotely, apply **exactly the decision table of widget-data.md §5.3.9**, which today is in `outside.rs`:

| Here, since the last sync | Result |
|---|---|
| unchanged | the remote copy replaces the one here |
| changed | merge per §9.4 with the remote copy's notes of deleted items: sets are unioned, maps and lists go item by item, the newer item (by the key's clock) wins, an item the other side deleted after the last edit here is lost; `rev` higher than both; the result is pushed back |
| key deleted remotely | deleted here, unless it changed here |
| the plugin's `epoch` differs (the other side did *Delete all*) | take the other side's epoch and data; changes here not yet pushed are kept |
| different data version `v` | waits in `@import/<key>` for the plugin's page to bring it up to its version |
| plugin not installed here | written with its `decl`, used when the plugin is installed |

A `device` block of another computer: written straight to `@dev/<id>/<key>`, nothing merged.

Work to do in the code: split the "a group arrives from outside" part of `outside.rs` from the "a file changed on disk" part, so that both sources call one function. The page is told with `by: "sync"` and the computer that wrote (§11.3).

**A single value (`shape: "value"`) changed on both computers.** Today: the copy here is kept, so the two computers would push over each other forever. New rule: each key has a time of last edit by the key's clock; **the later copy wins** (on a tie, the larger computer id), and the value that lost is kept for 30 days in `@lost/<key>`, visible and recoverable in *Settings › Data*. A plugin that can merge declares `merge` (§11.2).

### 7.5 Version history

When the server has it turned on, it keeps the earlier versions of each block (by default 30 days, 20 versions per block). *Settings › Data* gains *Earlier versions…* for a row of data: download an old version, open it, preview it, then restore it **as an import** (merged, nothing taken out), with a safety backup first. This is "undo across every computer", which a local snapshot does not give.

### 7.6 The first time, and computers away for long

**Joining when both sides already have data** is an *import*, not a merge of two computers: nothing is taken out, sets are unioned, the newer item wins. Before it: a safety backup, and a preview screen that says exactly what will be added, using the existing `merge_dry`.

**A note of a deleted item (a tombstone) lives until every computer has seen it.** Today it lives exactly 90 days (`GONE_MS`), because the store does not know which computers there are. With a list of devices it does: each computer reports the time (by the key's clock) up to which it has received every change; the server returns the smallest of these among the *active* computers of the space, the floor. A note of a deleted item is cleaned up only when it is older than that floor, and not sooner than 30 days. A computer away for a month and a half still learns of everything deleted when it comes back.

**A computer away for more than 180 days** is marked *stale*: it leaves the calculation of the floor (so that a forgotten computer does not keep notes of deleted items forever), stays in the list, and the next time it starts it must go through the first time again, after being told that what was deleted while it was away may come back. A transport without a server has no shared floor: there, notes of deleted items are kept 90 days as today.

### 7.7 Fuse

A pull that is about to take out more than 30% of the items of a `user` key, or to delete more than 5 `user` keys: the engine **stops**, takes a safety backup, and asks, naming the computer that caused it. Sync is the fastest way to copy one mistake to every computer.

### 7.8 Timing

| | Glyx server | Folder, WebDAV |
|---|---|---|
| Push | 1 to 5 s after a save | same as on the left |
| Pull | holds a waiting connection, so a few seconds | polls every 30 to 60 s |
| Window hidden, battery saver | every 5 minutes | every 15 minutes |
| Quit, shutdown | pushes the rest of the dirty queue within the 1.5 s limit of `settle.rs` and `shutdown.rs`; if there is no time, at the next start | same as on the left |

### 7.9 The order of a list

Today moving an item records no time (`@at` changes only on an insert or an edit of the content), and when both computers edit one `list`, the order of the computer that merges stays: the reordering on the other computer is lost, and no one is told. For To-do that is a visible bug.

Order must be data of each item: each item has a **position** (a fractional index: a string that compares, and between any two of which another can always be inserted) and the time its position last changed, kept next to the key's `rev` (`@meta.pos[<key>] = { id: [position, time] }`). The list is the items sorted by position, ties by id. On a merge, each item takes the position with the later time: A drags task x to the top, B adds task y, and the result has both. The SDK's `move` and `insert at` do not change; the host changes the position of exactly the item touched. Old data gets positions from its current order at the first write. This is in the store, is done in phase 0, and helps sync through a folder today as well.

### 7.10 Many keys at once

Notes keeps the bodies of notes in `note:<id>` and the list of notes in `notes`. Applying one block at a time means the other computer sometimes sees the list point to a note that has not arrived yet, and if it is cut off halfway, the two stay out of step until the next time. Three layers:

1. **Plugin**: one write of several keys of the same plugin, all or nothing, under one hold of the lock and one save (`host.states.write([...])`, work still owed in data-safety.md §9).
2. **Push**: the dirty blocks of one save go in **one batch**; the server takes the whole batch or rejects the whole batch (each block still carries its expected version), and records one batch number for all of them.
3. **Pull**: `changes` returns batch numbers; the receiving computer downloads all the blocks of a batch before applying them, under one hold of the plugin's lock, and the page is told once.

### 7.11 Bandwidth

- **Chunks cut by content.** Pushing the whole block on each change means pushing a whole 8 MB table again when one row is edited. A group larger than 256 KB is split the way `disk.rs` `split` already splits it on disk (the content decides the boundaries, so editing one item changes only the chunk that holds it). Each chunk is a block named by a keyed hash of its content; the key's block only lists its chunks. Only the chunks the server does not have yet are sent; a chunk no block refers to any more is cleaned up after the retention of the version history.
- **Text being typed.** A `user` value larger than 4 KB that changes all the time (a note being written) waits for 10 s of quiet, at most 30 s, instead of 1 s: on disk it is still saved at once as today, only the sending is less frequent. The server merges the writes of a block within 5 minutes into one version in the history, so that the history holds versions worth going back to, not each keystroke.
- **Metered network, battery saver**: only `user` data, the other classes wait; timing as in §7.8.
- **Hiding sizes**: block bodies are padded up to the nearest size step (a multiple of 1 KB, then of 16 KB), so that the server cannot guess which note just grew by one line.

### 7.12 Trusting "synced"

- **Cross-check of convergence.** After applying write `seq` of a block, each computer computes a keyed hash of the decrypted content (canonical JSON: keys sorted) and reports `(name, seq, hash)` in batches. Two computers with the same `seq` and different hashes means that the merge rules, or Glyx itself, have a bug no one has seen. The server compares (it does not need to understand the hashes) and tells both; each computer pulls that block again, takes a safety backup if the content will change, and writes to the sync log. Without this, "Up to date" only means "nothing left to send", not "the two computers are the same".
- **Dry run.** A mode that only compares and writes nothing: the computer pushes and pulls as if for real, into a copy in memory, and reports what it *would* change. On by default in the first weeks of each phase, and in *Diagnostics* for those who want to look before they trust it.
- **Server time.** Every reply carries the server's time. A computer off by more than 2 minutes sees a warning in *Data health*; and the time stamped on a change uses the clock corrected by the last measured offset, so that two computers with clocks out of step can be compared even before they have seen each other's copies (the remaining limit is in data-safety.md §10.3).
- **Sync log**: each merge records what won, what went to `@lost/`, which computer wrote; it can be exported for a bug report without the data.

## 8. Transport

```rust
trait Transport {
    fn changes(&self, since: Cursor, wait: Duration) -> Result<(Vec<Change>, Cursor)>;
    fn get(&self, name: &Name) -> Result<Option<(Vec<u8>, Version)>>;
    /// Writes if the version up there is still `expect` (None: not there yet). Otherwise `Conflict`.
    fn put(&self, name: &Name, body: &[u8], expect: Option<Version>) -> Result<Version, PutError>;
    fn delete(&self, name: &Name, expect: Version) -> Result<(), PutError>;
}
```

| Transport | Accounts | Devices | Real time | Phase |
|---|---|---|---|---|
| **glyx-sync server** (Glyx's, or self-hosted) | yes | full: removal takes effect at once, sign-out and erase commands, log, email, cross-check | yes | 2 |
| **Folder** (a network drive, or a folder in OneDrive that holds only encrypted blocks) | no | the list and the keyring are blocks in the folder; removal = a new generation of the key, which **cannot** cut off reading of the ciphertext | polling | 1 |
| **WebDAV**, **S3** | no | as for a folder | polling | 4 |
| **Git** | no | as for a folder | polling | later, experimental (§12) |

An invite code on a transport without a server is a block with an expiry written in its body; a computer that reads it ignores an expired block on its own. No one can enforce single use, so there the default expiry is 1 day.

## 9. Server

A versioned block store, plus a register of accounts and devices. It does not decrypt, does not merge, and does not know what a plugin is.

```
Accounts    POST /v1/accounts · /v1/sessions (derived password + email code) · PUT /v1/account/keys (wrapped AK)
Groups      POST /v1/groups (anonymous) · POST /v1/groups/{id}/claim (upgrade to an account)
Devices     GET/POST /v1/g/{id}/devices · PATCH (name) · DELETE (remove) · POST .../signout · POST .../erase (command signed by a member)
            POST .../replace (this computer replaces another, §5.7) · PUT .../ack (received floor, cross-check hash §7.12)
Invites     PUT /v1/invites/{name} (body, expiry, number of uses) · GET (once, counts wrong guesses per IP) · DELETE
Keyring     GET/PUT /v1/g/{id}/spaces/{s}/keyring        If-Match
Blocks      GET /v1/g/{id}/changes?since=&wait= · GET/PUT/DELETE /v1/g/{id}/o/{name}    If-Match | If-None-Match
            POST /v1/g/{id}/batch (several blocks, all or nothing, §7.10) · HEAD/PUT /v1/g/{id}/p/{hash} (chunks, §7.11)
History     GET /v1/g/{id}/o/{name}/versions · GET .../versions/{seq}
Snapshots   PUT/GET /v1/g/{id}/snapshots/{stamp}
Log         GET /v1/g/{id}/log      (computer joined, computer removed, key changed, erase command; who, when, from which IP)
```

- Each call carries **the device's signature** (§5.6), not a shared secret or a reusable token: removing one computer does not touch the others, and a call caught in transit cannot be replayed.
- Each response carries the server's time (§7.12).
- **Abuse protection.** An anonymous group is free storage for encrypted data for anyone, so a server open to the Internet needs: a small quota for anonymous groups (50 MB by default), deletion of anonymous groups nobody has used for 90 days, a limit on the number of groups created per IP, and a small proof-of-work puzzle at creation. `--anonymous off` turns this mode off entirely.
- `seq` increases within a group; `changes` is a read by `seq`.
- Limits: 16 MB per block; group, history and snapshots by configuration or by plan.
- Storage: SQLite, with block bodies inside it or on disk. Backing up the server is copying a folder.

**Self-hosted.** `glyx-sync` is a crate in the workspace, a static executable and a Docker image, **with the same source code and the full feature set** of the server Glyx runs:

```
glyx-sync --listen 0.0.0.0:8443 --data /var/lib/glyx-sync \
          --signup open|invite|closed --anonymous on|off \
          --quota 1GB --history 30d --mail smtp://…
```

`--signup invite`: only someone with an admin's invite token can create an account (a family server open to the Internet). Without `--mail` the email code step is skipped, and new-computer alerts show only in the app. TLS is handled by a reverse proxy, or by `--tls-cert/--tls-key`. Clients refuse addresses that are not `https`, except `localhost` and the local network when the user confirms.

Changing server is *Change where it syncs*: every block and keyring is pushed again to the new place; the other computers learn the new address through a redirect block at the old place.

## 10. Interface

*Settings › Sync*, a page of Settings, not a mini app. Sync and Backup are two pages (2026-12-22): Sync keeps several computers the same, so a delete on one is a delete on all; Backup keeps older copies, and works on one computer. Each ends with a line that leads to the other.

```
┌─ Sync (Preview) ────────────────────────────────────────────────────────────────────┐
│ ○ Off                                                                               │
│ 1. Choose the way it works                                                          │
│ ┌ ☁ Glyx's server ● ┐ ┌ ▤ Your own server ○ ┐ ┌ ▢ Your folder ○ ┐                   │
│ │ kept in · account │ │  the same four      │ │  the same four  │                   │
│ │ speed · adding    │ │  facts              │ │  facts          │                   │
│ └───────────────────┘ └─────────────────────┘ └─────────────────┘                   │
│ 2. This computer                               [Start a new group | Join a group]   │
│    What syncs: everything                                          [Customize…]     │
│    A recovery key is shown next                                 [Start syncing]     │
└─────────────────────────────────────────────────────────────────────────────────────┘
        ▼
┌─ Sync ──────────────────────────────────────────────────────────────────────────────┐
│ ● Up to date · last round 12 s ago                       [Sync now] [Pause]         │
│ Waiting for you          (only when something does)                                 │
│ The way it works         ☁ Glyx's server · signed in as you@…       [Change it…]    │
│ Computers                                                        [Add a computer…]  │
│ Data                     Manage synced data                                      ›  │
│ More                     Account · Earlier versions · Activity · Leave the group    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

- **The three ways** (`src/sync-setup.js` `WAYS`) are told apart by the same four facts, so they can be compared: where the data is kept, whether it needs an account, how fast it is, how a computer is added. Glyx's server and a new group are chosen at first, so starting is one click.
- **Waiting for you** gathers what needs an answer: a computer that joined, a change held back, a dashboard change that waits or was replaced, data that no longer comes to this computer.
- *Manage synced data*, *Account* and *Activity* open as pages under this one, with a way back.
- **Changing the way it works** is leaving the group and setting it up again; *Change it…* says so first. A group is not carried over from a folder to a server.
- The status also shows in *Data health*: the number of blocks waiting to be pushed, the last error, the fuses currently holding.
- Errors are surfaced the way save errors are (item K3 of the checklist): offline for a long time, quota used up, this computer has been removed, the key has changed generation and the new one has not arrived yet; they show as a band under the title bar.
- Creating an account does not go on until the recovery key has been saved or printed (and confirmed by typing its last 4 characters again).
- Data waiting for a newer plugin version is surfaced on that plugin's row (§6.8), not left silent.
- Actions that change another computer's rights (remove, erase, add to a space) ask for Windows Hello or the Glyx PIN before signing (§5.6).

## 11. The plugin side

A mini app's data is synced **without calling any SDK**: sync sits under the store, which every write goes through. What a plugin has to do is **say which class its data belongs to**, and the SDK opens three more things:

### 11.1 Manifest: `sync`

```json
"state": {
  "notes":  { "scope": "plugin", "kind": "user", "shape": "map" },
  "days":   { "scope": "plugin", "kind": "user", "shape": "map", "sync": "device" },
  "read":   { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "sync": "shared" },
  "alerted":{ "scope": "plugin", "kind": "state", "shape": "map" }
}
```

`"shared" | "device" | "local"`; the default follows §6.2. `plugins.rs` checks: `cache` may only be `local`. An option in `config` can also take `"device": true` (§6.4).

Collections (§6.7): the manifest has `"collections": "notebooks"` (the name of a shared `map` state, `{ id: { name } }`), and the page says which collection a key belongs to when it opens it:

```js
const note = await host.state("note", { key: `note:${id}`, collection: notebookId });
await note.setCollection(otherNotebookId);      // move to another notebook; in another space, the host re-encrypts
```

### 11.2 SDK: the other computers' values, and `merge`

```js
const days = await host.state("days");           // declared "sync": "device"
days.value;                                      // this computer's value, read and written like any state
days.devices;                                    // [{ id, name, me, value, at }]: every computer, this one included; read-only
days.onChange((value, info) => …);               // info.device is set when another computer's value changes

host.widget({
  state: {
    note: {
      default: { text: "" },
      // "shared", a single value, both computers edited it. base: the last shared value if the host still has it.
      merge: (mine, theirs, base) => ({ ...mine, text: mergeLines(base?.text, mine.text, theirs.text) }),
    },
  },
});
```

`devices` is what makes the *per computer* class useful: the card adds up, compares or splits by computer, as it chooses. Without `merge` the later value wins (§7.4); with it, the remote value waits at `@import/<key>` and the page merges, using the existing `merge_held` mechanism.

### 11.3 Knowing where a change came from

`info.by === "sync"` and `info.device = { id, name }` (today a change from outside is `"host"`), so that a plugin does not repeat a notification the other computer already showed, or does not move the cursor while the user is typing. `host.device` gives this computer's id and name. `host.sync.status()` (read-only: `off | syncing | synced | offline | error`) is for a mini app that wants to show "synced"; it exposes no account, code or address.

### 11.4 Should sync be a mini app?

Not the core (§3). The **transport** part can be opened to third parties safely, because blocks are encrypted before they leave the host: a transport plugin holds only ciphertext and hashed names.

```js
// contributes.syncProviders: [{ id: "webdav", entry: "provider.html" }]   (later)
host.syncProvider({ changes, get, put, delete });   // body: encrypted ArrayBuffer; put throws { code: "CONFLICT" }
```

This comes after the built-in transports: the plugin runs in a webview frame (unloaded when the shell is idle, not running while the computer is off) and every block crosses the bridge twice. The host always treats it as untrusted for **availability** (the dirty queue and the retries stay in the host), though it does not need to trust it with **secrets**. A transport plugin has no accounts and no device revocation (§8).

## 12. Git

| | |
|---|---|
| **Gains** | Everyone already has a place to put it; easy to run yourself; a push that cannot fast-forward is refused, which is exactly a "conditional write" |
| **Lost with end-to-end encryption** | Encrypted blocks cannot be delta-compressed: every edit is a new blob, and the repository grows forever. Diffs and history, the main reason to choose git, cannot be read |
| **Lost on real time** | No notification channel; writing every few seconds goes against how git services want to be used |
| **Lost on management** | No Glyx account, no device revocation, no erase command; permissions are the git repository's |
| **Merging** | Git must not merge JSON line by line: it has to `fetch`, read each file from the other side as a remote block, merge by Glyx's rules, commit, push; if refused, do it again |

Conclusion: git does not suit being the main sync path. It suits something else: **history that technical people can read**. Proposed: a separate backup feature, not sync: `glyx.yml` and the states that declare `"store": "readable"` are copied out to a folder that is the user's git repository, one commit per change, one way (close to the "second copy", `mirror.rs`). An encrypted *git transport* comes last, as an experiment. Making git a mini app is not worth it: a plugin page cannot run `git`.

## 13. Security, in short

| Attacker | Sees and can do | Cannot do |
|---|---|---|
| The server, or whoever gets its store | email, group names, number of blocks, sizes, rounded up to a step (§7.11), times, IPs; deny service, return an old version, tell a computer to sign out | read data, plugin names or storage keys; alter a block without being detected (AEAD; the name is inside the body; `rev` never goes down, so an old version is noticed); have a computer erase what it synced, or be wrapped a key by listing a computer of its own (§5.3, §16.8) |
| Someone with the account password | enroll a new computer (if they get past the email code), then read every space that does not require approval (§4.7); from the web: remove and sign out computers | do so without the other computers seeing it (§5.4); enter a space that requires approval; erase data on a computer (§5.3) |
| Someone who gets the server's store and wants to guess the password | try offline against the wrapped `AK`, one 64 MB Argon2id per try | guess quickly; touch accounts that use a passkey |
| Someone who catches a call in transit | see it | replay it, or use it for something else (a signature on each call, a nonce) |
| Someone who finds an unexpired invite code | enter exactly the spaces that code opens, once | use it again; enter other spaces |
| A removed computer | keep the data it already has; in a folder it can still write to: delete files, hold a change of key up | download anything more; read blocks written after the key changed generation; in a folder, with the generations it still holds: have a member erase what it synced, take a member out, hand the group a key or a root of its own (§16.8) |
| A compromised member computer (software running as the user) | read and write everything in the spaces it is in | spaces it is not in; remove or erase other computers, change members (needs Hello or the PIN, §5.6) |
| A copy of a computer (copied drive, cloned virtual machine) | sync as that computer until both are online at the same time | carry on after that: the machine marks differ, and both are stopped (§5.6) |
| A third-party transport plugin | ciphertext, hashed names, sizes, times | the plaintext data |

Not defended against: malware running as the user on a member computer (it can read Credential Manager), a removed computer that never hears the erase command, and a computer that was away when another was removed and comes back to a folder from which that one deleted the files of its removal (§16.8).

## 14. Order of work and testing

### 14.1 The minimum version

This document is bigger than one piece of work. The minimum version is exactly the scenario stated, and nothing more: **one person's two computers, with an account, adding a computer by signing in or with an invite code, one space, two classes of data (shared and local)**. That is phases 0 to 3 below, minus what is marked "later".

| In the minimum version | Later |
|---|---|
| Account, recovery key, invite code, sign-in with password and email code | passkey, TOTP, approval of new computers |
| Devices: own key, a signature on each call, the list, removal and key generation change, sign-out from the web, new-computer alerts | erase command, a computer replacing an old one, clone detection |
| The *Everything* space (the key model is already ready for several) | the interface for several spaces |
| Classes `shared` and `local`; chosen per plugin on each computer | the `device` class and the SDK's `devices`; collections |
| Dashboard: the whole `glyx.yml` shared, or each computer's own | per page, options per computer |
| Merging by the existing rules, plus list order and "later wins" for single values | the SDK's `merge`, writing several keys at once |
| Fuse, convergence cross-check, dry run, log | chunking, size padding |
| Self-hosted server, folder transport | WebDAV, S3, transport plugins, git; version history, snapshots on the server |

With two classes, any state that is "the computer's own" (§6.6) is declared `local` in the minimum version (not synced, not wrong), then becomes `device` once that class exists.

Measures of done: a change reaches the other computer within 5 seconds 95% of the time when both are open; no cross-check mismatch in two weeks of trial use on real computers; the kill loop loses no write that was acknowledged.

### 14.2 The phases

| Phase | Work | Done when |
|---|---|---|
| 0 | Split "a key's group arriving from outside" out of `outside.rs`; each key's last-edit time and the "later wins" rule for single values, `@lost/`; **the position of an item in a list (§7.9)**; the store's `on_saved`; `sync` in the manifest and a review of the built-in plugins (§6.6); device id | the existing two-computer tests still pass; new tests: single values converge, a reorder on one computer and an item added on the other both survive |
| 1 | `svc/sync`: device key, the *Everything* space, keyring, index, push, pull, fuse, **dry-run mode, log**; classes `shared` and `local`; **folder** transport; anonymous group, recovery key, invite code; *Settings › Sync* with Devices and *What this computer gets* per plugin | two Glyx instances on one computer, two data folders, one shared folder: typing on one side shows on the other; a removed computer cannot read new blocks; `tools/smoke/sync.mjs` |
| 2 | `crates/sync-server`: blocks, devices and a signature on each call, invite codes, keyring, long-poll channel, log, **received floor (§7.6), cross-check (§7.12), server time, abuse protection**; HTTP transport; Docker image | the same scenario through a server running locally; an invite code created while the other computer is off still works the next day |
| 3 | **Accounts**: sign-up, sign-in, email code, `AK` wrapped with the password (Argon2id), upgrading an anonymous group; web console (remove, sign out). **End of the minimum version.** | signing in on a new computer while every other computer is off; removing a computer from the browser; the measures of §14.1 |
| 4 | The `device` class and the SDK's `devices`, a computer replacing an old one; writing several keys at once and batches (§7.10); the SDK's `merge`; version history, snapshots on the server; chunking, size padding (§7.11); erase command with Hello (§5.3, §5.6); plugin list | |
| 5 | Collections and several spaces, approval of new computers; dashboard per page and options per computer; passkey, TOTP; token sync (optional); WebDAV, S3 | |
| 6 | Transport plugins; export to a git repository | |

Testing, beyond unit tests:

- **Deterministic simulation**: the engine does not read the clock, open threads or use the network by itself: time, scheduling and transport are all passed in from outside, so a seed rebuilds exactly one run, including how the computers interleave. This is the thing most worth investing in for a sync engine: its bugs live in rare orderings, not in single functions.
- **Convergence**: N replicas, each with a random sequence of operations (add, edit, delete, **move**, delete a whole key, *Clear all*), over an in-memory transport that drops, duplicates and reorders messages; once every message has arrived, every replica must be equal, and their cross-check hashes must match. Fixed seeds, recorded on failure.
- **Nothing lost**: an item that one computer adds and no computer deletes must be on every computer once they converge.
- **Classes and membership**: a `device` block is never written by another computer; `local` data never leaves the computer (checked at a fake transport: no name corresponds to it); a computer that is not a member of a space cannot open any of its blocks; a removed computer cannot open blocks written after the key changed generation.
- **Interruption**: kill in the middle of a push, in the middle of applying a pull, in the middle of a key generation change; on reopening it must carry on.
- **Hostile server**: returns an old block, a block of another name, a block with one byte altered, a keyring missing a member.
- **Fuse**: one computer sends an empty map for a key that has 500 items: the other computer stops and asks.
- **Invite codes**: expired, used a second time, many wrong guesses.
- **Commands and signatures**: an erase command without a member's signature is ignored, even when it comes from the server; a replayed call is refused; when two places use one device key, both stop.
- **Notes of deleted items**: a computer away for 45 days still receives every delete; a *stale* computer does not hold back the whole group's notes.
- **Comments in `glyx.yml`**: a page changed on the other computer is applied while the comments on the other pages stay intact.

## 15. Questions to settle

1. **A shared server run by Glyx**: yes or no, and how much for free (storage, history, number of devices)? With the account as the main path, this question decides the first screen of *Settings › Sync*: where "Sign in" points when the user has no server yet.
2. **Does the Authenticator go into sync?** Convenient, but then the account password is the key to every other account. Proposed: not in the first phase; later, a separate space that requires the app lock to be on and is only for chosen computers.
3. **From which phase do spaces get an interface?** Proposed: the key model from phase 1, the interface to create a second space in phase 4. If separating work and personal is the main need, bring it forward to phase 2.
4. **What does a remote erase command erase?** Proposed: the sync keys and the data of the synced spaces; it does not touch `local` data, local backups or files outside Glyx.
5. **Does an account on a self-hosted server require an email?** Proposed: no; a username is enough, and email is only for alerts and for resetting sign-in.
6. **Is the default of `kind: "state"`** local (proposed) or shared?
7. **How long to keep the value that lost for a single value** (`@lost/`), and whether it counts toward the plugin's quota. Proposed: 30 days, not counted.
8. **Two computers on different Glyx versions**: when the older version meets a block from the newer one, does it stop only that key and offer an update (proposed, like `NEWER_FORMAT`), or stop syncing altogether?
9. **Old-style sync** (the data folder inside OneDrive): keep it alongside, or provide a way to move to the new style and then advise dropping it?
10. **Is the minimum version of §14.1** really what is needed first, or must an item from the "later" column (the *per computer* class, dashboard per page, version history) come earlier?
11. **Add the `argon2` crate** for the account password (§4.5), or keep PBKDF2 through CNG like `svc/seal.rs` to avoid adding a dependency? Proposed: add it: this is the only place open to offline guessing.
12. **Which actions require Windows Hello or the PIN** (§5.6)? Proposed: removing another computer, the erase command, changing a space's members. Requiring it when creating an invite code too is safer, but a nuisance every time a computer is added.

## 16. What was built (2026-11-30)

Guides for the user: sync through a folder, [in Vietnamese](guides/sync-through-a-folder.vi.md) and [in English](guides/sync-through-a-folder.md); a self-hosted server, [the README of `glyx-sync`](../src-tauri/crates/sync-server/README.md) (in English).

The minimum version of §14.1 runs: two real Glyx instances and one real `glyx-sync` on the same computer sync with each other in about 0.6 s in steady running (`tools/smoke/sync.mjs`, `GLYX_TIMES=5`). This section records **what was built**, **where it differs from the design**, and how the questions of §15 were settled so the work could go on. The rest of the document is still the target design.

### 16.1 What there is

| Part | Where | Notes |
|---|---|---|
| Store opened to sync | `svc/storage/remote.rs` | `group_out`, `group_in` (replace, merge, import), `group_loss` for the fuse, `on_saved`; runs under the plugin's lock, uses the existing `merge_in` |
| When a key was last changed | `@meta.t[<key>]`, `write.rs` | a single value both computers changed: the later one wins, a tie goes by computer id; the value that lost is at `@lost/<key>` |
| List order (§7.9) | `svc/storage/order.rs`, `@meta.pos[<key>]` | each item's position and the time it was placed; useful also for two computers on one folder |
| Data classes | manifest `"sync"`, `svc/sync/engine.rs` `class_of` | `shared` is synced and merged; `device` has one copy per computer, which the other computers can read; `local` stays on the computer |
| Per-computer class (§6.1, §11.2) | `engine.rs` `push_copy`, `take_copy`; `storage/remote.rs` `copies_of`, `copy_in`; `bridge.rs` `copies`, `tell_copies`; SDK `devices` | each computer sends its copy under a block name only it writes (`@dev/<computer id>/<key>`), so there is nothing to merge; the other computers' copies sit at `@dev/<key>` beside this computer's value; the page reads `state.devices` |
| Keys | `svc/sync/crypto.rs` | X25519 (`x25519-dalek`), Ed25519, HKDF, ChaCha20-Poly1305, PBKDF2 (`ring`), Argon2id (`argon2`); invite codes and recovery keys in Crockford base32 with a check character |
| Engine | `svc/sync/engine.rs` | index, push, pull, merge, fuse (30% of a key's items, from 10 items up), dashboard, cross-check; reads no clock and opens no thread itself |
| Transport | `svc/sync/transport.rs`, `client.rs` `HttpTransport` | a trait of four operations plus `ack`; an in-memory one for tests |
| Membership | `svc/sync/client.rs` `Member` | create a group, join by invite code, recovery key, account; invite; remove a computer and move the key to a new generation; attach an account to an anonymous group |
| Service in the app | `svc/sync/service.rs`, `sync_cmd.rs` | keys in Credential Manager (`Glyx/@host/@sync/member-N`), the rest in `state\sync.json`; one thread runs the rounds (when the store has just saved, when the server reports that another computer wrote, and every 15 s as a safety net; when the server is lost, every 10 s for the first two minutes, then every 30 s), one `watch` thread holds a call that waits 25 s at the server and wakes the other thread; `status` never waits for a round. **Pace** (§7.8): with the window hidden or battery saver on, a round every 5 minutes (15 with a folder) and the waiting call at the server rests, a save here still goes at once, and the window shown again pulls at once; on a metered connection or battery saver only `user` data is sent, the rest waits (`Pace`, `Engine::thrifty`); the status says why it is slower (`slow`) |
| Server | `src-tauri/crates/sync-server` (`glyx-sync`) | axum; data is files in a folder (a group's blocks: one line appended to `blocks.log` per write, folded into `blocks.json` when the journal grows long; `meta.json` keeps only the computers, the keyring and the invites); a signature on every call, replay protection, wrong guesses counted per IP; past 30 wrong passwords in 10 minutes for a login, each further try must wait, 1 second then doubling, 60 at most (429 with `Retry-After`), instead of being refused outright; `/kdf` gives a login with no account costs like a real one's, its salt made from a server secret (`secret.key`), so it tells no login apart; accounts; quota per group; README and Dockerfile Eighth pass: deleting a block (`DELETE …/o/{name}?expect=`), a batch written all or none (`POST …/batch`, one journal line), `HEAD` of a block; the wait after wrong passwords is per login *and* address (a guesser at one address does not take the owner's turn at another), and past 200 wrong ones from everywhere in 10 minutes every try waits 60 seconds. |
| UI | `src/sync-settings.js`, `src/sync-setup.js`, `src/sync-data.js`, the *Sync* row in *Data health* | turn on, join a group, preview, computers and invite codes, choice per plugin (shared, one copy per computer, stays on the computer), dashboard, held changes, log, leave the group. With sync off, the three ways stand side by side (§10), then the fields of the one chosen; a recovery key or a group's code, shown once, has to be typed back, its last 4 characters, before its dialog closes. A strip under the title bar (`src/sync-strip.js`, in the style of the failed-save one) when this computer was removed, lacks a key, the server is full, a change is held, or the sync place has not been reached for more than 15 minutes; the status carries the reason (`reason`) and the last good round across restarts (`lastOk`) |
| Dashboard (§6.4) | `svc/sync/board.rs`; `engine/board.rs`; `sync_cmd.rs` `AppDashboard`; `settings/backups.rs` `board_parts`, `board_apply`, `board_claim` | by page: each shared page a block (`page:<id>`, by its name when it has no `id`), one block for the order of the shared pages, one for what every computer has alike (theme, profiles, pet, assistant, services, apps; moments are each computer's own, [profiles.en.md](profiles.en.md) §6.2); `window`, `label` and a page with `sync: false` (its tab's right-click menu: *Only on this computer*) are each computer's own, with what the widgets on it keep. What comes is written to glyx.yml the way Settings writes, backed up first; a file with comments waits for the user (*Apply* / *Keep mine* in *Settings › Sync*, the strip under the title bar), unless they chose *Always save*. Turned on per computer |
| Change and forgotten password (§4.6) | `client.rs` `change_password`, `reset_password`; server `PUT /v1/account/password`, `PUT /v1/g/{g}/account/password`; *Settings › Sync › More › Account › Password* | change with the current password, or, if it is forgotten, with the recovery key from a computer of the group (the server compares the recovery key's id); the group's root is wrapped again, no block is encrypted again; every earlier sign-in session stops being valid A change of password needs the current one too (`old`), not a session alone; changing the password, the second step or the email, and removing a computer from the web page, needs a session made in the last 10 minutes (`fresh_bearer`, `FRESH_MS`); the code that ends a change so begun (`totp_on`, `email_verify`) goes with any session, as the code itself is the proof and is good for 10 minutes only. |
| Knowing where a change came from (§11.3) | `bridge.rs` `tell_sync`, SDK `stateChanged` | the page receives `info.by === "sync"` and `info.device = { id, name }`; the computer's name travels in the block (encrypted) |
| Notes of deleted items by floor (§7.6) | server `ack` returns `floor`, `engine.rs` `audit`, `storage/remote.rs` `gone_trim` | when every computer still in use has read up to the write the key is at, notes of deleted items older than 30 days are cleared; otherwise they are kept 180 days |
| Preview on first joining a group (§7.6) | `engine.rs` `preview`, `service.rs` `keep` | both sides have data: the joining computer starts paused, and *Settings › Sync* says how much it will receive, merge and send, per plugin; nothing is merged until *Start syncing* is pressed |
| Log (§7.12) | `engine.rs` `Event`, `service.rs` `say_log`, `state\sync-log.jsonl` | sent, received, merged, held, could not open, fetched again, offline, joined and left the group; plugin names and keys, no data; the last 400 lines in *Settings › Sync › More › Activity*, the file trimmed at 512 KB |
| Cross-check (§7.12) | `engine.rs` `cross_check`, server `PUT /v1/g/{g}/ack` | a keyed hash of the value; a mismatch at the same write means fetching again, once per block; 12 blocks per round, working through the whole index |
| Version history (§7.5) | server `store.rs` `put_block`, `History`; `GET …/o/{name}/versions[/{seq}]`; `engine.rs` `versions`, `restore`; *Settings › Sync › Earlier versions…* | the server keeps the earlier write of each block (`--history`, default 30 days, 20 versions per block, writes less than 5 minutes apart count as one version, in total no more than the group's quota). Putting back: set, map, list and table take the items back as an import does (nothing present is lost); a single value replaces the current one, and the replaced one goes to `@lost/`. A safety backup is made first |
| Web console (§5.5) | `crates/sync-server/web/` (`index.html`, `console.js`, `kdf.js`, `argon2id.js`), served at `/` | sign-in with a key derived from the password **inside the page** (Argon2id at 64 MB written in plain JavaScript, about 1 s; SHA-256 and HKDF written by hand so it also runs over `http` on a home network); list of computers, pending invite codes, log, storage used; remove a computer. Loads nothing from elsewhere (CSP `default-src 'none'`), the session lives only in the tab's memory |
| Removal from the web, a member computer rotates the key (§5.3) | server `rotate_due`, `members`; `client.rs` `news`; `service.rs` `look` | the server refuses the removed computer at once; the `changes` reply says "key needs rotating", the first member computer to see it rotates the key itself and the server records it as done |
| A new computer joins (§5.4) | `service.rs` `look`, `joined` in the status; the *New in your group* group | the server counts each change of the computer list; the waiting call ends as soon as that count changes, so the other computers say "HOME joined" within a few seconds, until the user presses *OK* or *Not me: remove it* |
| A computer replaces an old one (§5.7), copies of a removed computer (§6.1) | `engine.rs` `forget`, `copies`; `storage/remote.rs` `copies_all`; the buttons *This computer replaces it…* and *Forget it everywhere…* | the new computer takes the old computer's per-computer data (merged into its own copy as an import), writes an "end" into the old computer's blocks so every computer drops that copy, then removes the old computer. *Forget* does the second part without taking anything. By hand, with no machine mark to suggest it automatically |
| Compare with the server (§7.12) | `engine.rs` `preview` (plus `same`), the `sync_check` command, the *Check* button | reads every block of the group, writes nothing: how many items it would receive, how many differ, how many it would send, and how many are **identical** on both sides |
| Hiding sizes (§7.11) | `engine.rs` `pack`, `padded` | the block body is padded to a multiple of 1 KB (up to 16 KB), then to a multiple of 16 KB, with a zstd frame that decompression skips |
| A plugin's `merge` (§11.2) | manifest `"merge": true`; `storage/remote.rs` `group_in`, `merge.rs` `merge_held(set)`; `bridge.rs` `tell_held`; SDK state `merge` | a single value both computers changed: the other computer's copy waits at `@import/<key>`, the plugin's page receives both and writes the result; while it waits, this computer does not send its own copy over it |
| Version vector in the block | `engine.rs` `Vector`, `includes`, `join`; the block's `seen` field, the index entry's `vector` | each block says which writes of each computer it includes (the key's version number on that computer when it was sent). A block may **replace** the copy here only when nothing has changed here since the last agreement **and** the block's vector lacks nothing compared with the vector this computer holds; if it lacks something, merge and send again. Catching up over several unseen writes is still a replacement. Thanks to this, a place that accepts a "blind" write or puts back an old block does not lose anyone's change |
| Transport through a folder (§8) | `svc/sync/folder.rs` `FolderTransport` | a block is the file `<folder>/o/<name>`; each computer numbers the times it sees a file change (size, time, then hash) itself, in a file of its own (`state\sync-folder.json`); writes go through a temporary file named after the computer, then a rename; everything that is not a block (half-written files, "conflicted copy") is ignored |
| Group in a folder, no server (§4.3, §8) | `svc/sync/folder/member.rs` `FolderMember`, `FolderLine`; `who.rs` `Who`; *Settings › Sync › Where: A folder* | beside `o/`: `glyx-sync.json` (the group, the root wrapped with the group's code), `k/<generation>.json` (one file per generation of the key, in the form of one generation of the server's keyring; the `keyring.json` of the first groups is still read), `d/<computer>.json` (the public key, the sealed name, and a tag only a holder of a generation from the last removal on can make), `r/<computer>.json` (a computer removed: a file of its own, written over by nobody), `i/<id>.json` (an invite code, its expiry inside the sealed part). Joining is by **the group's code** (26 characters, shown once) or by an invite code of at most 7 days (Settings makes the 1-day kind). The service asks the same things of both kinds of member (`Who`); what only a server has (account, password) answers "a group in a folder has none". Each computer remembers the computers it found with a valid tag (`known`) and counts them as members until they are marked removed: a sync program that carries a new generation of the key before the records it tagged again does not make the next change of key leave them out; while a record is tagged with a generation that has not reached this computer (the folder is still carrying another computer's change), this computer does not move the key on, and tries later A record tagged with a generation that has not come makes a change of key wait a day at most, and *Computers* says so meanwhile. |
| Removing a computer without a server | `member.rs` `remove`, `rotate`; `engine.rs` `reseal`, `outdated`, `floor_epoch`; `crypto.rs` `cut`, `member_tag` | mark the removed computer's record, move the remaining computers to a new key generation and give them new tags, then **seal every block again with the new key**. From then on a block under the old key is not accepted: a computer that sees one sends its own copy over it. A removed computer that sees its removal mark stops, as when a server refuses it; writing its old record back does not make it a member again, because the mark is a file of its own and it cannot make a tag under the new key. **Two computers that remove two others at once** (before the sync program has carried the files): their new generations differ in the low 16 bits (`next_epoch`), so both are kept and the higher number is the newest; a newest generation still wrapped to a removed computer is followed by one more change of key, by whichever computer sees it first (`stale_ring`) |
| `host.device()`, `host.sync.status()` (§11.3) | `bridge/call.rs` `device`, `sync.status`; `service.rs` `status_for_pages` | this computer's id and name; `off, syncing, synced, offline, paused, error`, the last time, whether changes are waiting for the user. Does not expose the server or the account |
| Several keys, one write (§7.10) | `storage` `state_write_many`; `bridge/data.rs` `state.write`; SDK `host.states.write`; `engine/batch.rs` | a page writes several states of its plugin in one call, all or none, under one hold of the lock and one save (Notes uses it at every save: the note's text by compare-and-set, `cas` with `rev`, with the list). Keys saved in one save go in one batch: each block carries `batch: { id, of }`, `of` being the writer's revision of each key; a receiving computer waits until every other block of the batch is at the place at that revision or later, then takes the whole batch and tells the pages once. A block written over since by a later write is taken on its own; one that does not come within 2 minutes is no longer waited for A server takes a whole batch or refuses it (`put_many`, `POST /batch`); a save the place refused stays together for the next push (its keys do not go one by one meanwhile, the other keys go on), and at the third refusal its keys go each on its own; a save of more than 64 keys goes key by key from the start, as the server takes no more in one call; a folder, WebDAV or S3 writes block by block, and a receiving computer still waits for all of them. A push the sync place does not answer leaves the saves not yet sent to go in a batch at the next push, not key by key. |
| Chunking (§7.11) | `engine/parts.rs`; `crypto.rs` `part_name` | a group over 256 KB (as JSON) is cut by content (a rolling hash over the bytes, parts of 64 KB to 1 MB, about 128 KB on average), each part a block named `p` + a keyed hash of what it holds; the key's block only lists the parts. A part this computer knows is there (for a day) is not sent again: changing one item of a 600 KB table sends 2 to 3 blocks. The parts this computer received or sent are kept in `state\sync-parts` (named by content, so never out of date, checked again when read), so a later change fetches only the new parts; a part unused for 30 days is let go of, and leaving the group deletes the folder. A pull passes over parts; a block missing a part waits up to 10 minutes. A part no block has listed for more than 30 days is written over with an empty one (once a day, by an engine of its own) Eighth pass: a removal does not seal parts again (snapshot lists it does); a computer asks `HEAD` before sending a part it does not know is there; the frequent look at a folder passes over parts; a part no block lists is **deleted** at the second clean-up a day after the first; parts kept on a computer take 256 MB at most. A block of the smallest size at the server may be a part written over as empty (a server that deletes no block): `HEAD` takes it for not there, so the part is sent again (`EMPTIED_MOST`). An old part found at the sync place and listed without being sent is looked for again once the block listing it went (`recheck_reused`; left to the next push when the place does not answer), and sent again if another computer deleted it meanwhile; `collect_parts` also reads the blocks written while it read the others, before anything goes. |
| Text being typed (§7.11) | `engine.rs` `typed`, `Round::later` | a `user` value over 4 KB: its first change after a quiet while goes at once; changed again within 30 seconds, it waits for 10 seconds of quiet, 30 at most from the first change not sent; the round says when to come back. At Quit everything goes Plain values only: a large list or map changes a click at a time, and each goes at once. |
| A folder group's new code | `member.rs` `new_code`; `service.rs` `new_code`; *Settings › Sync › Computers › Group's code* | a new root for the group, which the new code opens; the key moves to a new generation, wrapped to the new root and the members, with the new root's `first` mark, and every block is sealed again (as at a removal). Whoever holds the old code or an old copy of `glyx-sync.json` opens only what was written before; the group's computers go on without typing anything; old invites stop working |
| Snapshots at the sync place (§4.2) | `engine/snapshots.rs`; `service.rs` `snapshot_up`; `backup.rs` `newest_whole`, `restore_from`; *Backup › Restore › Data* | once a day, this computer's newest data backup (its whole chain) is sealed and sent in parts as a large value is, with a list block whose name starts with `s` (a pull passes over it). 7 days, 4 weeks and 6 months of each computer are kept; parts no list names are collected. *Data backups* lists every computer of the group's under *At the sync place* and restores one as a local one (merged, a safety backup first). Server and folder alike |
| Windows Hello before changes of rights (§5.6) | `sync_cmd.rs` `here_in_person`; `svc/lock/hello.rs` | removing a computer, a new group's code, letting go of or taking over another computer's data, taking another's place: Windows Hello signs a word with a key of its own, `@sync`, first. A PC with no Hello set up has Settings' confirmation alone. A debug build run by a test skips it (`GLYX_SYNC_NO_HELLO`) |
| The machine mark (§5.7) | `svc/sync/mark.rs`; `crypto.rs` `machine_mark`; server `PATCH …/devices/{device}` `mark`; record `d/<device>.json` `mark` | a keyed hash (the group's names key) of the hardware id Windows notes (`HardwareConfig\LastConfig`, else `MachineGuid`). A computer joining while another of the group has the same mark: Settings asks "This computer looks like OFFICE" and offers *Take its place* (take over that one's own data, then remove it) |
| Remote erase (§5.3) | server `DELETE …/devices/{device}?erase=1&proof=…`, code `ERASE` with `proof`; `client.rs` `erase_proof`, `erase_asked`; removal mark `r/<device>.json` `erase`; `engine/copies.rs` `erase_synced` | removing with *erase it there*: at its next call (or next look at the folder), that computer forgets its keys and erases the states it synced, the other computers' copies it kept, its data backups and the parts it kept. A computer that never comes back never erases. Only on a member's word (§16.8): through a server, the proof the removing computer made with the space's key, checked with the newest generation the removed one holds; in a folder, the mark's tag under a generation from the floor's step on, the keyring read first |
| Second step and email (§4.4, §4.7) | server `second.rs`, `mail.rs`, `api/account.rs`; `client/account.rs`; `service/account.rs`; `src/sync-account.js` | TOTP (RFC 6238, 30 s, 6 digits) can be turned on for an account, with 10 backup codes; while on, every sign-in with the password needs a code, a code never works twice, wrong codes count as wrong passwords. With `--mail` (SMTP through `lettre`, rustls) a verified email can be added: the owner is emailed when a computer joins, and with TOTP off a new computer signing in types a code sent by email |
| A group through WebDAV and S3 (§8) | `folder/place.rs` `Place`, `Local`; `place/webdav.rs`, `place/s3.rs`; *Settings › Sync › Where: A folder › Kept in* | every touch of a folder group's shared place goes through the `Place` trait; three places: a folder on disk (as before), WebDAV (PROPFIND, GET, PUT, DELETE, MKCOL; Basic over https), S3 (path-style, so MinIO, R2 and B2 too; Signature V4 done with `ring`). The group is the same group: the same `glyx-sync.json`, `k/`, `d/`, `r/`, `i/`, `o/`. The address is in the state file, the password or keys in Credential Manager. Asked again every 10 s (disk: 3) |
| Spaces and collections (§6.3, §6.7) | `engine/spaces.rs`; `service/spaces.rs`; `crypto.rs` `seal_as`, `open_as`, `space_of`; `src/sync-data.js`; manifest `"collection": "key"` | as §16.7 says: a space has keys of its own, format-2 blocks, the list and the keyrings are blocks of *Everything*, a computer outside a space neither names, opens nor takes its blocks; moving a plugin or a collection to another space sends it again under the new key and deletes the old blocks, and a computer outside the new space deletes its copy; coming into a space reads from the start again, being taken out lets go of the keys. The page shows spaces as a table of computers (§6.2, `sync_spread`); the commands that make, rename, change who is in and stop using one by name stay (`sync_space_*`, `sync_assign`), for the smoke. Windows Hello is asked before each |
| The cut of a space when a computer is taken out (§16.7) | `engine/spaces.rs` `space_cut`, `reseal_space`; `engine.rs` `outdated` | a generation that leaves a computer out is the space's cut; a block of the space under a generation before it is not taken, and the computer that holds its own copy sends it over it; the computer that made the cut seals the space's blocks again with the new generation |
| Data of a space this computer is not in (§6.3) | `engine/spaces.rs` `outside_data`, `drop_outside`; `service/spaces.rs` `outside`, `outside_drop`, `outside_keep`; `sync-settings.js` `outsideRow` | what moves to a space this computer is not in (or what it held of one it was taken out of) no longer syncs, but its copy here is deleted only when the user says: *Settings › Sync* asks under *Waiting for you* (*Keep here* / *Delete here…*), the status has `outside`, the strip under the title bar says it; *Keep here* is remembered (`keptOutside` in `state\sync.json`) |
| Options per computer (§6.4) | `device_options.rs`; `src/device-options.js`; `bridge/acts.rs` `config_patch` | an option the manifest marks `"device": true`, or one the user ticks under *Only on this computer* below a widget's options, is kept in `state\device-config.json` by widget id and laid over glyx.yml's value as the config loads; glyx.yml keeps the shared value. A widget's own `host.config.patch` of it is kept there too. The place of Weather, Weather scene and Air quality (`location`, `latitude`, `longitude`) is each computer's own; a copy of a widget takes them along, and those of a widget no longer in the config are let go of as Glyx starts |
| Collection labels a page sets (§6.7) | `storage/remote.rs` `col`, `set_col`, `take_col`; `bridge/data.rs` `state_collection`; SDK `host.state(...).collection(name)`; `engine/spaces.rs` `collection_in`, `leave_moved`, `take_moved` | a state declaring `"collection": "label"`: a page puts each key in a collection (`@meta.col`, which goes with the key as `rev` and `t` do); a label that takes the key to a collection in another space takes its block there, and where it was a `moved` block (no value, only the new label) tells the computers outside the new space, which ask their user; one in the new space takes it as the next change (the agreement moves to the new name) |

### 16.2 Where it differs from the design

- **Invite codes are 14 characters long** (`XXXX-XXXX-XXXX-XX`: 64 bits and a check character), not 12.
- **Computer names are not encrypted from the server.** This lets the web console, and later email, show the name; the server already knows each computer's IP and times.
- **The value that lost in a single value is kept on the computer that merged**, not always on the computer that lost: that computer is the only place that holds both copies. *Settings › Sync › Replaced by a later change* lists them; *Put it back* makes that copy the value (written as a new change, so it reaches every computer) and keeps the copy it just replaced in its place, so the change can be undone; after 30 days they are cleared automatically (`storage/remote.rs` `lost_list`, `lost_put`, `lost_restore`; `service.rs` `sweep_lost`).
- **Two computers change one page of the dashboard**: the copy at the sync place first wins (no clocks are compared); the other computer's glyx.yml is backed up before it is replaced (*Backup › Restore › Config*), and that computer keeps its own copy: *Settings › Sync* and the strip under the title bar ask *Keep theirs* / *Put mine back* (`engine/board.rs` `put_board_back`; kept with the index, so still there after Glyx closes; when the other computer changes that part again, what was kept stays until the user chooses, and says whether the other now deleted or changed it). A page this computer deleted that the other changed, or changed that the other deleted, is said as such; once this computer changes that page again, what it had before is no longer there to put back (it would go over the newer one). A part of the other computer's that does not go in glyx.yml here (the file would not be valid, or cannot be written) is not tried again until a newer one comes, glyx.yml here changes (or reads again after it did not), or Glyx starts again (the part is kept with the index), and this computer's of that part waits meanwhile, so neither goes over the other. A part that comes while glyx.yml does not read waits the same way, neither compared nor put in (a page deleted there is not taken for deleted here too). Once a part is in, this computer notes what it holds as what was agreed: an order naming a page it lacks (or a page under the key of one it keeps its own of) is not sent back, so the two do not send it back and forth for ever. A page that comes after the order block naming it (changed after the order was last written; a computer that starts sharing its dashboard; a part tried again) goes in together with the group's order (`board_order`, kept with the index), so it lands where the order says and is not left at the end, with that order then sent over the group's. A glyx.yml that is missing or empty counts as not read, not as a dashboard with no pages (which would tell the other computers every page was deleted); a widget with no `id` on a page kept on this computer is this computer's own under the id the dashboard numbers it by (`board_parts_of`). The order of the pages is sent last, after the pages it names. Two computers changing two pages both keep their change. The whole-file block of the version before (`dashboard`) is no longer read: the computers of a group need this version to share the dashboard. Version 1.0 calls Sync a *Preview* (a word beside the page's name, a line at the top of it). Which pages are this computer's own is known before anything is taken (`read_board_own`), so a widget on one never takes the data of another computer's widget of the same id; while glyx.yml does not read as a config the pages last read stand, and when Glyx starts with such a file no widget's own data is sent or taken until it reads (`board_read`); turning dashboard sharing off lets go of what of it waits.
- **Per-widget state (`@w/<id>/…`) goes with the dashboard**: synced on the computers that share the dashboard (where a widget is the same widget, with the same id), by its class as a plugin's state is, except `"device"` (taken as `"local"`); a computer that keeps its own dashboard neither sends nor receives it. Sharing turned on later, that computer asks again for the widgets' blocks it saw go by (`engine.rs` `share_dashboard`, `widget_class`).
- **Waiting for changes uses one long call** (`changes?wait=25`), not WebSocket or SSE: it passes through every reverse proxy, and a lost connection is only a failed call. The 15-second round still runs as a safety net. If a round cannot move the cursor forward (a block needs a key this computer does not have yet), the waiting thread rests 30 s instead of calling again at once.
- **Removing a computer = the server refuses its signature + a new key generation.** There is no separate sign-out or erase command: the removed computer receives a `REMOVED` refusal on its next call, stops itself and forgets the keys; its data stays. Old blocks are not encrypted again.
- **Block names are hashed with the name key of the first generation**, fixed, as designed; a plugin's `epoch` (*Delete all*) does not travel: each computer has its own `epoch`, and *Delete all* spreads as one deletion per key (the fuse will hold it and ask).
- **The other computers' copies are in one entry, `@dev/<key>`** (`{ <computer id>: { name, at, v, value } }`), not in one key `@dev/<computer id>/<key>` per computer: one read gets them all, and there is no need to discover which computers exist. Block names on the server are still per computer. Removing a computer does not delete its copy on the remaining computers; *Forget it everywhere…* under *Settings › Sync › Computers* deletes it on every computer (§16.1), and so does the plugin's *Delete all*.
- **`weeks`, `days` of Claude usage and ChatGPT usage are `"device"`.** The card's token chart also says how many the other computers counted in the same 7 days ("+ 4K on HOME", hover to see each computer; `sdk/ai-usage.js` `tokenDays`); the bars are still this computer's. The quota week (`weeks`) is not shown per computer yet. Network's `devs` stays `"local"`: the list of devices on the home network has no reason to go to the office computer.
- **Notes of deleted items live 180 days** (`GONE_MS`, 90 before) for sync through a folder too, exactly the *stale* computer threshold of §7.6; with a server they are cleared earlier by the floor. The server leaves computers absent for more than 180 days out of the floor calculation.
- **A computer that comes back after more than 180 days away does not start over as on its first time** (unlike §7.6). Starting over means importing every key, including keys it never changed, and so everything the other computers deleted in half a year comes back. Going on by the index, keys it did not change take the other computers' copies as they are (deletions included); only at keys both sides changed can an item deleted on the other computer come back, because the note of the deleted item is gone. So Glyx does exactly two things: a safety backup before catching up, and a line in the log that says so plainly (`service.rs` `STALE_MS`; the time the last round went through is in `state\sync.json`).
- **Changes held by the fuse are not forgotten when Glyx restarts**: the cursor stops before the held block, so the next round asks about it again (the held list is not saved, the index is). Before this, a restart lost the question, and this computer's next write would merge over the other change without saying anything.
- **The web console does less than §5.5**: it does not change the email, delete the account, or cancel invite codes (it only counts them and states their expiry); *Sign out* ends every web session of the account. It cannot change the password: that needs opening the group's root, which means ChaCha20-Poly1305 in the browser.
- **History is "the earlier write", not every write.** Typing continuously for 5 minutes leaves exactly one version (the one before the last write of that burst). The server does not know which block belongs to which plugin, so *Earlier versions…* goes from plugin to key and only then to the versions. Only `shared` keys; per-computer copies have no history in the UI. *Look* shows the old value readably (a single value as text, a list or a map as rows by each item's most telling field, 50 rows at most, *Show raw* for the text as it was), not yet the way the plugin draws it.
- **Replacing an old computer**: the machine mark (§16.1) recognises the same PC (its hardware id; `MachineGuid` without one). A new disk or a new PC is still done by hand (*This computer replaces it…*), and the new computer keeps its own name.
- **A computer's "end" block is written by another computer.** The rule "each computer writes only its own copy" has exactly one exception: a block that carries no value and says who moved it (`moved`). A block that carries a value under another computer's name is still refused. Every member holds the space's key, so this guards against mistakes, not against a member acting on purpose.
- **A group in a folder lacks what a server does**: no accounts, no web page, no version history, no cross-check, no floor for clearing notes of deleted items (they are kept the full 180 days), no knowledge of which computer was last seen when. Changes arrive after a few seconds on a shared folder (the folder is looked at again every 3 s), and through OneDrive they take as long as it takes to carry the file. An invite code cannot be forced to single use; its file is deleted when it is used, and every invite code is deleted when the key changes.
- **The group's code is the recovery key**, and the main way in: anyone who has the code and can read the folder can join. If the code leaks, it can be changed (*New code…*, §16.1): the old one stops working, and whoever holds it opens only what was written before.
- **Removing a computer in a folder does not take back what was written before**: anyone who can still read the folder can still read the old ciphertext if they copied it, and anyone who can still write to the folder can still delete everything. Sealing again only ensures that what the removed computer **writes after that** is not accepted. Between the key change and the end of sealing again (one operation, a few seconds) one of its writes can still get through.
- **A member that has not yet learned the new key and writes with the old key** also has that write refused, because it cannot be told apart from a removed computer; the write is not lost: once it can read the new key, that same computer sees the block is missing its write (vector), merges and sends again.
- **`merge` runs in the page, not in the host**, and has no `base` (the host does not keep the last common copy): `merge(mine, theirs)`. `host.device` is a call, `host.device()`, like everything a page asks the host. If a plugin declares `"merge": true` and its page has no `merge` function, the other computer's copy is taken by the import rule (the copy here stays as it is).
- **Dry run mode (§7.12) is one comparison on request** (*Check*), not a mode left on for weeks that "runs without writing".
- **Signed calls: the timestamp may not be more than 2 s ahead of the server**, and the server does not accept signed calls in the first 2 s after it starts (the client reads the server's time again, waits, then calls again). This way, keeping nonces in memory is enough: a call captured before a restart cannot be replayed after it. A write's `expect` is in the address (`?expect=`), and so in the signature.
- **An invite code states the newest key generation it carries** (`epoch`): the server refuses an invite code that lacks the newest generation and cancels the old codes when the key changes; the computer making the code reads the keyring again first. A computer joining the group makes the keyring "change version", so a computer rotating the key at the same moment is refused, reads the computer list again and wraps the new key to the computer that just joined too.
- **Timeouts per call**: 20 s of silence counts as a dead connection; the waiting call and large blocks have their own timeouts (the wait + 20 s, plus 1 s per 16 KB sent). Before this it was 60 s for every call, and a hung connection held the service's lock that whole time.
- **The preview is not kept across a restart**: if Glyx closes partway, next time the computer is in the *Paused* state, and pressing *Resume* merges. The safety backup made before joining the group is still there.
- **Batches**: a server takes a whole batch or refuses it; a folder (disk, WebDAV, S3) cannot, so each block of a batch still carries its mark and a receiving computer waits for all of them itself, 2 minutes at most, on every place. Notes writes a note's text and the list in one write at every save.
- **Chunking by the bytes of the JSON**, not by item as `disk.rs` `split` does. Part names start with `p` (snapshot lists: `s`), so the sync place knows which blocks are parts. Parts are collected by deleting them; a server from before blocks could be deleted does not collect.
- **Text being typed**: its first change after a quiet while goes at once (unlike §7.11, which waits for the first too).
- **Pace with the window hidden**: the waiting call at the server rests too, not only the pulls grow sparser; the host tells the strip under the title bar when the status changes in what the person sees of it (`glyx:sync-status`), not at every round; the strip still asks every 2 minutes and when the window comes back, to say when it has been offline long.

### 16.3 The questions of §15, as settled to build

| # | Settled |
|---|---|
| 1 | No shared default server. The server address field in *Settings › Sync* is empty; the user runs `glyx-sync` themselves or uses a server they trust |
| 2 | Authenticator does not sync |
| 3 | Several spaces, as §16.7 says; one (*Everything*) unless made |
| 4 | A remote erase comes with removing a computer, after Windows Hello (§16.1) |
| 5 | An account on a self-hosted server is a username; email only when the server has `--mail` |
| 6 | `kind: "state"` is local by default |
| 7 | The value that lost is kept at `@lost/` for 30 days, counted in the plugin's quota like any key |
| 8 | At a different data version, that key waits at `@import/`, the other keys go on |
| 9 | The old-style sync through a folder stays as it is, side by side |
| 10 | The minimum version as in §14.1, plus the whole-file dashboard, list order and cross-check |
| 11 | Add `argon2` for account passwords |
| 12 | Removing a computer, a new group's code, letting go of or taking over another's data, taking another's place ask for Windows Hello first, where the PC has it |

### 16.4 Tests

- `cargo test --workspace`: `svc::sync::crypto` (5), `svc::sync::engine` (14: one copy per computer of a per-computer state, notes of deleted items cleaned up once every computer has read them, preview and log, held changes survive a restart, there and back, edits made apart then meeting, single values, two computers that both have data, fuse, disabled plugin, hostile server, **three computers doing random operations from a seed, which must then be equal**, dashboard, list order, cross-check), `svc::sync::client` (4, **with a real `glyx-sync` running in the test**: morning at the office and evening at home, removing a computer and changing the key, the server's rules, signatures and replay), `svc::storage::order` (3), and a test of two computers on one folder for list order; the server crate (1).
- `tools/smoke/sync.mjs`, on the real app: one `glyx-sync`, two Glyx. Creating an account, an invite code typed in lower case, data showing on the other computer without a reload (0.6 s when running steadily; 1.6 to 3 s the first time after joining the group), deletions spreading over and not coming back, *Settings › Sync*, removing a computer, signing in again, the shared dashboard; the preview screen on both joins; the log in Settings and in the file; the commands for the value that lost; **the server killed outright (kill) and started again**: each computer keeps what it wrote meanwhile, both report *offline*, and 7 seconds after the server is back each computer has what the other wrote. 51 checks. `GLYX_TIMES=<n>` measures n more rounds in each direction; `GLYX_SYNC_URL=<address>` uses a `glyx-sync` that is already running.
- Docker image: built from the crate's `Dockerfile` (Docker 29.9, 2026-11-30), runs as user `glyx` with its data in `/data`, and `tools/smoke/sync.mjs` with `GLYX_SYNC_URL` pointing at the container passes 45 checks (all but the steps that need the server's folder and process). `GLYX_SHOT=<prefix>` saves screenshots of the *Settings › Sync* page.
- `svc::sync::client` also covers changing the password and resetting it with the recovery key (5 tests); the smoke test does both on the real app, then has the home computer sign in with the password just reset (52 checks in a default run).
- `GLYX_SMOKE_USAGE=1 node tools/smoke/sync.mjs` adds a Claude usage card to both computers and tries the per-computer class on the real app (each computer counts its own tokens and sees the other computer's numbers, the chart's legend line; 55 checks). **Off by default**: that card reads this computer's real Claude sign-in and calls the provider's usage API, and a few runs in a row get a 429.
- After the code review (§16.6): a removed computer cannot rejoin with an invite code and a made-up key is not accepted (`client`), a server restored from an old copy (`engine`).
- `svc::sync::service` (1, with a real `glyx-sync` in the test): a computer that already has data joins the group, gets the preview, and nothing is merged until it is told to go ahead; the log of both computers; a computer away for more than 180 days; leaving the group.
- `node --test test/sdk/state.test.mjs`: `by: "sync"` with the computer that made the edit, and `devices` of a per-computer state.

- Second pass (2026-11-30): `svc::sync::engine` 19 tests (added: single values merged by the plugin; an earlier version brought back and carried to the other computer; a lost computer dropped everywhere or taken over by the computer that replaces it, and a value written under another computer's name rejected; block sizes padded in steps), `svc::sync::client` 11 (added: a call captured before the server restarts cannot be replayed, and `expect` is inside the signature; wrong guesses counted by the address behind the proxy and by login name, whether the web page is served or not; a computer joining just as the key changes still gets the new key; a silent server given up on after 5 seconds in the test), `svc::sync::service` 2 (added: a newly joined computer is announced once; *Check*; earlier versions through a real server; removal from the web, then the remaining computer changes the key by itself, exactly once), the server crate 3 (added: history limited by number of versions, by time between them, by size; the caller's address behind one and two proxies).
- `node --test "test/sync-web/*.test.mjs"`: the web page's Argon2id matches the `argon2` crate on 13 parameter sets (among them 64 MB, 3 passes: 0.9 s in Node 24); SHA-256, HMAC, HKDF match Node's; **the sign-in key the page derives is exactly the key from Glyx's `password_keys`** (the same constant in the Rust test and the JS test).
- `tools/smoke/sync.mjs` (79 checks in a default run): adds the "HOME joined" message on the other computer and in Settings; *Check* sees both sides the same; **earlier versions**: a task deleted by mistake is looked at again and brought back on both computers; **a hung connection** (a script in the middle acts as a TCP relay and stops passing bytes without closing anything): Glyx reports *offline* after 20 seconds, Settings still answers, and once the connection is reopened the two computers meet; **web**: the page is served with a CSP, a key derived by the page's own code (run in Node) signs in to the Glyx account created earlier, HOME is removed from the web, HOME stops, OFFICE changes the key by itself, HOME signs in again and reads what was written with the new key; **Quit while the connection hangs**: Glyx exits in 0.3 s.
- **Behind a reverse proxy with TLS** (Caddy 2 in Docker, with a certificate from its own private CA; `GLYX_SYNC_URL=https://localhost:18443`, `GLYX_SYNC_CA` so that the debug build of Glyx trusts that CA): 67 checks pass, a change reaches the other computer in 0.9 to 1.6 s. Without `--proxy`, the server sees every caller as `127.0.0.1`; with `--proxy 127.0.0.1` it sees `172.17.0.1` (the address Caddy reports), and 21 wrong guesses through the proxy block exactly that address while calls straight to the server are still answered.
- The web page in a real browser (Chromium): sign-in in 1.5 s including Argon2id, the list of computers and the log correct, no errors in the console, *Sign out* goes back to the sign-in screen.
- Skewed clock on the real app: `GLYX_SERVER_CLOCK=600000` makes a debug build of `glyx-sync` run 10 minutes ahead of this computer (`--clock`, not in the release build): 80 checks pass, each computer knows how far off it is, and *Settings › Sync* says so once the skew reaches 2 minutes.
- Docker image rebuilt with the web page inside, and the smoke test run through the container (67 checks).

- Third pass (2026-11-30): `svc::sync::engine` 20 tests (added: a place that accepts a blind write, in both directions, with deletions; two single values written past each other; a place that serves an old write as new; catching up does not produce a value that "lost"; an old index without vectors. Remove the vector rule and this test fails exactly where it should: computer A loses its note), `svc::sync::folder` 3 (how the folder is numbered and how it refuses, junk ignored, waiting for changes; two computers on one shared folder; **two computers, each with its own copy of the folder, and a "sync program" that copies files back and forth late and over each other**: no one loses anything, even when a computer loses its numbering file). The smoke test on the real app still passes 79 checks with blocks that carry vectors.

- Fourth pass (2026-11-30), groups in a folder: `svc::sync::folder::member` 3 tests (creating a group, joining with the group's code and with an invite code, an expired invite code, a wrong code, a folder that is not empty, computer names not exposed in the folder, a made-up key in the keyring not accepted; **removing a computer**: the removed computer stops, cannot open new blocks, the blocks it writes in secret with the old key and the record it writes again for itself are both rejected, the next key change does not wrap to it; **a member that does not yet know the new key writes with the old one**, two copies of the folder carried by a "sync program": nothing lost), `svc::sync::service` 1 more (two services through one folder: joining with the code, the message about a newly joined computer, *Check*, invite codes, password sign-in answering "no account", a rebuilt service is still that member, removing a computer then sealing again, leaving the group). `GLYX_SYNC_FOLDER=1 node tools/smoke/sync.mjs` on the real app: 26 checks pass (two Glyx through a temporary folder: the folder holds nothing readable, computer names included, joining with a code typed in lower case, the preview, a change reaching the other computer in 1.5 to 1.9 s, Settings, invite codes, removing a computer, the old invite code no longer valid, rejoining with the code and reading what was written with the new key). The smoke test through a server still passes 79.

- Fifth pass (2026-11-30): `svc::sync::folder::member` 1 more test (two computers removing two others at once, on two copies of the folder carried by a "sync program": both key generations are kept, no removal mark is written over, a newest generation still wrapped to a removed computer is followed by one more change of key, and the two still sync; a folder with the old `keyring.json` can still be joined), `svc::sync::engine` 1 more (per-widget state goes with the dashboard, and only where it is shared), the server crate 10 tests (new: each write is one journal line and `meta.json` does not grow; folding into a snapshot; a last line cut short; a crash between the snapshot and emptying the journal; a data folder in the old format). Smoke test through the server 81 checks, through a folder 26. In one of four smoke runs through the server, the task OFFICE typed after removing HOME was on neither computer; the next three passed. The smoke test now checks OFFICE has its own task right after typing it, so a failed keystroke can be told from a change sync lost.
- Sixth pass (2026-11-30): `svc::sync::engine` 24 tests (new: a large value being typed goes once quiet and a metered connection sends only `user` data; keys saved together are taken together, wait for each other while the sync place has not carried them all and stop waiting after 2 minutes; a large value goes in parts and changing one item sends only the part it is in, old parts written over after 30 days; and a fix of an old flaw: two tests shared a temporary folder and sometimes failed when run in parallel), `svc::sync::folder::member` 6 (new: a group's code changed; **three computers on three copies of a folder, a sync program carrying files late and in part, the key moved on midway**, then all three the same; this test found a real bug: a new generation of the key arriving before the records tagged again made the next change of key leave a member out, now fixed with `known`), `svc::sync::client` 12 (waiting after wrong guesses), the server crate 13. The `glyx-sync` Docker image is built, started and asked in CI (job `sync-server`, Linux). Smoke test on the real app: through the server 90 checks (new: one way chosen first, the last 4 characters typed back, the strip under the title bar, *Look*), 4 runs in a row all passed; through a folder 35 (new: the group's code changed, the old code no longer comes in, the new one does and reads everything). The fifth pass's failure (a typed task on neither computer) did not come back in those runs; the self-check after typing stays.
- Seventh pass (2026-11-30): `svc::sync::engine` (a receiving computer fetches only the new parts, and a kept part that was changed is not believed and is fetched again), `svc::sync::service` (the strip hears the status once per change, not every round), the Notes tests through a test host with `host.states.write` (every save is one write, read again and written again when another page wrote first; a refused list keeps the text from being kept too), the strip hears the event. The folder's random test found a second bug: a computer moved the key on while another's record was tagged with a generation that had not arrived, and left that computer out; now it waits. Since the fix, the test passed 50 runs in a row. Smoke test on the real app: through the server 90 checks, 2 runs passed; through a folder 35, 2 runs passed.
- Eighth pass (2026-11-30): tests for every new part: the typing rule for plain values only; a folder's frequent look passing over parts, deleting, `has`; the ceiling on kept parts; a change of key waiting a day at most for a record not come; a batch in one call on a place that keeps all or none; parts deleted after two clean-ups; snapshots sent, listed, read back whole and let go of by 7/4/6; the machine mark and *Take its place*; the erase order through a real server and through a folder, and a removed computer erasing exactly what it synced; the server 32 tests (delete, batch, `HEAD`, per-address wait, TOTP, email through a fake SMTP); the client 13; every folder and group test runs on disk and on an in-memory place, and `tools/test-places.mjs` runs them on a real WebDAV (rclone 1.68.2) and a real MinIO in Docker (7 tests). CI has a new job `sync-smoke` running the sync smoke test on GitHub's Windows (not run yet: nothing pushed). Smoke test on the real app: through the server 90 checks, through a folder 35, both passed.
- Ninth pass (2026-11-30), spaces and collections: `svc::sync::engine` 2 more tests (three computers, a space of two: the computer outside neither names, opens nor takes, and keeps its own copy; moving a list into the space makes the computer outside delete its copy; a computer brought in reads what was written before with nobody sealing again; one taken out lets go of the keys and gets nothing written after; **and a random one**: three computers doing anything while the Work list moves in and out of the space, then the two in the space hold the same, the one outside sees nothing of the space, and all three hold the same in *Everything*), `spaces::tests` 1 (merging two lists), `svc::sync::folder::member` 1 (a whole plugin in a space, through a folder on disk and an in-memory place), `svc::sync::service` 1 (through the service: make, move, list, bring a computer in), JS 2 (what is asked before a move). Smoke test on the real app through the server 98 checks (new: a space of OFFICE's alone, To-do moved into it, HOME letting go of its copy and getting nothing written after, Settings listing the space, HOME brought in and getting it back), through a folder 35.
- Tenth pass (2026-11-30), what was left: `svc::sync::engine` 2 more tests and 2 changed (a computer taken out writing into the space with the old key before it hears: not taken, and not reaching a computer brought in later; a computer outside a space keeps its copy until told to delete it, and what it writes in it stays on it; a note moved to a notebook in another space and back: a computer in the space takes it as the next change and sends nothing back, the one outside learns the new label from the `moved` block and gets none of the text; the dashboard by page: the shared settings, the order, a new page, two computers changing two pages, both changing one, a deleted page, a page of its own and its widget's data staying, a file with comments waiting for *Apply* then *Keep mine*, a computer turning it on later taking the group's pages and giving its own), `svc::sync::board` 1, `device_options` 1, `svc::sync::service` 1 changed (keep, then delete here, through the service), JS 3 (an option shared or kept per computer; a row of data outside a space; the strip). Smoke test on the real app through the server 105 checks (new: a page home adds reaches the office, home's own page does not, the office's Home keeps its Notes card; home, outside the Work space, no longer gets it, lists the space and deletes its copy when told), through a folder 35; app-smoke passes.
- Eleventh pass (2026-12-22), the three gaps of §16.8: `svc::sync::client` 3 more tests (an order to erase with no proof, with a made-up one, with one made for another computer and with one made by a computer removed before is not obeyed, a member's is; a generation vouched for with a key from before a removal is not taken, and the key moves on past it; a computer coming in by an invite or by the recovery key marks itself alone under a keyring shown with no marks, and a kept `marked: false` is not a member from before marks), `svc::sync::folder::member` 1 (a removed computer with the folder, its device key and the generation from before: a removal mark with an order to erase, a generation in three shapes, a root in the group's file, its own mark taken out and its record written back, a mark for a computer that was away; a generation of the shape before and a member's own order are still taken; on disk and in memory, and in the WebDAV and S3 runs), `svc::sync::service` 1 (a computer back from being away passes a forged mark over, says so once, goes on syncing, and obeys the member's order), `svc::sync::crypto` 1, the server crate 1 (the proof kept and handed over as it came, across a restart; what is not one refused). Each new test fails with its fix taken out. While this was built, the random test of three computers found that a computer which had never met a generation's maker could no longer catch up after two members moved the key on at once: hence `members`, said with a generation (60 seeds, on disk and in memory, passed after). Smoke test on the real app, a debug build of this change: through the server 108 checks, two runs; through a folder 35, two runs, on the last commit with this change's files laid over it. In the checkout as it stood that day, with other changes not committed yet, the folder run stopped at its first look at a To-do card after HOME joined: the card's frame was made again as the dashboard came, and the script waits for ever on the frame that went (not this change's: the last commit with this change's files does not do it); with the script finding the frame again, the 35 checks passed there too.
Not tried: real WebDAV and S3 outside Docker (Nextcloud, Amazon S3, R2); Windows Hello when removing a computer on a real PC (the smoke test skips it); email through a real SMTP server; real battery saver and metered connections (the tests stand in for them); groups in a folder on real OneDrive, Dropbox, Syncthing or a network drive (the tests and the smoke test use a temporary folder on one computer, and a file-copying function plays the sync program); **two real computers over the Internet** (there is only one computer; both Glyx and the server, including the run through TLS, are on it); nginx (the README mentions it, only Caddy was tried); the web page on Firefox and Safari; a large group (thousands of blocks) through *Check*, which reads every block.

### 16.5 Not done, in the order to do it

Done in the second pass and taken off this list: a computer replacing an old one and dropping the copies of a removed computer, *Check*, the SDK's `merge`, `host.device`, `host.sync.status()`, size padding, the web console, version history.

1. **git** (§8, an experiment). WebDAV and S3 are done (§16.1).
2. **Passkeys, approving new computers per space, an email when a computer is removed** (§4.4, §4.7); TOTP and email are done (§16.1).
3. **Snapshots of the config** (`glyx.yml` and its backups) at the sync place; data snapshots are done (§16.1).
4. **A receiving computer trusting the server's batches**: the server takes a whole batch or none, yet a receiving computer still checks each block of a batch as on a folder; that step could go when the place is a server.
5. *Only on this computer* for `theme` (§6.4; moments are each computer's own already). The dashboard by page, "Keep theirs / Put mine back", options per computer and collection labels a page sets are done (§16.1, §16.2).
6. **Clone detection** (§5.6: two computers using the same device key). The remote erase, Windows Hello and the machine mark are done (§16.1).
7. Quota weeks of Claude usage and ChatGPT usage per computer: two computers on the same provider account read the same number, so the part worth doing is filling the weeks this computer was away with the other computer's copy; not done.
8. Web: changing the password, revoking invite codes, deleting the account; nginx and other browsers not tried.

### 16.6 Code review (2026-11-30)

An independent reading of the sync code (server, engine, service, client) found ten issues; nine are fixed, with tests:

| Bug | Fix |
|---|---|
| Two computers at two data versions of one state overwrite each other's block forever (the old computer refuses the new block, then sends its own copy up, the new computer sends again) | a block written by a newer plugin version: not accepted, **its number not recorded**, and nothing sent over it (`Taken.newer`); it is noted with the index (`Index::too_new`) and asked for again once the plugin here is another version, so it is met even when neither side writes the key again; an older copy waiting for the page to merge it (`@import/`) is not sent again right away |
| A write by the page that lands between the engine reading the version number and accepting the block could be replaced outright, or treated as already sent | `group_in` takes the agreed version number and, under the plugin's lock, turns *replace* into *merge* when it has changed; the number written to the index comes from the very copy just compared |
| A removed computer could come back with an invite code it had created earlier | removing a computer makes the server revoke every invite code of the group (an invite code carries the key from when it was created) |
| The server could hand a computer a key generation it made up itself | a new key generation is accepted from the keyring only when the computer that created it proves it holds the previous generation (`crypto::vouch`, field `proof`) |
| A block that cannot be stored for a reason on this computer's side (store full, folder not writable) is skipped for good | the cursor stops before it, as with a held block; the status gives the real reason |
| A computer that joins with an old invite code after the key has changed gets stuck while still reporting "ok" | together with revoking invite codes on removal; if the key is still missing after reading the keyring again, the status is an error that says what to do |
| The server picks the password hashing strength itself | Argon2 costs lower than what Glyx sets itself (64 MB, 3 passes) are not accepted |
| A server restored from an old copy (sequence numbers going backwards) leaves storage keys stuck in both directions | the server's latest number lower than the one this computer has seen, or a block at a lower number: this computer forgets its index and meets the server again as a computer that already has data; the server does not hand out a number before it has written to disk |
| The ids of invite codes and recovery keys are a fast hash of the secret | the id and the key both come from the PBKDF2 output |
| A computer joining with an account or a recovery key trusts every key generation in the keyring the server hands it | the first generation must be vouched for by the group's root (`crypto::vouch_first`, written when the group is created), each later one by a computer holding the previous generation; the `root_pub` the server hands over must match the root just opened. An invite code carries its own key and does not go through the keyring |

In the same pass: a computer's `seen` is recorded only after its signature is valid; joining a group also counts toward the guess limit.

**Five "known, not fixed" points from that pass, fixed in the second pass:**

| Point | Fix |
|---|---|
| Joining a group just as the key is changing misses the new generation | a computer joining bumps the keyring's version, so the keyring write of the computer changing the key is rejected and it wraps again, for the new computer too; an invite code carries the generation number, and the server rejects and revokes codes that lack the latest generation |
| The guess limit counted by connection address | `--proxy <address>`: calls arriving from the proxy are counted against the last address in `X-Forwarded-For`; plus a counter per login name (30 wrong tries in 10 minutes, from any address) |
| Nonces in memory, replayable after a server restart | a call's timestamp may not be ahead of the server by more than 2 seconds, and for the first 2 seconds after the server starts, signed calls are not accepted |
| `x-glyx-expect` outside the signature | moved into the address (`?expect=`), which is signed |
| `flush` on exit did not respect the time limit | the last round runs on its own thread; Quit waits up to 1.5 s, then leaves (0.3 s on the real app while the connection hangs) |

**Still open, known, not fixed:**

- ~~**The per-login-name counter is a way to lock a user out of signing in on a new computer**~~ Fixed in the sixth pass: past the limit, a growing wait of 60 seconds at most, never a lockout (§16.1). Before:: anyone who keeps guessing wrong at your name keeps you from signing in on a new computer for as long as they do it. The computers already syncing are not affected. The server's README says so.
- ~~A hostile server accepts a blind write or serves an old block again~~ Fixed in the third pass with version vectors in the block (§16.1): such a block is merged instead of replacing what is there, and the result is sent back. One gap remains: blocks written by Glyx builds from before the third pass carry no vector and are accepted by the place's number as before (no such build exists outside the development computer).
- A server whose numbers go back and then pass every number this computer has seen, before this computer asks, cannot be detected; blocks are then still accepted by the usual rules.
- ~~`GET /v1/accounts/{login}/kdf` tells~~ Fixed in the sixth pass (made-up costs from `secret.key`, §16.1); before, `GET /v1/accounts/{login}/kdf` told whether a login name exists (it returns 404 when it does not). It is rate-limited by address like the other guesses.
- *Check* now reads with an engine of its own, not holding the service's lock (sixth pass, `service.rs` `side_engine`). So does the preview on joining (seventh pass, `service.rs` `keep`): it is still slow with a very large group, but Settings and the status answer meanwhile.

### 16.7 Spaces and collections: how they are built (ninth pass)

The design of §6.3 and §6.7, settled for building, before the block format changes:

1. **Keys.** Each space other than *Everything* has keys of its own, as the group does: generations, and a names key taken from the first one. The group's keys (the server's keyring, `k/` in a folder) remain *Everything*'s; nothing of them changes.
2. **Blocks.** Format 1 (first byte `1`, generation, body) remains *Everything*'s. Format 2: byte `2`, the space's id (8 bytes), the generation (4 bytes), the body. The name of a key's block in space S is hashed with S's names key: a computer outside S can neither work out the names nor open the blocks, nor tell which block is which plugin's. A group from before needs no move.
3. **The list of spaces and what goes where** is a block of *Everything* (`@spaces`, `list`): `{ spaces: { id: { name, first, at, by } }, plugins: { plugin: { space, at } }, collections: { plugin: { collection: { space, at } } } }`. Two computers changing it at once are merged entry by entry, the later `at` standing; a space is never taken out of the list, only marked `gone`.
4. **A space's keyring** is blocks of *Everything* (`@spaces`, `<id>/<generation>`), one per generation, only ever added: that generation's key wrapped to the public key (X25519) of each member computer at the time; `proof` = `vouch(previous, this)` as in the group's keyring, the first generation's keyed hash being `first` in the list; `past`, the earlier generations sealed with this one's key, so a computer that comes in reads what was written before with nobody sealing anything again. Generation numbers as in a folder's group: the step in the high 16 bits, the computer in the low 16, so two computers changing it at once do not write over each other.
5. **Members.** Making a space: the computer that makes it is its first member, and picks which other computers of the group are. Adding or taking out a computer: a new generation, wrapped to the members after the change. One taken out still reads what was written before (as with a folder's group); what is written after uses the new generation. A computer removed from the group is taken out of every space it was in too (since 2026-12-22, `service/spaces.rs` `shed`): the computer that removes makes a new generation at once for the spaces it is in itself, and the others for theirs, at their next look at who is in the group. A space neither is in is moved on by the first of its own computers to sync, and until then the removed one can read what is written there, if it still reaches the folder. It is looked at once at every start as well, so a group that removed a computer before this change is put right. A computer on the version before does not do it. When a member's record has not reached the folder yet, it waits, rather than leave that member out.
6. **Nothing is asked of the server or the folder:** everything of a space is blocks. It works the same through a server, a folder, WebDAV and S3.
7. **A computer outside space S:** S's format-2 blocks are passed over (no error, no new look at a keyring); a plugin or collection put in S is neither sent nor taken.
8. **Moving** a plugin, or a collection, from A to B: the computer that does it must be in B (and in A, to have the data). It sends every key under B's names and key, then deletes the old blocks in A. Another computer that sees the change: in B, it forgets the old index entries and takes the new blocks as two computers that both hold data do (nothing is lost); outside B, it stops syncing those keys, and its copy waits for the user to say keep or delete (*Settings › Sync*, tenth pass).
9. **Collections:** a state keyed by a parameter declares `"collection": "key"`, and the `*` part of the key is the collection (To-do: each list is one). *Manage synced data* has a row per collection, and each collection can be put in a space. Labels a page sets (`"collection": "label"`, `host.state(...).collection(name)`, `@meta.col`) came in the tenth pass; Notes does not use them yet, having no notebooks.
10. **What does not follow spaces:** the dashboard, per-widget state and each computer's own copies (`"device"`) are in *Everything*. The snapshots sent to the sync place (§16.1) leave out the data in spaces other than *Everything*, as they are sealed with *Everything*'s key. The parts of a large value in S are sealed with S's key.
11. **Known limits:** a computer taken out that has not read the keyring again can still write into the space with an older generation; since the tenth pass those blocks are not taken (the cut, as with a removal from a folder's group), but between the cut and the end of sealing again (one operation, a few seconds) one of its blocks can still get through. Whoever holds *Everything*'s key can write the list block: a computer of the group taken over can change what goes where, but cannot get the key of a space it is not in, since a new generation must be vouched for by an earlier one: a computer in the space takes that word only from a generation it holds itself, never from one handed to it with the new generation (`past`), and from any earlier one it holds, so two computers that change the members at once, each on the generation before, both end with every key (`refresh_spaces`).

### 16.8 Three gaps of trust, closed (2026-12-22)

A review read three places where the code took more on trust than §5.3 and §13 promise. None was seen used. What the code does now:

| Gap | Now |
|---|---|
| **A group on a server: an order to erase was the server's bare word.** Any call answered `403 ERASE` had the removed computer erase what it synced, its data backups and the parts it kept; the server set that for any member's `DELETE …?erase=1`, and a server taken over could say it to every computer | The computer that removes makes a proof of the order with the space's key, which the server has not: `crypto::removal_tag` (the removed computer's id, when, that it is to erase) under each of the 32 newest generations it holds, sent in the removal's address (`&proof=`, signed with the call), kept by the server and given back with `ERASE` (`client.rs` `erase_proof`; server `Device.erase_proof`). The removed computer erases only when the proof checks with the **newest generation it holds** (`Member::erase_asked`); with none, or one that does not check, it is removed and no more: it forgets its keys, its data stays. The newest, so that a computer removed earlier, which still holds the generations from before, cannot give the order through the server to a computer that read a later key. Should the remover learn of a generation it lacked while it moves the key on, it says the proof again |
| **A group in a folder: a removed computer that can still write to it could forge a removal, a key and a root.** A removal mark was taken with a tag under *any* generation the reader held, a new generation on the word of a holder of *any* earlier one, a new root likewise. A removed computer holds the old generations: it could mark a member removed with an order to erase, publish a generation it knows wrapped to everyone, or put a root of its own in the group's file | A generation from before the step of the last removal the reader knows of (its `floor`) says nothing (`folder/member.rs`). **A removal mark's tag and a root's tag** count only under a generation from that step on (`removal`, `take_root`). **A new generation** is taken only (a) from a computer the reader counts a member, which says so in the generation's entry with a key the two of them alone can make (`by`, `made`: `crypto::made_tag` under X25519 of the maker's device key and the reader's, `AgreeKey::pair`), or (b) on the word (`proof`) of a holder of a generation from the floor's step on. The floor alone would not do: two members that move the key on at once both vouch with the generation before, as a removed computer would; those are told by (a). **With a generation its maker says**, under the same word, who is gone from the group, who is in it and which root is the group's (`gone`, `members`, `root_pub` with `root_at`; `said_with`, `heed`): a computer that gets the key before the removal mark, or after the floor moved again, still knows, for good (`gone`, kept with the membership), and a removed computer that takes its own mark out of the folder and writes its record back is still out. **A computer that was away:** it reads the keyring before it stops for a removal mark of its own (`still_removed`, `service.rs`), and within one look the floor moves as the generations are taken, so what the removed computer wrote since is judged by the floor after that removal, not by the one it came with. An invite names the floor and the generation the root came with, so a computer coming in by it does not go by the folder's keyring for those. A generation wrapped to a computer that it did not take holds nothing up: the key moves on past its number (`refused`) |
| **A group on a server: a new computer marked every computer the server listed.** A computer coming in, shown a keyring with no `members` in its newest generation, took the path meant for a group from before marks and marked every listed computer a member; a server could list a computer of its own, show such a keyring, then ask for the key to move on and be wrapped it | A computer that comes in marks itself alone, whatever keyring it is shown, and wraps a new generation to no computer nobody marked (`client.rs` `mark`, `rotate`, `marked_of`). Only a membership read from a state file that says nothing of `marked` (a member since before marks, `from_before_marks`) takes the list, once |

In the same change, for a group on a server: a new generation is taken from the keyring only when vouched for by a holder of the **newest** generation the computer holds, not of any earlier one (`client.rs` `refresh_keys`). A removed computer holds the earlier ones, and with the server could hand the group a key of its own making; the server lets one computer move the key at a time, so a mover's word is always with the newest. And a wrapped key that does not read no longer keeps the other generations from being read (`unwrap_all`).

**A computer on the version before** (a group goes on while some are not updated; on those the gaps stay open until they are):

- *Server, erase.* It still erases on the server's bare `ERASE`. An order it gives carries no proof: an updated computer it removes "and erases" is removed and keeps its data. An updated computer's order is obeyed by both. A server not updated keeps no proof, so nothing is erased on an updated computer through it: update the server with Glyx.
- *Server, keys and marks.* The generations it makes are vouched for with its newest, as before, and are taken. It still takes one vouched for with any earlier generation, and, coming in, still marks the computers listed.
- *Folder.* It takes what the updated computers write (their marks carry the same tags; what is new in a generation's entry it passes over), and still takes a removed computer's forgeries. What it writes: its generations name no maker and are taken on the word of a holder of a generation from the floor's step on, so its change of key is taken as before; but of two such computers that move the key on at once, an updated one may take the first only (it cannot tell the second from a removed computer's) and then lacks the group's newest key until it leaves and joins again. Its removals name nobody as gone in the generation they make: an updated computer learns of one from the mark, read by the floor it had before that generation; one that gets the generation in one look and the mark in a later one still counts the removed computer in, until a generation made by an updated computer says otherwise. Its change of the group's code is taken from the group's file while the floor is still that change's generation.

**Known, not closed:**

- A computer that has not learned of a removal still takes the removed computer for a member. In a folder the removed one can keep it so, by deleting the generation that removal made (and its mark) before the computer that was away reads them: a mark, a generation, an order to erase from it then count as a member's on that computer. Take the folder's sharing away from a removed computer; the rules above are for one that kept a copy, or its access, all the same.
- A computer that comes in by the group's code (on a server: by the account or the recovery key) takes the keyring as it finds it, as a chain from the root: a removed computer (with the server, for a server's group) can add a generation vouched for with one it holds, and what the new computer writes is then sealed with it. The members refuse that generation, and say they lack the group's newest key as soon as the new computer writes. An invite, which carries the keys, has no such gap.
- A generation that is not wrapped to a computer still keeps that computer from moving the key on ("lacks the group's newest key"): it cannot tell one it was left out of from one made up. Who can write to the folder can hold a change of key up so, as before.
- Between a removal's mark and the generation it makes (one operation), and while two generations of one step stand side by side after two removals at once, a removed computer may hold a generation of the floor's step: its word counts until the next generation (`stale_ring` has one made).
