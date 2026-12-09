//! What goes over the wire (docs/lan-drop.md §4, §5): LocalSend v2's JSON, followed from its
//! spec (github.com/localsend/protocol), not copied from it, and Glyx's own routes. Pure: no
//! sockets, so tests read and write it directly.

use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// LocalSend's port, for TCP and the multicast group alike: phones look for it there.
pub const PORT: u16 = 53317;
pub const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 167);
pub const VERSION: &str = "2.0";
/// Any JSON body: a device's info, a list of files, a message.
pub const MAX_JSON: usize = 64 * 1024;
pub const MAX_FILES: usize = 1000;
pub const MAX_ALIAS: usize = 64;

pub const REGISTER: &str = "/api/localsend/v2/register";
pub const INFO: &str = "/api/localsend/v2/info";
pub const PREPARE_UPLOAD: &str = "/api/localsend/v2/prepare-upload";
pub const UPLOAD: &str = "/api/localsend/v2/upload";
pub const CANCEL: &str = "/api/localsend/v2/cancel";

/// A device, as it announces itself and answers `register`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub alias: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub device_model: Option<String>,
    #[serde(default)]
    pub device_type: Option<String>,
    pub fingerprint: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_protocol")]
    pub protocol: String,
    #[serde(default)]
    pub download: bool,
    /// Only in a multicast packet: true when it asks to be answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub announce: Option<bool>,
}

fn default_port() -> u16 {
    PORT
}

fn default_protocol() -> String {
    "https".into()
}

impl Info {
    /// What another device said, made safe to show and use: a name of printable characters, a
    /// kind Glyx knows, a protocol of the two, a fingerprint of a sane length. None when it is
    /// not usable at all.
    pub fn cleaned(mut self) -> Option<Self> {
        self.alias = clean_text(&self.alias, MAX_ALIAS);
        if self.alias.is_empty() {
            self.alias = "?".into();
        }
        self.device_model = self.device_model.map(|m| clean_text(&m, MAX_ALIAS)).filter(|m| !m.is_empty());
        self.device_type = Some(kind(self.device_type.as_deref()).to_string());
        if !matches!(self.protocol.as_str(), "http" | "https") {
            return None;
        }
        let fp_ok = (8..=128).contains(&self.fingerprint.len()) && self.fingerprint.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if !fp_ok || self.port == 0 {
            return None;
        }
        self.version = clean_text(&self.version, 8);
        Some(self)
    }
}

/// The device kinds LocalSend names; an unknown one is a desktop (as its spec says).
pub fn kind(t: Option<&str>) -> &'static str {
    match t {
        Some("mobile") => "mobile",
        Some("web") => "web",
        Some("headless") => "headless",
        Some("server") => "server",
        _ => "desktop",
    }
}

/// Text another device sent, for a name: control characters out, trimmed, at most `max` chars.
pub fn clean_text(s: &str, max: usize) -> String {
    let t: String = s.chars().filter(|c| !c.is_control() && !matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')).take(max).collect();
    t.trim().to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    pub id: String,
    pub file_name: String,
    pub size: u64,
    #[serde(default)]
    pub file_type: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub preview: Option<String>,
    #[serde(default)]
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrepareUpload {
    pub info: Info,
    pub files: BTreeMap<String, FileMeta>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareUploadAnswer {
    pub session_id: String,
    pub files: BTreeMap<String, String>,
}

/// Why a prepare-upload is refused before anyone is asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bad {
    NoFiles,
    TooMany,
    File(String),
}

impl PrepareUpload {
    /// Checks the list as a whole: some files, not too many, each with an id and a size.
    pub fn check(&self) -> Result<u64, Bad> {
        if self.files.is_empty() {
            return Err(Bad::NoFiles);
        }
        if self.files.len() > MAX_FILES {
            return Err(Bad::TooMany);
        }
        let mut total: u64 = 0;
        for (key, f) in &self.files {
            if key.is_empty() || key.len() > 128 || f.id != *key || f.file_name.trim().is_empty() {
                return Err(Bad::File(key.chars().take(32).collect()));
            }
            if let Some(h) = &f.sha256 {
                if h.len() != 64 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err(Bad::File(key.chars().take(32).collect()));
                }
            }
            total = total.saturating_add(f.size);
        }
        Ok(total)
    }
}

/// The query of a URL as pairs (`sessionId=…&fileId=…`); values are percent-decoded.
pub fn query(q: Option<&str>) -> BTreeMap<String, String> {
    url::form_urlencoded::parse(q.unwrap_or("").as_bytes()).into_owned().collect()
}

/// An address a device of this LAN may have: private ranges, link-local, and loopback (tests).
pub fn is_lan(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00 || (v6.segments()[0] & 0xffc0) == 0xfe80,
    }
}

