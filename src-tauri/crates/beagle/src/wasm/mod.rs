//! A brain in a WASM sandbox: the pet-brain-wasm module (src-tauri/pet-brain-wasm, its ABI in its
//! lib.rs) run by wasmi behind [`BrainApi`]. A pet folder with a `brain.wasm` runs it instead of
//! the built-in brain ([`for_folder`]). Each call crosses with a postcard value: the `Input` in,
//! the `Scene` and `Out` back. A trap or a bad reply kills the brain: it logs once, records the
//! reason in its [`Fault`], draws nothing more and asks the window to close.
//!
//! Containment ([`sandbox`]):
//! - fuel (about one unit per instruction): every call into the module gets [`CALL_FUEL`], so a
//!   module stuck in a loop traps (out of fuel) instead of hanging the pet's thread; and over each
//!   [`WINDOW_TICKS`] ticks the calls may spend [`TICK_FUEL`] per tick on average, so a module
//!   that stays just under the per-call budget faults too instead of holding a core;
//! - memory: its linear memory is capped at [`MEMORY_CAP`] and its table at [`TABLE_CAP`]
//!   entries; a grow past either traps; parsing enforces wasmi's strict limits (functions,
//!   globals, segments);
//! - `measure_text`: a request the module could not have meant (out of bounds, not UTF-8, longer
//!   than [`MEASURE_MAX`], no such font) traps, and each call costs fuel by its length, since the
//!   host does the work;
//! - replies: at most [`check::MAX_REPLY`] bytes, and their decoded contents within
//!   [`check`]'s limits (list lengths, text sizes, geometry), before the renderer sees them; names
//!   are bounded where they decode (`scene::de_name`);
//! - a module built from other wire types or exports is refused at load ([`abi`]); the file is
//!   read only up to [`MAX_BYTES`].

pub mod abi;
mod check;
#[cfg(test)]
mod tests;

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use wasmi::{Caller, Engine, Linker, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, TypedFunc, WasmParams, WasmResults};

use super::events::{CursorShape, Input, Out};
use super::meta::Meta;
use super::scene::{Ellipse, NoteFont, PupLayer, Rgba, Scene, Screen, TextMeasure};
use super::{BrainApi, BrainFactory};

/// The module a pet folder may hold in place of the built-in brain.
pub const FILE: &str = "brain.wasm";
/// A larger file is refused unread (the built module is a few hundred KB).
pub const MAX_BYTES: u64 = 8 << 20;

/// Set once when a running WASM brain stops on a fault (a trap, out of fuel, a bad reply), to the
/// reason: whoever started the pet reads it once the pet has closed, to tell a fault from a Quit.
pub type Fault = Arc<OnceLock<String>>;

/// Reads a module file: at most [`MAX_BYTES`], and it must start as WASM does.
pub fn read(path: &Path) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("{}: larger than {} MB, not loaded", path.display(), MAX_BYTES >> 20));
    }
    if !bytes.starts_with(b"\0asm") {
        return Err(format!("{}: not a WASM module", path.display()));
    }
    Ok(bytes)
}

/// The folder's [`FILE`] and its bytes; None when it has none.
pub fn module_in(dir: &Path) -> Result<Option<(PathBuf, Vec<u8>)>, String> {
    let path = dir.join(FILE);
    match std::fs::metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => read(&path).map(|b| Some((path, b))),
    }
}

/// The brain for the pet in `dir`: its [`FILE`] in the sandbox when it has one (errors from making
/// it name the file), None for the built-in brain. Logs which one at info.
pub fn for_folder(dir: &Path, fault: Fault) -> Result<Option<BrainFactory>, String> {
    let Some((path, bytes)) = module_in(dir)? else {
        // A missing folder fails the start with its own message; no brain to name then.
        if dir.is_dir() {
            log::info!("beagle: built-in brain (no {FILE} in {})", dir.display());
        }
        return Ok(None);
    };
    let make = factory(Arc::new(bytes), fault);
    Ok(Some(Box::new(move |meta, screen, text, seed, now| make(meta, screen, text, seed, now).map_err(|e| format!("{}: {e}", path.display())))))
}

