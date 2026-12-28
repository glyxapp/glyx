//! AI usage (DESIGN.md §11): quota and tokens of Claude Code and Codex,
//! read from local logs, plus the usage APIs with the user's own Claude Code and Codex
//! sign-ins. Logs never leave the machine.
//!
//! - Claude Code quota: Claude Code passes `rate_limits` to statusline scripts; the
//!   bridge `glyx --claude-statusline` (statusline.rs) writes them to `<config>/claude-status/*.json`.
//!   Without it, the 5-hour figure falls back to an estimate (see `Claude::summary`).
//! - The Claude desktop app's own notes of the plan's limits (claude_app.rs) stand in while the
//!   exact sources are old.
//! - Claude Code tokens: `~/.claude/projects/**/*.jsonl`, assistant records carry `message.usage`.
//! - Codex: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl[.zst]`, `event_msg/token_count`
//!   records carry server-reported `rate_limits` and cumulative token usage. The desktop
//!   app no longer writes these, so the quota also comes from the usage API with the
//!   Codex sign-in (`codex_account`); the newer of the two wins.

pub mod claude_account;
mod claude_app;
pub mod claude_hooks;
pub mod claude_auth;
pub mod codex_account;
pub mod statusline;

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

/// Only logs touched in this many days are read: Claude Code deletes its own after 30 days (its
/// `cleanupPeriodDays`), so this is about all there is. Read once, then only what is appended.
const WINDOW_DAYS: i64 = 36;
/// Days of tokens sent in `days`, today the last: the logs read hold this many whole ones. The
/// widgets keep each day themselves (their state `days`), since the logs go.
const DAYS_SENT: i64 = 35;
const BLOCK_SECS: i64 = 5 * 3600;
const MIN_RESCAN: Duration = Duration::from_secs(10);
/// The usage API is called at most this often, or on a manual refresh this often.
const API_INTERVAL: Duration = Duration::from_secs(300);
const FRESH_API_INTERVAL: Duration = Duration::from_secs(15);

pub struct Options {
    /// Local time minus UTC, in seconds (used for "today").
    pub tz_offset_secs: i64,
    /// Optional budgets in weighted tokens; turn the Claude estimates into a real percentage.
    pub budget_5h: Option<f64>,
    pub budget_7d: Option<f64>,
    /// Providers the calling plugin may see (from its `ai.usage` permission).
    pub providers: Vec<String>,
    /// A manual refresh: logs are read and the usage APIs called again now (within
    /// `FRESH_API_INTERVAL`, so widgets refreshed together share one call).
    pub fresh: bool,
}

pub struct AiUsage {
    /// Where the statusline bridge drops Claude Code rate limits.
    status_dir: PathBuf,
    /// Where what was read of Claude Code's logs is kept between runs (`Claude::save`).
    kept: Option<PathBuf>,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    claude: Claude,
    codex: Codex,
    /// Latest `(written at, rate_limits)` reported by Claude Code's status line.
    claude_limits: Option<(i64, Value)>,
    /// Latest `(fetched at, usage)` from the usage API with the CLI sign-in.
    claude_api: Option<(i64, Value)>,
    claude_api_at: Option<Instant>,
    /// When the usage API was last called (epoch seconds), answered or not: a snapshot within
    /// `FRESH_API_INTERVAL` of it reuses its numbers, and widgets say how old they are.
    claude_checked_at: Option<i64>,
    claude_api_error: Option<String>,
    claude_plan: Option<String>,
    /// Latest `(written at, rate_limits)` the Claude desktop app wrote down.
    claude_app: Option<(i64, Value)>,
    /// Latest `(fetched at, rate_limits)` from the Codex usage API.
    codex_api: Option<(i64, Value)>,
    codex_api_at: Option<Instant>,
    codex_checked_at: Option<i64>,
    codex_api_error: Option<String>,
    claude_scanned_at: Option<Instant>,
    codex_scanned_at: Option<Instant>,
}

impl AiUsage {
    /// `kept`: the file the token counts read from Claude Code's logs are kept in between runs
    /// (None: only in memory); those of Codex's go next to it (`codex-usage.json`).
    pub fn new(status_dir: PathBuf, kept: Option<PathBuf>) -> Self {
        Self { status_dir, kept, inner: Mutex::new(Inner::default()) }
    }

    /// The file Codex's counts are kept in.
    fn kept_codex(&self) -> Option<PathBuf> {
        self.kept.as_ref().map(|f| f.with_file_name("codex-usage.json"))
    }

    /// Writes what was read of the logs since the last save, at exit (main.rs). Not while a scan
    /// holds the state: that scan saves when it ends, or the next run reads a little more again.
    pub fn save(&self) {
        if let (Some(file), Ok(mut inner)) = (&self.kept, self.inner.try_lock()) {
            inner.claude.save(file, Duration::ZERO);
            if let (Some(file), Some(root)) = (self.kept_codex(), codex_root()) {
                inner.codex.save(&file, &root.join("sessions"), Duration::ZERO);
            }
        }
    }

    /// Blocking: the first call reads a few hundred MB of logs. Later calls only read
    /// what was appended, and at most once every `MIN_RESCAN`. Each provider is scanned
    /// and its API called only when a widget asks for it, on its own schedule: with one
    /// widget per provider, one widget's call must not use up the other's turn.
    pub fn snapshot(&self, opts: &Options) -> Value {
        let now = now_epoch();
        let wants = |p: &str| opts.providers.iter().any(|x| x == p);
        let (rescan, api_interval) = if opts.fresh { (Duration::ZERO, FRESH_API_INTERVAL) } else { (MIN_RESCAN, API_INTERVAL) };
        // Scans run under the lock (a second caller wants the same data); the usage APIs, which
        // can take 15 s each, are called after it is released so other widgets do not wait.
        let (claude_call, codex_call) = {
            let mut inner = self.inner.lock().unwrap();
            let mut claude_call = false;
            if wants("claude") && inner.claude_scanned_at.is_none_or(|t| t.elapsed() >= rescan) {
                if let Some(root) = claude_root() {
                    if let Some(file) = self.kept.as_ref().filter(|_| inner.claude_scanned_at.is_none() && inner.claude.files.is_empty()) {
                        inner.claude.load(file, &root, now);
                    }
                    inner.claude.scan(&root, now);
                    if let Some(file) = &self.kept {
                        inner.claude.save(file, SAVE_EVERY);
                    }
                }
                inner.claude_limits = latest_claude_limits(&self.status_dir);
                inner.claude_app = claude_app::latest(claude_org().as_deref());
                // Claude Code rewrites ~/.claude.json often; keep the last known plan if a read fails.
                if let Some(plan) = claude_plan() {
                    inner.claude_plan = Some(plan);
                }
                let signed = matches!(claude_account::account_state(now * 1000), "signedIn" | "expired");
                if signed && inner.claude_api_at.is_none_or(|t| t.elapsed() >= api_interval) {
                    inner.claude_api_at = Some(Instant::now());
                    inner.claude_checked_at = Some(now);
                    claude_call = true;
                }
                inner.claude_scanned_at = Some(Instant::now());
            }
            let mut codex_call = false;
            if wants("codex") && inner.codex_scanned_at.is_none_or(|t| t.elapsed() >= rescan) {
                if let Some(root) = codex_root().map(|r| r.join("sessions")) {
                    let kept = self.kept_codex();
                    if let Some(file) = kept.as_ref().filter(|_| inner.codex_scanned_at.is_none() && inner.codex.files.is_empty()) {
                        inner.codex.load(file, &root);
                    }
                    inner.codex.scan(&root, now);
                    if let Some(file) = &kept {
                        inner.codex.save(file, &root, SAVE_EVERY);
                    }
                }
                if codex_account::signed_in() && inner.codex_api_at.is_none_or(|t| t.elapsed() >= api_interval) {
                    inner.codex_api_at = Some(Instant::now());
                    inner.codex_checked_at = Some(now);
                    codex_call = true;
                }
                inner.codex_scanned_at = Some(Instant::now());
            }
            (claude_call, codex_call)
        };
        if claude_call {
            let result = claude_account::fetch_usage(now * 1000);
            if let Ok(v) = &result {
                save_api_usage(&self.status_dir, now, v);
            }
            let mut inner = self.inner.lock().unwrap();
            match result {
                Ok(v) => {
                    inner.claude_api = Some((now, v));
                    inner.claude_api_error = None;
                }
                Err(e) => inner.claude_api_error = Some(e),
            }
        }
        if codex_call {
            let result = codex_account::fetch_usage();
            let mut inner = self.inner.lock().unwrap();
            match result {
                Ok(v) => {
                    inner.codex_api = Some((now, v));
                    inner.codex_api_error = None;
                }
                Err(e) => inner.codex_api_error = Some(e),
            }
        }
        let inner = self.inner.lock().unwrap();
        // The newer of the two exact sources wins.
        let claude_limits = match (&inner.claude_limits, &inner.claude_api) {
            (Some(a), Some(b)) => Some(if a.0 >= b.0 { a.clone() } else { b.clone() }),
            (a, b) => a.clone().or_else(|| b.clone()),
        };
        let claude_limits = claude_app::merge(claude_limits, inner.claude_app.clone(), now);

        let mut providers = Vec::new();
        if wants("claude") {
            providers.push(inner.claude.summary(now, opts, claude_limits.as_ref(), inner.claude_plan.as_deref()));
        }
        if wants("codex") {
            providers.push(inner.codex.summary(now, opts, inner.codex_api.as_ref()));
        }
        json!({
            "generatedAt": now,
            "providers": providers,
            "claudeAccount": claude_account::account_state(now * 1000),
            "claudeApiError": inner.claude_api_error,
            "codexApiError": inner.codex_api_error,
            // When each usage API was last called (null: not in this run), for "checked 8 s ago".
            "claudeCheckedAt": inner.claude_checked_at,
            "codexCheckedAt": inner.codex_checked_at,
        })
    }

