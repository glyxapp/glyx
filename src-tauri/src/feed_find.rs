//! A site's feeds, found from its address, for an option marked `"suggest": "feed"`
//! (docs/settings.md §4.2): the user types `theverge.com` in the RSS widget's Feed URLs and is
//! offered the feeds the page links to, so a reader who does not know a feed's address still
//! finds it. The page is read by the app for the Settings window, never by a widget: a widget
//! may reach only the hosts of its options, and the feed picked becomes one of them. Like an
//! import, it reads only public HTTPS sites (import::download_from), so Settings cannot be made
//! to probe the local network.

use serde_json::{json, Value};
use url::Url;

/// A page or a feed is read up to this size; a home page with its scripts inline can be large.
const MAX_PAGE: usize = 3 * 1024 * 1024;
/// At most this many feeds are offered from one page (a blog lists one per category).
const MAX_FOUND: usize = 8;
/// Where sites without a `<link rel="alternate">` usually keep their feed, tried in this order.
const USUAL_PLACES: &[&str] = &["/feed", "/rss", "/feed.xml", "/rss.xml", "/atom.xml", "/index.xml"];

/// The feeds of the page at `address` (`theverge.com`, `https://…`), as `[{ url, title }]`: the
/// address itself when it is a feed, else the feeds its page links to, else a feed at one of the
/// usual places of its site. None found is an empty list; an address that cannot be read, an
/// error.
#[tauri::command]
pub async fn feed_find(address: String) -> Result<Vec<Value>, String> {
    let url = address_of(&address).ok_or("Not a web address.")?;
    let (at, bytes) = crate::import::download_from(url.as_str(), MAX_PAGE).await?;
    let text = String::from_utf8_lossy(&bytes);
    if is_feed(&text) {
        return Ok(vec![json!({ "url": at.as_str(), "title": feed_title(&text) })]);
    }
    let found = feed_links(&text, &at);
    if !found.is_empty() {
        return Ok(found.into_iter().map(|(url, title)| json!({ "url": url, "title": title })).collect());
    }
    for place in USUAL_PLACES {
        let Ok(guess) = at.join(place) else { continue };
        if let Ok((at, bytes)) = crate::import::download_from(guess.as_str(), MAX_PAGE).await {
            let text = String::from_utf8_lossy(&bytes);
            if is_feed(&text) {
                return Ok(vec![json!({ "url": at.as_str(), "title": feed_title(&text) })]);
            }
        }
    }
    Ok(Vec::new())
}

/// What the user typed as an HTTPS address: `theverge.com` and `http://theverge.com` are read
/// as `https://theverge.com`. None for text that names no host.
pub fn address_of(text: &str) -> Option<Url> {
    let text = text.trim();
    if text.is_empty() || text.chars().any(char::is_whitespace) {
        return None;
    }
    let full = match text.split_once("://") {
        Some(("http" | "https", rest)) => format!("https://{rest}"),
        Some(_) => return None,
        None => format!("https://{text}"),
    };
    let url = Url::parse(&full).ok()?;
    // A host with a dot: "news" alone is a word being typed, not a site.
    url.host_str().filter(|h| h.contains('.') && !h.starts_with('.') && !h.ends_with('.'))?;
    Some(url)
}

/// Whether `text` is an RSS, Atom, RDF or JSON feed rather than a web page.
pub fn is_feed(text: &str) -> bool {
    let start = text.trim_start_matches('\u{feff}').trim_start();
    if start.starts_with('{') {
        return start.contains("jsonfeed.org/version");
    }
    let head: String = start.chars().take(2048).collect::<String>().to_ascii_lowercase();
    if head.contains("<html") || head.contains("<!doctype html") {
        return false;
    }
    ["<rss", "<feed", "<rdf:rdf"].iter().any(|tag| head.contains(tag))
}