/// A [`BrainFactory`] that runs `wasm` (the module's bytes); a fault while it runs goes to `fault`.
pub fn factory(wasm: Arc<Vec<u8>>, fault: Fault) -> BrainFactory {
    Box::new(move |meta, screen, text, seed, now| {
        let mut b = WasmBrain::new(&wasm, &meta, screen, text, seed, now)?;
        b.fault = Some(fault);
        log::info!("beagle: brain in WASM ({} KB)", wasm.len() / 1024);
        Ok(Box::new(b) as Box<dyn BrainApi>)
    })
}

fn encode<T: serde::Serialize>(v: &T, buf: &mut Vec<u8>) -> Result<(), String> {
    buf.clear();
    postcard::to_extend(v, std::mem::take(buf)).map(|b| *buf = b).map_err(|e| e.to_string())
}

/// Nanoseconds spent per call kind (the beagle example's `--bench`); counted only when on.
#[derive(Clone, Copy, Debug, Default)]
pub struct Timing {
    pub on: bool,
    /// Serialize the input, copy it in, `pet_input`, `pet_flags`.
    pub input_ns: u128,
    /// `pet_tick` + `pet_flags`.
    pub tick_ns: u128,
    /// `pet_scene`: build and serialize inside the module.
    pub scene_call_ns: u128,
    /// Copy the scene out and deserialize it on the host.
    pub decode_ns: u128,
    /// `pet_take_out` and its decode.
    pub out_ns: u128,
    /// Scene bytes across, summed.
    pub scene_bytes: u64,
}

/// Fuel for one call into the module. The busiest call of the example's scripted sessions takes
/// under 1/10 of it (their parity test checks the peak: about 1.35 M, a `pet_tick` of the varied
/// session, its `measure_text` included); all of it is about 0.15 s of a tight loop in a release
/// build: the longest a stuck module stalls the pet.
pub const CALL_FUEL: u64 = 20_000_000;
/// Fuel for `pet_new` (parses the meta JSON and builds the brain).
const NEW_FUEL: u64 = 500_000_000;
/// Ticks per fuel window (2 s at 60 Hz), see [`TICK_FUEL`].
pub const WINDOW_TICKS: u32 = 120;
/// The fuel all calls may spend per tick, on average over a window of [`WINDOW_TICKS`] ticks
/// (inputs, tick, scene and side effects together). The parity sessions' busiest window averages
/// under a tenth of it (about 135 K, they check); held in a tight loop, it is about 12 ms of a
/// release build's tick, against all of [`CALL_FUEL`] in each of the tick's calls without it.
pub const TICK_FUEL: u64 = 1_500_000;
/// The module's linear memory may not grow past this (it starts at about 1 MB).
pub const MEMORY_CAP: usize = 32 << 20;
/// Entries of the module's table (pet-brain-wasm's has 55, fixed).
pub const TABLE_CAP: usize = 4096;
/// The longest text `measure_text` takes, bytes (a note line is a few hundred).
pub const MEASURE_MAX: u32 = 4096;
/// Fuel one `measure_text` costs, plus [`MEASURE_FUEL_PER_BYTE`] per byte of its text: the host's
/// GDI work, which the module's own instructions do not count.
const MEASURE_FUEL: u64 = 500;
const MEASURE_FUEL_PER_BYTE: u64 = 16;

pub struct Host {
    text: Box<dyn TextMeasure>,
    limits: StoreLimits,
}

