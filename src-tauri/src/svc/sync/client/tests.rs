//! This computer's side against a real server: glyx-sync run inside the test, on a port and a
//! data folder of its own, reached by real calls.

use std::path::PathBuf;

use super::*;
use crate::svc::storage::{Decl, StateKey, Storage, Write};
use crate::svc::sync::engine::{Engine, Index};

const P: &str = "glyx.test";

/// A server for one test, stopped and its folder removed when the test ends.
pub(in crate::svc::sync) struct Host {
    dir: PathBuf,
    pub url: String,
    running: Option<glyx_sync_server::Running>,
}

impl Host {
    pub fn start(test: &str, tune: impl FnOnce(&mut glyx_sync_server::Config)) -> Host {
        let dir = std::env::temp_dir().join(format!("glyx-sync-host-{test}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut cfg = glyx_sync_server::Config::new("127.0.0.1:0".parse().unwrap(), dir.join("server"));
        // A test's server takes signed calls from its first moment, unless the test is about that.
        cfg.settle_ms = 0;
        tune(&mut cfg);
        let running = wait(glyx_sync_server::serve(cfg)).unwrap();
        Host { url: format!("http://{}", running.addr), dir, running: Some(running) }
    }

    fn server(&self) -> Arc<Server> {
        Server::new(&self.url).unwrap()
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

/// A computer: a member, its store and its engine.
struct Pc {
    member: Member,
    store: Arc<Storage>,
    engine: Engine,
    decls: Vec<Decl>,
}

fn pc(host: &Host, id: &str, member: Member) -> Pc {
    let decls = crate::plugins::decls_from_raw(P, &json!({ "notes": { "scope": "plugin", "kind": "user", "shape": "map" }, "draft": { "scope": "plugin", "kind": "user" } }));
    let store = Arc::new(Storage::new(host.dir.join(id)));
    store.declare(std::collections::HashMap::from([(P.to_string(), decls.clone())]));
    let engine = Engine::new(store.clone(), Box::new(member.transport()), member.keys.clone(), &member.signer.device, Index::default());
    Pc { member, store, engine, decls }
}

impl Pc {
    fn write(&mut self, key: &str, w: Write) {
        let decl = self.decls.iter().find(|d| d.matches(key)).unwrap().clone();
        self.store.state_write_at(StateKey { plugin: P, lab: None, key }, &decl, w, 1, now_ms()).unwrap();
        self.engine.note(P, &[key.to_string()]);
    }

    /// A round as the service runs it: a block sealed with a key this computer lacks has it ask
    /// the keyring and read again.
    fn round(&mut self) -> Result<crate::svc::sync::engine::Round, Failure> {
        let r = self.engine.round(Duration::ZERO, now_ms())?;
        if r.need_keys && self.member.refresh_keys()? {
            self.engine.keys = self.member.keys.clone();
            return self.engine.round(Duration::ZERO, now_ms());
        }
        Ok(r)
    }

    fn get(&self, key: &str) -> Value {
        self.store.get(P, key)
    }
}

fn patch(v: Value) -> Write {
    Write::Patch { patch: v, default: None }
}

#[test]
fn made_at_the_office_by_day_joined_at_home_at_night() {
    let host = Host::start("day", |_| {});
    let info = host.server().info().unwrap();
    assert_eq!((info["name"].as_str(), info["proto"].as_u64()), (Some("glyx-sync"), Some(1)));
    // At the office: an account, a group, the first notes. The recovery key is shown once.
    let (office, recovery) = Member::create(host.server(), "OFFICE", Some(Login { login: "Son@Example.com", password: "correct horse battery", new: true, code: None })).unwrap();
    assert_eq!((recovery.len(), office.login.as_deref()), (26 + 5 + 1, Some("son@example.com")));
    let mut office = pc(&host, "office", office);
    office.write("notes", patch(json!({ "n1": { "text": "written at the office" } })));
    office.write("draft", Write::Set(json!("a secret thought")));
    assert_eq!(office.round().unwrap().pushed, 2);
    // The server keeps nothing it can read: no key's name, no word of the notes.
    let kept: Vec<u8> = walk(&host.dir.join("server")).into_iter().flat_map(|p| std::fs::read(p).unwrap_or_default()).collect();
    for word in ["written at the office", "a secret thought", "glyx.test", "\"notes\""] {
        assert!(!kept.windows(word.len()).any(|w| w == word.as_bytes()), "the server holds {word:?}");
    }
    // An invite is made before going home. The office computer is then off.
    let (code, expires) = office.member.invite(7).unwrap();
    assert!(code.len() == 17 && expires > now_ms() + 6 * 86_400_000, "{code}");
    let waiting = office.member.devices().unwrap();
    assert_eq!((waiting["devices"].as_array().unwrap().len(), waiting["invites"].as_array().unwrap().len()), (1, 1));
    // At home, hours later: the code, typed in lower case with spaces.
    let typed = code.to_lowercase().replace('-', " ");
    let mut home = pc(&host, "home", Member::join_invite(host.server(), &typed, "HOME").unwrap());
    assert_eq!(home.round().unwrap().pulled, 2);
    assert_eq!(home.get("notes"), json!({ "n1": { "text": "written at the office" } }));
    assert_eq!(home.get("draft"), json!("a secret thought"));
    // The code was used up; a wrong one, and one mistyped, are told apart.
    assert!(Member::join_invite(host.server(), &code, "THIEF").unwrap_err().contains("used"));
    // (One slip in 32 happens to pass the code's check character: one that does not is tried.)
    let slip = "ABCDEFGH".chars().map(|c| format!("{c}{}", &code[1..])).find(|s| *s != code && crypto::bytes_of(s, crypto::INVITE_BYTES).is_none()).unwrap();
    assert!(Member::join_invite(host.server(), &slip, "X").unwrap_err().contains("mistyped"));
    // What home writes is at the office the next morning.
    home.write("notes", patch(json!({ "n2": { "text": "written at home" } })));
    home.round().unwrap();
    office.round().unwrap();
    assert_eq!(office.get("notes")["n2"]["text"], "written at home");
    // A third computer signs in: no code, nothing carried, no other computer on.
    let mut laptop = pc(&host, "laptop", Member::join_login(host.server(), "son@example.com", "correct horse battery", None, "LAPTOP").unwrap());
    laptop.round().unwrap();
    assert_eq!(laptop.get("notes").as_object().unwrap().len(), 2);
    assert!(Member::join_login(host.server(), "son@example.com", "correct horse battery!", None, "X").unwrap_err().contains("not right"));
    assert!(Member::join_login(host.server(), "nobody@example.com", "correct horse battery", None, "X").unwrap_err().contains("not right"));
    // A fourth comes back with the recovery key alone.
    let mut spare = pc(&host, "spare", Member::join_recovery(host.server(), &recovery, "SPARE").unwrap());
    spare.round().unwrap();
    assert_eq!(spare.get("draft"), json!("a secret thought"));
    assert!(Member::join_recovery(host.server(), &crypto::code_of(&[1u8; crypto::RECOVERY_BYTES], 5), "X").is_err());
    // Everyone sees who is in, and how each came.
    let group = home.member.devices().unwrap();
    let mut who: Vec<(String, String)> = group["devices"].as_array().unwrap().iter().map(|d| (d["name"].as_str().unwrap().to_string(), d["via"].as_str().unwrap().to_string())).collect();
    who.sort();
    assert_eq!(who, [("HOME", "invite"), ("LAPTOP", "login"), ("OFFICE", "first"), ("SPARE", "recovery")].map(|(a, b)| (a.to_string(), b.to_string())));
    assert_eq!(group["account"], "son@example.com");
    home.member.rename(&laptop.member.signer.device, "Travel laptop").unwrap();
    assert!(home.member.devices().unwrap()["devices"].as_array().unwrap().iter().any(|d| d["name"] == "Travel laptop"));
}

#[test]
fn a_computer_removed_is_cut_off_and_reads_nothing_written_after() {
    let host = Host::start("removed", |_| {});
    // No account: the recovery key is the root, and an invite brings the second computer in.
    let (a, _recovery) = Member::create(host.server(), "A", None).unwrap();
    let mut a = pc(&host, "a", a);
    let (code, _) = a.member.invite(1).unwrap();
    let mut b = pc(&host, "b", Member::join_invite(host.server(), &code, "B").unwrap());
    let (code, _) = a.member.invite(1).unwrap();
    let mut c = pc(&host, "c", Member::join_invite(host.server(), &code, "C").unwrap());
    a.write("draft", Write::Set(json!("before")));
    a.round().unwrap();
    b.round().unwrap();
    c.round().unwrap();
    assert_eq!((b.get("draft"), c.get("draft")), (json!("before"), json!("before")));
    // B is lost. A removes it: the server refuses B at once, and the key moves on.
    let lost = b.member.signer.device.clone();
    a.member.remove(&lost, false).unwrap();
    a.engine.keys = a.member.keys.clone();
    assert_eq!(a.member.keys.latest().unwrap().0, 2);
    assert_eq!(b.round().unwrap_err(), Failure::Removed);
    assert_eq!(b.member.devices().unwrap_err(), Failure::Removed);
    let listed = a.member.devices().unwrap();
    assert!(listed["devices"].as_array().unwrap().iter().any(|d| d["id"] == lost.as_str() && d["removed"].is_u64()));
    // What A writes now is sealed with the new key: C asks the keyring and reads it; B's keys,
    // even with the block in hand, do not open it.
    a.write("draft", Write::Set(json!("after")));
    a.round().unwrap();
    assert_eq!(c.round().unwrap().pulled, 1);
    assert_eq!(c.get("draft"), json!("after"));
    let name = a.member.keys.name(P, "draft");
    let block = std::fs::read(walk(&host.dir.join("server")).into_iter().find(|p| p.file_name().unwrap().to_string_lossy() == name.as_str()).unwrap()).unwrap();
    assert_eq!(b.member.keys.open(&name, &block), Err(crypto::Unopened::NoKey(2)));
    assert!(c.member.keys.open(&name, &block).is_ok());
    // A cannot remove itself this way, and a removed computer invites nobody.
    assert!(a.member.remove(&a.member.signer.device.clone(), false).is_err());
    assert!(b.member.invite(1).is_err());
    // The group gets an account later: the recovery key opens the root for the password to wrap.
    a.member.attach(&_recovery, Login { login: "later", password: "a long password", new: true, code: None }).unwrap();
    let mut d = pc(&host, "d", Member::join_login(host.server(), "later", "a long password", None, "D").unwrap());
    d.round().unwrap();
    assert_eq!(d.get("draft"), json!("after"));
    assert_eq!(d.member.keys.epochs.len(), 2, "every generation, from the root");
}

#[test]
fn a_server_says_what_it_allows_and_a_membership_is_kept_and_read_back() {
    let host = Host::start("rules", |cfg| {
        cfg.anonymous = false;
        cfg.quota = 2000;
    });
    // Groups for accounts only.
    assert!(Member::create(host.server(), "A", None).unwrap_err().contains("accounts only"));
    let (a, _) = Member::create(host.server(), "A", Some(Login { login: "owner", password: "password one", new: true, code: None })).unwrap();
    // The login is taken; a short password is refused before anything is sent.
    assert!(Member::create(host.server(), "B", Some(Login { login: "owner", password: "password two", new: true, code: None })).unwrap_err().contains("taken"));
    assert!(Member::create(host.server(), "B", Some(Login { login: "other", password: "short", new: true, code: None })).unwrap_err().contains("8 characters"));
    // An account syncs one group: a second computer joins it rather than make another.
    assert!(Member::create(host.server(), "B", Some(Login { login: "owner", password: "password one", new: false, code: None })).unwrap_err().contains("join"));
    // Kept (the keys in one place, the rest in another) and read back, it is the same member.
    let (public, secret) = a.to_json();
    assert!(!public.to_string().contains(&b64(a.signer.key.pkcs8())) && public["login"] == "owner");
    let again = Member::from_json(&public, &secret).unwrap();
    assert_eq!((again.group.as_str(), again.signer.device.as_str(), &again.keys), (a.group.as_str(), a.signer.device.as_str(), &a.keys));
    assert!(again.devices().is_ok());
    // The group's quota is the server's to set: a write past it is refused, and said.
    let mut a = pc(&host, "a", again);
    a.write("draft", Write::Set(json!("x".repeat(200))));
    a.round().unwrap();
    // Random bytes do not compress: 4000 of them are past the 2000 the group may hold.
    a.write("draft", Write::Set(json!(crypto::hex(&crypto::random::<4000>()))));
    assert!(matches!(a.round().unwrap_err(), Failure::Full(why) if why.contains("full")));
    // An address is https unless it is this computer or a private network.
    assert_eq!(address("sync.example.com/").unwrap(), "https://sync.example.com");
    assert_eq!(address(" http://192.168.1.5:8080 ").unwrap(), "http://192.168.1.5:8080");
    assert!(address("http://sync.example.com").is_err() && address("").is_err() && address("ftp://x").is_err());
    // Not a Glyx server at all.
    assert!(Server::new("http://127.0.0.1:9").unwrap().info().is_err());
}

#[test]
fn the_server_takes_only_calls_a_device_signed_once() {
    let host = Host::start("signed", |_| {});
    let (a, _) = Member::create(host.server(), "A", None).unwrap();
    // A block of the smallest size may be a part written over as unused: said not to be there,
    // so whoever lists it sends it again. A larger one is there; one never written is not.
    {
        use crate::svc::sync::transport::Transport as _;
        let t = a.transport();
        t.put("psmall", &[7u8; 1052], None).unwrap();
        t.put("plarge", &[7u8; 1200], None).unwrap();
        assert_eq!((t.has("psmall").unwrap(), t.has("plarge").unwrap(), t.has("pnone").unwrap()), (Some(false), Some(true), Some(false)));
        // Not a part (a snapshot's list, which is small): there.
        t.put("ssmall", &[7u8; 1052], None).unwrap();
        assert_eq!(t.has("ssmall").unwrap(), Some(true));
    }
    let path = format!("/v1/g/{}/devices", a.group);
    let call = |device: &str, time: u64, nonce: &str, sig: &[u8]| -> (u16, String) {
        let req = reqwest::Client::new().get(format!("{}{path}", host.url)).header("x-glyx-device", device).header("x-glyx-time", time.to_string()).header("x-glyx-nonce", nonce).header("x-glyx-sig", b64(sig));
        wait(async move {
            let res = req.send().await.unwrap();
            let status = res.status().as_u16();
            (status, res.json::<Value>().await.unwrap_or(Value::Null)["code"].as_str().unwrap_or("").to_string())
        })
    };
    let sign = |time: u64, nonce: &str, what: &str| a.signer.key.sign(format!("GET\n{what}\n{}\n{time}\n{nonce}", crypto::sha256_hex(b"")).as_bytes());
    let (now, nonce) = (now_ms(), "0123456789abcdef0123456789abcdef");
    // Signed by the device: taken. The very same call again: refused, it was made before.
    assert_eq!(call(&a.signer.device, now, nonce, &sign(now, nonce, &path)).0, 200);
    assert_eq!(call(&a.signer.device, now, nonce, &sign(now, nonce, &path)), (401, "REPLAYED".to_string()));
    // Signed for another path, by another key, for another time, or not at all: refused.
    let other = "fedcba9876543210fedcba9876543210";
    assert_eq!(call(&a.signer.device, now, other, &sign(now, other, "/v1/g/x/devices")), (401, "UNSIGNED".to_string()));
    assert_eq!(call(&a.signer.device, now, other, &SignKey::new_random().sign(b"anything")), (401, "UNSIGNED".to_string()));
    assert_eq!(call(&a.signer.device, now, other, b""), (401, "UNSIGNED".to_string()));
    assert_eq!(call("nobody", now, other, &sign(now, other, &path)), (401, "UNSIGNED".to_string()));
    let old = now - 10 * 60 * 1000;
    assert_eq!(call(&a.signer.device, old, other, &sign(old, other, &path)), (401, "CLOCK".to_string()));
    // A refused call used no nonce up: the device's own call with it still goes through.
    assert_eq!(call(&a.signer.device, now, other, &sign(now, other, &path)).0, 200);
    // A computer whose clock is far off still syncs: it signs with the server's time.
    assert!(a.devices().is_ok());
    // Wrong guesses of a login are counted against the address that makes them.
    let server = host.server();
    let mut slowed = false;
    for _ in 0..40 {
        if let Err(Failure::Refused(why)) = server.open("POST", "/v1/sessions", Some(&json!({ "login": "nobody", "auth": b64(&[0u8; 32]) }))) {
            slowed |= why.contains("too many");
        }
    }
    assert!(slowed, "guessing is slowed down");
}

#[test]
fn an_account_made_on_the_web_page_is_started_on_by_glyx_and_joined_with() {
    let host = Host::start("web-account", |_| {});
    // As the account page makes one (web/console.js `signUp`): costs of its own, the key from
    // the password; no group yet.
    let kdf = Kdf::new_random();
    let auth = crypto::password_keys("a web password", &kdf).unwrap().auth;
    host.server().open("POST", "/v1/accounts", Some(&json!({ "login": "web@example.com", "auth": b64(&auth), "kdf": kdf }))).unwrap();
    // Joining it says there is nothing to join yet, and how to start.
    let none = Member::join_login(host.server(), "web@example.com", "a web password", None, "B").err().unwrap();
    assert!(none.contains("Start a new group"), "{none}");
    // Started on in Glyx, as an account that exists already, then joined from another computer.
    assert!(Member::create(host.server(), "A", Some(Login { login: "web@example.com", password: "not it at all", new: false, code: None })).is_err());
    let (a, _) = Member::create(host.server(), "A", Some(Login { login: "web@example.com", password: "a web password", new: false, code: None })).unwrap();
    let b = Member::join_login(host.server(), "web@example.com", "a web password", None, "B").unwrap();
    assert_eq!((b.group.as_str(), b.keys.digest(&json!("x"))), (a.group.as_str(), a.keys.digest(&json!("x"))));
}

#[test]
fn a_password_is_changed_or_set_anew_with_the_recovery_key() {
    let host = Host::start("password", |_| {});
    let (mut a, recovery) = Member::create(host.server(), "A", Some(Login { login: "sam", password: "the first one", new: true, code: None })).unwrap();
    // Changed by the one who knows it: the old one no longer signs in, the new one does, and
    // opens the same group with the same keys.
    assert!(a.change_password("not the first one", "the second one", None).is_err());
    assert!(a.change_password("the first one", "short", None).is_err());
    a.change_password("the first one", "the second one", None).unwrap();
    assert!(Member::join_login(host.server(), "sam", "the first one", None, "B").is_err());
    let b = Member::join_login(host.server(), "sam", "the second one", None, "B").unwrap();
    assert_eq!((b.group.as_str(), b.keys.digest(&json!("x"))), (a.group.as_str(), a.keys.digest(&json!("x"))));
    // Forgotten: the recovery key sets it anew, from a computer of the group; another group's
    // key, or none, does not.
    let (_, other) = Member::create(host.server(), "X", None).unwrap();
    assert!(a.reset_password(&other, "the third one").is_err());
    assert!(a.reset_password("not a key", "the third one").is_err());
    a.reset_password(&recovery, "the third one").unwrap();
    assert!(Member::join_login(host.server(), "sam", "the second one", None, "C").is_err());
    let c = Member::join_login(host.server(), "sam", "the third one", None, "C").unwrap();
    assert_eq!(c.keys.digest(&json!("x")), a.keys.digest(&json!("x")));
    assert_eq!(a.devices().unwrap()["devices"].as_array().unwrap().len(), 3);
    // A group with no account has no password to change.
    let (mut lone, key) = Member::create(host.server(), "L", None).unwrap();
    assert!(lone.change_password("anything at all", "anything else", None).is_err() && lone.reset_password(&key, "anything else").is_err());
}

#[test]
fn a_removed_computer_does_not_come_back_by_an_invite_and_a_made_up_key_is_not_taken() {
    let host = Host::start("vouch", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    let mut b = Member::join_invite(host.server(), &code, "B").unwrap();
    // B makes an invite, then is removed: the invite goes with it, and so do the others',
    // which carry the keys from before the key moved on.
    let (kept, _) = b.invite(7).unwrap();
    let (spare, _) = a.invite(7).unwrap();
    a.remove(&b.signer.device.clone(), false).unwrap();
    assert!(Member::join_invite(host.server(), &kept, "B AGAIN").is_err());
    assert!(Member::join_invite(host.server(), &spare, "C").is_err());
    let (fresh, _) = a.invite(7).unwrap();
    let mut c = Member::join_invite(host.server(), &fresh, "C").unwrap();
    assert_eq!(c.keys.latest().unwrap().0, a.keys.latest().unwrap().0);
    // A generation of the key that comes with no word of a holder of the one before (a server
    // that makes one up and wraps it to this computer's public key) is not taken.
    let path = format!("/v1/g/{}/keyring", a.group);
    let ring = a.call("GET", &path, None).unwrap();
    let mut keyring = ring["keyring"].clone();
    keyring["epochs"]["99"] = json!({ "devices": { c.signer.device.as_str(): wrapped(99, &SpaceKey::new_random(), &c.keys.names, &c.agree.public()) } });
    a.call("PUT", &path, Some(&json!({ "keyring": keyring, "version": ring["version"] }))).unwrap();
    let before = c.keys.latest().unwrap().0;
    assert!(!c.refresh_keys().unwrap());
    assert_eq!(c.keys.latest().unwrap().0, before);
    // The same for a computer that comes in new: a keyring whose first key the root does not
    // vouch for (the server's own, wrapped to the root's public half) lets nobody in.
    let (x, key) = Member::create(host.server(), "X", None).unwrap();
    let path_x = format!("/v1/g/{}/keyring", x.group);
    let ring = x.call("GET", &path_x, None).unwrap();
    let made_up = json!({ "epochs": { "1": { "root": wrapped(1, &SpaceKey::new_random(), &x.keys.names, &x.root_pub), "devices": {} } } });
    x.call("PUT", &path_x, Some(&json!({ "keyring": made_up, "version": ring["version"] }))).unwrap();
    assert!(Member::join_recovery(host.server(), &key, "Y").unwrap_err().contains("not ones a computer of the group made"));
    // One a holder vouches for is.
    a.rotate().unwrap();
    assert!(c.refresh_keys().unwrap());
    assert_eq!((c.keys.latest().unwrap().0, c.keys.digest(&json!(1))), (a.keys.latest().unwrap().0, a.keys.digest(&json!(1))));
}

#[test]
fn a_computer_that_comes_in_by_the_root_checks_every_generation_of_the_key() {
    let host = Host::start("chain", |_| {});
    let (mut a, recovery) = Member::create(host.server(), "A", None).unwrap();
    // The key moves on twice (a computer removed each time); one that comes in by the
    // recovery key afterwards holds all three generations, each vouched for.
    for name in ["B", "C"] {
        let (code, _) = a.invite(1).unwrap();
        let gone = Member::join_invite(host.server(), &code, name).unwrap();
        a.remove(&gone.signer.device.clone(), false).unwrap();
    }
    let d = Member::join_recovery(host.server(), &recovery, "D").unwrap();
    assert_eq!((d.keys.epochs.len(), d.keys.digest(&json!(1))), (3, a.keys.digest(&json!(1))));
}

/// A call as anyone on the line could make it: `sent` is the address it goes to, the headers
/// are the device's. Returns the status and the server's code.
fn raw(host: &Host, method: &str, sent: &str, headers: &[(&str, String)], body: &[u8]) -> (u16, String) {
    let mut req = reqwest::Client::new().request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), format!("{}{sent}", host.url)).body(body.to_vec());
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    wait(async move {
        let res = req.send().await.unwrap();
        let status = res.status().as_u16();
        (status, res.json::<Value>().await.unwrap_or(Value::Null)["code"].as_str().unwrap_or("").to_string())
    })
}

/// The account's owner on the web, with no computer at hand: signed in by the password (the
/// key made from it, as the sign-in page makes it), then a call with that session. Returns the
/// status and what the server answered.
pub(in crate::svc::sync) fn web(host: &Host, login: &str, password: &str, method: &str, path: &str) -> (u16, Value) {
    let server = host.server();
    let kdf: Kdf = serde_json::from_value(server.open("GET", &format!("/v1/accounts/{login}/kdf"), None).unwrap()["kdf"].clone()).unwrap();
    let auth = crypto::password_keys(password, &kdf).unwrap().auth;
    let session = server.open("POST", "/v1/sessions", Some(&json!({ "login": login, "auth": b64(&auth) }))).unwrap();
    let token = format!("Bearer {}", session["session"].as_str().unwrap());
    let req = reqwest::Client::new().request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), format!("{}{path}", host.url)).header("authorization", token);
    wait(async move {
        let res = req.send().await.unwrap();
        (res.status().as_u16(), res.json::<Value>().await.unwrap_or(Value::Null))
    })
}

/// The headers of a call `m` signs for `signed` (a method and an address) at `time`.
fn signed_headers(m: &Member, method: &str, signed: &str, body: &[u8], time: u64) -> Vec<(&'static str, String)> {
    let nonce = crypto::hex(&crypto::random::<16>());
    let sig = m.signer.key.sign(format!("{method}\n{signed}\n{}\n{time}\n{nonce}", crypto::sha256_hex(body)).as_bytes());
    vec![("x-glyx-device", m.signer.device.clone()), ("x-glyx-time", time.to_string()), ("x-glyx-nonce", nonce), ("x-glyx-sig", b64(&sig))]
}

#[test]
fn a_call_caught_before_a_restart_is_not_taken_after_and_what_a_write_expects_is_signed() {
    let host = Host::start("settle", |cfg| cfg.settle_ms = 700);
    // The server has just started: this computer's first signed calls wait the moment it asks
    // for and go through.
    let (a, _) = Member::create(host.server(), "A", None).unwrap();
    assert!(a.devices().is_ok());
    let path = format!("/v1/g/{}/devices", a.group);
    let now = now_ms();
    // A call signed before the server started (caught on the line, played after a restart
    // forgot its nonce), and one signed for a time ahead: neither is taken.
    assert_eq!(raw(&host, "GET", &path, &signed_headers(&a, "GET", &path, b"", now - 30_000), b""), (401, "CLOCK".to_string()));
    assert_eq!(raw(&host, "GET", &path, &signed_headers(&a, "GET", &path, b"", now + 30_000), b""), (401, "CLOCK".to_string()));
    assert_eq!(raw(&host, "GET", &path, &signed_headers(&a, "GET", &path, b"", now_ms()), b"").0, 200);
    // What a write is conditional on is part of what is signed: a block written as new cannot
    // be turned on the way into one that goes over another computer's.
    let block = format!("/v1/g/{}/o/abcd", a.group);
    let (new, over) = (format!("{block}?expect=none"), format!("{block}?expect=1"));
    assert_eq!(raw(&host, "PUT", &new, &signed_headers(&a, "PUT", &new, b"one", now_ms()), b"one").0, 200);
    assert_eq!(raw(&host, "PUT", &over, &signed_headers(&a, "PUT", &new, b"two", now_ms()), b"two"), (401, "UNSIGNED".to_string()));
    assert_eq!(raw(&host, "PUT", &new, &signed_headers(&a, "PUT", &new, b"two", now_ms()), b"two"), (409, "CONFLICT".to_string()));
    assert_eq!(raw(&host, "PUT", &block, &signed_headers(&a, "PUT", &block, b"two", now_ms()), b"two"), (400, "BAD_REQUEST".to_string()));
    assert_eq!(raw(&host, "PUT", &over, &signed_headers(&a, "PUT", &over, b"two", now_ms()), b"two").0, 200);
}

#[test]
fn wrong_guesses_are_counted_against_the_caller_behind_a_proxy_and_against_the_login() {
    // The server is told its reverse proxy is this computer: a call's address is the one the
    // proxy adds to `X-Forwarded-For`, the last in it.
    let host = Host::start("proxy", |cfg| cfg.proxies = vec!["127.0.0.1".parse().unwrap()]);
    Member::create(host.server(), "A", Some(Login { login: "owner", password: "a long password", new: true, code: None })).unwrap();
    let guess = |login: &str, forwarded: &str| raw(&host, "POST", "/v1/sessions", &[("x-forwarded-for", forwarded.to_string())], json!({ "login": login, "auth": b64(&[0u8; 32]) }).to_string().as_bytes());
    // One caller guesses wrong too often, and writes an address of its own into the header:
    // it is counted all the same, and it alone is slowed down.
    for n in 0..21 {
        assert_eq!(guess(&format!("nobody{n}"), "9.9.9.9, 203.0.113.5").1, "WRONG_LOGIN");
    }
    assert_eq!(guess("nobody", "8.8.8.8, 203.0.113.5"), (429, "SLOW_DOWN".to_string()));
    assert_eq!(guess("nobody", "203.0.113.6").1, "WRONG_LOGIN");
    // One login tried from very many addresses: slowed down whatever the address, the others not.
    for n in 0..201 {
        assert_eq!(guess("owner", &format!("198.51.{}.{}", n / 200, n % 200)).1, "WRONG_LOGIN");
    }
    assert_eq!(guess("owner", "198.51.100.250"), (429, "SLOW_DOWN".to_string()));
    assert_eq!(guess("other", "198.51.100.201").1, "WRONG_LOGIN");
    // A server told of no proxy reads no such header: every call is the address that connects.
    let plain = Host::start("no-proxy", |_| {});
    let direct = |forwarded: &str| raw(&plain, "POST", "/v1/sessions", &[("x-forwarded-for", forwarded.to_string())], json!({ "login": "nobody", "auth": b64(&[0u8; 32]) }).to_string().as_bytes());
    for n in 0..21 {
        direct(&format!("203.0.113.{n}"));
    }
    assert_eq!(direct("203.0.113.99"), (429, "SLOW_DOWN".to_string()));
    // The account page is the server's to serve, or not (`--web off`).
    assert_eq!((raw(&host, "GET", "/", &[], b"").0, raw(&host, "GET", "/kdf.js", &[], b"").0, raw(&host, "GET", "/nothing.js", &[], b"").0), (200, 200, 404));
    let closed = Host::start("no-web", |cfg| cfg.web = false);
    assert_eq!(raw(&closed, "GET", "/", &[], b""), (404, "NOT_FOUND".to_string()));
}

/// A computer the server lists that no computer of the group marked: one the server made up
/// (it lists the computers, and could list one of its own), here come in by an invite code with
/// nothing marked, as the server would add it. Returns its id.
fn listed_unmarked(host: &Host, by: &mut Member, name: &str) -> String {
    let (code, _) = by.invite(1).unwrap();
    let carried = crypto::carried(&crypto::bytes_of(&code, crypto::INVITE_BYTES).unwrap(), "invite");
    let (agree, sign) = (AgreeKey::new_random(), SignKey::new_random());
    let id = crypto::hex(&crypto::random::<8>());
    let body = json!({ "device": device_json(&id, name, &sign, &agree), "via": "invite", "proof": carried.id });
    host.server().open("POST", &format!("/v1/g/{}/devices", by.group), Some(&body)).unwrap();
    id
}

#[test]
fn a_new_key_goes_only_to_computers_a_member_marked_not_to_one_the_server_lists() {
    let host = Host::start("marks", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    let mut b = Member::join_invite(host.server(), &code, "B").unwrap();
    let (code, _) = a.invite(1).unwrap();
    let gone = Member::join_invite(host.server(), &code, "GONE").unwrap();
    assert!(a.marked && b.marked, "the first computer and one come in by an invite are marked");
    let spy = listed_unmarked(&host, &mut a, "Laptop");
    assert!(a.devices().unwrap()["devices"].as_array().unwrap().iter().any(|d| d["id"] == spy.as_str()), "the server lists it");
    // A space is offered to the marked computers only (service/spaces.rs `publics`).
    let marked = a.marked_of(&a.devices().unwrap()).unwrap().unwrap();
    assert!(marked.contains(&b.signer.device) && marked.contains(&a.signer.device) && !marked.contains(&spy));
    // A removes a computer: the key moves on, wrapped to A and B, never to the one nobody marked.
    a.remove(&gone.signer.device.clone(), false).unwrap();
    let ring = a.call("GET", &format!("/v1/g/{}/keyring", a.group), None).unwrap();
    let e2 = &ring["keyring"]["epochs"]["2"];
    let mut to: Vec<&String> = e2["devices"].as_object().unwrap().keys().collect();
    to.sort();
    let mut want = vec![&a.signer.device, &b.signer.device];
    want.sort();
    assert_eq!(to, want);
    assert!(b.refresh_keys().unwrap(), "B reads the new key");
    // The new generation marks who it went to: B moving it on next wraps it to A, still not the spy.
    b.rotate().unwrap();
    let ring = b.call("GET", &format!("/v1/g/{}/keyring", b.group), None).unwrap();
    let e3 = &ring["keyring"]["epochs"]["3"]["devices"];
    assert!(e3.get(&a.signer.device).is_some() && e3.get(&spy).is_none());
    assert!(a.refresh_keys().unwrap());
    // A computer the server would bring back after its removal is not marked in the newest
    // generation either (its mark was in one before): it gets nothing.
    assert!(e3.get(&gone.signer.device).is_none());
}

#[test]
fn a_group_from_before_marks_is_taken_as_it_is_once_then_marked() {
    let host = Host::start("unmarked", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    let mut b = Member::join_invite(host.server(), &code, "B").unwrap();
    // As a Glyx before marks left it: no generation marks anyone, and neither computer has seen one.
    let path = format!("/v1/g/{}/keyring", a.group);
    let ring = a.call("GET", &path, None).unwrap();
    let mut old = ring["keyring"].clone();
    for (_, e) in old["epochs"].as_object_mut().unwrap() {
        e.as_object_mut().unwrap().remove("members");
    }
    a.call("PUT", &path, Some(&json!({ "keyring": old, "version": ring["version"] }))).unwrap();
    (a.marked, a.from_before_marks) = (false, true);
    (b.marked, b.from_before_marks) = (false, true);
    // The first to look marks itself and the group as it is now; the key then goes to both.
    b.mark().unwrap();
    assert!(b.marked);
    let spy = listed_unmarked(&host, &mut a, "Laptop");
    a.rotate().unwrap();
    let ring = a.call("GET", &path, None).unwrap();
    let to = &ring["keyring"]["epochs"]["2"]["devices"];
    assert!(to.get(&a.signer.device).is_some() && to.get(&b.signer.device).is_some());
    assert!(to.get(&spy).is_none(), "one listed after the group was marked is not taken");
    // A computer that has seen marks never goes back to the list as it is: a keyring the server
    // gives without them wraps the next key to this computer alone.
    let ring = a.call("GET", &path, None).unwrap();
    let mut stripped = ring["keyring"].clone();
    for (_, e) in stripped["epochs"].as_object_mut().unwrap() {
        e.as_object_mut().unwrap().remove("members");
    }
    a.call("PUT", &path, Some(&json!({ "keyring": stripped, "version": ring["version"] }))).unwrap();
    a.rotate().unwrap();
    let ring = a.call("GET", &path, None).unwrap();
    let to: Vec<&String> = ring["keyring"]["epochs"]["3"]["devices"].as_object().unwrap().keys().collect();
    assert_eq!(to, [&a.signer.device]);
}

#[test]
fn an_invite_names_the_group_s_root_and_a_server_that_gives_another_is_not_joined() {
    let host = Host::start("root", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    // What the invite holds names the root; the server's is the same: joined.
    let carried = crypto::carried(&crypto::bytes_of(&code, crypto::INVITE_BYTES).unwrap(), "invite");
    let v = host.server().open("GET", &format!("/v1/invites/{}", carried.id), None).unwrap();
    let inside: Value = serde_json::from_slice(&crypto::open(&carried.key, b"invite", &unb64(v["blob"].as_str().unwrap()).unwrap()).unwrap()).unwrap();
    assert_eq!(inside["root_pub"].as_str(), Some(b64(&a.root_pub).as_str()));
    let b = Member::join_invite(host.server(), &code, "B").unwrap();
    assert_eq!(b.root_pub, a.root_pub);
    // A server that gives another root (its own) as a computer comes in: refused.
    let (code, _) = a.invite(1).unwrap();
    let carried = crypto::carried(&crypto::bytes_of(&code, crypto::INVITE_BYTES).unwrap(), "invite");
    let v = host.server().open("GET", &format!("/v1/invites/{}", carried.id), None).unwrap();
    let inside: Value = serde_json::from_slice(&crypto::open(&carried.key, b"invite", &unb64(v["blob"].as_str().unwrap()).unwrap()).unwrap()).unwrap();
    let keys = SpaceKeys::from_json(&inside["keys"]).unwrap();
    let theirs = AgreeKey::new_random().public();
    let e = Member::enroll(host.server(), &a.group, "C", ("invite", &carried.id), None, Some((keys, Some(theirs))), None).unwrap_err();
    assert!(e.contains("not the one the invite names"), "{e}");
}

#[test]
fn a_computer_that_comes_in_while_the_key_moves_on_is_given_the_new_key() {
    let host = Host::start("race", |_| {});
    let (mut a, recovery) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    let mut b = Member::join_invite(host.server(), &code, "B").unwrap();
    let (code, _) = a.invite(1).unwrap();
    let gone = Member::join_invite(host.server(), &code, "GONE").unwrap();
    // A is about to move the key on: it has read the keyring. J comes in before A writes it.
    let path = format!("/v1/g/{}/keyring", a.group);
    let ring = a.call("GET", &path, None).unwrap();
    let j = Member::join_recovery(host.server(), &recovery, "J").unwrap();
    // A's keyring, made for the computers it saw, is refused: J is not in it.
    assert!(a.call("PUT", &path, Some(&json!({ "keyring": ring["keyring"], "version": ring["version"] }))).unwrap_err().contains("version"));
    // Moved on in earnest, the new key is wrapped for J too.
    a.remove(&gone.signer.device.clone(), false).unwrap();
    let mut j = j;
    assert!(j.refresh_keys().unwrap());
    assert_eq!(j.keys.latest().unwrap().0, a.keys.latest().unwrap().0);
    // B has not read the keyring since. An invite it makes carries the new key all the same
    // (it reads the keyring first), so the computer that joins by it reads what is written now.
    assert_eq!(b.keys.latest().unwrap().0, 1);
    let (code, _) = b.invite(1).unwrap();
    assert_eq!(b.keys.latest().unwrap().0, 2);
    let k = Member::join_invite(host.server(), &code, "K").unwrap();
    assert_eq!(k.keys.digest(&json!(1)), a.keys.digest(&json!(1)));
    // An invite that says it carries less than the newest key is refused by the server.
    let stale = format!("/v1/g/{}/invites/abcdef0123456789", a.group);
    assert!(a.call("PUT", &stale, Some(&json!({ "blob": "eA==", "expires": now_ms() + 86_400_000, "epoch": 1 }))).unwrap_err().contains("moved on"));
}

#[test]
fn a_server_that_goes_silent_is_given_up_on() {
    // A line that takes the call and answers nothing: no error, no end.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for s in listener.incoming().flatten() {
            held.push(s);
        }
    });
    let started = std::time::Instant::now();
    let said = Server::new(&url).unwrap().info().unwrap_err();
    assert!(matches!(said, Failure::Offline(_)), "{said:?}");
    assert!(started.elapsed() < SILENT + Duration::from_secs(3), "gave up after {:?}", started.elapsed());
}

fn walk(dir: &std::path::Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).into_iter().flatten().flatten().flat_map(|e| if e.path().is_dir() { walk(&e.path()) } else { vec![e.path()] }).collect()
}

