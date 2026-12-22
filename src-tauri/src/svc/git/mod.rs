//! Git for the Git app that comes with Glyx (docs/git-app.md, host.git, bridge/git.rs): the
//! changes of a working folder, staging, commits, branches, history, comparing, stashes, and
//! fetch, pull and push, each one a run of the `git` the user installed (run.rs).
//!
//! A page never writes git's arguments. It names one of the things below and gives it values
//! (paths inside the repository, a branch, a commit, a message); every value is checked
//! (parse.rs `rel_path`, `rev`, `branch_name`) and placed where git reads it as a value: paths
//! after `--` or on stdin, taken literally (`Run::literal`), a message on stdin. And it
//! never names a folder: only the repositories the user added (repos.rs).

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{json, Value};

pub mod parse;
pub mod repos;
pub mod run;

use run::{both, Fail, Out, Run};

/// Files a status lists; a folder of build output that nobody ignored has more.
const MAX_FILES: usize = 3000;
/// A diff a page draws: beyond this it says the file is too large to show.
const MAX_DIFF: usize = 2 << 20;
const MAX_PATCH: usize = 8 << 20;
const MAX_LOG: u64 = 500;
/// Lines a blame gives a page.
const MAX_BLAME: usize = 20_000;
const MAX_MESSAGE: usize = 64 << 10;

/// Why a thing was not done.
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// What the page gave is not what the thing takes.
    Bad(String),
    /// Git was not run, or not to its end.
    Run(Fail),
    /// Git said no, in its own words.
    Git(String),
}

impl From<Fail> for Error {
    fn from(f: Fail) -> Self {
        Error::Run(f)
    }
}

type Res<T = Value> = Result<T, Error>;

fn bad(e: String) -> Error {
    Error::Bad(e)
}

/// `out` when git ended well; else its words.
fn need(out: Out) -> Res<Out> {
    if out.ok() { Ok(out) } else { Err(Error::Git(out.why())) }
}

fn os<const N: usize>(args: [&str; N]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

fn text_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn flag(args: &Value, key: &str) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// A revision the page must give.
fn rev_arg<'a>(args: &'a Value, key: &str) -> Res<&'a str> {
    let r = text_arg(args, key).ok_or_else(|| Error::Bad(format!("{key}: a commit or a branch")))?;
    parse::rev(r).map_err(bad)
}

fn opt_rev<'a>(args: &'a Value, key: &str) -> Res<Option<&'a str>> {
    text_arg(args, key).map(|r| parse::rev(r).map_err(bad)).transpose()
}

/// The paths of `args[key]`, each inside the repository.
fn paths_arg(args: &Value, key: &str) -> Res<Vec<String>> {
    let Some(v) = args.get(key).filter(|v| !v.is_null()) else { return Ok(Vec::new()) };
    let list = v.as_array().ok_or_else(|| Error::Bad(format!("{key}: a list of paths")))?;
    list.iter().map(|p| p.as_str().ok_or_else(|| Error::Bad(format!("{key}: a list of paths"))).and_then(|p| parse::rel_path(p).map(str::to_string).map_err(bad))).collect()
}

/// Paths for `--pathspec-from-file=- --pathspec-file-nul`: any number of them, whatever the
/// length of a command line.
fn on_stdin(paths: &[String]) -> Vec<u8> {
    let mut bytes = Vec::new();
    for p in paths {
        bytes.extend_from_slice(p.as_bytes());
        bytes.push(0);
    }
    bytes
}

const FROM_STDIN: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/// One change to a repository at a time: two would meet at the index's lock.
fn writing(dir: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).entry(dir.to_path_buf()).or_default().clone()
}

/// Runs a change to the repository, after the one under way.
fn change(dir: &Path, run: Run<'_>) -> Res<Out> {
    let lock = writing(dir);
    let _one = lock.lock().unwrap_or_else(|e| e.into_inner());
    need(run.go()?)
}

/// The version of the git that would run, such as `2.52.0.windows.1`; none when there is no git.
pub fn version() -> Option<String> {
    let out = Run::read(&std::env::temp_dir(), ["--version"]).go().ok()?;
    out.ok().then(|| out.text().trim().trim_start_matches("git version ").to_string())
}

/// The top folder of the repository `dir` is in, as git says it; an error when it is in none.
pub fn top_of(dir: &Path) -> Res<PathBuf> {
    let out = need(Run::read(dir, ["rev-parse", "--show-toplevel"]).go()?)?;
    let top = out.text().trim().to_string();
    if top.is_empty() {
        return Err(Error::Git("this folder has no working tree (a bare repository)".into()));
    }
    // Git says `S:/repos/Glyx`; Windows shows and opens `S:\repos\Glyx`.
    Ok(PathBuf::from(if cfg!(windows) { top.replace('/', "\\") } else { top }))
}

/// Where git keeps this working folder's own state: `.git`, or the folder a `.git` file names (a
/// worktree, a submodule).
fn git_dir(dir: &Path) -> Option<PathBuf> {
    let dot = dir.join(".git");
    if dot.is_dir() {
        return Some(dot);
    }
    let text = std::fs::read_to_string(&dot).ok()?;
    let named = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim();
    let p = PathBuf::from(named);
    Some(if p.is_absolute() { p } else { dir.join(p) })
}

/// What is under way and waits for the user: `merge`, `rebase`, `cherry-pick`, `revert`.
fn doing(dir: &Path) -> Option<&'static str> {
    let g = git_dir(dir)?;
    if g.join("rebase-merge").is_dir() || g.join("rebase-apply").is_dir() {
        Some("rebase")
    } else if g.join("MERGE_HEAD").is_file() {
        Some("merge")
    } else if g.join("CHERRY_PICK_HEAD").is_file() {
        Some("cherry-pick")
    } else if g.join("REVERT_HEAD").is_file() {
        Some("revert")
    } else {
        None
    }
}

fn has_head(dir: &Path) -> bool {
    Run::read(dir, ["rev-parse", "--verify", "-q", "HEAD"]).go().is_ok_and(|o| o.ok())
}

/// The branch, how far it is from its upstream, and every file that is not as HEAD has it.
pub fn status(dir: &Path) -> Res {
    let out = need(Run::read(dir, ["status", "--porcelain=v2", "--branch", "--show-stash", "-z", "--untracked-files=all"]).go()?)?;
    let mut v = serde_json::to_value(parse::status(&out.stdout, MAX_FILES)).unwrap_or_default();
    v["doing"] = json!(doing(dir));
    v["stamp"] = json!(stamp(dir, &v));
    Ok(v)
}

/// Files looked at for `stamp`.
const MAX_STAMP: usize = 500;

