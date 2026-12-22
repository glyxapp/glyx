//! Where the WebView's proxy (egress.rs) itself goes out: straight to the site, or through the
//! proxy Windows is set to use (*Settings › Network & internet › Proxy*: one named there, a setup
//! script, or one found on the network).
//!
//! Before the WebView had a proxy of ours it read those settings itself. Now it is told of ours
//! alone, so on a network that lets only its proxy out, nothing a page shows from the web would
//! load. The settings are read here instead, with Windows' own reader (WinHTTP), and a tunnel that
//! was let through (`Egress::may_reach`) is opened through the proxy they name. Asked only for a
//! host a page did ask for: a setup script may look the host's name up to choose.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Windows' settings are read again this often: a proxy turned on or off is followed within it.
const SETTINGS_FOR: Duration = Duration::from_secs(60);
/// What a setup script, or the network, said of a host is kept this long.
const WAY_FOR: Duration = Duration::from_secs(300);
/// A network that has no setup script to find is not asked again for this long: asking takes
/// seconds, and "detect automatically" is on wherever nobody turned it off.
const NO_AUTO_FOR: Duration = Duration::from_secs(600);
/// The longest a connection waits for a setup script's answer; it goes straight after that.
const AUTO_TIMEOUT: Duration = Duration::from_secs(12);
/// The hosts whose way is remembered at once.
const MAX_WAYS: usize = 1024;

/// Windows' proxy settings of the signed-in user.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Settings {
    /// "Automatically detect settings".
    pub auto_detect: bool,
    /// The address of a setup script (PAC).
    pub pac: Option<String>,
    /// The proxy named by hand: `host:port`, or `http=host:port;https=host:port`.
    pub proxy: Option<String>,
    /// The hosts that go straight all the same: `*.example.com;10.*;<local>`.
    pub bypass: Option<String>,
}

#[derive(Default)]
pub struct Upstream {
    /// Set by a test or a tool (`fix`): the answer to every question, whatever Windows says.
    fixed: Mutex<Option<Option<String>>>,
    settings: Mutex<Option<(Settings, Instant)>>,
    /// What a setup script said of "host:port", and when.
    ways: Mutex<HashMap<String, (Option<String>, Instant)>>,
    /// When the network last had no setup script to give.
    no_auto: Mutex<Option<Instant>>,
    /// One question to a setup script at a time: the others wait for its answer, and for most
    /// that answer is theirs too (no script at all).
    looking: tokio::sync::Mutex<()>,
}

impl Upstream {
    /// Every connection goes this way from now on (`Some("host:port")`, or None for straight).
    pub fn fix(&self, way: Option<String>) {
        *self.fixed.lock().unwrap() = Some(way);
    }

    /// The proxy ("host:port") a connection to `target` ("host:port") goes through; None when it
    /// goes straight.
    pub async fn of(&self, target: &str) -> Option<String> {
        if let Some(fixed) = self.fixed.lock().unwrap().clone() {
            return fixed;
        }
        let (host, _) = super::split_target(target)?;
        // This computer is reached straight whatever the settings say, as the WebView itself did.
        if is_this_computer(host) {
            return None;
        }
        let settings = self.settings();
        if !settings.auto_detect && settings.pac.is_none() {
            return named(&settings, host);
        }
        let fresh = |at: &Instant, keep: Duration| at.elapsed() < keep;
        if let Some((way, _)) = self.ways.lock().unwrap().get(target).filter(|(_, at)| fresh(at, WAY_FOR)) {
            return way.clone();
        }
        let no_script = |me: &Self| me.no_auto.lock().unwrap().is_some_and(|at| fresh(&at, NO_AUTO_FOR));
        if !no_script(self) {
            let _one = self.looking.lock().await;
            // Answered while this one waited.
            if let Some((way, _)) = self.ways.lock().unwrap().get(target).filter(|(_, at)| fresh(at, WAY_FOR)) {
                return way.clone();
            }
            if !no_script(self) {
                let (url, asked) = (format!("https://{target}/"), settings.clone());
                let said = tokio::time::timeout(AUTO_TIMEOUT, tokio::task::spawn_blocking(move || sys::auto(&url, &asked))).await;
                match said {
                    Ok(Ok(Ok(list))) => {
                        let way = list.as_deref().and_then(pick);
                        let mut ways = self.ways.lock().unwrap();
                        if ways.len() >= MAX_WAYS {
                            ways.retain(|_, (_, at)| fresh(at, WAY_FOR));
                            if ways.len() >= MAX_WAYS {
                                ways.clear();
                            }
                        }
                        ways.insert(target.to_owned(), (way.clone(), Instant::now()));
                        return way;
                    }
                    // No script on this network, or it cannot be had: the proxy named by hand, if
                    // any, as Windows itself falls back.
                    _ => *self.no_auto.lock().unwrap() = Some(Instant::now()),
                }
            }
        }
        named(&settings, host)
    }

