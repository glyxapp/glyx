//! The readings themselves, from Windows: the route out and its router (GetBestRoute), an ICMP
//! echo (IcmpSendEcho, no admin needed), the time of a TCP handshake closed at once with a reset,
//! whether the connection costs by the byte, and whether Windows saves battery.

use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::time::{Duration, Instant};

use super::track::Probe;

/// A reading's wait for a mark, so a reading of three marks never takes more than a few seconds.
pub const ICMP_WAIT_MS: u32 = 1000;
pub const TCP_WAIT: Duration = Duration::from_millis(1500);

/// The route out: None with none (the computer is off the network); the router it goes through,
/// none when the route has none (a link of its own, some VPNs).
#[cfg(windows)]
pub fn route() -> Option<Option<Ipv4Addr>> {
    use windows::Win32::NetworkManagement::IpHelper::{GetBestRoute, MIB_IPFORWARDROW};
    let mut row = MIB_IPFORWARDROW::default();
    let to = u32::from_ne_bytes(Ipv4Addr::new(8, 8, 8, 8).octets());
    // SAFETY: `row` is a MIB_IPFORWARDROW owned here that GetBestRoute fills; nothing else is passed by pointer.
    let err = unsafe { GetBestRoute(to, None, &mut row) };
    if err != 0 {
        return None;
    }
    let hop = Ipv4Addr::from(row.dwForwardNextHop.to_ne_bytes());
    Some((!hop.is_unspecified()).then_some(hop))
}

#[cfg(not(windows))]
pub fn route() -> Option<Option<Ipv4Addr>> {
    None
}

/// One ICMP echo to `ip`, waiting `wait_ms` at most.
#[cfg(windows)]
pub fn icmp(ip: Ipv4Addr, wait_ms: u32) -> Probe {
    use windows::Win32::NetworkManagement::IpHelper::{IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY};
    // SAFETY: no arguments; the handle is checked by the wrapper and closed below.
    let Ok(handle) = (unsafe { IcmpCreateFile() }) else { return Probe::Lost };
    let data = [0x47u8; 32];
    // The reply, the data echoed back and room for an ICMP error, as the docs ask.
    let mut reply = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + data.len() + 8 + 16];
    // SAFETY: `data` and `reply` are buffers owned here, of the lengths given, alive for the call;
    // IcmpSendEcho writes no more than `reply.len()` bytes.
    let n = unsafe { IcmpSendEcho(handle, u32::from_ne_bytes(ip.octets()), data.as_ptr().cast(), data.len() as u16, None, reply.as_mut_ptr().cast(), reply.len() as u32, wait_ms) };
    let out = if n == 0 {
        Probe::Lost
    } else {
        // SAFETY: with n > 0 the buffer starts with an ICMP_ECHO_REPLY; read unaligned, the Vec's
        // alignment being a byte's.
        let r = unsafe { std::ptr::read_unaligned(reply.as_ptr().cast::<ICMP_ECHO_REPLY>()) };
        // IP_SUCCESS; anything else (unreachable, TTL expired) did not reach it.
        if r.Status == 0 { Probe::Ok(r.RoundTripTime) } else { Probe::Lost }
    };
    // SAFETY: the handle came from IcmpCreateFile above and is closed once.
    let _ = unsafe { IcmpCloseHandle(handle) };
    out
}

#[cfg(not(windows))]
pub fn icmp(_ip: Ipv4Addr, _wait_ms: u32) -> Probe {
    Probe::Lost
}

/// The time of a TCP handshake with `addr`, then a reset rather than a close: 4 packets in all,
/// no TLS, nothing sent.
pub fn tcp(addr: SocketAddr, wait: Duration) -> Probe {
    use socket2::{Domain, Protocol, Socket, Type};
    let Ok(sock) = Socket::new(Domain::for_address(addr), Type::STREAM, Some(Protocol::TCP)) else { return Probe::Lost };
    let start = Instant::now();
    let out = match sock.connect_timeout(&addr.into(), wait) {
        Ok(()) => Probe::Ok(start.elapsed().as_millis().min(u128::from(u32::MAX)) as u32),
        Err(_) => Probe::Lost,
    };
    let _ = sock.set_linger(Some(Duration::ZERO));
    out
}

/// A host's first IPv4 address, else its first (DNS through Windows, blocking).
pub fn resolve(host: &str, port: u16) -> Option<SocketAddr> {
    let addrs: Vec<SocketAddr> = (host, port).to_socket_addrs().ok()?.collect();
    addrs.iter().find(|a| a.is_ipv4()).or(addrs.first()).copied()
}

/// Whether the connection costs by the byte (a phone's hotspot, a capped plan), and whether
/// Windows saves battery: readings are sparser then (§3.5).
#[cfg(windows)]
pub fn thrifty() -> (bool, bool) {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let metered = NetworkInformation::GetInternetConnectionProfile()
        .and_then(|p| p.GetConnectionCost())
        .and_then(|c| c.NetworkCostType())
        .is_ok_and(|t| t != NetworkCostType::Unrestricted && t != NetworkCostType::Unknown);
    let mut power = SYSTEM_POWER_STATUS::default();
    // SAFETY: `power` is a SYSTEM_POWER_STATUS owned here that the call fills.
    let saver = unsafe { GetSystemPowerStatus(&mut power) }.is_ok() && power.SystemStatusFlag == 1;
    (metered, saver)
}

#[cfg(not(windows))]
pub fn thrifty() -> (bool, bool) {
    (false, false)
}