/// What the changed files and the index are now (their sizes and times), as one short text: a file
/// edited again has the same status and another stamp, so a page that polls the status knows when
/// a diff it shows is old, and asks for it then only.
fn stamp(dir: &Path, status: &Value) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    let mut look = |p: &Path| {
        let m = std::fs::symlink_metadata(p).ok();
        m.as_ref().map(std::fs::Metadata::len).hash(&mut h);
        m.and_then(|m| m.modified().ok()).hash(&mut h);
    };
    if let Some(g) = git_dir(dir) {
        look(&g.join("index"));
    }
    for f in status["files"].as_array().into_iter().flatten().take(MAX_STAMP) {
        if let Some(p) = f["path"].as_str() {
            look(&dir.join(p));
        }
    }
    format!("{:016x}", h.finish())
}

/// The patch of one file (or of a rename's two): `{ of, paths, commit?, base?, head?, mergeBase?,
/// context?, ignoreSpace? }`, `of` one of `work` (changed and not staged), `index` (staged),
/// `untracked` (a new file, whole), `commit` (what a commit did, against its first parent) and
/// `range` (`base` against `head`, or against the working folder with no `head`).
pub fn diff(dir: &Path, args: &Value) -> Res {
    let paths = paths_arg(args, "paths")?;
    let context = args.get("context").and_then(Value::as_u64).unwrap_or(3).min(100_000);
    let mut a: Vec<OsString> = Vec::new();
    // The prefixes `apply` reads a patch by (`-p1`), whatever the user's `diff.noprefix` or
    // `diff.mnemonicPrefix` says: a page cuts hunks out of this text to stage or discard them, and
    // without `a/` and `b/` a hunk of `src/a.js` would be applied to an `a.js` at the top.
    let mut flags = os(["--no-ext-diff", "--no-color", "-M", "--src-prefix=a/", "--dst-prefix=b/"]);
    flags.push(format!("-U{context}").into());
    if flag(args, "ignoreSpace") {
        flags.push("-w".into());
    }
    let of = text_arg(args, "of").unwrap_or("work");
    match of {
        "work" => a.push("diff".into()),
        "index" => a.extend(os(["diff", "--cached"])),
        "untracked" => {
            let [one] = paths.as_slice() else { return Err(Error::Bad("paths: the one new file".into())) };
            a.extend(os(["diff", "--no-index"]));
            a.extend(flags);
            a.extend(os(["--", "/dev/null"]));
            a.push(one.into());
            // Two files that differ: git ends with 1.
            let out = Run::read(dir, a).literal().max(MAX_DIFF).go()?;
            return if out.code == 0 || out.code == 1 { Ok(json!({ "text": out.text(), "cut": out.cut, "exact": exact(&out) })) } else { Err(Error::Git(out.why())) };
        }
        "commit" => {
            a.extend(os(["show", "--format=", "--diff-merges=first-parent"]));
            flags.push(rev_arg(args, "commit")?.into());
        }
        "range" => {
            let base = rev_arg(args, "base")?;
            a.push("diff".into());
            match (opt_rev(args, "head")?, flag(args, "mergeBase")) {
                (Some(head), true) => flags.push(format!("{base}...{head}").into()),
                (Some(head), false) => flags.extend([base.into(), head.into()]),
                (None, true) => flags.extend(["--merge-base".into(), base.into()]),
                (None, false) => flags.push(base.into()),
            }
        }
        other => return Err(Error::Bad(format!("of: work, index, untracked, commit or range (got {other:?})"))),
    }
    a.extend(flags);
    a.push("--".into());
    a.extend(paths.iter().map(OsString::from));
    let out = need(Run::read(dir, a).literal().max(MAX_DIFF).go()?)?;
    Ok(json!({ "text": out.text(), "cut": out.cut, "exact": exact(&out) }))
}

/// The diff's text is its bytes (UTF-8 throughout): a hunk the page builds from it and sends back
/// (`apply`) is then what git printed. A file in another encoding came with its bytes replaced,
/// and a hunk of it staged, unstaged or discarded would write the replacements into the file.
fn exact(out: &Out) -> bool {
    std::str::from_utf8(&out.stdout).is_ok()
}

/// Stages `{ paths }`, or everything with `{ all: true }`: a deleted file is staged as deleted.
pub fn stage(dir: &Path, args: &Value) -> Res {
    let paths = paths_arg(args, "paths")?;
    let run = if flag(args, "all") {
        Run::write(dir, ["add", "-A"])
    } else if paths.is_empty() {
        return Err(Error::Bad("paths: the files to stage, or all: true".into()));
    } else {
        Run::write(dir, ["add", "-A", FROM_STDIN[0], FROM_STDIN[1]]).literal().stdin(on_stdin(&paths))
    };
    change(dir, run)?;
    Ok(json!(true))
}

/// Takes `{ paths }` (or everything, `{ all: true }`) out of what is staged; the files stay as
/// they are.
pub fn unstage(dir: &Path, args: &Value) -> Res {
    let paths = paths_arg(args, "paths")?;
    let all = flag(args, "all");
    if !all && paths.is_empty() {
        return Err(Error::Bad("paths: the files to unstage, or all: true".into()));
    }
    // Before the first commit there is no HEAD to reset to.
    let run = match (has_head(dir), all) {
        (true, true) => Run::write(dir, ["reset", "-q"]),
        (true, false) => Run::write(dir, ["reset", "-q", FROM_STDIN[0], FROM_STDIN[1]]).literal().stdin(on_stdin(&paths)),
        (false, true) => Run::write(dir, ["rm", "--cached", "-r", "-q", "--", "."]),
        (false, false) => Run::write(dir, ["rm", "--cached", "-r", "-q", FROM_STDIN[0], FROM_STDIN[1]]).literal().stdin(on_stdin(&paths)),
    };
    change(dir, run)?;
    Ok(json!(true))
}

/// `{ paths }` from now on ignored: a line each at the end of the top `.gitignore` (made when
/// there is none; `/` before it, so it names that file and no other of that name; a leading `#`
/// or `!` and trailing spaces escaped), and those git tracked taken out of it (`rm --cached`):
/// the files stay in the folder, and the next commit says they are gone.
pub fn ignore(dir: &Path, args: &Value) -> Res {
    let paths = paths_arg(args, "paths")?;
    if paths.is_empty() {
        return Err(Error::Bad("paths: the files to ignore".into()));
    }
    let lock = writing(dir);
    let _one = lock.lock().unwrap_or_else(|e| e.into_inner());
    let file = dir.join(".gitignore");
    // A link would have the lines written wherever it points, outside the repository.
    if std::fs::symlink_metadata(&file).is_ok_and(|m| !m.file_type().is_file()) {
        return Err(Error::Bad(".gitignore is not a file (a link or a folder): add the lines yourself".into()));
    }
    let mut text = std::fs::read_to_string(&file).unwrap_or_default();
    let have: std::collections::HashSet<String> = text.lines().map(|l| l.trim_end().to_string()).collect();
    let crlf = text.contains("\r\n");
    let nl = if crlf { "\r\n" } else { "\n" };
    if !text.is_empty() && !text.ends_with('\n') {
        text.push_str(nl);
    }
    for p in &paths {
        let p = p.replace('\\', "/");
        let mut line = String::from("/");
        for (i, c) in p.chars().enumerate() {
            if (i == 0 && (c == '#' || c == '!')) || matches!(c, '*' | '?' | '[' | '\\') {
                line.push('\\');
            }
            line.push(c);
        }
        let n = line.trim_end_matches(' ').len();
        if n < line.len() {
            line = format!("{}{}", &line[..n], "\\ ".repeat(line.len() - n));
        }
        if !have.contains(&line) {
            text.push_str(&line);
            text.push_str(nl);
        }
    }
    std::fs::write(&file, text).map_err(|e| Error::Git(e.to_string()))?;
    need(Run::write(dir, ["rm", "--cached", "-r", "-q", "--ignore-unmatch", FROM_STDIN[0], FROM_STDIN[1]]).literal().stdin(on_stdin(&paths)).go()?)?;
    Ok(json!(true))
}

