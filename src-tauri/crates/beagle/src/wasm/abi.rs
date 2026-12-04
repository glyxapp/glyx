//! The pet-brain-wasm ABI's version, compiled into both sides (pet-brain-wasm includes this file
//! with `#[path]`): the module exports it (`pet_abi_version`) and the host (`WasmBrain::new`)
//! refuses a module whose number differs. It hashes what the two must agree on: the wire types'
//! source (events.rs, scene.rs, meta.rs; postcard has no schema, so a field added, moved or
//! retyped would decode wrongly without a word) and [`EXPORTS_REV`] for the export list. Carriage
//! returns are skipped, so a CRLF checkout of the same files gives the same number.

/// Bump when an export of pet-brain-wasm/src/lib.rs changes its signature or meaning.
/// 2: postcard only (the `wire` argument of `pet_input`, `pet_scene`, `pet_take_out` is gone).
const EXPORTS_REV: u64 = 2;

pub const ABI_VERSION: u64 = hash(&[
    include_bytes!("../events.rs"),
    include_bytes!("../scene.rs"),
    include_bytes!("../meta.rs"),
]);

/// FNV-1a over `parts`, seeded with [`EXPORTS_REV`].
const fn hash(parts: &[&[u8]]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325 ^ EXPORTS_REV;
    let mut i = 0;
    while i < parts.len() {
        let p = parts[i];
        let mut j = 0;
        while j < p.len() {
            if p[j] != b'\r' {
                h ^= p[j] as u64;
                h = h.wrapping_mul(0x0000_0100_0000_01b3);
            }
            j += 1;
        }
        i += 1;
    }
    h
}
