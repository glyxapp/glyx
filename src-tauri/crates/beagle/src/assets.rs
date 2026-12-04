//! Pixels: WIC decode of the atlases, tail, blink and props to premultiplied BGRA, prefiltering for
//! the desktop scale (draw.md DRAW-30, TOY-3), and app icons (toys.md NOTE-16). Owner: task RENDER.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use base64::engine::DecodePaddingMode;
use base64::Engine;
use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory, WICBitmapDitherTypeNone,
    WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};

use super::meta::Meta;
use super::render::canvas::Image;

/// Everything the renderer draws from, decoded once on the pet's thread.
pub struct Assets {
    pub meta: Arc<Meta>,
    /// By sheet name, the atlas as staged (0.4 atlas px per source px).
    pub sheets: HashMap<String, Image>,
    pub tail: Image,
    pub blink: Image,
    /// By kind key ("ball", "letter").
    pub props: HashMap<String, Image>,
    /// `props/paw.png` (48 x 48) when staged, else None (NOTE-15 fallback).
    pub paw: Option<Image>,
}

/// Decoded images larger than this (either side) are refused: a corrupt header must not allocate GBs.
const MAX_SIDE: u32 = 16384;
/// App icons (NOTE-16) larger than this are refused.
const MAX_ICON: usize = 1024;

/// Reads `<dir>/beagle.json` and decodes every image it names (COM is initialised on this thread
/// if needed). Errors name the file.
pub fn load(dir: &Path) -> Result<Assets, String> {
    let meta = Meta::load(dir)?;
    com_init()?;
    let f = factory()?;
    let read = |rel: &str| -> Result<Image, String> {
        let p = dir.join(rel);
        let bytes = std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))?;
        decode_with(&f, &bytes).map_err(|e| format!("{}: {e}", p.display()))
    };
    let mut sheets = HashMap::new();
    for (name, sh) in &meta.sheets {
        sheets.insert(name.clone(), read(&sh.atlas)?);
    }
    let tail = read(&meta.tail.image)?;
    let blink = read(&meta.blink.image)?;
    let mut props = HashMap::new();
    for (key, p) in &meta.props {
        if key != "paw" {
            props.insert(key.clone(), read(&p.image)?);
        }
    }
    // The note's paw (NOTE-15): optional, staged as the page's 48 x 43 crop (x2).
    let paw_rel = meta.props.get("paw").map(|p| p.image.as_str()).unwrap_or("props/paw.png");
    let paw = if dir.join(paw_rel).is_file() {
        match read(paw_rel) {
            Ok(img) => Some(paw_canvas(&img)),
            Err(e) => {
                log::warn!("beagle: paw icon not used: {e}");
                None
            }
        }
    } else {
        None
    };
    Ok(Assets { meta: Arc::new(meta), sheets, tail, blink, props, paw })
}

/// The page's `pawImg()` canvas (NOTE-15): the crop sits at `(0, 2, 48, 43)` in a 48 x 48 square,
/// so the paw is drawn into a square icon box without stretching. stage_native.py stages the bare
/// 48 x 43 crop (x2, 96 x 86): pad it to a square with the same 2/48 top margin. A paw staged as
/// the square canvas itself (as NOTE-15 words it) is used as is.
fn paw_canvas(img: &Image) -> Image {
    if img.h >= img.w {
        return img.clone();
    }
    let side = img.w;
    let top = ((side as f64) * 2.0 / 48.0).round() as usize;
    let h = side.max(top + img.h);
    let mut out = Image::new(side, h);
    for y in 0..img.h {
        out.px[(y + top) * side..(y + top) * side + img.w].copy_from_slice(&img.px[y * img.w..(y + 1) * img.w]);
    }
    out
}

/// `CoInitializeEx(APARTMENTTHREADED)`; S_FALSE (already) and RPC_E_CHANGED_MODE (an MTA thread,
/// WIC works there too) are fine.
fn com_init() -> Result<(), String> {
    // SAFETY: plain COM initialisation of the calling thread; balanced by the thread's end.
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if hr.is_ok() || hr == RPC_E_CHANGED_MODE {
        Ok(())
    } else {
        Err(format!("CoInitializeEx: {hr:?}"))
    }
}

/// The WIC factory; initialises COM on this thread when that is what was missing.
fn factory() -> Result<IWICImagingFactory, String> {
    // SAFETY: CoCreateInstance with a valid CLSID; the result is an owned COM pointer.
    let make = || unsafe { CoCreateInstance::<_, IWICImagingFactory>(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) };
    match make() {
        Ok(f) => Ok(f),
        Err(_) => {
            com_init()?;
            make().map_err(|e| format!("WIC factory: {e}"))
        }
    }
}

