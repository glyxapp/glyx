//! Alarms (`host.alarm`, docs/widget-data.md §6.2, §12.6): a widget asks the host to tell it at
//! an exact time, and to show a notification then. The host keeps the time, so the alarm goes off
//! on time while the window is hidden (where a page's timers run late or not at all) and while
//! the widget's page is not running; it is saved in `state\alarms.json`, so one still to come
//! survives a restart. One that came while Glyx was closed is dropped when it starts again: like
//! a timer that ran out then, it is late, and says nothing (Timer finished it quietly before).
//!
//! An alarm is the widget's own, by name: setting a name again moves it, `cancel` takes it away.
//! While the data folder is read-only (locations.rs) a new one is refused (READ_ONLY), and what
//! goes off or is cancelled changes the list in memory only.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::{CallError, Code, CallResult};

/// A widget keeps at most this many alarms; an alarm is at most a year ahead.
const PER_WIDGET: usize = 16;
/// What is kept of an alarm's title and body, in characters: all a notification shows, and one
/// more, so it still ends them with … when they were longer (bridge.rs notify).
const TITLE_CHARS: usize = 81;
const BODY_CHARS: usize = 241;
const AHEAD_MS: u64 = 366 * 86_400_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Alarm {
    pub plugin: String,
    pub instance: String,
    pub name: String,
    /// When, in epoch ms.
    pub at: u64,
    /// The notification's title and text; no title, no notification (the page still hears it).
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
}

pub struct Alarms {
    /// None in tests that keep them in memory.
    file: Option<PathBuf>,
    list: Mutex<Vec<Alarm>>,
    /// The file is there but could not be read: why. Alarms set meanwhile are kept in memory and
    /// added to the file's once it reads; it is never written over before.
    unreadable: Mutex<Option<String>>,
    /// Alarms cancelled (by widget and name) while the file could not be read: not brought back
    /// from it once it reads.
    cancelled: Mutex<Vec<(String, String)>>,
    /// Held by a save from the copy of the list it takes to the end of its write: two saves at
    /// once would share one temp file, and the one with the older list could land last.
    saving: Mutex<()>,
    /// The last save failed: what the file has is not the list. The next save, or `flush` at
    /// exit, writes it.
    unsaved: std::sync::atomic::AtomicBool,
    /// When a failed save was last tried again (ms), so the clock's every second does not.
    retried: std::sync::atomic::AtomicU64,
}

/// A save that failed is tried again by the clock this often.
const RETRY_MS: u64 = 5000;

/// The alarms in `file`: none when it is not there; an error when it is there but cannot be
/// read. A damaged file is set aside (`alarms.json.damaged`) and the list starts empty.
fn load(file: &std::path::Path) -> Result<Vec<Alarm>, String> {
    let Some(bytes) = crate::files::read_opt(file).map_err(|e| e.to_string())? else { return Ok(Vec::new()) };
    match serde_json::from_slice(&bytes) {
        Ok(l) => Ok(l),
        Err(_) if crate::locations::writing(file).is_ok_and(|_w| crate::files::set_aside(file)) => {
            log::warn!("{} was damaged; kept as alarms.json.damaged", file.display());
            Ok(Vec::new())
        }
        Err(e) => Err(format!("it is damaged ({e})")),
    }
}

impl Alarms {
    /// Reads `file`, dropping the alarms that came while Glyx was closed.
    pub fn new(file: Option<PathBuf>, now: u64) -> Self {
        let (mut list, unreadable) = match file.as_deref().map(load).unwrap_or(Ok(Vec::new())) {
            Ok(l) => (l, None),
            Err(e) => {
                log::warn!("cannot read alarms: {e}; not saved until they can be read");
                (Vec::new(), Some(e))
            }
        };
        let before = list.len();
        list.retain(|a| a.at > now);
        let alarms = Alarms { file, list: Mutex::new(list), unreadable: Mutex::new(unreadable), cancelled: Mutex::new(Vec::new()), saving: Mutex::new(()), unsaved: Default::default(), retried: Default::default() };
        if alarms.list.lock().unwrap().len() != before {
            alarms.save();
        }
        alarms
    }

    /// Sets (or moves) the widget's alarm `name`. A Widget lab card's stays in memory.
    pub fn set(&self, a: Alarm, now: u64) -> CallResult<()> {
        // No longer than a notification shows of them (it cuts a title at 80 characters and a
        // body at 240): the list is kept in a file written whole at every change of any widget's
        // alarm, and a page could put megabytes in each of its alarms, for a year.
        let a = Alarm { title: a.title.chars().take(TITLE_CHARS).collect(), body: a.body.chars().take(BODY_CHARS).collect(), ..a };
        if a.name.is_empty() || a.name.len() > 64 || a.name.chars().any(char::is_control) {
            return Err(CallError::bad_args("an alarm's name is 1–64 bytes"));
        }
        if a.at <= now || a.at > now + AHEAD_MS {
            return Err(CallError::bad_args("an alarm is in the future, at most a year ahead"));
        }
        // It would not survive a restart; a Widget lab card's never does.
        if let Some(why) = self.file.as_ref().filter(|_| !a.instance.starts_with("lab~")).and_then(|f| crate::locations::read_only(f)) {
            return Err(CallError::new(Code::ReadOnly, why));
        }
        let mut list = self.list.lock().unwrap();
        list.retain(|o| !(o.instance == a.instance && o.name == a.name));
        if list.iter().filter(|o| o.instance == a.instance).count() >= PER_WIDGET {
            return Err(CallError::new(Code::QuotaExceeded, format!("a widget has at most {PER_WIDGET} alarms")));
        }
        self.cancelled.lock().unwrap().retain(|(i, n)| !(*i == a.instance && *n == a.name));
        list.push(a);
        list.sort_by_key(|a| a.at);
        drop(list);
        self.save();
        Ok(())
    }

