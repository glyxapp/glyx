use std::path::{Path, PathBuf};

use super::*;
use crate::events::{MenuEntry, MenuReq, Sound};
use crate::scene::{Circle, FixedMeasure, NoteDraw, Rect, ToyDraw, ToyKind};

const SCREEN: Screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };

type ValType = u8;
const I32: ValType = 0x7f;
const I64: ValType = 0x7e;
const F64: ValType = 0x7c;
const FUNCREF: u8 = 0x70;

fn leb_u(mut v: u64, out: &mut Vec<u8>) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

fn leb_i(mut v: i64, out: &mut Vec<u8>) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        let done = (v == 0 && b & 0x40 == 0) || (v == -1 && b & 0x40 != 0);
        out.push(if done { b } else { b | 0x80 });
        if done {
            return;
        }
    }
}

fn section(id: u8, body: &[u8], out: &mut Vec<u8>) {
    out.push(id);
    leb_u(body.len() as u64, out);
    out.extend_from_slice(body);
}

fn name(s: &str, out: &mut Vec<u8>) {
    leb_u(s.len() as u64, out);
    out.extend_from_slice(s.as_bytes());
}

fn signature(params: &[ValType], results: &[ValType], out: &mut Vec<u8>) {
    out.push(0x60);
    leb_u(params.len() as u64, out);
    out.extend_from_slice(params);
    leb_u(results.len() as u64, out);
    out.extend_from_slice(results);
}

/// An exported function: name, params, results, body (its locals, then code; `end` is added).
type Func<'a> = (&'a str, &'a [ValType], &'a [ValType], Vec<u8>);

/// A module assembled by hand (no `wat` feature): `env.measure_text` imported as function 0 when
/// `measure`, a memory of `pages` exported as "memory" when Some, a funcref table of `table`
/// entries (no max) when Some, and `funcs` exported by name.
fn assemble(measure: bool, pages: Option<u8>, table: Option<u32>, funcs: &[Func]) -> Vec<u8> {
    let imported = u64::from(measure);
    let n = funcs.len() as u64;
    let (mut types, mut decls, mut exports, mut code) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    leb_u(n + imported, &mut types);
    if measure {
        signature(&[I32, I32, I32], &[F64], &mut types);
    }
    leb_u(n, &mut decls);
    leb_u(n + u64::from(pages.is_some()), &mut exports);
    if pages.is_some() {
        name("memory", &mut exports);
        exports.extend_from_slice(&[0x02, 0x00]);
    }
    leb_u(n, &mut code);
    for (i, (export, params, results, body)) in funcs.iter().enumerate() {
        signature(params, results, &mut types);
        leb_u(i as u64 + imported, &mut decls);
        name(export, &mut exports);
        exports.push(0x00);
        leb_u(i as u64 + imported, &mut exports);
        leb_u(body.len() as u64 + 1, &mut code);
        code.extend_from_slice(body);
        code.push(0x0b);
    }
    let mut m = b"\0asm\x01\0\0\0".to_vec();
    section(1, &types, &mut m);
    if measure {
        let mut imports = vec![0x01];
        name("env", &mut imports);
        name("measure_text", &mut imports);
        imports.extend_from_slice(&[0x00, 0x00]);
        section(2, &imports, &mut m);
    }
    section(3, &decls, &mut m);
    if let Some(min) = table {
        let mut t = vec![0x01, FUNCREF, 0x00];
        leb_u(u64::from(min), &mut t);
        section(4, &t, &mut m);
    }
    if let Some(p) = pages {
        section(5, &[0x01, 0x00, p], &mut m);
    }
    section(7, &exports, &mut m);
    section(10, &code, &mut m);
    m
}

/// Code with no locals.
fn code(ops: &[u8]) -> Vec<u8> {
    [&[0x00], ops].concat()
}

fn i64_const(v: i64) -> Vec<u8> {
    let mut c = vec![0x42];
    leb_i(v, &mut c);
    code(&c)
}

/// Counts an i32 local down from `n` to 0, in a function of two params (`pet_tick`): the local is 2.
fn count_down(n: i32) -> Vec<u8> {
    let mut c = vec![0x01, 0x01, I32, 0x41];
    leb_i(i64::from(n), &mut c);
    c.extend_from_slice(&[0x21, 0x02, 0x03, 0x40, 0x20, 0x02, 0x41, 0x01, 0x6b, 0x22, 0x02, 0x0d, 0x00, 0x0b]);
    c
}

/// What the stand-in for pet-brain-wasm does in its calls.
struct Stub {
    tick: Vec<u8>,
    scene: Vec<u8>,
}

