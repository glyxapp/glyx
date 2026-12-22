//! Who this computer is in its group, whichever way the group is kept: through a sync server
//! (client.rs `Member`) or in a folder with none (folder/member.rs `FolderMember`). The service
//! asks the same things of both; what only a server has (an account, a password) is asked of
//! `server()`, which a folder group answers with why not.

use std::path::Path;

use serde_json::{json, Value};

use super::client::Member;
use super::crypto::SpaceKeys;
use super::folder::member::FolderMember;
use super::transport::{Failure, Transport};

pub enum Who {
    Server(Member),
    Folder(FolderMember),
}

impl Who {
    /// This computer's id in the group.
    pub fn device(&self) -> &str {
        match self {
            Who::Server(m) => &m.signer.device,
            Who::Folder(m) => &m.device,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            Who::Server(m) => &m.name,
            Who::Folder(m) => &m.name,
        }
    }

    pub fn keys(&self) -> &SpaceKeys {
        match self {
            Who::Server(m) => &m.keys,
            Who::Folder(m) => &m.keys,
        }
    }

    pub fn is_folder(&self) -> bool {
        matches!(self, Who::Folder(_))
    }

    /// The generation of the key below which a block is not taken (0: any is). Only a folder
    /// group has one: a server refuses a removed computer's writes itself.
    pub fn floor(&self) -> u32 {
        match self {
            Who::Server(_) => 0,
            Who::Folder(m) => m.floor,
        }
    }

    pub fn transport(&self) -> Box<dyn Transport> {
        match self {
            Who::Server(m) => Box::new(m.transport()),
            Who::Folder(m) => Box::new(m.transport()),
        }
    }

    /// Where it syncs and as whom, for Settings: `{ server | folder, device, name, login, clockOffset }`.
    pub fn describe(&self) -> Value {
        match self {
            Who::Server(m) => json!({ "server": m.server.base(), "device": m.signer.device, "name": m.name, "login": m.login, "clockOffset": m.server.clock_offset() }),
            Who::Folder(m) => json!({ "folder": m.folder.to_string_lossy(), "device": m.device, "name": m.name, "login": null, "clockOffset": 0 }),
        }
    }

    /// The count that moves when who is in the group may have changed, and whether the key is
    /// to move on (a computer was removed with no computer at hand, on a server's page).
    pub fn news(&self) -> (Option<u64>, bool) {
        match self {
            Who::Server(m) => m.server.news(),
            // A folder's group: the key is to move on when its newest generation is still
            // wrapped to a computer marked removed (folder/member.rs `stale_ring`).
            Who::Folder(m) => (Some(m.news()), m.stale_ring()),
        }
    }

    /// The server's clock less this computer's, in ms; a folder has no clock.
    pub fn clock_offset(&self) -> i64 {
        match self {
            Who::Server(m) => m.server.clock_offset(),
            Who::Folder(_) => 0,
        }
    }

    pub fn devices(&mut self) -> Result<Value, Failure> {
        match self {
            Who::Server(m) => m.devices(),
            Who::Folder(m) => m.devices(),
        }
    }

    /// Gives the group this computer's mark (mark.rs), keyed with the group's names key.
    pub fn set_mark(&self, machine: &str) -> Result<(), String> {
        let mark = self.keys().machine_mark(machine);
        match self {
            Who::Server(m) => m.set_mark(&mark),
            Who::Folder(m) => m.set_mark(&mark),
        }
    }

    /// A new code for a folder's group (folder/member.rs `new_code`); a group on a server has
    /// none, its way back in is the recovery key and the account.
    pub fn new_code(&mut self) -> Result<String, String> {
        match self {
            Who::Folder(m) => m.new_code(),
            Who::Server(_) => Err("A group on a server has no group's code.".into()),
        }
    }

    pub fn rename(&mut self, device: &str, name: &str) -> Result<(), String> {
        match self {
            Who::Server(m) => {
                m.rename(device, name)?;
                if device == m.signer.device {
                    m.name = name.to_string();
                }
                Ok(())
            }
            Who::Folder(m) => m.rename(device, name),
        }
    }

