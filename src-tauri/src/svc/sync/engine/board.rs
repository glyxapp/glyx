//! The dashboard, page by page (docs/sync.md §6.4; the parts are board.rs's): each part is a
//! block of Everything named under `@config`, sent when it is no longer what the computers last
//! agreed on, and put in glyx.yml here when another computer's comes. Two computers that
//! change one page: the one at the place first stands, and the other's file is backed up as it
//! is replaced. A change that would drop the comments of glyx.yml waits for the user, unless
//! they said to always save (`held_board`).

use std::collections::BTreeMap;

use serde_json::{json, Value};

use super::{pack, unpack, Engine, Entry, Round};
use crate::svc::sync::board::{self, Parts, Refused};
use crate::svc::sync::transport::{Failure, PutError};

/// The plugin id the dashboard's blocks are named under: no plugin's, as none starts with `@`.
pub(super) const BOARD: &str = "@config";
/// The whole file as one block, as Glyx sent it before pages were parts: left alone.
pub(super) const WHOLE: &str = "dashboard";

/// What the engine reads of glyx.yml and puts in it (the app's: sync_cmd.rs `AppDashboard`).
pub trait Dashboard: Send + Sync {
    /// What of the file is shared, by part, and what stays here. None when it does not read as
    /// a config (then nothing is sent, nor put in).
    fn parts(&self) -> Option<Parts>;
    /// Puts parts of computer `by` in the file: `puts` by part, `gone` the pages it deleted.
    /// `drop_comments`: the user said this change may drop the file's comments.
    fn apply(&self, puts: &BTreeMap<String, Value>, gone: &[String], by: &str, drop_comments: bool) -> Result<(), Refused>;
    /// Makes this computer's pages a profile of its own, named `name`, each page with an id
    /// (board.rs `claim`), before it first meets the others'. Nothing to do: Ok.
    fn claim(&self, _name: &str, _drop_comments: bool) -> Result<(), Refused> {
        Ok(())
    }
}

/// A part of the dashboard this computer had changed since the computers last agreed on it, put
/// in its place by another computer's change to it (the first at the place stands, §6.4): what
/// this computer had, until the user keeps theirs or puts this one back (`put_board_back`).
#[derive(Debug, Clone, PartialEq)]
pub struct ReplacedPart {
    /// `rest`, `order` or `page:<key>`.
    pub key: String,
    /// The part as this computer had it (null: it had deleted that page).
    pub mine: Value,
    /// The computer whose change stood (its name, else its id).
    pub by: String,
    /// The page's name, as here or as it came (none for `rest`).
    pub page: Option<String>,
    /// What met: `changed` (both changed it), `deleted_here` (this computer had deleted the
    /// page) or `deleted_there` (the other computer deleted it).
    pub how: &'static str,
}

/// A change to the dashboard that waits for the user: it would drop the comments of glyx.yml.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldBoard {
    /// The computer it came from (its name, else its id).
    pub by: String,
}

impl Engine {
    /// Gives the engine the dashboard it shares (None: it keeps its own) as it is made, and
    /// reads its pages: an engine that only looks (Check, the preview before a computer
    /// joins) makes no round that would, and counts the widgets' own data too.
    pub fn set_dashboard(&mut self, board: Option<std::sync::Arc<dyn Dashboard>>) {
        self.dashboard = board;
        self.read_board_own();
    }

    /// Reads which widgets are on pages this computer keeps its own of (`sync: false`): what
    /// they keep is neither sent nor taken. None while it keeps its own dashboard.
    /// A file that does not read as a config just now (being written by hand) says nothing of
    /// its pages: what was last read stands, or those widgets' data would go to the others.
    /// Not read once yet (Glyx started with such a file): no widget's own goes or comes
    /// until it is (`board_read`, engine.rs `synced` and `take`).
    pub(super) fn read_board_own(&mut self) {
        match self.dashboard.as_ref().map(|d| d.parts()) {
            None => self.board_own.clear(),
            Some(Some(parts)) => self.own_widgets_read(parts.own_widgets),
            Some(None) => {}
        }
    }

    /// The widgets on this computer's own pages, as the dashboard was just read. The first
    /// time, the widgets' own that waited are looked at in the next push.
    fn own_widgets_read(&mut self, own: std::collections::HashSet<String>) {
        self.board_own = own;
        if !self.board_read {
            self.board_read = true;
            self.note_all();
        }
    }

