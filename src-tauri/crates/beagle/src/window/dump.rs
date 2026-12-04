//! Test hook (`Config::dump`): writes the surfaces' buffers as PNG files at set moments, so that a
//! run nobody can watch (no screen to capture) can still be looked at. Off unless asked for.
//!
//! Moments: every 2 s for the first 40 s of the pet's clock, and once right after a note has
//! finished popping in. Each moment writes `<t>_<layer>.png` per visible layer (straight alpha,
//! the surface's own size) and `<t>_all.png`: every layer composited bottom -> top in desktop px over
//! mid grey, cropped to their union plus a margin, with the floor line (CLIPS-10) in red when it
//! falls inside. Owner: task WINDOW.

use std::io::Write;
use std::path::{Path, PathBuf};

use flate2::write::ZlibEncoder;
use flate2::{Compression, Crc};

/// A shown surface's last pushed pixels and where they sit.
pub struct Snap<'a> {
    pub name: &'static str,
    /// Top-left in physical screen px.
    pub pos: (i32, i32),
    pub w: usize,
    pub h: usize,
    /// Premultiplied BGRA, `0xAARRGGBB`.
    pub px: &'a [u32],
}

/// Period and end of the timed dumps (ms of the pet's clock).
const EVERY_MS: f64 = 2000.0;
const UNTIL_MS: f64 = 40_000.0;
/// Margin around the layers' union in the composite, px.
const MARGIN: i32 = 12;
const GREY: [u8; 3] = [128, 128, 128];

pub struct Dumper {
    dir: PathBuf,
    next: f64,
    /// A note is up and has been dumped once opened.
    note_done: bool,
}

impl Dumper {
    pub fn new(dir: PathBuf) -> Dumper {
        if let Err(e) = std::fs::create_dir_all(&dir) {
            log::warn!("beagle: dump folder {}: {e}", dir.display());
        }
        log::info!("beagle: dumping surfaces to {}", dir.display());
        Dumper { dir, next: EVERY_MS, note_done: false }
    }

    /// Whether this tick is a moment: `note` is None without a note, else whether it is fully open.
    pub fn due(&mut self, now: f64, note: Option<bool>) -> Option<&'static str> {
        match note {
            None => self.note_done = false,
            Some(true) if !self.note_done => {
                self.note_done = true;
                return Some("note");
            }
            Some(_) => {}
        }
        if self.next <= UNTIL_MS && now >= self.next {
            while self.next <= now {
                self.next += EVERY_MS;
            }
            return Some("");
        }
        None
    }

    /// Writes one moment. `floor` is the floor line's screen y, if known.
    pub fn write(&self, now: f64, tag: &str, snaps: &[Snap], floor: Option<i32>) {
        let t = format!("{:05.2}{}{tag}", now / 1000.0, if tag.is_empty() { "" } else { "_" });
        for s in snaps {
            let rgba = straight(s.px);
            self.save(&format!("{t}_{}.png", s.name), s.w, s.h, &rgba);
        }
        if let Some((w, h, rgba)) = composite(snaps, floor) {
            self.save(&format!("{t}_all.png"), w, h, &rgba);
        }
        log::info!("beagle: dumped {t} ({} layers)", snaps.len());
    }

    fn save(&self, name: &str, w: usize, h: usize, rgba: &[u8]) {
        let path = self.dir.join(name);
        if let Err(e) = write_png(&path, w, h, rgba) {
            log::warn!("beagle: dump {}: {e}", path.display());
        }
    }
}

/// Premultiplied `0xAARRGGBB` -> straight RGBA bytes.
fn straight(px: &[u32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(px.len() * 4);
    for &p in px {
        let a = p >> 24;
        let un = |c: u32| (c * 255 + a / 2).checked_div(a).map_or(0, |v| v.min(255) as u8);
        out.extend_from_slice(&[un((p >> 16) & 0xff), un((p >> 8) & 0xff), un(p & 0xff), a as u8]);
    }
    out
}

/// All layers over grey in desktop px, cropped to their union (+ margin); opaque RGBA.
fn composite(snaps: &[Snap], floor: Option<i32>) -> Option<(usize, usize, Vec<u8>)> {
    let first = snaps.first()?;
    let (mut x0, mut y0) = first.pos;
    let (mut x1, mut y1) = (x0 + first.w as i32, y0 + first.h as i32);
    for s in snaps {
        x0 = x0.min(s.pos.0);
        y0 = y0.min(s.pos.1);
        x1 = x1.max(s.pos.0 + s.w as i32);
        y1 = y1.max(s.pos.1 + s.h as i32);
    }
    let (x0, y0, x1, y1) = (x0 - MARGIN, y0 - MARGIN, x1 + MARGIN, y1 + MARGIN);
    let (w, h) = ((x1 - x0) as usize, (y1 - y0) as usize);
    let mut acc: Vec<[f64; 3]> = vec![GREY.map(f64::from); w * h];
    if let Some(fy) = floor.filter(|y| (y0..y1).contains(y)) {
        let row = (fy - y0) as usize * w;
        acc[row..row + w].fill([220.0, 30.0, 30.0]);
    }
    for s in snaps {
        for sy in 0..s.h {
            let row = (s.pos.1 - y0) as usize + sy;
            for sx in 0..s.w {
                let p = s.px[sy * s.w + sx];
                let a = (p >> 24) as f64 / 255.0;
                if a == 0.0 {
                    continue;
                }
                let d = &mut acc[row * w + (s.pos.0 - x0) as usize + sx];
                let src = [(p >> 16) & 0xff, (p >> 8) & 0xff, p & 0xff];
                for c in 0..3 {
                    d[c] = src[c] as f64 + d[c] * (1.0 - a);
                }
            }
        }
    }
    let mut out = Vec::with_capacity(w * h * 4);
    for d in acc {
        out.extend_from_slice(&[d[0].round().min(255.0) as u8, d[1].round().min(255.0) as u8, d[2].round().min(255.0) as u8, 255]);
    }
    Some((w, h, out))
}

/// An 8-bit RGBA PNG (zlib via flate2, no filtering).
fn write_png(path: &Path, w: usize, h: usize, rgba: &[u8]) -> std::io::Result<()> {
    let mut raw = Vec::with_capacity((w * 4 + 1) * h);
    for row in rgba.chunks_exact(w * 4) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    let mut z = ZlibEncoder::new(Vec::new(), Compression::fast());
    z.write_all(&raw)?;
    let idat = z.finish()?;
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&(w as u32).to_be_bytes());
    ihdr.extend_from_slice(&(h as u32).to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    for (kind, data) in [(b"IHDR", &ihdr[..]), (b"IDAT", &idat[..]), (b"IEND", &[][..])] {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut crc = Crc::new();
        crc.update(kind);
        crc.update(data);
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&crc.sum().to_be_bytes());
    }
    std::fs::write(path, out)
}
