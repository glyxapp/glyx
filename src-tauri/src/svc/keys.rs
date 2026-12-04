//! Keystroke and word counts (permission `keys`). Only how many keys went down and how many
//! words were finished is kept, never which keys, so the history cannot be turned back into text.
//!
//! A word is one or more letter or digit keys followed by a space, Enter, Tab, `,` `.` `;` `/`,
//! an arrow key or Esc. Backspace takes a letter back; keys pressed with Ctrl, Alt or Win held
//! are shortcuts, not typing. Keys sent by software (input methods such as UniKey, remappers,
//! SendInput) come without a keyboard device and are skipped, so a Telex word counts the keys
//! actually pressed.
//!
//! Windows sends the keyboard's Raw Input to a hidden window even while another app has the
//! focus (`RIDEV_INPUTSINK`). Unlike a keyboard hook, nothing waits on Glyx before a key reaches
//! the app being typed in. Raw Input goes to one window per process, so this takes the
//! keyboard's device events away from tao, which Tauri does not use. Keys typed into an app
//! running as administrator are not seen unless Glyx runs as administrator too.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Counts are kept per quarter hour, so a widget can group them into local hours and days
/// in any time zone, half-hour offsets included.
const SLOT_SECS: u64 = 900;
const KEEP_SECS: u64 = 90 * 86_400;
const MINUTES: usize = 60;
/// What a page reads moves in steps of this many seconds: the keys of the step still going are
/// left out until it is over (`Series::pending`), and a plugin gets one reading per step
/// (`snapshot_for`). A count per 15 seconds tells nothing of when within them a key went down,
/// the timing between keys that can give away what was typed (a password's length, its rhythm);
/// the pace still follows typing within 15 seconds. It divides a minute, a quarter and a day.
pub(crate) const STEP_SECS: u64 = 15;

#[derive(Default, Serialize, Deserialize)]
struct Series {
    total: u64,
    /// When counting first started, epoch seconds.
    since: Option<u64>,
    /// Count per quarter hour, by the quarter's start in epoch seconds.
    slots: BTreeMap<u64, u32>,
    /// Count per hour, by the hour's start, for quarters older than 90 days (`fold`): a year
    /// or All in the widget, at under 9 000 entries a year.
    #[serde(default)]
    hours: BTreeMap<u64, u32>,
    /// The last hour, per minute: (epoch minute, count).
    #[serde(skip)]
    minutes: VecDeque<(u64, u32)>,
    /// The last minute, per second: (epoch second, count), for the current pace.
    #[serde(skip)]
    seconds: VecDeque<(u64, u32)>,
}

/// Adds one to the bucket `at` of a ring that keeps `len` buckets.
fn bump(ring: &mut VecDeque<(u64, u32)>, at: u64, len: u64) {
    match ring.back_mut() {
        Some((b, n)) if *b == at => *n += 1,
        _ => ring.push_back((at, 1)),
    }
    while ring.front().is_some_and(|(b, _)| *b + len <= at) {
        ring.pop_front();
    }
}

impl Series {
    /// Adds what `other` counted (counts kept in memory while the file could not be read).
    fn absorb(&mut self, other: &Series) {
        self.total += other.total;
        self.since = match (self.since, other.since) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        for (t, n) in &other.slots {
            *self.slots.entry(*t).or_default() += n;
        }
        for (t, n) in &other.hours {
            *self.hours.entry(*t).or_default() += n;
        }
        self.minutes.clone_from(&other.minutes);
        self.seconds.clone_from(&other.seconds);
    }

    fn add(&mut self, now: u64) {
        self.since.get_or_insert(now);
        self.total += 1;
        *self.slots.entry(now - now % SLOT_SECS).or_default() += 1;
        bump(&mut self.minutes, now / 60, MINUTES as u64);
        bump(&mut self.seconds, now, 60);
    }

    /// The count of the 60 seconds before the step `now` is in (`STEP_SECS`), that step left out.
    fn settled_minute(&self, now: u64) -> u64 {
        let cut = now - now % STEP_SECS;
        self.seconds.iter().filter(|(s, _)| *s < cut && *s + 60 >= cut).map(|(_, n)| u64::from(*n)).sum()
    }

    /// Moves the quarters older than `oldest` into their hours.
    fn fold(&mut self, oldest: u64) {
        let keep = self.slots.split_off(&oldest);
        for (t, n) in std::mem::replace(&mut self.slots, keep) {
            *self.hours.entry(t - t % 3600).or_default() += n;
        }
    }

