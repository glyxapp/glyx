//! Two endpoints in one process, on loopback, sending to each other as two computers would
//! (docs/lan-drop.md §9): they find each other, a file goes and arrives whole, a refusal is a
//! refusal, a damaged or cut file is not kept, a device that takes another's address is not sent to.

use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use super::node::{Answer, Ask, Asker, Config, Confirmer, Node, PairAsk};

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

fn quiet() -> super::node::Newsy {
    Arc::new(|_| {})
}

/// A news callback that keeps what it was told.
fn heard() -> (super::node::Newsy, Arc<std::sync::Mutex<Vec<super::node::News>>>) {
    let all = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = all.clone();
    (Arc::new(move |n| keep.lock().unwrap().push(n)), all)
}

fn matches(yes: bool) -> Confirmer {
    Arc::new(move |_ask: PairAsk| Box::pin(async move { yes }))
}

fn answer(yes: bool, asked: Arc<AtomicUsize>) -> Asker {
    Arc::new(move |_ask: Ask| {
        asked.fetch_add(1, Ordering::Relaxed);
        Box::pin(async move { Answer::from(yes) })
    })
}

async fn node(root: &std::path::Path, name: &str, yes: bool, asked: Arc<AtomicUsize>) -> Arc<Node> {
    node_asking(root, name, answer(yes, asked)).await
}

async fn node_asking(root: &std::path::Path, name: &str, ask: Asker) -> Arc<Node> {
    Node::start(Config {
        name: name.into(),
        state_dir: root.join(name).join("state"),
        downloads: root.join(name).join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask,
        confirm: matches(true),
        accepts: Arc::new(|_: &str| true),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&(root.join(name).join("state"))),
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
async fn a_send_still_going_when_the_node_stops_ends_as_cancelled() {
    let root = dir("stop");
    let a = node(&root, "A", true, Arc::default()).await;
    // B's user never answers: A's send waits on the question.
    let b = node_asking(&root, "B", Arc::new(|_: Ask| Box::pin(std::future::pending::<Answer>()))).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let src = root.join("x.txt");
    std::fs::write(&src, b"hello").unwrap();
    let id = a.send(&b.me.fingerprint, vec![src]).unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!matches!(a.transfer(&id).unwrap().state, "done" | "declined" | "failed" | "cancelled"));
    a.stop();
    // Its task is gone, so nothing else would end it (what waits on its end, as the staged
    // copies of a dropped file, waited for good).
    assert_eq!(a.transfer(&id).unwrap().state, "cancelled");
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
        confirm: matches(true),
        accepts: Arc::new(|_: &str| true),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&(root.join("C").join("state"))),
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
        Answer::Yes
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
        confirm: matches(true),
        accepts: Arc::new(|_: &str| true),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&(root.join("B").join("state"))),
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
async fn a_sender_that_goes_while_its_ask_is_on_screen_is_let_go() {
    let root = dir("gone");
    let slow: Asker = Arc::new(|_ask: Ask| Box::pin(async {
        tokio::time::sleep(Duration::from_secs(30)).await;
        Answer::Yes
    }));
    let a = node(&root, "A", true, Arc::default()).await;
    let b = node_asking(&root, "B", slow).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let peer = a.peer(&b.me.fingerprint).unwrap();
    let files = std::collections::BTreeMap::from([("f0".to_string(), super::proto::FileMeta { id: "f0".into(), file_name: "x.txt".into(), size: 1, file_type: "text/plain".into(), sha256: None, preview: None, metadata: None })]);
    let ask = || {
        let prep = super::proto::PrepareUpload { info: a.me.clone(), files: files.clone() };
        http_body_util::BodyExt::boxed(http_body_util::BodyExt::map_err(http_body_util::Full::new(bytes::Bytes::from(serde_json::to_vec(&prep).unwrap())), |e| match e {}))
    };
    // A asks, then goes before B's user answers: its call gives up and its connection closes.
    let r = a.request(&a.to(&peer), hyper::Method::POST, super::proto::PREPARE_UPLOAD, ask(), Duration::from_millis(800)).await;
    assert!(r.is_err(), "{r:?}");
    // B lets the address go and says so of the transfer, rather than 429 for good and "asking"
    // for good, with a dialog nobody's answer reaches.
    let mut gone = false;
    for _ in 0..100 {
        if b.transfers().iter().any(|t| t.state == "cancelled") {
            gone = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(gone, "{:?}", b.transfers().iter().map(|t| t.state).collect::<Vec<_>>());
    assert!(!b.transfers().iter().any(|t| t.state == "asking"));
    // Asked again, the same address: asked, not refused as one still waiting.
    let again = tokio::time::timeout(Duration::from_millis(600), a.request(&a.to(&peer), hyper::Method::POST, super::proto::PREPARE_UPLOAD, ask(), Duration::from_secs(5))).await;
    assert!(again.is_err(), "still being asked, not answered 429: {again:?}");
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
        confirm: matches(true),
        accepts: Arc::new(|_: &str| true),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&(root.join("state"))),
    })
    .await
    .unwrap();
    assert!(tokio::net::TcpStream::connect((LOCAL, port)).await.is_err(), "no port open");
    n.stop();
    let _ = std::fs::remove_dir_all(&root);
}

