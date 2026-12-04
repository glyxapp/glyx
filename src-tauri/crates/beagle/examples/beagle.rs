//! Runs the native Beage pup alone on the primary monitor (approach A prototype).
//!
//! `cargo run -p glyx-beagle --example beagle -- [assets folder] [--seconds N] [--letter] [--dump DIR] [--wasm PATH]
//! [--seed N] [--bench]`; the folder (or
//! `GLYX_BEAGLE_DIR`) is the one written by the beage-pet repo's research/native/stage_native.py
//! (beagle.json, sheets/, props/, tail.png, blink.png).
//!
//! - `--seconds N`: say goodbye after N s (the pup runs off), close for good 8 s later, exit 0.
//! - `--letter`: send a test letter after 8 s.
//! - `--dump DIR`: write the surfaces as PNG files to DIR (every 2 s for the first 40 s, and once
//!   a note has opened): `<t>_<layer>.png` each, `<t>_all.png` composited over grey.
//! - `--wasm PATH`: run the brain from a WASM module (src-tauri/pet-brain-wasm) in the app's sandbox
//!   (src/wasm) instead of natively. Without it, the assets folder's `brain.wasm` runs, if
//!   it has one, as in Glyx.
//! - `--seed N`: the brain's random seed (by default the clock's), so that runs compare.
//! - `--bench`: no windows; time the brain per tick over a scripted session (beagle-wasm/bench.rs),
//!   natively and, with a WASM brain, in WASM, then exit.
//! - stdin, one command per line: `letter`, `ball`, `home`, `sleep`, `auto`, `follow`, `test`,
//!   `hide`, `show`, `goodbye`, `stop`, or `event {json}` (a shell `pet-event` payload).
//!
//! Logs go to stderr at info (`RUST_LOG=debug` for sounds and more), with a stats line every 10 s.
//! Quit from the pup's right-click menu; Ctrl+C also ends it.

/// The WASM brain's tooling (its host is the crate's src/wasm): scripted session,
/// micro-benchmark, parity test.
#[cfg(windows)]
mod tools {
    #[path = "../beagle-wasm/bench.rs"]
    pub mod bench;
    #[cfg(test)]
    #[path = "../beagle-wasm/parity.rs"]
    mod parity;
    #[path = "../beagle-wasm/script.rs"]
    pub mod script;
}

#[cfg(windows)]
mod logger {
    use std::io::Write;
    use std::time::Instant;

    /// The smallest `log` backend: one line per record to stderr, seconds since start first.
    struct Stderr(log::LevelFilter, Instant);

    impl log::Log for Stderr {
        fn enabled(&self, m: &log::Metadata) -> bool {
            m.level() <= self.0
        }

        fn log(&self, r: &log::Record) {
            if self.enabled(r.metadata()) {
                let t = self.1.elapsed().as_secs_f64();
                let _ = writeln!(std::io::stderr().lock(), "{t:8.3} [{} {}] {}", r.level(), r.target(), r.args());
            }
        }

        fn flush(&self) {}
    }

    /// Level from `RUST_LOG` (error, warn, info, debug, trace), default info.
    pub fn init() {
        let level = std::env::var("RUST_LOG").ok().and_then(|s| s.parse().ok()).unwrap_or(log::LevelFilter::Info);
        if log::set_boxed_logger(Box::new(Stderr(level, Instant::now()))).is_ok() {
            log::set_max_level(level);
        }
    }
}

#[cfg(windows)]
struct Args {
    dir: std::ffi::OsString,
    seconds: Option<f64>,
    letter: bool,
    dump: Option<std::path::PathBuf>,
    wasm: Option<std::path::PathBuf>,
    seed: Option<u64>,
    bench: bool,
}

