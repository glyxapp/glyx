# Git (glyx.git, a mini app)

> Status: **Phase 1 built** (2026-12-15): the card; a screen of four tabs, Changes, History, Branches, Stashes; fetch, pull, push; staging one hunk at a time; comparing two branches. · Code: `src-tauri/src/svc/git/` (`run.rs` runs git, `parse.rs` reads its answers and checks values, `repos.rs` the list of repositories, `mod.rs` each thing done), `src-tauri/src/bridge/git.rs` (`git.*`), `plugins/glyx.git/` (`diff.js` reads a patch, `store.js` the data, `ui.js` the pieces of interface, `screen.js` the screen, `main.js` the card), `tools/plugin-dev/fake-git.mjs` (a made-up git for the dev host). · Tests: `src-tauri/src/svc/git/tests.rs` (against a real git), `test/sdk/glyx.git.test.mjs`, `tools/smoke/git-app.mjs` (in the real app).
>
> Seen in the real app (a debug build run off screen, 2026-12-15): the card and the four tabs with a repository made for the run (stage, a hunk, commit, branches, a comparison, a stash) and with this repository itself (read only). · Related: [extension-kinds.en.md](extension-kinds.en.md) §3 (mini apps), [network-app.en.md](network-app.en.md) (another app only for a package that comes with Glyx), [DESIGN.en.md](DESIGN.en.md) §4 (permissions), §12 (security), §14 (performance budget).

People who write code often open a whole IDE only for its Git part: to see what they changed, commit, switch branches, push, look a branch over before merging it. This app does that part, inside Glyx: it opens in a second, loads no project, takes no few hundred MB.

The requirement throughout: **light, and never doing for the user what they did not click**. The app fetches nothing on its own, commits nothing on its own, runs nothing in the background; it reads the status only while someone looks.

## 1. The card, Home and five tabs

| Face | Answers | Read when |
|---|---|---|
| **Card** | Which branch, how many commits wait to be pushed or pulled, which files were changed | At the card's `refresh` (15 seconds), only while its page is open |
| **Home** | The repositories added: name, folder, and for the one open its branch and changes | When the bar's first button (a house) is clicked |
| **Files** | A branch's folders and files as committed, and one file's text | When the tab opens (the first tab), a folder as it is unfolded |
| **Changes** | Which files go into the commit and which do not; each changed line; the commit | Every 3 seconds while the screen is seen |
| **History** | The commits and the graph of branches; what one commit changed | When the tab opens, and when HEAD moves |
| **Branches** | Every branch and tag; one branch against another, as a pull request | When the tab opens |
| **Stashes** | What was put away, and what is in it | When the tab opens |

### 1.1 The card