fn decode_with(f: &IWICImagingFactory, bytes: &[u8]) -> Result<Image, String> {
    let e = |what: &str, err: windows::core::Error| format!("{what}: {err}");
    // SAFETY: WIC calls on live COM objects; `bytes` outlives the stream (everything is copied out
    // by CopyPixels before returning) and the pixel buffer is exactly `stride * h` bytes.
    unsafe {
        let stream = f.CreateStream().map_err(|x| e("CreateStream", x))?;
        stream.InitializeFromMemory(bytes).map_err(|x| e("stream", x))?;
        let decoder = f
            .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
            .map_err(|x| e("decoder", x))?;
        let frame = decoder.GetFrame(0).map_err(|x| e("frame", x))?;
        let conv = f.CreateFormatConverter().map_err(|x| e("converter", x))?;
        conv.Initialize(&frame, &GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, None, 0.0, WICBitmapPaletteTypeCustom)
            .map_err(|x| e("convert", x))?;
        let (mut w, mut h) = (0u32, 0u32);
        conv.GetSize(&mut w, &mut h).map_err(|x| e("size", x))?;
        if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE {
            return Err(format!("bad image size {w} x {h}"));
        }
        let mut buf = vec![0u8; w as usize * h as usize * 4];
        conv.CopyPixels(std::ptr::null(), w * 4, &mut buf).map_err(|x| e("CopyPixels", x))?;
        let px = buf.as_chunks::<4>().0.iter().map(|c| u32::from_le_bytes(*c)).collect();
        Ok(Image { w: w as usize, h: h as usize, px })
    }
}

/// PNG (or any WIC format) bytes -> premultiplied BGRA.
pub fn decode_image(bytes: &[u8]) -> Result<Image, String> {
    decode_with(&factory()?, bytes)
}

/// Base64 with or without padding, whitespace trimmed.
fn b64(s: &str) -> Option<Vec<u8>> {
    let cfg = GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent);
    GeneralPurpose::new(&base64::alphabet::STANDARD, cfg).decode(s.trim()).ok()
}

/// `appIcon` decoding (NOTE-16): `"rgba;W;H;<base64>"` (straight RGBA, premultiply) or a
/// `data:image/...;base64,` URL. None on any failure.
pub fn decode_icon(s: &str) -> Option<Image> {
    if let Some(rest) = s.strip_prefix("rgba;") {
        let mut it = rest.splitn(3, ';');
        let w: usize = it.next()?.trim().parse().ok()?;
        let h: usize = it.next()?.trim().parse().ok()?;
        let data = b64(it.next()?)?;
        if w == 0 || h == 0 || w > MAX_ICON || h > MAX_ICON || data.len() != w * h * 4 {
            return None;
        }
        let pm = |v: u8, a: u8| (v as u32 * a as u32 + 127) / 255;
        let px = data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| (c[3] as u32) << 24 | pm(c[0], c[3]) << 16 | pm(c[1], c[3]) << 8 | pm(c[2], c[3]))
            .collect();
        return Some(Image { w, h, px });
    }
    if s.starts_with("data:image/") {
        let (head, data) = s.split_once(',')?;
        if !head.ends_with(";base64") {
            return None;
        }
        return decode_image(&b64(data)?).ok();
    }
    None
}

/// Box-filter taps of one axis: each output texel averages the input span it covers.
fn taps(n_in: usize, n_out: usize) -> Vec<(usize, Vec<f32>)> {
    let f = n_in as f64 / n_out as f64;
    (0..n_out)
        .map(|o| {
            let a = o as f64 * f;
            let b = ((o + 1) as f64 * f).min(n_in as f64);
            let i0 = a.floor() as usize;
            let i1 = (b.ceil() as usize).min(n_in).max(i0 + 1);
            let w = (i0..i1).map(|i| ((b.min(i as f64 + 1.0) - a.max(i as f64)).max(0.0) / f) as f32).collect();
            (i0, w)
        })
        .collect()
}

/// The output size of `downscale(img, k)` on one axis.
pub fn scaled_len(n: usize, k: f64) -> usize {
    ((n as f64 * k).round() as usize).max(1)
}

