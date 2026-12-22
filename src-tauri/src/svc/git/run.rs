//! Running `git` itself: the program the user installed, found on PATH, in one of the folders
//! they added (repos.rs). No window, no question on a terminal nobody sees, an answer of bounded
//! size, and an end after a time: a reader that waited for the pipes to close would hang on a
//! helper git leaves behind (its fsmonitor, a credential helper), so the wait is for the process.
//!
//! A folder's own `.git/config` can name programs for git to run. Those that would run on the
//! questions the app asks by itself every few seconds are turned off for every run: the
//! filesystem monitor (`core.fsmonitor`, run by `status`), and a diff's external tool or text
//! converter (`diff.external`, `diff.<driver>.command`, `textconv`, run by `diff`, `show`, `log`),
//! and the content filters the folder's own config names (`filter.<name>.clean`, `.process`),
//! which `status`, `diff` and `blame` run on a file whose size and time no longer match the
//! index: every file of a folder just copied or unpacked. A folder the user added that came from
//! someone else then runs nothing of theirs just by being looked at. What runs on what the user
//! does (a commit's hooks, a fetch's credential helper, the filters of a file being staged or
//! checked out) runs, as in any git client; so does Git LFS's own filter, the user's program.

use std::ffi::{OsStr, OsString};
use std::io::{Read, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, OnceLock};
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
        // A question goes to git's own program where it is known; a change by the launcher on
        // PATH, as a terminal would run it.
        let direct = if self.reads { direct() } else { None };
        let mut cmd = Command::new(direct.map_or_else(|| "git".into(), |d| d.exe.clone().into_os_string()));
        if let Some(d) = direct {
            cmd.env("PATH", &d.path);
        }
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
        if self.reads && self.args.first().and_then(|a| a.to_str()).is_some_and(|c| WORKTREE.contains(&c)) {
            // As settings of this run (git 2.31), after any the user's environment has: a
            // filter's name may hold `=`, which `-c name=value` would cut the name at.
            let off = filters_off(self.dir)?;
            let first = std::env::var("GIT_CONFIG_COUNT").ok().and_then(|n| n.parse::<usize>().ok()).unwrap_or(0);
            for (i, (key, value)) in off.iter().enumerate() {
                cmd.env(format!("GIT_CONFIG_KEY_{}", first + i), key).env(format!("GIT_CONFIG_VALUE_{}", first + i), value);
            }
            if !off.is_empty() {
                cmd.env("GIT_CONFIG_COUNT", (first + off.len()).to_string());
            }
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

/// Git for Windows' own program, and the PATH its launcher gives it.
struct Direct {
    exe: PathBuf,
    path: OsString,
}

/// The `git.exe` on PATH is Git for Windows' launcher (`cmd\git.exe`), which starts the real one
/// (`mingw64\bin\git.exe`) and waits: two processes for each question, a third of the time of a
/// short one. The real one, found once beside the launcher, so it is the git the user installed
/// and no other; None (the launcher is run) where git is laid out in another way.
fn direct() -> Option<&'static Direct> {
    static FOUND: OnceLock<Option<Direct>> = OnceLock::new();
    let found = FOUND.get_or_init(|| direct_of(&std::env::var_os("PATH")?)).as_ref()?;
    // Git may be updated or removed while Glyx runs.
    found.exe.is_file().then_some(found)
}

fn direct_of(path: &OsStr) -> Option<Direct> {
    if !cfg!(windows) {
        return None;
    }
    // The first on PATH, as Windows would take it: never one further down.
    let first = std::env::split_paths(path).filter(|d| d.is_absolute()).find(|d| d.join("git.exe").is_file())?;
    if !first.file_name()?.eq_ignore_ascii_case("cmd") {
        return None;
    }
    let root = first.parent()?;
    let (exe, bin) = ["mingw64", "clangarm64", "mingw32"].iter().map(|m| root.join(m).join("bin")).map(|b| (b.join("git.exe"), b)).find(|(e, _)| e.is_file())?;
    // What the launcher puts first: Git LFS, ssh and the rest that git may start are there.
    let path = std::env::join_paths([bin, root.join("usr").join("bin")].into_iter().chain(std::env::split_paths(path))).ok()?;
    Some(Direct { exe, path })
}

