//! Reading what git prints, in the formats made for programs (`--porcelain=v2 -z`, `--raw
//! --numstat -z`, `--format` with separators no text holds), and checking what a page names
//! before it becomes an argument of git. Nothing here runs anything.

use serde::Serialize;

/// Between the records of a `--format`, and between the fields of one.
pub const RS: char = '\x1e';
pub const US: char = '\x1f';

/// One commit of `git log`, as `LOG_FORMAT` prints it.
pub const LOG_FORMAT: &str = "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s";
/// One commit whole, for `git show -s`: the committer too, and the message to its end.
pub const SHOW_FORMAT: &str = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%D%x1f%B";
/// One branch or tag of `git for-each-ref`.
pub const REF_FORMAT: &str = "--format=%(refname)%1f%(objectname:short)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(committerdate:unix)%1f%(HEAD)%1f%(authorname)%1f%(subject)";
pub const STASH_FORMAT: &str = "--format=%gd%x1f%at%x1f%H%x1f%gs";

/// A file of the working folder that is not as HEAD has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct File {
    pub path: String,
    /// Where it was, when git sees a rename or a copy.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orig: Option<String>,
    /// What is staged: `M`, `A`, `D`, `R`, `C`, `T`, or `.` for nothing; `?` when git does not track it.
    pub x: String,
    /// What is changed and not staged: `M`, `D`, `T`, or `.`; `?` when git does not track it.
    pub y: String,
    /// Both sides changed it and the merge left it to the user.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub conflict: bool,
}

/// `git status --porcelain=v2 --branch --show-stash -z`.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Status {
    /// None when HEAD is on no branch (detached).
    pub branch: Option<String>,
    /// HEAD's commit; none before the first commit.
    pub oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// The upstream is named but no longer on the remote.
    pub gone: bool,
    pub stashes: u32,
    pub files: Vec<File>,
    /// Files changed beyond the `max` listed.
    pub more: usize,
}

pub fn status(out: &[u8], max: usize) -> Status {
    let text = String::from_utf8_lossy(out);
    let mut st = Status::default();
    let mut ab = false;
    let mut tokens = text.split('\0');
    while let Some(t) = tokens.next() {
        if let Some(h) = t.strip_prefix("# ") {
            let (key, value) = h.split_once(' ').unwrap_or((h, ""));
            match key {
                "branch.oid" => st.oid = (value != "(initial)").then(|| value.to_string()),
                "branch.head" => st.branch = (value != "(detached)").then(|| value.to_string()),
                "branch.upstream" => st.upstream = Some(value.to_string()),
                "branch.ab" => {
                    ab = true;
                    for part in value.split(' ') {
                        if let Some(n) = part.strip_prefix('+') {
                            st.ahead = n.parse().unwrap_or(0);
                        } else if let Some(n) = part.strip_prefix('-') {
                            st.behind = n.parse().unwrap_or(0);
                        }
                    }
                }
                "stash" => st.stashes = value.parse().unwrap_or(0),
                _ => {}
            }
            continue;
        }
        let file = match t.as_bytes().first() {
            Some(b'1') => t.splitn(9, ' ').collect::<Vec<_>>().as_slice().try_into().ok().map(|f: [&str; 9]| changed(f[1], f[8], None)),
            Some(b'2') => {
                let orig = tokens.next();
                t.splitn(10, ' ').collect::<Vec<_>>().as_slice().try_into().ok().map(|f: [&str; 10]| changed(f[1], f[9], orig))
            }
            Some(b'u') => t.splitn(11, ' ').collect::<Vec<_>>().as_slice().try_into().ok().map(|f: [&str; 11]| File { conflict: true, ..changed(f[1], f[10], None) }),
            Some(b'?') => t.get(2..).map(|p| File { path: p.to_string(), orig: None, x: "?".into(), y: "?".into(), conflict: false }),
            _ => None,
        };
        let Some(file) = file else { continue };
        if st.files.len() < max {
            st.files.push(file);
        } else {
            st.more += 1;
        }
    }
    st.gone = st.upstream.is_some() && !ab;
    st
}