impl Default for Stub {
    /// Nothing; `pet_scene` and `pet_take_out` reply with 0 bytes, which do not decode.
    fn default() -> Stub {
        Stub { tick: code(&[]), scene: i64_const(0) }
    }
}

/// A stand-in for pet-brain-wasm with this host's ABI version: every export the host calls, with
/// the right signature (no `pet_bench_scene`: the host may go without it).
fn stub_brain(stub: Stub) -> Vec<u8> {
    let funcs: [Func; 10] = [
        ("pet_abi_version", &[], &[I64], i64_const(abi::ABI_VERSION as i64)),
        ("pet_alloc", &[I32], &[I32], code(&[0x41, 0x80, 0x08])),
        ("pet_free", &[I32, I32], &[], code(&[])),
        ("pet_new", &[I32, I32, F64, F64, F64, I64, F64], &[I32], code(&[0x41, 0x00])),
        ("pet_input", &[I32, I32, F64], &[I32], code(&[0x41, 0x00])),
        ("pet_tick", &[F64, F64], &[], stub.tick),
        ("pet_set_clock", &[I32, I32], &[], code(&[])),
        ("pet_scene", &[], &[I64], stub.scene),
        ("pet_take_out", &[], &[I64], i64_const(0)),
        ("pet_flags", &[], &[I32], code(&[0x41, 0x00])),
    ];
    // Memory: 4 pages (the meta goes in).
    assemble(false, Some(4), None, &funcs)
}

fn meta() -> Arc<Meta> {
    Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap())
}

fn instance(bytes: &[u8]) -> Result<(Store<Host>, wasmi::Instance), String> {
    let (engine, mut store) = sandbox(Box::new(FixedMeasure));
    let module = Module::new(&engine, bytes).map_err(|e| e.to_string())?;
    store.set_fuel(CALL_FUEL).unwrap();
    let mut linker = Linker::<Host>::new(&engine);
    linker.func_wrap("env", "measure_text", measure).unwrap();
    let inst = linker.instantiate_and_start(&mut store, &module).map_err(|e| e.to_string())?;
    Ok((store, inst))
}

