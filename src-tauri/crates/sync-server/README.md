# glyx-sync

The server Glyx syncs through. One program, one data folder, no database to set up.

It keeps what it cannot read: every block is sealed on the computer that wrote it, with a key
the server never has. What it knows is the accounts' logins, each group's computers (their
names and public keys), how many blocks a group has, how large they are and when they changed.
The design is in [docs/sync.en.md](../../../docs/sync.en.md) (the original, in Vietnamese: [docs/sync.md](../../../docs/sync.md)).

No server to run? Glyx can also sync through a folder your computers share (a network drive,
OneDrive, Dropbox): see [the guide](../../../docs/guides/sync-through-a-folder.md).

## Run it

At home, on the Internet without opening a port: `compose.yml` here runs it behind a Cloudflare
Tunnel; [the guide](../../../docs/guides/self-host-sync-server.md) says how, step by step.

```
cd src-tauri
cargo build -p glyx-sync-server --release
target/release/glyx-sync --listen 0.0.0.0:8080 --data /var/lib/glyx-sync
```

| Option | Default | |
|---|---|---|
| `--listen <address:port>` | `127.0.0.1:8080` | where it listens |
| `--data <folder>` | `glyx-sync-data` | everything it keeps |
| `--signup open\|closed` | `open` | whether anyone may make an account |
| `--anonymous on\|off` | `on` | whether a group may be made without an account (by its recovery key alone) |
| `--quota <MB>` | `1024` | the most one group's blocks may take |
| `--history <days>` | `30` | how long the write before each change is kept, to bring a value back from any computer; `0` keeps none |
| `--proxy <address>` | none | the address your reverse proxy connects from (see below); several with commas, or said again |
| `--web on\|off` | `on` | whether it serves the account page at `/` |
| `--mail <SMTP URL>` | none | sends mail through this server (below); without it there is no mail and no email step |
| `--mail-from <address>` | none | who the mail is from, as `Glyx sync <sync@example.com>`; goes with `--mail` |
| `--url <https address>` | none | the server's address as browsers reach it; needed to sign in with a provider (below), also as `GLYX_URL` |

For a server only you use: make your account, then start it again with `--signup closed --anonymous off`.

It speaks plain HTTP. Put it behind a reverse proxy that does TLS; Glyx refuses plain `http://`
for anything but this computer and private networks (192.168.x.x, 10.x.x.x). With Caddy:

```
sync.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

and `glyx-sync --listen 127.0.0.1:8080 --proxy 127.0.0.1 …`. **Say `--proxy`**: behind a proxy
every call connects from the proxy's address, and without it the limit on wrong guesses (twenty
in ten minutes for an address) would be one limit for everybody. With it the server counts
against the last address in `X-Forwarded-For`, which your proxy wrote. Do not say it for an
address anyone but your proxy can connect from: whoever connects from it is believed.

A long wait for changes (`/v1/g/<group>/changes?wait=25`) is an ordinary request that takes up to
30 seconds: let the proxy wait that long (Caddy and nginx do by default).

Tried on 2026-11-30 behind Caddy 2 with a certificate of its own authority: two Glyx syncing
through it over HTTPS (`tools/smoke/sync.mjs` with `GLYX_SYNC_URL`), and the wrong-guess limit
counted per address with `--proxy`. A certificate from an authority of your own works when
Windows trusts that authority on each computer; Glyx checks certificates as a browser does.

## The account page

`https://your-server/` is the server's page. Someone new reads there how to start, and, while
sign-up is open, makes an account (a login and a password: the page turns the password into a
key as Glyx does, and the server takes at most five new accounts from one address in ten
minutes). It also says to start in Glyx, which signs in to that account: an account made on the
page syncs nothing until a computer starts a group with it (*Start a new group*, *With an
account*, *This is a new account* off).

For the owner of an account it shows the computers that sync, when each
was last seen, the invites that wait, what happened to the group, and **Remove** for a computer
you no longer have, when no other computer is at hand. The removed computer is refused at
once; the key your data is sealed with is changed by the first of your other computers that
comes online, since the page has no key. **Remove** is taken within ten minutes of signing
in; after that the page asks you to sign in again first.

The password is turned into a key in the page (Argon2id, 64 MB, in plain JavaScript: about a
second) and only that key is sent, as Glyx does. The page loads nothing from elsewhere, and
holds its session in memory: closing the tab signs out. It cannot read data, invite a computer
or change the password; those are done in Glyx. When the account has a second step, or an email
and the server sends mail, the page asks for the code after the password (below), and says
whether the second step is on and which email the account has; both are changed in Glyx.
`--web off` turns it off.

## Sign in with GitHub, Google, or another provider

The page can also sign in with a provider: GitHub, Google, or any OpenID Connect provider (Microsoft Entra,
Keycloak, Authentik…). It is off unless set up, from the environment so the secrets stay off the
command line:

