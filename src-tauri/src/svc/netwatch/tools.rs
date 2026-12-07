//! The Network app's everyday tools (docs/network-app.md §5.4), each only when the user clicks:
//! the adapter the computer goes out by as Windows has it set (address, mask, router, DNS
//! servers, MAC, DHCP or fixed), the address the Internet sees (one request to Cloudflare), and
//! emptying Windows' DNS cache.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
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

#[cfg(test)]
mod tests {
    use super::*;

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
        flush_dns().expect("ipconfig /flushdns");
    }

    #[test]
    fn the_public_address_is_read_from_cloudflares_answer() {
        let v = public_of(&json!({ "clientIp": "113.161.1.2", "asOrganization": "Viettel Group", "city": "Hanoi", "country": "VN", "colo": "HKG" })).unwrap();
        assert_eq!(v, json!({ "ip": "113.161.1.2", "isp": "Viettel Group", "city": "Hanoi", "country": "VN" }));
        assert_eq!(public_of(&json!({ "clientIp": "not an ip" })), None);
        assert_eq!(public_of(&json!({})), None);
    }
}
