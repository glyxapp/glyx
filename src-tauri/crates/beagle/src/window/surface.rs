//! One layered window: a premultiplied BGRA DIB pushed with `UpdateLayeredWindow(ULW_ALPHA)`,
//! moved and resized with its layer, click-through unless the brain's `hit_on` (WIN-1/2).
//! Owner: task WINDOW.

use windows::Win32::Foundation::{COLORREF, HWND, POINT, SIZE};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, ShowWindow, UpdateLayeredWindow, GWL_EXSTYLE,
    HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

use super::super::render::canvas::{Canvas, DevRect};
use super::SURFACE_CLASS;

/// The DIB a surface draws into, selected into its own memory DC.
struct Dib {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u32,
    w: i32,
    h: i32,
}

impl Dib {
    fn new(w: i32, h: i32) -> Option<Dib> {
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: a memory DC and a top-down 32 bpp section owned by the returned value.
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return None;
            }
            let mut bits = std::ptr::null_mut();
            match CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bmp) if !bits.is_null() => {
                    let old = SelectObject(dc, bmp.into());
                    Some(Dib { dc, bmp, old, bits: bits as *mut u32, w, h })
                }
                Ok(bmp) => {
                    let _ = DeleteObject(bmp.into());
                    let _ = DeleteDC(dc);
                    None
                }
                Err(e) => {
                    log::warn!("beagle: CreateDIBSection {w} x {h}: {e}");
                    let _ = DeleteDC(dc);
                    None
                }
            }
        }
    }

    fn pixels(&mut self) -> &mut [u32] {
        // SAFETY: the section holds exactly w * h 32-bit pixels and lives as long as self.
        unsafe { std::slice::from_raw_parts_mut(self.bits, (self.w * self.h) as usize) }
    }
}

impl Drop for Dib {
    fn drop(&mut self) {
        // SAFETY: undoes Dib::new.
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bmp.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

/// A surface: `WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE`, `WS_POPUP`.
pub struct Surface {
    hwnd: HWND,
    dib: Option<Dib>,
    /// Top-left in physical screen px, as last pushed.
    pos: (i32, i32),
    shown: bool,
    /// `WS_EX_TRANSPARENT` as last set.
    through: bool,
}

impl Surface {
    /// Creates the (hidden) window of the class registered by `window::spawn`. It starts
    /// click-through.
    pub fn new() -> Result<Surface, String> {
        let ex = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT;
        // SAFETY: the class is registered on this thread before any surface is made.
        let hwnd = unsafe {
            let module = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
            CreateWindowExW(ex, SURFACE_CLASS, SURFACE_CLASS, WS_POPUP, 0, 0, 1, 1, None, None, Some(module.into()), None)
        }
        .map_err(|e| format!("CreateWindowExW (surface): {e}"))?;
        Ok(Surface { hwnd, dib: None, pos: (0, 0), shown: false, through: true })
    }

    pub fn shown(&self) -> bool {
        self.shown
    }

    /// The last pushed pixels, position and size while shown (the `Config::dump` test hook).
    pub fn snap(&self, name: &'static str) -> Option<super::dump::Snap<'_>> {
        let d = self.dib.as_ref().filter(|_| self.shown)?;
        // SAFETY: the section holds exactly w * h 32-bit pixels and lives as long as self.
        let px = unsafe { std::slice::from_raw_parts(d.bits, (d.w * d.h) as usize) };
        Some(super::dump::Snap { name, pos: self.pos, w: d.w as usize, h: d.h as usize, px })
    }

    /// Sizes the DIB to `rect` (monitor device px), lets `draw` fill it, and pushes it at
    /// `monitor origin + rect` (physical screen px). Shows the window if hidden.
    pub fn present(&mut self, rect: DevRect, origin: (i32, i32), dpr: f64, draw: &mut dyn FnMut(&mut Canvas)) {
        let (w, h) = (rect.w.max(1), rect.h.max(1));
        if self.dib.as_ref().is_none_or(|d| d.w != w || d.h != h) {
            self.dib = None;
            self.dib = Dib::new(w, h);
        }
        let Some(dib) = self.dib.as_mut() else { return };
        {
            let mut c = Canvas { px: dib.pixels(), w: w as usize, h: h as usize, org: (rect.x as f64, rect.y as f64), dpr };
            draw(&mut c);
        }
        let pos = POINT { x: origin.0 + rect.x, y: origin.1 + rect.y };
        let size = SIZE { cx: w, cy: h };
        let src = POINT::default();
        let blend =
            BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
        // SAFETY: the DIB is selected into its DC; all pointers are to locals.
        unsafe {
            let _ = GdiFlush();
            if let Err(e) =
                UpdateLayeredWindow(self.hwnd, None, Some(&pos), Some(&size), Some(dib.dc), Some(&src), COLORREF(0), Some(&blend), ULW_ALPHA)
            {
                log::debug!("beagle: UpdateLayeredWindow: {e}");
                return;
            }
            self.pos = (pos.x, pos.y);
            if !self.shown {
                let _ = ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
                self.shown = true;
            }
        }
    }

    /// Moves without redrawing (the picture signature did not change).
    pub fn move_to(&mut self, rect: DevRect, origin: (i32, i32)) {
        let pos = (origin.0 + rect.x, origin.1 + rect.y);
        if pos == self.pos {
            return;
        }
        // SAFETY: a window this surface owns.
        unsafe {
            let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE;
            if SetWindowPos(self.hwnd, None, pos.0, pos.1, 0, 0, flags).is_ok() {
                self.pos = pos;
            }
        }
    }

    pub fn hide(&mut self) {
        if self.shown {
            // SAFETY: a window this surface owns.
            unsafe {
                let _ = ShowWindow(self.hwnd, SW_HIDE);
            }
            self.shown = false;
        }
    }

    /// Puts the window at the top of the topmost band (call bottom layer first).
    pub fn raise(&self) {
        if self.shown {
            // SAFETY: a window this surface owns.
            unsafe {
                let _ = SetWindowPos(self.hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }

    /// `WS_EX_TRANSPARENT` on (click-through) or off.
    pub fn set_click_through(&mut self, on: bool) {
        if on == self.through {
            return;
        }
        // SAFETY: a window this surface owns; only the transparent bit changes.
        unsafe {
            let ex = GetWindowLongPtrW(self.hwnd, GWL_EXSTYLE);
            let bit = WS_EX_TRANSPARENT.0 as isize;
            SetWindowLongPtrW(self.hwnd, GWL_EXSTYLE, if on { ex | bit } else { ex & !bit });
        }
        self.through = on;
    }
}

impl Drop for Surface {
    /// Must run with no `Brain` borrow held: `DestroyWindow` sends messages to the window proc.
    fn drop(&mut self) {
        self.dib = None;
        // SAFETY: a window this surface owns, destroyed on its own thread.
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}
