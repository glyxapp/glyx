# Sync your computers through a folder

*[Tiếng Việt](sync-through-a-folder.vi.md)*

Glyx can keep what you make in it (notes, tasks, lists, tables, and if you like your dashboard) the same on your computers, through a folder they all see. You need no server and no account: a folder on a network drive, or one that OneDrive, Dropbox, Google Drive or Syncthing carries between your computers, is enough.

Everything Glyx puts in that folder is sealed on your computer first. Whoever keeps the folder, Microsoft or Dropbox for example, sees only files whose contents and names mean nothing, not even your computers' names.

> **New in this version.** Sync through a folder has been tested with two Glyx on one computer, not yet with OneDrive, Dropbox or a network drive between two real computers. Keep *Data & backups* turned on, as it is by default.

## Before you start

- **Glyx on each computer**, in the same version or a recent one.
- **A folder both computers reach**:
  - a shared folder on a network drive (`\\server\share\Glyx sync`), or
  - a folder inside OneDrive, Dropbox, Google Drive or Syncthing that is synced to both computers, or
  - a folder on a WebDAV share (Nextcloud, a NAS) or in an S3 bucket (MinIO, Cloudflare R2, Backblaze B2, Amazon S3). Choose it under **Where**, and give its address and your user and password, or its keys: Glyx keeps them in Windows' Credential Manager.
- **Empty for the first computer.** Glyx keeps its own files in it, and nothing else should be there. Make a new one, for example `OneDrive\Glyx sync`.
- **With OneDrive:** right-click the folder and choose *Always keep on this device*, so its files are on the computer when Glyx reads them.
- **Not the Glyx data folder.** If you already keep Glyx's whole data folder in OneDrive and open it on both computers (*Settings › Folders*), you do not need this as well: use one way or the other.

## What is synced, and what stays

| Synced | Stays on each computer |
|---|---|
| What you make in widgets: notes, tasks, lists, bookmarks, table rows, and the like | Authenticator accounts |
| Numbers each computer counts for itself, such as AI tokens used: each keeps its own and shows the others' | Passwords and API keys you gave widgets |
| Your dashboard (`glyx.yml`: pages, cards, theme, window mode) and what each widget on it keeps for itself, only on the computers where you turn it on | Caches, backups, and what a widget keeps for this computer only |

You choose under *Settings › Sync › What this computer syncs*:

- **per widget:** a widget turned off there neither sends its data nor receives the others';
- **Dashboard:** turned on, this computer takes the dashboard your other computers share, and its own is kept in *Data & backups › Backups › Config*. Leave it off on a computer that should keep its own pages, an office PC with a *Work* page for example.

## Start on the first computer

Start on the computer that has the data you care about most. Nothing is taken out of another computer when it joins later; the two are merged.

1. Open *Settings › Sync*. Under **Where do your computers meet?** choose **Folder or cloud storage**, and under **Is this your first computer?** choose **Start a new group**. Only that form shows; the two choices stay above it.
2. Check **This computer's name**: it is how your other computers will show this one.
3. Under **Start a group in a folder**, leave **Kept in** on a folder, click **Choose…** and pick the empty folder, or type its full path.
4. Click **Start syncing**.
5. Glyx shows **your group's code**, six groups of letters and digits. **Write it down, or keep it in a password manager.** It is shown only once, and nobody can show it again. To close the window, type the code's **last 4 characters** (dashes do not count, upper or lower case both work) and click **Continue**.

From then on this computer's data is in the folder, sealed. The top of *Settings › Sync* says **Up to date** and which folder it syncs through.

## Add another computer

1. Wait until the folder has arrived on that computer: OneDrive or Dropbox shows it with its files, or the network drive is reachable.
2. Open *Settings › Sync* there, choose **Folder or cloud storage**, then **Join a group**, and check **This computer's name**.
3. Under **Join a group in a folder**, choose **the same folder** as it is on this computer. Its path may differ, for example another user name in `C:\Users\…\OneDrive`.
4. In **Code**, type **the group's code**. Upper or lower case, with or without dashes, both work.
5. Click **Join**.

