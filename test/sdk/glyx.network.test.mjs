// node --test test/sdk/glyx.network.test.mjs
// Network (plugins/glyx.network): the speed card reads the system source as before; the app's
// cards and screen read the host (host.netinfo, host.system) and turn the system source off. What
// the host itself reads (outages, hours, ports, devices) is tested in
// src-tauri/src/svc/netwatch/tests.rs; the dev host answers netinfo.* with made-up data.
import test from "node:test";
import assert from "node:assert";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const DIR = "plugins/glyx.network";
const json = (p, code) => JSON.parse(p.run(`JSON.stringify(${code})`) ?? "null");
const text = (p, code) => p.run(`(() => { const r = host.el("div"); ${code}; return r.textContent; })()`);

test("the speed card reads the system source; the app's cards and screen ask the host", async () => {
  const speed = await mockHost(DIR);
  assert.equal(json(speed, "NetView.data.status"), null, "speed: the network watch is not asked");
  assert.equal(speed.run('document.documentElement.classList.contains("inet")'), false);

  for (const o of [{ config: { view: "internet" } }, { mode: "panel" }]) {
    const p = await mockHost(DIR, o);
    await p.settle();
    assert.equal(json(p, "NetView.data.status").domestic.name, "Viettel", JSON.stringify(o));
    assert.ok(p.run("NetView.data.hist.hours.length") >= 24 * 6, "the week's hours");
    assert.equal(p.run('document.documentElement.classList.contains("inet")'), true);
    assert.ok(!p.posts.some((m) => m.type === "status" && m.status === "error"), "no error");
  }
});

test("the Internet card says the state, both pings and the outages of the last 7 days", async () => {
  const p = await mockHost(DIR, { config: { view: "internet" }, locale: "vi-VN" });
  await p.settle();
  const card = text(p, "NetView.card(r)");
  assert.match(card, /Ổn định/);
  assert.match(card, /Trong nước.*\d+.*Quốc tế.*46/s);
  assert.match(card, /Mất mạng 7 ngày qua: \d+ lần, tổng/);
  const g = json(p, "NetView.glance()");
  assert.equal(g.text, "46 ms");
  assert.equal(g.level, "ok");
});

test("the screen has three parts; Internet answers first, then the way out, the outages, the marks and the speed now, the link and what it costs", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  const net = text(p, "NetView.screen(r)");
  for (const want of [
    /Internet/, /Mạng nội bộ/, /Máy này/,
    /Internet bình thườngRouter, nhà mạng và quốc tế đều phản hồi\./, /Máy này192\.168\.1\.42, TốtRouter192\.168\.1\.1, TốtNhà mạngViettel, TốtQuốc tếSingapore, Tốt/,
    /Nha Minh 5G · sóng 78% · 5 GHz · tốc độ kết nối 866 Mbps/, /Tốc độ tải xuống[\d,]+Mbps/, /Tốc độ tải lên[\d,]+Mbps/, /Đo tốc độKhoảng 15 giây · tối đa 350 MB/,
    /Trong nước · Viettel8msTốt/, /Quốc tế · Singapore46msTốt/, /Router · 192\.168\.1\.11msTốt/,
    /Mất mạng 7 ngày qua · 3 lần, tổng 14 phút · lâu nhất 9 phút/, /Lần mất gần nhất: (Thứ (Hai|Ba|Tư|Năm|Sáu|Bảy)|Chủ Nhật) 08:062 phútMất kết nối quốc tếTrong nước vẫn bình thường/, /Nhà mạng mất Internet/, /Ping theo giờ/,
    /Chạy nền: mạng ~29 KB\/giờ, CPU <0,01%, ổ đĩa ~7 KB\/ngày/,
    /Kết nối · Wi-Fi/, /Địa chỉ IP192\.168\.1\.42Router/, /Router192\.168\.1\.1/, /Máy chủ DNS192\.168\.1\.1 \+1/, /Địa chỉ MAC3C-58-C2-0A-1B-2C/, /IP công cộngXem/,
  ]) assert.match(net, want);
  assert.doesNotMatch(net, /null|undefined|NaN/);
  assert.doesNotMatch(net, /Mất mạng tuần này/, "the outages are said once, not again on the Wi-Fi line");
  assert.ok(json(p, "NetView.data.speed").rx > 0, "the speed is read on the Internet tab");
  assert.equal(p.run("NetView.diagnose()"), null, "nothing wrong: no banner");
  const off = await p.host.netinfo.setup({ record: false });
  assert.equal(off.running, false);
  await p.run("NetView.refresh()");
  assert.match(text(p, "NetView.screen(r)"), /Đã tắt: không đo gì/);
});