    /// The next snapshot rescans and calls the usage API, e.g. right after a renewed sign-in.
    pub fn force_refresh(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.claude_scanned_at = None;
        inner.codex_scanned_at = None;
        inner.claude_api_at = None;
        inner.codex_api_at = None;
    }
}

// ---------------------------------------------------------------- Claude Code

#[derive(Default)]
struct Claude {
    files: HashMap<PathBuf, ClaudeFile>,
    /// `message.id:requestId` (its hash, `response_key`), with its record's time; a response can
    /// be logged on several lines. Let go with its record (`WINDOW_DAYS`), so it does not grow
    /// for as long as Glyx runs.
    seen: HashMap<u64, i64>,
    records: Vec<Rec>,
    /// Something was read since the last save, and when that was.
    unsaved: bool,
    saved_at: Option<Instant>,
}

#[derive(Default)]
struct ClaudeFile {
    offset: u64,
    mtime: i64,
}

#[derive(Debug, Clone, Copy, Default)]
struct Rec {
    ts: i64,
    input: u64,
    output: u64,
    cache_create: u64,
    cache_read: u64,
    /// The response it is of (`response_key`), kept so that `seen` can be made again from the
    /// records a run left on disk.
    key: u64,
}

/// What `Claude` keeps between runs (`state/claude-usage.json` in the data folder): how far each
/// log was read and the token counts found, never a line of a log. Without it every start of
/// Glyx read the whole window again, some hundred MB of transcripts.
#[derive(serde::Serialize, serde::Deserialize)]
struct KeptScan {
    version: u32,
    /// The folder that was read: logs of another one (`CLAUDE_CONFIG_DIR` changed) are not these.
    root: PathBuf,
    /// path, offset, mtime
    files: Vec<(PathBuf, u64, i64)>,
    /// ts, input, output, cache_create, cache_read, key
    records: Vec<(i64, u64, u64, u64, u64, u64)>,
}

const KEPT_VERSION: u32 = 1;
/// A scan that read something new writes the kept file at most this often; the rest goes at exit.
const SAVE_EVERY: Duration = Duration::from_secs(300);

/// One line of a transcript, as much of it as is counted: the rest (the whole message, tool
/// calls and their output) is skipped by the parser instead of being built into a tree.
#[derive(serde::Deserialize)]
struct LogLine {
    #[serde(default, deserialize_with = "text_or_none")]
    timestamp: Option<String>,
    #[serde(default, rename = "requestId", deserialize_with = "text_or_none")]
    request_id: Option<String>,
    message: Option<LogMessage>,
}

#[derive(serde::Deserialize)]
struct LogMessage {
    #[serde(default, deserialize_with = "text_or_none")]
    id: Option<String>,
    usage: Option<LogUsage>,
}

#[derive(serde::Deserialize)]
struct LogUsage {
    #[serde(default, deserialize_with = "count_or_zero")]
    input_tokens: u64,
    #[serde(default, deserialize_with = "count_or_zero")]
    output_tokens: u64,
    #[serde(default, deserialize_with = "count_or_zero")]
    cache_creation_input_tokens: u64,
    #[serde(default, deserialize_with = "count_or_zero")]
    cache_read_input_tokens: u64,
}

/// A string, or None for anything else there (null, a number): a line is not dropped for it.
fn text_or_none<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match <Value as serde::Deserialize>::deserialize(d)? {
        Value::String(s) => Some(s),
        _ => None,
    })
}

/// A whole number, or 0 for anything else there, as `Value::as_u64` reads one.
fn count_or_zero<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    Ok(<Value as serde::Deserialize>::deserialize(d)?.as_u64().unwrap_or(0))
}

/// The response a record is of, `message.id:requestId`, as 64 bits (FNV-1a): what `seen` and
/// the kept file hold in place of the two ids.
fn response_key(id: &str, request: &str) -> u64 {
    id.bytes().chain(*b":").chain(request.bytes()).fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3))
}

impl Rec {
    /// Input-equivalent tokens using Anthropic's price ratios (output 5x, cache write
    /// 1.25x, cache read 0.1x), so a cache-heavy session does not look 10x bigger.
    fn weighted(&self) -> f64 {
        self.input as f64 + self.output as f64 * 5.0 + self.cache_create as f64 * 1.25 + self.cache_read as f64 * 0.1
    }
}

impl Claude {
    /// What an earlier run read of `root` (`save`), so this one reads only what was appended
    /// since. Anything wrong with the file (not there, another version, another folder) and the
    /// logs are read from their start, as before there was one.
    fn load(&mut self, file: &Path, root: &Path, now: i64) {
        let Some(kept) = std::fs::read(file).ok().and_then(|b| serde_json::from_slice::<KeptScan>(&b).ok()) else { return };
        if kept.version != KEPT_VERSION || kept.root != root {
            return;
        }
        let cutoff = now - WINDOW_DAYS * 86_400;
        self.files = kept.files.into_iter().map(|(path, offset, mtime)| (path, ClaudeFile { offset, mtime })).collect();
        self.records = kept
            .records
            .into_iter()
            .filter(|r| r.0 >= cutoff)
            .map(|(ts, input, output, cache_create, cache_read, key)| Rec { ts, input, output, cache_create, cache_read, key })
            .collect();
        self.seen = self.records.iter().map(|r| (r.key, r.ts)).collect();
        self.saved_at = Some(Instant::now());
    }