    /// Count per local day from `from`, as [day start in epoch seconds, count], oldest first.
    /// `offset`: UTC minus local time in minutes (Date.getTimezoneOffset). Hours of a zone with a
    /// half-hour offset count with the day they start in.
    fn days(&self, from: u64, offset: i64) -> Vec<[u64; 2]> {
        let shift = offset * 60;
        let day = |t: u64| {
            let local = t as i64 - shift;
            (local - local.rem_euclid(86_400) + shift).max(0) as u64
        };
        let mut out: BTreeMap<u64, u64> = BTreeMap::new();
        for (t, n) in self.hours.range(from - from % 3600..).chain(self.slots.range(from - from % SLOT_SECS..)) {
            *out.entry(day(*t)).or_default() += u64::from(*n);
        }
        out.into_iter().map(|(t, n)| [t, n]).collect()
    }

    /// The keys of the step still going (`STEP_SECS`), from its start to `now`: left out of what a
    /// page reads. A step lies within one minute, quarter and day, so each subtracts it whole.
    fn pending(&self, now: u64) -> u32 {
        let start = now - now % STEP_SECS;
        self.seconds.iter().filter(|(s, _)| *s >= start).map(|(_, n)| *n).sum()
    }

    /// Quarters from `from` as [start, count], and the last hour per minute, oldest first; the
    /// step still going is left out of both (`pending`).
    fn view(&self, from: u64, now: u64) -> (Vec<[u64; 2]>, Vec<u32>) {
        let (pending, quarter) = (self.pending(now), now - now % SLOT_SECS);
        let slots = self
            .slots
            .range(from - from % SLOT_SECS..)
            .map(|(t, n)| [*t, u64::from(if *t == quarter { n.saturating_sub(pending) } else { *n })])
            .collect();
        let minute = now / 60;
        let mut minutes = vec![0u32; MINUTES];
        for (m, n) in &self.minutes {
            if let Some(age) = minute.checked_sub(*m).filter(|a| (*a as usize) < MINUTES) {
                minutes[MINUTES - 1 - age as usize] = if age == 0 { n.saturating_sub(pending) } else { *n };
            }
        }
        (slots, minutes)
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Counts {
    #[serde(default)]
    keys: Series,
    #[serde(default)]
    words: Series,
    #[serde(skip)]
    dirty: bool,
}

/// Windows repeats a held key as more key-downs, the first after at most 1 s. A key-down
/// for a key already down counts again only after this long, in case its key-up was lost
/// (the lock screen swallows them).
const REPEAT_GAP: Duration = Duration::from_millis(1500);

const VK_BACK: u16 = 0x08;
const VK_CONTROL: u16 = 0x11;
/// Ctrl, Alt and the Windows keys: while one is held, keys are shortcuts.
const SHORTCUT_MODIFIERS: [u16; 4] = [VK_CONTROL, 0x12, 0x5B, 0x5C];

enum Kind {
    Letter,
    Separator,
    Back,
    Other,
}

fn kind(vk: u16) -> Kind {
    match vk {
        // 0-9, A-Z, numpad 0-9, and - [ ] ' which belong to words (well-known, don't, Telex ư ơ).
        0x30..=0x39 | 0x41..=0x5A | 0x60..=0x69 | 0xBD | 0xDB | 0xDD | 0xDE => Kind::Letter,
        // Tab, Enter, Esc, Space, Page Up/Down, End, Home, arrows, and ; , . /
        0x09 | 0x0D | 0x1B | 0x20..=0x28 | 0xBA | 0xBC | 0xBE | 0xBF => Kind::Separator,
        VK_BACK => Kind::Back,
        _ => Kind::Other,
    }
}

/// What one key event adds.
#[derive(Debug, Default, PartialEq)]
struct Added {
    key: bool,
    word: bool,
}

/// Keys currently down and the length of the word being typed; kept only in memory.
#[derive(Default)]
struct Tracker {
    /// By virtual key and E0 prefix, with the last key-down.
    down: HashMap<u32, Instant>,
    letters: u32,
}

impl Tracker {
    fn event(&mut self, vk: u16, e0: bool, pressed: bool, now: Instant) -> Added {
        let id = u32::from(vk) | if e0 { 1 << 16 } else { 0 };
        if !pressed {
            self.down.remove(&id);
            return Added::default();
        }
        let repeat = self.down.get(&id).is_some_and(|t| now.duration_since(*t) < REPEAT_GAP);
        self.down.insert(id, now);
        let shortcut = self.down.keys().map(|k| (k & 0xFFFF) as u16).any(|k| k != vk && SHORTCUT_MODIFIERS.contains(&k));
        let mut word = false;
        match kind(vk) {
            // Ctrl+Backspace deletes the word.
            Kind::Back if shortcut => self.letters = 0,
            // A held Backspace keeps deleting.
            Kind::Back => self.letters = self.letters.saturating_sub(1),
            _ if shortcut || repeat => {}
            Kind::Letter => self.letters += 1,
            Kind::Separator => {
                word = self.letters > 0;
                self.letters = 0;
            }
            Kind::Other => {}
        }
        Added { key: !repeat, word }
    }
}

pub struct KeyCounter {
    file: PathBuf,
    counts: Mutex<Counts>,
    /// Why the file could not be read (it is there): counts go on in memory, and are added to
    /// the file's once it reads, never written over it.
    unreadable: Mutex<Option<String>>,
    error: Mutex<Option<String>>,
    last_key: Mutex<Option<Instant>>,
    /// The reading each page's question got this second (`snapshot_for`), by plugin and arguments.
    recent: Mutex<HashMap<String, (u64, Value)>>,
    /// Woken by the first key after a pause.
    pub wake: tokio::sync::Notify,
    #[cfg(windows)]
    thread: win::Thread,
}

/// The counts in `file`: none when it is not there, an error when it is there but cannot be
/// read. A file that reads but is damaged is set aside (`keys.json.damaged`) and counting starts over.
fn load(file: &std::path::Path) -> Result<Counts, String> {
    let Some(bytes) = crate::files::read_opt(file).map_err(|e| e.to_string())? else { return Ok(Counts::default()) };
    match serde_json::from_slice(&bytes) {
        Ok(c) => Ok(c),
        Err(_) if crate::locations::writing(file).is_ok_and(|_w| crate::files::set_aside(file)) => {
            log::warn!("{} was damaged; kept as keys.json.damaged", file.display());
            Ok(Counts::default())
        }
        Err(e) => Err(format!("it is damaged ({e})")),
    }
}

/// Typing counts as ongoing until this long after the last key: a pause, then the step
/// (`STEP_SECS`) the last key fell in, whose count a page can read only once it is over.
const TYPING_IDLE: Duration = Duration::from_secs(10 + STEP_SECS);

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl KeyCounter {
    pub fn new(file: PathBuf) -> Self {
        let (counts, unreadable) = match load(&file) {
            Ok(c) => (c, None),
            Err(e) => {
                log::warn!("cannot read key counts ({}): {e}; counting on, saved once it reads", file.display());
                (Counts::default(), Some(e))
            }
        };
        Self {
            file,
            counts: Mutex::new(counts),
            unreadable: Mutex::new(unreadable),
            error: Mutex::new(None),
            last_key: Mutex::new(None),
            recent: Mutex::new(HashMap::new()),
            wake: tokio::sync::Notify::new(),
            #[cfg(windows)]
            thread: win::Thread::default(),
        }
    }

    /// A key went down in the last seconds; key widgets then refresh at each new step.
    pub fn typing(&self) -> bool {
        self.last_key.lock().unwrap().is_some_and(|t| t.elapsed() < TYPING_IDLE)
    }

    /// Counting runs only while some widget with the `keys` permission is on the dashboard.
    #[cfg(windows)]
    pub fn set_enabled(self: &Arc<Self>, on: bool) {
        win::set_enabled(self, on);
    }

    #[cfg(not(windows))]
    pub fn set_enabled(self: &Arc<Self>, on: bool) {
        if on {
            *self.error.lock().unwrap() = Some("Counting keys is only supported on Windows".into());
        }
    }

    fn add(&self, added: Added) {
        if added == Added::default() {
            return;
        }
        let now = now_secs();
        // The first key after a pause refreshes the widgets right away (see scheduler).
        if !self.typing() {
            self.wake.notify_one();
        }
        *self.last_key.lock().unwrap() = Some(Instant::now());
        let mut c = self.counts.lock().unwrap();
        if added.key {
            c.keys.add(now);
        }
        if added.word {
            c.words.add(now);
        }
        c.dirty = true;
    }

    /// Writes the counts when they changed, quarters older than 90 days folded into hours. Not while the
    /// data folder is read-only (locations.rs): they stay in memory, saved once it takes writes.
    pub fn save(&self) {
        let Ok(_writing) = crate::locations::writing(&self.file) else { return };
        let bytes = {
            let mut c = self.counts.lock().unwrap();
            if !c.dirty {
                return;
            }
            // The file could not be read: read it now, and add what was counted meanwhile.
            let mut unreadable = self.unreadable.lock().unwrap();
            if unreadable.is_some() {
                match load(&self.file) {
                    Ok(mut disk) => {
                        disk.keys.absorb(&c.keys);
                        disk.words.absorb(&c.words);
                        *c = disk;
                        *unreadable = None;
                    }
                    Err(e) => {
                        if unreadable.as_deref() != Some(e.as_str()) {
                            log::warn!("cannot read key counts ({}): {e}; not saved", self.file.display());
                            *unreadable = Some(e);
                        }
                        return;
                    }
                }
            }
            drop(unreadable);
            c.dirty = false;
            let oldest = now_secs().saturating_sub(KEEP_SECS);
            c.keys.fold(oldest);
            c.words.fold(oldest);
            match serde_json::to_vec(&*c) {
                Ok(b) => b,
                Err(_) => return,
            }
        };
        let write = || -> std::io::Result<()> {
            if let Some(dir) = self.file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            crate::files::write_replace(&self.file, &bytes)
        };
        if let Err(e) = write() {
            log::error!("cannot save key counts: {e}");
        }
    }

    /// The counts for a page of `plugin` (`snapshot_at`): one reading a step (`STEP_SECS`) for each
    /// question it asks (its arguments), the same one again for any call within that step. With
    /// `snapshot_at` leaving out the step still going, polling as fast as it likes tells a page
    /// nothing finer than a count per 15 seconds: never the moment a key went down, the timing
    /// between keys that can give away what was typed.
    pub fn snapshot_for(&self, plugin: &str, since: Option<u64>, days: Option<(u64, i64)>) -> Value {
        let now = now_secs();
        let key = format!("{plugin}|{since:?}|{days:?}");
        let mut recent = self.recent.lock().unwrap();
        let step = now / STEP_SECS;
        if let Some((_, v)) = recent.get(&key).filter(|(at, _)| *at == step) {
            return v.clone();
        }
        let v = self.snapshot_at(now, since, days);
        recent.retain(|_, (at, _)| *at == step);
        recent.insert(key, (step, v.clone()));
        v
    }

    /// Quarters from `since` (epoch seconds, default the last 24 hours) and the last hour per
    /// minute, for keys and for words, at `now`. `days` ([from, UTC minus local in minutes]): also
    /// the count per local day from then, as `days` and `words.days`, back past the 90 days of
    /// quarters. Of whole steps only: the keys of the step `now` is in are counted once it is over
    /// (`Series::pending`).
    fn snapshot_at(&self, now: u64, since: Option<u64>, days: Option<(u64, i64)>) -> Value {
        let from = since.unwrap_or(now.saturating_sub(86_400));
        let c = self.counts.lock().unwrap();
        let (slots, minutes) = c.keys.view(from, now);
        let (word_slots, word_minutes) = c.words.view(from, now);
        // The newest day holds the step still going, when it has keys.
        let settled = |s: &Series, mut d: Vec<[u64; 2]>| {
            if let Some(last) = d.last_mut() {
                last[1] = last[1].saturating_sub(u64::from(s.pending(now)));
            }
            json!(d)
        };
        let (key_days, word_days) = match days {
            Some((from, offset)) => (settled(&c.keys, c.keys.days(from, offset)), settled(&c.words, c.words.days(from, offset))),
            None => (Value::Null, Value::Null),
        };
        let total = |s: &Series| s.total.saturating_sub(u64::from(s.pending(now)));
        json!({
            "counting": self.counting(),
            "error": *self.error.lock().unwrap(),
            "total": total(&c.keys),
            "since": c.keys.since,
            "slotSecs": SLOT_SECS,
            "slots": slots,
            "days": key_days,
            "minutes": minutes,
            "lastMinute": c.keys.settled_minute(now),
            "words": {
                "total": total(&c.words),
                "since": c.words.since,
                "slots": word_slots,
                "days": word_days,
                "minutes": word_minutes,
                "lastMinute": c.words.settled_minute(now),
            },
            "now": now,
        })
    }

    #[cfg(windows)]
    fn counting(&self) -> bool {
        self.thread.listening()
    }

    #[cfg(not(windows))]
    fn counting(&self) -> bool {
        false
    }
}

#[cfg(windows)]
mod win {
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::Instant;

    use windows::core::w;
    use windows::Win32::Devices::HumanInterfaceDevice::{HID_USAGE_GENERIC_KEYBOARD, HID_USAGE_PAGE_GENERIC};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::{
        GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_INPUTSINK, RIDEV_REMOVE,
        RID_INPUT, RIM_TYPEKEYBOARD,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, PostMessageW, PostQuitMessage, RegisterClassW,
        SetTimer, HWND_MESSAGE, MSG, RI_KEY_BREAK, RI_KEY_E0, WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLOSE, WM_DESTROY, WM_INPUT, WM_TIMER,
        WNDCLASSW,
    };

    use super::{KeyCounter, Tracker};

    const SAVE_TIMER: usize = 1;
    /// Fake key codes Windows inserts around some keys (e.g. a Shift for numpad keys with Num Lock).
    const VK_FAKE: u16 = 0xFF;

    #[derive(Default)]
    pub struct Thread {
        /// Wanted by the dashboard; read by the thread when it starts and stops.
        wanted: AtomicBool,
        /// A thread exists (it may be starting or stopping).
        running: Mutex<bool>,
        hwnd: AtomicIsize,
        listening: AtomicBool,
    }

    impl Thread {
        pub fn listening(&self) -> bool {
            self.listening.load(Ordering::Acquire)
        }
    }

    static COUNTER: OnceLock<Arc<KeyCounter>> = OnceLock::new();

    pub fn set_enabled(counter: &Arc<KeyCounter>, on: bool) {
        let _ = COUNTER.set(counter.clone());
        let t = &counter.thread;
        t.wanted.store(on, Ordering::SeqCst);
        let mut running = t.running.lock().unwrap();
        if on && !*running {
            *running = true;
            *counter.error.lock().unwrap() = None;
            std::thread::Builder::new().name("glyx-keys".into()).spawn(run).ok();
        } else if !on && *running {
            let raw = t.hwnd.load(Ordering::SeqCst);
            if raw != 0 {
                // SAFETY: posting takes any value for a handle and fails for one that names no
                // window (the listening thread may have just closed its own); the message
                // carries no pointer.
                unsafe {
                    let _ = PostMessageW(Some(HWND(raw as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0));
                }
            }
        }
    }

    fn run() {
        let counter = COUNTER.get().expect("key counter set");
        let t = &counter.thread;
        // SAFETY: `listen` asks to be called on a thread that is its own from then on: this one,
        // started for it (`set_enabled`), which runs its message loop until the window closes.
        if let Err(e) = unsafe { listen(t) } {
            *counter.error.lock().unwrap() = Some(e);
        }
        t.listening.store(false, Ordering::Release);
        t.hwnd.store(0, Ordering::SeqCst);
        counter.save();
        let mut running = t.running.lock().unwrap();
        *running = false;
        // Turned back on while this thread was stopping.
        if t.wanted.load(Ordering::SeqCst) && counter.error.lock().unwrap().is_none() {
            *running = true;
            std::thread::Builder::new().name("glyx-keys".into()).spawn(run).ok();
        }
    }

    /// The message loop of the hidden window that hears the keyboard (Raw Input).
    ///
    /// # Safety
    /// Call it on a thread that does nothing else: it makes a window there and runs that
    /// thread's message loop until the window is closed.
    unsafe fn listen(t: &Thread) -> Result<(), String> {
        // SAFETY: the window class names `proc`, a function of this module that lives as long as
        // the process; the window is made, used and destroyed on this thread, and every struct
        // handed to Windows (the class, the device, the message) is on this stack for the call.
        unsafe {
            let module = GetModuleHandleW(None).map_err(|e| e.to_string())?;
            let class = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: module.into(), lpszClassName: w!("GlyxKeys"), ..Default::default() };
            RegisterClassW(&class);
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0), w!("GlyxKeys"), w!("Glyx keys"), WINDOW_STYLE(0), 0, 0, 0, 0,
                Some(HWND_MESSAGE), None, Some(module.into()), None,
            )
            .map_err(|e| e.to_string())?;
            t.hwnd.store(hwnd.0 as isize, Ordering::SeqCst);
            if !t.wanted.load(Ordering::SeqCst) {
                let _ = DestroyWindow(hwnd);
                return Ok(());
            }
            let device = RAWINPUTDEVICE {
                usUsagePage: HID_USAGE_PAGE_GENERIC,
                usUsage: HID_USAGE_GENERIC_KEYBOARD,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            };
            if let Err(e) = RegisterRawInputDevices(&[device], size_of::<RAWINPUTDEVICE>() as u32) {
                let _ = DestroyWindow(hwnd);
                return Err(format!("Windows did not allow reading the keyboard: {e}"));
            }
            t.listening.store(true, Ordering::Release);
            SetTimer(Some(hwnd), SAVE_TIMER, 60_000, None);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
        }
        Ok(())
    }