/// The engine and store every module runs in: fuel metering on, wasmi's strict parse limits,
/// memory and table capped (a grow past them traps), one instance.
pub fn sandbox(text: Box<dyn TextMeasure>) -> (Engine, Store<Host>) {
    let mut config = wasmi::Config::default();
    config.consume_fuel(true);
    config.enforced_limits(wasmi::EnforcedLimits::strict());
    let engine = Engine::new(&config);
    let limits = StoreLimitsBuilder::new()
        .memory_size(MEMORY_CAP)
        .table_elements(TABLE_CAP)
        .instances(1)
        .memories(1)
        .tables(1)
        .trap_on_grow_failure(true)
        .build();
    let mut store = Store::new(&engine, Host { text, limits });
    store.limiter(|h| &mut h.limits);
    (engine, store)
}

/// Calls `f` with `fuel` to spend; returns its result and the fuel it spent.
pub fn metered<P: WasmParams, R: WasmResults>(store: &mut Store<Host>, f: TypedFunc<P, R>, p: P, fuel: u64) -> Result<(R, u64), String> {
    store.set_fuel(fuel).map_err(|e| e.to_string())?;
    let r = f.call(&mut *store, p).map_err(|e| e.to_string())?;
    Ok((r, fuel - store.get_fuel().unwrap_or(0)))
}

/// `pet_new(meta_ptr, meta_len, screen_w, screen_h, floor_y, seed, now_ms)`.
type NewArgs = (u32, u32, f64, f64, f64, u64, f64);

struct Funcs {
    alloc: TypedFunc<u32, u32>,
    free: TypedFunc<(u32, u32), ()>,
    input: TypedFunc<(u32, u32, f64), i32>,
    tick: TypedFunc<(f64, f64), ()>,
    set_clock: TypedFunc<(u32, u32), ()>,
    scene: TypedFunc<(), u64>,
    take_out: TypedFunc<(), u64>,
    flags: TypedFunc<(), i32>,
    /// Only the beagle example's `--bench` calls it, so a module may leave it out.
    bench_scene: Option<TypedFunc<(), i32>>,
}

