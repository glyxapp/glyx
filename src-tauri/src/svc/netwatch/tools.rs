//! The Network app's everyday tools (docs/network-app.md §4.4, §4.5), each only when the user
//! clicks: the adapter the computer goes out by as Windows has it set (address, mask, router, DNS
//! servers, MAC, DHCP or fixed), the address the Internet sees (one request to Cloudflare),
//! emptying Windows' DNS cache; and for an address the user types or a device of the network,
//! a ping, the way to it hop by hop, its DNS answer, whether a port is open, which of the usual
//! services a device of the network offers, and how fast each DNS server answers.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    /// Its name in Windows ("Wi-Fi", "Ethernet 2") and the card's own ("Intel(R) Wi-Fi 6 AX201").
    pub name: String,
    pub description: String,
    /// "AA-BB-CC-DD-EE-FF", as ipconfig says it; none for a VPN's.
    pub mac: Option<String>,
    pub ipv4: Vec<String>,
    /// The IPv4 subnet as a mask ("255.255.255.0") and as a prefix (24).
    pub mask: Option<String>,
    pub prefix: Option<u8>,
    /// Global IPv6 addresses only: a link-local one says nothing to the user.
    pub ipv6: Vec<String>,
    pub gateway: Vec<String>,
    pub dns: Vec<String>,
    /// Given by the router (DHCP) or set by hand.
    pub dhcp: bool,
    pub suffix: Option<String>,
}

fn mask_of(prefix: u8) -> Ipv4Addr {
    Ipv4Addr::from(if prefix == 0 { 0 } else { u32::MAX << (32 - u32::from(prefix.min(32))) })
}

fn mac_text(bytes: &[u8]) -> Option<String> {
    (!bytes.is_empty() && bytes.iter().any(|b| *b != 0)).then(|| bytes.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join("-"))
}

/// An IPv6 address worth showing: not link-local (fe80::/10), loopback or unspecified (a
/// unique-local fc00::/7 one is kept: it is the user's own network's).
fn global_v6(ip: &Ipv6Addr) -> bool {
    !ip.is_loopback() && !ip.is_unspecified() && (ip.segments()[0] & 0xffc0) != 0xfe80
}