fn changed(xy: &str, path: &str, orig: Option<&str>) -> File {
    let mut c = xy.chars();
    let (x, y) = (c.next().unwrap_or('.'), c.next().unwrap_or('.'));
    File { path: path.to_string(), orig: orig.filter(|o| !o.is_empty()).map(str::to_string), x: x.to_string(), y: y.to_string(), conflict: false }
}

/// A commit in a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Commit {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    /// Seconds since 1970, the author's date.
    pub time: i64,
    /// The branches and tags on it, as `%D` names them (`HEAD -> dev`, `origin/dev`, `tag: v1`).
    pub refs: Vec<String>,
    pub subject: String,
}

/// `git log` with `LOG_FORMAT`.
pub fn log(out: &[u8]) -> Vec<Commit> {
    String::from_utf8_lossy(out)
        .split(RS)
        .filter_map(|rec| {
            let f: Vec<&str> = rec.trim_end_matches(['\n', '\r']).splitn(7, US).collect();
            let [id, parents, author, email, time, refs, subject] = f.as_slice() else { return None };
            Some(Commit {
                id: id.to_string(),
                parents: words(parents),
                author: author.to_string(),
                email: email.to_string(),
                time: time.parse().unwrap_or(0),
                refs: refs.split(", ").filter(|r| !r.is_empty()).map(str::to_string).collect(),
                subject: subject.to_string(),
            })
        })
        .collect()
}

fn words(s: &str) -> Vec<String> {
    s.split_whitespace().map(str::to_string).collect()
}

/// One commit whole (`SHOW_FORMAT`), without its files.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Shown {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub time: i64,
    pub committer: String,
    pub committed: i64,
    pub refs: Vec<String>,
    pub message: String,
}

pub fn shown(out: &[u8]) -> Option<Shown> {
    let text = String::from_utf8_lossy(out);
    let f: Vec<&str> = text.splitn(9, US).collect();
    let [id, parents, author, email, time, committer, committed, refs, message] = f.as_slice() else { return None };
    Some(Shown {
        id: id.trim().to_string(),
        parents: words(parents),
        author: author.to_string(),
        email: email.to_string(),
        time: time.parse().unwrap_or(0),
        committer: committer.to_string(),
        committed: committed.parse().unwrap_or(0),
        refs: refs.split(", ").filter(|r| !r.is_empty()).map(str::to_string).collect(),
        message: message.trim_end().to_string(),
    })
}

/// A branch or a tag.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Ref {
    /// Without `refs/heads/`, `refs/remotes/` or `refs/tags/`.
    pub name: String,
    /// `local`, `remote` or `tag`.
    pub kind: &'static str,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub gone: bool,
    pub time: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub current: bool,
    pub author: String,
    pub subject: String,
}

/// `git for-each-ref` with `REF_FORMAT`. A remote's own `HEAD` is left out: it names another line.
pub fn refs(out: &[u8]) -> Vec<Ref> {
    String::from_utf8_lossy(out)
        .lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.splitn(8, US).collect();
            let [full, id, upstream, track, time, head, author, subject] = f.as_slice() else { return None };
            let (kind, name) = if let Some(n) = full.strip_prefix("refs/heads/") {
                ("local", n)
            } else if let Some(n) = full.strip_prefix("refs/remotes/") {
                ("remote", n)
            } else {
                ("tag", full.strip_prefix("refs/tags/")?)
            };
            if kind == "remote" && (name.ends_with("/HEAD") || !name.contains('/')) {
                return None;
            }
            let (ahead, behind, gone) = track_of(track);
            Some(Ref {
                name: name.to_string(),
                kind,
                id: id.to_string(),
                upstream: (!upstream.is_empty()).then(|| upstream.to_string()),
                ahead,
                behind,
                gone,
                time: time.parse().unwrap_or(0),
                current: *head == "*",
                author: author.to_string(),
                subject: subject.to_string(),
            })
        })
        .collect()
}