pub struct WasmBrain {
    store: Store<Host>,
    mem: Memory,
    f: Funcs,
    /// A buffer in the module's memory the host writes inputs into: (ptr, capacity).
    scratch: (u32, u32),
    /// Host-side encode buffer.
    enc: Vec<u8>,
    /// `pet_flags` after the last input / tick.
    flags: i32,
    /// The screen as the host last gave it (at start, `Input::Screen`): the replies' checks
    /// measure against it, and a dead brain's empty scene carries it.
    screen: Screen,
    dead: bool,
    /// Told the reason when the brain dies.
    fault: Option<Fault>,
    pub timing: Timing,
    /// The most fuel one call has spent (see [`CALL_FUEL`]), and which call.
    pub fuel_peak: (u64, &'static str),
    /// Fuel spent and ticks run in the current window (see [`TICK_FUEL`]).
    window: (u64, u32),
    /// The window's budget per tick: [`TICK_FUEL`] (tests lower it).
    tick_fuel: u64,
    /// The highest per-tick average of a finished window.
    pub window_peak: u64,
}

fn empty_scene(screen: Screen) -> Scene {
    let none = Rgba { rgb: [0, 0, 0], a: 0.0 };
    let shadow = Ellipse { x: 0.0, y: 0.0, rx: 0.0, ry: 0.0, color: none };
    let pup = PupLayer { puffs: Vec::new(), lines: Vec::new(), shadow, pose: None, hit: None, redraw: false };
    Scene { screen, pup, toys: Vec::new(), note: None, fx: Vec::new() }
}

/// `env.measure_text(font, ptr, len) -> f64`: the host's own [`TextMeasure`] on the module's text.
/// A request the module could not have meant (out of bounds, not UTF-8, over [`MEASURE_MAX`], no
/// such font) traps; each call costs fuel by its length ([`MEASURE_FUEL`]).
fn measure(mut caller: Caller<'_, Host>, font: u32, ptr: u32, len: u32) -> Result<f64, wasmi::Error> {
    let bad = |what: &str| wasmi::Error::new(format!("measure_text: {what}"));
    if len > MEASURE_MAX {
        return Err(bad(&format!("{len} bytes of text (at most {MEASURE_MAX})")));
    }
    let cost = MEASURE_FUEL + MEASURE_FUEL_PER_BYTE * u64::from(len);
    let fuel = caller.get_fuel()?;
    if fuel < cost {
        return Err(bad("out of fuel"));
    }
    caller.set_fuel(fuel - cost)?;
    let mem = caller.get_export("memory").and_then(|e| e.into_memory()).ok_or_else(|| bad("no memory export"))?;
    let data = mem.data(&caller);
    let (a, b) = (ptr as usize, (ptr as usize).saturating_add(len as usize));
    let text = data.get(a..b).ok_or_else(|| bad("text out of bounds"))?;
    let text = std::str::from_utf8(text).map_err(|_| bad("text is not UTF-8"))?;
    let font = NoteFont::ALL.get(font as usize).copied().ok_or_else(|| bad("no such font"))?;
    Ok(caller.data().text.width(font, text))
}

fn split(packed: u64) -> (usize, usize) {
    ((packed >> 32) as usize, (packed & 0xFFFF_FFFF) as usize)
}

impl WasmBrain {
    pub fn new(wasm: &[u8], meta: &Meta, screen: Screen, text: Box<dyn TextMeasure>, seed: u64, now_ms: f64) -> Result<WasmBrain, String> {
        fn e(what: &'static str) -> impl Fn(wasmi::Error) -> String {
            move |err| format!("beagle wasm: {what}: {err}")
        }
        let (engine, mut store) = sandbox(text);
        let module = Module::new(&engine, wasm).map_err(e("module"))?;
        let mut linker = Linker::<Host>::new(&engine);
        linker.func_wrap("env", "measure_text", measure).map_err(|err| format!("beagle wasm: link: {err}"))?;
        // A start function runs here, before the ABI check: one call's worth.
        store.set_fuel(CALL_FUEL).map_err(e("fuel"))?;
        let inst = linker.instantiate_and_start(&mut store, &module).map_err(e("instantiate"))?;
        let mem = inst.get_memory(&store, "memory").ok_or("beagle wasm: no memory export")?;
        macro_rules! func {
            ($name:literal) => {
                inst.get_typed_func(&store, $name).map_err(e($name))?
            };
        }
        let version: TypedFunc<(), u64> = func!("pet_abi_version");
        let (v, _) = metered(&mut store, version, (), CALL_FUEL).map_err(|err| format!("beagle wasm: pet_abi_version: {err}"))?;
        if v != abi::ABI_VERSION {
            return Err(format!(
                "beagle wasm: the module's ABI is {v:#018x}, this host's {:#018x}: build pet-brain-wasm from this Glyx's source",
                abi::ABI_VERSION
            ));
        }
        let f = Funcs {
            alloc: func!("pet_alloc"),
            free: func!("pet_free"),
            input: func!("pet_input"),
            tick: func!("pet_tick"),
            set_clock: func!("pet_set_clock"),
            scene: func!("pet_scene"),
            take_out: func!("pet_take_out"),
            flags: func!("pet_flags"),
            bench_scene: inst.get_typed_func(&store, "pet_bench_scene").ok(),
        };
        let pet_new: TypedFunc<NewArgs, i32> = func!("pet_new");
        let mut b = WasmBrain {
            store,
            mem,
            f,
            scratch: (0, 0),
            enc: Vec::new(),
            flags: 0,
            screen,
            dead: false,
            fault: None,
            timing: Timing::default(),
            fuel_peak: (0, ""),
            window: (0, 0),
            tick_fuel: TICK_FUEL,
            window_peak: 0,
        };
        let json = serde_json::to_vec(meta).map_err(|err| format!("beagle wasm: meta: {err}"))?;
        let ptr = b.put(&json)?;
        let args = (ptr, json.len() as u32, screen.w, screen.h, screen.floor_y, seed, now_ms);
        let (rc, _) = metered(&mut b.store, pet_new, args, NEW_FUEL).map_err(|err| format!("beagle wasm: pet_new: {err}"))?;
        if rc != 0 {
            return Err(format!("beagle wasm: pet_new returned {rc}"));
        }
        b.refresh().map_err(|err| format!("beagle wasm: {err}"))?;
        Ok(b)
    }

