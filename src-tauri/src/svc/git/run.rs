//! Running `git` itself: the program the user installed, found on PATH, in one of the folders
//! they added (repos.rs). No window, no question on a terminal nobody sees, an answer of bounded
//! size, and an end after a time: a reader that waited for the pipes to close would hang on a
//! helper git leaves behind (its fsmonitor, a credential helper), so the wait is for the process.
//!
//! A folder's own `.git/config` can name programs for git to run. Those that would run on the
//! questions the app asks by itself every few seconds are turned off for every run: the
//! filesystem monitor (`core.fsmonitor`, run by `status`), and a diff's external tool or text
//! converter (`diff.external`, `diff.<driver>.command`, `textconv`, run by `diff`, `show`, `log`).
//! A folder the user added that came from someone else then runs nothing of theirs just by being
//! looked at. What runs on what the user does (a commit's hooks, a fetch's credential helper, a
//! checkout's filters such as Git LFS) runs, as in any git client.

use std::ffi::OsString;
use std::io::{Read, Write as _};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A question about the folder: seconds are already slow.
pub const READ: Duration = Duration::from_secs(30);
/// A change on this computer: a commit runs the repository's hooks, which may lint or test for
/// minutes. Stopped half-way, git would leave its index locked.
pub const WRITE: Duration = Duration::from_secs(600);
/// A fetch, a pull or a push: as long as the network and the remote take.
pub const NETWORK: Duration = Duration::from_secs(600);
/// What an answer may hold when the caller names no size of its own.
pub const MAX_OUT: usize = 8 << 20;
const MAX_ERR: usize = 64 << 10;

/// How a run went wrong before git could say anything.
#[derive(Debug, PartialEq, Eq)]
pub enum Fail {
    /// No `git` on PATH.
    NoGit,
    /// Still running after its time; it was stopped.
    Timeout,
    Io(String),
}

impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Fail::NoGit => f.write_str("Git is not installed, or not on PATH"),
            Fail::Timeout => f.write_str("git did not finish in time and was stopped"),
            Fail::Io(e) => write!(f, "cannot run git: {e}"),
        }
    }
}

/// What git said.
#[derive(Debug, Default)]
pub struct Out {
    /// Its exit code; -1 when Windows gave none.
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: String,
    /// stdout was longer than the size asked for; the rest was dropped.
    pub cut: bool,
}

impl Out {
    pub fn ok(&self) -> bool {
        self.code == 0
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }

    /// What to tell the user when it failed: git's own words, the `error:` and `fatal:` lines
    /// first, without the hints.
    pub fn why(&self) -> String {
        let all: Vec<&str> = self.stderr.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("hint:")).collect();
        let loud: Vec<&str> = all.iter().copied().filter(|l| l.starts_with("error:") || l.starts_with("fatal:")).collect();
        let lines = if loud.is_empty() { all } else { loud };
        let text = lines.iter().take(6).map(|l| l.trim_start_matches("error: ").trim_start_matches("fatal: ")).collect::<Vec<_>>().join("\n");
        if !text.is_empty() {
            return text;
        }
        // Some refusals are on stdout (a commit with nothing staged).
        let said = self.text();
        let said = said.trim();
        if said.is_empty() { format!("git ended with code {}", self.code) } else { said.lines().take(6).collect::<Vec<_>>().join("\n") }
    }
}

/// One run of git in `dir`.
pub struct Run<'a> {
    pub dir: &'a Path,
    pub args: Vec<OsString>,
    pub stdin: Option<Vec<u8>>,
    pub timeout: Duration,
    pub max: usize,
    /// It only reads: git then takes no lock of the index, so a status every few seconds never
    /// stands in the way of the user's own git in a terminal.
    pub reads: bool,
    /// Its paths are files' names, never patterns (`*`, `[a]`) or pathspec magic (`:(top)`): for
    /// every run that is given paths a page named. Not for the others: git's own commands pass
    /// magic paths to each other (a stash with new files cleans up with `:/`).
    pub literal: bool,
}

