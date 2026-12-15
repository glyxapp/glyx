// The pet on the desktop, the main window's side (docs/extension-kinds.md §4.2): its page runs in
// a window of its own (pet_window.rs, pet-window.js), and this is how pet.js reaches it. What the
// page sends comes up over `glyx:pet` and is answered here as the dashboard's pet's is; what
// pet.js posts goes down over `glyx:pet-host`. The pointer is that window's own business.
//
// One window for whichever pet is on the desktop: a pet that replaces another loads in it (each
// surface has a key, and the window and this side drop what is not of the key they are on), and
// only the last one closes it.

let owner = null;

/**
 * The surface pet.js runs the pet's page on, in the pet's window. `deps`: { invoke, listen,
 * emitTo } (Tauri's), `onFrame(m)`: a message of the page, `log(text)`.
 */
export function desktopSurface(card, deps, onFrame) {
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const me = {};
  owner = me;
  let src = card.src;
  let size = [0, 0];
  let stopped = false;
  /** The menu's actions, by the index the window picks. */
  let picks = [];
  const down = (d) => deps.emitTo("pet", "glyx:pet-host", { key, ...d }).catch(() => {});
  const load = () => down({ type: "load", src, title: card.title || "", cursor: !!card.cursor });
  // Listening before the window opens, so its hello is heard.
  const listening = deps.listen("glyx:pet", (e) => {
    const d = e.payload || {};
    if (stopped || owner !== me) return;
    if (Array.isArray(d.size)) size = d.size;
    if (d.type === "hello") return load();
    if (d.type === "msg" && d.key === key) return onFrame(d.msg);
    if (d.type === "pick") return picks[d.i]?.();
    if (d.type === "log") deps.log?.(String(d.message || ""));
  });
  listening.then(() => !stopped && deps.invoke("pet_window", { open: true })).then(() => !stopped && load(), (err) => deps.log?.(`cannot open: ${err?.message || err}`));

  return {
    desktop: true,
    win: () => null,
    post: (wire) => down({ type: "post", msg: wire }),
    load: (next) => ((src = next), load()),
    box: () => ({ left: 0, top: 0, width: size[0], height: size[1] }),
    seen: () => true,
    reset: () => down({ type: "reset" }),
    /** `items`: [label, action, checked] (checked: a toggle's, else undefined) or null for a line. */
    menu: (items, x, y) => {
      picks = items.map((it) => it?.[1]);
      down({ type: "menu", items: items.map((it) => (it ? { label: it[0], checked: it[2] } : null)), x, y });
    },
    // Off the desktop at once: the window hides the page, which still answers its last calls.
    hide: () => {
      if (owner === me) down({ type: "hide" });
    },
    // Then the window goes, with the last pet on the desktop: a pet that took over keeps it
    // (mountPet starts the next one in the same turn, so it is the owner by now).
    stop: () => {
      stopped = true;
      listening.then((un) => un());
      if (owner !== me) return;
      owner = null;
      deps.invoke("pet_window", { open: false }).catch(() => {});
    },
  };
}