    /// What `load` reads back.
    fn kept(&self, root: &Path) -> KeptScan {
        KeptScan {
            version: KEPT_VERSION,
            root: root.to_path_buf(),
            files: self.files.iter().map(|(p, f)| (p.clone(), f.offset, f.mtime)).collect(),
            records: self.records.iter().map(|r| (r.ts, r.input, r.output, r.cache_create, r.cache_read, r.key)).collect(),
        }
    }

    /// Keeps what was read for the next run, when something was read since the last save and
    /// that one is `every` ago. Not forced to the disk: a file lost to a power cut costs one
    /// full read of the logs.
    fn save(&mut self, file: &Path, every: Duration) {
        if !self.unsaved || self.saved_at.is_some_and(|t| t.elapsed() < every) {
            return;
        }
        let Some(root) = claude_root() else { return };
        self.saved_at = Some(Instant::now());
        // The data folder may be read-only for now (locations.rs): then nothing is kept.
        let Ok(_writing) = crate::locations::writing(file) else { return };
        let written = serde_json::to_vec(&self.kept(&root)).map_err(std::io::Error::other).and_then(|bytes| {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            crate::files::write_replace_unsynced(file, &bytes)
        });
        match written {
            Ok(()) => self.unsaved = false,
            Err(e) => log::warn!("cannot keep what was read of Claude Code's logs: {e}"),
        }
    }

    fn scan(&mut self, root: &Path, now: i64) {
        let cutoff = now - WINDOW_DAYS * 86_400;
        let mut found = Vec::new();
        collect_files(root, 3, &|p| p.extension().is_some_and(|e| e == "jsonl"), &mut found);
        let Self { files, seen, records, unsaved, .. } = self;
        for (path, listed) in found {
            // Most logs are older than the window, and the folder's listing says so without
            // opening each: a day's margin, as a listing may lag behind a file still open.
            if listed.is_some_and(|t| t < cutoff - 86_400) {
                continue;
            }
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            let mtime = meta.modified().map(to_epoch).unwrap_or(0);
            if mtime < cutoff {
                continue;
            }
            let file = files.entry(path.clone()).or_default();
            if file.mtime == mtime && file.offset == meta.len() {
                continue;
            }
            file.mtime = mtime;
            *unsaved = true;
            if meta.len() < file.offset {
                file.offset = 0; // rewritten; `seen` prevents double counting
            }
            read_appended_lines(&path, &mut file.offset, |line| {
                // Cheap filter first: transcripts also hold very large request blobs.
                if !line.contains("\"type\":\"assistant\"") || !line.contains("\"usage\"") {
                    return;
                }
                let Ok(v) = serde_json::from_str::<LogLine>(line) else { return };
                let (Some(msg), Some(ts)) = (v.message, v.timestamp.as_deref().and_then(parse_ts)) else { return };
                let Some(u) = msg.usage else { return };
                let key = response_key(msg.id.as_deref().unwrap_or_default(), v.request_id.as_deref().unwrap_or_default());
                if seen.insert(key, ts).is_some() {
                    return;
                }
                records.push(Rec {
                    ts,
                    input: u.input_tokens,
                    output: u.output_tokens,
                    cache_create: u.cache_creation_input_tokens,
                    cache_read: u.cache_read_input_tokens,
                    key,
                });
            });
        }
        files.retain(|_, f| f.mtime >= cutoff);
        records.retain(|r| r.ts >= cutoff);
        // A line read again later (its file rewritten) is a record past the cutoff again, and goes.
        seen.retain(|_, ts| *ts >= cutoff);
    }

    /// Uses the rate limits Claude Code reported through the statusline bridge when
    /// available. Otherwise estimates: 5-hour windows follow the ccusage convention (a
    /// block starts at the hour of the first request after the previous block ended), and
    /// Without reported limits there is no percentage unless the user set a budget: a
    /// comparison with past usage was tried and was far off (22% shown vs 4% real), and
    /// a wrong number is worse than none.
    fn summary(&self, now: i64, opts: &Options, limits: Option<&(i64, Value)>, plan: Option<&str>) -> Value {
        let mut recs = self.records.clone();
        recs.sort_by_key(|r| r.ts);
        let blocks = blocks(&recs);
        let current = blocks.last().copied().filter(|(start, _)| now < start + BLOCK_SECS);
        let cur_w = current.map_or(0.0, |(_, w)| w);
        let (pct_5h, basis) = match opts.budget_5h {
            Some(budget) => (Some(cur_w / budget * 100.0), "budget"),
            None => (None, "none"),
        };
        let week_w: f64 = recs.iter().filter(|r| r.ts >= now - 7 * 86_400).map(Rec::weighted).sum();
        let sum = |from: i64, to: i64| {
            recs.iter().filter(|r| r.ts >= from && r.ts < to).fold(Rec::default(), |a, r| Rec {
                ts: 0,
                input: a.input + r.input,
                output: a.output + r.output,
                cache_create: a.cache_create + r.cache_create,
                cache_read: a.cache_read + r.cache_read,
                key: 0,
            })
        };
        let off = offsets(now, opts.tz_offset_secs);
        let today = sum(local_midnight(now, &off), i64::MAX);
        let days: Vec<Value> = local_days(now, &off)
            .into_iter()
            .map(|(d, end)| {
                let t = sum(d, end);
                json!({
                    "start": d,
                    "inputTokens": t.input,
                    "outputTokens": t.output,
                    "cacheWriteTokens": t.cache_create,
                    "cacheReadTokens": t.cache_read,
                    "freshTokens": t.input + t.output + t.cache_create,
                })
            })
            .collect();
        let windows = match limits.map(|(as_of, rl)| reported_windows(rl, *as_of, now)).filter(|w| !w.is_empty()) {
            Some(w) => w,
            None => {
                let week = json!({
                    "kind": "7d",
                    "usedPct": opts.budget_7d.map(|b| week_w / b * 100.0),
                    "resetsAt": null,
                    "weightedTokens": week_w.round(),
                    "source": "estimate",
                    "basis": if opts.budget_7d.is_some() { "budget" } else { "none" },
                });
                // Ultra has no 5-hour limit: only the week is estimated.
                if plan == Some("Ultra") {
                    vec![week]
                } else {
                    vec![
                        json!({
                            "kind": "5h",
                            "usedPct": pct_5h,
                            "resetsAt": current.map(|(s, _)| s + BLOCK_SECS),
                            "weightedTokens": cur_w.round(),
                            "source": "estimate",
                            "basis": basis,
                        }),
                        week,
                    ]
                }
            }
        };
        json!({
            "id": "claude",
            "available": !self.files.is_empty() || limits.is_some(),
            "plan": plan,
            "windows": windows,
            // "fresh" excludes cache reads, which dwarf everything else (often 99% of the total).
            "today": {
                "inputTokens": today.input,
                "outputTokens": today.output,
                "cacheWriteTokens": today.cache_create,
                "cacheReadTokens": today.cache_read,
                "freshTokens": today.input + today.output + today.cache_create,
            },
            "days": days,
        })
    }
}

/// Groups sorted records into 5-hour blocks: `(start, weighted tokens)`.
fn blocks(recs: &[Rec]) -> Vec<(i64, f64)> {
    let mut out: Vec<(i64, f64)> = Vec::new();
    for r in recs {
        match out.last_mut() {
            Some((start, w)) if r.ts < *start + BLOCK_SECS => *w += r.weighted(),
            _ => out.push((r.ts - r.ts.rem_euclid(3600), r.weighted())),
        }
    }
    out
}

