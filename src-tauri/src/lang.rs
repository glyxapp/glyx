//! The language of Windows, for the few words the host shows itself (the tray's menu):
//! Vietnamese when Windows' display language is, else English, as the shell's words
//! (src/i18n.js) and the widgets' (host.locale) follow it.

/// Whether Windows' display language is Vietnamese.
pub fn vietnamese() -> bool {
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