    thread_local! {
        static TRACKER: RefCell<Tracker> = RefCell::new(Tracker::default());
    }

    /// The window procedure of `listen`'s window.
    ///
    /// # Safety
    /// Windows calls it, on the window's thread, with a message of that window.
    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        // SAFETY: the arguments are passed on as Windows gave them.
        let Some(counter) = COUNTER.get() else { return unsafe { DefWindowProcW(hwnd, msg, wp, lp) } };
        match msg {
            WM_INPUT => {
                // SAFETY: for WM_INPUT, `lp` is the handle of the input the message is about,
                // valid until the message has been handled.
                if let Some((vk, e0, pressed)) = unsafe { read_key(HRAWINPUT(lp.0 as *mut _)) } {
                    let added = TRACKER.with_borrow_mut(|t| t.event(vk, e0, pressed, Instant::now()));
                    counter.add(added);
                }
            }
            WM_TIMER => counter.save(),
            WM_CLOSE => {
                // SAFETY: `hwnd` is this procedure's own window, destroyed on its thread.
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
                return LRESULT(0);
            }
            WM_DESTROY => {
                let remove = RAWINPUTDEVICE {
                    usUsagePage: HID_USAGE_PAGE_GENERIC,
                    usUsage: HID_USAGE_GENERIC_KEYBOARD,
                    dwFlags: RIDEV_REMOVE,
                    hwndTarget: HWND::default(),
                };
                // SAFETY: the device list is one struct on this stack, its size given with it;
                // PostQuitMessage ends this thread's own loop.
                unsafe {
                    let _ = RegisterRawInputDevices(&[remove], size_of::<RAWINPUTDEVICE>() as u32);
                    PostQuitMessage(0);
                }
                return LRESULT(0);
            }
            _ => {}
        }
        // WM_INPUT also goes here, so Windows frees the input.
        // SAFETY: the arguments are passed on as Windows gave them.
        unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
    }

    /// The virtual key, its E0 prefix and whether it went down; never stored.
    ///
    /// # Safety
    /// `handle` is the input of the WM_INPUT message being handled.
    unsafe fn read_key(handle: HRAWINPUT) -> Option<(u16, bool, bool)> {
        let mut raw = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        // SAFETY: the input is copied into a whole RAWINPUT on this stack, whose size is given
        // with it: a keyboard's input is no larger, and a larger one is refused, not cut.
        let read = unsafe { GetRawInputData(handle, RID_INPUT, Some(&mut raw as *mut _ as *mut _), &mut size, size_of::<RAWINPUTHEADER>() as u32) };
        if read == u32::MAX || read == 0 || raw.header.dwType != RIM_TYPEKEYBOARD.0 {
            return None;
        }
        // Keys sent by software (SendInput, input methods) have no device.
        if raw.header.hDevice.is_invalid() {
            return None;
        }
        // SAFETY: the header says it is a keyboard's input (checked above), so that is the
        // member of the union Windows filled.
        let kb = unsafe { raw.data.keyboard };
        if kb.VKey == VK_FAKE || kb.VKey == 0 {
            return None;
        }
        let flags = u32::from(kb.Flags);
        Some((kb.VKey, flags & RI_KEY_E0 != 0, flags & RI_KEY_BREAK == 0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Presses and releases each virtual key; returns the keys and words added.
    fn typed(t: &mut Tracker, keys: &[u16]) -> (u32, u32) {
        let now = Instant::now();
        let mut out = (0, 0);
        for vk in keys {
            let a = t.event(*vk, false, true, now);
            t.event(*vk, false, false, now);
            out.0 += u32::from(a.key);
            out.1 += u32::from(a.word);
        }
        out
    }

    /// Virtual keys for plain text; `<` stands for Backspace.
    fn vks(text: &str) -> Vec<u16> {
        text.chars()
            .map(|c| match c {
                ' ' => 0x20,
                '\n' => 0x0D,
                ',' => 0xBC,
                '.' => 0xBE,
                '<' => VK_BACK,
                c => c.to_ascii_uppercase() as u16,
            })
            .collect()
    }

    #[test]
    fn words() {
        let mut t = Tracker::default();
        assert_eq!(typed(&mut t, &vks("hello world ")), (12, 2));
        // Separators in a row make no empty words.
        assert_eq!(typed(&mut t, &vks("one,  two.\n")).1, 2);
        // Telex: "vieejt nam " is two words.
        assert_eq!(typed(&mut t, &vks("vieejt nam ")).1, 2);
        // A word deleted with Backspace before the space is not a word.
        assert_eq!(typed(&mut t, &vks("ab<< ")).1, 0);
        assert_eq!(typed(&mut t, &vks("ab< ")).1, 1);
        // An unfinished word counts once it is finished.
        assert_eq!(typed(&mut t, &vks("abc")).1, 0);
        assert_eq!(typed(&mut t, &vks(" ")).1, 1);
    }

    #[test]
    fn shortcuts_are_not_typing() {
        let mut t = Tracker::default();
        let now = Instant::now();
        t.event(VK_CONTROL, false, true, now);
        assert_eq!(typed(&mut t, &vks("cv ")), (3, 0));
        t.event(VK_CONTROL, false, false, now);
        // Ctrl+Backspace deletes the word being typed.
        typed(&mut t, &vks("word"));
        t.event(VK_CONTROL, false, true, now);
        typed(&mut t, &[VK_BACK]);
        t.event(VK_CONTROL, false, false, now);
        assert_eq!(typed(&mut t, &vks(" ")).1, 0);
    }

    #[test]
    fn held_keys_count_once() {
        let mut t = Tracker::default();
        let now = Instant::now();
        // "a" held with two repeats, then released.
        let added: Vec<Added> = (0..3).map(|_| t.event(0x41, false, true, now)).collect();
        t.event(0x41, false, false, now);
        assert_eq!(added.iter().filter(|a| a.key).count(), 1);
        // A key-down long after a lost key-up counts again.
        t.event(0x42, false, true, now);
        assert!(t.event(0x42, false, true, now + REPEAT_GAP).key);
        assert_eq!(typed(&mut t, &vks(" ")).1, 1);
    }

    #[test]
    fn last_minute_drops_older_seconds() {
        let mut s = Series::default();
        for t in [1000, 1000, 1030, 1059] {
            s.add(t);
        }
        // The step still going (1050 to 1064) is not counted until it is over; then the 60
        // seconds before the step a reading is in.
        assert_eq!(s.settled_minute(1059), 3);
        assert_eq!(s.settled_minute(1064), 3);
        assert_eq!(s.settled_minute(1065), 2, "1030 and 1059; 1000 is over a minute before 1065");
        assert_eq!(s.settled_minute(1200), 0);
    }

    #[test]
    fn a_page_sees_whole_steps_only_and_one_reading_a_step() {
        let dir = std::env::temp_dir().join(format!("glyx-keys-settled-{}", std::process::id()));
        let k = KeyCounter::new(dir.join("keys.json"));
        // Two seconds into a minute and into a step (120 to 134), so `t - 5` is in the minute
        // and the step before, `t - 1` in this step.
        let t = 1_800_000_122;
        {
            let mut c = k.counts.lock().unwrap();
            for at in [t - 5, t - 5, t - 1, t, t] {
                c.keys.add(at);
            }
            c.words.add(t);
        }
        let s = k.snapshot_at(t, Some(t - 3600), Some((t - 86_400, 0)));
        // The keys of the step still going are not there yet: no reading tells when within those
        // 15 seconds a key went down.
        assert_eq!((s["total"].clone(), s["lastMinute"].clone(), s["words"]["total"].clone()), (json!(2), json!(2), json!(0)));
        assert_eq!(s["slots"], json!([[1_800_000_000u64, 2]]));
        assert_eq!((s["minutes"][MINUTES - 2].clone(), s["minutes"][MINUTES - 1].clone()), (json!(2), json!(0)), "the minute of t: its step is still going");
        assert_eq!(s["days"].as_array().unwrap().last().unwrap()[1], 2);
        assert_eq!(k.snapshot_at(t + 12, None, None)["total"], 2, "still the same step");
        assert_eq!(k.snapshot_at(t + 13, None, None)["total"], 5, "the step is over");
        // Asked again within the same step, a plugin gets the same reading, whatever was typed meanwhile.
        let a = k.snapshot_for("acme.keys", None, None);
        k.add(Added { key: true, word: false });
        k.add(Added { key: true, word: false });
        let b = k.snapshot_for("acme.keys", None, None);
        let step = |v: &Value| v["now"].as_u64().unwrap() / STEP_SECS;
        if step(&a) == step(&b) {
            assert_eq!(a, b);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn old_quarters_fold_into_hours_and_count_by_local_day() {
        let mut s = Series::default();
        // 2026-11-01 23:50 and 2026-11-02 00:10 UTC; at UTC+7 both are on Nov 2.
        let (a, b) = (1_793_577_000, 1_793_578_200);
        s.add(a);
        s.add(b);
        s.add(b);
        s.fold(b - b % SLOT_SECS);
        assert_eq!((s.slots.len(), s.hours.get(&(a - a % 3600)).copied()), (1, Some(1)));
        assert_eq!(s.days(0, 0), vec![[1_793_491_200, 1], [1_793_577_600, 2]]);
        assert_eq!(s.days(0, -420), vec![[1_793_552_400, 3]]);
    }

    #[test]
    fn counts_of_an_unreadable_file_are_added_to_it_not_written_over_it() {
        let dir = std::env::temp_dir().join(format!("glyx-keys-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("keys.json");
        let mut c = Counts::default();
        c.keys.add(1_800_000_100);
        c.keys.add(1_800_000_100);
        // Unreadable when Glyx starts (a folder in its place stands in for a locked file).
        std::fs::create_dir_all(&file).unwrap();
        let counter = KeyCounter::new(file.clone());
        counter.add(Added { key: true, word: false });
        counter.save();
        assert!(file.is_dir(), "written over");
        // Readable again: its counts and those counted meanwhile.
        std::fs::remove_dir_all(&file).unwrap();
        std::fs::write(&file, serde_json::to_vec(&c).unwrap()).unwrap();
        counter.add(Added { key: true, word: false });
        counter.save();
        let back: Counts = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(back.keys.total, 4);
        assert_eq!(back.keys.slots.get(&1_800_000_000).copied(), Some(2));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saved_counts_round_trip() {
        let mut c = Counts::default();
        c.keys.add(1_800_000_100);
        c.words.add(1_800_000_100);
        let back: Counts = serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert_eq!((back.keys.total, back.words.slots.get(&1_800_000_000).copied()), (1, Some(1)));
    }
}

#[cfg(all(test, windows))]
mod live {
    use super::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_F24};

    fn f24(up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_F24, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, ..Default::default() } },
        }
    }

    /// Sends F24, which no app uses, so it is safe on a desktop that is in use. Keys sent by
    /// software are skipped, so nothing may be counted (keys typed meanwhile would be).
    #[test]
    #[ignore = "sends key presses to the desktop"]
    fn skips_sent_keys() {
        let dir = std::env::temp_dir().join(format!("glyx-keys-{}", std::process::id()));
        let k = Arc::new(KeyCounter::new(dir.join("keys.json")));
        k.set_enabled(true);
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(k.counting(), "{:?}", k.error.lock().unwrap());
        // SAFETY: four whole INPUT structs on this stack, their size given with them.
        unsafe {
            SendInput(&[f24(false), f24(true), f24(false), f24(true)], size_of::<INPUT>() as i32);
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
        // A second later, so the keys sent are no longer in the second still going.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let s = k.snapshot_for("glyx.test", None, None);
        assert_eq!(s["total"], 0, "{s}");
        k.counts.lock().unwrap().dirty = true;
        k.set_enabled(false);
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!k.counting());
        assert!(dir.join("keys.json").exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