If this computer has data of its own too, Glyx first shows **Before this computer joins in**: how many entries of each widget come here, how many go there, and how many both hold and will be merged. Nothing is merged until you click **Start syncing**. **Leave** keeps the computer as it is. Either way, Glyx backs up this computer's data before it joins (*Data & backups*).

**An invite code instead of the group's code.** On a computer that syncs, *Computers › Add a computer…* makes a shorter code, good for one day, for one computer. Use it when you would rather not type the group's code on a computer. It is deleted from the folder when used, and every invite stops working when you remove a computer.

## Day to day

- **Changes arrive within seconds** on a network folder. With OneDrive, Dropbox or Google Drive they take as long as the service takes to carry the files, usually seconds to a minute.
- **No connection, no problem.** Work as usual; changes wait on the computer and go when the folder is reachable again. The top of *Settings › Sync* then says *The sync folder cannot be reached; changes wait here*, as does the map at the top of *Settings › Data & backups*. After more than 15 minutes, a strip under the title bar says so too.
- **A strip under the title bar** tells you when sync needs you: this computer was removed from the group, it is missing a key, a change is held for you, or the folder has been out of reach for a while. **Open Sync settings** takes you there; ✕ hides it until something else happens.
- **A computer joined.** The others say so under **New in your group** until you click **OK**. If it was not you, click **Not me: remove it**.
- **Held for you.** If a change from another computer would take out most of a list (a mistake on one computer is the quickest thing to copy everywhere), Glyx does not apply it and asks: **Let it through** or **Keep mine**.
- **Replaced by a later change.** When two computers changed the same single value (a text, a number) before they met, the later change stands, and the other is kept for 30 days under this heading, where **Put it back** restores it. Lists, notebooks and tables are merged entry by entry: entries added on both computers are all kept, an entry deleted on one is deleted on both, and when both changed the same entry, the later change of it stands.
- **Check** compares this computer with the folder, entry by entry, and changes nothing. *All … are the same here and there* means they hold the same; otherwise it says what the next round will bring together.
- **Activity** lists what sync sent, received and merged, by widget, never with the data itself.
- **Some data on some computers only.** Under **Spaces**, click **New space…**, name it and tick which computers are in it. Then pick that space next to a widget under *What this computer syncs*, or next to one of its collections (each To-do list is one). A computer outside the space cannot fetch or open what is in it, even with a copy of its disk, and deletes the copy it had. **Who is in it…** brings a computer in later: it then gets what the space holds. A computer outside the space no longer gets it and keeps the copy it had until you say: *Keep here* or *Delete here…* under *Data of spaces this computer is not in*.
- **A page, or an option, on one computer only.** With the dashboard shared, each page goes on its own, so two computers can change two pages. Right-click a page's tab and choose **Only on this computer** to keep it here; under a widget's options, **Only on this computer** keeps a value (a city, say) here while the others keep theirs.

## Remove a computer

For a computer you sold, lost, or no longer use:

1. On a computer that still syncs, open *Settings › Sync › Computers*.
2. Click **Remove…** next to it, and confirm.

Glyx changes the key the data is sealed with, gives the new key to the computers that stay, and seals everything in the folder again with it. This takes a moment. From then on:

- the removed computer stops syncing as soon as it sees the folder, and cannot read anything written afterwards;
- anything it still writes into the folder is ignored by the others;
- every invite code stops working.

What it held before stays on it. If it can still open the folder, it can still read what was there before the removal. To be sure, also remove its access to the folder (stop sharing it, or sign that computer out of OneDrive).

**A lost or stolen computer:** choose **Remove, and erase it there**. When that computer next sees the folder, it forgets its keys and erases what it synced, its data backups and what it kept of your other computers. If it never sees the folder again, it never erases, so remove its access to the folder too.