| | |
|---|---|
| `GLYX_URL` | the server's https address, which the provider sends the browser back to |
| `GLYX_SSO_GITHUB_ID`, `GLYX_SSO_GITHUB_SECRET` | a GitHub OAuth App (*Settings › Developer settings › OAuth Apps*), with the callback URL `<GLYX_URL>/sso/github/back`. GitHub has no ID token: the server asks its API who the person is (their numeric id, which a renamed login keeps) and their primary verified email |
| `GLYX_SSO_GOOGLE_ID`, `GLYX_SSO_GOOGLE_SECRET` | an OAuth client of type *Web application* in Google Cloud Console, with the redirect URI `<GLYX_URL>/sso/google/back` |
| `GLYX_SSO_OIDC_ISSUER`, `_ID`, `_SECRET`, `_NAME` | any other provider: its issuer (https), the client, and what the button says; redirect URI `<GLYX_URL>/sso/oidc/back` |

With `compose.yml`, put them in `.env`. The server then reaches the provider over HTTPS (the image
has the system's certificates for it).

What it does, and what not (docs/sync.en.md §4.8): someone new signs in with the provider, then
chooses a login and **a password**, which stays the account's key: Glyx signs in with it, it
opens the data on a new computer, and the provider cannot reset it. A session made through a
provider is the page's only: it shows the account and removes a computer, never makes a group,
lets a computer in, or changes the password, the second step or the email. An account with an
authenticator is asked its code after the provider too. An account made with a password connects
a provider on the page (*Sign-in on this page*). The server keeps the provider's issuer, the
person's `sub` there and the verified email; no token of the provider.

## A second step at sign-in, and email

An account can ask for more than its password. In Glyx, *Settings › Sync*, under the account:

- **Second step at sign-in**: a code from an authenticator app (TOTP: 6 digits, a new one every 30
  seconds, as any authenticator makes them). *Turn on…* shows a key and an `otpauth://` link to
  type or open in the app, and it is on once a code from it is typed back. Ten backup codes are
  shown once: each signs in once in place of a code, for when the app is lost. While it is on,
  every sign-in with the password asks for a code too: a new computer joining by its login,
  changing the password, the account page. A code is taken once, and one step either side of
  now (a clock a little off). Turning it off asks for the password and a code. Keep the
  authenticator somewhere other than the computers that sync: an authenticator only in Glyx, on
  a computer you lose, is lost with it, and then the backup codes are the way back in.
- **Email**, when the server sends mail (`--mail`): an address, which is the account's once a
  code sent to it is typed back. The owner is then sent a note when a computer joins the
  account's group (*HOME joined your Glyx sync group at 21:04 UTC on 30 Nov 2026 from
  203.0.113.5*), and a sign-in from a new computer is asked for a code sent there, unless the
  second step is on (then the authenticator's code is asked instead). A new computer is one
  that is not already in the group: a computer of the group signs its sign-in with its own key
  (changing the password), and is not asked; the account page is always asked. A changed or
  removed address is told at the old address.

Wrong codes are counted as wrong passwords are (below): by address and by login. A code sent by
email is good for 10 minutes and 5 tries, and is sent at most once a minute.

`--mail` takes an SMTP URL:

| | |
|---|---|
| `smtps://user:pass@mail.example.com:465` | TLS from the start |
| `smtp://user:pass@mail.example.com:587?tls=required` | STARTTLS |
| `smtp://localhost:25` | a relay on this machine, no TLS |

A password is never sent in the clear to another machine: `smtp://` with a password and no
`?tls=required` is refused at start, unless the mail server is this machine. Certificates are
checked against the roots built into the program (the container needs no certificate store).
Characters of the user or password that are not letters or digits are written `%XX`. Example:

```
glyx-sync --listen 127.0.0.1:8080 --data /var/lib/glyx-sync --proxy 127.0.0.1 \
          --mail 'smtps://sync%40example.com:app-password@smtp.example.com' --mail-from 'Glyx sync <sync@example.com>'
```

Without `--mail` nothing about email shows: `GET /v1/info` says `"mail": false`, and Glyx shows
no email row. The calls are listed at the top of `src/api/account.rs`.

What the server keeps: the authenticator's key in `accounts.json`, **sealed** with a key made
from `secret.key` (ChaCha20-Poly1305), so `accounts.json` alone does not give it away; whoever
has the whole data folder has both, and could make the codes. It must be able to read the key to
check a code, so it cannot keep only a hash as it does of the password's key. The backup codes
are kept as SHA-256 hashes, the email address as it is. A code on its way (sent by email, an
authenticator being set up) is kept in memory only: after a restart, a new one is asked for.

## Earlier versions

Each time a block is written, the server keeps the write before it (as sealed as the rest) for
`--history` days: twenty of a block at most, writes less than five minutes apart counted as one,
and all of a group's together within its quota. In Glyx, *Settings › Sync › Earlier versions…*
lists them for what a widget keeps and brings one back, on every computer. `--history 0` keeps
none.

## In Glyx

*Settings › Sync*: type the server's address, then either sign in (turn on *This is a new
account* on the first computer) or start without an account. On the other computers: sign in, or
type an invite code made on a computer that already syncs (*Computers › Add a computer*).

