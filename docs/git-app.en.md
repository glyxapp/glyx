# Git (glyx.git, a mini app)

> Status: **Phase 1 built** (2026-12-15): the card; a screen of four tabs, Changes, History, Branches, Stashes; fetch, pull, push; staging one hunk at a time; comparing two branches. · Code: `src-tauri/src/svc/git/` (`run.rs` runs git, `parse.rs` reads its answers and checks values, `repos.rs` the list of repositories, `mod.rs` each thing done), `src-tauri/src/bridge/git.rs` (`git.*`), `plugins/glyx.git/` (`diff.js` reads a patch, `store.js` the data, `ui.js` the pieces of interface, `screen.js` the screen, `main.js` the card), `tools/plugin-dev/fake-git.mjs` (a made-up git for the dev host). · Tests: `src-tauri/src/svc/git/tests.rs` (against a real git), `test/sdk/glyx.git.test.mjs`, `tools/smoke/git-app.mjs` (in the real app).
>
> Seen in the real app (a debug build run off screen, 2026-12-15): the card and the four tabs with a repository made for the run (stage, a hunk, commit, branches, a comparison, a stash) and with this repository itself (read only). · Related: [extension-kinds.en.md](extension-kinds.en.md) §3 (mini apps), [network-app.en.md](network-app.en.md) (another app only for a package that comes with Glyx), [DESIGN.en.md](DESIGN.en.md) §4 (permissions), §12 (security), §14 (performance budget).

People who write code often open a whole IDE only for its Git part: to see what they changed, commit, switch branches, push, look a branch over before merging it. This app does that part, inside Glyx: it opens in a second, loads no project, takes no few hundred MB.

The requirement throughout: **light, and never doing for the user what they did not click**. The app fetches nothing on its own, commits nothing on its own, runs nothing in the background; it reads the status only while someone looks.

## 1. The card, Home and the rail

