// Authenticator: what the card (main.js) and the app's screen (screen.js) share. The host makes
// the codes (host.otp, src-tauri/src/svc/otp.rs) and never hands a key to this page: the book
// here is each account's name, its code now and next (null while locked), and when it stops.
// The locks are those Glyx's apps share (host.lock, svc/lock), apart: the app's, opened with
// Windows Hello for some minutes, and codes under a lock of their own (`guard`), each shown for
// a few seconds after its own Windows Hello (a reveal) without opening the app.
//
// A classic script loaded first; its one global is Otp.
const Otp = (() => {
  "use strict";
  const el = host.el;

  const STR = {
    copied: { en: "Copied", vi: "Đã sao chép" },
    copiedOf: { en: "Copied the {name} code", vi: "Đã sao chép mã {name}" },
    copyFail: { en: "Could not copy. Click to try again", vi: "Không sao chép được. Bấm để thử lại" },
    clickCopy: { en: "Click to copy", vi: "Bấm để sao chép" },
    clickOpen: { en: "Locked. Click to unlock", vi: "Đang khoá. Bấm để mở khoá" },
    noName: { en: "Account", vi: "Tài khoản" },
    asking: { en: "Unlocking…", vi: "Đang mở khoá…" },
    secs: { en: "{s} s", vi: "{s} giây" },
    tapOpen: { en: "Click to unlock", vi: "Bấm để mở khoá" },
    next: { en: "Next {code}", vi: "Kế tiếp {code}" },
  };
  const T = host.strings(STR);
  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/></svg>';
  const LOCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

  /** What the host said last, and how far its clock is from this page's. */
  let book = { accounts: [], lock: null, skew: 0, at: 0 };
  let error = null;
  let inflight = null;
  const listeners = new Set();

  /** Seconds since the epoch, by the host's clock. */
  const now = () => (Date.now() + book.skew) / 1000;

  /** Asks the host again; the listeners hear when the accounts, a code or the lock changed. */
  function load() {
    if (inflight) return inflight;
    inflight = host.otp
      .codes()
      .then((r) => {
        const before = sig(book);
        book = { accounts: r?.accounts || [], lock: r?.lock || null, skew: (r?.now || Date.now()) - Date.now(), at: Date.now() };
        const was = error;
        error = null;
        if (sig(book) !== before || was) listeners.forEach((f) => f());
      })
      .catch((e) => {
        error = e;
        listeners.forEach((f) => f());
      })
      .finally(() => (inflight = null));
    return inflight;
  }
  const sig = (b) => `${JSON.stringify(b.lock)}|${b.accounts.map((a) => `${a.id}:${a.issuer}:${a.label}:${a.code}:${a.guard}:${a.locked}`).join("|")}`;

  /**
   * Each second: when a code has run out, the lock's time is up, or `every` ms went by (the
   * accounts may have changed in the app's other page), asks again.
   */
  function due(every = 5000) {
    const t = now();
    const lockEnds = book.lock?.until && book.lock.until <= Date.now() + book.skew;
    if (lockEnds || book.accounts.some((a) => a.until <= t) || Date.now() - book.at >= every) load();
  }

  /** "123 456", "1234 5678": codes read in two halves. */
  function spaced(code) {
    const s = String(code || "");
    const cut = Math.floor(s.length / 2);
    return s.length >= 6 ? `${s.slice(0, cut)} ${s.slice(cut)}` : s;
  }
  const masked = (digits) => spaced("•".repeat(digits || 6));

  /** The issuer's initials, in a color of its own that stays the same. */
  function badge(a) {
    const name = (a.issuer || a.label || "?").trim();
    const words = name.split(/[\s._@-]+/).filter(Boolean);
    const text = (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
    let h = 0;
    for (const c of name.toLowerCase()) h = (h * 31 + c.codePointAt(0)) >>> 0;
    const b = el("span", "av", text);
    b.style.setProperty("--av", `hsl(${h % 360} 62% 60%)`);
    b.setAttribute("aria-hidden", "true");
    return b;
  }

  const title = (a) => a.issuer || a.label || T("noName");
  const sub = (a) => (a.issuer ? a.label : "");

  const C = 2 * Math.PI * 10;
  function ring() {
    const r = el("span", "ring");
    r.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="bg" cx="12" cy="12" r="10"/><circle class="fg" cx="12" cy="12" r="10" stroke-dasharray="${C}"/></svg><span></span>`;
    return r;
  }

  /**
   * A button for account `a`: a click copies its code, after unlocking when it is locked. A row
   * (the card: badge, name, code, ring) or, with `line`, a row of the app screen's list: badge,
   * name, and at the right the code over a small line with the next code and the seconds left
   * (those shown only for an account whose period is not the list's, or in its last seconds).
   */
  function row(a, { line = false } = {}) {
    const b = el("button", line ? "acct line" : "acct");
    b.type = "button";
    b.dataset.id = a.id;
    // The key the focus is found by again when the list is drawn anew (host.ui.keepFocus).
    b.dataset.key = `acct:${a.id}`;
    const who = el("span", "who", el("b", "", title(a)), sub(a) ? el("small", "", sub(a)) : null);
    const lockMark = el("span", "lk");
    lockMark.innerHTML = LOCK_SVG;
    const code = el("span", "code-line", lockMark, el("span", "code"));
    // The copy mark says what a click on the row does; it is part of the row's button (a button
    // in a button is not allowed), so a click anywhere on the row still copies, as before.
    if (line) {
      const cp = el("span", "cp");
      cp.innerHTML = COPY_SVG;
      b.append(badge(a), who, el("span", "codes", code, el("span", "sub", el("span", "secs"), el("span", "nxt"))), cp);
    } else b.append(badge(a), who, el("span", "codes", code, el("span", "nxt")), ring());
    b.addEventListener("click", () => copy(b));
    return b;
  }

  /** The codes and rings of the account buttons under `root`, as they are now. */
  function tick(root, { next = true } = {}) {
    const t = now();
    const byId = new Map(book.accounts.map((a) => [a.id, a]));
    for (const b of root.querySelectorAll(".acct[data-id]")) {
      const a = byId.get(b.dataset.id);
      if (!a) continue;
      const locked = !!a.locked || !a.code;
      b.classList.toggle("locked", locked);
      b.dataset.locked = locked ? "1" : "";
      const left = Math.max(0, Math.ceil(a.until - t));
      const stale = a.until <= t;
      // A code past its time waits for the host's next answer, a second at most: the next one stands in.
      const code = locked ? "" : stale ? a.next : a.code;
      const soon = !locked && !stale && left <= Math.min(7, Math.ceil(a.period / 4));
      const c = b.querySelector(".code");
      const text = locked ? masked(a.digits) : spaced(code);
      if (c.textContent !== text) c.textContent = text;
      b.classList.toggle("soon", soon);
      const n = b.querySelector(".nxt");
      if (b.classList.contains("line")) {
        // The screen's list has a column for it: the next code all the time, or how to unlock. Past
        // its time (a second at most, until the host answers) the one it showed stays, faint.
        const text = locked ? T("tapOpen") : !next ? "" : stale ? n.textContent : T("next", { code: spaced(a.next) });
        n.classList.toggle("tap", locked);
        n.classList.toggle("stale", stale && !locked);
        n.hidden = !text;
        if (n.textContent !== text) n.textContent = text;
      } else {
        n.hidden = !(next && soon);
        if (!n.hidden) n.textContent = spaced(a.next);
      }
      const frac = locked ? 0 : stale ? 1 : left / a.period;
      const prev = Number(b.dataset.f || 0);
      b.dataset.f = String(frac);
      // Back to full at a new code: no sweep the wrong way round.
      const jump = frac > prev + 0.001;
      const r = b.querySelector(".ring");
      if (r) {
        r.classList.toggle("jump", jump);
        r.querySelector(".fg").style.strokeDashoffset = String(C * (1 - frac));
        r.querySelector("span").textContent = locked ? "" : String(stale ? a.period : left);
      }
      const secs = b.querySelector(".secs");
      if (secs) {
        const text = locked ? "" : T("secs", { s: stale ? a.period : left });
        if (secs.textContent !== text) secs.textContent = text;
      }
      b.dataset.code = code || "";
      b.dataset.guard = a.guard ? "1" : "";
      // The seconds left are not in the tooltip: a title that changed each second was read again
      // by some screen readers while the focus stayed on the button. The ring and the seconds
      // beside a code that is about to change say it on the page.
      const tip = `${title(a)}${sub(a) ? ` · ${sub(a)}` : ""}\n${locked ? T("clickOpen") : T("clickCopy")}`;
      if (b.title !== tip) b.title = tip;
    }
  }

  const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  /**
   * What a click did, over the button for a moment. It is hidden from a screen reader (it would
   * become part of the button's name while it shows): `say` goes to the page's live region instead.
   */
  function flash(b, text, tone = "", say = text) {
    b.querySelector(".copied")?.remove();
    const f = el("span", `copied ${tone}`);
    f.setAttribute("aria-hidden", "true");
    if (tone === "ok") f.innerHTML = CHECK_SVG;
    f.append(el("span", "", text));
    b.append(f);
    setTimeout(() => f.remove(), 1500);
    if (say) host.ui?.announce(say, { assertive: tone === "bad" });
    return f;
  }

  async function copy(b) {
    const a = book.accounts.find((x) => x.id === b.dataset.id);
    const name = a ? title(a) : T("noName");
    if (b.dataset.locked) {
      // This code alone when it has a lock of its own (the app stays as it is), else the app.
      const f = flash(b, T("asking"));
      try {
        const way = book.lock?.way;
        await (b.dataset.guard ? host.lock.reveal({ item: b.dataset.id, with: way }) : host.lock.unlock({ with: way }));
        await load();
      } catch (e) {
        f.remove();
        return e?.code === "CANCELLED" ? undefined : flash(b, errorText(e), "bad");
      }
      f.remove();
      const root = b.closest(".card, .screen") || document;
      tick(root);
      if (b.dataset.locked) return;
    }
    const code = b.dataset.code;
    if (!code) return;
    try {
      await host.clipboard.write(code);
    } catch {
      return flash(b, T("copyFail"), "bad");
    }
    flash(b, T("copied"), "ok", T("copiedOf", { name }));
  }

  /** The accounts whose issuer or name has every word of `q`. */
  function filter(list, q) {
    const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return list;
    return list.filter((a) => {
      const hay = `${a.issuer} ${a.label}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }

  /**
   * The host's message as it came (English, for a bug report): the page shows it only in a
   * tooltip, under the sentence errorText makes.
   */
  const errorDetail = (e) => e?.message || String(e ?? "");

  // The host's errors the user can do something about (src-tauri/src/svc/otp.rs, book.rs), each
  // as what happened and what to do next.
  const KNOWN = [
    [/not base32/i, { en: "This is not a secret key. Use the letters A–Z and the digits 2–7 the site shows.", vi: "Đây không phải khoá bí mật. Hãy nhập đúng các chữ A–Z và số 2–7 trang web hiện." }],
    [/too short/i, { en: "This secret key is too short. Copy the whole key the site shows and try again.", vi: "Khoá bí mật quá ngắn. Hãy sao chép đủ cả khoá trang web hiện rồi thử lại." }],
    [/too long/i, { en: "This secret key is too long. Check that you copied the key alone and try again.", vi: "Khoá bí mật quá dài. Hãy kiểm tra chỉ sao chép đúng khoá rồi thử lại." }],
    [/counter-based|HOTP/i, { en: "Counter-based codes (HOTP) are not supported, only time-based ones (TOTP).", vi: "Chưa hỗ trợ mã theo bộ đếm (HOTP), chỉ hỗ trợ mã theo thời gian (TOTP)." }],
    [/export link's data/i, { en: "Could not read this export. Export the accounts from Google Authenticator again and try again.", vi: "Không đọc được mã xuất này. Hãy xuất lại tài khoản từ Google Authenticator rồi thử lại." }],
    [/not an otpauth/i, { en: "This is not an otpauth:// link. Copy the link that starts with otpauth:// and try again.", vi: "Đây không phải liên kết otpauth://. Hãy sao chép liên kết bắt đầu bằng otpauth:// rồi thử lại." }],
    [/6, 7 or 8 digits/i, { en: "Codes have 6, 7 or 8 digits. Choose one of these under Algorithm, digits, period.", vi: "Mã có 6, 7 hoặc 8 chữ số. Hãy chọn một trong số đó ở mục Thuật toán, số chữ số, chu kỳ." }],
    [/period is 1 to 300/i, { en: "The period is 1 to 300 seconds. Leave it at 30 unless the site says otherwise.", vi: "Chu kỳ từ 1 tới 300 giây. Hãy để 30 nếu trang web không ghi khác." }],
    [/give the account a name/i, { en: "Give the account a name: the site, the account or both.", vi: "Hãy đặt tên cho tài khoản: trang web, tài khoản hoặc cả hai." }],
    [/is locked/i, { en: "The Authenticator is locked. Unlock it and try again.", vi: "Authenticator đang khoá. Hãy mở khoá rồi thử lại." }],
    [/at most (\d+) accounts/i, { en: "There can be at most {n} accounts. Delete one you no longer use first.", vi: "Chỉ giữ được tối đa {n} tài khoản. Hãy xoá bớt một tài khoản không dùng nữa trước." }],
  ];

  /**
   * An error as a sentence for the page: what happened and what to do next. One the host's
   * message does not explain says `doing` (what could not be done), else a general sentence.
   */
  function errorText(e, doing) {
    const msg = errorDetail(e);
    if (/cancelled/i.test(msg)) return host.t({ en: "Windows Hello was cancelled", vi: "Đã huỷ Windows Hello" });
    if (/not set up/i.test(msg)) return host.t({ en: "Windows Hello is not on this PC now. Set a Glyx PIN in Settings › Ways to unlock.", vi: "Máy này hiện không có Windows Hello. Hãy đặt PIN của Glyx trong Cài đặt › Cách mở khoá." });
    if (/wrong PIN/i.test(msg)) {
      const n = msg.match(/\((\d+) tries/)?.[1];
      return host.t({ en: "Wrong PIN", vi: "Sai PIN" }) + (n ? host.t({ en: ` (${n} tries left)`, vi: ` (còn ${n} lần thử)` }) : "");
    }
    if (/try again in (\d+)/.test(msg)) return host.t({ en: "Too many wrong PINs. Try again in {s} s", vi: "Sai PIN quá nhiều lần. Thử lại sau {s} giây" }).replace("{s}", msg.match(/try again in (\d+)/)[1]);
    if (e?.code === "PERMISSION_DENIED" && /Authenticator that comes with Glyx/.test(msg)) return host.t({ en: "Only the Authenticator that comes with Glyx can keep accounts.", vi: "Chỉ Authenticator đi kèm Glyx mới giữ được tài khoản." });
    for (const [re, text] of KNOWN) {
      const m = msg.match(re);
      if (m) return host.t(text).replace("{n}", m[1] || "");
    }
    return doing || host.t({ en: "Could not do that. Try again.", vi: "Không làm được việc này. Hãy thử lại." });
  }

  return {
    get accounts() {
      return book.accounts;
    },
    get lock() {
      return book.lock;
    },
    get error() {
      return error;
    },
    on: (f) => (listeners.add(f), () => listeners.delete(f)),
    load,
    due,
    now,
    row,
    tick,
    filter,
    title,
    sub,
    badge,
    spaced,
    errorText,
    errorDetail,
    LOCK_SVG,
  };
})();
