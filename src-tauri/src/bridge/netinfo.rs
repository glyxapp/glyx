//! `netinfo.*`: the network watch (svc/netwatch, docs/network-app.md) for the Network app that
//! comes with Glyx (perm.rs `check_netinfo`). Asking starts the watch, unless the user turned it
//! off; `netinfo.setup` turns it on or off for good.

use super::call::Call;
use super::*;
use crate::svc::netwatch;

fn check(c: &Call<'_>) -> CallResult<()> {
    perm::check_netinfo(c.plugin, &c.state.paths.builtin_plugins)
}

/// `netinfo.status`: the three marks now, an outage going on, this week's, the pace of readings.
/// `{ live: true }` from the app's screen: readings every 10 s while it keeps asking.
pub async fn status(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let live = args.get("live").and_then(Value::as_bool).unwrap_or(false);
    let root = c.state.paths.data_root.clone();
    // The prefs file is read on the way: off the calling thread.
    blocking(move || {
        netwatch::ensure(&root);
        Ok(netwatch::watch().status(&root, live))
    })
    .await
}

/// `netinfo.history`: `{ days }` (1 to 30, 7 by default) of outages and hours.
pub async fn history(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let days = args.get("days").and_then(Value::as_u64).unwrap_or(7);
    let root = c.state.paths.data_root.clone();
    blocking(move || {
        netwatch::ensure(&root);
        Ok(netwatch::watch().history(days))
    })
    .await
}

/// `netinfo.setup`: `{ record }`, whether outages are recorded on this computer. Not from a
/// preview (a Widget lab card, draft options): it is the computer's, not the preview's.
pub async fn setup(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "the network watch is turned on or off in the Network app itself, not in a preview"));
    }
    let record = args.get("record").and_then(Value::as_bool).ok_or_else(|| CallError::bad_args("record: true or false"))?;
    let root = c.state.paths.data_root.clone();
    blocking(move || {
        netwatch::watch().setup(&root, record);
        Ok(netwatch::watch().status(&root, false))
    })
    .await
}

/// `netinfo.ports`: `{ devOnly? }`, the TCP ports this computer listens on, which process holds
/// each, whether the network reaches it; and this computer's address, for a link a phone opens.
pub async fn ports(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let dev_only = args.get("devOnly").and_then(Value::as_bool).unwrap_or(true);
    blocking(move || {
        let all = netwatch::lan::ports();
        let hidden = all.iter().filter(|p| p.system).count();
        let shown: Vec<_> = all.into_iter().filter(|p| !dev_only || !p.system).collect();
        Ok(json!({ "ports": shown, "hidden": if dev_only { hidden } else { 0 }, "ip": netwatch::lan::own_ip().map(|ip| ip.to_string()) }))
    })
    .await
}

/// `netinfo.kill`: `{ pid }`, stops a process that holds a port (never Glyx or Windows' own). The
/// page asks the user first (host.confirm); a preview never stops anything.
pub async fn kill(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "a preview stops no process"));
    }
    let pid = args.get("pid").and_then(Value::as_u64).and_then(|p| u32::try_from(p).ok()).ok_or_else(|| CallError::bad_args("pid: a process id"))?;
    blocking(move || netwatch::lan::kill(pid).map(|()| json!(true)).map_err(CallError::denied)).await
}

/// `netinfo.devices`: `{ scan?, names? }`, the devices of the local network in the ARP table; with
/// `scan`, the /24 is swept first (254 small echoes, a few seconds) so the table holds them all;
/// with `names`, each one's name in the network's DNS is looked up (kept 10 minutes).
pub async fn devices(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    let scan = args.get("scan").and_then(Value::as_bool).unwrap_or(false);
    let names = args.get("names").and_then(Value::as_bool).unwrap_or(false);
    blocking(move || {
        let own = netwatch::lan::own_ip();
        let router = netwatch::probe::route().flatten().or_else(|| netwatch::watch().router());
        if scan {
            if let Some(ip) = own {
                netwatch::lan::sweep(ip);
            }
        }
        let mut list = netwatch::lan::devices(own, router);
        if names {
            netwatch::lan::name_devices(&mut list);
        }
        Ok(json!({ "devices": list, "ip": own.map(|ip| ip.to_string()), "router": router.map(|ip| ip.to_string()), "scanned": scan }))
    })
    .await
}

/// `netinfo.speedtest`: `{ start? }`, how the speed test stands (the last one's numbers when none
/// runs); with `start`, one starts unless one runs (svc/netwatch/speed.rs, about 15 s and up to
/// 350 MB). Never from a preview.
pub async fn speedtest(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    if args.get("start").and_then(Value::as_bool).unwrap_or(false) {
        if c.lab.is_some() {
            return Err(CallError::new(Code::ReadOnly, "a preview runs no speed test"));
        }
        netwatch::speed::start();
    }
    Ok(json!(netwatch::speed::status()))
}

/// `netinfo.tool`: `{ do }`, one of the app's everyday tools, each on a click (svc/netwatch/tools.rs):
/// `"adapter"` the adapter as Windows has it set (address, mask, router, DNS servers, MAC);
/// `"public"` the address the Internet sees (a request to Cloudflare); `"flushdns"` empties
/// Windows' DNS cache, never from a preview; `{ host }` with `"ping"`, `"trace"`, `"lookup"`, and
/// with `"port"` and `{ port }`; `{ ip }` with `"services"` (a device of a private network);
/// `"dnsbench"` times this computer's DNS servers against the provider's and three public ones.
pub async fn tool(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    match args.get("do").and_then(Value::as_str) {
        Some("adapter") => blocking(|| Ok(json!(netwatch::tools::adapter()))).await,
        Some("public") => netwatch::tools::public().await.map_err(|e| CallError::new(Code::NetError, e)),
        Some("flushdns") => {
            if c.lab.is_some() {
                return Err(CallError::new(Code::ReadOnly, "a preview changes nothing on this computer"));
            }
            blocking(|| netwatch::tools::flush_dns().map(|()| json!(true)).or_internal()).await
        }
        // An address the user typed: a ping, the way to it, its DNS answer, one of its ports.
        Some(what @ ("ping" | "trace" | "lookup" | "port")) => {
            let host = args.get("host").and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
            if !netwatch::tools::host_ok(&host) {
                return Err(CallError::bad_args("host: a name or an address"));
            }
            let port = match what {
                "port" => Some(args.get("port").and_then(Value::as_u64).and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0).ok_or_else(|| CallError::bad_args("port: 1 to 65535"))?),
                _ => None,
            };
            let what = what.to_string();
            blocking(move || {
                match what.as_str() {
                    "ping" => netwatch::tools::ping(&host),
                    "trace" => netwatch::tools::trace(&host),
                    "lookup" => netwatch::tools::lookup(&host),
                    _ => netwatch::tools::port(&host, port.unwrap_or(80)),
                }
                .map_err(|e| CallError::new(Code::NotFound, e))
            })
            .await
        }
        // A device of the network: which usual services it offers (private addresses only).
        Some("services") => {
            let ip: std::net::Ipv4Addr = args.get("ip").and_then(Value::as_str).and_then(|s| s.parse().ok()).ok_or_else(|| CallError::bad_args("ip: an IPv4 address"))?;
            blocking(move || netwatch::tools::services(ip).map_err(CallError::denied)).await
        }
        Some("dnsbench") => blocking(|| Ok(netwatch::tools::dns_bench())).await,
        _ => Err(CallError::bad_args("do: adapter, public, flushdns, ping, trace, lookup, port, services or dnsbench")),
    }
}
