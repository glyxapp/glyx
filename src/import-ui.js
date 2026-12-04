// Imports (DESIGN.md §9.4): templates, widgets, widget sources and bundles of data, from glyx://
// links or files dropped on the window. Rust stages the import and sends a summary; nothing
// changes until Apply in the dialog here.

import { h } from "./dom.js";
import { modal, ask, toast } from "./dialog.js";
import { text } from "./text.js";
import { describeChanges } from "./app-settings.js";
import { hasWidget } from "./gallery.js";
import { t } from "./i18n.js";

/** The open import dialog: `close()`, and `replaced` when a newer import took its place. */
let importDialog = null;
/** What the dashboard gives: `invoke`, `pages()`, `pageIndex()` and `notify(message)`. */
let env = null;

export function showImport(s) {
  if (importDialog) {
    // Rust already holds the newer import; closing the old dialog must not cancel it.
    importDialog.replaced = true;
    importDialog.close();
  }
  const dialog = { replaced: false, close: null };
  const kind = s.error ? "error" : s.kind;
  // A bundle with no data whose glyx.yml cannot be used, or is yours already, brings nothing.
  const nothing = kind === "bundle" && !s.plugins.length && (!s.config || !!s.config.error || !!s.config.unchanged);
  const titles = {
    error: t("Can't import this"),
    template: t("Add this template?"),
    widget: t("Add this widget?"),
    source: s.older ? t("Go back to {title} {version}?", s) : s.previous ? t("Update {title}?", s) : t("Install {title}?", s),
    bundle: nothing ? t("Nothing to import") : t("Import this data?"),
  };
  let applied = false;
  dialog.close = modal(titles[kind], (body, close) => {
    body.append(h("p", { class: "d-sub imp-from" }, t("From {source}", s)));
    const actions = h("div", { class: "d-actions imp-actions" });
    const done = (label, fn) => {
      const b = h("button", { class: "btn primary" }, label);
      b.onclick = async () => {
        b.disabled = true;
        try {
          await fn();
          applied = true;
          close();
        } catch (err) {
          b.disabled = false;
          body.insertBefore(h("div", { class: "d-alert" }, String(err?.message || err)), actions);
        }
      };
      actions.append(h("button", { class: "btn", onclick: close }, label ? t("Cancel") : t("Close")));
      if (label) actions.append(b);
    };
    const pagePicker = (label, checkbox) => {
      const select = h("select", { class: "f-input" }, ...env.pages().map((p, i) => h("option", { value: i, selected: i === env.pageIndex() }, p.name)));
      const check = checkbox ? h("input", { type: "checkbox", checked: true, onchange: () => (select.disabled = !check.checked) }) : null;
      body.append(h("label", { class: "imp-page" }, check || "", h("span", {}, label), select));
      return () => (check && !check.checked ? null : Number(select.value));
    };

    if (kind === "error") {
      body.append(h("div", { class: "d-alert" }, s.error));
      done(null);
    } else if (kind === "template") {
      // A template adds its pages beside yours (import.rs prepare_pages, DESIGN.md §9.4); its
      // theme and moments only when asked for.
      const n = s.changes.length;
      body.append(h("p", { class: "m-text" }, n === 1 ? t("Adds this page beside yours:") : t("Adds these {n} pages beside yours:", { n })),
        diffList(s.changes));
      const look = s.look?.length ? h("input", { type: "checkbox" }) : null;
      if (look) body.append(h("label", { class: "imp-look" }, look, h("span", {}, t("Also use its look"))), diffList(s.look, "imp-diff imp-look-diff"));
      body.append(h("p", { class: "d-note" }, t("Your pages and widgets stay as they are. glyx.yml is backed up first; Settings › Data & backups › Config backups brings it back.")));
      done(t("Add pages"), async () => {
        await applyImport({ nonce: s.nonce, page: null, look: !!look?.checked });
        toast(n === 1 ? t("Added {name}.", { name: s.changes[0].text }) : t("Added {n} pages.", { n }));
      });
      if (n === 1) actions.querySelector(".btn.primary").textContent = t("Add page");
    } else if (kind === "widget") {
      body.append(h("div", { class: "imp-card" }, h("b", {}, s.title), h("span", {}, s.description || s.plugin)));
      const page = pagePicker(t("Add to page"));
      done(t("Add widget"), () => applyImport({ nonce: s.nonce, page: page() }));
    } else if (kind === "source") {
      body.append(h("div", { class: "imp-card" }, h("b", {}, `${s.title} ${s.version}`),
        h("span", {}, s.previous ? t("Replaces version {previous} · {id}", s) : s.id), s.description ? h("span", {}, s.description) : "",
        // A signed catalog lists this very package (import.rs, catalog.rs): glyx.org's, or one
        // added on this computer with its key (docs/catalogs.md §6).
        s.verified === "gallery" ? h("span", { class: "imp-ok" }, t("✓ From the Glyx gallery: the package is the one its signed catalog lists"))
          : s.verified?.catalog ? h("span", { class: "imp-ok" },
            t("✓ Listed by the {catalog} catalog: the package is the one its signed catalog lists. You added that catalog in Settings › Gallery.", s.verified)) : "",
        s.sha256 ? h("span", { class: "imp-hash", title: t("SHA-256 of the package, to compare with the one its publisher gives") }, `SHA-256 ${s.sha256}`) : ""));
      // A companion, service or skin has no card (import.rs summarize_source `kinds`): no page to put it on.
      const widget = hasWidget(s.kinds);
      const [able, free] = widget ? [t("This widget will be able to:"), t("This widget needs no special access.")]
        : [t("This package will be able to:"), t("This package needs no special access.")];
      body.append(h("p", { class: "m-text" }, s.permissions.length ? able : free),
        // What the installed version could not do is marked, so an update cannot slip one in.
        s.permissions.length ? h("ul", { class: "imp-perms" }, ...s.permissions.map((p) => s.added?.includes(p)
          ? h("li", { class: "new" }, h("b", {}, t("New: ")), p) : h("li", {}, p))) : "");
      const page = s.previous || !widget ? () => null : pagePicker(t("Also add it to page"), true);
      const go = s.older ? t("Install older version") : s.previous ? t("Update") : t("Install");
      if (s.canInstall) done(go, () => applyImport({ nonce: s.nonce, page: page() }));
      else done(null);
    } else {
      const choice = bundleBody(s, body);
      if (nothing) done(null);
      else done(t("Import"), async () => {
        const { mode, values, optional } = choice();
        const c = { mode, values, optional };
        const r = await env.invoke("import_apply", { nonce: s.nonce, page: null, ...c });
        const message = importedMessage(r, c.mode === "config", s.plugins.length > 0);
        // What the host refused (over a widget's quota, say) is said in full, never as a toast
        // that says everything arrived.
        if (r?.warnings?.length) ask(`${message} ${r.warnings.join(" ")}`, [["OK", "primary", true]]);
        else toast(message);
      });
      // A file with only a glyx.yml: Import once its box says to replace yours.
      const go = actions.querySelector(".btn.primary");
      if (go && !choice().ready) {
        go.disabled = true;
        choice().onReady = (ready) => (go.disabled = !ready);
      }
    }
    // What a bundle would leave out comes as one line per reason (the host counts the rows), in
    // one box; other imports have a warning or two, each in its own.
    // The buttons go in first: the warnings are put before them, which needs them in place.
    body.append(actions);
    const warnings = s.warnings || [];
    if (kind === "bundle" && warnings.length > 1) body.insertBefore(h("div", { class: "d-alert ask" }, h("ul", { class: "imp-warn" }, ...warnings.map((w) => h("li", {}, w)))), actions);
    else for (const w of warnings) body.insertBefore(h("div", { class: "d-alert ask" }, w), actions);
  }, () => {
    if (importDialog === dialog) importDialog = null;
    if (!applied && !dialog.replaced) env.invoke("import_cancel");
  });
  importDialog = dialog;
}

