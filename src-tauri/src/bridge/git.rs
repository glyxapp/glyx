//! `git.*`: git in the repositories the user added, for the Git app that comes with Glyx
//! (svc/git, docs/git-app.md; perm.rs `check_git`). A page names a repository by the id the host
//! gave it and never a folder: the folder is picked in Windows' own picker, on a click
//! (`git.addRepo`, frame-calls.js). A preview (a Widget lab card, draft options) reads and
//! changes nothing.

use super::call::{Call, Method};
use super::*;
use crate::svc::git::{self, repos, run::Fail};

fn check(c: &Call<'_>) -> CallResult<()> {
    perm::check_git(c.plugin, &c.state.paths.builtin_plugins)
}

fn no_preview(c: &Call<'_>) -> CallResult<()> {
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "a preview changes nothing in a repository"));
    }
    Ok(())
}

fn told(e: git::Error) -> CallError {
    match e {
        git::Error::Bad(m) => CallError::bad_args(m),
        git::Error::Run(Fail::NoGit) => CallError::new(Code::NotFound, Fail::NoGit.to_string()),
        git::Error::Run(Fail::Timeout) => CallError::new(Code::Timeout, Fail::Timeout.to_string()),
        git::Error::Run(f @ Fail::Io(_)) => CallError::internal(f.to_string()),
        // Git's own words: the page shows them as they are.
        git::Error::Git(m) => CallError::new(Code::Failed, m),
    }
}

fn shown(r: &repos::Repo) -> Value {
    json!({ "id": r.id, "name": r.name, "path": r.path.to_string_lossy(), "missing": !r.path.is_dir() })
}

/// `git.repos`: `{ git, repos }`, the version of the git that would run (null when none is
/// installed) and the repositories the user added, the latest first.
pub async fn list(c: &Call<'_>) -> CallResult<Value> {
    check(c)?;
    let root = c.state.paths.data_root.clone();
    blocking(move || Ok(json!({ "git": git::version(), "repos": repos::list(&root).iter().map(shown).collect::<Vec<_>>() }))).await
}

/// `git.addRepo`: Windows' folder picker opens; the repository the picked folder is in is added.
/// `{ repo }`, or `{ cancelled: true }` when nothing was picked; NOT_FOUND when the folder is in
/// no repository. On a click only (frame-calls.js).
pub async fn add(c: &Call<'_>) -> CallResult<Value> {
    check(c)?;
    no_preview(c)?;
    let app = c.app.clone();
    let root = c.state.paths.data_root.clone();
    let title = crate::lang::say("Add a Git repository", "Thêm một repository Git");
    blocking(move || {
        let Some(picked) = app.dialog().file().set_title(title).blocking_pick_folder().and_then(|f| f.into_path().ok()) else {
            return Ok(json!({ "cancelled": true }));
        };
        // Not in a repository: said so. Any other refusal (a folder another account made, on a
        // share or a FAT drive: "dubious ownership"; a bare repository) in git's own words.
        let top = git::top_of(&picked).map_err(|e| match e {
            git::Error::Git(why) if why.to_ascii_lowercase().contains("not a git repository") => CallError::new(Code::NotFound, format!("{} is not inside a Git repository", picked.display())),
            other => told(other),
        })?;
        let repo = repos::add(&root, &top).or_internal()?;
        Ok(json!({ "repo": shown(&repo) }))
    })
    .await
}

/// `git.removeRepo`: `{ repo }` leaves the app's list. Its folder is not touched.
pub async fn remove(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    check(c)?;
    no_preview(c)?;
    let id = repo_id(args)?;
    let root = c.state.paths.data_root.clone();
    blocking(move || repos::remove(&root, &id).map(|gone| json!(gone)).or_internal()).await
}

fn repo_id(args: &Value) -> CallResult<String> {
    args.get("repo").and_then(Value::as_str).map(str::to_string).ok_or_else(|| CallError::bad_args("repo: a repository's id from git.repos()"))
}