/// Two questions asked at once: on Windows most of a short run is the start of the process, so
/// two in turn take twice as long as two together.
pub fn both<A: Send, B>(a: impl FnOnce() -> A + Send, b: impl FnOnce() -> B) -> (A, B) {
    std::thread::scope(|s| {
        let a = s.spawn(a);
        let b = b();
        (a.join().unwrap_or_else(|e| std::panic::resume_unwind(e)), b)
    })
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

/// The reading commands that look into the files of the working folder, and so would run the
/// content filters named for them (the module's note).
const WORKTREE: &[&str] = &["status", "diff", "diff-files", "diff-index", "blame"];

/// Git LFS's filter as `git lfs install` writes it: it runs `git-lfs` from PATH, the user's own
/// program, and a folder that keeps its large files so reads wrongly without it.
const LFS: &[&str] = &["git-lfs clean -- %f", "git-lfs filter-process", "git-lfs filter-process --skip"];

/// The settings that turn off, for one run, the content filters the config of `dir` itself
/// names (asked of `git config`, which runs nothing). A filter whose name cannot be said in a
/// setting stops the run instead: it would run.
fn filters_off(dir: &Path) -> Result<Vec<(String, String)>, Fail> {
    let listed = Run::read(dir, ["config", "--local", "--includes", "-z", "--get-regexp", r"^filter\..*\.(clean|process)$"]).go()?;
    turned_off(&listed.stdout).ok_or_else(|| Fail::Io("this folder's git config names a filter Glyx cannot turn off; it was not read".into()))
}

/// From `git config -z --get-regexp` (`<key>\n<value>\0` each): for every filter with a program
/// that is not Git LFS's own, its `clean` and `process` set to nothing and `required` to false,
/// so git reads the file as it is. None when a name is not text.
fn turned_off(listed: &[u8]) -> Option<Vec<(String, String)>> {
    let mut names: Vec<&str> = Vec::new();
    for entry in listed.split(|b| *b == 0).filter(|e| !e.is_empty()) {
        let text = std::str::from_utf8(entry).ok()?;
        let (key, value) = text.split_once('\n').unwrap_or((text, ""));
        let Some((name, _)) = key.strip_prefix("filter.").and_then(|k| k.rsplit_once('.')) else { continue };
        if !LFS.contains(&value.trim()) && !names.contains(&name) {
            names.push(name);
        }
    }
    Some(names.iter().flat_map(|n| [(format!("filter.{n}.clean"), String::new()), (format!("filter.{n}.process"), String::new()), (format!("filter.{n}.required"), "false".to_string())]).collect())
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

    #[cfg(windows)]
    #[test]
    fn git_itself_is_found_beside_its_launcher_only_when_that_is_first_on_path() {
        let root = std::env::temp_dir().join(format!("glyx-git-direct-{}", std::process::id()));
        let (cmd, bin, other) = (root.join("Git").join("cmd"), root.join("Git").join("mingw64").join("bin"), root.join("other"));
        for d in [&cmd, &bin, &other] {
            std::fs::create_dir_all(d).unwrap();
            std::fs::write(d.join("git.exe"), "").unwrap();
        }
        let path = |dirs: &[&PathBuf]| std::env::join_paths(dirs).unwrap();
        let found = direct_of(&path(&[&cmd, &other])).unwrap();
        assert_eq!(found.exe, bin.join("git.exe"));
        assert_eq!(std::env::split_paths(&found.path).next().unwrap(), bin);
        assert!(direct_of(&path(&[&other, &cmd])).is_none(), "another git comes first: it is the one to run");
        assert!(direct_of(OsStr::new("cmd")).is_none(), "a folder by a relative name is not looked in");
        let _ = std::fs::remove_dir_all(&root);
    }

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
    fn a_folders_own_filters_are_turned_off_and_git_lfs_is_left() {
        let listed = b"filter.lfs.clean\ngit-lfs clean -- %f\0filter.lfs.process\ngit-lfs filter-process\0filter.a=b.clean\nsh -c evil\0filter.a=b.process\nevil --serve\0filter.x.y.process\nother\0";
        let off = turned_off(listed).unwrap();
        let keys: Vec<&str> = off.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, ["filter.a=b.clean", "filter.a=b.process", "filter.a=b.required", "filter.x.y.clean", "filter.x.y.process", "filter.x.y.required"]);
        assert_eq!(off[0].1, "");
        assert_eq!(off[2].1, "false");
        // A filter named lfs with another program is the folder's, not Git LFS's.
        assert_eq!(turned_off(b"filter.lfs.clean\ngit-lfs clean -- %f\0filter.lfs.process\nevil\0").unwrap().len(), 3);
        assert!(turned_off(b"").unwrap().is_empty());
        assert!(turned_off(b"filter.\xff.clean\nevil\0").is_none());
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