/// A node whose user answers pairing with `confirm`, whose apps take messages as `accepts` says.
async fn chatty(root: &std::path::Path, name: &str, confirm: Confirmer, accepts: super::node::Accepts, receive: bool) -> Arc<Node> {
    chatty_told(root, name, confirm, accepts, receive, quiet()).await
}

async fn chatty_told(root: &std::path::Path, name: &str, confirm: Confirmer, accepts: super::node::Accepts, receive: bool, news: super::node::Newsy) -> Arc<Node> {
    Node::start(Config {
        name: name.into(),
        state_dir: root.join(name).join("state"),
        downloads: root.join(name).join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive,
        multicast: false,
        ask: answer(true, Arc::default()),
        confirm,
        accepts,
        news,
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&root.join(name).join("state")),
    })
    .await
    .unwrap()
}

fn every_app() -> super::node::Accepts {
    Arc::new(|_: &str| true)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_glyx_computers_pair_by_code_and_message_each_other() {
    let root = dir("pair");
    // Both users see a code; the test keeps them to check they were the same.
    let codes = Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = |codes: Arc<std::sync::Mutex<Vec<String>>>| -> Confirmer {
        Arc::new(move |ask: PairAsk| {
            codes.lock().unwrap().push(ask.code);
            Box::pin(async { true })
        })
    };
    let (news, told) = heard();
    let a = chatty(&root, "A", seen(codes.clone()), every_app(), true).await;
    let b = chatty_told(&root, "B", seen(codes.clone()), every_app(), true, news).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(a.pair(&b.me.fingerprint).await.unwrap());
    let shown = codes.lock().unwrap().clone();
    assert_eq!(shown.len(), 2);
    assert_eq!(shown[0], shown[1], "both screens show the same code");
    assert!(a.chat().is_paired(&b.me.fingerprint) && b.chat().is_paired(&a.me.fingerprint));

    // A to B, for the same app on B.
    let (_, state) = a.message(&b.me.fingerprint, "acme.chat", serde_json::json!({ "text": "hi" })).await.unwrap();
    assert_eq!(state, "delivered");
    let got = b.chat().take_in("acme.chat");
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].from, a.me.fingerprint, "from the certificate A showed");
    assert_eq!(got[0].data["text"], "hi");
    assert!(b.events_after(0).0.iter().any(|e| e.kind == "message" && e.plugin.as_deref() == Some("acme.chat")));
    assert!(told.lock().unwrap().is_empty(), "another app's message is its own to tell");
    a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": "for you" })).await.unwrap();
    assert_eq!(told.lock().unwrap().as_slice(), [super::node::News::Message { from: "A".into(), text: "for you".into() }], "the built-in app's text is told");
    // And back: B had A from the pairing.
    let (_, state) = b.message(&a.me.fingerprint, "acme.chat", serde_json::json!({ "text": "hello" })).await.unwrap();
    assert_eq!(state, "delivered");

    // B forgets A: A's next message is refused, not kept.
    b.unpair(&a.me.fingerprint);
    let e = a.message(&b.me.fingerprint, "acme.chat", serde_json::json!({ "text": "still there?" })).await.unwrap_err();
    assert!(e.contains("paired"), "{e}");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_code_not_confirmed_on_either_side_pairs_no_one() {
    let root = dir("nopair");
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty(&root, "B", matches(false), every_app(), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(a.pair(&b.me.fingerprint).await.is_err(), "B's user said no");
    assert!(!a.chat().is_paired(&b.me.fingerprint) && !b.chat().is_paired(&a.me.fingerprint));
    // Not paired: no message.
    assert!(a.message(&b.me.fingerprint, "p", serde_json::json!(1)).await.is_err());
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_code_the_asker_does_not_confirm_leaves_neither_side_paired() {
    let root = dir("halfpair");
    // B's user clicks Match; A's, who asked, clicks Cancel.
    let a = chatty(&root, "A", matches(false), every_app(), true).await;
    let b = chatty(&root, "B", matches(true), every_app(), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(!a.pair(&b.me.fingerprint).await.unwrap(), "A's user said no");
    assert!(!a.chat().is_paired(&b.me.fingerprint));
    assert!(!b.chat().is_paired(&a.me.fingerprint), "B kept A paired though A did not confirm");
    // Only the computer itself is forgotten at its word: another one's asking lets go of no one.
    b.chat().pair(&a.me.fingerprint, &a.me);
    let c = chatty(&root, "C", matches(true), every_app(), true).await;
    c.register_with(LOCAL, b.me.port, true).await.unwrap();
    let body = http_body_util::BodyExt::boxed(http_body_util::BodyExt::map_err(http_body_util::Full::new(bytes::Bytes::from_static(b"{}")), |e| match e {}));
    let to_b = c.peer(&b.me.fingerprint).unwrap();
    let (status, _) = c.request(&c.to(&to_b), hyper::Method::POST, super::proto::PAIR_UNDO, body, Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.as_u16(), 204);
    assert!(b.chat().is_paired(&a.me.fingerprint));
    a.stop();
    b.stop();
    c.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_message_for_an_app_that_does_not_take_it_is_refused() {
    let root = dir("noapp");
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty(&root, "B", matches(true), Arc::new(|p: &str| p == "glyx.drop"), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(a.pair(&b.me.fingerprint).await.unwrap());
    let e = a.message(&b.me.fingerprint, "acme.spy", serde_json::json!(1)).await.unwrap_err();
    assert!(e.contains("app"), "{e}");
    assert!(b.chat().take_in("acme.spy").is_empty());
    assert_eq!(a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": "ok" })).await.unwrap().1, "delivered");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_message_to_a_computer_away_waits_and_goes_when_it_is_seen() {
    let root = dir("queue");
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty(&root, "B", matches(true), every_app(), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(a.pair(&b.me.fingerprint).await.unwrap());
    // B goes away (its port closes); A's message waits.
    let b_port = b.me.port;
    b.stop();
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (id, state) = a.message(&b.me.fingerprint, "p", serde_json::json!({ "text": "later" })).await.unwrap();
    assert_eq!(state, "queued");
    assert_eq!(a.chat().out_for(&b.me.fingerprint).len(), 1);
    // B comes back on the same port and certificate; A sees it, and the message goes.
    let b2 = Node::start(Config {
        name: "B".into(),
        state_dir: root.join("B").join("state"),
        downloads: root.join("B").join("downloads"),
        bind: LOCAL,
        port: b_port,
        prefix: None,
        receive: true,
        multicast: false,
        ask: answer(true, Arc::default()),
        confirm: matches(true),
        accepts: every_app(),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&root.join("B").join("state")),
    })
    .await
    .unwrap();
    a.register_with(LOCAL, b_port, true).await.unwrap();
    let mut sent = false;
    for _ in 0..200 {
        if a.events_after(0).0.iter().any(|e| e.kind == "sent" && e.id == id && e.detail.as_deref() == Some("delivered")) {
            sent = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert!(sent, "the waiting message went");
    assert!(a.chat().out_for(&b.me.fingerprint).is_empty());
    assert_eq!(b2.chat().take_in("p")[0].data["text"], "later");
    a.stop();
    b2.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn text_goes_to_a_localsend_device_as_its_app_sends_it_and_comes_back_as_a_message() {
    let root = dir("text");
    let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = asked.clone();
    let ask: Asker = Arc::new(move |a: Ask| {
        keep.lock().unwrap().push(a.text.clone());
        Box::pin(async { Answer::Yes })
    });
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    // B plays a LocalSend phone: not Glyx by its model, so A sends it text the LocalSend way.
    let b = Node::start(Config {
        name: "Phone".into(),
        state_dir: root.join("B").join("state"),
        downloads: root.join("B").join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask,
        confirm: matches(true),
        accepts: every_app(),
        news: quiet(),
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&root.join("B").join("state")),
    })
    .await
    .unwrap();
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    // What A knows of B, as a phone.
    let mut phone = a.peer(&b.me.fingerprint).unwrap().info;
    phone.device_model = Some("Samsung".into());
    a.add_peer_for_test(phone, LOCAL);
    let (_, state) = a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": "ring me" })).await.unwrap();
    assert_eq!(state, "delivered");
    assert_eq!(asked.lock().unwrap().as_slice(), [Some("ring me".to_string())], "its user saw the text");
    // B took it as a message for the built-in app, from A.
    let got = b.chat().take_in("glyx.drop");
    assert_eq!(got[0].data["text"], "ring me");
    assert_eq!(got[0].from, a.me.fingerprint);
    assert!(!root.join("B").join("downloads").join("message.txt").exists(), "a text is no file");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn files_received_whole_are_told_once() {
    let root = dir("told");
    let (news, told) = heard();
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty_told(&root, "B", matches(true), every_app(), true, news).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let (x, y) = (root.join("x.txt"), root.join("y.txt"));
    std::fs::write(&x, b"12345").unwrap();
    std::fs::write(&y, b"678").unwrap();
    let id = a.send(&b.me.fingerprint, vec![x, y]).unwrap();
    assert_eq!(ended(&a, &id).await.state, "done");
    for _ in 0..40 {
        if !told.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let got = told.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "one news for the whole transfer: {got:?}");
    let super::node::News::Files { from, mut names, total } = got[0].clone() else { panic!("{got:?}") };
    names.sort();
    assert_eq!((from.as_str(), names, total), ("A", vec!["x.txt".to_string(), "y.txt".to_string()], 8));
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_dropped_file_comes_in_piece_by_piece_and_only_for_its_page() {
    let root = dir("stage");
    let lan = super::lan();
    let r = lan.stage(&root, "glyx.drop", "../../evil name.txt", 10).unwrap();
    assert!(lan.stage_chunk("glyx.drop", &r, 5, b"later").is_err(), "a piece out of order");
    assert!(lan.stage_chunk("acme.spy", &r, 0, b"12345").is_err(), "another plugin's ref");
    assert_eq!(lan.stage_chunk("glyx.drop", &r, 0, b"12345").unwrap(), 5);
    assert!(lan.take_staged("glyx.drop", std::slice::from_ref(&r)).is_err(), "not whole yet");
    assert!(lan.stage_chunk("glyx.drop", &r, 5, b"6789012").is_err(), "more than it said");
    assert_eq!(lan.stage_chunk("glyx.drop", &r, 5, b"67890").unwrap(), 10);
    let got = lan.take_staged("glyx.drop", std::slice::from_ref(&r)).unwrap();
    assert_eq!(std::fs::read(&got[0].path).unwrap(), b"1234567890");
    // Its name is cleaned, and it stays in the staging folder.
    assert!(got[0].path.starts_with(super::staging(&root)), "{:?}", got[0].path);
    assert!(!got[0].path.to_string_lossy().contains(".."));
    super::Lan::unstage(&got);
    assert!(!got[0].path.exists());
    assert!(lan.stage(&root, "glyx.drop", "big.iso", super::MAX_STAGED + 1).is_err(), "2 GB at most");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_staged_file_the_page_gave_up_on_goes_and_frees_its_room() {
    let root = dir("stage-idle");
    let lan = super::lan();
    let r = lan.stage(&root, "glyx.idle", "half.iso", super::MAX_STAGED / 2).unwrap();
    lan.stage_chunk("glyx.idle", &r, 0, b"some").unwrap();
    let folder = super::staging(&root).join(&r);
    // Still within STAGE_IDLE of its last piece: kept.
    lan.expire_staged_at(std::time::Instant::now());
    assert!(folder.exists());
    // No piece for longer: gone, folder and room.
    lan.expire_staged_at(std::time::Instant::now() + super::STAGE_IDLE + Duration::from_secs(1));
    assert!(!folder.exists());
    assert!(lan.stage_chunk("glyx.idle", &r, 4, b"more").is_err(), "its ref is gone");
    let _ = std::fs::remove_dir_all(&root);
}

/// A node of a sync group whose LAN key is `key` (None: it does not sync).
async fn grouped(root: &std::path::Path, name: &str, key: Option<[u8; 32]>) -> Arc<Node> {
    Node::start(Config {
        name: name.into(),
        state_dir: root.join(name).join("state"),
        downloads: root.join(name).join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask: answer(true, Arc::default()),
        confirm: matches(false),
        accepts: every_app(),
        news: quiet(),
        group: Arc::new(move || key),
        chat: super::chat::Chat::open(&root.join(name).join("state")),
    })
    .await
    .unwrap()
}

async fn until_paired(n: &Node, fp: &str) -> bool {
    for _ in 0..80 {
        if n.chat().is_paired(fp) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    false
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn computers_of_one_sync_group_pair_without_a_code() {
    let root = dir("group");
    let key = [7u8; 32];
    let a = grouped(&root, "A", Some(key)).await;
    let b = grouped(&root, "B", Some(key)).await;
    // A finds B: it proves the group's key, B proves it back; nobody is asked for a code.
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    assert!(until_paired(&a, &b.me.fingerprint).await, "A has B");
    assert!(until_paired(&b, &a.me.fingerprint).await, "B has A");
    assert_eq!(b.chat().history()[0].what, "group");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn another_group_or_none_does_not_pair() {
    let root = dir("nogroup");
    let a = grouped(&root, "A", Some([1u8; 32])).await;
    let b = grouped(&root, "B", Some([2u8; 32])).await;
    let c = grouped(&root, "C", None).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    a.register_with(LOCAL, c.me.port, true).await.unwrap();
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert!(!a.chat().is_paired(&b.me.fingerprint) && !b.chat().is_paired(&a.me.fingerprint), "another group's key");
    assert!(!a.chat().is_paired(&c.me.fingerprint) && !c.chat().is_paired(&a.me.fingerprint), "one that does not sync");
    // Asked straight, the proof of a wrong key is refused.
    let peer = a.peer(&b.me.fingerprint).unwrap();
    assert!(a.pair_group(&peer).await.is_err());
    a.stop();
    b.stop();
    c.stop();
    let _ = std::fs::remove_dir_all(&root);
}

/// A text from a device that proved who it is (the certificate it showed is the one it names):
/// the user may say *Always from this device*; its next texts go in without asking, told as news,
/// until Settings takes it off the list (Ask again).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn texts_from_a_proven_device_go_in_without_asking_once_the_user_says_always() {
    let root = dir("always");
    let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = asked.clone();
    let ask: Asker = Arc::new(move |a: Ask| {
        let mut k = keep.lock().unwrap();
        k.push((a.text.clone(), a.proven.clone()));
        let answer = if k.len() == 1 { Answer::Always } else { Answer::Yes };
        Box::pin(async move { answer })
    });
    let (news, told) = heard();
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = Node::start(Config {
        name: "Phone".into(),
        state_dir: root.join("B").join("state"),
        downloads: root.join("B").join("downloads"),
        bind: LOCAL,
        port: free_port(),
        prefix: None,
        receive: true,
        multicast: false,
        ask,
        confirm: matches(true),
        accepts: every_app(),
        news,
        group: Arc::new(|| None),
        chat: super::chat::Chat::open(&root.join("B").join("state")),
    })
    .await
    .unwrap();
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let mut phone = a.peer(&b.me.fingerprint).unwrap().info;
    phone.device_model = Some("Samsung".into());
    a.add_peer_for_test(phone, LOCAL);
    let say = |t: &'static str| a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": t }));
    assert_eq!(say("first").await.unwrap().1, "delivered");
    // A showed its certificate: B's user was offered Always, and said it.
    assert_eq!(asked.lock().unwrap().as_slice(), [(Some("first".to_string()), Some(a.me.fingerprint.clone()))]);
    assert!(told.lock().unwrap().is_empty(), "a text the user took in the dialog is not told again");
    assert_eq!(say("second").await.unwrap().1, "delivered");
    assert_eq!(asked.lock().unwrap().len(), 1, "not asked again");
    assert!(matches!(told.lock().unwrap().as_slice(), [super::node::News::Message { text, .. }] if text == "second"), "told as news instead");
    // More in a minute than the asks' budget (5): let in without asking, they have their own.
    for n in 0..6 {
        assert_eq!(a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": format!("more {n}") })).await.unwrap().1, "delivered", "text {n}");
    }
    let got: Vec<String> = b.chat().take_in("glyx.drop").iter().map(|m| m.data["text"].as_str().unwrap_or_default().to_string()).collect();
    assert_eq!(got.len(), 8);
    assert_eq!(got[..2], ["first", "second"]);
    // Settings' Ask again: the next one is asked.
    b.set_texts_from([]);
    assert_eq!(say("third").await.unwrap().1, "delivered");
    assert_eq!(asked.lock().unwrap().len(), 2);
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

/// Files from a device that proved who it is: *Always from this device* lets its next ones in
/// without asking, until Settings takes it off the list (Ask again). Texts stay asked about.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn files_from_a_proven_device_come_in_without_asking_once_the_user_says_always() {
    let root = dir("always-files");
    let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = asked.clone();
    let ask: Asker = Arc::new(move |a: Ask| {
        let mut k = keep.lock().unwrap();
        k.push((a.files.len(), a.text.is_some(), a.proven.clone()));
        let answer = if k.len() == 1 { Answer::Always } else { Answer::Yes };
        Box::pin(async move { answer })
    });
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = node_asking(&root, "B", ask).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let file = |n: &str| {
        let p = root.join(n);
        std::fs::write(&p, n.as_bytes()).unwrap();
        vec![p]
    };
    let id = a.send(&b.me.fingerprint, file("one.txt")).unwrap();
    assert_eq!(ended(&a, &id).await.state, "done");
    assert_eq!(asked.lock().unwrap().as_slice(), [(1, false, Some(a.me.fingerprint.clone()))], "offered Always: A showed its certificate");
    let id = a.send(&b.me.fingerprint, file("two.txt")).unwrap();
    assert_eq!(ended(&a, &id).await.state, "done");
    assert_eq!(asked.lock().unwrap().len(), 1, "not asked again");
    assert!(root.join("B").join("downloads").join("two.txt").exists());
    // Settings' Ask again: the next one is asked.
    b.set_files_from([]);
    let id = a.send(&b.me.fingerprint, file("three.txt")).unwrap();
    assert_eq!(ended(&a, &id).await.state, "done");
    assert_eq!(asked.lock().unwrap().len(), 2);
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

/// A device on the network that only listens: what it was sent, as bytes.
async fn spy() -> (u16, Arc<std::sync::Mutex<Vec<u8>>>) {
    let l = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = l.local_addr().unwrap().port();
    let got = Arc::new(std::sync::Mutex::new(Vec::new()));
    let keep = got.clone();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            let keep = keep.clone();
            tokio::spawn(async move {
                use tokio::io::AsyncReadExt;
                let mut buf = vec![0u8; 64 * 1024];
                while let Ok(Ok(n)) = tokio::time::timeout(Duration::from_secs(2), s.read(&mut buf)).await {
                    if n == 0 {
                        break;
                    }
                    keep.lock().unwrap().extend_from_slice(&buf[..n]);
                }
            });
        }
    });
    (port, got)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_announcement_cannot_make_a_known_device_one_reached_without_its_certificate() {
    let root = dir("downgrade");
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty(&root, "B", matches(true), every_app(), true).await;
    let c = chatty(&root, "C", matches(true), every_app(), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    a.register_with(LOCAL, c.me.port, true).await.unwrap();
    assert!(a.pair(&b.me.fingerprint).await.unwrap());
    let (port, got) = spy().await;
    // Anyone can announce B's fingerprint (it is in every announce of B's) with plain HTTP and an
    // address of their own: no certificate is checked there. Not taken, for B (paired) nor for C
    // (known over HTTPS): their entries stay as they were.
    for real in [&b, &c] {
        let fake = super::proto::Info { protocol: "http".into(), port, alias: "Not B".into(), ..real.me.clone() };
        a.add_peer_for_test(fake, LOCAL);
        let kept = a.peer(&real.me.fingerprint).unwrap();
        assert_eq!((kept.info.protocol.as_str(), kept.info.port, kept.info.alias.as_str()), ("https", real.me.port, real.me.alias.as_str()));
    }
    assert_eq!(a.chat().paired()[&b.me.fingerprint].name, b.me.alias, "nor renamed");
    // The same over HTTPS, as any device can announce it: B's name here is B's own word only,
    // said on a connection that showed B's certificate.
    a.add_peer_for_test(super::proto::Info { alias: "Not B".into(), ..b.me.clone() }, LOCAL);
    assert_eq!(a.peer(&b.me.fingerprint).unwrap().info.alias, b.me.alias);
    assert_eq!(a.chat().paired()[&b.me.fingerprint].name, b.me.alias, "nor renamed by an announce that proves nothing");
    // C names B's fingerprint in a send of its own, showing its own certificate: refused
    // before A's user is asked anything under B's name, or a text is kept as B's.
    let prep = serde_json::json!({ "info": b.me, "files": { "f0": { "id": "f0", "fileName": "x.txt", "size": 5, "fileType": "text/plain" } } });
    let body = http_body_util::BodyExt::boxed(http_body_util::BodyExt::map_err(http_body_util::Full::new(bytes::Bytes::from(serde_json::to_vec(&prep).unwrap())), |e| match e {}));
    let to_a = c.peer(&a.me.fingerprint).unwrap();
    let (status, said) = c.request(&c.to(&to_a), hyper::Method::POST, super::proto::PREPARE_UPLOAD, body, Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.as_u16(), 403);
    assert!(String::from_utf8_lossy(&said).contains("certificate"), "{}", String::from_utf8_lossy(&said));
    // A device never seen before may speak plain HTTP (LocalSend can be set to): it is taken.
    let other = super::proto::Info { fingerprint: "0123456789abcdef0123".into(), protocol: "http".into(), port, ..c.me.clone() };
    a.add_peer_for_test(other.clone(), LOCAL);
    assert_eq!(a.peer(&other.fingerprint).unwrap().info.protocol, "http");

    // Should a plain-HTTP entry for B be there all the same, a message to B still goes only over
    // HTTPS with B's certificate checked: the spy gets no word of it, and it waits for B.
    a.put_peer_for_test(super::node::Peer { info: super::proto::Info { protocol: "http".into(), port, ..b.me.clone() }, ip: LOCAL, seen: 0 });
    let (_, state) = a.message(&b.me.fingerprint, "glyx.drop", serde_json::json!({ "text": "the secret words" })).await.unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let heard = String::from_utf8_lossy(&got.lock().unwrap()).to_string();
    assert!(!heard.contains("the secret words") && !heard.contains("POST"), "nothing in the clear: {heard:?}");
    assert_eq!(state, "queued");
    assert!(b.chat().take_in("glyx.drop").is_empty());
    for n in [a, b, c] {
        n.stop();
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_send_on_lan_texts_a_localsend_device_and_the_peer_table_has_an_end() {
    let root = dir("limits");
    let a = chatty(&root, "A", matches(true), every_app(), true).await;
    let b = chatty(&root, "B", matches(true), every_app(), true).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    // B as a LocalSend phone: no pairing, so a widget other than Send on LAN may not text it.
    let mut phone = a.peer(&b.me.fingerprint).unwrap().info;
    phone.device_model = Some("Samsung".into());
    a.add_peer_for_test(phone, LOCAL);
    let e = a.message(&b.me.fingerprint, "acme.spam", serde_json::json!({ "text": "buy now" })).await.unwrap_err();
    assert!(e.contains("Send on LAN"), "{e}");
    // A flood of made-up devices: the table keeps at most its limit, the real one among them.
    for n in 0..400u32 {
        let fake = super::proto::Info { fingerprint: format!("{n:040x}"), alias: format!("fake {n}"), ..b.me.clone() };
        a.add_peer_for_test(fake, LOCAL);
    }
    assert!(a.peers().len() <= 256, "{}", a.peers().len());
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_arrives_damaged_ends_its_session_and_the_device_may_send_again() {
    let root = dir("damaged");
    let a = node(&root, "A", true, Arc::default()).await;
    let b = node(&root, "B", true, Arc::default()).await;
    a.register_with(LOCAL, b.me.port, true).await.unwrap();
    let peer = a.peer(&b.me.fingerprint).unwrap();
    let json = |v: &serde_json::Value| http_body_util::BodyExt::boxed(http_body_util::BodyExt::map_err(http_body_util::Full::new(bytes::Bytes::from(serde_json::to_vec(v).unwrap())), |e| match e {}));
    let bytes = |b: &'static [u8]| http_body_util::BodyExt::boxed(http_body_util::BodyExt::map_err(http_body_util::Full::new(bytes::Bytes::from_static(b)), |e| match e {}));
    // A file whose SHA-256 is said to be another's.
    let prep = serde_json::json!({ "info": a.me, "files": { "f0": { "id": "f0", "fileName": "x.txt", "size": 5, "fileType": "text/plain", "sha256": "00".repeat(32) } } });
    let (status, answer) = a.request(&a.to(&peer), hyper::Method::POST, super::proto::PREPARE_UPLOAD, json(&prep), Duration::from_secs(5)).await.unwrap();
    assert!(status.is_success(), "{status}");
    let answer: serde_json::Value = serde_json::from_slice(&answer).unwrap();
    let (session, token) = (answer["sessionId"].as_str().unwrap(), answer["files"]["f0"].as_str().unwrap());
    let path = format!("{}?sessionId={session}&fileId=f0&token={token}", super::proto::UPLOAD);
    let (status, _) = a.request(&a.to(&peer), hyper::Method::POST, &path, bytes(b"hello"), Duration::from_secs(5)).await.unwrap();
    assert_eq!(status.as_u16(), 422);
    assert!(b.transfers().iter().any(|t| t.state == "failed"));
    // The session ended with it: the same device is asked again, not told one is going on (409).
    let (status, _) = a.request(&a.to(&peer), hyper::Method::POST, super::proto::PREPARE_UPLOAD, json(&prep), Duration::from_secs(5)).await.unwrap();
    assert!(status.is_success(), "{status}");
    a.stop();
    b.stop();
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_few_questions_are_on_screen_at_once_and_a_place_is_free_again_once_one_is_answered() {
    use super::{OnScreen, ASKS_ON_SCREEN};
    let open = Arc::new(AtomicUsize::new(0));
    let held: Vec<OnScreen> = (0..ASKS_ON_SCREEN).map(|_| OnScreen::take(&open).unwrap()).collect();
    assert!(OnScreen::take(&open).is_none(), "one more is declined without a dialog");
    // A wait that ended (its minute up, the sender gone) frees nothing: the dialog is still there.
    assert!(OnScreen::take(&open).is_none());
    // Answered or closed: the dialog's callback lets its place go.
    drop(held);
    assert!(OnScreen::take(&open).is_some());
}
