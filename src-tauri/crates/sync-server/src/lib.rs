//! glyx-sync: the server Glyx syncs through (docs/sync.md §9).
//!
//! It keeps what it cannot read. A block is sealed on the computer that wrote it; the server
//! numbers the writes of a group, lists what changed after a number, and refuses a write that
//! did not see the one before it. Around that: the devices of a group (each call is signed by
//! the device's own key, so one can be removed without touching the others), invite codes,
//! the keyring the devices keep for each other, and accounts, which hold a group's root key
//! wrapped by a password the server never sees.
//!
//! `serve` runs it; `main.rs` is the program around it.

mod api;
pub mod mail;
pub mod second;
pub mod sso;
pub mod store;

use std::collections::{HashMap, VecDeque};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tokio::sync::Notify;

/// How the server is run.
#[derive(Debug, Clone)]
pub struct Config {
    pub listen: SocketAddr,
    /// The folder everything is kept in.
    pub data: PathBuf,
    /// Whether anyone may make an account.
    pub signup: bool,
    /// Whether a group may be made without an account.
    pub anonymous: bool,
    /// The most a group's blocks may take, in bytes.
    pub quota: u64,
    /// The reverse proxies in front of the server: a call that comes from one of these addresses
    /// is counted against the address the proxy says it is for (`X-Forwarded-For`), not the
    /// proxy's own. Empty: the address that connects is the caller's.
    pub proxies: Vec<std::net::IpAddr>,
    /// Whether the server serves the page an account's owner manages its computers on.
    pub web: bool,
    /// How many days the earlier writes of a block are kept (0: none), for a value to be taken
    /// back from any computer (docs/sync.md §7.5).
    pub history_days: u64,
    /// For this long after it starts the server takes no signed call (`SETTLE_MS`; none in a
    /// test): see `api.rs` `signed`.
    pub settle_ms: u64,
    /// Where mail goes out (an `smtp://` or `smtps://` URL) and who it is from (`--mail`,
    /// `--mail-from`; mail.rs). None: no mail, and no step by email.
    pub mail: Option<(String, String)>,
    /// The providers the account page signs in with besides the password (sso.rs); none: the
    /// password only.
    pub sso: Vec<sso::Provider>,
    /// The server's address as the browser reaches it (`https://sync.example.com`), which the
    /// providers send the browser back to. Needed with `sso`.
    pub url: Option<String>,
}

impl Config {
    pub fn new(listen: SocketAddr, data: PathBuf) -> Self {
        Config { listen, data, signup: true, anonymous: true, quota: 1024 * 1024 * 1024, proxies: Vec::new(), web: true, history_days: 30, settle_ms: SETTLE_MS, mail: None, sso: Vec::new(), url: None }
    }
}

/// A block is at most this large (a plugin's largest value is 8 MB before it is compressed).
pub const MAX_BLOCK: usize = 16 * 1024 * 1024;
/// A call's time may differ from the server's by this much, and a call is refused when its
/// nonce was seen within it: a call caught on its way cannot be played again.
pub const CLOCK_SLACK_MS: u64 = 5 * 60 * 1000;
/// A call's time may be ahead of the server's by this much at most, and for as long after it
/// starts the server takes no signed call. The nonces a call is checked against are kept in
/// memory; with these two, a call caught before a restart cannot be played after it: its time is
/// before the first one the server takes again. A computer signs with the server's time as it
/// last read it, which is never ahead.
pub const SETTLE_MS: u64 = 2000;
const SESSION_MS: u64 = 60 * 60 * 1000;
/// How recent a sign-in a change of the account itself needs (its password, its second step,
/// its email): a session that was let out, or left open, does not do it for long.
pub(crate) const FRESH_MS: u64 = 10 * 60 * 1000;
/// The most earlier writes kept of one block, and how close two writes are one version.
const HISTORY_MOST: usize = 20;
const HISTORY_APART_MS: u64 = 5 * 60 * 1000;
/// Wrong guesses (a login, an invite code, a recovery key) one address may make in ten minutes.
const GUESSES: u32 = 20;
/// Wrong passwords one login may be tried with from one address in ten minutes before each
/// further try from there waits (`login_wait`). A wait, not a stop, and one of that address:
/// a guesser cannot take the turn of the owner trying from another one. (A computer that
/// syncs already is not held up by it.)
const GUESSES_LOGIN: usize = 30;
/// Wrong passwords one login may be tried with in ten minutes from all addresses together
/// before every try at it waits the longest wait: what bounds a guesser with very many
/// addresses. Far past what an owner mistypes.
const GUESSES_LOGIN_ALL: usize = 200;
/// The wait after the first wrong password past those, doubled at each one more, up to the last.
const LOGIN_WAIT_FIRST_MS: u64 = 1000;
const LOGIN_WAIT_MOST_MS: u64 = 60_000;
/// Accounts one address may make in ten minutes: a server open to sign-up on the Internet is not
/// filled with logins from one place. Far past what a family signing up together needs.
const SIGNUPS: u32 = 5;
/// Groups made with no account from one address in that time: a group is kept in memory and
/// on disk for good, and nothing else stands between the Internet and making one.
const GROUPS: u32 = 10;
/// How long a wrong guess counts.
const GUESS_WINDOW_MS: u64 = 10 * 60 * 1000;