/// The adapter of the default route (the one `link` reads), or none off the network.
#[cfg(windows)]
pub fn adapter() -> Option<Adapter> {
    use windows::Win32::NetworkManagement::IpHelper::{GetAdaptersAddresses, GetBestInterface, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH, IP_ADAPTER_DHCP_ENABLED};
    use windows::Win32::Networking::WinSock::{SOCKADDR_IN, SOCKADDR_IN6, SOCKET_ADDRESS, AF_INET, AF_INET6};

    let mut index = 0u32;
    // SAFETY: `index` is a u32 owned here that the call fills.
    if unsafe { GetBestInterface(u32::from_ne_bytes([8, 8, 8, 8]), &mut index) } != 0 {
        return None;
    }
    let flags = GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST;
    // 16 KB holds a usual computer's adapters; the call says how much it needs when not.
    let mut size = 16 * 1024u32;
    let mut buf: Vec<u64> = Vec::new();
    for _ in 0..3 {
        buf = vec![0u64; (size as usize).div_ceil(8)];
        // SAFETY: `buf` is `size` bytes at least, 8-aligned, owned here; the call fills it or says
        // the size it needs in `size`.
        let r = unsafe { GetAdaptersAddresses(0, flags, None, Some(buf.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>()), &mut size) };
        match r {
            0 => break,
            111 => continue, // ERROR_BUFFER_OVERFLOW: `size` is now what it needs.
            _ => return None,
        }
    }
    let ip_of = |a: &SOCKET_ADDRESS| -> Option<IpAddr> {
        if a.lpSockaddr.is_null() {
            return None;
        }
        // SAFETY: a socket address the call gave, of the length it says, read by its family.
        unsafe {
            match (*a.lpSockaddr).sa_family {
                f if f == AF_INET => Some(IpAddr::V4(Ipv4Addr::from(u32::from_be((*a.lpSockaddr.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr)))),
                f if f == AF_INET6 => Some(IpAddr::V6(Ipv6Addr::from((*a.lpSockaddr.cast::<SOCKADDR_IN6>()).sin6_addr.u.Byte))),
                _ => None,
            }
        }
    };
    let wide = |p: windows_core::PWSTR| -> String {
        // SAFETY: a zero-ended string of the call's buffer, or null.
        if p.is_null() { String::new() } else { unsafe { p.to_string() }.unwrap_or_default() }
    };
    let mut cur = buf.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
    while !cur.is_null() {
        // SAFETY: `cur` walks the list the call wrote into `buf`, which lives until the end.
        let a = unsafe { &*cur };
        cur = a.Next;
        // SAFETY: the union's IfIndex is set on every adapter the call returns (Length, IfIndex).
        if unsafe { a.Anonymous1.Anonymous.IfIndex } != index {
            continue;
        }
        let mut out = Adapter {
            name: wide(a.FriendlyName),
            description: wide(a.Description),
            mac: mac_text(&a.PhysicalAddress[..(a.PhysicalAddressLength as usize).min(8)]),
            // SAFETY: Flags is the union's u32 view.
            dhcp: unsafe { a.Anonymous2.Flags } & IP_ADAPTER_DHCP_ENABLED != 0,
            suffix: Some(wide(a.DnsSuffix)).filter(|s| !s.is_empty()),
            ..Default::default()
        };
        let mut u = a.FirstUnicastAddress;
        while !u.is_null() {
            // SAFETY: the call's list of addresses, in `buf`.
            let x = unsafe { &*u };
            u = x.Next;
            match ip_of(&x.Address) {
                Some(IpAddr::V4(ip)) => {
                    if out.prefix.is_none() {
                        out.prefix = Some(x.OnLinkPrefixLength);
                        out.mask = Some(mask_of(x.OnLinkPrefixLength).to_string());
                    }
                    out.ipv4.push(ip.to_string());
                }
                Some(IpAddr::V6(ip)) if global_v6(&ip) => out.ipv6.push(ip.to_string()),
                _ => {}
            }
        }
        let mut g = a.FirstGatewayAddress;
        while !g.is_null() {
            // SAFETY: as above.
            let x = unsafe { &*g };
            g = x.Next;
            // An IPv6 router is most often a link-local fe80:: one, of no use without its zone.
            if let Some(ip) = ip_of(&x.Address).filter(|ip| !matches!(ip, IpAddr::V6(v) if !global_v6(v))) {
                out.gateway.push(ip.to_string());
            }
        }
        let mut d = a.FirstDnsServerAddress;
        while !d.is_null() {
            // SAFETY: as above.
            let x = unsafe { &*d };
            d = x.Next;
            // fec0:0:0:ffff::1 and its two siblings: Windows' placeholders for "none set".
            if let Some(ip) = ip_of(&x.Address).filter(|ip| !matches!(ip, IpAddr::V6(v) if v.segments()[0] == 0xfec0)) {
                out.dns.push(ip.to_string());
            }
        }
        // IPv4 first: what a user types into a router's page.
        out.gateway.sort_by_key(|g| g.contains(':'));
        return Some(out);
    }
    None
}

#[cfg(not(windows))]
pub fn adapter() -> Option<Adapter> {
    None
}

/// Empties Windows' DNS cache. `ipconfig /flushdns` asks for an administrator on recent Windows;
/// the DNS Client's own call (dnsapi.dll DnsFlushResolverCache, which ipconfig makes) does not.
#[cfg(windows)]
pub fn flush_dns() -> Result<(), String> {
    use windows::core::{s, w};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    // SAFETY: dnsapi.dll is a system library; loading it twice only counts up its references.
    let lib = unsafe { LoadLibraryW(w!("dnsapi.dll")) }.map_err(|e| e.to_string())?;
    // SAFETY: a name from the library's exports, looked up in the module just loaded.
    let f = unsafe { GetProcAddress(lib, s!("DnsFlushResolverCache")) }.ok_or("DnsFlushResolverCache is not in dnsapi.dll")?;
    // SAFETY: BOOL WINAPI DnsFlushResolverCache(void): no arguments, a BOOL back.
    let flush: unsafe extern "system" fn() -> i32 = unsafe { std::mem::transmute(f) };
    // SAFETY: as above.
    if unsafe { flush() } != 0 { Ok(()) } else { Err("the DNS Client refused to flush its cache".into()) }
}

#[cfg(not(windows))]
pub fn flush_dns() -> Result<(), String> {
    Err("not on this system".into())
}

/// The address the Internet sees, its provider and where Cloudflare places it: one request to
/// speed.cloudflare.com/meta (the speed test's server), kept 2 minutes so clicks in a row send one.
pub async fn public() -> Result<Value, String> {
    static LAST: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
    if let Some((at, v)) = LAST.lock().unwrap().as_ref() {
        if at.elapsed() < Duration::from_secs(120) {
            return Ok(v.clone());
        }
    }
    let client = crate::svc::net::client_builder().timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let meta: Value = client.get("https://speed.cloudflare.com/meta").send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let v = public_of(&meta).ok_or("no address in the answer")?;
    *LAST.lock().unwrap() = Some((Instant::now(), v.clone()));
    Ok(v)
}

/// `{ ip, isp, city, country }` of Cloudflare's meta answer.
pub fn public_of(meta: &Value) -> Option<Value> {
    let s = |k: &str| meta.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let ip: IpAddr = s("clientIp")?.parse().ok()?;
    Some(json!({ "ip": ip.to_string(), "isp": s("asOrganization"), "city": s("city"), "country": s("country") }))
}

// ---- An address the user types: ping, trace, lookup, port.

/// A host name or an address as typed: letters, digits, dots, dashes, colons (IPv6), 253 at most.
pub fn host_ok(host: &str) -> bool {
    !host.is_empty() && host.len() <= 253 && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '_'))
}

