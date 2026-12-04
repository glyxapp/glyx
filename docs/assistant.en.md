# Assistant: apart from the companion

Status: **built** (2026-12-03), except the Gallery in two groups (§10). Replaces the Assistant part of extension-kinds.md §4.5.

## 1. The problem

Today the Assistant and Beagle are two *companions* that take one place (`companion:` in `glyx.yml`, instance `@companion`): only one runs at a time.

- People want both: a pet for fun, the Assistant for work. Picking Beagle takes the Assistant away.
- Settings › Companion changes entirely with the choice: for the Assistant an AI provider, keys, a model and what it may read; for a pet a few switches. Privacy sits among the decoration.
- The Assistant is to do things in Glyx itself (tool calling, §8). It is then a part of Glyx, not a character to swap.
- The Assistant is a round button over the dashboard, in the pet's layer, so the two cannot both cover the dashboard without redoing how the pointer is taken (`companion.js`).

## 2. What this design settles

| | Companion | Assistant |
|---|---|---|
| What | A pet, a character to play with (Beagle) | An AI helper that answers; later works in Glyx |
| `glyx.yml` | `companion:` (as today) | `assistant:` (new) |
| Instance | `@companion` | `@assistant` (new) |
| Where | Over the dashboard, takes the pointer where it draws | A drawer on the right, opened when needed (§4) |
| Settings | Settings › Companion: the pet and its options | Settings › Assistant (new): AI, keys, what it reads (§5) |
| At once | One pet | One assistant, beside the pet |

The manifest **does not change**: a package still says `contributes.companions: [{ class: "assistant" }]`. The host puts a package of class `assistant` in the Assistant's place, any other in the companion's. Others' packages written for 1.0 still run.

## 3. Config and host

```yaml
assistant:
  plugin: glyx.assistant      # a package of class "assistant"
  config: { provider: anthropic }
  share: [todo-1, "@app:glyx.notes"]   # as companion.share today
  hidden: true                # off, options kept
```

- `config.rs`: `Config.assistant: Option<CompanionCfg>` (the same type, without `where`). `ASSISTANT_ID = "@assistant"`.
- `state.rs`: `build_assistant` as `build_companion`, checking `class == "assistant"`; `build_companion` refuses a package of class `assistant` ("this is an assistant: choose it in Settings › Assistant").
- `perm.rs`, `bridge.rs` (`saved_options`, `config.patch`), `acts.rs`: `@assistant` is treated as `@companion` is today.
- `layout_get` also returns `assistant` (as `companion_card`). Sync (`svc/sync/board.rs`) and import (`import/diff.rs`) carry `assistant` as they carry `companion`; keys never go with it.
- The SDK **does not change**: an assistant's page still calls `host.companion.shared()` and `host.companion.save()`, answered for `@assistant`. Its `host.companion.hit` does nothing now (the drawer takes the pointer all over).

## 4. Where the Assistant is

- A **drawer on the right**, about 380 px wide, like a widget's panel (`panel.js`, `.wpanel`): the assistant's page runs in it, not over the dashboard.
- Opened by: a ✦ button on the title bar (shown only when there is an assistant), Ctrl+K → *Ask the assistant*, and `Ctrl+J` in Glyx.
- Its frame loads at the first open and stays until Glyx quits (closing the drawer hides it), so the chat is still there when it opens again. Never opened, it costs no frame.
- Esc, ✕ or ✦ again closes it. It opens over a mini app or the Mini apps grid too: the drawer is on top.
- Reactions to events ("Time is up") **leave** the Assistant: the widget says so itself, and a pet still hears `events` (Beagle barks).

## 5. Settings

- **Settings › Assistant** (new, `assistant-settings.js`): on/off; the assistant package (hidden while there is one); the package's options (AI, keys, the model under *Show advanced*); *What the assistant can see*. Saved with Settings' Save.
- **Settings › Companion**: pets only. Its line: "A character that lives on the dashboard, over the cards." The list leaves out packages of class `assistant`.
- Gallery: the *Companions* tab in two groups, *Pets* and *Assistants*; installing an assistant opens Settings › Assistant.

## 6. Older files (1.0.0 is out)

- Reading: a `glyx.yml` with no `assistant:` whose `companion.plugin` is a package of class `assistant` is read as that assistant, and no companion. The file is not written on reading (the user's comments stay).
- Writing: the first Save in Settings › Assistant or Companion writes `/assistant` and removes the old `/companion` in one write.
- Keys: read under `@assistant`, else under `@companion` (Credential Manager). The first key saved goes under `@assistant` and the one under `@companion` is deleted.
- Sync: an older computer (1.0.0) that gets `assistant:` skips it as an unknown key (a warning) and still reads its `companion:`; a newer one reads both by the rule above.

## 7. In this order

1. Host: `assistant` in the config, `@assistant`, older files, the key fallback; Rust tests (config, state, bridge, sync, import).
2. Shell: the assistant's drawer, the ✦ button, Ctrl+J, the palette command; `companion.js` for pets only.
3. Settings › Assistant, Settings › Companion for pets, the Gallery in two groups.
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
- Shell: `src/assistant.js` (the drawer, ✦, Ctrl+J, Esc), `companion.js` `mount`, `share.js` by place, `palette.js` *Ask the assistant*, `companion-settings.js` `assistantPage`. Smoke: the drawer opens and closes; Beagle is the companion.
- Differs: in the assistant's page, Esc and Ctrl+J call `host.closePanel()` (the page keeps the keys), and the drawer closes. `host.mode` is `"assistant"`.
- Differs: an old key under `@companion` is deleted only when a key is saved or removed in Settings › Assistant, not on reading (so a Glyx 1.0.0 on the same computer still finds it).
- Not done: the Gallery in two groups, *Pets* and *Assistants*. glyx.org's catalog has only `kinds` and `tags`, no `class`; the catalog needs `class` first.
- The pet's layer steps out of sight while Settings, the Gallery, Widget lab or a dialog is open (it was drawn over them).