/**
 * Applies the import the dialog shows. Adding pages or a widget writes glyx.yml as Settings does:
 * when that would lose its comments, the host refuses with COMMENTS_WOULD_BE_LOST and keeps the
 * import, and the user is asked first, as config.js `commit` asks (import.rs import_apply).
 */
async function applyImport(args, dropComments = null) {
  try {
    return await env.invoke("import_apply", { ...args, dropComments });
  } catch (e) {
    if (e?.code !== "COMMENTS_WOULD_BE_LOST") throw e;
    const choice = await ask(
      t("Adding this removes the comments in glyx.yml. The current file is kept in glyx.yml.bak and the backup folder."),
      [[t("Add"), "primary", "once"], [t("Always add"), "", "always"], [t("Cancel"), "", null]],
    );
    if (!choice) throw new Error(t("Nothing was added; glyx.yml keeps its comments."));
    return applyImport(args, choice);
  }
}

/** A list of changes (import.rs summarize): + added, − removed, ~ changed. */
function diffList(changes, cls = "imp-diff") {
  const ops = { add: "+", del: "−", mod: "~" };
  return h("ul", { class: cls }, ...changes.map((c) =>
    h("li", { class: c.op }, h("b", {}, ops[c.op] || "?"), h("div", {}, c.text, c.detail ? h("span", {}, ` · ${c.detail}`) : ""))));
}