/// Whether `ip` is on this computer's own subnet (`own`/`prefix`). Some offices number their
/// LAN from a public range (182.20.1.0/24 was one): their devices are as near as a 192.168 one.
/// A prefix under /16 counts as /24, so a wide or wrong mask does not take in half the Internet.
pub fn same_subnet(ip: IpAddr, own: IpAddr, prefix: u8) -> bool {
    let (IpAddr::V4(a), IpAddr::V4(b)) = (ip, own) else { return false };
    let p = if (16..=32).contains(&prefix) { prefix } else { 24 };
    let mask = if p == 0 { 0 } else { u32::MAX << (32 - u32::from(p)) };
    u32::from(a) & mask == u32::from(b) & mask
}

/// Random hex of `bytes` bytes, for session ids and tokens.
pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).expect("random");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn info() -> Info {
        serde_json::from_value(json!({
            "alias": "Phone", "version": "2.0", "deviceModel": "Pixel", "deviceType": "mobile",
            "fingerprint": "abcdef0123456789", "port": 53317, "protocol": "https", "download": false, "announce": true
        }))
        .unwrap()
    }

    #[test]
    fn an_announce_reads_and_writes_in_localsend_s_names() {
        let i = info();
        assert_eq!(i.device_model.as_deref(), Some("Pixel"));
        assert_eq!(i.announce, Some(true));
        let v = serde_json::to_value(Info { announce: None, ..i }).unwrap();
        assert_eq!(v["deviceType"], "mobile");
        assert!(v.get("announce").is_none());
        // Fields left out take their defaults.
        let bare: Info = serde_json::from_value(json!({ "alias": "x", "fingerprint": "0123456789ab" })).unwrap();
        assert_eq!((bare.port, bare.protocol.as_str()), (PORT, "https"));
    }

    #[test]
    fn what_a_device_says_is_cleaned_or_refused() {
        let mut i = info();
        i.alias = "  Evil\u{202E}txt.exe\nname  ".into();
        i.device_type = Some("toaster".into());
        let c = i.clone().cleaned().unwrap();
        assert_eq!(c.alias, "Eviltxt.exename");
        assert_eq!(c.device_type.as_deref(), Some("desktop"));
        assert!(Info { protocol: "ftp".into(), ..i.clone() }.cleaned().is_none());
        assert!(Info { fingerprint: "../../x".into(), ..i.clone() }.cleaned().is_none());
        assert!(Info { fingerprint: "short".into(), ..i.clone() }.cleaned().is_none());
        assert_eq!(Info { alias: "x".repeat(200), ..i }.cleaned().unwrap().alias.len(), MAX_ALIAS);
    }

    #[test]
    fn a_file_list_is_checked_as_a_whole() {
        let file = |id: &str, size: u64| FileMeta { id: id.into(), file_name: "a.txt".into(), size, file_type: "text/plain".into(), sha256: None, preview: None, metadata: None };
        let mut p = PrepareUpload { info: info(), files: BTreeMap::new() };
        assert_eq!(p.check(), Err(Bad::NoFiles));
        p.files.insert("a".into(), file("a", 5));
        p.files.insert("b".into(), file("b", 7));
        assert_eq!(p.check(), Ok(12));
        p.files.insert("c".into(), file("other", 1));
        assert!(matches!(p.check(), Err(Bad::File(_))), "an id that is not its key");
        p.files.remove("c");
        p.files.insert("d".into(), FileMeta { sha256: Some("nothex".into()), ..file("d", 1) });
        assert!(matches!(p.check(), Err(Bad::File(_))));
        let many = PrepareUpload { info: info(), files: (0..=MAX_FILES).map(|n| (n.to_string(), file(&n.to_string(), 1))).collect() };
        assert_eq!(many.check(), Err(Bad::TooMany));
    }

    #[test]
    fn queries_and_lan_addresses() {
        let q = query(Some("sessionId=a%20b&fileId=1&token=t"));
        assert_eq!(q["sessionId"], "a b");
        assert!(is_lan("192.168.1.20".parse().unwrap()));
        assert!(is_lan("10.0.0.1".parse().unwrap()));
        assert!(is_lan("127.0.0.1".parse().unwrap()));
        assert!(!is_lan("8.8.8.8".parse().unwrap()));
        assert!(!is_lan("100.64.0.1".parse().unwrap()), "carrier NAT is not this LAN");
        assert_eq!(random_hex(16).len(), 32);
        let own: IpAddr = "182.20.1.122".parse().unwrap();
        assert!(same_subnet("182.20.1.7".parse().unwrap(), own, 24), "a LAN numbered from a public range");
        assert!(!same_subnet("182.20.2.7".parse().unwrap(), own, 24));
        assert!(same_subnet("182.20.200.7".parse().unwrap(), own, 16));
        assert!(!same_subnet("182.21.1.7".parse().unwrap(), own, 8), "a mask under /16 counts as /24");
    }
}