A repository's screen is a bar (Home, the repository, back, forward; the branch checked out and fetch, pull, push are on top of Changes), a **rail** of icons down the left edge (Files, Branches, Commits; then, past a short line, Changes with its count, where a commit is made), then the place's list and what is picked in it. ‹ and › after the repository's name go back and forward through where the user has been (the repository, Home, the place on the rail, the folder or file picked and its tab, the commit, the branch; 100 steps, `screen.js` `NAV`), as do Alt+← / Alt+→ and the mouse's back and forward buttons; going somewhere new after going back drops what was ahead. **Branches** opens on a table of every branch while none is picked (`drawTable`), as Azure DevOps lists them: tabs All, Local, Remote, Stale (no commit in 90 days), *Search branch name*, *New branch*; folders by the parts of the names, folded on a click; per branch its latest commit (a click opens it), author, authored date, and Behind | Ahead of the default branch (`git.branchStats`: one `for-each-ref` with `%(ahead-behind:base)`, the base the remote's HEAD, else main or master), Compare on hover, ⋯. A row opens the branch's page, *Branches /* before its name (or the rail's Branches again) leading back. *New branch* (Branches, a branch's or a commit's menu) asks for the name, what it is *Based on* (a field that suggests every branch, remote branch and tag), *Checkout branch* (ticked: `git switch -c`; not: `git branch`), and, for a remote base, *Track remote branch* (`track`: `--track` or `--no-track`), the name following the remote one until typed. The history of a file, a folder or a branch shows 200 commits, then the next 200 as it is scrolled near its end or *Load more* is clicked (`moreAtEnd`, git.log's `skip`). A bar over it narrows it (`histBar`): words searched in the messages, an author (suggested, the most commits first), how many found; what the commit clicked changed shows below the list, beside it, or on the whole pane (`layButtons`, `histLay`, kept), × or Esc closing it. It puts who, when and which commit after their icons; the switch at its head shows a commit on one line, in columns that line up (`histDense`, kept for every such list). Leaving an editor with edits not saved — a click on another tab, file, place, Home or any button outside it, back or forward — asks first (`leaveEdit`): *Save* writes them and goes on, *Drop them* drops them and goes on, *Cancel* stays. A right-click in a file's text (Files), its blame or a diff offers *Copy line* (the line under the pointer, the side under it in a diff side by side), then the file's menu (`contentItems`), with its editor and Code in Files on the branch checked out. A file's menus (right-click, ⋯ over its diff) copy its path, its name and its content (`copyContent`: as the version looked at has it, a commit's, a branch's, or the working folder's; 2 MB at most). A right-click (or the menu key, Shift+F10) opens the app's own menu for what is under it: a file or folder, a changed file, a commit, a branch or tag, a stash, a repository on Home, the same actions as its ⋯ (`screen.js` `contextItems`); Copy first when text is selected; nothing on the rest, and never the webview's menu (Inspect), but in a field. Looking at something and what can be done to it stay apart: History, Compare and Blame are ways to look at the file picked, not places; comparing branches is done from a branch; stashes belong with Changes. As Azure DevOps and GitHub do.

| Face | Answers | Read when |
|---|---|---|
| **Card** | Which branch, how many commits wait to be pushed or pulled, which files were changed | At the card's `refresh` (15 seconds), only while its page is open |
| **Home** | Every repository added, what it holds (branches, tags, commits, files, their size, the latest commit) and, for the one open, its changes | When the bar's house is clicked (`git.summary` once for each) |
| **Files** | A branch's folders and files as committed; one file's text, history, comparison with another branch, blame | When the place opens (the first), a folder as it is unfolded, a file's tab as it is picked |
| **Changes** | Which files go into the commit and which do not; each changed line; the commit; the stashes | Every 3 seconds while the screen is seen |
| **Commits** | The commits and the graph of branches; what one commit changed | When the place opens, and when HEAD moves |
| **Branches** | Every branch and tag; one branch against another, as a pull request | When the place opens |

### 1.1 The card

The repository's name, the branch, `↓n ↑n`, a line that counts (`2 staged · 6 changed`, or *Clean*), then the files while there is room: conflicts first, files not staged yet, then staged ones. A click on the card opens the app. The option `repo` picks a repository by its folder's name; empty, the card follows the repository open in the app (the package's storage `repo`). In the tray and pills: the number of files changed, or `✓`.

### 1.2 Home

The house before the repository's name shows every repository added in place of the rail, as cards or as a table whose columns line up (branch and changes, branches, tags, commits, files, size, latest commit; the two buttons at the top right; kept in the package's storage `homeView`). Each says its branch, how many branches, tags, commits and files it has, the bytes of its files, its latest commit, its folder and where `origin` is (without a user or a password: `parse::bare_url`); the one open also its changes and `↑n ↓n`. Nothing on it pushes, pulls or commits, and none is shown as picked (the bar's repository button hides): that is done in the repository. A click opens one; ⋯ shows its folder or removes it; *Add a repository…*. The numbers come from `git.summary`, read for each repository when Home opens (`symbolic-ref`, `for-each-ref`, `ls-tree -r -l HEAD`, `rev-list --count`, `log -1`, `count-objects`, `remote get-url`), never on a clock. The bar's branch and sync buttons are hidden meanwhile.

### 1.3 Files

On the left, the tree of the branch read, as committed (`git.tree`, `git ls-tree`), its folders read as they are unfolded. The header on the right says where you are, as Azure DevOps does: the branch read as a chip, then the path, each folder in it a link (the folder icon is the top). The chip lists the branches and tags to read instead, without checking one out (*Back to dev* returns to the one checked out), the folders open staying open where that branch still has them. On the branch checked out, a file changed and not committed shows its letter, a folder holding one a dot.

A folder picked (in the tree or the path; the top one when nothing is) lists its folders and files on the right, a click going into one, with its History. A file picked has four tabs:

- **Content**: on the branch checked out, **Edit** turns the file, as the working folder has it now, into a field with numbered lines: *Save* (Ctrl+S) writes it (`git.write`), and it is in Changes to commit; *Cancel* (Esc) asks before dropping edits; Tab types a tab. Edits not saved stay while the user looks elsewhere (a line over the file offers to go on or drop them). On another branch Edit says to switch to it first. *Open with* opens it in Visual Studio Code or in its program (`git.openWith`). Its lines numbered (`git.file`, `git cat-file blob`: no filter, no textconv), a binary file said as such, 2 MB at most.
- **History**: the commits that changed it on the branch read (`git.log` with `paths`), the list alone; a commit clicked shows below what it did to it (`git.diff` `of: commit` with `paths`), with *Open the commit* (in Commits) and × to close it (Esc, or the same commit clicked again).
- **Compare**: the file on the branch read against the same file on another branch, picked above (`git.diff` `of: range` with `paths`).
- **Blame**: who wrote each line, when and in which commit (`git.blame`, `git blame --porcelain --no-textconv`, 20,000 lines at most); a run of lines of one commit names it once, a bar beside them warmer the newer the commit; the commit's id opens it in Commits.

A branch's ⋯ menu in Branches has *Browse its files*.

### 1.4 Changes


Left column: the field for the commit's message, the commit button (*Commit n staged* when files are staged, *Commit all* when none is: stage everything then commit, as Visual Studio's *Commit All*), *Amend*; then three lists, *Conflicts*, *Staged*, *Changes*. A row is the file's name, its folder (dim), buttons that show on hover (stage, unstage, discard) and the letter of its state. Right column: the diff of the file picked, *Inline* or *Side by side*, the part that changed within a line tinted stronger, and over each hunk buttons that stage, unstage or discard that hunk alone.

Discarding changes and deleting a new file cannot be undone, so the app asks first in a dialog of the page itself (not `host.confirm`: a user discards many times a minute, more than its limit of 5 questions a minute). While a merge, rebase, cherry-pick or revert is under way, a banner shows above the lists with *Continue* and *Abort*.

A changed file shows its diff; over it, how to see it first (*Inline* / *Side by side*, *Open with*, ⋯) and what to do last (*Discard changes*, *Stage*, the main one, at the end). A double-click on a line of it (not staged, text) edits the file there, as the working folder has it: the caret on that line, the lines changed since the last commit marked in the gutter (added, changed, a line taken away, from its diff with no context); *Save* (Ctrl+S) or *Cancel* (Esc, asking before dropping edits) brings the diff back, read anew. Its right-click adds its diff, its editor, Visual Studio Code and *Ignore and untrack* (`git.ignore`: a `/path` line at the end of the top `.gitignore`, `#`, `!`, wildcards and trailing spaces escaped, then `rm --cached` for a file git tracked; the file stays on disk).

**Stashes** are here: *Stash* beside *Commit* puts the changes away (a note, new files too); *Stashed (n)*, folded under the lists while there are any, lists them, and the one picked shows on the right in place of the diff, with its files and *Pop*, *Apply*, *Drop*.

### 1.5 Commits and Branches

**Commits**: one filter bar across the place, as Azure DevOps has over its commits (a line runs under it and the list dims while git looks): the branch first (`H.ref`, any branch or tag, or *All branches*, from a list that narrows as it is typed), then a commit's id (`git.show`, which alone then shows that commit: the branch and the other filters dim and wait, kept as typed, until it is cleared; the count says *Commit abc1234* or that none has it), the words, which the button before them sets to look in the message (`--grep`), a file or folder, any part of its path, any case (`file`: `Invoke-Agent`, `agent-e2e/`), or the code a change added or took away (`-S`, on Enter); the author's name or e-mail (`--author`; suggested as typed from `git.authors`, `shortlog -sne`, the most commits first), and from and to a day (`--since`, `--until`, `YYYY-MM-DD`); all apply together, each a plain string, case aside but the code, the fields filtering a moment after typing stops (the code on Enter); what they matched is marked in the list and in the commit shown (the words of the message, the author's name, the id's start; `screen.js` `marks`); how many were found and *Clear filters* sit at its end; Ctrl+F goes to the words, Esc clears a field. The list of commits with its graph (a lane for each line of work, `screen.js` `graph`), 100 more commits at a time. Pick a commit: its message, author, id (click to copy), the files it changed and each one's diff; the ⋯ menu: new branch from here, check out this commit, cherry-pick, revert, reset (*keep changes* or *discard everything*, asked twice).

**Branches**: the branches here, on the remotes, and the tags, each group folded or opened by a click on its heading (`B.fold`; kept while the app is open), as Visual Studio's tree does; while a branch is searched for every group is open, so nothing found is hidden, and what matched is marked in each name (`screen.js` `marked`; the branch menus' lists too). A branch picked has **Content**, **History** and **Compare** tabs under one line of its name, its upstream (dim) and its buttons (its latest commit is History's first row, not repeated over it); inside a folder, the path sits on the tabs' row. **Content** lists its folders and files as committed, a folder a click away (the path over them goes back up), a file opening in Files on that branch, nothing checked out. It shows its **History** first: its commits (200 at most), and, for the one clicked, its files and their diffs below (× or Esc closes them; *Open the commit* goes to Commits). Its **Compare** tab, run only when opened (a remote's branch against the one checked out can be thousands of files), compares it with the one in front (or another, picked at *Base*): how many commits ahead and behind, the files changed with their diffs, or the list of commits. *Changes on this branch* counts only what that branch did since the two parted (`base...head`, as a pull request); *All differences* compares the two as they are now (`base head`), what the base changed meanwhile included. From here: switch to it, merge, rebase, rename, delete, new branch. The other branch is picked from a list that narrows as it is typed (here, on the remotes, tags; Enter takes the first), and ⇄ beside it turns the comparison round (`B.flip`): the other branch against this one, its files, commits and *ahead · behind* that way, kept by back and forward. A file's *Compare* has the same list and ⇄. The branch menu of the bar has *Compare dev with…*, which opens Branches at the branch checked out, its base to pick.

## 2. Why only the app that comes with Glyx can run git

This is the first time a plugin's page makes Glyx **run a program** on the computer. Glyx's model (DESIGN.en.md §12) holds every plugin page untrusted, so there are four walls:

1. **Only a package that comes with Glyx** (`perm.rs` `check_git`: a `glyx.*` id, loaded from the built-in plugins folder, and declaring `permissions.git`). A package the user installed never gets it, even declared.
2. **The page picks no folder.** A repository is a folder the user picks in Windows' own folder picker, which opens only on a click (`git.addRepo`, `frame-calls.js` `ON_CLICK`). The host keeps the list (`state\git-repos.json`, this computer's own, never synced) and the page names each repository only by its `id`.
3. **The page writes no argument of git.** It names a thing to do (`git.stage`, `git.checkout`…) with values; the host builds the command. Every value is checked (`parse.rs`): a path is inside the repository (not absolute, no `..`), a revision is one word that does not start with `-` and holds no `..` or `:`. Paths go after `--` or on stdin and are read literally (`GIT_LITERAL_PATHSPECS`, only for a run given paths by the page). The one pathspec the host writes itself is `log`'s `file`, a part of a path searched for: `:(icase)*part*` after `--`, git's wildcards (`* ? [`) in the page's text each in a class of its own (`[*]`), so it matches that text and nothing else, inside the repository (`mod.rs` `part_pathspec`); a commit's message goes on stdin.
4. **A preview changes nothing.** A card in the Widget lab or in *Add widget* only reads; every write answers `READ_ONLY`.

Two calls touch the working folder's files themselves, not git (2026-12-21): `git.write` writes the text of a file the user edited, and `git.openWith` opens one in Visual Studio Code or in the program Windows has for it. Both take a file of the working folder only (`git::work_file`: inside the repository once links are followed, never under `.git`, an existing regular file, not a link). `git.write` writes text only (no NUL, UTF-8 throughout, 2 MB at most), keeps the file's line ends and byte order mark, and goes through a file beside it then a rename, so a failed write leaves the file whole. `git.openWith` is on a click only (`frame-calls.js` `ON_CLICK`), Code is found where its installer puts it, and the program Windows has is never used for a kind of file Windows would run (`git::runs`: exe, bat, cmd, ps1, js, vbs, msi, lnk, reg… and a file with no extension): such a file opens in Code or not at all.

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
| `log({ repo, ref?, all?, base?, skip?, limit?, paths? \| file?, search?, author?, code?, since?, until? })` | | `{ commits: [{ id, parents, author, email, time, refs, subject }], more }` |
| `show({ repo, commit })` | | the commit whole and `files: [{ path, orig?, status, added, deleted }]` |
| `compare({ repo, base, head?, mergeBase? })` | | `{ files, ahead, behind }` |
| `tree({ repo, ref?, path? })` | | `{ entries: [{ name, kind, size }], more }` |
| `file({ repo, ref?, path })` | | `{ text, size, binary, cut, exact }` |
| `blame({ repo, ref?, path })` | | `{ commits: { id: { author, time, summary } }, lines: [[id, text]], cut }` |
| `summary({ repo })` | | `{ branch, branches, remotes, tags, files, size, commits, disk, last, remote }` |
| `authors({ repo, all? })` | | `{ authors: [{ name, email, commits }] }` |
| `branchStats({ repo, base? })` | | `{ base, branches: [{ name, kind, id, author, time, behind, ahead }] }` |
| `write({ repo, path, text })` | a text file of the working folder | `{ size }` |
| `ignore({ repo, paths })` | `.gitignore` lines, then `rm --cached` | |
| `openWith({ repo, path, with })` | `with`: `code` or `default`; on a click | |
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
