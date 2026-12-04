//! The beagle pup's brain as a WASM module (wasm32-unknown-unknown), for a host that keeps the
//! windows, the renderer and the 60 Hz loop: Glyx runs it from a pet folder's `brain.wasm`
//! (src-tauri/crates/beagle/src/wasm, docs/settings.md §3.7), and so does crates/beagle/examples/beagle.rs. The brain's
//! source is reused as is through `#[path]` (no copy), laid out as `beagle::{scene, events, meta,
//! brain}` so its `super::super::scene` paths resolve.
//!
//! Build it, and give it to a pet folder (README.md):
//! ```text
//! cargo build --release --target wasm32-unknown-unknown
//! # then copy target/wasm32-unknown-unknown/release/pet_brain_wasm.wasm to <pet folder>/brain.wasm
//! ```
//!
//! C ABI (all exports `pet_*`; pointers and lengths are u32 offsets into this module's memory):
//! - `pet_alloc(len) -> ptr`, `pet_free(ptr, len)`: buffers the host fills (meta, input, clock).
//! - `pet_new(meta_ptr, meta_len, screen_w, screen_h, floor_y, seed, now_ms) -> i32`: 0 ok, 1 bad
//!   meta JSON. The meta is `beagle.json`'s content (or `Meta` serialized back).
//! - `pet_input(ptr, len, now_ms) -> i32`: one serialized `Input`; 0 ok, 1 bad input, 2 no brain.
//! - `pet_tick(dt, now_ms)`, `pet_set_clock(ptr, len)` ("HH:MM", UTF-8).
//! - `pet_scene() -> u64`, `pet_take_out() -> u64`: the serialized `Scene` / `Out` as
//!   `ptr << 32 | len`, in a buffer this module owns, valid until the next `pet_scene` / `pet_take_out`.
//! - `pet_hit_on()`, `pet_pressing()`, `pet_wants_cursor() -> i32` (0/1), `pet_cursor() -> i32`
//!   (`CursorShape` index), and `pet_flags() -> i32`: all four at once (bit 0 hit_on, 1 pressing,
//!   2 wants_cursor, bits 8.. the cursor shape).
//! - `pet_bench_scene() -> i32`: builds the scene and drops it (the micro-benchmark's split of
//!   scene building from its serialization).
//! - `pet_abi_version() -> u64`: a hash of the wire types' source and the export list
//!   (src-tauri/crates/beagle/src/wasm/abi.rs); the host refuses a module built from other ones.
//!
//! Serialized values cross as postcard (compact binary, f64 as 8 raw bytes); only the meta is JSON.
//!
//! Import: `env.measure_text(font, ptr, len) -> f64`: the note text's width in world px, `font`
//! the index in `NoteFont::ALL`.

pub mod beagle {
    #[path = "../../../crates/beagle/src/brain/mod.rs"]
    pub mod brain;
    #[path = "../../../crates/beagle/src/events.rs"]
    pub mod events;
    #[path = "../../../crates/beagle/src/meta.rs"]
    pub mod meta;
    #[path = "../../../crates/beagle/src/scene.rs"]
    pub mod scene;
}

#[path = "../../crates/beagle/src/wasm/abi.rs"]
mod abi;

use std::cell::RefCell;
use std::sync::Arc;

use beagle::brain::Brain;
use beagle::events::{CursorShape, Input};
use beagle::meta::Meta;
use beagle::scene::{NoteFont, Screen, TextMeasure};

#[link(wasm_import_module = "env")]
extern "C" {
    fn measure_text(font: u32, ptr: *const u8, len: usize) -> f64;
}

struct HostMeasure;

impl TextMeasure for HostMeasure {
    fn width(&self, font: NoteFont, text: &str) -> f64 {
        let code = NoteFont::ALL.iter().position(|f| *f == font).unwrap_or(0) as u32;
        // SAFETY: the host reads `len` bytes at `ptr` in this module's memory during the call.
        unsafe { measure_text(code, text.as_ptr(), text.len()) }
    }
}

struct Live {
    brain: Option<Brain>,
    scene: Vec<u8>,
    out: Vec<u8>,
}

thread_local! {
    static LIVE: RefCell<Live> = const { RefCell::new(Live { brain: None, scene: Vec::new(), out: Vec::new() }) };
}

/// Serializes `v` into `buf` (reused across calls) and returns it as `ptr << 32 | len`.
fn encode<T: serde::Serialize>(v: &T, buf: &mut Vec<u8>) -> u64 {
    buf.clear();
    if let Ok(b) = postcard::to_extend(v, std::mem::take(buf)) {
        *buf = b;
    }
    ((buf.as_ptr() as u64) << 32) | buf.len() as u64
}