/// An empty folder of its own under the temp dir, removed when dropped.
struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> TempDir {
        let d = std::env::temp_dir().join(format!("glyx-beagle-wasm-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        TempDir(d)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn brain(stub: Stub) -> WasmBrain {
    WasmBrain::new(&stub_brain(stub), &meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).unwrap()
}

#[test]
fn a_module_stuck_in_a_loop_runs_out_of_fuel() {
    let (mut store, inst) = instance(&assemble(false, None, None, &[("spin", &[], &[], code(&[0x03, 0x40, 0x0c, 0x00, 0x0b]))])).unwrap();
    let spin: TypedFunc<(), ()> = inst.get_typed_func(&store, "spin").unwrap();
    let t0 = Instant::now();
    // A tenth of a call's budget: the trap is the point, and debug builds interpret slowly.
    let err = metered(&mut store, spin, (), CALL_FUEL / 10).unwrap_err();
    assert!(err.contains("fuel"), "{err}");
    assert!(t0.elapsed().as_secs() < 5, "took {:?}", t0.elapsed());
}

#[test]
fn memory_cannot_grow_past_the_cap() {
    // memory.grow 1000 pages (64 MB).
    let grow = code(&[0x41, 0xe8, 0x07, 0x40, 0x00]);
    let (mut store, inst) = instance(&assemble(false, Some(1), None, &[("grow", &[], &[I32], grow)])).unwrap();
    let grow: TypedFunc<(), i32> = inst.get_typed_func(&store, "grow").unwrap();
    let err = metered(&mut store, grow, (), CALL_FUEL).unwrap_err();
    assert!(!err.is_empty(), "64 MB is past the {MEMORY_CAP} B cap: the grow traps");
}

#[test]
fn the_table_cannot_grow_or_start_past_the_cap() {
    // table.grow (ref.null func) 5000.
    let grow = code(&[0xd0, FUNCREF, 0x41, 0x88, 0x27, 0xfc, 0x0f, 0x00]);
    let (mut store, inst) = instance(&assemble(false, None, Some(0), &[("grow", &[], &[I32], grow)])).unwrap();
    let grow: TypedFunc<(), i32> = inst.get_typed_func(&store, "grow").unwrap();
    assert!(metered(&mut store, grow, (), CALL_FUEL).is_err(), "5000 entries is past the {TABLE_CAP} cap: the grow traps");
    assert!(instance(&assemble(false, None, Some(10_000_000), &[])).is_err(), "a table declared past the cap");
}

#[test]
fn measure_text_is_bounded_and_costs_fuel_by_length() {
    // measure_text(font 0, ptr 0, len)
    let call = code(&[0x41, 0x00, 0x41, 0x00, 0x20, 0x00, 0x10, 0x00]);
    let (mut store, inst) = instance(&assemble(true, Some(1), None, &[("measure", &[I32], &[F64], call)])).unwrap();
    let f: TypedFunc<u32, f64> = inst.get_typed_func(&store, "measure").unwrap();
    let (w, spent) = metered(&mut store, f, 10, CALL_FUEL).unwrap();
    assert!(w > 0.0);
    assert!(spent >= MEASURE_FUEL + 10 * MEASURE_FUEL_PER_BYTE, "{spent}");
    let err = metered(&mut store, f, MEASURE_MAX + 1, CALL_FUEL).unwrap_err();
    assert!(err.contains("at most 4096"), "{err}");
    let err = metered(&mut store, f, 100, MEASURE_FUEL).unwrap_err();
    assert!(err.contains("out of fuel"), "{err}");
}

#[test]
fn a_module_from_other_wire_types_is_refused() {
    let funcs: [Func; 1] = [("pet_abi_version", &[], &[I64], i64_const(1))];
    let err = WasmBrain::new(&assemble(false, Some(1), None, &funcs), &meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).err().unwrap();
    assert!(err.contains("the module's ABI is 0x0000000000000001"), "{err}");
}

#[test]
fn a_broken_module_is_refused() {
    let spin = assemble(false, None, None, &[("spin", &[], &[], code(&[]))]);
    let err = WasmBrain::new(&spin[..20], &meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).err().unwrap();
    assert!(err.starts_with("beagle wasm: module:"), "{err}");
    let err = WasmBrain::new(&spin, &meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).err().unwrap();
    assert!(err.contains("no memory export"), "{err}");
}

#[test]
fn a_folder_without_brain_wasm_gets_the_built_in_brain() {
    let d = TempDir::new("none");
    assert!(for_folder(d.path(), Fault::default()).unwrap().is_none());
    assert!(for_folder(&d.path().join("missing"), Fault::default()).unwrap().is_none());
}

#[test]
fn a_folder_with_brain_wasm_runs_it_and_names_it_in_errors() {
    let d = TempDir::new("abi");
    let funcs: [Func; 1] = [("pet_abi_version", &[], &[I64], i64_const(1))];
    std::fs::write(d.path().join(FILE), assemble(false, Some(1), None, &funcs)).unwrap();
    let make = for_folder(d.path(), Fault::default()).unwrap().expect("a WASM brain");
    let err = make(meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).err().unwrap();
    assert!(err.contains(FILE) && err.contains("the module's ABI is"), "{err}");

    std::fs::write(d.path().join(FILE), stub_brain(Stub::default())).unwrap();
    let make = for_folder(d.path(), Fault::default()).unwrap().expect("a WASM brain");
    assert!(make(meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).is_ok());
}

#[test]
fn an_oversized_or_foreign_brain_wasm_is_refused_unread() {
    let d = TempDir::new("bad");
    let path = d.path().join(FILE);
    std::fs::write(&path, b"MZ\x90\0 not wasm").unwrap();
    let err = for_folder(d.path(), Fault::default()).err().unwrap();
    assert!(err.ends_with("not a WASM module"), "{err}");
    std::fs::File::create(&path).unwrap().set_len(MAX_BYTES + 1).unwrap();
    let err = for_folder(d.path(), Fault::default()).err().unwrap();
    assert!(err.ends_with("larger than 8 MB, not loaded"), "{err}");
}

#[test]
fn a_fault_while_running_stops_the_brain_and_records_it() {
    let cases = [
        (Stub { tick: code(&[0x00]), ..Stub::default() }, "tick: pet_tick"),
        (Stub::default(), "scene: bad reply"),
        // ptr 0, 100 000 bytes: inside the module's memory, past the reply limit.
        (Stub { scene: i64_const(100_000), ..Stub::default() }, "scene: bad reply: 100000 bytes"),
    ];
    for (stub, at) in cases {
        let fault = Fault::default();
        let mut b = factory(Arc::new(stub_brain(stub)), fault.clone())(meta(), SCREEN, Box::new(FixedMeasure), 1, 0.0).unwrap();
        b.tick(1.0 / 60.0, 16.0);
        let scene = b.scene();
        assert!(scene.toys.is_empty() && scene.pup.pose.is_none());
        assert!(b.dead(), "{at}");
        assert!(b.take_out().quit, "a dead brain asks the window to close");
        let why = fault.get().expect("a fault");
        assert!(why.starts_with(at), "{why}");
    }
}

#[test]
fn a_brain_over_its_fuel_per_tick_on_average_faults() {
    let mut b = brain(Stub { tick: count_down(1000), ..Stub::default() });
    b.tick_fuel = 100;
    for i in 0..WINDOW_TICKS {
        assert!(!b.dead(), "dead after {i} ticks");
        b.tick(1.0 / 60.0, f64::from(i) * 16.0);
    }
    assert!(b.dead(), "a window over its budget");
    assert!(b.window_peak > 100, "{}", b.window_peak);

    let mut b = brain(Stub::default());
    for i in 0..2 * WINDOW_TICKS {
        b.tick(1.0 / 60.0, f64::from(i) * 16.0);
    }
    assert!(!b.dead(), "an idle brain is within its budget");
}

#[test]
fn bench_scene_is_optional() {
    let mut b = brain(Stub::default());
    b.bench_scene();
    assert!(b.dead(), "asked for, it faults");
}

#[test]
fn replies_are_checked_before_they_are_drawn() {
    let ok = empty_scene(SCREEN);
    assert_eq!(check::scene(&ok, SCREEN), Ok(()));
    let dot = Circle { x: 100.0, y: 100.0, r: 3.0, color: Rgba { rgb: [0, 0, 0], a: 1.0 } };
    let mut bad = Vec::new();
    let mut s = ok.clone();
    s.pup.puffs = vec![dot; 65];
    bad.push(("65 puffs", s));
    let mut s = ok.clone();
    s.pup.puffs = vec![dot, Circle { x: 5000.0, ..dot }];
    bad.push(("a pup 5000 px wide", s));
    let mut s = ok.clone();
    s.pup.puffs = vec![dot, Circle { y: 2500.0, ..dot }];
    bad.push(("a pup 2500 px tall", s));
    let mut s = ok.clone();
    s.pup.hit = Some(Rect { x: 0.0, y: 0.0, w: 1920.0, h: 1080.0 });
    bad.push(("a hit rect over the screen", s));
    let mut s = ok.clone();
    s.pup.shadow.rx = f64::NAN;
    bad.push(("a NaN", s));
    let mut s = ok.clone();
    s.pup.shadow.x = -3.0e9;
    bad.push(("a coordinate off any screen", s));
    let note = NoteDraw {
        x: 10.0,
        y: 10.0,
        w: 270.0,
        h: 120.0,
        tx: 100.0,
        ty: 140.0,
        pop: 1.0,
        icon_app: None,
        head: "Glyx".into(),
        time: "12:00".into(),
        title: vec![String::new(); 2],
        body: vec!["x".into(); 3],
        more: 0,
        animating: false,
    };
    let mut s = ok.clone();
    s.note = Some(note.clone());
    assert_eq!(check::scene(&s, SCREEN), Ok(()));
    // A ball thrown to the top of the screen, its shadow left on the floor: as tall as the screen.
    let shadow = Ellipse { x: 500.0, y: 1030.0, rx: 12.0, ry: 4.0, color: Rgba { rgb: [0, 0, 0], a: 0.2 } };
    let ball = ToyDraw { kind: ToyKind::Ball, cx: 500.0, cy: -20.0, w: 30.0, h: 30.0, rot: 0.0, shadow: Some(shadow), hit: None };
    let mut tall = ok.clone();
    tall.toys = vec![ball];
    assert_eq!(check::scene(&tall, SCREEN), Ok(()));
    s.note = Some(NoteDraw { title: vec![String::new(); 1_000], ..note.clone() });
    bad.push(("a note of 1000 lines", s.clone()));
    s.note = Some(NoteDraw { head: "x".repeat(10_000), ..note });
    bad.push(("a note head of 10 KB", s));
    for (what, s) in bad {
        assert!(check::scene(&s, SCREEN).is_err(), "{what}");
    }

    let menu = |n| Out { menu: Some(MenuReq { x: 0.0, y: 0.0, items: vec![MenuEntry::Separator; n] }), ..Out::default() };
    assert_eq!(check::out(&menu(10)), Ok(()));
    assert!(check::out(&menu(1_000)).is_err());
}

#[test]
fn names_are_bounded_where_they_decode() {
    let sound = |name: &'static str| Out { sounds: vec![Sound { name, vol: 1.0, rate: 1.0, at: 0.0 }], ..Out::default() };
    let wire = postcard::to_allocvec(&sound("yip")).unwrap();
    assert_eq!(postcard::from_bytes::<Out>(&wire).unwrap(), sound("yip"));
    let long: &'static str = "x".repeat(crate::scene::NAME_MAX + 1).leak();
    let wire = postcard::to_allocvec(&sound(long)).unwrap();
    assert!(postcard::from_bytes::<Out>(&wire).is_err(), "a name past NAME_MAX");
}