/// `host`'s IPv4 address (ICMP here speaks IPv4 only), through Windows' resolver.
fn v4_of(host: &str) -> Result<Ipv4Addr, String> {
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        return Ok(ip);
    }
    (host, 0u16)
        .to_socket_addrs()
        .map_err(|_| format!("{host} has no address in DNS"))?
        .find_map(|a| match a.ip() {
            IpAddr::V4(ip) => Some(ip),
            IpAddr::V6(_) => None,
        })
        .ok_or_else(|| format!("{host} has no IPv4 address"))
}

/// One echo to `ip` with `ttl` (None: Windows' own): who answered, and in how many ms; whether
/// it was `ip` itself (else a router on the way whose TTL ran out). None: nobody answered.
#[cfg(windows)]
fn echo(ip: Ipv4Addr, ttl: Option<u8>, wait_ms: u32) -> Option<(Ipv4Addr, u32, bool)> {
    use windows::Win32::NetworkManagement::IpHelper::{IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, IP_OPTION_INFORMATION};
    // SAFETY: no arguments; the handle is checked by the wrapper and closed below.
    let handle = unsafe { IcmpCreateFile() }.ok()?;
    let data = [0x47u8; 32];
    let mut reply = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + data.len() + 8 + 64];
    let opts = ttl.map(|t| IP_OPTION_INFORMATION { Ttl: t, ..Default::default() });
    // SAFETY: `data`, `reply` and `opts` are owned here and alive for the call; IcmpSendEcho
    // writes no more than `reply.len()` bytes.
    let _ = unsafe { IcmpSendEcho(handle, u32::from_ne_bytes(ip.octets()), data.as_ptr().cast(), data.len() as u16, opts.as_ref().map(std::ptr::from_ref), reply.as_mut_ptr().cast(), reply.len() as u32, wait_ms) };
    // SAFETY: the buffer starts with an ICMP_ECHO_REPLY, zeroed when nothing came; read unaligned.
    let r = unsafe { std::ptr::read_unaligned(reply.as_ptr().cast::<ICMP_ECHO_REPLY>()) };
    // SAFETY: the handle came from IcmpCreateFile above and is closed once.
    let _ = unsafe { IcmpCloseHandle(handle) };
    // IP_SUCCESS from `ip`; IP_TTL_EXPIRED_TRANSIT from a router on the way. A reply may come in
    // under a millisecond: 0 ms is said as 0.
    let from = Ipv4Addr::from(r.Address.to_ne_bytes());
    match r.Status {
        0 if !from.is_unspecified() => Some((from, r.RoundTripTime, true)),
        11013 if !from.is_unspecified() => Some((from, r.RoundTripTime, false)),
        _ => None,
    }
}