pub(crate) struct App {
    pub cfg: Config,
    pub store: Mutex<store::Store>,
    /// Signed-in accounts: token → (login, until).
    pub sessions: Mutex<HashMap<String, (String, u64)>>,
    /// The nonces each device used lately.
    pub nonces: Mutex<HashMap<String, VecDeque<(u64, String)>>>,
    /// Who waits for a group's next change.
    pub wakes: Mutex<HashMap<String, Arc<Notify>>>,
    /// Wrong guesses by the address that made them: (how many, since when).
    pub guesses: Mutex<HashMap<String, (u32, u64)>>,
    /// Wrong passwords by the login tried: when each was and from which address, oldest first,
    /// within `GUESS_WINDOW_MS`.
    pub login_misses: Mutex<HashMap<String, VecDeque<(u64, String)>>>,
    /// When the server started (ms).
    pub started: u64,
    /// What the computers of each group say they hold, to compare (api.rs `ack`). Not kept
    /// across a restart: they say it again as they go.
    pub checks: Mutex<HashMap<String, Checks>>,
    /// What sends mail, when the server was given `--mail`.
    pub mail: Option<mail::Mail>,
    /// Codes sent by email and authenticators being set up, waiting (second.rs).
    pub pending: second::Pending,
    /// Sessions of the account page made through a provider: token → (login, until). Taken by
    /// the page's calls only (api.rs `web_bearer`), never where a password session is asked for.
    pub web_sessions: Mutex<HashMap<String, (String, u64)>>,
    /// Sign-ins through a provider on their way (sso.rs).
    pub sso: sso::Sso,
}

/// One group's cross-check: per block, the write it is at and each device's digest of what it
/// holds; and, per device, the blocks it is to fetch again.
#[derive(Default)]
pub(crate) struct Checks {
    pub sums: HashMap<String, (u64, HashMap<String, String>)>,
    pub differ: HashMap<String, Vec<String>>,
}

impl App {
    pub fn wake(&self, group: &str) -> Arc<Notify> {
        self.wakes.lock().unwrap().entry(group.to_string()).or_default().clone()
    }

    /// How the earlier writes of a block are kept: for the days the server was told, twenty of
    /// a block at most, and all of a group's together within what its blocks may take.
    pub fn history(&self) -> store::History {
        store::History { days: self.cfg.history_days, most: HISTORY_MOST, apart_ms: HISTORY_APART_MS, bytes: self.cfg.quota }
    }

    /// Whether `ip` may still guess; `miss` counts one more wrong guess of it.
    pub fn may_guess(&self, ip: std::net::IpAddr, miss: bool) -> bool {
        self.guess(format!("ip {ip}"), miss, GUESSES)
    }

    /// Whether `ip` may make one more account (`SIGNUPS` in ten minutes); counts it when so.
    pub fn may_sign_up(&self, ip: std::net::IpAddr) -> bool {
        self.guess(format!("signup {ip}"), true, SIGNUPS)
    }

    /// Whether `ip` may make one more group with no account (`GROUPS` in ten minutes); counts
    /// it when so.
    pub fn may_make_group(&self, ip: std::net::IpAddr) -> bool {
        self.guess(format!("group {ip}"), true, GROUPS)
    }

    fn guess(&self, who: String, miss: bool, most: u32) -> bool {
        let now = store::now_ms();
        let mut all = self.guesses.lock().unwrap();
        // The counters of those who stopped guessing go, or a server on the Internet keeps one
        // for every address that ever tried.
        if all.len() > 10_000 {
            all.retain(|_, (_, since)| now.saturating_sub(*since) <= GUESS_WINDOW_MS);
        }
        let entry = all.entry(who).or_insert((0, now));
        if now.saturating_sub(entry.1) > GUESS_WINDOW_MS {
            *entry = (0, now);
        }
        if miss {
            entry.0 += 1;
        }
        entry.0 <= most
    }