/// `ahead 3, behind 2`, either alone, `gone`, or nothing.
fn track_of(track: &str) -> (u32, u32, bool) {
    let (mut ahead, mut behind) = (0, 0);
    for part in track.split(", ") {
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.parse().unwrap_or(0);
        }
    }
    (ahead, behind, track == "gone")
}

/// A file a commit or a comparison changed.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Change {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orig: Option<String>,
    /// `M`, `A`, `D`, `R`, `C` or `T`.
    pub status: String,
    /// Lines added and deleted; none for a binary file.
    pub added: Option<u32>,
    pub deleted: Option<u32>,
}

/// `git diff --raw --numstat -z` (and `diff-tree`, the same): the raw lines name each file and
/// what happened to it, the numstat lines count its lines.
pub fn changes(out: &[u8]) -> Vec<Change> {
    let text = String::from_utf8_lossy(out);
    let tokens: Vec<&str> = text.split('\0').collect();
    let mut list: Vec<Change> = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let t = tokens[i];
        if t.starts_with(':') {
            let status = t.rsplit(' ').next().and_then(|s| s.chars().next()).unwrap_or('M');
            let two = matches!(status, 'R' | 'C');
            let Some(path) = tokens.get(i + if two { 2 } else { 1 }) else { break };
            list.push(Change { path: path.to_string(), orig: two.then(|| tokens[i + 1].to_string()), status: status.to_string(), added: None, deleted: None });
            i += if two { 3 } else { 2 };
        } else if t.contains('\t') {
            let mut f = t.splitn(3, '\t');
            let (added, deleted, path) = (f.next().unwrap_or(""), f.next().unwrap_or(""), f.next().unwrap_or(""));
            // A rename: the path is empty, the old and the new names follow.
            let (path, step) = if path.is_empty() { (tokens.get(i + 2).copied().unwrap_or(""), 3) } else { (path, 1) };
            if let Some(c) = list.iter_mut().find(|c| c.path == path) {
                c.added = added.parse().ok();
                c.deleted = deleted.parse().ok();
            }
            i += step;
        } else {
            i += 1;
        }
    }
    list
}

/// A stash.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Stash {
    pub index: u32,
    pub time: i64,
    /// Its commit: what `apply`, `pop` and `drop` check the index still names.
    pub oid: String,
    pub message: String,
}

/// `git stash list` with `STASH_FORMAT`.
pub fn stashes(out: &[u8]) -> Vec<Stash> {
    String::from_utf8_lossy(out)
        .lines()
        .filter_map(|line| {
            let mut f = line.splitn(4, US);
            let index = f.next()?.strip_prefix("stash@{")?.strip_suffix('}')?.parse().ok()?;
            Some(Stash { index, time: f.next()?.parse().unwrap_or(0), oid: f.next()?.to_string(), message: f.next().unwrap_or("").to_string() })
        })
        .collect()
}

/// One entry of a folder as a commit has it (`git ls-tree -z -l`).
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub name: String,
    /// `dir`, `file`, `link` (a symbolic link) or `module` (a submodule's commit).
    pub kind: &'static str,
    /// Bytes, for a file or a link.
    pub size: Option<u64>,
}

/// `git ls-tree -z -l <tree>`: `<mode> <type> <object> <size>\t<name>\0` each. Folders first, then
/// the rest, each by name as a reader sorts them (case aside).
pub fn tree(out: &[u8]) -> Vec<Entry> {
    let mut list: Vec<Entry> = out
        .split(|b| *b == 0)
        .filter_map(|rec| {
            let rec = String::from_utf8_lossy(rec);
            let (meta, name) = rec.split_once('\t')?;
            let mut f = meta.split_whitespace();
            let mode = f.next()?;
            let kind = match (f.next()?, mode) {
                ("tree", _) => "dir",
                ("commit", _) => "module",
                (_, "120000") => "link",
                _ => "file",
            };
            let size = f.nth(1).and_then(|s| s.parse().ok());
            Some(Entry { name: name.to_string(), kind, size })
        })
        .collect();
    list.sort_by(|a, b| (a.kind != "dir").cmp(&(b.kind != "dir")).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())).then_with(|| a.name.cmp(&b.name)));
    list
}