/// # Safety
/// `ptr..ptr + len` is a live buffer of this module (from `pet_alloc`).
unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    }
}

#[no_mangle]
pub extern "C" fn pet_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr, len` came from `pet_alloc(len)` and is freed once.
#[no_mangle]
pub unsafe extern "C" fn pet_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

/// # Safety
/// `meta_ptr, meta_len` is a buffer from `pet_alloc`.
#[no_mangle]
pub unsafe extern "C" fn pet_new(meta_ptr: *const u8, meta_len: usize, w: f64, h: f64, floor_y: f64, seed: u64, now_ms: f64) -> i32 {
    let meta = std::str::from_utf8(bytes(meta_ptr, meta_len)).map_err(|e| e.to_string()).and_then(Meta::parse);
    let Ok(meta) = meta else { return 1 };
    let brain = Brain::new(Arc::new(meta), Screen { w, h, floor_y }, Box::new(HostMeasure), seed, now_ms);
    LIVE.with_borrow_mut(|l| l.brain = Some(brain));
    0
}

/// # Safety
/// `ptr, len` is a buffer from `pet_alloc`.
#[no_mangle]
pub unsafe extern "C" fn pet_input(ptr: *const u8, len: usize, now_ms: f64) -> i32 {
    let Ok(ev) = postcard::from_bytes::<Input>(bytes(ptr, len)) else { return 1 };
    LIVE.with_borrow_mut(|l| match l.brain.as_mut() {
        Some(brain) => {
            brain.input(ev, now_ms);
            0
        }
        None => 2,
    })
}

#[no_mangle]
pub extern "C" fn pet_tick(dt: f64, now_ms: f64) {
    LIVE.with_borrow_mut(|l| {
        if let Some(b) = l.brain.as_mut() {
            b.tick(dt, now_ms);
        }
    });
}

/// # Safety
/// `ptr, len` is a buffer from `pet_alloc`.
#[no_mangle]
pub unsafe extern "C" fn pet_set_clock(ptr: *const u8, len: usize) {
    let hhmm = String::from_utf8_lossy(bytes(ptr, len)).into_owned();
    LIVE.with_borrow_mut(|l| {
        if let Some(b) = l.brain.as_mut() {
            b.set_clock(hhmm);
        }
    });
}

#[no_mangle]
pub extern "C" fn pet_scene() -> u64 {
    LIVE.with_borrow_mut(|l| {
        let Live { brain, scene, .. } = l;
        match brain.as_ref() {
            Some(b) => encode(&b.scene(), scene),
            None => 0,
        }
    })
}

#[no_mangle]
pub extern "C" fn pet_take_out() -> u64 {
    LIVE.with_borrow_mut(|l| {
        let Live { brain, out, .. } = l;
        match brain.as_mut() {
            Some(b) => encode(&b.take_out(), out),
            None => 0,
        }
    })
}

fn with_brain(f: impl FnOnce(&Brain) -> i32) -> i32 {
    LIVE.with_borrow(|l| l.brain.as_ref().map(f).unwrap_or(0))
}

#[no_mangle]
pub extern "C" fn pet_hit_on() -> i32 {
    with_brain(|b| b.hit_on() as i32)
}

#[no_mangle]
pub extern "C" fn pet_pressing() -> i32 {
    with_brain(|b| b.pressing() as i32)
}

#[no_mangle]
pub extern "C" fn pet_wants_cursor() -> i32 {
    with_brain(|b| b.wants_cursor() as i32)
}

fn cursor_code(c: CursorShape) -> i32 {
    match c {
        CursorShape::Arrow => 0,
        CursorShape::Grab => 1,
        CursorShape::Grabbing => 2,
        CursorShape::Pet => 3,
        CursorShape::Pointer => 4,
    }
}

#[no_mangle]
pub extern "C" fn pet_cursor() -> i32 {
    with_brain(|b| cursor_code(b.cursor()))
}

#[no_mangle]
pub extern "C" fn pet_flags() -> i32 {
    with_brain(|b| b.hit_on() as i32 | (b.pressing() as i32) << 1 | (b.wants_cursor() as i32) << 2 | cursor_code(b.cursor()) << 8)
}

#[no_mangle]
pub extern "C" fn pet_abi_version() -> u64 {
    abi::ABI_VERSION
}

#[no_mangle]
pub extern "C" fn pet_bench_scene() -> i32 {
    with_brain(|b| std::hint::black_box(b.scene()).fx.len() as i32)
}
