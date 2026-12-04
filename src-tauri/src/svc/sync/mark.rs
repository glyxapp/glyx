//! What a PC is, whatever is installed on it (docs/sync.md §5.7): the id its firmware gives,
//! as Windows notes it (`HKLM\SYSTEM\HardwareConfig\LastConfig`: the same after Windows is
//! installed again on that PC), else the id Windows gave its install (`MachineGuid`). Only ever
//! sent as a group's keyed hash of it (crypto.rs `machine_mark`).

/// This PC's id; None where none can be read.
#[cfg(windows)]
pub fn machine() -> Option<String> {
    read(r"SYSTEM\HardwareConfig", "LastConfig").filter(|s| s.len() > 8).or_else(|| read(r"SOFTWARE\Microsoft\Cryptography", "MachineGuid"))
}

#[cfg(not(windows))]
pub fn machine() -> Option<String> {
    None
}

/// A text value of `HKEY_LOCAL_MACHINE`.
#[cfg(windows)]
fn read(key: &str, name: &str) -> Option<String> {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let mut buf = vec![0u16; 256];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: the value is read into `buf`, whose size in bytes is given with it, and
    // RRF_RT_REG_SZ refuses a value that is not text.
    let err = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, &key, &name, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size)) };
    if err.is_err() {
        return None;
    }
    let len = (size as usize / 2).saturating_sub(1).min(buf.len());
    let text = String::from_utf16_lossy(&buf[..len]).trim().to_string();
    (!text.is_empty()).then_some(text)
}