#[cfg(not(windows))]
fn echo(_ip: Ipv4Addr, _ttl: Option<u8>, _wait_ms: u32) -> Option<(Ipv4Addr, u32, bool)> {
    None
}

/// Four echoes to `host`, a quarter second apart: each one's time (null: lost), and the least,
/// mean and most of those that came back.
pub fn ping(host: &str) -> Result<Value, String> {
    let ip = v4_of(host)?;
    let mut times: Vec<Option<u32>> = Vec::new();
    for i in 0..4 {
        if i > 0 {
            std::thread::sleep(Duration::from_millis(250));
        }
        times.push(echo(ip, None, 1500).filter(|e| e.2).map(|e| e.1));
    }
    let got: Vec<u32> = times.iter().flatten().copied().collect();
    let mean = (!got.is_empty()).then(|| f64::from(got.iter().sum::<u32>()) / got.len() as f64);
    Ok(json!({
        "host": host, "ip": ip.to_string(), "times": times, "sent": times.len(), "got": got.len(),
        "min": got.iter().min(), "max": got.iter().max(), "mean": mean.map(|m| (m * 10.0).round() / 10.0),
    }))
}

/// The way to `host` hop by hop (30 at most): each router that answered, its time and its name
/// in DNS; null where one did not answer. Stops at `host`, or after 5 silent hops in a row.
pub fn trace(host: &str) -> Result<Value, String> {
    let ip = v4_of(host)?;
    let mut hops: Vec<Option<(Ipv4Addr, u32)>> = Vec::new();
    let mut reached = false;
    let mut silent = 0;
    for ttl in 1..=30u8 {
        match echo(ip, Some(ttl), 1000) {
            Some((from, ms, done)) => {
                silent = 0;
                hops.push(Some((from, ms)));
                if done || from == ip {
                    reached = true;
                    break;
                }
            }
            None => {
                silent += 1;
                hops.push(None);
                if silent >= 5 {
                    break;
                }
            }
        }
    }
    // The names, all at once: a lookup that finds none can take a few seconds.
    let names: Vec<Option<String>> = std::thread::scope(|s| {
        let jobs: Vec<_> = hops.iter().map(|h| h.map(|(a, _)| s.spawn(move || super::lan::reverse_full(&a.to_string())))).collect();
        jobs.into_iter().map(|j| j.and_then(|j| j.join().ok().flatten())).collect()
    });
    let list: Vec<Value> = hops
        .iter()
        .zip(names)
        .enumerate()
        .map(|(i, (h, name))| match h {
            Some((a, ms)) => json!({ "ttl": i + 1, "ip": a.to_string(), "ms": ms, "name": name }),
            None => json!({ "ttl": i + 1, "ip": null, "ms": null, "name": null }),
        })
        .collect();
    Ok(json!({ "host": host, "ip": ip.to_string(), "hops": list, "reached": reached }))
}

/// `host`'s addresses in DNS as Windows' resolver gives them, and how long it took.
pub fn lookup(host: &str) -> Result<Value, String> {
    let start = Instant::now();
    let addrs: Vec<SocketAddr> = (host, 0u16).to_socket_addrs().map_err(|_| format!("{host} has no address in DNS"))?.collect();
    let ms = start.elapsed().as_millis() as u64;
    let mut ips: Vec<String> = Vec::new();
    // IPv4 first, each once.
    for a in addrs.iter().filter(|a| a.is_ipv4()).chain(addrs.iter().filter(|a| a.is_ipv6())) {
        let t = a.ip().to_string();
        if !ips.contains(&t) {
            ips.push(t);
        }
    }
    Ok(json!({ "host": host, "ips": ips, "ms": ms }))
}

