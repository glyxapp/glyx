# pet-brain-wasm

The native Beage pup's brain (`src-tauri/crates/beagle/src/brain`) built as a WASM module. Glyx runs it
in a sandbox (wasmi: fuel per call and per tick on average, 32 MB of memory, checked replies, an
ABI check) when the pet folder of
glyx.yml's `pet: { assets }` holds a `brain.wasm` (docs/settings.md §3.7); without one, the pup
runs the brain built into Glyx.

## Give a pet folder its brain

From this folder (`src-tauri/pet-brain-wasm`), with the target installed once
(rustup installs it by itself: `src-tauri/rust-toolchain.toml` names it):

```sh
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/pet_brain_wasm.wasm <pet folder>/brain.wasm
```

Then reload the config (a pet on screen starts again with it; a hidden one reads it on Show pet):
glyx.log says `beagle: brain in WASM (N KB)`.

The module must come from the same Glyx source as the app that runs it: both sides carry a hash
of the wire types and the export list (`src-tauri/crates/beagle/src/wasm/abi.rs`), and Glyx refuses a
module whose hash differs (the pet is then unavailable, the reason in glyx.log). Rebuild it after
any change to `crates/beagle/src/brain/` or `crates/beagle/src/{events,scene,meta}.rs`: the hash covers only the
wire types and exports, so a module built before a change of behaviour in `brain/` still loads
and runs the old behaviour.

A debug build of Glyx (`tauri dev`) runs the module far slower than release (about 2.5 ms per
tick against ~0.13 ms).

## Try it without Glyx

```sh
cd ..   # src-tauri
cargo run -p glyx-beagle --example beagle -- <pet folder> --wasm pet-brain-wasm/target/wasm32-unknown-unknown/release/pet_brain_wasm.wasm
```

`--bench` times it against the built-in brain; the parity tests (`crates/beagle/examples/beagle-wasm/parity.rs`)
check that both give the same scenes bit for bit.