/// Throws away what is changed and not staged in `{ paths }` (each goes back to what is staged,
/// or to HEAD), and deletes the new files of `{ untracked }`. Not undone: the page asks first.
pub fn discard(dir: &Path, args: &Value) -> Res {
    let paths = paths_arg(args, "paths")?;
    let untracked = paths_arg(args, "untracked")?;
    if paths.is_empty() && untracked.is_empty() {
        return Err(Error::Bad("paths or untracked: the files to discard".into()));
    }
    if !paths.is_empty() {
        change(dir, Run::write(dir, ["restore", "--worktree", FROM_STDIN[0], FROM_STDIN[1]]).literal().stdin(on_stdin(&paths)))?;
    }
    // A folder (a repository inside this one, one git shows whole): `clean -f` leaves it and says
    // nothing, and the row would stay with no word why.
    if let Some(d) = untracked.iter().find(|p| p.ends_with('/')) {
        return Err(Error::Git(format!("{d} is a folder (a repository of its own, or one git shows whole): delete it in Explorer")));
    }
    // `git clean` takes its paths as arguments only: a few at a time, under a command line's length.
    let mut batch: Vec<OsString> = Vec::new();
    let mut len = 0;
    for (i, p) in untracked.iter().enumerate() {
        batch.push(p.into());
        len += p.len() + 3;
        if len > 12_000 || i + 1 == untracked.len() {
            let mut a = os(["clean", "-f", "-q", "--"]);
            a.append(&mut batch);
            change(dir, Run::write(dir, a).literal())?;
            len = 0;
        }
    }
    Ok(json!(true))
}

/// Applies `{ patch }` (one hunk of a file, as the page cut it from a diff) to what is staged
/// (`to: "index"`) or to the file itself (`to: "work"`), backwards with `{ reverse: true }`: a
/// hunk staged, unstaged or discarded on its own.
pub fn apply(dir: &Path, args: &Value) -> Res {
    let patch = text_arg(args, "patch").ok_or_else(|| Error::Bad("patch: a patch".into()))?;
    if patch.len() > MAX_PATCH {
        return Err(Error::Bad("patch: too large".into()));
    }
    let mut a = os(["apply", "--whitespace=nowarn"]);
    match text_arg(args, "to").unwrap_or("index") {
        "index" => a.push("--cached".into()),
        "work" => {}
        other => return Err(Error::Bad(format!("to: index or work (got {other:?})"))),
    }
    if flag(args, "reverse") {
        a.push("-R".into());
    }
    a.push("-".into());
    change(dir, Run::write(dir, a).stdin(patch.as_bytes().to_vec()))?;
    Ok(json!(true))
}

/// Commits what is staged with `{ message }`; `{ amend: true }` replaces the last commit (with
/// its own message when none is given). `{ id }`, the new commit.
pub fn commit(dir: &Path, args: &Value) -> Res {
    let message = args.get("message").and_then(Value::as_str).unwrap_or("").trim();
    let amend = flag(args, "amend");
    if message.len() > MAX_MESSAGE {
        return Err(Error::Bad("message: too long".into()));
    }
    let run = match (message.is_empty(), amend) {
        (true, false) => return Err(Error::Bad("message: what the commit does".into())),
        (true, true) => Run::write(dir, ["commit", "--amend", "--no-edit"]),
        (false, true) => Run::write(dir, ["commit", "--amend", "-F", "-"]).stdin(message.as_bytes().to_vec()),
        (false, false) => Run::write(dir, ["commit", "-F", "-"]).stdin(message.as_bytes().to_vec()),
    };
    change(dir, run)?;
    let id = Run::read(dir, ["rev-parse", "--short", "HEAD"]).go().map(|o| o.text().trim().to_string()).unwrap_or_default();
    Ok(json!({ "id": id }))
}

fn remotes(dir: &Path) -> Vec<String> {
    Run::read(dir, ["remote"]).go().map(|o| o.text().lines().map(str::to_string).filter(|l| !l.is_empty()).collect()).unwrap_or_default()
}

/// Who wrote the commits, for the author field to suggest: `{ all? }` (every branch; else HEAD's).
/// `{ authors: [{ name, email, commits }] }`, the most commits first, 500 at most.
pub fn authors(dir: &Path, args: &Value) -> Res {
    if !has_head(dir) {
        return Ok(json!({ "authors": [] }));
    }
    let what = if flag(args, "all") { "--all" } else { "HEAD" };
    let out = need(Run::read(dir, ["shortlog", "-sne", what, "--"]).go()?)?;
    let mut list: Vec<Value> = out
        .text()
        .lines()
        .filter_map(|line| {
            let (n, who) = line.trim_start().split_once('\t')?;
            let (name, email) = who.rsplit_once(" <").map_or((who, ""), |(n, e)| (n, e.trim_end_matches('>')));
            Some(json!({ "name": name.trim(), "email": email, "commits": n.trim().parse::<u64>().unwrap_or(0) }))
        })
        .collect();
    list.truncate(500);
    Ok(json!({ "authors": list }))
}

/// Every branch here and on the remotes: its full name, its commit, and for a remote's HEAD the
/// branch it stands for.
struct Refs(Vec<(String, String, String)>);

impl Refs {
    fn read(dir: &Path) -> Res<Refs> {
        let out = need(Run::read(dir, ["for-each-ref", "--format=%(refname)%1f%(objectname)%1f%(symref)", "refs/heads", "refs/remotes"]).go()?)?;
        let part = |l: &str| {
            let mut f = l.split('\x1f').map(str::to_string);
            Some((f.next()?, f.next()?, f.next().unwrap_or_default()))
        };
        Ok(Refs(out.text().lines().filter_map(part).collect()))
    }

    fn full(&self, name: &str) -> Option<&(String, String, String)> {
        self.0.iter().find(|r| r.0 == name)
    }

    /// The commit of branch `name`, here or on a remote.
    fn commit(&self, name: &str) -> Option<&str> {
        self.full(&format!("refs/heads/{name}")).or_else(|| self.full(&format!("refs/remotes/{name}"))).map(|r| r.1.as_str())
    }
}