    /// Takes the widget's alarm `name` away; false when it had none.
    pub fn cancel(&self, instance: &str, name: &str) -> bool {
        let mut list = self.list.lock().unwrap();
        let n = list.len();
        list.retain(|a| !(a.instance == instance && a.name == name));
        let gone = list.len() != n;
        drop(list);
        // The file's copy, not read yet, may still have it: it stays cancelled when it reads.
        if self.unreadable.lock().unwrap().is_some() {
            self.cancelled.lock().unwrap().push((instance.to_string(), name.to_string()));
        }
        if gone {
            self.save();
        }
        gone
    }

    /// The alarms whose time came, taken off the list.
    pub fn due(&self, now: u64) -> Vec<Alarm> {
        let mut list = self.list.lock().unwrap();
        let (due, rest): (Vec<Alarm>, Vec<Alarm>) = list.drain(..).partition(|a| a.at <= now);
        *list = rest;
        drop(list);
        if !due.is_empty() {
            self.save();
        } else if now.saturating_sub(self.retried.load(std::sync::atomic::Ordering::Relaxed)) >= RETRY_MS {
            self.retried.store(now, std::sync::atomic::Ordering::Relaxed);
            self.flush();
        }
        due
    }

    /// When the next alarm goes off, so the clock wakes for it (scheduler.rs).
    pub fn next(&self) -> Option<u64> {
        self.list.lock().unwrap().iter().map(|a| a.at).min()
    }

