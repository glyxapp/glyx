//! Overlay pills (DESIGN.md §13.1): small native windows that float over other apps, one per
//! entry in `label.pills`. They are drawn with GDI into layered windows on one thread of
//! their own, so each costs about as much as a tray icon instead of a second WebView.
//!
//! Click toggles the dashboard, drag moves a pill (snapping to screen edges), right-click
//! opens a menu. Positions and click-through are remembered in `data/overlay.json`.

use std::path::PathBuf;

use crate::config::OverlayCfg;
use crate::label::{Label, Level};

/// How a pill looks: the colours, shape and type of the dashboard's skin (docs/themes.md §2,
/// "Pills"). GDI has no web fonts, so a skin picks the nearest installed face.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Look {
    pub bg: [u8; 3],
    pub fg: [u8; 3],
    pub dim: [u8; 3],
    pub border: [u8; 3],
    /// Bars and sparks at the `ok` level.
    pub accent: [u8; 3],
    pub shape: Shape,
    /// Logical px.
    pub border_w: f64,
    pub font: &'static str,
    /// The background's share of the overlay opacity: under 1 the desktop shows through.
    pub glass: f64,
    /// A highlight along the top edge, as light catching glass.
    pub rim: Option<[u8; 3]>,
    pub deco: Deco,
}