/// The branch the repository counts from: the remote's own HEAD (`origin/main`), its branch here
/// when there is one; else `main`, `master`, or the branch checked out.
fn default_branch(dir: &Path, refs: &Refs, remotes: &[String]) -> Option<String> {
    let local = |n: &str| refs.full(&format!("refs/heads/{n}")).is_some();
    let remote = remotes.iter().find(|r| *r == "origin").or(remotes.first()).map_or("origin", String::as_str);
    if let Some(r) = refs.full(&format!("refs/remotes/{remote}/HEAD")).and_then(|r| r.2.strip_prefix("refs/remotes/")) {
        let short = r.strip_prefix(remote).and_then(|r| r.strip_prefix('/')).unwrap_or(r);
        return Some(if local(short) { short } else { r }.to_string());
    }
    for n in ["main", "master"] {
        if local(n) {
            return Some(n.into());
        }
    }
    let o = Run::read(dir, ["branch", "--show-current"]).go().ok()?;
    let cur = o.text().trim().to_string();
    (o.ok() && !cur.is_empty()).then_some(cur)
}

/// Every branch here and on the remotes as a table holds it, as Azure DevOps lists them:
/// `{ base, branches: [{ name, kind, id, author, time, behind, ahead }] }`; `behind` and `ahead`
/// count from `{ base }` (the default branch when left out; null where git cannot count).
pub fn branch_stats(dir: &Path, args: &Value) -> Res {
    let asked = opt_rev(args, "base")?;
    let (refs, names) = both(|| Refs::read(dir), || if asked.is_some() { Vec::new() } else { remotes(dir) });
    let refs = refs?;
    if refs.0.is_empty() {
        return Ok(json!({ "base": null, "branches": [] }));
    }
    let base = match asked {
        Some(b) => Some(b.to_string()),
        None => default_branch(dir, &refs, &names),
    };
    // The base as its commit's hex id: a name goes into a format git reads, and a name may hold
    // `%(…)` (a branch named `x)%(signature)` would make git run the repository's gpg.program).
    let hex = |id: &str| id.len() >= 40 && id.chars().all(|c| c.is_ascii_hexdigit());
    let oid = base.as_deref().and_then(|b| {
        if let Some(id) = refs.commit(b).filter(|id| hex(id)) {
            return Some(id.to_string());
        }
        let o = Run::read(dir, ["rev-parse", "--verify", "-q", "--end-of-options", &format!("{b}^{{commit}}")]).go().ok().filter(Out::ok)?;
        let id = o.text().trim().to_string();
        hex(&id).then_some(id)
    });
    let fmt = |ab: bool| {
        let mut f = String::from("--format=%(refname)%1f%(objectname:short)%1f%(authorname)%1f%(authordate:unix)");
        if let (true, Some(id)) = (ab, &oid) {
            f.push_str(&format!("%1f%(ahead-behind:{id})"));
        }
        f
    };
    // Ahead and behind in one run (git 2.41 and later); without them where that fails.
    let run = |ab: bool| Run::read(dir, ["for-each-ref".to_string(), "--sort=-authordate".into(), fmt(ab), "refs/heads".into(), "refs/remotes".into()]).go();
    let out = match run(true) {
        Ok(o) if o.ok() => o,
        _ => need(run(false)?)?,
    };
    let list: Vec<Value> = out
        .text()
        .lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.split('\x1f').collect();
            let full = *f.first()?;
            let (kind, name) = if let Some(n) = full.strip_prefix("refs/heads/") {
                ("local", n)
            } else {
                ("remote", full.strip_prefix("refs/remotes/")?)
            };
            if kind == "remote" && name.ends_with("/HEAD") {
                return None;
            }
            let (ahead, behind) = f.get(4).and_then(|ab| ab.split_once(' ')).map_or((Value::Null, Value::Null), |(a, b)| (json!(a.parse::<u64>().ok()), json!(b.parse::<u64>().ok())));
            Some(json!({
                "name": name,
                "kind": kind,
                "id": f.get(1).copied().unwrap_or(""),
                "author": f.get(2).copied().unwrap_or(""),
                "time": f.get(3).and_then(|t| t.parse::<i64>().ok()),
                "ahead": ahead,
                "behind": behind,
            }))
        })
        .collect();
    Ok(json!({ "base": base, "branches": list }))
}

/// The branches here and on the remotes, the tags, and the remotes' names: `{ branches, remotes }`,
/// the latest commit first.
pub fn branches(dir: &Path) -> Res {
    let (out, remotes) = both(|| Run::read(dir, ["for-each-ref", "--sort=-committerdate", parse::REF_FORMAT, "refs/heads", "refs/remotes", "refs/tags"]).go(), || remotes(dir));
    Ok(json!({ "branches": parse::refs(&need(out?)?.stdout), "remotes": remotes }))
}

/// Moves the working folder to `{ ref }`: a branch; a remote's branch with `{ track: true }` (a
/// branch of that name is made, following it); a commit or a tag with `{ detach: true }`. Or to a
/// new branch `{ create }`, from `ref` when given.
pub fn checkout(dir: &Path, args: &Value) -> Res {
    let mut a = os(["switch"]);
    if let Some(name) = text_arg(args, "create") {
        a.extend(["-c".into(), parse::branch_name(name).map_err(bad)?.into()]);
        a.extend(tracking(args));
        if let Some(from) = opt_rev(args, "ref")? {
            a.push(from.into());
        }
    } else {
        let r = rev_arg(args, "ref")?;
        if flag(args, "track") {
            a.push("--track".into());
        } else if flag(args, "detach") {
            a.push("--detach".into());
        }
        a.push(r.into());
    }
    change(dir, Run::write(dir, a))?;
    Ok(json!(true))
}

/// A new branch's `{ track }`: true, it tracks the remote branch it starts from (`--track`);
/// false, it does not (`--no-track`); left out, as git is set to.
fn tracking(args: &Value) -> Option<OsString> {
    args.get("track").and_then(Value::as_bool).map(|t| OsString::from(if t { "--track" } else { "--no-track" }))
}

/// `{ do, name }`: `create` (from `{ from }`, without moving to it; `{ track }` as for checkout), `rename` to `{ to }`,
/// `delete` (`{ force: true }` when it holds commits no other branch has), or `deleteRemote` for
/// `<remote>/<branch>`, which asks the remote to delete it.
pub fn branch(dir: &Path, args: &Value) -> Res {
    let name = text_arg(args, "name").ok_or_else(|| Error::Bad("name: a branch".into()))?;
    let run = match text_arg(args, "do") {
        Some("create") => {
            let mut a = os(["branch"]);
            a.extend(tracking(args));
            a.push(parse::branch_name(name).map_err(bad)?.into());
            if let Some(from) = opt_rev(args, "from")? {
                a.push(from.into());
            }
            Run::write(dir, a)
        }
        Some("rename") => {
            let to = text_arg(args, "to").ok_or_else(|| Error::Bad("to: the new name".into()))?;
            Run::write(dir, ["branch", "-m", parse::rev(name).map_err(bad)?, parse::branch_name(to).map_err(bad)?])
        }
        Some("delete") => Run::write(dir, ["branch", if flag(args, "force") { "-D" } else { "-d" }, parse::rev(name).map_err(bad)?]),
        Some("deleteRemote") => {
            let (remote, branch) = parse::rev(name).map_err(bad)?.split_once('/').ok_or_else(|| Error::Bad("name: <remote>/<branch>".into()))?;
            if !remotes(dir).iter().any(|r| r == remote) {
                return Err(Error::Bad(format!("no remote named {remote:?}")));
            }
            // By its full name: a branch may be named `-x` after the remote's `/`, which git
            // read as an option of the push.
            Run::write(dir, ["push", remote, "--delete", format!("refs/heads/{branch}").as_str()]).timeout(run::NETWORK)
        }
        _ => return Err(Error::Bad("do: create, rename, delete or deleteRemote".into())),
    };
    change(dir, run)?;
    Ok(json!(true))
}

