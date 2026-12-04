//! `--bench`: the brain's cost per tick, no windows: the script (script.rs) run on the native
//! brain and, with a WASM module, on the WASM brain (the crate.s src/wasm), in interleaved
//! rounds after a warm-up, timing every call; medians at the end. The native brain is also timed
//! with a postcard serialize + deserialize of each scene: the copy a sandboxed brain pays on top
//! of its interpreter. A WASM pass that also builds the scene without serializing it splits the
//! scene call into building and serializing.

use std::sync::Arc;
use std::time::Instant;

use super::script::{Script, Sink, SCREEN};
use beagle::brain::Brain;
use beagle::events::Input;
use beagle::meta::Meta;
use beagle::render::text::GdiMeasure;
use beagle::scene::Scene;
use beagle::wasm::WasmBrain;
use beagle::BrainApi;

const SEED: u64 = 42;

/// Times one brain through the script.
struct Timed<B: BrainApi> {
    b: B,
    input_ns: u128,
    tick_ns: u128,
    scene_ns: u128,
    out_ns: u128,
    /// Native only: a postcard round trip of each scene.
    postcard_ns: u128,
    postcard_bytes: u64,
    round_trip: bool,
    /// WASM only: the scene built inside the module without serializing it.
    bench_scene: Option<fn(&mut B) -> u128>,
    bench_scene_ns: u128,
}

impl<B: BrainApi> Timed<B> {
    fn new(b: B) -> Timed<B> {
        Timed {
            b,
            input_ns: 0,
            tick_ns: 0,
            scene_ns: 0,
            out_ns: 0,
            postcard_ns: 0,
            postcard_bytes: 0,
            round_trip: false,
            bench_scene: None,
            bench_scene_ns: 0,
        }
    }

    fn round_trip(&mut self, scene: &Scene) {
        let t0 = Instant::now();
        let p = postcard::to_allocvec(scene).unwrap_or_default();
        let back: Option<Scene> = postcard::from_bytes(&p).ok();
        std::hint::black_box(back);
        self.postcard_ns += t0.elapsed().as_nanos();
        self.postcard_bytes += p.len() as u64;
    }
}

impl<B: BrainApi> Sink for Timed<B> {
    fn input(&mut self, ev: Input, now_ms: f64) {
        let t0 = Instant::now();
        self.b.input(ev, now_ms);
        self.input_ns += t0.elapsed().as_nanos();
    }

    fn set_clock(&mut self, hhmm: &str) {
        self.b.set_clock(hhmm.into());
    }

    fn tick(&mut self, dt: f64, now_ms: f64) -> Scene {
        let t0 = Instant::now();
        self.b.tick(dt, now_ms);
        let t1 = Instant::now();
        let scene = self.b.scene();
        let t2 = Instant::now();
        let out = self.b.take_out();
        std::hint::black_box(out);
        self.tick_ns += (t1 - t0).as_nanos();
        self.scene_ns += (t2 - t1).as_nanos();
        self.out_ns += t2.elapsed().as_nanos();
        if self.round_trip {
            self.round_trip(&scene);
        }
        if let Some(f) = self.bench_scene {
            self.bench_scene_ns += f(&mut self.b);
        }
        scene
    }
}

fn report<B: BrainApi>(what: &str, t: &Timed<B>, ticks: u64, wall_ns: u128) {
    let n = ticks.max(1) as f64;
    let per = |ns: u128| ns as f64 / n;
    let total = per(t.input_ns + t.tick_ns + t.scene_ns + t.out_ns);
    log::info!(
        "bench {what}: {ticks} ticks, {:.0} ns/tick (input {:.0}, tick {:.0}, scene {:.0}, take_out {:.0}); wall {:.1} ms",
        total,
        per(t.input_ns),
        per(t.tick_ns),
        per(t.scene_ns),
        per(t.out_ns),
        wall_ns as f64 / 1e6
    );
    if t.round_trip {
        log::info!(
            "bench {what}: scene round trip natively: postcard {:.0} ns ({:.0} B) per tick",
            per(t.postcard_ns),
            t.postcard_bytes as f64 / n
        );
    }
}

/// Runs the script once on `make()`'s brain; logs only when `log_it`. Returns the brain with its
/// timings, and the ticks run.
fn once<B: BrainApi>(what: &str, make: &dyn Fn() -> Result<Timed<B>, String>, log_it: bool) -> Result<(Timed<B>, f64), String> {
    let t0 = Instant::now();
    let mut t = make()?;
    let made = t0.elapsed();
    let t1 = Instant::now();
    let mut s = Script::new(&mut t);
    s.play();
    let ticks = s.ticks;
    let wall = t1.elapsed().as_nanos();
    if log_it {
        log::info!("bench {what}: brain made in {:.2} ms", made.as_secs_f64() * 1000.0);
        report(what, &t, ticks, wall);
    }
    Ok((t, ticks as f64))
}

