//! The language of Windows, for the few words the host shows itself (the tray's menu):
//! Vietnamese when Windows' display language is, else English, as the shell's words
//! (src/i18n.js) and the widgets' (host.locale) follow it.

/// Whether Windows' display language is Vietnamese. Dev builds take `GLYX_LANG` (`vi`, `en`)
/// over it, so Glyx in Vietnamese can be tried on an English Windows (with WebView2's `--lang=vi`
/// for the shell, as tools that capture screenshots set them).
pub fn vietnamese() -> bool {
    if let Some(l) = std::env::var("GLYX_LANG").ok().filter(|l| cfg!(debug_assertions) && !l.is_empty()) {
        return l.starts_with("vi");
    }
    // LANG_VIETNAMESE, the primary language of the user's display language.
    #[cfg(windows)]
    {
        // SAFETY: takes nothing and only reads the user's setting; it cannot fail.
        let id = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
        id & 0x3ff == 0x2a
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// `en`, or `vi` when Windows speaks Vietnamese.
pub fn say<'a>(en: &'a str, vi: &'a str) -> &'a str {
    if vietnamese() {
        vi
    } else {
        en
    }
}
