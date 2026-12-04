// What the dashboard does for the kinds beside widgets (docs/extension-kinds.md): opening a mini
// app's screen from anywhere (as its card, or with none as the app's own instance, apps.js), the
// launcher, running a package's command in a widget of it (run-command.js), and a card a widget
// adds of its own package (add-card.js). Kept out of main.js, which hands over what these need (`deps`).

import { openScreen, showDashboard } from "./screen.js";
import { appCfg, appTarget, reopenTarget, jumpApps } from "./apps.js";
import { syncJumpList } from "./jump-list.js";
import { commandRunner } from "./run-command.js";
import { ask, toast } from "./dialog.js";
import { sharedApps } from "./share.js";
import { t } from "./i18n.js";

/**
 * `deps`: { invoke, byId, headless (the main.js maps), layout(), pageIndex(), goPage(i), post(w,
 * msg), syncHeadless(), panelEnv(), addWidget(query?), settings(), gallery(tab?), theme(), refresh(),
 * notify(text), confirm(w, text, ok) (one question at a time per widget, BUSY else), windowSeen(),
 * settingsEnv() }. Returns { openApp, openPlugin, syncApps, restoreScreens,
 * launcher, palette, headlessExtra, afterCall }.
 */
export function extensionsHost(deps) {
  // The launcher and the palette load the first time they open (DESIGN.md §14).
  let launcherJs = null;
  const launcher = () => (launcherJs ??= import("./launcher.js"));
  const openLauncher = (env) => launcher().then((m) => m.openLauncher(env));
  const closeLauncher = () => launcherJs?.then((m) => m.closeLauncher());
  const openPalette = (env, o) => import("./palette.js").then((m) => m.openPalette(env, o));
  // A package's command runs in a widget of it, which answers how it went (run-command.js).
  const { runCommand, runFor, headlessExtra } = commandRunner({ ...deps, win: window });
  // The size picker draws the widget itself (add-size.js, the lab's preview): loaded when a card is added.
  const chooseSize = (...a) => import("./add-size.js").then((m) => m.chooseSize(...a));
  // A card of the caller's own package, on the page and in the size the user picks (add-card.js,
  // loaded the first time a widget adds one). One adder for the session: it counts the refusals.
  const adder = () => import("./add-card.js").then((m) => m.cardAdder({ invoke: deps.invoke, env: deps.settingsEnv, pageIndex: deps.pageIndex, show: showCard,
    ui: { ask, choosePage: m.choosePage, chooseSize, toast } }));
  let cards = null;
  // A load that failed is the call's error, and is tried again by the next call.
  const addCard = async (...a) => (await (cards ??= adder().catch((e) => ((cards = null), Promise.reject(e))))).add(...a);

  /** Page `pi` on the dashboard with card `id` in view, marked a moment (it may still be on its way from glyx.yml). */
  function showCard(pi, id) {
    closeLauncher();
    showDashboard();
    deps.goPage(pi);
    let tries = 0;
    const find = () => {
      const el = document.querySelector(`.widget[data-id="${CSS.escape(id)}"]`);
      if (!el) return ++tries < 20 && setTimeout(find, 100);
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el.classList.remove("found");
      void el.offsetWidth;
      el.classList.add("found");
      setTimeout(() => el.classList.remove("found"), 1800);
    };
    find();
  }

  /**
   * Opens the screen of `id`, a mini app's card or its own instance (`@app:<plugin>`): from its
   * card, else from its config.
   */
  function openApp(id, surface = null) {
    const w = deps.byId.get(id) || deps.headless.get(id);
    if (w?.cfg.app) return openScreen(w, surface, deps.panelEnv());
    // Not on this page, or no card at all: a stand-in with the config layout_get gives it (it
    // answers as the widget or the app's own instance, by its id).
    const cfg = appCfg(deps.layout(), id);
    if (cfg?.app) return openScreen({ id, cfg: { style: {}, ...cfg }, frame: null }, surface, deps.panelEnv());
    else if (cfg?.error) deps.notify?.(t("{name} cannot open: {error}", { name: cfg.title || t("This app"), error: cfg.error }));
  }

  /** Opens `plugin`'s app: its first card running, else its own instance; or says why not. */
  function openAppOf(plugin, surface = null) {
    const target = appTarget(deps.layout(), plugin);
    if (target?.id) return openApp(target.id, surface);
    if (target?.error) return deps.notify?.(t("{name} needs setup before it opens: add its widget and fill in its options.", target));
    deps.notify?.(t("{plugin} is not an installed mini app with a screen.", { plugin }));
  }

  const launcherEnv = { invoke: deps.invoke, layout: deps.layout, open: openApp, openAppOf, addWidget: deps.addWidget, notify: deps.notify, gallery: deps.gallery,
    goPage: (i) => (closeLauncher(), showDashboard(), deps.goPage(i)) };
  // A page picked here shows as a click on its tab would: the launcher closes and a mini app's
  // page screen steps behind (screen.js listens only for clicks on #tabs).
  const paletteEnv = {
    invoke: deps.invoke, layout: deps.layout, goPage: (i) => (closeLauncher(), showDashboard(), deps.goPage(i)), addWidget: () => deps.addWidget(), settings: deps.settings,
    gallery: deps.gallery, launcher: () => openLauncher(launcherEnv), theme: deps.theme, refresh: deps.refresh, openApp, openAppOf, runCommand, notify: (m) => deps.notify?.(m),
    // A quick palette (Ctrl+Shift+G from another app) is done: back to that app, or only the main
    // window back to how it was once a mini app's window opened (window.rs palette_back).
    back: () => deps.invoke("window_action", { action: "palette-back" }).catch(() => {}),
    hide: () => deps.invoke("window_action", { action: "palette-hide" }).catch(() => {}),
    // Its command failed after the palette's Esc: Glyx shows, to say so (window.rs palette_stay).
    stay: () => deps.invoke("window_action", { action: "palette-stay" }).catch(() => {}),
  };
  /**
   * Opens again the windows of mini apps that were open when Glyx quit (screen.rs screen_restore):
   * as the same card or own instance, else as what opens the app now; one that cannot open
   * (uninstalled, needs setup) is left out without a word (app_launch.rs reopened agrees).
   */
  async function restoreScreens() {
    let list = [];
    try {
      list = await deps.invoke("screen_restore");
    } catch {}
    for (const x of list || []) {
      const id = reopenTarget(deps.layout(), x);
      if (id) openApp(id, "window");
    }
  }

  /**
   * A glyx://app link (app_launch.rs: a desktop shortcut, the jump list): opens that app's screen,
   * or says why not. `null`: the one a link asked for before the dashboard was ready.
   */
  async function openPlugin(req = null) {
    const r = req || (await deps.invoke("app_pending").catch(() => null));
    if (!r?.plugin) return;
    openAppOf(r.plugin, r.surface || null);
  }

  /** The taskbar button's jump list: every mini app that opens, once each, those on the pages first, with its icon, and the Tasks (jump-list.js). */
  let listed = "";
  function syncApps() {
    const apps = jumpApps(deps.layout());
    const sig = JSON.stringify(apps);
    if (sig === listed) return;
    listed = sig;
    syncJumpList(deps.invoke, deps.layout(), apps).catch(() => {});
  }

  return {
    openApp,
    openPlugin,
    syncApps,
    restoreScreens,
    launcher: () => openLauncher(launcherEnv),
    /** Shows the page: the launcher closes and a mini app shown steps behind it (Edit layout). */
    dashboard: () => (closeLauncher(), showDashboard()),
    /** The command palette; `{ quick }` from Ctrl+Shift+G in another app (window.rs), `{ text }` typed in (a jump list task). */
    palette: (o) => openPalette(paletteEnv, { quick: o?.quick === true, text: typeof o?.text === "string" ? o.text : "" }),
    /**
     * The widgets to run in hidden frames before those the label routes name: for commands, and
     * the apps' own instances the companion may read (they share while they run, share.js).
     */
    headlessExtra: () => [...headlessExtra(), ...sharedApps(deps.layout())],
    /**
     * What the shell does with a widget `w`'s call `m` once the host checked it (main.js answer()):
     * another package's command (commands.run) is confirmed and run here, a card of its own package
     * (card.add) placed where the user says; any other result as it is. `hidden`: the call came
     * from a frame nobody sees, which cannot have a real click (run-command.js, add-card.js).
     */
    afterCall: (w, m, result, hidden = false) => (m.method === "commands.run" ? runFor(w, m.args, result, hidden) : m.method === "card.add" ? addCard(w, m.args, result, hidden) : result),
  };
}
