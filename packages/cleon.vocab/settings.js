// The study screen's ⋯ menu: how a session practises (varied exercises or the classic cards),
// whether listening exercises are asked, sounds, whether a right answer moves on by itself, the
// daily goal (cards a day, the Home ring), calm effects, whether the screen opens on Home, and
// whether single keys (K, L, 1–4, …) act as shortcuts (WCAG 2.1.4: on by default, off for voice
// input or a key pressed by accident).
// Everything is in studyPrefs (written whole, so `say` and the rest survive) and the menu's open
// state in `study.menu`, so a redraw keeps it open on the same line. Keys: "," opens and closes
// it, ↑ ↓ move, Enter or Space toggle (the goal: the next one), ← → the goal, Esc closes and
// gives the focus back to ⋯.
window.VocabSettings = (() => {
  const STR = {
    menu: { en: "Study settings", vi: "Cài đặt học" },
    practice: { en: "Practice", vi: "Kiểu luyện" },
    mixVaried: { en: "Varied exercises", vi: "Bài tập đa dạng" },
    mixClassic: { en: "Classic cards", vi: "Thẻ cổ điển" },
    listen: { en: "Listening exercises", vi: "Bài nghe" },
    noVoiceFor: { en: "No {lang} voice on this computer", vi: "Máy này chưa có giọng {lang}" },
    sfx: { en: "Sound effects", vi: "Hiệu ứng âm thanh" },
    auto: { en: "Next after a right answer", vi: "Tự sang câu khi đúng" },
    calmNote: { en: "Off while motion is reduced", vi: "Tắt khi giảm chuyển động" },
    goal: { en: "Daily goal", vi: "Mục tiêu mỗi ngày" },
    goalOf: { en: "Daily goal: {name} ({n} cards)", vi: "Mục tiêu mỗi ngày: {name} ({n} thẻ)" },
    goal10: { en: "Light", vi: "Nhẹ nhàng" },
    goal20: { en: "Regular", vi: "Vừa phải" },
    goal30: { en: "Serious", vi: "Chăm chỉ" },
    goal50: { en: "Intense", vi: "Cấp tốc" },
    fx: { en: "Calm effects", vi: "Hiệu ứng nhẹ" },
    sysCalm: { en: "Your system asks for less motion", vi: "Hệ thống đang giảm chuyển động" },
    home: { en: "Open on the overview", vi: "Mở trang tổng quan trước" },
    keys: { en: "Single-key shortcuts", vi: "Phím tắt một phím" },
    keysNote: { en: "Letters and numbers without Ctrl, such as K, L, 1–4", vi: "Chữ và số không cần Ctrl, như K, L, 1–4" },
  };
  /** The daily goals, in cards a day. */
  const GOALS = [10, 20, 30, 50];
  const T = host.strings(STR);
  const DOTS = '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>';

  const prefs = () => study.h?.prefs || null;
  const pv = () => prefs()?.value || {};
  /** What the menu sets, as read: a missing field is its default. */
  const mix = () => (pv().mix === "classic" ? "classic" : "varied");
  const listen = () => pv().listen !== false;
  const sfx = () => pv().sfx === true;
  const auto = () => pv().auto !== false;
  const calm = () => !!window.VocabFx?.calm();
  /** The system asks for less motion (Calm effects is then on whatever was chosen). */
  const sysCalm = () => {
    try {
      return !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    } catch {
      return false;
    }
  };
  const goal = () => (GOALS.includes(pv().goal) ? pv().goal : GOALS[0]);
  const home = () => pv().home !== false;
  const keys = () => pv().keys !== false;
  const voiceless = () => !V.voiceFor(pack, cfg);

  function set(field, value) {
    const h = prefs();
    if (!h) return;
    // Only this field (a patch): what another window chose of the others meanwhile stays.
    h.patch({ [field]: value }).then(() => {}, showSaveError);
  }

  /** The lines of the menu, in order: [id, role, label, checked, disabled, note]. */
  function items() {
    const lang = pack ? host.t(pack.voiceName || pack.name) : "";
    return [
      { id: "varied", role: "menuitemradio", label: T("mixVaried"), on: mix() === "varied", group: T("practice") },
      { id: "classic", role: "menuitemradio", label: T("mixClassic"), on: mix() === "classic" },
      { id: "listen", role: "menuitemcheckbox", label: T("listen"), on: listen() && !voiceless(), off: voiceless(), note: voiceless() ? T("noVoiceFor", { lang }) : "", sep: true },
      { id: "sfx", role: "menuitemcheckbox", label: T("sfx"), on: sfx() },
      { id: "auto", role: "menuitemcheckbox", label: T("auto"), on: auto() && !calm(), off: calm(), note: calm() ? T("calmNote") : "" },
      { id: "fx", role: "menuitemcheckbox", label: T("fx"), on: calm(), off: sysCalm(), note: sysCalm() ? T("sysCalm") : "" },
      { id: "goal", role: "menuitem", label: T("goal"), seg: true, sep: true },
      { id: "home", role: "menuitemcheckbox", label: T("home"), on: home(), sep: true },
      { id: "keys", role: "menuitemcheckbox", label: T("keys"), on: keys(), note: T("keysNote") },
    ];
  }

  /** Turns line `id` over; a change of practice applies to the card on its front at once. */
  function toggle(id) {
    const it = items().find((x) => x.id === id);
    if (!it || it.off) return;
    if (id === "varied" || id === "classic") {
      if (mix() === id) return;
      set("mix", id);
      if (study.phase === "front" && !study.result) window.VocabPractice?.reenter();
    } else if (id === "listen") {
      set("listen", !listen());
      if (study.phase === "front" && !study.result && window.VocabDrills?.LISTEN.has(study.ex?.kind)) window.VocabPractice?.reenter();
    } else if (id === "sfx") {
      const now = !sfx();
      set("sfx", now);
      // The sound it turns on, once, from this click or key.
      if (now) window.VocabSfx?.play("right", true);
    } else if (id === "auto") set("auto", !auto());
    else if (id === "fx") {
      const next = pv().fx === "calm" ? "full" : "calm";
      set("fx", next);
      // The mark at once, so the CSS stops (or lets go) every animation from this draw on.
      document.documentElement?.toggleAttribute?.("data-calm", next === "calm");
    } else if (id === "goal") setGoal(GOALS[(GOALS.indexOf(goal()) + 1) % GOALS.length]);
    else if (id === "home") set("home", !home());
    else if (id === "keys") set("keys", !keys());
    paintStudy();
  }
  /** The goal set to `n` cards a day (a segment clicked, ← → or Enter on its line). */
  function setGoal(n) {
    if (!GOALS.includes(n) || n === goal()) return;
    set("goal", n);
  }

  function open(on, focusDots = false) {
    study.menu = { ...study.menu, open: on, at: on ? study.menu?.at || 0 : 0, dots: focusDots };
    paintStudy();
  }

  /** ⋯, before the speech toggle in the bar. */
  function button() {
    const b = el("button", "st-icon g-icon-btn dr-dots");
    b.type = "button";
    b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none" aria-hidden="true">${DOTS}</svg>`;
    b.title = keys() ? `${T("menu")} (,)` : T("menu");
    b.setAttribute("aria-label", T("menu"));
    b.setAttribute("aria-keyshortcuts", ",");
    b.setAttribute("aria-haspopup", "menu");
    b.setAttribute("aria-expanded", String(!!study.menu?.open));
    b.addEventListener("click", (ev) => {
      ev.stopPropagation?.();
      open(!study.menu?.open);
    });
    return b;
  }

  /** The menu under ⋯ while it is open, else nothing. */
  function draw() {
    if (!study.menu?.open) return null;
    const menu = el("div", "g-menu dr-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", T("menu"));
    items().forEach((it, i) => {
      if (it.group) menu.append(el("div", "dr-menu-h", it.group));
      if (it.sep) menu.append(el("div", "dr-menu-sep"));
      if (it.seg) {
        menu.append(goalRow(it, i));
        return;
      }
      const b = el("button", `g-mi dr-mi${i === study.menu.at ? " at" : ""}`);
      b.type = "button";
      b.setAttribute("role", it.role);
      b.setAttribute("aria-checked", String(!!it.on));
      b.tabIndex = i === study.menu.at ? 0 : -1;
      if (it.off) b.setAttribute("aria-disabled", "true");
      b.setAttribute("data-mi", it.id);
      const mark = el("span", `dr-mark ${it.role === "menuitemradio" ? "radio" : "check"}`);
      b.append(mark, el("span", "dr-ml", it.label, it.note ? el("small", "", it.note) : null));
      b.addEventListener("click", (ev) => {
        ev.stopPropagation?.();
        study.menu.at = i;
        toggle(it.id);
      });
      menu.append(b);
    });
    return menu;
  }

  /**
   * The goal's line: its name and the four goals as a segmented control. The line is the menu
   * item (Enter takes the next goal, ← → move); a click on a segment sets that one.
   */
  function goalRow(it, i) {
    const row = el("div", `g-mi dr-mi dr-goal${i === study.menu.at ? " at" : ""}`);
    row.setAttribute("role", "menuitem");
    row.tabIndex = i === study.menu.at ? 0 : -1;
    row.setAttribute("data-mi", it.id);
    row.setAttribute("aria-label", T("goalOf", { name: T(`goal${goal()}`), n: goal() }));
    row.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight");
    const seg = el("span", "g-seg dr-seg");
    for (const n of GOALS) {
      const b = el("button", n === goal() ? "on" : "", el("b", "", String(n)), el("small", "", T(`goal${n}`)));
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("aria-pressed", String(n === goal()));
      b.title = T("goalOf", { name: T(`goal${n}`), n });
      b.addEventListener("click", (ev) => {
        ev.stopPropagation?.();
        study.menu.at = i;
        setGoal(n);
        paintStudy();
      });
      seg.append(b);
    }
    row.append(el("span", "dr-ml", it.label), seg);
    row.addEventListener("click", (ev) => {
      ev.stopPropagation?.();
      study.menu.at = i;
      paintStudy();
    });
    return row;
  }

  /**
   * After a draw: the menu's right edge under ⋯'s (the screen may be wider than the bar's end, a
   * full page with the day beside the card), the focus on its line while it is open, or back on
   * ⋯ once Esc closed it.
   */
  function after(box) {
    const menu = study.menu?.open ? box.querySelector(".dr-menu") : null;
    const dots = box.querySelector(".dr-dots");
    const root = menu?.parentNode;
    if (menu && dots && root?.getBoundingClientRect) {
      const gap = root.getBoundingClientRect().right - dots.getBoundingClientRect().right;
      if (gap > 0) menu.style.right = `${Math.round(gap)}px`;
    }
    if (study.menu?.open) box.querySelector(".dr-mi.at")?.focus?.({ preventScroll: true });
    else if (study.menu?.dots) {
      study.menu.dots = false;
      box.querySelector(".dr-dots")?.focus?.({ preventScroll: true });
    }
  }

  /** The menu's keys; true when it used the key. */
  function key(ev) {
    const k = ev.key || "";
    if (k === "," && !ev.isComposing) {
      if (ev.repeat) return true;
      open(!study.menu?.open, !!study.menu?.open);
      return true;
    }
    if (!study.menu?.open) return false;
    const n = items().length;
    if (k === "ArrowDown" || k === "ArrowUp") {
      study.menu.at = (study.menu.at + (k === "ArrowDown" ? 1 : n - 1)) % n;
      paintStudy();
      return true;
    }
    if (k === "Home" || k === "End") {
      study.menu.at = k === "Home" ? 0 : n - 1;
      paintStudy();
      return true;
    }
    if (k === "Enter" || k === " ") {
      if (!ev.repeat) toggle(items()[study.menu.at]?.id);
      return true;
    }
    if ((k === "ArrowLeft" || k === "ArrowRight") && items()[study.menu.at]?.id === "goal") {
      if (!ev.repeat) {
        const at = GOALS.indexOf(goal()) + (k === "ArrowRight" ? 1 : -1);
        if (at >= 0 && at < GOALS.length) setGoal(GOALS[at]);
        paintStudy();
      }
      return true;
    }
    if (k === "Escape" || k === "Tab") {
      open(false, true);
      return true;
    }
    return false;
  }

  // A click anywhere else closes it.
  document.addEventListener("click", (ev) => {
    if (!study.menu?.open) return;
    const t = ev.target?.nodeType === 1 ? ev.target : null;
    if (t?.closest?.(".dr-menu, .dr-dots")) return;
    open(false);
  });

  return { STR, GOALS, button, draw, after, key, toggle, items, mix, goal, home, keys };
})();
