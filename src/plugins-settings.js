// Settings › Services & commands (docs/extension-kinds.md §5): what plugins bring that has no
// screen of its own. Services (they run in the background, with no card) can be turned on, set up
// and turned off; commands are listed with how to reach them. Which plugin may run another's
// commands (permissions.commands) is Settings › Permissions › Commands', a line here leads there.
// A page of app-settings.js (its `ctx`: { s, env, build, group, item, browse, permissions(tab),
// draft, secrets }), saved with its own Apply button, at once.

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
      const rows = [item(text(m.contributes.services[0].name) || text(m.name), text(m.summary) || text(m.description) || t("Runs in the background, with no card."), box)];
      if (on && Object.keys(m.config || {}).length) {
        const id = `@svc:${pid}`;
        const secrets = { saved: s.secrets?.[id] || [], pending: (ctx.secrets[id] ??= {}), change: (k, v) => ((ctx.secrets[id] ??= {})[k] = v) };
        rows.push(h("div", { class: "as-row as-form" }, renderForm(m.config, cur.config || {}, (v) => (cur.config = v), undefined, secrets).el));
      }
      out.push(group(null, null, ...rows));
    }
    out.unshift(h("h4", { class: "as-part" }, t("Services")), h("p", { class: "as-hint" },
      t("Services run in the background while Glyx is open: they can show a pill or the tray icon (Settings › Tray & pills), send notifications, and tell the pet what happened. They have no card.")));
    out.push(h("div", { class: "as-apply as-apply-end" }, status, apply));
  }
  // Plugins come from the Gallery's own tab (gallery.js TABS), installed like any package.
  if (ctx.browse) out.push(group(null, null, item(t("Find more services and commands"), t("In the Gallery: from glyx.org and the catalogs you added."), ctx.browse("plugins", t("Open Gallery")))));
  out.push(group(t("Commands"), t("In the command palette: Ctrl+K in Glyx, or Ctrl+Shift+G from any app. A command runs in a widget of its plugin: its card on one of your pages, or a mini app's own."),
    ...(commands.length
      ? commands.map(({ m, c }) => item(text(c.label) || c.id, text(m.name), h("span", { class: "as-value" }, c.input ? t("asks for text") : "")))
      : [h("div", { class: "as-row as-empty" }, t("No plugin brings a command yet."))])));
  // Which may run another's: a switch each, in Permissions › Commands, not listed twice.
  if (ctx.permissions && plugins.some(([, m]) => m.permissions?.commands?.length)) {
    out.push(group(null, null, item(t("Commands of other plugins"), t("Which plugin may run another's commands, with text it gives them: a switch each, in Permissions."),
      h("button", { class: "btn small", onclick: () => ctx.permissions("commands") }, t("Open Permissions")))));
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
    // Emptied where they are: the form drawn still writes into these, and one put in their place
    // made a key typed again after Apply throw, the next Apply saying "Saved." with nothing saved.
    for (const keys of Object.values(ctx.secrets)) for (const k of Object.keys(keys)) delete keys[k];
    ctx.s.config = { ...(ctx.s.config || {}), services: value };
    status.textContent = t("Saved.");
  } catch (err) {
    status.textContent = t("Not saved: {error}", { error: err?.message || err });
  } finally {
    btn.disabled = false;
  }
}
