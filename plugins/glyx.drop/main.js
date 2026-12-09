// Send on LAN (docs/lan-drop.md): the devices of this network and the files that went between
// them, on a card and on the app's screen (host.mode "panel"). Everything goes through host.lan:
// the page never sees an address or a path, the user picks each file in Windows' own picker, and
// Glyx itself asks before a file comes in. What it shows comes again when the host says something
// moved (host.lan.on), never on a timer of its own.
(() => {
  const T = host.strings({
    title: { en: "Send on LAN", vi: "Gửi trong LAN" },
    nearby: { en: "Nearby", vi: "Gần đây" },
    transfers: { en: "Transfers", vi: "Đã gửi và nhận" },
    send: { en: "Send…", vi: "Gửi…" },
    sendTo: { en: "Send files to {name}", vi: "Gửi tệp tới {name}" },
    rescan: { en: "Search again", vi: "Tìm lại" },
    none: { en: "No device found yet. Devices with Glyx or LocalSend on this network show up here.", vi: "Chưa thấy máy nào. Các máy có Glyx hoặc LocalSend trong mạng này sẽ hiện ở đây." },
    noneShort: { en: "No device yet", vi: "Chưa thấy máy nào" },
    getApp: { en: "On a phone: install LocalSend (free, open source) and open it on the same Wi-Fi.", vi: "Trên điện thoại: cài LocalSend (miễn phí, mã nguồn mở) và mở nó trong cùng mạng Wi-Fi." },
    nothing: { en: "Nothing sent or received yet.", vi: "Chưa gửi hay nhận gì." },
    running: { en: "{name} is visible on this network", vi: "{name} đang hiện trong mạng này" },
    sendOnly: { en: "{name} sends only: others cannot send to it (Settings › Local network)", vi: "{name} chỉ gửi đi: máy khác không gửi tới được (Cài đặt › Mạng nội bộ)" },
    public: { en: "Off: Windows calls this network Public. Glyx reaches no device on it.", vi: "Tắt: Windows xếp mạng này là Công cộng. Glyx không kết nối máy nào trên mạng này." },
    offline: { en: "Not on a network now.", vi: "Hiện không ở trong mạng nào." },
    revoked: { en: "Turned off in Settings › Local network.", vi: "Đã bị tắt trong Cài đặt › Mạng nội bộ." },
    error: { en: "Not running: {error}", vi: "Không chạy: {error}" },
    to: { en: "To {name}", vi: "Tới {name}" },
    from: { en: "From {name}", vi: "Từ {name}" },
    files: { en: "{n} files", vi: "{n} tệp" },
    asking: { en: "Waiting for {name} to accept", vi: "Đang chờ {name} đồng ý" },
    sending: { en: "Sending", vi: "Đang gửi" },
    receiving: { en: "Receiving", vi: "Đang nhận" },
    done: { en: "Done", vi: "Xong" },
    declined: { en: "Declined", vi: "Bị từ chối" },
    failed: { en: "Failed: {error}", vi: "Lỗi: {error}" },
    cancelled: { en: "Cancelled", vi: "Đã huỷ" },
    open: { en: "Open", vi: "Mở" },
    show: { en: "Show in folder", vi: "Mở thư mục" },
    cancel: { en: "Cancel", vi: "Huỷ" },
    seen: { en: "seen {when}", vi: "thấy {when}" },
    openApp: { en: "Open", vi: "Mở" },
  });
  const el = host.el;
  const ICON = {
    desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    out: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    in: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  };
  const svg = (name) => {
    const s = el("span", "");
    s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ICON.desktop}</svg>`;
    return s.firstChild;
  };
  const size = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`);

  const root = document.getElementById("root");
  let status = null;
  let peers = [];
  let transfers = [];
  let problem = null;

  async function load() {
    try {
      status = await host.lan.status();
      problem = status.network !== "private" ? status.network : status.error ? "error" : null;
      if (!problem) {
        [peers, transfers] = await Promise.all([host.lan.peers(), host.lan.transfers()]);
      } else {
        peers = [];
      }
    } catch (e) {
      problem = e?.code === "REVOKED" ? "revoked" : e?.code === "OFFLINE" ? "none" : "error";
      status = { ...(status || {}), error: e?.message || String(e) };
    }
    draw();
  }

  // What the host says moved: drawn again, a few at once as one.
  let soon = 0;
  const again = () => {
    clearTimeout(soon);
    soon = setTimeout(load, 120);
  };
  host.lan.on("peers", again);
  host.lan.on("transfer", again);
  host.lan.on("received", again);

  async function send(p) {
    try {
      await host.lan.pickAndSend(p.id);
    } catch (e) {
      host.toast?.(e?.message || String(e));
    }
    load();
  }

  function deviceRow(p) {
    const b = el("button", "btn small", T("send"));
    b.title = T("sendTo", { name: p.name });
    b.setAttribute("aria-label", T("sendTo", { name: p.name }));
    b.onclick = () => send(p);
    const sub = [p.model && p.model !== p.name ? p.model : "", T("seen", { when: host.format.relative(p.seen) })].filter(Boolean).join(" · ");
    const row = el("div", "dev", el("span", "ico", svg(p.kind)), el("div", "who", el("b", "", p.name), el("small", "", sub)), b);
    row.title = p.name;
    return row;
  }

  function stateText(t) {
    if (t.state === "asking") return T("asking", { name: t.peerName });
    if (t.state === "failed") return T("failed", { error: t.error || "?" });
    if (t.state === "sending" || t.state === "receiving") return `${T(t.state)} · ${size(t.done)} / ${size(t.size)}`;
    return T(t.state);
  }

  function transferRow(t) {
    const name = t.files.length === 1 ? t.files[0].name : T("files", { n: t.files.length });
    const who = T(t.dir === "out" ? "to" : "from", { name: t.peerName });
    const small = el("small", "", `${who} · ${size(t.size)} · ${stateText(t)}`);
    const text = el("div", "who", el("b", "", name), small);
    if (t.state === "sending" || t.state === "receiving") {
      // A <progress>: no style to set from the page, and read out as a percentage.
      const bar = el("progress", "bar");
      bar.max = t.size || 1;
      bar.value = t.done;
      bar.setAttribute("aria-label", name);
      text.append(bar);
    }
    const acts = el("div", "acts");
    const got = t.files.find((f) => f.fileId);
    if (t.dir === "in" && got) {
      const o = el("button", "btn small", T("open"));
      o.onclick = () => host.lan.open(got.fileId).catch((e) => host.toast?.(e?.message || String(e)));
      const f = el("button", "btn small", T("show"));
      f.onclick = () => host.lan.open(got.fileId, { reveal: true }).catch((e) => host.toast?.(e?.message || String(e)));
      // The card has room for one: Open; the screen for both.
      acts.append(...(host.mode === "panel" ? [o, f] : [o]));
    }
    if (["asking", "sending", "receiving"].includes(t.state)) {
      const c = el("button", "btn small", T("cancel"));
      c.onclick = () => host.lan.cancel(t.id).then(load, load);
      acts.append(c);
    }
    return el("div", `tr${t.state === "failed" ? " bad" : ""}`, el("span", "dir", svg(t.dir)), text, acts);
  }

  function problemText() {
    if (problem === "public") return T("public");
    if (problem === "none") return T("offline");
    if (problem === "revoked") return T("revoked");
    return T("error", { error: status?.error || "?" });
  }

  function drawCard() {
    const parts = [];
    if (problem) {
      parts.push(el("p", "note warn", problemText()));
    } else {
      const list = el("div", "devs");
      list.dataset.part = "collection";
      for (const p of peers) list.append(deviceRow(p));
      parts.push(peers.length ? list : el("p", "note", T("noneShort")));
      const recent = transfers.slice(0, 3);
      if (recent.length) parts.push(el("h3", "sec", T("transfers")), ...recent.map(transferRow));
    }
    root.className = "card";
    host.ui.keepFocus(root, () => root.replaceChildren(...parts));
  }

  function drawScreen() {
    const h1 = el("h1", "", T("title"));
    const rescan = el("button", "btn", T("rescan"));
    rescan.onclick = () => host.lan.rescan().then(load, (e) => host.toast?.(e?.message || String(e)));
    rescan.disabled = !!problem;
    const head = el("header", "g-apphead", h1, el("span", "g-grow"), rescan);
    const st = el("div", `status ${problem ? "off" : "on"}`, el("span", "dot"),
      el("span", "", problem ? problemText() : T(status?.receiving ? "running" : "sendOnly", { name: status?.name || "" })));
    const left = el("section", "", el("h3", "sec", T("nearby")));
    if (problem) {
      left.append(el("p", "note warn", problemText()));
    } else if (peers.length) {
      left.append(el("div", "g-card", ...peers.map(deviceRow)));
    } else {
      left.append(el("p", "note", T("none")), el("p", "note", T("getApp")));
    }
    const right = el("section", "", el("h3", "sec", T("transfers")),
      transfers.length ? el("div", "g-card", ...transfers.map(transferRow)) : el("p", "note", T("nothing")));
    root.className = "g-page";
    host.ui.keepFocus(root, () => root.replaceChildren(head, st, el("div", "screen", left, right)));
  }

  function draw() {
    if (host.mode === "panel") drawScreen();
    else drawCard();
  }

  host.setHeader?.({ refresh: false });
  host.widget({
    render() {
      load();
    },
  });
})();