    /// One call into the module on [`CALL_FUEL`], its fuel counted into [`Self::fuel_peak`].
    fn call<P: WasmParams, R: WasmResults>(&mut self, name: &'static str, f: TypedFunc<P, R>, p: P) -> Result<R, String> {
        let (r, spent) = metered(&mut self.store, f, p, CALL_FUEL).map_err(|e| format!("{name}: {e}"))?;
        if spent > self.fuel_peak.0 {
            self.fuel_peak = (spent, name);
        }
        self.window.0 += spent;
        Ok(r)
    }

    /// Counts a tick into the fuel window; at its end, an average over [`TICK_FUEL`] is a fault.
    fn count_tick(&mut self) -> Result<(), String> {
        self.window.1 += 1;
        if self.window.1 < WINDOW_TICKS {
            return Ok(());
        }
        let avg = self.window.0 / u64::from(WINDOW_TICKS);
        self.window = (0, 0);
        self.window_peak = self.window_peak.max(avg);
        if avg > self.tick_fuel {
            return Err(format!("{avg} fuel per tick over the last {WINDOW_TICKS} ticks (at most {})", self.tick_fuel));
        }
        Ok(())
    }

    /// Copies `bytes` into the scratch buffer (grown as needed) and returns its address.
    fn put(&mut self, bytes: &[u8]) -> Result<u32, String> {
        let len = u32::try_from(bytes.len()).map_err(|_| "input too large")?;
        if len > self.scratch.1 {
            if self.scratch.1 > 0 {
                self.call("pet_free", self.f.free, self.scratch)?;
            }
            let cap = len.max(256).next_power_of_two();
            let ptr = self.call("pet_alloc", self.f.alloc, cap)?;
            self.scratch = (ptr, cap);
        }
        self.mem.write(&mut self.store, self.scratch.0 as usize, bytes).map_err(|e| format!("memory write: {e}"))?;
        Ok(self.scratch.0)
    }

    fn refresh(&mut self) -> Result<(), String> {
        self.flags = self.call("pet_flags", self.f.flags, ())?;
        Ok(())
    }

    /// Reads a `ptr << 32 | len` reply and decodes it (see [`check`] for what it may hold).
    fn read<T: serde::de::DeserializeOwned>(&self, packed: u64) -> Result<T, String> {
        let (ptr, len) = split(packed);
        if len > check::MAX_REPLY {
            return Err(format!("bad reply: {len} bytes (at most {})", check::MAX_REPLY));
        }
        let data = self.mem.data(&self.store);
        let bytes = data.get(ptr..ptr.saturating_add(len)).ok_or("reply out of bounds")?;
        postcard::from_bytes(bytes).map_err(|e| format!("bad reply: {e}"))
    }

    /// A failed call: the brain is dead from now on, and its fault says why.
    fn fail(&mut self, what: &str, err: String) {
        if !self.dead {
            log::error!("beagle wasm: {what}: {err}; the brain is stopped");
            self.dead = true;
            if let Some(f) = &self.fault {
                let _ = f.set(format!("{what}: {err}"));
            }
        }
    }

    fn try_input(&mut self, ev: &Input, now_ms: f64) -> Result<(), String> {
        let mut enc = std::mem::take(&mut self.enc);
        let r = encode(ev, &mut enc).and_then(|()| self.put(&enc));
        let len = enc.len() as u32;
        self.enc = enc;
        let ptr = r?;
        let rc = self.call("pet_input", self.f.input, (ptr, len, now_ms))?;
        if rc != 0 {
            return Err(format!("pet_input returned {rc}"));
        }
        self.refresh()
    }

