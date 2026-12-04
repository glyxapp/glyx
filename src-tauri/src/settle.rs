//! Before Glyx goes on purpose (the tray's Quit, an update's installer, a restart after a folder
//! moved or was restored), its pages hand over what they still hold: text a widget keeps a moment
//! before it saves it (Notes saves half a second after the last key), and writes waiting in a
//! window's queue behind one the host has not answered yet (src/frames.js).
//!
//! Every window that runs plugin pages is asked: the main window (`glyx:settle`,
//! src/frame-session.js hostSettle) and each mini app's window, which is told what a closing one
//! is told (screen.rs close_after_drain, src/screen-window.js "closing") and is left open. Each
//! tells its pages nobody sees them, as a hidden window does, waits for their writes, and answers
//! "drained" on `glyx:screen` with the token sent to it alone. An event, as a screen window's
//! answer already was (it has no command but plugin_call, capabilities/screen.json): one listener
//! and one check, the token, hear every window, and nothing is kept to find who waits for a
//! command's call.
//!
//! All of them have `DEADLINE` together. An exit never hangs on a page: past it Glyx goes anyway,
//! with one line in the log. What the host itself holds is saved after that, as before: by
//! `RunEvent::Exit` (main.rs) for Quit and a restart, by the updater before its installer runs.
//! When Windows shuts down or the user logs off, shutdown.rs asks the pages the same way, from
//! the few seconds Windows gives every window.

use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

/// How long the windows have, all together, to say their pages' writes are out. The main window
/// gives up a little sooner by itself (src/frame-session.js SETTLE_MS), so it mostly answers. A
/// page that does not say it heard within a second is not waited for (HEARD_MS), so this much is
/// only for pages that are saving, on a slow computer.
pub const DEADLINE: Duration = Duration::from_millis(4000);

const MAIN: &str = "main";

/// Asks every window that runs plugin pages to settle, and waits until each answered or
/// `DEADLINE` passed. Never on the main thread: the windows need it to hear and to answer.
pub async fn pages<R: Runtime>(app: &AppHandle<R>) {
    let mut labels = crate::screen::open_labels(app);
    if app.get_webview_window(MAIN).is_some() {
        labels.push(MAIN.into());
    }
    if labels.is_empty() {
        return;
    }
    // A token per window, which only that window is sent: no other can answer for it (screen.rs).
    let asked: Vec<(String, String)> = labels.into_iter().map(|label| {
        let token = crate::screen::drain_token(&label);
        (label, token)
    }).collect();
    let (tx, rx) = unbounded_channel::<String>();
    let expect = asked.clone();
    let heard = app.listen("glyx:screen", move |e| {
        let d: Value = serde_json::from_str(e.payload()).unwrap_or_default();
        if let Some((label, _)) = expect.iter().find(|(label, token)| crate::screen::is_drained(&d, label, token)) {
            let _ = tx.send(label.clone());
        }
    });
    for (label, token) in &asked {
        let _ = if label == MAIN {
            app.emit_to(MAIN, "glyx:settle", json!({ "token": token }))
        } else {
            app.emit_to(label.as_str(), "glyx:screen-host", json!({ "label": label, "type": "closing", "token": token }))
        };
    }
    let silent = wait(asked.into_iter().map(|(label, _)| label).collect(), rx, DEADLINE).await;
    app.unlisten(heard);
    if !silent.is_empty() {
        log::warn!("going without hearing that the writes of {} were out", silent.join(", "));
    }
}

/// Waits until every window of `left` answered on `answers` (its label), or for `deadline`: the
/// windows that had not answered by then, none when all did.
async fn wait(mut left: Vec<String>, mut answers: UnboundedReceiver<String>, deadline: Duration) -> Vec<String> {
    let all = async {
        while !left.is_empty() {
            match answers.recv().await {
                Some(label) => left.retain(|l| *l != label),
                // Nobody can answer any more.
                None => break,
            }
        }
    };
    let _ = tokio::time::timeout(deadline, all).await;
    left
}

/// Quit: Glyx exits once its pages settled, where `app.exit(0)` was called at once before
/// (`RunEvent::Exit` then saves what the host holds). It returns at once: the tray's menu and a
/// sync command run on the main thread.
pub fn exit<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        pages(&app).await;
        app.exit(0);
    });
}

/// Restarts Glyx once its pages settled. It waits, so it is for a thread of its own.
pub fn restart<R: Runtime>(app: &AppHandle<R>) -> ! {
    tauri::async_runtime::block_on(pages(app));
    app.restart()
}

/// Glyx stays after all (an update that would not install): the main window tells its pages
/// their context as it is again, those in a mini app's window too, which it sends theirs.
pub fn back<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to(MAIN, "glyx:settle", json!({ "back": true }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    fn labels(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn goes_at_once_when_every_window_answered() {
        let (tx, rx) = unbounded_channel();
        // In another order than asked, one of them twice, and one nobody asked.
        for l in ["screen-notes", "main", "screen-other", "main"] {
            tx.send(l.to_string()).unwrap();
        }
        let t = Instant::now();
        let silent = rt().block_on(wait(labels(&["main", "screen-notes"]), rx, Duration::from_secs(30)));
        assert!(silent.is_empty());
        assert!(t.elapsed() < Duration::from_secs(5), "did not wait for the deadline");
        // Nobody to ask: nothing to wait for.
        let (_tx, rx) = unbounded_channel();
        assert!(rt().block_on(wait(Vec::new(), rx, Duration::from_secs(30))).is_empty());
    }

    #[test]
    fn goes_at_the_deadline_when_a_window_never_answers() {
        let (tx, rx) = unbounded_channel();
        tx.send("main".to_string()).unwrap();
        let t = Instant::now();
        let silent = rt().block_on(wait(labels(&["main", "screen-notes"]), rx, Duration::from_millis(80)));
        assert_eq!(silent, ["screen-notes"]);
        assert!(t.elapsed() >= Duration::from_millis(80), "waited for the deadline");
        assert!(t.elapsed() < Duration::from_secs(5));
        // The same when nobody can answer any more (the listener is gone): no wait at all.
        let (tx, rx) = unbounded_channel::<String>();
        drop(tx);
        assert_eq!(rt().block_on(wait(labels(&["main"]), rx, Duration::from_secs(30))), ["main"]);
    }

    #[test]
    fn an_answer_that_comes_while_waiting_ends_the_wait() {
        let (tx, rx) = unbounded_channel();
        let rt = rt();
        rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(40)).await;
            tx.send("main".to_string()).unwrap();
        });
        let t = Instant::now();
        assert!(rt.block_on(wait(labels(&["main"]), rx, Duration::from_secs(30))).is_empty());
        assert!(t.elapsed() >= Duration::from_millis(40) && t.elapsed() < Duration::from_secs(5));
    }
}
