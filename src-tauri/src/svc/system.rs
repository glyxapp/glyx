//! Machine metrics (DESIGN.md §2.1 "Probe").

use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde_json::{json, Value};
use sysinfo::{DiskRefreshKind, Disks, Networks, System};

pub struct SystemProbe {
    sys: Mutex<System>,
    cores: Option<usize>,
    /// Read once: refreshing the frequency on every snapshot corrupted the usage reading
    /// (sysinfo then reported 100% while Windows counters showed about 5%).
    mhz: Option<u64>,
    /// The network adapters and when they were read, for the bytes per second since then.
    nets: Mutex<(Networks, Instant)>,
    /// The volumes and when they were listed. A sample reads only their free space; the list
    /// itself (a drive plugged in or out) is read again every DISKS_LIST_SECS.
    disks: Mutex<(Disks, Instant)>,
}

/// How often the list of volumes is read again. Listing walks every volume of the machine, which
/// costs far more than the free space of the ones known, and a sample is taken every few seconds.
const DISKS_LIST_SECS: u64 = 60;

/// The probe, built on a thread of its own once a widget that reads the system is on the
/// dashboard (`warm`): setting up the CPU counters (PDH) and the adapter list takes 0.5 to
/// 1.5 s, which the window once waited for at start, and which a dashboard with no such widget
/// need not spend at all, nor keep the counters' handles for. A reading asked before it is
/// ready waits for it (get), never builds a second one.
#[derive(Clone, Default)]
pub struct LazyProbe(Arc<OnceLock<SystemProbe>>, Arc<std::sync::atomic::AtomicBool>);

impl LazyProbe {
    /// Starts building the probe in the background; get() has it once that is done.
    #[cfg(test)]
    pub fn start() -> Self {
        let lazy = Self::default();
        lazy.warm();
        lazy
    }

    /// Builds the probe in the background, the first time it is asked to: called at every load
    /// of the config that has a widget with the `system` permission (state.rs).
    pub fn warm(&self) {
        if self.1.swap(true, std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        let warm = self.clone();
        let spawned = std::thread::Builder::new().name("system-probe".into()).spawn(move || {
            let at = Instant::now();
            warm.get();
            log::info!("system probe ready in {} ms", at.elapsed().as_millis());
        });
        if let Err(e) = spawned {
            // get() builds it on the first reading instead.
            log::warn!("cannot start the system probe thread: {e}");
        }
    }

    /// The probe, built here if no one has yet. Building it waits out sysinfo's shortest CPU
    /// interval after the prime, so the first reading is a real delta, as it was when the probe
    /// was made at start and first read seconds later.
    pub fn get(&self) -> &SystemProbe {
        self.0.get_or_init(|| {
            let p = SystemProbe::new();
            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
            p
        })
    }

    /// The probe if it is built, without waiting: callers on the async runtime or under a lock
    /// check this first and wait for get() on a blocking thread, outside the lock (bridge.rs probe).
    pub fn ready(&self) -> Option<&SystemProbe> {
        self.0.get()
    }
}

/// Adapters that only carry traffic another one carries too, or none: counting them would show
/// a download twice (a Hyper-V or WSL switch forwards what the Wi-Fi receives).
fn virtual_adapter(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["loopback", "vethernet", "hyper-v", "virtualbox", "vmware", "wsl", "isatap", "teredo", "pseudo", "npcap", "tap-", "wan miniport", "kernel debug"].iter().any(|v| n.contains(v))
}

/// What sysinfo builds: since 0.40 each of its types answers `Err(Unsupported)` on a system it
/// does not support, and only there (its migration guide). Glyx is built for Windows, which it
/// supports, so an error here is a build for a wrong target, not something a machine does.
fn built<T>(r: Result<T, sysinfo::Error>) -> T {
    r.expect("sysinfo supports the system Glyx is built for")
}

impl SystemProbe {
    pub fn new() -> Self {
        let mut freq = built(System::new());
        freq.refresh_cpu_frequency();
        let mhz = freq.cpus().first().map(|c| c.frequency()).filter(|f| *f > 0);
        let mut sys = built(System::new());
        // CPU usage is a delta between two refreshes; prime it so the first reading is real.
        sys.refresh_cpu_usage();
        Self {
            sys: Mutex::new(sys),
            cores: System::physical_core_count().ok(),
            mhz,
            nets: Mutex::new((built(Networks::new_with_refreshed_list()), Instant::now())),
            disks: Mutex::new((built(Disks::new_with_refreshed_list_specifics(Self::disk_space())), Instant::now())),
        }
    }

