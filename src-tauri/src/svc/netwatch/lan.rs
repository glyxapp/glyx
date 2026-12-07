//! What the Network app reads only when asked (docs/network-app.md §4): the TCP ports this
//! computer listens on and which process holds each (GetExtendedTcpTable), stopping one of those
//! processes, the devices on the local network (the ARP table, GetIpNetTable; a sweep of the /24
//! only when the user asks), and this computer's address on it. Nothing here runs on its own.

use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr, UdpSocket};

use serde::Serialize;

/// A port someone listens on.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Port {
    pub port: u16,
    /// Where it listens: "127.0.0.1", "0.0.0.0", "::", "::1" or an address of its own.
    pub addr: String,
    pub pid: u32,
    /// The process's file name ("node.exe"); empty when Windows will not say (System, another user's).
    pub process: String,
    pub path: String,
    /// Its command line and working folder, when Windows lets this user read them (not an
    /// elevated process's): what tells "vite" of project "Glyx" from another node.exe.
    pub cmd: String,
    pub cwd: String,
    /// When the process started, epoch ms.
    pub since: Option<u64>,
    /// Reachable from other machines: it listens on every address, or on one that is not loopback.
    pub lan: bool,
    /// Windows' own or an ephemeral port: hidden while "dev servers only" is on.
    pub system: bool,
}

/// A device in the ARP table.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Device {
    pub ip: String,
    pub mac: String,
    /// The router, this computer, or none.
    pub role: Option<&'static str>,
    pub vendor: Option<&'static str>,
    /// Its name in the network's DNS (the router's, which most name the devices it gave an address
    /// to), when asked for and found.
    pub name: Option<String>,
}

/// This computer's address on the network the default route leaves by. A UDP "connect" sends
/// nothing; it only picks the route.
pub fn own_ip() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind(("0.0.0.0", 0)).ok()?;
    s.connect(("8.8.8.8", 53)).ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

/// Ports at or above this are handed out by Windows for a moment, not served on purpose.
const EPHEMERAL: u16 = 49152;

