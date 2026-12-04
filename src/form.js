// Form generated from a plugin's `config` schema (docs/settings.md §4). Shared by the in-app
// settings drawer and the web configurator, so it depends on nothing but the DOM and text.js
// (labels in the user's language; three functions with no imports, served beside this file).
//
// renderForm(schema, value, onChange, lang, secrets, packs) -> { el, setErrors(map) }
//   value     the user's options as written in glyx.yml (not merged with defaults)
//   onChange  called with a new value object; options equal to their default are left out,
//             so the file only keeps what the user changed
//   secrets   in the app only: { saved: [keys], pending: {key: value | null}, change(key, v) }.
//             Secret fields never go into `value`; `change` gets a new value, null to remove
//             the saved one, or undefined to leave it as it is (docs/settings.md §6). A secret
//             in a list row goes into `value` as a reference, "${secret:<id>}", and its key
//             here is "<list>/<id>"
//   packs     in the app only: (key, value) -> a note such as "1.2 MB download" for a value of an
//             option marked `"packs": true` whose pack is not on this computer (docs/packs.md)
//   suggest   in the app only, for a text option with `"suggest"` (docs/settings.md §4.2):
//             { find(key, spec, text) -> Promise<[{ label, detail?, set: { option: value } }]>,
//               linked(key, spec) -> [options a pick fills, which typing by hand empties] }.
//             The form asks as the user types and shows what comes back under the field; picking
//             one sets every option of its `set`. Without it the field is plain text.

import { text, equal } from "./text.js";

let uid = 0;

// The form's own words, in the user's language as manifests give theirs (text()): the web
// configurator loads this file with text.js alone, so not through the shell's i18n.js.
const WORDS = {
  showAdvanced: { en: "Show advanced", vi: "Hiện nâng cao" },
  hideAdvanced: { en: "Hide advanced", vi: "Ẩn nâng cao" },
  noOptions: { en: "This widget has no options.", vi: "Widget này không có tuỳ chọn." },
  required: { en: "Required", vi: "Bắt buộc" },
  notSupported: { en: "Not supported here.", vi: "Không hỗ trợ ở đây." },
  durationHint: { en: "e.g. 30s, 5m, 1h", vi: "ví dụ 30s, 5m, 1h" },
  timezoneHint: { en: "e.g. Asia/Tokyo", vi: "ví dụ Asia/Ho_Chi_Minh" },
  fromEnv: { en: "From the environment variable {name} (set in glyx.yml).", vi: "Lấy từ biến môi trường {name} (đặt trong glyx.yml)." },
  inApp: {
    en: "Enter this in the Glyx app. It is kept in Windows Credential Manager, never in glyx.yml.",
    vi: "Nhập giá trị này trong ứng dụng Glyx. Nó được giữ trong Windows Credential Manager, không bao giờ nằm trong glyx.yml.",
  },
  removedOnSave: { en: "Removed when you save.", vi: "Sẽ bị gỡ khi bạn lưu." },
  undo: { en: "Undo", vi: "Hoàn tác" },
  savedInManager: { en: "Saved in Windows Credential Manager", vi: "Đã lưu trong Windows Credential Manager" },
  change: { en: "Change", vi: "Đổi" },
  remove: { en: "Remove", vi: "Gỡ" },
  cancel: { en: "Cancel", vi: "Huỷ" },
  newValue: { en: "New value", vi: "Giá trị mới" },
  insteadOfFile: { en: "Enter it here instead of in glyx.yml", vi: "Nhập ở đây thay vì trong glyx.yml" },
  notSet: { en: "Not set", vi: "Chưa đặt" },
  addUrl: { en: "Add URL", vi: "Thêm URL" },
  add: { en: "Add", vi: "Thêm" },
  newItem: { en: "New item, not filled in", vi: "Mục mới, chưa điền" },
  dragToReorder: { en: "Drag to reorder", vi: "Kéo để sắp xếp lại" },
  moveItem: { en: "Move item {n} with the arrow keys", vi: "Di chuyển mục {n} bằng các phím mũi tên" },
};
/** One of WORDS in `lang`, `{name}` in it filled from `vars`. */
const say = (key, lang = navigator.language, vars = {}) => text(WORDS[key], lang).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

