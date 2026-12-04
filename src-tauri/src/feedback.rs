//! Send feedback: opens glyx.org/feedback/ in the browser, from the tray or Settings › About.
//! The page offers an anonymous form (no account), email and GitHub. The address is fixed here,
//! so the shell cannot open any other page through this command; what it adds is only the
//! version of Glyx and the language of the menus, which the page shows and lets the user leave out.

use tauri::{AppHandle, Runtime};
use tauri_plugin_opener::OpenerExt as _;

/// The feedback page on glyx.org.
pub const PAGE: &str = "https://glyx.org/feedback/";

/// What the user came to say, when the button that opened the page already knows it.
const KINDS: [&str; 3] = ["bug", "idea", "question"];

/// The page's address with this version of Glyx, the language and, when known, the kind.
pub fn url(version: &str, vietnamese: bool, kind: Option<&str>) -> String {
    let mut out = format!("{PAGE}?from=app&v={version}&lang={}", if vietnamese { "vi" } else { "en" });
    if let Some(k) = kind.filter(|k| KINDS.contains(k)) {
        out.push_str("&kind=");
        out.push_str(k);
    }
    out
}

/// Opens the page in the default browser.
pub fn open<R: Runtime>(app: &AppHandle<R>, kind: Option<&str>) {
    let _ = app.opener().open_url(url(env!("CARGO_PKG_VERSION"), crate::lang::vietnamese(), kind), None::<&str>);
}

/// Settings › About › Send feedback.
#[tauri::command(async)]
pub fn feedback_open(app: AppHandle, kind: Option<String>) {
    open(&app, kind.as_deref());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_gets_the_version_and_language_only() {
        assert_eq!(url("1.0.0", false, None), "https://glyx.org/feedback/?from=app&v=1.0.0&lang=en");
        assert_eq!(url("1.2.3", true, Some("bug")), "https://glyx.org/feedback/?from=app&v=1.2.3&lang=vi&kind=bug");
    }

    #[test]
    fn an_unknown_kind_is_left_out() {
        assert_eq!(url("1.0.0", false, Some("x&y=z")), "https://glyx.org/feedback/?from=app&v=1.0.0&lang=en");
    }
}
