// A code shown once in Settings › Sync (docs/sync.md §10): a recovery key, a folder group's code,
// an invite. The first two are the one way back in when every computer is lost and Glyx cannot
// show them again, so their dialog stays until the person types back the last 4 characters:
// proof they have it somewhere, not only on this screen.

import { modal } from "./dialog.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

/** A code as it is compared: letters and digits only, in upper case. */
const bare = (s) => String(s ?? "").replace(/[\s-]/g, "").toUpperCase();

/** Whether `typed` is the last 4 characters of `code` (case, dashes and spaces aside), or all of it. */
export function lastFourMatch(code, typed) {
  const c = bare(code);
  const was = bare(typed);
  return c.length >= 4 && (was === c.slice(-4) || was === c);
}

/** What the dialog says under the field when what was typed is not the end of the code. */
export const retypeProblem = (typed) => (bare(typed) ? t("That is not how it ends. Look again at the last 4 characters above (dashes don't count).")
  : t("Type its last 4 characters first."));

/**
 * Shows a code to copy down, in large letters; resolves once the dialog is gone. With `retype`,
 * it cannot be closed (✕, Esc, a click outside) until the code's last 4 characters are typed.
 */
export function showCode(title, lines, code, { retype = false } = {}) {
  return new Promise((resolve) => {
    let typedBack = !retype;
    const problem = h("p", { class: "m-text sync-retype-problem", role: "alert" });
    modal(title, (body, shut) => {
      const text = [...lines.map((l) => h("p", { class: "m-text" }, l)), h("p", { class: "sync-code", tabindex: "0" }, code)];
      if (!retype) {
        body.append(...text, h("div", { class: "d-actions" }, h("button", { class: "btn primary", onclick: () => shut() }, t("I have it"))));
        return;
      }
      const input = h("input", { class: "f-input sync-retype", type: "text", autocomplete: "off", spellcheck: "false", maxlength: "40",
        placeholder: t("Last 4 characters"), "aria-label": t("The last 4 characters of the code") });
      input.addEventListener("input", () => (problem.textContent = ""));
      const check = (e) => {
        e.preventDefault();
        if (!lastFourMatch(code, input.value)) {
          problem.textContent = retypeProblem(input.value);
          input.select?.();
          return;
        }
        typedBack = true;
        shut();
      };
      body.append(...text, h("form", { class: "pin-form", onsubmit: check },
        h("p", { class: "m-text" }, t("To be sure you have it, type its last 4 characters:")), input, problem,
        h("div", { class: "d-actions" }, h("button", { class: "btn primary", type: "submit" }, t("Continue")))));
      setTimeout(() => input.focus?.());
    }, () => resolve(), () => {
      if (typedBack) return false;
      problem.textContent = t("Type its last 4 characters to close this: Glyx cannot show it again.");
      return true;
    });
  });
}