    /// Before this computer first meets the others' dashboard, as it joins a group or the
    /// dashboard comes to be shared (it has agreed on no part of it yet): its pages become a
    /// profile of its own, with ids (docs/profiles.md §6.5), so the two dashboards sit side by
    /// side, their pages of one name two pages. Until that is done, no part goes or comes; held
    /// for the file's comments, it waits for the user as a change that came would.
    pub(super) fn claim_board(&mut self) {
        let Some(dash) = self.dashboard.clone().filter(|_| !self.board_claimed) else { return };
        if self.index.blocks.values().any(|e| e.plugin == BOARD && e.rev.is_some()) {
            self.board_claimed = true;
            return;
        }
        match dash.claim(&self.name, self.board_say == Some(true)) {
            Ok(()) => {
                self.board_claimed = true;
                self.held_board = None;
                self.board_say = None;
            }
            Err(Refused::Comments) => self.held_board = Some(HeldBoard { by: self.name.clone() }),
            Err(Refused::Failed(e)) => {
                // Not made: the dashboards meet as they are, as before.
                log::warn!("sync: this computer's pages could not be made a profile of their own: {e}");
                self.board_claimed = true;
            }
        }
    }

    /// Sends the parts of the dashboard that changed here since the computers last agreed on
    /// them, and says which pages were deleted here. Another computer sent one first: that one
    /// stands, and is put in the file here.
    pub(super) fn push_board(&mut self, round: &mut Round) -> Result<(), Failure> {
        let Some(dash) = self.dashboard.clone().filter(|_| self.board_claimed) else { return Ok(()) };
        let Some(parts) = dash.parts() else {
            // Not read: once it reads again, what did not go in meanwhile is tried.
            self.board_unfit_file = None;
            return Ok(());
        };
        self.own_widgets_read(parts.own_widgets.clone());
        // A part that did not go in here is tried again once glyx.yml is another (written
        // again, or read again after it did not), and once after Glyx started (updated, a
        // plugin installed): it may take it now. The pull is past it, and this computer's of
        // it, unchanged, would not meet it at a push: the next pull starts before it, and takes
        // it as any other (held for the file's comments, waiting for a key). This computer's
        // waits until then.
        let file = board::hash(&serde_json::to_value(parts.shared.clone()).unwrap_or(Value::Null));
        let mut asked_again = false;
        if self.board_unfit_file != Some(file) {
            if let Some(least) = self.index.board_unfit.values().min() {
                self.index.cursor = self.index.cursor.min(least.saturating_sub(1));
                asked_again = true;
            }
            self.index.board_unfit.clear();
        }
        self.board_unfit_file = Some(file);
        // Theirs waits for the user: nothing of this computer's goes over it meanwhile. (After
        // the above: one held, then met again while the file did not read, is asked for again
        // all the same, or nothing would and the user's word would do nothing.)
        if self.held_board.is_some() && self.board_say.is_none() {
            return Ok(());
        }
        let mut sends: Vec<(String, Value)> = parts.shared.into_iter().collect();
        // A shared page no longer here, and not one this computer keeps its own of now: deleted.
        let gone: Vec<String> = self.index.blocks.values()
            .filter(|e| e.plugin == BOARD && e.rev.is_some_and(|r| r != board::hash(&Value::Null)))
            .filter_map(|e| e.key.strip_prefix("page:"))
            .filter(|k| !sends.iter().any(|(p, _)| p.strip_prefix("page:") == Some(*k)) && !parts.own_pages.iter().any(|o| o == k))
            .map(|k| format!("page:{k}"))
            .collect();
        sends.extend(gone.into_iter().map(|k| (k, Value::Null)));
        // The order of the pages last: the others take the blocks in the order they were sent,
        // and an order that came before a page it names would leave that page at the end.
        sends.sort_by_key(|(k, _)| k == "order");
        for (key, value) in sends {
            let name = self.keys.name(BOARD, &key);
            // Theirs of it does not go in glyx.yml here: this computer's waits, not to go over
            // a change it could not take (`board_unfit`).
            if self.index.board_unfit.contains_key(&name) {
                continue;
            }
            let h = board::hash(&value);
            let known = self.index.blocks.get(&name).cloned();
            if known.as_ref().is_some_and(|e| e.rev == Some(h)) {
                continue;
            }
            let mut doc = json!({ "f": 1, "plugin": BOARD, "key": key, "by": self.device, "name": self.name });
            if value.is_null() {
                doc["gone"] = json!(true);
            } else {
                doc["value"] = value;
            }
            let Some(body) = self.keys.seal(&name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
            match self.transport.put(&name, &body, known.as_ref().map(|e| e.seq).filter(|s| *s > 0)) {
                Ok(seq) => {
                    if key == "order" {
                        self.index.board_order = doc.get("value").cloned();
                    }
                    self.index.blocks.insert(name, Entry { plugin: BOARD.into(), key: key.clone(), seq, rev: Some(h), ..Entry::default() });
                    round.pushed += 1;
                    self.did("sent", BOARD, &key, "");
                    // Changed here again since theirs replaced it: what was kept of before is
                    // no longer this computer's to put back.
                    self.index.board_replaced.retain(|r| r.key != key);
                }
                Err(PutError::Conflict(_)) => {
                    if let Some((body, seq)) = self.transport.get(&name)? {
                        self.take_board(&name, seq, &body, round);
                    }
                }
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        // The user's word stands until the part it is about, asked for again above, came.
        if !asked_again {
            self.board_say = None;
        }
        Ok(())
    }

    /// A part of another computer's dashboard: put in glyx.yml when this computer shares its
    /// own and the two differ; seen, and left, when it keeps its own.
    pub(super) fn take_board(&mut self, name: &str, seq: u64, body: &[u8], round: &mut Round) {
        // Written with a key from before a computer was removed: not taken (engine.rs).
        if self.outdated(name, seq, body) {
            // One this computer never saw: noted at this write, so its own goes over it at the
            // next push and is not refused there push after push.
            self.index.blocks.entry(name.to_string()).or_insert_with(|| Entry { plugin: BOARD.into(), seq, ..Entry::default() });
            return;
        }
        let doc = match self.keys.open(name, body) {
            Ok(plain) => unpack(&plain).unwrap_or(Value::Null),
            Err(crate::svc::sync::crypto::Unopened::NoKey(_)) => {
                round.need_keys = true;
                return;
            }
            Err(_) => return round.rejected.push(name.to_string()),
        };
        self.take_board_doc(name, seq, &doc, round);
    }

    /// `take_board` with the block opened.
    pub(super) fn take_board_doc(&mut self, name: &str, seq: u64, doc: &Value, round: &mut Round) {
        let text = |k: &str| doc.get(k).and_then(Value::as_str).unwrap_or("");
        let key = text("key").to_string();
        let seen = Entry { plugin: BOARD.into(), key: key.clone(), seq, ..Entry::default() };
        let Some(dash) = self.dashboard.clone().filter(|_| key != WHOLE) else {
            self.index.blocks.insert(name.to_string(), seen);
            return;
        };
        if self.index.blocks.get(name).is_some_and(|e| e.seq >= seq) || self.index.board_unfit.get(name).is_some_and(|s| *s >= seq) {
            return;
        }
        // This computer's pages are not a profile of their own yet (`claim_board`): it waits.
        if !self.board_claimed {
            return round.waiting.push((name.to_string(), seq));
        }
        let gone = doc.get("gone") == Some(&Value::Bool(true));
        let value = if gone { Value::Null } else { doc.get("value").cloned().unwrap_or(Value::Null) };
        if !gone && value.is_null() || !(key == "rest" || key == "order" || key.starts_with("page:")) {
            return round.rejected.push(name.to_string());
        }
        let h = board::hash(&value);
        if key == "order" {
            self.index.board_order = Some(value.clone());
        }
        // The shared settings met the first time: this computer's profiles stay, after theirs.
        let first = key == "rest" && self.index.blocks.get(name).and_then(|e| e.rev).is_none();
        // glyx.yml does not read as a config just now: nothing of it is compared (a page
        // deleted there would pass for deleted here too, and be sent back once the file
        // reads) nor put in. Tried again once it reads (`push_board`).
        let Some(parts_here) = dash.parts() else {
            self.index.board_unfit.insert(name.to_string(), seq);
            return;
        };
        // The same here already: agreed, nothing to put in.
        let here = parts_here.shared.get(&key).cloned().unwrap_or(Value::Null);
        // What the two agree on: theirs, or what this computer holds of it once it is in.
        let mut agreed_now = h;
        if board::hash(&here) != h {
            // The user said to keep this computer's: it goes over theirs at the next push.
            if self.held_board.is_some() && self.board_say == Some(false) {
                self.held_board = None;
                self.index.blocks.insert(name.to_string(), seen);
                return;
            }
            let by = if text("name").is_empty() { text("by") } else { text("name") };
            // Changed here since the two last agreed on it, and not to what came: this
            // computer's change loses, and is kept for the user (not the order of the pages,
            // which follows the pages).
            let agreed = self.index.blocks.get(name).and_then(|e| e.rev);
            let mine_lost = key != "order" && agreed.is_some_and(|r| r != board::hash(&here));
            let put = if first { board::first_rest(&here, &value) } else { value.clone() };
            let (mut puts, pages_gone): (BTreeMap<String, Value>, Vec<String>) = match key.strip_prefix("page:") {
                Some(page) if gone => (BTreeMap::new(), vec![page.to_string()]),
                _ => (BTreeMap::from([(key.clone(), put)]), Vec::new()),
            };
            // A page that comes after the order naming it (changed since the order was last
            // written; a computer that joins, a part tried again) would be left at the end,
            // and that order sent over the group's: the order goes in again with it.
            let with_order = key.starts_with("page:") && !gone && !parts_here.shared.contains_key(&key);
            if let (true, Some(order)) = (with_order, &self.index.board_order) {
                puts.insert("order".into(), order.clone());
            }
            match dash.apply(&puts, &pages_gone, by, self.board_say == Some(true)) {
                Ok(()) => {
                    round.pulled += 1;
                    self.did("received", BOARD, &key, by);
                    // What was kept of it before stays until the user chooses, when this
                    // computer had not changed it since: theirs changed again, not this one's.
                    if mine_lost {
                        self.index.board_replaced.retain(|r| r.key != key);
                        let page = key.starts_with("page:").then(|| here.get("name").or(value.get("name")).and_then(Value::as_str).map(str::to_string)).flatten();
                        let how = if here.is_null() { "deleted_here" } else if gone { "deleted_there" } else { "changed" };
                        self.index.board_replaced.push(ReplacedPart { key: key.clone(), mine: here.clone(), by: by.to_string(), page, how });
                    } else if gone && self.index.board_replaced.iter().any(|r| r.key == key && r.mine.is_null()) {
                        // Deleted here before, and now there too: nothing is left to choose.
                        self.index.board_replaced.retain(|r| r.key != key);
                    } else if let Some(r) = self.index.board_replaced.iter_mut().find(|r| r.key == key && !r.mine.is_null()) {
                        // What is kept is told as theirs stands now: deleted there, or there again.
                        r.by = by.to_string();
                        r.how = if gone { "deleted_there" } else { "changed" };
                    }
                    self.index.board_unfit.remove(name);
                    // Not all of theirs may be held here (an order naming a page this
                    // computer lacks, a page under the key of one it keeps its own of): what
                    // it holds now is what it agreed to, and is not sent back over theirs,
                    // which the other would answer in kind, round after round. A page it does
                    // hold, written here otherwise than it came (its widgets given ids), is
                    // sent back as before, so the two come to hold the same.
                    if let Some(now) = dash.parts() {
                        let held = now.shared.get(&key).cloned().unwrap_or(Value::Null);
                        if key == "order" || held.is_null() {
                            agreed_now = board::hash(&held);
                        }
                        // The order as the group has it, in with the page: agreed on too.
                        let order_name = self.keys.name(BOARD, "order");
                        if puts.len() > 1 && now.shared.get("order") == self.index.board_order.as_ref() {
                            if let (Some(e), Some(order)) = (self.index.blocks.get_mut(&order_name), &self.index.board_order) {
                                e.rev = Some(board::hash(order));
                            }
                        }
                    }
                }
                Err(Refused::Comments) => {
                    self.held_board = Some(HeldBoard { by: by.to_string() });
                    return round.waiting.push((name.to_string(), seq));
                }
                Err(Refused::Failed(e)) => {
                    // Not tried again until a newer one comes, and this computer's of it waits
                    // meanwhile (push_board): neither goes over the other.
                    log::warn!("sync: a part of the dashboard from another computer was not taken: {e}");
                    self.index.board_unfit.insert(name.to_string(), seq);
                    self.did("unfit", BOARD, &key, by);
                    return;
                }
            }
        }
        self.held_board = None;
        self.index.blocks.insert(name.to_string(), Entry { rev: Some(agreed_now), ..seen });
    }

    /// The user keeps the other computer's change to part `key` (`back` false), or puts this
    /// computer's back: written to glyx.yml as a change of this computer's, which the next push
    /// sends to the others. A page this computer had deleted is deleted again.
    pub fn put_board_back(&mut self, key: &str, back: bool) -> Result<(), String> {
        let Some(i) = self.index.board_replaced.iter().position(|r| r.key == key) else { return Ok(()) };
        if back {
            let Some(dash) = self.dashboard.clone() else { return Err("This computer does not share its dashboard.".into()) };
            let part = self.index.board_replaced[i].clone();
            let (puts, gone): (BTreeMap<String, Value>, Vec<String>) = match key.strip_prefix("page:") {
                Some(page) if part.mine.is_null() => (BTreeMap::new(), vec![page.to_string()]),
                _ => (BTreeMap::from([(key.to_string(), part.mine)]), Vec::new()),
            };
            dash.apply(&puts, &gone, "this computer", false).map_err(|e| match e {
                Refused::Comments => "Putting it back removes the comments in glyx.yml: save from Settings once to say it may.".to_string(),
                Refused::Failed(e) => e,
            })?;
        }
        self.index.board_replaced.remove(i);
        Ok(())
    }

    /// The user's word on a change to the dashboard held for the comments of glyx.yml: put it
    /// in (`apply`, dropping them), or keep this computer's, which then goes over it.
    pub fn say_board(&mut self, apply: bool) {
        if self.held_board.is_some() {
            self.board_say = Some(apply);
        }
    }
}