/// Whether `host` takes a TCP connection on `port` (a handshake, then a reset), in 3 s at most.
pub fn port(host: &str, port: u16) -> Result<Value, String> {
    let addr = super::probe::resolve(host, port).ok_or_else(|| format!("{host} has no address in DNS"))?;
    let p = super::probe::tcp(addr, Duration::from_secs(3));
    Ok(json!({ "host": host, "ip": addr.ip().to_string(), "port": port, "open": p.ms().is_some(), "ms": p.ms() }))
}

// ---- A device of the network: the services it offers.

/// The ports tried on a device of the network, with what each usually is.
pub const SERVICES: [(u16, &str); 12] = [
    (80, "web"), (443, "https"), (8080, "web"), (8443, "https"), (5000, "web"), (8006, "web"),
    (22, "ssh"), (3389, "rdp"), (445, "smb"), (9100, "printer"), (631, "ipp"), (554, "rtsp"),
];

/// An address of a private network: the only ones whose services are tried, so the tool never
/// knocks on a stranger's doors on the Internet.
pub fn private(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local() || (ip.octets()[0] == 100 && (ip.octets()[1] & 0xc0) == 64)
}

/// Which of SERVICES `ip` (a device of a private network, or of this computer's /24) takes a connection on, all at once,
/// 0.8 s each: `[{ port, kind }]`, the lowest port first.
pub fn services(ip: Ipv4Addr) -> Result<Value, String> {
    // Some networks number their devices outside the private ranges (182.20.1.x): a device of
    // this computer's own /24, the one the device list sweeps, is of the network all the same.
    let own = super::lan::own_ip().is_some_and(|o| o.octets()[..3] == ip.octets()[..3]);
    if !private(ip) && !own {
        return Err("only a device of a private network is tried".into());
    }
    let open: Vec<(u16, &str)> = std::thread::scope(|s| {
        let jobs: Vec<_> = SERVICES.iter().map(|&(p, k)| s.spawn(move || super::probe::tcp(SocketAddr::new(IpAddr::V4(ip), p), Duration::from_millis(800)).ms().map(|_| (p, k)))).collect();
        jobs.into_iter().filter_map(|j| j.join().ok().flatten()).collect()
    });
    let mut open = open;
    open.sort_by_key(|o| o.0);
    Ok(json!(open.iter().map(|(p, k)| json!({ "port": p, "kind": k })).collect::<Vec<_>>()))
}

// ---- How fast each DNS server answers.

/// A DNS question for `name`'s A record, id `id`, recursion asked.
pub fn dns_query(id: u16, name: &str) -> Vec<u8> {
    let mut q = Vec::with_capacity(18 + name.len());
    q.extend_from_slice(&id.to_be_bytes());
    q.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in name.split('.').filter(|l| !l.is_empty()) {
        q.push(label.len().min(63) as u8);
        q.extend_from_slice(&label.as_bytes()[..label.len().min(63)]);
    }
    q.extend_from_slice(&[0, 0, 1, 0, 1]);
    q
}

/// Whether `a` is the answer to question `id`: the same id, the answer bit, no error but "no such
/// name" (an answer all the same).
pub fn dns_answer(a: &[u8], id: u16) -> bool {
    a.len() >= 12 && a[..2] == id.to_be_bytes() && a[2] & 0x80 != 0 && matches!(a[3] & 0x0f, 0 | 3)
}

/// Who runs a well-known public DNS server.
fn public_dns(ip: IpAddr) -> Option<&'static str> {
    match ip.to_string().as_str() {
        "1.1.1.1" | "1.0.0.1" => Some("Cloudflare"),
        "8.8.8.8" | "8.8.4.4" => Some("Google"),
        "9.9.9.9" | "149.112.112.112" => Some("Quad9"),
        "208.67.222.222" | "208.67.220.220" => Some("OpenDNS"),
        _ => None,
    }
}

/// The names asked of each server: ones every server has cached, so the time is the server's
/// own and the way to it, not the time of the sites' own servers.
const BENCH_NAMES: [&str; 4] = ["google.com", "facebook.com", "youtube.com", "vnexpress.net"];