    /// How long a password for `login` must still wait before it is checked, in ms: 0 when it may
    /// be checked now. Past `GUESSES_LOGIN` wrong ones in the window, a try comes at least a wait
    /// after the last wrong one: a second, doubled at each wrong one more, a minute at most. As
    /// the wrong ones grow old and stop counting, the wait shrinks back.
    pub fn login_wait(&self, login: &str, from: &str) -> u64 {
        self.login_wait_at(login, from, store::now_ms())
    }

    /// Notes a wrong password for `login`, tried from address `from`.
    pub fn login_missed(&self, login: &str, from: &str) {
        self.login_missed_at(login, from, store::now_ms());
    }

    fn login_wait_at(&self, login: &str, from: &str, now: u64) -> u64 {
        let mut all = self.login_misses.lock().unwrap();
        let Some(misses) = all.get_mut(login) else { return 0 };
        while misses.front().is_some_and(|(t, _)| now.saturating_sub(*t) > GUESS_WINDOW_MS) {
            misses.pop_front();
        }
        if misses.is_empty() {
            all.remove(login);
            return 0;
        }
        // From this address: past its free tries, a second doubled at each one more.
        let mine: Vec<u64> = misses.iter().filter(|(_, a)| a == from).map(|(t, _)| *t).collect();
        let here = match (mine.last(), mine.len()) {
            (Some(&last), n) if n > GUESSES_LOGIN => (last + LOGIN_WAIT_FIRST_MS.saturating_mul(1 << (n - GUESSES_LOGIN - 1).min(16)).min(LOGIN_WAIT_MOST_MS)).saturating_sub(now),
            _ => 0,
        };
        // From everywhere at once: the longest wait after the last one.
        let everywhere = match misses.back() {
            Some(&(last, _)) if misses.len() > GUESSES_LOGIN_ALL => (last + LOGIN_WAIT_MOST_MS).saturating_sub(now),
            _ => 0,
        };
        here.max(everywhere)
    }

    fn login_missed_at(&self, login: &str, from: &str, now: u64) {
        let mut all = self.login_misses.lock().unwrap();
        // As with the addresses: the logins no one tries any more go.
        if all.len() > 10_000 {
            all.retain(|_, m| m.back().is_some_and(|(t, _)| now.saturating_sub(*t) <= GUESS_WINDOW_MS));
        }
        let misses = all.entry(login.to_string()).or_default();
        misses.push_back((now, from.to_string()));
        // Past these every wait is at its most already: more would only take memory.
        while misses.len() > GUESSES_LOGIN_ALL + 8 {
            misses.pop_front();
        }
    }

    /// The address a call is counted against: the one that connects, or, when that is one of
    /// the proxies the server was told of, the last address in `X-Forwarded-For` that is not a
    /// proxy (what a caller writes into that header itself comes before it, and is not read).
    pub fn caller(&self, from: std::net::IpAddr, forwarded: Option<&str>) -> std::net::IpAddr {
        if !self.cfg.proxies.contains(&from) {
            return from;
        }
        let said = forwarded.into_iter().flat_map(|f| f.split(',')).filter_map(|a| a.trim().parse::<std::net::IpAddr>().ok());
        said.filter(|a| !self.cfg.proxies.contains(a)).last().unwrap_or(from)
    }

    pub fn session(&self, token: &str) -> Option<String> {
        let now = store::now_ms();
        let mut all = self.sessions.lock().unwrap();
        all.retain(|_, (_, until)| *until > now);
        all.get(token).map(|(login, _)| login.clone())
    }

    /// The login of a session made in the last `FRESH_MS` (api.rs `fresh_bearer`).
    pub fn fresh_session(&self, token: &str) -> Option<String> {
        let now = store::now_ms();
        let all = self.sessions.lock().unwrap();
        all.get(token).filter(|(_, until)| *until > now && until.saturating_sub(now) + FRESH_MS > SESSION_MS).map(|(login, _)| login.clone())
    }

    /// A session of the account page, made through a provider (sso.rs).
    pub fn new_web_session(&self, login: &str) -> String {
        let token = api::random_hex(32);
        let now = store::now_ms();
        let mut all = self.web_sessions.lock().unwrap();
        all.retain(|_, (_, until)| *until > now);
        all.insert(token.clone(), (login.to_string(), now + SESSION_MS));
        token
    }

