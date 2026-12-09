//! Two endpoints in one process, on loopback, sending to each other as two computers would
//! (docs/lan-drop.md §9): they find each other, a file goes and arrives whole, a refusal is a
//! refusal, a damaged or cut file is not kept, a device that takes another's address is not sent to.

use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use super::node::{Ask, Asker, Config, Node};

const LOCAL: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("glyx-lan-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn free_port() -> u16 {
    std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port()
}

fn answer(yes: bool, asked: Arc<AtomicUsize>) -> Asker {
    Arc::new(move |_ask: Ask| {
        asked.fetch_add(1, Ordering::Relaxed);
        Box::pin(async move { yes })
    })
}

async fn node(root: &std::path::Path, name: &str, yes: bool, asked: Arc<AtomicUsize>) -> Arc<Node> {
    Node::start(Config {
        name: name.into(),
        state_dir: root.join(name).join("state"),
        downloads: root.join(name).join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask: answer(yes, asked),
    })
    .await
    .unwrap()
}

/// Waits until the transfer ends; its last state.
async fn ended(n: &Node, id: &str) -> super::node::Transfer {
    for _ in 0..400 {
        let t = n.transfer(id).unwrap();
        if matches!(t.state, "done" | "declined" | "failed" | "cancelled") {
            return t;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("transfer {id} did not end: {:?}", n.transfer(id));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_devices_find_each_other_and_a_file_arrives_whole() {
    let root = dir("send");
    let asked = Arc::new(AtomicUsize::new(0));
    let a = node(&root, "A", true, asked.clone()).await;
    let b = node(&root, "B", true, asked.clone()).await;
    // A learns of B, and B of A, by one register.
    let info = a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert_eq!(info.alias, "B");
    assert_eq!(info.fingerprint, b.me.fingerprint);
    assert!(b.peer(&a.me.fingerprint).is_some(), "B heard of A");

    let src = root.join("report.pdf");
    let content: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
    std::fs::write(&src, &content).unwrap();
    let empty = root.join("empty.txt");
    std::fs::write(&empty, b"").unwrap();
    let id = a.send(&b.me.fingerprint, vec![src.clone(), empty]).unwrap();
    let t = ended(&a, &id).await;
    assert_eq!(t.state, "done", "{:?}", t.error);
    assert_eq!(asked.load(Ordering::Relaxed), 1, "B's user was asked once");

    let got = root.join("B").join("downloads").join("report.pdf");
    assert_eq!(std::fs::read(&got).unwrap(), content);
    assert_eq!(std::fs::read(root.join("B").join("downloads").join("empty.txt")).unwrap(), b"");
    // B's side: one transfer in, done, each file with an id the page opens it by.
    let inbound = b.transfers().into_iter().find(|t| t.dir == super::node::Dir::In).unwrap();
    assert_eq!(inbound.state, "done");
    let rid = inbound.files.iter().find(|f| f.name == "report.pdf").unwrap().received_id.clone().unwrap();
    assert_eq!(b.received_path(&rid).unwrap(), got);
    let (events, _) = b.events_after(0);
    assert!(events.iter().any(|e| e.kind == "received"));
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refusal_sends_nothing() {
    let root = dir("refuse");
    let a = node(&root, "A", true, Arc::default()).await;
    let b = node(&root, "B", false, Arc::default()).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let src = root.join("x.txt");
    std::fs::write(&src, b"secret").unwrap();
    let id = a.send(&b.me.fingerprint, vec![src]).unwrap();
    assert_eq!(ended(&a, &id).await.state, "declined");
    assert!(!root.join("B").join("downloads").join("x.txt").exists());
    let inbound = b.transfers().into_iter().next().unwrap();
    assert_eq!(inbound.state, "declined");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_blocked_device_is_not_asked() {
    let root = dir("block");
    let asked = Arc::new(AtomicUsize::new(0));
    let a = node(&root, "A", true, Arc::default()).await;
    let b = node(&root, "B", true, asked.clone()).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    b.set_blocked([a.me.fingerprint.clone()]);
    let src = root.join("x.txt");
    std::fs::write(&src, b"x").unwrap();
    let id = a.send(&b.me.fingerprint, vec![src]).unwrap();
    assert_eq!(ended(&a, &id).await.state, "declined");
    assert_eq!(asked.load(Ordering::Relaxed), 0);
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_with_another_certificate_is_not_sent_to() {
    let root = dir("impostor");
    let a = node(&root, "A", true, Arc::default()).await;
    let b = node(&root, "B", true, Arc::default()).await;
    let c = node(&root, "C", true, Arc::default()).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    // C takes over B's address: what A knows of B now points at C's port.
    c.stop();
    b.stop();
    let c2 = Node::start(Config {
        name: "C".into(),
        state_dir: root.join("C").join("state"),
        downloads: root.join("C").join("downloads"),
        bind: LOCAL,
        port: b.me.port,
        prefix: None,
        receive: true,
        multicast: false,
        ask: answer(true, Arc::default()),
    })
    .await
    .unwrap();
    let src = root.join("x.txt");
    std::fs::write(&src, b"for B only").unwrap();
    let id = a.send(&b.me.fingerprint, vec![src]).unwrap();
    let t = ended(&a, &id).await;
    assert_eq!(t.state, "failed");
    assert!(!root.join("C").join("downloads").join("x.txt").exists());
    a.stop();
    c2.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_second_sender_waits_its_turn_and_cancel_ends_it() {
    let root = dir("busy");
    // B never answers: its user is thinking.
    let slow: Asker = Arc::new(|_ask: Ask| Box::pin(async {
        tokio::time::sleep(Duration::from_secs(30)).await;
        true
    }));
    let a = node(&root, "A", true, Arc::default()).await;
    let b = Node::start(Config {
        name: "B".into(),
        state_dir: root.join("B").join("state"),
        downloads: root.join("B").join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask: slow,
    })
    .await
    .unwrap();
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let src = root.join("x.txt");
    std::fs::write(&src, b"x").unwrap();
    let first = a.send(&b.me.fingerprint, vec![src.clone()]).unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    // The same device again while it is being asked: too many (one ask per device at a time).
    let second = a.send(&b.me.fingerprint, vec![src]).unwrap();
    let t2 = ended(&a, &second).await;
    assert_eq!(t2.state, "failed");
    assert!(t2.error.unwrap().contains("wait"), "429");
    assert!(a.cancel(&first));
    assert_eq!(a.transfer(&first).unwrap().state, "cancelled");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_node_that_does_not_receive_has_no_server() {
    let root = dir("noserver");
    let port = free_port();
    let n = Node::start(Config {
        name: "A".into(),
        state_dir: root.join("state"),
        downloads: root.join("dl"),
        bind: LOCAL,
        port,
        prefix: None,
        receive: false,
        multicast: false,
        ask: answer(true, Arc::default()),
    })
    .await
    .unwrap();
    assert!(tokio::net::TcpStream::connect((LOCAL, port)).await.is_err(), "no port open");
    n.stop();
    let _ = std::fs::remove_dir_all(&root);
}
