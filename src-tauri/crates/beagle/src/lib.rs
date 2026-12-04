//! Beage, the puppy desktop pet, native: the page `sprite_video.html`'s DESKTOP mode ported to Rust
//! and drawn by software compositing onto small Win32 layered windows (no WebView). Approach A
//! prototype (branch exp/native-beagle). Specs: research/native/spec/{clips,toys,interact,draw}.md
//! in the beage-pet repo; assets: research/native/out (stage_native.py).
//!
//! A crate of its own in Glyx's workspace, Windows only: `examples/beagle.rs` runs the pup alone,
//! and the Glyx wiring lives in the app's `src/pet_host.rs` (glyx.yml `pet`, the tray's Show /
//! Hide pet). The files of `brain/`, `events`, `meta` and `scene` are also built as a WASM module
//! (src-tauri/pet-brain-wasm includes them with `#[path]`), so they name each other by `super::`
//! paths, never `crate::`.
//!
//! - `brain/`: behaviour, pure (no Win32); `scene`, `events`, `meta`: shared types (frozen).
//! - `render/`, `assets`: pixels. `window/`: the thread, layered windows, input, menu.
//! - `wasm/`: the brain run from a pet folder's `brain.wasm` in a sandbox (wasmi), instead of `brain/`.
//!
//! Public API (this file; owner: task WINDOW): [`start`] -> [`Handle`].

#![cfg(windows)]

pub mod assets;
pub mod brain;
pub mod events;
pub mod meta;
pub mod render;
pub mod scene;
pub mod wasm;
mod window;

use std::path::PathBuf;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

pub use brain::BrainApi;
pub use events::{MenuId, PetEvent};

/// Makes the pet's brain on its thread from what [`brain::Brain::new`] takes (meta, screen, text
/// measure, seed, now ms). [`wasm::for_folder`] gives one that runs a pet folder's `brain.wasm`.
pub type BrainFactory = Box<
    dyn FnOnce(Arc<meta::Meta>, scene::Screen, Box<dyn scene::TextMeasure>, u64, f64) -> Result<Box<dyn BrainApi>, String>
        + Send,
>;

/// How to run the pet.
pub struct Config {
    /// The staged assets folder (beagle.json, sheets/, props/, tail.png, blink.png).
    pub assets: PathBuf,
    /// Hide while an app is full screen (`SHQueryUserNotificationState`), checked every 1.5 s.
    pub hide_fullscreen: bool,
    /// Log a stats line at info every 10 s: ticks, presents per surface, brain and render ms.
    pub stats: bool,
    /// Called on the pet's thread when it has closed (goodbye done, `stop`, or a fatal error).
    pub on_exit: Option<Box<dyn FnOnce() + Send>>,
    /// Test hook: write the surfaces as PNG files to this folder every 2 s for the first 40 s and
    /// once a note has opened (window/dump.rs). None in normal use.
    pub dump: Option<PathBuf>,
    /// Makes the brain; None: the native [`brain::Brain`].
    pub brain: Option<BrainFactory>,
}

/// The running pet. Commands are queued to its thread and it is woken with a posted message.
pub struct Handle {
    tx: Sender<events::Command>,
    /// The thread's message window (HWND as isize), 0 once closed.
    hwnd: std::sync::Arc<AtomicIsize>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

/// Starts the pet's thread on the primary monitor: loads the assets, opens the windows, runs the
/// entrance. Errors (assets missing, window class) are returned before any window shows.
pub fn start(cfg: Config) -> Result<Handle, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let spawned = window::spawn(cfg, rx)?;
    Ok(Handle { tx, hwnd: spawned.hwnd, thread: Mutex::new(Some(spawned.thread)) })
}

impl Handle {
    fn send(&self, c: events::Command) {
        if self.tx.send(c).is_ok() {
            window::wake(self.hwnd.load(Ordering::Acquire));
        }
    }

    /// A letter: the pup fetches it and shows a note (toys.md MSG-3..7).
    pub fn letter(&self, app: &str, title: &str, text: &str) {
        self.send(events::Command::Event(PetEvent::letter(app, title, text)));
    }

    /// Any shell event (`{level, app, icon, title, text, kind}`), MSG-1.
    pub fn event(&self, ev: PetEvent) {
        self.send(events::Command::Event(ev));
    }

    /// A tray menu pick (MENU-6).
    pub fn menu(&self, id: MenuId) {
        self.send(events::Command::Tray(id));
    }

    /// Run off the screen, then close (CLIPS-51).
    pub fn goodbye(&self) {
        self.send(events::Command::Goodbye);
    }

    pub fn show(&self) {
        self.send(events::Command::Show);
    }

    pub fn hide(&self) {
        self.send(events::Command::Hide);
    }

    /// Close at once.
    pub fn stop(&self) {
        self.send(events::Command::Stop);
    }

    pub fn running(&self) -> bool {
        self.hwnd.load(Ordering::Acquire) != 0
    }

    /// Waits for the thread to end.
    pub fn join(&self) {
        if let Some(t) = self.thread.lock().ok().and_then(|mut g| g.take()) {
            let _ = t.join();
        }
    }
}