    fn try_scene(&mut self) -> Result<Scene, String> {
        let t0 = Instant::now();
        let packed = self.call("pet_scene", self.f.scene, ())?;
        let t1 = Instant::now();
        let scene = self.read(packed)?;
        check::scene(&scene, self.screen)?;
        if self.timing.on {
            self.timing.scene_call_ns += (t1 - t0).as_nanos();
            self.timing.decode_ns += t1.elapsed().as_nanos();
            self.timing.scene_bytes += split(packed).1 as u64;
        }
        Ok(scene)
    }

    fn try_take_out(&mut self) -> Result<Out, String> {
        let packed = self.call("pet_take_out", self.f.take_out, ())?;
        let out = self.read(packed)?;
        check::out(&out)?;
        Ok(out)
    }

    /// Builds the scene inside the module and drops it (no serialization): ns. A module without
    /// `pet_bench_scene` faults.
    pub fn bench_scene(&mut self) -> u128 {
        let t0 = Instant::now();
        let r = match self.f.bench_scene {
            Some(f) => self.call("pet_bench_scene", f, ()),
            None => Err("the module has no pet_bench_scene".into()),
        };
        if let Err(e) = r {
            self.fail("pet_bench_scene", e);
        }
        t0.elapsed().as_nanos()
    }
}

impl BrainApi for WasmBrain {
    fn input(&mut self, ev: Input, now_ms: f64) {
        if self.dead {
            return;
        }
        let t0 = Instant::now();
        if let Input::Screen(s) = &ev {
            self.screen = *s;
        }
        if let Err(e) = self.try_input(&ev, now_ms) {
            self.fail("input", e);
        }
        if self.timing.on {
            self.timing.input_ns += t0.elapsed().as_nanos();
        }
    }

    fn tick(&mut self, dt: f64, now_ms: f64) {
        if self.dead {
            return;
        }
        let t0 = Instant::now();
        let r = self.call("pet_tick", self.f.tick, (dt, now_ms)).and_then(|()| self.refresh()).and_then(|()| self.count_tick());
        if let Err(e) = r {
            self.fail("tick", e);
        }
        if self.timing.on {
            self.timing.tick_ns += t0.elapsed().as_nanos();
        }
    }

    fn set_clock(&mut self, hhmm: String) {
        if self.dead {
            return;
        }
        let r = self.put(hhmm.as_bytes()).and_then(|ptr| self.call("pet_set_clock", self.f.set_clock, (ptr, hhmm.len() as u32)));
        if let Err(e) = r {
            self.fail("set_clock", e);
        }
    }

    fn scene(&mut self) -> Scene {
        if !self.dead {
            match self.try_scene() {
                Ok(s) => return s,
                Err(e) => self.fail("scene", e),
            }
        }
        empty_scene(self.screen)
    }

    fn take_out(&mut self) -> Out {
        if self.dead {
            return Out { quit: true, ..Out::default() };
        }
        let t0 = Instant::now();
        let out = self.try_take_out().unwrap_or_else(|e| {
            self.fail("take_out", e);
            Out { quit: true, ..Out::default() }
        });
        if self.timing.on {
            self.timing.out_ns += t0.elapsed().as_nanos();
        }
        out
    }

    fn hit_on(&self) -> bool {
        self.flags & 1 != 0
    }

    fn pressing(&self) -> bool {
        self.flags & 2 != 0
    }

    fn wants_cursor(&self) -> bool {
        self.flags & 4 != 0
    }

    fn dead(&self) -> bool {
        self.dead
    }

    fn cursor(&self) -> CursorShape {
        match self.flags >> 8 {
            1 => CursorShape::Grab,
            2 => CursorShape::Grabbing,
            3 => CursorShape::Pet,
            4 => CursorShape::Pointer,
            _ => CursorShape::Arrow,
        }
    }
}
