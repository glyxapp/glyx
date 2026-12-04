// Settings › Plugins (docs/extension-kinds.md §5): what packages bring that has no screen of its
// own. Services (they run in the background, with no card) can be turned on, set up and turned
// off; commands are listed with how to reach them, and the commands of others each package may
// run (permissions.commands). A page of app-settings.js (its `ctx`: { s, env,
// build, group, item, browse, draft, secrets }), saved with its own Apply button, at once.

import { h } from "./dom.js";
import { renderForm } from "./form.js";
import { text } from "./text.js";
import { edit } from "./config.js";
import { t } from "./i18n.js";

export function pluginsPage(ctx) {
  const { s, group, item } = ctx;
  const plugins = Object.entries(s.plugins || {});
  const services = plugins.filter(([, m]) => m.contributes?.services?.length);
  const commands = plugins.flatMap(([, m]) => (m.contributes?.commands || []).map((c) => ({ m, c })));
  ctx.draft ??= structuredClone(s.config?.services || []);
  const out = [];
  const status = h("span", { class: "d-note" });
  const apply = h("button", { class: "btn small primary" }, t("Apply"));
  apply.onclick = () => applyServices(ctx, apply, status);

  if (services.length) {
    for (const [pid, m] of services) {
      const cur = ctx.draft.find((x) => x.plugin === pid);
      const on = !!cur && !cur.hidden;
      const box = h("input", { type: "checkbox", class: "f-switch", checked: on });
      box.onchange = () => {
        const had = ctx.draft.find((x) => x.plugin === pid);
        if (box.checked) had ? (had.hidden = false) : ctx.draft.push({ plugin: pid, config: {} });
        else if (had) had.hidden = true;
        ctx.build();
      };
      const rows = [item(text(m.contributes.services[0].name) || text(m.name), text(m.description) || t("Runs in the background, with no card."), box)];
      if (on && Object.keys(m.config || {}).length) {
        const id = `@svc:${pid}`;
        const secrets = { saved: s.secrets?.[id] || [], pending: (ctx.secrets[id] ??= {}), change: (k, v) => (ctx.secrets[id][k] = v) };
        rows.push(h("div", { class: "as-row as-form" }, renderForm(m.config, cur.config || {}, (v) => (cur.config = v), undefined, secrets).el));
      }
      out.push(group(null, null, ...rows));
    }
    out.unshift(h("p", { class: "as-hint" },
      t("Services run in the background while Glyx is open: they can show a pill or the tray icon (Settings › Tray icon, Pills), send notifications, and tell the companion what happened. They have no card.")));
    out.push(h("div", { class: "as-apply as-apply-end" }, status, apply));
  }
  // Plugins come from the Gallery's own tab (gallery.js TABS), installed like any package.
  if (ctx.browse) out.push(group(null, null, item(t("Find more plugins"), t("In the Gallery: services and commands from glyx.org and the catalogs you added."), ctx.browse("plugins", t("Open Gallery")))));
  out.push(group(t("Commands"), t("In the command palette: Ctrl+K in Glyx, or Ctrl+Shift+G from any app. A command runs in a widget of its package: its card on one of your pages, or a mini app's own."),
    ...(commands.length
      ? commands.map(({ m, c }) => item(text(c.label) || c.id, text(m.name), h("span", { class: "as-value" }, c.input ? t("asks for text") : "")))
      : [h("div", { class: "as-row as-empty" }, t("No package brings a command yet."))])));
  const users = plugins.filter(([, m]) => m.permissions?.commands?.length);
  if (users.length) {
    out.push(group(t("Commands of other packages"), t("What each package may run of the others, with text it gives them. Glyx asks you first when it was not your click or key."),
      ...users.map(([, m]) => item(text(m.name), t("Can use: {list}", { list: m.permissions.commands.map((e) => commandName(s.plugins, e)).join(", ") })))));
  }
  return out;
}

/** "To-do › Add a task" for permissions.commands entry "glyx.todo/add": its app's or package's name, then its label. */
export function commandName(plugins, entry) {
  const [pid, id = ""] = String(entry).split("/");
  const m = plugins?.[pid];
  if (!m) return t("{pid} › {id} (not installed)", { pid, id });
  const name = text(m.contributes?.apps?.find((a) => a?.name)?.name) || text(m.name) || pid;
  const c = (m.contributes?.commands || []).find((x) => x?.id === id);
  return `${name} › ${(c && text(c.label)) || id}`;
}

/** Writes `services:` (and their keys) to glyx.yml. */
async function applyServices(ctx, btn, status) {
  btn.disabled = true;
  status.textContent = t("Saving…");
  try {
    const value = ctx.draft.map((x) => Object.fromEntries(Object.entries({ plugin: x.plugin, config: x.config && Object.keys(x.config).length ? x.config : undefined, hidden: x.hidden || undefined }).filter(([, v]) => v !== undefined)));
    // Written over the file as it is now, again when another save came between (config.js edit).
    const saved = await edit(ctx.env, (now) => (value.length ? [{ op: "set", path: "/services", value }] : now.config?.services?.length ? [{ op: "remove", path: "/services" }] : []));
    if (!saved) return (status.textContent = t("Not saved."));
    for (const [id, keys] of Object.entries(ctx.secrets)) {
      const values = Object.fromEntries(Object.entries(keys).filter(([, v]) => v !== undefined));
      if (Object.keys(values).length && value.some((x) => `@svc:${x.plugin}` === id && !x.hidden)) await ctx.env.invoke("secret_set", { widgetId: id, values });
    }
    ctx.secrets = {};
    ctx.s.config = { ...(ctx.s.config || {}), services: value };
    status.textContent = t("Saved.");
  } catch (err) {
    status.textContent = t("Not saved: {error}", { error: err?.message || err });
  } finally {
    btn.disabled = false;
  }
}