#[cfg(windows)]
fn args() -> Result<Args, String> {
    let mut dir = None;
    let mut seconds = None;
    let mut letter = false;
    let mut dump = None;
    let mut wasm = None;
    let mut bench = false;
    let mut seed = None;
    let mut it = std::env::args_os().skip(1);
    while let Some(a) = it.next() {
        match a.to_str() {
            Some("--seconds") => {
                let n = it.next().and_then(|v| v.to_str().and_then(|s| s.parse::<f64>().ok()));
                seconds = Some(n.filter(|n| *n > 0.0).ok_or("--seconds needs a positive number")?);
            }
            Some("--letter") => letter = true,
            Some("--dump") => dump = Some(it.next().ok_or("--dump needs a folder")?.into()),
            Some("--wasm") => wasm = Some(it.next().ok_or("--wasm needs a .wasm file")?.into()),
            Some("--seed") => {
                let n = it.next().and_then(|v| v.to_str().and_then(|s| s.parse::<u64>().ok()));
                seed = Some(n.ok_or("--seed needs a whole number")?);
            }
            Some("--bench") => bench = true,
            Some(s) if s.starts_with("--") => return Err(format!("unknown option {s}")),
            _ => dir = Some(a),
        }
    }
    let dir = dir.or_else(|| std::env::var_os("GLYX_BEAGLE_DIR")).ok_or("no assets folder (argument or GLYX_BEAGLE_DIR)")?;
    Ok(Args { dir, seconds, letter, dump, wasm, seed, bench })
}

/// Reads commands from stdin until it closes (a background run has none: the thread just ends).
#[cfg(windows)]
fn stdin_commands(pet: std::sync::Arc<beagle::Handle>) {
    use beagle::{MenuId, PetEvent};
    use std::io::BufRead;

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let (cmd, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
        let menu = |id| pet.menu(id);
        match cmd {
            "" => {}
            "letter" => pet.letter("Glyx", "Test letter", "A letter typed on stdin."),
            "event" => pet.event(PetEvent::from_json(rest)),
            "ball" => menu(MenuId::Ball),
            "home" => menu(MenuId::Home),
            "sleep" => menu(MenuId::Sleep),
            "auto" => menu(MenuId::Auto),
            "follow" => menu(MenuId::Follow),
            "test" => menu(MenuId::Test),
            "hide" => pet.hide(),
            "show" => pet.show(),
            "goodbye" => pet.goodbye(),
            "stop" => pet.stop(),
            _ => log::warn!("beagle: unknown command {cmd:?}"),
        }
    }
}

/// The WASM module for `--bench`: `--wasm PATH`, else the assets folder's brain.wasm, else None.
#[cfg(windows)]
fn wasm_module(args: &Args) -> Result<Option<std::sync::Arc<Vec<u8>>>, String> {
    let (path, bytes) = match &args.wasm {
        Some(path) => (path.clone(), beagle::wasm::read(path)?),
        None => match beagle::wasm::module_in(std::path::Path::new(&args.dir))? {
            Some(found) => found,
            None => {
                log::info!("beagle: no --wasm and no {} in {}: the built-in brain only", beagle::wasm::FILE, std::path::Path::new(&args.dir).display());
                return Ok(None);
            }
        },
    };
    log::info!("beagle: benching {} ({} KB)", path.display(), bytes.len() / 1024);
    Ok(Some(bytes.into()))
}

/// The WASM brain: `--wasm PATH`, else the assets folder's brain.wasm as in Glyx (its
/// `beagle::wasm::for_folder`), else None (native).
#[cfg(windows)]
fn wasm_brain(args: &Args) -> Result<Option<beagle::BrainFactory>, String> {
    use beagle::wasm::{factory, for_folder, read, Fault};
    match &args.wasm {
        Some(path) => Ok(Some(factory(read(path)?.into(), Fault::default()))),
        None => {
            log::info!("beagle: no --wasm: the assets folder's brain.wasm runs if it has one, as in Glyx");
            for_folder(std::path::Path::new(&args.dir), Fault::default())
        }
    }
}