// ---------------------------------------------------------------------- Codex

#[derive(Default)]
struct Codex {
    files: HashMap<PathBuf, CodexFile>,
    /// A file was read, or one left the window, since the kept file was written.
    unsaved: bool,
    saved_at: Option<Instant>,
}

/// What `Codex` keeps between runs (`state/codex-usage.json` in the data folder): each session
/// file as it was when read (time, size), its running totals and the rate limits it reported,
/// never a line of a log. A session's file is read whole (it may be compressed), so without this
/// every start of Glyx read all of the window's sessions again.
#[derive(serde::Serialize, serde::Deserialize)]
struct KeptCodex {
    version: u32,
    /// The folder that was read: sessions of another one (`CODEX_HOME` changed) are not these.
    root: PathBuf,
    files: Vec<KeptCodexFile>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct KeptCodexFile {
    path: PathBuf,
    mtime: i64,
    size: u64,
    /// ts, input, cached, cache_write, output, total
    totals: Vec<(i64, u64, u64, u64, u64, u64)>,
    rate: Option<(i64, Value)>,
}

/// The running totals of a session are kept one per this many seconds (`thin`).
const TOTALS_STEP: i64 = 900;

/// One total per quarter of an hour, the highest in it: a session reports its totals after every
/// turn, hundreds of them, and a day's use is only ever the highest total in a stretch of time
/// less the highest before it (`Codex::summary`). A day starts on a quarter of an hour in every
/// time zone, so the sums come out the same as from all of them.
fn thin(totals: Vec<CodexTotal>) -> Vec<CodexTotal> {
    let mut out: Vec<CodexTotal> = Vec::new();
    let mut at: HashMap<i64, usize> = HashMap::new();
    for t in totals {
        match at.get(&t.ts.div_euclid(TOTALS_STEP)) {
            Some(&i) if out[i].total > t.total => {}
            Some(&i) => out[i] = t,
            None => {
                at.insert(t.ts.div_euclid(TOTALS_STEP), out.len());
                out.push(t);
            }
        }
    }
    out
}

/// Codex's running totals. Like OpenAI's API, `input` is the whole prompt, the cached part and
/// the part written to the cache included, and `total` is input + output.
#[derive(Default, Clone, Copy)]
struct CodexTotal {
    ts: i64,
    input: u64,
    cached: u64,
    cache_write: u64,
    output: u64,
    total: u64,
}

impl CodexTotal {
    /// What one stretch used: `self` less the running totals before it.
    fn since(&self, before: &CodexTotal) -> CodexTotal {
        CodexTotal {
            ts: self.ts,
            input: self.input.saturating_sub(before.input),
            cached: self.cached.saturating_sub(before.cached),
            cache_write: self.cache_write.saturating_sub(before.cache_write),
            output: self.output.saturating_sub(before.output),
            total: self.total.saturating_sub(before.total),
        }
    }

    /// The same kinds as Claude's: input without the cache, and cache reads apart and not in
    /// "fresh", which they would otherwise dwarf.
    fn json(&self) -> Value {
        json!({
            "inputTokens": self.input.saturating_sub(self.cached + self.cache_write),
            "outputTokens": self.output,
            "cacheWriteTokens": self.cache_write,
            "cacheReadTokens": self.cached,
            "freshTokens": self.total.saturating_sub(self.cached),
        })
    }
}

#[derive(Default)]
struct CodexFile {
    mtime: i64,
    size: u64,
    /// Cumulative counts per token_count event.
    totals: Vec<CodexTotal>,
    /// Latest server-reported rate limits in this file.
    rate: Option<(i64, Value)>,
}

impl Codex {
    /// What an earlier run read of `root` (`save`), so this one reads only the sessions that
    /// changed since. Anything wrong with the file and every session is read, as before.
    fn load(&mut self, file: &Path, root: &Path) {
        let Some(kept) = std::fs::read(file).ok().and_then(|b| serde_json::from_slice::<KeptCodex>(&b).ok()) else { return };
        if kept.version != KEPT_VERSION || kept.root != root {
            return;
        }
        self.files = kept
            .files
            .into_iter()
            .map(|f| {
                let totals = f.totals.into_iter().map(|(ts, input, cached, cache_write, output, total)| CodexTotal { ts, input, cached, cache_write, output, total }).collect();
                (f.path, CodexFile { mtime: f.mtime, size: f.size, totals, rate: f.rate })
            })
            .collect();
        self.saved_at = Some(Instant::now());
    }

    /// What `load` reads back.
    fn kept(&self, root: &Path) -> KeptCodex {
        let files = self
            .files
            .iter()
            .map(|(path, f)| KeptCodexFile {
                path: path.clone(),
                mtime: f.mtime,
                size: f.size,
                totals: f.totals.iter().map(|t| (t.ts, t.input, t.cached, t.cache_write, t.output, t.total)).collect(),
                rate: f.rate.clone(),
            })
            .collect();
        KeptCodex { version: KEPT_VERSION, root: root.to_path_buf(), files }
    }

    /// Keeps what was read for the next run, like `Claude::save`.
    fn save(&mut self, file: &Path, root: &Path, every: Duration) {
        if !self.unsaved || self.saved_at.is_some_and(|t| t.elapsed() < every) {
            return;
        }
        self.saved_at = Some(Instant::now());
        // The data folder may be read-only for now (locations.rs): then nothing is kept.
        let Ok(_writing) = crate::locations::writing(file) else { return };
        let written = serde_json::to_vec(&self.kept(root)).map_err(std::io::Error::other).and_then(|bytes| {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            crate::files::write_replace_unsynced(file, &bytes)
        });
        match written {
            Ok(()) => self.unsaved = false,
            Err(e) => log::warn!("cannot keep what was read of Codex's logs: {e}"),
        }
    }

    fn scan(&mut self, root: &Path, now: i64) {
        let cutoff = now - WINDOW_DAYS * 86_400;
        let mut paths = Vec::new();
        collect_files(root, 4, &|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            name.ends_with(".jsonl") || name.ends_with(".jsonl.zst")
        }, &mut paths);
        let mut stamped: Vec<(PathBuf, i64, u64)> = paths
            .into_iter()
            .filter_map(|(p, _)| {
                let m = std::fs::metadata(&p).ok()?;
                Some((p, m.modified().map(to_epoch).unwrap_or(0), m.len()))
            })
            .collect();
        stamped.sort_by_key(|(_, mtime, _)| std::cmp::Reverse(*mtime));
        // Recent files, plus always the newest one: it holds the latest rate limits
        // even if Codex has not been used for a while.
        let keep: Vec<_> = stamped.into_iter().enumerate().filter(|(i, (_, m, _))| *i == 0 || *m >= cutoff).map(|(_, x)| x).collect();
        let mut next = HashMap::new();
        for (path, mtime, size) in keep {
            let file = match self.files.remove(&path) {
                Some(f) if f.mtime == mtime && f.size == size => f,
                old => {
                    self.unsaved = true;
                    parse_codex_file(&path, mtime, size).or(old).unwrap_or_default()
                }
            };
            next.insert(path, file);
        }
        // What is left was read before and is out of the window, or gone, now.
        self.unsaved |= !self.files.is_empty();
        self.files = next;
    }

