// Settings › Data & backups › a table opened (docs/data-tables.md §9): its rows in columns of its
// fields, sorted by a header, filtered by a search; a row changed, added or deleted with a form
// made from the fields (form.js); the rows saved as CSV or brought in from one. Every write goes
// through table_write, which checks the rows as db.put does; what it refuses is said in the form.
// A table of a plugin no longer installed opens to read and save as CSV.

import { modal, ask } from "./dialog.js";
import { h } from "./dom.js";
import { renderForm } from "./form.js";
import { text } from "./text.js";
import { toCsv, rowsFromCsv } from "./table-csv.js";
import { t } from "./i18n.js";

/** Rows shown at once; the search narrows a larger table. */
const SHOWN = 500;

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6)}`;

/** A cell as the table shows it: labels for enums, lists joined, ✓ for true. */
function shown(spec, v, lang) {
  if (v == null || v === "") return "";
  if (spec.type === "boolean") return v ? "✓" : "";
  if (spec.type === "enum") return text((spec.labels || {})[v], lang) || String(v);
  if (spec.type === "enum[]") return [].concat(v).map((x) => text((spec.labels || {})[x], lang) || String(x)).join(", ");
  if (Array.isArray(v)) return v.join(", ");
  if (spec.type === "number" && typeof v === "number") return v.toLocaleString(lang, { maximumFractionDigits: 8 });
  return String(v);
}

/** Opens the table stored at `key` of `plugin`. `env` is Settings' (invoke, notify). */
export async function openTable(env, { plugin, key, title }) {
  const lang = navigator.language;
  let tb;
  try {
    tb = await env.invoke("table_read", { plugin, key });
  } catch (e) {
    return env.notify(e?.message || String(e));
  }
  const fields = tb.fields || {};
  const names = Object.keys(fields);
  const name = text(tb.label, lang) || tb.name || title || key;
  const view = { sort: null, desc: false, find: "", picked: new Set() };

  const count = h("span", { class: "tb-count" });
  const find = h("input", { type: "search", class: "f-input tb-find", placeholder: t("Search"), "aria-label": t("Search the rows") });
  const grid = h("div", { class: "tb-wrap" });
  const note = h("div", { class: "tb-note", role: "status" });
  const delBtn = h("button", { class: "btn small", disabled: true }, t("Delete…"));
  const chgBtn = h("button", { class: "btn small", disabled: true, title: t("Set fields of every row chosen at once") }, t("Change…"));
  const addBtn = h("button", { class: "btn small primary" }, t("Add row"));
  const csvOut = h("button", { class: "btn small" }, t("Export CSV…"));
  const csvIn = h("button", { class: "btn small" }, t("Import CSV…"));

  const reload = async () => {
    tb = await env.invoke("table_read", { plugin, key });
    view.picked = new Set([...view.picked].filter((id) => tb.rows.some((r) => r.id === id)));
    draw();
  };
  /** `merge`: each row of `put` names only the fields to change (a CSV's), not the whole row. */
  const write = async (put, remove = [], merge = false) => {
    const r = await env.invoke("table_write", { plugin, key, put, remove, ...(merge ? { merge } : {}) });
    await reload();
    return r;
  };

  function rowsShown() {
    const q = view.find.trim().toLowerCase();
    let rows = tb.rows;
    if (q) rows = rows.filter((r) => names.some((n) => shown(fields[n], r[n], lang).toLowerCase().includes(q)) || r.id.toLowerCase().includes(q));
    if (view.sort) {
      const f = view.sort;
      const cmp = (a, b) => {
        const x = a[f];
        const y = b[f];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), lang, { numeric: true });
        return view.desc ? -c : c;
      };
      rows = [...rows].sort(cmp);
    }
    return rows;
  }

  function draw() {
    const rows = rowsShown();
    const n = tb.rows.length;
    const num = n.toLocaleString(lang);
    count.textContent = tb.count ? text(tb.count, lang).replace("{n}", num) : n === 1 ? t("1 row") : t("{n} rows", { n: num });
    if (rows.length !== n) count.textContent += ` · ${t("{n} shown", { n: rows.length.toLocaleString(lang) })}`;
    delBtn.disabled = !tb.editable || !view.picked.size;
    delBtn.textContent = view.picked.size ? t("Delete {n}…", { n: view.picked.size }) : t("Delete…");
    chgBtn.disabled = !tb.editable || view.picked.size < 2;
    chgBtn.textContent = view.picked.size > 1 ? t("Change {n}…", { n: view.picked.size }) : t("Change…");
    const all = h("input", { type: "checkbox", "aria-label": t("Choose every row shown") });
    all.checked = rows.length > 0 && rows.every((r) => view.picked.has(r.id));
    all.onchange = () => {
      for (const r of rows) all.checked ? view.picked.add(r.id) : view.picked.delete(r.id);
      draw();
    };
    const head = h("tr", {}, tb.editable ? h("th", { class: "tb-pick" }, all) : "", ...names.map((f) => {
      const arrow = view.sort === f ? (view.desc ? " ↓" : " ↑") : "";
      const sort = view.sort === f ? (view.desc ? "descending" : "ascending") : "none";
      const cls = `tb-${fields[f].type === "number" ? "num" : "txt"}`;
      const th = h("th", { class: cls, tabindex: "0", role: "columnheader", "aria-sort": sort }, `${text(fields[f].label, lang) || f}${arrow}`);
      const by = () => {
        view.desc = view.sort === f ? !view.desc : false;
        view.sort = f;
        draw();
      };
      th.onclick = by;
      th.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), by());
      return th;
    }));
    const body = rows.slice(0, SHOWN).map((r) => {
      const pick = h("input", { type: "checkbox", "aria-label": t("Choose this row") });
      pick.checked = view.picked.has(r.id);
      pick.onclick = (e) => e.stopPropagation();
      pick.onchange = () => {
        pick.checked ? view.picked.add(r.id) : view.picked.delete(r.id);
        draw();
      };
      const tr = h("tr", { tabindex: "0", class: view.picked.has(r.id) ? "on" : "" }, tb.editable ? h("td", { class: "tb-pick" }, pick) : "",
        ...names.map((f) => h("td", { class: `tb-${fields[f].type === "number" ? "num" : "txt"}`, title: shown(fields[f], r[f], lang) }, shown(fields[f], r[f], lang))));
      tr.onclick = () => editRow(r);
      tr.onkeydown = (e) => e.key === "Enter" && editRow(r);
      return tr;
    });
    grid.replaceChildren(rows.length
      ? h("table", { class: "tb-table" }, h("thead", {}, head), h("tbody", {}, ...body))
      : h("p", { class: "m-text" }, n ? t("No row has that.") : t("No rows yet.")));
    note.textContent = rows.length > SHOWN
      ? t("The first {n} rows are shown: search to find others.", { n: SHOWN.toLocaleString(lang) })
      : tb.editable ? "" : t("This widget is not installed: its rows can be read and saved as CSV.");
  }

  /** A row in a form of the table's fields: saved whole, or deleted. `row` null: a new one. */
  function editRow(row) {
    const defaults = () => Object.fromEntries(names.filter((f) => fields[f].default !== undefined).map((f) => [f, fields[f].default]));
    let value = row ? Object.fromEntries(Object.entries(row).filter(([k]) => k !== "id")) : defaults();
    const err = h("p", { class: "f-msg tb-err", hidden: true, role: "alert" });
    const close = modal(row ? t("{table}: change a row", { table: name }) : t("{table}: add a row", { table: name }), (box, done) => {
      const form = renderForm(fields, value, (v) => (value = v), lang);
      const save = h("button", { class: "btn primary", disabled: !tb.editable }, t("Save"));
      const del = row && tb.editable ? h("button", { class: "btn danger" }, t("Delete")) : "";
      save.onclick = async () => {
        const clean = Object.fromEntries(Object.entries(value).filter(([, v]) => v != null && v !== ""));
        // Off while it writes: a second click made a second id, and the row was added twice.
        save.disabled = true;
        try {
          await write([{ id: row?.id || newId(), ...clean }]);
          done();
        } catch (e) {
          save.disabled = false;
          err.hidden = false;
          // "rows[0].qty: must be …": the field's own label.
          const m = /^rows\[\d+\]\.(\w+): (.*)$/.exec(e?.message || "");
          err.textContent = m ? `${text(fields[m[1]]?.label, lang) || m[1]}: ${m[2]}` : e?.message || String(e);
        }
      };
      if (del) {
        del.onclick = async () => {
          const q = t("Delete this row? This cannot be undone, except by restoring a backup.");
          if (!(await ask(q, [[t("Delete"), "danger", true], [t("Cancel"), "", false]]))) return;
          await write([], [row.id]);
          done();
        };
      }
      box.append(form.el, err, h("div", { class: "d-actions" }, del, h("span", { class: "tb-gap" }), h("button", { class: "btn", onclick: done }, t("Cancel")), save));
    });
    return close;
  }

  addBtn.onclick = () => editRow(null);
  // The rows chosen, changed at once: the fields filled in are set on each, the others stay.
  chgBtn.onclick = () => {
    const ids = [...view.picked];
    let value = {};
    const err = h("p", { class: "f-msg tb-err", hidden: true, role: "alert" });
    modal(t("{table}: change {n} rows", { table: name, n: ids.length }), (box, done) => {
      // Nothing required here: a field left empty is left as each row has it.
      const loose = Object.fromEntries(names.map((f) => [f, Object.assign({}, fields[f], { required: false, default: undefined })]));
      const form = renderForm(loose, value, (v) => (value = v), lang);
      const save = h("button", { class: "btn primary" }, t("Change {n} rows", { n: ids.length }));
      save.onclick = async () => {
        const set = Object.fromEntries(Object.entries(value).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length)));
        if (!Object.keys(set).length) return done();
        // The fields set here only, merged into each row as it is now: written as whole rows
        // from the table as it was read, a field another computer or the widget changed since
        // would be put back to what it was.
        try {
          await write(ids.map((id) => ({ id, ...set })), [], true);
          done();
        } catch (e) {
          err.hidden = false;
          err.textContent = e?.message || String(e);
        }
      };
      box.append(h("p", { class: "m-text" }, t("Only the fields you fill in change; the others stay as each row has them.")), form.el, err,
        h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: done }, t("Cancel")), save));
    });
  };
  delBtn.onclick = async () => {
    const ids = [...view.picked];
    if (!ids.length) return;
    const q = ids.length === 1
      ? t("Delete 1 row of {table}? This cannot be undone, except by restoring a backup.", { table: name })
      : t("Delete {n} rows of {table}? This cannot be undone, except by restoring a backup.", { n: ids.length, table: name });
    if (!(await ask(q, [[t("Delete"), "danger", true], [t("Cancel"), "", false]]))) return;
    try {
      await write([], ids);
      view.picked.clear();
      draw();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  };
  csvOut.onclick = async () => {
    try {
      const path = await env.invoke("table_csv_save", { name, csv: toCsv(fields, rowsShown()) });
      if (path) env.notify(t("Saved {n} rows to {path}", { n: rowsShown().length.toLocaleString(lang), path }));
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  };
  csvIn.onclick = async () => {
    let csv;
    try {
      csv = await env.invoke("table_csv_pick");
    } catch (e) {
      return env.notify(e?.message || String(e));
    }
    if (csv == null) return;
    const r = rowsFromCsv(fields, csv, { have: new Set(tb.rows.map((x) => x.id)), newId, lang });
    const added = r.added.toLocaleString(lang);
    const changed = r.changed.toLocaleString(lang);
    const cols = r.ignored.join(", ");
    const said = [
      r.added === 1 ? t("1 row to add, {changed} to change.", { changed }) : t("{added} rows to add, {changed} to change.", { added, changed }),
      !r.ignored.length ? "" : r.ignored.length === 1
        ? t("Left out: the column {cols}, not a field of this table.", { cols })
        : t("Left out: the columns {cols}, not a field of this table.", { cols }),
    ].filter(Boolean).join(" ");
    if (r.problems.length) {
      const list = r.problems.slice(0, 8).map((p) => t("Line {line}: {message}", { line: p.line, message: p.message })).join("\n");
      const more = r.problems.length > 8 ? `\n${t("…and {n} more.", { n: r.problems.length - 8 })}` : "";
      return void ask(`${t("Nothing was imported: fix these in the file, then import it again.")}\n\n${list}${more}`, [[t("OK"), "primary", true]]);
    }
    if (!(await ask(`${t("Import from the CSV?")} ${said}`, [[t("Import"), "primary", true], [t("Cancel"), "", false]]))) return;
    try {
      // A row there already takes only the file's columns: the fields it has no column for stay.
      await write(r.rows, [], true);
      env.notify(t("Imported {n} rows into {table}", { n: r.rows.length.toLocaleString(lang), table: name }));
    } catch (e) {
      void ask(t("Nothing was imported: {error}", { error: e?.message || e }), [[t("OK"), "primary", true]]);
    }
  };
  find.oninput = () => {
    view.find = find.value;
    draw();
  };

  modal(name, (body) => {
    body.closest(".modal")?.classList.add("tb-modal");
    body.classList.add("tb-body");
    body.append(
      h("div", { class: "tb-bar" }, count, find, h("span", { class: "tb-gap" }), tb.editable ? chgBtn : "", tb.editable ? delBtn : "", tb.editable ? csvIn : "", csvOut, tb.editable ? addBtn : ""),
      grid,
      note,
    );
    draw();
  });
}
