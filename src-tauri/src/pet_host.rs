//! The native Beage pup (experiment, the `glyx-beagle` crate, crates/beagle): started and stopped from `glyx.yml`'s `pet`
//! key, shown and hidden from the tray, and handed Glyx's own notifications as letters.
//!
//! The pup's own Quit, and its goodbye run, close its windows and thread; for Glyx that only
//! hides it, and the tray's "Show pet" starts it again. Unset `pet` stops it.
//!
//! A `brain.wasm` in the pet's folder runs as its brain in a sandbox (`beagle::wasm`). A module
//! that does not load, or that faults while it runs (a trap, out of fuel, a bad reply), leaves the
//! pet [`Status::Failed`] like broken assets do: the reason is in the log, and a reload retries. A
//! reload that finds another `brain.wasm` (added, replaced, removed) starts a pet on screen again.

use tauri::{AppHandle, Manager, Runtime};

use crate::state::AppState;

/// What the tray shows for the pet.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// No `pet` in glyx.yml: no tray item.
    Off,
    Shown,
    Hidden,
    /// Its assets or its `brain.wasm` did not load, or that brain faulted while it ran (the reason
    /// is in the log): the tray says so; a reload retries.
    Failed,
}

/// Starts, restarts or stops the pet to match glyx.yml, at startup and after each reload. An
/// unchanged `pet` keeps the pet as it is, shown or hidden.
pub fn sync<R: Runtime>(app: &AppHandle<R>) {
    let assets = {
        let state = app.state::<AppState>();
        let rt = state.runtime.read().unwrap();
        rt.config.pet.as_ref().map(|p| state.paths.config_dir.join(&p.assets))
    };
    apply(assets);
}

#[cfg(windows)]
pub use imp::{apply, letter, on_change, status, toggle};