#[test]
fn a_computer_removed_with_an_order_to_erase_is_told_so_and_one_removed_without_is_not() {
    let host = Host::start("erase", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (one, _) = a.invite(1).unwrap();
    let lost = Member::join_invite(host.server(), &one, "LOST").unwrap();
    let (two, _) = a.invite(1).unwrap();
    let old = Member::join_invite(host.server(), &two, "OLD").unwrap();
    a.remove(&lost.signer.device.clone(), true).unwrap();
    a.remove(&old.signer.device.clone(), false).unwrap();
    // Both are refused as removed; only the lost one is asked to erase.
    assert!(matches!(lost.devices(), Err(Failure::Removed)) && lost.erase_asked());
    assert!(matches!(old.devices(), Err(Failure::Removed)) && !old.erase_asked());
    // Asked later of one removed before: it is told at its next call.
    a.remove(&old.signer.device.clone(), true).unwrap();
    assert!(matches!(old.devices(), Err(Failure::Removed)) && old.erase_asked());
}

#[test]
fn an_order_to_erase_is_obeyed_only_with_a_members_proof_never_on_the_servers_word() {
    let host = Host::start("erase-proof", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let mut join = |name: &str| {
        let (code, _) = a.invite(1).unwrap();
        Member::join_invite(host.server(), &code, name).unwrap()
    };
    let (early, mut kept, lost, other) = (join("EARLY"), join("KEPT"), join("LOST"), join("OTHER"));
    let removal = |a: &Member, device: &str, more: &str| a.call("DELETE", &format!("/v1/g/{}/devices/{device}?erase=1{more}", a.group), None).unwrap();
    // The server's bare word, as a server taken over would give it (and as a Glyx before proofs
    // asked for it): removed, and nothing to erase by.
    removal(&a, &lost.signer.device, "");
    assert!(matches!(lost.devices(), Err(Failure::Removed)));
    assert_eq!((lost.server.erase_said(), lost.erase_asked()), (Some(Value::Null), false));
    // A proof made of nothing, and one a member made for another computer.
    use base64::Engine as _;
    let coded = |v: Value| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string());
    removal(&a, &lost.signer.device, &format!("&proof={}", coded(json!({ "at": 5, "tags": { "1": b64(&[7u8; 32]) } }))));
    assert!(matches!(lost.devices(), Err(Failure::Removed)) && !lost.erase_asked());
    removal(&a, &lost.signer.device, &format!("&proof={}", a.erase_proof(&other.signer.device)));
    assert!(matches!(lost.devices(), Err(Failure::Removed)) && !lost.erase_asked());
    // A computer removed before, which still holds the key from then, has the server say its
    // order to one that read the key made since: that one holds a newer key, and erases nothing.
    a.remove(&early.signer.device.clone(), false).unwrap();
    assert!(kept.refresh_keys().unwrap() && kept.keys.latest().unwrap().0 > early.keys.latest().unwrap().0);
    removal(&a, &kept.signer.device, &format!("&proof={}", early.erase_proof(&kept.signer.device)));
    assert!(matches!(kept.devices(), Err(Failure::Removed)) && !kept.erase_asked());
    // A member's own order is one: for the computer it names, whichever generation that one read.
    a.remove(&other.signer.device.clone(), true).unwrap();
    assert!(matches!(other.devices(), Err(Failure::Removed)) && other.erase_asked());
    a.remove(&kept.signer.device.clone(), true).unwrap();
    assert!(matches!(kept.devices(), Err(Failure::Removed)) && kept.erase_asked());
}

#[test]
fn a_key_vouched_for_with_one_from_before_a_removal_is_not_taken_and_holds_nothing_up() {
    let host = Host::start("old-voucher", |_| {});
    let (mut a, _) = Member::create(host.server(), "A", None).unwrap();
    let (code, _) = a.invite(1).unwrap();
    let mut b = Member::join_invite(host.server(), &code, "B").unwrap();
    let (code, _) = a.invite(1).unwrap();
    let gone = Member::join_invite(host.server(), &code, "GONE").unwrap();
    a.remove(&gone.signer.device.clone(), false).unwrap();
    assert!(b.refresh_keys().unwrap());
    assert_eq!(b.keys.latest().unwrap().0, 2);
    // The removed computer still holds generation 1. With the server (which wraps nothing
    // itself, but keeps the keyring and gives it out), it makes generation 3: wrapped to A and
    // B, vouched for with the key it has. Written here by A's call, as the server would put it.
    let path = format!("/v1/g/{}/keyring", a.group);
    let ring = a.call("GET", &path, None).unwrap();
    let (mut forged, theirs) = (ring["keyring"].clone(), SpaceKey::new_random());
    forged["epochs"]["3"] = json!({
        "root": wrapped(3, &theirs, &gone.keys.names, &gone.root_pub), "proof": b64(&crypto::vouch(&gone.keys.epochs[&1], &theirs)),
        "devices": { &a.signer.device: wrapped(3, &theirs, &gone.keys.names, &a.agree.public()), &b.signer.device: wrapped(3, &theirs, &gone.keys.names, &b.agree.public()) },
        "members": { &a.signer.device: member_mark(&theirs, &a.signer.device, &a.agree.public()), &b.signer.device: member_mark(&theirs, &b.signer.device, &b.agree.public()) },
    });
    a.call("PUT", &path, Some(&json!({ "keyring": forged, "version": ring["version"] }))).unwrap();
    // Neither takes it: nobody who held their newest key vouched for it.
    assert!(!b.refresh_keys().unwrap() && !a.refresh_keys().unwrap());
    assert_eq!((a.keys.latest().unwrap().0, b.keys.latest().unwrap().0), (2, 2));
    // And the key still moves on past it, on the word of a holder of the newest.
    a.rotate().unwrap();
    assert!(b.refresh_keys().unwrap());
    assert_eq!((a.keys.latest().unwrap().0, b.keys.latest().unwrap().0), (4, 4));
    assert!(!b.keys.epochs.contains_key(&3));
    assert_eq!(b.keys.digest(&json!(1)), a.keys.digest(&json!(1)));
}

#[test]
fn a_computer_that_comes_in_marks_itself_alone_whatever_keyring_the_server_shows_it() {
    let host = Host::start("join-marks", |_| {});
    let (mut a, recovery) = Member::create(host.server(), "A", None).unwrap();
    // The server lists a computer of its own, and shows the keyring with no marks in it, as one
    // from before marks would be (written here by A's call, as the server would give it).
    let spy = listed_unmarked(&host, &mut a, "Laptop");
    let path = format!("/v1/g/{}/keyring", a.group);
    let strip = |a: &Member| {
        let ring = a.call("GET", &path, None).unwrap();
        let mut bare = ring["keyring"].clone();
        for (_, e) in bare["epochs"].as_object_mut().unwrap() {
            e.as_object_mut().unwrap().remove("members");
        }
        a.call("PUT", &path, Some(&json!({ "keyring": bare, "version": ring["version"] }))).unwrap();
    };
    strip(&a);
    let marks = |a: &Member, n: u32| -> Vec<String> { a.call("GET", &path, None).unwrap()["keyring"]["epochs"][n.to_string()]["members"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default() };
    // By an invite, and by the recovery key: each marks itself, and nobody the server lists.
    let (code, _) = a.invite(1).unwrap();
    let mut j = Member::join_invite(host.server(), &code, "J").unwrap();
    assert!(j.marked && !j.from_before_marks);
    assert_eq!(marks(&a, 1), std::slice::from_ref(&j.signer.device));
    strip(&a);
    let r = Member::join_recovery(host.server(), &recovery, "R").unwrap();
    assert_eq!(marks(&a, 1), std::slice::from_ref(&r.signer.device));
    // Asked to move the key on while the keyring it is shown marks nobody, the new computer
    // wraps it to itself (and the root), never to the list: the server's own computer gets none.
    strip(&a);
    j.rotate().unwrap();
    let to: Vec<String> = a.call("GET", &path, None).unwrap()["keyring"]["epochs"]["2"]["devices"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(to, std::slice::from_ref(&j.signer.device));
    assert!(!to.contains(&spy));
    assert_eq!(j.marked_of(&j.devices().unwrap()).unwrap(), Some(std::collections::HashSet::from([j.signer.device.clone()])));
    // One whose mark did not reach the server as it came in (`marked` false, as kept) is still
    // no member from before marks when Glyx starts again; only a state file that says nothing
    // of marks is one.
    j.marked = false;
    let (mut public, secret) = j.to_json();
    assert_eq!(public["marked"], json!(false));
    assert!(!Member::from_json(&public, &secret).unwrap().from_before_marks);
    public.as_object_mut().unwrap().remove("marked");
    let old = Member::from_json(&public, &secret).unwrap();
    assert!(old.from_before_marks && !old.marked);
    assert!(old.to_json().0.get("marked").is_none(), "kept as it was until it marks");
}