/// Something that moves the branch: `{ do }` one of `merge`, `rebase`, `cherry-pick`, `revert`
/// (each with `{ ref }`), `reset` (to `ref`, `{ mode }` soft, mixed or hard), and, while one of
/// them waits for the user, `abort` and `continue`. `{ said }`, git's own summary.
pub fn act(dir: &Path, args: &Value) -> Res {
    let what = text_arg(args, "do").unwrap_or("");
    let a: Vec<OsString> = match what {
        "merge" => vec!["merge".into(), "--no-edit".into(), rev_arg(args, "ref")?.into()],
        "rebase" => vec!["rebase".into(), rev_arg(args, "ref")?.into()],
        "cherry-pick" => vec!["cherry-pick".into(), rev_arg(args, "ref")?.into()],
        "revert" => vec!["revert".into(), "--no-edit".into(), rev_arg(args, "ref")?.into()],
        "reset" => {
            let mode = match text_arg(args, "mode").unwrap_or("mixed") {
                "soft" => "--soft",
                "mixed" => "--mixed",
                "hard" => "--hard",
                other => return Err(Error::Bad(format!("mode: soft, mixed or hard (got {other:?})"))),
            };
            vec!["reset".into(), mode.into(), rev_arg(args, "ref")?.into()]
        }
        "abort" | "continue" => {
            let going = doing(dir).ok_or_else(|| Error::Git("nothing is under way".into()))?;
            match (going, what) {
                // A merge is finished by its commit.
                ("merge", "continue") => os(["commit", "--no-edit"]),
                (going, what) => vec![going.into(), format!("--{what}").into()],
            }
        }
        _ => return Err(Error::Bad("do: merge, rebase, cherry-pick, revert, reset, abort or continue".into())),
    };
    let out = change(dir, Run::write(dir, a))?;
    Ok(json!({ "said": said(&out) }))
}

/// A line or two of what git said on a run that went well.
fn said(out: &Out) -> String {
    let text = if out.stderr.trim().is_empty() { out.text() } else { out.stderr.clone() };
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("hint:") && !l.starts_with("remote:")).collect::<Vec<_>>().into_iter().rev().take(3).rev().collect::<Vec<_>>().join("\n")
}

/// `{ do }`: `fetch` (every remote, pruning branches gone there), `pull` (`{ how }` `merge` or
/// `rebase`, else as the user's git is set), or `push` (the first push of a branch sets its
/// upstream on `origin`; `{ force: true }` is `--force-with-lease`). `{ said }`.
pub fn sync(dir: &Path, args: &Value) -> Res {
    let a: Vec<OsString> = match text_arg(args, "do") {
        Some("fetch") => os(["fetch", "--all", "--prune"]),
        Some("pull") => {
            let mut a = os(["pull", "--no-edit"]);
            match text_arg(args, "how") {
                Some("merge") => a.push("--no-rebase".into()),
                Some("rebase") => a.push("--rebase".into()),
                _ => {}
            }
            a
        }
        Some("push") => {
            let mut a = os(["push"]);
            if flag(args, "force") {
                a.push("--force-with-lease".into());
            }
            let st = parse::status(&need(Run::read(dir, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=no"]).go()?)?.stdout, 0);
            if st.upstream.is_none() {
                let all = remotes(dir);
                let remote = all.iter().find(|r| *r == "origin").or(all.first()).ok_or_else(|| Error::Git("this repository has no remote to push to".into()))?;
                a.extend(["-u".into(), remote.into(), "HEAD".into()]);
            }
            a
        }
        _ => return Err(Error::Bad("do: fetch, pull or push".into())),
    };
    let out = change(dir, Run::write(dir, a).timeout(run::NETWORK))?;
    Ok(json!({ "said": said(&out) }))
}

/// Commits, the latest first: `{ ref?, all?, base?, skip?, limit?, paths?, file?, search?, author?, code?, since?, until? }`. Of `ref`
/// (HEAD when none), of every branch with `all`, or those `ref` has that `base` has not; only
/// those that touched `paths`, or a file whose path holds `file` (any case, part of a name or a
/// folder: the search field's); only those whose message holds `search`. `{ commits, more }`.
pub fn log(dir: &Path, args: &Value) -> Res {
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(100).clamp(1, MAX_LOG);
    let skip = args.get("skip").and_then(Value::as_u64).unwrap_or(0);
    let mut a = os(["log", parse::LOG_FORMAT, "--date-order"]);
    // One more than asked: whether there are more.
    a.push(format!("-n{}", limit + 1).into());
    a.push(format!("--skip={skip}").into());
    // What to look for, each a plain string (never a pattern git reads): in the message, in the
    // author's name or address, and in the changes themselves (`-S`: commits that add or take
    // away that text).
    let search = pattern(args, "search")?;
    let author = pattern(args, "author")?;
    let code = pattern(args, "code")?;
    if search.is_some() || author.is_some() {
        a.extend(["-i".into(), "--fixed-strings".into()]);
    }
    if let Some(s) = search {
        a.push(format!("--grep={s}").into());
    }
    if let Some(s) = author {
        a.push(format!("--author={s}").into());
    }
    if let Some(s) = code {
        a.push(format!("-S{s}").into());
    }
    // A day each, YYYY-MM-DD, both ends kept: from its start, to its end.
    if let Some(d) = day(args, "since")? {
        a.push(format!("--since={d} 00:00:00").into());
    }
    if let Some(d) = day(args, "until")? {
        a.push(format!("--until={d} 23:59:59").into());
    }
    let head = opt_rev(args, "ref")?;
    match (opt_rev(args, "base")?, flag(args, "all")) {
        (Some(base), _) => a.push(format!("{base}..{}", head.unwrap_or("HEAD")).into()),
        (None, true) => a.push("--all".into()),
        (None, false) => a.extend(head.map(OsString::from)),
    }
    a.push("--".into());
    let paths = paths_arg(args, "paths")?;
    let run = match pattern(args, "file")? {
        None => {
            a.extend(paths.iter().map(OsString::from));
            Run::read(dir, a).literal()
        }
        // Part of a path: git's own matching, `*` across folders, any case; the text is the
        // page's with git's wildcards escaped, so it is no pattern of the page's.
        Some(_) if !paths.is_empty() => return Err(Error::Bad("file and paths: one or the other".into())),
        Some(part) => {
            a.push(format!(":(icase)*{}*", part_pathspec(part)).into());
            Run::read(dir, a)
        }
    };
    let out = run.go()?;
    // Before the first commit there is no HEAD to start from: no commits, not an error.
    if !out.ok() && !has_head(dir) {
        return Ok(json!({ "commits": [], "more": false }));
    }
    let mut commits = parse::log(&need(out)?.stdout);
    let more = commits.len() as u64 > limit;
    commits.truncate(limit as usize);
    Ok(json!({ "commits": commits, "more": more }))
}

/// A day as `YYYY-MM-DD`, and nothing else git would read in a date.
fn day<'a>(args: &'a Value, key: &str) -> Res<Option<&'a str>> {
    match text_arg(args, key) {
        None => Ok(None),
        Some(d) if d.len() == 10 && d.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }) => Ok(Some(d)),
        Some(_) => Err(Error::Bad(format!("{key}: a day, as 2026-12-21"))),
    }
}

