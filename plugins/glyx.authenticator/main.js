// Authenticator's card: every account with its code, click to copy. Accounts are added and put in
// order in the app's screen (screen.js, host.mode "panel"); the card's Add button opens it.
// Loaded last: shared.js gives Otp, screen.js gives AuthScreen.
(() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    none: { en: "No accounts yet", vi: "Chưa có tài khoản nào" },
    noneHint: { en: "Add the sites you sign in to with a code: scan the QR code on your screen, or enter the secret key.", vi: "Thêm các trang bạn đăng nhập bằng mã: quét mã QR trên màn hình, hoặc nhập khoá bí mật." },
    add: { en: "Add account", vi: "Thêm tài khoản" },
    find: { en: "Find an account", vi: "Tìm tài khoản" },
    nothing: { en: "No account matches", vi: "Không có tài khoản nào khớp" },
    loadFail: { en: "Could not read the accounts. Close the card's page and open it again.", vi: "Không đọc được danh sách tài khoản. Hãy đóng trang của thẻ rồi mở lại." },
  });

  let cfg = { hide: false, next: true };
  let query = "";
  let drawn = "";
  const root = document.getElementById("root");

  const open = () => host.openApp?.();
  host.actions.on("add", open);

  function draw() {
    root.className = `card${cfg.hide ? " hide" : ""}`;
    const list = Otp.accounts;
    const key = `${list.map((a) => `${a.id}:${a.issuer}:${a.label}`).join("|")}|${query}|${Otp.error ? "e" : ""}`;
    if (key === drawn) return Otp.tick(root, cfg);
    drawn = key;
    if (Otp.error) {
      const text = Otp.errorText(Otp.error, T("loadFail"));
      const n = el("div", "notice", text);
      n.title = Otp.errorDetail(Otp.error);
      root.replaceChildren(n);
      host.setStatus?.("error", text);
      return;
    }
    if (!list.length) {
      const b = el("button", "btn primary", T("add"));
      b.type = "button";
      b.addEventListener("click", open);
      // The hint goes first when the card is too short for all three (glyx-sdk.js fitPage).
      const hint = el("span", "", T("noneHint"));
      hint.dataset.keep = "1";
      root.replaceChildren(el("div", "first", el("b", "", T("none")), hint, b));
      return;
    }
    const shown = Otp.filter(list, query);
    const parts = [];
    // A filter when there are many and room for it.
    if (list.length > 5) {
      const f = el("div", "filter");
      f.dataset.minH = "tall";
      f.dataset.part = "controls";
      const input = el("input");
      input.type = "search";
      input.placeholder = T("find");
      input.setAttribute("aria-label", T("find"));
      input.value = query;
      input.dataset.key = "find";
      input.addEventListener("input", () => {
        query = input.value;
        draw();
      });
      f.append(input);
      parts.push(f);
    }
    const ul = el("ul", "accts");
    ul.dataset.part = "collection";
    ul.setAttribute("data-fit", "");
    for (const a of shown) ul.append(el("li", "", Otp.row(a)));
    parts.push(shown.length ? ul : el("div", "empty", T("nothing")));
    // Drawn again: the find box and the account buttons are new, so the focus (and the caret) go
    // back to the one that had it.
    host.ui.keepFocus(root, () => root.replaceChildren(...parts));
    Otp.tick(root, cfg);
  }

  Otp.on(() => {
    if (host.mode === "panel") return AuthScreen.changed();
    draw();
  });

  host.setHeader?.({ refresh: false });
  host.widget({
    // No source: the host makes the codes (Otp.load). A tick each second moves the rings.
    tick: "second",
    render({ config }) {
      cfg = Object.assign(cfg, config);
      if (host.mode === "panel") {
        AuthScreen.render(cfg);
      } else {
        draw();
      }
      Otp.due(host.mode === "panel" ? 3000 : 5000);
    },
  });
  Otp.load();
})();
