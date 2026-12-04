//! The tick pacer (draw.md LOOP-1, clips.md CLIPS-60 / O-6): a helper thread posts one tick
//! message to the pet's window per period, never more than one in flight, on absolute deadlines
//! (std's high-resolution sleep). The period is the primary display mode's refresh period times
//! the whole number nearest refresh / 60 (60 -> 60 Hz, 120 -> 60, 144 -> 72, 75 -> 75), re-read
//! every 2 s. Not `DwmFlush`: with only layered-window updates in flight it returned about every
//! 93 ms on a 2560 x 1440 desktop (10.7 ticks/s, so the 0.05 s dt clamp slowed the pup to half
//! speed); nor DWM's `rateRefresh`, which reported the idle composition rate (32 Hz) there.
//! Paused while the pet is hidden: the thread is parked until it is shown again. Owner: task WINDOW.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::core::PCWSTR;
use windows::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

/// The period when DWM gives no refresh rate (60 Hz).
const FALLBACK: Duration = Duration::from_micros(16_667);
/// How often the refresh rate is read again (the primary monitor or its mode may change).
const REREAD: Duration = Duration::from_secs(2);
/// While paused the thread is parked, and woken when that ends (`set_paused`, `stop`); it also
/// looks by itself this often, should a wake ever be missed. Not a short sleep in a loop: a pet
/// hidden for hours woke the processor ten times a second for nothing.
const PAUSED: Duration = Duration::from_secs(30);

#[derive(Default)]
struct Flags {
    /// A tick is posted and not yet handled.
    pending: AtomicBool,
    paused: AtomicBool,
    stop: AtomicBool,
}

/// The "tick handled" side of the pacer, kept where the tick message is handled.
pub struct Ticker(Arc<Flags>);

impl Ticker {
    /// The tick message arrived: the next frame may post another.
    pub fn ticked(&self) {
        self.0.pending.store(false, Ordering::Release);
    }
}

pub struct Pacer {
    flags: Arc<Flags>,
    thread: Option<JoinHandle<()>>,
}

impl Pacer {
    /// Starts posting `msg` to `hwnd` (raw) once per tick period.
    pub fn start(hwnd: isize, msg: u32) -> Result<Pacer, String> {
        let flags = Arc::new(Flags::default());
        let f = flags.clone();
        let thread = std::thread::Builder::new()
            .name("glyx-beagle-pacer".into())
            .spawn(move || run(&f, hwnd, msg))
            .map_err(|e| format!("pacer thread: {e}"))?;
        Ok(Pacer { flags, thread: Some(thread) })
    }

    pub fn ticker(&self) -> Ticker {
        Ticker(self.flags.clone())
    }

    pub fn set_paused(&self, on: bool) {
        self.flags.paused.store(on, Ordering::Release);
        if !on {
            self.wake();
        }
    }

    /// Wakes the thread from its park while paused, to see a flag that changed.
    fn wake(&self) {
        if let Some(t) = &self.thread {
            t.thread().unpark();
        }
    }

    /// Stops and joins the thread.
    pub fn stop(&mut self) {
        self.flags.stop.store(true, Ordering::Release);
        self.wake();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Pacer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// The tick period for the primary display's mode refresh rate (see the module doc), or 60 Hz.
fn period() -> Duration {
    let mut dm = DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() };
    // SAFETY: a sized out struct; a null device name is the primary display.
    if !unsafe { EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut dm) }.as_bool() {
        return FALLBACK;
    }
    // 0 or 1 = "the hardware default".
    let hz = dm.dmDisplayFrequency as f64;
    if !(45.0..=1000.0).contains(&hz) {
        return FALLBACK;
    }
    let k = (hz / 60.0).round().max(1.0);
    Duration::from_secs_f64(k / hz)
}

fn run(f: &Flags, hwnd: isize, msg: u32) {
    let mut every = period();
    log::info!("beagle: tick period {:.2} ms", every.as_secs_f64() * 1000.0);
    let mut read_at = Instant::now();
    let mut next = Instant::now() + every;
    while !f.stop.load(Ordering::Acquire) {
        if f.paused.load(Ordering::Acquire) {
            // A wake that came just before this (its token is kept) or a spurious one only makes
            // the loop look at the flags again.
            std::thread::park_timeout(PAUSED);
            next = Instant::now() + every;
            continue;
        }
        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        }
        // Absolute deadlines keep the rate steady; after a stall start again from now.
        next += every;
        let now = Instant::now();
        if next < now {
            next = now + every;
        }
        if now - read_at >= REREAD {
            read_at = now;
            let p = period();
            if p != every {
                log::debug!("beagle: tick period {:.2} ms", p.as_secs_f64() * 1000.0);
                every = p;
            }
        }
        if f.stop.load(Ordering::Acquire) || f.paused.load(Ordering::Acquire) {
            continue;
        }
        if !f.pending.swap(true, Ordering::AcqRel) {
            // SAFETY: posting to a window of another thread; a closed window just fails.
            let posted = unsafe { PostMessageW(Some(HWND(hwnd as *mut _)), msg, WPARAM(0), LPARAM(0)) };
            if posted.is_err() {
                f.pending.store(false, Ordering::Release);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_paused_pacer_stops_at_once() {
        // No window (0): a tick's post fails, which the loop takes as a closed window.
        let mut p = Pacer::start(0, 0x8000).unwrap();
        p.set_paused(true);
        // Long enough for the thread to see the flag and park.
        std::thread::sleep(Duration::from_millis(80));
        let at = Instant::now();
        p.stop();
        assert!(at.elapsed() < PAUSED / 10, "stop waited out the park: {:?}", at.elapsed());
    }
}
