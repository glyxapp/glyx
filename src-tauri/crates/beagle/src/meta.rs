//! `beagle.json` (written by research/native/stage_native.py; format in its docstring): everything
//! the brain and the renderer read about the sheets, except pixels (assets.rs). FROZEN.
//! Units: source px of the 384 x 343 cell unless noted; atlas px = source px * `scale` (0.4).

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Anim {
    // `sheet` is not read: every staged anim plays its own sheet (clips.md CLIPS-5).
    pub seq: Vec<usize>,
    #[serde(rename = "loop", default)]
    pub looped: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SheetMeta {
    /// Atlas PNG, relative to the assets folder.
    pub atlas: String,
    pub fps: Option<f64>,
    pub anchor: Option<[f64; 2]>,
    /// Per frame `[x0, y0, x1, y1]`, source px.
    pub bbox: Vec<[f64; 4]>,
    /// Per frame `[ax, ay, aw, ah, ox, oy]`: rect in the atlas (atlas px) and where its top-left
    /// sits in the cell (source px). draw.md DRAW-7.
    pub frames: Vec<[f64; 6]>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TailMeta {
    pub image: String,
    pub at: [f64; 2],
    pub pivot: [f64; 2],
    pub on: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BlinkMeta {
    pub image: String,
    /// `[x, y, w, h]` source px.
    pub rect: [f64; 4],
    /// Sheet -> per frame `[dx, dy, err]` (err is diagnostic only, DRAW-21).
    pub at: HashMap<String, Vec<[f64; 3]>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PropMeta {
    pub image: String,
    /// Drawn width in px at pet scale 0.6 (the page's `PROPS[kind].w`).
    pub w: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Meta {
    /// Atlas px per source px (0.4).
    pub scale: f64,
    pub canvas: [f64; 2],
    pub anchor: [f64; 2],
    pub fps: f64,
    pub anims: HashMap<String, Anim>,
    #[serde(default)]
    pub ramp: HashMap<String, Vec<f64>>,
    #[serde(default)]
    pub sway: HashMap<String, Vec<f64>>,
    #[serde(default)]
    pub mouth: HashMap<String, Vec<[f64; 2]>>,
    pub sheets: HashMap<String, SheetMeta>,
    #[serde(default)]
    pub props: HashMap<String, PropMeta>,
    pub tail: TailMeta,
    pub blink: BlinkMeta,
}

impl Meta {
    /// Reads `<dir>/beagle.json`.
    pub fn load(dir: &Path) -> Result<Meta, String> {
        let p = dir.join("beagle.json");
        let text = std::fs::read_to_string(&p).map_err(|e| format!("{}: {e}", p.display()))?;
        Meta::parse(&text)
    }

    pub fn parse(json: &str) -> Result<Meta, String> {
        serde_json::from_str(json).map_err(|e| format!("beagle.json: {e}"))
    }

    /// `S.sheets.X` is present.
    pub fn has_sheet(&self, sheet: &str) -> bool {
        self.sheets.contains_key(sheet)
    }

    /// `S.anims[name]` (None: the page skips the item, CLIPS-30.1).
    pub fn anim(&self, name: &str) -> Option<&Anim> {
        self.anims.get(name)
    }

    /// The anim's sequence, or empty.
    pub fn seq(&self, name: &str) -> &[usize] {
        self.anims.get(name).map(|a| a.seq.as_slice()).unwrap_or(&[])
    }

    /// `fps(sheet) = sheets[sheet].fps ?? fps` (CLIPS-5).
    pub fn fps(&self, sheet: &str) -> f64 {
        self.sheets.get(sheet).and_then(|s| s.fps).unwrap_or(self.fps)
    }

    /// The sheet's own anchor or the global one (DRAW-6).
    pub fn anchor_of(&self, sheet: &str) -> [f64; 2] {
        self.sheets.get(sheet).and_then(|s| s.anchor).unwrap_or(self.anchor)
    }

    pub fn frame(&self, sheet: &str, i: usize) -> Option<[f64; 6]> {
        self.sheets.get(sheet).and_then(|s| s.frames.get(i)).copied()
    }

    /// `mouth[sheet][i]` (source px from the sheet's anchor, x forward, y up negative), toys.md HOLD-6.
    pub fn mouth_at(&self, sheet: &str, i: usize) -> Option<[f64; 2]> {
        self.mouth.get(sheet).and_then(|m| m.get(i)).copied()
    }

    /// `S.ramp[sheet]` (look clips' per-frame progress 0..1), LOOK-12.
    pub fn ramp(&self, sheet: &str) -> &[f64] {
        self.ramp.get(sheet).map(|r| r.as_slice()).unwrap_or(&[])
    }

    /// `S.sway[name]` (carry: 18 leg offsets), CAR-16.
    pub fn sway(&self, name: &str) -> &[f64] {
        self.sway.get(name).map(|r| r.as_slice()).unwrap_or(&[])
    }

    /// The sheet has its tail cut out (look sheets): the separate tail is drawn (DRAW-16).
    pub fn tail_on(&self, sheet: &str) -> bool {
        self.tail.on.iter().any(|s| s == sheet)
    }

    /// `blink.at[sheet][i]` as `(dx, dy)` (DRAW-20/21).
    pub fn blink_at(&self, sheet: &str, i: usize) -> Option<(f64, f64)> {
        self.blink.at.get(sheet).and_then(|v| v.get(i)).map(|t| (t[0], t[1]))
    }

    /// `hangOf()` in world px for `scale` (DRAW-10, CAR): the hand holds the body 30 % down the
    /// first carry frame's box, always against the global anchor y. 56.775 px at scale 0.25.
    pub fn hang(&self, scale: f64) -> f64 {
        let b = self.sheets.get("carry").and_then(|s| s.bbox.first()).copied().unwrap_or([71.0, 10.0, 314.0, 343.0]);
        (self.anchor[1] - (b[1] + (b[3] - b[1]) * 0.3)) * scale
    }

    /// `PROPS[kind].w` (px at scale 0.6); ball 46, letter 64.
    pub fn prop_w(&self, key: &str) -> f64 {
        self.props.get(key).map(|p| p.w).unwrap_or(match key {
            "ball" => 46.0,
            _ => 64.0,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hang_matches_spec() {
        let m = Meta::parse(include_str!("../../testdata/beagle/beagle.json")).unwrap();
        assert!((m.hang(0.25) - 56.775).abs() < 1e-9);
        assert_eq!(m.fps("wag"), 16.0);
        assert_eq!(m.anchor_of("run"), [205.0, 337.0]);
    }
}