fn is_system(port: u16, process: &str, path: &str) -> bool {
    const WINDOWS: [&str; 10] = ["system", "svchost.exe", "lsass.exe", "services.exe", "wininit.exe", "spoolsv.exe", "smss.exe", "csrss.exe", "winlogon.exe", "searchindexer.exe"];
    let p = process.to_ascii_lowercase();
    port >= EPHEMERAL || p.is_empty() || WINDOWS.contains(&p.as_str()) || path.to_ascii_lowercase().starts_with(r"c:\windows\")
}

/// Every listening TCP port, IPv4 and IPv6, one entry per port and process (a server on both
/// 0.0.0.0 and :: is one), the lowest port first.
#[cfg(windows)]
pub fn ports() -> Vec<Port> {
    use windows::Win32::NetworkManagement::IpHelper::{GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER};
    const AF_INET: u32 = 2;
    const AF_INET6: u32 = 23;

    /// The table of family `af`, as its bytes (a count, then the rows).
    fn table(af: u32) -> Vec<u8> {
        let mut size = 0u32;
        // SAFETY: a first call with no buffer only writes the size needed into `size`.
        unsafe { GetExtendedTcpTable(None, &mut size, false, af, TCP_TABLE_OWNER_PID_LISTENER, 0) };
        for _ in 0..3 {
            // Room for a few more rows that may come between the two calls.
            let mut buf = vec![0u8; size as usize + 512];
            let mut len = buf.len() as u32;
            // SAFETY: `buf` is `len` bytes owned here; the call writes at most `len` bytes and sets `len`.
            let err = unsafe { GetExtendedTcpTable(Some(buf.as_mut_ptr().cast()), &mut len, true, af, TCP_TABLE_OWNER_PID_LISTENER, 0) };
            if err == 0 {
                return buf;
            }
            size = len;
        }
        Vec::new()
    }
    fn rows<T: Copy>(buf: &[u8]) -> Vec<T> {
        if buf.len() < 4 {
            return Vec::new();
        }
        let n = u32::from_ne_bytes(buf[..4].try_into().unwrap_or_default()) as usize;
        let start = std::mem::align_of::<T>().max(4);
        (0..n)
            .filter_map(|i| {
                let at = start + i * std::mem::size_of::<T>();
                (at + std::mem::size_of::<T>() <= buf.len())
                    // SAFETY: the bytes at `at` are a whole row of type T written by the call above,
                    // read unaligned since the Vec's alignment is a byte's.
                    .then(|| unsafe { std::ptr::read_unaligned(buf.as_ptr().add(at).cast::<T>()) })
            })
            .collect()
    }
    let port_of = |p: u32| u16::from_be(p as u16);
    let mut found: BTreeMap<(u16, u32), (String, bool)> = BTreeMap::new();
    let mut add = |port: u16, pid: u32, addr: String, lan: bool| {
        let e = found.entry((port, pid)).or_insert((addr.clone(), lan));
        // Every address beats loopback; reachable from the network beats not.
        if lan && !e.1 {
            *e = (addr, lan);
        }
    };
    for r in rows::<MIB_TCPROW_OWNER_PID>(&table(AF_INET)) {
        let ip = Ipv4Addr::from(r.dwLocalAddr.to_ne_bytes());
        add(port_of(r.dwLocalPort), r.dwOwningPid, ip.to_string(), !ip.is_loopback());
    }
    for r in rows::<MIB_TCP6ROW_OWNER_PID>(&table(AF_INET6)) {
        let ip = std::net::Ipv6Addr::from(r.ucLocalAddr);
        add(port_of(r.dwLocalPort), r.dwOwningPid, ip.to_string(), !ip.is_loopback());
    }
    let mut names: BTreeMap<u32, Proc> = BTreeMap::new();
    found
        .into_iter()
        .map(|((port, pid), (addr, lan))| {
            let p = names.entry(pid).or_insert_with(|| process(pid)).clone();
            let name = p.path.rsplit('\\').next().unwrap_or("").to_string();
            let name = if pid == 4 { "System".into() } else { name };
            Port { port, system: is_system(port, &name, &p.path), addr, pid, process: name, path: p.path, cmd: p.cmd, cwd: p.cwd, since: p.since, lan }
        })
        .collect()
}

#[cfg(not(windows))]
pub fn ports() -> Vec<Port> {
    Vec::new()
}

/// What Windows says of a process to this user.
#[derive(Debug, Clone, Default)]
struct Proc {
    path: String,
    since: Option<u64>,
    cmd: String,
    cwd: String,
}

/// A process's full path, start time, command line and working folder, as far as Windows says to
/// this user.
#[cfg(windows)]
fn process(pid: u32) -> Proc {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ};
    if pid <= 4 {
        return Proc::default();
    }
    // Reading its memory (the command line, the folder) needs more than the name does; an
    // elevated process refuses it, and then only the name is read.
    // SAFETY: OpenProcess takes plain values; a failure is an Err, a handle is closed below.
    let (h, readable) = match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, pid) } {
        Ok(h) => (h, true),
        // SAFETY: as above.
        Err(_) => match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
            Ok(h) => (h, false),
            Err(_) => return Proc::default(),
        },
    };
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: `buf` holds `len` UTF-16 units owned here; the call writes at most that and sets `len`.
    let path = match unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, windows_core::PWSTR(buf.as_mut_ptr()), &mut len) } {
        Ok(()) => String::from_utf16_lossy(&buf[..len as usize]),
        Err(_) => String::new(),
    };
    let (mut created, mut exited, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: four FILETIMEs owned here that the call fills.
    let since = unsafe { GetProcessTimes(h, &mut created, &mut exited, &mut kernel, &mut user) }.ok().map(|()| {
        let t = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
        // 100 ns since 1601 to ms since 1970.
        (t / 10_000).saturating_sub(11_644_473_600_000)
    });
    let (cmd, cwd) = if readable { params(h) } else { Default::default() };
    // SAFETY: the handle came from OpenProcess above and is closed once.
    let _ = unsafe { CloseHandle(h) };
    Proc { path, since, cmd, cwd }
}

