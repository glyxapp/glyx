//! Sync between a person's computers (docs/sync.md): the host pushes and pulls each key's group,
//! sealed with keys the server never has, through a server anyone can run (crates/sync-server).
//!
//! - `crypto.rs`: the keys and what they seal.
//! - `transport.rs`: what the engine asks of where the blocks are kept; one in memory for tests.
//! - `folder.rs`: the blocks as files in a folder, for a group with no server; `folder/member.rs`:
//!   being a member of one.
//! - `mark.rs`: what a PC is, whatever is installed on it (a computer's mark).
//! - `who.rs`: this computer in its group, a server's or a folder's, as the service asks of it.
//! - `engine.rs`: the index, the push, the pull and its merge, the fuse.
//! - `service.rs`: the service the app runs: the membership kept across runs, the thread.
//! - `client.rs`: the server's calls, signed, and what makes this computer a member of a group.

pub mod board;
pub mod client;
pub mod crypto;
pub mod engine;
pub mod folder;
pub mod mark;
pub mod service;
pub mod transport;
pub mod who;
