// How a card words the error of a widget that still shows older data, and the time that data is
// from: one copy for the dashboard's cards (main.js setStatus) and the Widget lab's (lab.js).

import { t } from "./i18n.js";

/**
 * Why a check for updates failed, in words: the updater's own message when the update server
 * could not be reached or answered with no release ("Could not fetch a valid release JSON from
 * the remote") says nothing a user can act on.
 */
export function updateErrorText(error) {
  const e = String(error || "");
  return !e || /release JSON|error sending request|dns|connect|timed? ?out|network/i.test(e) ? t("the update server could not be reached. Try again later.") : e;
}

/** "14:05", or "3 Nov, 14:05" for data from another day, in language `locale`. */
export function timeOf(at, locale) {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(locale, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * The error line of a widget: `message`, and when `at` is given (the host says when the data
 * still shown is from, docs/widget-data.md §4.2) that time after it.
 */
export function errorText(message, at, locale) {
  const what = String(message || t("Error")).replace(/[.\s]+$/, "");
  return at ? t("{message}. Showing the data of {time}", { message: what, time: timeOf(at, locale) }) : message || t("Error");
}
