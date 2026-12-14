// Light or dark, as on glyx.org: dark unless the person chose light here (kept in this browser). Run in the head, before
// the page is drawn, so it never flashes the other one; the button in the header switches it.
(() => {
  const root = document.documentElement;
  try {
    root.dataset.theme = localStorage.getItem("glyx-theme") === "light" ? "light" : "dark";
  } catch {
    root.dataset.theme = "dark";
  }
  const isDark = () => root.dataset.theme !== "light";
  addEventListener("DOMContentLoaded", () => {
    const btn = document.getElementById("theme");
    const mark = () => {
      root.toggleAttribute("data-dark", isDark());
      btn?.setAttribute("aria-label", isDark() ? "Switch to light mode" : "Switch to dark mode");
    };
    mark();
    btn?.addEventListener("click", () => {
      root.dataset.theme = isDark() ? "light" : "dark";
      try {
        localStorage.setItem("glyx-theme", root.dataset.theme);
      } catch {}
      mark();
    });
  });
})();
