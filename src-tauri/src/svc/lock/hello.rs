//! Windows Hello for an app's lock (mod.rs, vault.rs): a key of the user's own, made once and
//! kept by Windows (`KeyCredentialManager`, named after the plugin under Glyx's secrets root),
//! that signs only once the user shows their face, finger or PIN. Its signature of a fixed
//! challenge is the vault key; a signature at all is the proof a code may be shown.

/// What asks the user for Windows Hello: the system's, or a stand-in in tests.
pub trait Presence: Send + Sync {
    /// Whether Windows Hello is set up on this PC.
    fn available(&self) -> bool;
    /// The signature of `msg` by the key named `name`, made with `create` when there is none yet;
    /// asks the user each time. Err with why when they cancel or Hello cannot.
    fn sign(&self, name: &str, msg: &[u8], create: bool) -> Result<Vec<u8>, String>;
    /// Takes the key away (the lock turned off).
    fn forget(&self, name: &str);
}

pub struct Hello {
    available: std::sync::Mutex<Option<bool>>,
}

impl Hello {
    pub const fn new() -> Self {
        Self { available: std::sync::Mutex::new(None) }
    }
}

#[cfg(windows)]
mod win {
    use windows::core::{HSTRING, w};
    use windows::Security::Credentials::{KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus};
    use windows::Storage::Streams::{DataReader, DataWriter};
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow};

    pub fn available() -> bool {
        KeyCredentialManager::IsSupportedAsync().and_then(|o| o.join()).unwrap_or(false)
    }

    fn said(s: KeyCredentialStatus) -> String {
        match s {
            KeyCredentialStatus::UserCanceled => "Windows Hello was cancelled".into(),
            KeyCredentialStatus::NotFound => "the Authenticator's Windows Hello key is gone (Windows Hello was set up again?)".into(),
            KeyCredentialStatus::SecurityDeviceLocked => "Windows Hello is locked for now: try again later".into(),
            KeyCredentialStatus::UserPrefersPassword => "Windows Hello was turned down for a password".into(),
            other => format!("Windows Hello could not ({})", other.0),
        }
    }

    /// Windows shows Hello's dialog behind the window of a desktop app now and then: brought to
    /// the front while it is being asked for.
    fn raise_dialog() {
        std::thread::spawn(|| {
            for _ in 0..30 {
                std::thread::sleep(std::time::Duration::from_millis(100));
                // SAFETY: plain window calls with a constant class name; a window not found is no window.
                unsafe {
                    if let Ok(hwnd) = FindWindowW(w!("Credential Dialog Xaml Host"), None) {
                        if !hwnd.is_invalid() {
                            let _ = SetForegroundWindow(hwnd);
                            return;
                        }
                    }
                }
            }
        });
    }

    pub fn sign(name: &str, msg: &[u8], create: bool) -> Result<Vec<u8>, String> {
        let name = HSTRING::from(name);
        let e = |e: windows::core::Error| e.message();
        let opened = KeyCredentialManager::OpenAsync(&name).and_then(|o| o.join()).map_err(e)?;
        let found = match opened.Status().map_err(e)? {
            KeyCredentialStatus::Success => opened,
            KeyCredentialStatus::NotFound if create => {
                raise_dialog();
                let made = KeyCredentialManager::RequestCreateAsync(&name, KeyCredentialCreationOption::FailIfExists).and_then(|o| o.join()).map_err(e)?;
                match made.Status().map_err(e)? {
                    KeyCredentialStatus::Success => made,
                    s => return Err(said(s)),
                }
            }
            s => return Err(said(s)),
        };
        let writer = DataWriter::new().map_err(e)?;
        writer.WriteBytes(msg).map_err(e)?;
        let buf = writer.DetachBuffer().map_err(e)?;
        raise_dialog();
        let signed = found.Credential().map_err(e)?.RequestSignAsync(&buf).and_then(|o| o.join()).map_err(e)?;
        match signed.Status().map_err(e)? {
            KeyCredentialStatus::Success => {}
            s => return Err(said(s)),
        }
        let out = signed.Result().map_err(e)?;
        let mut v = vec![0u8; out.Length().map_err(e)? as usize];
        DataReader::FromBuffer(&out).and_then(|r| r.ReadBytes(&mut v)).map_err(e)?;
        Ok(v)
    }

    pub fn forget(name: &str) {
        let _ = KeyCredentialManager::DeleteAsync(&HSTRING::from(name)).and_then(|o| o.join());
    }
}

impl Presence for Hello {
    #[cfg(windows)]
    fn available(&self) -> bool {
        *self.available.lock().unwrap().get_or_insert_with(win::available)
    }
    #[cfg(not(windows))]
    fn available(&self) -> bool {
        false
    }

    #[cfg(windows)]
    fn sign(&self, name: &str, msg: &[u8], create: bool) -> Result<Vec<u8>, String> {
        if !self.available() {
            return Err("Windows Hello is not set up on this PC: set up a PIN in Windows Settings › Accounts › Sign-in options".into());
        }
        win::sign(name, msg, create)
    }
    #[cfg(not(windows))]
    fn sign(&self, _: &str, _: &[u8], _: bool) -> Result<Vec<u8>, String> {
        Err("Windows Hello is only on Windows".into())
    }

    #[cfg(windows)]
    fn forget(&self, name: &str) {
        win::forget(name)
    }
    #[cfg(not(windows))]
    fn forget(&self, _: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Whether Windows Hello is set up here: run when asked (`cargo test hello_here -- --ignored --nocapture`).
    #[test]
    #[ignore]
    fn hello_here() {
        println!("Windows Hello available: {}", Hello::new().available());
    }
}