/// Area (box / Lanczos) downscale by `k` (0 < k <= 1) for the prefilter of DRAW-30. The result is
/// `scaled_len(w, k) x scaled_len(h, k)`: the true per-axis factors are `out.w / w`, `out.h / h`.
pub fn downscale(img: &Image, k: f64) -> Image {
    if !(k > 0.0 && k < 1.0) || img.w == 0 || img.h == 0 {
        return img.clone();
    }
    let (ow, oh) = (scaled_len(img.w, k), scaled_len(img.h, k));
    let tx = taps(img.w, ow);
    let ty = taps(img.h, oh);
    let ch = |p: u32, c: u32| ((p >> (8 * c)) & 255) as f32;
    // Horizontal pass into f32 rows.
    let mut tmp = vec![[0f32; 4]; ow * img.h];
    for y in 0..img.h {
        let row = &img.px[y * img.w..(y + 1) * img.w];
        for (x, (i0, ws)) in tx.iter().enumerate() {
            let mut acc = [0f32; 4];
            for (d, wt) in ws.iter().enumerate() {
                let p = row[i0 + d];
                if p != 0 {
                    for (c, a) in acc.iter_mut().enumerate() {
                        *a += ch(p, c as u32) * wt;
                    }
                }
            }
            tmp[y * ow + x] = acc;
        }
    }
    // Vertical pass.
    let mut out = Image::new(ow, oh);
    for (y, (j0, ws)) in ty.iter().enumerate() {
        for x in 0..ow {
            let mut acc = [0f32; 4];
            for (d, wt) in ws.iter().enumerate() {
                let s = tmp[(j0 + d) * ow + x];
                for c in 0..4 {
                    acc[c] += s[c] * wt;
                }
            }
            let q = |v: f32| (v + 0.5).clamp(0.0, 255.0) as u32;
            let a = q(acc[3]);
            // Premultiplied: a colour channel never exceeds alpha.
            out.px[y * ow + x] = a << 24 | q(acc[2]).min(a) << 16 | q(acc[1]).min(a) << 8 | q(acc[0]).min(a);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2 x 1 RGBA PNG: (255, 0, 0, 128), (0, 0, 255, 255).
    const PNG: [u8; 74] = [
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0, 244, 34, 127,
        138, 0, 0, 0, 17, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 208, 192, 192, 240, 255, 63, 0, 13, 126, 3, 126,
        234, 30, 23, 33, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ];

    #[test]
    fn decodes_png_premultiplied() {
        let img = decode_image(&PNG).unwrap();
        assert_eq!((img.w, img.h), (2, 1));
        assert_eq!(img.px, vec![0x8080_0000, 0xFF00_00FF]);
        assert!(decode_image(b"not a png").is_err());
    }

    #[test]
    fn decodes_icons() {
        let img = decode_icon("rgba;2;1;/wAAgAAA//8=").unwrap();
        assert_eq!(img.px, vec![0x8080_0000, 0xFF00_00FF]);
        assert!(decode_icon("rgba;3;1;/wAAgAAA//8=").is_none());
        assert!(decode_icon("rgba;x;1;/wAAgAAA//8=").is_none());
        let url = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DQwMDw/z8ADX4DfuoeFyEAAAAASUVORK5CYII=";
        assert_eq!(decode_icon(url).unwrap().px, vec![0x8080_0000, 0xFF00_00FF]);
        assert!(decode_icon("data:image/svg+xml,<svg/>").is_none());
        assert!(decode_icon("https://x/y.png").is_none());
    }

    #[test]
    fn downscale_keeps_area() {
        let mut img = Image::new(10, 4);
        img.px[0] = 0xFFFF_FFFF;
        img.px[1] = 0xFFFF_FFFF;
        let out = downscale(&img, 0.5);
        assert_eq!((out.w, out.h), (5, 2));
        // 2 opaque texels over a 2x2 box: half alpha in the first output texel.
        assert_eq!(out.px[0] >> 24, 128);
        assert_eq!(out.px[1], 0);
        let full = downscale(&Image { w: 7, h: 3, px: vec![0xFF10_2030; 21] }, 0.625);
        assert_eq!((full.w, full.h), (4, 2));
        assert!(full.px.iter().all(|&p| p == 0xFF10_2030), "{:x?}", full.px);
        assert_eq!(downscale(&img, 1.0), img);
    }

    #[test]
    fn paw_is_padded_square() {
        let img = Image { w: 96, h: 86, px: vec![0xFFFF_FFFF; 96 * 86] };
        let p = paw_canvas(&img);
        assert_eq!((p.w, p.h), (96, 96));
        assert_eq!(p.px[3 * 96], 0);
        assert_eq!(p.px[4 * 96], 0xFFFF_FFFF);
        assert_eq!(p.px[89 * 96], 0xFFFF_FFFF);
        assert_eq!(p.px[90 * 96], 0);
        // The crop's aspect is kept: 96 x 86 opaque rows in a 96 x 96 square (not stretched).
        assert_eq!(p.px.iter().filter(|&&v| v != 0).count(), 96 * 86);
        // Already the square canvas: unchanged.
        assert_eq!(paw_canvas(&p), p);
    }

    /// The staged assets, when present on this machine (research/native/out of the beage-pet repo).
    #[test]
    fn loads_staged_assets_when_present() {
        let Some(dir) = std::env::var_os("GLYX_BEAGLE_DIR") else { return };
        let a = load(Path::new(&dir)).unwrap();
        assert_eq!(a.sheets.len(), a.meta.sheets.len());
        assert_eq!((a.tail.w, a.tail.h), (30, 37));
        assert!(a.props.contains_key("ball") && a.props.contains_key("letter"));
    }
}