    /// Removes another computer, and moves the space's key on.
    /// Removes another computer; with `erase`, it is asked to erase what it synced too.
    pub fn remove(&mut self, device: &str, erase: bool) -> Result<(), String> {
        match self {
            Who::Server(m) => m.remove(device, erase),
            Who::Folder(m) => m.remove(device, erase),
        }
    }

    /// This computer's X25519 key, which the group's spaces wrap their keys to (engine/spaces.rs).
    pub fn agree(&self) -> &crate::svc::sync::crypto::AgreeKey {
        match self {
            Who::Server(m) => &m.agree,
            Who::Folder(m) => &m.agree,
        }
    }

    /// Whether this computer, told it was removed, is: a server's refusal is final (it takes no
    /// more calls); a folder's removal mark is judged again once the keyring was read
    /// (folder/member.rs `still_removed`).
    pub fn still_removed(&mut self) -> bool {
        match self {
            Who::Server(_) => true,
            Who::Folder(m) => m.still_removed(),
        }
    }

    /// Whether this computer, removed, was asked to erase what it synced, by a computer of its
    /// group: the server's word alone, or a mark anyone could write in the folder, is not one.
    pub fn erase_asked(&self) -> bool {
        match self {
            Who::Server(m) => m.erase_asked(),
            Who::Folder(m) => m.erase_asked(),
        }
    }

    pub fn invite(&mut self, days: u64) -> Result<(String, u64), String> {
        match self {
            Who::Server(m) => m.invite(days),
            Who::Folder(m) => m.invite(days),
        }
    }

    pub fn cancel_invite(&self, id: &str) -> Result<(), String> {
        match self {
            Who::Server(m) => m.cancel_invite(id),
            Who::Folder(m) => m.cancel_invite(id),
        }
    }

    pub fn refresh_keys(&mut self) -> Result<bool, Failure> {
        match self {
            Who::Server(m) => m.refresh_keys(),
            Who::Folder(m) => m.refresh_keys(),
        }
    }

    /// The computers a member marked, of those `group` lists (client.rs `marked_of`); None when
    /// the list is all there is to go by (a folder's group, whose `devices` counts an unmarked
    /// computer removed already, or a server's keyring from before marks).
    pub fn marked_of(&mut self, group: &Value) -> Result<Option<std::collections::HashSet<String>>, String> {
        match self {
            Who::Server(m) => m.marked_of(group),
            Who::Folder(_) => Ok(None),
        }
    }

    /// A server's group: marks this computer a member in its keyring when it is not yet
    /// (client.rs `Member::mark`), so the next generation of the key is wrapped to it. A folder's
    /// group has its own records (folder/member.rs).
    pub fn mark(&mut self) -> Result<(), String> {
        match self {
            Who::Server(m) if !m.marked => m.mark(),
            _ => Ok(()),
        }
    }

    pub fn rotate(&mut self) -> Result<(), String> {
        match self {
            Who::Server(m) => m.rotate(),
            Who::Folder(m) => m.rotate(),
        }
    }

    /// The member of a server's group, for what only an account has.
    pub fn server(&mut self) -> Result<&mut Member, String> {
        match self {
            Who::Server(m) => Ok(m),
            Who::Folder(_) => Err("A group kept in a folder has no account and no password: a computer comes in by the group's code or an invite.".into()),
        }
    }

    /// What is kept of the membership: `public` for the state file, `secret` for Credential Manager.
    pub fn to_json(&self) -> (Value, Value) {
        match self {
            Who::Server(m) => m.to_json(),
            Who::Folder(m) => m.to_json(),
        }
    }

    /// `kept`: where a folder group's member keeps what it saw of the folder.
    pub fn from_json(public: &Value, secret: &Value, kept: &Path) -> Option<Who> {
        if public.get("folder").is_some_and(Value::is_string) {
            return FolderMember::from_json(public, secret, kept).map(Who::Folder);
        }
        Member::from_json(public, secret).map(Who::Server)
    }

    /// This computer leaves: what it kept on the side goes.
    pub fn forget(&self) {
        if let Who::Folder(m) = self {
            m.forget();
        }
    }
}
