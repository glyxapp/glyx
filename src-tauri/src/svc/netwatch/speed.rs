//! A speed test, only when the user presses the button (docs/network-app.md §6): Cloudflare's
//! speed servers (speed.cloudflare.com, the nearest of theirs), the time of an empty answer
//! eight times, then as much as can be downloaded on 4 connections for 8 s and uploaded on 3 for
//! 6 s, 250 MB and 100 MB at most. Nothing runs on its own; the page asks how far it is while it
//! runs and shows the numbers as they come.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

const DOWN: &str = "https://speed.cloudflare.com/__down";
const UP: &str = "https://speed.cloudflare.com/__up";
const DOWN_FOR: Duration = Duration::from_secs(8);
const UP_FOR: Duration = Duration::from_secs(6);
const DOWN_MAX: u64 = 250_000_000;
const UP_MAX: u64 = 100_000_000;
/// The first moments of each are slow start and not counted.
const WARM: Duration = Duration::from_millis(1200);

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Test {
    pub running: bool,
    /// "ping", "down", "up", "done" or "error".
    pub phase: &'static str,
    /// When it began, epoch ms.
    pub at: u64,
    /// Milliseconds, the middle of the answers and how much they vary.
    pub ping: Option<f64>,
    pub jitter: Option<f64>,
    /// Mbps, so far while it runs.
    pub down: Option<f64>,
    pub up: Option<f64>,
    /// Bytes moved in all, both ways.
    pub bytes: u64,
    /// Where the server is: Cloudflare's code of the city ("SIN", "HKG").
    pub place: Option<String>,
    pub error: Option<String>,
}

fn state() -> &'static Mutex<Test> {
    static S: OnceLock<Mutex<Test>> = OnceLock::new();
    S.get_or_init(Default::default)
}

/// How the test stands, or the last one.
pub fn status() -> Test {
    state().lock().unwrap().clone()
}

/// Starts a test unless one runs; true if it started.
pub fn start() -> bool {
    {
        let mut s = state().lock().unwrap();
        if s.running {
            return false;
        }
        *s = Test { running: true, phase: "ping", at: crate::svc::storage::now_ms(), ..Default::default() };
    }
    tauri::async_runtime::spawn(async {
        if let Err(e) = run().await {
            let mut s = state().lock().unwrap();
            s.phase = "error";
            s.error = Some(e);
        }
        state().lock().unwrap().running = false;
    });
    true
}

fn set(f: impl FnOnce(&mut Test)) {
    f(&mut state().lock().unwrap());
}