    /// Of a volume, only its size and free space: not its kind or I/O counters, which open the device.
    fn disk_space() -> DiskRefreshKind {
        DiskRefreshKind::nothing().with_storage()
    }

    pub fn snapshot(&self) -> Value {
        let mut sys = self.sys.lock().unwrap();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let mut listed = self.disks.lock().unwrap();
        if listed.1.elapsed().as_secs() >= DISKS_LIST_SECS {
            listed.0.refresh_specifics(true, Self::disk_space());
            listed.1 = Instant::now();
        } else {
            for d in listed.0.iter_mut() {
                d.refresh_specifics(Self::disk_space());
            }
        }
        let disks: Vec<Value> = listed
            .0
            .iter()
            .filter(|d| d.total_space() > 0)
            .map(|d| {
                json!({
                    "name": d.name().to_string_lossy(),
                    "mount": d.mount_point().to_string_lossy(),
                    "total": d.total_space(),
                    "available": d.available_space(),
                })
            })
            .collect();
        json!({
            "cpu": sys.global_cpu_usage(),
            "cpuThreads": sys.cpus().len(),
            "cpuCores": self.cores,
            // MHz as Windows reports it, close to the base clock rather than the live boost.
            "cpuMhz": self.mhz,
            "memUsed": sys.used_memory(),
            "memTotal": sys.total_memory(),
            "disks": disks,
            "uptime": System::uptime().unwrap_or_default(),
            "net": self.network(),
            "battery": battery(),
        })
    }