    /// Windows' settings, read again when the ones held are old. Changed ones forget what a
    /// script said under the ones before.
    fn settings(&self) -> Settings {
        let mut held = self.settings.lock().unwrap();
        if let Some((s, at)) = held.as_ref() {
            if at.elapsed() < SETTINGS_FOR {
                return s.clone();
            }
        }
        let now = sys::settings();
        if held.as_ref().is_some_and(|(before, _)| *before != now) {
            self.ways.lock().unwrap().clear();
            *self.no_auto.lock().unwrap() = None;
        }
        *held = Some((now.clone(), Instant::now()));
        now
    }
}

/// The proxy named by hand for `host`, unless the host is one of those that go straight.
fn named(settings: &Settings, host: &str) -> Option<String> {
    let proxy = pick(settings.proxy.as_deref()?)?;
    (!bypassed(host, settings.bypass.as_deref().unwrap_or_default())).then_some(proxy)
}

fn is_this_computer(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost") || host.to_ascii_lowercase().ends_with(".localhost") || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// The proxy for an https site out of a list as Windows writes it: `host:port`, several of them
/// (`a:8080;b:8080`: the first), or one per kind (`http=a:80;https=b:8080`: the one for https,
/// else none). "host:port", the port 80 when none is written. One that is itself reached over
/// TLS or SOCKS is not one this proxy can speak to, and is passed over.
pub(super) fn pick(list: &str) -> Option<String> {
    let entries: Vec<&str> = list.split(|c: char| c == ';' || c.is_whitespace()).filter(|e| !e.is_empty()).collect();
    let per_kind = entries.iter().any(|e| e.contains('='));
    entries.iter().find_map(|e| {
        let address = match e.split_once('=') {
            Some((kind, address)) => kind.eq_ignore_ascii_case("https").then_some(address)?,
            None if per_kind => return None,
            None => e,
        };
        let address = match address.split_once("://") {
            Some((scheme, rest)) => scheme.eq_ignore_ascii_case("http").then_some(rest)?,
            None => address,
        };
        let address = address.trim_end_matches('/');
        let with_port = if super::split_target(address).is_some() { address.to_owned() } else { format!("{address}:80") };
        super::split_target(&with_port).filter(|(h, _)| !h.contains(['/', '@', '?', '#'])).map(|_| with_port.to_ascii_lowercase())
    })
}

/// Whether `host` is one of `list`, the hosts that go straight: names with `*` for any run of
/// letters, apart by `;`, and `<local>` for a name with no dot. A scheme or a port written with
/// a name is not looked at.
pub(super) fn bypassed(host: &str, list: &str) -> bool {
    let host = host.to_ascii_lowercase();
    list.split(|c: char| c == ';' || c == ',' || c.is_whitespace()).filter(|e| !e.is_empty()).any(|entry| {
        let entry = entry.to_ascii_lowercase();
        if entry == "<local>" {
            return !host.contains('.') && !host.contains(':');
        }
        let name = entry.split_once("://").map_or(entry.as_str(), |(_, rest)| rest);
        // A port after the name (`host:8080`), not the colons of an IPv6 address.
        let name = match name.rsplit_once(':') {
            Some((n, port)) if !n.contains(':') && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => n,
            _ => name,
        };
        glob(name.trim_matches(['[', ']']).as_bytes(), host.as_bytes())
    })
}

/// `text` is `pattern`, where `*` stands for any run of characters.
fn glob(pattern: &[u8], text: &[u8]) -> bool {
    match pattern.split_first() {
        None => text.is_empty(),
        Some((b'*', rest)) => (0..=text.len()).any(|i| glob(rest, &text[i..])),
        Some((c, rest)) => text.split_first().is_some_and(|(t, more)| t == c && glob(rest, more)),
    }
}

#[cfg(windows)]
mod sys {
    use windows::core::{w, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpGetIEProxyConfigForCurrentUser, WinHttpGetProxyForUrl, WinHttpOpen, WINHTTP_ACCESS_TYPE_NAMED_PROXY, WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_AUTOPROXY_AUTO_DETECT,
        WINHTTP_AUTOPROXY_CONFIG_URL, WINHTTP_AUTOPROXY_OPTIONS, WINHTTP_AUTO_DETECT_TYPE_DHCP, WINHTTP_AUTO_DETECT_TYPE_DNS_A, WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_PROXY_INFO,
    };

    use super::Settings;

    /// The text of a string WinHTTP made for its caller, and the string given back to Windows.
    ///
    /// # Safety
    /// `p` is null or a NUL-ended string WinHTTP allocated with GlobalAlloc for this caller, not
    /// taken before.
    unsafe fn take(p: PWSTR) -> Option<String> {
        if p.is_null() {
            return None;
        }
        // SAFETY: by this function's contract `p` is a live NUL-ended string, read once here and
        // freed once, with the function WinHTTP's documentation names for it.
        let text = unsafe {
            let text = p.to_string().ok();
            let _ = GlobalFree(Some(HGLOBAL(p.0.cast())));
            text
        };
        text.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty())
    }

    /// The signed-in user's proxy settings; none when they cannot be read.
    pub fn settings() -> Settings {
        let mut c = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
        // SAFETY: `c` is a zeroed struct of the kind the function fills; on success its three
        // strings are WinHTTP's to this caller, each taken once below.
        unsafe {
            if WinHttpGetIEProxyConfigForCurrentUser(&mut c).is_err() {
                return Settings::default();
            }
            Settings { auto_detect: c.fAutoDetect.as_bool(), pac: take(c.lpszAutoConfigUrl), proxy: take(c.lpszProxy), bypass: take(c.lpszProxyBypass) }
        }
    }

    /// What the network's setup script (found on the network, then the one named in `settings`)
    /// says of `url`: `Ok(Some(list))` a proxy list, `Ok(None)` straight, `Err` when there is no
    /// script to ask. Waits for the network: call it off the async threads.
    pub fn auto(url: &str, settings: &Settings) -> Result<Option<String>, ()> {
        let url = HSTRING::from(url);
        let pac = settings.pac.as_deref().map(HSTRING::from);
        // SAFETY: a session handle of this call's own, closed before it returns. Each call below
        // gets pointers to locals that outlive it (`url`, `pac`, `options`, `info`); the strings
        // WinHTTP returns in `info` are taken once.
        unsafe {
            let session = WinHttpOpen(w!("Glyx"), WINHTTP_ACCESS_TYPE_NO_PROXY, PCWSTR::null(), PCWSTR::null(), 0);
            if session.is_null() {
                return Err(());
            }
            let mut said = Err(());
            let scripts = settings.auto_detect.then_some(None).into_iter().chain(pac.as_ref().map(Some));
            for script in scripts {
                let mut options = WINHTTP_AUTOPROXY_OPTIONS { fAutoLogonIfChallenged: true.into(), ..Default::default() };
                match script {
                    None => {
                        options.dwFlags = WINHTTP_AUTOPROXY_AUTO_DETECT;
                        options.dwAutoDetectFlags = WINHTTP_AUTO_DETECT_TYPE_DHCP | WINHTTP_AUTO_DETECT_TYPE_DNS_A;
                    }
                    Some(address) => {
                        options.dwFlags = WINHTTP_AUTOPROXY_CONFIG_URL;
                        options.lpszAutoConfigUrl = PCWSTR(address.as_ptr());
                    }
                }
                let mut info = WINHTTP_PROXY_INFO::default();
                if WinHttpGetProxyForUrl(session, &url, &mut options, &mut info).is_ok() {
                    let (proxy, _bypass) = (take(info.lpszProxy), take(info.lpszProxyBypass));
                    said = Ok(if info.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY { proxy } else { None });
                    break;
                }
            }
            let _ = WinHttpCloseHandle(session);
            said
        }
    }
}

