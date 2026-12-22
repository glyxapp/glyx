//! The Git app's service against a real `git`, in a repository made for each test in the temp
//! folder. A computer without git (none of CI's) skips them, saying so.

use super::*;

struct Repo(PathBuf);

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Repo {
    /// A new repository on branch `main`, with someone to commit as; None without git.
    fn new(name: &str) -> Option<Repo> {
        if version().is_none() {
            eprintln_skip();
            return None;
        }
        let dir = std::env::temp_dir().join(format!("glyx-git-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let r = Repo(dir);
        r.git(&["init", "-q", "-b", "main"]);
        for (k, v) in [("user.name", "Tester"), ("user.email", "tester@example.com"), ("core.autocrlf", "false"), ("commit.gpgsign", "false")] {
            r.git(&["config", k, v]);
        }
        Some(r)
    }

    fn dir(&self) -> &Path {
        &self.0
    }

    fn git(&self, args: &[&str]) -> String {
        let out = Run::write(&self.0, args.iter().copied()).go().unwrap();
        assert!(out.ok(), "git {args:?}: {}", out.why());
        out.text()
    }

    fn write(&self, path: &str, text: &str) {
        let p = self.0.join(path);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    fn read(&self, path: &str) -> String {
        std::fs::read_to_string(self.0.join(path)).unwrap()
    }

    fn commit_all(&self, message: &str) {
        stage(&self.0, &json!({ "all": true })).unwrap();
        commit(&self.0, &json!({ "message": message })).unwrap();
    }

    /// The files of a status as `"XY path"`, sorted.
    fn files(&self) -> Vec<String> {
        let st = status(&self.0).unwrap();
        let mut list: Vec<String> = st["files"].as_array().unwrap().iter().map(|f| format!("{}{} {}", f["x"].as_str().unwrap(), f["y"].as_str().unwrap(), f["path"].as_str().unwrap())).collect();
        list.sort();
        list
    }
}

fn eprintln_skip() {
    log::warn!("git is not installed: the Git app's tests against a real git are skipped");
}

#[test]
fn before_the_first_commit_files_are_staged_unstaged_and_committed() {
    let Some(r) = Repo::new("first") else { return };
    r.write("a.txt", "one\n");
    r.write("dir/b.txt", "two\n");
    let st = status(r.dir()).unwrap();
    assert_eq!(st["branch"], "main");
    assert!(st["oid"].is_null(), "no commit yet");
    assert_eq!(r.files(), ["?? a.txt", "?? dir/b.txt"]);
    assert_eq!(log(r.dir(), &json!({})).unwrap()["commits"].as_array().unwrap().len(), 0);

    stage(r.dir(), &json!({ "paths": ["a.txt", "dir/b.txt"] })).unwrap();
    assert_eq!(r.files(), ["A. a.txt", "A. dir/b.txt"]);
    // No HEAD to reset to yet.
    unstage(r.dir(), &json!({ "paths": ["dir/b.txt"] })).unwrap();
    assert_eq!(r.files(), ["?? dir/b.txt", "A. a.txt"]);
    unstage(r.dir(), &json!({ "all": true })).unwrap();
    assert_eq!(r.files(), ["?? a.txt", "?? dir/b.txt"]);

    stage(r.dir(), &json!({ "all": true })).unwrap();
    assert_eq!(commit(r.dir(), &json!({ "message": "  " })), Err(Error::Bad("message: what the commit does".into())));
    let done = commit(r.dir(), &json!({ "message": "First\n\nWith a body" })).unwrap();
    assert!(done["id"].as_str().unwrap().len() >= 7);
    assert!(r.files().is_empty());
    let list = log(r.dir(), &json!({})).unwrap();
    assert_eq!(list["commits"][0]["subject"], "First");
    assert_eq!(list["more"], false);
}

#[test]
fn a_change_is_seen_diffed_staged_and_discarded_file_by_file() {
    let Some(r) = Repo::new("changes") else { return };
    r.write("a.txt", "one\ntwo\nthree\n");
    r.write("gone.txt", "x\n");
    r.commit_all("First");

    r.write("a.txt", "one\n2\nthree\n");
    std::fs::remove_file(r.dir().join("gone.txt")).unwrap();
    r.write("new.txt", "hello\n");
    assert_eq!(r.files(), [".D gone.txt", ".M a.txt", "?? new.txt"]);

    let d = diff(r.dir(), &json!({ "of": "work", "paths": ["a.txt"] })).unwrap();
    let text = d["text"].as_str().unwrap();
    assert!(text.contains("-two\n+2\n"), "{text}");
    assert_eq!(d["cut"], false);
    let d = diff(r.dir(), &json!({ "of": "untracked", "paths": ["new.txt"] })).unwrap();
    assert!(d["text"].as_str().unwrap().contains("+hello"), "a new file whole: {d}");

    stage(r.dir(), &json!({ "paths": ["a.txt", "gone.txt"] })).unwrap();
    assert_eq!(r.files(), ["?? new.txt", "D. gone.txt", "M. a.txt"]);
    assert_eq!(diff(r.dir(), &json!({ "of": "work", "paths": ["a.txt"] })).unwrap()["text"], "");
    assert!(diff(r.dir(), &json!({ "of": "index", "paths": ["a.txt"] })).unwrap()["text"].as_str().unwrap().contains("+2"));

    unstage(r.dir(), &json!({ "paths": ["a.txt", "gone.txt"] })).unwrap();
    discard(r.dir(), &json!({ "paths": ["a.txt", "gone.txt"], "untracked": ["new.txt"] })).unwrap();
    assert!(r.files().is_empty());
    assert_eq!(r.read("a.txt"), "one\ntwo\nthree\n");
    assert!(r.dir().join("gone.txt").exists() && !r.dir().join("new.txt").exists());
}

#[test]
fn a_files_name_is_never_read_as_an_option_or_a_pattern() {
    let Some(r) = Repo::new("names") else { return };
    r.write("keep.txt", "keep\n");
    r.commit_all("First");
    let odd = ["-rf", "--force.txt", "[id].tsx", "tên có dấu.md", "a b/c d.txt"];
    for name in odd {
        r.write(name, "x\n");
    }
    // `[id].tsx` as a pattern would also match a file named `i.tsx` or `d.tsx`.
    r.write("i.tsx", "other\n");
    stage(r.dir(), &json!({ "paths": odd })).unwrap();
    let mut want: Vec<String> = odd.iter().map(|n| format!("A. {n}")).collect();
    want.push("?? i.tsx".into());
    want.sort();
    assert_eq!(r.files(), want);
    unstage(r.dir(), &json!({ "paths": odd })).unwrap();
    discard(r.dir(), &json!({ "untracked": odd })).unwrap();
    assert_eq!(r.files(), ["?? i.tsx"]);

    for bad in [json!({ "paths": ["../outside.txt"] }), json!({ "paths": ["C:\\Windows\\win.ini"] }), json!({ "paths": "a.txt" })] {
        assert!(matches!(stage(r.dir(), &bad), Err(Error::Bad(_))), "{bad}");
        assert!(matches!(discard(r.dir(), &bad), Err(Error::Bad(_))), "{bad}");
    }
    assert!(matches!(checkout(r.dir(), &json!({ "ref": "--orphan" })), Err(Error::Bad(_))));
    assert!(matches!(act(r.dir(), &json!({ "do": "reset", "mode": "hard", "ref": "-q" })), Err(Error::Bad(_))));
}

#[test]
fn one_hunk_is_staged_on_its_own_and_taken_back() {
    let Some(r) = Repo::new("hunk") else { return };
    let lines: Vec<String> = (1..=30).map(|i| format!("line {i}")).collect();
    r.write("f.txt", &(lines.join("\n") + "\n"));
    r.commit_all("First");
    let mut changed = lines.clone();
    changed[1] = "LINE 2".into();
    changed[27] = "LINE 28".into();
    r.write("f.txt", &(changed.join("\n") + "\n"));

    let text = diff(r.dir(), &json!({ "of": "work", "paths": ["f.txt"] })).unwrap()["text"].as_str().unwrap().to_string();
    let at: Vec<usize> = text.match_indices("\n@@ ").map(|(i, _)| i + 1).collect();
    assert_eq!(at.len(), 2, "two hunks: {text}");
    // The file's header and the second hunk only.
    let patch = format!("{}{}", &text[..at[0]], &text[at[1]..]);
    apply(r.dir(), &json!({ "patch": patch, "to": "index" })).unwrap();
    assert_eq!(r.files(), ["MM f.txt"]);
    let staged = diff(r.dir(), &json!({ "of": "index", "paths": ["f.txt"] })).unwrap()["text"].as_str().unwrap().to_string();
    assert!(staged.contains("+LINE 28") && !staged.contains("+LINE 2\n"), "{staged}");

    apply(r.dir(), &json!({ "patch": patch, "to": "index", "reverse": true })).unwrap();
    assert_eq!(r.files(), [".M f.txt"]);
    // Discarded from the file itself.
    apply(r.dir(), &json!({ "patch": patch, "to": "work", "reverse": true })).unwrap();
    assert!(r.read("f.txt").contains("line 28") && r.read("f.txt").contains("LINE 2"));
    assert!(matches!(apply(r.dir(), &json!({ "patch": "not a patch" })), Err(Error::Git(_))));
}

#[test]
fn branches_are_made_moved_to_compared_merged_and_deleted() {
    let Some(r) = Repo::new("branches") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    checkout(r.dir(), &json!({ "create": "feature/x" })).unwrap();
    assert_eq!(status(r.dir()).unwrap()["branch"], "feature/x");
    r.write("b.txt", "new\n");
    r.commit_all("Add b");
    r.write("a.txt", "one\ntwo\n");
    r.commit_all("Change a");

    let all = branches(r.dir()).unwrap();
    let names: Vec<(&str, bool)> = all["branches"].as_array().unwrap().iter().map(|b| (b["name"].as_str().unwrap(), b["current"].as_bool().unwrap_or(false))).collect();
    assert!(names.contains(&("feature/x", true)) && names.contains(&("main", false)), "{names:?}");

    let cmp = compare(r.dir(), &json!({ "base": "main", "head": "feature/x", "mergeBase": true })).unwrap();
    assert_eq!((cmp["ahead"].as_u64(), cmp["behind"].as_u64()), (Some(2), Some(0)));
    let files: Vec<(&str, &str)> = cmp["files"].as_array().unwrap().iter().map(|f| (f["status"].as_str().unwrap(), f["path"].as_str().unwrap())).collect();
    assert_eq!(files, [("M", "a.txt"), ("A", "b.txt")]);
    assert_eq!(cmp["files"][0]["added"], 1);
    let d = diff(r.dir(), &json!({ "of": "range", "base": "main", "head": "feature/x", "paths": ["a.txt"] })).unwrap();
    assert!(d["text"].as_str().unwrap().contains("+two"));
    let only = log(r.dir(), &json!({ "base": "main", "ref": "feature/x" })).unwrap();
    let subjects: Vec<&str> = only["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap()).collect();
    assert_eq!(subjects, ["Change a", "Add b"]);

    checkout(r.dir(), &json!({ "ref": "main" })).unwrap();
    assert!(matches!(branch(r.dir(), &json!({ "do": "delete", "name": "feature/x" })), Err(Error::Git(_))), "it holds commits main has not");
    act(r.dir(), &json!({ "do": "merge", "ref": "feature/x" })).unwrap();
    assert_eq!(r.read("a.txt"), "one\ntwo\n");
    branch(r.dir(), &json!({ "do": "rename", "name": "feature/x", "to": "done/x" })).unwrap();
    branch(r.dir(), &json!({ "do": "delete", "name": "done/x" })).unwrap();
    branch(r.dir(), &json!({ "do": "create", "name": "next", "from": "HEAD~1" })).unwrap();
    let names: Vec<String> = branches(r.dir()).unwrap()["branches"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap().to_string()).collect();
    assert!(names.contains(&"next".to_string()) && !names.iter().any(|n| n.ends_with("/x")), "{names:?}");
}

#[test]
fn a_commit_is_shown_with_its_files_and_history_is_searched_and_paged() {
    let Some(r) = Repo::new("history") else { return };
    for i in 1..=5 {
        r.write("a.txt", &format!("{i}\n"));
        if i == 3 {
            r.write("only-three.txt", "3\n");
        }
        r.commit_all(&format!("Commit {i}"));
    }
    let page = log(r.dir(), &json!({ "limit": 2 })).unwrap();
    assert_eq!((page["commits"].as_array().unwrap().len(), page["more"].as_bool()), (2, Some(true)));
    let next = log(r.dir(), &json!({ "limit": 2, "skip": 4 })).unwrap();
    assert_eq!((next["commits"][0]["subject"].as_str(), next["more"].as_bool()), (Some("Commit 1"), Some(false)));
    let found = log(r.dir(), &json!({ "search": "commit 3" })).unwrap();
    assert_eq!(found["commits"].as_array().unwrap().len(), 1);
    let touched = log(r.dir(), &json!({ "paths": ["only-three.txt"] })).unwrap();
    let id = touched["commits"][0]["id"].as_str().unwrap().to_string();

    let c = show(r.dir(), &json!({ "commit": id })).unwrap();
    assert_eq!((c["message"].as_str(), c["author"].as_str(), c["parents"].as_array().unwrap().len()), (Some("Commit 3"), Some("Tester"), 1));
    let files: Vec<&str> = c["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect();
    assert_eq!(files, ["a.txt", "only-three.txt"]);
    let d = diff(r.dir(), &json!({ "of": "commit", "commit": id, "paths": ["a.txt"] })).unwrap();
    assert!(d["text"].as_str().unwrap().contains("-2\n+3\n"));
    // The first commit has no parent to compare with.
    let first = log(r.dir(), &json!({ "limit": 1, "skip": 4 })).unwrap()["commits"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(show(r.dir(), &json!({ "commit": first })).unwrap()["files"][0]["status"], "A");

    act(r.dir(), &json!({ "do": "revert", "ref": "HEAD" })).unwrap();
    assert_eq!(r.read("a.txt"), "4\n");
    act(r.dir(), &json!({ "do": "reset", "mode": "hard", "ref": "HEAD~1" })).unwrap();
    assert_eq!(r.read("a.txt"), "5\n");
    commit(r.dir(), &json!({ "message": "Commit five", "amend": true })).unwrap();
    assert_eq!(log(r.dir(), &json!({ "limit": 1 })).unwrap()["commits"][0]["subject"], "Commit five");
}

#[test]
fn a_merge_that_stops_says_so_and_is_aborted() {
    let Some(r) = Repo::new("conflict") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    checkout(r.dir(), &json!({ "create": "other" })).unwrap();
    r.write("a.txt", "theirs\n");
    r.commit_all("Theirs");
    checkout(r.dir(), &json!({ "ref": "main" })).unwrap();
    r.write("a.txt", "ours\n");
    r.commit_all("Ours");

    assert!(matches!(act(r.dir(), &json!({ "do": "merge", "ref": "other" })), Err(Error::Git(_))));
    let st = status(r.dir()).unwrap();
    assert_eq!(st["doing"], "merge");
    assert_eq!(st["files"][0]["conflict"], true);
    act(r.dir(), &json!({ "do": "abort" })).unwrap();
    let st = status(r.dir()).unwrap();
    assert!(st["doing"].is_null());
    assert_eq!(r.read("a.txt"), "ours\n");
    assert!(matches!(act(r.dir(), &json!({ "do": "abort" })), Err(Error::Git(_))), "nothing under way");
}

#[test]
fn changes_are_stashed_listed_and_brought_back() {
    let Some(r) = Repo::new("stash") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    r.write("a.txt", "changed\n");
    r.write("new.txt", "new\n");
    stash(r.dir(), &json!({ "do": "save", "message": "half done", "untracked": true })).unwrap();
    assert!(r.files().is_empty());
    assert_eq!(status(r.dir()).unwrap()["stashes"], 1);
    let list = stash(r.dir(), &json!({ "do": "list" })).unwrap();
    assert!(list["stashes"][0]["message"].as_str().unwrap().ends_with("half done"));
    let d = diff(r.dir(), &json!({ "of": "commit", "commit": "stash@{0}", "paths": ["a.txt"] })).unwrap();
    assert!(d["text"].as_str().unwrap().contains("+changed"));
    stash(r.dir(), &json!({ "do": "pop", "index": 0 })).unwrap();
    assert_eq!(r.files(), [".M a.txt", "?? new.txt"]);
    assert_eq!(stash(r.dir(), &json!({ "do": "list" })).unwrap()["stashes"].as_array().unwrap().len(), 0);
}

#[test]
fn a_stash_of_new_files_shows_them_and_is_dropped_only_while_its_number_names_it() {
    let Some(r) = Repo::new("stash-new") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("first");
    r.write("fresh.txt", "new\n");
    stash(r.dir(), &json!({ "do": "save", "message": "new only", "untracked": true })).unwrap();
    let list = stash(r.dir(), &json!({ "do": "list" })).unwrap();
    let oid = list["stashes"][0]["oid"].as_str().unwrap().to_string();
    assert_eq!(oid.len(), 40, "{oid}");
    // Its new file is listed, and its diff is read from the stash's third parent.
    let shown = show(r.dir(), &json!({ "commit": "stash@{0}", "stash": true })).unwrap();
    assert_eq!(shown["files"].as_array().unwrap().len(), 0);
    assert_eq!(shown["untracked"][0]["path"], "fresh.txt");
    let d = diff(r.dir(), &json!({ "of": "commit", "commit": "stash@{0}^3", "paths": ["fresh.txt"] })).unwrap();
    assert!(d["text"].as_str().unwrap().contains("+new"));
    // Another stash pushed meanwhile (from a terminal): number 0 is another now, and is not dropped.
    r.write("a.txt", "two\n");
    r.git(&["stash", "push", "-q", "-m", "from a terminal"]);
    let e = stash(r.dir(), &json!({ "do": "drop", "index": 0, "oid": oid })).unwrap_err();
    assert!(format!("{e:?}").contains("changed"), "{e:?}");
    assert_eq!(stash(r.dir(), &json!({ "do": "list" })).unwrap()["stashes"].as_array().unwrap().len(), 2);
    stash(r.dir(), &json!({ "do": "drop", "index": 1, "oid": oid })).unwrap();
    assert!(stash(r.dir(), &json!({ "do": "list" })).unwrap()["stashes"][0]["message"].as_str().unwrap().ends_with("from a terminal"));
}

#[test]
fn a_diff_not_in_utf8_says_so_and_a_new_folder_is_not_discarded_in_silence() {
    let Some(r) = Repo::new("bytes") else { return };
    std::fs::write(r.dir().join("old.txt"), b"line\nmore\n").unwrap();
    r.commit_all("first");
    // café in Windows-1252: E9 is no UTF-8.
    std::fs::write(r.dir().join("old.txt"), b"line\ncaf\xe9\nmore\n").unwrap();
    let d = diff(r.dir(), &json!({ "of": "work", "paths": ["old.txt"] })).unwrap();
    assert_eq!(d["exact"], false, "a hunk built from it would write U+FFFD in place of E9");
    std::fs::write(r.dir().join("old.txt"), "line\ncafé\nmore\n").unwrap();
    assert_eq!(diff(r.dir(), &json!({ "of": "work", "paths": ["old.txt"] })).unwrap()["exact"], true);
    // A repository inside this one shows as a folder: discarding it says why it stays.
    std::fs::create_dir_all(r.dir().join("sub")).unwrap();
    Run::write(&r.dir().join("sub"), ["init", "-q"]).go().unwrap();
    let e = discard(r.dir(), &json!({ "untracked": ["sub/"] })).unwrap_err();
    assert!(format!("{e:?}").contains("folder"), "{e:?}");
    assert!(r.dir().join("sub").is_dir());
}

#[test]
fn a_push_and_a_pull_go_through_a_remote() {
    let Some(r) = Repo::new("sync") else { return };
    let Some(remote) = Repo::new("sync-remote") else { return };
    remote.git(&["config", "receive.denyCurrentBranch", "ignore"]);
    r.write("a.txt", "one\n");
    r.commit_all("First");
    assert!(matches!(sync(r.dir(), &json!({ "do": "push" })), Err(Error::Git(_))), "no remote yet");
    r.git(&["remote", "add", "origin", &remote.dir().to_string_lossy()]);
    // The first push sets the upstream.
    sync(r.dir(), &json!({ "do": "push" })).unwrap();
    let st = status(r.dir()).unwrap();
    assert_eq!((st["upstream"].as_str(), st["ahead"].as_u64(), st["behind"].as_u64()), (Some("origin/main"), Some(0), Some(0)));
    r.write("a.txt", "two\n");
    r.commit_all("Second");
    assert_eq!(status(r.dir()).unwrap()["ahead"], 1);
    sync(r.dir(), &json!({ "do": "push" })).unwrap();
    sync(r.dir(), &json!({ "do": "fetch" })).unwrap();
    sync(r.dir(), &json!({ "do": "pull", "how": "merge" })).unwrap();
    assert_eq!(status(r.dir()).unwrap()["ahead"], 0);
    let all = branches(r.dir()).unwrap();
    assert_eq!(all["remotes"], json!(["origin"]));
    assert!(all["branches"].as_array().unwrap().iter().any(|b| b["kind"] == "remote" && b["name"] == "origin/main"));
    // A branch of the remote is deleted there by its full name: one named `-x` after the
    // remote's `/` (a name git allows) was read by git as an option of the push.
    for name in ["topic", "-x"] {
        r.git(&["push", "-q", "origin", &format!("HEAD:refs/heads/{name}")]);
        assert!(remote.git(&["branch", "--list", "--", name]).contains(name), "{name} is on the remote");
        branch(r.dir(), &json!({ "do": "deleteRemote", "name": format!("origin/{name}") })).unwrap();
        assert_eq!(remote.git(&["branch", "--list", "--", name]).trim(), "", "{name} is gone from the remote");
    }
}

#[test]
fn every_branch_is_counted_behind_and_ahead_of_the_default_one() {
    let Some(r) = Repo::new("stats") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    checkout(r.dir(), &json!({ "create": "fix/x" })).unwrap();
    r.write("b.txt", "b\n");
    r.commit_all("Fix");
    checkout(r.dir(), &json!({ "ref": "main" })).unwrap();
    r.write("c.txt", "c\n");
    r.commit_all("Main moves");
    let t = branch_stats(r.dir(), &json!({})).unwrap();
    assert_eq!(t["base"], "main");
    let x = t["branches"].as_array().unwrap().iter().find(|b| b["name"] == "fix/x").unwrap().clone();
    assert_eq!((x["kind"].as_str(), x["author"].as_str(), x["ahead"].as_u64(), x["behind"].as_u64()), (Some("local"), Some("Tester"), Some(1), Some(1)));
    assert!(x["time"].as_i64().unwrap() > 1_600_000_000);
    let other = branch_stats(r.dir(), &json!({ "base": "fix/x" })).unwrap();
    let m = other["branches"].as_array().unwrap().iter().find(|b| b["name"] == "main").unwrap().clone();
    assert_eq!((m["ahead"].as_u64(), m["behind"].as_u64()), (Some(1), Some(1)));
    assert!(branch_stats(r.dir(), &json!({ "base": "--evil" })).is_err());
}

#[test]
fn a_base_named_with_a_format_counts_from_its_commit_and_runs_nothing() {
    let Some(r) = Repo::new("stats-fmt") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    // A name git allows that reads as a format if it were written into one.
    r.git(&["branch", "x)%(signature)"]);
    let t = branch_stats(r.dir(), &json!({ "base": "x)%(signature)" })).unwrap();
    let m = t["branches"].as_array().unwrap().iter().find(|b| b["name"] == "main").unwrap().clone();
    assert_eq!((m["ahead"].as_u64(), m["behind"].as_u64()), (Some(0), Some(0)), "{t}");
    assert!(t["branches"].as_array().unwrap().iter().all(|b| b["name"].as_str().is_some_and(|n| !n.contains("gpg"))));
}

#[test]
fn a_path_windows_reads_as_git_s_folder_is_refused() {
    for p in [".git./config", ".git /config", "GIT~1/config", "a/.GIT/HEAD", "dir./f", "f "] {
        assert!(parse::rel_path(p).is_err(), "{p} should be refused");
    }
    for p in [".github/workflows/ci.yml", ".gitignore", "src/a.b.c", "git~notes.txt", "./x"] {
        assert!(parse::rel_path(p).is_ok(), "{p} should pass");
    }
    // A stream of a file is not a file of the working folder to read or write.
    assert!(work_file(std::env::temp_dir().as_path(), &json!({ "path": "x.txt:stream" })).is_err());
}

#[test]
fn a_new_branch_from_a_remote_one_tracks_it_or_not() {
    let Some(r) = Repo::new("track") else { return };
    let Some(remote) = Repo::new("track-remote") else { return };
    remote.write("a.txt", "one\n");
    remote.commit_all("First");
    r.git(&["remote", "add", "origin", &remote.dir().to_string_lossy()]);
    sync(r.dir(), &json!({ "do": "fetch" })).unwrap();
    let upstream = |name: &str| Run::read(r.dir(), ["rev-parse", "--abbrev-ref", &format!("{name}@{{upstream}}")]).go().unwrap();
    // Checked out and tracking.
    checkout(r.dir(), &json!({ "create": "mine", "ref": "origin/main", "track": true })).unwrap();
    assert_eq!(status(r.dir()).unwrap()["upstream"], "origin/main");
    // Made, not checked out, not tracking.
    branch(r.dir(), &json!({ "do": "create", "name": "loose", "from": "origin/main", "track": false })).unwrap();
    assert!(!upstream("loose").ok(), "no upstream: {}", upstream("loose").text());
    branch(r.dir(), &json!({ "do": "create", "name": "kept", "from": "origin/main", "track": true })).unwrap();
    assert_eq!(upstream("kept").text().trim(), "origin/main");
}

#[test]
fn a_folder_inside_a_repository_names_its_top_and_one_outside_names_none() {
    let Some(r) = Repo::new("top") else { return };
    r.write("deep/er/f.txt", "x\n");
    let top = top_of(&r.dir().join("deep").join("er")).unwrap();
    assert_eq!(std::fs::canonicalize(&top).unwrap(), std::fs::canonicalize(r.dir()).unwrap());
    assert_eq!(place(r.dir(), &json!({ "path": "deep/er/f.txt" })).unwrap(), r.dir().join("deep").join("er").join("f.txt"));
    assert!(matches!(place(r.dir(), &json!({ "path": "../x" })), Err(Error::Bad(_))));
    let outside = std::env::temp_dir().join(format!("glyx-git-outside-{}", std::process::id()));
    std::fs::create_dir_all(&outside).unwrap();
    // The temp folder may itself be inside a repository on a developer's computer.
    if let Err(e) = top_of(&outside) {
        assert!(matches!(e, Error::Git(_)), "{e:?}");
    }
    let _ = std::fs::remove_dir_all(&outside);
}

#[test]
fn a_branch_shows_its_folders_and_files_as_committed() {
    let Some(r) = Repo::new("tree") else { return };
    assert_eq!(tree(r.dir(), &json!({})).unwrap()["entries"], json!([]), "no commit yet");
    r.write("README.md", "hello\n");
    r.write("src/main.rs", "fn main() {}\n");
    r.write("bin.dat", "a\0b");
    r.commit_all("first");
    r.git(&["checkout", "-q", "-b", "other"]);
    r.write("src/main.rs", "changed\n");
    r.commit_all("second");
    r.write("src/main.rs", "not committed\n");

    let top = tree(r.dir(), &json!({ "ref": "main" })).unwrap();
    let names: Vec<&str> = top["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["src", "bin.dat", "README.md"]);
    let src = tree(r.dir(), &json!({ "ref": "main", "path": "src" })).unwrap();
    assert_eq!(src["entries"][0]["name"], "main.rs");
    assert_eq!(src["entries"][0]["size"], 13);

    assert_eq!(file(r.dir(), &json!({ "ref": "main", "path": "src/main.rs" })).unwrap()["text"], "fn main() {}\n");
    // HEAD (other) as committed, not as the working folder has it.
    assert_eq!(file(r.dir(), &json!({ "path": "src/main.rs" })).unwrap()["text"], "changed\n");
    let bin = file(r.dir(), &json!({ "path": "bin.dat" })).unwrap();
    assert_eq!((bin["binary"].clone(), bin["text"].clone()), (json!(true), Value::Null));

    // A revision that is a path, a path that leaves the folder: refused before git runs.
    assert!(matches!(file(r.dir(), &json!({ "ref": "main:src", "path": "main.rs" })), Err(Error::Bad(_))));
    assert!(matches!(tree(r.dir(), &json!({ "path": "../x" })), Err(Error::Bad(_))));
    assert!(matches!(file(r.dir(), &json!({ "path": "nope.txt" })), Err(Error::Git(_))));
}

#[test]
fn a_files_lines_are_blamed_and_a_repository_summed_up() {
    let Some(r) = Repo::new("blame") else { return };
    r.write("a.txt", "one\ntwo\n");
    r.write("dir/b.txt", "12345");
    r.commit_all("first");
    r.write("a.txt", "one\nTWO\nthree\n");
    r.commit_all("second");
    r.git(&["tag", "v1"]);
    r.git(&["branch", "other"]);

    let b = blame(r.dir(), &json!({ "path": "a.txt" })).unwrap();
    let lines = b["lines"].as_array().unwrap();
    assert_eq!(lines.iter().map(|l| l[1].as_str().unwrap()).collect::<Vec<_>>(), ["one", "TWO", "three"]);
    let first = lines[0][0].as_str().unwrap();
    let second = lines[1][0].as_str().unwrap();
    assert_ne!(first, second);
    assert_eq!(b["commits"][first]["summary"], "first");
    assert_eq!(b["commits"][second]["summary"], "second");
    assert_eq!(b["commits"][second]["author"], "Tester");
    // As main had it before: one commit for both lines.
    let old = blame(r.dir(), &json!({ "ref": "main~1", "path": "a.txt" })).unwrap();
    assert_eq!(old["commits"].as_object().unwrap().len(), 1);
    assert!(matches!(blame(r.dir(), &json!({ "path": "../a.txt" })), Err(Error::Bad(_))));

    let s = summary(r.dir(), &json!({})).unwrap();
    assert_eq!(s["branch"], "main");
    assert_eq!((s["branches"].as_u64(), s["tags"].as_u64(), s["remotes"].as_u64()), (Some(2), Some(1), Some(0)));
    assert_eq!((s["files"].as_u64(), s["size"].as_u64(), s["commits"].as_u64()), (Some(2), Some(14 + 5), Some(2)));
    assert_eq!(s["last"]["subject"], "second");
    assert!(s["remote"].is_null());
}

#[test]
fn history_is_searched_by_author_and_by_what_a_change_added_or_took_away() {
    let Some(r) = Repo::new("search") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    r.write("a.txt", "one\nneedle here\n");
    stage(r.dir(), &json!({ "all": true })).unwrap();
    r.git(&["-c", "user.name=Ann Other", "-c", "user.email=ann@example.com", "commit", "-qm", "Add a line"]);
    r.write("a.txt", "one\n");
    r.commit_all("Take it away");
    let subjects = |args: Value| -> Vec<String> { log(r.dir(), &args).unwrap()["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap().to_string()).collect() };
    // By author, name or address, case aside, as plain text.
    assert_eq!(subjects(json!({ "author": "ann other" })), ["Add a line"]);
    assert_eq!(subjects(json!({ "author": "ann@example" })), ["Add a line"]);
    assert_eq!(subjects(json!({ "author": "tester" })), ["Take it away", "First"]);
    // By what a change added or took away: both commits that touched "needle".
    assert_eq!(subjects(json!({ "code": "needle" })), ["Take it away", "Add a line"]);
    // By day: all three were made today; none before 2000; a date git would read otherwise refused.
    assert_eq!(subjects(json!({ "since": "2000-01-01", "until": "2099-12-31" })).len(), 3);
    assert!(subjects(json!({ "until": "2000-01-01" })).is_empty());
    assert!(matches!(log(r.dir(), &json!({ "since": "yesterday" })), Err(Error::Bad(_))));
    // Who wrote them, the most commits first, for the author field to suggest.
    let who = authors(r.dir(), &json!({})).unwrap();
    assert_eq!(who["authors"][0]["name"], "Tester");
    assert_eq!(who["authors"][0]["commits"], 2);
    assert_eq!((who["authors"][1]["name"].as_str(), who["authors"][1]["email"].as_str()), (Some("Ann Other"), Some("ann@example.com")));
    // Not a pattern: a dot is a dot.
    assert!(subjects(json!({ "author": "a.n" })).is_empty());
    assert!(matches!(log(r.dir(), &json!({ "code": "two\nlines" })), Err(Error::Bad(_))));
}

#[test]
fn history_is_searched_by_part_of_a_files_path() {
    let Some(r) = Repo::new("like") else { return };
    r.write("tools/agent-e2e/Invoke-AgentE2E.ps1", "one\n");
    r.commit_all("The suite");
    r.write("src/main.rs", "fn main() {}\n");
    r.commit_all("The app");
    r.write("odd [1].txt", "x\n");
    r.commit_all("An odd name");
    let subjects = |args: Value| -> Vec<String> { log(r.dir(), &args).unwrap()["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap().to_string()).collect() };
    // Part of a name, any case; a folder; across folders; a Windows path typed in.
    assert_eq!(subjects(json!({ "file": "invoke-agent" })), ["The suite"]);
    assert_eq!(subjects(json!({ "file": "agent-e2e/" })), ["The suite"]);
    assert_eq!(subjects(json!({ "file": "e2e/invoke" })), ["The suite"]);
    assert_eq!(subjects(json!({ "file": "tools\\agent-e2e" })), ["The suite"]);
    assert_eq!(subjects(json!({ "file": "MAIN.RS" })), ["The app"]);
    // Git's wildcards are the text's own: `[1]` finds the odd name (not a "1"), `*` is a star.
    assert_eq!(subjects(json!({ "file": "[1]" })), ["An odd name"]);
    assert!(subjects(json!({ "file": "s*n" })).is_empty());
    assert!(subjects(json!({ "file": "nothing like it" })).is_empty());
    // A path given whole stays a path, and the two are not mixed.
    assert_eq!(subjects(json!({ "paths": ["src/main.rs"] })), ["The app"]);
    assert!(matches!(log(r.dir(), &json!({ "file": "main", "paths": ["src/main.rs"] })), Err(Error::Bad(_))));
}

#[test]
fn a_working_file_is_read_and_written_with_its_line_ends_and_mark_kept() {
    let Some(r) = Repo::new("edit") else { return };
    std::fs::write(r.dir().join("crlf.txt"), b"\xEF\xBB\xBFone\r\ntwo\r\n").unwrap();
    r.write("lf.txt", "one\ntwo\n");
    r.write("src/a.js", "let a = 1;\n");
    std::fs::write(r.dir().join("latin.txt"), b"caf\xE9\n").unwrap();
    std::fs::write(r.dir().join("bin.dat"), b"a\0b").unwrap();
    r.commit_all("files");

    // Read as the page edits it: \n lines, no mark, and how the file had them.
    let got = file(r.dir(), &json!({ "path": "crlf.txt", "work": true })).unwrap();
    assert_eq!((got["text"].as_str(), got["crlf"].as_bool(), got["bom"].as_bool()), (Some("one\ntwo\n"), Some(true), Some(true)));
    // Written back with them.
    write(r.dir(), &json!({ "path": "crlf.txt", "text": "one\ntwo\nthree\n" })).unwrap();
    assert_eq!(std::fs::read(r.dir().join("crlf.txt")).unwrap(), b"\xEF\xBB\xBFone\r\ntwo\r\nthree\r\n");
    write(r.dir(), &json!({ "path": "lf.txt", "text": "uno\r\ndos\n" })).unwrap();
    assert_eq!(r.read("lf.txt"), "uno\ndos\n");
    write(r.dir(), &json!({ "path": "src/a.js", "text": "let a = 2;\n" })).unwrap();
    // The change is the working folder's: Changes lists it.
    assert_eq!(r.files(), [".M crlf.txt", ".M lf.txt", ".M src/a.js"]);
    // No file of the page's beside it.
    assert!(std::fs::read_dir(r.dir().join("src")).unwrap().count() == 1);

    // Refused: git's own folder, a path leaving the repository, a folder, a file not there,
    // a binary one, one not in UTF-8.
    for path in [".git/config", "src/.GIT/x", "../x.txt", "src", "none.txt"] {
        assert!(write(r.dir(), &json!({ "path": path, "text": "x" })).is_err(), "{path}");
    }
    assert!(matches!(write(r.dir(), &json!({ "path": "bin.dat", "text": "x" })), Err(Error::Bad(_))));
    assert!(matches!(write(r.dir(), &json!({ "path": "latin.txt", "text": "cafe" })), Err(Error::Bad(_))));
    assert_eq!(std::fs::read(r.dir().join("latin.txt")).unwrap(), b"caf\xE9\n");

    // What Windows would run is never opened with its program.
    assert!(runs(Path::new("x.bat")) && runs(Path::new("x.PS1")) && runs(Path::new("x.js")) && runs(Path::new("Makefile")));
    assert!(runs(Path::new("install.sh")) && runs(Path::new("setup.py")) && runs(Path::new("x.Rb")) && runs(Path::new("x.msix")));
    assert!(!runs(Path::new("x.md")) && !runs(Path::new("x.sql")));
}

#[test]
fn files_are_ignored_and_those_tracked_taken_out_of_git_kept_on_disk() {
    let Some(r) = Repo::new("ignore") else { return };
    r.write(".gitignore", "*.log\n");
    r.write("keep.txt", "k\n");
    r.write("deploy/.env", "SECRET=1\n");
    r.commit_all("first");
    r.write("#odd name.txt", "x\n");
    ignore(r.dir(), &json!({ "paths": ["deploy/.env", "#odd name.txt"] })).unwrap();
    assert_eq!(r.read(".gitignore"), "*.log\n/deploy/.env\n/\\#odd name.txt\n");
    // Still on disk; out of git, to be committed as such; the new file no longer listed.
    assert!(r.dir().join("deploy/.env").is_file());
    assert_eq!(r.files(), [".M .gitignore", "D. deploy/.env"]);
    // Twice: no line twice.
    ignore(r.dir(), &json!({ "paths": ["deploy/.env"] })).unwrap();
    assert_eq!(r.read(".gitignore").matches("/deploy/.env").count(), 1);
    assert!(matches!(ignore(r.dir(), &json!({ "paths": ["../x"] })), Err(Error::Bad(_))));
}

/// A folder's own content filter is a program its config names: the questions the app asks by
/// itself (a status every few seconds, a diff) do not run it; staging a file does, as the user's
/// own git would.
#[test]
fn a_folders_own_filter_does_not_run_on_a_look() {
    let Some(r) = Repo::new("filter") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    r.write(".gitattributes", "* filter=a=b\n");
    // Git runs a filter through its own shell: this one leaves a mark where it ran.
    r.git(&["config", "filter.a=b.clean", "echo ran > filter-ran.mark; cat"]);
    r.write("a.txt", "ONE\n");
    let st = status(r.dir()).unwrap();
    assert!(st["files"].as_array().unwrap().iter().any(|f| f["path"] == "a.txt"), "{st}");
    let text = diff(r.dir(), &json!({ "of": "work", "paths": ["a.txt"] })).unwrap()["text"].as_str().unwrap().to_string();
    assert!(text.contains("+ONE"), "{text}");
    assert!(!r.dir().join("filter-ran.mark").exists(), "the folder's filter ran on a status or a diff");
    stage(r.dir(), &json!({ "paths": ["a.txt"] })).unwrap();
    assert!(r.dir().join("filter-ran.mark").exists(), "the filter never ran: this test proves nothing");
}

/// A hunk is cut from a diff and applied by the `a/` and `b/` of its file's header, whatever
/// prefixes the user's own config asks diffs to have: without them a hunk of `src/a.js` was
/// staged into the `a.js` at the top.
#[test]
fn a_hunk_goes_to_its_own_file_whatever_prefixes_the_users_config_asks_for() {
    let Some(r) = Repo::new("prefix") else { return };
    r.write("a.js", "one\ntwo\nthree\n");
    r.write("src/a.js", "one\ntwo\nthree\n");
    r.commit_all("First");
    r.write("src/a.js", "one\nTWO\nthree\n");
    for setting in ["diff.noprefix", "diff.mnemonicPrefix"] {
        r.git(&["config", setting, "true"]);
        let text = diff(r.dir(), &json!({ "of": "work", "paths": ["src/a.js"] })).unwrap()["text"].as_str().unwrap().to_string();
        assert!(text.contains("--- a/src/a.js\n+++ b/src/a.js\n"), "{setting}: {text}");
        apply(r.dir(), &json!({ "patch": text, "to": "index" })).unwrap();
        assert_eq!(r.files(), ["M. src/a.js"], "{setting}");
        apply(r.dir(), &json!({ "patch": text, "to": "index", "reverse": true })).unwrap();
        r.git(&["config", "--unset", setting]);
    }
}

#[test]
fn a_file_edited_again_keeps_its_status_and_changes_its_stamp() {
    let Some(r) = Repo::new("stamp") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    r.write("a.txt", "one\ntwo\n");
    let first = status(r.dir()).unwrap();
    assert_eq!(status(r.dir()).unwrap(), first, "nothing moved: the same answer, the stamp too");
    r.write("a.txt", "one\ntwo\nthree\n");
    let again = status(r.dir()).unwrap();
    assert_eq!(again["files"], first["files"]);
    assert_ne!(again["stamp"], first["stamp"]);
}

#[test]
fn a_merge_shows_what_it_brought_to_its_first_parent_and_a_remotes_head_is_the_base() {
    let Some(r) = Repo::new("merge-show") else { return };
    r.write("a.txt", "one\n");
    r.commit_all("First");
    checkout(r.dir(), &json!({ "create": "side" })).unwrap();
    r.write("b.txt", "b\n");
    r.commit_all("Side");
    checkout(r.dir(), &json!({ "ref": "main" })).unwrap();
    r.write("c.txt", "c\n");
    r.commit_all("Main moves");
    r.git(&["merge", "-q", "--no-edit", "side"]);
    let c = show(r.dir(), &json!({ "commit": "HEAD" })).unwrap();
    assert_eq!(c["parents"].as_array().unwrap().len(), 2);
    let files: Vec<&str> = c["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect();
    assert_eq!(files, ["b.txt"], "against the first parent, not both");
    assert!(show(r.dir(), &json!({ "commit": "nowhere" })).is_err());

    // A remote whose HEAD is `side`: the base is that branch here, and the remote's once it is gone.
    r.git(&["remote", "add", "origin", "https://example.invalid/x.git"]);
    r.git(&["update-ref", "refs/remotes/origin/side", "side"]);
    r.git(&["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/side"]);
    assert_eq!(branch_stats(r.dir(), &json!({})).unwrap()["base"], "side");
    r.git(&["branch", "-D", "side"]);
    let t = branch_stats(r.dir(), &json!({})).unwrap();
    assert_eq!(t["base"], "origin/side");
    let m = t["branches"].as_array().unwrap().iter().find(|b| b["name"] == "main").unwrap().clone();
    assert_eq!((m["ahead"].as_u64(), m["behind"].as_u64()), (Some(2), Some(0)));
}