/// A process's command line and working folder, from its parameters block (its PEB's
/// ProcessParameters, the 64-bit one, which a 32-bit process has too). Empty where it fails.
#[cfg(all(windows, target_pointer_width = "64"))]
fn params(h: windows::Win32::Foundation::HANDLE) -> (String, String) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Diagnostics::Debug::ReadProcessMemory;
    use windows::Win32::System::Threading::PROCESS_BASIC_INFORMATION;
    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtQueryInformationProcess(h: HANDLE, class: u32, info: *mut c_void, len: u32, ret: *mut u32) -> i32;
    }
    /// Reads a T at `at` in the process.
    fn read<T: Default>(h: HANDLE, at: usize) -> Option<T> {
        let mut v = T::default();
        // SAFETY: `v` is a T owned here; the call writes at most size_of::<T>() bytes into it.
        unsafe { ReadProcessMemory(h, at as *const c_void, (&raw mut v).cast(), std::mem::size_of::<T>(), None) }.ok()?;
        Some(v)
    }
    /// A UNICODE_STRING at `at`: its length in bytes, then (8 bytes on) where its text is.
    fn text(h: HANDLE, at: usize) -> String {
        let (Some(len), Some(ptr)) = (read::<u16>(h, at), read::<usize>(h, at + 8)) else { return String::new() };
        if len == 0 || ptr == 0 {
            return String::new();
        }
        let mut buf = vec![0u16; usize::from(len.min(8192)) / 2];
        // SAFETY: `buf` is owned here and the call writes at most its size in bytes.
        let ok = unsafe { ReadProcessMemory(h, ptr as *const c_void, buf.as_mut_ptr().cast(), buf.len() * 2, None) }.is_ok();
        if ok { String::from_utf16_lossy(&buf) } else { String::new() }
    }
    let mut info = PROCESS_BASIC_INFORMATION::default();
    // SAFETY: class 0 (ProcessBasicInformation) fills a PROCESS_BASIC_INFORMATION, `info` here.
    let status = unsafe { NtQueryInformationProcess(h, 0, (&raw mut info).cast(), std::mem::size_of::<PROCESS_BASIC_INFORMATION>() as u32, std::ptr::null_mut()) };
    if status < 0 || info.PebBaseAddress.is_null() {
        return Default::default();
    }
    // PEB.ProcessParameters is at 0x20; in it, CurrentDirectory.DosPath at 0x38, CommandLine at 0x70.
    let Some(p) = read::<usize>(h, info.PebBaseAddress as usize + 0x20).filter(|p| *p != 0) else { return Default::default() };
    let cwd = text(h, p + 0x38);
    (text(h, p + 0x70), cwd.trim_end_matches('\\').to_string())
}

#[cfg(all(windows, not(target_pointer_width = "64")))]
fn params(_h: windows::Win32::Foundation::HANDLE) -> (String, String) {
    Default::default()
}

/// Stops process `pid`, only one that holds a listening port now and is not Glyx itself or
/// Windows' own. Windows refuses another user's process without admin rights, which Glyx lacks.
#[cfg(windows)]
pub fn kill(pid: u32) -> Result<(), String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    if pid == std::process::id() {
        return Err("that is Glyx itself".into());
    }
    let Some(p) = ports().into_iter().find(|p| p.pid == pid) else { return Err("no process with that id holds a port now".into()) };
    if p.process.is_empty() || p.path.to_ascii_lowercase().starts_with(r"c:\windows\") {
        return Err(format!("{} is part of Windows", if p.process.is_empty() { "it" } else { &p.process }));
    }
    // SAFETY: OpenProcess takes plain values; the handle is closed below.
    let h = unsafe { OpenProcess(PROCESS_TERMINATE, false, pid) }.map_err(|e| e.message())?;
    // SAFETY: a handle opened with PROCESS_TERMINATE just above.
    let done = unsafe { TerminateProcess(h, 1) }.map_err(|e| e.message());
    // SAFETY: the handle came from OpenProcess above and is closed once.
    let _ = unsafe { CloseHandle(h) };
    done
}

#[cfg(not(windows))]
pub fn kill(_pid: u32) -> Result<(), String> {
    Err("not on this system".into())
}