    /// The login of a session the account page may use: a password one or a provider one. With
    /// `fresh`, one made in the last `FRESH_MS`.
    pub fn web_session(&self, token: &str, fresh: bool) -> Option<String> {
        let by_password = if fresh { self.fresh_session(token) } else { self.session(token) };
        by_password.or_else(|| {
            let now = store::now_ms();
            let all = self.web_sessions.lock().unwrap();
            all.get(token).filter(|(_, until)| *until > now && (!fresh || until.saturating_sub(now) + FRESH_MS > SESSION_MS)).map(|(login, _)| login.clone())
        })
    }

    pub fn new_session(&self, login: &str) -> String {
        let token = api::random_hex(32);
        self.sessions.lock().unwrap().insert(token.clone(), (login.to_string(), store::now_ms() + SESSION_MS));
        token
    }
}

/// A running server: where it listens, and how to stop it.
pub struct Running {
    pub addr: SocketAddr,
    stop: tokio::sync::oneshot::Sender<()>,
}

impl Running {
    pub fn stop(self) {
        let _ = self.stop.send(());
    }
}

/// Starts the server on `cfg.listen` (port 0: any free one) and returns once it listens.
pub async fn serve(cfg: Config) -> std::io::Result<Running> {
    let mail = cfg.mail.as_ref().map(|(url, from)| mail::Mail::new(url, from)).transpose().map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
    let store = store::Store::open(&cfg.data)?;
    let listener = tokio::net::TcpListener::bind(cfg.listen).await?;
    let addr = listener.local_addr()?;
    let app = Arc::new(App {
        cfg, store: Mutex::new(store), sessions: Mutex::default(), nonces: Mutex::default(), wakes: Mutex::default(), guesses: Mutex::default(), login_misses: Mutex::default(),
        started: store::now_ms(), checks: Mutex::default(), mail, pending: second::Pending::default(), web_sessions: Mutex::default(), sso: sso::Sso::default(),
    });
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let router = api::router(app).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move {
        let served = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = stopped.await;
        });
        if let Err(e) = served.await {
            log::error!("the server stopped: {e}");
        }
    });
    Ok(Running { addr, stop })
}