async fn run() -> Result<(), String> {
    let client = crate::svc::net::client_builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;

    // The time of an empty answer, less the server's own (its Server-Timing); the first one also
    // opens the connection and is not counted.
    let mut times = Vec::new();
    for i in 0..9 {
        let t = Instant::now();
        let r = client.get(format!("{DOWN}?bytes=0")).send().await.map_err(|e| format!("Cloudflare does not answer: {e}"))?;
        let took = t.elapsed().as_secs_f64() * 1000.0;
        let server = r.headers().get("server-timing").and_then(|v| v.to_str().ok()).and_then(server_ms).unwrap_or(0.0);
        if i == 0 {
            let place = r.headers().get("cf-meta-colo").and_then(|v| v.to_str().ok()).map(str::to_string);
            set(|s| s.place = place);
        }
        let _ = r.bytes().await;
        if i > 0 {
            times.push((took - server).max(0.1));
        }
    }
    let (ping, jitter) = ping_of(&times);
    set(|s| {
        s.ping = Some(ping);
        s.jitter = Some(jitter);
        s.phase = "down";
    });

    let down = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let mut tasks = Vec::new();
    for _ in 0..4 {
        let (client, down, stop) = (client.clone(), down.clone(), stop.clone());
        tasks.push(tauri::async_runtime::spawn(async move {
            while !stop.load(Ordering::Relaxed) {
                let Ok(mut r) = client.get(format!("{DOWN}?bytes=25000000")).send().await else { break };
                while let Ok(Some(chunk)) = r.chunk().await {
                    down.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                    if stop.load(Ordering::Relaxed) {
                        break;
                    }
                }
            }
        }));
    }
    let mbps = measure(&down, DOWN_FOR, DOWN_MAX, |v| set(|s| s.down = Some(v))).await;
    stop.store(true, Ordering::Relaxed);
    for t in tasks {
        t.abort();
    }
    let got = down.load(Ordering::Relaxed);
    if got == 0 {
        return Err("nothing could be downloaded".into());
    }
    set(|s| {
        s.down = Some(mbps);
        s.bytes = got;
        s.phase = "up";
    });

    // Uploads count when each 4 MB is through.
    let up = Arc::new(AtomicU64::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let body = vec![0x30u8; 4_000_000];
    let mut tasks = Vec::new();
    for _ in 0..3 {
        let (client, up, stop, body) = (client.clone(), up.clone(), stop.clone(), body.clone());
        tasks.push(tauri::async_runtime::spawn(async move {
            while !stop.load(Ordering::Relaxed) {
                let len = body.len() as u64;
                match client.post(UP).body(body.clone()).send().await {
                    Ok(r) if r.status().is_success() => drop(up.fetch_add(len, Ordering::Relaxed)),
                    _ => break,
                }
            }
        }));
    }
    let mbps = measure(&up, UP_FOR, UP_MAX, |v| set(|s| s.up = Some(v))).await;
    stop.store(true, Ordering::Relaxed);
    for t in tasks {
        t.abort();
    }
    let sent = up.load(Ordering::Relaxed);
    set(|s| {
        s.up = (sent > 0).then_some(mbps);
        s.bytes = got + sent;
        s.phase = "done";
    });
    Ok(())
}

/// Mbps over the time after the warm-up, said every quarter second as it goes; until `max`
/// bytes or `long`.
async fn measure(count: &AtomicU64, long: Duration, max: u64, mut say: impl FnMut(f64)) -> f64 {
    let start = Instant::now();
    let mut from: Option<(Instant, u64)> = None;
    let mut mbps = 0.0;
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let n = count.load(Ordering::Relaxed);
        let t = Instant::now();
        match from {
            None if t - start >= WARM => from = Some((t, n)),
            Some((t0, n0)) if t > t0 => {
                mbps = rate(n - n0, (t - t0).as_secs_f64());
                say(mbps);
            }
            _ => {}
        }
        if t - start >= long || n >= max {
            break;
        }
    }
    // Ended before the warm-up was over (a small line or the cap): all of it.
    if from.is_none() {
        mbps = rate(count.load(Ordering::Relaxed), start.elapsed().as_secs_f64());
    }
    mbps
}

/// Megabits a second, to a tenth.
pub fn rate(bytes: u64, secs: f64) -> f64 {
    if secs <= 0.0 {
        return 0.0;
    }
    (bytes as f64 * 8.0 / secs / 1e5).round() / 10.0
}

/// The middle of the times and the mean step between one and the next, to a tenth.
pub fn ping_of(times: &[f64]) -> (f64, f64) {
    if times.is_empty() {
        return (0.0, 0.0);
    }
    let mut sorted = times.to_vec();
    sorted.sort_by(f64::total_cmp);
    let mid = sorted[sorted.len() / 2];
    let jitter = if times.len() > 1 { times.windows(2).map(|w| (w[1] - w[0]).abs()).sum::<f64>() / (times.len() - 1) as f64 } else { 0.0 };
    ((mid * 10.0).round() / 10.0, (jitter * 10.0).round() / 10.0)
}

/// The server's own time in a Server-Timing header: "cfRequestDuration;dur=12.3".
pub fn server_ms(v: &str) -> Option<f64> {
    v.split([',', ';']).find_map(|p| p.trim().strip_prefix("dur=")).and_then(|d| d.parse().ok())
}
