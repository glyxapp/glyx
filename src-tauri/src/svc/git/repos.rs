//! The repositories the user added to the Git app: folders picked in Windows' own folder picker,
//! never named by a page. A page speaks of one by its `id`; the host knows where it is. This
//! computer's, in `<data>\state\git-repos.json`, never synced: a path means nothing elsewhere.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const FILE: &str = "git-repos.json";
/// More than anyone works in; a list a page could grow without end is not kept.
pub const MAX: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Repo {
    pub id: String,
    pub path: PathBuf,
    /// The folder's name, to show.
    pub name: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    repos: Vec<Repo>,
}

/// One reader and writer of the file at a time.
static FILE_LOCK: Mutex<()> = Mutex::new(());

fn file(data_root: &Path) -> PathBuf {
    data_root.join("state").join(FILE)
}

/// The same folder has the same id each time it is added, whatever the case of its letters.
fn id_of(path: &Path) -> String {
    let h = Sha256::digest(path.to_string_lossy().to_lowercase().as_bytes());
    h.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

fn load(data_root: &Path) -> Vec<Repo> {
    match crate::files::read_opt(&file(data_root)) {
        Ok(Some(bytes)) => serde_json::from_slice::<Saved>(&bytes).map(|s| s.repos).unwrap_or_else(|e| {
            log::warn!("git-repos.json is damaged ({e}); the Git app starts with no repository");
            Vec::new()
        }),
        Ok(None) => Vec::new(),
        Err(e) => {
            log::warn!("cannot read git-repos.json: {e}");
            Vec::new()
        }
    }
}

fn save(data_root: &Path, repos: &[Repo]) -> Result<(), String> {
    let path = file(data_root);
    let _writing = crate::locations::writing(&path).map_err(|e| e.message)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(&Saved { repos: repos.to_vec() }).map_err(|e| e.to_string())?;
    crate::files::write_replace(&path, &bytes).map_err(|e| e.to_string())
}

pub fn list(data_root: &Path) -> Vec<Repo> {
    let _one = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load(data_root)
}

pub fn find(data_root: &Path, id: &str) -> Option<Repo> {
    list(data_root).into_iter().find(|r| r.id == id)
}

/// Adds the repository whose top folder is `top` (already asked of git), first in the list; one
/// that is there moves to the front.
pub fn add(data_root: &Path, top: &Path) -> Result<Repo, String> {
    let _one = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut repos = load(data_root);
    let repo = Repo { id: id_of(top), path: top.to_path_buf(), name: top.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| top.to_string_lossy().into_owned()) };
    repos.retain(|r| r.id != repo.id);
    if repos.len() >= MAX {
        return Err(format!("the Git app keeps {MAX} repositories at most; remove one first"));
    }
    repos.insert(0, repo.clone());
    save(data_root, &repos)?;
    Ok(repo)
}

/// Forgets a repository. Nothing in its folder is touched.
pub fn remove(data_root: &Path, id: &str) -> Result<bool, String> {
    let _one = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut repos = load(data_root);
    let before = repos.len();
    repos.retain(|r| r.id != id);
    if repos.len() == before {
        return Ok(false);
    }
    save(data_root, &repos)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("glyx-git-repos-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_repository_is_added_once_found_by_its_id_and_forgotten() {
        let root = temp("add");
        let a = add(&root, Path::new(r"S:\repos\Glyx")).unwrap();
        let b = add(&root, Path::new(r"S:\repos\Other")).unwrap();
        assert_eq!(a.name, "Glyx");
        assert_ne!(a.id, b.id);
        // The same folder again, in another case: the same one, moved to the front.
        let again = add(&root, Path::new(r"s:\REPOS\glyx")).unwrap();
        assert_eq!(again.id, a.id);
        let ids: Vec<String> = list(&root).into_iter().map(|r| r.id).collect();
        assert_eq!(ids, [a.id.clone(), b.id.clone()]);
        assert_eq!(find(&root, &b.id).unwrap().path, Path::new(r"S:\repos\Other"));
        assert!(remove(&root, &a.id).unwrap());
        assert!(!remove(&root, &a.id).unwrap());
        assert!(find(&root, &a.id).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_damaged_file_is_an_empty_list() {
        let root = temp("damaged");
        std::fs::create_dir_all(root.join("state")).unwrap();
        std::fs::write(file(&root), b"{ not json").unwrap();
        assert!(list(&root).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}