If Windows Hello is set up on the computer you remove it from, Glyx asks for it first (a PIN, a finger or your face), as it does before a new group's code.

If two computers remove two others at the same moment, before the folder has synced, Glyx changes the key once more when it notices, so that neither removed computer can read what comes next. It is simpler to remove computers from one computer.

**Windows reinstalled on the same PC?** When it joins, Glyx recognises the PC and asks whether it takes the old entry's place: **Take its place** moves over what the old installation counted for itself (such as tokens used) and removes the old entry. **A new disk or a new PC?** On it, click **This computer replaces it…** next to the old entry, which does the same.

**Backups at the sync place.** Once a day each computer also puts a sealed copy of its newest data backup in the folder; 7 days, 4 weeks and 6 months of each are kept. They are listed under *Settings › Data & backups › Backups › At the sync place*, and restored like the others, from any computer of the group.

## Stop syncing on a computer

In *Settings › Sync*, at the end of the page, click **Leave…** next to *Stop syncing here*. The computer forgets its sync keys; its data stays as it is, and the others go on. To come back, join again with the group's code.

## Keep the group's code safe

- **The code is the key to your group.** Anyone with the code who can read the folder can join and read everything in it. Keep it as you would a password.
- **It cannot be shown again.** If you lose it while your computers still sync, nothing breaks: add new computers with invite codes from a computer that syncs, or give the group a new code (below).
- **If it gets out:** on a computer that syncs, open *Settings › Sync*, and under *Computers* click **New code…** next to *Group's code*. Type the new code's last 4 characters to close it, as when the group started. The old code stops working; your other computers stay in without typing anything, and whoever has the old code can read only what was synced before. If someone already came in with it, remove that computer too.
- **If you lose it and every computer at once**, nobody can open the folder, Glyx included. Keep the code somewhere other than those computers.

## If something goes wrong

| Glyx says | What to do |
|---|---|
| *No group syncs through this folder yet* | The folder has not arrived on this computer yet, or it is another folder. Wait for OneDrive or Dropbox to finish, then check that it holds a `glyx-sync.json` file. |
| *The group's keys are not in this folder yet* | The folder is still arriving. Wait a little and try again. |
| *Choose an empty folder* | The first computer needs an empty folder. Make a new one. |
| *Give the folder's full path* | Type it from the drive letter (`C:\…`) or the server (`\\server\share\…`), or use **Choose…**. |
| *That code is not this folder's group's* | The code is another group's, or this is another folder. |
| *That is not a group's code* / *not an invite code* | A character is mistyped: the last character of a code checks the others. Codes use no I, L, O or U; if you type O, I or L, Glyx reads it as 0, 1 or 1. |
| *No invite with that code is in this folder* | It was used, it ran out (after a day), a computer was removed since, or the folder has not arrived yet. Make a new invite, or use the group's code. |
| *The sync folder cannot be reached* | The network drive is disconnected, or the folder was moved or renamed. Changes wait on this computer until it is back. |
| *This computer was removed from the group* | Another computer removed it. If that was a mistake, join again with the group's code. |
| Files named *conflicted copy* or *-PCNAME* in the folder | Your sync program made them when two computers wrote at once. Glyx ignores them; you may delete them. |

Do not edit, move or delete Glyx's files inside the folder. Deleting the folder does not delete anything on your computers, but it stops sync.

## Folder or server?

A folder is simplest: nothing to run, no account. A Glyx sync server ([`glyx-sync`](../../src-tauri/crates/sync-server/README.md)), which you run yourself, adds:

- sign-in with an account instead of a code;
- a web page to see and remove computers when none is at hand;
- earlier versions of what you changed, kept 30 days;
- removal that takes effect at once;
- changes in about a second.

Both seal everything the same way. How it works inside is in [docs/sync.en.md](../sync.en.md).