test("the connection's tools copy an address, show the public IP on a click, and flush the DNS cache", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  assert.match(text(p, "NetView.screen(r)"), /Public IPShow/, "the public address waits for a click");
  await p.run(`NetView.tools.copy("copy-ip", "192.168.1.42")`);
  assert.deepEqual(p.said.at(-1), ["clipboard", "12 characters"]);
  await p.run("NetView.tools.askPublic()");
  assert.match(text(p, "NetView.screen(r)"), /Public IP · Viettel Group113\.161\.24\.87/);
  await p.run("NetView.tools.flushDns()");
  assert.ok(p.said.some(([k, w]) => k === "netinfo" && /flushed the DNS cache/.test(w)));
  const all = p.run("NetView.tools.connText()");
  for (const want of [/^Adapter: Wi-Fi · Intel/m, /^IP address: 192\.168\.1\.42\/24 \(DHCP\)$/m, /^Subnet mask: 255\.255\.255\.0$/m, /^Router: 192\.168\.1\.1$/m, /^DNS servers: 192\.168\.1\.1, 1\.1\.1\.1$/m, /^MAC address: 3C-58-C2-0A-1B-2C$/m, /^Public IP: 113\.161\.24\.87 · Viettel Group$/m]) assert.match(all, want);
});

test("the screen's updates can be paused, and nothing is asked while they are", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  assert.match(text(p, "NetView.screen(r)"), /Tạm dừng cập nhật/);
  p.run("NetView.setPaused(true)");
  p.run("NetView.data.status = null; NetView.data.speed = null");
  await p.run("NetView.refresh()");
  await p.settle();
  assert.equal(json(p, "NetView.data.status"), null, "paused: the host is not asked");
  p.run("NetView.setPaused(false)");
  await p.settle();
  assert.equal(json(p, "NetView.data.status").domestic.name, "Viettel", "resumed: asked again at once");
});

test("the speed test shows its numbers as they come and keeps the last ones", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  const t = await p.host.netinfo.speedtest({ start: true });
  assert.equal(t.running, true);
  p.run("NetView.data.test = " + JSON.stringify(t));
  assert.match(text(p, "NetView.screen(r)"), /Đang đo ping/);
  await new Promise((r) => setTimeout(r, 3200));
  await p.run("NetView.refresh()");
  await p.settle();
  const done = json(p, "NetView.data.test");
  assert.equal(done.phase, "done");
  const screen = text(p, "NetView.screen(r)");
  assert.match(screen, /Tải xuống94Mbps/);
  assert.match(screen, /Tải lên42Mbps/);
  assert.match(screen, /Lần đo trước .* · máy chủ SIN · dao động 1,2 ms/);
  assert.equal((await p.host.storage.get("lastTest")).down, 94.2);
});

test("what is wrong is said from which marks answer and how fast", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  await p.settle();
  const say = (patch) => {
    p.run(`Object.assign(NetView.data.status, ${JSON.stringify(patch)})`);
    return json(p, "NetView.diagnose()");
  };
  assert.match(say({ gateway: { ip: "192.168.1.1", ms: 85 } }).text, /Router phản hồi chậm \(85 ms\)/);
  assert.match(say({ gateway: { ip: "192.168.1.1", ms: 2 }, domestic: { name: "Viettel", ms: 90 } }).text, /nhà mạng đang chậm/);
  assert.match(say({ domestic: { name: "Viettel", ms: 8 }, abroad: { name: "Singapore", ms: 230 } }).text, /Chỉ quốc tế chậm \(230 ms\), trong nước vẫn 8 ms/);
  assert.match(say({ abroad: { name: "Singapore", ms: 46 }, link: { kind: "wifi", signal: 30 } }).text, /Sóng Wi-Fi yếu \(30%\)/);
  const o = say({ outage: { from: Date.now() - 60000, level: "isp" } });
  assert.equal(o.kind, "err");
  assert.match(o.text, /router vẫn phản hồi nhưng ra ngoài thì không/);
  assert.equal(json(p, "NetView.headline()").title, "Mất Internet", "the screen says it first");
  assert.deepEqual(json(p, "NetView.hops()").map((h) => h.g), ["ok", "ok", "lost", "dep"], "the provider is cut, abroad behind it");
});