export function renderForm(schema, value, onChange, lang = navigator.language, secrets = null, packs = null, suggest = null) {
  let current = clone(value && typeof value === "object" && !Array.isArray(value) ? value : {});
  const fields = new Map();
  const el = h("div", { class: "form" });
  const advanced = h("div", { class: "f-advanced", hidden: true });

  const groups = new Map();
  for (const [key, spec] of Object.entries(schema || {})) {
    // Kept only so old files still work; the value stays in `current` untouched.
    if (spec.deprecated) continue;
    const field = renderField(key, spec);
    fields.set(key, field);
    const target = spec.advanced ? advanced : el;
    if (spec.group) {
      // Keyed by its English text: a group given as { en, vi } on each field is still one group.
      const gk = text(spec.group, "en");
      let g = groups.get(gk);
      if (!g) {
        g = h("fieldset", { class: "f-group" }, h("legend", {}, text(spec.group, lang)));
        groups.set(gk, g);
        target.append(g);
      }
      g.append(field.row);
    } else {
      target.append(field.row);
    }
  }
  if (advanced.childElementCount) {
    const toggle = h("button", { type: "button", class: "f-more" }, say("showAdvanced", lang));
    toggle.onclick = () => {
      advanced.hidden = !advanced.hidden;
      toggle.textContent = say(advanced.hidden ? "showAdvanced" : "hideAdvanced", lang);
    };
    el.append(toggle, advanced);
  }
  if (!fields.size) el.append(h("p", { class: "f-empty" }, say("noOptions", lang)));
  updateVisibility();

  function renderField(key, spec) {
    // A value whose pack is not here says what choosing it downloads.
    if (spec.packs && packs && Array.isArray(spec.values)) {
      const labels = { ...(spec.labels || {}) };
      for (const v of spec.values) {
        const note = packs(key, v);
        if (note) labels[v] = `${text(labels[v], lang) || String(v)} · ${note}`;
      }
      spec = { ...spec, labels };
    }
    const msg = h("div", { class: "f-msg", hidden: true });
    const label = h("label", { class: "f-label" }, text(spec.label, lang) || key);
    if (spec.required) label.append(h("span", { class: "f-req", title: say("required", lang) }, " *"));
    const control = spec.type === "secret"
      ? renderSecret(key, current[key], secrets, () => set(key, spec, undefined), lang)
      : spec.type === "list"
        ? renderList(spec, Array.isArray(effective(key, spec)) ? effective(key, spec) : [], (v) => set(key, spec, v), lang, { list: key, secrets })
        : renderControl(spec, effective(key, spec), (v) => set(key, spec, v), lang);
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) {
      control.id = `f-${++uid}`;
      label.htmlFor = control.id;
    } else {
      control.setAttribute("role", control.getAttribute("role") || "group");
      control.setAttribute("aria-label", label.textContent.replace(/ \*$/, ""));
    }
    const shown = spec.suggest && suggest && control.tagName === "INPUT" ? suggesting(control, key, spec) : control;
    // A switch, a number or a few choices sits on its label's line; text and lists go below it.
    const inline = spec.type === "boolean" || spec.type === "number" || (spec.type === "enum" && (spec.values || []).length <= 4);
    const row = h("div", { class: `f-row${inline ? " f-inline" : ""}`, "data-key": key }, label, shown);
    if (spec.description) row.append(h("div", { class: "f-desc" }, text(spec.description, lang)));
    row.append(msg);
    return { row, msg };
  }

  function effective(key, spec) {
    return key in current ? current[key] : spec.default;
  }

  /** Draws option `key` again, as it now is (after a pick set it). */
  function redraw(key) {
    const old = fields.get(key);
    if (!old || !schema[key]) return;
    const f = renderField(key, schema[key]);
    f.row.hidden = old.row.hidden;
    old.row.replaceWith(f.row);
    fields.set(key, f);
  }

  /**
   * `input` with suggestions under it as the user types (`suggest`): a combobox, its list a
   * listbox, picked with the mouse or with the arrows and Enter. Typing by hand empties the
   * options a pick fills (they belonged to the place picked before).
   */
  function suggesting(input, key, spec) {
    const list = h("div", { class: "f-sugg", role: "listbox", id: `f-${++uid}`, hidden: true });
    const box = h("div", { class: "f-suggest" }, input, list);
    Object.assign(input, { autocomplete: "off" });
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "false");
    let items = [];
    let active = -1;
    let asked = 0;
    let timer = 0;

    const close = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      items = [];
      active = -1;
    };
    const mark = (i) => {
      active = i;
      [...list.children].forEach((el, k) => el.setAttribute("aria-selected", String(k === i)));
      const el = list.children[i];
      if (el) {
        input.setAttribute("aria-activedescendant", el.id);
        el.scrollIntoView({ block: "nearest" });
      }
    };
    const pick = (item) => {
      for (const [k, v] of Object.entries(item.set || {})) {
        if (k === key) {
          input.value = v ?? "";
          set(k, spec, v);
        } else if (schema[k]) {
          set(k, schema[k], v);
          redraw(k);
        }
      }
      close();
    };
    const show = (found) => {
      items = found;
      list.replaceChildren(...found.map((item, i) => {
        const el = h("div", { class: "f-sugg-item", role: "option", id: `${list.id}-${i}`, "aria-selected": "false" },
          h("b", {}, item.label), item.detail ? h("span", {}, item.detail) : "");
        // Before the input's blur, so the pick is not lost when the list closes.
        el.onmousedown = (e) => e.preventDefault();
        el.onclick = () => pick(item);
        el.onmousemove = () => active !== i && mark(i);
        return el;
      }));
      list.hidden = !found.length;
      input.setAttribute("aria-expanded", String(!!found.length));
      active = -1;
    };

    input.addEventListener("input", () => {
      for (const k of suggest.linked?.(key, spec) || []) {
        if (k in current && schema[k]) {
          set(k, schema[k], undefined);
          redraw(k);
        }
      }
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) return close();
      timer = setTimeout(() => {
        const n = ++asked;
        Promise.resolve(suggest.find(key, spec, q)).then((found) => n === asked && document.activeElement === input && show(Array.isArray(found) ? found : []), () => n === asked && close());
      }, 250);
    });
    input.addEventListener("keydown", (e) => {
      if (list.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = items.length;
        mark(e.key === "ArrowDown" ? (active + 1) % n : (active - 1 + n) % n);
      } else if (e.key === "Enter" && active >= 0) {
        e.preventDefault();
        pick(items[active]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    input.addEventListener("blur", () => {
      asked++;
      close();
    });
    return box;
  }

  function set(key, spec, v) {
    if (v === undefined || (spec.default !== undefined && equal(v, spec.default)) || (spec.default === undefined && isBlank(v))) {
      delete current[key];
    } else {
      current[key] = v;
    }
    updateVisibility();
    onChange(clone(current));
  }

  function updateVisibility() {
    for (const [key, spec] of Object.entries(schema || {})) {
      if (!spec.when || !fields.has(key)) continue;
      // An array means "any of these", unless the field itself holds a list.
      const show = Object.entries(spec.when).every(([k, want]) => {
        const v = effective(k, schema[k] || {});
        return Array.isArray(want) && !Array.isArray(v) ? want.some((w) => equal(v, w)) : equal(v, want);
      });
      fields.get(key).row.hidden = !show;
    }
  }

  return {
    el,
    /** Shows host errors, keyed by top-level option name. */
    setErrors(byKey) {
      for (const [key, f] of fields) {
        const m = byKey[key];
        f.msg.hidden = !m;
        f.msg.textContent = m || "";
        f.row.classList.toggle("bad", !!m);
      }
    },
  };
}

function renderControl(spec, value, change, lang, compact = false) {
  switch (spec.type) {
    case "boolean": {
      const input = h("input", { type: "checkbox", class: "f-switch" });
      input.checked = !!value;
      input.onchange = () => change(input.checked);
      return input;
    }
    case "number": {
      const input = h("input", { type: "number", class: "f-input", min: spec.min, max: spec.max, step: spec.step ?? "any" });
      input.value = value ?? "";
      input.oninput = () => change(input.value === "" ? undefined : Number(input.value));
      return spec.unit ? h("div", { class: "f-unit" }, input, h("span", {}, spec.unit)) : input;
    }
    case "date": {
      // A day as YYYY-MM-DD (a table's field, docs/data-tables.md §4); empty is no value.
      const input = h("input", { type: "date", class: "f-input", min: spec.min, max: spec.max });
      input.value = value ?? "";
      input.onchange = () => change(input.value || undefined);
      return input;
    }
    case "enum": {
      // A value in `retired` is still valid in a file (it was once offered) but no longer offered.
      const values = (spec.values || []).filter((v) => v === value || !spec.retired?.includes(v));
      const labels = spec.labels || {};
      if (values.length <= 4 && !compact) {
        const seg = h("div", { class: "f-seg", role: "radiogroup" });
        for (const v of values) {
          const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value) }, text(labels[v], lang) || String(v));
          b.onclick = () => {
            for (const x of seg.children) x.setAttribute("aria-checked", String(x === b));
            change(v);
          };
          seg.append(b);
        }
        return seg;
      }
      const sel = h("select", { class: "f-input" }, ...values.map((v) => h("option", { value: String(v) }, text(labels[v], lang) || String(v))));
      sel.value = String(value ?? "");
      sel.onchange = () => change(values.find((v) => String(v) === sel.value));
      return sel;
    }
    case "enum[]": {
      const chosen = new Set(Array.isArray(value) ? value : []);
      const box = h("div", { class: "f-checks" });
      for (const v of spec.values || []) {
        const input = h("input", { type: "checkbox" });
        input.checked = chosen.has(v);
        input.onchange = () => {
          input.checked ? chosen.add(v) : chosen.delete(v);
          change((spec.values || []).filter((x) => chosen.has(x)));
        };
        box.append(h("label", {}, input, " ", text((spec.labels || {})[v], lang) || String(v)));
      }
      return box;
    }
    case "string[]":
    case "url[]":
      return renderStrings(spec, Array.isArray(value) ? value : [], change, lang);
    case "list":
      return renderList(spec, Array.isArray(value) ? value : [], change, lang);
    case "color": {
      const picker = h("input", { type: "color", class: "f-color" });
      const input = h("input", { type: "text", class: "f-input", placeholder: "#7aa2f7" });
      picker.value = /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#000000";
      input.value = value ?? "";
      picker.oninput = () => { input.value = picker.value; change(picker.value); };
      input.oninput = () => { if (/^#[0-9a-f]{6}$/i.test(input.value)) picker.value = input.value; change(input.value || undefined); };
      return h("div", { class: "f-unit" }, picker, input);
    }
    case "secret":
      // Only reached inside a list nested in a list, which the host does not allow for secrets.
      return h("div", { class: "f-desc" }, say("notSupported", lang));
    default: {
      // string, url, duration, timezone
      const multiline = spec.type === "string" && spec.multiline;
      const input = h(multiline ? "textarea" : "input", {
        class: "f-input",
        type: multiline ? null : spec.type === "url" ? "url" : "text",
        placeholder: spec.placeholder ?? (spec.type === "duration" ? say("durationHint", lang) : spec.type === "timezone" ? say("timezoneHint", lang) : null),
        maxlength: spec.maxLength,
        spellcheck: "false",
      });
      input.value = value ?? "";
      input.oninput = () => change(input.value === "" ? undefined : input.value);
      return input;
    }
  }
}

/**
 * A token or key: saved in Windows Credential Manager by the app, never written to glyx.yml and
 * never shown again. `raw` is what glyx.yml has for it: `${env:NAME}`, or a value typed in by
 * hand, which the host refuses; entering a secret here removes that value from the file.
 */
function renderSecret(key, raw, secrets, dropRaw, lang) {
  const env = typeof raw === "string" && /^\$\{env:(\w+)\}$/.exec(raw);
  if (env) return h("div", { class: "f-desc" }, say("fromEnv", lang, { name: env[1] }));
  if (!secrets) return h("div", { class: "f-desc" }, say("inApp", lang));
  const box = h("div", { class: "f-secret" });
  const saved = secrets.saved.includes(key);
  let editing = false;
  const draw = () => {
    const pending = secrets.pending[key];
    if (saved && pending === null) {
      box.replaceChildren(h("span", { class: "f-desc" }, say("removedOnSave", lang)),
        h("button", { type: "button", class: "btn small", onclick: () => { secrets.change(key, undefined); draw(); } }, say("undo", lang)));
    } else if (saved && !editing && pending === undefined) {
      box.replaceChildren(h("span", { class: "f-dots", title: say("savedInManager", lang) }, "••••••••"),
        h("button", { type: "button", class: "btn small", onclick: () => { editing = true; draw(); box.querySelector("input")?.focus(); } }, say("change", lang)),
        h("button", { type: "button", class: "btn small", onclick: () => { secrets.change(key, null); draw(); } }, say("remove", lang)));
    } else {
      const input = h("input", { type: "password", class: "f-input", autocomplete: "off", spellcheck: "false",
        placeholder: say(saved ? "newValue" : raw != null ? "insteadOfFile" : "notSet", lang) });
      input.value = pending ?? "";
      input.oninput = () => {
        secrets.change(key, input.value.trim() ? input.value : undefined);
        if (raw != null) dropRaw();
      };
      const cancel = saved && h("button", { type: "button", class: "btn small", onclick: () => { editing = false; secrets.change(key, undefined); draw(); } }, say("cancel", lang));
      box.replaceChildren(input, cancel || "");
    }
  };
  draw();
  return box;
}

const REF = /^\$\{secret:([a-z0-9]{6,32})\}$/;

/** A new id for a row secret's reference: 12 lowercase letters and digits. */
function newRef() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

/**
 * A secret in a list row (docs/settings.md §6.2): the row keeps "${secret:<id>}", made when a value
 * is first typed, and the value goes to Credential Manager under "<list>/<id>" when the drawer is
 * saved, so it stays with its row however the rows move. `changed` saves the row.
 */
function renderRowSecret(item, k, ctx, changed) {
  const env = typeof item[k] === "string" && /^\$\{env:(\w+)\}$/.exec(item[k]);
  if (env) return h("div", { class: "f-desc" }, say("fromEnv", ctx?.lang, { name: env[1] }));
  if (!ctx?.secrets) return h("div", { class: "f-desc" }, say("inApp", ctx?.lang));
  const { secrets, list, lang } = ctx;
  const refOf = () => (typeof item[k] === "string" && REF.exec(item[k])?.[1]) || null;
  const keyOf = (id) => `${list}/${id}`;
  // Typed into glyx.yml by hand, which the host refuses: entering it here replaces it.
  const typed = item[k] != null && !refOf();
  const box = h("div", { class: "f-secret" });
  let editing = false;
  let removed = null;
  const draw = () => {
    const id = refOf();
    const saved = !!id && secrets.saved.includes(keyOf(id));
    const pending = id ? secrets.pending[keyOf(id)] : undefined;
    if (removed) {
      box.replaceChildren(h("span", { class: "f-desc" }, say("removedOnSave", lang)),
        h("button", { type: "button", class: "btn small", onclick: () => {
          item[k] = `\${secret:${removed}}`;
          secrets.change(keyOf(removed), undefined);
          removed = null;
          changed();
          draw();
        } }, say("undo", lang)));
    } else if (saved && !editing && pending === undefined) {
      box.replaceChildren(h("span", { class: "f-dots", title: say("savedInManager", lang) }, "••••••••"),
        h("button", { type: "button", class: "btn small", onclick: () => { editing = true; draw(); box.querySelector("input")?.focus(); } }, say("change", lang)),
        h("button", { type: "button", class: "btn small", onclick: () => {
          removed = id;
          secrets.change(keyOf(id), null);
          delete item[k];
          changed();
          draw();
        } }, say("remove", lang)));
    } else {
      const input = h("input", { type: "password", class: "f-input", autocomplete: "off", spellcheck: "false",
        placeholder: say(saved ? "newValue" : typed ? "insteadOfFile" : "notSet", lang) });
      input.value = pending ?? "";
      input.oninput = () => {
        const value = input.value.trim();
        let ref = refOf();
        if (value && !ref) {
          ref = newRef();
          item[k] = `\${secret:${ref}}`;
          changed();
        }
        if (!ref) return;
        if (value) return secrets.change(keyOf(ref), value);
        secrets.change(keyOf(ref), undefined);
        // A reference with nothing saved behind it would only make the widget ask again.
        if (!saved) {
          delete item[k];
          changed();
        }
      };
      const cancel = saved && h("button", { type: "button", class: "btn small", onclick: () => { editing = false; secrets.change(keyOf(id), undefined); draw(); } }, say("cancel", lang));
      box.replaceChildren(input, cancel || "");
    }
  };
  draw();
  return box;
}

/** A row leaving the list takes its saved secrets with it, and drops those typed but not saved. */
function dropRowSecrets(item, fields, ctx) {
  if (!ctx?.secrets) return;
  for (const [k, f] of fields) {
    const id = f.type === "secret" && typeof item[k] === "string" && REF.exec(item[k])?.[1];
    if (!id) continue;
    const key = `${ctx.list}/${id}`;
    ctx.secrets.change(key, ctx.secrets.saved.includes(key) ? null : undefined);
  }
}

/** Editable list of strings or URLs: one input per line, dragged by its grip to reorder, add at the end. */
function renderStrings(spec, initial, change, lang) {
  const items = [...initial];
  const box = h("div", { class: "f-list" });
  const rows = h("div", { class: "f-rows" });
  const emit = () => change(items.filter((s) => s !== ""));
  const draw = () => {
    rows.replaceChildren(...items.map((s, i) => {
      const input = h("input", { class: "f-input", type: spec.type === "url[]" ? "url" : "text", spellcheck: "false" });
      input.value = s;
      input.oninput = () => { items[i] = input.value; emit(); };
      return h("div", { class: "f-item", "data-i": i }, grip(items, i, rows, draw, emit, lang), input, removeButton(items, i, draw, emit, null, lang));
    }));
  };
  draw();
  box.append(rows, addButton(say(spec.type === "url[]" ? "addUrl" : "add", lang), () => {
    if (spec.maxItems && items.length >= spec.maxItems) return;
    items.push("");
    draw();
    rows.querySelectorAll("input")[items.length - 1]?.focus();
  }));
  return box;
}

// Field types short enough to share one line with two others in a list row.
const SHORT = new Set(["string", "url", "number", "enum", "boolean", "timezone", "duration", "color"]);

/**
 * List of objects. Up to three short fields per item: one line each under column names, like a
 * table. More: a summary line each that opens into the item's fields.
 */
function renderList(spec, initial, change, lang, ctx = null) {
  const items = initial.map((x) => (x && typeof x === "object" ? clone(x) : {}));
  const fields = Object.entries(spec.item || {});
  const table = fields.length <= 3 && fields.every(([, f]) => SHORT.has(f.type) && !f.multiline);
  // A label may carry examples in brackets: the column shows the name, the examples go under the list.
  const names = fields.map(([k, f]) => {
    const full = text(f.label, lang) || k;
    const m = /^(.+?)\s*\((.+)\)$/.exec(full);
    return { full, short: m ? m[1] : full, hint: m ? m[2] : "" };
  });
  const box = h("div", { class: `f-list${table ? " f-table" : ""}` });
  const rows = h("div", { class: "f-rows" });
  const emit = () => change(items.map(clone));
  // Items opened in the summary view, by object, so they stay open when the order changes.
  const opened = new Set();
  let summaries = [];
  if (table) {
    box.style.setProperty("--cols", fields.map(([, f]) =>
      f.type === "boolean" ? "40px" : f.type === "enum" ? "88px" : f.type === "number" ? "76px" : "minmax(0,1fr)").join(" "));
  }
  const summary = (item) => {
    const shown = fields.filter(([k, f]) => !["boolean", "enum", "secret"].includes(f.type) && item[k] != null && item[k] !== "").slice(0, 2).map(([k]) => String(item[k]));
    // A secret never shows, not even its reference.
    if (!shown.length && fields.some(([k, f]) => f.type === "secret" && item[k] != null)) shown.push("••••••••");
    return shown.length ? [h("b", {}, shown[0]), shown[1] ? h("span", {}, shown[1]) : ""] : [h("span", {}, say("newItem", lang))];
  };
  const cell = (item, j, i) => {
    const [k, sub] = fields[j];
    if (sub.type === "secret") return renderRowSecret(item, k, ctx && { ...ctx, lang }, () => { summaries[i]?.replaceChildren(...summary(item)); emit(); });
    const control = renderControl(sub, item[k] ?? sub.default, (v) => {
      if (v === undefined || isBlank(v)) delete item[k];
      else item[k] = v;
      summaries[i]?.replaceChildren(...summary(item));
      emit();
    }, lang, table);
    control.setAttribute?.("aria-label", names[j].full);
    if (table && (control.placeholder === "" || control.placeholder == null)) control.placeholder = names[j].short;
    return control;
  };
  const draw = () => {
    summaries = [];
    rows.replaceChildren(...items.map((item, i) => {
      const cells = fields.map((_, j) => cell(item, j, i));
      const drop = () => dropRowSecrets(item, fields, ctx);
      if (table) return h("div", { class: "f-item", "data-i": i }, grip(items, i, rows, draw, emit, lang), ...cells, removeButton(items, i, draw, emit, drop, lang));
      const open = opened.has(item);
      const label = h("span", { class: "f-sum-text" }, ...summary(item));
      summaries[i] = label;
      const toggle = h("button", {
        type: "button", class: "f-sum", "aria-expanded": String(open),
        onclick: () => { open ? opened.delete(item) : opened.add(item); draw(); },
      }, label, chevron());
      return h("div", { class: `f-item f-obj${open ? " open" : ""}`, "data-i": i },
        h("div", { class: "f-obj-head" }, grip(items, i, rows, draw, emit, lang), toggle, removeButton(items, i, draw, emit, drop, lang)),
        open ? h("div", { class: "f-cells" }, ...cells.map((c, j) => h("label", { class: "f-cell" }, h("span", {}, names[j].short), c))) : "");
    }));
  };
  draw();
  const hints = names.filter((n) => n.hint).map((n) => `${n.short}: ${n.hint}`);
  box.append(
    table && fields.length > 1 ? h("div", { class: "f-item f-th", "aria-hidden": "true" }, h("span", {}), ...names.map((n) => h("span", { title: n.full }, n.short)), h("span", {})) : "",
    rows,
    addButton(say("add", lang), () => {
      const item = {};
      items.push(item);
      opened.add(item);
      draw();
      rows.lastElementChild?.querySelector("input,select")?.focus();
    }),
    hints.length ? h("div", { class: "f-desc" }, hints.join(" · ")) : "",
  );
  return box;
}

/**
 * The handle that reorders a list: drag it up or down, or focus it and press the arrow keys.
 * While dragging, the row moves in the page; the new order is applied when the pointer is let go.
 */
function grip(items, i, rows, draw, emit, lang) {
  const move = (to) => {
    if (to < 0 || to >= items.length) return;
    items.splice(to, 0, ...items.splice(i, 1));
    draw();
    emit();
    rows.children[to]?.querySelector(".f-grip")?.focus();
  };
  const b = h("button", { type: "button", class: "f-grip", title: say("dragToReorder", lang), "aria-label": say("moveItem", lang, { n: i + 1 }) }, "⠿");
  b.onkeydown = (e) => {
    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (d) (e.preventDefault(), move(i + d));
  };
  b.onpointerdown = (e) => {
    if (e.button !== 0 || items.length < 2) return;
    e.preventDefault();
    const row = b.closest(".f-item");
    row.classList.add("dragging");
    document.body.classList.add("pointer-dragging");
    const onMove = (ev) => {
      // Past the middle of the row above or below, the dragged row takes its place.
      const prev = row.previousElementSibling;
      const next = row.nextElementSibling;
      if (prev && ev.clientY < prev.getBoundingClientRect().top + prev.offsetHeight / 2) rows.insertBefore(row, prev);
      else if (next && ev.clientY > next.getBoundingClientRect().top + next.offsetHeight / 2) rows.insertBefore(next, row);
    };
    const onUp = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
      document.body.classList.remove("pointer-dragging");
      row.classList.remove("dragging");
      const order = [...rows.children].map((r) => Number(r.dataset.i));
      if (order.every((n, j) => n === j)) return;
      items.splice(0, items.length, ...order.map((n) => items[n]));
      draw();
      emit();
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);
  };
  return b;
}

function removeButton(items, i, draw, emit, before, lang) {
  const label = say("remove", lang);
  return h("button", { type: "button", class: "f-btn", title: label, "aria-label": label, onclick: () => { before?.(); items.splice(i, 1); draw(); emit(); } }, "✕");
}

function addButton(label, onclick) {
  return h("button", { type: "button", class: "f-add", onclick }, `+ ${label}`);
}

function chevron() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "f-chev");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M7 10l5 5 5-5");
  svg.append(path);
  return svg;
}

function isBlank(v) {
  return v === "" || (Array.isArray(v) && v.length === 0);
}

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children);
  return el;
}
