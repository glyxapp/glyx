//! The web servers on this computer and on its local network, for an option marked
//! `"suggest": "server"` (docs/settings.md §4.2): the Monitor widget's Targets offer
//! http://localhost:5173 (node, project "shop") and http://192.168.1.1 (the router) as soon as an
//! address is to be typed, so nobody has to know a server's port or a device's address. This
//! computer's: the ports it listens on (svc/netwatch/lan.rs, as the Network app lists them) that
//! answer HTTP. The network's: the devices already in Windows' ARP table (no sweep), on this
//! computer's /24, whose usual web ports take a connection. A connection is all that is tried on
//! a device; nothing is read from it. Asked by the Settings window, never a widget.

use crate::svc::netwatch;
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// The ports of a device tried, with the scheme each is served by.
const WEB: &[(u16, &str)] = &[(80, "http"), (443, "https"), (8080, "http"), (8443, "https"), (5000, "http"), (8006, "https"), (3000, "http"), (9000, "http")];
/// How long a port is given to take a connection, or to answer.
const WAIT: Duration = Duration::from_millis(700);
/// At most this many devices, and this many ports of this computer, are tried.
const MAX_DEVICES: usize = 64;
const MAX_PORTS: usize = 40;

/// `[{ kind: "local", url, port, process, folder }]` for this computer's servers, then
/// `[{ kind: "lan", url, ip, port, name, vendor, role }]` for the network's, each in the order of
/// its port or address.
#[tauri::command]
pub async fn server_find() -> Result<Vec<Value>, String> {
    let (ports, devices) = tokio::task::spawn_blocking(|| {
        let own = netwatch::lan::own_ip();
        let router = netwatch::probe::route().flatten();
        (netwatch::lan::ports(), netwatch::lan::devices(own, router))
    })
    .await
    .map_err(|e| e.to_string())?;
    let (local, lan) = tokio::join!(local_servers(ports), lan_servers(devices));
    Ok(local.into_iter().chain(lan).collect())
}

/// This computer's ports that answer HTTP, Glyx's own and Windows' left out.
async fn local_servers(ports: Vec<netwatch::lan::Port>) -> Vec<Value> {
    let me = std::process::id();
    let mut seen = std::collections::HashSet::new();
    let ports: Vec<_> = ports.into_iter().filter(|p| !p.system && p.pid != me && seen.insert(p.port)).take(MAX_PORTS).collect();
    let mut jobs = tokio::task::JoinSet::new();
    for (i, p) in ports.into_iter().enumerate() {
        jobs.spawn(async move {
            let ip: IpAddr = if p.addr == "::1" { IpAddr::from(std::net::Ipv6Addr::LOCALHOST) } else { IpAddr::from(Ipv4Addr::LOCALHOST) };
            answers_http(SocketAddr::new(ip, p.port)).await.then(|| {
                let folder = std::path::Path::new(&p.cwd).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
                (i, json!({ "kind": "local", "url": format!("http://localhost:{}", p.port), "port": p.port, "process": p.process, "folder": folder }))
            })
        });
    }
    collect(jobs).await
}