test("a port is said by the tool and project that hold it", async () => {
  const p = await mockHost(DIR);
  const d = (x) => json(p, `NetView.describe(${JSON.stringify(x)})`);
  assert.deepEqual(d({ process: "node.exe", cmd: '"node"   "D:\\code\\Glyx\\node_modules\\.bin\\\\..\\@tauri-apps\\cli\\tauri.js" dev', cwd: "D:\\code\\Glyx\\src-tauri" }), { tool: "tauri dev", project: "Glyx", dir: "D:\\code\\Glyx" });
  assert.deepEqual(d({ process: "node.exe", cmd: '"node" "D:\\web\\shop\\node_modules\\vite\\bin\\vite.js" --port 3000', cwd: "D:\\web\\shop" }), { tool: "vite", project: "shop", dir: "D:\\web\\shop" });
  assert.deepEqual(d({ process: "node.exe", cmd: "C:\\nodejs\\node.exe tools/plugin-dev/server.mjs plugins/cleon.vocab 5173", cwd: "D:\\code\\Glyx" }), { tool: "plugin-dev/server", project: "Glyx", dir: "D:\\code\\Glyx" });
  assert.equal(d({ process: "node.exe", cmd: "node D:\\app\\node_modules\\next\\dist\\bin\\next dev", cwd: "D:\\app" }).tool, "next dev");
  assert.equal(d({ process: "python.exe", cmd: "python -m http.server 8000", cwd: "D:\\site" }).tool, "http.server");
  assert.equal(d({ process: "python.exe", cmd: "python manage.py runserver", cwd: "D:\\blog" }).tool, "django");
  assert.equal(d({ process: "java.exe", cmd: "java -jar target\\api-0.0.1-SNAPSHOT.jar", cwd: "D:\\code\\billing" }).tool, "api");
  assert.equal(d({ process: "qemu-system-x86_64.exe", cmd: "qemu -avd pixel_phone -no-boot-anim", cwd: "D:\\code\\phone-app" }).tool, "emulator pixel_phone");
  assert.deepEqual(d({ process: "postgres.exe", cmd: "postgres -D C:\\pg\\data", cwd: "C:\\pg\\data" }), { tool: "postgres", project: null, dir: null });
  assert.deepEqual(d({ process: "adb.exe", cmd: "adb -L tcp:5037 fork-server", cwd: "C:\\WINDOWS" }), { tool: "adb", project: null, dir: null });
  assert.equal(d({ process: "nsload.exe", cmd: "", cwd: "" }).tool, "nsload");
});

test("This computer lists the dev servers, shows a QR code for one the network reaches, and stops one", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  p.run('NetView.setTab("pc")');
  await p.settle();
  const ports = json(p, "NetView.data.ports");
  assert.deepEqual(ports.ports.map((x) => x.port), [3000, 5432, 8080], "Windows' own hidden");
  assert.equal(ports.hidden, 1);
  let screen = text(p, "NetView.screen(r)");
  assert.match(screen, /3 cổng đang mở/);
  assert.match(screen, /:3000vite shop127\.0\.0\.1/, "the tool and the project");
  assert.match(screen, /:5432postgres127\.0\.0\.1/);
  assert.match(screen, /192\.168\.1\.42:8080/, "the QR code of the port the network reaches");
  assert.match(screen, /PID 7702 · chạy từ .*D:\\code\\apijava -jar/, "who holds it");
  await p.host.netinfo.kill({ pid: 18244 });
  await p.run("NetView.refresh()");
  assert.deepEqual(json(p, "NetView.data.ports").ports.map((x) => x.port), [5432, 8080]);
  await assert.rejects(p.host.netinfo.kill({ pid: 1100 }), /part of Windows/);
});

test("Local network lists the devices, and a device not seen before is new", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  p.run('NetView.setTab("lan")');
  await p.settle();
  let screen = text(p, "NetView.screen(r)");
  assert.match(screen, /4 thiết bị/);
  assert.match(screen, /Nha Minh 5G192\.168\.1\.0\/24/, "which network the list is of");
  assert.match(screen, /Router/);
  assert.match(screen, /Synology/);
  assert.doesNotMatch(screen, /thiết bị mới/, "the first list ever is all known");
  await p.host.netinfo.devices({ scan: true });
  await p.run("NetView.refresh()");
  await p.settle();
  screen = text(p, "NetView.screen(r)");
  assert.match(screen, /5 thiết bị/);
  assert.match(screen, /1 thiết bị mới/);
  assert.match(screen, /Địa chỉ riêng tư/, "a made-up MAC has no maker");
  assert.match(screen, /nas192\.168\.1\.20Synology/, "its name in the router's DNS");
  assert.match(screen, /Galaxy-S24/);
  const devs = await p.host.storage.get("devs");
  assert.equal(devs.list["DA:A1:19:44:55:66"].k, false, "new until marked known");
  assert.equal(devs.list["00:11:32:AA:BB:CC"].k, true);
});