/// What a skin adds around and inside the pill, past its colours.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Deco {
    /// The background runs from `bg` at the top to this at the bottom.
    pub grad: Option<[u8; 3]>,
    pub shadow: Option<Shadow>,
    pub glow: Option<Glow>,
    /// The border runs from `border` on the left to this on the right.
    pub border_to: Option<[u8; 3]>,
    /// A second, thinner ring just inside the border.
    pub double: bool,
    pub pattern: Pattern,
    pub tab: Tab,
    pub marks: Marks,
    /// A soft halo of this colour behind the text, as on a phosphor screen or a neon tube.
    pub ink_glow: Option<[u8; 3]>,
    /// A copy of the outline in this colour, offset up and right: a chromatic glitch.
    pub ghost: Option<[u8; 3]>,
    /// Text in capitals.
    pub upper: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shadow {
    pub color: [u8; 3],
    pub alpha: f64,
    /// Logical px down.
    pub dy: f64,
    /// Logical px of soft edge; under 1 is a hard sticker shadow.
    pub blur: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Glow {
    pub color: [u8; 3],
    pub alpha: f64,
    /// Logical px.
    pub radius: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Pattern {
    #[default]
    None,
    /// Every other line darker, over the text too.
    Scanlines,
    /// Polka dots of this colour.
    Dots([u8; 3]),
    /// Two waves of this colour along the bottom.
    Waves([u8; 3]),
    /// A green-to-violet band of light across the top.
    Aurora,
    /// Glass: a bright sheen over the top half and a faint one along the bottom.
    Sheen,
    /// Brushed metal: faint streaks along each row.
    Brushed,
    /// A warm lamp of this colour glowing from the left, with film grain.
    Lamp([u8; 3]),
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Tab {
    #[default]
    None,
    /// Yellow and black hazard stripes down the left end.
    Hazard,
    /// A slanted block of this colour at the left end.
    Slant([u8; 3]),
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Marks {
    #[default]
    None,
    /// HUD brackets around the four corners, just outside.
    Brackets([u8; 3]),
    /// Two rivets at the right end.
    Rivets([u8; 3]),
    /// A diamond on the border at each end.
    Diamonds([u8; 3]),
    /// An ivy vine along the top that hangs down both ends, with daisies (`assets/pill/ivy-*.png`).
    Vine,
}

impl Deco {
    /// Whether anything is drawn outside the outline, so the window needs a margin.
    pub fn outside(&self) -> bool {
        self.shadow.is_some()
            || self.glow.is_some()
            || self.ghost.is_some()
            || matches!(self.marks, Marks::Brackets(_) | Marks::Diamonds(_) | Marks::Vine)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shape {
    Capsule,
    /// Corner radius in logical px (0 is square).
    Round(f64),
    /// Corners cut at 45° by this many logical px; `true` cuts only top left and bottom right.
    Cut(f64, bool),
    /// A leaf: round at top left and bottom right, this radius (logical px) at the other two.
    Leaf(f64),
}

fn hex(s: &str) -> Option<[u8; 3]> {
    let h = s.strip_prefix('#')?;
    let h = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect::<String>() } else { h.to_string() };
    if h.len() != 6 {
        return None;
    }
    let v = u32::from_str_radix(&h, 16).ok()?;
    Some([(v >> 16) as u8, (v >> 8) as u8, v as u8])
}

/// The look of `skin` in the dark or light scheme, with the user's accent if one is set.
pub fn look(skin: &str, dark: bool, accent: Option<&str>) -> Look {
    let c = |s: &str| hex(s).unwrap_or([0x80; 3]);
    let base = |bg, fg, dim, border, accent| Look {
        bg: c(bg),
        fg: c(fg),
        dim: c(dim),
        border: c(border),
        accent: c(accent),
        shape: Shape::Capsule,
        border_w: 1.0,
        font: "Segoe UI",
        glass: 1.0,
        rim: None,
        deco: Deco::default(),
    };
    let soft = |alpha| Some(Shadow { color: [0, 0, 0], alpha, dy: 2.0, blur: 7.0 });
    let glow = |col: &str, alpha, radius| Some(Glow { color: c(col), alpha, radius });
    let mut l = match (skin, dark) {
        ("paper", false) => Look {
            shape: Shape::Round(6.0),
            deco: Deco { shadow: Some(Shadow { color: [0x2a, 0x2a, 0x20], alpha: 0.18, dy: 3.0, blur: 8.0 }), ..Deco::default() },
            ..base("#ffffff", "#17171a", "#6f6f76", "#d9d9d3", "#17171a")
        },
        ("paper", true) => Look {
            shape: Shape::Round(6.0),
            deco: Deco { shadow: soft(0.4), ..Deco::default() },
            ..base("#222226", "#ececef", "#9a9aa3", "#3a3a41", "#ececef")
        },
        // Deep water: a gradient down into the dark, waves along the bottom, a teal glow.
        ("ocean", _) => Look {
            deco: Deco {
                grad: Some(c("#041d3a")),
                pattern: Pattern::Waves(c("#3ee6d0")),
                glow: glow("#3ee6d0", 0.3, 5.0),
                ..Deco::default()
            },
            ..base("#0e5a82", "#e6f7ff", "#a6d6ea", "#2b7aa3", "#3ee6d0")
        },
        // A HUD readout: amber brackets around the corners, scanlines, capitals in a technical face.
        ("nasa", _) => Look {
            shape: Shape::Round(1.0),
            font: "Bahnschrift",
            deco: Deco {
                grad: Some(c("#040912")),
                marks: Marks::Brackets(c("#ffb547")),
                pattern: Pattern::Scanlines,
                upper: true,
                ..Deco::default()
            },
            ..base("#0b1830", "#d9e7f7", "#86a3c6", "#24456b", "#ffb547")
        },
        ("aurora", _) => Look {
            deco: Deco { grad: Some(c("#050d1f")), pattern: Pattern::Aurora, glow: glow("#5dffc0", 0.24, 5.0), ..Deco::default() },
            ..base("#0f2140", "#eaf6ff", "#a9c4dc", "#2a4a66", "#5dffc0")
        },
        // A neon tube: a magenta-to-cyan edge that glows, and glowing letters.
        ("neon", _) => Look {
            shape: Shape::Round(9.0),
            border_w: 1.5,
            deco: Deco {
                grad: Some(c("#0b0318")),
                border_to: Some(c("#2de2e6")),
                glow: glow("#ff3fd8", 0.6, 5.0),
                ink_glow: Some(c("#ff3fd8")),
                ..Deco::default()
            },
            ..base("#26093f", "#fff0ff", "#d7b4f0", "#ff3fd8", "#2de2e6")
        },
        ("liquid", true) => Look {
            glass: 0.72,
            rim: Some(c("#ffffff")),
            deco: Deco { pattern: Pattern::Sheen, shadow: Some(Shadow { color: [0, 0, 0], alpha: 0.35, dy: 3.0, blur: 9.0 }), ..Deco::default() },
            ..base("#16181d", "#ffffff", "#c8ccd4", "#4a4f59", "#ffffff")
        },
        ("liquid", false) => Look {
            glass: 0.8,
            rim: Some(c("#ffffff")),
            deco: Deco {
                pattern: Pattern::Sheen,
                shadow: Some(Shadow { color: [0x28, 0x38, 0x58], alpha: 0.24, dy: 3.0, blur: 9.0 }),
                ..Deco::default()
            },
            ..base("#f2f4f7", "#1b1c1f", "#5e6066", "#c4cad4", "#2f6fe4")
        },
        // A café at night: a warm lamp from the left, film grain.
        ("lofi", _) => Look {
            deco: Deco { pattern: Pattern::Lamp(c("#e8a15c")), grad: Some(c("#1e1612")), shadow: soft(0.45), ..Deco::default() },
            ..base("#33261e", "#f3e6d3", "#c4ae92", "#5a4434", "#e8a15c")
        },
        // Heavy machinery: brushed steel, cut corners, hazard stripes, rivets, an orange edge.
        ("mecha", _) => Look {
            shape: Shape::Cut(7.0, false),
            border_w: 1.5,
            font: "Bahnschrift SemiCondensed",
            deco: Deco {
                grad: Some(c("#1b1d21")),
                pattern: Pattern::Brushed,
                tab: Tab::Hazard,
                marks: Marks::Rivets(c("#8a8f96")),
                upper: true,
                shadow: soft(0.5),
                ..Deco::default()
            },
            ..base("#34383e", "#ecebe6", "#aaa69c", "#ff6a13", "#ff6a13")
        },
        // Cyberpunk: a red slanted tab, a glitching cyan copy of the edge, scanlines.
        ("project", _) => Look {
            shape: Shape::Cut(10.0, true),
            font: "Bahnschrift SemiCondensed",
            deco: Deco {
                grad: Some(c("#07080c")),
                tab: Tab::Slant(c("#ff2e4d")),
                ghost: Some(c("#00e5ff")),
                pattern: Pattern::Scanlines,
                upper: true,
                ..Deco::default()
            },
            ..base("#161a24", "#f1f3f8", "#9aa1b3", "#ff2e4d", "#ff2e4d")
        },
        // Brass and crystal: a double gold frame, diamonds at the ends, a blue light around.
        ("hextech", _) => Look {
            shape: Shape::Cut(5.0, false),
            border_w: 1.5,
            deco: Deco {
                grad: Some(c("#081420")),
                double: true,
                marks: Marks::Diamonds(c("#e0be6a")),
                glow: glow("#3fd0ff", 0.28, 5.0),
                ..Deco::default()
            },
            ..base("#14304a", "#efe6d0", "#c2b690", "#c8a24e", "#3fd0ff")
        },
        // A sticker: a thick pastel edge on a hard offset shadow, polka dots.
        ("mochi", false) => Look {
            border_w: 2.0,
            deco: Deco {
                pattern: Pattern::Dots(c("#ffe0ee")),
                shadow: Some(Shadow { color: c("#f4a9c9"), alpha: 1.0, dy: 3.0, blur: 0.6 }),
                ..Deco::default()
            },
            ..base("#ffffff", "#5b3a5e", "#9f789e", "#f6b6d2", "#ff6fa8")
        },
        ("mochi", true) => Look {
            border_w: 2.0,
            deco: Deco {
                pattern: Pattern::Dots(c("#46377a")),
                shadow: Some(Shadow { color: c("#1c1538"), alpha: 1.0, dy: 3.0, blur: 0.6 }),
                ..Deco::default()
            },
            ..base("#3a2d66", "#fbefff", "#cdb8e8", "#7a64b8", "#ff9cc8")
        },
        // A leaf.
        ("nature", false) => Look {
            shape: Shape::Leaf(5.0),
            deco: Deco {
                marks: Marks::Vine,
                grad: Some(c("#d3f0c4")),
                pattern: Pattern::Lamp(c("#fff3c4")),
                shadow: Some(Shadow { color: c("#2a6a3a"), alpha: 0.3, dy: 3.0, blur: 8.0 }),
                ..Deco::default()
            },
            border_w: 1.5,
            ..base("#fafff5", "#1f3828", "#4c6a59", "#86cc74", "#27803f")
        },
        ("nature", true) => Look {
            shape: Shape::Leaf(5.0),
            deco: Deco {
                grad: Some(c("#10281c")),
                glow: glow("#8fe07c", 0.2, 5.0),
                marks: Marks::Vine,
                ..Deco::default()
            },
            ..base("#1f3f2e", "#e9f7e8", "#a8c9ae", "#3d6b54", "#8fe07c")
        },
        // A red envelope edged twice in gold, with gold diamonds and a warm glow.
        ("tet", _) => Look {
            shape: Shape::Round(6.0),
            border_w: 1.5,
            deco: Deco {
                grad: Some(c("#8a0c12")),
                double: true,
                marks: Marks::Diamonds(c("#ffd25a")),
                glow: glow("#ffb340", 0.32, 5.0),
                ..Deco::default()
            },
            ..base("#c8152a", "#fff1c8", "#ffe7b5", "#e0a828", "#ffd25a")
        },
        // A green terminal: scanlines and glowing characters.
        ("phosphor", _) => Look {
            shape: Shape::Round(0.0),
            font: "Consolas",
            deco: Deco {
                pattern: Pattern::Scanlines,
                ink_glow: Some(c("#39ff6a")),
                glow: glow("#39ff6a", 0.22, 4.0),
                ..Deco::default()
            },
            ..base("#020e06", "#b8ffc9", "#6fdc8c", "#2a8a45", "#39ff6a")
        },
        (_, true) => Look { deco: Deco { shadow: soft(0.35), ..Deco::default() }, ..base("#1f2128", "#ffffff", "#a9aeba", "#3d404a", "#4cc2ff") },
        (_, false) => Look { deco: Deco { shadow: soft(0.14), ..Deco::default() }, ..base("#fafafb", "#1b1b1f", "#5c6070", "#d4d6dc", "#4cc2ff") },
    };
    // Tết's envelope keeps its gold; elsewhere a chosen accent colours the bars.
    if skin != "tet" {
        if let Some(a) = accent.and_then(hex) {
            l.accent = a;
        }
    }
    // A healthy bar must not pass for an alert: an accent near the warn or error colour (Forge's
    // orange, PROJECT's red, Tết's gold) gives way to the text colour.
    let near = |a: [u8; 3], b: [u8; 3]| (0..3).map(|i| (a[i] as f64 - b[i] as f64).powi(2)).sum::<f64>().sqrt() < 120.0;
    if near(l.accent, Level::Warn.rgb()) || near(l.accent, Level::Error.rgb()) {
        l.accent = l.fg;
    }
    l
}

#[cfg(windows)]
pub use imp::{click_through, configure, flash, init, on_change, reveal, set_click_through, set_pill, state};

#[cfg(not(windows))]
pub fn init(_prefs: PathBuf, _on_click: impl Fn() + Send + Sync + 'static) {}
#[cfg(not(windows))]
pub fn configure(_pills: Vec<(String, String)>, _cfg: OverlayCfg, _look: Look) {}
#[cfg(not(windows))]
pub fn set_pill(_pill: &str, _label: Option<Label>) {}
#[cfg(not(windows))]
pub fn flash(_pill: &str, _level: Level) {}
#[cfg(not(windows))]
pub fn reveal() {}
#[cfg(not(windows))]
pub fn click_through() -> bool {
    false
}
#[cfg(not(windows))]
pub fn set_click_through(_on: bool) {}
#[cfg(not(windows))]
pub fn on_change(_cb: impl Fn(PillsState) + Send + Sync + 'static) {}
#[cfg(not(windows))]
pub fn state() -> PillsState {
    PillsState::default()
}

/// What the tray's Pills menu shows (window.rs): whether every pill lets clicks through, how many
/// are out of reach on their own (hidden, or letting clicks through), and whether this change
/// just made one let clicks through (said in a notification).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PillsState {
    pub all_through: bool,
    pub away: usize,
    pub just_through: bool,
}

#[cfg(windows)]
mod fade;
#[cfg(windows)]
mod menu;
#[cfg(windows)]
mod paint;

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use serde::{Deserialize, Serialize};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::Graphics::Imaging::*;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::*;

    use super::paint::*;
    use super::*;
    use crate::label::icon_png;

    const WM_REFRESH: u32 = WM_APP + 1;
    /// From Win32_UI_Controls, which the crate does not otherwise need.
    const WM_MOUSELEAVE: u32 = 0x02A3;
    const FULLSCREEN_TIMER: usize = 1;
    const FLASH_TIMER: usize = 2;
    /// How long a pill stays tinted when its widget raises an alert (flash).
    const FLASH: Duration = Duration::from_millis(900);
    const MENU_OPEN: usize = 1;
    const MENU_CLICK_THROUGH: usize = 2;
    const MENU_HIDE: usize = 3;
    /// Gap between stacked pills (logical px).
    const STACK_GAP: i32 = 8;

    /// Remembered across restarts.
    #[derive(Debug, Clone, Default, Serialize, Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct Prefs {
        pills: HashMap<String, Spot>,
        /// Every pill lets clicks through (the tray's switch).
        click_through: bool,
        /// The pills that let clicks through on their own (a pill's menu), by name.
        through: std::collections::BTreeSet<String>,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
    struct Spot {
        /// Physical pixels: the left edge, or the right edge when `right` is set, and the top.
        pos: (i32, i32),
        /// Anchored to its right edge, so a longer text grows towards the left.
        right: bool,
        /// On the taskbar (bar.rs), wherever that is then: `pos` says which screen and how far along.
        #[serde(default)]
        bar: bool,
    }

    struct Pill {
        name: String,
        /// "minimal", "compact", "full" or "hover" (`config::DETAIL_LEVELS`).
        detail: String,
        label: Option<Label>,
        /// Tinted in the alert's colour until then (flash).
        flash: Option<(Instant, Level)>,
    }

    struct Shared {
        pills: Vec<Pill>,
        cfg: OverlayCfg,
        look: Look,
        prefs: Prefs,
        /// The pills hidden from their own menu, by name; until "Show pills" in the tray menu.
        hidden: std::collections::BTreeSet<String>,
    }

    struct Global {
        shared: Mutex<Shared>,
        /// Message-only window that owns the pills and the full-screen timer.
        host: AtomicIsize,
        started: Mutex<bool>,
        prefs_path: PathBuf,
        on_click: Box<dyn Fn() + Send + Sync>,
    }

    static GLOBAL: OnceLock<Global> = OnceLock::new();

    /// State only the overlay thread touches. Borrows stay short: Win32 calls that move,
    /// show or track a menu re-enter the window procedures.
    #[derive(Default)]
    struct Local {
        windows: Vec<(String, HWND)>,
        drag: Option<Drag>,
        /// The pill under the mouse; "hover" pills show everything while hovered.
        hover: Option<HWND>,
        fullscreen: bool,
        /// Decoded icons by (data URL, pixel size).
        icons: HashMap<(String, i32), Vec<u8>>,
        /// The click-through window over each pill that holds what reaches outside it (glow,
        /// shadow, marks), and its margin in physical px, by the pill's window handle.
        halos: HashMap<isize, (HWND, i32)>,
        /// What each pill was last drawn from, by its window handle: a refresh that changes
        /// nothing of it does not draw it again.
        drawn: HashMap<isize, Drawn>,
    }

    /// Everything a pill's pixels and place come from (render).
    #[derive(Clone, PartialEq)]
    struct Snap {
        label: Label,
        /// "minimal", "compact" or "full", "hover" resolved by whether it is hovered.
        detail: String,
        /// Blinking in that level's colour.
        flash: Option<Level>,
        look: Look,
        cfg: OverlayCfg,
        spot: Option<Spot>,
        click_through: bool,
        offset: i32,
        dpi: u32,
    }

    struct Drawn {
        snap: Snap,
        w: i32,
        h: i32,
        stacked: Option<i32>,
    }

    #[derive(Clone, Copy)]
    struct Drag {
        hwnd: HWND,
        cursor: POINT,
        window: POINT,
        moved: bool,
    }

    thread_local! {
        static LOCAL: RefCell<Local> = RefCell::new(Local::default());
    }

    fn global() -> &'static Global {
        GLOBAL.get().expect("overlay initialised")
    }

    pub fn init(prefs_path: PathBuf, on_click: impl Fn() + Send + Sync + 'static) {
        let prefs = std::fs::read(&prefs_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let _ = GLOBAL.set(Global {
            shared: Mutex::new(Shared { pills: Vec::new(), cfg: OverlayCfg::default(), look: look("glyx", true, None), prefs, hidden: Default::default() }),
            host: AtomicIsize::new(0),
            started: Mutex::new(false),
            prefs_path,
            on_click: Box::new(on_click),
        });
    }

    /// The pills to show, in stacking order, with their shared options. Labels of pills
    /// that stay are kept; pills no longer listed are closed.
    pub fn configure(pills: Vec<(String, String)>, cfg: OverlayCfg, look: Look) {
        let Some(g) = GLOBAL.get() else { return };
        {
            let mut s = g.shared.lock().unwrap();
            let same = s.cfg == cfg
                && s.look == look
                && s.pills.iter().map(|p| (&p.name, &p.detail)).eq(pills.iter().map(|(n, d)| (n, d)));
            if same {
                return;
            }
            let mut old: HashMap<String, Option<Label>> = s.pills.drain(..).map(|p| (p.name, p.label)).collect();
            s.pills = pills
                .into_iter()
                .map(|(name, detail)| Pill { label: old.remove(&name).flatten(), name, detail, flash: None })
                .collect();
            s.cfg = cfg;
            s.look = look;
        }
        post_refresh(g);
    }

    /// `None` hides the pill. The overlay thread starts with the first label.
    pub fn set_pill(name: &str, label: Option<Label>) {
        let Some(g) = GLOBAL.get() else { return };
        let any = {
            let mut s = g.shared.lock().unwrap();
            let Some(pill) = s.pills.iter_mut().find(|p| p.name == name) else { return };
            if pill.label == label {
                return;
            }
            pill.label = label;
            s.pills.iter().any(|p| p.label.is_some())
        };
        let mut started = g.started.lock().unwrap();
        if !*started {
            if any {
                *started = true;
                std::thread::Builder::new().name("glyx-overlay".into()).spawn(run).ok();
            }
            return;
        }
        post_refresh(g);
    }

    /// Blinks the pill once in the colour of `level`: its widget raised an alert
    /// (host.setPresence, docs/widget-architecture.md §13.21). A hidden pill stays hidden.
    pub fn flash(name: &str, level: Level) {
        let Some(g) = GLOBAL.get() else { return };
        {
            let mut s = g.shared.lock().unwrap();
            let Some(pill) = s.pills.iter_mut().find(|p| p.name == name && p.label.is_some()) else { return };
            pill.flash = Some((Instant::now() + FLASH, level));
        }
        post_refresh(g);
    }

    #[path = "../bar.rs"]
    mod bar;
    #[path = "../pills.rs"]
    mod pills;
    pub use pills::{click_through, on_change, reveal, set_click_through, state};
    use pills::{changed, through};

    #[cfg(test)]
    #[path = "../drag_tests.rs"]
    mod drag_tests;

    fn post_refresh(g: &Global) {
        let raw = g.host.load(Ordering::Acquire);
        if raw != 0 {
            // SAFETY: posting takes any value for a handle and fails for one that names no
            // window; the message carries no pointer.
            unsafe {
                let _ = PostMessageW(Some(HWND(raw as *mut _)), WM_REFRESH, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn save_prefs(g: &Global, prefs: &Prefs) {
        // Not while the data folder is read-only (locations.rs).
        let Ok(_writing) = crate::locations::writing(&g.prefs_path) else { return };
        if let Some(dir) = g.prefs_path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec_pretty(prefs) {
            let _ = crate::files::write_replace(&g.prefs_path, &json);
        }
    }

    const HOST_CLASS: PCWSTR = w!("GlyxOverlayHost");
    const PILL_CLASS: PCWSTR = w!("GlyxOverlay");

    fn run() {
        let g = global();
        // SAFETY: the overlay's own thread: COM is set up on it before WIC is used there, the
        // window classes name `host_proc` and `pill_proc`, functions of this module that live as
        // long as the process, and the windows are made, used and destroyed on this thread, whose
        // message loop this is. Every struct handed to Windows is on this stack for the call.
        unsafe {
            // WIC decodes the icons.
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let Ok(module) = GetModuleHandleW(None) else { return };
            let host_class = WNDCLASSW { lpfnWndProc: Some(host_proc), hInstance: module.into(), lpszClassName: HOST_CLASS, ..Default::default() };
            let pill_class = WNDCLASSW {
                lpfnWndProc: Some(pill_proc),
                hInstance: module.into(),
                lpszClassName: PILL_CLASS,
                hCursor: LoadCursorW(None, IDC_HAND).unwrap_or_default(),
                ..Default::default()
            };
            RegisterClassW(&host_class);
            RegisterClassW(&pill_class);
            let Ok(host) = CreateWindowExW(
                WINDOW_EX_STYLE(0), HOST_CLASS, w!("Glyx overlay"), WINDOW_STYLE(0), 0, 0, 0, 0,
                Some(HWND_MESSAGE), None, Some(module.into()), None,
            ) else {
                return;
            };
            g.host.store(host.0 as isize, Ordering::Release);
            SetTimer(Some(host), FULLSCREEN_TIMER, 1500, None);
            sync();
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    /// Creates, closes and redraws pill windows to match the shared list.
    unsafe fn sync() {
        let names: Vec<String> = global().shared.lock().unwrap().pills.iter().map(|p| p.name.clone()).collect();
        let (stale, existing) = LOCAL.with_borrow_mut(|l| {
            let stale: Vec<HWND> = l.windows.iter().filter(|(n, _)| !names.contains(n)).map(|(_, h)| *h).collect();
            l.windows.retain(|(n, _)| names.contains(n));
            (stale, l.windows.clone())
        });
        for hwnd in stale {
            // The halo is owned by the pill, so it goes with it.
            LOCAL.with_borrow_mut(|l| {
                l.halos.remove(&(hwnd.0 as isize));
                l.drawn.remove(&(hwnd.0 as isize));
            });
            let _ = DestroyWindow(hwnd);
        }
        // Pills without a saved spot stack from the corner; `offset` is the space they use so far.
        let mut offset = 0;
        for name in &names {
            let hwnd = match existing.iter().find(|(n, _)| n == name) {
                Some((_, h)) => *h,
                None => {
                    let Some(h) = create_pill() else { continue };
                    LOCAL.with_borrow_mut(|l| l.windows.push((name.clone(), h)));
                    h
                }
            };
            if let Some(used) = render(hwnd, name, offset) {
                offset += used;
            }
        }
        // The pill under the pointer fades while clicks go through (fade.rs).
        let host = HWND(global().host.load(Ordering::Acquire) as *mut _);
        let any = { let s = global().shared.lock().unwrap(); s.prefs.click_through || !s.prefs.through.is_empty() };
        fade::run(host, any, |h| halo_of(h).map(|(halo, _)| halo));
        bar::run(host, !on_taskbar().is_empty());
    }

    /// The pills whose place is on the taskbar.
    fn on_taskbar() -> Vec<HWND> {
        let all = LOCAL.with_borrow(|l| l.windows.clone());
        let s = global().shared.lock().unwrap();
        all.into_iter().filter(|(n, _)| s.prefs.pills.get(n).is_some_and(|p| p.bar)).map(|(_, h)| h).collect()
    }

    /// Puts the pills on the taskbar back in front of it (bar.rs).
    unsafe fn keep_over_taskbar() {
        for hwnd in on_taskbar() {
            bar::keep(hwnd);
        }
    }

    unsafe fn create_pill() -> Option<HWND> {
        let module = GetModuleHandleW(None).ok()?;
        let ex = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE;
        CreateWindowExW(ex, PILL_CLASS, w!("Glyx pill"), WS_POPUP, 0, 0, 1, 1, None, None, Some(module.into()), None).ok()
    }

    /// A layered window over `owner` that never takes the mouse; owned, so it stays above it.
    unsafe fn create_halo(owner: HWND) -> Option<HWND> {
        let module = GetModuleHandleW(None).ok()?;
        let ex = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE;
        CreateWindowExW(ex, PILL_CLASS, w!("Glyx pill halo"), WS_POPUP, 0, 0, 1, 1, Some(owner), None, Some(module.into()), None).ok()
    }

    fn halo_of(hwnd: HWND) -> Option<(HWND, i32)> {
        LOCAL.with_borrow(|l| l.halos.get(&(hwnd.0 as isize)).copied())
    }

    /// Shows premultiplied BGRA `pixels` (`w`×`h`) as the content of a layered window at `pos`.
    unsafe fn present(hwnd: HWND, screen: HDC, pos: POINT, w: i32, h: i32, pixels: &[u8]) {
        let dc = CreateCompatibleDC(Some(screen));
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
        let mut bits = std::ptr::null_mut();
        if let Ok(bmp) = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u8, pixels.len().min((w * h * 4) as usize));
            let old = SelectObject(dc, bmp.into());
            let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
            let size = SIZE { cx: w, cy: h };
            let src = POINT::default();
            let _ = UpdateLayeredWindow(hwnd, Some(screen), Some(&pos), Some(&size), Some(dc), Some(&src), COLORREF(0), Some(&blend), ULW_ALPHA);
            SelectObject(dc, old);
            let _ = DeleteObject(bmp.into());
        }
        let _ = DeleteDC(dc);
    }

    fn pill_name(hwnd: HWND) -> Option<String> {
        LOCAL.with_borrow(|l| l.windows.iter().find(|(_, h)| *h == hwnd).map(|(n, _)| n.clone()))
    }

    unsafe extern "system" fn host_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        match msg {
            WM_REFRESH => {
                sync();
                // A pill that blinks is drawn again, plain, when its time is up.
                if let Some(end) = global().shared.lock().unwrap().pills.iter().filter_map(|p| p.flash.map(|f| f.0)).max() {
                    let ms = end.saturating_duration_since(Instant::now()).as_millis() as u32 + 20;
                    SetTimer(Some(hwnd), FLASH_TIMER, ms, None);
                }
                LRESULT(0)
            }
            WM_TIMER if wp.0 == FLASH_TIMER => {
                let _ = KillTimer(Some(hwnd), FLASH_TIMER);
                let now = Instant::now();
                for p in global().shared.lock().unwrap().pills.iter_mut() {
                    if p.flash.is_some_and(|f| f.0 <= now) {
                        p.flash = None;
                    }
                }
                sync();
                LRESULT(0)
            }
            WM_TIMER if wp.0 == fade::TIMER => {
                let all: Vec<(String, HWND)> = LOCAL.with_borrow(|l| l.windows.clone());
                let pills: Vec<HWND> = { let s = global().shared.lock().unwrap(); all.into_iter().filter(|(n, _)| through(&s, n)).map(|(_, h)| h).collect() };
                fade::tick(&pills, |h| halo_of(h).map(|(halo, _)| halo));
                LRESULT(0)
            }
            WM_TIMER if wp.0 == bar::TIMER => {
                keep_over_taskbar();
                LRESULT(0)
            }
            WM_TIMER if wp.0 == FULLSCREEN_TIMER => {
                let enabled = global().shared.lock().unwrap().cfg.hide_fullscreen;
                let busy = enabled
                    && SHQueryUserNotificationState()
                        .is_ok_and(|s| s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE);
                let fullscreen_changed = LOCAL.with_borrow_mut(|l| std::mem::replace(&mut l.fullscreen, busy) != busy);
                let left = LOCAL.with_borrow(|l| l.hover).is_some_and(|h| !cursor_over(h));
                if left {
                    LOCAL.with_borrow_mut(|l| l.hover = None);
                }
                if fullscreen_changed || left {
                    sync();
                }
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }

    unsafe extern "system" fn pill_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        let g = global();
        match msg {
            // Broadcasts reach top-level windows only, so the pills pass them to the host.
            WM_DPICHANGED | WM_DISPLAYCHANGE | WM_SETTINGCHANGE => {
                // Halos get these too; their pill already asks for the redraw.
                if pill_name(hwnd).is_some() {
                    post_refresh(g);
                }
                LRESULT(0)
            }
            WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
            WM_LBUTTONDOWN => {
                let cursor = message_pos();
                let mut rect = RECT::default();
                let _ = GetWindowRect(hwnd, &mut rect);
                let drag = Drag { hwnd, cursor, window: POINT { x: rect.left, y: rect.top }, moved: false };
                LOCAL.with_borrow_mut(|l| l.drag = Some(drag));
                SetCapture(hwnd);
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                let entered = LOCAL.with_borrow_mut(|l| l.hover.replace(hwnd) != Some(hwnd));
                if entered {
                    let mut tme = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                    let _ = TrackMouseEvent(&mut tme);
                    post_refresh(g);
                }
                let Some(mut drag) = LOCAL.with_borrow(|l| l.drag).filter(|d| d.hwnd == hwnd) else { return LRESULT(0) };
                let cursor = message_pos();
                let (dx, dy) = (cursor.x - drag.cursor.x, cursor.y - drag.cursor.y);
                if !drag.moved && dx.abs() + dy.abs() > scale(hwnd, 4) {
                    drag.moved = true;
                    LOCAL.with_borrow_mut(|l| l.drag = Some(drag));
                }
                if drag.moved {
                    let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE;
                    let (x, y) = (drag.window.x + dx, drag.window.y + dy);
                    let _ = SetWindowPos(hwnd, None, x, y, 0, 0, flags);
                    if let Some((halo, m)) = halo_of(hwnd) {
                        let _ = SetWindowPos(halo, None, x - m, y - m, 0, 0, flags);
                    }
                }
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                let drag = LOCAL.with_borrow_mut(|l| l.drag.take());
                let _ = ReleaseCapture();
                match drag {
                    Some(d) if d.moved => {
                        if let Some(name) = pill_name(hwnd) {
                            snap_and_save(hwnd, &name, g);
                        }
                        post_refresh(g);
                    }
                    Some(_) => (g.on_click)(),
                    None => {}
                }
                LRESULT(0)
            }
            WM_MOUSELEAVE => {
                // Windows also sends this when the pill grows under a still cursor, so only a
                // cursor really outside counts; the host timer catches a leave missed that way.
                // While dragging the pill keeps capture, so it does not count as leaving.
                if LOCAL.with_borrow(|l| l.drag.is_none()) && !cursor_over(hwnd) {
                    LOCAL.with_borrow_mut(|l| l.hover = None);
                    post_refresh(g);
                }
                LRESULT(0)
            }
            WM_CAPTURECHANGED => {
                // A drag cut short (WM_LBUTTONUP takes its own first): back to its place.
                if LOCAL.with_borrow_mut(|l| l.drag.take()).is_some_and(|d| d.moved) {
                    post_refresh(g);
                }
                LRESULT(0)
            }
            WM_RBUTTONUP => {
                show_menu(hwnd, g);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }

    fn cursor_over(hwnd: HWND) -> bool {
        let mut pt = POINT::default();
        let mut r = RECT::default();
        // SAFETY: both calls fill a struct on this stack; a handle that names no window fails
        // and leaves the empty rectangle.
        unsafe {
            let _ = GetCursorPos(&mut pt);
            let _ = GetWindowRect(hwnd, &mut r);
        }
        (r.left..r.right).contains(&pt.x) && (r.top..r.bottom).contains(&pt.y)
    }

    /// Screen position of the mouse when the current message was posted. Unlike
    /// GetCursorPos it stays in step with the WM_MOUSEMOVE being handled.
    fn message_pos() -> POINT {
        // SAFETY: takes no argument and reads this thread's last message.
        let pos = unsafe { GetMessagePos() };
        POINT { x: (pos & 0xffff) as u16 as i16 as i32, y: (pos >> 16) as u16 as i16 as i32 }
    }

    unsafe fn show_menu(hwnd: HWND, g: &Global) {
        let Some(name) = pill_name(hwnd) else { return };
        let Some((menu, icons)) = menu::build(crate::window::seen(), [MENU_OPEN, MENU_CLICK_THROUGH, MENU_HIDE], scale(hwnd, 16)) else { return };
        let cursor = message_pos();
        // Without this the menu does not close when the user clicks elsewhere.
        let _ = SetForegroundWindow(hwnd);
        let flags = TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON;
        let picked = TrackPopupMenu(menu, flags, cursor.x, cursor.y, None, hwnd, None).0 as usize;
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);
        crate::menu_icons::free(icons);
        match picked {
            MENU_OPEN => return (g.on_click)(),
            // This pill only; the tray's Pills menu brings it back.
            MENU_CLICK_THROUGH => {
                {
                    let mut s = g.shared.lock().unwrap();
                    s.prefs.through.insert(name);
                    save_prefs(g, &s.prefs);
                }
                changed(true);
            }
            MENU_HIDE => {
                g.shared.lock().unwrap().hidden.insert(name);
                changed(false);
            }
            _ => return,
        }
        post_refresh(g);
    }

    fn scale(hwnd: HWND, v: i32) -> i32 {
        // SAFETY: takes any value for a handle and gives 0 for one that names no window.
        let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96) as i32;
        v * dpi / 96
    }

    fn work_area(pt: POINT, flags: MONITOR_FROM_FLAGS) -> RECT {
        monitor(pt, flags).1
    }

    /// The whole of the monitor at `pt`, and its work area (all but the taskbar).
    fn monitor(pt: POINT, flags: MONITOR_FROM_FLAGS) -> (RECT, RECT) {
        // SAFETY: the monitor's info is written into a struct on this stack that says its own
        // size; a monitor gone meanwhile fails and leaves the empty rectangle.
        unsafe {
            let mon = MonitorFromPoint(pt, flags);
            let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            let _ = GetMonitorInfoW(mon, &mut mi);
            (mi.rcMonitor, mi.rcWork)
        }
    }

    /// After a drag: onto the taskbar when dropped over it, else snap to edges within 24 px; and
    /// remember which side the pill hugs.
    unsafe fn snap_and_save(hwnd: HWND, name: &str, g: &Global) {
        let mut r = RECT::default();
        let _ = GetWindowRect(hwnd, &mut r);
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        let middle = r.top + h / 2;
        let (screen, work) = monitor(POINT { x: r.left + w / 2, y: middle }, MONITOR_DEFAULTTONEAREST);
        let on_bar = bar::top(&screen, &work, middle, h).filter(|_| bar::over(&screen, &work, middle));
        let (near, margin) = (scale(hwnd, 24), scale(hwnd, 12));
        let mut x = r.left.clamp(work.left, (work.right - w).max(work.left));
        let mut y = r.top.clamp(work.top, (work.bottom - h).max(work.top));
        if x - work.left < near {
            x = work.left + margin;
        } else if work.right - (x + w) < near {
            x = work.right - margin - w;
        }
        if y - work.top < near {
            y = work.top + margin;
        } else if work.bottom - (y + h) < near {
            y = work.bottom - margin - h;
        }
        if let Some(top) = on_bar {
            (x, y) = (r.left.clamp(screen.left, (screen.right - w).max(screen.left)), top);
        }
        let right = x + w / 2 > (work.left + work.right) / 2;
        let mut s = g.shared.lock().unwrap();
        s.prefs.pills.insert(name.to_string(), Spot { pos: (if right { x + w } else { x }, y), right, bar: on_bar.is_some() });
        save_prefs(g, &s.prefs);
    }

    /// Where the pill is now while it is being dragged: a refresh meanwhile (a new label) leaves it
    /// under the pointer.
    fn dragged_to(hwnd: HWND) -> Option<POINT> {
        LOCAL.with_borrow(|l| l.drag).filter(|d| d.hwnd == hwnd && d.moved)?;
        let mut r = RECT::default();
        // SAFETY: fills a rectangle on this stack; a handle that names no window fails.
        unsafe { GetWindowRect(hwnd, &mut r) }.ok()?;
        Some(POINT { x: r.left, y: r.top })
    }

    /// Top-left corner for a `w`×`h` pill: its saved spot, else `offset` px into the stack that
    /// starts at the configured corner, kept inside the work area of its monitor, or on its taskbar.
    fn place(hwnd: HWND, snap: &Snap, w: i32, h: i32) -> POINT {
        let margin = scale(hwnd, 16);
        let offset = snap.offset;
        let (x, y) = match snap.spot {
            Some(spot) => (if spot.right { spot.pos.0 - w } else { spot.pos.0 }, spot.pos.1),
            None => {
                let work = work_area(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
                let corner = snap.cfg.corner.as_str();
                let step = offset;
                let x = if corner.ends_with("left") { work.left + margin } else { work.right - margin - w };
                let y = if corner.starts_with("bottom") { work.bottom - margin - h - step } else { work.top + margin + step };
                (x, y)
            }
        };
        let middle = y + h / 2;
        let (screen, work) = monitor(POINT { x: x + w / 2, y: middle }, MONITOR_DEFAULTTONEAREST);
        if let Some(top) = snap.spot.filter(|s| s.bar).and_then(|_| bar::top(&screen, &work, middle, h)) {
            return POINT { x: x.clamp(screen.left, (screen.right - w).max(screen.left)), y: top };
        }
        POINT { x: x.clamp(work.left, (work.right - w).max(work.left)), y: y.clamp(work.top, (work.bottom - h).max(work.top)) }
    }

    fn colorref(c: [u8; 3]) -> COLORREF {
        COLORREF(c[0] as u32 | (c[1] as u32) << 8 | (c[2] as u32) << 16)
    }

    /// Grey antialiasing for see-through pills: ClearType's colour fringes assume an opaque
    /// background and show as halos over the desktop.
    unsafe fn font(height: i32, weight: FONT_WEIGHT, face: &str, clear_type: bool) -> HFONT {
        let face = windows::core::HSTRING::from(face);
        CreateFontW(
            -height, 0, 0, 0, weight.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS,
            if clear_type { CLEARTYPE_QUALITY } else { ANTIALIASED_QUALITY }, (VARIABLE_PITCH.0 | FF_SWISS.0) as u32, PCWSTR(face.as_ptr()),
        )
    }

    unsafe fn text_width(dc: HDC, s: &[u16]) -> i32 {
        // GDI may read the buffer even for zero characters; an empty Vec's pointer is dangling.
        if s.is_empty() {
            return 0;
        }
        let mut size = SIZE::default();
        let _ = GetTextExtentPoint32W(dc, s, &mut size);
        size.cx
    }

    /// Premultiplied BGRA pixels of a PNG icon scaled to `size`×`size`, cached per thread.
    fn icon_pixels(url: &str, size: i32) -> Option<Vec<u8>> {
        let key = (url.to_string(), size);
        if let Some(px) = LOCAL.with_borrow(|l| l.icons.get(&key).cloned()) {
            return Some(px);
        }
        // SAFETY: WIC, on the overlay's thread, where `run` set COM up; the bytes outlive the call.
        let px = unsafe { decode_png(&icon_png(url)?, size as u32) }?;
        LOCAL.with_borrow_mut(|l| {
            if l.icons.len() > 32 {
                l.icons.clear();
            }
            l.icons.insert(key, px.clone());
        });
        Some(px)
    }

    unsafe fn decode_png(png: &[u8], size: u32) -> Option<Vec<u8>> {
        decode_png_wh(png, size, size)
    }

    /// Premultiplied BGRA pixels of a PNG scaled to `w`×`h`.
    unsafe fn decode_png_wh(png: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
        let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
        let stream = factory.CreateStream().ok()?;
        stream.InitializeFromMemory(png).ok()?;
        let decoder = factory.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand).ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let scaler = factory.CreateBitmapScaler().ok()?;
        scaler.Initialize(&frame, w, h, WICBitmapInterpolationModeHighQualityCubic).ok()?;
        let converter = factory.CreateFormatConverter().ok()?;
        converter
            .Initialize(&scaler, &GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, None, 0.0, WICBitmapPaletteTypeCustom)
            .ok()?;
        let mut px = vec![0u8; (w * h * 4) as usize];
        converter.CopyPixels(std::ptr::null(), w * 4, &mut px).ok()?;
        Some(px)
    }

    const IVY_CORNER: &[u8] = include_bytes!("../../assets/pill/ivy-corner.png");
    const IVY_TOP: &[u8] = include_bytes!("../../assets/pill/ivy-top.png");

    /// A sprite decoded at `w`×`h`, cached with the icons.
    fn sprite(key: &str, png: &[u8], w: i32, h: i32) -> Option<Vec<u8>> {
        let key = (format!("{key}:{w}x{h}"), 0);
        if let Some(px) = LOCAL.with_borrow(|l| l.icons.get(&key).cloned()) {
            return Some(px);
        }
        // SAFETY: as in `icon_pixels`.
        let px = unsafe { decode_png_wh(png, w.max(1) as u32, h.max(1) as u32) }?;
        LOCAL.with_borrow_mut(|l| {
            if l.icons.len() > 32 {
                l.icons.clear();
            }
            l.icons.insert(key, px.clone());
        });
        Some(px)
    }

    /// The ivy over a `w`×`h` pill drawn at (`m`, `m`) in a `ww`×`hh` halo, premultiplied
    /// (colour 0-255, alpha 0-1): a corner piece at the top left, the same mirrored at the top
    /// right, the strip tiled between them. In the sprites the corner's stem leaves its right edge
    /// 22.5/256 down and the strip's runs 31.5/64 down; the hanging stem is 20/256 in. The corner
    /// hangs 10 px (logical) below the pill.
    fn ivy_layer(ww: i32, hh: i32, m: i32, w: i32, h: i32, k: f64) -> Option<Vec<[f64; 4]>> {
        let sigma = (h as f64 + 10.0 * k) / 225.5;
        let size = (256.0 * sigma).round() as i32;
        let (tw, th) = (size, (64.0 * sigma).round() as i32);
        let corner = sprite("ivy-corner", IVY_CORNER, size, size)?;
        let top = sprite("ivy-top", IVY_TOP, tw, th)?;
        let mut out = vec![[0.0f64; 4]; (ww * hh) as usize];
        let mut blit = |src: &[u8], sw: i32, sh: i32, ox: i32, oy: i32, flip: bool, clip: std::ops::Range<i32>| {
            for y in 0..sh {
                let dy = oy + y;
                if !(0..hh).contains(&dy) {
                    continue;
                }
                for x in 0..sw {
                    let dx = ox + x;
                    if !(0..ww).contains(&dx) || !clip.contains(&dx) {
                        continue;
                    }
                    let sx = if flip { sw - 1 - x } else { x };
                    let si = ((y * sw + sx) * 4) as usize;
                    let a = src[si + 3] as f64 / 255.0;
                    if a == 0.0 {
                        continue;
                    }
                    let o = &mut out[(dy * ww + dx) as usize];
                    // BGRA in, RGB out.
                    for c in 0..3 {
                        o[c] = src[si + 2 - c] as f64 + o[c] * (1.0 - a);
                    }
                    o[3] = a + o[3] * (1.0 - a);
                }
            }
        };
        let left = m - (20.0 * sigma).round() as i32;
        let right = m + w + (20.0 * sigma).round() as i32;
        let top_y = m - (22.5 * sigma).round() as i32;
        // The strip from where the corners' stems end, under them.
        let reach = (234.0 * sigma).round() as i32 - 3;
        let (x0, x1) = (left + reach, right - reach);
        let strip_y = top_y - (9.0 * sigma).round() as i32;
        let mut tx = x0;
        while tx < x1 {
            blit(&top, tw, th, tx, strip_y, false, x0..x1);
            tx += tw.max(1);
        }
        let mid = m + w / 2;
        blit(&corner, size, size, left, top_y, false, 0..mid);
        blit(&corner, size, size, right - size, top_y, true, mid..ww);
        Some(out)
    }

    /// Draws one pill. Returns the stack space it takes (height plus gap) when it is shown
    /// at a stacked position, `None` when hidden or placed at a saved spot.
    /// A small line chart of 0-100 values with a faint fill under it.
    unsafe fn draw_spark(dc: HDC, values: &[f64], color: [u8; 3], bg: [u8; 3], r: RECT, width: i32) {
        let (w, h) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
        let step = w / (values.len() - 1) as f64;
        let line: Vec<POINT> = values
            .iter()
            .enumerate()
            .map(|(i, v)| POINT { x: r.left + (i as f64 * step).round() as i32, y: r.bottom - (v / 100.0 * h).round() as i32 })
            .collect();
        let mut area = line.clone();
        area.push(POINT { x: r.right, y: r.bottom });
        area.push(POINT { x: r.left, y: r.bottom });
        let faint = [0, 1, 2].map(|i| ((color[i] as u32 + bg[i] as u32 * 3) / 4) as u8);
        let brush = CreateSolidBrush(colorref(faint));
        let no_pen = GetStockObject(NULL_PEN);
        let old_pen = SelectObject(dc, no_pen);
        let old_brush = SelectObject(dc, brush.into());
        let _ = Polygon(dc, &area);
        let pen = CreatePen(PS_SOLID, width, colorref(color));
        SelectObject(dc, pen.into());
        let _ = Polyline(dc, &line);
        SelectObject(dc, old_pen);
        SelectObject(dc, old_brush);
        let _ = DeleteObject(pen.into());
        let _ = DeleteObject(brush.into());
    }

    unsafe fn render(hwnd: HWND, name: &str, offset: i32) -> Option<i32> {
        let g = global();
        let fullscreen = LOCAL.with_borrow(|l| l.fullscreen);
        let hovered = LOCAL.with_borrow(|l| l.hover == Some(hwnd));
        // What it is drawn from, copied out: the lock is not held while it draws, so the threads
        // that set labels never wait for a pill to be painted.
        let snap = {
            let s = g.shared.lock().unwrap();
            let pill = s.pills.iter().find(|p| p.name == name);
            let detail = match pill.map(|p| p.detail.as_str()).unwrap_or("full") {
                "hover" if hovered => "full",
                "hover" => "compact",
                d => d,
            };
            pill.and_then(|p| p.label.clone()).filter(|_| !s.hidden.contains(name) && !fullscreen).map(|label| Snap {
                label,
                detail: detail.to_string(),
                flash: pill.and_then(|p| p.flash).filter(|f| f.0 > Instant::now()).map(|f| f.1),
                look: s.look,
                cfg: s.cfg.clone(),
                spot: s.prefs.pills.get(name).copied(),
                click_through: through(&s, name),
                offset,
                dpi: GetDpiForWindow(hwnd),
            })
        };
        let key = hwnd.0 as isize;
        let Some(snap) = snap else {
            LOCAL.with_borrow_mut(|l| l.drawn.remove(&key));
            let _ = ShowWindow(hwnd, SW_HIDE);
            if let Some((halo, _)) = halo_of(hwnd) {
                let _ = ShowWindow(halo, SW_HIDE);
            }
            return None;
        };
        // Drawn from the same as last time: nothing to draw. It is still put in its place, which a
        // drag may have taken it from (dropped on the taskbar, it goes back to the spot it had) or
        // the screens changed, and on top, over another always-on-top window.
        let same = LOCAL.with_borrow(|l| l.drawn.get(&key).filter(|d| d.snap == snap).map(|d| (d.w, d.h, d.stacked)));
        if let Some((w, h, stacked)) = same {
            let pos = dragged_to(hwnd).unwrap_or_else(|| place(hwnd, &snap, w, h));
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), pos.x, pos.y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE);
            if let Some((halo, m)) = halo_of(hwnd) {
                let _ = SetWindowPos(halo, None, pos.x - m, pos.y - m, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
            return stacked;
        }
        let label = &snap.label;
        let detail = snap.detail.as_str();
        let full = detail == "full";

        let mut pal = snap.look;
        let ok = |level: Level| if matches!(level, Level::Ok) { pal.accent } else { level.rgb() };
        // Bar tracks: a faint line of the text colour, kept while the outline blinks.
        let track_rgb = mix(pal.bg, pal.fg, 0.18);
        let plain_bg = pal.bg;
        // Blinking: the background a third of the way to the alert's colour.
        if let Some(level) = snap.flash {
            let c = level.rgb();
            pal.bg = std::array::from_fn(|i| ((pal.bg[i] as u32 * 2 + c[i] as u32) / 3) as u8);
            pal.border = c;
        }
        let px = |v: i32| scale(hwnd, v);
        // Rows replace the large text, the sub lines and the bottom bar. Minimal shows only
        // the large text (rows too, when the label has no text); compact drops the notes
        // and keeps one sub line.
        let minimal = detail == "minimal" && label.text.is_some();
        let rows: &[crate::label::Row] = if minimal { &[] } else { &label.rows };
        let row_mode = !rows.is_empty();
        let show_notes = full;
        let sub_lines = if minimal { 0 } else if full { usize::MAX } else { 1 };
        let deco = pal.deco;
        let wide = |s: &str| -> Vec<u16> {
            if deco.upper {
                s.to_uppercase().encode_utf16().collect()
            } else {
                s.encode_utf16().collect()
            }
        };
        let mut text = if row_mode { Vec::new() } else { wide(label.text.as_deref().unwrap_or("")) };
        let mut subs: Vec<Vec<u16>> =
            if row_mode { Vec::new() } else { label.sub.as_deref().unwrap_or("").lines().take(sub_lines).map(wide).collect() };
        let bar = !row_mode && label.progress.is_some();
        let icon_size = px(22);
        let icon = label.icon.as_deref().and_then(|u| icon_pixels(u, icon_size));

        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        // ClearType colours each subpixel against the flat background the text is drawn on, so it
        // is kept only where that background stays: no glass, gradient, pattern, tab or halo.
        let clear_type = pal.glass >= 1.0
            && deco.grad.is_none()
            && matches!(deco.pattern, Pattern::None)
            && matches!(deco.tab, Tab::None)
            && deco.ink_glow.is_none();
        let big = font(px(22), FW_SEMIBOLD, pal.font, clear_type);
        let small = font(px(12), FW_NORMAL, pal.font, clear_type);
        let bold = font(px(12), FW_SEMIBOLD, pal.font, clear_type);

        // Measure.
        let old_font = SelectObject(dc, big.into());
        let text_w = if text.is_empty() { 0 } else { text_width(dc, &text) };
        SelectObject(dc, small.into());
        let mut tm = TEXTMETRICW::default();
        let _ = GetTextMetricsW(dc, &mut tm);
        let line_h = tm.tmHeight;
        let sub_w = subs.iter().map(|l| text_width(dc, l)).max().unwrap_or(0);
        let gap = px(10);
        let tab_w = match deco.tab {
            Tab::None => 0,
            Tab::Hazard => px(12),
            Tab::Slant(_) => px(16),
        };
        let (pad_l, pad_r) = ((if icon.is_some() { px(13) } else { px(16) }) + tab_w, px(18));
        let icon_w = if icon.is_some() { icon_size + px(8) } else { 0 };
        // Row columns: name, bar, value, note.
        let col_gap = px(8);
        let row_h = px(17);
        let max_w = |dc: HDC, f: &dyn Fn(&crate::label::Row) -> Option<&str>| {
            rows.iter().filter_map(f).map(|s| text_width(dc, &wide(s))).max().unwrap_or(0)
        };
        let name_w = max_w(dc, &|r| Some(&r.name));
        let note_w = if show_notes { max_w(dc, &|r| r.note.as_deref()) } else { 0 };
        SelectObject(dc, bold.into());
        let value_w = max_w(dc, &|r| Some(&r.value));
        let row_bar_w = if rows.iter().any(|r| r.progress.is_some() || !r.spark.is_empty()) { px(64) } else { 0 };
        let rows_w = if row_mode {
            [name_w, row_bar_w, value_w, note_w].iter().filter(|w| **w > 0).map(|w| w + col_gap).sum::<i32>() - col_gap
        } else {
            0
        };

        let h = if row_mode {
            (row_h * rows.len() as i32 + px(12)).max(px(38))
        } else {
            (if subs.len() > 1 { px(46) } else { px(38) }) + if bar { px(4) } else { 0 }
        };
        let content_h = h - if bar { px(6) } else { 0 };
        let mid_gap = if text_w > 0 && sub_w > 0 { gap } else { 0 };
        let w = (pad_l + icon_w + text_w + mid_gap + sub_w + rows_w + pad_r).max(h);

        // Draw onto an opaque background; the pill shape comes from the alpha pass below. A margin
        // around it holds the glow, the shadow and marks that reach outside.
        // The vine hangs below the pill, so it needs more room.
        let m = match deco.marks {
            Marks::Vine => px(16),
            _ if deco.outside() => px(12),
            _ => 0,
        };
        let (ww, hh) = (w + 2 * m, h + 2 * m);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ww,
                biHeight: -hh,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let Ok(bmp) = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
            SelectObject(dc, old_font);
            let _ = DeleteObject(big.into());
            let _ = DeleteObject(small.into());
            let _ = DeleteObject(bold.into());
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            return None;
        };
        let old_bmp = SelectObject(dc, bmp.into());
        let _ = SetViewportOrgEx(dc, m, m, None);
        let brush = CreateSolidBrush(colorref(pal.bg));
        FillRect(dc, &RECT { left: -m, top: -m, right: w + m, bottom: h + m }, brush);
        let _ = DeleteObject(brush.into());
        SetBkMode(dc, TRANSPARENT);

        let flags = DT_SINGLELINE | DT_NOPREFIX | DT_VCENTER | DT_LEFT;
        let text_x = pad_l + icon_w;
        // Bars and charts keep their own colours and stay opaque, like the icon.
        // `true`: only the pixels drawn there (a chart), not the whole box.
        let mut solid: Vec<(RECT, bool)> = Vec::new();
        if text_w > 0 {
            SelectObject(dc, big.into());
            SetTextColor(dc, colorref(pal.fg));
            let mut r = RECT { left: text_x, top: 0, right: text_x + text_w, bottom: content_h };
            DrawTextW(dc, &mut text, &mut r, flags);
        }
        if sub_w > 0 {
            SelectObject(dc, small.into());
            let left = text_x + text_w + mid_gap;
            let top = (content_h - line_h * subs.len() as i32) / 2;
            for (i, line) in subs.iter_mut().enumerate().filter(|(_, l)| !l.is_empty()) {
                // With a big text, the first line reads as the title; otherwise all are equal.
                SetTextColor(dc, colorref(if i == 0 && text_w == 0 { pal.fg } else { pal.dim }));
                let y = top + line_h * i as i32;
                let mut r = RECT { left, top: y, right: w, bottom: y + line_h };
                DrawTextW(dc, line, &mut r, flags);
            }
        }
        if row_mode {
            let top = (h - row_h * rows.len() as i32) / 2;
            for (i, row) in rows.iter().enumerate() {
                let (y0, y1) = (top + row_h * i as i32, top + row_h * (i as i32 + 1));
                let mut x = text_x;
                let cell = |dc: HDC, s: &str, font: HFONT, color: [u8; 3], width: i32, align: DRAW_TEXT_FORMAT, x: &mut i32| {
                    // DrawTextW reads the buffer even for zero characters, and an empty
                    // Vec's pointer is dangling, so empty cells are skipped.
                    if width == 0 || s.is_empty() {
                        *x += width + if width > 0 { col_gap } else { 0 };
                        return;
                    }
                    SelectObject(dc, font.into());
                    SetTextColor(dc, colorref(color));
                    let mut r = RECT { left: *x, top: y0, right: *x + width, bottom: y1 };
                    DrawTextW(dc, &mut wide(s), &mut r, DT_SINGLELINE | DT_NOPREFIX | DT_VCENTER | align);
                    *x += width + col_gap;
                };
                cell(dc, &row.name, small, pal.dim, name_w, DT_LEFT, &mut x);
                if row_bar_w > 0 {
                    if row.spark.len() > 1 {
                        let r = RECT { left: x, top: y0 + px(2), right: x + row_bar_w, bottom: y1 - px(2) };
                        draw_spark(dc, &row.spark, ok(row.level), pal.bg, r, px(1).max(1));
                        solid.push((RECT { top: r.top - px(1), ..r }, true));
                    } else if let Some(p) = row.progress {
                        let by = (y0 + y1) / 2 - px(2);
                        let track = CreateSolidBrush(colorref(track_rgb));
                        FillRect(dc, &RECT { left: x, top: by, right: x + row_bar_w, bottom: by + px(4) }, track);
                        solid.push((RECT { left: x, top: by, right: x + row_bar_w, bottom: by + px(4) }, false));
                        let _ = DeleteObject(track.into());
                        let fill = CreateSolidBrush(colorref(ok(row.level)));
                        let filled = x + (row_bar_w as f64 * p / 100.0).round().max(if p > 0.0 { 2.0 } else { 0.0 }) as i32;
                        FillRect(dc, &RECT { left: x, top: by, right: filled, bottom: by + px(4) }, fill);
                        let _ = DeleteObject(fill.into());
                    }
                    x += row_bar_w + col_gap;
                }
                cell(dc, &row.value, bold, pal.fg, value_w, DT_RIGHT, &mut x);
                cell(dc, row.note.as_deref().unwrap_or(""), small, pal.dim, note_w, DT_LEFT, &mut x);
            }
        }
        if let Some(p) = label.progress.filter(|_| bar) {
            let (x0, x1, y0) = (pad_l, w - pad_r, h - px(9));
            let track = CreateSolidBrush(colorref(track_rgb));
            FillRect(dc, &RECT { left: x0, top: y0, right: x1, bottom: y0 + px(3) }, track);
            solid.push((RECT { left: x0, top: y0, right: x1, bottom: y0 + px(3) }, false));
            let _ = DeleteObject(track.into());
            let fill = CreateSolidBrush(colorref(ok(label.level)));
            let filled = x0 + ((x1 - x0) as f64 * p / 100.0).round() as i32;
            FillRect(dc, &RECT { left: x0, top: y0, right: filled, bottom: y0 + px(3) }, fill);
            let _ = DeleteObject(fill.into());
        }
        let _ = GdiFlush();

        let pixels = std::slice::from_raw_parts_mut(bits as *mut u8, (ww * hh * 4) as usize);
        // What must keep its colours and stay opaque, 0-1 per pixel: the icon (by its alpha), bars.
        let mut keep = vec![0.0f64; (ww * hh) as usize];
        for (r, drawn_only) in &solid {
            for y in (r.top + m).max(0)..(r.bottom + m).min(hh) {
                for x in (r.left + m).max(0)..(r.right + m).min(ww) {
                    let i = ((y * ww + x) * 4) as usize;
                    let drawn = pixels[i] != pal.bg[2] || pixels[i + 1] != pal.bg[1] || pixels[i + 2] != pal.bg[0];
                    if drawn || !drawn_only {
                        keep[(y * ww + x) as usize] = 1.0;
                    }
                }
            }
        }
        // Icon: premultiplied source over the opaque background.
        if let Some(icon) = &icon {
            let (x0, y0) = (pad_l, (content_h - icon_size) / 2);
            for iy in 0..icon_size {
                for ix in 0..icon_size {
                    let si = ((iy * icon_size + ix) * 4) as usize;
                    let di = (((y0 + iy + m) * ww + x0 + ix + m) * 4) as usize;
                    let a = icon[si + 3] as u32;
                    keep[di / 4] = keep[di / 4].max(a as f64 / 255.0);
                    for c in 0..3 {
                        pixels[di + c] = (icon[si + c] as u32 + pixels[di + c] as u32 * (255 - a) / 255).min(255) as u8;
                    }
                }
            }
        }
        // Composite back to front, premultiplied for UpdateLayeredWindow: shadow, glow and the
        // glitch outline behind; the skin's background with its pattern, the text (with its
        // halo) and the border; marks in front. A glass skin lets the desktop through its
        // background (text and border stay opaque) and catches the light along its top edge.
        let opacity = snap.cfg.opacity.clamp(0.3, 1.0);
        let k = px(100) as f64 / 100.0;
        let bw = (pal.border_w * k).max(1.0);
        let flashing = pal.bg != plain_bg;
        let glass = if flashing { 1.0 } else { pal.glass };
        let contrast = (0..3).map(|c| (pal.fg[c] as f64 - pal.bg[c] as f64).abs()).fold(1.0, f64::max);
        let (wf, hf, mf) = (w as f64, h as f64, m as f64);
        let (wu, hu) = (ww as usize, hh as usize);
        // How far each pixel is from the background towards the text: 0 is background, 1 is ink.
        let ink: Vec<f64> = (0..wu * hu)
            .map(|j| {
                let i = j * 4;
                ((0..3).map(|c| (pixels[i + 2 - c] as f64 - pal.bg[c] as f64).abs()).fold(0.0, f64::max) / contrast).min(1.0).max(keep[j])
            })
            .collect();
        let halo = deco.ink_glow.filter(|_| !flashing).map(|_| blur(&ink, wu, hu, (2.0 * k).round().max(1.0) as usize));
        let bg = rgbf(pal.bg);
        let border_at = |x: f64, y: f64| -> [f64; 3] {
            if flashing {
                return rgbf(pal.border);
            }
            let b = match deco.border_to {
                Some(to) => mixf(rgbf(pal.border), to, (x / wf).clamp(0.0, 1.0)),
                None => rgbf(pal.border),
            };
            match pal.rim {
                Some(rim) => mixf(b, rim, (1.0 - y / (hf * 0.55)).clamp(0.0, 1.0) * 0.9),
                None => b,
            }
        };
        let fill_at = |x: f64, y: f64| -> [f64; 3] {
            if flashing {
                return bg;
            }
            let mut f = match deco.grad {
                Some(to) => mixf(bg, to, (y / hf).clamp(0.0, 1.0)),
                None => bg,
            };
            match deco.pattern {
                Pattern::None | Pattern::Scanlines => {}
                Pattern::Dots(col) => {
                    let cell = 9.0 * k;
                    let row = (y / cell).floor();
                    let shift = if row as i64 % 2 == 0 { 0.0 } else { cell / 2.0 };
                    let cx = (((x + shift) / cell).floor() + 0.5) * cell - shift;
                    let cy = (row + 0.5) * cell;
                    let cov = (1.7 * k - (x - cx).hypot(y - cy) + 0.5).clamp(0.0, 1.0);
                    f = mixf(f, col, cov);
                }
                Pattern::Waves(col) => {
                    for (amp, off, phase, a) in [(1.6, 7.0, 0.0, 0.55), (1.3, 11.0, 2.0, 0.28)] {
                        let yl = hf - off * k + amp * k * (x / (7.0 * k) + phase).sin();
                        let cov = (1.0 - (y - yl).abs() / (0.75 * k)).clamp(0.0, 1.0);
                        f = mixf(f, col, cov * a);
                    }
                }
                Pattern::Aurora => {
                    let tx = (x / wf).clamp(0.0, 1.0);
                    let col = if tx < 0.5 {
                        mixf(rgbf([0x5d, 0xff, 0xc0]), [0x3f, 0xd0, 0xff], tx * 2.0)
                    } else {
                        mixf(rgbf([0x3f, 0xd0, 0xff]), [0xb4, 0x7c, 0xff], tx * 2.0 - 1.0)
                    };
                    let yc = hf * 0.3 + 2.5 * k * (x / (14.0 * k)).sin();
                    let band = (-((y - yc) / (4.5 * k)).powi(2)).exp() * (0.32 + 0.14 * (x / (5.0 * k)).sin());
                    f = std::array::from_fn(|c| (f[c] + col[c] * band).min(255.0));
                }
                Pattern::Sheen => {
                    let top = 0.38 * (1.0 - y / (hf * 0.52)).clamp(0.0, 1.0).powf(1.5);
                    let bottom = 0.14 * ((y - hf * 0.78) / (hf * 0.22)).clamp(0.0, 1.0);
                    f = mixf(f, [255, 255, 255], top + bottom);
                }
                Pattern::Brushed => {
                    let row = (y / k).floor() as i64;
                    let streak = noise(row, 7) * 5.0 + noise(row, (x / (40.0 * k)) as i64) * 2.0;
                    // A soft band of light across the steel.
                    let band = 0.07 * (-((x - wf * 0.62 - (y - hf / 2.0) * 1.2) / (14.0 * k)).powi(2)).exp();
                    f = mixf(f.map(|v| v + streak), [255, 255, 255], band);
                }
                Pattern::Lamp(col) => {
                    let r = x.hypot(y - hf / 2.0) / (hf * 1.4);
                    f = mixf(f, col, 0.34 * (-r * r).exp());
                    let grain = noise((x / k * 1.7) as i64, (y / k * 1.7) as i64) * 7.0;
                    f = f.map(|v| v + grain);
                }
            }
            match deco.tab {
                Tab::None => {}
                Tab::Hazard if x < 9.0 * k => {
                    let stripe = ((x + y) / (5.0 * k)).floor() as i64 % 2 == 0;
                    f = rgbf(if stripe { [0xff, 0xc6, 0x1a] } else { [0x17, 0x18, 0x1a] });
                }
                Tab::Slant(col) if x < 6.0 * k + (hf - y) * 0.32 => {
                    let edge = (6.0 * k + (hf - y) * 0.32 - x).clamp(0.0, 1.0);
                    f = mixf(f, col, edge);
                }
                _ => {}
            }
            if let (Some(col), Some(h)) = (deco.ink_glow, halo.as_ref()) {
                let j = ((y + mf) as usize).min(hu - 1) * wu + ((x + mf) as usize).min(wu - 1);
                f = mixf(f, col, (h[j] * 1.8).min(1.0) * 0.75);
            }
            f
        };
        // Coverage of a dot of radius `r` at the rivets, offset by (`dx`, `dy`).
        let rivets = |x: f64, y: f64, r: f64, dx: f64, dy: f64| -> f64 {
            [(wf - 9.0 * k, 7.0 * k), (wf - 9.0 * k, hf - 7.0 * k)]
                .iter()
                .map(|(cx, cy)| (r - (x - cx - dx).hypot(y - cy - dy) + 0.5).clamp(0.0, 1.0))
                .fold(0.0, f64::max)
        };
        let brackets = |x: f64, y: f64| -> bool {
            let (o, len, th) = (3.0 * k, 7.0 * k, 1.5 * k);
            let (dl, dr, dt, db) = (x + o, wf + o - x, y + o, hf + o - y);
            let near = |d: f64, n: f64| (0.0..n).contains(&d);
            let horizontal = (near(dt, th) || near(db, th)) && (near(dl, len) || near(dr, len));
            let vertical = (near(dl, th) || near(dr, th)) && (near(dt, len) || near(db, len));
            horizontal || vertical
        };
        let ivy = if matches!(deco.marks, Marks::Vine) { ivy_layer(ww, hh, m, w, h, k) } else { None };
        // Pixels of the halo window (over the pill, all of the margin) and of the pill itself.
        let mut halo_px = vec![0u8; (ww * hh * 4) as usize];
        let mut body_px = vec![0u8; (w * h * 4) as usize];
        for yy in 0..hh {
            for xx in 0..ww {
                let j = (yy * ww + xx) as usize;
                let i = j * 4;
                let (x, y) = (xx as f64 - mf + 0.5, yy as f64 - mf + 0.5);
                let d = outline_distance(pal.shape, k, wf, hf, x, y);
                let outer = (0.5 - d).clamp(0.0, 1.0);
                let inner = (0.5 - d - bw).clamp(0.0, 1.0);
                // Halo: shadow, glow and the glitch outline where the pill does not cover them,
                // then the marks over everything.
                let mut acc = [0.0f64; 4];
                if let Some(sh) = deco.shadow {
                    let ds = outline_distance(pal.shape, k, wf, hf, x, y - sh.dy * k);
                    let t = (ds / (sh.blur * k).max(0.6)).clamp(0.0, 1.0);
                    over(&mut acc, rgbf(sh.color), sh.alpha * (1.0 - t).powi(2) * (1.0 - outer));
                }
                if let Some(g) = deco.glow.filter(|_| d > 0.0) {
                    let color = if deco.border_to.is_some() { border_at(x, y) } else { rgbf(g.color) };
                    over(&mut acc, color, g.alpha * (-(d / (g.radius * k)).powi(2)).exp() * (1.0 - outer));
                }
                if let Some(col) = deco.ghost {
                    let dg = outline_distance(pal.shape, k, wf, hf, x - 2.0 * k, y + 1.0 * k);
                    over(&mut acc, rgbf(col), 0.85 * (1.0 - (dg + 0.5 * k).abs() / (0.7 * k)).clamp(0.0, 1.0) * (1.0 - outer));
                }
                let mut body = [0.0f64; 4];
                if outer > 0.0 {
                    let t = ink[j];
                    let fill = fill_at(x, y);
                    // The text keeps its own colour; the background under it becomes the skin's.
                    let mut col: [f64; 3] =
                        std::array::from_fn(|c| pixels[i + 2 - c] as f64 - (1.0 - t) * bg[c] + (1.0 - t) * glass * fill[c]);
                    let mut a = t + (1.0 - t) * glass;
                    let bc = border_at(x, y);
                    if deco.double {
                        let ring = 0.85 * (1.0 - (d + bw + 2.0 * k).abs() / (0.6 * k)).clamp(0.0, 1.0);
                        col = std::array::from_fn(|c| bc[c] * ring + col[c] * (1.0 - ring));
                        a = ring + a * (1.0 - ring);
                    }
                    if matches!(deco.pattern, Pattern::Scanlines) && !flashing && (yy / (k.round() as i32).max(1)) % 2 == 1 {
                        col = col.map(|v| v * 0.8);
                    }
                    let col: [f64; 3] = std::array::from_fn(|c| col[c] * inner + bc[c] * (1.0 - inner));
                    let a = a * inner + (1.0 - inner);
                    body = [col[0] * outer, col[1] * outer, col[2] * outer, a * outer];
                }
                match deco.marks {
                    Marks::None => {}
                    Marks::Brackets(col) => {
                        if brackets(x, y) {
                            over(&mut acc, rgbf(col), 1.0);
                        }
                    }
                    Marks::Rivets(col) => {
                        over(&mut acc, rgbf(col), rivets(x, y, 1.8 * k, 0.0, 0.0));
                        // Lit from the top left.
                        over(&mut acc, [255.0; 3], 0.6 * rivets(x, y, 0.7 * k, -0.5 * k, -0.5 * k));
                    }
                    Marks::Diamonds(col) => {
                        let dd = [(0.0, hf / 2.0), (wf, hf / 2.0)].iter().map(|(cx, cy)| (x - cx).abs() + (y - cy).abs()).fold(f64::MAX, f64::min);
                        over(&mut acc, rgbf(col), (4.0 * k - dd + 0.5).clamp(0.0, 1.0));
                        over(&mut acc, bg, (1.6 * k - dd + 0.5).clamp(0.0, 1.0));
                    }
                    Marks::Vine => {
                        if let Some(v) = ivy.as_ref().map(|l| l[j]) {
                            for c in 0..3 {
                                acc[c] = v[c] + acc[c] * (1.0 - v[3]);
                            }
                            acc[3] = v[3] + acc[3] * (1.0 - v[3]);
                        }
                    }
                }
                let write = |out: &mut [u8], at: usize, v: [f64; 4]| {
                    let alpha = (v[3] * opacity).clamp(0.0, 1.0);
                    for c in 0..3 {
                        out[at + 2 - c] = (v[c] * opacity).clamp(0.0, alpha * 255.0).round() as u8;
                    }
                    out[at + 3] = (alpha * 255.0).round() as u8;
                };
                write(&mut halo_px, i, acc);
                let (bx, by) = (xx - m, yy - m);
                if (0..w).contains(&bx) && (0..h).contains(&by) {
                    write(&mut body_px, ((by * w + bx) * 4) as usize, body);
                }
            }
        }

        let pos = dragged_to(hwnd).unwrap_or_else(|| place(hwnd, &snap, w, h));
        // A vine hangs below its pill; the next one in the stack leaves room for it.
        let hangs = if matches!(deco.marks, Marks::Vine) { px(10) } else { 0 };
        let stacked = snap.spot.is_none().then_some(h + px(STACK_GAP) + hangs);
        let click_through = snap.click_through;
        let affinity = if snap.cfg.hide_from_capture { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };

        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let transparent = WS_EX_TRANSPARENT.0 as isize;
        let ex = if click_through { ex | transparent } else { ex & !transparent };
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        let _ = SetWindowDisplayAffinity(hwnd, affinity);

        present(hwnd, screen, pos, w, h, &body_px);
        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        // The halo: made the first time a skin draws outside the pill, hidden when none does.
        let halo = halo_of(hwnd).map(|(h, _)| h).or_else(|| if m > 0 { create_halo(hwnd) } else { None });
        if let Some(halo) = halo {
            LOCAL.with_borrow_mut(|l| l.halos.insert(hwnd.0 as isize, (halo, m)));
            if m > 0 {
                let _ = SetWindowDisplayAffinity(halo, affinity);
                present(halo, screen, POINT { x: pos.x - m, y: pos.y - m }, ww, hh, &halo_px);
                let _ = ShowWindow(halo, SW_SHOWNOACTIVATE);
            } else {
                let _ = ShowWindow(halo, SW_HIDE);
            }
        }

        SelectObject(dc, old_bmp);
        SelectObject(dc, old_font);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteObject(big.into());
        let _ = DeleteObject(small.into());
        let _ = DeleteObject(bold.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        LOCAL.with_borrow_mut(|l| l.drawn.insert(key, Drawn { snap, w, h, stacked }));
        stacked
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_skin_has_a_pill_look() {
        let glyx = look("glyx", true, None);
        for (skin, schemes) in crate::config::SKINS {
            for scheme in *schemes {
                let l = look(skin, *scheme == "dark", None);
                assert!(l.glass > 0.5 && l.glass <= 1.0, "{skin}");
                assert_ne!(l.bg, l.fg, "{skin} {scheme}");
                if *skin != "glyx" {
                    assert_ne!(l, glyx, "{skin} {scheme} falls back to Glyx");
                }
            }
        }
    }

    #[test]
    fn a_chosen_accent_colours_the_bars_but_not_tet() {
        assert_eq!(look("ocean", true, Some("#7aa2f7")).accent, [0x7a, 0xa2, 0xf7]);
        assert_eq!(look("ocean", true, Some("#abc")).accent, [0xaa, 0xbb, 0xcc]);
        assert_eq!(look("ocean", true, Some("blue")).accent, look("ocean", true, None).accent);
        assert_eq!(look("tet", false, Some("#7aa2f7")).accent, look("tet", false, None).accent);
    }

    #[test]
    fn an_ok_bar_never_looks_like_an_alert() {
        for skin in ["project", "mecha", "nasa", "lofi", "tet"] {
            let l = look(skin, true, None);
            assert_eq!(l.accent, l.fg, "{skin}");
        }
        let red = look("ocean", true, Some("#ff3344"));
        assert_eq!(red.accent, red.fg);
        assert_eq!(look("ocean", true, None).accent, [0x3e, 0xe6, 0xd0]);
    }
}