/// Part of a path as the text of a pathspec: git's wildcards taken as they are, each in a class
/// of its own (`[*]`; a `\` would not do: git for Windows reads it as `/`), and a `\` as `/` (a
/// Windows path typed in). A `]` outside a class is itself already.
fn part_pathspec(part: &str) -> String {
    let mut out = String::with_capacity(part.len() + 8);
    for ch in part.trim_matches(['/', '\\']).chars() {
        match ch {
            '\\' => out.push('/'),
            '*' | '?' | '[' => {
                out.push('[');
                out.push(ch);
                out.push(']');
            }
            _ => out.push(ch),
        }
    }
    out
}

/// A string to look for in a log: one line, 200 characters at most.
fn pattern<'a>(args: &'a Value, key: &str) -> Res<Option<&'a str>> {
    match text_arg(args, key) {
        Some(s) if s.len() > 200 || s.contains(['\0', '\n', '\r']) => Err(Error::Bad(format!("{key}: one line of 200 characters at most"))),
        other => Ok(other),
    }
}

/// One commit whole: `{ commit }`. Who, when, the message, and the files it changed against its
/// first parent.
pub fn show(dir: &Path, args: &Value) -> Res {
    let c = rev_arg(args, "commit")?;
    let (out, files) = both(
        || Run::read(dir, ["show", "-s", parse::SHOW_FORMAT, c, "--"]).go(),
        || Run::read(dir, ["diff-tree", "--root", "--no-commit-id", "-r", "--diff-merges=first-parent", "--raw", "--numstat", "-z", "-M", c, "--"]).go(),
    );
    let shown = parse::shown(&need(out?)?.stdout).ok_or_else(|| Error::Git("git gave no commit".into()))?;
    let files = parse::changes(&need(files?)?.stdout);
    // A stash keeps its new files in a third parent of their own (`stash push -u`): `{ stash:
    // true }` lists them too, as `untracked`, seen as `<commit>^3`. Shown without them, a stash of
    // new files alone looked empty, and was dropped as such.
    let untracked = if flag(args, "stash") && shown.parents.len() >= 3 {
        let third = format!("{c}^3");
        parse::changes(&need(Run::read(dir, ["diff-tree", "--root", "--no-commit-id", "-r", "--raw", "--numstat", "-z", &third, "--"]).go()?)?.stdout)
    } else {
        Vec::new()
    };
    let mut v = serde_json::to_value(shown).unwrap_or_default();
    v["files"] = json!(files);
    v["untracked"] = json!(untracked);
    Ok(v)
}

/// What differs between two lines of work: `{ base, head?, mergeBase? }`. `head` against `base`
/// (the working folder with no `head`); with `mergeBase`, only what `head` did since the two
/// parted, as a pull request shows it. `{ files, ahead, behind }`: the commits `head` has that
/// `base` has not, and the other way.
pub fn compare(dir: &Path, args: &Value) -> Res {
    let base = rev_arg(args, "base")?;
    let head = opt_rev(args, "head")?;
    let mut a = os(["diff", "--raw", "--numstat", "-z", "-M"]);
    match (head, flag(args, "mergeBase")) {
        (Some(head), true) => a.push(format!("{base}...{head}").into()),
        (Some(head), false) => a.extend([base.into(), head.into()]),
        (None, true) => a.extend(["--merge-base".into(), base.into()]),
        (None, false) => a.push(base.into()),
    }
    a.push("--".into());
    let (files, counts) = both(|| Run::read(dir, a).go(), || Run::read(dir, ["rev-list", "--left-right", "--count", &format!("{base}...{}", head.unwrap_or("HEAD")), "--"]).go());
    let files = parse::changes(&need(files?)?.stdout);
    let counts = need(counts?)?.text();
    let mut n = counts.split_whitespace().map(|n| n.parse::<u64>().unwrap_or(0));
    let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
    Ok(json!({ "files": files, "ahead": ahead, "behind": behind }))
}

/// `{ do }`: `list`; `save` (`{ message?, untracked? }`: the changes are put away and the folder
/// is as HEAD has it); `apply`, `pop` or `drop` of `{ index }`.
pub fn stash(dir: &Path, args: &Value) -> Res {
    // The stash by its number, and with `{ oid }` only while that number still names that stash:
    // one pushed meanwhile (from a terminal) moves the numbers, and drop would take another.
    let nth = || -> Res<String> {
        let at = args.get("index").and_then(Value::as_u64).map(|i| format!("stash@{{{i}}}")).ok_or_else(|| Error::Bad("index: a stash's number".into()))?;
        if let Some(oid) = text_arg(args, "oid") {
            let now = Run::read(dir, ["rev-parse", "--verify", "-q", &at]).go()?;
            if now.text().trim() != oid {
                return Err(Error::Git("the stashes changed since they were read; look at them again".into()));
            }
        }
        Ok(at)
    };
    let run = match text_arg(args, "do").unwrap_or("list") {
        "list" => {
            let out = need(Run::read(dir, ["stash", "list", parse::STASH_FORMAT]).go()?)?;
            return Ok(json!({ "stashes": parse::stashes(&out.stdout) }));
        }
        "save" => {
            let mut a = os(["stash", "push"]);
            if flag(args, "untracked") {
                a.push("-u".into());
            }
            if let Some(m) = text_arg(args, "message") {
                a.extend(["-m".into(), m.chars().take(500).collect::<String>().into()]);
            }
            Run::write(dir, a)
        }
        what @ ("apply" | "pop" | "drop") => Run::write(dir, ["stash", what, &nth()?]),
        other => return Err(Error::Bad(format!("do: list, save, apply, pop or drop (got {other:?})"))),
    };
    let out = change(dir, run)?;
    Ok(json!({ "said": said(&out) }))
}