impl<'a> Run<'a> {
    pub fn read<I, S>(dir: &'a Path, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<OsString>,
    {
        Run { dir, args: args.into_iter().map(Into::into).collect(), stdin: None, timeout: READ, max: MAX_OUT, reads: true, literal: false }
    }

    pub fn write<I, S>(dir: &'a Path, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<OsString>,
    {
        Run { dir, args: args.into_iter().map(Into::into).collect(), stdin: None, timeout: WRITE, max: MAX_OUT, reads: false, literal: false }
    }

    pub fn stdin(mut self, bytes: Vec<u8>) -> Self {
        self.stdin = Some(bytes);
        self
    }

    /// The paths of this run are files' names as they are.
    pub fn literal(mut self) -> Self {
        self.literal = true;
        self
    }

    pub fn timeout(mut self, t: Duration) -> Self {
        self.timeout = t;
        self
    }

    pub fn max(mut self, bytes: usize) -> Self {
        self.max = bytes;
        self
    }

    pub fn go(self) -> Result<Out, Fail> {
        let mut cmd = Command::new("git");
        // Paths as they are (not octal escapes), no colors, no pager, whatever the user's config
        // says; no filesystem monitor, whatever the folder's says (the module's note).
        cmd.args(["--no-pager", "-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false"]).args(guarded(&self.args))
            .current_dir(self.dir)
            // Nobody sees a terminal: a password is asked by the credential manager's own window,
            // or the run fails and says so. No editor either: a merge or a rebase keeps its message.
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_EDITOR", "true")
            .env("GIT_SEQUENCE_EDITOR", "true")
            .env("GIT_MERGE_AUTOEDIT", "no")
            // In English, whatever language Windows is in: the app reads some of what git says
            // (`error:`, `hint:`, "not fully merged").
            .env("LC_ALL", "C")
            .env("LANGUAGE", "C")
            .stdin(if self.stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if self.reads {
            cmd.env("GIT_OPTIONAL_LOCKS", "0");
        }
        if self.literal {
            cmd.env("GIT_LITERAL_PATHSPECS", "1");
        }
        // A pathspec the app writes (log's part of a path) means what it says whatever the
        // user's environment asks of them.
        cmd.env_remove("GIT_GLOB_PATHSPECS").env_remove("GIT_NOGLOB_PATHSPECS").env_remove("GIT_ICASE_PATHSPECS");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn().map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { Fail::NoGit } else { Fail::Io(e.to_string()) })?;
        // Git and what it starts (a hook, ssh, a credential helper) in one job: stopped at its
        // time, they all stop, not git alone with a hook still changing files.
        let tree = Tree::of(&child);

        if let (Some(bytes), Some(mut pipe)) = (self.stdin, child.stdin.take()) {
            // On its own thread: git may write before it has read everything.
            std::thread::spawn(move || {
                let _ = pipe.write_all(&bytes);
            });
        }
        let (out_tx, out_rx) = mpsc::channel();
        let (err_tx, err_rx) = mpsc::channel();
        if let Some(pipe) = child.stdout.take() {
            let max = self.max;
            std::thread::spawn(move || {
                let _ = out_tx.send(capped(pipe, max));
            });
        }
        if let Some(pipe) = child.stderr.take() {
            std::thread::spawn(move || {
                let _ = err_tx.send(capped(pipe, MAX_ERR));
            });
        }

        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break s,
                Ok(None) => {}
                Err(e) => return Err(Fail::Io(e.to_string())),
            }
            let run = started.elapsed();
            if run > self.timeout {
                tree.stop();
                let _ = child.kill();
                let _ = child.wait();
                return Err(Fail::Timeout);
            }
            // Most runs end within a few milliseconds: look often at first.
            std::thread::sleep(Duration::from_millis(if run < Duration::from_millis(300) { 2 } else { 20 }));
        };
        // The process is gone; what it wrote is in the pipes. A helper that kept a pipe open does
        // not hold the answer back for long.
        let (stdout, cut) = out_rx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
        let (stderr, _) = err_rx.recv_timeout(Duration::from_millis(500)).unwrap_or_default();
        Ok(Out { code: status.code().unwrap_or(-1), stdout, stderr: String::from_utf8_lossy(&stderr).into_owned(), cut })
    }
}

