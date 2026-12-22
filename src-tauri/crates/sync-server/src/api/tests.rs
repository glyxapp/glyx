//! The calls against a running server, over plain HTTP: the wait a login guessed at is answered
//! with, the password costs of a login no account has, and a group's blocks as a computer of it
//! deletes, writes in a batch and asks after them (signed calls).

use std::io::{Read as _, Write as _};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};

use crate::{serve, Config, Running};

/// A server for one test, on a data folder of its own; `runtime` runs it while the test calls it.
struct Host {
    runtime: tokio::runtime::Runtime,
    dir: PathBuf,
    running: Option<Running>,
    addr: SocketAddr,
}

impl Host {
    fn start(tag: &str, tune: impl Fn(&mut Config)) -> Host {
        let dir = std::env::temp_dir().join(format!("glyx-sync-api-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let mut host = Host { runtime, dir, running: None, addr: "127.0.0.1:0".parse().unwrap() };
        host.again(tune);
        host
    }

    /// Stops the server and starts it again on the same folder.
    fn again(&mut self, tune: impl Fn(&mut Config)) {
        if let Some(r) = self.running.take() {
            r.stop();
        }
        let mut cfg = Config::new("127.0.0.1:0".parse().unwrap(), self.dir.clone());
        cfg.settle_ms = 0;
        tune(&mut cfg);
        let running = self.runtime.block_on(serve(cfg)).unwrap();
        self.addr = running.addr;
        self.running = Some(running);
    }

    /// A call: its status, its `Retry-After` and its body.
    fn call(&self, method: &str, path: &str, headers: &[(&str, &str)], body: &Value) -> (u16, Option<u64>, Value) {
        let body = if body.is_null() { String::new() } else { body.to_string() };
        let (status, head, rest) = self.send(method, path, headers, body.as_bytes());
        let retry = header(&head, "retry-after").map(|v| v.parse().unwrap());
        (status, retry, serde_json::from_slice(&rest).unwrap_or(Value::Null))
    }

    /// A call with any body: its status, its head and its body as they came.
    fn send(&self, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> (u16, String, Vec<u8>) {
        let mut stream = std::net::TcpStream::connect(self.addr).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let extra: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
        // The head and body in one write, as account/tests.rs says why; the server may still
        // answer (a refusal) before it has read all of a large body.
        let mut request = format!("{method} {path} HTTP/1.1\r\nhost: test\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n", body.len()).into_bytes();
        request.extend_from_slice(body);
        let _ = stream.write_all(&request);
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer);
        let at = answer.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let head = String::from_utf8(answer[..at].to_vec()).unwrap();
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        (status, head, answer[at + 4..].to_vec())
    }
}

/// A header of an answer's head, by its name in lower case.
fn header(head: &str, name: &str) -> Option<String> {
    head.lines().find_map(|l| {
        let (k, v) = l.split_once(':')?;
        (k.trim().to_lowercase() == name).then(|| v.trim().to_string())
    })
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Some(r) = self.running.take() {
            r.stop();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

/// Password costs as Glyx makes them (crypto.rs `Kdf`).
fn kdf(salt: u8) -> Value {
    json!({ "alg": "argon2id", "salt": b64(&[salt; 16]), "m": 65536, "t": 3, "p": 1 })
}

#[test]
fn a_login_guessed_at_is_answered_with_a_wait_and_no_password_is_checked_meanwhile() {
    // The server is told its proxy is this computer: each guess says an address of its own, as
    // a guesser with very many addresses would, so the count per address does not stop them.
    let host = Host::start("wait", |cfg| cfg.proxies = vec!["127.0.0.1".parse().unwrap()]);
    let right = b64(&[7u8; 32]);
    assert_eq!(host.call("POST", "/v1/accounts", &[], &json!({ "login": "owner", "auth": right, "kdf": kdf(1) })).0, 200);
    let sign_in = |auth: &str, from: &str| host.call("POST", "/v1/sessions", &[("x-forwarded-for", from)], &json!({ "login": "owner", "auth": auth }));
    let wrong = b64(&[0u8; 32]);
    // A few wrong ones hold nobody up: the owner, at another address, signs in.
    for n in 0..31 {
        assert_eq!(sign_in(&wrong, &format!("198.51.100.{n}")).0, 401, "wrong password {n}");
    }
    assert_eq!(sign_in(&right, "203.0.113.1").0, 200);
    // Past 200 from everywhere at once: no password is checked for that login for a minute.
    for n in 0..170 {
        assert_eq!(sign_in(&wrong, &format!("192.0.2.{n}")).0, 401, "wrong password {n}");
    }
    let (status, retry, body) = sign_in(&right, "203.0.113.2");
    assert_eq!((status, retry, body["code"].as_str(), body["retry"].as_u64()), (429, Some(60), Some("SLOW_DOWN"), Some(60)));
    assert_eq!(sign_in(&wrong, "203.0.113.3").0, 429, "nor is a wrong one checked or counted");
    // Another login is not held up.
    let other = host.call("POST", "/v1/sessions", &[("x-forwarded-for", "203.0.113.4")], &json!({ "login": "other", "auth": wrong }));
    assert_eq!(other.2["code"].as_str(), Some("WRONG_LOGIN"));
}

#[test]
fn a_login_no_account_has_is_given_costs_like_a_real_ones_the_same_each_time() {
    let mut host = Host::start("kdf", |_| {});
    assert_eq!(host.call("POST", "/v1/accounts", &[], &json!({ "login": "alice", "auth": b64(&[7u8; 32]), "kdf": kdf(1) })).0, 200);
    let ask = |host: &Host, login: &str| {
        let (status, _, body) = host.call("GET", &format!("/v1/accounts/{login}/kdf"), &[], &Value::Null);
        assert_eq!(status, 200, "{login}");
        body
    };
    let real = ask(&host, "alice");
    assert_eq!(real, json!({ "kdf": kdf(1) }));
    // A login no account has: an answer of the same shape, with the costs Glyx asks for and a
    // salt of the same length.
    let nobody = ask(&host, "nobody");
    let keys = |v: &Value| {
        let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
        k.sort();
        k
    };
    assert_eq!((keys(&nobody), keys(&nobody["kdf"])), (keys(&real), keys(&real["kdf"])));
    assert_eq!((&nobody["kdf"]["alg"], &nobody["kdf"]["m"], &nobody["kdf"]["t"], &nobody["kdf"]["p"]), (&real["kdf"]["alg"], &real["kdf"]["m"], &real["kdf"]["t"], &real["kdf"]["p"]));
    let salt = base64::engine::general_purpose::STANDARD.decode(nobody["kdf"]["salt"].as_str().unwrap()).unwrap();
    assert_eq!(salt.len(), 16);
    // The same at each ask, whatever the case it is typed in; another login gets another salt.
    assert_eq!(ask(&host, "nobody"), nobody);
    assert_eq!(ask(&host, "NoBody"), nobody);
    assert_ne!(ask(&host, "somebody")["kdf"]["salt"], nobody["kdf"]["salt"]);
    // Signing in with them fails as a wrong password does.
    let (status, _, body) = host.call("POST", "/v1/sessions", &[], &json!({ "login": "nobody", "auth": b64(&[1u8; 32]) }));
    assert_eq!((status, body["code"].as_str()), (401, Some("WRONG_LOGIN")));
    // The secret is kept in the data folder: started again, the same answer.
    assert!(host.dir.join("secret.key").is_file());
    host.again(|_| {});
    assert_eq!(ask(&host, "nobody"), nobody);
    assert_eq!(ask(&host, "alice"), real);
    // Another server, another secret: other salts.
    let other = Host::start("kdf-other", |_| {});
    assert_ne!(ask(&other, "nobody")["kdf"]["salt"], nobody["kdf"]["salt"]);
    // A secret that does not read is not made anew (that would change every made-up answer):
    // the server does not start.
    if let Some(r) = host.running.take() {
        r.stop();
    }
    std::fs::write(host.dir.join("secret.key"), "not hex\n").unwrap();
    let err = host.runtime.block_on(serve(Config::new("127.0.0.1:0".parse().unwrap(), host.dir.clone()))).err().unwrap();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
}

/// A computer of a group made for a test: it signs its calls as Glyx does.
struct Computer {
    group: String,
    id: String,
    key: ring::signature::Ed25519KeyPair,
}

impl Computer {
    /// Makes a group (no account) with this computer in it.
    fn make_group(host: &Host) -> Computer {
        use ring::signature::KeyPair as _;
        let key = ring::signature::Ed25519KeyPair::from_seed_unchecked(&[9u8; 32]).unwrap();
        let me = Computer { group: "g0123456789abcdef".into(), id: "d1".into(), key };
        let device = json!({ "id": me.id, "name": "one", "sign_pub": b64(me.key.public_key().as_ref()), "agree_pub": b64(&[2u8; 32]) });
        let made = host.call("POST", "/v1/groups", &[], &json!({ "group": me.group, "root_pub": b64(&[1u8; 32]), "recovery_id": "rec1", "recovery_wrap": "x", "device": device }));
        assert_eq!(made.0, 200, "{:?}", made.2);
        me
    }

    /// The headers that sign a call (`signed` in api.rs), signed as `method`.
    fn sign(&self, method: &str, path: &str, body: &[u8]) -> Vec<(&'static str, String)> {
        let (time, nonce) = (crate::store::now_ms(), super::random_hex(16));
        let sig = self.key.sign(crate::signing_input(method, path, body, time, &nonce).as_bytes());
        vec![("x-glyx-device", self.id.clone()), ("x-glyx-time", time.to_string()), ("x-glyx-nonce", nonce), ("x-glyx-sig", b64(sig.as_ref()))]
    }

    /// A signed call to `path` under the group's address (`/v1/g/<group>`).
    fn send(&self, host: &Host, method: &str, path: &str, body: &[u8]) -> (u16, String, Vec<u8>) {
        let path = format!("/v1/g/{}{path}", self.group);
        let signed = self.sign(method, &path, body);
        let headers: Vec<(&str, &str)> = signed.iter().map(|(k, v)| (*k, v.as_str())).collect();
        host.send(method, &path, &headers, body)
    }

    /// The same, its answer read as JSON.
    fn call(&self, host: &Host, method: &str, path: &str, body: &[u8]) -> (u16, Value) {
        let (status, _, body) = self.send(host, method, path, body);
        (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
    }

    /// The names `changes` lists after write 0.
    fn changed(&self, host: &Host) -> Vec<String> {
        let (status, v) = self.call(host, "GET", "/changes?since=0", b"");
        assert_eq!(status, 200);
        v["changes"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap().to_string()).collect()
    }
}

fn batch_of(writes: &[(&str, &[u8], Option<u64>)]) -> Vec<u8> {
    let writes: Vec<Value> = writes.iter().map(|(name, body, expect)| json!({ "name": name, "body": b64(body), "expect": expect })).collect();
    json!({ "writes": writes }).to_string().into_bytes()
}

#[test]
fn a_block_is_deleted_when_the_computer_saw_its_last_write_and_is_gone_from_the_changes() {
    let mut host = Host::start("delete", |_| {});
    let me = Computer::make_group(&host);
    assert_eq!(me.call(&host, "PUT", "/o/aa?expect=none", b"one"), (200, json!({ "seq": 1 })));
    assert_eq!(me.call(&host, "PUT", "/o/bb?expect=none", b"two"), (200, json!({ "seq": 2 })));
    // Not at the number it was seen at: refused, with the number it is at.
    let (status, v) = me.call(&host, "DELETE", "/o/aa?expect=7", b"");
    assert_eq!((status, v["code"].as_str(), v["message"].as_str()), (409, Some("CONFLICT"), Some("1")));
    // No such block.
    let (status, v) = me.call(&host, "DELETE", "/o/zz?expect=1", b"");
    assert_eq!((status, v["code"].as_str()), (404, Some("NOT_FOUND")));
    assert_eq!(me.call(&host, "DELETE", "/o/aa", b"").0, 400, "expect is needed");
    assert_eq!(me.call(&host, "DELETE", "/o/aa?expect=none", b"").0, 400);
    // Deleted: the group's number moves on, the block is not there to read, and not listed.
    assert_eq!(me.call(&host, "DELETE", "/o/aa?expect=1", b""), (200, json!({ "seq": 3 })));
    assert_eq!(me.send(&host, "GET", "/o/aa", b"").0, 404);
    assert_eq!(me.changed(&host), ["bb"]);
    let (_, v) = me.call(&host, "GET", "/changes?since=2", b"");
    assert_eq!((v["changes"].as_array().unwrap().len(), &v["next"]), (0, &json!(3)));
    assert_eq!(me.call(&host, "GET", "/devices", b"").1["used"], json!(3), "its bytes are free again");
    assert_eq!(me.call(&host, "DELETE", "/o/aa?expect=1", b"").0, 404, "once");
    // So after a restart; and the name can be written anew.
    host.again(|_| {});
    assert_eq!((me.send(&host, "GET", "/o/aa", b"").0, me.changed(&host)), (404, vec!["bb".to_string()]));
    assert_eq!(me.call(&host, "PUT", "/o/aa?expect=none", b"new"), (200, json!({ "seq": 4 })));
}

#[test]
fn a_batch_writes_all_its_blocks_or_none_of_them() {
    let host = Host::start("batch", |cfg| cfg.quota = 64);
    let me = Computer::make_group(&host);
    assert_eq!(me.call(&host, "PUT", "/o/aa?expect=none", b"one"), (200, json!({ "seq": 1 })));
    // Written together, numbered one after the other in the order given.
    let (status, v) = me.call(&host, "POST", "/batch", &batch_of(&[("cc", b"three", None), ("aa", b"one again", Some(1)), ("bb", b"two", None)]));
    assert_eq!((status, v), (200, json!({ "seqs": [2, 3, 4] })));
    let (status, head, body) = me.send(&host, "GET", "/o/aa", b"");
    assert_eq!((status, header(&head, "x-glyx-seq"), body), (200, Some("3".to_string()), b"one again".to_vec()));
    let mut names = me.changed(&host);
    names.sort();
    assert_eq!(names, ["aa", "bb", "cc"]);
    // Three of them did not see the last write: each named with its number now (0: none), and
    // nothing of the batch is written, not even the write that did see it.
    let (status, v) = me.call(&host, "POST", "/batch", &batch_of(&[("aa", b"x", Some(1)), ("cc", b"y", Some(2)), ("dd", b"z", Some(5)), ("bb", b"w", None)]));
    assert_eq!((status, v["code"].as_str(), &v["conflicts"]), (409, Some("CONFLICT"), &json!({ "aa": 3, "dd": 0, "bb": 4 })));
    assert_eq!(me.send(&host, "GET", "/o/cc", b"").2, b"three");
    assert_eq!(me.send(&host, "GET", "/o/dd", b"").0, 404);
    assert_eq!(me.call(&host, "GET", "/changes?since=4", b"").1["next"], json!(4));
    // The quota is the batch's as a whole: 17 bytes are kept, 47 are free.
    let half = [7u8; 30];
    let (status, v) = me.call(&host, "POST", "/batch", &batch_of(&[("ee", &half, None), ("ff", &half, None)]));
    assert_eq!((status, v["code"].as_str()), (413, Some("QUOTA")));
    assert_eq!(me.send(&host, "GET", "/o/ee", b"").0, 404);
    // What a batch must be.
    for (body, why) in [
        (batch_of(&[]), "no writes"),
        (batch_of(&[("aa", b"1", Some(3)), ("aa", b"2", Some(3))]), "a name twice"),
        (batch_of(&[("../x", b"1", None)]), "a name that is not one"),
        (batch_of(&[("gg", b"", None)]), "an empty body"),
        (br#"{"writes":[{"name":"gg","body":"not base64!","expect":null}]}"#.to_vec(), "not base64"),
        (b"[]".to_vec(), "not a batch"),
    ] {
        assert_eq!(me.call(&host, "POST", "/batch", &body).0, 400, "{why}");
    }
    let many: Vec<(String, u8)> = (0..65).map(|i| (format!("n{i}"), i)).collect();
    let many: Vec<(&str, &[u8], Option<u64>)> = many.iter().map(|(n, b)| (n.as_str(), std::slice::from_ref(b), None)).collect();
    assert_eq!(me.call(&host, "POST", "/batch", &batch_of(&many)).0, 400, "65 writes");
    assert_eq!(me.call(&host, "POST", "/batch", &batch_of(&many[..64])).1["code"].as_str(), Some("QUOTA"), "64 are taken, and past the quota");
}

#[test]
fn a_batch_may_be_larger_than_a_call_for_one_block_and_no_larger_than_a_block_once_decoded() {
    let host = Host::start("batch-large", |_| {});
    let me = Computer::make_group(&host);
    // 15 MB in base64 is 20 MB, past what a call with one block may carry.
    let part = vec![5u8; 5 * 1024 * 1024];
    let (status, v) = me.call(&host, "POST", "/batch", &batch_of(&[("a1", &part, None), ("a2", &part, None), ("a3", &part, None)]));
    assert_eq!((status, v), (200, json!({ "seqs": [1, 2, 3] })));
    // Past 16 MB once decoded: refused, said so.
    let over = vec![5u8; crate::MAX_BLOCK / 2 + 1];
    let (status, v) = me.call(&host, "POST", "/batch", &batch_of(&[("b1", &over, None), ("b2", &over, None)]));
    assert_eq!((status, v["code"].as_str()), (413, Some("TOO_LARGE")));
}

#[test]
fn head_says_whether_a_block_is_there_and_at_which_write_with_no_body() {
    let host = Host::start("head", |_| {});
    let me = Computer::make_group(&host);
    assert_eq!(me.call(&host, "PUT", "/o/aa?expect=none", b"some body").0, 200);
    let (status, head, body) = me.send(&host, "HEAD", "/o/aa", b"");
    assert_eq!((status, header(&head, "x-glyx-seq"), body.len()), (200, Some("1".to_string()), 0));
    let (status, _, body) = me.send(&host, "HEAD", "/o/zz", b"");
    assert_eq!((status, body.len()), (404, 0));
    // Signed as HEAD: a signature made for a GET does not pass for it.
    let path = format!("/v1/g/{}/o/aa", me.group);
    let signed = me.sign("GET", &path, b"");
    let headers: Vec<(&str, &str)> = signed.iter().map(|(k, v)| (*k, v.as_str())).collect();
    assert_eq!(host.send("HEAD", &path, &headers, b"").0, 401);
}

/// A session `age` ms old on a server with no account, and the header that carries it.
fn session_aged(tag: &str, age: u64) -> (std::sync::Arc<crate::App>, axum::http::HeaderMap) {
    let dir = std::env::temp_dir().join(format!("glyx-sync-api-{tag}-{}", std::process::id()));
    let store = crate::store::Store::open(&dir).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let app = crate::App {
        cfg: Config::new("127.0.0.1:0".parse().unwrap(), dir),
        store: std::sync::Mutex::new(store),
        sessions: Default::default(),
        nonces: Default::default(),
        wakes: Default::default(),
        guesses: Default::default(),
        login_misses: Default::default(),
        web_sessions: Default::default(),
        sso: Default::default(),
        started: 0,
        checks: Default::default(),
        mail: None,
        pending: Default::default(),
    };
    let token = app.new_session("owner");
    app.sessions.lock().unwrap().get_mut(&token).unwrap().1 -= age;
    let mut headers = axum::http::HeaderMap::new();
    headers.insert("authorization", format!("Bearer {token}").parse().unwrap());
    (std::sync::Arc::new(app), headers)
}

#[test]
fn a_session_past_its_first_minutes_removes_no_computer_and_still_carries_the_code_of_a_change_begun() {
    use axum::extract::{ConnectInfo, Path, State};
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let from = ConnectInfo("192.0.2.9:1".parse::<SocketAddr>().unwrap());
    let code = axum::body::Bytes::from_static(br#"{"code":"000000"}"#);
    let said = |r: Result<axum::Json<Value>, super::Refusal>| match r {
        Err(super::Refusal::No(f)) => f.1,
        _ => "",
    };
    for (age, fresh) in [(0, true), (crate::FRESH_MS + 1000, false)] {
        let (app, headers) = session_aged(if fresh { "fresh" } else { "aged" }, age);
        // Removing a computer is a change of the account: only by a session just made. (With
        // one it goes on to the account, which this server does not have.)
        let removed = runtime.block_on(super::account_remove_device(State(app.clone()), headers.clone(), Path("d".into()))).err().map(|f| f.1);
        assert_eq!(removed, Some(if fresh { "NOT_FOUND" } else { "SIGNED_OUT" }));
        // The code that ends a change goes with either: it is the proof. (None waits here.)
        let on = said(runtime.block_on(super::account::totp_on(State(app.clone()), from, headers.clone(), code.clone())));
        let verified = said(runtime.block_on(super::account::email_verify(State(app.clone()), from, headers.clone(), code.clone())));
        assert!(on != "SIGNED_OUT" && !on.is_empty() && verified == "NO_CODE", "{on} {verified}");
        // Beginning one does not.
        let begun = runtime.block_on(super::account::totp_new(State(app), headers)).err().map(|f| f.1);
        assert_eq!(begun == Some("SIGNED_OUT"), !fresh);
    }
}

/// Groups with no account are a few from one address at a time, with keys no larger than Glyx
/// makes them: each is kept in memory and on disk for as long as the server has its folder.
#[test]
fn groups_with_no_account_are_few_from_one_address_and_their_keys_small() {
    let host = Host::start("groups-limit", |_| {});
    let device = json!({ "id": "d1", "name": "one", "sign_pub": b64(&[3u8; 32]), "agree_pub": b64(&[2u8; 32]) });
    let make = |n: u32, wrap: &str, keyring: Value| {
        let group = json!({ "group": format!("g{n:016}"), "root_pub": b64(&[1u8; 32]), "recovery_id": format!("rec{n}"), "recovery_wrap": wrap, "keyring": keyring, "device": device });
        host.call("POST", "/v1/groups", &[], &group).0
    };
    // Refused for their size before they count as groups made.
    assert_eq!(make(0, &"x".repeat(5000), Value::Null), 400);
    assert_eq!(make(0, "x", json!({ "epochs": { "1": "k".repeat(70_000) } })), 400);
    for n in 1..=crate::GROUPS {
        assert_eq!(make(n, "x", json!({ "epochs": {} })), 200, "group {n}");
    }
    assert_eq!(make(crate::GROUPS + 1, "x", Value::Null), 429);
}

/// An order to erase goes to the removed computer with the proof the computer that gave it made
/// of it, as it came: the server keeps it, and cannot make one (it holds no key of the space).
#[test]
fn an_order_to_erase_is_handed_over_with_the_proof_a_computer_of_the_group_made_of_it() {
    use ring::signature::KeyPair as _;
    let mut host = Host::start("erase-proof", |_| {});
    let one = Computer::make_group(&host);
    let join = |host: &Host, id: &str, seed: u8| {
        let key = ring::signature::Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap();
        let device = json!({ "id": id, "name": id, "sign_pub": b64(key.public_key().as_ref()), "agree_pub": b64(&[5u8; 32]) });
        let joined = host.call("POST", &format!("/v1/g/{}/devices", one.group), &[], &json!({ "via": "recovery", "proof": "rec1", "device": device }));
        assert_eq!(joined.0, 200, "{:?}", joined.2);
        Computer { group: one.group.clone(), id: id.into(), key }
    };
    let (two, three) = (join(&host, "d2", 21), join(&host, "d3", 22));
    let coded = |v: &Value| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string());
    // An order with no proof (a Glyx before proofs): said, with none.
    assert_eq!(one.call(&host, "DELETE", "/devices/d2?erase=1", b"").0, 200);
    let told = two.call(&host, "GET", "/changes?since=0", b"");
    assert_eq!((told.0, told.1["code"].as_str(), &told.1["proof"]), (403, Some("ERASE"), &Value::Null));
    // With one: given as it came, to that computer, at any of its calls.
    let said = json!({ "at": 5, "tags": { "1": "abc", "2": "def" } });
    assert_eq!(one.call(&host, "DELETE", &format!("/devices/d3?erase=1&proof={}", coded(&said)), b"").0, 200);
    for path in ["/changes?since=0", "/devices", "/keyring"] {
        let told = three.call(&host, "GET", path, b"");
        assert_eq!((told.0, told.1["code"].as_str(), &told.1["proof"]), (403, Some("ERASE"), &said), "{path}");
    }
    // Said again with another (the key moved on meanwhile): that one stands; an order with none
    // leaves it; and it is kept when the server starts again.
    let again = json!({ "at": 6, "tags": { "3": "ghi" } });
    assert_eq!(one.call(&host, "DELETE", &format!("/devices/d3?erase=1&proof={}", coded(&again)), b"").0, 200);
    assert_eq!(one.call(&host, "DELETE", "/devices/d3?erase=1", b"").0, 200);
    assert_eq!(three.call(&host, "GET", "/devices", b"").1["proof"], again);
    host.again(|_| {});
    assert_eq!(three.call(&host, "GET", "/devices", b"").1["proof"], again);
    // What is not a proof is refused, and so is one far larger than any Glyx makes.
    let large = json!({ "at": 7, "tags": { "1": "x".repeat(super::MAX_ERASE_PROOF) } });
    for bad in ["not-base64!", &coded(&json!("a word")), &coded(&large)] {
        let refused = one.call(&host, "DELETE", &format!("/devices/d2?erase=1&proof={bad}"), b"");
        assert_eq!((refused.0, refused.1["code"].as_str()), (400, Some("BAD_REQUEST")), "{bad:.40}");
    }
    // A removal with no order to erase carries none, whatever comes with it.
    let four = join(&host, "d4", 23);
    assert_eq!(one.call(&host, "DELETE", &format!("/devices/d4?proof={}", coded(&said)), b"").0, 200);
    let told = four.call(&host, "GET", "/devices", b"");
    assert_eq!((told.1["code"].as_str(), told.1.get("proof")), (Some("REMOVED"), None));
}

/// A computer removed by another leaves the key to move on until a keyring says it did: the one
/// that removed it does so next, and when it never gets there (the network drops, Glyx is
/// closed), whichever computer comes first is told to.
#[test]
fn a_removal_leaves_the_key_to_move_on_until_a_keyring_says_it_did() {
    let host = Host::start("rotate-due", |_| {});
    let one = Computer::make_group(&host);
    let two = json!({ "id": "d2", "name": "two", "sign_pub": b64(&[4u8; 32]), "agree_pub": b64(&[5u8; 32]) });
    let joined = host.call("POST", &format!("/v1/g/{}/devices", one.group), &[], &json!({ "via": "recovery", "proof": "rec1", "device": two }));
    assert_eq!(joined.0, 200, "{:?}", joined.2);
    let rotate = || one.call(&host, "GET", "/changes?since=0", b"").1["rotate"].clone();
    assert_eq!(rotate(), json!(false));
    assert_eq!(one.call(&host, "DELETE", "/devices/d2", b"").0, 200);
    assert_eq!(rotate(), json!(true), "the remover went before it moved the key on");
    // A keyring that is not the key moving on (a computer marked) leaves it to do.
    let version = one.call(&host, "GET", "/keyring", b"").1["version"].clone();
    let put = |version: &Value, rotated: bool| one.call(&host, "PUT", "/keyring", json!({ "keyring": { "epochs": {} }, "version": version, "rotated": rotated }).to_string().as_bytes());
    assert_eq!(put(&version, false).0, 200);
    assert_eq!(rotate(), json!(true));
    let version = one.call(&host, "GET", "/keyring", b"").1["version"].clone();
    assert_eq!(put(&version, true).0, 200);
    assert_eq!(rotate(), json!(false));
}