#[cfg(not(windows))]
pub fn apply(_assets: Option<std::path::PathBuf>) {}
#[cfg(not(windows))]
pub fn toggle() {}
#[cfg(not(windows))]
pub fn status() -> Status {
    Status::Off
}
#[cfg(not(windows))]
pub fn letter(_title: &str, _body: &str) {}
#[cfg(not(windows))]
pub fn on_change(_cb: impl Fn(Status) + Send + Sync + 'static) {}

#[cfg(windows)]
mod imp {
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::SystemTime;

    use super::Status;

    /// The `app` of the letters Glyx sends.
    const APP: &str = "Glyx";

    /// The pet folder's brain.wasm as a start found it: its size and time, None without one. A
    /// reload that finds another restarts a pet on screen with it.
    pub(super) type BrainStamp = Option<(u64, Option<SystemTime>)>;

    pub(super) fn brain_stamp(assets: &Path) -> BrainStamp {
        std::fs::metadata(assets.join(beagle::wasm::FILE)).ok().map(|m| (m.len(), m.modified().ok()))
    }

    /// What a reload does to the pet ([`Host::reload`]).
    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum Reload {
        Keep,
        /// Another folder (or none), or a retry after a failure: start afresh, shown.
        Replace,
        /// Same folder, another brain.wasm, and the pet is on screen: start it again with that.
        Restart,
    }

    #[derive(Default)]
    pub(super) struct Host {
        /// From glyx.yml; None = no pet.
        pub(super) assets: Option<PathBuf>,
        /// The brain.wasm the last start found.
        pub(super) brain: BrainStamp,
        /// The user wants it on screen (cleared by Hide pet, the pup's Quit, or a failed start).
        pub(super) wanted: bool,
        /// The running pet; None while it starts or after it closed.
        pub(super) pet: Option<Arc<beagle::Handle>>,
        /// Counts starts, so a start or an exit of a pet since replaced is ignored.
        pub(super) gen: u64,
        /// The last start failed (missing or broken assets or brain.wasm), or its brain faulted.
        pub(super) failed: bool,
    }

    impl Host {
        pub(super) fn status(&self) -> Status {
            match (&self.assets, self.failed, self.wanted) {
                (None, ..) => Status::Off,
                (Some(_), true, _) => Status::Failed,
                (Some(_), false, true) => Status::Shown,
                (Some(_), false, false) => Status::Hidden,
            }
        }

        /// Closes the current pet at once, and forgets it.
        fn stop(&mut self) {
            self.gen += 1;
            if let Some(p) = self.pet.take() {
                p.stop();
            }
        }

        /// Starts a new pet off this thread: reading brain.wasm and loading the sheets take a
        /// moment; the brain itself is made on the pet's own thread.
        fn start(&mut self) {
            self.stop();
            let Some(assets) = self.assets.clone() else { return };
            self.wanted = true;
            self.failed = false;
            self.brain = brain_stamp(&assets);
            let gen = self.gen;
            let spawned = std::thread::Builder::new().name("glyx-pet-start".into()).spawn(move || {
                let fault = beagle::wasm::Fault::default();
                let started = beagle::wasm::for_folder(&assets, fault.clone()).and_then(|brain| {
                    let on_exit = Box::new(move || exited(gen, fault.get().cloned()));
                    beagle::start(beagle::Config { assets, hide_fullscreen: true, stats: false, on_exit: Some(on_exit), dump: None, brain })
                });
                let mut h = host().lock().unwrap();
                let s = match started {
                    Ok(p) => {
                        h.started(gen, p);
                        None
                    }
                    Err(e) => {
                        log::warn!("pet: {e}");
                        h.start_failed(gen)
                    }
                };
                drop(h);
                if let Some(s) = s {
                    changed(s);
                }
            });
            if let Err(e) = spawned {
                log::warn!("pet: cannot start: {e}");
                self.wanted = false;
                self.failed = true;
            }
        }

        /// A start of `gen` is up: keep its handle, unless a newer start replaced it, or it has
        /// already closed (its brain can fault on the first tick, before this runs).
        fn started(&mut self, gen: u64, p: beagle::Handle) {
            if self.gen == gen && p.running() {
                self.pet = Some(Arc::new(p));
            } else {
                p.stop();
            }
        }

        /// A start of `gen` failed: Failed, unless a newer start replaced it. The new status.
        pub(super) fn start_failed(&mut self, gen: u64) -> Option<Status> {
            if self.gen != gen {
                return None;
            }
            self.wanted = false;
            self.failed = true;
            Some(self.status())
        }

        /// The pet of `gen` closed: its Quit, the end of its goodbye, `stop`, or its WASM brain's
        /// `fault` (then Failed, not Hidden: Show pet would only fault again). The new status.
        pub(super) fn exited(&mut self, gen: u64, fault: Option<&str>) -> Option<Status> {
            if self.gen != gen {
                return None;
            }
            if let Some(why) = fault {
                log::warn!("pet: its brain.wasm stopped ({why}); the pet is unavailable until a reload");
                self.failed = true;
            }
            self.pet = None;
            self.wanted = false;
            Some(self.status())
        }

        /// What a reload with `assets`, holding `brain`, does.
        pub(super) fn reload(&self, assets: &Option<PathBuf>, brain: &BrainStamp) -> Reload {
            if self.assets != *assets || self.failed {
                Reload::Replace
            } else if self.assets.is_some() && self.wanted && self.brain != *brain {
                Reload::Restart
            } else {
                // A hidden pet reads its brain.wasm again when Show pet starts it.
                Reload::Keep
            }
        }
    }

    fn host() -> &'static Mutex<Host> {
        static HOST: OnceLock<Mutex<Host>> = OnceLock::new();
        HOST.get_or_init(Mutex::default)
    }

    static ON_CHANGE: OnceLock<Box<dyn Fn(Status) + Send + Sync>> = OnceLock::new();

    /// The pet's state now (for the tray, which reads it on the main thread).
    pub fn status() -> Status {
        host().lock().unwrap().status()
    }

    /// Told when the tray item should change (called outside the pet's lock, from any thread).
    pub fn on_change(cb: impl Fn(Status) + Send + Sync + 'static) {
        let _ = ON_CHANGE.set(Box::new(cb));
    }

    fn changed(s: Status) {
        if let Some(cb) = ON_CHANGE.get() {
            cb(s);
        }
    }

    /// On the pet's thread once it has closed ([`Host::exited`]).
    fn exited(gen: u64, fault: Option<String>) {
        let s = host().lock().unwrap().exited(gen, fault.as_deref());
        if let Some(s) = s {
            changed(s);
        }
    }

    pub fn apply(assets: Option<PathBuf>) {
        // Looked at before the lock: a file system call.
        let brain = assets.as_deref().map(brain_stamp).unwrap_or_default();
        let mut h = host().lock().unwrap();
        match h.reload(&assets, &brain) {
            // The same folder and brain again keep the pet as it is, shown or hidden.
            Reload::Keep => return,
            Reload::Restart => {
                log::info!("pet: {} changed; starting the pet again", beagle::wasm::FILE);
                h.start();
            }
            // Another folder, or a retry after a failure.
            Reload::Replace => {
                h.assets = assets;
                h.stop();
                h.wanted = false;
                h.failed = false;
                if h.assets.is_some() {
                    h.start();
                }
            }
        }
        let s = h.status();
        drop(h);
        changed(s);
    }

    /// The tray's "Show pet" / "Hide pet". Hiding runs the pup off the screen (its windows and
    /// thread close at the end); showing starts it again with its entrance.
    pub fn toggle() {
        let mut h = host().lock().unwrap();
        if h.assets.is_none() {
            return;
        }
        if h.wanted {
            h.wanted = false;
            match &h.pet {
                Some(p) => p.goodbye(),
                // Still starting: drop that start.
                None => h.stop(),
            }
        } else {
            h.start();
        }
        let s = h.status();
        drop(h);
        changed(s);
    }

    /// A Glyx notification, as a letter the pup fetches (only while it is on screen).
    pub fn letter(title: &str, body: &str) {
        let h = host().lock().unwrap();
        if let (true, Some(p)) = (h.wanted, h.pet.as_ref().filter(|p| p.running())) {
            p.letter(APP, title, body);
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::config;

    #[test]
    fn pet_key() {
        assert_eq!(config::parse("pages: []").unwrap().pet, None);
        let cfg = config::parse("pet: { assets: beagle }").unwrap();
        assert_eq!(cfg.pet.as_ref().map(|p| p.assets.as_path()), Some(std::path::Path::new("beagle")));
        assert_eq!(config::parse("pet: { assets: beagle, size: 2 }").unwrap().pet.map(|p| p.assets), Some("beagle".into()));
        // Unset, it is not written back.
        let written = config::to_yaml(&serde_json::to_value(config::Config::default()).unwrap()).unwrap();
        assert!(!written.contains("pet"));
    }

    #[cfg(windows)]
    mod host {
        use std::path::PathBuf;

        use super::super::imp::{brain_stamp, Host, Reload};
        use super::super::Status;

        fn shown() -> Host {
            Host { assets: Some(PathBuf::from("beagle")), wanted: true, gen: 3, ..Host::default() }
        }

        #[test]
        fn a_brain_fault_leaves_the_pet_failed_until_a_reload() {
            let mut h = shown();
            assert_eq!(h.exited(3, Some("tick: pet_tick: out of fuel")), Some(Status::Failed));
            assert!(h.failed && !h.wanted);
            // A reload of the same folder retries.
            assert_eq!(h.reload(&h.assets.clone(), &None), Reload::Replace);
        }

        #[test]
        fn a_quit_without_a_fault_only_hides_the_pet() {
            let mut h = shown();
            assert_eq!(h.exited(3, None), Some(Status::Hidden));
            assert_eq!(h.reload(&h.assets.clone(), &None), Reload::Keep);
        }

        #[test]
        fn an_exit_or_failure_of_a_replaced_start_is_ignored() {
            let mut h = shown();
            assert_eq!(h.exited(2, Some("trap")), None);
            assert_eq!(h.start_failed(2), None);
            assert_eq!(h.status(), Status::Shown);
            assert_eq!(h.start_failed(3), Some(Status::Failed));
        }

        #[test]
        fn a_new_brain_wasm_restarts_a_shown_pet_on_reload() {
            let mut h = shown();
            let same = h.assets.clone();
            let built = Some((269_062, None));
            assert_eq!(h.reload(&same, &None), Reload::Keep);
            assert_eq!(h.reload(&same, &built), Reload::Restart);
            h.brain = built;
            assert_eq!(h.reload(&same, &None), Reload::Restart, "removed");
            // Hidden: Show pet reads it when it starts the pet.
            h.wanted = false;
            assert_eq!(h.reload(&same, &None), Reload::Keep);
            assert_eq!(h.reload(&Some(PathBuf::from("other")), &None), Reload::Replace);
            assert_eq!(h.reload(&None, &None), Reload::Replace);
        }

        #[test]
        fn the_stamp_sees_brain_wasm_come_and_go() {
            let d = std::env::temp_dir().join(format!("glyx-pet-stamp-{}", std::process::id()));
            std::fs::create_dir_all(&d).unwrap();
            assert_eq!(brain_stamp(&d), None);
            std::fs::write(d.join("brain.wasm"), b"\0asm").unwrap();
            assert_eq!(brain_stamp(&d).map(|s| s.0), Some(4));
            let _ = std::fs::remove_dir_all(&d);
        }
    }
}
