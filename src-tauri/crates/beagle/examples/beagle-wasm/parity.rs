//! The native brain and the same brain built as WASM (pet-brain-wasm, run by wasmi) driven side by
//! side through the script (script.rs) with the same meta, seed, screen and inputs: every tick's
//! scene and side effects must be bit for bit the same (their postcard bytes, which hold each f64's
//! raw bits, so -0.0 against 0.0 is a difference), and so must the flags, through the app's own
//! host (src/wasm). Two sessions: the base one (seed 7, fixed 1/60 s, 1920x1080) and a
//! varied one (another seed, a jittered display-rate clock with pauses, 1366x768, the extra
//! inputs).
//!
//! Ignored by default: they need the module built first, and take minutes in a debug build.
//! ```text
//! cd src-tauri/pet-brain-wasm && cargo build --release --target wasm32-unknown-unknown
//! cd .. && cargo test --release -p glyx-beagle --example beagle -- --ignored parity
//! ```
//! (`PET_BRAIN_WASM=<path>` points at another module.) Run so, a missing module fails the test.
//! `--release` matches the app's own codegen (opt "s", LTO) on the native side.

use std::sync::Arc;

use super::script::{Script, Session, Sink};
use beagle::brain::Brain;
use beagle::events::Input;
use beagle::meta::Meta;
use beagle::scene::{FixedMeasure, Scene, ToyKind};
use beagle::wasm::{WasmBrain, CALL_FUEL, TICK_FUEL};
use beagle::BrainApi;

struct Twin {
    a: Brain,
    b: WasmBrain,
    ticks: u64,
    /// The first difference: tick, what, where.
    first: Option<String>,
    scenes: u64,
    /// What the session reached (ticks with a note, a ball, a letter, fx, a press; menus, sounds, quit).
    seen: Seen,
}

#[derive(Debug, Default)]
struct Seen {
    note: u64,
    icon: u64,
    ball: u64,
    letter: u64,
    fx: u64,
    pressing: u64,
    menus: u64,
    sounds: u64,
    quit: bool,
}

/// The value as postcard bytes: every f64 as its 8 raw bytes, so equal bytes are equal bits.
fn bits<T: serde::Serialize>(v: &T) -> Vec<u8> {
    postcard::to_allocvec(v).expect("postcard")
}

impl Twin {
    fn differ(&mut self, what: &str, detail: String) {
        if self.first.is_none() {
            self.first = Some(format!("tick {}: {what}: {detail}", self.ticks));
        }
    }

    fn flags(&mut self, at: &str) {
        let a = (self.a.hit_on(), self.a.pressing(), self.a.wants_cursor(), self.a.cursor());
        let b = (self.b.hit_on(), self.b.pressing(), self.b.wants_cursor(), self.b.cursor());
        if a != b {
            self.differ("flags", format!("after {at}: native {a:?} wasm {b:?}"));
        }
    }
}

impl Sink for Twin {
    fn input(&mut self, ev: Input, now_ms: f64) {
        let at = format!("{ev:?}");
        self.a.input(ev.clone(), now_ms);
        self.b.input(ev, now_ms);
        self.flags(&at);
    }

    fn set_clock(&mut self, hhmm: &str) {
        self.a.set_clock(hhmm.into());
        BrainApi::set_clock(&mut self.b, hhmm.into());
    }

    fn tick(&mut self, dt: f64, now_ms: f64) -> Scene {
        self.ticks += 1;
        self.a.tick(dt, now_ms);
        self.b.tick(dt, now_ms);
        self.flags("tick");
        let (sa, sb) = (self.a.scene(), self.b.scene());
        self.scenes += 1;
        if bits(&sa) != bits(&sb) {
            self.differ("scene", first_diff(&sa, &sb));
        }
        let (oa, ob) = (self.a.take_out(), self.b.take_out());
        if bits(&oa) != bits(&ob) {
            self.differ("out", format!("native {oa:?} wasm {ob:?}"));
        }
        let n = &mut self.seen;
        n.note += sa.note.is_some() as u64;
        n.icon += sa.note.as_ref().is_some_and(|n| n.icon_app.is_some()) as u64;
        n.ball += sa.toys.iter().any(|t| t.kind == ToyKind::Ball) as u64;
        n.letter += sa.toys.iter().any(|t| t.kind == ToyKind::Letter) as u64;
        n.fx += !sa.fx.is_empty() as u64;
        n.pressing += self.a.pressing() as u64;
        n.menus += oa.menu.is_some() as u64;
        n.sounds += oa.sounds.len() as u64;
        n.quit |= oa.quit;
        sa
    }
}