## Docker

```
docker build -t glyx-sync -f src-tauri/crates/sync-server/Dockerfile src-tauri/crates/sync-server
docker run -d --name glyx-sync -p 8080:8080 -v glyx-sync-data:/data glyx-sync
```

It runs as the user `glyx` and keeps everything in `/data`: mount a volume there, as above, or
the data goes with the container. Options go after the image's name (`… glyx-sync --proxy
172.17.0.1 --signup closed`). Built and tried by hand (two computers syncing through the
container, 2026-11-30); Glyx's CI does not build it yet.

## Back it up, move it

The data folder is everything, as plain files: `accounts.json`, `secret.key` (a random secret
made at the first start, which the password costs given for logins with no account are made
from), and one folder per group with
`meta.json` (its devices, keyring and invites), `blocks.json` and `blocks.log` (which blocks it
has and the number of each write: a snapshot, and a journal of the writes and deletions since), and the
blocks themselves (`o/`, earlier writes in `h/`). Stop the server, then copy the folder.
Keep `secret.key` with the rest and keep it private: a server that starts without it makes a
new one, and the costs it gives for logins with no account change, which would tell them apart
from the real ones for whoever noted them before; and the authenticator keys sealed with it no
longer open, so an account with the second step on can sign in only with a backup code, then
turn it off and on again. A `secret.key` that is damaged stops the
server from starting; put back the one from the backup. A copy
made while it runs may miss the writes of the moment, and the journal's last line may be cut
short; the server drops such a line when it starts on the copy, and the computers meet it as
they would an older copy (below). To move the server, copy the folder to the new
machine and start `glyx-sync` on it; point the old address at the new machine, or change the
address on each computer (*Settings › Sync › Leave*, then join again: nothing is lost, the two
meet as computers that both hold data).

Losing the server loses no data: every computer has its own copy. Start a new server and start
syncing again from one computer; the others join it.

## What it cannot do for you

- **Read or recover your data.** It has no key. A forgotten password is set anew in Glyx with the
  recovery key (*Settings › Sync › Password*, on a computer that syncs); a forgotten password
  and a lost recovery key cannot be reset by whoever runs the server.
- **Remove a computer's copy.** Removing a computer (from another one, in Glyx) stops it from
  syncing and moves the group's key on; what that computer already holds stays on it.

## Know before you open it to the Internet

- Wrong guesses of a login, an invite or a recovery key are counted by address: after twenty in
  ten minutes, that address is refused for the rest of the ten minutes. Wrong passwords are also
  counted by login, from any address: after thirty in ten minutes, each further try for that
  login must come a while after the last wrong one, one second at first, doubled at each wrong
  one more, a minute at most, and shorter again as the wrong ones grow older than ten minutes. A
  try that comes too soon is answered `429` with `Retry-After` and its password is not checked.
  So someone who keeps guessing at your login can make you wait up to a minute to sign in **on a
  new computer**, not keep you out; computers that already sync are not held up.
  Behind a reverse proxy, say `--proxy` (above), and limit requests per address in the proxy too.
- Asking for a login's password costs does not tell whether the login exists: a login with no
  account gets costs made up from the server's secret (`secret.key`, below), the same at each
  ask. Signing up does tell, since a login that is taken is refused: close sign-up
  (`--signup closed`) once your accounts are made.
- For two seconds after it starts, the server takes no signed call; a computer waits and asks
  again. With it, a call caught on the line before a restart cannot be played after it.
- Restoring the data folder from an old copy is safe for the computers' data (each meets the
  server again and nothing is taken out), but an invite or an account made since is gone.
- Whoever runs the server sees each account's login, each computer's name, when it connects and
  from where, and how much each group keeps. Not the data, not the names of what is kept. With
  mail, also each account's email address; and with the data folder, the keys of the accounts'
  authenticators (above).
- With `--mail`, a signed-in account can have the server send a code to any address, once a
  minute: close sign-up once your accounts are made, as above.
- A code asked for at sign-in says the password was right. The wait after wrong passwords and
  wrong codes (above) is what slows a guesser down, as for the password alone.

## Not there yet

Signing in with a passkey, a note by email when a computer is removed, new backup codes without
turning the second step off and on, backups kept on the server, and limits per address beyond
the wrong-guess counters. See docs/sync.en.md §16.