/**
 * What a bundle import did: what it added, what waits for its widget or was left out, what the
 * host refused (`refused` rows, `warnings` said in full by the caller), and whether glyx.yml was
 * replaced. "Here already" only when the file had data (`hadData`), nothing at all happened and
 * nothing was refused.
 */
function importedMessage(r, replaced, hadData) {
  const what = describeChanges(r?.changes || [], r?.widgets);
  const rows = (list) => (list || []).reduce((n, x) => n + (x.rows || 1), 0);
  const [held, newer, failed] = [rows(r?.held), rows(r?.newer), r?.refused ?? (r?.warnings || []).length];
  const parts = [
    what ? t("added {what}", { what }) : "",
    held === 1 ? t("1 part merges the next time its widget opens") : held ? t("{n} parts merge the next time their widgets open", { n: held }) : "",
    newer === 1 ? t("1 part needs a newer version of the widget and was left out")
      : newer ? t("{n} parts need a newer version of the widget and were left out", { n: newer }) : "",
    failed === 1 ? t("1 part could not be imported") : failed ? t("{n} parts could not be imported", { n: failed }) : "",
  ].filter(Boolean);
  const all = { parts: parts.join("; ") };
  if (replaced && !hadData && !parts.length) return t("Replaced glyx.yml.");
  if (replaced) return parts.length ? t("Replaced glyx.yml; {parts}.", all) : t("Replaced glyx.yml; your data was here already.");
  if (!parts.length) return t("Imported. Everything in the file was here already.");
  return what || held ? t("Imported: {parts}.", all) : t("Nothing imported: {parts}.", all);
}

/**
 * A bundle of data (docs/widget-data.md §8.8): what it brings by widget source, what a newer
 * widget made, and the choices: data only or glyx.yml too, which of two values that differ
 * stays, and whether places and marks come along. Returns them for import_apply.
 */