The repository's name, the branch, `↓n ↑n`, a line that counts (`2 staged · 6 changed`, or *Clean*), then the files while there is room: conflicts first, files not staged yet, then staged ones. A click on the card opens the app. The option `repo` picks a repository by its folder's name; empty, the card follows the repository open in the app (the package's storage `repo`). In the tray and pills: the number of files changed, or `✓`.

### 1.2 Home and Files

**Home** (the house before the repository's name) shows the repositories added in place of the tabs: a click opens one, ⋯ shows its folder or removes it from the list, *Add a repository…* is there too. Clicked again, it goes back to the repository open.

**Files**, the first tab: on the left *Files | Branches*. *Files* is the tree of the branch read, as committed (`git.tree`, `git ls-tree`), its folders read as they are unfolded; *Branches* lists the branches and tags, and a click reads that one's files without checking it out (*Back to dev* returns to the branch checked out), the folders open staying open where the branch still has them. On the right the file picked, its lines numbered (`git.file`, `git cat-file blob`: no filter, no textconv), a binary file said as such, 2 MB at most. A branch's ⋯ menu in the Branches tab has *Browse its files*. What is not committed yet is under Changes.

### 1.3 Changes

Left column: the field for the commit's message, the commit button (*Commit n staged* when files are staged, *Commit all* when none is: stage everything then commit, as Visual Studio's *Commit All*), *Amend*; then three lists, *Conflicts*, *Staged*, *Changes*. A row is the file's name, its folder (dim), buttons that show on hover (stage, unstage, discard) and the letter of its state. Right column: the diff of the file picked, *Inline* or *Side by side*, the part that changed within a line tinted stronger, and over each hunk buttons that stage, unstage or discard that hunk alone.

Discarding changes and deleting a new file cannot be undone, so the app asks first in a dialog of the page itself (not `host.confirm`: a user discards many times a minute, more than its limit of 5 questions a minute). While a merge, rebase, cherry-pick or revert is under way, a banner shows above the lists with *Continue* and *Abort*.

### 1.4 History, Branches, Stashes

**History**: the list of commits with its graph (a lane for each line of work, `screen.js` `graph`), a search of commit messages, *This branch* or *All branches*, 100 more commits at a time. Pick a commit: its message, author, id (click to copy), the files it changed and each one's diff; the ⋯ menu: new branch from here, check out this commit, cherry-pick, revert, reset (*keep changes* or *discard everything*, asked twice).

**Branches**: the branches here, on the remotes, and the tags. Pick a branch to compare it with the one in front (or another, picked at *Base*): how many commits ahead and behind, the files changed with their diffs, or the list of commits. *Since they parted* counts only what that branch did (`base...head`, as a pull request); *Tip against tip* compares the two as they are. From here: switch to it, merge, rebase, rename, delete, new branch.

**Stashes**: the list, the files and diffs inside one, *Pop*, *Apply*, *Drop*.

## 2. Why only the app that comes with Glyx can run git

This is the first time a plugin's page makes Glyx **run a program** on the computer. Glyx's model (DESIGN.en.md §12) holds every plugin page untrusted, so there are four walls:

1. **Only a package that comes with Glyx** (`perm.rs` `check_git`: a `glyx.*` id, loaded from the built-in plugins folder, and declaring `permissions.git`). A package the user installed never gets it, even declared.
2. **The page picks no folder.** A repository is a folder the user picks in Windows' own folder picker, which opens only on a click (`git.addRepo`, `frame-calls.js` `ON_CLICK`). The host keeps the list (`state\git-repos.json`, this computer's own, never synced) and the page names each repository only by its `id`.
3. **The page writes no argument of git.** It names a thing to do (`git.stage`, `git.checkout`…) with values; the host builds the command. Every value is checked (`parse.rs`): a path is inside the repository (not absolute, no `..`), a revision is one word that does not start with `-` and holds no `..` or `:`. Paths go after `--` or on stdin and are read literally (`GIT_LITERAL_PATHSPECS`, only for a run given paths by the page); a commit's message goes on stdin.
4. **A preview changes nothing.** A card in the Widget lab or in *Add widget* only reads; every write answers `READ_ONLY`.

Git runs with no window, no question on a terminal (`GIT_TERMINAL_PROMPT=0`; a password is asked by the credential manager's own window), no editor, a time limit (30 seconds to read, 10 minutes to write, since a commit runs its hooks, and 10 minutes for the network; past it git and every process it started are stopped together, a Windows job, so no hook goes on changing files) and a limit on the size of an answer (a diff of 2 MB: past it the app says the file is too large and shows its start). Reads set `GIT_OPTIONAL_LOCKS=0`: reading the status every 3 seconds never holds the index's lock, so it does not stand in the way of the `git` the user is typing in a terminal. One write runs in a repository at a time.

Running git in a repository runs that repository's hooks and configuration, exactly as when the user types `git commit` or opens it in an IDE. That is why the folder must be picked by the user, and why *Show in Explorer* only opens a folder or points at a file: the app never opens a file of a repository with a program.

What would run on the reading the app does by itself every 3 seconds is turned off for every run (`run.rs`, 2026-12-16): the filesystem monitor (`-c core.fsmonitor=false`, which `status` runs), a diff's external tool and text converter (`--no-ext-diff --no-textconv` on `diff`, `show`, `log`, `diff-tree`…), and signature checks in the history (`-c log.showSignature=false`, which would start `gpg`). A repository someone else made runs nothing of theirs just by being looked at. What runs on what the user does (a commit's hooks, a fetch's credential helper, a checkout's filters such as Git LFS) runs, as in any git client. Git runs in English (`LC_ALL=C`): the app reads some of what it says.

