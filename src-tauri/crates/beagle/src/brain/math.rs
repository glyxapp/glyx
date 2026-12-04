//! The brain's transcendental functions, through the `libm` crate (pure Rust) rather than `f64`'s
//! methods: those call the platform's maths library (the MSVC CRT natively, compiler-builtins' libm
//! in WASM), which can differ in the last bit, so a brain built as WASM would drift from the native
//! one (the beagle example's parity test saw `sin` 1 ulp apart at its tick 843). `sqrt`, `floor`,
//! `ceil`, `abs`, `min`, `max` are exact everywhere and stay as methods. `powi` is not used: LLVM
//! lowers it per target and opt level (inline squarings or `__powidf2`), whose products can round
//! differently (the note's pop ease was 2 ulp apart at tick 5172): write the products out.

pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}

pub fn atan2(y: f64, x: f64) -> f64 {
    libm::atan2(y, x)
}

pub fn hypot(x: f64, y: f64) -> f64 {
    libm::hypot(x, y)
}
