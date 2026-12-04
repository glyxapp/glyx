//! Text to the clipboard (docs/widget-architecture.md §13.2e): Copy in a widget's item menu and
//! host.clipboard.write. Written here rather than by the web page, which may only write while
//! it has the focus, and after a click in a widget's frame the dashboard's page does not.

#[cfg(windows)]
pub fn write_text(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: the clipboard is opened before it is changed and closed on every path after that.
    // The memory is allocated for exactly `wide.len()` UTF-16 units, locked to a pointer checked
    // for null, filled with that many units from a buffer it cannot overlap, and unlocked; it is
    // freed here unless SetClipboardData took it, after which the clipboard owns it.
    unsafe {
        // Another app may hold the clipboard for a moment.
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !opened {
            return Err("the clipboard is busy".into());
        }
        let result = (|| {
            EmptyClipboard().map_err(|e| e.to_string())?;
            let mem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2).map_err(|e| e.to_string())?;
            let dst = GlobalLock(mem) as *mut u16;
            if dst.is_null() {
                let _ = GlobalFree(Some(mem));
                return Err("cannot lock memory".to_string());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
            let _ = GlobalUnlock(mem);
            // The clipboard owns the memory once this succeeds.
            if let Err(e) = SetClipboardData(CF_UNICODETEXT.0 as u32, Some(HANDLE(mem.0))) {
                let _ = GlobalFree(Some(mem));
                return Err(e.to_string());
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
pub fn write_text(_text: &str) -> Result<(), String> {
    Err("copying is only built for Windows".into())
}

/// The picture on the clipboard (a screenshot, an image copied from a browser) as grey pixels
/// (w, h, one byte a pixel, rows top first), for reading a QR code in it (svc/otp.rs). None when
/// there is no picture, or one of a kind not read here (fewer than 24 bits a pixel).
#[cfg(windows)]
pub fn read_image_grey() -> Option<(usize, usize, Vec<u8>)> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows::Win32::System::Ole::CF_DIB;

    // SAFETY: the clipboard is opened before its data is read and closed on every path after.
    // The handle GetClipboardData gives stays the clipboard's; it is locked to a pointer checked
    // for null and read only within the GlobalSize bytes it has, copied out before it is unlocked.
    unsafe {
        IsClipboardFormatAvailable(CF_DIB.0 as u32).ok()?;
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !opened {
            return None;
        }
        let bytes = (|| {
            let h = GetClipboardData(CF_DIB.0 as u32).ok()?;
            let mem = HGLOBAL(h.0);
            let size = GlobalSize(mem);
            let p = GlobalLock(mem) as *const u8;
            if p.is_null() || size == 0 {
                return None;
            }
            let v = std::slice::from_raw_parts(p, size).to_vec();
            let _ = GlobalUnlock(mem);
            Some(v)
        })();
        let _ = CloseClipboard();
        dib_grey(&bytes?)
    }
}

#[cfg(not(windows))]
pub fn read_image_grey() -> Option<(usize, usize, Vec<u8>)> {
    None
}

/// A packed DIB (BITMAPINFOHEADER or a later one, then the pixels) as grey pixels, top row
/// first: 24 or 32 bits a pixel, plain or with the three masks of BI_BITFIELDS.
pub fn dib_grey(b: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let u32_at = |o: usize| Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?));
    let i32_at = |o: usize| u32_at(o).map(|v| v as i32);
    let header = u32_at(0)? as usize;
    let w = i32_at(4)?;
    let h = i32_at(8)?;
    let bpp = u16::from_le_bytes(b.get(14..16)?.try_into().ok()?);
    let compression = u32_at(16)?;
    if header < 40 || w <= 0 || h == 0 || !(bpp == 24 || bpp == 32) || !(compression == 0 || compression == 3) {
        return None;
    }
    let (w, top_down, rows) = (w as usize, h < 0, h.unsigned_abs() as usize);
    if w > 16384 || rows > 16384 {
        return None;
    }
    // BI_BITFIELDS after a 40-byte header has its three masks after it; a larger header holds them.
    let start = header + if compression == 3 && header == 40 { 12 } else { 0 };
    let px = (bpp / 8) as usize;
    let stride = (w * px).div_ceil(4) * 4;
    if b.len() < start + stride * rows {
        return None;
    }
    let mut out = vec![0u8; w * rows];
    for y in 0..rows {
        let src = if top_down { y } else { rows - 1 - y };
        let row = &b[start + src * stride..start + src * stride + w * px];
        for x in 0..w {
            let p = &row[x * px..x * px + 3];
            out[y * w + x] = ((p[2] as u32 * 77 + p[1] as u32 * 150 + p[0] as u32 * 29) >> 8) as u8;
        }
    }
    Some((w, rows, out))
}

#[cfg(test)]
mod tests {
    use super::dib_grey;

    /// A DIB of `rows` (top first), `bpp` 24 or 32, bottom-up unless `top_down`.
    fn dib(rows: &[&[[u8; 3]]], bpp: u16, top_down: bool, bitfields: bool) -> Vec<u8> {
        let (w, h) = (rows[0].len(), rows.len());
        let mut b = vec![0u8; 40];
        b[0..4].copy_from_slice(&40u32.to_le_bytes());
        b[4..8].copy_from_slice(&(w as i32).to_le_bytes());
        b[8..12].copy_from_slice(&(if top_down { -(h as i32) } else { h as i32 }).to_le_bytes());
        b[12..14].copy_from_slice(&1u16.to_le_bytes());
        b[14..16].copy_from_slice(&bpp.to_le_bytes());
        b[16..20].copy_from_slice(&(if bitfields { 3u32 } else { 0 }).to_le_bytes());
        if bitfields {
            b.extend([0, 0, 0xff, 0, 0, 0xff, 0, 0, 0xff, 0, 0, 0]);
        }
        let order: Vec<usize> = if top_down { (0..h).collect() } else { (0..h).rev().collect() };
        for y in order {
            let mut row = Vec::new();
            for [r, g, bl] in rows[y] {
                row.extend([*bl, *g, *r]);
                if bpp == 32 {
                    row.push(255);
                }
            }
            while row.len() % 4 != 0 {
                row.push(0);
            }
            b.extend(row);
        }
        b
    }

    #[test]
    fn a_copied_picture_reads_as_grey_rows_top_first() {
        let rows: &[&[[u8; 3]]] = &[&[[0, 0, 0], [255, 255, 255], [255, 0, 0]], &[[255, 255, 255], [0, 0, 0], [0, 0, 255]]];
        for (bpp, top_down, bitfields) in [(24, false, false), (32, false, false), (32, true, false), (32, false, true)] {
            let (w, h, g) = dib_grey(&dib(rows, bpp, top_down, bitfields)).unwrap();
            assert_eq!((w, h), (3, 2), "{bpp} {top_down} {bitfields}");
            assert_eq!(g, vec![0, 255, 76, 255, 0, 28], "{bpp} {top_down} {bitfields}");
        }
        assert!(dib_grey(&[0u8; 10]).is_none());
        let mut eight = dib(rows, 24, false, false);
        eight[14] = 8;
        assert!(dib_grey(&eight).is_none(), "8 bits a pixel is not read");
    }
}