/// The makers of the devices most homes have, by the first three bytes of the MAC. A full list is
/// over 1 MB; the rest are shown without one (§4.3).
const OUI: &[(&str, &str)] = &[
    ("00:11:32", "Synology"), ("00:1B:21", "Intel"), ("3C:7C:3F", "ASUS"), ("04:D9:F5", "ASUS"), ("F0:2F:74", "ASUS"),
    ("50:C7:BF", "TP-Link"), ("98:DA:C4", "TP-Link"), ("C0:06:C3", "TP-Link"), ("60:32:B1", "TP-Link"), ("E4:C3:2A", "TP-Link"),
    ("B0:BE:76", "TP-Link"), ("D8:07:B6", "TP-Link"), ("F4:F2:6D", "TP-Link"), ("00:1D:0F", "TP-Link"),
    ("44:D9:E7", "Ubiquiti"), ("F0:9F:C2", "Ubiquiti"), ("24:5A:4C", "Ubiquiti"), ("78:8A:20", "Ubiquiti"),
    ("B8:27:EB", "Raspberry Pi"), ("DC:A6:32", "Raspberry Pi"), ("E4:5F:01", "Raspberry Pi"), ("D8:3A:DD", "Raspberry Pi"),
    ("F0:18:98", "Apple"), ("A4:83:E7", "Apple"), ("3C:22:FB", "Apple"), ("BC:D0:74", "Apple"), ("8C:85:90", "Apple"),
    ("AC:BC:32", "Apple"), ("F4:0F:24", "Apple"), ("14:7D:DA", "Apple"),
    ("8C:79:F5", "Samsung"), ("F8:04:2E", "Samsung"), ("5C:49:7D", "Samsung"), ("A0:CB:FD", "Samsung"), ("84:25:19", "Samsung"),
    ("64:09:80", "Xiaomi"), ("28:6C:07", "Xiaomi"), ("78:11:DC", "Xiaomi"), ("50:EC:50", "Xiaomi"), ("7C:49:EB", "Xiaomi"),
    ("00:E0:4C", "Realtek"), ("52:54:00", "QEMU"), ("00:15:5D", "Hyper-V"), ("08:00:27", "VirtualBox"), ("00:0C:29", "VMware"),
    ("00:50:56", "VMware"), ("18:31:BF", "ASUS"), ("FC:EC:DA", "Ubiquiti"), ("E8:48:B8", "TP-Link"), ("00:1A:11", "Google"),
    ("F4:F5:D8", "Google"), ("3C:5A:B4", "Google"), ("44:07:0B", "Google"), ("18:B4:30", "Nest"), ("00:17:88", "Philips Hue"),
    ("EC:FA:BC", "Espressif"), ("24:0A:C4", "Espressif"), ("30:AE:A4", "Espressif"), ("84:F3:EB", "Espressif"), ("A4:CF:12", "Espressif"),
    ("00:04:4B", "NVIDIA"), ("48:B0:2D", "NVIDIA"), ("9C:5C:8E", "ASUS"), ("D8:BB:C1", "Micro-Star"), ("00:D8:61", "Micro-Star"),
    ("70:85:C2", "ASRock"), ("C8:7F:54", "ASUS"), ("A8:5E:45", "ASUS"), ("2C:F0:5D", "Micro-Star"), ("34:97:F6", "ASUS"),
    ("00:24:D4", "Freebox"), ("00:25:9C", "Cisco"), ("00:1E:58", "D-Link"), ("1C:7E:E5", "D-Link"), ("C8:D3:A3", "D-Link"),
    ("00:90:A9", "Western Digital"), ("00:08:9B", "QNAP"), ("24:5E:BE", "QNAP"), ("00:1F:33", "Netgear"), ("A0:40:A0", "Netgear"),
    ("9C:3D:CF", "Netgear"), ("2C:30:33", "Netgear"), ("10:7B:44", "ASUS"), ("C4:41:1E", "Belkin"), ("94:10:3E", "Belkin"),
    ("48:8F:5A", "Routerboard"), ("CC:2D:E0", "Routerboard"), ("6C:3B:6B", "Routerboard"), ("00:0E:C6", "ASIX"),
    ("70:4F:57", "TP-Link"), ("AC:84:C6", "TP-Link"), ("30:B5:C2", "TP-Link"), ("5C:E9:31", "TP-Link"), ("1C:3B:F3", "TP-Link"),
    ("00:23:CD", "TP-Link"), ("E8:DE:27", "TP-Link"), ("8C:A6:DF", "TP-Link"), ("C4:6E:1F", "TP-Link"), ("00:31:92", "TP-Link"),
    ("34:60:F9", "TP-Link"), ("5C:A6:E6", "TP-Link"), ("A8:42:A1", "TP-Link"), ("D4:6E:0E", "TP-Link"), ("E0:28:6D", "AVM"),
    ("38:10:D5", "AVM"), ("3C:A6:2F", "AVM"), ("44:4E:6D", "AVM"), ("2C:91:AB", "AVM"),
];

