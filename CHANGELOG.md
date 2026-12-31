# Changelog

All notable changes to Glyx. The release workflow publishes the section of a version as its release notes, so write each one for people installing Glyx.

## [Unreleased]

## [1.9.9] - 2026-12-31

### Tray and pills

- A pill you hid stays hidden after Glyx restarts, until *Pills › Show hidden pills* in the tray menu. That item is also ready from the start for a pill that lets clicks through.

## [1.9.8] - 2026-12-28

### Widgets and apps

- *Claude Code* shows how long ago each session changed on a card of the usual width too.

### Tray and pills

- The smart pill passes over a value with nothing to show, such as *Claude Code* before it is connected, when another one you picked has something.

## [1.9.7] - 2026-12-28

### Widgets and apps

- *Claude Code*, a new widget: your sessions, those that wait for you first, with a notification when one asks for a permission, has a question, fails or is done. Press *Connect* on the card to let Claude Code tell Glyx; it asks before changing anything, and never answers for you.
- *Mic & camera*, a new widget: which programs use the microphone or the camera right now. Its pill shows only while one is in use.
- *Claude usage* falls back on what the Claude desktop app last noted when that is newer than what it could read itself.

### Tray and pills

- The smart pill: one pill that shows the thing that matters now, out of the ones you pick. What waits for you comes first, then what is under way, then what comes up. Add it in *Settings › Pills*.
- A pill on the taskbar no longer blinks when the taskbar is clicked.

### Dashboard

- *Speed* in *Settings › Appearance*: panels, menus and buttons move relaxed, normal or snappy, and now all at the same pace.

### Updates

- If a new version does not start twice in a row, Glyx offers to go back to the one before it. Your settings and data stay.
- Each release comes with its checksums and a build attestation signed by GitHub, to check that a download is the one built from the public code.

## [1.9.6] - 2026-12-28

### Widgets and apps

- *Notes*: what you typed in its card just before Glyx quits, restarts or updates is saved on a slow or busy computer too. Glyx went without waiting for that save, and the last words could be lost. The same goes for the last change in *Portfolio*.

## [1.9.5] - 2026-12-28

### Widgets and apps

- *Weather scene*: the clouds are painted anew, long and drawn out by the wind, and spread over the whole sky. The boats are painted too, a yacht, a junk and a tour boat, with their reflections in the lake, each at a pace of its own: the tour boat the fastest, the junk the slowest. The birds beat their wings, glide and wander up and down as they cross, with a while of empty sky between flocks, and white egrets fly among them.
- *Weather scene* can show the picture alone: *Temperature and forecast* in its ⋯ menu, or in its settings. The picture still follows the weather.
- Any widget can take the whole screen: *Full screen* in its right-click menu, and a button in the title bar of *Weather scene*. Its title comes down when the mouse reaches the top of the screen; Esc, F11 or the button goes back.
- Esc leaves a widget's *Focus* also after a click in the widget.

### Tray and pills

- A pill can sit on the taskbar: drop it there and it stays, midway across the bar and in front of it. 1.9.4 put it back above.

## [1.9.4] - 2026-12-28

### Dashboard

- Dragging a card's edge can give it any size: hold the mouse still for 2 seconds during the drag. A line runs around the outline meanwhile, and once it closes the edge no longer snaps to the widget's own sizes. Holding Alt still does the same at once.
- *Grid* in Edit layout can give every page the same number of columns, so cards no longer change size from tab to tab. It says first how many pages change, Undo takes it all back in one step, and nothing is saved before *Done*. A new page starts with the grid of the page you are on, and *Grid…* in the right-click menu of a page's tab goes straight there.
- The window's own buttons (full screen, minimize, close) are drawn at one size, with sharp lines. Full screen was larger than the other two.
- With *Auto-hide the title bar* on, those buttons are smaller and sit midway between the window's edge and the first row of cards. When the title bar comes down they are level with its other buttons, on the same ground, where they stood higher on a patch of their own; and going to them from the title bar no longer makes it slide away.
- The ✕ in the light Liquid skin, pointed at, and the + of *Add widget* in the Tết skin can be seen again: they had the colour of what is behind them.
- The Grove skin has a painted picture behind the dashboard, in place of its drawn hills and trees: a dandelion meadow by a river under snowy mountains, by day, at dusk and, in dark mode, by moonlight. Dandelion seeds drift over it where leaves fell. The vine, the ivy and the tufts of grass on the title bar and the cards are gone, and the title bar has a ground of its own, so its text is easy to read. With *Motion* off, the picture stays.

### Widgets and apps

- *Weather* has details: click the card, or *Details* in its title bar, for ten days ahead. Each day has a chart by the hour of temperature, rain, wind or UV, and its figures, with visibility, pressure and dew point. Clicking a day on the card opens the details at that day.
- *Weather* has two more sizes, 6×6 and 12×6.

### Tray and pills

- A pill dropped on the taskbar goes back above it. Dragged there from just above, it stayed on the taskbar, where the two could cover each other in turn.
- A pill whose text changes while you drag it stays under the pointer. It jumped to its old place and back.

## [1.9.3] - 2026-12-24

### Dashboard

- A widget can have a size of your own: *Custom size*, under the sizes in its settings and in *Add widget*, takes any width and height in cells × rows within what the widget allows.
- In full screen, dragging the title bar no longer moves the window. Moved by even a few pixels, it had the taskbar over its bottom, hiding what was there, such as *Save* and *Cancel* in a widget's settings.
- The page's tab in the title bar is no longer cut off along its bottom in the Mochi skin, nor its glow or shadow in Neon and Liquid.
- The Grove skin has fresher colours: young green and mint in place of moss and beige, a dark mode that is a green forest and no longer almost black, and a peach sky at dusk where it was brown. Its small text is easier to read too. And it grows: trees and a meadow of daisies, tulips, ferns and mushrooms along the bottom, a vine under the title bar, ivy and tufts of grass on the cards, and buttons shaped as leaves.
- Twelve more skins have a quiet scene of their own along the bottom, where they mostly differed in colour: a coral reef in Ocean, a space station in Mission Control, a snowy spruce forest in Aurora, a skyline and palms in Neon 84, a windowsill with a sleeping cat in Lo-fi Café, a works in Forge, a wireframe city in PROJECT, brass towers in Hextech, a bank of clouds in Mochi, blossom branches in Tết, a terrain in lines in Phosphor and a printer's sheet in Paper. Their cards have a faint print in the corner, different from one card to the next.

### Settings

- The lists in *Widget data* and *Backup* no longer lose their corners, and the text in them, in skins with round buttons such as Liquid, Mochi and Ocean.
- *Settings › Moments* lines up: a moment's page, skin and light or dark sit in the same columns as its name and days, and the fill of the one running now is no longer cut off at its sides.
- The boxes under *Widget data › Where your things are* are all one size, with their dots in line.
- *About & updates* no longer lists the config file's path and the names of everything installed. The path, with *Open file*, is in *Widget data*, under *glyx.yml*.

### Git

- *New branch…*: *Based on* opens the same list of branches as everywhere else in Git, with Local, Remote and Tags in tabs and what is typed marked, in place of the browser's plain list. A commit's id can still be typed there.

## [1.9.2] - 2026-12-24

### Dashboard

- Changing the title bar, light or dark, or the window's mode twice in quick succession no longer shows the earlier choice again for a moment.

## [1.9.1] - 2026-12-24

### Dashboard

- *Hide the title bar* in the ⋯ menu is now *Auto-hide the title bar*, and *Always show the title bar* while it is on. It has an icon as the other rows do; before, nothing showed whether it was off.

### Git

- *Commits* says what waits to be pulled and what is not pushed yet, as Visual Studio's Incoming and Outgoing do: the commits to pull are in a group of their own over the list, with *Pull* beside it, and each one not pushed has an ↑, with *Push* over them.
- *Commits* is easier to read: the list is wider and a commit's message has its line to itself, its branches under it; who wrote each is shown by their initials; merges are filled dots and quieter text, and the commit you are on is the larger dot.
- Calmer to look at for hours: greys without their blue, and colour only where it says something: the accent for where you are and what is to push, amber for what is to pull or changed, green for added, red for removed. Branches, the remote's, tags and folders are told apart by icon. Other skins keep their own greys.
- A branch here with a / in its name, such as *team/dev*, is no longer shown as a remote's, and a branch that agrees with its remote is one tag with a cloud, not two.
- *Branches*: the branch you are on is first, then the default one, and the remotes' come last; each shows its latest commit's message, and how many commits it has to pull and push.
- *Changes*: Commit stands out most; Pull, Push and Stage have a lighter tint, so what to do next is plain. The ⋯ buttons are easier to see.
- The graph in a branch's *History* no longer breaks between two commits, and in a narrow window the headings of *Branches* stand over their own columns.

## [1.9.0] - 2026-12-23

### Dashboard

- Full screen has two steps, and F11 goes round them: first the title bar stays, without Minimize and Close; F11 again hides the title bar too, as full screen did before; once more is back to the window. Esc goes back to the window from either.
- With *Hide the title bar* on, the window's buttons (full screen, minimize, close) stay in the top right corner. They were out of sight with it.

## [1.8.0] - 2026-12-23

### Widgets and apps

- *Weather scene* is painted anew, sharper and in richer light: fuller trees in place of the twin firs, a cherry by the cabin, and a lake whose water moves and carries the sun's or the moon's path of light.
- *Weather scene*: more goes by. Clouds drift, sailboats and a tour boat put out and grow small until they are gone, an airliner crosses the sky, a hot-air balloon floats on days of little wind, and more shooting stars fall on clear nights. The tour boat and the airliner go lit after dark. Nothing jumps back to a start: when one boat is gone, another is on its way.
- *Weather scene*: a rainy day has faint lightning far off now and then, rings on the lake and drops off the roof; a storm has bolts behind the hills.

### Git

- *Switch to a branch* has two tabs, Local and Remote, as Visual Studio does, so a branch on your computer is not mistaken for the remote's of the same name. Every other list that picks a branch has them too, with Tags as a third where a tag can be picked. Each tab counts what matches as you type.

## [1.7.0] - 2026-12-22

### Dashboard

- Click the Glyx logo in the title bar to go back to the first page of the profile shown, also from a mini app, which stays open in its tab.
- A page can have a grid of 36 or 48 columns instead of 24, for large screens: *Grid* in Edit layout. The cards get smaller where they are, and room opens for more; in a window too narrow for it the page is shown on 24 columns for the time being, its own layout kept.

### Git

- Going to another repository, branch or place is one change now. The window went blank, the icons on the left went away and came back, and each list said *Reading…* before it filled. Now what was there stays until the new one is read, then fades into it. When git takes a moment it dims, and a line runs under the bar.
- What you do moves: a new place comes in from the side it is on, the highlight glides to the row, the icon or the tab you pick, a folder's rows unfold and fold, a file you stage goes to its new list, and menus, questions and notices open softly. Nothing waits for it, and none of it runs with Windows' *Animation effects* off.
- *Home*'s cards keep the room of their figures while they are read, and no longer grow when they come.
- Back to *Commits* shows the latest commit again when you had picked none. It showed the list alone.
- The app asks git for less, and for several things at once: what a commit holds, a file, the counts of the *Branches* table and of a card of *Home* are read in about half the time.
- Picking a commit or a file in a long list no longer hitches: the list was drawn again at each pick.
- *Changes* reads the diff again only when a file changed, not every three seconds.
- *Home* fills each repository's card as soon as it is read, not when the slowest one is.
- Switching to another branch reads its files and commits once, not twice.
- *Branches*, open while you go to another repository, no longer shows the first one's branches under the second one's name for a moment. *Commits* no longer shows the first one's commits when you leave while they are still being read.

## [1.6.0] - 2026-12-22

### Dashboard