/// Who wrote one commit's lines, for a blame.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct Author {
    pub author: String,
    /// Seconds since 1970, the author's date.
    pub time: i64,
    pub summary: String,
}

/// A file's lines as `git blame --porcelain` gives them: each line's commit, and each commit
/// once, with who and when. `max` lines at most.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Blame {
    pub commits: std::collections::BTreeMap<String, Author>,
    /// `[commit, text]` for each line, in order.
    pub lines: Vec<(String, String)>,
}

/// `git blame --porcelain`: a head `<commit> <from> <to> [<n>]` for each line, the commit's
/// `author`, `author-time` and `summary` the first time it comes, then the line after a tab.
pub fn blame(out: &[u8], max: usize) -> Blame {
    let text = String::from_utf8_lossy(out);
    let mut b = Blame::default();
    let mut cur = String::new();
    for line in text.split('\n') {
        if let Some(code) = line.strip_prefix('\t') {
            if b.lines.len() >= max {
                break;
            }
            b.lines.push((cur.clone(), code.trim_end_matches('\r').to_string()));
            continue;
        }
        let first = line.split(' ').next().unwrap_or("");
        // A commit's id: 40 hex digits, or 64 in a repository that names its objects by SHA-256
        // (its blame had no line: none of them was taken for an id).
        if matches!(first.len(), 40 | 64) && first.bytes().all(|c| c.is_ascii_hexdigit()) {
            cur = first.to_string();
            b.commits.entry(cur.clone()).or_default();
            continue;
        }
        let Some(a) = b.commits.get_mut(&cur) else { continue };
        if let Some(v) = line.strip_prefix("author ") {
            a.author = v.to_string();
        } else if let Some(v) = line.strip_prefix("author-time ") {
            a.time = v.trim().parse().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("summary ") {
            a.summary = v.to_string();
        }
    }
    let used: std::collections::BTreeSet<&String> = b.lines.iter().map(|(c, _)| c).collect();
    b.commits.retain(|c, _| used.contains(c));
    b
}

/// A remote's address without the user and password a URL may hold (`https://user:token@host/…`).
pub fn bare_url(url: &str) -> String {
    let url = url.trim();
    match url.split_once("://") {
        Some((scheme, rest)) => {
            let (host, path) = rest.split_once('/').map_or((rest, ""), |(h, p)| (h, p));
            let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
            if path.is_empty() { format!("{scheme}://{host}") } else { format!("{scheme}://{host}/{path}") }
        }
        None => url.to_string(),
    }
}

/// A path inside the repository, as git names it (`/` between folders): never one that leaves
/// the folder, never an absolute one.
pub fn rel_path(p: &str) -> Result<&str, String> {
    let bad = p.is_empty()
        || p.len() > 4096
        || p.contains('\0')
        || p.starts_with(['/', '\\'])
        || p.as_bytes().get(1) == Some(&b':')
        || p.split(['/', '\\']).any(|part| part == ".." || windows_alias(part) || is_git_dir(part));
    if bad { Err(format!("not a path inside the repository: {p:?}")) } else { Ok(p) }
}

/// A part Windows reads as another name: one ending in a dot or a space (`.git.` is `.git`).
fn windows_alias(part: &str) -> bool {
    part.ends_with(['.', ' ']) && part != "."
}

/// Git's own folder, by its name or its short 8.3 name (`GIT~1`): never the page's to name.
fn is_git_dir(part: &str) -> bool {
    let p = part.to_ascii_lowercase();
    p == ".git" || (p.starts_with("git~") && p[4..].chars().all(|c| c.is_ascii_digit()) && p.len() > 4)
}

/// A commit, a branch, a tag or a stash by name: one word git reads as a revision, never as an
/// option (`-…`), a range (`a..b`) or a path (`rev:path`).
pub fn rev(r: &str) -> Result<&str, String> {
    let bad = r.is_empty() || r.len() > 250 || r.starts_with(['-', '^']) || r.contains("..") || r.contains(':') || r.chars().any(|c| c.is_whitespace() || c.is_control());
    if bad { Err(format!("not a commit or a branch: {r:?}")) } else { Ok(r) }
}

/// A name for a new branch: a revision's rules, and none of what git reads in a revision
/// (`~`, `^`, `@{`). Git checks the rest itself and says what is wrong.
pub fn branch_name(n: &str) -> Result<&str, String> {
    rev(n)?;
    if n.contains(['~', '^', '?', '*', '[', '\\']) || n.contains("@{") || n.ends_with(['/', '.']) || n == "HEAD" {
        return Err(format!("not a name for a branch: {n:?}"));
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_lists_its_folders_first_then_its_files_by_name() {
        let out = b"100644 blob aaa      12\tb.txt\x00040000 tree bbb       -\tsrc\x00100644 blob ccc       3\tA file.md\x00120000 blob ddd       7\tlink\x00160000 commit eee       -\tvendor\x00040000 tree fff       -\tDocs\0";
        let list = tree(out);
        let shown: Vec<(&str, &str, Option<u64>)> = list.iter().map(|e| (e.name.as_str(), e.kind, e.size)).collect();
        assert_eq!(shown, [("Docs", "dir", None), ("src", "dir", None), ("A file.md", "file", Some(3)), ("b.txt", "file", Some(12)), ("link", "link", Some(7)), ("vendor", "module", None)]);
    }

    #[test]
    fn a_blame_names_each_lines_commit_and_each_commit_once() {
        let a = "a".repeat(40);
        let b = "b".repeat(40);
        let out = format!("{a} 1 1 2\nauthor Ann\nauthor-time 100\nsummary First\nfilename f\n\tone\n{a} 2 2\n\ttwo\n{b} 3 3 1\nauthor Bob\nauthor-time 200\nsummary Second\nprevious {a} f\nfilename f\n\tthree\r\n");
        let bl = blame(out.as_bytes(), 10);
        assert_eq!(bl.lines, [(a.clone(), "one".into()), (a.clone(), "two".into()), (b.clone(), "three".into())]);
        assert_eq!(bl.commits[&a], Author { author: "Ann".into(), time: 100, summary: "First".into() });
        assert_eq!(bl.commits[&b].author, "Bob");
        // Past the lines asked for, a commit no line kept is left out.
        let cut = blame(out.as_bytes(), 2);
        assert_eq!((cut.lines.len(), cut.commits.len()), (2, 1));
        // A repository whose ids are SHA-256: 64 hex digits, read the same.
        let long = "c".repeat(64);
        let bl = blame(format!("{long} 1 1 1\nauthor Cat\nauthor-time 300\nsummary Third\nfilename f\n\tone\n").as_bytes(), 10);
        assert_eq!((bl.lines, bl.commits[&long].author.as_str()), (vec![(long.clone(), "one".to_string())], "Cat"));
    }

    #[test]
    fn a_remotes_address_drops_its_user_and_password() {
        assert_eq!(bare_url("https://me:tok3n@dev.azure.com/org/AI/_git/EAP"), "https://dev.azure.com/org/AI/_git/EAP");
        assert_eq!(bare_url("https://github.com/glyxapp/glyx.git"), "https://github.com/glyxapp/glyx.git");
        assert_eq!(bare_url("git@github.com:glyxapp/glyx.git"), "git@github.com:glyxapp/glyx.git");
    }

    #[test]
    fn a_status_names_the_branch_its_upstream_and_every_file() {
        let out = b"# branch.oid 6cc021e0aa\0# branch.head dev\0# branch.upstream origin/dev\0# branch.ab +2 -1\0# stash 3\0\
1 .M N... 100644 100644 100644 aaa bbb src/main.js\0\
1 A. N... 000000 100644 100644 000 ccc docs/new file.md\0\
2 R. N... 100644 100644 100644 ddd eee R100 src/new.js\0src/old.js\0\
u UU N... 100644 100644 100644 100644 f1 f2 f3 both.txt\0\
? notes/todo.txt\0";
        let st = status(out, 100);
        assert_eq!((st.branch.as_deref(), st.upstream.as_deref(), st.ahead, st.behind, st.stashes, st.gone), (Some("dev"), Some("origin/dev"), 2, 1, 3, false));
        assert_eq!(st.oid.as_deref(), Some("6cc021e0aa"));
        let f: Vec<String> = st.files.iter().map(|f| format!("{}{} {}{}{}", f.x, f.y, f.path, f.orig.as_ref().map(|o| format!(" < {o}")).unwrap_or_default(), if f.conflict { " !" } else { "" })).collect();
        assert_eq!(f, [".M src/main.js", "A. docs/new file.md", "R. src/new.js < src/old.js", "UU both.txt !", "?? notes/todo.txt"]);
    }

    #[test]
    fn a_status_before_the_first_commit_off_a_branch_or_with_its_upstream_gone() {
        let st = status(b"# branch.oid (initial)\0# branch.head main\0? a.txt\0", 100);
        assert_eq!((st.oid, st.branch.as_deref(), st.upstream, st.gone), (None, Some("main"), None, false));
        let st = status(b"# branch.oid abc\0# branch.head (detached)\0", 100);
        assert_eq!(st.branch, None);
        let st = status(b"# branch.oid abc\0# branch.head old\0# branch.upstream origin/old\0", 100);
        assert!(st.gone, "an upstream with no ahead/behind is gone from the remote");
    }

    #[test]
    fn a_status_lists_no_more_than_asked_and_counts_the_rest() {
        let out: Vec<u8> = (0..10).flat_map(|i| format!("? f{i}.txt\0").into_bytes()).collect();
        let st = status(&out, 4);
        assert_eq!((st.files.len(), st.more), (4, 6));
    }

    #[test]
    fn a_log_is_read_commit_by_commit() {
        let out = "\x1eaaa\x1fbbb ccc\x1fCleon\x1fc@example.com\x1f1765800000\x1fHEAD -> dev, origin/dev, tag: v1.3.0\x1fMerge: a subject, with commas\n\x1ebbb\x1f\x1fAn\x1fa@example.com\x1f1765700000\x1f\x1fFirst\n";
        let list = log(out.as_bytes());
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].parents, ["bbb", "ccc"]);
        assert_eq!(list[0].refs, ["HEAD -> dev", "origin/dev", "tag: v1.3.0"]);
        assert_eq!(list[0].subject, "Merge: a subject, with commas");
        assert_eq!((list[1].parents.len(), list[1].refs.len(), list[1].time), (0, 0, 1765700000));
    }

    #[test]
    fn a_commit_is_read_whole_with_its_message() {
        let out = "aaa\x1fbbb\x1fCleon\x1fc@example.com\x1f10\x1fGitHub\x1f20\x1ftag: v1\x1fSubject\n\nBody line one\nBody line two\n\n";
        let c = shown(out.as_bytes()).unwrap();
        assert_eq!((c.id.as_str(), c.committer.as_str(), c.committed), ("aaa", "GitHub", 20));
        assert_eq!(c.message, "Subject\n\nBody line one\nBody line two");
    }

    #[test]
    fn branches_and_tags_are_read_with_how_far_they_are_from_their_upstream() {
        let out = "refs/heads/dev\x1f6cc021e\x1forigin/dev\x1fahead 2, behind 1\x1f100\x1f*\x1fCleon\x1fA subject\n\
refs/heads/old\x1f1111111\x1forigin/old\x1fgone\x1f90\x1f \x1fCleon\x1fOld\n\
refs/remotes/origin/HEAD\x1f6cc021e\x1f\x1f\x1f100\x1f \x1fCleon\x1fA subject\n\
refs/remotes/origin/dev\x1f6cc021e\x1f\x1f\x1f100\x1f \x1fCleon\x1fA subject\n\
refs/tags/v1.3.0\x1f6cc021e\x1f\x1f\x1f100\x1f \x1fCleon\x1fGlyx 1.3.0\n";
        let list = refs(out.as_bytes());
        let seen: Vec<(&str, &str)> = list.iter().map(|r| (r.kind, r.name.as_str())).collect();
        assert_eq!(seen, [("local", "dev"), ("local", "old"), ("remote", "origin/dev"), ("tag", "v1.3.0")]);
        assert_eq!((list[0].ahead, list[0].behind, list[0].current, list[0].gone), (2, 1, true, false));
        assert!(list[1].gone);
    }

    #[test]
    fn the_files_of_a_change_are_read_with_their_line_counts() {
        let out = ":100644 100644 aaa bbb M\0src/a.js\0:100644 100644 ccc ddd R087\0old name.js\0new name.js\0:000000 100644 000 eee A\0img.png\0\
3\t1\tsrc/a.js\x005\t2\t\0old name.js\0new name.js\0-\t-\timg.png\0";
        let list = changes(out.as_bytes());
        let seen: Vec<String> = list.iter().map(|c| format!("{} {} {:?} +{:?} -{:?}", c.status, c.path, c.orig.as_deref(), c.added, c.deleted)).collect();
        assert_eq!(seen, ["M src/a.js None +Some(3) -Some(1)", "R new name.js Some(\"old name.js\") +Some(5) -Some(2)", "A img.png None +None -None"]);
        assert!(changes(b"").is_empty());
    }

    #[test]
    fn stashes_are_read_by_their_number() {
        let list = stashes("stash@{0}\x1f200\x1faaaa\x1fWIP on dev: 6cc021e Glyx 1.3.0\nstash@{1}\x1f100\x1fbbbb\x1fOn dev: before the rebase\n".as_bytes());
        assert_eq!(list.len(), 2);
        assert_eq!((list[1].index, list[1].time, list[1].oid.as_str(), list[1].message.as_str()), (1, 100, "bbbb", "On dev: before the rebase"));
    }

    #[test]
    fn a_path_stays_inside_the_repository() {
        for ok in ["a.txt", "src/a b.js", "-dash.txt", ":colon", "weird[1].tsx", "a..b/c"] {
            assert!(rel_path(ok).is_ok(), "{ok}");
        }
        for bad in ["", "/etc/passwd", "\\\\server\\share", "C:\\Windows\\x", "c:/x", "../up", "a/../../up", "a\\..\\b", "a\0b"] {
            assert!(rel_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_revision_is_one_word_and_never_an_option_a_range_or_a_path() {
        for ok in ["dev", "origin/dev", "6cc021e", "HEAD~2", "v1.3.0", "stash@{0}", "feature/thêm-git", "HEAD^"] {
            assert!(rev(ok).is_ok(), "{ok}");
        }
        for bad in ["", "-f", "--upload-pack=x", "a..b", "a...b", "HEAD:secret", "a b", "a\nb", "^dev"] {
            assert!(rev(bad).is_err(), "{bad:?}");
        }
        for ok in ["feature/x", "fix-1", "thêm-git"] {
            assert!(branch_name(ok).is_ok(), "{ok}");
        }
        for bad in ["HEAD", "a~1", "a^", "x@{1}", "dir/", "dot.", "-x", "a*"] {
            assert!(branch_name(bad).is_err(), "{bad:?}");
        }
    }
}
