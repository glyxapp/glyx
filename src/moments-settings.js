// Settings › Moments (docs/moments.md §6): the moments of the day, one card each. A page of
// app-settings.js (its `ctx`: { draft, cfg, build, group, select }), saved with the panel's
// Save. With two profiles or more, a moment opens one (docs/profiles.md §5).

import { h } from "./dom.js";
import { SKINS } from "./themes/index.js";
import { activeMoment, sortMoments, minuteOf } from "./moments.js";
import { pagesIn, profileName } from "./profiles.js";
import { dash } from "./dash-state.js";
import { t } from "./i18n.js";

/**
 * Settings › Moments (docs/moments.md §6): one card per moment, its time, name and days, then
 * the page it opens and the theme it brings. Kept in the order of the day.
 */
export function momentsPage(ctx) {
  const { draft, cfg, build, group, select } = ctx;
  // This computer's Windows name, which tells another computer's profiles apart (docs/profiles.md §4.3).
  const computer = dash.layout?.computer || "";
  const list = draft.moments;
  const pages = (cfg.pages || []).map((p) => p.name);
  const profiles = cfg.profiles || [];
  const known = (id) => profiles.some((p) => p.id === id);
  /** The names of the pages a moment can open: its profile's, or every page. */
  const pagesOf = (m) => (known(m.profile) ? pagesIn(cfg, m.profile).map((i) => pages[i]) : pages);
  const now = activeMoment(list);
  const redraw = (fn) => () => { fn(); build(); };
  const setTheme = (m, key, v) => {
    m.theme = { ...m.theme };
    if (v) m.theme[key] = v;
    else delete m.theme[key];
    // An accent goes with its skin, as in Appearance.
    if (key === "skin") delete m.theme.accent;
    if (!Object.keys(m.theme).length) delete m.theme;
  };
  const fmt = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const v = now && { name: now.moment.name || t("A moment"), time: fmt(now.start) };
  const lead = now
    ? now.start.toDateString() === new Date().toDateString() ? t("{name} runs now, since {time}.", v) : t("{name} runs now, since {time} yesterday.", v)
    : list.length ? t("No moment runs now.") : t("No moments yet: Glyx looks the same all day.");
  const cards = list.map((m, i) => {
    const time = h("input", { type: "time", class: "f-input", value: m.at || "", "aria-label": t("Starts at"), title: t("Starts at; it lasts until the next moment") });
    time.onchange = () => {
      m.at = time.value;
      draft.moments = sortMoments(list);
      build();
    };
    const name = h("input", { class: "f-input", value: m.name || "", placeholder: t("Name"), "aria-label": t("Name"), maxlength: 40 });
    name.oninput = () => { m.name = name.value; };
    const some = Array.isArray(m.days);
    const days = select([["every", t("Every day")], ["weekdays", t("Weekdays")], ["weekend", t("Weekend")], ...(some ? [["some", m.days.join(", ")]] : [])],
      some ? "some" : m.days || "every", (v) => { if (v === "every") delete m.days; else if (v !== "some") m.days = v; });
    days.setAttribute("aria-label", t("Days"));
    days.classList.add("m-days");
    // Its profile, with two or more: the page it opens is one of that profile's (docs/profiles.md §5).
    const profile = profiles.length > 1 || m.profile ? select([["", t("Keep the profile")], ...profiles.map((p) => [p.id, t("Open {name}", { name: profileName(p, computer) })]),
      ...(m.profile && !known(m.profile) ? [[m.profile, t("{profile} (not there)", m)]] : [])],
    m.profile || "", (v) => {
      if (v) m.profile = v;
      else delete m.profile;
      if (m.page && !pagesOf(m).includes(m.page)) delete m.page;
      build();
    }) : null;
    profile?.setAttribute("aria-label", t("Profile"));
    profile?.classList.add("m-prof");
    const mine = pagesOf(m);
    const page = select([["", known(m.profile) ? t("Its page last open") : t("Keep the page")], ...mine.map((p) => [p, t("Open {name}", { name: p })]),
      ...(m.page && !mine.includes(m.page) ? [[m.page, t("{page} (not there)", m)]] : [])],
    m.page || "", (v) => { if (v) m.page = v; else delete m.page; });
    page.setAttribute("aria-label", t("Page"));
    page.classList.add("m-page");
    const skin = select([["", t("App's skin")], ...SKINS.map((k) => [k.id, k.name])], m.theme?.skin || "", (v) => setTheme(m, "skin", v));
    skin.setAttribute("aria-label", t("Skin"));
    skin.classList.add("m-skin");
    const scheme = select([["", t("App's light or dark")], ["dark", t("Dark")], ["light", t("Light")], ["system", t("Same as Windows")], ["time", t("By time of day")]],
      m.theme?.preset || "", (v) => setTheme(m, "preset", v));
    scheme.setAttribute("aria-label", t("Light or dark"));
    scheme.classList.add("m-scheme");
    const remove = h("button", { class: "f-btn", title: t("Remove moment"), "aria-label": t("Remove moment"), onclick: redraw(() => list.splice(i, 1)) }, "✕");
    return h("div", { class: `as-row as-moment${profile ? " has-prof" : ""}${now?.index === i ? " now" : ""}` }, time, name, days, remove, profile || "", page, skin, scheme);
  });
  // The next moment starts on the hour after the last one.
  const add = () => {
    const last = list.length ? minuteOf(list[list.length - 1].at) ?? 480 : 480;
    const hour = Math.min(23, Math.floor(last / 60) + 1);
    let n = list.length + 1;
    while (list.some((m) => m.name === t("Moment {n}", { n }))) n++;
    list.push({ name: t("Moment {n}", { n }), at: `${String(hour).padStart(2, "0")}:00` });
    draft.moments = sortMoments(list);
  };
  const morningNight = () => list.push({ name: t("Morning"), at: "06:00" }, { name: t("Night"), at: "21:00" });
  return [
    h("p", { class: "as-hint" },
      t("A moment starts at its time and lasts until the next one. When it starts, Glyx opens its page and shows its skin; you can still open any page yourself. A page with a skin of its own keeps it.")),
    profiles.length > 1 ? h("p", { class: "as-hint" }, t("Moments are this computer's own: the other computers you sync with keep theirs.")) : "",
    group(t("Your day"), lead,
      ...cards,
      h("div", { class: "as-row as-add" },
        h("button", { class: "f-add", onclick: redraw(add) }, t("+ Add moment")),
        list.length ? "" : h("button", { class: "f-add", onclick: redraw(morningNight) }, t("+ Start with morning and night")))),
  ];
}