/// The brain the window layer makes: `make`, else native (None unless `--seed` fixes the seed,
/// which replaces the clock's the window layer passes).
#[cfg(windows)]
fn brain_factory(make: Option<beagle::BrainFactory>, seed: Option<u64>) -> Option<beagle::BrainFactory> {
    use beagle::BrainApi;
    let Some(fixed) = seed else { return make };
    log::info!("beagle: seed {fixed}");
    let make: beagle::BrainFactory = make.unwrap_or_else(|| {
        Box::new(|meta, screen, text, seed, now| Ok(Box::new(beagle::brain::Brain::new(meta, screen, text, seed, now)) as Box<dyn BrainApi>))
    });
    Some(Box::new(move |meta, screen, text, _, now| make(meta, screen, text, fixed, now)))
}

#[cfg(windows)]
fn main() {
    use std::sync::Arc;
    use std::time::{Duration, Instant};
    use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};

    /// When `--letter` sends its letter.
    const LETTER_AT: Duration = Duration::from_secs(8);
    /// After the goodbye: close for good if the pup is still there (its own timer is 7 s).
    const STOP_AFTER: f64 = 8.0;

    logger::init();
    let args = match args() {
        Ok(a) => a,
        Err(e) => {
            log::error!("beagle: {e}\nusage: beagle [assets folder] [--seconds N] [--letter] [--dump DIR] [--wasm PATH] [--seed N] [--bench]");
            std::process::exit(2);
        }
    };
    if args.bench {
        let dir = std::path::PathBuf::from(&args.dir);
        let r = wasm_module(&args).and_then(|wasm| beagle::meta::Meta::load(&dir).and_then(|m| tools::bench::run(Arc::new(m), wasm)));
        if let Err(e) = r {
            log::error!("beagle: {e}");
            std::process::exit(1);
        }
        return;
    }
    // Physical px from GetCursorPos and the monitor APIs (interact.md CUR-5). Glyx's own manifest
    // already asks for this; here it is set by hand. A second call fails harmlessly.
    // SAFETY: a setting of the process, made before it has any window; no pointer is passed.
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let brain = match wasm_brain(&args) {
        Ok(make) => brain_factory(make, args.seed),
        Err(e) => {
            log::error!("beagle: {e}");
            std::process::exit(2);
        }
    };
    let cfg = beagle::Config { assets: args.dir.into(), hide_fullscreen: true, stats: true, on_exit: None, dump: args.dump, brain };
    let pet = match beagle::start(cfg) {
        Ok(p) => Arc::new(p),
        Err(e) => {
            log::error!("beagle: {e}");
            std::process::exit(1);
        }
    };
    log::info!("beagle: running");
    let input = pet.clone();
    let _ = std::thread::Builder::new().name("beagle-stdin".into()).spawn(move || stdin_commands(input));
    let t0 = Instant::now();
    let (mut lettered, mut said_bye, mut stopped) = (!args.letter, false, false);
    while pet.running() {
        std::thread::sleep(Duration::from_millis(100));
        let t = t0.elapsed();
        if !lettered && t >= LETTER_AT {
            lettered = true;
            log::info!("beagle: sending the test letter");
            pet.letter("Glyx", "Test letter", "Hello from the beagle example. Click the note to put it away.");
        }
        if let Some(n) = args.seconds {
            if !said_bye && t.as_secs_f64() >= n {
                said_bye = true;
                log::info!("beagle: {n} s up, goodbye");
                pet.goodbye();
            }
            if !stopped && t.as_secs_f64() >= n + STOP_AFTER {
                stopped = true;
                log::warn!("beagle: still running {STOP_AFTER} s after the goodbye, stopping");
                pet.stop();
            }
        }
    }
    pet.join();
    log::info!("beagle: exited after {:.1} s", t0.elapsed().as_secs_f64());
}

#[cfg(not(windows))]
fn main() {}
