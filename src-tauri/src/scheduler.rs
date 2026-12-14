//! The single refresh clock (DESIGN.md §7.3). Emits `glyx:tick` with the ids of widgets
//! that are due. While the window is hidden or minimized only the widgets named in `label`
//! keep ticking, so the tray icon and overlay stay current. Widgets with the `keys` permission
//! refresh at each new step of the counts (svc/keys.rs `STEP_SECS`) while the user is typing:
//! what they can read changes no more often.
//!
//! Widgets whose page declares its sources (host.widget, docs/widget-data.md §5.2.2) are timed
//! by key instead, in svc/source.rs, on the same clock: `glyx:tick` then carries one object,
//! the source, key and parts that are due for one page. The clock also tells when the
//! computer slept (`glyx:resume`), by the wall clock jumping ahead.
//!
//! The sources the host reads itself (system, keys, AI usage, svc/provided.rs) are read here
//! when due and pushed to their pages; while the window is hidden, the pages of the widgets in
//! the tray or a pill hear the time from here (`glyx:clock`), and alarms (svc/alarm.rs) go off
//! here, the clock waking early for one due within the second.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

/// While widget data cannot be saved, the shell is told again this often.
const STILL_UNSAVED: Duration = Duration::from_secs(30);

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut next: HashMap<String, Instant> = HashMap::new();
        // The step of the counts each key widget last refreshed in.
        let mut key_step: HashMap<String, u64> = HashMap::new();
        let mut seed = SystemTime::now().duration_since(UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64) | 1;
        let keys = app.state::<AppState>().keys.clone();
        // What the store last said of saving the widgets' data (None: saved), and when the shell
        // was last told.
        let mut unsaved: (Option<String>, Instant) = (None, Instant::now());
        loop {
            // Either the next second, the first key after a pause, or an alarm due sooner.
            let wait = app.state::<AppState>().alarms.next().map_or(1000, |at| at.saturating_sub(crate::svc::storage::now_ms()).clamp(10, 1000));
            let woken = tokio::time::timeout(Duration::from_millis(wait), keys.wake.notified()).await.is_ok();
            let typing = keys.typing();
            let shown = crate::window::is_seen(&app);
            let now = Instant::now();
            let mut due = Vec::new();
            let state = app.state::<AppState>();
            crate::bridge::fire_alarms(&app, crate::svc::storage::now_ms());
            // Widget data that cannot be written to the disk (the store tries again every few
            // seconds) is said in the window, not only in Settings › Data: until it is saved it
            // is in memory alone. Said when it starts and when it is over, and again now and
            // then while it lasts, for a window opened or loaded since.
            let failing = state.storage.failed();
            if failing != unsaved.0 || (failing.is_some() && now.duration_since(unsaved.1) >= STILL_UNSAVED) {
                let _ = app.emit_to("main", "glyx:unsaved", serde_json::json!({ "why": failing }));
                unsaved = (failing, now);
            }
            // Timed by their sources instead, or read by the host (svc/provided.rs).
            let mut sourced = state.sources.instances();
            sourced.extend(state.provided.instances());
            let routed: HashSet<String>;
            let access = crate::access::shared(&state.paths.data_root);
            {
                let rt = state.runtime.read().unwrap();
                routed = rt.label_routes.iter().map(|r| r.instance.clone()).collect();
                next.retain(|id, _| rt.instances.contains_key(id));
                key_step.retain(|id, _| rt.instances.contains_key(id));
                let step = crate::svc::storage::now_ms() / 1000 / crate::svc::keys::STEP_SECS;
                for (id, inst) in &rt.instances {
                    let Some(every) = inst.refresh else { continue };
                    if sourced.contains(id) {
                        continue;
                    }
                    if !shown && !rt.label_routes.iter().any(|r| r.instance == *id) {
                        continue;
                    }
                    if typing && rt.plugins.get(&inst.plugin_id).is_some_and(|p| crate::perm::counts_keys(p, &access)) {
                        if key_step.insert(id.clone(), step) != Some(step) {
                            due.push(id.clone());
                            next.insert(id.clone(), now + every);
                        }
                        continue;
                    }
                    if woken {
                        continue;
                    }
                    // The first refresh happens when the widget loads, so start one period later.
                    let at = next.entry(id.clone()).or_insert_with(|| now + every);
                    if *at <= now {
                        due.push(id.clone());
                        *at = now + jitter(every, &mut seed);
                    }
                }
            }
            if !due.is_empty() {
                let _ = app.emit_to("main", "glyx:tick", &due);
            }
            let sources = state.sources.due(&state.storage, crate::svc::storage::now_ms(), shown, &routed);
            if sources.woke {
                let _ = app.emit_to("main", "glyx:resume", ());
            }
            crate::bridge::tell_sources(&app, sources.events);
            for tick in sources.ticks {
                let _ = app.emit_to("main", "glyx:tick", tick);
            }
            // The sources the host reads itself, and the ticks of the pages of the widgets in the
            // tray or a pill while the window is hidden (their own timers then run late).
            let provided = state.provided.due(crate::svc::storage::now_ms(), shown, &routed, typing);
            crate::bridge::run_provided(&app, provided.jobs);
            for tick in provided.clock {
                let _ = app.emit_to("main", "glyx:clock", tick);
            }
        }
    });
}

/// ±10% so widgets with the same interval do not hit the network at the same moment.
fn jitter(d: Duration, seed: &mut u64) -> Duration {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    let factor = 0.9 + (*seed % 2001) as f64 / 10_000.0;
    d.mul_f64(factor)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jitter_stays_within_ten_percent() {
        let mut seed = 42;
        for _ in 0..1000 {
            let d = jitter(Duration::from_secs(100), &mut seed).as_secs_f64();
            assert!((90.0..=110.0).contains(&d), "{d}");
        }
    }
}