#[cfg(not(windows))]
mod sys {
    use super::Settings;

    pub fn settings() -> Settings {
        Settings::default()
    }

    pub fn auto(_: &str, _: &Settings) -> Result<Option<String>, ()> {
        Err(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_proxy_for_https_is_picked_out_of_a_list_as_windows_writes_it() {
        for (list, want) in [
            ("proxy.corp:8080", Some("proxy.corp:8080")),
            ("Proxy.Corp:8080;other:3128", Some("proxy.corp:8080")),
            ("proxy.corp", Some("proxy.corp:80")),
            ("http://proxy.corp:8080/", Some("proxy.corp:8080")),
            ("http=a.corp:80;https=b.corp:8443;ftp=c.corp:21", Some("b.corp:8443")),
            ("https=http://b.corp:8443", Some("b.corp:8443")),
            ("[fd00::1]:3128", Some("[fd00::1]:3128")),
            // None for https, one reached over TLS or SOCKS, or no address at all.
            ("http=a.corp:80", None),
            ("socks=s.corp:1080", None),
            ("https://tls.corp:443", None),
            ("socks5://s.corp:1080", None),
            ("user@proxy.corp:8080", None),
            ("  ;  ", None),
        ] {
            assert_eq!(pick(list).as_deref(), want, "{list}");
        }
        // One per kind, with one more for everything: the one for https.
        assert_eq!(pick("https=b.corp:8443 a.corp:80").as_deref(), Some("b.corp:8443"));
    }

    #[test]
    fn a_host_of_the_list_goes_straight() {
        let list = "*.corp.example; 10.* ;intranet;<local>;https://shop.example:8443;[fd00::*]";
        for host in ["a.corp.example", "A.B.Corp.Example", "10.1.2.3", "intranet", "printer", "shop.example", "fd00::1"] {
            assert!(bypassed(host, list), "{host}");
        }
        for host in ["corp.example", "example.com", "110.1.2.3", "intranet.example.com", "shop.example.org"] {
            assert!(!bypassed(host, list), "{host}");
        }
        assert!(!bypassed("example.com", ""));
        // A name with a dot is not <local>, nor is an IPv6 address.
        assert!(!bypassed("a.b", "<local>") && !bypassed("fe80::1", "<local>"));
    }

    #[test]
    fn the_named_proxy_is_used_but_for_the_hosts_that_go_straight() {
        let s = Settings { proxy: Some("proxy.corp:8080".into()), bypass: Some("*.corp;<local>".into()), ..Default::default() };
        assert_eq!(named(&s, "example.com").as_deref(), Some("proxy.corp:8080"));
        assert_eq!(named(&s, "wiki.corp"), None);
        assert_eq!(named(&Settings::default(), "example.com"), None);
        assert!(is_this_computer("LOCALHOST") && is_this_computer("app.localhost") && is_this_computer("127.0.0.1") && is_this_computer("::1"));
        assert!(!is_this_computer("example.com") && !is_this_computer("10.0.0.1"));
    }

    #[tokio::test]
    async fn this_computers_own_settings_are_read_and_a_fixed_way_stands_over_them() {
        let up = Upstream::default();
        // Whatever this computer is set to, reading it does not fail, and this computer itself
        // is reached straight.
        let _ = up.settings();
        assert_eq!(up.of("127.0.0.1:443").await, None);
        assert_eq!(up.of("not a target").await, None);
        up.fix(Some("127.0.0.1:9".into()));
        assert_eq!(up.of("example.com:443").await.as_deref(), Some("127.0.0.1:9"));
        up.fix(None);
        assert_eq!(up.of("example.com:443").await, None);
    }
}
