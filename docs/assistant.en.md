# Assistant: a place of its own, beside the pet

Status: **built** (2026-12-03), except a place for assistants in the Gallery (§10). Replaces the Assistant part of extension-kinds.md §4.5.

## 1. The problem

The Assistant and Beagle once took one place, the one character on the dashboard: only one ran at a time.

- People want both: a pet for fun, the Assistant for work. Picking Beagle took the Assistant away.
- One Settings page changed entirely with the choice: for the Assistant an AI provider, keys, a model and what it may read; for a pet a few switches. Privacy sat among the decoration.
- The Assistant is to do things in Glyx itself (tool calling, §8). It is then a part of Glyx, not a character to swap.
- The Assistant was a round button over the dashboard, in the pet's layer, so the two could not both cover the dashboard without redoing how the pointer is taken (`pet.js`).

## 2. What this design settles

| | Pet | Assistant |
|---|---|---|
| What | A character to play with (Beagle) | An AI helper that answers; later works in Glyx |
| Manifest | `contributes.pets` | `contributes.assistants` |
| `glyx.yml` | `pet:` | `assistant:` |
| Instance | `@pet` | `@assistant` |
| Where | Over the dashboard, takes the pointer where it draws | A drawer on the right, opened when needed (§4) |
| Settings | Settings › Pet: the pet and its options | Settings › Assistant: AI, keys, what it reads (§5) |
| At once | One pet | One assistant, beside the pet |

Each is its own kind in the manifest: a package brings `contributes.pets` or `contributes.assistants` (`{ id, entry, name? }`), not both, and its `kinds` are `pet` or `assistant` (extension-kinds.md §4.1). The host puts a package that brings an assistant in the Assistant's place, one that brings a pet in the pet's.

## 3. Config and host

```yaml
assistant:
  plugin: glyx.assistant      # a package that brings `contributes.assistants`
  config: { provider: anthropic }
  share: [todo-1, "@app:glyx.notes"]   # the widgets and apps it may read
  hidden: true                # off, options kept
```

- `config.rs`: `Config.assistant: Option<SlotCfg>`, the same type as `Config.pet`. `ASSISTANT_ID = "@assistant"`.
- `state.rs`: `build_assistant` as `build_pet`, checking that the package brings an assistant (`Manifest::assistant()`); `build_pet` refuses a package that does not bring a pet ("a pet (an assistant is chosen in Settings › Assistant)").
- `perm.rs`, `bridge.rs` (`saved_options`, `config.patch`), `acts.rs`: `@assistant` is treated as `@pet` is.
- `layout_get` also returns `assistant`, as it returns `pet`. Sync (`svc/sync/board.rs`) and import (`import/diff.rs`) carry `assistant` as they carry `pet`; keys never go with it.
- SDK: an assistant's page calls `host.assistant.shared()` and `host.assistant.save()`, answered for `@assistant`. It has no `hit`: the drawer takes the pointer all over.

## 4. Where the Assistant is

- A **drawer on the right**, about 380 px wide, like a widget's panel (`panel.js`, `.wpanel`): the assistant's page runs in it, not over the dashboard.
- Opened by: a ✦ button on the title bar (shown only when there is an assistant), Ctrl+K → *Ask the assistant*, and `Ctrl+J` in Glyx.
- Its frame loads at the first open and stays until Glyx quits (closing the drawer hides it), so the chat is still there when it opens again. Never opened, it costs no frame.
- Esc, ✕ or ✦ again closes it. It opens over a mini app or the Mini apps grid too: the drawer is on top.
- Reactions to events ("Time is up") **leave** the Assistant: the widget says so itself, and a pet still hears `events` (Beagle barks).

## 5. Settings

- **Settings › Assistant** (`src/pet-settings.js` `assistantPage`): on/off (a switch with one assistant installed, a list with several); the package's options (AI, keys, the model under *Show advanced*); *What the assistant can see*. Saved with Settings' Save.
- **Settings › Pet** (`petPage`): pets only, picked from an album of cards. Its line: "A character that lives on the dashboard, over the cards." The album lists only packages that bring a pet.
- Gallery: the *Pets* tab lists pets; assistants have no tab yet (§10).

## 6. Older files (1.0.0 is out)

- Reading: a `glyx.yml` with no `assistant:`, whose `companion:` (an older file's, read as `pet:`, `config.rs` `legacy_pet`) names a package that brings an assistant is read as that assistant, and no pet. The file is not written on reading (the user's comments stay).
- Writing: the first Save in Settings › Assistant or Pet writes `/assistant` (and `/pet`) and removes the old `/companion` in one write.
- Keys: read under `@assistant`, else under `@companion`, where 1.0.0 kept them (`config::LEGACY_COMPANION_ID`, Credential Manager, `state.rs` `assistant_secret`). The first key saved goes under `@assistant` and the older one is deleted.
- Sync: an older computer (1.0.0) that gets `assistant:` skips it as an unknown key (a warning); a newer one reads an older computer's `companion:` as `pet:`, then by the rule above.

## 7. In this order

1. Host: `assistant` in the config, `@assistant`, older files, the key fallback; Rust tests (config, state, bridge, sync, import).
2. Shell: the assistant's drawer, the ✦ button, Ctrl+J, the palette command; `pet.js` for pets only.
3. Settings › Assistant, Settings › Pet for pets.
4. `glyx.assistant` 0.4: laid out for the drawer (no round button or bubble), no `onEvent`.
5. Smoke: open ✦, ask with no key, close with Esc; a pet and the assistant at once; an older file with `companion: glyx.assistant`.
6. Docs (extension-kinds §4, settings, code-structure), CHANGELOG, PRIVACY.md.

## 8. After: the Assistant works in Glyx

Not part of this design, noted so the new place leaves room: the Assistant calls tools (reads how the dashboard is laid out, proposes changes to `glyx.yml`, proposes installing a package from the Gallery, runs palette commands). Every change goes through a Glyx confirmation with its diff, with Undo; it never reads keys, sync or the data folder. A design of its own once this one is done.

## 9. Questions to settle

1. A ✦ button on the title bar, or only Ctrl+K and Ctrl+J (the title bar was just trimmed)? Proposed: the button, only while an assistant is on.
2. A global shortcut (the assistant from another app, as Ctrl+Shift+G opens the palette)? Proposed: not yet, later if wanted.
3. Keep the chat across a restart of Glyx? Proposed: no, as today (in memory only).

## 10. Built, and where it differs from the design

- Host: `Config.assistant`, `@assistant` (`state.rs` `build_assistant`, `assistant_secret`), `config.rs` `settle_assistant`/`settle_assistant_value` when it runs, when Settings reads (`settings_get`) and writes (`write_patched`), and when a template is imported. Tests: `state.rs`, `settings/tests.rs`, `import/tests.rs`.
- Shell: `src/assistant.js` (the drawer, ✦, Ctrl+J, Esc), `pet.js` `mountPet`, `share.js` by place, `palette.js` *Ask the assistant*, `pet-settings.js` `assistantPage`. Smoke: the drawer opens and closes; Beagle is the pet.
- Differs: in the assistant's page, Esc and Ctrl+J call `host.closePanel()` (the page keeps the keys), and the drawer closes. `host.mode` is `"assistant"`.
- Differs: the older key is deleted only when a key is saved or removed in Settings › Assistant, not on reading (so an older Glyx on the same computer still finds it).
- Not done: a place for assistants in the Gallery. The catalog's `kinds` says `assistant`, but the Gallery has only a *Pets* tab, which lists `pet`.
- The pet's layer steps out of sight while Settings, the Gallery, Widget lab or a dialog is open (it was drawn over them).
