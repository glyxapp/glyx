# Run your own sync server

*[Tiếng Việt](self-host-sync-server.vi.md)*

Glyx can sync your computers through a small server, `glyx-sync`. This guide runs one at home, on any computer with Docker, and puts it on the Internet through a **Cloudflare Tunnel**: you open no port on your router, and the server gets an `https://` address with a certificate, at no cost.

What the server keeps is sealed on your computers before it leaves them, with a key the server never has. Whoever runs it sees logins, computers' names, when they connect and how much each group keeps, not the data. More in the [server's README](../../src-tauri/crates/sync-server/README.md).

No server, or no domain on Cloudflare? Glyx syncs through a shared folder too: see [Sync through a folder](sync-through-a-folder.md).

## Before you start

- **A computer that stays on**, Linux, a NAS, or Windows/macOS with Docker Desktop. Docker 24 or later with `docker compose`. The server needs little: a few tens of MB of memory, and disk for what your groups keep.
- **A domain on Cloudflare** (its nameservers are Cloudflare's), and a free Cloudflare Zero Trust account.
- **Glyx's source**, for the server's folder: `git clone https://github.com/glyxapp/glyx`, or download the ZIP from GitHub.

## 1. Make the tunnel

1. In the Cloudflare dashboard, open **Zero Trust › Networks › Tunnels**, and choose **Create a tunnel**, type **Cloudflared**.
2. Name it, for example `glyx-sync`.
3. Under *Install and run a connector*, copy the command for Docker and keep only the long string after `--token`: it is your tunnel's token. Do not run that command: compose runs cloudflared for you.
4. Next, **Public hostname**: a subdomain (`sync`) and your domain, **Type** `HTTP`, **URL** `glyx-sync:8080`. Save.

## 2. Start the server

On the computer that runs it:

```
cd glyx/src-tauri/crates/sync-server
cp .env.example .env
```

Open `.env` and put the token after `TUNNEL_TOKEN=`. The other lines say who may use the server (below). Then:

```
docker compose up -d --build
```

The first build takes a few minutes. `docker compose logs` should say `glyx-sync listens on 0.0.0.0:8080` and, from cloudflared, `Registered tunnel connection`. Open `https://sync.your-domain/` in a browser: it shows the account page.

## 3. Connect Glyx

On the first computer, *Settings › Sync*: choose **Your own server**, leave **Start a new group** chosen and type `https://sync.your-domain`, then make an account or go without one. Keep the recovery key it shows. On the others, **Your own server**, **Join a group** and the same address: sign in, or type an invite made on the first one (*Computers › Add a computer*).

## Who may use it

In `.env`, then `docker compose up -d` again:

| | |
|---|---|
| `GLYX_SIGNUP=closed` | no new accounts. Make yours first, then close it. |
| `GLYX_ANONYMOUS=off` | no groups without an account. |
| `GLYX_QUOTA_MB=100` | the most one group may keep. Widgets' data is usually well under 10 MB. |
| `GLYX_HISTORY_DAYS=30` | how long the value before each change is kept, to bring it back. |

For a server only your family uses: make the accounts, then `GLYX_SIGNUP=closed` and `GLYX_ANONYMOUS=off`.

## Sign in with GitHub or Google (optional)

The server's page can let people sign in with GitHub or Google besides their password, and make an account that way. Their password stays what opens their data in Glyx: the provider only signs them in to the page.

**GitHub:** on GitHub, *Settings › Developer settings › OAuth Apps › New OAuth App*: any name, the homepage `https://sync.your-domain`, the callback URL `https://sync.your-domain/sso/github/back`. Then *Generate a new client secret*, and in `.env` put `GLYX_URL=https://sync.your-domain`, the Client ID in `GLYX_SSO_GITHUB_ID` and the secret in `GLYX_SSO_GITHUB_SECRET`.

**Google:**

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), *Create credentials › OAuth client ID*, type *Web application*. Under *Authorized redirect URIs* add `https://sync.your-domain/sso/google/back`. (The first time, Google asks you to set up the consent screen: an app name and your email are enough.)
2. In `.env`: `GLYX_URL=https://sync.your-domain`, and the client's ID and secret in `GLYX_SSO_GOOGLE_ID` and `GLYX_SSO_GOOGLE_SECRET`.
3. `docker compose up -d --build`. The page now shows *Continue with Google*.

Another provider (Microsoft Entra, Keycloak, Authentik…) works the same with `GLYX_SSO_OIDC_ISSUER`, `GLYX_SSO_OIDC_ID`, `GLYX_SSO_OIDC_SECRET` and `GLYX_SSO_OIDC_NAME`, and the redirect URI `https://sync.your-domain/sso/oidc/back`.

## Keep it safe

- **Back up the volume** `glyx-sync-data` (stop the server, copy it): `docker run --rm -v sync-server_glyx-sync-data:/data -v "$PWD":/out alpine tar czf /out/glyx-sync-backup.tgz -C /data .` (the volume's name starts with the folder's name; `docker volume ls` shows it). Losing the server loses no data, each computer has its own copy, but accounts and invites are on it.
- **Keep `.env` private**: whoever has the token can run your tunnel.
- **Updating**: pull the new source, then `docker compose up -d --build`. The data stays in the volume.
- **In Cloudflare**, leave caching alone (Cloudflare does not cache its answers) and, if you turned on *Bot Fight Mode* or a challenge for the whole domain, skip it for this hostname: Glyx is not a browser and cannot answer a challenge.

## If it does not work

- **Glyx says it cannot reach the server**: open the address in a browser. A Cloudflare error page `1033` means cloudflared is not running or its token is wrong (`docker compose logs cloudflared`); `502` means the public hostname's URL is not `glyx-sync:8080`.
- **`429` and "too many tries"**: wrong passwords or invites from one address, ten minutes' wait. The server counts them per address because compose tells it cloudflared's address (`--proxy`); keep that line if you change `compose.yml`.
- **Without Cloudflare**: any reverse proxy with HTTPS works; the README shows Caddy.
