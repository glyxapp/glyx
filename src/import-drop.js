// Files dropped on the window: a template, a widget, a bundle of data or a widget source package,
// handed to Rust, which stages the import and sends its summary (import-ui.js shows it). Apart from
// import-ui.js so the first paint loads two listeners, not the dialogs behind them (DESIGN.md §14).

/** Takes files dropped on the window. `dashboard`: { invoke, notify(text), editing() }. */
import { t } from "./i18n.js";

export function watchDrops(dashboard) {
  const droppable = (e) => !dashboard.editing() && [...(e.dataTransfer?.types || [])].includes("Files");
  addEventListener("dragover", (e) => {
    if (!droppable(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  addEventListener("drop", async (e) => {
    if (!droppable(e)) return;
    e.preventDefault();
    const file = [...e.dataTransfer.files].find((f) => /\.(ya?ml|json|zip)$/i.test(f.name));
    if (!file) return dashboard.notify(t("Drop a .yml or .json template, a widget .json, a .glyx.json of your data or a widget .zip to import it."));
    try {
      await dashboard.invoke("import_file", { name: file.name, data: await readAsBase64(file) });
    } catch (err) {
      dashboard.notify(t("Cannot import {name}: {error}", { name: file.name, error: err?.message || err }));
    }
  });
}

/** A dropped file's content: .yml / .json (template or widget) and .zip (widget source). */
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