    fn summary(&self, now: i64, opts: &Options, api: Option<&(i64, Value)>) -> Value {
        let latest = self.files.values().filter_map(|f| f.rate.as_ref()).chain(api).max_by_key(|(ts, _)| *ts);
        let mut windows = Vec::new();
        let mut plan = Value::Null;
        if let Some((as_of, rl)) = latest {
            plan = rl.get("plan_type").cloned().unwrap_or(Value::Null);
            for key in ["primary", "secondary"] {
                let Some(w) = rl.get(key).filter(|w| !w.is_null()) else { continue };
                let minutes = w.get("window_minutes").and_then(Value::as_i64).unwrap_or(0);
                let resets_at = w.get("resets_at").and_then(Value::as_i64);
                // The log is a snapshot; once the window has rolled over, usage is back to zero.
                let rolled = resets_at.is_some_and(|r| r <= now);
                let used = if rolled { 0.0 } else { w.get("used_percent").and_then(Value::as_f64).unwrap_or(0.0) };
                windows.push(json!({
                    "kind": window_kind(minutes),
                    "usedPct": used,
                    "resetsAt": if rolled { None } else { resets_at },
                    "source": "server",
                    "asOf": as_of,
                    "rolledOver": rolled,
                }));
            }
        }
        // The logs hold running totals per session: what a day used is its last total less the
        // one before it began.
        let sum = |from: i64, to: i64| {
            let mut used = CodexTotal::default();
            for f in self.files.values() {
                let before = f.totals.iter().filter(|t| t.ts < from).max_by_key(|t| t.total).copied().unwrap_or_default();
                if let Some(last) = f.totals.iter().filter(|t| t.ts >= from && t.ts < to).max_by_key(|t| t.total) {
                    let d = last.since(&before);
                    used.input += d.input;
                    used.cached += d.cached;
                    used.cache_write += d.cache_write;
                    used.output += d.output;
                    used.total += d.total;
                }
            }
            used
        };
        let off = offsets(now, opts.tz_offset_secs);
        let today = sum(local_midnight(now, &off), i64::MAX).json();
        let days: Vec<Value> = local_days(now, &off)
            .into_iter()
            .map(|(d, end)| {
                let mut day = sum(d, end).json();
                day["start"] = json!(d);
                day
            })
            .collect();
        json!({
            "id": "codex",
            "available": !self.files.is_empty() || api.is_some(),
            "plan": plan,
            "windows": windows,
            "today": today,
            "days": days,
        })
    }
}

fn parse_codex_file(path: &Path, mtime: i64, size: u64) -> Option<CodexFile> {
    let raw = std::fs::read(path).ok()?;
    // A file that is still being written may end in an incomplete frame; keep the old data then.
    let bytes = if path.extension().is_some_and(|e| e == "zst") { zstd::stream::decode_all(&raw[..]).ok()? } else { raw };
    let text = String::from_utf8_lossy(&bytes);
    let mut file = CodexFile { mtime, size, ..Default::default() };
    for line in text.lines() {
        if !line.contains("\"token_count\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let payload = v.get("payload").unwrap_or(&Value::Null);
        if payload.get("type").and_then(Value::as_str) != Some("token_count") {
            continue;
        }
        let Some(ts) = v.get("timestamp").and_then(Value::as_str).and_then(parse_ts) else { continue };
        if let Some(t) = payload.pointer("/info/total_token_usage") {
            file.totals.push(CodexTotal {
                ts,
                input: num(t, "input_tokens"),
                cached: num(t, "cached_input_tokens"),
                cache_write: num(t, "cache_write_input_tokens"),
                output: num(t, "output_tokens"),
                total: num(t, "total_tokens"),
            });
        }
        if let Some(rl) = payload.get("rate_limits").filter(|r| !r.is_null()) {
            file.rate = Some((ts, rl.clone()));
        }
    }
    file.totals = thin(std::mem::take(&mut file.totals));
    Some(file)
}

fn window_kind(minutes: i64) -> String {
    match minutes {
        300 => "5h".into(),
        10_080 => "7d".into(),
        m if m % 1440 == 0 && m > 0 => format!("{}d", m / 1440),
        m if m % 60 == 0 && m > 0 => format!("{}h", m / 60),
        m => format!("{m}m"),
    }
}

// ------------------------------------------------------- Claude statusline data

/// A status file older than this cannot hold a quota that still applies (the longest window is 7 days).
const STATUS_KEEP: Duration = Duration::from_secs(8 * 86_400);

/// Newest rate limits written by `glyx --claude-statusline`, as `(written at, rate_limits)`.
fn latest_claude_limits(dir: &Path) -> Option<(i64, Value)> {
    prune_claude_status(dir, SystemTime::now());
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice::<Value>(&std::fs::read(e.path()).ok()?).ok())
        .filter_map(|v| {
            let rl = v.get("rateLimits").filter(|r| r.is_object())?.clone();
            Some((v.get("writtenAt").and_then(Value::as_i64)?, rl))
        })
        .max_by_key(|(at, _)| *at)
}

/// Claude Code writes one status file per session and never removes them; files older than
/// `STATUS_KEEP` go, except the newest one and `usage-api.json`, so a quiet week still shows
/// the last known quota.
fn prune_claude_status(dir: &Path, now: SystemTime) {
    let Ok(_writing) = crate::locations::writing(dir) else { return };
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(SystemTime, PathBuf)> = rd
        .flatten()
        .filter(|e| e.file_name() != "usage-api.json" && e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| Some((e.metadata().and_then(|m| m.modified()).ok()?, e.path())))
        .collect();
    files.sort();
    files.pop();
    for (at, path) in files {
        if now.duration_since(at).is_ok_and(|age| age > STATUS_KEEP) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Keeps the last usage API answer next to the statusline files, in the same shape, so
/// a restart while the sign-in is expired still shows the last known quota.
fn save_api_usage(dir: &Path, now: i64, usage: &Value) {
    // Not while the data folder is read-only (locations.rs); the next answer is saved then.
    let Ok(_writing) = crate::locations::writing(dir) else { return };
    let record = json!({ "v": 1, "writtenAt": now, "source": "api", "rateLimits": usage });
    let _ = std::fs::create_dir_all(dir).and_then(|_| {
        let tmp = dir.join("usage-api.json.tmp");
        std::fs::write(&tmp, record.to_string())?;
        std::fs::rename(tmp, dir.join("usage-api.json"))
    });
}

/// `rate_limits` as passed to Claude Code statusline scripts:
/// `{ five_hour: { used_percentage, resets_at }, seven_day: { ... } }`.
fn reported_windows(rl: &Value, as_of: i64, now: i64) -> Vec<Value> {
    [("five_hour", "5h"), ("seven_day", "7d")]
        .into_iter()
        .filter_map(|(key, kind)| {
            let w = rl.get(key)?;
            let used = w.get("used_percentage").or_else(|| w.get("utilization")).and_then(Value::as_f64)?;
            let resets_at = w.get("resets_at").and_then(epoch_of);
            let rolled = resets_at.is_some_and(|r| r <= now);
            Some(json!({
                "kind": kind,
                "usedPct": if rolled { 0.0 } else { used },
                "resetsAt": if rolled { None } else { resets_at },
                "source": "server",
                "asOf": as_of,
                "rolledOver": rolled,
            }))
        })
        .collect()
}

/// Epoch seconds from a number (seconds or milliseconds) or an RFC 3339 UTC string.
fn epoch_of(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_f64().map(|x| if x > 1e12 { (x / 1000.0) as i64 } else { x as i64 }),
        Value::String(s) => parse_ts(s),
        _ => None,
    }
}

// -------------------------------------------------------------------- Helpers

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// The organization Claude Code is signed in to, from its account cache.
fn claude_org() -> Option<String> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(home)?;
    let v: Value = serde_json::from_slice(&std::fs::read(dir.join(".claude.json")).ok()?).ok()?;
    v.pointer("/oauthAccount/organizationUuid").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Plan name, e.g. `default_claude_max_20x` -> "Ultra", from Claude Code's account
/// cache or, failing that, its credentials file.
pub(crate) fn claude_plan() -> Option<String> {
    let (account_file, creds_file) = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => (PathBuf::from(&dir).join(".claude.json"), PathBuf::from(dir).join(".credentials.json")),
        None => (home()?.join(".claude.json"), home()?.join(".claude").join(".credentials.json")),
    };
    let read = |p: &Path| std::fs::read(p).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let non_empty = |v: Option<&Value>| v.and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let from_account = read(&account_file).and_then(|v| {
        let a = v.get("oauthAccount")?.clone();
        non_empty(a.get("organizationRateLimitTier")).or_else(|| non_empty(a.get("userRateLimitTier")))
    });
    let tier = from_account.or_else(|| read(&creds_file).and_then(|v| non_empty(v.pointer("/claudeAiOauth/rateLimitTier"))))?;
    Some(plan_name(&tier))
}

