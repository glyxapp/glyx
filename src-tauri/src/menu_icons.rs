//! Icons of the native menus: the tray's (window.rs) and a pill's (overlay). `tools/menu-icons.mjs`
//! draws them from the sprite in src/index.html, the drawings of the shell's own menus, as raw
//! 32×32 RGBA, each in a colour that reads on a light menu and a dark one: which theme a menu
//! takes is Windows' and muda's to choose.

/// Width and height of each icon, in pixels.
pub const SIZE: u32 = 32;

macro_rules! icons {
    ($($name:literal),* $(,)?) => {
        /// The pixels of icon `name`; None for a name tools/menu-icons.mjs does not draw.
        pub fn rgba(name: &str) -> Option<&'static [u8]> {
            match name {
                $($name => Some(include_bytes!(concat!("../icons/menu/", $name, ".rgba"))),)*
                _ => None,
            }
        }

        #[cfg(test)]
        const NAMES: &[&str] = &[$($name),*];
    };
}

icons!("eye", "eye-off", "pointer", "pill", "file", "folder", "download", "power", "refresh", "edit", "paw", "chat");

#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{SetMenuItemInfoW, HMENU, MENUITEMINFOW, MIIM_BITMAP};

/// Puts icons on the items of a plain Win32 menu (a pill's), each (item id, icon name), at `size`
/// px. The bitmaps go to `free` once the menu is destroyed.
#[cfg(windows)]
pub unsafe fn attach(menu: HMENU, items: &[(usize, &str)], size: i32) -> Vec<HBITMAP> {
    items
        .iter()
        .filter_map(|&(id, name)| {
            // SAFETY: as `bitmap`'s; the menu handle is the caller's, alive through this call.
            let bmp = unsafe { bitmap(size, name) }?;
            let info = MENUITEMINFOW { cbSize: size_of::<MENUITEMINFOW>() as u32, fMask: MIIM_BITMAP, hbmpItem: bmp, ..Default::default() };
            // SAFETY: `info` lives through the call and names only the bitmap field it sets.
            let _ = unsafe { SetMenuItemInfoW(menu, id as u32, false, &info) };
            Some(bmp)
        })
        .collect()
}

/// Deletes the bitmaps `attach` made.
#[cfg(windows)]
pub fn free(bitmaps: Vec<HBITMAP>) {
    for bmp in bitmaps {
        // SAFETY: each is a bitmap of ours that no menu uses any more.
        let _ = unsafe { DeleteObject(bmp.into()) };
    }
}

/// Icon `name` as a `size`×`size` bitmap for a menu item: averaged down
/// from the 32px drawing, in premultiplied BGRA as Windows draws a menu bitmap with alpha.
pub unsafe fn bitmap(size: i32, name: &str) -> Option<HBITMAP> {
    let src = rgba(name)?;
    let s = crate::menu_icons::SIZE as usize;
    let n = (size as usize).clamp(8, s);
    let mut px = vec![0u8; n * n * 4];
    for y in 0..n {
        for x in 0..n {
            let (x0, x1, y0, y1) = (x * s / n, ((x + 1) * s).div_ceil(n), y * s / n, ((y + 1) * s).div_ceil(n));
            let (mut acc, mut cells) = ([0u32; 4], 0u32);
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let p = &src[(sy * s + sx) * 4..][..4];
                    let a = u32::from(p[3]);
                    // Premultiplied as it is summed, so a transparent edge does not darken it.
                    acc = [acc[0] + u32::from(p[2]) * a / 255, acc[1] + u32::from(p[1]) * a / 255, acc[2] + u32::from(p[0]) * a / 255, acc[3] + a];
                    cells += 1;
                }
            }
            let o = &mut px[(y * n + x) * 4..][..4];
            for (o, v) in o.iter_mut().zip(acc) {
                *o = (v / cells.max(1)) as u8;
            }
        }
    }
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: n as i32,
            biHeight: -(n as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    // SAFETY: a top-down 32bpp section of n×n pixels, filled with exactly n×n×4 bytes.
    let bmp = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
    std::ptr::copy_nonoverlapping(px.as_ptr(), bits.cast::<u8>(), px.len());
    Some(bmp)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_icon_is_32_by_32_rgba() {
        for name in NAMES {
            let px = rgba(name).unwrap();
            assert_eq!(px.len(), (SIZE * SIZE * 4) as usize, "{name}");
            assert!(px.chunks(4).any(|p| p[3] > 0), "{name} is drawn");
        }
        assert!(rgba("nope").is_none());
    }
}