/// A run's processes, git's children included (a Windows job), to stop together. Nothing is
/// stopped when the run ends well: what git leaves running on purpose (`gc --auto`) goes on.
struct Tree(#[cfg(windows)] Option<windows::Win32::Foundation::HANDLE>);

impl Tree {
    #[cfg(windows)]
    fn of(child: &std::process::Child) -> Tree {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW};
        // SAFETY: a job of its own, unnamed; the child's handle is valid while `child` lives.
        let job = unsafe { CreateJobObjectW(None, None) }.ok();
        let Some(job) = job else { return Tree(None) };
        // SAFETY: both handles are valid here.
        if unsafe { AssignProcessToJobObject(job, HANDLE(child.as_raw_handle())) }.is_err() {
            // SAFETY: the job was made above and is not used again.
            let _ = unsafe { windows::Win32::Foundation::CloseHandle(job) };
            return Tree(None);
        }
        Tree(Some(job))
    }

    #[cfg(not(windows))]
    fn of(_: &std::process::Child) -> Tree {
        Tree()
    }

    fn stop(&self) {
        #[cfg(windows)]
        if let Some(job) = self.0 {
            // SAFETY: the job handle is ours until Drop.
            let _ = unsafe { windows::Win32::System::JobObjects::TerminateJobObject(job, 1) };
        }
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(job) = self.0.take() {
            // SAFETY: closed once; with no kill-on-close limit, the processes go on.
            let _ = unsafe { windows::Win32::Foundation::CloseHandle(job) };
        }
    }
}

/// The commands that can print a diff: run with no external diff tool and no text converter, so
/// a folder's config names no program they run (the module's note).
const DIFFS: &[&str] = &["diff", "show", "log", "diff-tree", "diff-index", "diff-files", "format-patch", "range-diff"];

/// `args` with `--no-ext-diff --no-textconv` after the command when it is one of `DIFFS` (and the
/// stash's `show`).
fn guarded(args: &[OsString]) -> Vec<OsString> {
    let at = match args.first().and_then(|a| a.to_str()) {
        Some(c) if DIFFS.contains(&c) => 1,
        Some("stash") if args.get(1).and_then(|a| a.to_str()) == Some("show") => 2,
        _ => return args.to_vec(),
    };
    let mut out = args[..at].to_vec();
    out.extend(["--no-ext-diff", "--no-textconv"].map(OsString::from));
    out.extend_from_slice(&args[at..]);
    out
}

/// Reads `pipe` to its end, keeping the first `max` bytes: the rest is read and dropped, so the
/// writer never waits on a full pipe.
fn capped(mut pipe: impl Read, max: usize) -> (Vec<u8>, bool) {
    let mut kept = Vec::new();
    let mut cut = false;
    let mut buf = [0u8; 64 << 10];
    loop {
        match pipe.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = max.saturating_sub(kept.len());
                kept.extend_from_slice(&buf[..n.min(room)]);
                cut |= n > room;
            }
        }
    }
    (kept, cut)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_that_prints_a_diff_runs_no_program_a_folder_names() {
        let g = |a: &[&str]| guarded(&a.iter().map(OsString::from).collect::<Vec<_>>()).into_iter().map(|a| a.into_string().unwrap()).collect::<Vec<_>>();
        assert_eq!(g(&["diff", "--cached", "--", "a"]), ["diff", "--no-ext-diff", "--no-textconv", "--cached", "--", "a"]);
        assert_eq!(g(&["show", "-s", "HEAD"]), ["show", "--no-ext-diff", "--no-textconv", "-s", "HEAD"]);
        assert_eq!(g(&["stash", "show", "-p"]), ["stash", "show", "--no-ext-diff", "--no-textconv", "-p"]);
        assert_eq!(g(&["status", "-z"]), ["status", "-z"]);
        assert_eq!(g(&["stash", "push"]), ["stash", "push"]);
    }

    #[test]
    fn a_long_answer_is_cut_at_the_size_asked_for_and_read_to_its_end() {
        let data = vec![b'x'; 200_000];
        let (kept, cut) = capped(&data[..], 1000);
        assert_eq!(kept.len(), 1000);
        assert!(cut);
        let (kept, cut) = capped(&data[..], 200_000);
        assert_eq!(kept.len(), 200_000);
        assert!(!cut);
    }

    #[test]
    fn a_failure_is_told_in_gits_own_words_without_the_hints() {
        let out = Out { code: 1, stderr: "hint: use --force\nerror: pathspec 'x' did not match\nwarning: LF will be replaced\nfatal: no such branch\n".into(), ..Default::default() };
        assert_eq!(out.why(), "pathspec 'x' did not match\nno such branch");
        let quiet = Out { code: 1, stdout: b"nothing to commit, working tree clean\n".to_vec(), ..Default::default() };
        assert_eq!(quiet.why(), "nothing to commit, working tree clean");
        assert_eq!(Out { code: 128, ..Default::default() }.why(), "git ended with code 128");
    }
}
