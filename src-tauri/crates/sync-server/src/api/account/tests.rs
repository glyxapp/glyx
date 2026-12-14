//! The second step at sign-in and the email, against a running server: a code of the
//! authenticator taken once and one step either side, backup codes once, a sign-in that needs a
//! code, turning it off with one, wrong codes counted; an email address verified through a small
//! SMTP sink, a code by email at a new computer and none at a computer of the group, the note to
//! the owner when a computer joins.

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use serde_json::{json, Value};

use crate::second::{self, STEP_MS};
use crate::store::now_ms;
use crate::{serve, Config, Running};

/// A server for one test, on a data folder of its own.
struct Host {
    /// Runs the server while the test calls it.
    _runtime: tokio::runtime::Runtime,
    dir: PathBuf,
    running: Option<Running>,
    addr: SocketAddr,
}

impl Host {
    fn start(tag: &str, tune: impl FnOnce(&mut Config)) -> Host {
        let dir = std::env::temp_dir().join(format!("glyx-sync-second-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let mut cfg = Config::new("127.0.0.1:0".parse().unwrap(), dir.clone());
        cfg.settle_ms = 0;
        // The test says which address each call is from (`X-Forwarded-For`), as a proxy would.
        cfg.proxies = vec!["127.0.0.1".parse().unwrap()];
        tune(&mut cfg);
        let running = runtime.block_on(serve(cfg)).unwrap();
        Host { addr: running.addr, _runtime: runtime, dir, running: Some(running) }
    }

    /// A call: its status and its body.
    fn call(&self, method: &str, path: &str, headers: &[(&str, String)], body: &Value) -> (u16, Value) {
        let body = if body.is_null() { String::new() } else { body.to_string() };
        let mut stream = TcpStream::connect(self.addr).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let extra: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
        // One write: `write!` sends each piece on its own, and a handler that does not read the
        // body (totp_new) may answer and close before the body comes; the body then lands on a
        // closed socket, the server resets, and Windows drops the answer not yet read (10053).
        let request = format!("{method} {path} HTTP/1.1\r\nhost: test\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n{body}", body.len());
        stream.write_all(request.as_bytes()).unwrap();
        let mut answer = Vec::new();
        let began = std::time::Instant::now();
        let read = stream.read_to_end(&mut answer);
        // Said in full when it fails.
        let at = answer.windows(4).position(|w| w == b"\r\n\r\n").unwrap_or_else(|| {
            panic!("no answer to {method} {path} after {:?} ({read:?}): {:?}", began.elapsed(), String::from_utf8_lossy(&answer))
        });
        let status = String::from_utf8_lossy(&answer[..at]).split(' ').nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_slice(&answer[at + 4..]).unwrap_or(Value::Null))
    }

    /// A call from address `ip`, signed in with `session` when there is one.
    fn from(&self, ip: &str, session: Option<&str>, method: &str, path: &str, body: &Value) -> (u16, Value) {
        let mut headers = vec![("x-forwarded-for", ip.to_string())];
        if let Some(s) = session {
            headers.push(("authorization", format!("Bearer {s}")));
        }
        self.call(method, path, &headers, body)
    }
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

/// The key Glyx would make from the password: any 32 bytes do for the server.
fn auth(n: u8) -> String {
    b64(&[n; 32])
}

fn make_account(host: &Host, login: &str) {
    let kdf = json!({ "alg": "argon2id", "salt": b64(&[1u8; 16]), "m": 65536, "t": 3, "p": 1 });
    assert_eq!(host.from("192.0.2.1", None, "POST", "/v1/accounts", &json!({ "login": login, "auth": auth(7), "kdf": kdf })).0, 200);
}

fn sign_in(host: &Host, ip: &str, login: &str, code: &str) -> (u16, Value) {
    host.from(ip, None, "POST", "/v1/sessions", &json!({ "login": login, "auth": auth(7), "code": code }))
}

/// The code of step `n` of the authenticator whose secret, in base32, is `secret`.
fn code_at(secret: &str, n: u64) -> String {
    second::hotp(&second::base32_decode(secret), n)
}

#[test]
fn a_new_password_needs_the_one_it_has_besides_a_session() {
    let host = Host::start("password", |_| {});
    make_account(&host, "owner");
    let session = sign_in(&host, "192.0.2.1", "owner", "").1["session"].as_str().unwrap().to_string();
    let kdf = json!({ "alg": "argon2id", "salt": b64(&[2u8; 16]), "m": 65536, "t": 3, "p": 1 });
    let put = |old: Option<String>| host.from("192.0.2.1", Some(&session), "PUT", "/v1/account/password", &json!({ "auth": auth(8), "kdf": kdf, "old": old }));
    // A session alone (one let out, say) sets no new password; nor does a wrong one with it.
    assert_eq!(put(None).1["code"], "WRONG_LOGIN");
    assert_eq!(put(Some(auth(9))).1["code"], "WRONG_LOGIN");
    assert_eq!(sign_in(&host, "192.0.2.2", "owner", "").0, 200, "the password it had still signs in");
    // The one it has: the new one signs in, the old no longer does.
    assert_eq!(put(Some(auth(7))).0, 200);
    let with = |n: u8| host.from("192.0.2.3", None, "POST", "/v1/sessions", &json!({ "login": "owner", "auth": auth(n), "code": "" })).0;
    assert_eq!((with(8), with(7)), (200, 401));
}

#[test]
fn the_second_step_is_asked_at_each_sign_in_its_codes_taken_once_and_it_is_turned_off_with_one() {
    let host = Host::start("totp", |_| {});
    make_account(&host, "owner");
    let (status, v) = sign_in(&host, "192.0.2.1", "owner", "");
    assert_eq!(status, 200, "off: the password is enough");
    let session = v["session"].as_str().unwrap().to_string();
    let me = |method: &str, path: &str, body: &Value| host.from("192.0.2.1", Some(&session), method, path, body);
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"], json!({ "totp": false, "backup": 0, "email": null, "mail": false }));

    // Set up: nothing to turn on before it, a wrong code does not turn it on, a right one does.
    assert_eq!(me("POST", "/v1/account/totp/on", &json!({ "code": "123456" })).1["code"], "NO_SETUP");
    let (status, setup) = me("POST", "/v1/account/totp", &json!({}));
    let secret = setup["secret"].as_str().unwrap().to_string();
    assert_eq!((status, secret.len()), (200, 32));
    assert_eq!(setup["uri"], json!(format!("otpauth://totp/Glyx%20sync:owner?secret={secret}&issuer=Glyx%20sync&algorithm=SHA1&digits=6&period=30")));
    let s = now_ms() / STEP_MS;
    assert_eq!(me("POST", "/v1/account/totp/on", &json!({ "code": code_at(&secret, s + 5) })).1["code"], "WRONG_CODE");
    let (status, on) = me("POST", "/v1/account/totp/on", &json!({ "code": code_at(&secret, s) }));
    assert_eq!(status, 200, "{on}");
    let backup: Vec<String> = on["backup"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_string()).collect();
    assert!(backup.len() == 10 && backup.iter().all(|c| c.len() == 11 && c.as_bytes()[5] == b'-'), "{backup:?}");
    assert_eq!(me("POST", "/v1/account/totp", &json!({})).1["code"], "ON", "on already");
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"], json!({ "totp": true, "backup": 10, "email": null, "mail": false }));
    // The secret is kept sealed: accounts.json alone does not give it away.
    let kept = std::fs::read_to_string(host.dir.join("accounts.json")).unwrap();
    assert!(kept.contains("\"totp\"") && !kept.contains(&secret), "{kept}");

    // A sign-in needs a code now. One step ahead is taken (a clock a little off), once; one from
    // before the last taken is not.
    let (status, v) = sign_in(&host, "192.0.2.2", "owner", "");
    assert_eq!((status, v["code"].as_str(), v["how"].as_str()), (401, Some("CODE_NEEDED"), Some("totp")));
    let next = code_at(&secret, s + 1);
    assert_eq!(sign_in(&host, "192.0.2.2", "owner", &next).0, 200);
    assert_eq!(sign_in(&host, "192.0.2.2", "owner", &next).1["code"], "WRONG_CODE", "the same code twice");
    assert_eq!(sign_in(&host, "192.0.2.2", "owner", &code_at(&secret, s)).1["code"], "WRONG_CODE", "one from before");
    // A wrong password is said so before any code is looked at.
    assert_eq!(host.from("192.0.2.2", None, "POST", "/v1/sessions", &json!({ "login": "owner", "auth": auth(8), "code": next })).1["code"], "WRONG_LOGIN");
    // A backup code, in any case, once.
    assert_eq!(sign_in(&host, "192.0.2.3", "owner", &backup[0].to_lowercase()).0, 200);
    assert_eq!(sign_in(&host, "192.0.2.3", "owner", &backup[0]).1["code"], "WRONG_CODE");
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"]["backup"], 9);

    // Wrong codes count as wrong guesses: past twenty from one address, it is refused.
    for n in 0..21 {
        assert_eq!(sign_in(&host, "198.51.100.7", "owner", "000000").1["code"], "WRONG_CODE", "wrong code {n}");
    }
    assert_eq!(sign_in(&host, "198.51.100.7", "owner", &backup[1]).0, 429);

    // Turning it off needs the password and a code.
    let off = |auth_n: u8, code: &str| host.from("192.0.2.4", None, "POST", "/v1/account/totp/off", &json!({ "login": "owner", "auth": auth(auth_n), "code": code }));
    assert_eq!(off(7, "").1["code"], "CODE_NEEDED");
    assert_eq!(off(8, &backup[1]).1["code"], "WRONG_LOGIN");
    assert_eq!(off(7, "000000").1["code"], "WRONG_CODE");
    assert_eq!(off(7, &backup[1]).0, 200);
    assert_eq!(sign_in(&host, "192.0.2.4", "owner", "").0, 200, "off: the password is enough again");
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"], json!({ "totp": false, "backup": 0, "email": null, "mail": false }));
    assert_eq!(off(7, "").0, 200, "off already");
}

/// A mail server that takes every message and keeps it: just enough SMTP for lettre.
struct Sink {
    addr: SocketAddr,
    got: Arc<Mutex<Vec<(String, String)>>>,
}

impl Sink {
    fn start() -> Sink {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (addr, got) = (listener.local_addr().unwrap(), Arc::new(Mutex::new(Vec::new())));
        let kept = got.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let kept = kept.clone();
                std::thread::spawn(move || Sink::serve(stream, &kept));
            }
        });
        Sink { addr, got }
    }

    fn serve(stream: TcpStream, kept: &Mutex<Vec<(String, String)>>) {
        let mut out = stream.try_clone().unwrap();
        let mut lines = BufReader::new(stream);
        let mut say = |s: &str| {
            let _ = out.write_all(s.as_bytes());
        };
        say("220 sink ESMTP\r\n");
        let mut to = String::new();
        loop {
            let mut line = String::new();
            if lines.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let upper = line.to_ascii_uppercase();
            if upper.starts_with("RCPT TO:") {
                to = line[8..].trim().trim_matches(['<', '>']).to_string();
                say("250 OK\r\n");
            } else if upper.starts_with("DATA") {
                say("354 go on\r\n");
                let mut message = String::new();
                loop {
                    let mut l = String::new();
                    if lines.read_line(&mut l).unwrap_or(0) == 0 || l == ".\r\n" {
                        break;
                    }
                    message.push_str(&l);
                }
                kept.lock().unwrap().push((to.clone(), message));
                say("250 kept\r\n");
            } else if upper.starts_with("QUIT") {
                say("221 bye\r\n");
                return;
            } else {
                // EHLO, MAIL FROM, RSET, NOOP: all fine. No AUTH, no STARTTLS offered.
                say("250 sink\r\n");
            }
        }
    }

    fn url(&self) -> String {
        format!("smtp://{}", self.addr)
    }

    /// The `n`-th mail to `to` (from 1), waited for 5 s at most.
    fn wait(&self, to: &str, n: usize) -> String {
        for _ in 0..100 {
            if let Some((_, m)) = self.got.lock().unwrap().iter().filter(|(t, _)| t == to).nth(n - 1) {
                // Lines cut by quoted-printable, put back.
                return m.replace("=\r\n", "");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("no mail {n} to {to}: {:?}", self.got.lock().unwrap());
    }

    fn count(&self, to: &str) -> usize {
        self.got.lock().unwrap().iter().filter(|(t, _)| t == to).count()
    }
}

/// The code a mail carries: its line of 6 digits.
fn code_in(mail: &str) -> String {
    mail.lines().map(str::trim).find(|l| l.len() == 6 && l.bytes().all(|b| b.is_ascii_digit())).unwrap_or_else(|| panic!("no code in {mail}")).to_string()
}

/// A computer of a group, which signs its calls as Glyx does.
struct Pc {
    id: String,
    key: ring::signature::Ed25519KeyPair,
}

impl Pc {
    fn new(id: &str, seed: u8) -> Pc {
        Pc { id: id.into(), key: ring::signature::Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap() }
    }

    fn device(&self, name: &str) -> Value {
        use ring::signature::KeyPair as _;
        json!({ "id": self.id, "name": name, "sign_pub": b64(self.key.public_key().as_ref()), "agree_pub": b64(&[2u8; 32]) })
    }

    /// A call signed by this computer, from address `ip`.
    fn call(&self, host: &Host, ip: &str, method: &str, path: &str, body: &Value) -> (u16, Value) {
        let raw = if body.is_null() { String::new() } else { body.to_string() };
        let (time, nonce) = (now_ms(), crate::api::random_hex(16));
        let sig = self.key.sign(crate::signing_input(method, path, raw.as_bytes(), time, &nonce).as_bytes());
        let headers = [("x-forwarded-for", ip.to_string()), ("x-glyx-device", self.id.clone()), ("x-glyx-time", time.to_string()), ("x-glyx-nonce", nonce), ("x-glyx-sig", b64(sig.as_ref()))];
        host.call(method, path, &headers, body)
    }
}

#[test]
fn an_email_is_the_accounts_once_its_code_comes_back_and_a_new_computer_is_asked_a_code_sent_to_it() {
    // Without --mail: no mail, and no email to give.
    let plain = Host::start("no-mail", |_| {});
    make_account(&plain, "owner");
    let session = sign_in(&plain, "192.0.2.1", "owner", "").1["session"].as_str().unwrap().to_string();
    assert_eq!(plain.call("GET", "/v1/info", &[], &Value::Null).1["mail"], false);
    assert_eq!(plain.from("192.0.2.1", Some(&session), "PUT", "/v1/account/email", &json!({ "email": "owner@example.test" })).1["code"], "NO_MAIL");

    let sink = Sink::start();
    let host = Host::start("mail", |cfg| cfg.mail = Some((sink.url(), "Glyx sync <sync@example.test>".into())));
    assert_eq!(host.call("GET", "/v1/info", &[], &Value::Null).1["mail"], true);
    make_account(&host, "owner");
    let session = sign_in(&host, "192.0.2.1", "owner", "").1["session"].as_str().unwrap().to_string();
    let me = |method: &str, path: &str, body: &Value| host.from("192.0.2.1", Some(&session), method, path, body);
    const TO: &str = "owner@example.test";

    // An address: a code goes to it, and it is the account's once the code comes back.
    assert_eq!(me("PUT", "/v1/account/email", &json!({ "email": "not an address" })).0, 400);
    assert_eq!(me("PUT", "/v1/account/email", &json!({ "email": TO })), (200, json!({ "sent": TO })));
    let mail = sink.wait(TO, 1);
    assert!(mail.contains("Subject: Your Glyx sync code") && mail.contains("<sync@example.test>") && mail.contains("To: owner@example.test"), "{mail}");
    let code = code_in(&mail);
    let wrong = if code == "111111" { "222222" } else { "111111" };
    assert_eq!(me("POST", "/v1/account/email/verify", &json!({ "code": wrong })).1["code"], "WRONG_CODE");
    assert_eq!(me("POST", "/v1/account/email/verify", &json!({ "code": code })), (200, json!({ "email": TO })));
    assert_eq!(me("POST", "/v1/account/email/verify", &json!({ "code": code })).1["code"], "NO_CODE", "used up");
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"], json!({ "totp": false, "backup": 0, "email": TO, "mail": true }));

    // A new computer (no computer of the group signs the call): a code by email.
    let (status, v) = sign_in(&host, "203.0.113.5", "owner", "");
    assert_eq!((status, v["code"].as_str(), v["how"].as_str()), (401, Some("CODE_NEEDED"), Some("email")));
    let mail = sink.wait(TO, 2);
    assert!(mail.contains("Subject: Your Glyx sync sign-in code"), "{mail}");
    // Asked again within the minute: the same code stands, and no second mail goes.
    assert_eq!(sign_in(&host, "203.0.113.5", "owner", "").1["how"], "email");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(sink.count(TO), 2);
    let code = code_in(&mail);
    assert_eq!(sign_in(&host, "203.0.113.5", "owner", if code == "111111" { "222222" } else { "111111" }).1["code"], "WRONG_CODE");
    let (status, v) = sign_in(&host, "203.0.113.5", "owner", &code);
    assert_eq!(status, 200, "{v}");
    assert_ne!(sign_in(&host, "203.0.113.5", "owner", &code).0, 200, "used up");
    let session = v["session"].as_str().unwrap().to_string();

    // The account's group, made from this computer: it signs its sign-ins, and is asked no code.
    let home = Pc::new("d1", 9);
    let made = host.from("203.0.113.5", None, "POST", "/v1/groups", &json!({
        "session": session, "group": "g0123456789abcdef", "root_pub": b64(&[1u8; 32]), "recovery_id": "rec1", "recovery_wrap": "x", "password_wrap": "y", "device": home.device("HOME"),
    }));
    assert_eq!(made.0, 200, "{:?}", made.1);
    let (status, v) = home.call(&host, "203.0.113.5", "POST", "/v1/sessions", &json!({ "login": "owner", "auth": auth(7) }));
    assert_eq!(status, 200, "a computer of the group: {v}");
    assert_eq!(home.call(&host, "203.0.113.5", "GET", "/v1/g/g0123456789abcdef/account", &Value::Null).1, json!({ "login": "owner", "second": { "totp": false, "backup": 0, "email": TO, "mail": true } }));

    // Another computer joins: the owner is told, with its name, when and from where.
    let laptop = Pc::new("d2", 10);
    let joined = host.from("198.51.100.20", None, "POST", "/v1/g/g0123456789abcdef/devices", &json!({ "via": "login", "proof": v["session"], "device": laptop.device("LAPTOP") }));
    assert_eq!(joined.0, 200, "{:?}", joined.1);
    let mail = sink.wait(TO, 4);
    assert!(mail.contains("Subject: LAPTOP joined your Glyx sync group") && mail.contains("LAPTOP joined your Glyx sync group at ") && mail.contains(" UTC on "), "{mail}");
    assert!(mail.contains("from 198.51.100.20 (signed in with your password)") && mail.contains("If this was not you, remove it"), "{mail}");

    // With the authenticator on, it is asked instead of the email, even of a computer of the group.
    let session = v["session"].as_str().unwrap().to_string();
    let me = |method: &str, path: &str, body: &Value| host.from("192.0.2.1", Some(&session), method, path, body);
    let secret = me("POST", "/v1/account/totp", &json!({})).1["secret"].as_str().unwrap().to_string();
    assert_eq!(me("POST", "/v1/account/totp/on", &json!({ "code": code_at(&secret, now_ms() / STEP_MS) })).0, 200);
    assert_eq!(sign_in(&host, "203.0.113.6", "owner", "").1["how"], "totp");
    assert_eq!(home.call(&host, "203.0.113.5", "POST", "/v1/sessions", &json!({ "login": "owner", "auth": auth(7) })).1["how"], "totp");
    assert_eq!(sink.count(TO), 4, "no code by email meanwhile");

    // The address is removed: it is told.
    assert_eq!(me("DELETE", "/v1/account/email", &Value::Null).0, 200);
    assert!(sink.wait(TO, 5).contains("no longer has this email"));
    assert_eq!(me("GET", "/v1/account", &Value::Null).1["second"]["email"], Value::Null);
}

#[test]
fn a_few_accounts_are_made_from_one_address_at_a_time_and_the_page_is_served_with_its_icon() {
    let host = Host::start("signups", |_| {});
    let kdf = json!({ "alg": "argon2id", "salt": b64(&[3u8; 16]), "m": 65536, "t": 3, "p": 1 });
    let make = |ip: &str, login: &str| host.from(ip, None, "POST", "/v1/accounts", &json!({ "login": login, "auth": auth(7), "kdf": kdf }));
    // Five from one address in ten minutes, the sixth refused; another address is not held up.
    for n in 0..5 {
        assert_eq!(make("198.51.100.7", &format!("user{n}")).0, 200);
    }
    let (status, said) = make("198.51.100.7", "user5");
    assert_eq!((status, said["code"].as_str()), (429, Some("SLOW_DOWN")));
    assert_eq!(make("198.51.100.8", "user5").0, 200);
    // A login taken counts as a try: guessing which ones exist is as slow.
    assert_eq!(make("198.51.100.9", "user5").1["code"], "TAKEN");
    // The page's icon, under the page's rules, which let it show its own pictures and no other.
    let mut stream = TcpStream::connect(host.addr).unwrap();
    stream.write_all(b"GET /favicon.svg HTTP/1.1\r\nhost: test\r\nconnection: close\r\n\r\n").unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    let head = answer.split("\r\n\r\n").next().unwrap().to_lowercase();
    assert!(head.starts_with("http/1.1 200") && head.contains("content-type: image/svg+xml") && head.contains("img-src 'self'"), "{head}");
    assert!(answer.contains("<svg"));
}