pub fn vendor(mac: &str) -> Option<&'static str> {
    let prefix = mac.get(..8)?;
    OUI.iter().find(|(p, _)| p.eq_ignore_ascii_case(prefix)).map(|(_, v)| *v)
}

/// A MAC whose first byte has its second-lowest bit set is made up by the device (phones change
/// it for each network): no maker to say.
pub fn random_mac(mac: &str) -> bool {
    u8::from_str_radix(mac.get(..2).unwrap_or("00"), 16).is_ok_and(|b| b & 0x02 != 0)
}

/// The devices of the ARP table on the interface of `own` (its /24), the router and this computer
/// marked; no multicast or broadcast, nothing marked invalid.
#[cfg(windows)]
pub fn devices(own: Option<Ipv4Addr>, router: Option<Ipv4Addr>) -> Vec<Device> {
    use windows::Win32::NetworkManagement::IpHelper::{GetIpNetTable, MIB_IPNETROW_LH};
    let mut size = 0u32;
    // SAFETY: a first call with no buffer only writes the size needed.
    unsafe { GetIpNetTable(None, &mut size, true) };
    let mut buf = vec![0u8; size as usize + 1024];
    let mut len = buf.len() as u32;
    // SAFETY: `buf` is `len` bytes owned here; the call writes at most `len` bytes.
    if unsafe { GetIpNetTable(Some(buf.as_mut_ptr().cast()), &mut len, true) } != 0 || buf.len() < 4 {
        return Vec::new();
    }
    let n = u32::from_ne_bytes(buf[..4].try_into().unwrap_or_default()) as usize;
    let row = std::mem::size_of::<MIB_IPNETROW_LH>();
    let same_net = |ip: Ipv4Addr| own.is_none_or(|o| o.octets()[..3] == ip.octets()[..3]);
    let mut out: BTreeMap<u32, Device> = BTreeMap::new();
    for i in 0..n {
        let at = 4 + i * row;
        if at + row > buf.len() {
            break;
        }
        // SAFETY: a whole MIB_IPNETROW_LH written by the call, read unaligned.
        let r = unsafe { std::ptr::read_unaligned(buf.as_ptr().add(at).cast::<MIB_IPNETROW_LH>()) };
        // SAFETY: both members of the union are a u32.
        let kind = unsafe { r.Anonymous.dwType };
        let ip = Ipv4Addr::from(r.dwAddr.to_ne_bytes());
        let bytes = &r.bPhysAddr[..(r.dwPhysAddrLen as usize).min(8)];
        // 2: invalid; a zero or broadcast MAC is no device.
        if kind == 2 || bytes.len() != 6 || bytes.iter().all(|b| *b == 0) || bytes.iter().all(|b| *b == 0xFF) {
            continue;
        }
        if ip.is_multicast() || ip.is_broadcast() || ip.octets()[3] == 255 || ip.octets()[3] == 0 || !same_net(ip) {
            continue;
        }
        let mac = bytes.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":");
        let role = if Some(ip) == router { Some("router") } else { None };
        out.insert(u32::from(ip), Device { vendor: if random_mac(&mac) { None } else { vendor(&mac) }, ip: ip.to_string(), mac, role, name: None });
    }
    if let Some(o) = own {
        out.entry(u32::from(o)).or_insert(Device { ip: o.to_string(), mac: String::new(), role: None, vendor: None, name: None }).role = Some("self");
    }
    out.into_values().collect()
}

#[cfg(not(windows))]
pub fn devices(_own: Option<Ipv4Addr>, _router: Option<Ipv4Addr>) -> Vec<Device> {
    Vec::new()
}

