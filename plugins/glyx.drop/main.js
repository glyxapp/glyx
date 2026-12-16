// Send on LAN (docs/lan-drop.md): chat and files with the devices of this network, on a card and
// on the app's screen (host.mode "panel"). Everything goes through host.lan: the page never sees
// an address or a path, the user picks each file in Windows' own picker, Glyx itself asks before
// a file or a text comes in, and a pairing code is compared in Glyx's own dialog.
//
// The conversation with each device is this plugin's data (`chat:<device>`, kept on this computer
// only): messages as they come (host.lan.inbox hands each one over once) and as they go, and each
// transfer once it ended. A transfer still going comes from host.lan.transfers.
(() => {
  const T = host.strings({
    title: { en: "Send on LAN", vi: "Gửi trong LAN" },
    paired: { en: "Paired", vi: "Đã ghép đôi" },
    nearby: { en: "Nearby", vi: "Gần đây" },
    rescan: { en: "Search again", vi: "Tìm lại" },
    none: { en: "No device found yet. Computers with Glyx and phones with LocalSend on this network show up here.", vi: "Chưa thấy máy nào. Máy tính có Glyx và điện thoại có LocalSend trong mạng này sẽ hiện ở đây." },
    noneShort: { en: "No device yet", vi: "Chưa thấy máy nào" },
    getApp: { en: "On a phone: install LocalSend (free, open source) and open it on the same Wi-Fi.", vi: "Trên điện thoại: cài LocalSend (miễn phí, mã nguồn mở) và mở nó trong cùng mạng Wi-Fi." },
    pick: { en: "Pick a device to chat and send files.", vi: "Chọn một máy để nhắn tin và gửi tệp." },
    running: { en: "{name} is visible on this network", vi: "{name} đang hiện trong mạng này" },
    sendOnly: { en: "{name} sends only: others cannot send to it", vi: "{name} chỉ gửi đi: máy khác không gửi tới được" },
    letSend: { en: "Let others send…", vi: "Cho máy khác gửi tới…" },
    letSendTip: { en: "Glyx asks you whether devices on this network may send files and messages here", vi: "Glyx sẽ hỏi bạn có cho các máy trong mạng này gửi tệp và tin nhắn tới đây không" },
    stopRecv: { en: "Stop receiving", vi: "Dừng nhận" },
    stopRecvTip: { en: "Others can no longer send here; you can still send", vi: "Máy khác không gửi tới đây được nữa; bạn vẫn gửi đi được" },
    public: { en: "Off: Windows calls this network Public. Glyx reaches no device on it.", vi: "Tắt: Windows xếp mạng này là Công cộng. Glyx không kết nối máy nào trên mạng này." },
    offline: { en: "Not on a network now.", vi: "Hiện không ở trong mạng nào." },
    revoked: { en: "Turned off in Settings › Permissions › Local network.", vi: "Đã bị tắt trong Cài đặt › Quyền › Mạng nội bộ." },
    error: { en: "Not running: {error}", vi: "Không chạy: {error}" },
    online: { en: "Online", vi: "Đang online" },
    away: { en: "Away · seen {when}", vi: "Vắng · thấy {when}" },
    glyx: { en: "Glyx", vi: "Glyx" },
    localsend: { en: "LocalSend", vi: "LocalSend" },
    pair: { en: "Pair", vi: "Ghép đôi" },
    pairing: { en: "Compare the codes…", vi: "Đang so mã…" },
    pairedNow: { en: "Paired with {name}", vi: "Đã ghép đôi với {name}" },
    notPaired: { en: "Not paired", vi: "Chưa ghép đôi" },
    unpair: { en: "Unpair", vi: "Huỷ ghép đôi" },
    unpairAsk: { en: "Unpair {name}? Messages between you stop until you pair again. The conversation stays here.", vi: "Huỷ ghép đôi với {name}? Hai máy sẽ không nhắn được cho nhau tới khi ghép lại. Cuộc trò chuyện vẫn giữ ở đây." },
    sendFiles: { en: "Send files", vi: "Gửi tệp" },
    sendFilesTo: { en: "Send files to {name}", vi: "Gửi tệp tới {name}" },
    send: { en: "Send", vi: "Gửi" },
    write: { en: "Message {name}", vi: "Nhắn cho {name}" },
    writeText: { en: "Text to {name}", vi: "Tin nhắn tới {name}" },
    textNote: { en: "A phone with LocalSend gets this as a text its user takes.", vi: "Điện thoại có LocalSend nhận đây là một tin nhắn, người dùng bấm nhận." },
    pairNote: { en: "To message this computer, pair first: both screens show a code to compare. Files go without pairing.", vi: "Để nhắn tin với máy này, hãy ghép đôi trước: hai màn hình hiện một mã để so. Gửi tệp không cần ghép đôi." },
    noMessages: { en: "Not paired: files only", vi: "Chưa ghép đôi: chỉ gửi tệp" },
    noScope: { en: "Messages are turned off for this app in Settings › Permissions › Local network.", vi: "Nhắn tin đã bị tắt cho app này trong Cài đặt › Quyền › Mạng nội bộ." },
    empty: { en: "Nothing yet. Write below, or send files.", vi: "Chưa có gì. Viết bên dưới, hoặc gửi tệp." },
    today: { en: "Today", vi: "Hôm nay" },
    sending: { en: "Sending…", vi: "Đang gửi…" },
    delivered: { en: "Delivered", vi: "Đã nhận" },
    queued: { en: "Waiting for {name} to come online", vi: "Chờ {name} online" },
    failedMsg: { en: "Not sent: {error}", vi: "Chưa gửi được: {error}" },
    files: { en: "{n} files", vi: "{n} tệp" },
    asking: { en: "Waiting for {name} to accept", vi: "Đang chờ {name} đồng ý" },
    sendingFile: { en: "Sending", vi: "Đang gửi" },
    receiving: { en: "Receiving", vi: "Đang nhận" },
    done: { en: "Done", vi: "Xong" },
    declined: { en: "Declined", vi: "Bị từ chối" },
    failed: { en: "Failed: {error}", vi: "Lỗi: {error}" },
    cancelled: { en: "Cancelled", vi: "Đã huỷ" },
    open: { en: "Open", vi: "Mở" },
    show: { en: "Show in folder", vi: "Mở thư mục" },
    cancel: { en: "Cancel", vi: "Huỷ" },
    unread: { en: "{n} new", vi: "{n} mới" },
    you: { en: "You: {text}", vi: "Bạn: {text}" },
    sendDots: { en: "Send…", vi: "Gửi…" },
    cmdHow: { en: "Write the device's name, a colon, then the message: \"LAPTOP-HOA: on my way\"", vi: "Viết tên máy, dấu hai chấm, rồi nội dung: \"LAPTOP-HOA: đang tới\"" },
    cmdNoOne: { en: "No device here is called \"{name}\"", vi: "Không có máy nào tên \"{name}\"" },
    cmdMany: { en: "\"{name}\" fits {list}: write more of the name", vi: "\"{name}\" khớp {list}: viết rõ tên hơn" },
    cmdPair: { en: "Pair with {name} first (in Send on LAN)", vi: "Hãy ghép đôi với {name} trước (trong Gửi trong LAN)" },
    cmdSent: { en: "Sent to {name}", vi: "Đã gửi tới {name}" },
    cmdQueued: { en: "{name} is away: it goes when it is back", vi: "{name} đang vắng: tin sẽ đi khi máy online lại" },
    glanceNew: { en: "{n} new from {names}", vi: "{n} tin mới từ {names}" },
    glanceNear: { en: "{n} devices nearby", vi: "{n} máy ở gần" },
    share: { en: "Share by link", vi: "Chia sẻ bằng link" },
    sharing: { en: "Sharing · {n} files", vi: "Đang chia sẻ · {n} tệp" },
    shareHow: { en: "For a phone or computer with nothing installed, on this network: scan the code, or open the address in a browser and type the PIN.", vi: "Cho điện thoại hay máy tính không cài gì, trong mạng này: quét mã, hoặc mở địa chỉ trong trình duyệt rồi gõ PIN." },
    address: { en: "Address", vi: "Địa chỉ" },
    pinLabel: { en: "PIN", vi: "PIN" },
    shareFiles: { en: "Files", vi: "Tệp" },
    downloads: { en: "{n}× downloaded", vi: "đã tải {n} lần" },
    notYet: { en: "not downloaded yet", vi: "chưa ai tải" },
    until: { en: "Open until {time}", vi: "Mở tới {time}" },
    endedTime: { en: "Ended: 15 minutes are up.", vi: "Đã đóng: hết 15 phút." },
    endedStopped: { en: "Stopped.", vi: "Đã dừng." },
    endedPin: { en: "Ended: too many wrong PINs.", vi: "Đã đóng: nhập sai PIN quá nhiều lần." },
    stopShare: { en: "Stop sharing", vi: "Dừng chia sẻ" },
    shareAgain: { en: "Share other files", vi: "Chia sẻ tệp khác" },
    close: { en: "Close", vi: "Đóng" },
    allFiles: { en: "All files", vi: "Tất cả tệp" },
    allFilesNote: { en: "Every file sent and received, from every device, newest first. Kept on this computer.", vi: "Mọi tệp đã gửi và nhận, với mọi máy, mới nhất trước. Lưu trên máy này." },
    noFiles: { en: "No file sent or received yet.", vi: "Chưa gửi hay nhận tệp nào." },
    toWho: { en: "To {name}", vi: "Tới {name}" },
    fromWho: { en: "From {name}", vi: "Từ {name}" },
    pairedSince: { en: "Paired {when}", vi: "Ghép đôi {when}" },
    dropHere: { en: "Drop files here to send them to {name}", vi: "Thả tệp vào đây để gửi tới {name}" },
    preparing: { en: "Getting the files ready for {name}: {pct}%", vi: "Đang chuẩn bị tệp cho {name}: {pct}%" },
  });
  const el = host.el;
  const ICON = {
    desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    out: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    in: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    clip: '<path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l9-9a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4L16 7.4"/>',
    send: '<path d="M4 12 20 4l-6 16-3-7z"/><path d="m11 13 9-9"/>',
    link: '<path d="M9 15 15 9"/><path d="M11 6.5 13 4.5a4.2 4.2 0 0 1 6 6L17 12.5M13 17.5l-2 2a4.2 4.2 0 0 1-6-6L7 11.5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  };
  const svg = (name) => {
    const s = el("span", "");
    s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ICON.desktop}</svg>`;
    return s.firstChild;
  };
  const size = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`);
  const ENDED = ["done", "declined", "failed", "cancelled"];
  const FILES = "@files"; // the side's "All files", not a device
  // The hour alone under a message: its day is the line above the day's first.
  const hour = (at) => new Date(at).toLocaleTimeString(host.locale || undefined, { hour: "2-digit", minute: "2-digit" });
  const toast = (e) => host.toast?.(e?.message || String(e));

  const root = document.getElementById("root");
  let status = null;
  let peers = [];
  let transfers = [];
  let problem = null;
  let sel = null; // the device the screen shows
  let pairingNow = null;

  // ---- The conversations (this plugin's data) ----

  const chats = new Map(); // device id -> Promise<StateHandle>
  const chatOf = (id) => {
    if (!chats.has(id)) {
      chats.set(id, host.state("chat", { key: `chat:${id}`, default: [] }).then((h) => (h.onChange(() => again()), h)));
    }
    return chats.get(id);
  };
  const readP = host.state("read", { default: {} }).then((h) => (h.onChange(() => again()), h));
  const items = (h) => (Array.isArray(h?.value) ? h.value : []);
  const canMessage = () => (status?.scopes || []).includes("messages");
  const canFiles = () => (status?.scopes || []).includes("files");

  // A conversation keeps its newest MAX_CHAT items (the manifest's state "chat" `max`). The host
  // never cuts what is the user's: past `max` it refuses the write. So the oldest go in the same
  // write as the newest comes, and a full conversation still takes what arrives.
  const MAX_CHAT = 2000;
  /** Writes `item` at the end of `device`'s conversation, the oldest going if it is full. */
  async function append(device, item) {
    const h = await chatOf(device);
    const list = items(h);
    if (list.some((i) => i.id === item.id)) return h;
    const over = list.length + 1 - MAX_CHAT;
    const cut = over > 0 ? [{ op: "remove", ids: list.slice(0, over).map((i) => i.id) }] : [];
    await h.ops([...cut, { op: "insert", item, at: "end" }]);
    return h;
  }

  // What came in and could not be written (the data folder read-only, the disk full): kept here
  // and written again a while later, not at every redraw. A text the host gave is not given
  // again; a refused write also makes the state change twice (shown, then taken back), and
  // that change redraws, which wrote again, refused again, without end.
  const RETRY_MS = 30000;
  const unsaved = new Map(); // item id -> { device, item, after }
  let retrying = 0;
  async function keep(device, item) {
    const was = unsaved.get(item.id);
    if (was && was.after > Date.now()) return;
    try {
      await append(device, item);
      unsaved.delete(item.id);
    } catch {
      unsaved.set(item.id, { device, item, after: Date.now() + RETRY_MS });
      if (!retrying) retrying = setTimeout(() => ((retrying = 0), again()), RETRY_MS + 50);
    }
  }

  /** What came since the page last asked, written to each device's conversation (once). */
  async function pullInbox() {
    for (const { device, item } of [...unsaved.values()]) if (item.kind === "text") await keep(device, item);
    if (!canMessage()) return;
    let got = [];
    try {
      got = await host.lan.inbox();
    } catch {
      return;
    }
    for (const m of got) {
      const text = typeof m.data?.text === "string" ? m.data.text : null;
      if (!text) continue;
      await keep(m.from, { id: `m-${m.id}`, dir: "in", kind: "text", text, at: m.at });
    }
  }

  /** A transfer that ended goes in its device's conversation, as it ended. */
  async function keepEnded() {
    for (const t of transfers) {
      if (!ENDED.includes(t.state)) continue;
      const item = { id: `t-${t.id}`, dir: t.dir, kind: "file", peerName: t.peerName, files: t.files.map((f) => ({ name: f.name, size: f.size, fileId: f.fileId })), size: t.size, state: t.state, error: t.error, at: t.at };
      await keep(t.peer, item);
    }
  }

  /** The card's summary, for a pill or the tray (`label`): transfers going, else what is unread. */
  async function glance() {
    if (host.mode !== "card" || !host.glance) return;
    const going = transfers.filter((t) => ["sending", "receiving"].includes(t.state));
    if (going.length) {
      const rows = going.slice(0, 3).map((t) => {
        const pct = t.size ? Math.floor((t.done / t.size) * 100) : 0;
        return { name: t.peerName.slice(0, 10), value: `${pct}%`, progress: pct, note: t.dir === "in" ? "↓" : "↑" };
      });
      return host.glance({ emoji: "📡", text: `${going.length}`, rows }).catch(() => {});
    }
    const read = (await readP).value || {};
    const news = [];
    for (const p of peers) {
      const n = unreadOf(p, await chatOf(p.id), read);
      if (n) news.push({ p, n });
    }
    const total = news.reduce((m, x) => m + x.n, 0);
    const g = total
      ? { emoji: "💬", text: String(total), sub: T("glanceNew", { n: total, names: news.map((x) => x.p.name).join(", ") }) }
      : { emoji: "📡", text: String(peers.length), sub: T("glanceNear", { n: peers.length }) };
    return host.glance(g).catch(() => {});
  }

  /** The palette's "send": "<device>: <text>", to a paired Glyx computer or a LocalSend device. */
  host.commands?.on("send", async ({ text } = {}) => {
    const at = String(text || "").indexOf(":");
    const who = at > 0 ? text.slice(0, at).trim() : "";
    const words = at > 0 ? text.slice(at + 1).trim() : "";
    if (!who || !words) return { ok: false, say: T("cmdHow") };
    try {
      status = await host.lan.status();
      peers = await host.lan.peers();
    } catch (e) {
      return { ok: false, say: e?.message || String(e) };
    }
    const low = who.toLowerCase();
    const exact = peers.filter((p) => p.name.toLowerCase() === low);
    const fits = exact.length ? exact : peers.filter((p) => p.name.toLowerCase().includes(low));
    if (!fits.length) return { ok: false, say: T("cmdNoOne", { name: who }) };
    if (fits.length > 1) return { ok: false, say: T("cmdMany", { name: who, list: fits.map((p) => p.name).join(", ") }) };
    const p = fits[0];
    if (p.chat === "pair") return { ok: false, say: T("cmdPair", { name: p.name }) };
    const r = await sendText(p, words);
    if (r?.state === "failed") return { ok: false, say: T("failedMsg", { error: r.error }) };
    return { say: T(r?.state === "queued" ? "cmdQueued" : "cmdSent", { name: p.name }) };
  });

  async function load() {
    try {
      status = await host.lan.status();
      problem = status.network !== "private" ? status.network : status.error ? "error" : null;
      if (!problem) {
        [peers, transfers] = await Promise.all([host.lan.peers(), canFiles() ? host.lan.transfers() : []]);
        await Promise.all(peers.map((p) => chatOf(p.id)));
        if (host.mode === "panel" && canFiles()) shareNow = await host.lan.shareStatus().catch(() => shareNow);
        await pullInbox();
        await keepEnded();
      } else {
        peers = [];
      }
    } catch (e) {
      problem = e?.code === "REVOKED" ? "revoked" : e?.code === "OFFLINE" ? "none" : "error";
      status = { ...(status || {}), error: e?.message || String(e) };
    }
    draw();
    glance();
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
  host.lan.on("message", again);
  host.lan.on("sent", async (e) => {
    for (const hp of chats.values()) {
      const h = await hp;
      const it = items(h).find((i) => i.hid === e.id);
      if (it) await h.ops([{ op: "update", id: it.id, patch: { state: e.state, error: e.error } }]).catch(() => {});
    }
  });

  // ---- Doing ----

  // Files dragged in from Explorer: dropped on a device (the card's rows, the side) or on the
  // conversation, they go to it once the user says yes in Glyx's dialog (host.lan.sendFiles).
  let preparing = null;
  function droppable(node, peerOf) {
    const files = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    node.addEventListener?.("dragover", (e) => {
      if (!files(e) || !canFiles() || !peerOf()) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      node.classList.add("dropping");
    });
    node.addEventListener?.("dragleave", (e) => {
      if (!node.contains(e.relatedTarget)) node.classList.remove("dropping");
    });
    node.addEventListener?.("drop", (e) => {
      node.classList.remove("dropping");
      const p = peerOf();
      if (!files(e) || !p || !canFiles()) return;
      e.preventDefault();
      dropSend(p, e.dataTransfer.files);
    });
  }

  async function dropSend(p, files) {
    preparing = { name: p.name, pct: 0 };
    draw();
    try {
      await host.lan.sendFiles(p.id, files, {
        onProgress: (sent, total) => {
          preparing = { name: p.name, pct: total ? Math.floor((sent / total) * 100) : 100 };
          if (screen) screen.note.textContent = T("preparing", preparing);
        },
      });
    } catch (e) {
      toast(e);
    }
    preparing = null;
    load();
  }

  async function sendFiles(p) {
    try {
      await host.lan.pickAndSend(p.id);
    } catch (e) {
      toast(e);
    }
    load();
  }

  async function sendText(p, text) {
    const id = `o-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const h = await append(p.id, { id, dir: "out", kind: "text", text, at: Date.now(), state: "sending" });
    try {
      const r = await host.lan.send(p.id, { text });
      await h.ops([{ op: "update", id, patch: { state: r.state, hid: r.id } }]);
      return r;
    } catch (e) {
      const error = e?.message || String(e);
      await h.ops([{ op: "update", id, patch: { state: "failed", error } }]);
      return { state: "failed", error };
    }
  }

  async function pair(p) {
    pairingNow = p.id;
    draw();
    try {
      const r = await host.lan.pair(p.id);
      if (r.paired) host.toast?.(T("pairedNow", { name: p.name }));
    } catch (e) {
      toast(e);
    }
    pairingNow = null;
    load();
  }

  async function unpair(p) {
    if (!(await host.confirm(T("unpairAsk", { name: p.name }), { ok: T("unpair") }))) return;
    await host.lan.unpair(p.id).catch(toast);
    load();
  }

  async function markRead(p) {
    const h = await readP;
    const last = items(await chatOf(p.id)).filter((i) => i.dir === "in").reduce((m, i) => Math.max(m, i.at || 0), 0);
    if (last && (h.value?.[p.id] || 0) < last) h.patch({ [p.id]: last }).catch(() => {});
  }

  // ---- What one device has ----

  /** The persisted conversation and the transfers still going with it, oldest first. */
  function thread(p, h) {
    const live = transfers.filter((t) => t.peer === p.id && !ENDED.includes(t.state)).map((t) => ({ id: `t-${t.id}`, live: t, dir: t.dir, kind: "file", at: t.at }));
    const kept = items(h);
    const keptIds = new Set(kept.map((i) => i.id));
    return [...kept, ...live.filter((i) => !keptIds.has(i.id))].sort((a, b) => (a.at || 0) - (b.at || 0));
  }

  function unreadOf(p, h, read) {
    const since = read?.[p.id] || 0;
    return items(h).filter((i) => i.dir === "in" && (i.at || 0) > since).length;
  }

  function lastLine(h) {
    const last = [...items(h)].reverse().find((i) => i.kind === "text" || i.kind === "file");
    if (!last) return "";
    const what = last.kind === "text" ? last.text : last.files?.length === 1 ? last.files[0].name : T("files", { n: last.files?.length || 0 });
    return last.dir === "out" ? T("you", { text: what }) : what;
  }

  function fileState(t) {
    if (t.state === "asking") return T("asking", { name: t.peerName });
    if (t.state === "failed") return T("failed", { error: t.error || "?" });
    if (t.state === "sending") return `${T("sendingFile")} · ${size(t.done)} / ${size(t.size)}`;
    if (t.state === "receiving") return `${T("receiving")} · ${size(t.done)} / ${size(t.size)}`;
    return T(t.state);
  }

  // Received pictures shown in the conversation: asked of the host once each (host.lan.preview,
  // by the file's bytes; never a path), a few at a time, and kept as a small copy (THUMB px on
  // its longer side), the newest KEPT of them: the host hands the whole picture (8 MB at most),
  // and a conversation of fifty photos asked for all at once held half a gigabyte in strings,
  // drawn again at every progress event of the next one coming in.
  const PICTURE = /\.(jpe?g|png|gif|webp|bmp)$/i;
  const THUMB = 480;
  const KEPT = 48;
  const AT_ONCE = 2;
  const pics = new Map();
  const waiting = [];
  let loading = 0;
  const shrink = (src) => new Promise((resolve) => {
    // A page with no images to decode (a test's) keeps the picture as it came.
    if (typeof Image !== "function") return resolve(src);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, THUMB / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      try {
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.85));
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
  const next = () => {
    while (loading < AT_ONCE && waiting.length) {
      const [fileId, done] = waiting.shift();
      loading++;
      host.lan.preview(fileId)
        .then((p) => (p ? shrink(`data:${p.type};base64,${p.data}`) : null), () => null)
        .then((src) => done(src))
        .finally(() => ((loading -= 1), next()));
    }
  };
  const picOf = (fileId) => {
    if (pics.has(fileId)) {
      // Seen again: the newest of those kept.
      const p = pics.get(fileId);
      pics.delete(fileId);
      pics.set(fileId, p);
      return p;
    }
    const p = host.lan.preview ? new Promise((done) => (waiting.push([fileId, done]), next())) : Promise.resolve(null);
    pics.set(fileId, p);
    while (pics.size > KEPT) pics.delete(pics.keys().next().value);
    return p;
  };
  function pictures(files) {
    const shown = files.filter((f) => f.fileId && PICTURE.test(f.name || "")).slice(0, 4);
    if (!shown.length) return null;
    const grid = el("div", `pics n${shown.length}`);
    for (const f of shown) {
      const b = el("button", "pic");
      b.title = `${T("open")}: ${f.name}`;
      b.hidden = true;
      b.onclick = () => host.lan.open(f.fileId).catch(toast);
      const img = el("img", "");
      img.alt = f.name;
      img.decoding = "async";
      b.append(img);
      grid.append(b);
      picOf(f.fileId).then((src) => {
        if (!src) return;
        img.src = src;
        b.hidden = false;
      });
    }
    return grid;
  }

  function fileBlock(i, where = "") {
    const t = i.live || { ...i, peerName: "" };
    const files = t.files || [];
    const name = files.length === 1 ? files[0].name : T("files", { n: files.length });
    const box = el("div", `file ${i.dir}${t.state === "failed" ? " bad" : ""}`);
    const text = el("div", "who", el("b", "", name), el("small", "", [where, size(t.size || 0), fileState(t)].filter(Boolean).join(" · ")));
    if (t.state === "sending" || t.state === "receiving") {
      // A <progress>: no style to set from the page, and read out as a percentage.
      const bar = el("progress", "bar");
      bar.max = t.size || 1;
      bar.value = t.done || 0;
      bar.setAttribute("aria-label", name);
      text.append(bar);
    }
    const acts = el("div", "acts");
    const got = files.find((f) => f.fileId);
    if (i.dir === "in" && got && t.state === "done") {
      const o = el("button", "btn small", T("open"));
      o.onclick = () => host.lan.open(got.fileId).catch(toast);
      acts.append(o);
      if (host.mode === "panel") {
        const f = el("button", "btn small", T("show"));
        f.onclick = () => host.lan.open(got.fileId, { reveal: true }).catch(toast);
        acts.append(f);
      }
    }
    if (i.live && ["asking", "sending", "receiving"].includes(t.state)) {
      const c = el("button", "btn small", T("cancel"));
      c.onclick = () => host.lan.cancel(t.id).then(load, load);
      acts.append(c);
    }
    box.append(el("span", "fico", svg("file")), text, acts);
    const pics = i.dir === "in" && t.state === "done" ? pictures(files) : null;
    if (pics) {
      box.classList.add("has-pics");
      box.prepend(pics);
    }
    return box;
  }

  /** Text as text, links as buttons that open on a click (host.openUrl), never as HTML. */
  function words(text) {
    const p = el("p", "words");
    const parts = String(text).split(/(https?:\/\/[^\s<>"]+)/g);
    parts.forEach((part, n) => {
      if (n % 2 && host.openUrl) {
        const a = el("button", "link", part);
        a.onclick = () => host.openUrl(part);
        p.append(a);
      } else {
        p.append(document.createTextNode(part));
      }
    });
    return p;
  }

  function msgBlock(i, p) {
    const meta = [hour(i.at)];
    if (i.dir === "out") {
      if (i.state === "sending") meta.push(T("sending"));
      else if (i.state === "queued") meta.push(T("queued", { name: p.name }));
      else if (i.state === "failed") meta.push(T("failedMsg", { error: i.error || "?" }));
      else if (i.state === "delivered") meta.push(T("delivered"));
    }
    const b = el("div", `msg ${i.dir}${i.state === "failed" ? " bad" : ""}${i.state === "queued" ? " wait" : ""}`, words(i.text));
    return el("div", `row ${i.dir}`, b, el("small", "meta", meta.join(" · ")));
  }

  // ---- The card ----

  function cardRow(p, h, read) {
    const b = el("button", "btn small", T("sendDots"));
    b.title = T("sendFilesTo", { name: p.name });
    b.setAttribute("aria-label", T("sendFilesTo", { name: p.name }));
    b.onclick = () => sendFiles(p);
    b.disabled = !canFiles();
    const n = unreadOf(p, h, read);
    const line = lastLine(h) || [p.model && p.model !== p.name ? p.model : "", p.online ? T("online") : T("away", { when: host.format.relative(p.seen) })].filter(Boolean).join(" · ");
    const name = el("b", "", p.name);
    if (n) name.append(el("span", "badge", String(n)));
    const ico = el("span", `ico${p.online ? " on" : ""}`, svg(p.kind));
    const row = el("div", "dev", ico, el("div", "who", name, el("small", "", line)), b);
    row.title = T("dropHere", { name: p.name });
    droppable(row, () => p);
    return row;
  }

  async function drawCard() {
    const parts = [];
    if (problem) {
      parts.push(el("p", "note warn", problemText()));
    } else if (!peers.length) {
      parts.push(el("p", "note", T("noneShort")));
    } else {
      const read = (await readP).value || {};
      const hs = await Promise.all(peers.map((p) => chatOf(p.id)));
      const list = el("div", "devs");
      list.dataset.part = "collection";
      // Paired first, then the ones with the newest news.
      const order = peers.map((p, n) => ({ p, h: hs[n] })).sort((a, b) => b.p.paired - a.p.paired || lastAt(b.h) - lastAt(a.h));
      for (const { p, h } of order) list.append(cardRow(p, h, read));
      parts.push(list);
    }
    root.className = "card";
    host.ui.keepFocus(root, () => root.replaceChildren(...parts));
  }

  const lastAt = (h) => items(h).reduce((m, i) => Math.max(m, i.at || 0), 0);

  // ---- The screen: built once, its parts drawn again ----

  let screen = null;

  function buildScreen() {
    const h1 = el("h1", "", T("title"));
    const rescan = el("button", "btn", T("rescan"));
    rescan.onclick = () => host.lan.rescan().then(load, toast);
    const stext = el("span", "stext", "");
    const st = el("div", "status", el("span", "dot"), stext);
    // Receiving is the user's to turn on: the button asks Glyx, which asks the user in its own dialog.
    const recv = el("button", "btn recv", "");
    recv.onclick = () => (status?.receive && status.receive !== "off" ? host.lan.stopReceiving() : host.lan.askReceive()).then(load, toast);
    const shareText = el("span", "", T("share"));
    const shareBtn = el("button", "btn", svg("link"), shareText);
    shareBtn.onclick = () => (shareNow && !shareNow.ended ? openShare() : startShare());
    const head = el("header", "g-apphead", h1, st, recv, el("span", "g-grow"), shareBtn, rescan);
    const side = el("nav", "side g-nav");
    side.setAttribute("aria-label", T("title"));
    const convHead = el("div", "conv-head");
    const thread = el("div", "thread");
    thread.setAttribute("role", "log");
    thread.setAttribute("aria-live", "polite");
    const input = el("textarea", "input");
    input.rows = 1;
    input.maxLength = 8000;
    const attach = el("button", "g-icon-btn", svg("clip"));
    const go = el("button", "btn primary send", svg("send"), el("span", "", T("send")));
    const note = el("small", "cnote", "");
    const composer = el("form", "composer", el("div", "cbox", attach, input, go), note);
    const conv = el("section", "conv", convHead, thread, composer);
    droppable(conv, () => peers.find((x) => x.id === sel));
    const blank = el("div", "g-empty pickone", el("div", "g-empty-icon", svg("link")), el("p", "", T("pick")));
    const filesView = el("section", "allfiles");
    filesView.hidden = true;
    const body = el("div", "chat", side, conv, blank, filesView);
    composer.onsubmit = (e) => {
      e.preventDefault();
      const p = peers.find((x) => x.id === sel);
      const text = input.value.trim();
      if (!p || !text || input.disabled) return;
      input.value = "";
      sendText(p, text).then(() => draw());
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        composer.requestSubmit();
      }
    };
    attach.onclick = () => {
      const p = peers.find((x) => x.id === sel);
      if (p) sendFiles(p);
    };
    const sharing = el("div", "sharing");
    sharing.hidden = true;
    sharing.onclick = (e) => e.target === sharing && closeShare();
    sharing.onkeydown = (e) => e.key === "Escape" && closeShare();
    root.className = "g-page chatpage";
    root.replaceChildren(head, body, sharing);
    screen = { filesView, shareBtn, shareText, sharing, rescan, recv, st, stext, side, convHead, thread, input, attach, go, note, conv, blank, body, shown: null, count: -1 };
  }

  function sideItem(p, h, read) {
    const b = el("button", "");
    b.dataset.key = p.id;
    if (p.id === sel) b.setAttribute("aria-current", "true");
    const n = unreadOf(p, h, read);
    const ico = el("span", `ico${p.online ? " on" : ""}`, svg(p.kind));
    const line = lastLine(h) || (p.glyx ? T("glyx") : p.model || T("localsend"));
    const who = el("span", "who", el("b", "", p.name), el("small", "", line));
    b.append(ico, who);
    if (n) b.append(el("span", "badge", String(n)));
    b.title = T("dropHere", { name: p.name });
    droppable(b, () => p);
    b.onclick = () => {
      sel = p.id;
      draw();
      screen.input.focus();
    };
    return b;
  }

  async function drawScreen() {
    if (!screen) buildScreen();
    const s = screen;
    s.st.className = `status ${problem ? "off" : "on"}`;
    s.stext.textContent = problem ? problemText() : T(status?.receiving ? "running" : "sendOnly", { name: status?.name || "" });
    const on = !!status?.receive && status.receive !== "off";
    s.recv.hidden = !!problem;
    s.recv.textContent = T(on ? "stopRecv" : "letSend");
    s.recv.title = T(on ? "stopRecvTip" : "letSendTip");
    s.recv.classList.toggle("primary", !on);
    s.rescan.disabled = !!problem;
    s.shareBtn.disabled = !!problem || !canFiles();
    const open = shareNow && !shareNow.ended;
    s.shareText.textContent = open ? T("sharing", { n: shareNow.files.length }) : T("share");
    s.shareBtn.classList.toggle("primary", !!open);
    const read = (await readP).value || {};
    const hs = new Map(await Promise.all(peers.map(async (p) => [p.id, await chatOf(p.id)])));
    if (sel && sel !== FILES && !peers.some((p) => p.id === sel)) sel = null;
    if (!sel && peers.length) sel = (peers.find((p) => p.paired) || peers[0]).id;

    // All files, then the devices: paired, then the others found.
    const side = [];
    const fileCount = [...hs.values()].reduce((m, h) => m + items(h).filter((i) => i.kind === "file").length, 0);
    if (fileCount) {
      const b = el("button", "", el("span", "ico", svg("file")), el("span", "who", el("b", "", T("allFiles")), el("small", "", T("files", { n: fileCount }))));
      b.dataset.key = FILES;
      if (sel === FILES) b.setAttribute("aria-current", "true");
      b.onclick = () => {
        sel = FILES;
        draw();
      };
      side.push(b);
    }
    if (problem) side.push(el("p", "note warn", problemText()));
    const paired = peers.filter((p) => p.paired);
    const near = peers.filter((p) => !p.paired);
    if (paired.length) side.push(el("h3", "sec", T("paired")), ...paired.map((p) => sideItem(p, hs.get(p.id), read)));
    if (near.length) side.push(el("h3", "sec", T("nearby")), ...near.map((p) => sideItem(p, hs.get(p.id), read)));
    if (!problem && !peers.length) side.push(el("p", "note", T("none")), el("p", "note", T("getApp")));
    host.ui.keepFocus(s.side, () => s.side.replaceChildren(...side));

    s.filesView.hidden = sel !== FILES;
    if (sel === FILES) {
      s.conv.hidden = true;
      s.blank.hidden = true;
      return drawFiles(hs);
    }
    const p = peers.find((x) => x.id === sel);
    s.conv.hidden = !p;
    s.blank.hidden = !!p;
    if (!p) return;
    const h = hs.get(p.id);

    // Its head: who, how it is, what can be done.
    const sub = [p.online ? T("online") : T("away", { when: host.format.relative(p.seen) }), p.glyx ? (p.paired ? (p.pairedAt ? T("pairedSince", { when: host.format.date(p.pairedAt) }) : T("paired")) : T("notPaired")) : p.model || T("localsend")];
    const acts = el("div", "acts");
    if (p.chat === "pair" && canMessage()) {
      const b = el("button", "btn", pairingNow === p.id ? T("pairing") : T("pair"));
      b.disabled = pairingNow === p.id;
      b.onclick = () => pair(p);
      acts.append(b);
    }
    const f = el("button", "btn", svg("clip"), el("span", "", T("sendFiles")));
    f.disabled = !canFiles();
    f.onclick = () => sendFiles(p);
    acts.append(f);
    if (p.paired && canMessage()) {
      const u = el("button", "btn quiet", T("unpair"));
      u.onclick = () => unpair(p);
      acts.append(u);
    }
    const ico = el("span", `ico big${p.online ? " on" : ""}`, svg(p.kind));
    host.ui.keepFocus(s.convHead, () => s.convHead.replaceChildren(ico, el("div", "who", el("b", "", p.name), el("small", "", sub.join(" · "))), acts));

    // The conversation: by day, newest at the bottom; kept at the bottom when it was there.
    const list = thread(p, h);
    const atEnd = s.thread.scrollHeight - s.thread.scrollTop - s.thread.clientHeight < 40;
    const out = [];
    let day = "";
    for (const i of list) {
      const d = host.format.date(i.at, { style: "long" });
      if (d !== day) {
        day = d;
        out.push(el("div", "day", new Date(i.at).toDateString() === new Date().toDateString() ? T("today") : d));
      }
      out.push(i.kind === "file" ? fileBlock(i) : msgBlock(i, p));
    }
    if (!list.length) out.push(el("p", "note center", p.chat === "pair" ? T("pairNote") : T("empty")));
    s.thread.replaceChildren(...out);
    if (s.shown !== p.id || atEnd || list.length !== s.count) s.thread.scrollTop = s.thread.scrollHeight;
    s.shown = p.id;
    s.count = list.length;

    // What can be written. "Online" only says when it was last heard of: a LocalSend phone does
    // not say it is still there, so a send is tried, and says itself when it cannot go.
    const writable = canMessage() && (p.chat === "messages" || p.chat === "text");
    s.input.disabled = !writable;
    s.go.disabled = !writable;
    s.attach.disabled = !canFiles();
    s.input.placeholder = !canMessage() ? T("noScope") : p.chat === "pair" ? T("noMessages") : T(p.chat === "text" ? "writeText" : "write", { name: p.name });
    s.input.setAttribute("aria-label", s.input.placeholder);
    s.attach.title = T("sendFilesTo", { name: p.name });
    s.attach.setAttribute("aria-label", s.attach.title);
    s.note.textContent = preparing ? T("preparing", preparing) : p.chat === "text" && canMessage() ? T("textNote") : "";
    if (document.visibilityState === "visible") markRead(p);
  }

  // ---- Share by link (§5.3) ----

  let shareNow = null;
  let shareTimer = 0;

  async function startShare() {
    try {
      const r = await host.lan.share();
      if (r.cancelled) return;
      shareNow = r;
      openShare();
      draw();
    } catch (e) {
      toast(e);
    }
  }

  function openShare() {
    screen.sharing.hidden = false;
    drawShare();
    clearInterval(shareTimer);
    // Downloads are counted as they happen: read again while the panel shows, and it ends alone.
    shareTimer = setInterval(async () => {
      shareNow = await host.lan.shareStatus().catch(() => shareNow);
      drawShare();
      if (!shareNow || shareNow.ended) clearInterval(shareTimer);
    }, 2000);
  }

  function closeShare() {
    screen.sharing.hidden = true;
    clearInterval(shareTimer);
    draw();
  }

  function drawShare() {
    const s = screen;
    const sh = shareNow;
    if (!sh) return closeShare();
    const qr = el("div", `qr${sh.ended ? " off" : ""}`);
    qr.append(Qr.svg(sh.link));
    qr.setAttribute("role", "img");
    qr.setAttribute("aria-label", sh.url);
    const files = el("ul", "sfiles", ...sh.files.map((f) => el("li", "", el("span", "", `${f.name} · ${size(f.size)}`), el("span", "", f.downloads ? T("downloads", { n: f.downloads }) : T("notYet")))));
    const info = el("div", "",
      el("div", "field", el("small", "", T("address")), el("div", "url", sh.url)),
      el("div", "field", el("small", "", T("pinLabel")), el("div", "pin", sh.pin)),
      el("div", "field", el("small", "", T("shareFiles")), files));
    const end = sh.ended === "time" ? T("endedTime") : sh.ended === "stopped" ? T("endedStopped") : sh.ended === "pin" ? T("endedPin") : T("until", { time: hour(sh.until) });
    const close = el("button", "btn quiet", T("close"));
    close.onclick = closeShare;
    const act = sh.ended ? el("button", "btn primary", T("shareAgain")) : el("button", "btn", T("stopShare"));
    act.onclick = sh.ended
      ? () => startShare()
      : async () => {
          await host.lan.shareStop().catch(toast);
          shareNow = await host.lan.shareStatus().catch(() => null);
          drawShare();
          draw();
        };
    const box = el("div", "sharebox", el("h2", "", T("share")), el("p", "note", T("shareHow")), el("div", "sharegrid", qr, info),
      el("div", "sharefoot", el("small", `note${sh.ended ? " warn" : ""}`, end), el("div", "acts", close, act)));
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", T("share"));
    host.ui.keepFocus(s.sharing, () => s.sharing.replaceChildren(box));
  }

  /** Every file of every conversation, newest first: what went, to or from whom, open again. */
  function drawFiles(hs) {
    const all = [];
    for (const p of peers) for (const i of items(hs.get(p.id))) if (i.kind === "file") all.push({ i, p });
    all.sort((a, b) => (b.i.at || 0) - (a.i.at || 0));
    const rows = all.map(({ i, p }) => fileBlock(i, `${T(i.dir === "out" ? "toWho" : "fromWho", { name: i.peerName || p.name })} · ${host.format.date(i.at, { time: true })}`));
    const head = el("div", "conv-head", el("span", "ico big", svg("file")), el("div", "who", el("b", "", T("allFiles")), el("small", "", T("allFilesNote"))));
    const list = el("div", "thread", ...(rows.length ? rows : [el("p", "note center", T("noFiles"))]));
    screen.filesView.replaceChildren(head, list);
  }

  function problemText() {
    if (problem === "public") return T("public");
    if (problem === "none") return T("offline");
    if (problem === "revoked") return T("revoked");
    return T("error", { error: status?.error || "?" });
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
