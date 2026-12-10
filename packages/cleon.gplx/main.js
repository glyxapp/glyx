// Driving theory's card: one question of the licence at a time, to answer with a click, said
// right or wrong at once and written to "answers" as the app's screen does; a question answered
// wrong last time comes back half the time, else one not done yet. A line of how much is learnt.
// The same page is the app's screen (host.mode "panel", screen.js). Loaded last.
(() => {
  "use strict";
  const el = host.el;
  const V = GplxView;
  const T = host.strings({
    learnt: { en: "License {name} · {right}/{total} learned", vi: "Hạng {name} · đã thuộc {right}/{total}" },
    another: { en: "Another", vi: "Câu khác" },
    open: { en: "Open the app", vi: "Mở ứng dụng" },
    gSub: { en: "of {total} learned · license {name}", vi: "trên {total} câu đã thuộc · hạng {name}" },
    gTip: { en: "Driving theory, license {name}: {right} of {total} questions learned, {wrong} wrong last time", vi: "Ôn thi GPLX hạng {name}: đã thuộc {right}/{total} câu, {wrong} câu sai lần trước" },
  });

  let shown = 0;          // the question on the card until the state says which
  let answered = false;   // a choice was just clicked: its buttons go, the focus to Another
  const root = document.getElementById("root");

  const prefsOf = (state) => Object.assign({ cls: "B" }, state.prefs?.value || {});
  const tallyOf = (state) => {
    const c = Gplx.cls(prefsOf(state).cls);
    return { c, t: Gplx.tally(c.qs, state.answers?.value || {}) };
  };

  /** The card's question: the state's while it is one of the licence's, else a new one. */
  function current(state) {
    const c = Gplx.cls(prefsOf(state).cls);
    const card = state.card?.value || {};
    if (card.n && c.inPool.has(card.n)) return { n: card.n, pick: card.pick ?? null };
    if (!shown || !c.inPool.has(shown)) {
      shown = Gplx.next(c, state.answers?.value || {});
      // Written after the drawing: render writes nothing.
      queueMicrotask(() => state.card?.set({ n: shown, pick: null }).catch(() => {}));
    }
    return { n: shown, pick: null };
  }

  function another() {
    const state = widget.state;
    const c = Gplx.cls(prefsOf(state).cls);
    shown = Gplx.next(c, state.answers?.value || {}, current(state).n);
    state.card?.set({ n: shown, pick: null }).catch(() => {});
  }

  function answer(n, k) {
    const state = widget.state;
    const ok = k === Gplx.question(n).right;
    answered = true;
    state.card?.set({ n, pick: k }).catch(() => {});
    // The line under the choices is drawn anew: said here so a screen reader hears it.
    host.ui?.announce(V.said(n, k)[0]);
    state.answers?.patch({ [n]: Gplx.answered((state.answers.value || {})[n], ok) }).catch(() => {});
  }

  function draw(state) {
    const { c, t } = tallyOf(state);
    const { n, pick } = current(state);
    const q = V.question(n, { c, mode: "study", pick, onPick: (k) => answer(n, k), card: true });
    const bar = el("span", "bar", Object.assign(el("i"), { style: `width:${t.total ? (t.right / t.total) * 100 : 0}%` }));
    const more = el("button", pick != null ? "btn primary" : "btn", T("another"));
    more.type = "button";
    more.dataset.key = "another";
    more.addEventListener("click", another);
    const foot = el("div", "card-foot", el("span", "", T("learnt", { ...t, name: c.tag })), bar, more);
    foot.dataset.part = "footer";
    root.className = "card";
    root.replaceChildren(q, foot);
  }

  host.actions.on("next", another);
  host.actions.on("open", () => host.openApp?.());
  host.setHeader?.({ refresh: false });

  const widget = host.widget({
    state: {
      answers: { default: {} },
      marked: { default: [] },
      exams: { default: [] },
      exam: { default: null },
      // No licence until one is picked in the app (it asks); the card shows B's meanwhile.
      prefs: { default: { reveal: false } },
      card: { default: {} },
    },
    render({ state, changed }) {
      if (host.mode === "panel") return GplxScreen.render({ state, changed });
      // The card is drawn anew on every change: the focus goes back to the button that had it,
      // or, once the choices are answered (and so disabled), to Another.
      const had = root.contains(document.activeElement);
      if (host.ui?.keepFocus) host.ui.keepFocus(root, () => draw(state));
      else draw(state);
      if (answered && had && !root.contains(document.activeElement)) root.querySelector('[data-key="another"]')?.focus();
      answered = false;
    },
    glance({ state }) {
      const { c, t } = tallyOf(state);
      const pct = t.total ? Math.round((t.right / t.total) * 100) : 0;
      return {
        text: `${pct}%`,
        sub: T("gSub", { total: t.total, name: c.name }),
        tooltip: T("gTip", { name: c.name, right: t.right, total: t.total, wrong: t.wrong }),
        progress: pct,
      };
    },
  });
})();
