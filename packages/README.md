# Packages that are not built in

Packages here do not come with Glyx: they are published to the gallery on glyx.org (repo
`glyxapp/website`, `sources/`) and installed from there. They live in this repo while they are
written alongside the app.

| Package | What it brings | Why not built in |
|---|---|---|
| `cleon.beagle` | A pet (docs/extension-kinds.md §4): a puppy on the dashboard | About 8 MB of sprite sheets, most of what the built-in plugins weigh together |
| `cleon.gplx` | A mini app (docs/gplx.md): Ôn thi GPLX, the 600 questions of Vietnam's driving theory test, with mock tests | 3.4 MB, most of it the questions' pictures, for Vietnamese learner drivers only |
| `cleon.vocab` | A widget and mini app (docs/packs.md): words to learn in English, Chinese or Japanese with Vietnamese meanings, study sessions, games | 1.1 MB with each language's first level, for Vietnamese learners only; the other levels and the pictures are packs (`src-tauri/packs.lock.json`, `tools/vocab/build.mjs`) |
| `cleon.portfolio` | A widget and mini app (docs/data-tables.md): stocks, gold and coins held, their value, gain and history | Vietnamese stocks and gold, for few users |
| `cleon.typing` | A widget and mini app (docs/typing.md): timed typing tests in Vietnamese and English, speed, accuracy, bests and weak letters | A practice tool for some users, written as a gallery package; not in the gallery yet |
| `cleon.dusk` | A skin (docs/themes.md §5): violet and orange, stars behind the dashboard | An example of a package skin, for the gallery |
| `cleon.uptime` | A plugin with a service (§5): checks an address in the background, Up or Down in a pill, a notification when it changes | An example of a service, for the gallery |

To try one in a dev build, copy its folder to `%APPDATA%\Glyx\plugins\` (or zip it and use
*Gallery › Import a file…*), then pick it in *Settings › Pet* (a pet) or turn it on in *Settings › Services & commands* (a service), or choose it in *Settings › Appearance › Skin* (a skin).

`cleon.beagle`'s `pet.css`, `pet.js`, `sprites.js`, `sounds.js`, `sheets/` and `props/` are made
by the Beage Pet research repo (`research/glyx/stage_glyx.py`): restage there, do not edit them
here. Only `manifest.json` and `index.html` are written by hand; `preview.webp` is the picture
on its card in *Settings › Pet* (`contributes.pets[].preview`).
