//! A company's status page, found from its name or its site, for an option marked
//! `"suggest": "status"` (docs/settings.md §4.2): the user types `zoom.us` or `Zoom` in the Service
//! status widget's "Other status pages" and is offered https://www.zoomstatus.com, so nobody has to
//! know where a status page lives. The places such pages usually are (status.<site>,
//! <name>status.com, <name>.statuspage.io…) are asked for an Atlassian Statuspage or incident.io
//! summary (/api/v2/summary.json), all at once. Like feed_find, the app asks for the Settings
//! window, never a widget, and only public HTTPS sites (import::download_from). A page that moved
//! is offered at the address it answers at in the end, the one the widget may then reach.

use serde_json::{json, Value};
use std::time::Duration;
use url::Url;

/// A summary is read up to this size: Cloudflare's lists hundreds of data centres.
const MAX_SUMMARY: usize = 4 * 1024 * 1024;
/// A place that does not answer within this long is left out.
const WAIT: Duration = Duration::from_secs(10);
/// Where a summary is.
const SUMMARY: &str = "/api/v2/summary.json";

/// The status pages found for `text` (`zoom.us`, `https://zoom.us/pricing`, `Zoom`,
/// `status.zoom.us`), as `[{ url, title }]`: each page once, by its address with no path, in the
/// order of [`places`]. None found is an empty list; text that names nothing, an error.
#[tauri::command]
pub async fn status_find(text: String) -> Result<Vec<Value>, String> {
    let places = places(&text);
    if places.is_empty() {
        return Err("Not a name or a web address.".into());
    }
    let mut jobs = tokio::task::JoinSet::new();
    for (i, place) in places.into_iter().enumerate() {
        jobs.spawn(async move { (i, tokio::time::timeout(WAIT, page_at(place)).await.ok().flatten()) });
    }
    let mut found: Vec<(usize, Page)> = Vec::new();
    while let Some(done) = jobs.join_next().await {
        if let Ok((i, Some(page))) = done {
            found.push((i, page));
        }
    }
    found.sort_by_key(|f| f.0);
    // One page answers at several places (www.zoomstatus.com and zoom.statuspage.io): once, at the first.
    let mut out: Vec<Page> = Vec::new();
    for (_, page) in found {
        if !out.iter().any(|o| o.url == page.url || (!page.id.is_empty() && o.id == page.id)) {
            out.push(page);
        }
    }
    Ok(out.into_iter().map(|p| json!({ "url": p.url, "title": p.name })).collect())
}

/// A status page found: its address with no path, its id and its name.
#[derive(Debug, PartialEq)]
pub struct Page {
    pub url: String,
    pub id: String,
    pub name: String,
}

/// The page at `origin` (`https://status.zoom.us`), at the address it answers at in the end: its
/// summary, or, when the place sends to another site's home (status.notion.so to
/// www.notion-status.com/), that site's summary.
async fn page_at(origin: String) -> Option<Page> {
    let (at, bytes) = crate::import::download_from(&format!("{origin}{SUMMARY}"), MAX_SUMMARY).await.ok()?;
    if at.path() == SUMMARY {
        return summary_of(&bytes, &at);
    }
    // Sent elsewhere with the path dropped: the place it sends to may be the page.
    let other = origin_of(&at);
    if other == origin {
        return None;
    }
    let (at, bytes) = crate::import::download_from(&format!("{other}{SUMMARY}"), MAX_SUMMARY).await.ok()?;
    if at.path() != SUMMARY {
        return None;
    }
    summary_of(&bytes, &at)
}

/// `url` with no path, as the widget keeps a page: `https://www.zoomstatus.com`.
fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// The page when `bytes`, read at `at`, is a status page's summary (a `page` and a `status`).
pub fn summary_of(bytes: &[u8], at: &Url) -> Option<Page> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let page = v.get("page")?;
    v.get("status")?.get("indicator")?;
    let text = |k: &str| page.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let url = origin_of(at);
    let name = page_name(&text("name"));
    Some(Page { name: if name.is_empty() { at.host_str().unwrap_or_default().to_string() } else { name }, id: text("id"), url })
}

/// A page's name without the "status" around it: "Cloudflare Status", "LastPass | Status",
/// "Service Status | Grammarly", "Cohere Status Page", "Groq Status: Real-Time Visibility…".
/// As the widget does (plugins/glyx.status/main.js `pageName`).
pub fn page_name(raw: &str) -> String {
    let s = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = s.to_lowercase();
    let mut start = 0;
    for lead in ["service status page", "system status page", "service status", "system status", "status page", "status"] {
        if let Some(rest) = lower.strip_prefix(lead) {
            let t = rest.trim_start();
            if let Some(sep) = t.chars().next().filter(|c| matches!(c, '|' | ':' | '-' | '–')) {
                start = s.len() - t.len() + sep.len_utf8();
            }
            break;
        }
    }
    let mut end = s.len();
    // The last "status" word, with what follows a separator after it ("Status: Real-Time…").
    if let Some(at) = find_word(&lower, "status") {
        let before = lower[..at].trim_end();
        let after = lower[at + "status".len()..].trim_start();
        let after = after.strip_prefix("page").map_or(after, str::trim_start);
        let tail_ok = after.is_empty() || after.starts_with(['|', ':', '-', '–']);
        if tail_ok && at > start {
            end = before.trim_end_matches(['|', ':', '-', '–']).trim_end().len();
        }
    }
    let out = s.get(start..end.max(start)).unwrap_or("").trim().to_string();
    if out.is_empty() {
        s
    } else {
        out
    }
}