/// The time of one answer of `server`, or none in 1.5 s.
fn dns_time(server: IpAddr, id: u16, name: &str) -> Option<u32> {
    let sock = UdpSocket::bind(if server.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" }).ok()?;
    sock.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
    let start = Instant::now();
    sock.send_to(&dns_query(id, name), (server, 53)).ok()?;
    let mut buf = [0u8; 512];
    while start.elapsed() < Duration::from_millis(1500) {
        let (n, from) = sock.recv_from(&mut buf).ok()?;
        if from.ip() == server && dns_answer(&buf[..n], id) {
            return Some(start.elapsed().as_millis().min(u128::from(u32::MAX)) as u32);
        }
    }
    None
}

/// The DNS servers of this computer, the provider's, and three public ones, all at once, each asked
/// the four names twice (the first may fill its cache; a server silent to the first two is given
/// up on, 3 s): the middle time of the second round, how many answered, and which this computer
/// uses now. The fastest first.
pub fn dns_bench() -> Value {
    let mut servers: Vec<(IpAddr, String, bool)> = Vec::new();
    let mut add = |ip: IpAddr, name: String, mine: bool| {
        if !servers.iter().any(|s| s.0 == ip) {
            servers.push((ip, name, mine));
        }
    };
    for d in adapter().map(|a| a.dns).unwrap_or_default().iter().take(3) {
        if let Ok(ip) = d.parse::<IpAddr>() {
            add(ip, public_dns(ip).unwrap_or_default().to_string(), true);
        }
    }
    if let Some((name, ip)) = super::watch().domestic() {
        add(IpAddr::V4(ip), name.to_string(), false);
    }
    for ip in [[1, 1, 1, 1], [8, 8, 8, 8], [9, 9, 9, 9]] {
        let ip = IpAddr::V4(Ipv4Addr::from(ip));
        add(ip, public_dns(ip).unwrap_or_default().to_string(), false);
    }
    let rows: Vec<Value> = std::thread::scope(|s| {
        let jobs: Vec<_> = servers
            .iter()
            .enumerate()
            .map(|(i, (ip, name, mine))| {
                s.spawn(move || {
                    let base = 0x4700u16.wrapping_add((i as u16) << 4);
                    // A server that answers none of the first two is given up on: a silent one
                    // would hold the whole comparison 12 s.
                    let mut warm = 0;
                    for (k, n) in BENCH_NAMES.iter().enumerate() {
                        if dns_time(*ip, base + k as u16, n).is_some() {
                            warm += 1;
                        } else if k == 1 && warm == 0 {
                            break;
                        }
                    }
                    let mut t: Vec<u32> = if warm == 0 { Vec::new() } else { BENCH_NAMES.iter().enumerate().filter_map(|(k, n)| dns_time(*ip, base + 8 + k as u16, n)).collect() };
                    t.sort_unstable();
                    let mid = t.get(t.len() / 2).copied();
                    json!({ "ip": ip.to_string(), "name": name, "mine": mine, "ms": mid, "answered": t.len(), "asked": BENCH_NAMES.len() })
                })
            })
            .collect();
        jobs.into_iter().filter_map(|j| j.join().ok()).collect()
    });
    let mut rows = rows;
    rows.sort_by_key(|r| r["ms"].as_u64().unwrap_or(u64::MAX));
    json!({ "servers": rows, "names": BENCH_NAMES })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dns_question_is_built_and_its_answer_known() {
        let q = dns_query(0x1234, "vnexpress.net");
        assert_eq!(&q[..12], &[0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
        assert_eq!(&q[12..], b"\x09vnexpress\x03net\x00\x00\x01\x00\x01");
        let mut a = q.clone();
        a[2] |= 0x80;
        assert!(dns_answer(&a, 0x1234));
        assert!(!dns_answer(&a, 0x1235), "another question's");
        assert!(!dns_answer(&q, 0x1234), "the question itself");
        a[3] = 0x82; // SERVFAIL
        assert!(!dns_answer(&a, 0x1234));
        a[3] = 0x83; // no such name: an answer all the same
        assert!(dns_answer(&a, 0x1234));
    }

    #[test]
    fn only_a_private_networks_devices_have_their_services_tried() {
        for ip in ["192.168.1.20", "10.0.4.7", "172.20.1.13", "169.254.3.3", "100.101.2.3"] {
            assert!(private(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "113.161.24.87", "182.20.1.1"] {
            assert!(!private(ip.parse().unwrap()), "{ip}");
        }
        assert!(services("8.8.8.8".parse().unwrap()).is_err(), "not this computer's network either");
    }

    #[test]
    fn a_typed_host_is_letters_digits_dots_and_dashes() {
        for h in ["vnexpress.net", "192.168.1.1", "my-nas.local", "2001:db8::1"] {
            assert!(host_ok(h), "{h}");
        }
        for h in ["", "a b", "x;rm", "http://x", &"a".repeat(254)] {
            assert!(!host_ok(h), "{h}");
        }
    }

    #[test]
    fn a_prefix_reads_as_a_mask() {
        assert_eq!(mask_of(24).to_string(), "255.255.255.0");
        assert_eq!(mask_of(20).to_string(), "255.255.240.0");
        assert_eq!(mask_of(32).to_string(), "255.255.255.255");
        assert_eq!(mask_of(0).to_string(), "0.0.0.0");
    }

    #[test]
    fn a_mac_reads_as_ipconfig_says_it_and_none_is_none() {
        assert_eq!(mac_text(&[0x50, 0xc7, 0xbf, 0x11, 0x22, 0x33]).as_deref(), Some("50-C7-BF-11-22-33"));
        assert_eq!(mac_text(&[0; 6]), None);
        assert_eq!(mac_text(&[]), None);
    }

    #[test]
    fn only_global_v6_addresses_are_kept() {
        assert!(global_v6(&"2402:800:1234::5".parse().unwrap()));
        assert!(!global_v6(&"fe80::1".parse().unwrap()));
        assert!(!global_v6(&"::1".parse().unwrap()));
    }

    /// This computer's adapter, as Windows has it: `cargo test adapter_of_this -- --ignored --nocapture`.
    #[test]
    #[ignore = "reads this computer's network"]
    fn adapter_of_this_computer() {
        let a = adapter().expect("an adapter on the default route");
        println!("{a:#?}");
        assert!(!a.ipv4.is_empty() && a.prefix.is_some() && !a.dns.is_empty());
        flush_dns().expect("DnsFlushResolverCache");
    }

    /// The tools on this computer's network: `cargo test tools_live -- --ignored --nocapture`.
    #[test]
    #[ignore = "sends pings, a trace, DNS questions and connections"]
    fn tools_live() {
        let p = ping("1.1.1.1").unwrap();
        println!("ping {p}");
        assert!(p["got"].as_u64().unwrap() > 0);
        let t = trace("1.1.1.1").unwrap();
        println!("trace {t:#}");
        assert!(t["hops"].as_array().unwrap().len() > 1);
        println!("lookup {}", lookup("vnexpress.net").unwrap());
        let open = port("google.com", 443).unwrap();
        println!("port {open}");
        assert_eq!(open["open"], true);
        let gw = adapter().unwrap().gateway[0].parse().unwrap();
        println!("services of {gw}: {}", services(gw).unwrap());
        let b = dns_bench();
        println!("dns {b:#}");
        assert!(b["servers"][0]["ms"].is_u64());
    }

    #[test]
    fn the_public_address_is_read_from_cloudflares_answer() {
        let v = public_of(&json!({ "clientIp": "113.161.1.2", "asOrganization": "Viettel Group", "city": "Hanoi", "country": "VN", "colo": "HKG" })).unwrap();
        assert_eq!(v, json!({ "ip": "113.161.1.2", "isp": "Viettel Group", "city": "Hanoi", "country": "VN" }));
        assert_eq!(public_of(&json!({ "clientIp": "not an ip" })), None);
        assert_eq!(public_of(&json!({})), None);
    }
}