/// The feed's own title (its first `<title>`, or a JSON feed's `title`), or "".
pub fn feed_title(text: &str) -> String {
    let start = text.trim_start_matches('\u{feff}').trim_start();
    if start.starts_with('{') {
        return serde_json::from_str::<Value>(start).ok().and_then(|v| v.get("title")?.as_str().map(str::to_string)).unwrap_or_default();
    }
    let lower = start.to_ascii_lowercase();
    let Some(open) = lower.find("<title") else { return String::new() };
    let Some(gt) = lower[open..].find('>').map(|i| open + i + 1) else { return String::new() };
    let Some(end) = lower[gt..].find("</title").map(|i| gt + i) else { return String::new() };
    let inner = start[gt..end].trim();
    // CDATA is the text as it is; anything else has its character references read.
    match inner.strip_prefix("<![CDATA[").and_then(|s| s.strip_suffix("]]>")) {
        Some(raw) => raw.trim().to_string(),
        None => decode(inner),
    }
}

/// The feeds a web page links to with `<link rel="alternate" type="application/rss+xml" …>` (and
/// Atom, RDF, JSON Feed), as (absolute URL, title), each once, a site's comment feeds after its
/// others, at most [`MAX_FOUND`].
pub fn feed_links(html: &str, base: &Url) -> Vec<(String, String)> {
    const TYPES: &[&str] = &["application/rss+xml", "application/atom+xml", "application/rdf+xml", "application/feed+json"];
    let lower = html.to_ascii_lowercase();
    // The links of the page's head; a body is not searched (an article may quote a tag).
    let end = lower.find("<body").unwrap_or(lower.len());
    let mut found: Vec<(String, String)> = Vec::new();
    let mut from = 0;
    while let Some(i) = lower[from..end].find("<link").map(|i| from + i) {
        let close = lower[i..end].find('>').map_or(end, |j| i + j);
        let attrs = attributes(&html[i + 5..close]);
        from = close.max(i + 5);
        let get = |name: &str| attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
        let alternate = get("rel").is_some_and(|r| r.split_ascii_whitespace().any(|t| t.eq_ignore_ascii_case("alternate")));
        let typed = get("type").is_some_and(|t| TYPES.contains(&t.trim().to_ascii_lowercase().as_str()));
        let Some(href) = get("href").filter(|h| !h.trim().is_empty()) else { continue };
        if !alternate || !typed {
            continue;
        }
        let Ok(url) = base.join(href.trim()) else { continue };
        if !matches!(url.scheme(), "http" | "https") || found.iter().any(|(u, _)| u == url.as_str()) {
            continue;
        }
        found.push((url.to_string(), get("title").unwrap_or_default().trim().to_string()));
    }
    let comments = |(url, title): &(String, String)| title.to_ascii_lowercase().contains("comment") || url.to_ascii_lowercase().contains("/comments/feed");
    found.sort_by_key(|f| comments(f));
    found.truncate(MAX_FOUND);
    found
}

/// The attributes of a tag's text after its name, as (lowercase name, decoded value).
fn attributes(tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = tag;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        let name_end = rest.find(|c: char| c.is_whitespace() || c == '=' || c == '/' || c == '>').unwrap_or(rest.len());
        if name_end == 0 {
            break;
        }
        let name = rest[..name_end].to_ascii_lowercase();
        rest = rest[name_end..].trim_start();
        let value = if let Some(after) = rest.strip_prefix('=') {
            let after = after.trim_start();
            match after.chars().next() {
                Some(q @ ('"' | '\'')) => {
                    let body = &after[1..];
                    let end = body.find(q).unwrap_or(body.len());
                    rest = body.get(end + 1..).unwrap_or("");
                    &body[..end]
                }
                _ => {
                    let end = after.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(after.len());
                    rest = &after[end..];
                    &after[..end]
                }
            }
        } else {
            ""
        };
        out.push((name, decode(value)));
    }
    out
}

