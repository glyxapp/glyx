// Authenticator's app screen (host.mode "panel", on the dashboard or in a window of its own): the
// accounts as a list, a row each (the code large in one column, the next beside it, one countdown
// in the header for the period they share), each with a ⋯ menu (rename, its own lock, up, down,
// delete) and a grip to drag it; Ctrl+F finds. The header, page, switches, menu, icon buttons and
// empty state are the SDK's screen kit (docs/sdk-kit.md §2), so it reads as the other apps do.
// A sheet adds one
//   - from the screen: the host reads every QR code on the screens as they are (otp.scan "screen"),
//   - from a picture: Ctrl+V or Paste has the host read the clipboard's picture ("clipboard"); a
//     dropped or chosen one this page makes grey pixels for the host to read ("image"),
//   - from a link: otpauth://totp/… or Google Authenticator's export, otpauth-migration://…,
//   - Google Authenticator's export QR code, by picture or on the screen as above,
//   - from the key, typed in, with the algorithm, digits and period when a site says them;
// and the lock: the whole app with Windows Hello (host.lock), its keys sealed while it is on.
// What a QR code held never comes back here, only the names of the accounts it added.
//
// Loaded after shared.js and before main.js; its one global is AuthScreen.
const AuthScreen = (() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    app: { en: "Authenticator", vi: "Authenticator" },
    count: { en: "{n} accounts", vi: "{n} tài khoản" },
    one: { en: "1 account", vi: "1 tài khoản" },
    find: { en: "Find an account", vi: "Tìm tài khoản" },
    add: { en: "Add an account", vi: "Thêm tài khoản" },
    addBtn: { en: "Add account", vi: "Thêm tài khoản" },
    clickHint: { en: "Click a code to copy", vi: "Bấm vào mã để sao chép" },
    newIn: { en: "New codes in {s} s", vi: "Mã mới sau {s} giây" },
    colAccount: { en: "Account", vi: "Tài khoản" },
    colCode: { en: "Sign-in code", vi: "Mã đăng nhập" },
    colNext: { en: "Next code", vi: "Mã kế tiếp" },
    grip: { en: "Drag to move (or Alt+Up, Alt+Down)", vi: "Kéo để đổi chỗ (hoặc Alt+Lên, Alt+Xuống)" },
    lockSetup: { en: "Not locked. Set up a lock", vi: "Chưa khoá. Đặt khoá" },
    close: { en: "Close", vi: "Đóng" },
    viaScreen: { en: "Scan QR on screen", vi: "Quét mã QR trên màn hình" },
    viaPicture: { en: "From a picture", vi: "Từ ảnh" },
    viaLink: { en: "otpauth:// link", vi: "Liên kết otpauth://" },
    viaGoogle: { en: "From Google Authenticator", vi: "Từ Google Authenticator" },
    viaKey: { en: "Enter secret key", vi: "Nhập khoá bí mật" },
    googleT: { en: "Move accounts from Google Authenticator", vi: "Chuyển tài khoản từ Google Authenticator" },
    googleHow: {
      en: "On the phone: Google Authenticator › ⋮ › Transfer accounts › Export accounts. Its QR code holds several accounts at once: take a picture of it and paste or drop it here, or show it on this PC's screen and click Scan screen. A link that starts with otpauth-migration:// goes in the link.",
      vi: "Trên điện thoại: Google Authenticator › ⋮ › Chuyển tài khoản › Xuất tài khoản. Mã QR đó chứa nhiều tài khoản cùng lúc: chụp ảnh rồi dán hoặc thả vào đây, hoặc cho hiện trên màn hình máy này rồi bấm Quét màn hình. Liên kết bắt đầu bằng otpauth-migration:// thì dán vào mục liên kết.",
    },
    screenT: { en: "Scan the QR code on your screen", vi: "Quét mã QR trên màn hình" },
    screenHow: {
      en: "Open the site's two-step sign-in setup so its QR code shows, then click Scan screen. Glyx leaves its own windows out of the scan, so it can stay where it is. Google Authenticator's export works too.",
      vi: "Mở trang thiết lập đăng nhập hai bước để mã QR hiện ra, rồi bấm Quét màn hình. Glyx tự bỏ qua cửa sổ của chính nó khi quét, nên không cần dời hay thu nhỏ. Mã xuất của Google Authenticator cũng được.",
    },
    readScreen: { en: "Scan screen", vi: "Quét màn hình" },
    reading: { en: "Scanning…", vi: "Đang quét…" },
    noQr: { en: "No QR code on the screen. Show it on a screen (not minimized or under another app), a little larger if it is small, and try again.", vi: "Không thấy mã QR nào trên màn hình. Hãy để mã hiện trên màn hình (không thu nhỏ, không bị ứng dụng khác che), phóng to nếu mã nhỏ, rồi thử lại." },
    noQrPic: { en: "No QR code in this picture.", vi: "Không thấy mã QR nào trong ảnh này." },
    noPicture: { en: "The clipboard has no picture. Copy the QR code (Win+Shift+S or Copy image), then paste.", vi: "Bảng tạm chưa có ảnh. Hãy sao chép mã QR (Win+Shift+S hoặc Sao chép hình ảnh) rồi dán." },
    notOtp: { en: "This QR code isn't a sign-in code.", vi: "Mã QR này không phải mã đăng nhập hai bước." },
    pictureT: { en: "Paste a picture of the QR code", vi: "Dán ảnh mã QR" },
    pictureHow: { en: "Ctrl+V anywhere here, drop a picture on this box, or choose one.", vi: "Nhấn Ctrl+V ở bất cứ đâu trong màn hình này, thả ảnh vào ô này, hoặc chọn ảnh." },
    paste: { en: "Paste", vi: "Dán ảnh" },
    choose: { en: "Choose a picture", vi: "Chọn ảnh" },
    linkLabel: { en: "otpauth:// link", vi: "Liên kết otpauth://" },
    linkHint: { en: "otpauth://totp/… as some sites give it under the QR code, or otpauth-migration://… from Google Authenticator", vi: "otpauth://totp/… như một số trang ghi dưới mã QR, hoặc otpauth-migration://… từ Google Authenticator" },
    addLink: { en: "Add", vi: "Thêm" },
    issuer: { en: "Site or app", vi: "Trang web hoặc ứng dụng" },
    issuerPh: { en: "GitHub", vi: "GitHub" },
    label: { en: "Account", vi: "Tài khoản" },
    labelPh: { en: "you@example.com", vi: "ban@example.com" },
    secret: { en: "Secret key", vi: "Khoá bí mật" },
    secretPh: { en: "JBSW Y3DP EHPK 3PXP", vi: "JBSW Y3DP EHPK 3PXP" },
    secretHint: { en: "The key the site shows when you choose to enter it by hand (\"Can't scan?\"), letters A–Z and digits 2–7", vi: "Khoá trang web hiện khi bạn chọn nhập tay (\"Không quét được?\"), gồm chữ A–Z và số 2–7" },
    more: { en: "Algorithm, digits, period (only when the site says)", vi: "Thuật toán, số chữ số, chu kỳ (chỉ khi trang web ghi rõ)" },
    algo: { en: "Algorithm", vi: "Thuật toán" },
    digits: { en: "Digits", vi: "Số chữ số" },
    period: { en: "Period (s)", vi: "Chu kỳ (giây)" },
    addKey: { en: "Add account", vi: "Thêm tài khoản" },
    added: { en: "Added: {list}", vi: "Đã thêm: {list}" },
    dup: { en: "Already here: {list}", vi: "Đã có: {list}" },
    menu: { en: "More", vi: "Tuỳ chọn khác" },
    rename: { en: "Rename", vi: "Đổi tên" },
    guardOn: { en: "Lock this code", vi: "Khoá mã này" },
    guardOff: { en: "Unlock this code", vi: "Bỏ khoá mã này" },
    up: { en: "Move up", vi: "Lên trên" },
    down: { en: "Move down", vi: "Xuống dưới" },
    remove: { en: "Delete", vi: "Xoá" },
    save: { en: "Save", vi: "Lưu" },
    cancel: { en: "Cancel", vi: "Huỷ" },
    removeQ: {
      en: "Delete {name}? This deletes its secret key from this PC and can't be undone. To sign in to {name} afterwards you'll need a code from another device or the site's recovery codes.",
      vi: "Xoá {name}? Khoá bí mật sẽ bị xoá khỏi máy này và không khôi phục được. Muốn đăng nhập {name} sau này, bạn cần mã từ thiết bị khác hoặc mã khôi phục của trang.",
    },
    removeOk: { en: "Delete account", vi: "Xoá tài khoản" },
    noneT: { en: "Your codes for two-step sign-in", vi: "Mã đăng nhập hai bước của bạn" },
    noneB: { en: "Turn on two-step sign-in on a site (GitHub, Google, your bank), then add it here one of these ways.", vi: "Bật đăng nhập hai bước trên một trang (GitHub, Google, ngân hàng…), rồi thêm vào đây bằng một trong các cách sau." },
    startScreen: { en: "Scan QR on screen", vi: "Quét mã QR trên màn hình" },
    startPicture: { en: "Paste a picture of it", vi: "Dán ảnh mã QR" },
    startKey: { en: "Enter secret key", vi: "Nhập khoá bí mật" },
    startLink: { en: "Paste an otpauth:// link", vi: "Dán liên kết otpauth://" },
    startGoogle: { en: "From Google Authenticator", vi: "Từ Google Authenticator" },
    sub: { en: "Codes for two-step sign-in", vi: "Mã đăng nhập hai bước" },
    stOff: { en: "Not locked", vi: "Chưa khoá" },
    stOpen: { en: "Unlocked · locks in {t}", vi: "Đang mở · khoá sau {t}" },
    stOpenHand: { en: "Unlocked", vi: "Đang mở" },
    stShut: { en: "Locked", vi: "Đang khoá" },
    security: { en: "Security", vi: "Bảo mật" },
    settings: { en: "Settings", vi: "Cài đặt" },
    storeT: { en: "Where the keys are kept", vi: "Khoá được lưu ở đâu" },
    nothing: { en: "No account matches", vi: "Không có tài khoản nào khớp" },
    loadFail: { en: "Could not read the accounts. Close this page and open it again.", vi: "Không đọc được danh sách tài khoản. Hãy đóng trang này rồi mở lại." },
    note: {
      en: "On this PC only, in Windows Credential Manager: not in glyx.yml, Glyx's backups or any sync. Keep each site's recovery codes in case this PC is lost.",
      vi: "Chỉ trên máy này, trong Windows Credential Manager: không có trong glyx.yml, bản sao lưu của Glyx hay đồng bộ nào. Hãy giữ mã khôi phục của từng trang phòng khi mất máy.",
    },
    big: { en: "This picture is too large. Crop it to the QR code and try again.", vi: "Ảnh quá lớn. Hãy cắt ảnh quanh mã QR rồi thử lại." },
    // The lock.
    lockT: { en: "Lock", vi: "Khoá" },
    lockWhole: { en: "Lock the whole Authenticator", vi: "Khoá cả Authenticator" },
    lockWholeHow: {
      en: "Codes show only after Windows Hello or Glyx's PIN, for the minutes below. The keys are then kept encrypted with a key only those give back, so other programs on this PC cannot read them either.",
      vi: "Mã chỉ hiện sau Windows Hello hoặc PIN của Glyx, trong số phút ở dưới. Khi đó các khoá được mã hoá bằng một khoá chỉ hai cách đó trả lại, nên các chương trình khác trên máy cũng không đọc được.",
    },
    lockWarn: {
      en: "With every way to unlock gone (the PIN forgotten and Windows Hello set up again), the keys cannot be opened: keep each site's recovery codes, and set up both ways if you can.",
      vi: "Nếu mất hết cách mở (quên PIN và Windows Hello bị thiết lập lại), các khoá sẽ không mở được nữa: hãy giữ mã khôi phục của từng trang web, và nên bật cả hai cách nếu được.",
    },

    autoLock: { en: "Lock again after", vi: "Tự khoá lại sau" },
    minutes: { en: "{n} min", vi: "{n} phút" },
    byHand: { en: "Only with Lock now", vi: "Chỉ khi bấm Khoá ngay" },
    lockNow: { en: "Lock now", vi: "Khoá ngay" },
    unlock: { en: "Unlock", vi: "Mở khoá" },
    unlockHello: { en: "Unlock with Windows Hello", vi: "Mở khoá bằng Windows Hello" },
    unlockPin: { en: "Unlock with the PIN", vi: "Mở khoá bằng PIN" },
    usePin: { en: "Use the PIN", vi: "Dùng PIN" },
    waysT: { en: "Ways to unlock", vi: "Cách mở khoá" },
    waysHow: {
      en: "Each way opens the same locks: Windows Hello here at the PC, Glyx's PIN where Windows Hello is not there (Remote Desktop, say). The PIN is asked in Glyx's own dialog.",
      vi: "Cách nào cũng mở được cùng các khoá: Windows Hello khi ngồi tại máy, PIN của Glyx khi không có Windows Hello (ví dụ qua Remote Desktop). PIN được hỏi trong hộp thoại riêng của Glyx.",
    },
    helloWay: { en: "Windows Hello", vi: "Windows Hello" },
    helloOn: { en: "On: PIN, fingerprint or face of Windows", vi: "Đang bật: PIN, vân tay hoặc khuôn mặt của Windows" },
    helloOff: { en: "Off", vi: "Đang tắt" },
    helloNone: { en: "Not on this PC now (not set up, or a Remote Desktop session)", vi: "Hiện không có trên máy này (chưa thiết lập, hoặc đang qua Remote Desktop)" },
    pinWay: { en: "Glyx PIN", vi: "PIN của Glyx" },
    pinOn: { en: "Set", vi: "Đã đặt" },
    pinOff: { en: "Not set", vi: "Chưa đặt" },
    pinSet: { en: "Set a PIN", vi: "Đặt PIN" },
    pinChange: { en: "Change PIN", vi: "Đổi PIN" },
    pinRemove: { en: "Remove PIN", vi: "Bỏ PIN" },
    pinWait: { en: "Too many wrong PINs. Try again in {s} s", vi: "Sai PIN quá nhiều lần. Thử lại sau {s} giây" },
    needWay: { en: "Set a PIN, or use Windows Hello at the PC, to lock.", vi: "Hãy đặt PIN, hoặc dùng Windows Hello tại máy, để khoá." },
    lockedT: { en: "The Authenticator is locked", vi: "Authenticator đang khoá" },
    lockedB: { en: "Its codes show once it is unlocked.", vi: "Mã sẽ hiện sau khi mở khoá." },
    perCodeT: { en: "Codes with a lock of their own", vi: "Mã có khoá riêng" },
    perCode: {
      en: "Lock a single code from its ⋯ menu. It is kept encrypted even with the lock above off, and shows only after it is opened on its own (Windows Hello or the PIN), which opens that code and nothing else.",
      vi: "Khoá riêng một mã từ menu ⋯ của nó. Mã đó luôn được mã hoá, kể cả khi khoá ở trên đang tắt, và chỉ hiện sau khi được mở riêng (Windows Hello hoặc PIN); lần mở đó chỉ mở mã đó, không mở cả ứng dụng.",
    },
    passFor: { en: "Show it for", vi: "Hiện trong" },
    seconds: { en: "{n} seconds", vi: "{n} giây" },
    secs: { en: "{s} s", vi: "{s} giây" },
    asking: { en: "Unlocking…", vi: "Đang mở khoá…" },
    // Said to a screen reader when the lock changes.
    nowLocked: { en: "The Authenticator is locked", vi: "Authenticator đã khoá" },
    nowOpen: { en: "The Authenticator is unlocked", vi: "Authenticator đã mở khoá" },
    // A field left empty, and what could not be done when the host's message says no more.
    needKey: { en: "Enter the secret key the site shows.", vi: "Hãy nhập khoá bí mật trang web hiện." },
    needLink: { en: "Paste a link that starts with otpauth://.", vi: "Hãy dán liên kết bắt đầu bằng otpauth://." },
    addFail: { en: "Could not add the account. Check what you entered and try again.", vi: "Không thêm được tài khoản. Hãy kiểm tra lại rồi thử lại." },
    scanFail: { en: "Could not scan. Try again.", vi: "Không quét được. Hãy thử lại." },
    renameFail: { en: "Could not rename the account. Try again.", vi: "Không đổi tên được tài khoản. Hãy thử lại." },
    guardFail: { en: "Could not change this code's lock. Try again.", vi: "Không đổi được khoá của mã này. Hãy thử lại." },
    moveFail: { en: "Could not move the account. Try again.", vi: "Không đổi chỗ được tài khoản. Hãy thử lại." },
    deleteFail: { en: "Could not delete the account. Try again.", vi: "Không xoá được tài khoản. Hãy thử lại." },
    lockFail: { en: "Could not change the lock. Try again.", vi: "Không đổi được khoá. Hãy thử lại." },
    // The keyboard, listed in Settings.
    keysT: { en: "Keyboard shortcuts", vi: "Phím tắt" },
    kFind: { en: "Find an account", vi: "Tìm tài khoản" },
    kCopy: { en: "Copy the code of the account in focus", vi: "Sao chép mã của tài khoản đang chọn" },
    kPaste: { en: "Add from a copied QR code picture or otpauth:// link", vi: "Thêm từ ảnh mã QR hoặc liên kết otpauth:// đã sao chép" },
    kMove: { en: "Move the account in focus up or down", vi: "Đưa tài khoản đang chọn lên hoặc xuống" },
    kEsc: { en: "Close a menu, the sheet or the rename", vi: "Đóng menu, bảng đang mở hoặc ô đổi tên" },
  });

  const ICON = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 16l-5-5-9 8.5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    key: '<circle cx="8" cy="15" r="3.5"/><path d="M10.5 12.5L19 4M16 7l2.5 2.5M14 9l2 2"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    open: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
    grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>',
    qrs: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 20h2M20 14v2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  };
  const svg = (name, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICON[name]}</svg>`;

  let cfg = { hide: false, next: true };
  let built = false;
  let query = "";
  let editing = null;
  let via = "screen";
  let drawnList = "";
  let menu = null;
  /** The period most accounts share: the header's countdown is theirs, the others count in their row. */
  let common = 30;
  let dragId = null;
  const parts = {};

  function button(text, cls = "btn", icon) {
    const b = el("button", cls);
    b.type = "button";
    b.ico = el("span", "bi");
    if (icon) b.ico.innerHTML = svg(icon, 15);
    b.label = el("span", "", text);
    b.append(...(icon ? [b.ico] : []), b.label);
    return b;
  }
  const setText = (b, text) => (b.label.textContent = text);

  function field(label, input, hint) {
    const f = el("label", "g-field", el("span", "", label), input);
    if (hint) {
      const h = el("small", "hint", hint);
      // Read with the field, and still with it when an error is added (invalid below).
      if (input.id) (h.id = `${input.id}-hint`), input.setAttribute("aria-describedby", h.id);
      f.append(h);
    }
    return f;
  }

  /**
   * A field marked wrong (or right again): aria-invalid, and the sheet's result line, where the
   * error is said, read with it after its hint.
   */
  function invalid(input, on) {
    const hint = input.id && document.getElementById(`${input.id}-hint`) ? `${input.id}-hint` : "";
    if (on) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    const ids = [hint, on ? "add-result" : ""].filter(Boolean).join(" ");
    if (ids) input.setAttribute("aria-describedby", ids);
    else input.removeAttribute("aria-describedby");
  }

  /** A way's pane, the tabpanel its tab controls. */
  function pane(p, k) {
    p.dataset.pane = k;
    p.id = `pane-${k}`;
    p.setAttribute("role", "tabpanel");
    p.setAttribute("aria-labelledby", `way-${k}`);
  }

  /** A sheet's close button: the kit's small icon button. */
  function closeButton() {
    const x = el("button", "g-icon-btn sm");
    x.type = "button";
    x.title = T("close");
    x.setAttribute("aria-label", T("close"));
    x.innerHTML = svg("x");
    x.addEventListener("click", closeSheets);
    return x;
  }

  function input(placeholder, type = "text") {
    const i = el("input");
    i.type = type;
    i.placeholder = placeholder;
    i.autocomplete = "off";
    i.spellcheck = false;
    return i;
  }

  function select(values, value, label = (v) => String(v)) {
    const s = el("select");
    for (const v of values) {
      const o = el("option", "", label(v));
      o.value = String(v);
      s.append(o);
    }
    s.value = String(value);
    return s;
  }

  // ---- Building the page, once ----

  function build() {
    built = true;
    const root = document.getElementById("root");
    // The page is the kit's narrow one (a list tool), its header the kit's (.g-apphead) as in the
    // other apps, inside the page so it lines up with the list.
    root.className = "screen g-page narrow";

    // The header: the app and its count; the lock (set it up, lock now, unlock), Settings, and the
    // one primary button. Under it, find (Ctrl+F) and the countdown the codes share.
    const h1 = el("h1");
    h1.innerHTML = svg("shield", 20);
    h1.append(T("app"));
    parts.count = el("span", "count");
    // How the lock is now, as text: the button beside it says what a click does.
    parts.status = el("span", "lock-state");
    parts.find = input(T("find"), "search");
    // Named by its own label: the label around it would give it the name "Ctrl+F".
    parts.find.setAttribute("aria-label", T("find"));
    parts.find.setAttribute("aria-keyshortcuts", "Control+F");
    parts.find.addEventListener("input", () => {
      query = parts.find.value;
      drawList(true);
    });
    parts.find.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown") return;
      const first = parts.list.querySelector(".acct[data-id]");
      if (first) e.preventDefault(), first.focus();
    });
    const findIco = el("span", "find-ico");
    findIco.innerHTML = svg("search", 15);
    const findKey = el("kbd", "", "Ctrl+F");
    findKey.setAttribute("aria-hidden", "true");
    parts.findBox = el("label", "find", findIco, parts.find, findKey);
    // No lock yet: a chip that opens Settings to set one up. A lock: a button that locks it now or
    // opens it, its words saying which.
    parts.lockSetup = el("button", "g-chip lock-setup");
    parts.lockSetup.type = "button";
    parts.lockSetup.innerHTML = svg("open", 14);
    parts.lockSetup.append(T("lockSetup"));
    parts.lockSetup.addEventListener("click", () => toggleSheet(parts.secure));
    parts.lockBtn = button(T("lockNow"), "btn lock-btn", "lock");
    parts.lockBtn.addEventListener("click", lockQuick);
    parts.gear = el("button", "g-icon-btn");
    parts.gear.type = "button";
    parts.gear.title = T("settings");
    parts.gear.setAttribute("aria-label", T("settings"));
    parts.gear.innerHTML = svg("gear", 16);
    parts.gear.addEventListener("click", () => toggleSheet(parts.secure));
    parts.addTop = button(T("addBtn"), "btn primary add-btn", "plus");
    parts.addTop.addEventListener("click", () => toggleSheet(parts.sheet));
    parts.top = el("header", "g-apphead top", h1, parts.count, parts.status, parts.lockSetup, el("span", "g-grow"), parts.lockBtn, parts.gear, parts.addTop);
    parts.hint = el("span", "copy-hint", T("clickHint"));
    parts.clockText = el("span", "clock-t");
    parts.clockBar = el("span", "clock-bar", el("i"));
    parts.clock = el("div", "clock", parts.clockText, parts.clockBar);
    parts.clock.setAttribute("aria-hidden", "true");
    parts.tools = el("div", "tools", parts.findBox, parts.hint, el("span", "grow"), parts.clock);

    parts.sheet = buildSheet();
    parts.secure = buildSecure();
    parts.banner = buildBanner();
    parts.cols = el("div", "cols", el("span"), el("div", "cols-in g-eyebrow", el("span", "c-acct", T("colAccount")), el("span", "c-code", T("colCode")), el("span", "c-next", T("colNext"))), el("span"));
    parts.cols.setAttribute("aria-hidden", "true");
    parts.list = el("div", "list");
    parts.list.setAttribute("role", "list");
    parts.book = el("div", "book", parts.cols, parts.list);
    root.replaceChildren(parts.top, parts.tools, parts.sheet, parts.secure, parts.banner, parts.book);
    dragOrder();

    // Ctrl+V anywhere but in a field: an otpauth link is added, else the host reads the
    // clipboard's picture. Both the key and the paste event can come: one paste is made of them.
    let pasted = 0;
    const editable = (t) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable;
    const pasteNow = (text = "") => {
      if (Date.now() - pasted < 600) return;
      pasted = Date.now();
      if (/^\s*otpauth(-migration)?:\/\//i.test(text)) {
        openSheet("link");
        parts.link.value = text.trim();
        return addLink();
      }
      openSheet("picture");
      readClipboard();
    };
    document.addEventListener("paste", (e) => {
      if (editable(e.target)) return;
      e.preventDefault();
      pasteNow(e.clipboardData?.getData("text") || "");
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return closeMenu() || (editing ? cancelEdit() : closeSheets());
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (mod && e.key.toLowerCase() === "v" && !editable(e.target)) setTimeout(() => pasteNow(), 120);
      // Ctrl+F: the find box, when there is one (two accounts or more).
      if (mod && !e.shiftKey && e.key.toLowerCase() === "f" && !parts.findBox.hidden) {
        e.preventDefault();
        parts.find.focus();
        parts.find.select();
      }
    });
    document.addEventListener("pointerdown", (e) => menu && !menu.contains(e.target) && !e.target.closest(".more") && closeMenu());
  }

  function buildSheet() {
    const sheet = el("section", "sheet add");
    sheet.hidden = true;
    sheet.setAttribute("aria-labelledby", "add-title");
    const head = el("div", "sheet-head", el("h2", "", T("add")), closeButton());
    head.firstChild.id = "add-title";

    // The ways, tabs down the left (a row of icons when narrow), each with its pane. The kit's
    // side nav look; the keyboard is the ARIA tabs pattern (host.ui.tabs): one tab in the Tab
    // order, the arrows, Home and End choose.
    const seg = el("div", "ways g-nav");
    parts.seg = seg;
    for (const [k, label, icon] of [["screen", T("viaScreen"), "scan"], ["picture", T("viaPicture"), "image"], ["link", T("viaLink"), "link"], ["google", T("viaGoogle"), "qrs"], ["key", T("viaKey"), "key"]]) {
      const b = el("button", "way");
      b.type = "button";
      b.id = `way-${k}`;
      b.dataset.via = k;
      b.title = label;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", `pane-${k}`);
      b.setAttribute("aria-selected", "false");
      b.innerHTML = svg(icon, 16);
      b.append(el("span", "", label));
      b.addEventListener("click", () => openSheet(k, { focus: false }));
      seg.append(b);
    }
    parts.tabs = host.ui.tabs(seg, { vertical: true, onSelect: (t) => openSheet(t.dataset.via, { focus: false }) });
    // Narrow, the ways are a row: ← and → move too.
    seg.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const ways = [...seg.children];
      const to = ways[(ways.findIndex((b) => b.dataset.via === via) + step + ways.length) % ways.length];
      openSheet(to.dataset.via, { focus: false });
      to.focus();
    });

    // The screen.
    parts.readBtn = button(T("readScreen"), "btn primary", "scan");
    parts.readBtn.addEventListener("click", () => readScreen(parts.readBtn));
    const screen = el("div", "pane center", el("div", "big-ico", ""), el("b", "", T("screenT")), el("p", "", T("screenHow")), parts.readBtn);
    screen.firstChild.innerHTML = svg("scan", 30);
    pane(screen, "screen");

    // A picture: pasted, chosen or dropped on its pane (or on Google's).
    const file = el("input");
    file.type = "file";
    file.accept = "image/*";
    file.hidden = true;
    file.addEventListener("change", () => {
      if (file.files?.[0]) readPicture(file.files[0]);
      file.value = "";
    });
    const dropZone = (drop) => {
      drop.addEventListener("dragover", (e) => {
        e.preventDefault();
        drop.classList.add("over");
      });
      drop.addEventListener("dragleave", () => drop.classList.remove("over"));
      drop.addEventListener("drop", (e) => {
        e.preventDefault();
        drop.classList.remove("over");
        const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/"));
        if (f) return readPicture(f);
        const text = e.dataTransfer?.getData("text") || "";
        if (text) {
          openSheet("link");
          parts.link.value = text.trim();
          addLink();
        }
      });
    };
    const pasteBtn = (cls) => {
      const b = button(T("paste"), cls, "image");
      b.addEventListener("click", readClipboard);
      return b;
    };
    const chooseBtn = () => {
      const b = button(T("choose"));
      b.addEventListener("click", () => file.click());
      return b;
    };
    const drop = el("div", "pane center drop", el("div", "big-ico", ""), el("b", "", T("pictureT")), el("p", "", T("pictureHow")), el("div", "acts", pasteBtn("btn primary"), chooseBtn()), file);
    drop.firstChild.innerHTML = svg("image", 30);
    pane(drop, "picture");
    dropZone(drop);

    // Google Authenticator's export: one QR code with several accounts, by picture or on screen.
    const gRead = button(T("readScreen"), "btn", "scan");
    gRead.addEventListener("click", () => readScreen(gRead));
    const google = el("div", "pane center drop", el("div", "big-ico", ""), el("b", "", T("googleT")), el("p", "", T("googleHow")), el("div", "acts", pasteBtn("btn primary"), chooseBtn(), gRead));
    google.firstChild.innerHTML = svg("qrs", 30);
    pane(google, "google");
    dropZone(google);

    // A link.
    parts.link = el("textarea");
    parts.link.id = "link-input";
    parts.link.addEventListener("input", () => invalid(parts.link, false));
    parts.link.rows = 3;
    parts.link.placeholder = "otpauth://totp/GitHub:you?secret=…&issuer=GitHub";
    parts.link.spellcheck = false;
    const addL = button(T("addLink"), "btn primary", "plus");
    addL.addEventListener("click", addLink);
    const link = el("div", "pane", field(T("linkLabel"), parts.link, T("linkHint")), el("div", "acts end", addL));
    pane(link, "link");

    // The key, typed in.
    parts.issuer = input(T("issuerPh"));
    parts.label = input(T("labelPh"));
    parts.secret = input(T("secretPh"));
    parts.secret.id = "secret-input";
    parts.secret.addEventListener("input", () => invalid(parts.secret, false));
    parts.algo = select(["SHA1", "SHA256", "SHA512"], "SHA1");
    parts.digits = select([6, 7, 8], 6);
    parts.period = input("30", "number");
    parts.period.min = "1";
    parts.period.max = "300";
    const sec = field(T("secret"), parts.secret, T("secretHint"));
    sec.classList.add("secret");
    const more = el("details", "", el("summary", "", T("more")), el("div", "grid3", field(T("algo"), parts.algo), field(T("digits"), parts.digits), field(T("period"), parts.period)));
    const addK = button(T("addKey"), "btn primary", "plus");
    addK.addEventListener("click", addKey);
    const key = el("form", "pane", el("div", "grid2", field(T("issuer"), parts.issuer), field(T("label"), parts.label)), sec, more, el("div", "acts end", addK));
    key.addEventListener("submit", (e) => (e.preventDefault(), addKey()));
    for (const i of [parts.issuer, parts.label, parts.secret]) i.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), addKey()));
    pane(key, "key");

    parts.result = el("div", "result");
    parts.result.id = "add-result";
    parts.result.setAttribute("role", "status");
    sheet.append(head, el("div", "sheet-body", seg, el("div", "sheet-main", el("div", "panes", screen, drop, link, google, key), parts.result)));
    return sheet;
  }

  function buildSecure() {
    const s = el("section", "sheet secure");
    s.hidden = true;
    s.setAttribute("aria-labelledby", "secure-title");
    const x = closeButton();
    const sw = (label, fn) => {
      const b = el("button", "g-switch");
      b.type = "button";
      b.setAttribute("role", "switch");
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => fn(b.getAttribute("aria-checked") !== "true"));
      return b;
    };
    // The ways: Windows Hello, Glyx's PIN.
    parts.helloSwitch = sw(T("helloWay"), (on) => lockCall(T("asking"), (w) => host.lock.setup({ hello: on, with: otherWay("hello", on) ?? w })));
    parts.helloState = el("p");
    parts.pinState = el("p");
    parts.pinSet = button(T("pinSet"), "btn");
    parts.pinSet.addEventListener("click", () => {
      const l = Otp.lock || {};
      const has = l.ways?.hello || l.ways?.pin;
      return lockCall("", (w) => host.lock.setup(has ? { pin: "set", with: w } : { pin: "set" }));
    });
    parts.pinRemove = button(T("pinRemove"), "btn link");
    parts.pinRemove.addEventListener("click", () => lockCall("", (w) => host.lock.setup({ pin: "remove", with: otherWay("pin", false) ?? w })));
    // The app's lock.
    parts.lockSwitch = sw(T("lockWhole"), (on) => lockCall(T("asking"), (w) => host.lock.setup({ on, with: w })));
    parts.auto = select([1, 5, 15, 60, 0], 5, (m) => (m ? T("minutes", { n: m }) : T("byHand")));
    parts.auto.addEventListener("change", () => host.lock.setup({ autoLock: Number(parts.auto.value) }).then(() => Otp.load()).catch(lockFailed));
    parts.auto.setAttribute("aria-label", T("autoLock"));
    parts.pass = select([10, 30, 60, 300], 30, (n) => (n < 60 ? T("seconds", { n }) : T("minutes", { n: n / 60 })));
    parts.pass.addEventListener("change", () => host.lock.setup({ passSeconds: Number(parts.pass.value) }).then(() => Otp.load()).catch(lockFailed));
    parts.pass.setAttribute("aria-label", T("passFor"));
    parts.lockNow = button(T("lockNow"), "btn", "lock");
    parts.lockNow.addEventListener("click", () => host.lock.lock().then(() => Otp.load()));
    parts.needWay = el("p", "warn", T("needWay"));
    parts.lockResult = el("div", "result");
    parts.lockResult.setAttribute("role", "status");
    parts.autoRow = el("div", "set-row", el("span", "", T("autoLock")), parts.auto, el("span", "grow"), parts.lockNow);
    const store = el("div", "store");
    store.innerHTML = svg("shield", 16);
    store.append(el("div", "set-text", el("b", "", T("storeT")), el("p", "", T("note"))));
    // The keyboard: every shortcut the page has, in the one place the apps list them.
    const keys = el("dl", "keys");
    for (const [combo, what] of [[["Ctrl", "F"], T("kFind")], [["Enter"], T("kCopy")], [["Ctrl", "V"], T("kPaste")], [["Alt", "↑"], T("kMove")], [["Esc"], T("kEsc")]]) {
      const dt = el("dt");
      combo.forEach((k, i) => dt.append(...(i ? ["+"] : []), el("kbd", "", k)));
      if (combo[1] === "↑") dt.append(" ", el("kbd", "", "↓"));
      keys.append(dt, el("dd", "", what));
    }
    const head = el("div", "sheet-head", el("h2", "", T("settings")), x);
    head.firstChild.id = "secure-title";
    s.append(
      head,
      store,
      el("div", "set-group", el("div", "set-text", el("b", "", T("waysT")), el("p", "", T("waysHow"))),
        el("div", "way-row", el("span", "way-ico", ""), el("div", "set-text", el("b", "", T("helloWay")), parts.helloState), parts.helloSwitch),
        el("div", "way-row", el("span", "way-ico", ""), el("div", "set-text", el("b", "", T("pinWay")), parts.pinState), parts.pinSet, parts.pinRemove)),
      parts.needWay,
      el("div", "set-row", el("div", "set-text", el("b", "", T("lockWhole")), el("p", "", T("lockWholeHow")), el("p", "warn", T("lockWarn"))), parts.lockSwitch),
      parts.autoRow,
      el("div", "set-row", el("div", "set-text", el("b", "", T("perCodeT")), el("p", "", T("perCode")))),
      el("div", "set-row", el("span", "", T("passFor")), parts.pass),
      parts.lockResult,
      el("div", "set-group keys-group", el("div", "set-text", el("b", "", T("keysT"))), keys),
    );
    const icons = s.querySelectorAll(".way-ico");
    if (icons[0]) icons[0].innerHTML = svg("open", 18);
    if (icons[1]) icons[1].innerHTML = svg("key", 18);
    return s;
  }

  /** The header's lock button: the app locked now, opened, or Settings when it has no lock yet. */
  function lockQuick() {
    const l = Otp.lock || {};
    if (!l.on) return toggleSheet(parts.secure);
    if (l.unlocked) return host.lock.lock().then(() => Otp.load());
    parts.unlockGo.click();
  }

  /**
   * The way that opens the lock for a change of the ways: taking `way` away (or adding Windows
   * Hello) is proven with the other one when there is one.
   */
  function otherWay(way, adding) {
    const w = Otp.lock?.ways || {};
    if (way === "hello" && adding) return w.pin ? "pin" : null;
    if (way === "hello") return w.pin ? "pin" : "hello";
    return w.hello && Otp.lock?.available ? "hello" : "pin";
  }

  function buildBanner() {
    const b = el("div", "banner");
    b.hidden = true;
    const ico = el("span", "big-ico");
    ico.innerHTML = svg("lock", 22);
    const open = (go, way) => async () => {
      const label = go.label.textContent;
      setText(go, T("asking"));
      try {
        await host.lock.unlock({ with: way() });
        await Otp.load();
      } catch (e) {
        if (e?.code !== "CANCELLED") toastFail(e, "lockFail");
      }
      setText(go, label);
    };
    parts.unlockGo = button(T("unlock"), "btn primary", "open");
    parts.unlockGo.addEventListener("click", open(parts.unlockGo, () => Otp.lock?.way));
    parts.unlockPin = button(T("usePin"), "btn");
    parts.unlockPin.addEventListener("click", open(parts.unlockPin, () => "pin"));
    b.append(ico, el("div", "set-text", el("b", "", T("lockedT")), el("p", "", T("lockedB"))), el("div", "acts", parts.unlockPin, parts.unlockGo));
    return b;
  }

  function toggleSheet(which) {
    const open = which.hidden;
    closeSheets();
    if (open && which === parts.sheet) openSheet(via);
    else if (open) which.hidden = false;
    drawLock();
  }

  /**
   * The add sheet open on way `k`. From a tab the focus stays on the tab (the tabs pattern); from
   * elsewhere it goes to the way's first field, or to its tab when it has none.
   */
  function openSheet(k, { focus = true } = {}) {
    via = k;
    parts.secure.hidden = true;
    parts.sheet.hidden = false;
    for (const b of parts.seg.children) b.setAttribute("aria-selected", String(b.dataset.via === k));
    parts.tabs.sync();
    for (const p of parts.sheet.querySelectorAll(".pane")) p.hidden = p.dataset.pane !== k;
    drawLock();
    if (!focus) return;
    if (k === "link") parts.link.focus();
    else if (k === "key") parts.issuer.focus();
    else parts.seg.querySelector(`[data-via="${k}"]`)?.focus();
  }

  function closeSheets() {
    // The focus in a sheet goes back to the header button that opens it, not to the page.
    const back = parts.sheet.contains(document.activeElement) ? parts.addTop : parts.secure.contains(document.activeElement) ? parts.gear : null;
    parts.sheet.hidden = true;
    parts.secure.hidden = true;
    back?.focus();
    say("");
    sayLock("");
    return true;
  }

  /** The sheet's result line; `detail` (the host's own words) in its tooltip only. */
  function say(text, tone = "ok", detail = "") {
    parts.result.textContent = text;
    parts.result.className = `result ${tone}`;
    parts.result.title = detail;
  }
  function sayLock(text, tone = "ok", detail = "") {
    parts.lockResult.textContent = text;
    parts.lockResult.className = `result ${tone}`;
    parts.lockResult.title = detail;
  }
  const lockFailed = (e) => sayLock(Otp.errorText(e, T("lockFail")), "err", Otp.errorDetail(e));
  /** A toast for what could not be done; the host's own words go to the console. */
  function toastFail(e, doing) {
    console.warn(Otp.errorDetail(e));
    host.toast(Otp.errorText(e, T(doing)));
  }

  const names = (list) => list.map((a) => (a.issuer && a.label ? `${a.issuer} (${a.label})` : a.issuer || a.label)).join(", ");

  /** Says what `otp.add` or `otp.scan` did, and shows the list again. */
  function report(r, { noneText } = {}) {
    const added = r?.added || [];
    const dups = r?.duplicates || [];
    const lines = [];
    if (added.length) lines.push(T("added", { list: names(added) }));
    if (dups.length) lines.push(T("dup", { list: names(dups) }));
    if (!added.length && !dups.length) {
      if (r?.found && r?.reason) return say(T("notOtp"), "warn", r.reason);
      return say(noneText || "", "warn");
    }
    say(lines.join(" · "), added.length ? "ok" : "warn");
    Otp.load();
    return added.length > 0;
  }

  /** What could not be done, said in the sheet; a field it is about marked wrong. */
  function fail(e, doing = "addFail") {
    say(Otp.errorText(e, T(doing)), "err", Otp.errorDetail(e));
    const msg = Otp.errorDetail(e);
    if (via === "key" && /secret|base32/i.test(msg)) invalid(parts.secret, true);
    if (via === "link" && /otpauth|export link/i.test(msg)) invalid(parts.link, true);
  }

  /** The app's lock opened first when it is on and closed: adding seals with its key. */
  async function opened() {
    const l = Otp.lock;
    if (l?.on && !l.unlocked) {
      await host.lock.unlock({ with: l.way });
      await Otp.load();
    }
  }

  async function busy(b, text, job, doing = "addFail") {
    if (b?.disabled) return;
    const label = b?.label.textContent;
    if (b) (b.disabled = true), setText(b, text);
    try {
      await opened();
      await job();
    } catch (e) {
      if (e?.code === "CANCELLED") say("");
      else fail(e, doing);
    } finally {
      if (b) (b.disabled = false), setText(b, label);
    }
  }

  const readScreen = (b = parts.readBtn) => busy(b, T("reading"), async () => (say(""), report(await host.otp.scan({ from: "screen" }), { noneText: T("noQr") })), "scanFail");

  function readClipboard() {
    say(T("reading"), "ok");
    return busy(null, "", async () => {
      const r = await host.otp.scan({ from: "clipboard" });
      report(r, { noneText: r?.picture === false ? T("noPicture") : T("noQrPic") });
    }, "scanFail");
  }

  /** A picture as grey pixels, at most 2048 px on its longer side; see-through is white. */
  async function grey(blob) {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const px = ctx.getImageData(0, 0, w, h).data;
    const g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    let bin = "";
    for (let i = 0; i < g.length; i += 0x8000) bin += String.fromCharCode.apply(null, g.subarray(i, i + 0x8000));
    return { w, h, grey: btoa(bin) };
  }

  function readPicture(file) {
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) return say(T("big"), "err");
    say(T("reading"), "ok");
    return busy(null, "", async () => report(await host.otp.scan(Object.assign({ from: "image" }, await grey(file))), { noneText: T("noQrPic") }), "scanFail");
  }

  function addLink() {
    const link = parts.link.value.trim();
    if (!link) {
      say(T("needLink"), "err");
      invalid(parts.link, true);
      return parts.link.focus();
    }
    invalid(parts.link, false);
    say("");
    return busy(null, "", async () => {
      if (report(await host.otp.add({ link }))) parts.link.value = "";
    });
  }

  function addKey() {
    say("");
    const account = {
      issuer: parts.issuer.value.trim(),
      label: parts.label.value.trim(),
      secret: parts.secret.value,
      algo: parts.algo.value,
      digits: Number(parts.digits.value),
      period: Number(parts.period.value) || 30,
    };
    if (!account.secret.trim()) {
      say(T("needKey"), "err");
      invalid(parts.secret, true);
      return parts.secret.focus();
    }
    invalid(parts.secret, false);
    return busy(null, "", async () => {
      if (report(await host.otp.add(account))) {
        for (const i of [parts.issuer, parts.label, parts.secret]) i.value = "";
        parts.issuer.focus();
      }
    });
  }

  // ---- The lock ----

  /** A change of the locks, opened the usual way (`job(way)`); the PIN dialog is the shell's. */
  async function lockCall(text, job) {
    sayLock(text, "ok");
    try {
      await job(Otp.lock?.way || "hello");
      sayLock("");
    } catch (e) {
      if (e?.code === "CANCELLED") sayLock("");
      else lockFailed(e);
    }
    Otp.load();
  }

  function mmss(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return s >= 60 ? T("minutes", { n: Math.ceil(s / 60) }) : T("secs", { s });
  }

  /** How the lock was at the last draw, to say a change of it once. */
  let wasShut = null;

  /** The lock's button, sheet and banner as the lock is now. */
  function drawLock() {
    const l = Otp.lock || { on: false, available: true, ways: {} };
    const ways = l.ways || {};
    const shut = l.on && !l.unlocked;
    // No lock: the chip to set one up, and no lock button (it would open the same Settings as the
    // gear beside it). A lock: how it is, as text, and a button that says what it does.
    parts.lockSetup.hidden = !!l.on;
    parts.status.hidden = !l.on;
    const state = !l.on ? "" : shut ? T("stShut") : l.until ? T("stOpen", { t: mmss(l.until - Date.now()) }) : T("stOpenHand");
    if (parts.status.textContent !== state) parts.status.textContent = state;
    parts.gear.setAttribute("aria-expanded", String(!parts.secure.hidden));
    parts.addTop.setAttribute("aria-expanded", String(!parts.sheet.hidden));
    // Locked with accounts, the banner under the header has the way to unlock: not twice.
    parts.lockBtn.hidden = !l.on || (shut && Otp.accounts.length > 0);
    const lockText = shut ? (l.way === "pin" ? T("unlockPin") : T("unlockHello")) : T("lockNow");
    const lockIco = shut ? "open" : "lock";
    if (parts.lockBtn.dataset.ico !== lockIco) (parts.lockBtn.ico.innerHTML = svg(lockIco, 15)), (parts.lockBtn.dataset.ico = lockIco);
    if (parts.lockBtn.label.textContent !== (shut ? T("unlock") : T("lockNow"))) setText(parts.lockBtn, shut ? T("unlock") : T("lockNow"));
    parts.lockBtn.title = lockText;
    // A change of the lock, said once (not at the first draw).
    const nowShut = l.on ? !!shut : null;
    if (wasShut !== null && nowShut !== null && nowShut !== wasShut) host.ui.announce(nowShut ? T("nowLocked") : T("nowOpen"));
    wasShut = nowShut;
    // The ways.
    parts.helloSwitch.setAttribute("aria-checked", String(!!ways.hello));
    parts.helloSwitch.disabled = !l.available;
    parts.helloState.textContent = !l.available ? T("helloNone") : ways.hello ? T("helloOn") : T("helloOff");
    parts.pinState.textContent = l.pinWait ? T("pinWait", { s: l.pinWait }) : ways.pin ? T("pinOn") : T("pinOff");
    setText(parts.pinSet, ways.pin ? T("pinChange") : T("pinSet"));
    parts.pinRemove.hidden = !ways.pin;
    // A lock needs a way that works here: Windows Hello on this PC, or a PIN.
    const can = !!(ways.pin || l.available);
    parts.needWay.hidden = can;
    parts.lockSwitch.setAttribute("aria-checked", String(!!l.on));
    parts.lockSwitch.disabled = !can && !l.on;
    parts.autoRow.hidden = !l.on;
    parts.lockNow.hidden = !l.on || shut;
    if (document.activeElement !== parts.auto) parts.auto.value = String(l.autoLock ?? 5);
    if (document.activeElement !== parts.pass) parts.pass.value = String(l.passSeconds ?? 30);
    parts.banner.hidden = !shut || !Otp.accounts.length;
    setText(parts.unlockGo, l.way === "pin" ? T("unlockPin") : T("unlockHello"));
    parts.unlockPin.hidden = !(l.way === "hello" && ways.pin);
  }

  // ---- The list ----

  /** The period most of `list` share (30 s when it is among the most, else the shortest of them). */
  function commonPeriod(list) {
    const n = new Map();
    for (const a of list) n.set(a.period, (n.get(a.period) || 0) + 1);
    const most = Math.max(0, ...n.values());
    const top = [...n].filter(([, c]) => c === most).map(([p]) => p);
    return !top.length || top.includes(30) ? 30 : Math.min(...top);
  }

  function drawList(force) {
    const list = Otp.accounts;
    parts.count.textContent = list.length === 1 ? T("one") : list.length ? T("count", { n: list.length }) : "";
    common = commonPeriod(list);
    drawLock();
    const key = `${list.map((a) => `${a.id}:${a.issuer}:${a.label}:${a.guard}:${a.period}`).join("|")}|${query}|${editing}|${Otp.error ? Otp.errorText(Otp.error) : ""}`;
    if (!force && key === drawnList) return drawClock();
    drawnList = key;
    closeMenu();
    parts.list.classList.toggle("hide", !!cfg.hide);
    const rows = !Otp.error && list.length > 0;
    parts.findBox.hidden = !!Otp.error || list.length < 2;
    parts.hint.hidden = !rows;
    // With no account the tools row (find, the hint, the countdown) has nothing to show, and its
    // line would divide the header from nothing.
    parts.tools.hidden = !rows;
    parts.list.classList.toggle("empty", !rows);
    parts.book.classList.toggle("mixed", list.some((a) => a.period !== common));
    if (Otp.error) {
      parts.cols.hidden = true;
      const e = el("div", "g-empty small", el("h2", "", Otp.errorText(Otp.error, T("loadFail"))));
      e.title = Otp.errorDetail(Otp.error);
      parts.list.replaceChildren(e);
      return drawClock();
    }
    if (!list.length) {
      parts.cols.hidden = true;
      parts.list.replaceChildren(emptyState());
      return drawClock();
    }
    const shown = Otp.filter(list, query);
    parts.cols.hidden = !shown.length;
    if (!shown.length) {
      parts.list.replaceChildren(el("div", "g-empty small", el("p", "", T("nothing"))));
      return drawClock();
    }
    const canMove = !query && list.length > 1;
    // The rows are new: the focus goes back to the button that had it (by its data-key).
    host.ui.keepFocus(parts.list, () => parts.list.replaceChildren(...shown.map((a) => (a.id === editing ? editRow(a) : accountRow(a, canMove)))));
    Otp.tick(parts.list, cfg);
    drawClock();
  }

  /**
   * The countdown the codes of the common period share: "New codes in 4 s" and a thin bar, amber in
   * the last seconds as the codes are. Hidden while none of them shows a code (locked, or none).
   */
  function drawClock() {
    const t = Otp.now();
    const a = Otp.error ? null : Otp.accounts.find((x) => x.period === common && x.code && !x.locked);
    parts.clock.hidden = !a;
    if (!a) return;
    const stale = a.until <= t;
    const left = stale ? common : Math.max(0, Math.ceil(a.until - t));
    const frac = stale ? 1 : left / common;
    const prev = Number(parts.clock.dataset.f || 0);
    parts.clock.dataset.f = String(frac);
    parts.clockBar.classList.toggle("jump", frac > prev + 0.001);
    parts.clockBar.firstChild.style.width = `${(frac * 100).toFixed(2)}%`;
    parts.clock.classList.toggle("soon", !stale && left <= Math.min(7, Math.ceil(common / 4)));
    const text = T("newIn", { s: left });
    if (parts.clockText.textContent !== text) parts.clockText.textContent = text;
  }

  /** No account yet: the kit's empty state, its way in the five ways the add sheet has. */
  function emptyState() {
    const ico = el("span", "g-empty-icon sk-deco");
    ico.innerHTML = svg("shield", 30);
    const way = (k, icon, text) => {
      const b = el("button", "start sk-deco");
      b.type = "button";
      b.innerHTML = svg(icon, 18);
      b.append(el("span", "", text));
      b.insertAdjacentHTML("beforeend", svg("chev", 15));
      b.addEventListener("click", () => openSheet(k));
      return b;
    };
    return el("div", "g-empty none", ico, el("h2", "", T("noneT")), el("p", "", T("noneB")),
      el("div", "g-empty-actions starts", way("screen", "scan", T("startScreen")), way("picture", "image", T("startPicture")), way("key", "key", T("startKey")), way("link", "link", T("startLink")), way("google", "qrs", T("startGoogle"))));
  }

  /**
   * An account's row: a grip to drag it (Alt+Up, Alt+Down from the row), the account as a button
   * that copies its code, and its ⋯ menu. An account whose period is not the common one counts
   * its own seconds in the row.
   */
  function accountRow(a, canMove) {
    const r = el("div", "row sk-deco");
    r.dataset.id = a.id;
    r.setAttribute("role", "listitem");
    const grip = el("span", `grip${canMove ? "" : " off"}`);
    grip.innerHTML = svg("grip", 16);
    grip.title = T("grip");
    grip.setAttribute("aria-hidden", "true");
    grip.addEventListener("pointerdown", () => canMove && (r.draggable = true));
    const b = Otp.row(a, { line: true });
    b.classList.toggle("own", a.period !== common);
    b.addEventListener("keydown", (e) => {
      if (!e.altKey || !canMove || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      move(a.id, e.key === "ArrowUp" ? -1 : 1);
    });
    const more = el("button", "g-icon-btn sm more");
    more.type = "button";
    more.dataset.key = `more:${a.id}`;
    more.title = T("menu");
    more.setAttribute("aria-label", `${T("menu")}: ${Otp.title(a)}`);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.innerHTML = svg("more", 16);
    more.addEventListener("click", (e) => (e.stopPropagation(), menu?.dataset.id === a.id ? closeMenu() : openMenu(a, more)));
    r.classList.toggle("guarded", !!a.guard);
    r.append(grip, b, more);
    return r;
  }

  /** Dragging a row by its grip puts it where it is dropped, between two others. */
  function dragOrder() {
    const list = parts.list;
    const clear = () => list.querySelectorAll(".drop-before, .drop-after").forEach((r) => r.classList.remove("drop-before", "drop-after"));
    const end = () => {
      dragId = null;
      clear();
      list.querySelectorAll(".row[draggable=true], .row.dragging").forEach((r) => ((r.draggable = false), r.classList.remove("dragging")));
    };
    // A press on a grip that did not become a drag leaves the row as it was.
    document.addEventListener("pointerup", () => !dragId && end());
    list.addEventListener("dragstart", (e) => {
      const r = e.target instanceof Element && e.target.closest(".row[data-id]");
      if (!r?.draggable) return;
      closeMenu();
      dragId = r.dataset.id;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-glyx-account", dragId);
      r.classList.add("dragging");
    });
    list.addEventListener("dragover", (e) => {
      if (!dragId) return;
      const r = e.target instanceof Element && e.target.closest(".row[data-id]");
      if (!r) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const box = r.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      if (r.classList.contains(after ? "drop-after" : "drop-before")) return;
      clear();
      if (r.dataset.id !== dragId) r.classList.add(after ? "drop-after" : "drop-before");
    });
    list.addEventListener("drop", (e) => {
      if (!dragId) return;
      e.preventDefault();
      const at = list.querySelector(".drop-before, .drop-after");
      const id = dragId;
      end();
      if (!at) return;
      const ids = Otp.accounts.map((x) => x.id).filter((x) => x !== id);
      const j = ids.indexOf(at.dataset.id);
      if (j < 0) return;
      ids.splice(at.classList.contains("drop-after") ? j + 1 : j, 0, id);
      reorder(ids, id);
    });
    list.addEventListener("dragend", end);
  }

  function openMenu(a, anchor) {
    closeMenu();
    const list = Otp.accounts;
    const i = list.findIndex((x) => x.id === a.id);
    const m = el("div", "g-menu menu");
    m.setAttribute("role", "menu");
    m.setAttribute("aria-label", Otp.title(a));
    m.dataset.id = a.id;
    const item = (icon, text, fn, { disabled = false, danger = false } = {}) => {
      const b = el("button", `g-mi mi${danger ? " danger" : ""}`);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.disabled = disabled;
      b.innerHTML = svg(icon, 15);
      b.append(el("span", "", text));
      b.addEventListener("click", () => (closeMenu(), fn()));
      m.append(b);
    };
    item("edit", T("rename"), () => ((editing = a.id), drawList(true)));
    item(a.guard ? "open" : "lock", a.guard ? T("guardOff") : T("guardOn"), () => guard(a, !a.guard), { disabled: !a.guard && !(Otp.lock?.ways?.pin || Otp.lock?.available) });
    item("up", T("up"), () => move(a.id, -1), { disabled: i <= 0 || !!query });
    item("down", T("down"), () => move(a.id, 1), { disabled: i >= list.length - 1 || !!query });
    m.append(el("hr"));
    item("del", T("remove"), () => remove(a), { danger: true });
    anchor.closest(".row").append(m);
    anchor.setAttribute("aria-expanded", "true");
    // Near the bottom of the window it opens upward.
    if (m.getBoundingClientRect().bottom > innerHeight - 8) m.classList.add("up");
    menu = m;
    m.querySelector(".mi:not(:disabled)")?.focus();
    m.addEventListener("keydown", (e) => {
      const items = [...m.querySelectorAll(".mi:not(:disabled)")];
      const at = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") items[(at + 1) % items.length]?.focus(), e.preventDefault();
      if (e.key === "ArrowUp") items[(at - 1 + items.length) % items.length]?.focus(), e.preventDefault();
    });
  }

  function closeMenu() {
    if (!menu) return false;
    const anchor = menu.closest(".row")?.querySelector(".more");
    anchor?.setAttribute("aria-expanded", "false");
    menu.remove();
    menu = null;
    anchor?.focus();
    return true;
  }

  function cancelEdit() {
    editing = null;
    drawList(true);
    return true;
  }

  function editRow(a) {
    const issuer = input(T("issuerPh"));
    issuer.value = a.issuer;
    const label = input(T("labelPh"));
    label.value = a.label;
    const save = button(T("save"), "btn primary");
    const cancel = button(T("cancel"), "btn link");
    const done = async () => {
      try {
        await host.otp.rename({ id: a.id, issuer: issuer.value.trim(), label: label.value.trim() });
        editing = null;
        await Otp.load();
        drawList(true);
      } catch (e) {
        toastFail(e, "renameFail");
      }
    };
    save.addEventListener("click", done);
    cancel.addEventListener("click", cancelEdit);
    for (const i of [issuer, label]) i.addEventListener("keydown", (e) => e.key === "Enter" && done());
    const r = el("div", "row editing sk-deco", el("div", "edit", field(T("issuer"), issuer), field(T("label"), label), save, cancel));
    setTimeout(() => issuer.focus());
    return r;
  }

  async function guard(a, on) {
    try {
      await host.lock.guard({ item: a.id, on, with: Otp.lock?.way });
      await Otp.load();
      drawList(true);
    } catch (e) {
      if (e?.code !== "CANCELLED") toastFail(e, "guardFail");
    }
  }

  async function move(id, step) {
    const ids = Otp.accounts.map((a) => a.id);
    const i = ids.indexOf(id);
    const j = i + step;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return reorder(ids, document.activeElement?.closest?.(".row")?.dataset.id === id ? id : null);
  }

  /** The accounts in the order `ids`; the row of `focus` keeps the keyboard after the redraw. */
  async function reorder(ids, focus) {
    if (ids.join("|") === Otp.accounts.map((a) => a.id).join("|")) return;
    try {
      await host.otp.reorder({ ids });
      await Otp.load();
      if (focus) parts.list.querySelector(`.row[data-id="${CSS.escape(focus)}"] .acct`)?.focus();
    } catch (e) {
      toastFail(e, "moveFail");
    }
  }

  async function remove(a) {
    const name = a.issuer && a.label ? `${a.issuer} (${a.label})` : Otp.title(a);
    if (!(await host.confirm(T("removeQ", { name }), { ok: T("removeOk") }))) return;
    try {
      await host.otp.remove({ id: a.id });
      await Otp.load();
    } catch (e) {
      toastFail(e, "deleteFail");
    }
  }

  return {
    render(c) {
      cfg = Object.assign(cfg, c);
      if (!built) build();
      drawList(false);
      Otp.tick(parts.list, cfg);
    },
    changed() {
      if (built) drawList(false);
    },
  };
})();