- **Shift+F11** hides the title bar or shows it again, as *Hide the title bar* in the ⋯ menu does. Move the mouse to the window's top edge to bring it down.
- F11 works while you are in a mini app or a widget too. The key went to the app's page, and nothing happened.
- With the title bar hidden, by F11 or *Hide the title bar*, a mini app fills the whole window. An empty strip stayed where the title bar was. The Mini apps grid, the Gallery and Widget lab fill it too.
- Leaving full screen with a mini app open no longer leaves the title bar covered by the app.

### Settings

- *Sync* and *Backup* are two pages now. Sync keeps your computers the same: what you delete on one goes on the others. Backup keeps older copies to restore, and needs no other computer. *Widget data* keeps the map, each widget's data and *Clean up*.
- *Sync*, before it is on, shows its three ways side by side: Glyx's server, your own server, or a folder, each with where your data is kept, whether it needs an account, how fast it is and how a computer is added. Glyx's server is chosen, so *Start syncing* is still one click.
- *Sync › Manage synced data* is a table with a column for each computer. Untick a computer to keep a widget's data, or one To-do list, off it; *Apply* says what will happen, and Windows Hello asks once for all of it. It takes the place of *Spaces* and of the list for each widget; what you set there still holds.
- *Customize…* before you start syncing: what you untick stays on this computer and is never sent.
- *Sync* puts what needs an answer from you at the top, and the account and the log on pages of their own. *Change it…* helps you move to another way.
- *Backup* says when the newest backup was made and where copies are kept: this computer, another disk, and off this computer through sync.
- The search of Settings is in the middle of its top bar.

### Security

- *Sync*: a computer you remove no longer gets what is written later in data you put on some computers only. Only the group's key changed on a removal, not the key of that data, so through a folder it could still open, the removed computer could go on reading it. Computers removed before this update are put right when Glyx starts. Update Glyx on every computer.
- *Git*: looking at a repository no longer runs the content filters its own config names. A folder from someone else with a `filter` in its `.git/config` had that program run by the status the app reads every few seconds. Staging or checking out a file still runs them, as any git client does, and Git LFS works as before.
- A key or a private calendar link you typed in a widget's settings could come back to that widget's page: a `webcal://` link in the address an answer came from, a key with capital letters in the message that refuses an address. Both are replaced by their stand-in now.
- A skin of a package could get a rule of its own past the check that keeps a skin's CSS to its own cards, through a picture's address written with a `)` inside its quotes.
- A `glyx://` link can no longer be made to run Glyx's uninstall step: the installer's flags are taken only when they are the whole command line.
- A template's look could carry an accent color that was no color and styled a part of Settings; such an accent is left out now.
- A widget added from a link or a file takes a new id when the one it came with is in use here, also by a widget whose id is not written in glyx.yml, so it cannot take that widget's data or its pill.
- *Send on LAN*: a paired computer's name changes only when that computer says so itself. Any device could rename it in an announce, and a text sent with no certificate under a paired computer's fingerprint is refused.
- *Git* and *Send on LAN*: scripts that their program would run when opened (`.sh`, `.py`, `.rb`…) are shown in Explorer, not opened.
- Sync server: groups made with no account are limited to a few per address, and a computer removed from a group always has the group's key moved on, also when the computer that removed it went offline right after.
- Turning off *Keys* for a widget in *Settings › Permissions* stops its counts at once. A page already open kept receiving them.
- A package whose options start with addresses of their own (a default, a ready-made setup) has those sites named when you install it. They were reached without the dialog ever saying so.
- A widget can no longer grow Glyx's files without end: an alarm's text, the access log and the options a widget saves for itself are each kept to a size.
- A file in a shared data folder could make Glyx read, and later delete, a file outside that folder by naming it as a piece of a widget's data.
- *Send on LAN*: a device that opened connections and sent nothing could keep every one of them, so no phone or paired computer could send until Glyx was started again.
- A widget's page could keep the others' last saves from being waited for when Glyx quits, and make the cards after it on the page disappear at the next reload, by sending the dashboard values it does not expect.
- Sync: a computer of the group that is not in a space could hand that space's computers a key of its own, and then read what they wrote in it.
- Sync server: a sign-in with a provider on the account page belongs to the browser it began in. Its link, passed on to someone else, could have had them make an account tied to the sender's sign-in.
- *Send on LAN*: *Stop sharing* also stops a download already under way. A device that asked to send and hung up, over and over, can no longer fill the screen with questions, and *Accept* on a question nobody waits for any more says so. Pairing that you cancel on the computer that asked is undone on the other one too.
- A widget asking for a permission you turned off opens one question at a time, not one per call.
- *Settings › Sync*: the invite code or recovery key you typed to join stayed in its field, and *Leave…* showed the form again with it in clear. It is cleared once you are in.
- *Sync* (Preview), through a server: a computer removed with *Remove, and erase it there* erases only on an order one of your computers made. The server's word alone did it before, so a server someone took over could have had every computer erase what it synced. Update Glyx on every computer, and the server: an order given from a computer still on 1.5.1, or kept by a server not updated, removes an updated computer and leaves its data.
- *Sync*, through a folder: a computer you removed that can still write to the folder can no longer mark another computer removed and have it erase what it synced, give the group a key it knows, or put a root key of its own in the group's file. It still holds the keys from before its removal; those no longer count once a computer has read the key that removal made. Take its access to the folder away all the same: it can still delete what is there.
- Sync server: connecting or disconnecting a provider on the account page takes a sign-in with the password. A sign-in through a provider was enough, so whoever held that provider's account could connect one of their own and stay.
- *Sync*, through a server: a computer that joins a group marks only itself a member. Shown the group's keys in the form an older Glyx kept them, it marked every computer the server listed, so a server could have one of its own given the group's next key. A new key is also taken only when a holder of the newest one vouches for it.
- A widget's page could make Glyx reach a site its plugin never declared, with a hint the page's rules do not cover: a connection to any site, whose name alone can carry a little data (`preconnect`), or a whole request to any site, carrying what the page had read (`prerender`). What Glyx shows from the web now goes out through a gate Glyx runs on this computer, which opens a connection only to a site a page was allowed to ask for, and prerender is turned off. Pictures and video load as before, also on a network that only lets its proxy out: the gate goes through the proxy Windows is set to use.

### Fixes