/// The first field path where the two scenes differ, with both values (f64 bits too).
fn first_diff(a: &Scene, b: &Scene) -> String {
    fn walk(path: String, a: &serde_json::Value, b: &serde_json::Value) -> Option<String> {
        use serde_json::Value::{Array, Object};
        match (a, b) {
            (Object(x), Object(y)) => x.iter().find_map(|(k, v)| walk(format!("{path}.{k}"), v, y.get(k).unwrap_or(&serde_json::Value::Null))),
            (Array(x), Array(y)) if x.len() == y.len() => x.iter().zip(y).enumerate().find_map(|(i, (v, w))| walk(format!("{path}[{i}]"), v, w)),
            _ if a == b && a.as_f64().map(f64::to_bits) == b.as_f64().map(f64::to_bits) => None,
            _ => {
                let bits = |v: &serde_json::Value| v.as_f64().map(|f| format!(" (bits {:#018x})", f.to_bits())).unwrap_or_default();
                Some(format!("{path}: native {a}{} wasm {b}{}", bits(a), bits(b)))
            }
        }
    }
    let (Ok(x), Ok(y)) = (serde_json::to_value(a), serde_json::to_value(b)) else { return "unserializable".into() };
    walk("scene".into(), &x, &y).unwrap_or_else(|| "equal as JSON (a difference below JSON precision)".into())
}

fn wasm_bytes() -> Vec<u8> {
    let path = std::env::var_os("PET_BRAIN_WASM").map(std::path::PathBuf::from).unwrap_or_else(|| {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../pet-brain-wasm/target/wasm32-unknown-unknown/release/pet_brain_wasm.wasm")
    });
    std::fs::read(&path).unwrap_or_else(|e| {
        panic!("no WASM brain at {} ({e}): build src-tauri/pet-brain-wasm first (see parity.rs)", path.display())
    })
}

fn parity(session: Session, seed: u64) {
    let bytes = wasm_bytes();
    let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
    let a = Brain::new(meta.clone(), session.screen, Box::new(FixedMeasure), seed, 0.0);
    let b = WasmBrain::new(&bytes, &meta, session.screen, Box::new(FixedMeasure), seed, 0.0).unwrap();
    let mut twin = Twin { a, b, ticks: 0, first: None, scenes: 0, seen: Seen::default() };
    let mut s = Script::with(&mut twin, session);
    s.play();
    let ticks = s.ticks;
    let (peak, peak_call) = twin.b.fuel_peak;
    let window = twin.b.window_peak;
    println!(
        "parity seed {seed}: {ticks} ticks, {} scenes compared, fuel peak {peak} ({peak_call}), busiest window {window}/tick, seen {:?}",
        twin.scenes, twin.seen
    );
    if let Some(d) = &twin.first {
        panic!("native and WASM brains differ (seed {seed}): {d}");
    }
    assert!(ticks >= 20_000, "only {ticks} ticks");
    let n = &twin.seen;
    assert!(n.note > 0 && n.ball > 0 && n.letter > 0 && n.fx > 0 && n.pressing > 0, "the session missed a part: {n:?}");
    assert!(n.menus > 0 && n.sounds > 0 && n.quit, "the session missed a part: {n:?}");
    assert!(!session.extras || n.icon > 0, "the extras sent no note with an icon: {n:?}");
    assert!(peak * 10 < CALL_FUEL, "a call took {peak} fuel: within 10x of the {CALL_FUEL} budget");
    assert!(window * 10 < TICK_FUEL, "a window took {window} fuel per tick: within 10x of the {TICK_FUEL} budget");
}

#[test]
#[ignore = "needs pet-brain-wasm built; minutes in a debug build (see parity.rs)"]
fn parity_base() {
    parity(Session::base(), 7);
}

#[test]
#[ignore = "needs pet-brain-wasm built; minutes in a debug build (see parity.rs)"]
fn parity_varied() {
    parity(Session::varied(), u64::MAX);
}