/// What a device signs for a call: the method, the path with its query, the SHA-256 of the body
/// in hex, the time (ms) and a nonce, one per line. The same on the computer and here.
pub fn signing_input(method: &str, path_and_query: &str, body: &[u8], time: u64, nonce: &str) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, body);
    let hex: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    format!("{method}\n{path_and_query}\n{hex}\n{time}\n{nonce}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> std::net::IpAddr {
        s.parse().unwrap()
    }

    /// A server's state with no one calling it, behind `proxies`.
    fn bare(tag: &str, proxies: &[&str]) -> App {
        let dir = std::env::temp_dir().join(format!("glyx-sync-{tag}-{}-{}", std::process::id(), proxies.len()));
        let mut cfg = Config::new("127.0.0.1:0".parse().unwrap(), dir.clone());
        cfg.proxies = proxies.iter().map(|p| ip(p)).collect();
        let store = store::Store::open(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        App {
            cfg, store: Mutex::new(store), sessions: Mutex::default(), nonces: Mutex::default(), wakes: Mutex::default(), guesses: Mutex::default(), login_misses: Mutex::default(),
            started: 0, checks: Mutex::default(), mail: None, pending: second::Pending::default(), web_sessions: Mutex::default(), sso: sso::Sso::default(),
        }
    }

    #[test]
    fn a_session_changes_the_account_only_in_its_first_minutes() {
        let a = bare("fresh", &[]);
        let token = a.new_session("owner");
        assert_eq!((a.session(&token), a.fresh_session(&token)), (Some("owner".into()), Some("owner".into())));
        // Made longer ago than FRESH_MS: it still reads the account, it changes nothing of it.
        a.sessions.lock().unwrap().get_mut(&token).unwrap().1 = store::now_ms() + SESSION_MS - FRESH_MS - 1000;
        assert_eq!((a.session(&token), a.fresh_session(&token)), (Some("owner".into()), None));
        assert_eq!(a.fresh_session("no such token"), None);
    }

    #[test]
    fn a_guesser_at_one_address_does_not_take_the_owners_turn_at_another_and_very_many_addresses_still_wait() {
        let a = bare("login-race", &[]);
        let t = 1_000_000_000;
        // One address guesses on and on, each try as soon as it may: it waits, the owner at
        // home does not.
        let mut at = t;
        for _ in 0..40 {
            at += a.login_wait_at("owner", "198.51.100.1", at);
            a.login_missed_at("owner", "198.51.100.1", at);
        }
        assert!(a.login_wait_at("owner", "198.51.100.1", at) > 0);
        assert_eq!(a.login_wait_at("owner", "203.0.113.9", at), 0);
        // Hundreds of addresses at once: every try at that login waits, a minute at most.
        let b = bare("login-many", &[]);
        for i in 0..=GUESSES_LOGIN_ALL as u64 {
            b.login_missed_at("owner", &format!("10.0.{}.{}", i / 250, i % 250), t + i);
        }
        let last = t + GUESSES_LOGIN_ALL as u64;
        assert_eq!(b.login_wait_at("owner", "203.0.113.9", last), LOGIN_WAIT_MOST_MS);
        assert_eq!(b.login_wait_at("owner", "203.0.113.9", last + LOGIN_WAIT_MOST_MS), 0);
    }

    #[test]
    fn a_login_guessed_at_waits_longer_at_each_wrong_password_and_never_more_than_a_minute() {
        let a = bare("login-wait", &[]);
        let t = 1_000_000_000;
        // The first thirty-one wrong ones, all at once: none waits.
        for i in 0..=GUESSES_LOGIN as u64 {
            assert_eq!(a.login_wait_at("owner", "a", t + i), 0, "try {i}");
            a.login_missed_at("owner", "a", t + i);
        }
        let last = t + GUESSES_LOGIN as u64;
        // Then a second after the last wrong one, then two, four, ... a minute at most.
        assert_eq!((a.login_wait_at("owner", "a", last), a.login_wait_at("owner", "a", last + 400), a.login_wait_at("owner", "a", last + 1000)), (1000, 600, 0));
        let mut at = last;
        for want in [2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000] {
            at += a.login_wait_at("owner", "a", at);
            assert_eq!(a.login_wait_at("owner", "a", at), 0);
            a.login_missed_at("owner", "a", at);
            assert_eq!(a.login_wait_at("owner", "a", at), want);
        }
        // Another login, and the addresses, are not held up by it.
        assert_eq!(a.login_wait_at("other", "a", at), 0);
        assert!(a.may_guess(ip("203.0.113.5"), false));
        // The wrong ones grow old: the wait shrinks back, and is gone once none counts.
        assert_eq!(a.login_wait_at("owner", "a", at + 59_000), 1000);
        assert_eq!(a.login_wait_at("owner", "a", t + GUESS_WINDOW_MS + 1000), 0, "the first thirty-one no longer count, and the nine since are fewer");
        assert_eq!(a.login_wait_at("owner", "a", at + GUESS_WINDOW_MS + 1), 0);
        assert!(a.login_misses.lock().unwrap().get("owner").is_none(), "forgotten");
    }

    #[test]
    fn a_call_is_counted_against_the_address_behind_the_proxies_it_was_told_of() {
        let app = |proxies: &[&str]| bare("caller", proxies);
        // No proxy: the header is anyone's to write, and is not read.
        assert_eq!(app(&[]).caller(ip("198.51.100.7"), Some("1.2.3.4")), ip("198.51.100.7"));
        // Behind one: the last address in it, which the proxy wrote; what the caller wrote
        // before it is not believed. Behind two, the last that is not a proxy.
        let one = app(&["10.0.0.1"]);
        assert_eq!(one.caller(ip("10.0.0.1"), Some("1.2.3.4, 203.0.113.5")), ip("203.0.113.5"));
        assert_eq!(one.caller(ip("10.0.0.1"), Some("2001:db8::1")), ip("2001:db8::1"));
        assert_eq!(one.caller(ip("198.51.100.7"), Some("203.0.113.5")), ip("198.51.100.7"), "not from the proxy: not read");
        assert_eq!(one.caller(ip("10.0.0.1"), None), ip("10.0.0.1"));
        assert_eq!(one.caller(ip("10.0.0.1"), Some("not an address")), ip("10.0.0.1"));
        let two = app(&["10.0.0.1", "10.0.0.2"]);
        assert_eq!(two.caller(ip("10.0.0.1"), Some("203.0.113.5, 10.0.0.2")), ip("203.0.113.5"));
        // Each who guesses has a count of its own.
        let a = app(&[]);
        for _ in 0..GUESSES {
            assert!(a.may_guess(ip("203.0.113.5"), true));
        }
        assert!(!a.may_guess(ip("203.0.113.5"), true) && a.may_guess(ip("203.0.113.6"), false) && a.login_wait("someone", "203.0.113.5") == 0);
    }
}
