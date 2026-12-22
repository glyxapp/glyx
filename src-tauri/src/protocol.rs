//! `plugin://` protocol: serves plugin files and the SDK with a strict CSP.
//! On Windows WebView2 exposes it as `http://plugin.localhost/<id>/<path>`. It also serves the
//! shell's wallpaper (wallpaper.rs) at `_wallpaper/<file>`, to the main window only.

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::state::AppState;

/// Plugins get no network access of their own (`connect-src 'none'`); everything goes
/// through `host.fetch`. The iframe origin is opaque, so sources are listed explicitly. An image
/// is a request as well, so a page shows images only from the hosts its plugin may reach or
/// names in `images` (perm::image_sources): an image URL cannot carry what the page read to a
/// site of its choosing. Every plugin is on the one origin, so its own files are named by their
/// folder (`root`): a page loads its plugin's scripts, styles, pictures and packs and the SDK,
/// never another plugin's.
fn plugin_csp(root: &str, images: &str) -> String {
    let own = format!("http://plugin.localhost/{root}/ http://plugin.localhost/_sdk/ plugin://localhost/{root}/ plugin://localhost/_sdk/");
    format!(
        "default-src 'none'; \
        script-src {own}; \
        style-src {own} 'unsafe-inline'; \
        img-src {own} data: {images}; \
        font-src {own} data:; \
        connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
    )
}

/// Tauri calls this on the main (UI) thread. The wallpaper (a prefs read, then up to 8 MB) is
/// read on a blocking thread so a load never stalls the window; plugin files are small and stay.
pub fn handle<R: Runtime>(ctx: UriSchemeContext<'_, R>, req: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let state = ctx.app_handle().state::<AppState>();
    let uri_path = req.uri().path();
    if is_wallpaper(uri_path) {
        let (data_root, label, uri_path) = (state.paths.data_root.clone(), ctx.webview_label().to_owned(), uri_path.to_owned());
        tauri::async_runtime::spawn_blocking(move || responder.respond(serve_wallpaper(&data_root, &label, &uri_path)));
        return;
    }
    responder.respond(serve(&state, uri_path, ctx.webview_label()));
}

/// Whether the request is for `_wallpaper/...`, decided before anything is read.
fn is_wallpaper(uri_path: &str) -> bool {
    uri_path.trim_start_matches('/').split('/').next() == Some(crate::wallpaper::PATH)
}

/// The folder (a plugin's, `_sdk` or `_wallpaper`) and the file within it; None for a path that
/// could escape the folder.
fn split(uri_path: &str) -> Option<(&str, &str)> {
    let mut parts = uri_path.trim_start_matches('/').splitn(2, '/');
    let root = parts.next().unwrap_or_default();
    let rel = match parts.next() {
        Some("") | None => "index.html",
        Some(r) => r,
    };
    // Reject anything that could escape the plugin folder.
    if rel.split('/').any(|s| s.is_empty() || s == "." || s == ".." || s.contains(['\\', ':', '%'])) {
        return None;
    }
    Some((root, rel))
}

/// A `_wallpaper/<file>` request, checked like any other path, then served by `wallpaper`.
fn serve_wallpaper(data_root: &std::path::Path, label: &str, uri_path: &str) -> Response<Vec<u8>> {
    match split(uri_path) {
        Some((root, rel)) if root == crate::wallpaper::PATH => wallpaper(data_root, label, rel),
        Some(_) => status(StatusCode::NOT_FOUND),
        None => status(StatusCode::BAD_REQUEST),
    }
}