test("the ports and local network cards list what the host has", async () => {
  const ports = await mockHost(DIR, { config: { view: "ports" }, locale: "vi-VN" });
  await ports.settle();
  assert.match(text(ports, "NetView.card(r)"), /3 cổng đang mở:3000vite · shop:5432postgres:8080api/);
  assert.equal(json(ports, "NetView.glance()").text, "3");
  const lan = await mockHost(DIR, { config: { view: "lan" }, locale: "vi-VN" });
  await lan.settle();
  assert.match(text(lan, "NetView.card(r)"), /4 thiết bị.*Router/s);
  assert.doesNotMatch(text(lan, "NetView.card(r)"), /null/);
  assert.equal(lan.run("NetView.tabOfView()"), "lan");
});

test("the palette's port command says who holds a port", async () => {
  const p = await mockHost(DIR, { config: { view: "ports" }, locale: "vi-VN" });
  assert.match((await p.command("port", "8080")).say, /:8080 đang bị api giữ \(PID 7702\), chạy từ \d\d:\d\d, máy khác trong mạng vào được/);
  assert.match((await p.command("port", "3000")).say, /:3000 đang bị vite giữ \(PID 18244\), shop, chạy từ/);
  assert.match((await p.command("port", ":4000")).say, /:4000 đang trống/);
  assert.equal((await p.command("port", "abc")).ok, false);
  assert.equal((await p.command("port", "")).open, true, "empty opens the app on This computer");
});

test("a QR code has the size of its version and its three finders", async () => {
  const p = await mockHost(DIR);
  const m = json(p, 'Qr.matrix("http://192.168.1.42:8080/")');
  assert.equal(m.length, 25, "version 2");
  const finder = (x, y) => [0, 1, 2, 3, 4, 5, 6].every((i) => m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6]) && m[y + 3][x + 3];
  assert.ok(finder(0, 0) && finder(18, 0) && finder(0, 18));
  assert.equal(json(p, `Qr.matrix("${"a".repeat(100)}")`).length, 41, "version 6");
  assert.throws(() => p.run(`Qr.matrix("${"a".repeat(300)}")`), /too long/);
});

test("a day slow abroad while the country was not is found, and only then", async () => {
  const p = await mockHost(DIR);
  const H = 3600000;
  const day0 = new Date(2026, 10, 20).getTime();
  const hours = (badDay) =>
    Array.from({ length: 5 * 24 }, (_, i) => {
      const bad = Math.floor(i / 24) === badDay;
      return { h: day0 + i * H, gw: [60, 0, 1, 0], dom: [60, 0, 8, 6], intl: [60, 0, bad ? 210 : 45, 40] };
    });
  const found = json(p, `NetView.cableDay(${JSON.stringify(hours(2))})`);
  assert.equal(found.day, new Date(2026, 10, 22).getTime());
  assert.equal(Math.round(found.intl), 210);
  assert.equal(p.run(`NetView.cableDay(${JSON.stringify(hours(-1))})`), null);
});

test("how long reads simply", async () => {
  const p = await mockHost(DIR, { locale: "vi-VN" });
  assert.equal(p.run("NetView.dur(45000)"), "45 giây");
  assert.equal(p.run("NetView.dur(9 * 60000)"), "9 phút");
  assert.equal(p.run("NetView.dur(65 * 60000)"), "1 giờ 5 phút");
  assert.equal(p.run("NetView.dur(120 * 60000)"), "2 giờ");
});

test("a device picked on Local network is pinged and its services found; a web one opens, the others copy how to reach them", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  p.run('NetView.setTab("lan")');
  await p.settle();
  assert.match(text(p, "NetView.screen(r)"), /Pick a device to ping it/, "nothing is pinged until a device is picked");
  await p.run('NetView.tools.pickDevice("192.168.1.20")');
  await p.settle();
  const side = text(p, "NetView.screen(r)");
  assert.match(side, /nasSynologyIP192\.168\.1\.20MAC00:11:32:AA:BB:CC/);
  assert.match(side, /Answers in 31 ms · 4 of 4 answered/);
  assert.match(side, /ServicesSSH:22Shared files:445Web:5000Ping againOpen its page/);
  await p.run('NetView.tools.pickDevice("192.168.1.31")');
  await p.settle();
  assert.match(text(p, "NetView.screen(r)"), /Answers in 31 ms.*None of the usual ones/s);
});

