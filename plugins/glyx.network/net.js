// Network as an app (docs/network-app.md): the app's screen with its three parts, Internet (the
// answer first, whether the Internet is up and what is wrong when something is, with the way out
// hop by hop; the outages of each hop; the three marks and the speed now as figures, the link in
// a line, a speed test on demand; the ping by hour the host recorded and what the watch costs),
// Local network (the devices of the network this computer is on now, named by their DNS name or by the user) and This
// computer (the ports it listens on, each with the tool and project that hold it, opened in the
// browser or on a phone by a QR code); and the cards of views "internet", "lan" and "ports". All
// of it comes from the host (host.netinfo, src-tauri/src/svc/netwatch; the speed from
// host.system()); this page only asks, each thing as often as what shows it needs, and nothing
// while the page is hidden.
//
// Loaded after qr.js and before main.js (whose speed() it uses to say a speed); its one global is NetView.
const NetView = (() => {
  "use strict";
  const el = host.el;
  const T = host.strings({
    app: { en: "Network", vi: "Mạng" },
    tabNet: { en: "Internet", vi: "Internet" },
    tabLan: { en: "Local network", vi: "Mạng nội bộ" },
    tabPc: { en: "This computer", vi: "Máy này" },
    tabTools: { en: "Tools", vi: "Công cụ" },
    down: { en: "Download", vi: "Tải xuống" },
    up: { en: "Upload", vi: "Tải lên" },
    dom: { en: "Domestic", vi: "Trong nước" },
    abroad: { en: "International", vi: "Quốc tế" },
    router: { en: "Router", vi: "Router" },
    steady: { en: "Steady", vi: "Ổn định" },
    slow: { en: "Slow", vi: "Chậm" },
    lost: { en: "Lost", vi: "Mất" },
    good: { en: "Good", vi: "Tốt" },
    checking: { en: "Checking…", vi: "Đang kiểm tra…" },
    offline: { en: "No network", vi: "Không có mạng" },
    off: { en: "Not recording", vi: "Không ghi" },
    waiting: { en: "Measuring…", vi: "Đang đo…" },
    since: { en: "since {t}", vi: "từ {t}" },
    local: { en: "No connection to the router", vi: "Mất kết nối tới router" },
    isp: { en: "The provider lost the Internet", vi: "Nhà mạng mất Internet" },
    intl: { en: "International unreachable", vi: "Mất kết nối quốc tế" },
    localWhy: { en: "Wi-Fi or the cable, or the router itself", vi: "Wi-Fi, dây mạng, hoặc chính router" },
    ispWhy: { en: "The router responds, nothing past it does", vi: "Router vẫn phản hồi, ra ngoài thì không" },
    intlWhy: { en: "Domestic fine, international does not respond", vi: "Trong nước vẫn bình thường, quốc tế không phản hồi" },
    weekNone: { en: "No outage in the last 7 days", vi: "7 ngày qua không mất mạng lần nào" },
    week: { en: "Outages, last 7 days: {n}, {d} in all", vi: "Mất mạng 7 ngày qua: {n} lần, tổng {d}" },
    week1: { en: "Outages, last 7 days: 1, {d}", vi: "Mất mạng 7 ngày qua: 1 lần, {d}" },
    outages: { en: "Outages, last 7 days", vi: "Mất mạng 7 ngày qua" },
    outN: { en: "{n} times, {d} in all", vi: "{n} lần, tổng {d}" },
    out1: { en: "once, {d}", vi: "1 lần, {d}" },
    out0: { en: "none", vi: "không lần nào" },
    longest: { en: "longest {d}, {t}", vi: "lâu nhất {d}, {t}" },
    byHour: { en: "Ping by hour, mean of 7 days", vi: "Ping theo giờ, trung bình 7 ngày" },
    noHours: { en: "Fills in hour by hour: the first hour shows once it has passed.", vi: "Đầy dần theo từng giờ: giờ đầu tiên hiện khi đã trôi qua." },
    noOutage: { en: "No outage since recording began.", vi: "Chưa mất mạng lần nào kể từ khi bắt đầu ghi." },
    cable: {
      en: "{day}: international {a} ms, domestic still {d} ms. Likely the international lines, not your network.",
      vi: "{day}: quốc tế {a} ms, trong nước vẫn {d} ms. Có thể do tuyến cáp quốc tế, không phải mạng của bạn.",
    },
    // What is wrong now, from which marks answer and how fast (§3.3).
    whyLocal: { en: "Lost since {t}: the router does not respond. Check the Wi-Fi or the cable, or restart the router.", vi: "Mất mạng từ {t}: router không phản hồi. Xem lại Wi-Fi, dây mạng, hoặc khởi động lại router." },
    whyIsp: { en: "Lost since {t}: the router responds, nothing past it does. The provider's line is down, not your network.", vi: "Mất mạng từ {t}: router vẫn phản hồi nhưng ra ngoài thì không. Đường của nhà mạng đang hỏng, không phải mạng nhà bạn." },
    whyIntl: { en: "International unreachable since {t}, domestic still responds: the international lines, not your network.", vi: "Mất kết nối quốc tế từ {t}, trong nước vẫn phản hồi: do tuyến quốc tế, không phải mạng nhà bạn." },
    whyGw: { en: "The router responds slowly ({ms} ms): weak Wi-Fi or a busy router. Move closer or try a cable.", vi: "Router phản hồi chậm ({ms} ms): sóng Wi-Fi yếu hoặc router đang quá tải. Lại gần router hoặc cắm dây thử." },
    whyGwLost: { en: "The router missed the last check: the Wi-Fi may be dropping.", vi: "Router không phản hồi lần đo vừa rồi: Wi-Fi có thể đang chập chờn." },
    whyDom: { en: "The router is fast, domestic slow ({ms} ms): the provider is slow now, not your network.", vi: "Router nhanh nhưng trong nước chậm ({ms} ms): nhà mạng đang chậm, không phải mạng nhà bạn." },
    whyAbroad: { en: "Only international is slow ({a} ms), domestic {d} ms: likely the international lines.", vi: "Chỉ quốc tế chậm ({a} ms), trong nước vẫn {d} ms: có thể do tuyến cáp quốc tế." },
    whyWeak: { en: "Weak Wi-Fi ({p}%): pages may load slowly. Move closer to the router.", vi: "Sóng Wi-Fi yếu ({p}%): mạng có thể chậm. Lại gần router hơn." },
    // The link and the speed test.
    wifi: { en: "Wi-Fi", vi: "Wi-Fi" },
    cableLink: { en: "Cable", vi: "Dây mạng" },
    signal: { en: "signal {p}%", vi: "sóng {p}%" },
    ghz: { en: "{b} GHz", vi: "{b} GHz" },
    linkMbps: { en: "link speed {v}", vi: "tốc độ kết nối {v}" },
    now: { en: "Now", vi: "Đang dùng" },
    test: { en: "Test the speed", vi: "Đo tốc độ" },
    testAgain: { en: "Test again", vi: "Đo lại" },
    testHow: { en: "About 15 s on Cloudflare's servers; it downloads up to 250 MB and uploads up to 100 MB.", vi: "Khoảng 15 giây, qua máy chủ Cloudflare; tải xuống tối đa 250 MB, tải lên tối đa 100 MB." },
    // Under the button: short, the rest in its tooltip (testHow).
    testShort: { en: "About 15 s · up to 350 MB", vi: "Khoảng 15 giây · tối đa 350 MB" },
    testPing: { en: "Measuring the ping…", vi: "Đang đo ping…" },
    testDown: { en: "Measuring the download…", vi: "Đang đo tải xuống…" },
    testUp: { en: "Measuring the upload…", vi: "Đang đo tải lên…" },
    testErr: { en: "Could not finish the speed test. Check your connection and try again.", vi: "Không đo được tốc độ. Kiểm tra kết nối rồi thử lại." },
    testMetered: { en: "This connection is metered. A speed test can use up to 350 MB. Test anyway?", vi: "Mạng này tính phí theo dung lượng. Đo tốc độ có thể dùng tới 350 MB. Vẫn đo?" },
    testAnyway: { en: "Test anyway", vi: "Vẫn đo" },
    testDone: { en: "Speed test done: download {d} Mbps, upload {u} Mbps", vi: "Đã đo xong: tải xuống {d} Mbps, tải lên {u} Mbps" },
    testLast: { en: "Last test {t}", vi: "Lần đo trước {t}" },
    testNone: { en: "Not tested yet", vi: "Chưa đo lần nào" },
    testServer: { en: "server {p}", vi: "máy chủ {p}" },
    jitter: { en: "jitter {v} ms", vi: "dao động {v} ms" },
    ago: { en: "{d} ago", vi: "{d} trước" },
    // What running costs.
    costHead: { en: "What running in the background costs", vi: "Chạy nền tốn bao nhiêu" },
    costNet: { en: "Network", vi: "Mạng" },
    costCpu: { en: "CPU", vi: "CPU" },
    costDisk: { en: "Disk", vi: "Ổ đĩa" },
    perHour: { en: " an hour", vi: "/giờ" },
    perDay: { en: " a day", vi: "/ngày" },
    paceEvery: { en: "A check a minute; every 10 s while this screen is open; every 5 s during an outage.", vi: "Đo mỗi phút; mỗi 10 giây khi màn hình này mở; mỗi 5 giây khi đang có sự cố." },
    paceThrifty: { en: "Metered connection or battery saver: a check every 5 minutes.", vi: "Mạng tính phí theo dung lượng hoặc đang tiết kiệm pin: đo mỗi 5 phút." },
    paceOff: { en: "Off: nothing is checked in the background. What was recorded stays.", vi: "Đã tắt: không đo gì khi chạy nền. Những gì đã ghi vẫn còn." },
    record: { en: "Record outages", vi: "Ghi lại khi mất mạng" },
    costLine: { en: "In the background: network {n}, CPU {c}, disk {d}", vi: "Chạy nền: mạng {n}, CPU {c}, ổ đĩa {d}" },
    // The connection and its tools: what Windows has set, each value copied with a click.
    conn: { en: "Connection", vi: "Kết nối" },
    link: { en: "Link", vi: "Đường truyền" },
    ipv4: { en: "IP address", vi: "Địa chỉ IP" },
    ipv6: { en: "IPv6", vi: "IPv6" },
    mask: { en: "Subnet mask", vi: "Subnet mask" },
    gwAddr: { en: "Router", vi: "Router" },
    dns: { en: "DNS servers", vi: "Máy chủ DNS" },
    mac: { en: "MAC address", vi: "Địa chỉ MAC" },
    pubIp: { en: "Public IP", vi: "IP công cộng" },
    pubShow: { en: "Show", vi: "Xem" },
    pubTip: { en: "Asks Cloudflare which address the Internet sees", vi: "Hỏi Cloudflare địa chỉ mà Internet nhìn thấy" },
    pubErr: { en: "Could not get it", vi: "Không lấy được" },
    dhcp: { en: "DHCP", vi: "DHCP" },
    fixed: { en: "Set by hand", vi: "Đặt tay" },
    copy: { en: "Copy {what}", vi: "Sao chép {what}" },
    copied: { en: "Copied {v}", vi: "Đã sao chép {v}" },
    copyAll: { en: "Copy all", vi: "Sao chép tất cả" },
    copyAllTip: { en: "The adapter, its addresses, router, DNS and MAC as text, for a technician", vi: "Bộ mạng, địa chỉ, router, DNS và MAC dạng văn bản, để gửi cho kỹ thuật" },
    copiedAll: { en: "Connection details copied", vi: "Đã sao chép thông tin kết nối" },
    copyErr: { en: "Could not copy", vi: "Không sao chép được" },
    openRouter: { en: "Open the router's page", vi: "Mở trang quản trị router" },
    flush: { en: "Flush DNS", vi: "Xoá cache DNS" },
    flushTip: { en: "Empties Windows' DNS cache, as ipconfig /flushdns does: helps when a site moved or will not open", vi: "Xoá bộ nhớ đệm DNS của Windows, như ipconfig /flushdns: hữu ích khi một trang không vào được hoặc vừa đổi địa chỉ" },
    flushed: { en: "DNS cache flushed", vi: "Đã xoá cache DNS" },
    flushErr: { en: "Could not flush the DNS cache", vi: "Không xoá được cache DNS" },
    adapterName: { en: "Adapter", vi: "Bộ mạng" },
    // A device of the network, picked in the list: whether it answers, the services it offers.
    devSearch: { en: "Search by name, IP, MAC or maker", vi: "Tìm theo tên, IP, MAC hoặc hãng" },
    devAll: { en: "All", vi: "Tất cả" },
    devNew: { en: "New", vi: "Mới" },
    devNamed: { en: "Named", vi: "Có tên" },
    devUnknown: { en: "Unknown", vi: "Không rõ" },
    devFilter: { en: "Show", vi: "Hiện" },
    devShown: { en: "{n} shown", vi: "hiện {n}" },
    devNone: { en: "No device matches.", vi: "Không có thiết bị nào khớp." },
    devMore: { en: "Show {n} more", vi: "Hiện thêm {n}" },
    devPick: { en: "Pick a device to ping it and see what it offers: a web page, files, a printer…", vi: "Chọn một thiết bị để ping và xem nó có gì: trang web, chia sẻ file, máy in…" },
    pickDev: { en: "{name}, {ip}", vi: "{name}, {ip}" },
    answers: { en: "Answers in {ms} ms", vi: "Phản hồi {ms} ms" },
    answersOf: { en: "{got} of {sent} answered", vi: "{got}/{sent} lần phản hồi" },
    noAnswer: { en: "Does not answer a ping", vi: "Không phản hồi ping" },
    noAnswerWhy: { en: "Asleep, gone, or it ignores pings (many phones and Windows PCs do)", vi: "Đang ngủ, đã rời mạng, hoặc chặn ping (nhiều điện thoại và máy Windows chặn)" },
    pinging: { en: "Pinging…", vi: "Đang ping…" },
    pingAgain: { en: "Ping again", vi: "Ping lại" },
    svcHead: { en: "Services", vi: "Dịch vụ" },
    svcLooking: { en: "Looking for services…", vi: "Đang dò dịch vụ…" },
    svcNone: { en: "None of the usual ones (web, SSH, Remote Desktop, files, printer)", vi: "Không có dịch vụ thông dụng nào (web, SSH, Remote Desktop, chia sẻ file, máy in)" },
    svcErr: { en: "Could not look", vi: "Không dò được" },
    svc_web: { en: "Web", vi: "Web" },
    svc_https: { en: "Web (HTTPS)", vi: "Web (HTTPS)" },
    svc_ssh: { en: "SSH", vi: "SSH" },
    svc_rdp: { en: "Remote Desktop", vi: "Remote Desktop" },
    svc_smb: { en: "Shared files", vi: "Chia sẻ file" },
    svc_printer: { en: "Printer", vi: "Máy in" },
    svc_ipp: { en: "Printer (IPP)", vi: "Máy in (IPP)" },
    svc_rtsp: { en: "Camera (RTSP)", vi: "Camera (RTSP)" },
    svcOpen: { en: "Open {url} in the browser", vi: "Mở {url} trong trình duyệt" },
    svcCopy: { en: "Copy {text}", vi: "Sao chép {text}" },
    openWeb: { en: "Open its page", vi: "Mở trang web" },
    // Tools: an address the user types, and the DNS servers compared.
    chkHead: { en: "Check an address", vi: "Kiểm tra một địa chỉ" },
    chkHint: { en: "A site or an address: vnexpress.net, 8.8.8.8, 192.168.1.1", vi: "Tên miền hoặc địa chỉ: vnexpress.net, 8.8.8.8, 192.168.1.1" },
    chkHost: { en: "Address", vi: "Địa chỉ" },
    chkPort: { en: "Port", vi: "Cổng" },
    doPing: { en: "Ping", vi: "Ping" },
    doTrace: { en: "Trace route", vi: "Dò đường đi" },
    doLookup: { en: "DNS lookup", vi: "Tra DNS" },
    doPort: { en: "Check port", vi: "Kiểm tra cổng" },
    tipPing: { en: "4 echoes: does it answer, and how fast", vi: "Gửi 4 gói: có phản hồi không, nhanh hay chậm" },
    tipTrace: { en: "Each router on the way to it, and where it stops answering", vi: "Từng router trên đường đi, và chặng nào không phản hồi" },
    tipLookup: { en: "Which address DNS gives for it, as this computer asks", vi: "DNS trả về địa chỉ nào, như máy này hỏi" },
    tipPort: { en: "Whether it accepts a connection on that port", vi: "Có nhận kết nối ở cổng đó không" },
    running: { en: "Working…", vi: "Đang chạy…" },
    tracing: { en: "Tracing… up to 30 s", vi: "Đang dò… tối đa 30 giây" },
    badHost: { en: "Type a site or an address, such as vnexpress.net", vi: "Gõ tên miền hoặc địa chỉ, ví dụ vnexpress.net" },
    badPort: { en: "A port is 1 to 65535", vi: "Cổng từ 1 đến 65535" },
    notFound: { en: "{host}: {m}", vi: "{host}: {m}" },
    pingRes: { en: "{got}/{sent} answered · least {min} · mean {mean} · most {max} ms", vi: "{got}/{sent} lần phản hồi · thấp nhất {min} · trung bình {mean} · cao nhất {max} ms" },
    pingLost: { en: "{host} ({ip}) did not answer: it may be down, or block pings", vi: "{host} ({ip}) không phản hồi: có thể đang tắt, hoặc chặn ping" },
    traceRes: { en: "{n} hops to {ip}", vi: "{n} chặng tới {ip}" },
    traceStop: { en: "Stopped answering after hop {n}: the rest of the way may still work (many routers ignore these)", vi: "Không phản hồi sau chặng {n}: đoạn sau có thể vẫn thông (nhiều router bỏ qua gói dò)" },
    hopNone: { en: "no answer", vi: "không phản hồi" },
    lookupRes: { en: "{host} is at", vi: "{host} có địa chỉ" },
    lookupMs: { en: "answered in {ms} ms", vi: "trả lời trong {ms} ms" },
    portOpen: { en: "Port {port} of {host} ({ip}) is open · {ms} ms", vi: "Cổng {port} của {host} ({ip}) đang mở · {ms} ms" },
    portShut: { en: "Port {port} of {host} ({ip}) is closed, or a firewall blocks it", vi: "Cổng {port} của {host} ({ip}) đang đóng, hoặc bị tường lửa chặn" },
    dnsHead: { en: "Which DNS server is fastest", vi: "Máy chủ DNS nào nhanh nhất" },
    dnsHow: { en: "Asks this computer's DNS, the provider's and three public ones the same four names, a few seconds.", vi: "Hỏi cùng bốn tên miền tới DNS của máy này, của nhà mạng và ba DNS công cộng, mất vài giây." },
    dnsRun: { en: "Compare", vi: "So sánh" },
    dnsBtn: { en: "Compare DNS", vi: "So sánh DNS" },
    dnsBtnTip: { en: "Which DNS server answers fastest from here", vi: "Máy chủ DNS nào trả lời nhanh nhất từ đây" },
    close: { en: "Close", vi: "Đóng" },
    dnsAgain: { en: "Compare again", vi: "So sánh lại" },
    dnsMine: { en: "In use", vi: "Đang dùng" },
    dnsNoAns: { en: "no answer", vi: "không trả lời" },
    dnsOk: { en: "The DNS this computer uses is the fastest, or close: nothing to change.", vi: "DNS máy đang dùng đã nhanh nhất hoặc gần như vậy: không cần đổi." },
    dnsBetter: { en: "{name} answers {d} ms faster than the DNS in use. To use it: Windows Settings › Network & internet › your connection › DNS server assignment (administrator needed).", vi: "{name} trả lời nhanh hơn DNS đang dùng {d} ms. Muốn dùng: Cài đặt Windows › Mạng & Internet › kết nối của bạn › Gán máy chủ DNS (cần quyền quản trị)." },
    dnsErr: { en: "Could not compare the DNS servers", vi: "Không so sánh được các máy chủ DNS" },
    noMark: { en: "No domestic server responds fast enough on this network: only international is checked.", vi: "Trên mạng này không có máy chủ trong nước nào phản hồi đủ nhanh: chỉ đo quốc tế." },
    error: { en: "Glyx could not get network information. Try again in a moment.", vi: "Glyx không lấy được thông tin mạng. Thử lại sau giây lát." },
    // Local network: the devices of the network this computer is on now, at home or at work.
    devices: { en: "{n} devices", vi: "{n} thiết bị" },
    rescan: { en: "Scan again", vi: "Quét lại" },
    scanning: { en: "Scanning…", vi: "Đang quét…" },
    lanHow: { en: "Only scanned while this tab is open, or when you press Scan again.", vi: "Chỉ quét khi tab này mở, hoặc khi bạn bấm Quét lại." },
    colDevice: { en: "Device", vi: "Thiết bị" },
    colMaker: { en: "Maker", vi: "Hãng" },
    self: { en: "This computer", vi: "Máy này" },
    unknown: { en: "Unknown", vi: "Không rõ" },
    randomMac: { en: "Private address", vi: "Địa chỉ riêng tư" },
    randomHint: { en: "A phone or laptop that hides its address", vi: "Điện thoại hoặc laptop ẩn địa chỉ thật" },
    newOne: { en: "New", vi: "Mới" },
    newHint: { en: "{n} not seen before", vi: "{n} thiết bị mới" },
    known: { en: "Mark all as known", vi: "Đánh dấu tất cả là đã biết" },
    rename: { en: "Rename {name} ({ip})", vi: "Đổi tên {name} ({ip})" },
    scanned: { en: "Scan done: {n} devices", vi: "Đã quét xong: {n} thiết bị" },
    renameHint: { en: "A name for {ip}, kept on this computer", vi: "Tên cho {ip}, lưu trên máy này" },
    firstSeen: { en: "first seen {t}", vi: "thấy lần đầu {t}" },
    // This computer.
    ports: { en: "{n} open ports", vi: "{n} cổng đang mở" },
    devOnly: { en: "Dev servers only", vi: "Chỉ dev server" },
    hidden: { en: "{n} Windows ports hidden", vi: "Đã ẩn {n} cổng của Windows" },
    hidden1: { en: "1 Windows port hidden", vi: "Đã ẩn 1 cổng của Windows" },
    colPort: { en: "Port", vi: "Cổng" },
    colProc: { en: "Process", vi: "Tiến trình" },
    colOn: { en: "Listens on", vi: "Nghe trên" },
    lanOpen: { en: "Other machines on the network can reach it", vi: "Máy khác trong mạng vào được" },
    loopOnly: { en: "This computer only", vi: "Chỉ máy này" },
    open: { en: "Open", vi: "Mở" },
    openTip: { en: "Open in the browser", vi: "Mở trong trình duyệt" },
    stop: { en: "Stop", vi: "Dừng" },
    stopQ: { en: "Stop {p} (PID {pid})? Unsaved work in it will be lost.", vi: "Dừng {p} (PID {pid})? Dữ liệu chưa lưu trong đó sẽ mất." },
    stopOk: { en: "Stop process", vi: "Dừng tiến trình" },
    stopped: { en: "{p} stopped", vi: "Đã dừng {p}" },
    stopErr: { en: "Could not stop {p}. It may need Glyx run as administrator.", vi: "Không dừng được {p}. Có thể cần chạy Glyx bằng quyền quản trị." },
    pickPort: { en: "Port {port}, {p}", vi: "Cổng {port}, {p}" },
    runningSince: { en: "running since {t}", vi: "chạy từ {t}" },
    qrScan: { en: "Scan with a phone on the same Wi-Fi", vi: "Quét bằng điện thoại cùng Wi-Fi" },
    qrPick: { en: "Pick a port to see who holds it and open it on a phone.", vi: "Chọn một cổng để xem ai giữ nó và mở trên điện thoại." },
    loopHint: { en: ":{port} listens on this computer only. Run {how} to open it from a phone.", vi: ":{port} chỉ nghe trên máy này. Chạy {how} để mở được từ điện thoại." },
    loopHintAny: { en: ":{port} listens on this computer only: a phone cannot reach it until it listens on 0.0.0.0.", vi: ":{port} chỉ nghe trên máy này: điện thoại chưa vào được cho tới khi nó nghe trên 0.0.0.0." },
    firewall: { en: "Does not open? Windows Firewall may block the port.", vi: "Không mở được? Có thể Windows Firewall đang chặn cổng." },
    noPorts: { en: "No server listening.", vi: "Không có máy chủ nào đang chạy." },
    elevated: { en: "Some ports don't show their program. Run Glyx as administrator to see them.", vi: "Một số cổng không hiện tên chương trình. Chạy Glyx bằng quyền quản trị để xem." },
    cmdFree: { en: ":{port} is free", vi: ":{port} đang trống" },
    cmdHeld: { en: ":{port} is held by {p} (PID {pid}){more}", vi: ":{port} đang bị {p} giữ (PID {pid}){more}" },
    cmdLan: { en: "reachable from the network", vi: "máy khác trong mạng vào được" },
    cmdBad: { en: "Type a port number, such as 3000", vi: "Gõ số cổng, ví dụ 3000" },
    lanShort: { en: "On the network", vi: "Trong mạng" },
    colAccess: { en: "Reached from", vi: "Vào được từ" },
    // The screen's answer first: a word on the Internet, a sentence, and the path to it.
    headUp: { en: "Internet is working", vi: "Internet bình thường" },
    headDown: { en: "Internet is down", vi: "Mất Internet" },
    headSlow: { en: "Internet is slow", vi: "Internet đang chậm" },
    headAbroad: { en: "International is slow", vi: "Quốc tế chậm" },
    headRouter: { en: "Slow to the router", vi: "Router chậm" },
    headWeak: { en: "Weak Wi-Fi", vi: "Sóng Wi-Fi yếu" },
    headWait: { en: "Checking the Internet…", vi: "Đang kiểm tra Internet…" },
    headOff: { en: "Not watching the Internet", vi: "Không theo dõi Internet" },
    headCheck: { en: "A check failed. Checking again…", vi: "Một lần đo bị lỗi. Đang đo lại…" },
    subOk: { en: "Router, provider and international all respond.", vi: "Router, nhà mạng và quốc tế đều phản hồi." },
    subWait: { en: "The first readings come in a few seconds.", vi: "Vài giây nữa có kết quả đo đầu tiên." },
    offlineWhy: { en: "This computer is on no network: the Wi-Fi is off or the cable is out.", vi: "Máy này chưa nối mạng: Wi-Fi đang tắt hoặc chưa cắm dây." },
    hopIsp: { en: "Provider", vi: "Nhà mạng" },
    path: { en: "Path: this PC → router → provider → international", vi: "Đường đi: máy này → router → nhà mạng → quốc tế" },
    r24: { en: "24 hours", vi: "24 giờ" },
    r7: { en: "7 days", vi: "7 ngày" },
    notRec: { en: "Not recorded yet", vi: "Chưa ghi" },
    latest: { en: "Last outage", vi: "Lần mất gần nhất" },
    ongoing: { en: "going on", vi: "đang diễn ra" },
    downNow: { en: "Download speed", vi: "Tốc độ tải xuống" },
    upNow: { en: "Upload speed", vi: "Tốc độ tải lên" },
    // Pausing what updates by itself (WCAG 2.2.2).
    pause: { en: "Pause updates", vi: "Tạm dừng cập nhật" },
    resume: { en: "Resume updates", vi: "Tiếp tục cập nhật" },
    paused: { en: "Updates paused", vi: "Đã tạm dừng cập nhật" },
    resumed: { en: "Updates resumed", vi: "Đã tiếp tục cập nhật" },
    recOn: { en: "Recording outages", vi: "Đang ghi lại khi mất mạng" },
    recOff: { en: "Outages no longer recorded", vi: "Đã tắt ghi khi mất mạng" },
    detail: { en: "Detail: {m}", vi: "Chi tiết: {m}" },
    ms: { en: "ms", vi: "ms" },
    sec: { en: "{n} s", vi: "{n} giây" },
    min: { en: "{n} min", vi: "{n} phút" },
    hr: { en: "{h} h {m} min", vi: "{h} giờ {m} phút" },
    hr0: { en: "{h} h", vi: "{h} giờ" },
    days: { en: "{n} days", vi: "{n} ngày" },
  });

  const H = 3600000;
  const DAY = 24 * H;
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const time = (t) => new Date(t).toLocaleTimeString(host.locale, { hour: "2-digit", minute: "2-digit" });
  const weekday = (t) => new Date(t).toLocaleDateString(host.locale, { weekday: "short" });
  const dayTime = (t) => `${new Date(t).toLocaleDateString(host.locale, { weekday: "long" })} ${time(t)}`;
  const shortDate = (t) => new Date(t).toLocaleDateString(host.locale, { day: "numeric", month: "numeric" });
  const round = (v) => (v == null ? null : Math.round(v));
  const num = (v, d = 0) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: d, minimumFractionDigits: d }).format(v);
  const btn = (cls, label, on) => {
    const b = el("button", `btn ${cls}`, label);
    b.type = "button";
    b.addEventListener("click", (e) => (e.stopPropagation(), on(e)));
    return b;
  };

  // Line icons, 24 × 24, stroked in the text's colour.
  const ICONS = {
    network: "M12 4v5M5 20v-4h14v4M12 13v3M9 4h6v5H9zM3 20h4M10 20h4M17 20h4",
    globe: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.3 6.5-3.9 9c-2.6-2.5-3.9-5.5-3.9-9S9.4 5.5 12 3z",
    home: "M4 11l8-7 8 7M6 9.5V20h12V9.5",
    plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5",
    router: "M4 14h16v5H4zM8 16.5h.01M12 10a4 4 0 0 1 4 4M12 6a8 8 0 0 1 8 8",
    laptop: "M5 6h14v9H5zM3 18h18",
    phone: "M8 3h8v18H8zM11 18h2",
    server: "M5 4h14v6H5zM5 14h14v6H5zM8 7h.01M8 17h.01",
    chip: "M8 8h8v8H8zM10 3v3M14 3v3M10 18v3M14 18v3M3 10h3M3 14h3M18 10h3M18 14h3",
    device: "M4 5h16v11H4zM9 20h6M12 16v4",
    printer: "M7 9V4h10v5M7 17H4v-7h16v7h-3M7 14h10v6H7z",
    tv: "M3 5h18v12H3zM8 21h8",
    wifi: "M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
    cable: "M8 3v4M16 3v4M6 7h12v5a6 6 0 0 1-12 0zM12 18v3",
    open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
    qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2",
    stop: "M6 6h12v12H6z",
    refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
    gauge: "M4 17a8 8 0 1 1 16 0M12 17l4-6",
    info: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v5M12 8h.01",
    pencil: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
    check: "M5 12l5 5 9-10",
    folder: "M3 6h6l2 2h10v11H3z",
    tower: "M12 11v10M8.5 21l3.5-10 3.5 10M9.2 17h5.6M8.5 7.5a5 5 0 0 1 7 0M6 5a8.5 8.5 0 0 1 12 0M12 9h.01",
    lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
    pause: "M9 5v14M15 5v14",
    play: "M7 4.5v15l12-7.5z",
    copy: "M9 9h11v11H9zM5 15H4V4h11v1",
    x: "M6 6l12 12M18 6L6 18",
    wrench: "M14.5 5.5a4 4 0 0 0-5.3 5.3L4 16l4 4 5.2-5.2a4 4 0 0 0 5.3-5.3L16 12l-4-4z",
    broom: "M14 4l6 6M17 7l-6.5 6.5M4.5 13.5l6 6M4 20c3 0 5.5-1 6.5-2.5L6.5 13.5C5 14.5 4 17 4 20z",
  };
  function ico(name, size = 16) {
    const s = svg("svg", { viewBox: "0 0 24 24", width: size, height: size, class: "ico", "aria-hidden": "true" });
    s.append(svg("path", { d: ICONS[name] || ICONS.device }));
    return s;
  }

  /** How long, said simply: "45 s", "9 min", "1 h 5 min", "3 days". */
  function dur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return T("sec", { n: s });
    const m = Math.round(s / 60);
    if (m < 60) return T("min", { n: m });
    if (m >= 48 * 60) return T("days", { n: Math.round(m / 1440) });
    return m % 60 ? T("hr", { h: Math.floor(m / 60), m: m % 60 }) : T("hr0", { h: m / 60 });
  }
  /** Bytes, by 1000 as a network says them: "31 KB", "1,2 MB". */
  function bytes(b) {
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (b >= 1000 && i < units.length - 1) (b /= 1000), i++;
    return `${num(b, i >= 2 && b < 10 ? 1 : 0)} ${units[i]}`;
  }
  const mbps = (v) => (v >= 1000 ? `${num(v / 1000, 1)} Gbps` : `${num(v, v < 10 ? 1 : 0)} Mbps`);

  /** A mark's time as good, slow or lost (null: not read). */
  const LIMITS = { gw: 20, dom: 40, intl: 150 };
  function grade(kind, mark) {
    if (!mark) return null;
    if (mark.ms == null) return "lost";
    return mark.ms <= LIMITS[kind] ? "ok" : "slow";
  }
  const gradeText = (g) => ({ ok: T("good"), slow: T("slow"), lost: T("lost") })[g] || "";
  const chipKind = (g) => ({ ok: "ok", slow: "warn", lost: "err" })[g] || "";

  // ---- What holds a port: the tool and the project, from the process's command line and folder.

  /** A command line as its words, quotes taken off. */
  function words(cmd) {
    const out = [];
    for (const m of String(cmd || "").matchAll(/"([^"]*)"|(\S+)/g)) out.push(m[1] ?? m[2]);
    return out;
  }
  const base = (p) => String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
  const noExt = (f) => f.replace(/\.(exe|cmd|bat|js|mjs|cjs|ts|py|jar|dll)$/i, "");
  // Packages whose name says little: their scope does ("@tauri-apps/cli" is tauri).
  const PKG = { "@tauri-apps/cli": "tauri", "@angular/cli": "ng", "@remix-run/dev": "remix", "@sveltejs/kit": "sveltekit", "nuxi": "nuxt", "webpack-dev-server": "webpack", "react-scripts": "react-scripts", "@vue/cli-service": "vue-cli", "@storybook/cli": "storybook", "@11ty/eleventy": "eleventy" };
  const SUB = /^(dev|serve|start|preview|watch|run|server|develop)$/;
  const GENERIC = /^(server|index|main|app|start|dev|cli|run)$/i;
  const EXES = {
    postgres: "postgres", "redis-server": "redis", mongod: "mongodb", mysqld: "mysql", mariadbd: "mariadb", nginx: "nginx", httpd: "apache",
    code: "VS Code", "code - insiders": "VS Code", "com.docker.backend": "Docker", "docker-proxy": "Docker", wslrelay: "WSL", glyx: "Glyx",
    "jupyter-lab": "jupyter", "jupyter-notebook": "jupyter", ollama: "ollama", "ollama app": "ollama", caddy: "caddy", hugo: "hugo", adb: "adb", "lm studio": "LM Studio",
  };
  // How each tool is told to listen on every address, so a phone reaches it.
  const EXPOSE = {
    vite: "vite --host", next: "next dev -H 0.0.0.0", ng: "ng serve --host 0.0.0.0", astro: "astro dev --host", nuxt: "nuxi dev --host",
    webpack: "webpack serve --host 0.0.0.0", remix: "remix dev --host", sveltekit: "vite dev --host", "react-scripts": "HOST=0.0.0.0 npm start",
    "http.server": "python -m http.server --bind 0.0.0.0", uvicorn: "uvicorn … --host 0.0.0.0", django: "manage.py runserver 0.0.0.0:8000",
    flask: "flask run --host 0.0.0.0", jupyter: "jupyter lab --ip 0.0.0.0", hugo: "hugo server --bind 0.0.0.0", storybook: "storybook dev --host 0.0.0.0",
    "dotnet watch": "dotnet watch --urls http://0.0.0.0:5000", serve: "serve -l tcp://0.0.0.0", "http-server": "http-server -a 0.0.0.0",
  };

  /**
   * What a port's process is, said as a person would: { tool: "vite", project: "Glyx", dir }
   * from { process, cmd, cwd, path }. The tool is the package a node script belongs to, the
   * module python runs, a jar, or a known program; the project the folder above node_modules or
   * the folder it runs in.
   */
  function describe(p) {
    const exe = noExt(base(p.process || p.path)).toLowerCase();
    const w = words(p.cmd);
    const args = w.slice(1);
    let tool = null;
    let dir = null;
    const firstFile = () => args.find((a) => !a.startsWith("-"));
    if (/^(node|bun|deno|nodejs)$/.test(exe)) {
      const script = firstFile() || "";
      const s = script.replace(/\\/g, "/");
      const nm = s.lastIndexOf("/node_modules/");
      if (nm >= 0) {
        dir = script.slice(0, nm);
        // ".bin/../@tauri-apps/cli/tauri.js" is "@tauri-apps/cli/tauri.js".
        const rest = s.slice(nm + 14).split("/").reduce((acc, x) => (x === ".." ? acc.pop() : x && x !== "." && acc.push(x), acc), []);
        const pkg = rest[0] === ".bin" ? noExt(rest[1] || "") : rest[0]?.startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
        tool = PKG[pkg] || pkg.replace(/^@[^/]+\//, "");
        if (/^(cli|dev|bin)$/.test(tool)) tool = pkg.split("/")[0].replace(/^@/, "").replace(/-apps$/, "");
      } else if (script) {
        const f = noExt(base(script));
        tool = GENERIC.test(f) && s.includes("/") ? `${base(s.slice(0, s.lastIndexOf("/")))}/${f}` : f;
      }
      const after = args[args.indexOf(script) + 1];
      if (tool && after && SUB.test(after)) tool += ` ${after}`;
    } else if (/^(python|pythonw|py|python3)$/.test(exe)) {
      const m = args.indexOf("-m");
      if (m >= 0 && args[m + 1]) tool = args[m + 1];
      else {
        const f = firstFile() || "";
        tool = /manage\.py$/i.test(f) ? "django" : noExt(base(f)) || "python";
      }
    } else if (/^javaw?$/.test(exe)) {
      const j = args.indexOf("-jar");
      if (j >= 0 && args[j + 1]) tool = noExt(base(args[j + 1])).replace(/-\d[\w.-]*$/, "");
      else if (/springframework|spring-boot/i.test(p.cmd)) tool = "spring";
      else if (/GradleDaemon/.test(p.cmd)) tool = "gradle";
      else tool = (args.filter((a) => !a.startsWith("-") && /^[\w.$]+$/.test(a)).pop() || "java").split(".").pop();
    } else if (exe === "dotnet") {
      tool = args[0] === "watch" ? "dotnet watch" : noExt(base(args.find((a) => /\.dll$/i.test(a)) || "")) || "dotnet";
    } else if (/^qemu-system/.test(exe) && args.includes("-avd")) {
      tool = `emulator ${args[args.indexOf("-avd") + 1] || ""}`.trim();
    } else {
      tool = EXES[exe] || noExt(base(p.process)) || null;
      // A database or a program of its own serves no project.
      if (EXES[exe]) return { tool, project: null, dir: null };
    }
    if (!dir && p.cwd && !/^[a-z]:\\windows(\\|$)/i.test(p.cwd) && !/\\program files/i.test(p.cwd) && !/^[a-z]:\\?$/i.test(p.cwd) && !/\\Users\\[^\\]+$/i.test(p.cwd)) dir = p.cwd;
    const project = dir ? base(dir) : null;
    return { tool: tool || "?", project: project && project.toLowerCase() !== String(tool).toLowerCase() ? project : null, dir };
  }
  /** How to make the port's tool listen on every address, or null. */
  const exposeHow = (d) => EXPOSE[d.tool] || EXPOSE[String(d.tool).split(" ")[0]] || null;

  // ---- What the host has. Each kind is asked on its own clock while something shows it.
  const data = { status: null, hist: null, ports: null, devices: null, speed: null, test: null, adapter: null };
  // The address the Internet sees, asked for by a click only (a request to Cloudflare): null,
  // "wait", "err" or { ip, isp, city, country }.
  let pub = null;
  // The copy button that just copied ("copy-ip"), its icon a check for a moment.
  let flash = null;
  let error = null;
  let mode = "card";
  let view = "internet";
  let tab = "net";
  let unit = "bits";
  let devOnly = true;
  let scanning = false;
  let picked = null;
  // The device picked on Local network (its IP), and what was found of each: { ping, svc, at },
  // each "wait", "err" or the host's answer.
  let devPicked = null;
  // The list's search, filter ("all", "new", "named", "unknown") and how many rows show.
  let devQ = "";
  let devF = "all";
  const DEV_PAGE = 40;
  let devShow = DEV_PAGE;
  const devInfo = new Map();
  // Tools: what is typed, and the last check's { what, state: "wait" | "err" | "ok", res, m }.
  let chkHost = "";
  let chkPortV = "443";
  let chk = null;
  let bench = null;
  let benchOpen = false;
  let editing = null;
  let lastTest = null;
  // The user paused what updates by itself (WCAG 2.2.2): nothing is asked but a running test.
  let paused = false;
  // The devices ever seen on this computer, by MAC: { n: the user's name, f: first seen, k: known }.
  let devs = null;
  let onChange = () => {};
  let running = false;
  let timer = 0;
  const last = {};

  // How often each kind is asked (ms), or 0 while nothing shows it.
  function period(kind) {
    const panel = mode === "panel";
    if (paused && panel && kind !== "test") return 0;
    switch (kind) {
      case "status":
        if (!panel && view !== "internet") return 0;
        // Every few seconds until the host has read the network once (its watch has just started).
        if (data.status?.at == null) return 3000;
        return panel ? 5000 : 30000;
      case "hist": return panel ? (tab === "net" ? 60000 : 0) : view === "internet" ? 600000 : 0;
      case "speed": return panel && tab === "net" ? 2000 : 0;
      case "adapter": return panel && tab === "net" ? 30000 : 0;
      case "test": return panel && data.test?.running ? 400 : 0;
      case "ports": return panel ? (tab === "pc" ? 5000 : 0) : view === "ports" ? 30000 : 0;
      case "devices": return panel ? (tab === "lan" ? 15000 : 0) : view === "lan" ? 60000 : 0;
      default: return 0;
    }
  }
  const ASK = {
    // The screen open: the host reads every 10 s while it keeps asking, for the live lines.
    status: () => host.netinfo.status(mode === "panel" ? { live: true } : {}),
    hist: () => host.netinfo.history({ days: 7 }),
    speed: () => host.system(),
    adapter: () => host.netinfo.tool({ do: "adapter" }),
    test: () => host.netinfo.speedtest({}),
    ports: () => host.netinfo.ports({ devOnly }),
    // With their DNS names: a lookup each, kept 10 minutes by the host.
    devices: () => host.netinfo.devices({ names: true }),
  };

  // What fails without a line of its own: the speed, the test (said beside its button), the adapter.
  const QUIET = new Set(["speed", "test", "adapter"]);
  async function poll(force) {
    clearTimeout(timer);
    if (!running) return;
    if (document.visibilityState !== "hidden") {
      const now = Date.now();
      const due = Object.keys(ASK).filter((k) => period(k) && (force === k || force === true || now - (last[k] || 0) >= period(k) - 50));
      if (due.length) {
        await Promise.all(due.map(async (k) => {
          last[k] = now;
          try {
            const v = await ASK[k]();
            data[k] = k === "speed" ? v?.net || null : v;
            if (k === "devices") await noteSeen(v.devices);
            if (k === "test") testDone();
            if (!QUIET.has(k)) error = null;
          } catch (e) {
            if (!QUIET.has(k)) {
              // Said once when it begins, not at each redraw.
              if (!error) say(T("error"), true);
              error = e;
            }
          }
        }));
        if (running) onChange();
      }
    }
    if (!running) return;
    const waits = Object.keys(ASK).map((k) => period(k) && Math.max(250, (last[k] || 0) + period(k) - Date.now())).filter(Boolean);
    if (waits.length) timer = setTimeout(poll, Math.min(...waits));
  }
  document.addEventListener("visibilitychange", () => {
    if (running && document.visibilityState === "visible") poll();
  });

  function start(opts) {
    mode = opts.mode;
    onChange = opts.onChange;
    configure(opts.config);
    if (running) return poll();
    running = true;
    if (mode === "panel") {
      // A tab asked for by the palette's command or a card, once.
      host.storage.get("tab").then((t) => {
        if (["net", "lan", "pc", "tools"].includes(t)) setTab(t);
        if (t) host.storage.delete("tab").catch(() => {});
      }).catch(() => {});
      host.storage.get("lastTest").then((t) => {
        if (t && typeof t.at === "number") (lastTest = t), onChange();
      }).catch(() => {});
    }
    poll(true);
  }
  function configure(config) {
    view = config?.view === "lan" || config?.view === "ports" ? config.view : "internet";
    unit = config?.unit || "bits";
  }
  function stop() {
    running = false;
    clearTimeout(timer);
  }
  /** Says a change to a screen reader (host.ui.announce), on the app's screen only. */
  function say(text, assertive = false) {
    if (mode === "panel") host.ui?.announce(text, { assertive });
  }
  function setPaused(on) {
    paused = !!on;
    say(T(paused ? "paused" : "resumed"));
    onChange();
    if (!paused) poll(true);
  }
  // A click outside the DNS servers' box closes it (its own clicks and its button's stop here).
  document.addEventListener("click", (e) => {
    if (benchOpen && !e.target.closest?.(".pop")) (benchOpen = false), onChange();
  });
  function setTab(t) {
    if (t === tab) return;
    tab = t;
    benchOpen = false;
    editing = null;
    stopErr = null;
    onChange();
    poll(true);
  }

  // ---- The speed test: started by the button, asked how far it is every 0.4 s while it runs.
  async function runTest() {
    // A connection that costs by the byte is asked first, with what the test may use.
    if (data.status?.metered && !(await host.confirm(T("testMetered"), { ok: T("testAnyway") }))) return;
    try {
      data.test = await host.netinfo.speedtest({ start: true });
      error = null;
    } catch (e) {
      data.test = { phase: "error", error: e.message || e.code };
      say(T("testErr"), true);
    }
    onChange();
    poll("test");
  }
  function testDone() {
    const t = data.test;
    if (t?.phase === "error" && !t.running && t.said !== true) (t.said = true), say(T("testErr"), true);
    if (!t || t.running || t.phase !== "done" || lastTest?.at === t.at) return;
    lastTest = { at: t.at, down: t.down, up: t.up, ping: t.ping, jitter: t.jitter, place: t.place };
    say(T("testDone", { d: num(t.down ?? 0, t.down < 10 ? 1 : 0), u: num(t.up ?? 0, t.up < 10 ? 1 : 0) }));
    host.storage.set("lastTest", lastTest).catch(() => {});
  }

  // ---- Devices seen: a MAC never seen on this computer is new until marked known or named. The
  // first list ever is all known.
  async function loadDevs() {
    if (devs) return devs;
    let stored = null;
    try {
      stored = await host.storage.get("devs");
    } catch {}
    if (stored && typeof stored === "object" && stored.list) return (devs = stored);
    // Before names: a list of MACs seen.
    let old = null;
    try {
      old = await host.storage.get("seenMacs");
    } catch {}
    devs = { list: {}, fresh: Array.isArray(old) ? Date.now() : 0 };
    if (Array.isArray(old)) for (const m of old) devs.list[m] = { f: 0, k: true };
    return devs;
  }
  /**
   * Changes the list as it is kept now, not as this page read it: `change(devs)` (false: nothing
   * to write). Each page of the plugin has its own copy (the card beside the app), and one that
   * wrote its whole copy put an older list over a name or a "known" the other had given since.
   */
  async function changeDevs(change) {
    await loadDevs();
    try {
      const kept = await host.storage.get("devs");
      if (kept && typeof kept === "object" && kept.list) devs = kept;
    } catch {}
    if (change(devs) === false) return;
    await host.storage.set("devs", devs).catch(() => {});
  }
  // What another page wrote is this page's list too, at once.
  host.storage.onChange?.((key) => {
    if (key !== "devs" || !devs) return;
    host.storage.get("devs").then((kept) => kept && typeof kept === "object" && kept.list && ((devs = kept), onChange())).catch(() => {});
  });
  async function noteSeen(list) {
    if (!list) return;
    await loadDevs();
    if (devs.fresh && !list.some((d) => d.mac && !devs.list[d.mac])) return;
    await changeDevs((v) => {
      // `fresh`: when the first list was taken; nothing seen in it is new.
      const first = !v.fresh;
      const now = Date.now();
      let added = false;
      for (const d of list) {
        if (!d.mac || v.list[d.mac]) continue;
        v.list[d.mac] = { f: now, k: first || !!d.role };
        added = true;
      }
      if (first) v.fresh = now;
      // At most 500: the oldest seen go first, one the user named only after every other.
      const keys = Object.keys(v.list);
      const over = keys.length - 500;
      if (over > 0) for (const k of keys.sort((a, b) => !!v.list[a].n - !!v.list[b].n || v.list[a].f - v.list[b].f).slice(0, over)) delete v.list[k];
      return added || first;
    });
  }
  const isNew = (d) => !!d.mac && devs?.list[d.mac] && !devs.list[d.mac].k;
  const freshCount = (list) => (list || []).filter(isNew).length;
  function markKnown() {
    const all = (v) => Object.values(v?.list || {}).forEach((e) => (e.k = true));
    // Here at once, then in the list as it is kept.
    all(devs);
    changeDevs(all);
    onChange();
  }
  function nameDevice(d, name) {
    if (!devs || !d.mac) return;
    const n = String(name || "").trim().slice(0, 40);
    const named = (v) => {
      const e = (v.list[d.mac] ||= { f: Date.now() });
      if (n) e.n = n;
      else delete e.n;
      e.k = true;
    };
    named(devs);
    changeDevs(named);
  }

  /** The line as it is now: a word, its kind (ok, warn, err, dim) and a second line. */
  function state() {
    const s = data.status;
    if (!s || s.at == null) return { text: s && !s.running ? T("off") : T("waiting"), kind: "dim" };
    if (!s.running) return { text: T("off"), kind: "dim" };
    if (s.online === false) return { text: T("offline"), kind: "warn" };
    if (s.outage) return { text: T(s.outage.level), kind: "err", sub: T("since", { t: time(s.outage.from) }) };
    if (s.level) return { text: T("checking"), kind: "warn" };
    const grades = [grade("gw", s.gateway), grade("dom", s.domestic), grade("intl", s.abroad)];
    if (grades.includes("slow") || grades.includes("lost")) return { text: T("slow"), kind: "warn" };
    return { text: T("steady"), kind: "ok" };
  }

  /** What is wrong now and where, in a sentence; null when nothing is (§3.3). */
  function diagnose() {
    const s = data.status;
    if (!s || s.at == null || !s.running || s.online === false) return null;
    // A speed test fills the line: slow pings during it and just after are its own.
    const test = data.test;
    const busy = test?.running || (test?.at && Date.now() - test.at < 45000);
    if (s.outage) return { kind: "err", text: T(`why${s.outage.level === "local" ? "Local" : s.outage.level === "isp" ? "Isp" : "Intl"}`, { t: time(s.outage.from) }) };
    if (busy) return null;
    const gw = s.gateway?.ms;
    const d = s.domestic?.ms;
    const a = s.abroad?.ms;
    if (s.gateway && gw == null) return { kind: "warn", why: "gw", text: T("whyGwLost") };
    if (gw != null && gw > LIMITS.gw) return { kind: "warn", why: "gw", text: T("whyGw", { ms: gw }) };
    if (d != null && d > LIMITS.dom) return { kind: "warn", why: "dom", text: T("whyDom", { ms: d }) };
    if (a != null && a > LIMITS.intl) return { kind: "warn", why: "abroad", text: T("whyAbroad", { a, d: d ?? "–" }) };
    const sig = s.link?.signal;
    if (s.link?.kind === "wifi" && sig != null && sig < 40) return { kind: "warn", why: "weak", text: T("whyWeak", { p: sig }) };
    return null;
  }

  /** The screen's answer: a few words on the Internet (kind ok, warn, err, dim) and a sentence. */
  function headline() {
    const s = data.status;
    if (!s || s.at == null) return s && !s.running ? { kind: "dim", title: T("headOff"), text: T("paceOff") } : { kind: "dim", title: T("headWait"), text: T("subWait") };
    if (!s.running) return { kind: "dim", title: T("headOff"), text: T("paceOff") };
    if (s.online === false) return { kind: "warn", title: T("offline"), text: T("offlineWhy") };
    const why = diagnose();
    if (s.outage) return { kind: "err", title: T(s.outage.level === "local" ? "local" : s.outage.level === "isp" ? "headDown" : "intl"), text: why?.text || "" };
    if (s.level) return { kind: "warn", title: T("checking"), text: T("headCheck") };
    if (why) return { kind: "warn", title: T({ gw: "headRouter", dom: "headSlow", abroad: "headAbroad", weak: "headWeak" }[why.why]), text: why.text };
    return { kind: "ok", title: T("headUp"), text: T("subOk") };
  }

  /**
   * The way out, hop by hop (this computer, the router, the provider, abroad), each as good, slow,
   * lost, "dep" (lost behind a hop that is lost) or null (not read).
   */
  function hops() {
    const s = data.status;
    const known = !!s && s.at != null && s.running;
    const lv = s?.outage?.level;
    const g = (kind, mark) => (known ? grade(kind, mark) : null);
    const list = [
      { key: "pc", icon: "laptop", name: T("self"), sub: s?.ip, g: !known ? null : s.online === false ? "lost" : "ok" },
      { key: "gw", icon: "router", name: T("router"), sub: s?.gateway?.ip, g: lv === "local" ? "lost" : g("gw", s?.gateway) },
      { key: "dom", icon: "tower", name: T("hopIsp"), sub: s?.domestic?.name, g: lv === "isp" ? "lost" : g("dom", s?.domestic) },
      { key: "intl", icon: "globe", name: T("abroad"), sub: s?.abroad?.name, g: lv === "intl" ? "lost" : g("intl", s?.abroad) },
    ];
    // Past the hop an outage cut, nothing is reached; past a hop that is lost, what does not
    // answer is lost because of it.
    const at = { local: 1, isp: 2, intl: 3 }[lv];
    let cut = false;
    for (const [i, h] of list.entries()) {
      if (known && ((at && i > at) || (cut && (h.g === "lost" || h.g == null)))) h.g = "dep";
      else if (h.g === "lost") cut = true;
    }
    return list;
  }

  function weekText() {
    const w = data.status?.week;
    if (!w) return "";
    if (!w.count) return T("weekNone");
    return w.count === 1 ? T("week1", { d: dur(w.ms) }) : T("week", { n: w.count, d: dur(w.ms) });
  }

  const isRandom = (mac) => !!mac && (parseInt(mac.slice(0, 2), 16) & 2) === 2;
  /** A device's name: the user's, then its role, its DNS name, its maker. */
  function deviceName(d) {
    const own = d.mac && devs?.list[d.mac]?.n;
    if (own) return own;
    if (d.role === "router") return T("router");
    if (d.role === "self") return T("self");
    if (d.name) return d.name;
    return d.vendor || (isRandom(d.mac) ? T("randomMac") : T("unknown"));
  }
  function deviceIcon(d) {
    if (d.role === "router") return "router";
    if (d.role === "self") return "laptop";
    const v = `${d.vendor || ""} ${d.name || ""} ${devs?.list[d.mac]?.n || ""}`;
    if (/print|canon|epson|brother|hp-?[a-z]*jet/i.test(v)) return "printer";
    if (/tv|chromecast|roku|bravia|webos|tizen/i.test(v)) return "tv";
    if (/Synology|QNAP|Western Digital|VMware|Hyper-V|QEMU|VirtualBox|nas|server|gpu|proxmox/i.test(v)) return "server";
    if (/iphone|ipad|android|galaxy|redmi|pixel|phone/i.test(v) || /Apple|Samsung|Xiaomi|Google/.test(v) || isRandom(d.mac)) return "phone";
    if (/Raspberry|Espressif|Philips|Nest|esp/i.test(v)) return "chip";
    if (/TP-Link|Ubiquiti|Netgear|D-Link|AVM|Routerboard|Cisco|ASUS|Belkin/.test(v)) return "router";
    if (/desktop|laptop|pc|macbook/i.test(v)) return "laptop";
    return "device";
  }
  const portUrl = (p, ip) => `http://${ip || "localhost"}:${p.port}/`;
  const portLabel = (p) => {
    const d = describe(p);
    return d.project ? `${d.tool} · ${d.project}` : d.tool;
  };

  /** Tray and pills, by view. */
  function glance() {
    if (view === "ports") {
      const list = data.ports?.ports;
      return list ? { emoji: "🔌", text: String(list.length), sub: list.slice(0, 6).map((p) => `:${p.port} ${portLabel(p)}`).join("\n") || T("noPorts"), level: "ok" } : null;
    }
    if (view === "lan") {
      const list = data.devices?.devices;
      const n = freshCount(list);
      return list ? { emoji: "🏠", text: String(list.length), sub: T("devices", { n: list.length }) + (n ? `\n${T("newHint", { n })}` : ""), level: n ? "warn" : "ok" } : null;
    }
    const s = data.status;
    if (!s) return null;
    const st = state();
    const a = s.abroad?.ms;
    const d = s.domestic?.ms;
    return {
      emoji: "🌐",
      text: st.kind === "err" || st.kind === "dim" ? st.text : a != null ? `${a} ms` : T("lost"),
      sub: [st.text + (st.sub ? ` ${st.sub}` : ""), [d != null && `${T("dom")} ${d} ms`, a != null && `${T("abroad")} ${a} ms`].filter(Boolean).join(" · "), weekText()].filter(Boolean).join("\n"),
      level: st.kind === "err" ? "error" : st.kind === "warn" ? "warn" : "ok",
    };
  }

  // ---- Drawings.

  /**
   * The outages of the last 24 hours or 7 days, a row a hop (the router, the provider, abroad): an
   * outage cuts the hop that stopped answering, and greys the hops past it, which it hid.
   */
  let range = "week";
  function timeline(events, now, firstAt) {
    const span = range === "day" ? DAY : 7 * DAY;
    const t0 = now - span;
    const at = (t) => Math.max(0, Math.min(1, (t - t0) / span)) * 100;
    const ticks = [];
    if (range === "day") {
      const d = new Date(t0);
      d.setMinutes(0, 0, 0);
      for (let t = d.getTime() + H; t < now; t += H) if (new Date(t).getHours() % 4 === 0) ticks.push([t, time(t)]);
    } else {
      const d = new Date(t0);
      d.setHours(0, 0, 0, 0);
      for (d.setDate(d.getDate() + 1); d.getTime() < now; d.setDate(d.getDate() + 1)) ticks.push([d.getTime(), weekday(d.getTime())]);
    }
    const box = el("div", `tl ${range}`);
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", T("outages"));
    const level = { local: 0, isp: 1, intl: 2 };
    for (const [i, name] of [T("router"), T("hopIsp"), T("abroad")].entries()) {
      const track = el("div", "tl-track");
      for (const [t] of ticks) {
        const g = el("i", "tl-grid");
        g.style.left = `${at(t)}%`;
        track.append(g);
      }
      if (firstAt && firstAt > t0) {
        const pre = el("i", "tl-pre");
        pre.style.width = `${at(firstAt)}%`;
        pre.title = T("notRec");
        track.append(pre);
      }
      for (const o of events) {
        const end = o.to ?? now;
        const lv = level[o.level] ?? 1;
        if (end < t0 || i < lv) continue;
        const c = el("i", `tl-cut ${i === lv ? o.level : "dep"}`);
        c.style.left = `${at(o.from)}%`;
        c.style.width = `${at(end) - at(o.from)}%`;
        c.title = `${dayTime(o.from)} · ${dur(end - o.from)} · ${T(o.level)}`;
        track.append(c);
      }
      box.append(el("span", "tl-name", name), track);
    }
    const axis = el("div", "tl-axis");
    for (const [t, label] of ticks) {
      const x = el("span", "", label);
      x.style.left = `${at(t)}%`;
      axis.append(x);
    }
    box.append(el("span", ""), axis);
    return box;
  }

  /** Lines of [x 0..1, ms|null] in a box, a break where a reading did not answer. */
  function lines(series, opts) {
    const W = opts.width || 720;
    const Hh = opts.height;
    const vals = series.flatMap((s) => s.pts.map((p) => p[1])).filter((v) => v != null);
    const top = Math.max(opts.floor, ...vals) * 1.15;
    const below = opts.ticks ? 16 : 2;
    const s = svg("svg", { class: `lines-svg${opts.cls ? ` ${opts.cls}` : ""}`, viewBox: `0 0 ${W} ${Hh + below}`, preserveAspectRatio: opts.stretch ? "none" : "xMidYMid meet", role: "img", "aria-label": opts.label });
    if (opts.grid !== false) {
      for (const f of [0.5, 1]) s.append(svg("line", { class: "grid", x1: 0, x2: W, y1: Hh - f * (Hh / 1.15), y2: Hh - f * (Hh / 1.15) }));
      const topLabel = svg("text", { x: 0, y: 10 });
      topLabel.textContent = `${Math.round(top / 1.15)} ms`;
      s.append(topLabel);
    }
    for (const se of series) {
      let d = "";
      // opts.bridge: a gap (readings that did not answer) joined by a dotted line, so it reads as
      // missing, not as the end of the line.
      let gaps = "";
      let pen = false;
      let lastPt = null;
      for (const [x, v] of se.pts) {
        if (v == null) {
          pen = false;
          continue;
        }
        const pt = `${(x * W).toFixed(1)},${(Hh - (v / top) * Hh).toFixed(1)}`;
        if (!pen && lastPt && opts.bridge) gaps += `M${lastPt}L${pt}`;
        d += `${pen ? "L" : "M"}${pt}`;
        pen = true;
        lastPt = pt;
      }
      if (gaps) s.append(svg("path", { class: `ln gap ${se.cls}`, d: gaps, "vector-effect": "non-scaling-stroke" }));
      s.append(svg("path", { class: `ln ${se.cls}`, d, "vector-effect": "non-scaling-stroke" }));
      // A lone reading is a dot.
      if (se.pts.filter((p) => p[1] != null).length === 1) {
        const [x, v] = se.pts.find((p) => p[1] != null);
        s.append(svg("circle", { class: `dot ${se.cls}`, cx: x * W, cy: Hh - (v / top) * Hh, r: 3 }));
      }
    }
    for (const [x, label, anchor] of opts.ticks || []) {
      const t = svg("text", { x: x * W, y: Hh + 13, "text-anchor": anchor || "middle" });
      t.textContent = label;
      s.append(t);
    }
    return s;
  }

  /** One mark's (index 1 router, 2 country, 3 abroad) last half hour, a small line. */
  function spark(recent, now, idx, cls) {
    const pts = (recent || []).filter((r) => r[0] >= now - 30 * 60000);
    if (pts.length < 2) return el("div", "spark empty");
    // A line that moves by less than a millisecond says nothing and reads as a divider: none.
    const vals = pts.map((r) => r[idx]).filter((v) => v != null);
    if (vals.length && Math.max(...vals) - Math.min(...vals) < 1) return el("div", "spark empty");
    const span = Math.max(5 * 60000, now - pts[0][0]);
    const box = el("div", "spark");
    box.setAttribute("aria-hidden", "true");
    box.append(lines([{ cls, pts: pts.map((r) => [1 - (now - r[0]) / span, r[idx]]) }], { width: 200, height: 30, floor: 5, grid: false, stretch: true, bridge: true, label: "" }));
    return box;
  }

  /** The mean ping of each hour of the day over the hours given, in the country and abroad. */
  function byHour(hours) {
    const acc = Array.from({ length: 24 }, () => ({ dom: [0, 0], intl: [0, 0] }));
    for (const h of hours || []) {
      const hr = new Date(h.h).getHours();
      for (const k of ["dom", "intl"]) {
        const [n, lost, mean] = h[k];
        if (mean == null) continue;
        acc[hr][k][0] += mean * (n - lost);
        acc[hr][k][1] += n - lost;
      }
    }
    return acc.map((a) => ({ dom: a.dom[1] ? a.dom[0] / a.dom[1] : null, intl: a.intl[1] ? a.intl[0] / a.intl[1] : null }));
  }

  function hourChart(hours, now) {
    // The hour going on is not a mean yet.
    const done = (hours || []).filter((h) => h.h + H <= now);
    const pts = byHour(done);
    const filled = pts.filter((p) => p.dom != null || p.intl != null).length;
    if (filled < 2) return el("p", "hint", T("noHours"));
    return lines(
      [{ cls: "dom", pts: pts.map((p, i) => [i / 23, p.dom]) }, { cls: "intl", pts: pts.map((p, i) => [i / 23, p.intl]) }],
      { width: 480, height: 96, floor: 20, label: T("byHour"), ticks: [[0, "0h", "start"], [6 / 23, "6h"], [12 / 23, "12h"], [18 / 23, "18h"], [1, "23h", "end"]] },
    );
  }

  /**
   * The day abroad was slow while the country was not (§3.3): a day whose mean abroad is twice the
   * week's middle day and 60 ms more, the country within half again of its own. The latest.
   */
  function cableDay(hours) {
    const days = new Map();
    for (const h of hours || []) {
      const d = new Date(h.h);
      d.setHours(0, 0, 0, 0);
      const k = d.getTime();
      const x = days.get(k) || { dom: [0, 0], intl: [0, 0] };
      for (const key of ["dom", "intl"]) {
        const [n, lost, mean] = h[key];
        if (mean != null) (x[key][0] += mean * (n - lost)), (x[key][1] += n - lost);
      }
      days.set(k, x);
    }
    const list = [...days].map(([day, x]) => ({ day, dom: x.dom[1] >= 30 ? x.dom[0] / x.dom[1] : null, intl: x.intl[1] >= 30 ? x.intl[0] / x.intl[1] : null })).filter((d) => d.dom != null && d.intl != null);
    if (list.length < 3) return null;
    const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const intlMid = mid(list.map((d) => d.intl));
    const domMid = mid(list.map((d) => d.dom));
    return list.filter((d) => d.intl >= intlMid * 2 && d.intl >= intlMid + 60 && d.dom <= domMid * 1.5).at(-1) || null;
  }

  // ---- The cards.

  function card(root) {
    if (error && !data.status && !data.ports && !data.devices) {
      root.replaceChildren(errorLine());
      return;
    }
    if (view === "ports") return portsCard(root);
    if (view === "lan") return lanCard(root);
    const st = state();
    const s = data.status;
    const ping = (label, mark, kind) => {
      const g = grade(kind, mark);
      return el("div", `pg ${g || ""}`, el("small", "", label), el("div", "v", el("b", "hero-num", mark?.ms != null ? String(mark.ms) : "–"), el("span", "u", T("ms"))));
    };
    const head = el("div", "chead", ico("globe", 14), el("span", "", T("tabNet")), el("span", `g-chip st ${st.kind}`, st.text));
    const hero = el("section", "ihero", head, el("div", "pings", s?.at == null || s.domestic ? ping(T("dom"), s?.domestic, "dom") : null, ping(T("abroad"), s?.abroad, "intl")));
    hero.dataset.part = "hero";
    // The last half hour of both, under the numbers.
    const now = s?.now || Date.now();
    const pts = (s?.recent || []).filter((r) => r[0] >= now - 30 * 60000);
    const chart = el("div", "cspark");
    chart.dataset.part = "chart";
    chart.dataset.minH = "short";
    if (pts.length >= 2) {
      const span = Math.max(5 * 60000, now - pts[0][0]);
      const x = (t) => 1 - (now - t) / span;
      chart.append(lines([{ cls: "dom", pts: pts.map((r) => [x(r[0]), r[2]]) }, { cls: "intl", pts: pts.map((r) => [x(r[0]), r[3]]) }], { width: 300, height: 40, floor: 20, grid: false, stretch: true, label: "" }));
    }
    const foot = el("div", "ifoot", st.sub ? `${st.text} ${st.sub}` : weekText());
    foot.dataset.part = "footer";
    foot.dataset.bottom = "";
    root.replaceChildren(hero, chart, foot);
  }

  function lanCard(root) {
    const list = data.devices?.devices || [];
    const head = el("div", "chead", ico("router", 14), el("span", "", T("tabLan")), el("b", "count", data.devices ? T("devices", { n: list.length }) : "…"));
    head.dataset.part = "hero";
    const ul = el("ul", "rows");
    ul.dataset.part = "collection";
    ul.setAttribute("data-fit", "");
    const order = [...list].sort((a, b) => rank(a) - rank(b) || ipNum(a.ip) - ipNum(b.ip));
    for (const d of order) ul.append(el("li", "", ico(deviceIcon(d), 15), el("span", "nm", deviceName(d)), isNew(d) ? el("span", "g-chip st warn", T("newOne")) : el("span", "mono dim", `.${d.ip.split(".").pop()}`)));
    root.replaceChildren(head, ul);
  }

  function portsCard(root) {
    const list = data.ports?.ports || [];
    const head = el("div", "chead", ico("plug", 14), el("span", "", T("tabPc")), el("b", "count", data.ports ? T("ports", { n: list.length }) : "…"));
    head.dataset.part = "hero";
    const ul = el("ul", "rows");
    ul.dataset.part = "collection";
    ul.setAttribute("data-fit", "");
    for (const p of list) {
      const d = describe(p);
      ul.append(el("li", "", el("span", "mono port", `:${p.port}`), el("span", "nm", el("span", "", d.tool), d.project ? el("span", "dim", ` · ${d.project}`) : null), p.lan ? el("span", "lanmark", ico("qr", 14)) : null));
    }
    root.replaceChildren(head, list.length || !data.ports ? ul : el("p", "hint", T("noPorts")));
  }

  // ---- The app's screen: on a wide page a left column of the three parts, else tabs in the
  // header; the part under them.

  let toggling = false;
  // A process that would not stop: { pid, text, m }, said under its buttons.
  let stopErr = null;
  const PARTS = () => [["net", T("tabNet"), "globe"], ["lan", T("tabLan"), "router"], ["pc", T("tabPc"), "laptop"], ["tools", T("tabTools"), "wrench"]];
  const PANEL = "net-panel";
  /**
   * The three parts as tabs (the ARIA pattern, host.ui.tabs): one nav, a column on a wide page and
   * a row under the name on a narrow one, the open part filled as Settings' sections (.g-nav). Each
   * tab keeps its id across redraws, so the focus comes back to it (host.ui.keepFocus).
   */
  function nav() {
    const n = el("nav", "g-nav g-scroll-x snav");
    n.setAttribute("aria-label", T("app"));
    for (const [k, label, icon] of PARTS()) {
      const b = btn("", "", () => setTab(k));
      b.className = "";
      b.id = `net-tab-${k}`;
      b.append(ico(icon, 16), label);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(tab === k));
      b.setAttribute("aria-controls", PANEL);
      n.append(b);
    }
    const wide = typeof matchMedia === "function" && matchMedia("(min-width:900px)").matches;
    host.ui?.tabs(n, { vertical: wide });
    return n;
  }
  /** Pause or resume what updates by itself; at the foot of the column, at the end of the row. */
  function pauseButton() {
    const b = btn("pause", "", () => setPaused(!paused));
    b.id = "net-pause";
    b.className = "g-icon-btn pause";
    b.setAttribute("aria-pressed", String(paused));
    b.setAttribute("aria-label", T("pause"));
    // A toggle keeps one name (pressed says whether it is on); the icon shows what a click does.
    b.title = T(paused ? "resume" : "pause");
    b.append(ico(paused ? "play" : "pause", 16), el("span", "pl", T("pause")));
    return b;
  }
  function screen(root) {
    // Typing a device's name: a redraw would put a new field in its place (and lose what was typed).
    if (editing && document.activeElement?.classList?.contains("rename") && root.contains(document.activeElement)) return;
    const st = state();
    const side = el("aside", "side",
      el("div", "g-apphead", el("h1", "", ico("network", 20), T("app"))),
      nav(),
      el("div", "g-grow"),
      pauseButton());
    // Local network and This computer: the Internet's state and this computer's address over the
    // table (on Internet the answer says it in words).
    const parts = [];
    if (tab === "lan" || tab === "pc") parts.push(el("div", "top", el("span", `g-chip st ${st.kind}`, st.text + (st.sub ? ` ${st.sub}` : "")), data.status?.ip ? el("span", "mono dim", data.status.ip) : null));
    if (error) parts.push(errorLine());
    if (tab === "net") parts.push(...netTab());
    if (tab === "lan") parts.push(...lanTab());
    if (tab === "pc") parts.push(...pcTab());
    if (tab === "tools") parts.push(...toolsTab());
    const main = el("div", "main g-page", ...parts);
    main.id = PANEL;
    main.setAttribute("role", "tabpanel");
    main.setAttribute("aria-labelledby", `net-tab-${tab}`);
    root.replaceChildren(side, main);
  }
  /** What went wrong, said plainly; the host's own words in the tooltip. */
  function errorLine() {
    const e = el("div", "notice", T("error"));
    const m = error?.message || error?.code;
    if (m) e.title = T("detail", { m });
    return e;
  }

  /** A caption over a part of a tab, with what is said of it after a dot. */
  const cap = (...parts) => el("p", "cap", ...parts.filter(Boolean).flatMap((p, i) => (i ? [el("span", "sep", " · "), p] : [p])));
  /** A large figure, its label over it and its unit after it (then a word, then a line under); no box. */
  const fig = (cls, label, value, unit, word, under) => el("div", `fig${cls ? ` ${cls}` : ""}`, el("span", "cap", label), el("div", "v", el("b", "", value), el("span", "u", unit), word || null), under || null);

  /**
   * Internet: the answer (a few words, a sentence, the speed test beside them), the way out hop by
   * hop, the outages of each hop, the pings and the speed now as figures, the link in a line; then
   * the ping by hour and what the watch costs.
   */
  function netTab() {
    const s = data.status;
    const now = s?.now || Date.now();
    const h = headline();
    // The one big answer under the name (--answer-size); h2, so a screen reader can jump to it.
    const answer = el("div", "answer",
      el("h2", `big g-answer ${h.kind}`, el("i", "dot"), el("span", "", h.title)),
      h.text ? el("p", "say", h.text) : null);
    const out = [el("div", "nhead", answer, testPart()), hopChain()];

    // The outages: a row a hop, then the list, the latest first and in bold (no line of its own:
    // the count, the timeline and the list say it once each).
    const events = (data.hist?.events || []).filter((o) => (o.to ?? now) >= now - 7 * DAY);
    const total = events.reduce((a, o) => a + ((o.to ?? now) - o.from), 0);
    const longest = events.reduce((a, o) => (!a || (o.to ?? now) - o.from > (a.to ?? now) - a.from ? o : a), null);
    const said = !events.length ? T("out0") : events.length === 1 ? T("out1", { d: dur(total) }) : T("outN", { n: events.length, d: dur(total) });
    const seg = el("div", "g-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", T("outages"));
    for (const [k, label] of [["day", T("r24")], ["week", T("r7")]]) {
      const b = btn("", label, () => ((range = k), onChange()));
      b.className = "";
      b.dataset.key = `range-${k}`;
      b.setAttribute("aria-pressed", String(range === k));
      seg.append(b);
    }
    const firstAt = (data.hist?.hours || []).reduce((a, x) => Math.min(a, x.h), Infinity);
    const hist = el("section", "hist",
      el("div", "phead", cap(el("b", "", T("outages")), said, longest && events.length > 1 ? T("longest", { d: dur((longest.to ?? now) - longest.from), t: dayTime(longest.from) }) : longest ? dayTime(longest.from) : null), seg),
      timeline(events, now, Number.isFinite(firstAt) ? firstAt : null));
    if (events.length) {
      const list = el("ul", "events");
      for (const [i, o] of [...events].reverse().slice(0, 4).entries()) {
        const li = el("li", i ? "" : "latest",
          el("i", `dot ${o.level}`),
          el("span", "when", i ? null : el("span", "g-sr", `${T("latest")}: `), dayTime(o.from)),
          el("span", "len", o.to == null ? T("ongoing") : dur(o.to - o.from)),
          el("span", "what", T(o.level)), el("span", "why", T(`${o.level}Why`)));
        li.title = `${T(o.level)}: ${T(`${o.level}Why`)}`;
        list.append(li);
      }
      hist.append(list);
    } else if (data.hist) hist.append(el("p", "hint", T("noOutage")));

    // The pings and the speed now, one row of figures.
    const ping = (label, mark, kind, name, idx) => {
      const g = grade(kind, mark);
      return fig(g ? `ping ${g}` : "ping", name ? `${label} · ${name}` : label, mark?.ms != null ? String(mark.ms) : "–", T("ms"),
        g ? el("span", `gr ${chipKind(g)}`, gradeText(g)) : null, spark(s?.recent, now, idx, kind));
    };
    const rate = (b) => (b == null || typeof speed !== "function" ? ["–", ""] : speed(b, unit));
    const [rx, rxU] = rate(data.speed?.rx);
    const [tx, txU] = rate(data.speed?.tx);
    out.push(el("section", "part figs",
      s?.at == null || s.domestic ? ping(T("dom"), s?.domestic, "dom", s?.domestic?.name, 2) : null,
      ping(T("abroad"), s?.abroad, "intl", s?.abroad?.name, 3),
      ping(T("router"), s?.gateway, "gw", s?.gateway?.ip, 1),
      fig("rate down", T("downNow"), rx, rxU),
      fig("rate up", T("upNow"), tx, txU)));
    if (s && s.running && s.at != null && s.online && !s.domestic) out.push(el("p", "hint", T("noMark")));
    out.push(connPart(s));

    // The outages and the ping by hour side by side on a wide page, one over the other narrower.
    const hours = el("section", "hours",
      el("div", "phead", cap(el("b", "", T("byHour")), el("span", "lg dom", T("dom")), el("span", "lg intl", T("abroad")))),
      el("div", "plot", hourChart(data.hist?.hours, now)));
    const cable = s?.split ? cableDay(data.hist?.hours) : null;
    if (cable) hours.append(el("div", "banner warn", ico("info", 15), el("span", "", T("cable", { day: new Date(cable.day).toLocaleDateString(host.locale, { weekday: "long", day: "numeric", month: "numeric" }), a: round(cable.intl), d: round(cable.dom) }))));
    out.push(el("div", "part pair", hist, hours));
    out.push(costPart(s));
    return out;
  }

  /** This computer, the router, the provider, abroad: each with its mark and a dot of how it answers. */
  function hopChain() {
    const ol = el("ol", "hops");
    ol.setAttribute("aria-label", T("path"));
    for (const [i, h] of hops().entries()) {
      if (i) {
        const wire = el("li", `wire${h.g === "lost" || h.g === "dep" ? " cut" : ""}`);
        wire.setAttribute("aria-hidden", "true");
        ol.append(wire);
      }
      // How it answers in words too, for a screen reader (the dot is colour only).
      const li = el("li", `hop ${h.g || "none"}`,
        el("span", "hi", ico(h.icon, 26), el("i", "dot")),
        el("span", "ht", el("b", "", h.name), el("small", "", h.sub || "–")),
        h.g && h.g !== "dep" ? el("span", "g-sr", `, ${gradeText(h.g)}`) : null);
      if (h.g && h.g !== "dep") li.title = gradeText(h.g);
      ol.append(li);
    }
    return ol;
  }

  /** The link in a few words: Wi-Fi or a cable, its network, the signal, how fast it linked. */
  function linkLine(s) {
    const l = s?.link;
    const what = !l ? [] : l.kind === "wifi"
      ? [l.ssid || T("wifi"), l.signal != null ? T("signal", { p: l.signal }) : null, l.band ? T("ghz", { b: l.band }) : null, l.down ? T("linkMbps", { v: mbps(l.down) }) : null]
      : [l.kind === "ethernet" ? T("cableLink") : l.name, l.down ? T("linkMbps", { v: mbps(l.down) }) : null];
    const bars = l?.kind === "wifi" && l.signal != null ? el("span", `bars s${Math.min(4, Math.ceil(l.signal / 25))}`, el("i"), el("i"), el("i"), el("i")) : null;
    return el("span", "linkline",
      ico(l?.kind === "wifi" ? "wifi" : "cable", 16),
      el("b", "", l ? (l.kind === "wifi" ? T("wifi") : l.name) : "…"), bars,
      el("span", "t", what.filter(Boolean).join(" · ")));
  }

  // ---- The connection and its tools: copy an address, open the router's page, the public IP,
  // flush the DNS cache.
  async function copy(key, text, said) {
    try {
      await host.clipboard.write(text);
      flash = key;
      say(said || T("copied", { v: text }));
      onChange();
      setTimeout(() => flash === key && ((flash = null), onChange()), 1400);
    } catch {
      host.toast?.(T("copyErr")).catch(() => {});
    }
  }
  /** A small button that copies `text`; its label says what. */
  function copyBtn(key, text, what) {
    const b = btn("", "", () => copy(key, text));
    b.className = `g-icon-btn cp${flash === key ? " done" : ""}`;
    b.dataset.key = key;
    b.title = T("copy", { what });
    b.setAttribute("aria-label", T("copy", { what }));
    b.append(ico(flash === key ? "check" : "copy", 14));
    return b;
  }
  async function askPublic() {
    pub = "wait";
    onChange();
    try {
      pub = await host.netinfo.tool({ do: "public" });
    } catch {
      pub = "err";
    }
    onChange();
  }
  async function flushDns() {
    try {
      await host.netinfo.tool({ do: "flushdns" });
      say(T("flushed"));
      host.toast?.(T("flushed")).catch(() => {});
    } catch (e) {
      say(T("flushErr"), true);
      host.toast?.(T("flushErr") + (e?.message ? `: ${e.message}` : "")).catch(() => {});
    }
  }
  /** The connection as text, for a technician or a chat. */
  function connText(s) {
    const a = data.adapter;
    const l = s?.link;
    const rows = [
      [T("adapterName"), a ? [a.name, a.description].filter(Boolean).join(" · ") : l?.name],
      [T("ipv4"), a?.ipv4?.length ? `${a.ipv4.join(", ")}${a.prefix != null ? `/${a.prefix}` : ""} (${T(a.dhcp ? "dhcp" : "fixed")})` : s?.ip],
      [T("mask"), a?.mask],
      [T("gwAddr"), a?.gateway?.join(", ") || s?.gateway?.ip],
      [T("dns"), a?.dns?.join(", ")],
      [T("ipv6"), a?.ipv6?.join(", ")],
      [T("mac"), a?.mac],
      [T("pubIp"), pub && typeof pub === "object" ? [pub.ip, pub.isp].filter(Boolean).join(" · ") : null],
    ];
    return rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  }
  function connPart(s) {
    const a = data.adapter;
    const ip = a?.ipv4?.[0] || s?.ip;
    const gw = a?.gateway?.find((g) => !g.includes(":")) || s?.gateway?.ip;
    const dns = a?.dns || [];
    /** A label over a value, the value's buttons after it. */
    const kv = (cls, label, value, ...acts) => el("div", `kv${cls ? ` ${cls}` : ""}`, el("span", "k", label), el("span", "v", value, ...acts));
    const t = (text, mono = true) => {
      const x = el("span", `t${mono ? " mono" : ""}`, text ?? "–");
      if (text) x.title = text;
      return x;
    };
    const openR = gw ? btn("", "", () => host.openUrl(`http://${gw}/`).catch(() => {})) : null;
    if (openR) {
      openR.className = "g-icon-btn cp";
      openR.dataset.key = "open-router";
      openR.title = T("openRouter");
      openR.setAttribute("aria-label", T("openRouter"));
      openR.append(ico("open", 14));
    }
    let pubV;
    if (pub && typeof pub === "object") {
      pubV = [t(pub.ip), copyBtn("copy-pub", pub.ip, T("pubIp"))];
    } else {
      const show = btn("link", pub === "wait" ? T("checking") : pub === "err" ? T("pubErr") : T("pubShow"), askPublic);
      show.dataset.key = "show-pub";
      show.disabled = pub === "wait";
      show.title = T("pubTip");
      pubV = [show];
    }
    const flush = btn("", "", flushDns);
    flush.dataset.key = "flush-dns";
    flush.title = T("flushTip");
    flush.append(ico("broom", 14), T("flush"));
    const cmp = btn("", "", () => (benchOpen && bench?.res ? ((benchOpen = false), onChange()) : bench?.res ? ((benchOpen = true), onChange()) : runBench()));
    cmp.dataset.key = "dns-open";
    cmp.title = T("dnsBtnTip");
    cmp.setAttribute("aria-expanded", String(benchOpen));
    cmp.append(ico("gauge", 14), T("dnsBtn"));
    const all = btn("", "", () => copy("copy-all", connText(s), T("copiedAll")));
    all.dataset.key = "copy-all";
    all.title = T("copyAllTip");
    all.append(ico(flash === "copy-all" ? "check" : "copy", 14), T("copyAll"));
    const [first, ...pubRest] = pubV;
    return el("section", "part conn",
      el("div", "phead", el("p", "cap", el("b", "", T("conn")), el("span", "sep", " · "), linkLine(s)), el("div", "pacts", cmp, flush, all)),
      benchOpen ? benchPop() : null,
      el("div", "kvs",
        // The prefix in the tooltip (and in Copy all): the address keeps its room.
        kv("", T("ipv4"), (() => {
          const x = t(ip);
          if (ip && a?.prefix != null) x.title = `${ip}/${a.prefix} · ${a.mask}`;
          return x;
        })(), ip ? copyBtn("copy-ip", ip, T("ipv4")) : null),
        kv("", T("gwAddr"), t(gw), gw ? copyBtn("copy-gw", gw, T("gwAddr")) : null, openR),
        // The first server, and how many more (all of them in the tooltip and the copy).
        kv("", T("dns"), (() => {
          const x = t(dns[0] ?? null);
          if (dns.length > 1) x.append(el("small", "more dim", ` +${dns.length - 1}`)), (x.title = dns.join(", "));
          return x;
        })(), dns.length ? copyBtn("copy-dns", dns.join(", "), T("dns")) : null),
        kv("", T("mac"), t(a?.mac), a?.mac ? copyBtn("copy-mac", a.mac, T("mac")) : null),
        // The provider by the label: the address keeps its room.
        kv("pub", pub && typeof pub === "object" && pub.isp ? `${T("pubIp")} · ${pub.isp}` : T("pubIp"), first, ...pubRest)));
  }

  /** The speed test: the one filled button of the tab, its numbers beside it as they come, a note. */
  function testPart() {
    const t = data.test?.running || data.test?.phase === "error" ? data.test : null;
    const shown = t || lastTest;
    const go = btn("primary", "", runTest);
    go.id = "net-test";
    go.disabled = !!t?.running;
    go.append(ico("gauge", 15), lastTest ? T("testAgain") : T("test"));
    go.title = T("testHow");
    const one = (label, v, u, on) => el("span", `tf${on ? " on" : ""}`, el("small", "", label), el("b", "", v == null ? "–" : num(v, v < 10 ? 1 : 0)), el("span", "u", u));
    let note;
    if (t?.running) note = T(t.phase === "ping" ? "testPing" : t.phase === "down" ? "testDown" : "testUp");
    else if (t?.phase === "error") note = T("testErr");
    else if (lastTest) note = [T("testLast", { t: T("ago", { d: dur(Date.now() - lastTest.at) }) }), lastTest.place ? T("testServer", { p: lastTest.place }) : null, lastTest.jitter != null ? T("jitter", { v: num(lastTest.jitter, 1) }) : null].filter(Boolean).join(" · ");
    else note = T("testShort");
    const small = el("small", t?.phase === "error" ? "err" : "", note);
    // The host's own words for a failed test, and the test's details, in the tooltip.
    small.title = t?.phase === "error" && t.error ? T("detail", { m: t.error }) : T("testHow");
    return el("div", `test${t?.running ? " running" : ""}`,
      el("div", "trow",
        shown ? el("div", "tres",
          one(T("down"), shown.down, "Mbps", t?.running && t.phase === "down"),
          one(T("up"), shown.up, "Mbps", t?.running && t.phase === "up"),
          one("Ping", shown.ping, "ms", t?.running && t.phase === "ping")) : null,
        go),
      small);
  }

  /** What the watch costs, measured by the host, and the switch that turns it off. */
  function costPart(s) {
    const c = s?.cost;
    const on = s?.record !== false && s?.running;
    const cpu = c ? c.cpuHour / 36000 : null;
    const pace = !s?.record ? T("paceOff") : s.every >= 300000 ? T("paceThrifty") : T("paceEvery");
    const costs = on && c
      ? T("costLine", { n: `~${bytes(c.netHour)}${T("perHour")}`, c: `${cpu == null ? "–" : cpu < 0.01 ? `<${num(0.01, 2)}` : `~${num(cpu, 2)}`}%`, d: `~${bytes(c.diskDay)}${T("perDay")}` })
      : null;
    // The pace in words only when off (it says why nothing moves); else in the line's tooltip.
    const line = el("span", "costs", on ? costs : pace);
    line.title = costs ? `${T("costHead")}. ${pace}` : pace;
    return el("section", "part cost", el("div", "foot2", recordSwitch(s), line));
  }

  function lanTab() {
    const d = data.devices;
    const list = d?.devices || [];
    const scan = btn("", "", async () => {
      scanning = true;
      onChange();
      try {
        data.devices = await host.netinfo.devices({ scan: true, names: true });
        await noteSeen(data.devices.devices);
        error = null;
        say(T("scanned", { n: data.devices.devices?.length ?? 0 }));
      } catch (e) {
        if (!error) say(T("error"), true);
        error = e;
      }
      scanning = false;
      last.devices = Date.now();
      onChange();
    });
    scan.id = "net-scan";
    scan.disabled = scanning;
    scan.append(ico("refresh", 14), scanning ? T("scanning") : T("rescan"));
    const n = freshCount(list);
    const known = n ? btn("", "", markKnown) : null;
    if (known) known.id = "net-known";
    known?.append(ico("check", 14), T("known"));
    const bar = el("div", "tbar", el("b", "count", d ? T("devices", { n: list.length }) : "…"), n ? el("span", "g-chip st warn", T("newHint", { n })) : null, where(d), el("div", "grow"), known, scan);
    const table = el("div", "table devs", headRow(T("colDevice"), "IP", T("colMaker"), ""));
    table.setAttribute("role", "table");
    table.setAttribute("aria-label", T("tabLan"));
    const order = [...list].sort((a, b) => rank(a) - rank(b) || ipNum(a.ip) - ipNum(b.ip));
    // What a device is called anywhere, for the search: its name, IP, MAC, maker, DNS name.
    const q = devQ.trim().toLowerCase();
    const named = (x) => !!(x.role || x.name || devs?.list[x.mac]?.n);
    const keep = (x) => (devF === "all" || (devF === "new" ? isNew(x) : devF === "named" ? named(x) : !named(x) && !x.vendor))
      && (!q || [deviceName(x), x.ip, x.mac, x.vendor, x.name].some((v) => v && String(v).toLowerCase().includes(q)));
    const shown = order.filter(keep);
    for (const x of shown.slice(0, devShow)) table.append(deviceRow(x));
    if (!shown.length && list.length) table.append(el("p", "hint", T("devNone")));
    if (devPicked && !list.some((x) => x.ip === devPicked)) devPicked = null;
    // Search and filter, over the list once it is long enough to need them.
    let tools = null;
    if (list.length > 8) {
      const search = el("input", "");
      search.id = "net-dev-q";
      search.type = "search";
      search.value = devQ;
      search.placeholder = T("devSearch");
      search.setAttribute("aria-label", T("devSearch"));
      search.autocomplete = "off";
      search.spellcheck = false;
      search.addEventListener("input", () => ((devQ = search.value), (devShow = DEV_PAGE), onChange()));
      const seg = el("div", "g-seg");
      seg.setAttribute("role", "group");
      seg.setAttribute("aria-label", T("devFilter"));
      const count = (f) => (f === "all" ? list.length : f === "new" ? list.filter(isNew).length : f === "named" ? list.filter(named).length : list.filter((x) => !named(x) && !x.vendor).length);
      for (const [f, label] of [["all", T("devAll")], ["new", T("devNew")], ["named", T("devNamed")], ["unknown", T("devUnknown")]]) {
        const b = btn("", "", () => ((devF = f), (devShow = DEV_PAGE), onChange()));
        b.className = "";
        b.dataset.key = `devf-${f}`;
        b.setAttribute("aria-pressed", String(devF === f));
        b.append(label, el("small", "", ` ${count(f)}`));
        seg.append(b);
      }
      tools = el("div", "dtools", el("label", "g-field dq", search), seg, q || devF !== "all" ? el("span", "dim small", T("devShown", { n: shown.length })) : null);
    }
    const more = shown.length > devShow ? btn("", T("devMore", { n: Math.min(DEV_PAGE, shown.length - devShow) }), () => ((devShow += DEV_PAGE), onChange())) : null;
    if (more) (more.dataset.key = "dev-more"), more.classList.add("more");
    return [el("div", "pcgrid", el("div", "pcleft", bar, tools, table, more, el("p", "hint", T("lanHow"))), devSide(list))];
  }

  // ---- A device picked: a ping and the usual services, asked once a minute at most.
  function pickDevice(ip) {
    devPicked = ip;
    onChange();
    const had = devInfo.get(ip);
    if (!had || (had.ping !== "wait" && Date.now() - had.at > 60000)) probeDevice(ip);
  }
  async function probeDevice(ip) {
    const info = { ping: "wait", svc: "wait", at: Date.now() };
    devInfo.set(ip, info);
    onChange();
    await Promise.all([
      host.netinfo.tool({ do: "ping", host: ip }).then((r) => (info.ping = r), () => (info.ping = "err")),
      host.netinfo.tool({ do: "services", ip }).then((r) => (info.svc = r), () => (info.svc = "err")),
    ]);
    if (info.ping?.got) say(T("answers", { ms: num(info.ping.mean ?? 0, 0) }));
    onChange();
  }
  /** What a click on a service does: open its page, or copy how to reach it. */
  function svcAct(ip, s) {
    const web = s.kind === "web" || s.kind === "https";
    if (web) {
      const scheme = s.kind === "https" ? "https" : "http";
      const url = `${scheme}://${ip}${s.port === (scheme === "https" ? 443 : 80) ? "" : `:${s.port}`}/`;
      return { url, label: T("svcOpen", { url }) };
    }
    const text = { ssh: `ssh ${ip}`, rdp: `mstsc /v:${ip}`, smb: `\\\\${ip}`, rtsp: `rtsp://${ip}:${s.port}/` }[s.kind] || `${ip}:${s.port}`;
    return { text, label: T("svcCopy", { text }) };
  }
  function devSide(list) {
    const side = el("aside", "qrbox devside");
    const x = list.find((d) => d.ip === devPicked);
    if (!x) {
      side.append(el("div", "qr-empty", ico("router", 40)), el("p", "hint", T("devPick")));
      return side;
    }
    const info = devInfo.get(x.ip) || {};
    const head = el("div", "dhead", el("span", "dico", ico(deviceIcon(x), 26)), el("div", "", el("b", "", deviceName(x)), x.vendor ? el("small", "dim", x.vendor) : null));
    const kv = (label, value, key) => el("div", "kv", el("span", "k", label), el("span", "v", el("span", "t mono", value), copyBtn(key, value, label)));
    const ids = el("div", "kvs one", kv("IP", x.ip, `dcopy-ip-${x.ip}`), x.mac ? kv("MAC", x.mac, `dcopy-mac-${x.ip}`) : null);
    // Whether it answers.
    const p = info.ping;
    let ping;
    if (p === "wait") ping = el("p", "pstate dim", T("pinging"));
    else if (p && p !== "err" && p.got) ping = el("p", "pstate ok", el("i", "dot"), el("span", "", T("answers", { ms: num(p.mean ?? 0, 0) })), el("small", "dim", ` · ${T("answersOf", { got: p.got, sent: p.sent })}`));
    else if (p) {
      ping = el("p", "pstate warn", el("i", "dot"), el("span", "", T("noAnswer")));
      ping.title = T("noAnswerWhy");
      ping.append(el("small", "dim why", T("noAnswerWhy")));
    }
    // What it offers.
    const sv = info.svc;
    const svc = el("div", "svcs");
    let web = null;
    if (sv === "wait") svc.append(el("span", "dim", T("svcLooking")));
    else if (sv === "err") svc.append(el("span", "dim", T("svcErr")));
    else if (Array.isArray(sv) && !sv.length) svc.append(el("span", "dim", T("svcNone")));
    else if (Array.isArray(sv)) {
      for (const s of sv) {
        const a = svcAct(x.ip, s);
        if (a.url && !web) web = a.url;
        const b = btn("", "", () => (a.url ? host.openUrl(a.url).catch(() => {}) : copy(`svc-${x.ip}-${s.port}`, a.text)));
        b.className = `g-chip svc${flash === `svc-${x.ip}-${s.port}` ? " done" : ""}`;
        b.dataset.key = `svc-${x.ip}-${s.port}`;
        b.title = a.label;
        b.setAttribute("aria-label", `${T(`svc_${s.kind}`)} :${s.port}, ${a.label}`);
        b.append(ico(a.url ? "open" : flash === `svc-${x.ip}-${s.port}` ? "check" : "copy", 12), T(`svc_${s.kind}`), el("small", "", `:${s.port}`));
        svc.append(b);
      }
    }
    const again = btn("", "", () => probeDevice(x.ip));
    again.dataset.key = "dev-again";
    again.disabled = p === "wait";
    again.append(ico("refresh", 14), T("pingAgain"));
    const open = web ? btn("primary", "", () => host.openUrl(web).catch(() => {})) : null;
    if (open) {
      open.dataset.key = "dev-open";
      open.title = web;
      open.append(ico("open", 14), T("openWeb"));
    }
    side.append(head, ids, ping || el("p", "pstate dim", "–"), el("div", "who", el("small", "dim", T("svcHead")), svc), el("div", "acts", again, open));
    return side;
  }

  /** Which network the list is of: Wi-Fi's name or the cable, and its range ("Office 5G · 10.0.4.0/24"). */
  function where(d) {
    const l = data.status?.link;
    const name = !l ? null : l.kind === "wifi" ? l.ssid || T("wifi") : l.kind === "ethernet" ? T("cableLink") : l.name;
    const range = d?.ip ? `${d.ip.split(".").slice(0, 3).join(".")}.0/24` : null;
    if (!name && !range) return null;
    return el("span", "where dim", l ? ico(l.kind === "wifi" ? "wifi" : "cable", 14) : null, name ? el("b", "", name) : null, range ? el("span", "mono", range) : null);
  }

  function deviceRow(x) {
    const seen = x.mac && devs?.list[x.mac];
    const nameCell = el("span", "nm", ico(deviceIcon(x), 16));
    if (editing === x.mac) {
      const input = el("input", "rename");
      input.value = devs?.list[x.mac]?.n || "";
      input.placeholder = deviceName(x);
      input.maxLength = 40;
      input.id = `net-name-${x.mac}`;
      input.setAttribute("aria-label", T("renameHint", { ip: x.ip }));
      const done = (keep) => {
        if (editing !== x.mac) return;
        if (keep) nameDevice(x, input.value);
        editing = null;
        onChange();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") done(true);
        if (e.key === "Escape") done(false);
      });
      input.addEventListener("blur", () => done(true));
      nameCell.append(input);
      requestAnimationFrame(() => input.focus());
    } else {
      nameCell.append(el("span", "t", deviceName(x)));
      if (isNew(x)) nameCell.append(el("span", "g-chip st warn", T("newOne")));
      const sub = [x.name && devs?.list[x.mac]?.n ? x.name : null, seen?.f && seen.f > (devs?.fresh || 0) ? T("firstSeen", { t: shortDate(seen.f) }) : null].filter(Boolean).join(" · ");
      if (sub) nameCell.append(el("small", "dim", sub));
    }
    const maker = x.role ? x.vendor || "" : x.vendor || (isRandom(x.mac) ? T("randomMac") : "");
    // Not the name again ("Private address" twice on a line).
    const makerCell = el("span", "dim", maker === deviceName(x) ? "" : maker);
    if (isRandom(x.mac) && !x.vendor) makerCell.title = T("randomHint");
    const edit = x.mac && x.role !== "self" ? btn("", "", () => ((editing = x.mac), onChange())) : null;
    if (edit) {
      edit.className = "g-icon-btn sm";
      // Its own name (the device's and its address), and found again after a redraw.
      edit.dataset.key = `ren-${x.mac}`;
      const label = T("rename", { name: deviceName(x), ip: x.ip });
      edit.setAttribute("aria-label", label);
      edit.title = label;
      edit.append(ico("pencil", 14));
    }
    const pb = btn("", "", () => pickDevice(x.ip));
    pb.className = "ipb mono";
    pb.dataset.key = `dev-${x.ip}`;
    pb.setAttribute("aria-pressed", String(devPicked === x.ip));
    pb.setAttribute("aria-label", T("pickDev", { name: deviceName(x), ip: x.ip }));
    pb.textContent = x.ip;
    const row = el("div", `tr${isNew(x) ? " new" : ""}${devPicked === x.ip ? " picked" : ""}`, cell(nameCell), cell(pb), cell(makerCell), cell(el("span", "acts", edit)));
    row.setAttribute("role", "row");
    if (editing !== x.mac) row.addEventListener("click", () => pickDevice(x.ip));
    if (x.mac) row.title = x.mac;
    return row;
  }
  /** A table of divs read as a table (WCAG 1.3.1): a cell, and the row of column headers. */
  function cell(node, role = "cell") {
    node.setAttribute("role", role);
    return node;
  }
  function headRow(...names) {
    const r = el("div", "tr th", ...names.map((n) => cell(el("span", "", n), "columnheader")));
    r.setAttribute("role", "row");
    return r;
  }
  const rank = (d) => (d.role === "router" ? 0 : d.role === "self" ? 1 : isNew(d) ? 2 : 3);
  const ipNum = (ip) => ip.split(".").reduce((a, b) => a * 256 + Number(b), 0);

  function pcTab() {
    const d = data.ports;
    const list = d?.ports || [];
    const ip = d?.ip;
    const toggle = el("label", "swl");
    const box = el("input", "g-switch");
    box.type = "checkbox";
    box.id = "net-devonly";
    box.setAttribute("role", "switch");
    box.checked = devOnly;
    box.addEventListener("change", () => {
      devOnly = box.checked;
      poll("ports");
    });
    toggle.append(box, el("span", "", T("devOnly")));
    const bar = el("div", "tbar", el("b", "count", d ? T("ports", { n: list.length }) : "…"), d?.hidden ? el("span", "dim", d.hidden === 1 ? T("hidden1") : T("hidden", { n: d.hidden })) : null, el("div", "grow"), toggle);
    const table = el("div", "table ports", headRow(T("colPort"), T("colProc"), T("colOn"), T("colAccess")));
    table.setAttribute("role", "table");
    table.setAttribute("aria-label", T("tabPc"));
    if (picked && !list.some((p) => p.port === picked)) picked = null;
    if (!picked) picked = list.find((p) => p.lan)?.port ?? list[0]?.port ?? null;
    for (const p of list) {
      const desc = describe(p);
      // The row is a table's row; the port's number is the button that picks it (one Tab stop a
      // port, its pressed state said), and a click anywhere on the row does the same.
      const pick = () => ((picked = p.port), onChange());
      const pb = btn("", "", pick);
      pb.className = "port";
      pb.dataset.key = `port-${p.port}`;
      pb.setAttribute("aria-pressed", String(picked === p.port));
      pb.setAttribute("aria-label", T("pickPort", { port: p.port, p: desc.project ? `${desc.tool} ${desc.project}` : desc.tool }));
      pb.append(el("i", "colon", ":"), String(p.port));
      const row = el("div", `tr${picked === p.port ? " picked" : ""}`,
        cell(el("span", "pc", pb)),
        cell(el("span", "proc", el("b", "", desc.tool), desc.project ? el("span", "dim", ` ${desc.project}`) : null)),
        cell(el("span", "mono on", p.addr)),
        cell(el("span", `acc${p.lan ? " lan" : ""}`, ico(p.lan ? "wifi" : "lock", 15), el("span", "", p.lan ? T("lanShort") : T("loopOnly")))));
      row.setAttribute("role", "row");
      row.title = p.lan ? T("lanOpen") : T("loopOnly");
      row.addEventListener("click", pick);
      row.addEventListener("dblclick", () => host.openUrl(portUrl(p, "localhost")));
      table.append(row);
    }
    const chosen = list.find((p) => p.port === picked);
    const left = el("div", "pcleft", bar, list.length || !d ? table : el("p", "hint", T("noPorts")));
    if (chosen && !chosen.lan) {
      const how = exposeHow(describe(chosen));
      const hint = el("p", "hint loop", ico("info", 14));
      if (how) {
        const [a, b] = T("loopHint", { port: chosen.port, how: "\u0000" }).split("\u0000");
        hint.append(a, el("code", "", how), b);
      } else hint.append(T("loopHintAny", { port: chosen.port }));
      left.append(hint);
    }
    return [el("div", "pcgrid", left, portSide(chosen, ip))];
  }

  /** The port picked: its QR code when a phone can reach it, who holds it, and what to do with it. */
  function portSide(p, ip) {
    const side = el("aside", "qrbox");
    if (!p) {
      side.append(el("div", "qr-empty", ico("qr", 40)), el("p", "hint", T("qrPick")));
      return side;
    }
    const desc = describe(p);
    if (p.lan && ip) {
      const url = portUrl(p, ip);
      side.append(Qr.svg(url), el("p", "mono url", url.replace(/^http:\/\//, "").replace(/\/$/, "")), el("p", "dim", T("qrScan")));
    } else {
      side.append(el("div", "qr-empty", ico("qr", 40)), el("p", "dim", T("loopOnly")));
    }
    const who = el("div", "who",
      el("div", "", el("b", "", desc.tool), desc.project ? el("span", "dim", ` · ${desc.project}`) : null),
      el("small", "dim", [`PID ${p.pid}`, p.since ? T("runningSince", { t: time(p.since) }) : null].filter(Boolean).join(" · ")));
    if (desc.dir) who.append(el("small", "mono path", desc.dir));
    if (p.cmd) {
      const c = el("small", "mono cmd", p.cmd);
      c.title = p.cmd;
      who.append(c);
    } else if (p.process && p.pid > 4) who.append(el("small", "dim", T("elevated")));
    const open = btn("", "", () => host.openUrl(portUrl(p, "localhost")));
    open.id = "net-open";
    open.title = T("openTip");
    open.append(ico("open", 14), T("open"));
    const stopB = btn("danger", "", async () => {
      if (!(await host.confirm(T("stopQ", { p: desc.tool, pid: p.pid }), { ok: T("stopOk") }))) return;
      try {
        await host.netinfo.kill({ pid: p.pid });
        say(T("stopped", { p: desc.tool }));
      } catch (e) {
        // Said where it was asked, the host's words in the tooltip of the line.
        stopErr = { pid: p.pid, text: T("stopErr", { p: desc.tool }), m: e.message || e.code };
        say(stopErr.text, true);
        onChange();
      }
      poll("ports");
    });
    stopB.id = "net-stop";
    stopB.append(ico("stop", 13), T("stop"));
    side.append(who, el("div", "acts", open, stopB));
    if (stopErr?.pid === p.pid) {
      const e = el("p", "hint err", stopErr.text);
      if (stopErr.m) e.title = T("detail", { m: stopErr.m });
      side.append(e);
    }
    if (p.lan) side.append(el("p", "hint", T("firewall")));
    return side;
  }

  // ---- Tools: an address the user types (ping, the way to it, DNS, a port), and the DNS servers.
  async function check(what) {
    const h = chkHost.trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
    if (!/^[A-Za-z0-9._:-]{1,253}$/.test(h)) {
      chk = { what, state: "err", m: T("badHost") };
      return onChange();
    }
    const port = Number(chkPortV);
    if (what === "port" && !(Number.isInteger(port) && port >= 1 && port <= 65535)) {
      chk = { what, state: "err", m: T("badPort") };
      return onChange();
    }
    chk = { what, host: h, state: "wait" };
    onChange();
    try {
      const res = await host.netinfo.tool(what === "port" ? { do: "port", host: h, port } : { do: what, host: h });
      chk = { what, host: h, state: "ok", res };
      say(checkSaid(chk));
    } catch (e) {
      chk = { what, host: h, state: "err", m: T("notFound", { host: h, m: e.message || e.code }) };
      say(chk.m, true);
    }
    onChange();
  }
  /** A check's answer in one sentence: said to a screen reader, and the result's first line. */
  function checkSaid(c) {
    const r = c.res;
    if (c.what === "ping") return r.got ? T("pingRes", { got: r.got, sent: r.sent, min: r.min, mean: num(r.mean, r.mean < 10 ? 1 : 0), max: r.max }) : T("pingLost", { host: c.host, ip: r.ip });
    if (c.what === "trace") return T("traceRes", { n: r.hops.length, ip: r.ip });
    if (c.what === "lookup") return `${T("lookupRes", { host: c.host })} ${r.ips.join(", ")}`;
    return T(r.open ? "portOpen" : "portShut", { port: r.port, host: c.host, ip: r.ip, ms: r.ms });
  }
  function checkResult() {
    if (!chk) return null;
    const box = el("div", "chk-res");
    box.setAttribute("aria-live", "polite");
    if (chk.state === "wait") return box.append(el("p", "dim", T(chk.what === "trace" ? "tracing" : "running"))), box;
    if (chk.state === "err") return box.append(el("p", "notice", chk.m)), box;
    const r = chk.res;
    const ok = chk.what === "ping" ? r.got > 0 : chk.what === "port" ? r.open : chk.what === "trace" ? r.reached : r.ips.length > 0;
    box.append(el("p", `lead ${ok ? "ok" : "warn"}`, el("i", "dot"), el("span", "", checkSaid(chk))));
    if (chk.what === "ping") box.append(el("p", "dim mono small", r.times.map((t, i) => `#${i + 1} ${t == null ? "–" : `${t} ms`}`).join("   ")));
    if (chk.what === "lookup") {
      const l = el("div", "ips");
      for (const ip of r.ips) l.append(el("span", "kv", el("span", "v", el("span", "t mono", ip), copyBtn(`lk-${ip}`, ip, ip))));
      box.append(l, el("p", "dim small", T("lookupMs", { ms: r.ms })));
    }
    if (chk.what === "trace") {
      const t = el("div", "table hops-t");
      for (const h of r.hops) {
        const row = el("div", `tr${h.ip ? "" : " miss"}`, el("span", "n", String(h.ttl)), el("span", "mono", h.ip || "*"), el("span", "nm dim", h.name || (h.ip ? "" : T("hopNone"))), el("span", "ms", h.ms == null ? "–" : `${h.ms} ms`));
        t.append(row);
      }
      box.append(t);
      // The routers past the last that answered may only ignore the probes.
      if (!r.reached) {
        const lastOk = [...r.hops].reverse().find((h) => h.ip);
        if (lastOk) box.append(el("p", "hint", T("traceStop", { n: lastOk.ttl })));
      }
    }
    return box;
  }
  async function runBench() {
    benchOpen = true;
    bench = { state: "wait", res: bench?.res };
    onChange();
    try {
      bench = { state: "ok", res: await host.netinfo.tool({ do: "dnsbench" }) };
    } catch (e) {
      bench = { state: "err", m: e.message || e.code };
      say(T("dnsErr"), true);
    }
    onChange();
  }
  /** Which DNS server answers fastest: a box over the Internet tab, opened from Connection. */
  function benchPop() {
    const again = btn("", "", runBench);
    again.dataset.key = "dns-run";
    again.disabled = bench?.state === "wait";
    again.append(ico("refresh", 14), bench?.state === "wait" ? T("running") : T("dnsAgain"));
    const x = btn("", "", () => ((benchOpen = false), onChange()));
    x.className = "g-icon-btn";
    x.dataset.key = "dns-close";
    x.title = T("close");
    x.setAttribute("aria-label", T("close"));
    x.append(ico("x", 14));
    const pop = el("div", "pop",
      el("div", "pop-head", el("p", "cap", el("b", "", T("dnsHead")), el("br"), el("span", "", T("dnsHow"))), again, x));
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", T("dnsHead"));
    pop.addEventListener("keydown", (e) => e.key === "Escape" && ((benchOpen = false), onChange(), document.querySelector('[data-key="dns-open"]')?.focus()));
    pop.addEventListener("click", (e) => e.stopPropagation());
    if (bench?.state === "err") pop.append(el("p", "notice", T("dnsErr")));
    const rows = bench?.res?.servers;
    if (!rows?.length) {
      if (bench?.state === "wait") pop.append(el("p", "dim small", T("running")));
      return pop;
    }
    const top = Math.max(1, ...rows.map((r) => r.ms ?? 0));
    const t = el("div", "table dns-t");
    for (const r of rows) {
      const bar = el("span", "bar");
      const fill = el("i", r.ms == null ? "none" : "");
      fill.style.width = `${r.ms == null ? 0 : Math.max(3, (r.ms / top) * 100)}%`;
      bar.append(fill);
      t.append(el("div", `tr${r.mine ? " mine" : ""}`,
        el("span", "nm", el("span", "mono", r.ip), r.name ? el("span", "dim", ` ${r.name}`) : null, r.mine ? el("span", "g-chip st ok", T("dnsMine")) : null),
        bar,
        el("span", "ms", r.ms == null ? T("dnsNoAns") : `${r.ms} ms`)));
    }
    pop.append(t);
    // Worth changing only when it saves 10 ms and a third of the time.
    const mine = rows.filter((r) => r.mine && r.ms != null).map((r) => r.ms);
    const best = rows.find((r) => r.ms != null);
    const now = mine.length ? Math.min(...mine) : null;
    if (best && now != null) {
      const d = now - best.ms;
      pop.append(el("p", "hint", best.mine || d < 10 || best.ms > now * 0.67 ? T("dnsOk") : T("dnsBetter", { name: best.name ? `${best.name} (${best.ip})` : best.ip, d })));
    }
    return pop;
  }
  function toolsTab() {
    const input = (id, value, set, attrs) => {
      const i = el("input", "");
      i.id = id;
      i.value = value;
      Object.assign(i, attrs);
      i.addEventListener("input", () => set(i.value));
      return i;
    };
    const host_ = input("net-chk-host", chkHost, (v) => (chkHost = v), { placeholder: T("chkHint"), spellcheck: false, autocomplete: "off", maxLength: 253 });
    host_.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), check("ping")));
    const port_ = input("net-chk-port", chkPortV, (v) => (chkPortV = v), { inputMode: "numeric", maxLength: 5, autocomplete: "off" });
    port_.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), check("port")));
    // The four checks alike, the one shown pressed; Check port beside its own field.
    const go = (what, label, tip, icon) => {
      const b = btn("", "", () => check(what));
      b.dataset.key = `chk-${what}`;
      b.title = tip;
      b.disabled = chk?.state === "wait";
      b.setAttribute("aria-pressed", String(chk?.what === what));
      b.append(ico(icon, 14), label);
      return b;
    };
    const form = el("div", "chk",
      el("label", "g-field host", el("span", "", T("chkHost")), host_),
      el("div", "chk-acts", go("ping", T("doPing"), T("tipPing"), "gauge"), go("trace", T("doTrace"), T("tipTrace"), "router"), go("lookup", T("doLookup"), T("tipLookup"), "globe")),
      el("div", "chk-port", el("label", "g-field port", el("span", "", T("chkPort")), port_), go("port", T("doPort"), T("tipPort"), "plug")));
    return [el("section", "tool", el("div", "phead", el("p", "cap", el("b", "", T("chkHead")), el("br"), el("span", "", T("chkHint")))), form, checkResult())];
  }

  function recordSwitch(s) {
    const label = el("label", "swl");
    const box = el("input", "g-switch");
    box.type = "checkbox";
    box.id = "net-record";
    box.setAttribute("role", "switch");
    box.checked = s ? s.record !== false : true;
    box.disabled = toggling || !s;
    box.addEventListener("change", async () => {
      toggling = true;
      try {
        data.status = await host.netinfo.setup({ record: box.checked });
        error = null;
        say(T(box.checked ? "recOn" : "recOff"));
      } catch (e) {
        if (!error) say(T("error"), true);
        error = e;
      }
      toggling = false;
      onChange();
    });
    label.append(box, el("span", "", T("record")));
    return label;
  }

  // The palette's "port 3000": who holds it; "port" alone opens This computer.
  host.commands?.on("port", async ({ text }) => {
    const t = String(text || "").trim().replace(/^:/, "");
    if (!t) {
      await host.storage.set("tab", "pc").catch(() => {});
      return { open: true };
    }
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return { ok: false, say: T("cmdBad") };
    const { ports } = await host.netinfo.ports({ devOnly: false });
    const p = ports.find((x) => x.port === n);
    if (!p) return { say: T("cmdFree", { port: n }) };
    const d = describe(p);
    const more = [d.project, p.since ? T("runningSince", { t: time(p.since) }) : null, p.lan ? T("cmdLan") : null].filter(Boolean);
    return { say: T("cmdHeld", { port: n, p: d.tool, pid: p.pid, more: more.length ? `, ${more.join(", ")}` : "" }) };
  });

  return {
    start, stop, configure, glance, card, screen, state, dur, byHour, cableDay, setTab, describe, diagnose, headline, hops,
    /** Pauses (true) or resumes what updates by itself. */
    setPaused,
    get paused() { return paused; },
    /** Asks the host now for everything shown (hours too). */
    refresh: () => poll(true),
    /** Which tab a card opens the app on. */
    tabOfView: () => ({ lan: "lan", ports: "pc" })[view] || "net",
    /** The connection's tools, as its buttons call them. */
    tools: { set devQ(v) { (devQ = v), (devShow = DEV_PAGE); }, set devF(v) { (devF = v), (devShow = DEV_PAGE); }, copy, askPublic, flushDns, connText: () => connText(data.status), check, runBench, pickDevice, set host(v) { chkHost = v; }, set port(v) { chkPortV = v; } },
    get data() { return data; },
    get tab() { return tab; },
  };
})();
