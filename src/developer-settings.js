// Settings › About & updates › For widget makers, a part of app-settings.js (its `ctx`: { env,
// group, item, cancel }): the Developer mode switch (developer.rs), on this computer, and the
// Widget lab while it is on. Developer mode also puts Open in Widget lab in a widget's menu
// (actions.js) and lets every window open DevTools (webview_menu.rs). Off, nobody who does not
// write widgets sees any of it.

import { h } from "./dom.js";
import { t } from "./i18n.js";

const LAB = t("A widget at every size it declares, side by side, in a 1282 or 1920 px window, any text size and theme, with live, slow or failing data. Reloads when you come back from your editor.");

/** The For widget makers group: the switch, and the Widget lab (main.js `glyx:lab`) while it is on. */
export function developerGroup({ env, group, item, cancel }) {
  const box = h("input", { type: "checkbox", class: "f-switch", disabled: true });
  const lab = item(t("Widget lab"), LAB, h("button", { class: "btn small", onclick: () => {
    cancel();
    dispatchEvent(new CustomEvent("glyx:lab"));
  } }, t("Open")));
  lab.hidden = true;
  const show = (on) => ((box.checked = on), (lab.hidden = !on));
  env.invoke("developer_mode", {}).then((on) => (show(!!on), (box.disabled = false)), () => {});
  box.onchange = () => env.invoke("developer_mode", { enable: box.checked }).then((on) => show(!!on), (e) => (show(!box.checked), env.notify(e?.message || String(e))));
  return group(t("For widget makers"), null,
    item(t("Developer mode"), t("Shows the Widget lab, here and in a widget's menu, and lets every Glyx window open DevTools (F12, Ctrl+Shift+I). Only on this computer."), box, { now: true }),
    lab);
}
