//! `glyx-sync`: runs the sync server (docs/sync.md §9).
//!
//! ```text
//! glyx-sync --listen 0.0.0.0:8080 --data ./glyx-sync-data [--signup closed] [--anonymous off] [--quota 1024] [--proxy 127.0.0.1]
//!           [--mail smtps://user:pass@mail.example.com --mail-from "Glyx sync <sync@example.com>"]
//! ```
//!
//! It speaks plain HTTP: put it behind a reverse proxy that does TLS (Caddy, nginx), or keep it
//! on a network of your own. Its data folder is everything it keeps; a copy of it is a backup.

use std::io::Write as _;
use std::path::PathBuf;

use glyx_sync_server::{serve, Config};

/// Lines to stderr, each with its level: the server has no other log.
struct Stderr;

impl log::Log for Stderr {
    fn enabled(&self, m: &log::Metadata) -> bool {
        m.level() <= log::Level::Info
    }
    fn log(&self, r: &log::Record) {
        if self.enabled(r.metadata()) {
            let _ = writeln!(std::io::stderr(), "{} {}", r.level(), r.args());
        }
    }
    fn flush(&self) {}
}

const USAGE: &str = "glyx-sync --listen <address:port> --data <folder> [--signup open|closed] [--anonymous on|off] [--quota <MB per group>] [--history <days>] [--web on|off] \
[--proxy <address of the reverse proxy>] [--mail smtps://user:pass@host:465 --mail-from <address>]";

fn config(args: &[String]) -> Result<Config, String> {
    let mut cfg = Config::new("127.0.0.1:8080".parse().expect("an address"), PathBuf::from("glyx-sync-data"));
    let (mut mail, mut from) = (None, None);
    let mut it = args.iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--listen" => cfg.listen = value.parse().map_err(|_| format!("{value} is not an address and a port"))?,
            "--data" => cfg.data = PathBuf::from(value),
            "--signup" => cfg.signup = value == "open",
            "--anonymous" => cfg.anonymous = value == "on",
            "--quota" => cfg.quota = value.parse::<u64>().map_err(|_| format!("{value} is not a number of MB"))? * 1024 * 1024,
            // A debug build only: the server's clock, off the computer's by so many ms.
            #[cfg(debug_assertions)]
            "--clock" => glyx_sync_server::store::CLOCK_SKEW_MS.store(value.parse().map_err(|_| format!("{value} is not a number of ms"))?, std::sync::atomic::Ordering::Relaxed),
            "--web" => cfg.web = value == "on",
            "--history" => cfg.history_days = value.parse().map_err(|_| format!("{value} is not a number of days"))?,
            // Said once per proxy, or several with commas between.
            "--proxy" => {
                for a in value.split(',') {
                    cfg.proxies.push(a.trim().parse().map_err(|_| format!("{a} is not an address"))?);
                }
            }
            // Mail goes out through this SMTP server (mail.rs), from this address: both, or neither.
            "--mail" => mail = Some(value.clone()),
            "--mail-from" => from = Some(value.clone()),
            other => return Err(format!("unknown option {other}")),
        }
    }
    cfg.mail = match (mail, from) {
        (Some(url), Some(from)) => Some((url, from)),
        (None, None) => None,
        _ => return Err("--mail and --mail-from go together".into()),
    };
    Ok(cfg)
}

fn main() {
    let _ = log::set_logger(&Stderr);
    log::set_max_level(log::LevelFilter::Info);
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cfg = match config(&args) {
        Ok(c) => c,
        Err(e) => {
            log::error!("{e}\n{USAGE}");
            std::process::exit(2);
        }
    };
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("a runtime");
    runtime.block_on(async move {
        let data = cfg.data.clone();
        match serve(cfg).await {
            Ok(running) => {
                log::info!("glyx-sync listens on {} and keeps its data in {}", running.addr, data.display());
                let _ = tokio::signal::ctrl_c().await;
                running.stop();
            }
            Err(e) => {
                log::error!("cannot start: {e}");
                std::process::exit(1);
            }
        }
    });
}