/// Where the whole word `word` first is in `text` (both lowercase).
fn find_word(text: &str, word: &str) -> Option<usize> {
    let mut from = 0;
    while let Some(i) = text[from..].find(word).map(|i| from + i) {
        let before = text[..i].chars().next_back().is_none_or(|c| !c.is_alphanumeric());
        let after = text[i + word.len()..].chars().next().is_none_or(|c| !c.is_alphanumeric());
        if before && after {
            return Some(i);
        }
        from = i + word.len();
    }
    None
}

/// The places to ask for `text`, as `https://host` each, the likeliest first. A site
/// (`zoom.us`, `www.zoom.us/x`): the site itself when it is a status page's, status.<site>, then
/// those of its name. A name (`Zoom`, `monday.com`'s "monday"): status.<name>.com,
/// <name>status.com, www.<name>status.com, status.<name>.io and .ai, <name>.statuspage.io.
pub fn places(text: &str) -> Vec<String> {
    let t = text.trim().to_lowercase();
    if t.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    let mut add = |host: String| {
        let host = host.trim_matches('.').to_string();
        if !host.is_empty() && !out.iter().any(|o| o == &format!("https://{host}")) {
            out.push(format!("https://{host}"));
        }
    };
    let name = if let Some(site) = site_of(&t) {
        let bare = site.strip_prefix("www.").unwrap_or(&site).to_string();
        if bare.contains("status") {
            add(site.clone());
        }
        if !bare.starts_with("status.") {
            add(format!("status.{bare}"));
        }
        // The name is the label before the site's own suffix: "zoom" of zoom.us, "notion" of
        // status.notion.so, "bbc" of bbc.co.uk.
        let labels: Vec<&str> = bare.split('.').filter(|l| *l != "status").collect();
        let second = labels.len() >= 3 && ["co", "com", "net", "org", "gov", "edu", "ac"].contains(&labels[labels.len() - 2]);
        let at = labels.len().saturating_sub(if second { 3 } else { 2 });
        labels.get(at).map(|s| s.to_string()).unwrap_or_default()
    } else {
        // A name: letters, digits and hyphens, its spaces dropped ("Mon day" is "monday").
        let word: String = t.chars().filter(|c| !c.is_whitespace()).collect();
        if word.len() < 3 || !word.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Vec::new();
        }
        word
    };
    if name.len() >= 2 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        add(format!("status.{name}.com"));
        add(format!("{name}status.com"));
        add(format!("www.{name}status.com"));
        add(format!("status.{name}.io"));
        add(format!("status.{name}.ai"));
        add(format!("{name}.statuspage.io"));
    }
    out
}

/// The host `t` (lowercase) names when it reads as a site (`zoom.us`, `https://zoom.us/x`), else None.
fn site_of(t: &str) -> Option<String> {
    if t.chars().any(char::is_whitespace) {
        return None;
    }
    let full = match t.split_once("://") {
        Some(("http" | "https", _)) => t.to_string(),
        Some(_) => return None,
        None => format!("https://{t}"),
    };
    let url = Url::parse(&full).ok()?;
    let host = url.host_str()?;
    let tld = host.rsplit('.').next()?;
    (host.contains('.') && tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic())).then(|| host.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_of_a_site_and_of_a_name() {
        assert_eq!(
            places("zoom.us"),
            ["https://status.zoom.us", "https://status.zoom.com", "https://zoomstatus.com", "https://www.zoomstatus.com", "https://status.zoom.io", "https://status.zoom.ai", "https://zoom.statuspage.io"]
        );
        // A page's own address is asked first; its path and scheme do not matter.
        assert_eq!(&places("http://www.githubstatus.com/history")[..2], ["https://www.githubstatus.com", "https://status.githubstatus.com"]);
        assert_eq!(places("status.notion.so")[0], "https://status.notion.so");
        assert!(places("status.notion.so").contains(&"https://notionstatus.com".to_string()));
        // A name, its case and spaces aside.
        assert_eq!(places("Mon day")[..2], ["https://status.monday.com", "https://mondaystatus.com"]);
        // Too short, or not a name.
        assert!(places("zo").is_empty());
        assert!(places("").is_empty());
        assert!(places("ftp://zoom.us").iter().all(|p| !p.contains("zoom.us")));
        assert!(places("zoom!").is_empty());
        assert_eq!(places("bbc.co.uk")[1], "https://status.bbc.com");
    }

    #[test]
    fn a_summary_and_its_name() {
        let at = Url::parse("https://www.cloudflarestatus.com/api/v2/summary.json").unwrap();
        let ok = br#"{"page":{"id":"yh6f0r4529hb","name":"Cloudflare Status","url":"https://www.cloudflarestatus.com"},"status":{"indicator":"none","description":"All Systems Operational"}}"#;
        assert_eq!(summary_of(ok, &at), Some(Page { url: "https://www.cloudflarestatus.com".into(), id: "yh6f0r4529hb".into(), name: "Cloudflare".into() }));
        // No name: the host.
        let nameless = br#"{"page":{"id":"x"},"status":{"indicator":"minor"}}"#;
        assert_eq!(summary_of(nameless, &at).map(|p| p.name).as_deref(), Some("www.cloudflarestatus.com"));
        assert_eq!(summary_of(br#"{"page":{"name":"X"}}"#, &at), None);
        assert_eq!(summary_of(b"<!doctype html><html></html>", &at), None);
        for (raw, name) in [
            ("LastPass | Status", "LastPass"),
            ("Service Status | Grammarly", "Grammarly"),
            ("Cohere Status Page", "Cohere"),
            ("Groq Status: Real-Time Visibility Into GroqCloud", "Groq"),
            ("Mistral AI Status", "Mistral AI"),
            ("GitHub", "GitHub"),
            ("Status", "Status"),
            ("Statusfy", "Statusfy"),
            ("Statuspal  Status", "Statuspal"),
        ] {
            assert_eq!(page_name(raw), name, "{raw}");
        }
    }
}
