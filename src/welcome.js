// Welcome: the first time Glyx shows the sample dashboard it wrote on a first run, it asks what
// the computer is used for and opens the Gallery's templates of that kind, so a new user starts
// from a dashboard made for them instead of editing glyx.yml. Shown while glyx.yml is still the
// sample word for word (settings/mod.rs head: `sample`) and until it is answered or dismissed
// once on this computer (a per-viewer convenience, so localStorage).
import { h } from "./dom.js";
import { facetIcon } from "./facet.js";
import { modal } from "./dialog.js";
import { text } from "./text.js";

const SEEN = "glyx.welcomed";

/** What the computer is for, each with the Gallery tag of its templates (glyx.org catalog). */
export const USES = [
  { tag: "dev", glyph: "code", label: { en: "Coding", vi: "Lập trình" } },
  { tag: "ai", glyph: "sparkle", label: { en: "AI tools", vi: "Dùng AI" } },
  { tag: "work", glyph: "briefcase", label: { en: "Office work", vi: "Văn phòng" } },
  { tag: "finance", glyph: "chart", label: { en: "Investing", vi: "Đầu tư" } },
  { tag: "learning", glyph: "book", label: { en: "Studying", vi: "Học tập" } },
  { tag: "family", glyph: "home", label: { en: "Family", vi: "Gia đình" } },
  { tag: "gaming", glyph: "gamepad", label: { en: "Games", vi: "Chơi game" } },
  { tag: "calm", glyph: "moon", label: { en: "Calm, a little of everything", vi: "Nhẹ nhàng, mỗi thứ một chút" } },
];

const STR = {
  title: { en: "Welcome to Glyx", vi: "Chào mừng đến với Glyx" },
  ask: {
    en: "What do you use this computer for? Glyx will show dashboards made for it; nothing changes until you pick one.",
    vi: "Bạn dùng máy tính này chủ yếu để làm gì? Glyx sẽ gợi ý các dashboard dựng sẵn cho việc đó; chưa có gì thay đổi cho tới khi bạn chọn.",
  },
  all: { en: "See every template", vi: "Xem tất cả mẫu" },
  keep: { en: "Keep this dashboard", vi: "Giữ dashboard này" },
};
const say = (k) => text(STR[k]);

function seen() {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
}
function remember() {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {}
}

/** A choice's Facet icon in the skin in use (facet.js): our own SVG, drawn as markup. */
function iconOf(u, i, root = document.documentElement) {
  const span = h("span", { class: "wel-ico", "aria-hidden": "true" });
  span.innerHTML = facetIcon(root.dataset?.skin || "glyx", u.glyph, i, { dark: root.dataset?.theme !== "light" });
  return span;
}

/**
 * Whether to welcome: glyx.yml is still the sample, and the welcome was not answered here.
 * `head` is settings_head's answer (null when it could not be read: no welcome).
 */
export function shouldWelcome(head, wasSeen = seen()) {
  return !!head?.sample && !head.parseError && !wasSeen;
}

/**
 * Asks once, after the first paint: `env.invoke` reads settings_head, `env.openGallery(tab, {tag})`
 * opens the Gallery. Resolves with the tag picked, "" for every template, or null.
 */
export async function maybeWelcome(env) {
  const head = await env.invoke("settings_head").catch(() => null);
  if (!shouldWelcome(head)) return null;
  return new Promise((resolve) => {
    let picked = null;
    const close = modal(say("title"), (body, done) => {
      const go = (tag) => {
        picked = tag;
        done();
      };
      body.classList.add("wel");
      body.append(
        h("p", { class: "m-text" }, say("ask")),
        h("div", { class: "wel-grid" }, ...USES.map((u, i) => h("button", { type: "button", class: "wel-use", onclick: () => go(u.tag) },
          iconOf(u, i), h("span", {}, text(u.label))))),
        h("div", { class: "d-actions" },
          h("button", { class: "btn", onclick: () => go(null) }, say("keep")),
          h("button", { class: "btn primary", onclick: () => go("") }, say("all"))),
      );
    }, () => {
      // Answered or dismissed (Esc, a click outside, ✕): asked once only.
      remember();
      if (picked !== null) env.openGallery("templates", picked ? { tag: picked } : {});
      resolve(picked);
    });
    void close;
  });
}