/// The plans as Claude names them now: Max 20x became Ultra (no 5-hour limit), Max 5x became
/// Max. Accounts keep their old tier ids, so those are named the new way too.
fn plan_name(tier: &str) -> String {
    let t = tier.to_ascii_lowercase();
    if t.contains("ultra") {
        return "Ultra".into();
    }
    if let Some(i) = t.find("max") {
        let mult = t[i + 3..].trim_start_matches('_').split('_').next().unwrap_or_default();
        return match mult {
            "" | "5x" => "Max".into(),
            "20x" => "Ultra".into(),
            _ => format!("Max {mult}"),
        };
    }
    if t.contains("pro") {
        return "Pro".into();
    }
    tier.trim_start_matches("default_").replace('_', " ")
}

fn claude_root() -> Option<PathBuf> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| home().map(|h| h.join(".claude")))?;
    Some(base.join("projects")).filter(|p| p.is_dir())
}

fn codex_root() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".codex"))).filter(|p| p.is_dir())
}

/// The files under `dir` that `want` takes, each with the time it was last written as the
/// folder's listing has it (on Windows it comes with the listing, at no cost; it may lag behind
/// for a file still open, so it serves to leave old files out, not to tell what changed).
fn collect_files(dir: &Path, depth: u32, want: &dyn Fn(&Path) -> bool, out: &mut Vec<(PathBuf, Option<i64>)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() && depth > 0 => collect_files(&p, depth - 1, want, out),
            Ok(t) if t.is_file() && want(&p) => out.push((p, e.metadata().ok().and_then(|m| m.modified().ok()).map(to_epoch))),
            _ => {}
        }
    }
}

/// Calls `f` for every complete line appended since `offset`, then advances `offset`.
fn read_appended_lines(path: &Path, offset: &mut u64, mut f: impl FnMut(&str)) {
    let Ok(mut file) = File::open(path) else { return };
    if file.seek(SeekFrom::Start(*offset)).is_err() {
        return;
    }
    // Line by line: the first scan covers hundreds of MB, which must not sit in memory at once.
    let mut reader = BufReader::new(file);
    let mut line = Vec::new();
    loop {
        line.clear();
        let n = match reader.read_until(b'\n', &mut line) {
            Ok(n) if n > 0 => n,
            _ => break,
        };
        // A last line without its newline is still being written; it is read next time.
        if line.last() != Some(&b'\n') {
            break;
        }
        *offset += n as u64;
        if let Ok(s) = std::str::from_utf8(&line[..n - 1]) {
            f(s.trim_end_matches('\r'));
        }
    }
}