    /// Bytes per second down (`rx`) and up (`tx`) since the last reading, summed over the
    /// adapters that are not virtual, with their totals since Windows started; `iface` and `ip`
    /// are of the busiest of them, and `ifaces` lists each with its addresses.
    fn network(&self) -> Value {
        let mut nets = self.nets.lock().unwrap();
        let (list, at) = &mut *nets;
        let secs = at.elapsed().as_secs_f64().max(0.001);
        list.refresh(true);
        *at = Instant::now();
        let mut ifaces: Vec<Value> = Vec::new();
        let (mut rx, mut tx, mut rx_total, mut tx_total) = (0.0, 0.0, 0u64, 0u64);
        let mut busiest: Option<(u64, String, String)> = None;
        // Since sysinfo 0.40 an adapter's name is an OsString: Windows names are text.
        let mut adapters: Vec<(String, &sysinfo::NetworkData)> = list.iter().map(|(n, d)| (n.to_string_lossy().into_owned(), d)).collect();
        adapters.sort_by(|a, b| a.0.cmp(&b.0));
        for (name, d) in adapters {
            if virtual_adapter(&name) || d.total_received() + d.total_transmitted() == 0 {
                continue;
            }
            let ips: Vec<String> = d.ip_networks().iter().map(|n| n.addr.to_string()).filter(|a| !a.starts_with("fe80") && !a.starts_with("169.254.")).collect();
            // A filter driver bound to an adapter ("Ethernet-QoS Packet Scheduler-0000") repeats
            // its counts and has no address of its own; nor has an adapter that is not connected.
            if ips.is_empty() {
                continue;
            }
            let (r, t) = (d.received() as f64 / secs, d.transmitted() as f64 / secs);
            rx += r;
            tx += t;
            rx_total += d.total_received();
            tx_total += d.total_transmitted();
            let v4 = ips.iter().find(|a| a.contains('.')).or(ips.first()).cloned().unwrap_or_default();
            let traffic = d.total_received() + d.total_transmitted();
            if busiest.as_ref().is_none_or(|(b, _, _)| traffic > *b) {
                busiest = Some((traffic, name.clone(), v4));
            }
            ifaces.push(json!({ "name": name, "rx": r.round(), "tx": t.round(), "rxTotal": d.total_received(), "txTotal": d.total_transmitted(), "ips": ips }));
        }
        let (iface, ip) = busiest.map_or((Value::Null, Value::Null), |(_, n, ip)| (json!(n), if ip.is_empty() { Value::Null } else { json!(ip) }));
        json!({ "rx": rx.round(), "tx": tx.round(), "rxTotal": rx_total, "txTotal": tx_total, "iface": iface, "ip": ip, "ifaces": ifaces })
    }
}

/// The battery as Windows reports it (GetSystemPowerStatus), or null on a machine with none.
#[cfg(windows)]
fn battery() -> Value {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s = SYSTEM_POWER_STATUS::default();
    // SAFETY: the call fills the struct it is given, a whole one on the stack.
    if unsafe { GetSystemPowerStatus(&mut s) }.is_err() {
        return Value::Null;
    }
    // 128: no system battery; 255: the status is unknown.
    if s.BatteryFlag & 128 != 0 || (s.BatteryFlag == 255 && s.BatteryLifePercent == 255) {
        return Value::Null;
    }
    json!({
        "percent": (s.BatteryLifePercent <= 100).then_some(s.BatteryLifePercent),
        "plugged": match s.ACLineStatus { 0 => json!(false), 1 => json!(true), _ => Value::Null },
        "charging": s.BatteryFlag != 255 && s.BatteryFlag & 8 != 0,
        // Seconds left on battery; Windows knows it only unplugged, and not right after.
        "secondsLeft": (s.BatteryLifeTime != u32::MAX).then_some(s.BatteryLifeTime),
        "saver": s.SystemStatusFlag == 1,
    })
}

#[cfg(not(windows))]
fn battery() -> Value {
    Value::Null
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn virtual_adapters() {
        for n in ["Loopback Pseudo-Interface 1", "vEthernet (WSL (Hyper-V firewall))", "VirtualBox Host-Only Network", "VMware Network Adapter VMnet8"] {
            assert!(virtual_adapter(n), "{n}");
        }
        for n in ["Wi-Fi", "Ethernet", "Ethernet 2", "Bluetooth Network Connection"] {
            assert!(!virtual_adapter(n), "{n}");
        }
    }

    #[test]
    fn lazy_probe_is_built_once() {
        let lazy = LazyProbe::start();
        // A reading during warm-up waits for the probe the thread builds rather than making one.
        let (a, b) = (lazy.get() as *const SystemProbe, lazy.clone().get() as *const SystemProbe);
        assert_eq!(a, b);
        let s = lazy.get().snapshot();
        assert!(s["cpu"].is_number() && s["memTotal"].as_u64().unwrap_or(0) > 0);
        assert_eq!(lazy.ready().map(|p| p as *const SystemProbe), Some(a));
    }

    #[test]
    fn ready_does_not_wait_or_build() {
        // No thread started: ready() must say "not yet" at once rather than build the probe
        // (bridge.rs waits for it off the async workers and outside Provided's lock).
        let lazy = LazyProbe::default();
        let at = Instant::now();
        assert!(lazy.ready().is_none());
        assert!(at.elapsed() < sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        assert!(lazy.ready().is_none(), "ready() built the probe");
        lazy.get();
        assert!(lazy.ready().is_some());
    }

    #[test]
    fn snapshot_has_network_and_battery() {
        let p = SystemProbe::new();
        let s = p.snapshot();
        assert!(s["net"]["rx"].is_number() && s["net"]["ifaces"].is_array());
        assert!(s["battery"].is_null() || s["battery"]["charging"].is_boolean());
    }
}