    /// Writes the list if the last save of it failed: at exit (main.rs), and every few seconds
    /// from the clock (`due`).
    pub fn flush(&self) {
        if self.unsaved.load(std::sync::atomic::Ordering::Relaxed) {
            self.save();
        }
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let _saving = self.saving.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        // Read what could not be read before: its alarms still to come join those set since.
        let mut unreadable = self.unreadable.lock().unwrap();
        if unreadable.is_some() {
            match load(file) {
                Ok(disk) => {
                    let now = crate::svc::storage::now_ms();
                    let mut list = self.list.lock().unwrap();
                    let cancelled = std::mem::take(&mut *self.cancelled.lock().unwrap());
                    for a in disk.into_iter().filter(|a| a.at > now && !cancelled.iter().any(|(i, n)| *i == a.instance && *n == a.name)) {
                        if !list.iter().any(|o| o.instance == a.instance && o.name == a.name) {
                            list.push(a);
                        }
                    }
                    list.sort_by_key(|a| a.at);
                    *unreadable = None;
                }
                Err(_) => return,
            }
        }
        drop(unreadable);
        let list: Vec<Alarm> = self.list.lock().unwrap().iter().filter(|a| !a.instance.starts_with("lab~")).cloned().collect();
        // Not while the data folder is read-only: nothing lands in a folder moving away.
        let Ok(_writing) = crate::locations::writing(file) else { return };
        let write = || -> std::io::Result<()> {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            crate::files::write_replace(file, &serde_json::to_vec(&list).unwrap_or_default())
        };
        let saved = write();
        self.unsaved.store(saved.is_err(), std::sync::atomic::Ordering::Relaxed);
        if let Err(e) = saved {
            log::error!("cannot save alarms: {e}; tried again shortly, and when Glyx closes");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alarm(instance: &str, name: &str, at: u64) -> Alarm {
        Alarm { plugin: "glyx.timer".into(), instance: instance.into(), name: name.into(), at, title: "Time's up".into(), body: String::new() }
    }

    #[test]
    fn fires_once_at_its_time() {
        let t0 = 1_000_000_000;
        let a = Alarms::new(None, t0);
        a.set(alarm("timer-1", "end", t0 + 5000), t0).unwrap();
        a.set(alarm("timer-2", "end", t0 + 3000), t0).unwrap();
        assert_eq!(a.next(), Some(t0 + 3000));
        assert!(a.due(t0 + 2999).is_empty());
        let due = a.due(t0 + 3000);
        assert_eq!(due.iter().map(|a| a.instance.as_str()).collect::<Vec<_>>(), ["timer-2"]);
        assert!(a.due(t0 + 4000).is_empty(), "once");
        assert_eq!(a.due(t0 + 9000).len(), 1);
        assert_eq!(a.next(), None);
        // Not in the past, not years ahead, not without a name.
        assert!(a.set(alarm("timer-1", "end", t0), t0).is_err());
        assert!(a.set(alarm("timer-1", "end", t0 + AHEAD_MS + 1), t0).is_err());
        assert!(a.set(alarm("timer-1", "", t0 + 1), t0).is_err());
    }

    #[test]
    fn its_text_is_kept_no_longer_than_a_notification_shows() {
        let t0 = 1_000_000_000;
        let a = Alarms::new(None, t0);
        let long = Alarm { title: "t".repeat(5000), body: "é".repeat(100_000), ..alarm("timer-1", "end", t0 + 1000) };
        a.set(long, t0).unwrap();
        let due = a.due(t0 + 1000);
        assert_eq!((due[0].title.chars().count(), due[0].body.chars().count()), (TITLE_CHARS, BODY_CHARS));
    }

    #[test]
    fn survives_a_restart_if_still_to_come() {
        let dir = std::env::temp_dir().join(format!("glyx-alarms-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("state").join("alarms.json");
        let t0 = 1_000_000_000;
        let a = Alarms::new(Some(file.clone()), t0);
        a.set(alarm("timer-1", "end", t0 + 60_000), t0).unwrap();
        a.set(alarm("timer-2", "end", t0 + 10_000), t0).unwrap();
        a.set(alarm("lab~glyx.timer~x", "end", t0 + 60_000), t0).unwrap();
        drop(a);
        // Glyx starts again after the second came: it is dropped, the first is kept; the lab's
        // never reached the disk.
        let b = Alarms::new(Some(file.clone()), t0 + 20_000);
        assert_eq!(b.list.lock().unwrap().iter().map(|a| a.instance.as_str()).collect::<Vec<_>>(), ["timer-1"]);
        assert_eq!(b.due(t0 + 60_000).len(), 1);
        let c = Alarms::new(Some(file), t0 + 61_000);
        assert_eq!(c.next(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cancel_and_replace_by_name() {
        let t0 = 1_000_000_000;
        let a = Alarms::new(None, t0);
        a.set(alarm("timer-1", "end", t0 + 5000), t0).unwrap();
        // The same name again moves it; another widget's of the same name is its own.
        a.set(alarm("timer-1", "end", t0 + 8000), t0).unwrap();
        a.set(alarm("timer-2", "end", t0 + 6000), t0).unwrap();
        assert!(a.due(t0 + 5000).is_empty());
        assert!(a.cancel("timer-2", "end"));
        assert!(!a.cancel("timer-2", "end"));
        assert_eq!(a.due(t0 + 8000).iter().map(|a| a.at).collect::<Vec<_>>(), [t0 + 8000]);
        for i in 0..PER_WIDGET {
            a.set(alarm("timer-3", &format!("a{i}"), t0 + 1000), t0).unwrap();
        }
        assert_eq!(a.set(alarm("timer-3", "more", t0 + 1000), t0).unwrap_err().code, "QUOTA_EXCEEDED");
        a.set(alarm("timer-3", "a0", t0 + 2000), t0).unwrap();
    }

    #[test]
    fn an_unreadable_file_is_added_to_not_written_over() {
        let dir = std::env::temp_dir().join(format!("glyx-alarms-unreadable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("alarms.json");
        let now = crate::svc::storage::now_ms();
        std::fs::create_dir_all(&file).unwrap();
        let alarms = Alarms::new(Some(file.clone()), now);
        alarms.set(alarm("timer-1", "a", now + 60_000), now).unwrap();
        assert!(file.is_dir(), "written over");
        std::fs::remove_dir_all(&file).unwrap();
        std::fs::write(&file, serde_json::to_vec(&[alarm("timer-2", "b", now + 120_000)]).unwrap()).unwrap();
        alarms.set(alarm("timer-1", "c", now + 90_000), now).unwrap();
        let back: Vec<Alarm> = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(back.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["a", "c", "b"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_alarm_cancelled_while_the_file_cannot_be_read_stays_cancelled() {
        let dir = std::env::temp_dir().join(format!("glyx-alarms-cancelled-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("alarms.json");
        let now = crate::svc::storage::now_ms();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&file, serde_json::to_vec(&[alarm("timer-1", "end", now + 60_000), alarm("timer-2", "end", now + 60_000)]).unwrap()).unwrap();
        let bytes = std::fs::read(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir_all(&file).unwrap();
        let alarms = Alarms::new(Some(file.clone()), now);
        // The widget cancels what it set before; the file is not read yet, so the list has none.
        assert!(!alarms.cancel("timer-1", "end"));
        std::fs::remove_dir_all(&file).unwrap();
        std::fs::write(&file, bytes).unwrap();
        alarms.set(alarm("timer-3", "end", now + 90_000), now).unwrap();
        let names: Vec<String> = alarms.list.lock().unwrap().iter().map(|a| a.instance.clone()).collect();
        assert_eq!(names, ["timer-2", "timer-3"]);
        assert!(alarms.due(now + 100_000).iter().all(|a| a.instance != "timer-1"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