/// The DNS names of the devices, a reverse lookup each through Windows (the router's DNS names the
/// devices it gave an address to; Windows also asks NetBIOS), all at once, waiting 3 s at most;
/// what was found, or found to have none, is kept 10 minutes. Only on the screen's Home network.
pub fn name_devices(list: &mut [Device]) {
    use std::collections::HashMap;
    use std::sync::{mpsc, Mutex, OnceLock};
    use std::time::{Duration, Instant};
    /// By "ip/mac": the name found (or none) and when.
    type Names = HashMap<String, (Option<String>, Instant)>;
    static CACHE: OnceLock<Mutex<Names>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    const KEEP: Duration = Duration::from_secs(600);
    let key = |d: &Device| format!("{}/{}", d.ip, d.mac);
    let mut ask = Vec::new();
    {
        let mut c = cache.lock().unwrap();
        c.retain(|_, (_, at)| at.elapsed() < KEEP);
        for d in list.iter_mut() {
            match c.get(&key(d)) {
                Some((name, _)) => d.name.clone_from(name),
                None if d.role != Some("self") => ask.push((key(d), d.ip.clone())),
                None => {}
            }
        }
    }
    if ask.is_empty() {
        return;
    }
    let (tx, rx) = mpsc::channel();
    for (k, ip) in ask.clone() {
        let tx = tx.clone();
        // A lookup cannot be cut short: one that takes longer ends on its own and is dropped.
        let _ = std::thread::Builder::new().name("glyx-netname".into()).spawn(move || {
            let _ = tx.send((k, reverse(&ip)));
        });
    }
    drop(tx);
    let end = Instant::now() + Duration::from_secs(3);
    let mut found: HashMap<String, Option<String>> = HashMap::new();
    while found.len() < ask.len() {
        let Some(left) = end.checked_duration_since(Instant::now()) else { break };
        match rx.recv_timeout(left) {
            Ok((k, name)) => drop(found.insert(k, name)),
            Err(_) => break,
        }
    }
    let mut c = cache.lock().unwrap();
    for (k, name) in &found {
        c.insert(k.clone(), (name.clone(), Instant::now()));
    }
    for d in list.iter_mut() {
        if let Some(name) = found.get(&key(d)) {
            d.name.clone_from(name);
        }
    }
}

/// The whole name of `ip` in DNS (or NetBIOS), "nas.lan"; none when it is the address again.
#[cfg(windows)]
pub(super) fn reverse_full(ip: &str) -> Option<String> {
    use windows::Win32::Networking::WinSock::{GetNameInfoW, AF_INET, NI_NAMEREQD, SOCKADDR, SOCKADDR_IN};
    let addr: Ipv4Addr = ip.parse().ok()?;
    let mut sa = SOCKADDR_IN { sin_family: AF_INET, ..Default::default() };
    sa.sin_addr.S_un.S_addr = u32::from_ne_bytes(addr.octets());
    let mut host = [0u16; 256];
    // SAFETY: `sa` is a whole SOCKADDR_IN owned here, its size given; `host` is owned here and the
    // call writes at most its length. WSAStartup is done by the std sockets Glyx already opened.
    let err = unsafe { GetNameInfoW((&raw const sa).cast::<SOCKADDR>(), windows::Win32::Networking::WinSock::socklen_t(std::mem::size_of::<SOCKADDR_IN>() as i32), Some(&mut host), None, NI_NAMEREQD as i32) };
    if err != 0 {
        return None;
    }
    let end = host.iter().position(|c| *c == 0).unwrap_or(host.len());
    let name = String::from_utf16_lossy(&host[..end]).trim().to_string();
    (!name.is_empty() && name != ip && name.parse::<Ipv4Addr>().is_err()).then_some(name)
}

#[cfg(not(windows))]
pub(super) fn reverse_full(_ip: &str) -> Option<String> {
    None
}

/// The name of `ip` in DNS (or NetBIOS), its first label ("nas" of "nas.lan"); none when it is
/// the address again.
pub(super) fn reverse(ip: &str) -> Option<String> {
    let name = reverse_full(ip)?;
    let first = name.split('.').next().unwrap_or("").trim().to_string();
    (!first.is_empty() && first.parse::<u8>().is_err()).then_some(first)
}

/// One echo to every address of `own`'s /24 but its own, 32 at a time, so the ARP table learns
/// who answers: at most 254 small packets, only when the user asks (§4.3).
pub fn sweep(own: Ipv4Addr) {
    let [a, b, c, me] = own.octets();
    let hosts: Vec<Ipv4Addr> = (1..=254u8).filter(|d| *d != me).map(|d| Ipv4Addr::new(a, b, c, d)).collect();
    for chunk in hosts.chunks(32) {
        std::thread::scope(|s| {
            for ip in chunk {
                s.spawn(move || super::probe::icmp(*ip, 400));
            }
        });
    }
}