/// `ref:path` for git: a commit's folder or file, both checked apart (a revision has no `:`).
fn at(args: &Value, path: Option<&str>) -> Res<String> {
    let r = opt_rev(args, "ref")?.unwrap_or("HEAD");
    Ok(match path {
        Some(p) => format!("{r}:{}", parse::rel_path(p).map_err(bad)?.replace('\\', "/").trim_end_matches('/')),
        None => format!("{r}:"),
    })
}

/// One folder of a commit, as it was committed: `{ ref?, path? }` (HEAD's top folder with
/// neither). `{ entries, more }`: its folders first, then its files (parse.rs `tree`). Before
/// the first commit, none.
pub fn tree(dir: &Path, args: &Value) -> Res {
    let path = text_arg(args, "path");
    let what = at(args, path)?;
    let out = Run::read(dir, ["ls-tree", "-z", "-l", &what]).go()?;
    if !out.ok() && path.is_none() && matches!(opt_rev(args, "ref")?, None | Some("HEAD")) && !has_head(dir) {
        return Ok(json!({ "entries": [], "more": false }));
    }
    let out = need(out)?;
    let mut entries = parse::tree(&out.stdout);
    let more = entries.len() > MAX_FILES || out.cut;
    entries.truncate(MAX_FILES);
    Ok(json!({ "entries": entries, "more": more }))
}

/// One file of a commit, as it was committed: `{ ref?, path }`. `{ text, size, binary, cut,
/// exact }`: its text (no filter, no textconv: `cat-file blob` gives the bytes git keeps), none
/// for a file that holds a NUL near its start; `cut` past what a page draws; `exact: false` when
/// it is not UTF-8 throughout.
pub fn file(dir: &Path, args: &Value) -> Res {
    if flag(args, "work") {
        return work_read(dir, args);
    }
    let path = text_arg(args, "path").ok_or_else(|| Error::Bad("path: a file of the repository".into()))?;
    let what = at(args, Some(path))?;
    let out = need(Run::read(dir, ["cat-file", "blob", &what]).max(MAX_DIFF).go()?)?;
    // Its size is that of the text, unless it was cut.
    let size = if out.cut { need(Run::read(dir, ["cat-file", "-s", &what]).go()?)?.text().trim().parse::<u64>().unwrap_or(0) } else { out.stdout.len() as u64 };
    let head = &out.stdout[..out.stdout.len().min(8000)];
    if head.contains(&0) {
        return Ok(json!({ "text": null, "size": size, "binary": true, "cut": false, "exact": true }));
    }
    // A cut that fell inside a character is no fault of the file's.
    let exact = match std::str::from_utf8(&out.stdout) {
        Ok(_) => true,
        Err(e) => out.cut && e.error_len().is_none(),
    };
    Ok(json!({ "text": String::from_utf8_lossy(&out.stdout), "size": size, "binary": false, "cut": out.cut, "exact": exact }))
}

/// Who wrote each line of a file, as a commit has it: `{ ref?, path }` (HEAD's). `{ commits: {
/// id: { author, time, summary } }, lines: [[id, text]], cut }`; a text converter is not run.
pub fn blame(dir: &Path, args: &Value) -> Res {
    let path = text_arg(args, "path").ok_or_else(|| Error::Bad("path: a file of the repository".into()))?;
    let path = parse::rel_path(path).map_err(bad)?.replace('\\', "/");
    let r = opt_rev(args, "ref")?.unwrap_or("HEAD");
    let out = need(Run::read(dir, ["blame", "--porcelain", "--no-textconv", r, "--", &path]).literal().max(MAX_PATCH).go()?)?;
    let b = parse::blame(&out.stdout, MAX_BLAME);
    let cut = out.cut || b.lines.len() >= MAX_BLAME;
    Ok(json!({ "commits": b.commits, "lines": b.lines, "cut": cut }))
}