function bundleBody(s, body) {
  const when = s.exported ? new Date(s.exported).toLocaleString() : "";
  const v = { when, app: s.app };
  const made = when && s.app ? t("Exported {when} from Glyx {app}.", v) : when ? t("Exported {when}.", v) : s.app ? t("Exported from Glyx {app}.", v) : t("Exported.");
  const merged = s.plugins.length ? ` ${t("It is merged into what is here; nothing here is deleted.")}` : "";
  body.append(h("p", { class: "m-text" }, made + merged));
  const rows = s.plugins.map((p) => {
    const marks = p.changes.some((c) => c.optional) ? t("places and marks") : "";
    const what = [describeChanges(p.changes.filter((c) => !c.optional), p.widgets), marks].filter(Boolean).join(", ");
    const note = [what ? t("adds {what}", { what }) : t("nothing new"), p.installed ? "" : t("not installed, kept until it is")].filter(Boolean).join(" · ");
    return h("li", { class: what ? "add" : "" }, h("b", {}, what ? "+" : "·"), h("div", {}, p.name, h("span", {}, ` · ${note}`)));
  });
  if (rows.length) body.append(h("ul", { class: "imp-diff" }, ...rows));
  else body.append(h("p", { class: "m-text" }, t("It holds no widget data, only a glyx.yml.")));
  // One line per state: the host counts its keys or widgets in `rows`.
  for (const n of s.newer || []) {
    const said = { what: `${n.pluginName} › ${text(n.label)}`, n: n.rows };
    body.append(h("div", { class: "d-alert ask" }, n.rows > 1 ? t("{what} ({n} of them) was made by a newer version of the widget than the one you have; it is left out. Update the widget, then import again.", said)
      : t("{what} was made by a newer version of the widget than the one you have; it is left out. Update the widget, then import again.", said)));
  }
  const held = (s.held || []).reduce((n, x) => n + (x.rows || 1), 0);
  if (held) body.append(h("p", { class: "d-note" }, held === 1 ? t("1 part was saved by another version of a widget; it is merged the next time that widget opens.")
    : t("{n} parts were saved by another version of a widget; they are merged the next time that widget opens.", { n: held })));
  const seg = (options, value, change) => {
    const box = h("div", { class: "f-seg", role: "radiogroup" });
    for (const [v, label] of options) {
      const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value) }, label);
      b.onclick = () => {
        for (const x of box.children) x.setAttribute("aria-checked", String(x === b));
        change(v);
      };
      box.append(b);
    }
    return box;
  };
  // A file with a glyx.yml and no data brings only that. Replacing your glyx.yml (its companion,
  // services, tray and pills too) is never the default: it is asked for with a box of its own, and
  // Import waits for it (`ready`). One the same as yours is not offered at all: importing it would
  // only rewrite yours without its comments.
  const configOnly = !s.plugins.length && !!s.config && !s.config.error && !s.config.unchanged;
  const choice = { mode: "data", values: "mine", optional: true, ready: !configOnly, onReady: null };
  if (s.config?.unchanged) {
    body.append(h("p", { class: "d-note" }, t("Its glyx.yml is the same as yours.")));
  } else if (s.config && !s.config.error) {
    // Its glyx.yml, when it came along, replaces yours, once asked for.
    const cw = s.configWidgets;
    const back = !cw ? "" : cw === 1 ? t("Its 1 widget with data of its own gets it back.") : t("Its {n} widgets with data of their own get it back.", { n: cw });
    const diff = h("div", { hidden: true },
      h("p", { class: "m-text" }, t("Your dashboard will be replaced by its glyx.yml:")),
      diffList(s.config.changes),
      ...(s.config.warnings || []).map((w) => h("div", { class: "d-alert ask" }, w)),
      h("p", { class: "d-note" }, [t("Your current glyx.yml is backed up first."), back].filter(Boolean).join(" ")));
    if (configOnly) {
      const replace = h("input", { type: "checkbox", onchange: () => {
        choice.mode = replace.checked ? "config" : "data";
        choice.ready = replace.checked;
        diff.hidden = !replace.checked;
        choice.onReady?.(choice.ready);
      } });
      body.append(h("label", { class: "imp-page" }, replace, h("span", {}, t("Replace my dashboard with its glyx.yml"))), diff);
    } else body.append(h("div", { class: "imp-choice" }, h("span", {}, t("What to import")),
      seg([["data", t("Data only")], ["config", t("Config and data")]], choice.mode, (v) => {
        choice.mode = v;
        diff.hidden = v !== "config";
      })), diff);
  } else if (s.config?.error) {
    body.append(h("p", { class: "d-note" }, t("Its glyx.yml cannot be used here: {error}", s.config)));
  }
  if (s.conflicts) {
    const differ = s.conflicts === 1 ? t("1 setting differs from this computer's") : t("{n} settings differ from this computer's", { n: s.conflicts });
    body.append(h("div", { class: "imp-choice" }, h("span", {}, differ),
      seg([["mine", t("Keep this computer's")], ["theirs", t("Take the file's")]], choice.values, (v) => (choice.values = v))));
  }
  if (s.optional) {
    const marks = h("input", { type: "checkbox", checked: true, onchange: () => (choice.optional = marks.checked) });
    body.append(h("label", { class: "imp-page" }, marks, h("span", {}, t("Also places and marks, such as what was seen or read"))));
  }
  if (s.plugins.length) body.append(h("p", { class: "d-note" }, t("Deleting does not travel: something deleted here comes back if the file still has it.")));
  return () => choice;
}

/** Sets what the dashboard gives ({ invoke, pages, pageIndex, notify }); files dropped on the window are import-drop.js's. */
export function initImports(dashboard) {
  env = dashboard;
}