/// Rounds of every configuration in turn (the machine's speed drifts: interleaving keeps them
/// comparable); the medians are logged at the end.
const ROUNDS: usize = 5;

/// Metric names, one per column.
type Cols = &'static [&'static str];

/// Per configuration: its metric names and one row of values per round.
struct Rows(Vec<(String, Cols, Vec<Vec<f64>>)>);

impl Rows {
    fn add(&mut self, what: &str, names: Cols, row: Vec<f64>) {
        match self.0.iter_mut().find(|r| r.0 == what) {
            Some(r) => r.2.push(row),
            None => self.0.push((what.to_string(), names, vec![row])),
        }
    }

    fn log_medians(&self) {
        for (what, names, rows) in &self.0 {
            let med = |k: usize| {
                let mut v: Vec<f64> = rows.iter().map(|r| r[k]).collect();
                v.sort_by(f64::total_cmp);
                v[v.len() / 2]
            };
            let parts: Vec<String> = names.iter().enumerate().map(|(k, n)| format!("{n} {:.0}", med(k))).collect();
            log::info!("bench median of {} {what}: {}", rows.len(), parts.join(", "));
        }
    }
}

const TICK_COLS: Cols = &["total ns/tick", "input", "tick", "scene", "take_out"];

fn tick_cols<B: BrainApi>(t: &Timed<B>, n: f64) -> Vec<f64> {
    let per = |ns: u128| ns as f64 / n;
    vec![per(t.input_ns + t.tick_ns + t.scene_ns + t.out_ns), per(t.input_ns), per(t.tick_ns), per(t.scene_ns), per(t.out_ns)]
}

pub fn run(meta: Arc<Meta>, wasm: Option<Arc<Vec<u8>>>) -> Result<(), String> {
    let gdi = || -> Result<Box<GdiMeasure>, String> { Ok(Box::new(GdiMeasure::new()?)) };
    let plain = || Ok(Timed::new(Brain::new(meta.clone(), SCREEN, gdi()?, SEED, 0.0)));
    let round_trip = || -> Result<Timed<Brain>, String> {
        let mut t = plain()?;
        t.round_trip = true;
        Ok(t)
    };
    let wasm_brain = |bytes: &[u8], build_only: bool| -> Result<Timed<WasmBrain>, String> {
        let mut b = WasmBrain::new(bytes, &meta, SCREEN, gdi()?, SEED, 0.0)?;
        b.timing.on = true;
        let mut t = Timed::new(b);
        if build_only {
            t.bench_scene = Some(WasmBrain::bench_scene);
        }
        Ok(t)
    };
    // Warm-up.
    once("native", &round_trip, false)?;
    if let Some(bytes) = &wasm {
        once("wasm", &|| wasm_brain(bytes, false), false)?;
    }
    let mut rows = Rows(Vec::new());
    for round in 0..ROUNDS {
        log::info!("bench round {}", round + 1);
        let (t, n) = once("native", &plain, true)?;
        rows.add("native", TICK_COLS, tick_cols(&t, n));
        let (t, n) = once("native+roundtrip", &round_trip, true)?;
        let per = |ns: u128| ns as f64 / n;
        let row = vec![per(t.postcard_ns), t.postcard_bytes as f64 / n];
        rows.add("native scene round trip", &["postcard ns", "postcard B"], row);
        let Some(bytes) = &wasm else { continue };
        let what = "wasm";
        let (t, n) = once(what, &|| wasm_brain(bytes, false), true)?;
        let w = t.b.timing;
        let mut row = tick_cols(&t, n);
        row.extend([w.scene_call_ns as f64 / n, w.decode_ns as f64 / n, w.scene_bytes as f64 / n, t.b.fuel_peak.0 as f64]);
        let cols = &["total ns/tick", "input", "tick", "scene", "take_out", "scene in wasm (build+ser)", "host copy+decode", "scene B", "fuel peak/call"];
        rows.add(what, cols, row);
        let (t, n) = once(what, &|| wasm_brain(bytes, true), false)?;
        rows.add(&format!("{what} scene build alone in wasm"), &["ns/tick"], vec![t.bench_scene_ns as f64 / n]);
    }
    rows.log_medians();
    Ok(())
}