/// What a repository holds, for the list of repositories: `{ branch, branches, remotes, tags,
/// files, size, commits, disk, last, remote }`. Its branch (null when detached); how many
/// branches here and on the remotes, and tags; the files HEAD has and their bytes; the commits
/// HEAD reaches; the bytes of git's own folder (`count-objects`); the latest commit; where
/// `origin` is, without a user or a password. Each part that fails is left out.
pub fn summary(dir: &Path, _args: &Value) -> Res {
    let read = |a: &[&str]| Run::read(dir, a.iter().copied()).go().ok().filter(Out::ok);
    // Three at a time, each lane one question after another. Those about HEAD give nothing before
    // the first commit.
    let ((tree, last), ((refs, count, branch), (disk, url))) = both(
        || (read(&["ls-tree", "-r", "-l", "-z", "HEAD"]), read(&["log", "-1", parse::LOG_FORMAT])),
        || {
            both(
                || (read(&["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]), read(&["rev-list", "--count", "HEAD"]), read(&["symbolic-ref", "-q", "--short", "HEAD"])),
                || {
                    let disk = read(&["count-objects", "-v"]);
                    // Where it is pushed: origin, else its first remote.
                    let names = remotes(dir);
                    let remote = names.iter().find(|r| *r == "origin").or(names.first());
                    (disk, remote.and_then(|r| read(&["remote", "get-url", r.as_str()])))
                },
            )
        },
    );
    let mut v = json!({});
    v["branch"] = json!(branch.map(|o| o.text().trim().to_string()).filter(|b| !b.is_empty()));
    if let Some(o) = refs {
        let t = o.text();
        let n = |p: &str| t.lines().filter(|l| l.starts_with(p) && !l.ends_with("/HEAD")).count();
        v["branches"] = json!(n("refs/heads/"));
        v["remotes"] = json!(n("refs/remotes/"));
        v["tags"] = json!(n("refs/tags/"));
    }
    if let Some(o) = tree {
        let (mut files, mut size) = (0u64, 0u64);
        for rec in o.stdout.split(|b| *b == 0) {
            let rec = String::from_utf8_lossy(rec);
            let Some((meta, _)) = rec.split_once('\t') else { continue };
            let mut f = meta.split_whitespace();
            if f.nth(1) == Some("blob") {
                files += 1;
                size += f.nth(1).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            }
        }
        v["files"] = json!(files);
        v["size"] = json!(size);
        v["more"] = json!(o.cut);
    }
    if let Some(o) = count {
        v["commits"] = json!(o.text().trim().parse::<u64>().unwrap_or(0));
    }
    if let Some(o) = last {
        v["last"] = json!(parse::log(&o.stdout).into_iter().next());
    }
    if let Some(o) = disk {
        let kib: u64 = o.text().lines().filter_map(|l| l.strip_prefix("size: ").or_else(|| l.strip_prefix("size-pack: "))).filter_map(|n| n.trim().parse::<u64>().ok()).sum();
        v["disk"] = json!(kib * 1024);
    }
    if let Some(o) = url {
        v["remote"] = json!(parse::bare_url(&o.text()));
    }
    Ok(v)
}

/// The largest file the page reads or writes in the working folder, as text.
const MAX_EDIT: u64 = 2 << 20;

/// File `{ path }` of the working folder, where the page may read and write it: inside the
/// repository once links are followed (a folder linked from elsewhere is not), never in git's
/// own folder, an existing regular file (not a link).
pub fn work_file(dir: &Path, args: &Value) -> Res<PathBuf> {
    let rel = text_arg(args, "path").ok_or_else(|| Error::Bad("path: a file of the repository".into()))?;
    let rel = parse::rel_path(rel).map_err(bad)?;
    if rel.split(['/', '\\']).any(|part| part.eq_ignore_ascii_case(".git")) {
        return Err(Error::Bad("a file of git's own folder is not the page's".into()));
    }
    // On Windows `a.txt:x` is a hidden stream of a.txt, not a file of the working folder.
    if rel.contains(':') {
        return Err(Error::Bad(format!("{rel} is not a file of the working folder")));
    }
    let place = dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    let meta = std::fs::symlink_metadata(&place).map_err(|_| Error::Git(format!("{rel} is not in the working folder")))?;
    if !meta.file_type().is_file() {
        return Err(Error::Bad(format!("{rel} is not a file (a folder or a link)")));
    }
    let top = std::fs::canonicalize(dir).map_err(|e| Error::Git(e.to_string()))?;
    let real = std::fs::canonicalize(&place).map_err(|e| Error::Git(e.to_string()))?;
    if !real.starts_with(&top) {
        return Err(Error::Bad(format!("{rel} is outside the repository")));
    }
    Ok(place)
}

/// How a text file's lines end and whether it starts with a byte order mark: kept on a write.
fn shape(bytes: &[u8]) -> (bool, bool) {
    let bom = bytes.starts_with(&[0xEF, 0xBB, 0xBF]);
    let lf = bytes.iter().filter(|b| **b == b'\n').count();
    let crlf = bytes.windows(2).filter(|w| w == b"\r\n").count();
    (bom, lf > 0 && crlf * 2 > lf)
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8000)].contains(&0)
}

/// `git.file` with `{ work: true }`: the file as the working folder has it now, to edit. `{ text,
/// size, binary, crlf, bom, exact }`; `text` with `\n` lines and no mark, as the page edits it.
fn work_read(dir: &Path, args: &Value) -> Res {
    let place = work_file(dir, args)?;
    let size = std::fs::metadata(&place).map(|m| m.len()).unwrap_or(0);
    if size > MAX_EDIT {
        return Err(Error::Bad(format!("the file is larger than {} MB, too large to edit here", MAX_EDIT >> 20)));
    }
    let bytes = std::fs::read(&place).map_err(|e| Error::Git(e.to_string()))?;
    if is_binary(&bytes) {
        return Ok(json!({ "text": null, "size": size, "binary": true }));
    }
    let (bom, crlf) = shape(&bytes);
    let body = if bom { &bytes[3..] } else { &bytes[..] };
    let exact = std::str::from_utf8(body).is_ok();
    let text = String::from_utf8_lossy(body).replace("\r\n", "\n");
    Ok(json!({ "text": text, "size": size, "binary": false, "crlf": crlf, "bom": bom, "exact": exact }))
}

/// Writes `{ path, text }` over a text file of the working folder, its line ends and byte order
/// mark as they were; through a file beside it, so a failed write leaves the file whole. Refused
/// for a file that is not UTF-8 throughout (the page's text would replace its odd bytes).
pub fn write(dir: &Path, args: &Value) -> Res {
    let place = work_file(dir, args)?;
    let text = args.get("text").and_then(Value::as_str).ok_or_else(|| Error::Bad("text: the file's new text".into()))?;
    if text.len() as u64 > MAX_EDIT {
        return Err(Error::Bad(format!("the text is larger than {} MB", MAX_EDIT >> 20)));
    }
    let lock = writing(dir);
    let _one = lock.lock().unwrap_or_else(|e| e.into_inner());
    let old = std::fs::read(&place).map_err(|e| Error::Git(e.to_string()))?;
    if old.len() as u64 > MAX_EDIT || is_binary(&old) {
        return Err(Error::Bad("not a text file this can edit".into()));
    }
    let (bom, crlf) = shape(&old);
    if std::str::from_utf8(if bom { &old[3..] } else { &old[..] }).is_err() {
        return Err(Error::Bad("the file is not UTF-8 throughout: edit it in an editor that keeps its bytes".into()));
    }
    let lf = text.replace("\r\n", "\n");
    let body = if crlf { lf.replace('\n', "\r\n") } else { lf };
    let mut bytes = Vec::with_capacity(body.len() + 3);
    if bom {
        bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    bytes.extend_from_slice(body.as_bytes());
    let name = place.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let temp = place.with_file_name(format!(".{name}.glyx-edit"));
    std::fs::write(&temp, &bytes).map_err(|e| Error::Git(e.to_string()))?;
    if let Err(e) = std::fs::rename(&temp, &place) {
        let _ = std::fs::remove_file(&temp);
        return Err(Error::Git(e.to_string()));
    }
    Ok(json!({ "size": bytes.len() }))
}

/// Kinds of file Windows runs rather than shows when opened with "its" program: never opened so.
const RUNS: &[&str] = &[
    "exe", "com", "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "msi", "msp", "scr", "cpl", "pif", "lnk", "url", "reg", "jar", "appref-ms", "application", "gadget", "msc", "inf", "ins", "sct", "shb", "shs", "chm", "xll",
    "msix", "msixbundle", "appx", "appxbundle", "appinstaller", "scf", "settingcontent-ms", "library-ms", "search-ms", "diagcab", "iso", "img", "vhd", "vhdx",
    // Scripts whose program, once installed, runs them when they are opened: Git for Windows
    // gives `.sh` to its bash (and whoever uses the Git app has it), Python's launcher takes `.py`.
    "sh", "bash", "zsh", "py", "pyw", "pyz", "pyzw", "rb", "rbw", "pl", "php", "ws", "wsc", "ahk", "dll", "sys",
];

/// Whether `path` is one Windows would run when opened with its program.
pub fn runs(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| RUNS.iter().any(|r| r.eq_ignore_ascii_case(e))) || path.extension().is_none()
}

/// Visual Studio Code's program, where its installer puts it (for this user, then for all).
pub fn vscode() -> Option<PathBuf> {
    let mut places = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        places.push(PathBuf::from(local).join("Programs").join("Microsoft VS Code").join("Code.exe"));
    }
    for key in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(pf) = std::env::var_os(key) {
            places.push(PathBuf::from(pf).join("Microsoft VS Code").join("Code.exe"));
        }
    }
    places.into_iter().find(|p| p.is_file())
}

/// Where `{ path }` of the repository is on this computer (the repository's folder with none):
/// for Explorer or the program that opens it, never for a page.
pub fn place(dir: &Path, args: &Value) -> Res<PathBuf> {
    match text_arg(args, "path") {
        Some(p) => Ok(dir.join(parse::rel_path(p).map_err(bad)?.replace('/', std::path::MAIN_SEPARATOR_STR))),
        None => Ok(dir.to_path_buf()),
    }
}

#[cfg(test)]
mod tests;