/// `text` with HTML's character references read: the named ones a title or an address uses, and
/// numbered ones.
fn decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.find(';').filter(|&e| e <= 10);
        let entity = end.map(|e| &rest[1..e]);
        let ch = entity.and_then(|e| match e {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some('\u{a0}'),
            _ => {
                let n = e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")).map(|h| u32::from_str_radix(h, 16)).or_else(|| e.strip_prefix('#').map(str::parse::<u32>))?;
                n.ok().and_then(char::from_u32)
            }
        });
        match (ch, end) {
            (Some(c), Some(e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Url {
        Url::parse("https://www.example.com/news/").unwrap()
    }

    #[test]
    fn an_address_is_read_as_https() {
        assert_eq!(address_of("theverge.com").unwrap().as_str(), "https://theverge.com/");
        assert_eq!(address_of(" http://vnexpress.net/x ").unwrap().as_str(), "https://vnexpress.net/x");
        assert_eq!(address_of("https://a.example/rss?x=1").unwrap().as_str(), "https://a.example/rss?x=1");
        for not in ["", "news", "the verge", "ftp://a.example", "file:///c:/x", ".com", "javascript:alert(1)"] {
            assert!(address_of(not).is_none(), "{not}");
        }
    }

    #[test]
    fn feeds_are_told_from_pages() {
        assert!(is_feed("\u{feff}<?xml version=\"1.0\"?>\n<rss version=\"2.0\"><channel>"));
        assert!(is_feed("<feed xmlns=\"http://www.w3.org/2005/Atom\">"));
        assert!(is_feed("<?xml version=\"1.0\"?><rdf:RDF xmlns:rdf=\"…\">"));
        assert!(is_feed(r#"{"version":"https://jsonfeed.org/version/1.1","title":"J"}"#));
        assert!(!is_feed("<!DOCTYPE html><html><head><link rel=alternate type=application/rss+xml href=/feed>"));
        assert!(!is_feed(r#"{"name":"not a feed"}"#));
        assert_eq!(feed_title("<rss><channel><title><![CDATA[Tom &amp; Jerry]]></title><item><title>x</title>"), "Tom &amp; Jerry");
        assert_eq!(feed_title("<feed><title type=\"text\">Ars &amp; Co</title>"), "Ars & Co");
        assert_eq!(feed_title(r#"{"version":"https://jsonfeed.org/version/1","title":"JSON"}"#), "JSON");
        assert_eq!(feed_title("<rss>"), "");
    }

    #[test]
    fn a_page_s_feed_links_are_found_absolute_once_comments_last() {
        let html = r#"<!doctype html><html><head>
            <link rel="stylesheet" href="/a.css">
            <link rel="alternate" type="application/rss+xml" title="Site &raquo; Comments Feed" href="/comments/feed/">
            <link rel='alternate' type='application/rss+xml' title='The Site &amp; Friends' href='/feed/'>
            <LINK REL=alternate TYPE=application/atom+xml HREF=https://feeds.example.net/atom>
            <link type="application/feed+json" rel="alternate home" href="feed.json"/>
            <link rel="alternate" type="application/json+oembed" href="/oembed">
            <link rel="alternate" hreflang="vi" href="/vi/">
            <link rel="alternate" type="application/rss+xml" href="/feed/">
            <link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">
            </head><body><link rel="alternate" type="application/rss+xml" href="/quoted"></body>"#;
        let found = feed_links(html, &base());
        let urls: Vec<&str> = found.iter().map(|(u, _)| u.as_str()).collect();
        assert_eq!(urls, ["https://www.example.com/feed/", "https://feeds.example.net/atom", "https://www.example.com/news/feed.json", "https://www.example.com/comments/feed/"]);
        assert_eq!(found[0].1, "The Site & Friends");
        assert_eq!(found[1].1, "");
        assert!(feed_links("<html><head></head><body>no feeds</body></html>", &base()).is_empty());
    }

    #[test]
    fn character_references_are_read_and_others_left() {
        assert_eq!(decode("a &amp; b &#39;c&#x27; &lt;d&gt; &bogus; & e"), "a & b 'c' <d> &bogus; & e");
    }
}