/// `label`: the webview that asked. Widget frames are in the main window's webview too, but their
/// CSP names no `_wallpaper/` source, so only the shell's own page can load the picture.
fn serve(state: &AppState, uri_path: &str, label: &str) -> Response<Vec<u8>> {
    let Some((root, rel)) = split(uri_path) else { return status(StatusCode::BAD_REQUEST) };
    if root == crate::wallpaper::PATH {
        return wallpaper(&state.paths.data_root, label, rel);
    }
    // A data widget's page is the host's renderer with its declaration inlined (connect-src is
    // 'none', so the page could not read manifest.json itself).
    let (images, data_spec) = {
        let rt = state.runtime.read().unwrap();
        match rt.plugins.get(root).filter(|_| root != "_sdk").map(|p| &p.manifest) {
            Some(m) => (
                crate::perm::image_sources(&m.permissions),
                (rel == "index.html" && m.is_data())
                    .then(|| serde_json::json!({ "name": m.name, "source": m.source, "glance": m.glance, "collection": m.collection, "credit": m.credit })),
            ),
            // The SDK's own files, or nothing (404 below): no folder of a plugin to name.
            None if root != "_sdk" => return status(StatusCode::NOT_FOUND),
            None => (String::new(), None),
        }
    };
    let csp = plugin_csp(root, &images);
    if let Some(spec) = data_spec {
        return match std::fs::read_to_string(state.paths.sdk.join("data-widget.html")) {
            Ok(page) => {
                let spec = spec.to_string().replace('<', "\\u003c");
                page_response(page.replace("/*SPEC*/null", &spec).into_bytes(), rel, &csp)
            }
            Err(_) => status(StatusCode::NOT_FOUND),
        };
    }
    // A picture or font of one of the plugin's packs (docs/packs.md).
    if let Some(rest) = rel.strip_prefix("_packs/") {
        return match crate::packs::file(state, root, rest).map(std::fs::read) {
            // Data, never a page: opened by itself, an SVG runs nothing and loads nothing.
            Some(Ok(body)) => page_response(body, rel, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"),
            _ => status(StatusCode::NOT_FOUND),
        };
    }
    let base = if root == "_sdk" { Some(state.paths.sdk.clone()) } else { state.plugin_dir(root) };
    let Some(base) = base else { return status(StatusCode::NOT_FOUND) };
    match std::fs::read(base.join(rel)) {
        Ok(body) => page_response(body, rel, &csp),
        Err(_) => status(StatusCode::NOT_FOUND),
    }
}

/// The shell's wallpaper: the picture prefs name now, to the main window; 404 otherwise (a
/// screen window or anything else). `*` for CORS, so Settings can read its colours from a canvas
/// (themes/wallpaper.js loads it with crossOrigin) without the canvas being tainted.
fn wallpaper(data_root: &std::path::Path, label: &str, rel: &str) -> Response<Vec<u8>> {
    let Some((body, mime)) = (label == "main").then(|| crate::wallpaper::served(data_root, rel)).flatten() else {
        return status(StatusCode::NOT_FOUND);
    };
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        // Data, never a page.
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // The address carries the file's time (`?v=`), so a kept copy is never stale; without it
        // every repaint that drops the decoded picture would read MBs from disk again.
        .header(header::CACHE_CONTROL, "private, max-age=31536000, immutable")
        .body(body)
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

fn page_response(body: Vec<u8>, rel: &str, csp: &str) -> Response<Vec<u8>> {
    Response::builder()
        .header(header::CONTENT_TYPE, mime(rel))
        .header(header::CONTENT_SECURITY_POLICY, csp)
        // A page's sound (Web Audio, <audio>) starts only from a click or key in it, never by
        // itself; the shell's YouTube frame is not served here and keeps its own rules.
        .header("permissions-policy", "autoplay=()")
        // No name looked up ahead for the page's links (`<a href>`, `<link rel=dns-prefetch>`):
        // CSP does not govern those lookups, and a name can carry what the page read to that
        // domain's name server. "off" here cannot be turned on again by the page. It does not
        // cover `<link rel=preconnect>` nor `<link rel=prerender>`: those are held by the proxy
        // the WebView goes out through and by a browser argument (egress.rs, docs/DESIGN.md §12).
        // WebRTC, which CSP does not govern either, is taken from every frame (window.rs
        // NO_WEBRTC) and loses UDP (STUN) by the browser arguments in tauri.conf.json.
        .header("x-dns-prefetch-control", "off")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(body)
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).body(Vec::new()).unwrap()
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_reaches_only_its_plugin_and_the_sdk() {
        let csp = plugin_csp("glyx.rss", "https://*.example.com");
        let script = csp.split("; ").find(|d| d.starts_with("script-src")).unwrap();
        assert_eq!(script, "script-src http://plugin.localhost/glyx.rss/ http://plugin.localhost/_sdk/ plugin://localhost/glyx.rss/ plugin://localhost/_sdk/");
        // No bare origin, which would let it load any plugin's files.
        for d in csp.split("; ") {
            assert!(!d.split(' ').any(|s| s == "http://plugin.localhost" || s == "plugin:"), "{d}");
        }
        assert!(csp.contains("img-src http://plugin.localhost/glyx.rss/") && csp.contains("https://*.example.com"));
        assert!(csp.contains("connect-src 'none'"));
        // The wallpaper's path is not the plugin's: a widget page cannot load the shell's picture.
        assert!(!csp.contains(crate::wallpaper::PATH));
        // Its links' names are not looked up ahead.
        let page = page_response(b"<p>".to_vec(), "index.html", &csp);
        assert_eq!(page.headers()["x-dns-prefetch-control"], "off");
    }

    #[test]
    fn the_wallpaper_goes_to_the_main_window_only() {
        let root = std::env::temp_dir().join(format!("glyx-protocol-wall-{}", std::process::id()));
        let state = root.join("state");
        std::fs::create_dir_all(&state).unwrap();
        std::fs::write(state.join("prefs.json"), r#"{"wallpaper":{"file":"wallpaper.png","name":"a.png"}}"#).unwrap();
        let png: &[u8] = b"\x89PNG\r\n\x1a\n....";
        std::fs::write(state.join("wallpaper.png"), png).unwrap();
        std::fs::write(state.join("wallpaper.jpg"), b"\xff\xd8\xff\xe0").unwrap();
        let ok = wallpaper(&root, "main", "wallpaper.png");
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(ok.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert_eq!(ok.body().as_slice(), png);
        // Another window, a file prefs do not name, or prefs itself: nothing.
        assert_eq!(wallpaper(&root, "screen-acme.x", "wallpaper.png").status(), StatusCode::NOT_FOUND);
        assert_eq!(wallpaper(&root, "main", "wallpaper.jpg").status(), StatusCode::NOT_FOUND);
        assert_eq!(wallpaper(&root, "main", "prefs.json").status(), StatusCode::NOT_FOUND);
        // The requests handle sends off the UI thread, checked the same way before any read.
        assert!(is_wallpaper("/_wallpaper/wallpaper.png") && is_wallpaper("_wallpaper/x"));
        assert!(!is_wallpaper("/glyx.rss/index.html") && !is_wallpaper("/_wallpaperx/a.png") && !is_wallpaper("/_sdk/_wallpaper/a"));
        assert_eq!(serve_wallpaper(&root, "main", "/_wallpaper/wallpaper.png").body().as_slice(), png);
        assert_eq!(serve_wallpaper(&root, "main", "/_wallpaper/../state/prefs.json").status(), StatusCode::BAD_REQUEST);
        assert_eq!(serve_wallpaper(&root, "main", "/_wallpaper/a%2f..%2fprefs.json").status(), StatusCode::BAD_REQUEST);
        assert_eq!(serve_wallpaper(&root, "screen-acme.x", "/_wallpaper/wallpaper.png").status(), StatusCode::NOT_FOUND);
        let _ = std::fs::remove_dir_all(&root);
    }
}