fn num(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

fn now_epoch() -> i64 {
    to_epoch(SystemTime::now())
}

fn to_epoch(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// Local time minus UTC at each moment: `given` (the widget's, now) as the system's time zone
/// changes it from now to then. A day before a change to or from summer time had another offset
/// than today, so one offset for all would cut those days an hour off their midnight. `given`
/// alone where the system does not say.
fn offsets(now: i64, given: i64) -> impl Fn(i64) -> i64 {
    let system = |t: i64| {
        let at = time::OffsetDateTime::from_unix_timestamp(t).ok()?;
        time::UtcOffset::local_offset_at(at).ok().map(|o| i64::from(o.whole_seconds()))
    };
    let base = system(now);
    move |t| match (base, system(t)) {
        (Some(b), Some(o)) => given + o - b,
        _ => given,
    }
}

/// The local day (days since 1970-01-01) that holds `t`.
fn local_day(t: i64, off: &impl Fn(i64) -> i64) -> i64 {
    (t + off(t)).div_euclid(86_400)
}

/// When local day `day` begins: the moment whose local time is its midnight, found again with
/// the offset at the moment found (a midnight that a change skips comes out within its hour).
fn midnight_of(day: i64, off: &impl Fn(i64) -> i64) -> i64 {
    let local = day * 86_400;
    let mut m = local - off(local);
    for _ in 0..2 {
        m = local - off(m);
    }
    m
}

/// When the local day holding `now` began.
fn local_midnight(now: i64, off: &impl Fn(i64) -> i64) -> i64 {
    midnight_of(local_day(now, off), off)
}

/// The last `DAYS_SENT` local days, oldest first, today's last: when each began and the next did
/// (23 or 25 hours on a day of a summer-time change).
fn local_days(now: i64, off: &impl Fn(i64) -> i64) -> Vec<(i64, i64)> {
    let today = local_day(now, off);
    (0..DAYS_SENT).rev().map(|i| (midnight_of(today - i, off), midnight_of(today - i + 1, off))).collect()
}

/// Parses `YYYY-MM-DDTHH:MM:SS[.fff]` with `Z` or an offset (`+07:00`, `-0530`) into epoch
/// seconds; one without either is taken as UTC.
fn parse_ts(s: &str) -> Option<i64> {
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    let zone = s.get(19..)?.trim_start_matches(|c: char| c == '.' || c.is_ascii_digit());
    let east = match zone.as_bytes().first() {
        None | Some(b'Z' | b'z') => 0,
        Some(&sign @ (b'+' | b'-')) => {
            let digits: String = zone[1..].chars().filter(|c| *c != ':').collect();
            let (oh, om) = (digits.get(0..2)?.parse::<i64>().ok()?, digits.get(2..4).map_or(Some(0), |m| m.parse::<i64>().ok())?);
            (oh * 3600 + om * 60) * if sign == b'-' { -1 } else { 1 }
        }
        Some(_) => return None,
    };
    // Days from civil date (H. Hinnant).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((mo + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146_097 + doe - 719_468) * 86_400 + h * 3600 + mi * 60 + se - east)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_complete_appended_lines() {
        let path = std::env::temp_dir().join(format!("glyx-lines-test-{}.jsonl", std::process::id()));
        std::fs::write(&path, "a\r\nb\npart").unwrap();
        let mut offset = 0;
        let mut seen = Vec::new();
        read_appended_lines(&path, &mut offset, |l| seen.push(l.to_string()));
        assert_eq!(seen, ["a", "b"]);
        assert_eq!(offset, 5);
        std::fs::write(&path, "a\r\nb\npartial\nc\n").unwrap();
        read_appended_lines(&path, &mut offset, |l| seen.push(l.to_string()));
        assert_eq!(seen, ["a", "b", "partial", "c"]);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn prunes_old_status_files_but_keeps_the_newest() {
        let dir = std::env::temp_dir().join(format!("glyx-status-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["a.json", "b.json", "usage-api.json"] {
            std::fs::write(dir.join(name), "{}").unwrap();
        }
        prune_claude_status(&dir, SystemTime::now());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 3, "recent files stay");
        prune_claude_status(&dir, SystemTime::now() + STATUS_KEEP + Duration::from_secs(60));
        let left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left.len(), 2, "{left:?}");
        assert!(left.contains(&"usage-api.json".to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn timestamps() {
        assert_eq!(parse_ts("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_ts("2000-03-01T00:00:00.000Z"), Some(951_868_800));
        assert_eq!(parse_ts("2026-10-28T07:42:17.086Z"), Some(1_793_173_337));
        assert_eq!(parse_ts("garbage"), None);
        // An offset other than Z says how far the local time is from UTC.
        assert_eq!(parse_ts("2026-10-28T14:42:17.086+07:00"), Some(1_793_173_337));
        assert_eq!(parse_ts("2026-10-28T02:12:17-0530"), Some(1_793_173_337));
        assert_eq!(parse_ts("2026-10-28T07:42:17"), Some(1_793_173_337));
        assert_eq!(parse_ts("2026-10-28T07:42:17 UTC"), None);
    }

    #[test]
    fn last_days() {
        let now = parse_ts("2026-11-02T08:57:00Z").unwrap();
        let days = local_days(now, &|_| 7 * 3600);
        assert_eq!(days.len(), 35);
        assert_eq!(days[34], (parse_ts("2026-11-01T17:00:00Z").unwrap(), parse_ts("2026-11-02T17:00:00Z").unwrap()));
        assert_eq!(days[28].0, parse_ts("2026-10-26T17:00:00Z").unwrap());
    }

    #[test]
    fn responses_seen_go_with_their_records() {
        let dir = std::env::temp_dir().join(format!("glyx-ai-seen-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("p")).unwrap();
        let line = |id: &str, ts: &str| format!(r#"{{"type":"assistant","timestamp":"{ts}","requestId":"r","message":{{"id":"{id}","usage":{{"input_tokens":1}}}}}}"#);
        let now = now_epoch();
        let recent = crate::stamp::iso_utc(SystemTime::now() - Duration::from_secs(3600));
        let text = [line("old", "2020-01-01T00:00:00Z"), line("new", &recent), line("new", &recent)].join("\n") + "\n";
        std::fs::write(dir.join("p").join("s.jsonl"), text).unwrap();
        let mut c = Claude::default();
        c.scan(&dir, now);
        // The same response twice counts once; one past the window is kept neither as a record
        // nor as seen.
        assert_eq!(c.records.len(), 1);
        assert_eq!(c.seen.keys().copied().collect::<Vec<_>>(), [response_key("new", "r")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_line_is_counted_whatever_else_it_holds() {
        // As a `Value` was read: a field of another type is no field (0, none), not a line
        // lost; what is not counted (content, nested usage) is skipped.
        let line = r#"{"type":"assistant","timestamp":"2026-11-01T10:00:00Z","requestId":null,"message":{"id":"m1","role":"assistant","content":[{"type":"text","text":"usage"}],"usage":{"input_tokens":3,"output_tokens":"7","cache_creation_input_tokens":2.5,"cache_read_input_tokens":40,"cache_creation":{"ephemeral_5m_input_tokens":2},"service_tier":"standard"}}}"#;
        let v: LogLine = serde_json::from_str(line).unwrap();
        let msg = v.message.as_ref().unwrap();
        let u = msg.usage.as_ref().unwrap();
        assert_eq!((v.request_id.as_deref(), msg.id.as_deref()), (None, Some("m1")));
        assert_eq!((u.input_tokens, u.output_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens), (3, 0, 0, 40));
        assert!(serde_json::from_str::<LogLine>(r#"{"timestamp":"x","message":"text"}"#).is_err(), "a message that is no object is no record");
        assert_ne!(response_key("ab", "c"), response_key("a", "bc"));
    }

    #[test]
    fn a_run_reads_only_what_was_appended_since_the_last_one() {
        let dir = std::env::temp_dir().join(format!("glyx-ai-kept-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("p")).unwrap();
        let recent = crate::stamp::iso_utc(SystemTime::now() - Duration::from_secs(3600));
        let line = |id: &str| format!(r#"{{"type":"assistant","timestamp":"{recent}","requestId":"r","message":{{"id":"{id}","usage":{{"input_tokens":1}}}}}}"#) + "\n";
        let log = dir.join("p").join("s.jsonl");
        let kept = dir.join("kept.json");
        std::fs::write(&log, line("a") + &line("b")).unwrap();
        let now = now_epoch();
        let mut first = Claude::default();
        first.scan(&dir, now);
        assert_eq!(first.records.len(), 2);
        assert!(first.unsaved);
        std::fs::write(&kept, serde_json::to_vec(&first.kept(&dir)).unwrap()).unwrap();
        // The next run: what the first read is there, and the log is read from where it ended.
        let mut next = Claude::default();
        next.load(&kept, &dir, now);
        assert_eq!((next.records.len(), next.seen.len()), (2, 2));
        assert_eq!(next.files[&log].offset, std::fs::metadata(&log).unwrap().len());
        next.scan(&dir, now);
        assert!(!next.unsaved, "nothing appended, nothing to keep again");
        // A line appended, and one logged again: one more record, not three.
        let mut text = std::fs::read_to_string(&log).unwrap();
        text.push_str(&(line("c") + &line("a")));
        std::fs::write(&log, text).unwrap();
        next.scan(&dir, now);
        assert_eq!(next.records.len(), 3);
        // Kept for another folder, or by another version: read from the start.
        let mut other = Claude::default();
        other.load(&kept, &dir.join("elsewhere"), now);
        assert!(other.records.is_empty() && other.files.is_empty());
        std::fs::write(&kept, br#"{"version":99,"root":"x","files":[],"records":[]}"#).unwrap();
        other.load(&kept, &dir, now);
        assert!(other.files.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn days_across_a_summer_time_change() {
        // Paris: UTC+2 until 2026-10-25T01:00Z, UTC+1 after.
        let change = parse_ts("2026-10-25T01:00:00Z").unwrap();
        let paris = |t: i64| if t < change { 7200 } else { 3600 };
        let now = parse_ts("2026-11-02T08:57:00Z").unwrap();
        let days = local_days(now, &paris);
        // Each day begins at its own midnight: 22:00Z in summer, 23:00Z after.
        let at = |s: &str| days.iter().find(|d| d.0 == parse_ts(s).unwrap()).copied();
        assert_eq!(at("2026-10-23T22:00:00Z"), Some((parse_ts("2026-10-23T22:00:00Z").unwrap(), parse_ts("2026-10-24T22:00:00Z").unwrap())));
        // The day of the change has 25 hours.
        assert_eq!(at("2026-10-24T22:00:00Z").map(|(a, b)| b - a), Some(25 * 3600));
        assert_eq!(days[34].0, parse_ts("2026-11-01T23:00:00Z").unwrap());
        assert!(days.windows(2).all(|w| w[0].1 == w[1].0));
        assert!(days.iter().all(|(d, _)| (d + paris(*d)).rem_euclid(86_400) == 0));
        // The offset given (the widget's, now) moves with the system's from then to now.
        assert_eq!(offsets(now, 3600)(now), 3600);
    }

    #[test]
    fn midnight_in_hanoi() {
        // 2026-10-28T07:42:17Z is 14:42 in UTC+7; local midnight is 2026-10-27T17:00Z.
        let now = 1_793_173_337;
        assert_eq!(local_midnight(now, &|_| 7 * 3600), parse_ts("2026-10-27T17:00:00Z").unwrap());
    }

    #[test]
    fn five_hour_blocks() {
        let at = |h: i64, m: i64| Rec { ts: h * 3600 + m * 60, input: 100, ..Default::default() };
        // 09:10 and 13:50 share the 09:00-14:00 block; 14:05 starts a new one at 14:00.
        let b = blocks(&[at(9, 10), at(13, 50), at(14, 5), at(20, 0)]);
        assert_eq!(b.iter().map(|x| x.0 / 3600).collect::<Vec<_>>(), vec![9, 14, 20]);
        assert_eq!(b[0].1, 200.0);
    }

    #[test]
    fn weighting() {
        let r = Rec { ts: 0, input: 10, output: 10, cache_create: 100, cache_read: 1000, key: 0 };
        assert_eq!(r.weighted(), 10.0 + 50.0 + 125.0 + 100.0);
    }

    #[test]
    fn codex_kinds() {
        let before = CodexTotal { ts: 0, input: 100, cached: 60, cache_write: 0, output: 5, total: 105 };
        let last = CodexTotal { ts: 1, input: 1100, cached: 860, cache_write: 40, output: 25, total: 1125 };
        let t = last.since(&before).json();
        // 1000 of input: 800 read from the cache, 40 written to it, 160 neither.
        assert_eq!(t["inputTokens"], 160);
        assert_eq!(t["cacheReadTokens"], 800);
        assert_eq!(t["cacheWriteTokens"], 40);
        assert_eq!(t["outputTokens"], 20);
        assert_eq!(t["freshTokens"], 220);
    }

    /// A day's use from one total per quarter of an hour is what it is from all of them.
    #[test]
    fn thinned_totals_sum_to_the_same_days() {
        // A session over two days, a total every 100 s, and one that starts again from zero.
        let t0 = 1_800_000_000 - 1_800_000_000 % 86_400;
        let total = |ts: i64, n: u64| CodexTotal { ts, input: n * 10, cached: n * 6, cache_write: n, output: n * 2, total: n * 12 };
        let mut all: Vec<CodexTotal> = (0..1500).map(|i| total(t0 + 3_000 + i * 100, i as u64 + 1)).collect();
        all.extend((0..40).map(|i| total(t0 + 160_000 + i * 100, i as u64 + 1)));
        let thinned = thin(all.clone());
        assert!(thinned.len() < all.len() / 5, "{} of {}", thinned.len(), all.len());
        let codex = |totals: Vec<CodexTotal>| Codex { files: HashMap::from([(PathBuf::from("a"), CodexFile { totals, ..Default::default() })]), ..Default::default() };
        // Days of a zone a quarter of an hour off the hour, too.
        for tz in [0, 7 * 3600, 5 * 3600 + 45 * 60, -(9 * 3600 + 30 * 60)] {
            let opts = Options { tz_offset_secs: tz, budget_5h: None, budget_7d: None, providers: vec![], fresh: false };
            let now = t0 + 2 * 86_400 + 500;
            let (a, b) = (codex(all.clone()).summary(now, &opts, None), codex(thinned.clone()).summary(now, &opts, None));
            assert_eq!(a["days"], b["days"], "tz {tz}");
            assert_eq!(a["today"], b["today"], "tz {tz}");
            assert!(a["days"].as_array().unwrap().iter().any(|d| d["outputTokens"].as_u64() > Some(0)));
        }
    }

    #[test]
    fn a_run_reads_only_the_codex_sessions_that_changed() {
        let dir = std::env::temp_dir().join(format!("glyx-codex-kept-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("sessions");
        std::fs::create_dir_all(root.join("2026/11/24")).unwrap();
        let now = now_epoch();
        let line = |total: u64| {
            json!({ "timestamp": "2026-11-24T03:00:00Z", "type": "event_msg", "payload": { "type": "token_count",
                "info": { "total_token_usage": { "input_tokens": total, "cached_input_tokens": 0, "output_tokens": 0, "total_tokens": total } },
                "rate_limits": { "primary": { "used_percent": 12.5, "window_minutes": 300 } } } })
            .to_string()
        };
        let session = root.join("2026/11/24/rollout-a.jsonl");
        std::fs::write(&session, format!("{}\n{}\n", line(100), line(250))).unwrap();
        let kept = dir.join("codex-usage.json");

        let mut first = Codex::default();
        first.scan(&root, now);
        assert!(first.unsaved);
        assert_eq!(first.files[&session].totals.iter().map(|t| t.total).collect::<Vec<_>>(), [250], "one total a quarter of an hour");
        first.save(&kept, &root, Duration::ZERO);
        assert!(!first.unsaved);
        let text = std::fs::read_to_string(&kept).unwrap();
        assert!(text.contains("used_percent") && !text.contains("event_msg"), "counts and limits, no line of a log");

        // The next run has the session as it was read, and reads nothing.
        let mut next = Codex::default();
        next.load(&kept, &root);
        assert_eq!(next.files[&session].totals[0].total, 250);
        next.scan(&root, now);
        assert!(!next.unsaved, "nothing changed, nothing to read or keep again");
        assert_eq!(next.files[&session].rate.as_ref().unwrap().1["primary"]["used_percent"], 12.5);
        // Sessions of another folder are not these.
        let mut other = Codex::default();
        other.load(&kept, &dir.join("elsewhere"));
        assert!(other.files.is_empty());
        // A session that grew is read again.
        std::fs::write(&session, format!("{}\n{}\n{}\n", line(100), line(250), line(400))).unwrap();
        next.scan(&root, now);
        assert!(next.unsaved);
        assert_eq!(next.files[&session].totals[0].total, 400);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn statusline_limits() {
        let rl = json!({
            "five_hour": { "used_percentage": 42.5, "resets_at": 2_000_000_000 },
            "seven_day": { "used_percentage": 80, "resets_at": "2020-01-01T00:00:00Z" },
        });
        let w = reported_windows(&rl, 100, 1_900_000_000);
        assert_eq!(w[0]["usedPct"], 42.5);
        assert_eq!(w[0]["resetsAt"], 2_000_000_000);
        // A window whose reset time has passed is back at zero.
        assert_eq!(w[1]["usedPct"], 0.0);
        assert_eq!(w[1]["rolledOver"], true);
        assert_eq!(epoch_of(&json!(1_793_173_337_000_i64)), Some(1_793_173_337));
    }

    #[test]
    fn plan_names() {
        assert_eq!(plan_name("default_claude_max_20x"), "Ultra");
        assert_eq!(plan_name("default_claude_max_5x"), "Max");
        assert_eq!(plan_name("default_claude_ultra"), "Ultra");
        assert_eq!(plan_name("default_claude_max"), "Max");
        assert_eq!(plan_name("claude_pro"), "Pro");
    }

    /// Prints the real Codex quota, to compare with the app's "Usage remaining".
    #[test]
    #[ignore = "reads local logs and calls the Codex usage API"]
    fn live_codex() {
        let u = AiUsage::new(std::env::temp_dir().join("glyx-ai-usage-test"), None);
        let opts = Options { tz_offset_secs: 0, budget_5h: None, budget_7d: None, providers: vec!["codex".into()], fresh: false };
        let s = u.snapshot(&opts);
        println!("{}", serde_json::to_string_pretty(&s["providers"][0]["windows"]).unwrap());
        assert!(s["codexApiError"].is_null(), "{}", s["codexApiError"]);
    }

    #[test]
    fn kinds() {
        assert_eq!(window_kind(300), "5h");
        assert_eq!(window_kind(10_080), "7d");
        assert_eq!(window_kind(1440), "1d");
    }
}