A hunk is staged, unstaged or discarded from the diff the page read; a diff that is not UTF-8 throughout (`exact: false`) came with its odd bytes replaced, so it offers no hunk actions (the file whole only), nor does a file renamed, copied or with its mode changed (the hunk would carry those lines). A stash is dropped, applied or popped by its number only while that number still names the stash the page read (`oid`), and its detail lists the new files it holds (its third parent).

## 3. `host.git` (internal, not in `glyx-sdk.d.ts`)

| Call | Takes | Gives |
|---|---|---|
| `repos()` | | `{ git, repos: [{ id, name, path, missing }] }`; `git` is the version, `null` when none is installed |
| `addRepo()` | (the folder picker, on a click) | `{ repo }`, `{ cancelled: true }`, or `NOT_FOUND` when the folder is in no repository |
| `removeRepo({ repo })` | | out of the list; the folder is not touched |
| `status({ repo })` | | `{ branch, oid, upstream, ahead, behind, gone, stashes, files: [{ path, orig?, x, y, conflict? }], more, doing }` |
| `diff({ repo, of, paths, … })` | `of`: `work`, `index`, `untracked`, `commit` (+`commit`), `range` (+`base`, `head?`, `mergeBase?`); `context`, `ignoreSpace` | `{ text, cut }` |
| `stage` / `unstage({ repo, paths \| all })`, `discard({ repo, paths, untracked })` | | |
| `apply({ repo, patch, to, reverse })` | one hunk, to `index` or `work` | |
| `commit({ repo, message, amend })` | | `{ id }` |
| `branches({ repo })` | | `{ branches: [{ name, kind, id, upstream?, ahead, behind, gone?, time, current?, author, subject }], remotes }` |
| `checkout({ repo, ref, track?, detach?, create? })`, `branch({ repo, do, name, … })` | `do`: `create`, `rename`, `delete`, `deleteRemote` | |
| `act({ repo, do, ref?, mode? })` | `do`: `merge`, `rebase`, `cherry-pick`, `revert`, `reset`, `abort`, `continue` | `{ said }` |
| `sync({ repo, do, how?, force? })` | `do`: `fetch`, `pull`, `push` (a branch's first push sets its upstream on `origin`; `force` is `--force-with-lease`) | `{ said }` |
| `log({ repo, ref?, all?, base?, skip?, limit?, paths?, search? })` | | `{ commits: [{ id, parents, author, email, time, refs, subject }], more }` |
| `show({ repo, commit })` | | the commit whole and `files: [{ path, orig?, status, added, deleted }]` |
| `compare({ repo, base, head?, mergeBase? })` | | `{ files, ahead, behind }` |
| `tree({ repo, ref?, path? })` | | `{ entries: [{ name, kind, size }], more }` |
| `file({ repo, ref?, path })` | | `{ text, size, binary, cut, exact }` |
| `stash({ repo, do, index?, message?, untracked? })` | `do`: `list`, `save`, `apply`, `pop`, `drop` | |
| `open({ repo, path? })` | | opens the folder, or points at the file, in Explorer |

When git says no the call fails with `FAILED` and git's own words (without the `hint:` lines); a bad value is `BAD_ARGS`; no git, or a repository that is gone, is `NOT_FOUND`; out of time is `TIMEOUT`.

## 4. Cost

Nothing runs in the background: no thread of its own, no watch on a folder. The card reads the status at its `refresh` and only while its page is open; the screen reads every 3 seconds on the host's clock (`host.onTick`), which stops while nobody looks. A reading that changed nothing redraws nothing (`store.js` compares it with the one before). Measured in the real app with this repository (64 files changed, 2026-12-15): `status` 45 ms, one file's diff 43 ms, 91 commits 82 ms, 17 branches and tags 75 ms.

## 5. Not done

- Clone and `git init`; managing remotes; making and pushing tags.
- Resolving a conflict in the app (it only lists the files in conflict; edit them in an editor, then stage).
- Staging line by line (a hunk at a time today); picking several files at once; a folder tree; syntax colors.
- Blame and one file's history (`log` takes `paths` already; no interface yet).
- Opening a file in an editor the user chose; dragging to resize the two columns.
- Watching the folder to redraw the moment a file changes, in place of a reading every 3 seconds.