test("Tools checks a typed address: ping, trace, DNS, a port", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  p.run('NetView.setTab("tools")');
  await p.settle();
  assert.match(text(p, "NetView.screen(r)"), /Check an address.*PingTrace routeDNS lookup.*Check port/s);
  p.run('NetView.tools.host = "a b"');
  await p.run('NetView.tools.check("ping")');
  assert.match(text(p, "NetView.screen(r)"), /Type a site or an address/);
  p.run('NetView.tools.host = "https://vnexpress.net/some/page"');
  await p.run('NetView.tools.check("ping")');
  assert.match(text(p, "NetView.screen(r)"), /4\/4 answered · least 30 · mean 31 · most 33 ms#1 31 ms/);
  await p.run('NetView.tools.check("trace")');
  assert.match(text(p, "NetView.screen(r)"), /6 hops to 111\.65\.250\.2.*3\*no answer–427\.68\.229\.1static\.vnpt\.vn6 ms/s);
  await p.run('NetView.tools.check("lookup")');
  assert.match(text(p, "NetView.screen(r)"), /vnexpress\.net is at 111\.65\.250\.2, 2401:5f80:2000::2.*answered in 7 ms/s);
  p.run('NetView.tools.port = "22"');
  await p.run('NetView.tools.check("port")');
  assert.match(text(p, "NetView.screen(r)"), /Port 22 of vnexpress\.net \(111\.65\.250\.2\) is closed, or a firewall blocks it/);
  p.run('NetView.tools.port = "70000"');
  await p.run('NetView.tools.check("port")');
  assert.match(text(p, "NetView.screen(r)"), /A port is 1 to 65535/);
  p.run('NetView.tools.host = "nowhere.invalid"');
  await p.run('NetView.tools.check("ping")');
  assert.match(text(p, "NetView.screen(r)"), /nowhere\.invalid: nowhere\.invalid has no address in DNS/);
});

test("Connection's Compare DNS opens a box of the DNS servers, the fastest first, and says whether to change", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  await p.settle();
  assert.doesNotMatch(text(p, "NetView.screen(r)"), /Which DNS server is fastest/, "closed until asked");
  await p.run("NetView.tools.runBench()");
  const dns = text(p, "NetView.screen(r)");
  assert.match(dns, /Compare DNSFlush DNSCopy allWhich DNS server is fastest/);
  assert.match(dns, /203\.113\.131\.1 Viettel6 ms.*192\.168\.1\.1In use41 ms.*9\.9\.9\.9 Quad9no answer/s);
  assert.match(dns, /Viettel \(203\.113\.131\.1\) answers 35 ms faster than the DNS in use/);
});

test("a long device list has a search, filters with their counts, and shows 40 at a time", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "en-US" });
  p.run('NetView.setTab("lan")');
  await p.settle();
  assert.doesNotMatch(text(p, "NetView.screen(r)"), /Search by name/, "a short list has none");
  p.run(`(() => { const d = NetView.data.devices; for (let i = 0; i < 69; i++) d.devices.push({ ip: "192.168.1." + (100 + i), mac: "02:1A:2B:3C:4D:" + (16 + i).toString(16).toUpperCase(), role: null, vendor: i % 3 ? null : "VMware", name: i % 5 ? null : "pc-" + i }); })()`);
  let s = text(p, "NetView.screen(r)");
  assert.match(s, /All 73New \d+Named \d+Unknown \d+/);
  assert.match(s, /Show 33 more/);
  p.run('NetView.tools.devQ = "pc-1"');
  s = text(p, "NetView.screen(r)");
  assert.match(s, /2 shown/);
  assert.match(s, /pc-10.*pc-15/s);
  assert.doesNotMatch(s, /Show \d+ more/);
  p.run('NetView.tools.devQ = ""; NetView.tools.devF = "named"');
  assert.match(text(p, "NetView.screen(r)"), /\d+ shown/);
});

test("a device another page of the plugin named keeps its name when this page writes a new one down", async () => {
  const p = await mockHost(DIR, { mode: "panel", locale: "vi-VN" });
  p.run('NetView.setTab("lan")');
  await p.settle();
  // The app's page named the NAS since this page read the list (each page has its own copy).
  const kept = await p.host.storage.get("devs");
  kept.list["00:11:32:AA:BB:CC"].n = "NAS trong kho";
  await p.host.storage.set("devs", kept);
  // A device never seen shows up: this page writes it down, into the list as it is kept now.
  await p.host.netinfo.devices({ scan: true });
  await p.run("NetView.refresh()");
  await p.settle();
  const devs = await p.host.storage.get("devs");
  assert.equal(devs.list["DA:A1:19:44:55:66"].k, false, "the new one is written");
  assert.equal(devs.list["00:11:32:AA:BB:CC"].n, "NAS trong kho", "the name given meanwhile is not written over");
});