/// Whether `method` with `args` only reads the repository.
fn reads(method: Method, args: &Value) -> bool {
    use Method::*;
    match method {
        GitStatus | GitDiff | GitBranches | GitLog | GitShow | GitCompare | GitTree | GitFile | GitBlame | GitSummary | GitAuthors | GitBranchStats => true,
        GitStash => matches!(args.get("do").and_then(Value::as_str), None | Some("list")),
        _ => false,
    }
}

/// Every `git.*` that works in one repository, `{ repo, … }`: what each takes and gives is said
/// where it is done (svc/git/mod.rs).
pub async fn in_repo(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    check(c)?;
    if !reads(method, args) {
        no_preview(c)?;
    }
    let id = repo_id(args)?;
    let root = c.state.paths.data_root.clone();
    let app = c.app.clone();
    let args = args.clone();
    blocking(move || {
        let repo = repos::find(&root, &id).ok_or_else(|| CallError::new(Code::NotFound, "this repository is no longer in the Git app's list"))?;
        if !repo.path.is_dir() {
            return Err(CallError::new(Code::NotFound, format!("{} is not there any more", repo.path.display())));
        }
        let dir = repo.path.as_path();
        use Method::*;
        match method {
            GitStatus => git::status(dir),
            GitDiff => git::diff(dir, &args),
            GitStage => git::stage(dir, &args),
            GitUnstage => git::unstage(dir, &args),
            GitDiscard => git::discard(dir, &args),
            GitApply => git::apply(dir, &args),
            GitCommit => git::commit(dir, &args),
            GitBranches => git::branches(dir),
            GitCheckout => git::checkout(dir, &args),
            GitBranch => git::branch(dir, &args),
            GitAct => git::act(dir, &args),
            GitSync => git::sync(dir, &args),
            GitLog => git::log(dir, &args),
            GitShow => git::show(dir, &args),
            GitCompare => git::compare(dir, &args),
            GitTree => git::tree(dir, &args),
            GitFile => git::file(dir, &args),
            GitBlame => git::blame(dir, &args),
            GitAuthors => git::authors(dir, &args),
            GitBranchStats => git::branch_stats(dir, &args),
            GitWrite => git::write(dir, &args),
            GitIgnore => git::ignore(dir, &args),
            // `git.openWith`: `{ path, with: "code" | "default" }`, a text file of the working
            // folder in Visual Studio Code, or in the program Windows has for it; never one Windows
            // would run (git::runs). On a click only (frame-calls.js).
            GitOpenWith => {
                let place = git::work_file(dir, &args).map_err(told)?;
                return match args.get("with").and_then(Value::as_str).unwrap_or("default") {
                    "code" => {
                        let code = git::vscode().ok_or_else(|| CallError::new(Code::NotFound, "Visual Studio Code is not installed"))?;
                        std::process::Command::new(code).arg(&place).spawn().map(|_| json!(true)).or_internal()
                    }
                    "default" if git::runs(&place) => Err(CallError::new(Code::Failed, "this kind of file would run, not open: open it in an editor instead")),
                    "default" => app.opener().open_path(place.to_string_lossy(), None::<&str>).map(|()| json!(true)).or_internal(),
                    other => Err(CallError::bad_args(format!("with: code or default (got {other:?})"))),
                };
            }
            GitSummary => git::summary(dir, &args),
            GitStash => git::stash(dir, &args),
            // `git.open`: `{ path? }` shown in Explorer (the repository's folder with none). Never
            // opened with a program: a repository may hold anything.
            GitOpen => {
                let place = git::place(dir, &args).map_err(told)?;
                return if place.is_dir() {
                    app.opener().open_path(place.to_string_lossy(), None::<&str>).map(|()| json!(true)).or_internal()
                } else {
                    tauri_plugin_opener::reveal_item_in_dir(&place).map(|()| json!(true)).or_internal()
                };
            }
            _ => return Err(CallError::internal("not a call of a repository")),
        }
        .map_err(told)
    })
    .await
}