/// The network's devices with a web port open, named as the network's DNS names them.
async fn lan_servers(devices: Vec<netwatch::lan::Device>) -> Vec<Value> {
    let devices: Vec<_> = devices.into_iter().filter(|d| d.role != Some("self")).take(MAX_DEVICES).collect();
    let mut jobs = tokio::task::JoinSet::new();
    for (i, d) in devices.iter().enumerate() {
        let Ok(ip) = d.ip.parse::<Ipv4Addr>() else { continue };
        for (j, &(port, scheme)) in WEB.iter().enumerate() {
            jobs.spawn(async move {
                let open = matches!(tokio::time::timeout(WAIT, TcpStream::connect(SocketAddr::new(IpAddr::V4(ip), port))).await, Ok(Ok(_)));
                open.then_some((i * WEB.len() + j, (i, port, scheme)))
            });
        }
    }
    let open: Vec<(usize, u16, &str)> = collect(jobs).await;
    if open.is_empty() {
        return Vec::new();
    }
    // Names only for the devices that serve: a reverse lookup each, 3 s at most.
    let mut serving: Vec<netwatch::lan::Device> = Vec::new();
    for &(i, _, _) in &open {
        if !serving.iter().any(|d| d.ip == devices[i].ip) {
            serving.push(devices[i].clone());
        }
    }
    let named = tokio::task::spawn_blocking(move || {
        netwatch::lan::name_devices(&mut serving);
        serving
    })
    .await
    .unwrap_or_default();
    open.into_iter()
        .map(|(i, port, scheme)| {
            let d = named.iter().find(|n| n.ip == devices[i].ip).unwrap_or(&devices[i]);
            json!({ "kind": "lan", "url": address(scheme, &d.ip, port), "ip": d.ip, "port": port, "name": d.name, "vendor": d.vendor, "role": d.role })
        })
        .collect()
}

/// The results of `jobs` that found something, in the order of their keys.
async fn collect<T: 'static>(mut jobs: tokio::task::JoinSet<Option<(usize, T)>>) -> Vec<T> {
    let mut out: Vec<(usize, T)> = Vec::new();
    while let Some(done) = jobs.join_next().await {
        if let Ok(Some(found)) = done {
            out.push(found);
        }
    }
    out.sort_by_key(|f| f.0);
    out.into_iter().map(|f| f.1).collect()
}

/// `scheme://ip`, with the port when it is not the scheme's own.
pub fn address(scheme: &str, ip: &str, port: u16) -> String {
    match (scheme, port) {
        ("http", 80) | ("https", 443) => format!("{scheme}://{ip}"),
        _ => format!("{scheme}://{ip}:{port}"),
    }
}

/// Whether the server at `at` answers a request in HTTP (a database or a game's port does not).
async fn answers_http(at: SocketAddr) -> bool {
    let ask = async {
        let mut s = TcpStream::connect(at).await.ok()?;
        s.write_all(b"HEAD / HTTP/1.0\r\nHost: localhost\r\nUser-Agent: Glyx\r\n\r\n").await.ok()?;
        let mut head = [0u8; 5];
        s.read_exact(&mut head).await.ok()?;
        Some(is_http(&head))
    };
    matches!(tokio::time::timeout(WAIT, ask).await, Ok(Some(true)))
}

/// Whether an answer starts as HTTP's does.
pub fn is_http(head: &[u8]) -> bool {
    head.starts_with(b"HTTP/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_has_its_port_unless_the_scheme_says_it() {
        assert_eq!(address("http", "192.168.1.1", 80), "http://192.168.1.1");
        assert_eq!(address("https", "192.168.1.1", 443), "https://192.168.1.1");
        assert_eq!(address("https", "192.168.1.10", 8006), "https://192.168.1.10:8006");
        assert_eq!(address("http", "10.0.0.5", 8080), "http://10.0.0.5:8080");
    }

    #[tokio::test]
    async fn a_local_server_is_told_by_its_http_answer() {
        use tokio::net::TcpListener;
        // One that answers HTTP, one that answers something else, one that says nothing.
        let web = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let other = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mute = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (a, b, c) = (web.local_addr().unwrap(), other.local_addr().unwrap(), mute.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut s, _) = web.accept().await.unwrap();
            let mut buf = [0u8; 256];
            let _ = s.read(&mut buf).await;
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await;
        });
        tokio::spawn(async move {
            let (mut s, _) = other.accept().await.unwrap();
            let _ = s.write_all(b"-ERR unknown command\r\n").await;
        });
        tokio::spawn(async move {
            let (_s, _) = mute.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(5)).await;
        });
        assert!(answers_http(a).await);
        assert!(!answers_http(b).await);
        assert!(!answers_http(c).await);
        assert!(is_http(b"HTTP/"));
        assert!(!is_http(b"SSH-2"));
    }
}