- *Data backups › Second copy*: choosing a folder that already held a second copy (after Windows was installed again, or one another computer uses) deleted the backups in it. They stay now, and the `glyx.yml` found there is kept beside the new one.
- A widget's saved secrets were deleted when its plugin failed to load once and anything was saved meanwhile. They go only when the widget is removed from glyx.yml.
- Restoring glyx.yml while the file was missing left an empty backup, which *Restore last backup* could then put back, emptying the dashboard.
- *Git*: staging or discarding one hunk went to the wrong file when your git config has `diff.noprefix` set.
- *Git*: an editor left open on a file came back later with the text it had then, also in another repository; saving wrote that text over the file. *Stage* or *Discard* clicked beside a file while another had unsaved edits acted on the first file of the list.
- *Git*: a branch's comparison that answered late drew itself over the branch's *History*, or over the table of branches.
- Importing a CSV with `;` between cells read `1,125` as 1125. Exporting writes a text that Excel would run as a formula as plain text.
- *Change N…* in a table of *Data & backups* wrote back fields another computer had changed since the table was opened.
- *Portfolio*: writing down gold's prices, or a price typed with a transaction, erased that day's other prices.
- Esc closes Settings, a widget's settings and *Add widget* after a click on their text too. It did nothing then, until a button inside was clicked.
- One Esc closes one thing: with a menu open over a focused widget (*Focus*), over a widget's panel or over the assistant, Esc closed the menu and what was under it.
- In a narrow window the *Close* button went past the window's edge (at the least width it could not be reached). The title bar now drops its logo, shortens the profile's name and, under 400 px, leaves *Minimize* to the taskbar. Over a mini app its tab stays in sight.
- The keyboard's focus is shown in the accent color on the title bar's buttons, the tabs, switches and *Add widget*'s categories. On a dark window it was a near-black ring nobody could see.
- A widget focused when you went to another page came back at its focused size, over its neighbours.
- *About & updates* shows an update's notes with their headings and lists, not as raw Markdown.
- Settings' left button reads *Close* until something waits for *Save*, then *Cancel*.
- *Add widget*: the hint beside *Add* is no longer cut off, and small gray texts there, on a mini app's tab and in the command palette are easier to read.
- *Countdown* in an English Glyx named the two dates it starts with in Vietnamese. They read *New Year* and *Lunar New Year (Tết)* there now; a name you typed stays as it is.
- A card with actions in its title (a mini app's card, *Markets*) showed them apart, with empty places between them and after them. They stand together at the end of the title now, and the card's own buttons appear before them.
- *RSS*: a feed in Japanese, Chinese, Russian, Arabic or Thai showed one story and counted the rest under it. Muting a word works in those too.
- *Spending*: `2 bát phở 70k` was saved as 2 ₫ and `5 m vải 200k` as 5,000,000 ₫. The amount is the number with a unit.
- *Countdown*: one reminder the system refused (a date more than a year ahead) stopped every reminder until Glyx was started again, and with Glyx in the tray the next day's reminder of a daily or weekly date was never set.
- *Typing*: after 400 days of use this computer dropped out of *Other computers* on your other computers.
- *Portfolio*: "today" for US shares and coins was the change over five days. Shares quoted in pence (London) counted a hundred times too much. `0.005 BTC` typed in a command was read as 5, and saving a row whose amount had three decimals (1.234) stored it a thousand times over.
- *Git*: *Open commit* on an old commit (from Blame, a file's history, a branch) showed the newest commit instead when the one asked for was past the first hundred, and its menu acted on that one.
- *Network*: a name you gave a device, or *Mark all as known*, could be undone by the card on the dashboard a moment later.
- *Claude usage* and *ChatGPT usage*: a quota alert repeated each time the reset time moved by a second.
- *Weather*, *Air*, *Scene*: opening the settings of one just added counted its default city as a change, so a click outside did not close them, and the default was then kept for this computer over what glyx.yml says.
- A widget whose `y` in glyx.yml is a very large number froze the window on its page.
- Moving a card, then another, then *Undo* on the first notice put both back. The earlier notice now leaves when a newer move is saved, and an *Undo* never goes to another page that took the first one's place.
- A template whose pages show one of its widgets twice (`use:`) lost that second place when added, or showed one of your own widgets there.
- `glyx template.yml` typed in a terminal while Glyx was running did nothing unless the path was a full one.
- A backup of widget data taken before a delete, promised for 30 days, could be removed days later by another computer that shares the config folder, or be written over by a save in the same second.
- *Settings* search finds the *Sync* and *Permissions* pages by their names.
- *Data & backups*: double-clicking *Save* on a new row of a table added it twice.
- Sync: two computers changing who is in a space at the same moment left the others unable to read what one of them wrote from then on.
- Sync: a change written by a newer version of a widget is picked up once the widget is updated here. It waited until either computer changed that data again.
- Sync: the other computer's version of a text both changed, kept for you to bring back, was gone after Glyx was started again.
- *Certificates*, *Football*, *AI cost*: one failed request no longer takes away a domain's end date, a team's next match (and its reminder) or a provider's spending.
- *Portfolio*: selling more than you hold is refused in the command too. It sold what there was and said nothing.
- *RSS*: the *Tuoi Tre News* feed moved to another address and stopped loading.
- A widget described by data alone asked its address with numbers written for reading (`hitsPerPage=1,000`).
- *Agenda*: a calendar feed that names a time zone like a built-in word no longer breaks that calendar.
- *Git*: right-clicking a file in a branch's *Content* opened it as the checked-out branch has it. *Blame* works in a repository that uses SHA-256.
- *Settings* search finds the lines of *Sync* and *Permissions*, and no longer asks the sync server at each letter typed. A *Save* after restoring a widget from the trash asks before it writes its pills over the ones just put back.
- A damaged data file could end Glyx at each write to a list.
- *Send on LAN*: two files of the same name sent at once no longer end the transfer.
- A widget removed just before Windows shuts down keeps its data in the trash.
- A removed widget's data could end up in neither the trash nor its file when the trash could not be read for a moment, and *Undo* clicked as several removed widgets were going to the trash brought one back empty.
- *Sealed data*: a recovery key was refused on a computer that had made a key of its own in the meantime, and the sealed files stayed locked. It is taken now, beside the computer's own key.
- An option kept *Only on this computer* could not be emptied when glyx.yml has a value for it: the shared value came back. A text or a list now stays empty on this computer.
- *Authenticator*: past about 90 accounts with a lock of their own, one more was locked and its lock then lost at the next start. It is refused before anything is locked.
- *Notes*: the sixth note deleted within a minute was gone at once, with no *Undo*. It is offered on the page's own line.
- *Portfolio*: one failed reading of prices replaced them with an error and emptied the total. The last price stays, marked with when it is of.
- *RSS*: a widget of many full feeds said "~100 new" at every load.
- *Calendar*: with weeks starting on Sunday, each week had the number of the week before.
- *Settings* search finds the rows of *Data & backups* that come once its folders are measured (*Widget data*, *Clean up*).
- A comment in glyx.yml after a text with an apostrophe (`title: Don't forget  # mine`) was dropped by a save without the question that asks first.
- What a save from *Settings* wrote is kept in a backup when widgets then change glyx.yml themselves (a link dropped on *Bookmarks*). After two such changes it was in none.
- A data backup kept for 30 days before a delete or an import could lose that mark when a save ran at the same moment.
- The secrets of a widget removed just before Windows shuts down are deleted, as when Glyx quits.
- Uninstalling a plugin could hang when its data folder became read-only at that moment.
- *Typing*: on the days the clocks change, the hours after the change were drawn one bar off, and *so far yesterday* ended an hour off.
- Clocks and timers in widgets stood still after the computer's clock was set back, until it passed the time it had shown.
- *Git*: a comparison of two branches that answered late drew over the *History* or *Content* you had moved to. A branch of a remote named with a leading dash can be deleted.
- Easier to press: the ✕ and ⧉ of a mini app's tab, a card's title actions, the setup chips of *Add widget*, and the names in *Settings › Permissions* are 24 px or more.

## [1.5.1] - 2026-12-22

### Dashboard

- Pinned to the desktop, the title bar is always shown, a card over your widgets, instead of hiding until the mouse is over the window while still taking its room. Right-click the page's free space to change the window's mode too (*Unpin from the desktop*, *Keep on top of other apps*).
- *Hide the title bar* in the ⋯ menu hides it in any window mode, as full screen does: your widgets get its room, and it comes down when you move the mouse to the window's top edge. Glyx remembers the choice.

### Widgets and apps

- *Git*: a repository opens at its **files**, as a branch has them committed. Pick a file to read it, see the commits that changed it (*History*), compare it with the same file on another branch (*Compare*), or see who wrote each line and when (*Blame*). The header shows the branch read and the path, as Azure DevOps does: pick another branch there without checking it out, or click a folder in the path to list it; files you changed and have not committed are marked in the tree.
- *Git*: the tabs along the top are now icons down the left edge: *Files*, *Branches* and *Commits*, then *Changes* (with its count) past a short line. Stashes are under *Changes*, with a *Stash* button beside *Commit*; comparing branches is in the branch menu (*Compare dev with…*) and in *Branches*.
- *Git*: the house button at the start of the bar lists your repositories, each with its branch, how many branches, tags, commits and files it has, their size, and its latest commit; the one open also shows its changes. Show them as cards or as a table whose columns line up.
- *Git*: ‹ and › after the repository's name go back and forward through where you have been (a file and its tab, a folder, a commit, a branch, another repository, Home), as in a browser; Alt+← and Alt+→ and the mouse's back and forward buttons too.
- *Git*: a right-click opens the app's own menu for what is under the pointer, as Visual Studio's Git window does: a file or folder (its content, history, comparison, blame, copy its path, show it in Explorer), a changed file (stage, unstage, discard), a commit (copy its id, new branch, check out, cherry-pick, revert, reset), a branch or tag (switch, merge, rebase, compare, browse its files, rename, delete), a stash (pop, apply, drop), a repository on Home; Copy first when text is selected. The webview's menu (Inspect, Reload) no longer shows in the app.
- *Git*: comparing branches, the other branch is picked from a list you can type in to narrow it (here, on the remotes, tags), and ⇄ turns the comparison round: what the other branch has that this one has not, its files, commits and counts. A file's *Compare* has both too.
- *Git*: picking a branch shows its history first, a commit's files and changes a click away; its *Content* tab lists its folders and files without checking it out; comparing it is its own *Compare* tab, run only when you open it.
- *Git*: in *Commits*, what the filters matched is highlighted: the words in each commit's message, the author's name, the start of its id, in the list and in the commit shown. The *Commit id* field comes first in the bar, since a commit's id shows that commit whatever the other fields say.
- *Git*: in *Commits*, the *File or folder* field finds a part of a path, any case: `invoke-agent` finds the commits that touched `tools/agent-e2e/Invoke-AgentE2E.ps1`, where the whole path was needed before.
- *Git*: *Commits* has one filter bar, as Azure DevOps has: the branch first (any branch or tag, or all of them, picked from a list you can type in), then a commit's id (typed, it shows that commit alone, and the other filters dim until it is cleared), the words of the message (or, by its button, a file or folder, or the code a change added or took away, on Enter), the author (suggested as you type, from who wrote the commits, the most first), and from and to a day; they all apply together, and how many commits were found is said beside them, with *Clear filters*. Ctrl+F goes to the words, Esc clears a field.
- *Git*: edit a file right in the app: *Edit* over a file of the branch you are on turns it into a field with numbered lines; *Save* (Ctrl+S) writes it, and it is in *Changes* to commit. Its line endings and byte order mark are kept; edits you have not saved wait for you if you look elsewhere. *Open with* opens a file in Visual Studio Code or in its program; a file Windows would run (a .bat, a .ps1…) never opens with its program.
- *Git*: in *Changes*, edit a file where you read its changes: double-click a line of its diff and it opens to edit at that line, the lines changed since the last commit marked beside their numbers; *Save* (Ctrl+S) or *Cancel* (Esc) brings the diff back. Over the diff, how to see it comes first and what to do last: *Inline* / *Side by side*, *Open with*, then *Discard changes* and *Stage*. Right-click a change for its diff, its editor, Visual Studio Code, or *Ignore and untrack* (a line in .gitignore; a file git tracked stays on your PC, and the next commit takes it out of the repository).
- *Git*: Home's cards line up: six counts in two rows of three (branches, remote branches, tags; commits, files, size), when the repository last changed at the end of the branch's row (its commit on hover, its message no longer a line of its own), the remote read plainly (no scheme or .git, %2F decoded).
- *Git*: the history of a file, a folder or a branch goes past its first 200 commits: the next 200 come as it is scrolled to its end, or with *Load more*; a bar over it narrows it by the words of the messages and by author (suggested), saying how many were found; what a commit changed shows below the list, beside it or on the whole pane (three buttons by ×, kept).
- *Git*: *Branches* opens on a table of every branch, as Azure DevOps lists them: tabs *All*, *Local*, *Remote* and *Stale* (nothing in 90 days), a search, *New branch*; the branches in folders by the parts of their names (`fix/`, `origin/`…), each with its latest commit, author, date, and *Behind | Ahead* of the default branch with a bar under each count; *Compare* on hover and its menu. A row opens the branch, *Branches /* over it leads back. A branch's menu (⋯ or right-click, in the table and elsewhere) is grouped as Azure DevOps has it: *New branch*, *New pull request* (the remote's own page on Azure DevOps, GitHub or GitLab), then its files, its history, *Compare*, *Set as compare branch* and *Set as default branch* (what the table counts from and marks, kept for the repository), then switch, merge, rebase, copy, rename, delete.
- *Git*: fixes from a review. The table's Behind | Ahead counts from the base branch's commit id, never its name written into git's format (a branch named `x)%(signature)` could make git run the repository's own signing program as Branches opened). A path the page names is refused when Windows would read it as another (`.git./config`, `GIT~1`, a part ending in a dot or a space), and a file's stream (`a.txt:x`) is not a file to read or write. *Ignore* will not write through a `.gitignore` that is a link. A repository whose remote is not called `origin` is read through its first remote. The table no longer shows another repository's branches when one is left before its answer came; a draft belongs to its repository; a file's history scrolls with one handler, not one more at each draw; a GitHub pull request's branch names are encoded; the editor redraws its line numbers only when their number changes.
- *Git*: smaller things from the review: a Home card's name no longer dim; the history bar's count takes no room from the search; a branch page's header as high as Files'; the commit bar of a branch's history fills its row; the filter fields one height (32 px); the Branches table's headings as the other tables', its rows and folders reached and opened from the keyboard; the author box read by screen readers; the Menu key opens the menu under the row; *Switch to this branch* and *Switch to the new branch*; the Vietnamese says *Kém | Hơn*.
- *Git*: the author is suggested in the app's own box under the field, in Commits and over a history, rather than the webview's list with its arrow: the name with what was typed marked, its email and commits under it, the most commits first; ↑ ↓ Enter and Esc.
- *Git*: a branch's History draws the graph of its commits, the coloured lines Commits has, on two lines a commit or one (none while its bar narrows the list).
- *Git*: a branch's page has the pane to itself (the table lists the branches; its name, a click, goes to another), and comparing names its two sides in the header, *Branches / ocr against [main ▾] ⇄* (⇄ turns it round), the tabs' row then *↑ ahead* and *↓ behind* as marks, *Files changed* and *Commits* with their counts, what is compared (*Changes on this branch*, *All differences*) in a menu of its own.
- *Git*: *New branch* asks as Visual Studio does: the branch's name, what it is *Based on* (any branch, remote branch or tag, from a list that narrows as it is typed), *Switch to the new branch*, and, based on a remote branch, *Track remote branch*, its name then taken from it (origin/x → x).
- *Git*: the history of a file, a folder or a branch shows who, when and which commit after their icons, and switches to a commit a line (the switch at the list's head, kept).
- *Git*: leaving an edit not saved (another tab, file, place, Home, back or forward) asks first: *Save*, *Drop them*, or *Cancel* to stay in the editor.
- *Git*: right-click in a file's text, its blame or a diff for *Copy line*, then what the file has (edit it, open it in Code, its history, blame; copy its path, name or content). A file's menu, right-click or ⋯ over its diff, copies its name or its content: the content as you are looking at it, at that commit, on that branch, or in your working folder.
- *Git*: while *Commits* searches, a line runs under its bar and the list dims, rather than the screen seeming stuck.
- *Git*: the bar at the top holds Home, the repository, back and forward only. The branch checked out, how it stands with its remote, and *Fetch*, *Pull* and *Push* are on top of *Changes*, by the commit, as Visual Studio's Git Changes has them; the number of changes stays on the rail.

## [1.5.0] - 2026-12-21

### Dashboard

- **Profiles**: groups of pages, chosen with the new button before the tabs, whose tabs are then that profile's pages. *New profile…* in its menu makes one with an empty page; *Rename profile…* and *Delete profile…* (its pages move to another, no widget is lost) are there too, and a tab's right-click menu moves its page to another profile. A moment can open a profile (*Settings › Moments*, with two profiles or more), at the page you last had open in it. With sync, a profile made on another computer shows that computer's name before its own, such as *OFFICE-PC · Office*.
- **One widget on several pages**: *Add widget* lists the widgets of your other pages under *On other pages*, and *Show here too* puts one on this page as well: the same widget, with its settings and what it stored, so the Notes of your Office profile can be on your Home profile too. Its size and place are its own, and removing it from one page leaves it on the others; removing the widget itself, or its page, keeps it on the next page that shows it.
- Full screen (⤢ or F11) hides the title bar, so the dashboard has the whole screen. Move the mouse to the top edge of the screen to bring it back; F11 or Esc returns to a window.
- Glyx follows Windows' *Animation effects* when they change while it runs. A Glyx opened while you were connected over Remote Desktop, where Windows turns animations off, kept the *Weather scene* and the skin's background still once you were back at the computer, until you quit Glyx and opened it again.

### Sync and LAN

- **Update Glyx on every computer of your sync group together.** Moments stay on each computer now: they are no longer synced, since when to show what depends on where the computer is, and an older version that gets the dashboard from a newer one clears its own moments (glyx.yml is backed up first).
- *Settings › Sync* is simpler to set up: choose *Start a new group* or *Join a group*, and one short form follows. It uses Glyx's own server unless you pick *Another server* or *A folder* under *Where*, so starting takes one click. This computer is named after Windows; *Rename* under *Computers* changes it.
- Once sync is on, the page shows the state and your computers, and what needs you when something does. Where each widget's data goes, the account, spaces, *Check*, the activity log and *Leave* are folded under *More*, and another computer's *Rename*, *Replace* and *Remove* are under its *⋯* button.
- The dashboard always syncs, so the *Dashboard* switch is gone. The first time a computer shares it (it joins a group, or it had the switch off), its pages become a profile of its own, named after the computer, and the other computers' pages come in beside them in profiles of their own: two pages both called *Home* stay two pages, and nothing of either computer's dashboard is replaced. Pick what shows with the profile button in the title bar.
- Where a widget's data goes is a space, picked on its row under *More*: *Every computer*, a space of some of them, or *Only this computer*, a space of this one alone made the first time you pick it. The on/off switch each computer had for a widget, and for one of its collections, is gone: it was no protection, and a computer joining later knew nothing of it. One you had turned off stays off on that computer, and its row says so, with *Sync it here again*; picking a space for it moves its data there first, then turns it back on.
- What you have read goes to your other computers too: RSS stories you hid or opened, Hacker News stories you opened, and the releases you have seen, so a story read at the office is no longer new at home.
- Numbers each computer counts for itself stay apart and show on the others. *Typing* keeps each day's keys and words, and its card's *Other computers* row shows today's on the others. A *Focus timer* used on two computers counts each one's rounds, shown as "+2 on OFFICE". In *Typing practice* each test notes the computer it was typed on, and *Progress* shows each computer's best of each kind beside the overall one.

### Settings

- On first run the window is fully opaque: *Window opacity* starts at 100% instead of 95%.

## [1.4.7] - 2026-12-18

### Settings

- An option no longer says its address is not valid while you are still typing it (`zoom.us`, before a suggestion comes): the message waits until you leave the field.

## [1.4.6] - 2026-12-18

### Widgets and apps

- *RSS*: news from sites in English without knowing a feed's address. *Source* has *World: by topic* (tech, world news, business, science, AI, programming, sports, games) and *World: one site* (BBC, The Guardian, The Verge, NASA and 20 more), beside the Vietnamese papers; a *World news* setup is among the templates.
- *RSS*: with *Feed URLs*, clicking into an empty row lists well-known feeds by topic, and typing narrows them. Typing a site's address instead, `theverge.com` say, finds the feeds that site has and offers them.
- *RSS*: a site's address saved where a feed goes is read through the feed the page links to; when that feed is on another site, the widget says its address rather than *not a valid RSS or Atom feed*.
- *RSS*: the *Developer blogs* template reads the GitHub Blog again; its feed had moved to another address.
- *Service status*: *Other status pages* lists about 85 more services by topic (Zoom, Notion, Figma, Mistral AI, Sentry, Shopify…) when you click into an empty row, and typing narrows them. Typing a company's name or site instead, `zoom.us` say, finds its status page. A *Work apps* template; *AI services* also shows Mistral AI, Perplexity and Groq.
- *Service status*: a page added by its address is named as the service is, not *Groq Status: Real-Time Visibility…* or *Service Status | Grammarly*.
- *Monitor*: clicking into an empty URL of a target lists the web servers on this PC (a dev server, by its project's folder) and on your network (the router, a NAS), beside well-known services and Vietnamese sites; picking one fills the target's name too. An address typed without `http://`, `192.168.1.10:8006` say, is offered written out.

### Settings

- *Add widget* is done once you pick a size: the widget keeps its own name as its title and its settings no longer open at the *Title* field. They open only when the widget needs something filled in first (a monitor's target, a token), at that field.
- A widget's settings have *Remove* as a button of its own beside *Actions*, no longer inside that menu.

## [1.4.5] - 2026-12-17

### Data

- A safety copy of your data, the one Glyx keeps for 30 days before a delete, an import or a restore, is no longer deleted before then by a restore of a config backup or a dashboard change from sync.
- Widget data kept in a synced folder no longer loses a large value that the sync brings in over more than a day: a piece that is still on its way is waited for, rather than given up on with the value it belongs to.
- A data file that is damaged and held by another program (a virus scan, OneDrive) is no longer taken for an empty one and written over; nor is the list of options kept on this computer alone. They are kept as they are until they can be set aside.
- When the list of your data backups is damaged, Glyx takes no backup until it is mended, rather than start a new list under another name and lose track of the copies it was keeping.
- Saving a table while a widget or sync changes it no longer puts back what it read a moment before: the rows are read again and the save made over them.
- A list synced from a computer with an older Glyx keeps its first item first, instead of moving it to the end; and two computers giving a list items at the same place no longer stops Glyx.

### Settings

- When the config folder you chose is not there as Glyx starts (a drive or share that comes later), Glyx shows the default folder without writing to it: no sample dashboard is made there, Settings are not saved, and the options you keep on this computer alone are kept. Restart Glyx once the folder is back.
- Moving the config or data folder into one that already has a folder or file of the same name, a `backup` folder of your own say, is refused instead of mixing Glyx's files into yours; and the copies are on the disk before the old ones are deleted.
- Saving Settings in a dashboard written by a later Glyx keeps the settings this Glyx does not know.

## [1.4.4] - 2026-12-16

### Widgets and apps

- *Git*: a repository someone else made no longer runs their programs just by being open in the app. Its file monitor, diff tools and signature checks are turned off for what the app reads every few seconds; a commit's hooks and a fetch's sign-in still run, as in any Git client.
- *Git*: staging, unstaging or discarding one hunk of a file that is not UTF-8 is no longer offered, as it wrote odd characters into the file; nor is it on a renamed file, where it undid the rename. Stage or discard such a file whole.
- *Git*: on a large repository whose status takes a few seconds, the screen shows it instead of *Reading…* for good, and Git no longer piles up behind it.
- *Git*: a pull or push still going keeps the other buttons waiting, even after a file is staged meanwhile. A hook that runs past the time limit is stopped with Git, instead of going on with the repository locked.
- *Git*: a stash shows the new files it holds, and is dropped or popped only if it is still the one you picked. A folder inside the repository says why it cannot be discarded; a repository another account owns says what Git said, not *not a Git repository*; and an error reading the status shows, also over the last one read.

## [1.4.3] - 2026-12-16

### Sync and LAN

- *Send on LAN*: a phone you let in without asking can send many texts or files in a row; from the sixth in a minute they were refused.
- *Send on LAN*: a program received (`.exe`, `.msi`, `.bat`, a shortcut…) is shown in its folder instead of being started, for you to run yourself.
- *Send on LAN*: a transfer that fails, or a phone that leaves the Wi-Fi mid-send, no longer keeps that device from sending again until Glyx restarts; and a device that stops asking while its question is on screen no longer leaves it unanswerable.
- *Send on LAN*: another device can no longer fill your screen with pairing questions (a few a minute, one at a time), and a widget can no longer text the phones around you; only *Send on LAN* itself does.
- *Send on LAN*: receiving set to *Always* picks the network up again after the Wi-Fi comes back or the laptop moves to another network, and stops listening on one Windows calls Public. Turning receiving off ends transfers already connected.
- *Send on LAN*: pictures in a long conversation load a few at a time and are kept small, so the window stays quick.
- *Network*: a router that does not answer pings while the internet works is no longer counted as an outage.

## [1.4.2] - 2026-12-16

### Sync and LAN

- *Sync*: when a computer is removed and the group's key moves on, the new key goes only to computers of the group, never to one the sync server lists on its own. The server lists the computers of a group, and one that was hostile or taken over could add a computer of its own to that list and be handed the key, and with it everything synced from then on. Each computer now marks itself a member with the group's key as it joins, which the server cannot do; a group made before this does it the first time each computer opens. An invite code also names the group's key, so a computer joining by it can tell when a server gives another. Making a space offers only the group's own computers too.
- *Sync* through a folder or cloud storage: someone who can write to the folder (another account it is shared with, the storage provider) can no longer take a computer out of the group, make it erase what it synced, or have the group's key wrapped to a key of their own. Removing a computer now signs the removal with the group's key, and a new group code is taken only when a computer of the group vouches for it.

## [1.4.1] - 2026-12-16

### Widgets and apps

- *Git* is tidier and shows what matters first: a tool bar of its own shade with the branch you are on as a chip, the sync action that has something to do (Push, Pull, Publish) as the one solid button, the commit button across the column, and hunk buttons that show when you point at the hunk. Diffs are set in Consolas at its regular weight; Cascadia Code came out nearly bold in Glyx.

### Settings

- Importing a CSV into a table changes only the columns the file has. A file with fewer columns than the table, say one where you removed or renamed a column in Excel, used to empty those fields on every row it changed, without a word. An empty cell still empties its field.

### Data

- Widget data kept in a synced folder (OneDrive, Dropbox…) no longer loses part of a large value when the sync brings it in pieces. Glyx deletes pieces of data that nothing names after an hour, and judged that hour by the time the file was written on the other computer: a piece that had just arrived, before the file that names it, could be taken for an old leftover and deleted, and the deletion synced back. It now counts the hour from when the piece reached this computer.

### Sync and LAN

- *Send on LAN*: a conversation that has reached 2000 messages and files keeps taking new ones: the oldest go to make room. A message that came in then used to be lost, and the screen kept redrawing.
- *Send on LAN*: when a message or a file cannot be written (the data folder is read-only, the disk is full), the screen tries again 30 seconds later instead of without pause, and keeps what came in until it can.
- *Send on LAN*: another device on your network can no longer pass for a computer you paired (or a phone you let in without asking) by announcing itself under that device's name and key over plain HTTP. Messages waiting for that computer, and the texts and files you send it, used to go to the impostor, unencrypted, shown as delivered. Such a device is now always reached over HTTPS and must show its own certificate; an announcement that says otherwise is ignored.

## [1.4.0] - 2026-12-15

### Widgets and apps

- **Git, a new mini app.** Your repositories without opening an IDE: add a folder, and the card shows its branch, what waits to be pushed or pulled, and the files you changed. Open it to review a change line by line (inline or side by side), stage a file or a single hunk, commit, switch and create branches, fetch, pull and push, read the history with its graph, compare two branches the way a pull request shows them, and keep stashes. It runs the Git already installed on your PC, only in the folders you add, and does nothing you did not click: no fetch on its own, nothing in the background.
- *Authenticator*: a secret with a letter that is not base32 (a letter of another alphabet that looks like one, say) is refused. It used to be taken, and the account then showed wrong codes.
- A mini app shown in Glyx says what went wrong when it reports an error; the line was shown empty. One opened from the launcher while its card is on another page now closes when you press Esc in it.
- Installing a widget from a file or a link: a package can no longer carry a second file that Windows takes for its `manifest.json` (a short name such as `MANIFE~1.JSO`) and so be installed with other permissions than the ones the dialog showed. Such a package is refused.
- *Claude usage*: the copy of Claude Code's settings that Glyx keeps when it sets the status line no longer holds their `env`, where an API key may be. A copy made before loses it the next time the status line is turned on or off.

### Dashboard

- In *Edit layout*, resizing or maximizing the window no longer stops with *Something went wrong*; the cards follow the new width.
- A click on a card's bottom edge that does not move it no longer saves the card as *Fixed*. 1.3.0 stopped the edge from moving on a click, but an *Auto* card was still saved as *Fixed*. A right click on the edge does nothing.

### Settings

- A table exported to CSV and imported again keeps its numbers. A number with three decimals came back a thousand times larger (1.125 as 1125), and a very small or very large one (1e-7) stopped the import.

### Sync and LAN

- *Send on LAN*: texts and files from your phone can come in without asking. When one comes, Glyx's question now has **Always from this device**: from then on, that phone's texts appear in the chat, or its files are saved, without asking, with a notification while Glyx is not in front. It is offered only to a device that proves who it is with its certificate, so another device cannot pass for it. *Settings › Local network* lists these devices under *Without asking*, with *Ask again*.
- *Send on LAN*: pictures you receive show in the conversation; click one to open it.
- *Send on LAN*: texts from a phone with LocalSend now land in that phone's conversation.

## [1.3.0] - 2026-12-15

### Widgets and apps

- **Every widget and app has a page of its own.** Click its name on a card in *Add widget* or the *Gallery*, in a widget's *About*, or choose *Details* in a mini app's ⋯: pictures of it running at each of its sizes, its ready-made setups (glyx.org's ◆ ones too, each with *Add*), its commands and services, and what it is allowed to do, before you add or install it and after.
- In Vietnamese, widgets and apps have Vietnamese names and descriptions: *Ghi chú*, *Nghỉ giải lao*, *Gửi trong LAN*, and *Lịch âm* for the calendar, as its app was already called. Search finds them by their English words too.
- Cards in *Add widget* and the *Gallery* say what a widget is in one short line, instead of a long description cut off; the whole description is in its page and its *About*.
- In *Add widget*, pointing at a ready-made setup no longer makes the card jump under the mouse.

### Dashboard

- A card that is still loading shows soft grey bars in its place instead of an empty box, until its first data arrives. A card that loads quickly never shows them, and they stay still when Windows' *Animation effects* are off.
- The buttons that show only when you point at something (a card's title bar, a tab's ✕, a mini app's ⋯) stay a moment after the mouse leaves, so they no longer blink as you cross a gap. An app tab no longer shrinks when its ✕ hides, so the tabs after it stay where they were.
- In *Add widget*, moving from one setup to the next no longer flashes the plain widget in between.
- Clicking a card's bottom edge, or the edges in *Edit layout*, no longer resizes it by accident: a small shake while clicking, or the first click of the double-click that goes back to *Auto*, used to make the card *Fixed* at its height and save it. An edge now moves once you pull it a few pixels.
- Trying options in a widget's drawer no longer holds up the other cards while the passwords and keys saved for that widget are read.

### Settings

- **Settings is easier to find your way in**: 13 pages in three groups, *Personal*, *Extend* and *Maintenance*, instead of 19, so the whole list fits on screen. *Tray icon* and *Pills* are one page, *Tray & pills*; the six *Permissions* pages are one page with a tab each, and a column's name in its table opens that tab; *Plugins* is now *Services & commands*. Links from cards and messages still open the right place.
- **Data & backups** opens with a map of where your things are: your config and its backups, your widgets' data, its backups and second copy, and sync, each with a dot that says whether it is fine. What needs a look is listed above it, with the button that mends it. Backups are tables by kind, widget data is listed by size, and long lists show a page at a time (*Rows per page*).
- Everything that takes effect at once, without *Save*, is marked *Applies now*, and the pages where nothing waits for *Save* say so at the bottom.
- One word for one thing: *Skin* is the whole look and *Light or dark* its colours, in Settings and the Gallery alike; a widget's drawer has *Actions* (duplicate, move, turn off, remove) where it said *More*. In Vietnamese, *Tuỳ chọn khác*, *Chủ đề* and *desktop* no longer stand for several things, and a widget's sizes (*nhỏ*, *trung bình*…) are no longer in English.
- **Developer mode** (*About & updates › For widget makers*): the Widget lab, and DevTools in every window (F12), show only while it is on, on this computer.
- *Reopen mini app windows* (*General*) and *Check automatically* (*About & updates*) go back to how they were if the change could not be made, instead of showing a setting that is not in force.
- A button on the *Sync* page no longer stays greyed out after its action fails.

### Sync and LAN

- A widget or app that needs a permission you turned off can ask for it again, only when you click something in it: Glyx asks you in its own dialog, and *Don't allow* keeps it off (it is not asked again for 10 minutes). A permission an app never declared can only come with an update, whose install dialog names it.
- *Send on LAN* has *Let others send…* beside its status while this computer only sends: Glyx asks you whether devices on the network may send here, while the app is open or always. *Stop receiving* turns it off again.
- Computers in the same sync group, which pair with each other on the local network on their own, could rarely get stuck doing so while a sync was under way: syncing and *Send on LAN* then stopped until Glyx was restarted. They no longer wait on each other.

### Pets and mini apps

- Beagle's ball and bone land with weight: when one hits the floor hard, the whole scene holds still for a split second as it thuds, the way a game makes a hit felt. It doesn't when Windows' *Animation effects* are off.
- In Vocabulary's **Speed round**, the choices flash green or red as the next question comes up, so you see at once whether your answer was right. Not with *Calm effects* on, or when Windows asks for less motion.
- These come with **Beagle 0.3.3** and **Vocabulary 0.12.1**: update them from *Settings › About & updates*, *Gallery › Pets* or *Gallery › Mini apps*.

### For widget makers

- A manifest's `name` and `description` may be `{ "en": …, "vi": … }`, and a new `summary` (90 characters at most) is the one line cards show. `screenshots` (up to 8) show on the plugin's page.
- `host.permissions.list()` and `host.permissions.request(perm, scope?)` ask back, on a click, a permission the user turned off; `host.lan.askReceive()` and `host.lan.stopReceiving()` ask to receive on the LAN, or stop. `supports("permissions")`, `supports("lan.receive")`.

## [1.2.3] - 2026-12-15

- The title bar is tidier: **Edit layout**, keeping the window on top or pinned to the desktop, **light or dark**, and **Settings** are now in the **⋯** button at its right end. Each says what it will do: *Keep on top of other apps*, *Pin to desktop* or *Unpin from the desktop*, as the window is now; *Switch to light mode* or *Switch to dark mode*.
- In a narrow window, pinning and light or dark are within reach again: they were hidden there.

## [1.2.2] - 2026-12-15

### Pets

- With the pet on the desktop you can click everywhere again. It takes the mouse only where it is drawn; it could hold it over the whole screen, Glyx's window included, so nothing could be clicked until Glyx was closed.
- The pet's right-click menu has **Hide the pet** and **Pet settings…** again, beside its own actions. Beagle's *Play on its own* and *Sound* are there with a check mark, and so is *Try: a letter*.
- Beagle stands on the taskbar instead of floating above it (inside Glyx's window, on the window's bottom edge).
- These come with **Beagle 0.3.2**: update it from *Settings › About & updates* or *Gallery › Pets*. Until it is updated, Beagle lets your clicks through but cannot be touched.

### For pet makers

- On a pet's page, an element that covers the whole page is the stage, not the pet, and takes no clicks; on a canvas there, only pixels the page can read and that are not clear do. Pictures drawn on a canvas make it unreadable, so a pet drawn from pictures says where it is with `host.pet.hit`.
- A `toggle` action bound to an option (`config`) shows its check mark in the pet's menu and saves the option there.

## [1.2.1] - 2026-12-15

*Settings › Diagnostics* now fixes what it reports, not only lists it:

- A `glyx.yml` that does not load: **Remove the broken part** takes out the smallest part whose removal lets the rest load, **Restore last backup** puts back the newest backup that loads, and **Open glyx.yml** lets you fix it by hand. The notice on the dashboard offers them for every such error, not only when Glyx starts.
- A widget, the pet, the assistant or a service that cannot run: **Remove** it. A widget removed from a page comes with Undo.
- A setting this Glyx does not know: **Use default** takes it out of the file. It asks first, because a newer Glyx sharing the file may have written it.
- Each fix is saved like any other change in Settings, with a backup first.

## [1.2.0] - 2026-12-15

### Pets on the desktop

- Your pet now lives **on the desktop**, over your other windows, not only inside Glyx. It takes the mouse only where it is drawn: everywhere else you click through to what is under it. Its right-click menu is next to it, and *Pet settings…* brings Glyx forward, even from the tray.
- Prefer it inside Glyx? *Settings › Pet* has **Only inside Glyx's window**, which keeps it over the dashboard as in 1.1.
- Beagle 0.3.1 adds **Size** (small to huge) and **Pace** (calm, normal, lively) to its options. Update it from *Settings › About & updates* or *Gallery › Pets*.

### Also new

- On the dashboard, dragging a card's bottom edge sideways sets its width too: it lands on ¼, ⅓, ½, ⅔ or ¾ of the page, or on the widths the widget is made for (hold Alt to size it freely). Undo puts it back.
- Your sync server's page looks like glyx.org, lets people sign up there, and can let them sign in with GitHub, Google or any OpenID Connect provider beside the password, if whoever runs the server turns that on.

### Fixed

- Settings opened while the Mini apps grid is showing now draws over the grid instead of behind it.
- *Settings › Diagnostics*: **Open settings** of a blocked pet, assistant or service goes to its own page.
- Widget settings for a widget no longer in your layout show a notice instead of a panel that could not be closed.

## [1.1.0] - 2026-12-14

### Pets

- The companion is now a **pet**. *Settings › Pet* shows your pets as a row of cards with a picture of each, so you pick one by how it looks; the arrow keys move between them. The Gallery's tab is *Pets*.
- Beagle 0.3.0 is the first pet with a picture. It needs this Glyx; install it again from *Gallery › Pets*. Your choice of pet and its settings carry over.
- The assistant has a place of its own, *Settings › Assistant*, as before; a package now brings a pet or an assistant, never both.
- The experimental puppy that ran on the desktop outside Glyx is gone, with its tray item.
- For plugin makers: `contributes.companions` with its `class` is replaced by `contributes.pets` (with an optional `preview` picture) and `contributes.assistants`; `host.companion` by `host.pet` and `host.assistant`. A package written for 1.0 needs these changes.

### Also new

- Widgets and mini apps you installed check for updates along with Glyx: *Settings › About & updates* lists each one with a newer version, with *Update*, and the dashboard's update bar says how many.
- *Settings › Permissions*, a plugin's *Local network*: **Allowed devices**, every paired device or only those you tick. A device it may not reach is not there for it, and nothing from it reaches it.
- *Settings › Sync*: *Use sync.glyx.org* types Glyx's own free server in, and *How to run your own* opens the guide to running one at home, reachable from the Internet without opening a port.
- *Settings › Transparency*: **Card frames**, *Fade* (card borders, the window's edge and shadows fade with the window, so at low opacity only the content shows) or *Keep* (they stay as the skin draws them).
- Claude mode takes its API key in a dialog, with where it goes chosen beside it.
- Removing a widget asks in its panel's footer, where you clicked, not at the top of the panel.
- Authenticator's rows show a copy mark, so it is clear a click copies the code.

### Fixed

- A page that fits the screen is laid out again when a notice appears above the dashboard, instead of its top row scrolling out of sight.
- The title bar's buttons no longer move when you go between a mini app and the widgets.

## [1.0.4] - 2026-12-14

- *Settings › Permissions* opens on an **Overview**: one table, a plugin a row and a kind of permission a column (local network, sending on the LAN, keyboard, what is playing, clipboard, commands), with a switch in each cell. A permission of several parts, such as each command a plugin may run, has one switch for them all, half on when only some are.
- Pick a plugin in the table to see its parts one by one, what comes with it, and what it did in the last 30 days.
- Authenticator is simpler to start with: three ways to add an account (a QR code, a secret key or a link), the QR code read from the screen or from a picture you paste, drop or pick, Google Authenticator's export included. The list puts the name at the left and the code at the right, with the next code under it.

## [1.0.3] - 2026-12-14

### Permissions you can take back

- *Settings* has a **Permissions** group: *Local network*, then a page for each kind of permission you can turn off after installing a plugin, *Keyboard*, *What is playing*, *Clipboard* and *Commands*, and *By plugin*, everything one plugin may do.
- Reaching devices on your local network by address, putting text on the clipboard, seeing and controlling what is playing, counting keys, and running another package's command can each be turned off per plugin (each command on its own). It applies at once, an update does not turn it on again, and uninstalling the plugin forgets it.
- Each page shows what plugins did with that permission in the last 30 days and what they were refused, never what they read or sent. Turning off counting keys for the last widget that counts them stops Glyx listening to the keyboard.
- A widget's settings have *Turn some off…* next to its permissions.

### Sync

- *Settings › Sync* asks two questions before any form: where your computers meet (a sync server, or a folder or cloud storage) and whether this computer starts a group or joins one. An account on a server is optional and says so.

## [1.0.2] - 2026-12-14

- Glyx runs on Tauri 2.13.1 (up from 2.12.7), with the window, tray and menu libraries it brings along (wry 0.58, tao 0.38, tray-icon 0.27, muda 0.22) and the newer file dialogs.
- Libraries updated for their fixes: rustls 0.23.48 for the secure connections, hyper 1.13.1, getrandom 0.4.4 and wasmi 2.0.6, the engine the Beagle companion runs in.
- The sync server takes lettre 0.11.26 for five security advisories (RUSTSEC-2026-0665, -0666, -0668 and two more). The app itself does not send mail.
- Under the hood: a release is made only from what was checked first, and glyx.org's gallery catalog is signed on GitHub with the release key, so it can be published without the key on a computer.

## [1.0.1] - 2026-12-10

### Smaller installer: three mini apps move to the gallery

- Vocabulary, Portfolio and Ôn thi GPLX no longer come with Glyx. They are for Vietnamese learners, investors and learner drivers, and together they were more than half of what the built-in widgets weighed (Ôn thi GPLX alone 3.4 MB, most of it the questions' pictures). Add them from *Gallery › Mini apps*: Vocabulary as `cleon.vocab`, Portfolio as `cleon.portfolio`, Ôn thi GPLX as `cleon.gplx`. Vocabulary still downloads its other levels and its pictures as packs when you pick them.
- If you used them in 1.0.0, their cards now say they are not installed: remove the card and add the app again from the gallery. What they kept is not carried over.
- A first run's welcome lists the mini apps that do not come with Glyx, each with its download size and *Add*.
- A card whose package is not installed (from a template or another computer's backup) says it is in the gallery, with its size and an *Install* button, when a catalog lists it.
- Setup shows Glyx's own icon instead of the installer's default one.

### Send on the LAN (new mini app)

- Files to and from devices on the same network, with no server or account. It speaks LocalSend's protocol, so a phone running LocalSend sends and receives too. Nothing listens until you turn receiving on, never on a network Windows calls Public, and each incoming send is asked first.
- Chat between two Glyx computers: they pair by a 6-digit code both screens show, and messages wait for a computer that is away. Computers of the same sync group pair without a code.
- Receiving with Glyx in the tray (*Receive on the local network* in the tray menu), with a Windows notification for a message or a file.
- Share by link: a QR code and a PIN let a phone or computer with nothing installed download the files you pick, for 15 minutes.
- Drop files on Glyx to send them; received files open again after a restart. *Settings › Local network* lists the paired, blocked and nearby devices.

### Network

- *Home network* is *Local network*, named after the Wi-Fi or the cable; a device picked there is pinged and its usual services found (web, SSH, Remote Desktop, files, printer, camera). Search by name, IP, MAC or maker, and filter new, named and unknown devices.
- The Internet tab has a Connection part: each address copies with a click, the router's page opens, *Flush DNS*, *Copy all*, and a comparison of your DNS servers with Cloudflare's, Google's and Quad9's.
- A Tools tab checks an address: ping, trace route, DNS lookup and a port.

### Windows of any size

- Widgets, mini apps and the shell fit windows from 1920 down to 360 px wide: a card squeezes its margins and text before it drops a part, and on a narrow window the title bar keeps the page tabs and the buttons with no other way in.
- The title bar's Refresh all, Pin and light or dark are icons again, without a ⋯ menu in front of them.
- Pinned to the desktop, the window can show its background, blur and wallpaper (*Settings › Appearance › Transparency › Whole window*) or the cards alone, as before.

### Fixes

- A widget's list stayed cut short after its card grew taller.
- Send on the LAN's share by link drew a black square in place of its QR code.
- Dependencies updated for RUSTSEC-2026-0649, -0650 and -0659 (serde_json), and yanked versions replaced.

## [1.0.0]

The first release: a small Windows dashboard where every widget is a sandboxed plugin, configured with one `glyx.yml`.

### Dashboard

- Pages with tabs: add one with `+`, double-click a tab or press F2 to rename it.
- Each page is a grid 24 cells across. A widget sits where you put it (`x`, `y`, `cols` and `rows` in `glyx.yml`, or left out to go where it fits), in sizes that line up on their own (3, 6, 12 or 24 cells wide by 2, 4, 8 or 16 rows), and lays itself out for the size it gets: one line tall it is a single summary, wider it shows more. A page is *Dynamic*, as tall as its widgets need, or *Fit screen*, one screen with its widgets sized to fill it.
- Edit layout: drag a card anywhere on the page (it snaps to the edges of other cards and to ¼, ⅓ and ½ of the page) or onto a tab to move it to that page, drag its right or bottom edge to resize it, undo and redo. Cards never overlap: one in the way moves down. *✦ Smart layout* sizes and places every card from its content; a card you resized is *Fixed* and keeps its size, the others are *Auto*.
- Stacks: widgets next to each other with the same `stack` name take turns in one place. Switch with the dots in the title bar or the mouse wheel; a hidden widget that raises an alert comes to the front.
- Switching pages does not reload widgets: back on a page within a quarter of an hour, its widgets are as you left them (a video where it played, a list where it was scrolled). A video on a page you leave pauses and plays on when you come back.
- Pick a widget's size when adding it, with the widget running at that size.
- Widgets can put their own buttons, toggles and tabs in the title row, offer a right-click menu on their items (*Open*, *Copy link*, *Copy*, and their own actions such as *Done* or *Hide*), show a short message with *Undo*, take links and text dropped on them, and open larger in a panel over the dashboard.
- A widget can ask for attention: its card's border turns yellow or red and its pills blink once.
- Widgets draw their last data at once on start, while the first refresh runs, and times like "5m ago" move on every minute.
- Every built-in widget speaks your language: its words, dates, times and numbers follow the system language (English or Vietnamese) and your time zone, and so do its settings, menus, display names and ready-made setups. Searching Add widget finds a setup in either language.
- Settings for the app (theme, window, tray and pills, data folders, backups, updates) and for each widget, previewed live before saving.
- The city of Weather, Weather scene and Air quality is picked from suggestions as you type (with its province and country), which fill in its coordinates, so the widget shows that place and not another of the same name.
- Window modes: a normal window, always on top, pinned to the desktop as a widget, or a tray popup. Ctrl+Alt+G shows or hides it.
- Labels outside the dashboard: one widget in the tray icon and any number as small floating pills. Click-through for the pills can be turned on and off from the tray menu.
- What you make in a widget is saved as you make it, and stays yours when two places change it. A data folder kept in OneDrive, Dropbox or another synced folder and used on two computers is read again when the other computer's files arrive: a widget on the screen shows the change, a change made here at the same moment is merged with it (lists, sets and maps item by item), and a "conflicted copy" the sync client leaves is merged in and renamed `.merged`. A note open in two places is merged line by line, never one text over the other. A save that fails is said on the widget, and when the disk refuses for a while, in a bar under the title bar until it is saved; Quit, an update and a restart wait a moment for the widgets to hand over what they hold.
- Every skin draws the mark in the title bar and its coloured icons in its own material: crystal on Glyx, glass on Liquid Glass, molten metal on Forge, a glitch on PROJECT, a HUD on Mission Control, lacquer on Tết, stickers on Mochi, ink on Paper, and so on, the same shapes in all of them: in the welcome, Add widget's categories, the Gallery's tags, the mini apps' icons, the pills' icons for a glance's emoji, and the tray and taskbar icons.
- On a first run, a welcome asks what the computer is for (coding, AI tools, office work, investing, studying, family, games, or a calm mix) and opens the gallery's templates of that kind; nothing changes until one is picked, and it is asked once.
- The title bar keeps what is used most in sight and the rest (pin, light or dark, *Refresh all*) under ⋯.
- A gallery of templates, widgets and widget sources from glyx.org, and imports from `glyx://` links or dropped files, always with a summary to confirm first and a backup of `glyx.yml`.
- Keyboard: Tab stays in a dialog while it is open, arrows move in the menus of widgets and tabs, and Esc closes them and gives the focus back.
- Updates from GitHub Releases, installed only when you click *Update & restart*.

- Moments: give your day a rhythm. A moment starts at a time (every day, weekdays, weekend or the days you pick) and lasts until the next one; when it starts, Glyx opens its page and shows its skin, light or dark and accent color. Night at 21:00 can open a calm page in Lo-fi Café and run on past midnight until Morning. Open another page yourself and it stays until the next moment. Set them up in Settings › Moments, or under `moments:` in glyx.yml.
- Command palette: Ctrl+K in Glyx, Ctrl+Shift+G from any app, or the magnifier in the title bar. Go to a page, add a widget, open Settings, the Gallery or a mini app, and run what widgets bring (*Add a task* to your To-do, *Start the timer*) without opening their page.
- Templates add their pages beside yours, never replace your dashboard: a page named like one of yours comes as "News 2", and the template's look (theme, moments) is used only if you tick *Also use its look*.
- The Gallery lists the kinds down a sidebar (Templates, Widgets, Mini apps, Companions, Plugins, Themes), each with its count, and its search covers them all: a kind's count is what matches, and a search that finds nothing in one kind says where it does. It and reads other catalogs besides glyx.org's (*Settings › Gallery › Catalogs*): a catalog added with its publisher's public key is checked on every read and its packages install as verified. Packages you installed can be uninstalled again; their widgets stay on the page, and what they stored stays until *Settings › Data & backups › Widget data* clears it.
- A page's tab menu has *Delete page…*, which asks first and keeps what its widgets stored. An empty page shows one card with *Add widget*.

### Widgets

Clock, Calendar (with Vietnamese lunar dates worked out from the astronomy, in the time zone the calendar used in each era; see [docs/lunar.md](docs/lunar.md)), Weather, Weather scene (a painted cabin by a lake, mountains and a city across the water, under the sky of your place: its sun and moon by the hour, its clouds, rain, snow, fog and wind, a waterfall and mist among the peaks, swans and a sailboat by day, the city lit and an owl by night), Air quality, System, Network, Battery, Typing, Now playing, RSS (with a catalog of Vietnamese news, new stories marked, and a Slides view), Hacker News, Markets (with Vietnamese stocks from DNSE, and a symbol search and large chart in a panel), Exchange rates, Gold prices, Releases, On this day, Picture of the day, TV (your YouTube channels on an old set, a modern screen or a starship's viewscreen), GitHub, GitLab, Linear, Jira, Agenda, Service status, Home Assistant, Bank exchange rates, Monitor, Claude usage, ChatGPT usage, Timer, Breaks, Habits, Bookmarks, Notes, To-do, Vocabulary, Countdown (to any date: once, yearly, by the lunar calendar for death anniversaries, mùng 1 and rằm, monthly for payday, weekly or daily at a time; with reminders days before), Football (your teams' next match with a reminder before kick-off, their last result and today's live scores, from ESPN, Vietnam's national team included), Domains and certificates (when your sites' TLS certificates and your domains run out, from certificate transparency logs and RDAP, reminded weeks before), Sentry (unresolved issues seen most, new ones marked), API cost (Claude and OpenAI API spend this month against a budget, by day and model), Spending (what you spend, typed as you say it, against a monthly budget and by category, kept on your computer), Portfolio (stocks, gold, coins and anything at a price you type in: a table of buys, sales, dividends and fees, also open in Settings › Data and as CSV, makes each position at its average cost, with the gain realized and not yet and today's change, amounts blurred on request; opened as a mini app, the value over time against its cost, each day's rise and fall, the return against the VN-Index and SJC gold, the split by kind, and a daily report of each day's value and change with what each holding did, copied as CSV; past days priced from DNSE, Yahoo and a year of vang.today, and written down each evening even with Glyx in the tray; a notification when a price crosses a level or the portfolio falls past a % in a day; `dt: mua 100 FPT 95k` from the command palette), Free games (from Epic, Steam, GOG and other stores, via GamerPower), Authenticator (codes for two-step sign-in, as the app on your phone makes them; click one to copy it; accounts added in its mini app by reading the QR code on your screen or in a picture, an `otpauth://` link, Google Authenticator's export or the key typed in; the keys kept in Windows Credential Manager, never in `glyx.yml` or a backup; Ctrl+V pastes a picture of a QR code; reading the screen sees through Glyx's own windows; optionally locked, the whole app or single codes apart, opened with Windows Hello or a Glyx PIN (asked in Glyx's own dialog, for Remote Desktop and PCs without Windows Hello), the keys encrypted by a key only those give back), Driving theory (Ôn thi GPLX: the 600 questions of Vietnam's driving theory test, as the Cục Cảnh sát giao thông published them for June 2025, with their pictures; a card asks one at a time; its mini app studies them by chapter, the 60 critical ones, the ones answered wrong or marked, and a search typed with or without marks, and takes mock tests made as the real one is for each licence, A1 to the E classes, timed, passed or failed as it would be, then gone through answer by answer) and Data link (a number, chart and list from any JSON or CSV link, such as a Google Sheet published as CSV).

- Now playing: what plays in any app, Spotify, YouTube in a browser, Media Player, with its cover, the time and buttons to play, pause, skip back and forward, through Windows' own media controls. One line tall it is a mini player; tall, the cover is big.
- Network: download and upload speed now, big, and the last minutes as a chart, in Mbps as a speed test says it or MB/s as a download does, with the adapter, its address and what moved since Windows started. Virtual adapters (Hyper-V, WSL, VPN filters) are left out so nothing counts twice.
- Battery: how full the laptop battery is, charging, plugged in or on battery, the time left, battery saver and the last half hour; a notice when it runs low (20% by default) and, if you want, when it is full.
- Gold prices: what SJC, DOJI, PNJ, Bảo Tín and other brands buy and sell gold at, per lượng or per chỉ, with the change today, a 30-day chart of the one you pick and world gold (XAU/USD). From vang.today, no API key.
- Air quality: the air quality index where you are, US or European, with what it means and what to do, PM2.5, PM10, NO₂, O₃, SO₂ and CO against the WHO guideline, and the next 24 hours as bars in each level's colour. From Open-Meteo, no API key.
- Notes: a quick note or scratchpad on the dashboard, saved as you type. Widgets with the same note name share it; *Open large* edits it in a panel, and the *Scratchpad* setup writes in a monospaced font.
- GitHub: the pull requests waiting for your review, your own with their checks and review decision, issues assigned to you and where you are mentioned, with a personal access token kept in Windows Credential Manager. Narrow it to an organization or repository with a GitHub search filter.
- Vocabulary: words to learn by level in English (CEFR A1–C2, about 9,800 words), Chinese (HSK 1–9, about 11,000) or Japanese (JLPT N5–N1, about 7,700), every word with a Vietnamese meaning. The first level of each language comes with Glyx; the other levels download (a few hundred KB) only once you choose the language. Drawn pictures (Fluent Emoji, flat or in colour) can stand in for the emoji. Settings › Data & backups › *Downloaded packs* lists what was downloaded, downloads a pack again and removes what no widget uses. Pinyin over each character with coloured tones, furigana over kanji, IPA, Hán Việt, an example sentence, and the word read aloud by a Windows voice. One word at a time, a word of the day (also in the tray), or every word of a level as tiles; mark the ones you know, and find any word in its panel.
- Agenda: your meetings from calendar subscription links (Google Calendar's secret iCal address, Outlook's published calendar, any .ics feed), with no sign-in; the links are kept as secrets in Windows Credential Manager. What is on now or next with a countdown and a Join button for Teams, Meet, Zoom and Webex, then the days ahead. Repeating meetings with their exceptions, moved and cancelled instances, all-day events and time zones (also the Windows names Outlook writes) come from the feed; a reminder before each meeting arrives even while Glyx is hidden.
- GitLab, Linear and Jira: GitLab merge requests waiting for your review, your own with their pipeline and approvals, and issues assigned to you, on gitlab.com or your own instance; Linear issues assigned to you that are not done, by state, most urgent first; Jira Cloud issues assigned to you, or any JQL search, by status category with priority and due dates. Tokens and keys are kept in Windows Credential Manager.
- Service status: whether Claude, OpenAI, GitHub, Cloudflare, Vercel, npm and other services are up, with their open incidents and planned maintenance from their status pages, and any Statuspage or incident.io page you add; a red border and a notification when a major incident opens.
- Home Assistant: the entities you pick from your Home Assistant, over your network, with their state; tap a light, switch, fan or toggle to turn it on or off.
- Bank exchange rates: Vietcombank's cash, transfer and sell rates for the currencies you pick, the main one big, with the change since the day before.
- Breaks: a reminder to stand up after 50 minutes at the keyboard, and to rest your eyes every 20 if you like, from the key counts; a 5-minute pause without typing counts as a break. *Took a break* and *Snooze 10 min*, and the time since your last break in the tray.
- Habits: habits to tick off every day or a few times a week, with streaks, this week's progress and a heatmap of the last weeks; kept as your data and backed up.
- On this day: what happened on today's date from Wikipedia (selected events, events, births, deaths or holidays), in English or Vietnamese (read from Vietnamese Wikipedia's own day pages, which Wikipedia's feed does not cover), with a picture of each entry, *Another one* to step through the day, and a new day at midnight where you are.
- Picture of the day: a photo filling the card from Bing (8 days, 12 editions), NASA's Astronomy Picture of the Day (30 days) or Wikimedia Commons (30 days), with its title, caption and the credit each source gives, ‹ › through earlier days, and a link to its page.
- Claude usage: the exact quota from Claude Code's status line. *Renew the Claude sign-in by itself* is on by default, so the quota keeps showing after the sign-in expires (about every 8 hours, a few tokens of your quota each time); turn it off to renew only when you click *Renew*. One line tall, the card keeps its *Sign in* or *Renew* button.
- Details for Claude usage, ChatGPT usage and Typing: a double click on the card, or ⤢ in its title bar, opens a larger panel, as Markets has one. The usage widgets show each quota at full size with when it resets (a time and a countdown), how much of it has passed and the pace; the week and the share used per day, back through every week kept; tokens per day for 35 days, and earlier days kept; their split into input, output, cache write and cache read; and what your other computers counted, when sync has it. Typing shows today by hour, the last 26 weeks as a calendar, the busiest hours and weekdays, the best days and totals for today, 7 and 30 days and all time. Only numbers Glyx read or kept: where one is not known (cache reads of days whose logs are gone) the panel says so instead of guessing.

### Mini apps, companions and plugins

- Mini apps: a widget can come with a screen of its own. Notes, Vocabulary, Lịch âm, Portfolio, Authenticator, Ôn thi GPLX, Network and Claude mode open from *Mini apps* in the title bar, the command palette, a desktop shortcut (⤓ on its tile) or Glyx's taskbar list, even when none of their widgets is on your pages. One open in Glyx gets a tab after the pages', which holds its status, *Open in a window* and ✕ (and the same in its right-click menu); up to 3 can have windows of their own, which keep their size and place and open again when Glyx starts. An app nobody sees pauses.
- Claude mode: switch Claude Code between your plan and an API key in one click. Claude Code bills `ANTHROPIC_API_KEY` whenever it finds one, even while you are signed in with a plan; Claude mode takes the key out or puts it back, in Claude Code's `settings.json` or your Windows variables, and keeps it in Windows Credential Manager while it is off. Its page shows your plan's quota as Anthropic reports it and the tokens of the last 7 days.
- The mini apps share one look: the same header, controls and selected state, keyboard and screen-reader support, and words that say the same in English and Vietnamese. Single-key shortcuts can be turned off.
- Notes: Markdown styled as you type, reachable from anywhere (*Add to Notes inbox*, *Today's note* from the palette or the taskbar), and talking to the other apps.
- Vocabulary: a study session asks each word one of ten ways chosen by how well you know it, with a daily goal, streaks, quests, badges and a progress calendar; *Play* has a speed round, match pairs and a round of your difficult words, and *Listen*, which reads each word, its meaning (aloud too where Windows has a Vietnamese voice) and its example one after another, hands-free, while you work. The *Word map* shows every word of a level as a square coloured by how well you know it; hover one to see it, click to open it. Sound is off by default.
- The assistant: with your own Anthropic or OpenAI key, it answers in a drawer on the right (✦ in the title bar, Ctrl+J, or *Ask the assistant* in Ctrl+K; Esc or Ctrl+J closes it, and the chat is still there when it opens again). The model is chosen in the chat, from what your key can use. It reads the short summaries only of the widgets you turn on under *Settings › Assistant › What the assistant can see*. Reminders to stand up come from the *Breaks* widget, timed ones from To-do, Agenda and Countdown.
- Companions: a character that lives on the dashboard, over the cards, on at the same time as the assistant. *Beagle*, a puppy, is a companion package in the gallery. *None* hides it and keeps its options. A companion never shows over Settings or a dialog.
- Plugins: packages can bring a service that runs in the background with no card and can show a pill or the tray icon or notify you; turn them on in *Settings › Plugins*, which also lists every command.

### Appearance

- Skins (Settings › Appearance › Skin): Paper, modern and minimal, Graphite in dark mode; Ocean, deep water with light rays and bubbles; Mission Control, a spacecraft HUD under the stars; Aurora; Neon 84, synthwave; Liquid Glass; Lo-fi Café, a rainy night at the café; Forge, heavy machinery; PROJECT, cyberpunk; Hextech; Mochi, cute and pastel, with a kitten on the clock; Grove, leaves and sunlight, a forest with fireflies at night; Tết, with lanterns and apricot blossoms; and Phosphor, a green terminal. Each brings its own fonts, colors, card frames and a scene behind the dashboard, and widgets follow them. A see-through window keeps the skin's colors.
- Skins are picked from a menu with an icon for each. Some say things their own way: "LINK OK · just now" in Mission Control, a cheer under Mochi's clock, the days left to Tết under Tết's.
- Behind the dashboard, faint little drawings of each skin's world: kittens, bunnies and boba in Mochi, rockets and astronauts in Mission Control, sea creatures in Ocean, coffee and records in Lo-fi Café, leaves, mushrooms and birds in Grove, apricot blossoms, bánh chưng and lion dancers in Tết, cassettes and palm trees in Neon 84, gears and wrenches in Forge, foxes and pines in Aurora.
- Liquid Glass is glass over your desktop: picking it makes a solid window a little see-through on Windows 11's Mica, in black or soft white; picking another skin puts the window back.
- Every skin but Glyx reaches into Settings, menus, dialogs and buttons too: Forge's cut corners and hazard stripes, Mission Control's HUD brackets, PROJECT's slanted buttons, Phosphor's terminal brackets, Mochi's candy pills and washi tape, Tết's gold frames and red-envelope buttons, and more.
- Pills take the skin too, in full: its colours, shape and type, and its own touches, such as Ocean's waves, Neon 84's glowing tube, Forge's hazard stripes, Hextech's gold frame, Mochi's sticker, Tết's red envelope and Phosphor's scanlines.
- Motion (Settings › Appearance): the scene behind the dashboard moves, stays still, or is left out. It always stops while Glyx is hidden.
- Skins change with the time of day: a warm dawn and dusk, and Ocean, Liquid Glass and Tết have a night of their own. Theme › *By time of day* is light by day and dark from dusk.
- Each page can have its own skin: right-click its tab.
- Wallpaper (Settings › Appearance): a picture of your own behind the dashboard, with its colors offered as the accent. It stays on this computer.
- Skins show the weather of your Weather widget behind the cards: rain, snow, fog, clouds, storms (Phosphor's rain falls as characters). A card that needs attention says it in the skin's words, and finishing a to-do sends a little burst.

- Skins from packages (`contributes.themes`), listed beside the built-in ones. Their CSS is checked before Glyx uses it: it only styles its own skin, shows only its own pictures and loads nothing from elsewhere.

### For plugin authors

- Data widgets: a `manifest.json` that reads a JSON URL and shows a number and a list, with no code. Exchange rates is one.
- A size model: tier shapes in the manifest, size classes and parts on the page (`data-part`, `data-fit`, `data-keep`), and a summary (`host.glance`) for the tray, the pills and the smallest sizes.
- Widget lab (Settings › Diagnostics) shows a plugin at every size it declares, in either theme, with live, slow or failing data.
- New in the SDK: actions, item menus, `host.toast`, `host.confirm`, `host.onDrop`, `host.openPanel`, `host.config.patch` for options marked `quick`, `host.cache`, per-widget storage and `host.storage.onChange`, `host.onTick`, `host.setPresence`, `host.clipboard.write`, and `host.locale` with `host.t` and `host.strings` (a page's own texts by key, with `{name}` filled in), `host.el` to build elements, and HTTP Basic auth in `host.fetch` (`auth: { basic: [user, token] }`), encoded by Glyx so a token stays a secret. The plugin API is version 2; plugins written for version 1 keep working. Types are in `sdk/glyx-sdk.d.ts`, and the SDK can be imported as an ES module.

- `host.format` writes money, numbers, % and dates the user's way (95k, 1,2 tr, 1,25 tỷ) and reads numbers as typed; `glyx-sdk.css` has tabs, a segmented choice, figures, cards, tables and fields (`g-`); `/_sdk/glyx-charts.js` draws lines (a gain and loss band between two) and bars in the theme's colours, with a hover readout. `node tools/plugin-dev/server.mjs <plugin>` runs a plugin in a browser with the real SDK and no Glyx, and `tools/plugin-dev/mock-host.mjs` runs it in Node for its tests. `examples/module-widget` is a plugin written as ES modules. The dev server and mock host answer the `keys` and `aiUsage` sources with made-up readings, so Typing and the usage widgets can be tried there too. See docs/sdk-kit.md.
- A plugin's page may use a `<form>`: its frame allows forms, and its CSP still sends them nowhere. `host.toast` past five a minute resolves false instead of failing.
- A state says what form its files take: `"store": "readable"` (JSON over lines, for a file to open, diff or edit by hand), `"store": "compact"` (compressed, for a history that grows), `"sealed": true` (sealed with the computer's data key, in its files, the backups and exports); see [docs/data-safety.md](docs/data-safety.md).
- Tables: a state declared with `"shape": "table"` and `fields` (types as options have, and `date`) holds rows the host checks on every write; `host.db(name)` adds, changes, removes and queries them (`where`, `orderBy`, `limit`, totals per `group`; `index: true` on a field for the host), checked in the page first. Settings › Data & backups opens a table to look at its rows, change them, and save them as CSV or bring them in from one (Excel's semicolons and Vietnamese numbers read right). See docs/data-tables.md.
- `contributes` (apiVersion 3): a manifest says what it brings (widgets, mini apps, companions, plugins, themes); Glyx checks it at install and load and refuses a package it cannot host. `minGlyx` names the oldest Glyx a package runs on. The compatibility rules are in docs/widget-architecture.md.
- `host.emit` tells a companion that something happened, `host.share` and `manifest.share` give an assistant a summary, `host.fetch` takes a `timeout` up to 110 s. Packages may be up to 12 MB (16 MB unpacked). Companion, command and card APIs marked `@experimental` in `glyx-sdk.d.ts` may still change.

### Security and privacy

- Each widget runs in its own sandbox and reaches only the hosts and features its manifest declares, checked by Glyx on every call. Addresses on your own network need their own permission.
- A widget's page loads only its own files and Glyx's, never another widget's, and it makes no sound until you click or type in it. A widget that opens a link without a click asks first.
- Tokens and API keys are kept in Windows Credential Manager, never in `glyx.yml`, also when they sit in a list, such as Agenda's private calendar links: the file only holds a reference to each.
- Widget sources from the gallery are verified: glyx.org signs its catalog with the key Glyx updates are signed with, and a package whose SHA-256, id and version are in the signed catalog says *From the Glyx gallery* in the install dialog. One downloaded from the gallery's address that is not what the catalog lists is refused. Any other still installs after Glyx names where it comes from, shows its SHA-256 and permissions, and says why it could not be verified.
- A widget's requests check certificates against the Windows certificate store, as a browser does, so a GitLab, Jira or Home Assistant with a certificate of your company's own authority works.
- [PRIVACY.md](PRIVACY.md) lists every request Glyx makes and every file it reads.
- Your data is backed up without your doing anything: a copy of your own data (tasks, notes, rows) each day it changed, kept by day, week and month, and one before Glyx deletes, merges or imports any of it, held for 30 days. *Settings › Data & backups › Data backups* restores one on its own, merged into what you have now, and *Data health* says whether everything is saved, readable and backed up. A second copy of the backups can go to another disk or a share.
- The Authenticator's accounts can be backed up to a file sealed with a passphrase of yours, and restored on another computer (*Settings › Data & backups › Sealed data*).
- Windows shutting down, logging off or going to sleep no longer loses what was typed a moment before: Glyx saves first.
- Glyx speaks Vietnamese when Windows does: the dashboard, Settings, the gallery, Widget lab, the tray menu, every dialog, and the errors you can meet (sync, saving, backups, imports, updates), as the built-in widgets already did. The design docs have English versions (`docs/*.en.md`).
- Sync between your computers, a preview in this version (*Settings › Sync*, [docs/sync.en.md](docs/sync.en.md)): your own data (notes, tasks, rows) and, if you want, your dashboard, through a sync server you run yourself (`glyx-sync`, in `src-tauri/crates/sync-server`). Everything is sealed on your computer; the server cannot read it. Add a computer by signing in to your account, or with an invite code good for a week, so the two computers need not be on at the same time. Each computer has its own key: one you remove is cut off at once, and what the others write after is sealed with a key it does not have. A change that would take most of a list out is held and asked about, also after Glyx is started again. A list reordered on one computer and added to on another keeps both. What another computer writes shows here within a second or two. A computer that already holds data is shown what joining adds, per widget, before anything is merged. *Settings › Sync › Activity* lists what sync sent, received, merged and held, and keeps it in a file (`state\sync-log.jsonl`: names, never data). A widget may keep a state per computer (`"sync": "device"` in its manifest): each computer writes its own and reads the others' (`state.devices` in the SDK), so numbers counted on one computer are never overwritten by another's; the tokens per day and the past weeks of Claude usage and ChatGPT usage are kept this way, and their tokens chart says what your other computers counted in the same 7 days. A page hears a change sync brought as `by: "sync"`, with the computer that made it. When two computers changed the same single value before they met, the later one stands and the other is kept for 30 days under *Settings › Sync › Replaced by a later change*, where it can be put back. An account's password is changed in *Settings › Sync › Password*, with the one it has or, forgotten, with the recovery key; no data is sealed again. The server keeps the write before each change for 30 days: *Earlier versions…* beside a widget brings a value back, on every computer. When a computer joins, the others say so until you have seen it, with *Not me: remove it*. A computer set up again takes over what the old install kept as its own (*This computer replaces it…*), and what a computer that is gone kept can be forgotten everywhere. *Check* compares this computer with the server, entry by entry, and changes nothing. With no server at all: *Settings › Sync › Through a folder* syncs through a folder both computers see, or one OneDrive, Dropbox or Syncthing carries between them. The folder holds only sealed files, not even a computer's name; another computer comes in with the group's code, shown once, or an invite good for a day; a computer you remove no longer reads what is written after, and what it writes is not taken ([how to](docs/guides/sync-through-a-folder.md), [Tiếng Việt](docs/guides/sync-through-a-folder.vi.md)). With a shared dashboard, what each widget keeps for itself comes along. Sync waits while the window is hidden or the battery is spared, sends only what you made on a metered connection, sends a long note once you pause typing, sends and fetches only the changed part of a large list, and takes a note and the list that names it together. Settings › Sync asks for one way to start, has you type back the last 4 characters of a key it shows once, shows earlier versions readably, and a strip under the title bar says when sync needs you. A folder group's code can be changed if it gets out. A sync server makes someone who keeps guessing your password wait instead of locking you out. A group can also sync through a WebDAV share or an S3 bucket; each computer puts a sealed copy of its newest data backup at the sync place once a day; a lost computer can be removed and told to erase what it synced; Glyx recognises the same PC with Windows installed again; removing a computer asks for Windows Hello; some data can be kept on some computers only, in a space of its own (a widget, or one To-do list, at a time), and a computer outside it keeps the copy it had until you say; the dashboard is shared page by page, so two computers can change two pages (and when both change one, the one that lost can put its own back), and a page, or a widget's option such as a city, can stay on one computer; and an account on a sync server can have a second step at sign-in (an authenticator code) and, where the server sends mail, an email address. `glyx-sync` serves a page for your account (the computers, the invites that wait, what happened; remove a computer you no longer have, with no other computer at hand): the password is turned into a key in the page and never sent. Behind a reverse proxy, tell the server with `--proxy`. For plugin authors: a single value two computers both changed can be merged by the widget (`"merge": true` in the manifest and `merge(mine, theirs)` on the state), `host.device()` says which computer this is, `host.sync.status()` whether what the page wrote has reached the others, a key can be put in a collection the user can keep in a space (`"collection": "label"` and `collection(name)` on the state), and an option can be kept per computer (`"device": true`).

### Install

- Uninstalling Glyx takes its status line out of Claude Code and gives back the one it replaced.
- *Delete the application data* in the uninstaller also deletes the tokens your widgets saved in Windows Credential Manager and the `%APPDATA%\Glyx` folder. Folders you chose in Settings › Data & backups › Folders are kept.
- Glyx keeps a log of its own warnings and errors in `%LOCALAPPDATA%\app.glyx.desktop\logs\glyx.log` (at most 1 MB). What widgets log stays out of it.

### Known limits

- Windows 10 and 11 only.
- The installer is not code-signed yet, so Windows SmartScreen warns on the first install (*More info › Run anyway*).
