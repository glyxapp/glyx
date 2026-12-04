//! The link the computer goes out by, read when the app asks (docs/network-app.md §3.6): Wi-Fi
//! or a cable, the adapter's name, the speed it linked at, and on Wi-Fi the network's name, the
//! signal and the band. Nothing is sent: Windows already knows all of it.

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Link {
    /// "wifi", "ethernet" or "other" (a VPN, a phone over USB).
    pub kind: &'static str,
    /// The adapter's name in Windows ("Wi-Fi", "Ethernet 2").
    pub name: String,
    /// The speed it linked at, Mbps, down and up (Wi-Fi's changes with the signal).
    pub down: Option<u64>,
    pub up: Option<u64>,
    /// Wi-Fi only: the network's name (none when Windows keeps it from apps without location
    /// access), the signal 0 to 100, and the band in GHz ("2.4", "5", "6").
    pub ssid: Option<String>,
    pub signal: Option<u32>,
    pub band: Option<&'static str>,
}

/// The adapter of the default route, or none off the network.
#[cfg(windows)]
pub fn link() -> Option<Link> {
    use windows::Win32::NetworkManagement::IpHelper::{GetBestInterface, GetIfEntry2, MIB_IF_ROW2};
    let mut index = 0u32;
    let to = u32::from_ne_bytes([8, 8, 8, 8]);
    // SAFETY: `index` is a u32 owned here that the call fills.
    if unsafe { GetBestInterface(to, &mut index) } != 0 {
        return None;
    }
    let mut row = MIB_IF_ROW2 { InterfaceIndex: index, ..Default::default() };
    // SAFETY: `row` is a MIB_IF_ROW2 owned here, its index set, that the call fills.
    if unsafe { GetIfEntry2(&mut row) }.is_err() {
        return None;
    }
    let end = row.Alias.iter().position(|c| *c == 0).unwrap_or(row.Alias.len());
    let name = String::from_utf16_lossy(&row.Alias[..end]);
    // IF_TYPE_IEEE80211 and IF_TYPE_ETHERNET_CSMACD.
    let kind = match row.Type {
        71 => "wifi",
        6 => "ethernet",
        _ => "other",
    };
    let mbps = |bps: u64| (bps > 0 && bps != u64::MAX).then_some(bps / 1_000_000);
    let mut l = Link { kind, name, down: mbps(row.ReceiveLinkSpeed), up: mbps(row.TransmitLinkSpeed), ..Default::default() };
    if kind == "wifi" {
        wifi(&row.InterfaceGuid, &mut l);
    }
    Some(l)
}

/// The Wi-Fi network of interface `guid`: its name, the signal and the band (wlanapi).
#[cfg(windows)]
fn wifi(guid: &windows_core::GUID, l: &mut Link) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WiFi::{wlan_intf_opcode_channel_number, wlan_intf_opcode_current_connection, WlanCloseHandle, WlanFreeMemory, WlanOpenHandle, WlanQueryInterface, WLAN_CONNECTION_ATTRIBUTES};
    let mut version = 0u32;
    let mut h = HANDLE::default();
    // SAFETY: version 2 of the API; `version` and `h` are owned here and filled by the call.
    if unsafe { WlanOpenHandle(2, None, &mut version, &mut h) } != 0 {
        return;
    }
    let mut size = 0u32;
    let mut data: *mut c_void = std::ptr::null_mut();
    // SAFETY: the handle is open; the call allocates `data` (freed below) and sets `size`.
    if unsafe { WlanQueryInterface(h, guid, wlan_intf_opcode_current_connection, None, &mut size, &mut data, None) } == 0 && !data.is_null() {
        if size as usize >= std::mem::size_of::<WLAN_CONNECTION_ATTRIBUTES>() {
            // SAFETY: the call returned a WLAN_CONNECTION_ATTRIBUTES of `size` bytes at `data`.
            let a = unsafe { &*data.cast::<WLAN_CONNECTION_ATTRIBUTES>() };
            let assoc = &a.wlanAssociationAttributes;
            let n = (assoc.dot11Ssid.uSSIDLength as usize).min(assoc.dot11Ssid.ucSSID.len());
            let ssid = String::from_utf8_lossy(&assoc.dot11Ssid.ucSSID[..n]).into_owned();
            l.ssid = (!ssid.is_empty()).then_some(ssid);
            l.signal = Some(assoc.wlanSignalQuality.min(100));
            // Kbps; the link speed the adapter reported may lag behind.
            if assoc.ulRxRate > 0 {
                l.down = Some(u64::from(assoc.ulRxRate) / 1000);
            }
            if assoc.ulTxRate > 0 {
                l.up = Some(u64::from(assoc.ulTxRate) / 1000);
            }
        }
        // SAFETY: memory the call above allocated, freed once.
        unsafe { WlanFreeMemory(data) };
    }
    let mut data: *mut c_void = std::ptr::null_mut();
    // SAFETY: as above, a u32 this time.
    if unsafe { WlanQueryInterface(h, guid, wlan_intf_opcode_channel_number, None, &mut size, &mut data, None) } == 0 && !data.is_null() {
        // SAFETY: the call returned a u32 at `data`.
        l.band = band(unsafe { *data.cast::<u32>() });
        // SAFETY: memory the call above allocated, freed once.
        unsafe { WlanFreeMemory(data) };
    }
    // SAFETY: the handle opened above, closed once.
    unsafe { WlanCloseHandle(h, None) };
}

/// The band of a Wi-Fi channel: 1 to 14 are 2.4 GHz, 32 to 177 are 5 GHz. 6 GHz shares numbers
/// with both and is told as 5.
pub fn band(channel: u32) -> Option<&'static str> {
    match channel {
        1..=14 => Some("2.4"),
        32..=177 => Some("5"),
        _ => None,
    }
}

#[cfg(not(windows))]
pub fn link() -> Option<Link> {
    None
}
