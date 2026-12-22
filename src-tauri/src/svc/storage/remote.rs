//! What the sync service (svc/sync, docs/sync.md §7) asks of the store: a key's group as another
//! computer is to get it, a group another computer sent taken in, and word of what was saved.
//! The store knows nothing of networks, accounts or keys: it gives and takes groups under the
//! plugin's lock, by the rules a shared data folder already merges by (outside.rs, merge.rs).

use super::outside::{epoch_of, set_rev, state_of};
use super::*;

/// Told what was saved: a plugin, and the keys whose groups were written (none named: any of
/// its keys may have changed). Called under the plugin's lock, so it only notes.
pub type Saved = Box<dyn Fn(&str, &[String]) + Send + Sync>;

/// How a group from another computer is taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Take {
    /// Nothing changed here since the two last agreed: the other's takes this one's place.
    Replace,
    /// Both changed: merged item by item, each computer's deletes honoured (§7.4).
    Merge,
    /// The first meeting of two computers that both hold data: merged, and nothing taken out.
    Import,
}

/// What taking a group did.
#[derive(Debug, Clone, Default)]
pub struct Taken {
    /// What the pages showing the key are told; none when nothing changed here.
    pub written: Option<Written>,
    /// This computer's value lost to a later one; it is kept in `@lost/<key>` (as the other
    /// computer's is when this one's stands).
    pub lost: bool,
    /// It is at another data version than the key here, and waits for the plugin's page.
    pub held: bool,
    /// A later version of the plugin than this computer's wrote it: nothing was taken, and
    /// this computer's is not to be sent over it.
    pub newer: bool,
}

/// Where the value a later one replaced is kept for a while (docs/sync.md §7.4).
pub fn lost_key(key: &str) -> String {
    format!("@lost/{key}")
}

/// Where the other computers' copies of a key each computer keeps its own of are held
/// (`"sync": "device"`, docs/sync.md §6.1): `{ <computer's id>: { name, at, v, value } }`. The
/// plugin's pages read it (`devices` of a state); only the sync writes it.
pub fn copies_key(key: &str) -> String {
    format!("@dev/{key}")
}

/// When `key` was last changed, by its clock (`@meta.t`); 0 for one written before times were kept.
pub(super) fn t_of(m: &Map<String, Value>, key: &str) -> u64 {
    m.get(META).and_then(|meta| meta.get("t")).and_then(|t| t.get(key)).and_then(Value::as_u64).unwrap_or(0)
}

pub(super) fn set_t(m: &mut Map<String, Value>, key: &str, t: u64) {
    let meta = meta(m);
    let all = meta.entry("t").or_insert(Value::Null);
    if !all.is_object() {
        *all = json!({});
    }
    all[key] = json!(t);
}

/// The collection a page set for `key` (`@meta.col`, docs/sync.md §6.7).
fn col_in(m: &Map<String, Value>, key: &str) -> Option<String> {
    m.get(META).and_then(|meta| meta.get("col")).and_then(|c| c.get(key)).and_then(Value::as_str).map(str::to_string)
}

fn put_col(m: &mut Map<String, Value>, key: &str, col: Option<&str>) {
    let meta = meta(m);
    let all = meta.entry("col").or_insert(Value::Null);
    if !all.is_object() {
        *all = json!({});
    }
    let all = all.as_object_mut().unwrap();
    match col {
        Some(c) => all.insert(key.to_string(), json!(c)),
        None => all.remove(key),
    };
}

/// What a group sent by another computer holds of `key`.
struct Sent {
    value: Option<Value>,
    at: Map<String, Value>,
    gone: Map<String, Value>,
    pos: Map<String, Value>,
    rev: u64,
    v: u32,
    t: u64,
}

fn sent(doc: &Value, key: &str) -> Sent {
    let entry = |k: &str| doc.get("entries").and_then(|e| e.get(k));
    let object = |v: Option<&Value>| v.and_then(Value::as_object).cloned().unwrap_or_default();
    Sent {
        value: entry(key).filter(|v| !v.is_null()).cloned(),
        at: object(entry(&at_key(key))),
        gone: object(doc.get("gone")),
        pos: object(doc.get("pos")),
        rev: doc.get("rev").and_then(Value::as_u64).unwrap_or(0),
        v: doc.get("v").and_then(Value::as_u64).filter(|v| (1..=u32::MAX as u64).contains(v)).unwrap_or(1) as u32,
        t: doc.get("t").and_then(Value::as_u64).unwrap_or(0),
    }
}

impl Storage {
    /// Sets who is told of each save of a plugin's data. Once, where the store is started.
    pub fn on_saved(&self, told: Saved) {
        let _ = self.saved.set(told);
    }

    /// The states of `plugin`: the installed plugin's, else those its data kept.
    pub fn decls(&self, plugin: &str) -> Vec<Decl> {
        if let Some(d) = self.decls.lock().unwrap().get(plugin) {
            return d.clone();
        }
        let data = self.snapshot(plugin).0;
        self.decls_of(plugin, &data)
    }

    /// Every key of `plugin` that was ever written, with its revision: those with a value and
    /// those deleted since (a revision stays). Reads the whole folder.
    pub fn group_revs(&self, plugin: &str) -> Vec<(String, u64)> {
        let data = self.snapshot(plugin).0;
        data.get(META).and_then(|m| m.get("rev")).and_then(Value::as_object).into_iter().flatten().filter_map(|(k, r)| Some((k.clone(), r.as_u64()?))).collect()
    }

    /// The revision of `key` here; 0 when it was never written.
    pub fn group_rev(&self, plugin: &str, key: &str) -> u64 {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.ensure(&[key.to_string()]);
        state_of(&f.map, key).1
    }

    /// The group of `key` as another computer is to get it: `{ key, entries: { <key>, @at/<key> },
    /// rev, v, gone, pos, t }`. No value in `entries`: the key was deleted. None when it was never
    /// written. What waits to merge (`@import/`) and what lost (`@lost/`) stay here.
    pub fn group_out(&self, plugin: &str, key: &str) -> Option<Value> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.ensure(&[key.to_string()]);
        let m = &f.map;
        let of = |field: &str| m.get(META).and_then(|meta| meta.get(field)).and_then(|o| o.get(key)).cloned();
        let rev = of("rev")?.as_u64()?;
        let entries: Map<String, Value> = [key.to_string(), at_key(key)].into_iter().filter_map(|k| m.get(&k).filter(|v| !v.is_null()).map(|v| (k, v.clone()))).collect();
        Some(json!({ "key": key, "entries": entries, "rev": rev, "v": of("v"), "gone": of("gone"), "pos": of("pos"), "col": of("col"), "t": t_of(m, key) }))
    }

    /// The collection a page set for `key` of `plugin` (a state that declares
    /// `"collection": "label"`, docs/sync.md §6.7), when one did.
    pub fn col(&self, plugin: &str, key: &str) -> Option<String> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.ensure(&[key.to_string()]);
        col_in(&f.map, key)
    }

    /// Puts `key` in collection `col` (None: in none): a write of the key, whose revision and
    /// time go up so it is sent. Whether it changed anything.
    pub fn set_col(&self, plugin: &str, key: &str, decl: &Decl, col: Option<&str>) -> CallResult<bool> {
        let now = super::now_ms();
        self.edit(plugin, None, key, decl.kind, Quota::Ignore, |m| {
            if col_in(m, key).as_deref() == col {
                return Ok((false, false));
            }
            put_col(m, key, col);
            let rev = state_of(m, key).1;
            set_rev(m, key, rev + 1);
            let t = t_of(m, key);
            set_t(m, key, now.max(t + 1));
            Ok((true, true))
        })
    }

    /// Puts `key` in collection `col` as another computer says it is now (sync's `moved`, or
    /// the label of a block that came): not a write of this computer's.
    pub fn take_col(&self, plugin: &str, key: &str, decl: &Decl, col: Option<&str>) -> CallResult<()> {
        self.edit(plugin, None, key, decl.kind, Quota::Ignore, |m| {
            let changed = col_in(m, key).as_deref() != col;
            put_col(m, key, col);
            Ok(((), changed))
        })
    }

    /// How many items `key` holds here, and how many of them taking `doc` as `how` would take
    /// out: what a sync asks before it lets one computer's mistake reach this one (§7.7).
    pub fn group_loss(&self, plugin: &str, key: &str, decl: &Decl, doc: &Value, how: Take) -> (usize, usize) {
        let s = sent(doc, key);
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.ensure(&[key.to_string()]);
        let Some(mine) = f.map.get(key).filter(|v| !v.is_null()) else { return (0, 0) };
        if !decl.shape.has_items() {
            return (1, usize::from(how == Take::Replace && s.value.is_none()));
        }
        let have = items(decl.shape, mine);
        let lose = match (how, &s.value) {
            (Take::Import, _) | (Take::Merge, None) => 0,
            (Take::Replace, None) => have.len(),
            (Take::Replace, Some(theirs)) => {
                let there: HashSet<String> = items(decl.shape, theirs).into_iter().map(|(id, _)| id).collect();
                have.iter().filter(|(id, _)| !there.contains(id)).count()
            }
            (Take::Merge, Some(theirs)) => {
                let mine_at = f.map.get(&at_key(key)).and_then(Value::as_object).cloned().unwrap_or_default();
                without_gone(decl, (mine, &mine_at, &gone_of(&f.map, key)), (theirs, &s.at, &s.gone)).2
            }
        };
        (have.len(), lose)
    }

    /// Forgets the items of `key` noted as deleted before `before`: the sync says every computer
    /// still in use has them deleted by now (docs/sync.md §7.6), so the notes have done their
    /// work well before their `GONE_MS`. The key's revision stays: nothing of its value changed.
    /// How many it forgot.
    pub fn gone_trim(&self, plugin: &str, key: &str, before: u64, now: u64) -> usize {
        let trimmed = self.edit_with(StateKey { plugin, lab: None, key }, &[], Kind::User, Quota::Ignore, |m| {
            let mut gone = gone_of(m, key);
            let had = gone.len();
            gone.retain(|_, t| t.as_u64().is_some_and(|t| t >= before));
            let cut = had - gone.len();
            if cut > 0 {
                put_gone(m, key, gone, now);
            }
            Ok((cut, cut > 0))
        });
        trimmed.unwrap_or(0)
    }

    /// The values of `plugin` that lost to a later one and are kept (`@lost/<key>`): the key and
    /// `{ value, t, at, mine }` (`at`: when it lost; `mine`: it was this computer's). Reads the
    /// whole folder.
    pub fn lost_list(&self, plugin: &str) -> Vec<(String, Value)> {
        let data = self.snapshot(plugin).0;
        data.iter().filter_map(|(k, v)| Some((k.strip_prefix("@lost/")?.to_string(), v.clone()))).collect()
    }

    /// Keeps `kept` as what lost at `key`, or with None forgets what is kept there; with
    /// `before`, forgets it only when it lost before then. Whether anything changed.
    pub fn lost_put(&self, plugin: &str, key: &str, kept: Option<Value>, before: Option<u64>) -> bool {
        let lost = lost_key(key);
        let done = self.edit_with(StateKey { plugin, lab: None, key: &lost }, &[], Kind::User, Quota::Ignore, |m| {
            let changed = match kept {
                Some(kept) => m.insert(lost.clone(), kept.clone()) != Some(kept),
                None => {
                    let old = m.get(&lost).is_some_and(|v| before.is_none_or(|b| v.get("at").and_then(Value::as_u64).unwrap_or(0) < b));
                    old && m.shift_remove(&lost).is_some()
                }
            };
            Ok((changed, changed))
        });
        done.unwrap_or(false)
    }

    /// Puts back the value kept at `@lost/<key>`: it is the key's value again, written as a
    /// change made now, so it reaches the other computers as the latest; the value that stood
    /// takes its place among the kept, so putting back can be taken back. None: nothing is kept.
    pub fn lost_restore(&self, plugin: &str, key: &str, decl: &Decl, now: u64) -> CallResult<Option<Written>> {
        let kept = self.get(plugin, &lost_key(key));
        let Some(value) = kept.get("value").cloned() else { return Ok(None) };
        let stood = self.state_load(plugin, None, key, decl)?;
        let w = if value.is_null() { Write::Delete } else { Write::Set(value) };
        let written = self.state_write_at(StateKey { plugin, lab: None, key }, decl, w, stood.v.max(1), now)?;
        let kept = (!stood.value.is_null()).then(|| json!({ "value": stood.value, "t": now, "at": now, "mine": true }));
        self.lost_put(plugin, key, kept, None);
        Ok(Some(written))
    }

    /// Every key of `plugin` another computer's copy is kept of, with the copies by computer.
    /// Reads the whole folder.
    pub fn copies_all(&self, plugin: &str) -> Vec<(String, Map<String, Value>)> {
        let data = self.snapshot(plugin).0;
        data.iter().filter_map(|(k, v)| Some((k.strip_prefix("@dev/")?.to_string(), v.as_object().filter(|o| !o.is_empty())?.clone()))).collect()
    }

    /// The other computers' copies of `key`, by computer: `{ name, at, v, value }` each.
    pub fn copies_of(&self, plugin: &str, key: &str) -> Map<String, Value> {
        let held = copies_key(key);
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.ensure(std::slice::from_ref(&held));
        f.map.get(&held).and_then(Value::as_object).cloned().unwrap_or_default()
    }

    /// Puts computer `device`'s copy of `key` beside this computer's own value, which it never
    /// touches (None: that computer has none any more). Whether anything changed. It counts in
    /// what the plugin stores, but a full store does not refuse it: it is another computer's.
    pub fn copy_in(&self, plugin: &str, key: &str, decl: &Decl, device: &str, copy: Option<Value>) -> CallResult<bool> {
        if copy.as_ref().is_some_and(|c| bytes(c.get("value")) > value_bytes(decl)) {
            return Err(CallError::new(Code::TooLarge, value_text(decl)));
        }
        let held = copies_key(key);
        self.edit_with(StateKey { plugin, lab: None, key: &held }, &[], decl.kind, Quota::Ignore, |m| {
            let mut all = m.get(&held).and_then(Value::as_object).cloned().unwrap_or_default();
            let before = all.get(device).cloned();
            match copy {
                Some(c) => {
                    all.insert(device.to_string(), c);
                }
                None => {
                    all.shift_remove(device);
                }
            }
            if all.get(device) == before.as_ref() {
                return Ok((false, false));
            }
            if all.is_empty() {
                m.shift_remove(&held);
            } else {
                m.insert(held.clone(), Value::Object(all));
            }
            Ok((true, true))
        })
    }

    /// Takes `doc`, the group of `key` another computer sent (`group_out` there), as `how` says.
    /// `tie`: of two plain values changed at the same instant, the other computer's stands (the
    /// sync gives the same answer on both, by the computers' ids). Of two plain values that both
    /// changed, the one that loses is kept in `@lost/<key>` on the computer that merged them. The revision here never goes down, and ends no lower
    /// than the other's.
    pub fn group_in(&self, at: StateKey, decl: &Decl, doc: &Value, how: (Take, Option<u64>), tie: bool, now: u64) -> CallResult<Taken> {
        let StateKey { plugin, key, .. } = at;
        // The revision this computer was at when the two last agreed (None: they never did).
        let (how, agreed) = how;
        let s = sent(doc, key);
        let (held, lost) = (held_key(key), lost_key(key));
        let import_at = held_key(&at_key(key));
        self.edit_with(StateKey { plugin, lab: None, key }, &[&held, &lost, &import_at], decl.kind, Quota::Refuse, |m| {
            let (mine, mine_rev, mine_v) = state_of(m, key);
            let mine_t = t_of(m, key);
            let mut out = Taken::default();
            // The caller chose `how` before this lock: a page that wrote meanwhile changed
            // what is here, and its write is merged with, not replaced.
            let how = match (how, agreed) {
                (Take::Replace, Some(rev)) if rev != mine_rev => Take::Merge,
                (Take::Replace, None) if mine.is_some() => Take::Import,
                _ => how,
            };
            let same_version = mine.is_none() || mine_v == s.v;
            let fits = |value: &Value| bytes(Some(value)) <= value_bytes(decl);
            match (how, &s.value) {
                // Deleted there, untouched here: deleted here. Changed here: this one's stays.
                (Take::Replace, None) => {
                    if mine.is_none() {
                        return Ok((out, false));
                    }
                    m.shift_remove(key);
                    m.shift_remove(&at_key(key));
                    put_gone(m, key, Map::new(), now);
                    super::order::put_pos(m, key, None);
                }
                (_, None) => return Ok((out, false)),
                (Take::Replace, Some(theirs)) if same_version => {
                    let value = normalize(decl, theirs.clone())?;
                    if !fits(&value) {
                        return Err(CallError::new(Code::TooLarge, value_text(decl)));
                    }
                    if Some(&value) == mine.as_ref() && s.rev <= mine_rev {
                        return Ok((out, false));
                    }
                    if decl.shape.has_items() {
                        let at = times(decl, &value, &s.at, now);
                        let mut gone = s.gone.clone();
                        gone.retain(|id, _| !at.contains_key(id));
                        m.insert(at_key(key), Value::Object(at));
                        put_gone(m, key, gone, now);
                        // A list comes with its items' places; one from before them gets its own.
                        let places = (decl.shape == Shape::List).then(|| super::order::assign(&super::order::ids_of(&value), &s.pos, now));
                        super::order::put_pos(m, key, places);
                    } else {
                        m.shift_remove(&at_key(key));
                    }
                    m.insert(key.to_string(), value);
                    let meta = meta(m);
                    meta["v"][key] = json!(s.v);
                    if !decl.raw.is_null() {
                        meta["decl"][&decl.name] = decl.raw.clone();
                    }
                }
                (_, Some(theirs)) => {
                    // A plain value both changed cannot merge: the later stands, and this
                    // computer's, when it loses, is kept for a while.
                    let plain = decl.shape == Shape::Value;
                    let take = plain && how != Take::Import && (s.t > mine_t || (s.t == mine_t && tie));
                    let differs = mine.as_ref().is_some_and(|mine| normalize(decl, theirs.clone()).ok().as_ref() != Some(mine));
                    // The plugin merges this value itself (`"merge": true`, docs/sync.md §11.2):
                    // the other computer's waits for a page of it, which is given both and
                    // writes what comes of them (`merge_held` with `set`). Until then this
                    // computer's stands, and nothing is sent over the other's.
                    if plain && how == Take::Merge && differs && same_version && decl.raw.get("merge") == Some(&Value::Bool(true)) {
                        let mut waiting = held_entries(m.get(&held));
                        waiting.retain(|e| e["v"].as_u64().unwrap_or(1) != u64::from(s.v));
                        waiting.push(json!({ "v": s.v, "value": theirs, "t": s.t, "merge": true }));
                        put_held(m, key, waiting);
                        out.held = true;
                        return Ok((out, true));
                    }
                    // Whichever loses is kept here, on the computer that saw both: this one's
                    // when the other's is later, the other's when this one's stands.
                    let kept_lost = plain && how == Take::Merge && differs && same_version;
                    if kept_lost {
                        let (value, t) = if take { (mine.clone().unwrap_or(Value::Null), mine_t) } else { (theirs.clone(), s.t) };
                        m.insert(lost.clone(), json!({ "value": value, "t": t, "at": now, "mine": take }));
                        out.lost = take;
                    }
                    let inc = Incoming { value: theirs.clone(), at: s.at.clone(), v: s.v, gone: (how == Take::Merge).then(|| s.gone.clone()), pos: (how == Take::Merge).then(|| s.pos.clone()) };
                    let newest = (!decl.plugin.is_empty()).then_some(decl.version);
                    let (outcome, written) = merge_in(m, key, decl, &inc, MergeOpts { take, newest, dry: false }, now)?;
                    out.held = outcome == Outcome::Held;
                    out.newer = outcome == Outcome::TooNew;
                    // Nothing of the value changed (this computer's stands), but the other's was
                    // just kept beside it: that is to save too, or it was in memory alone and
                    // gone at the next start.
                    if written.is_none() {
                        return Ok((out.clone(), out.held || kept_lost));
                    }
                }
            }
            // The revision: above this one's when the value is no longer this one's, and no lower
            // than the other's. The key's time: the later of the two, or past both when the
            // result is neither's (it is then to be sent on, as the latest).
            if let Some(col) = doc.get("col").filter(|_| s.t >= mine_t || how == Take::Replace) {
                put_col(m, key, col.as_str());
            }
            let (value, rev, v) = state_of(m, key);
            let floor = s.rev.max(mine_rev + u64::from(value != mine));
            if rev < floor {
                set_rev(m, key, floor);
            }
            let theirs = s.value.as_ref().and_then(|t| normalize(decl, t.clone()).ok());
            let latest = s.t.max(mine_t);
            set_t(m, key, if value == theirs || value == mine { latest } else { latest + 1 });
            let rev = state_of(m, key).1;
            out.written = Some(Written { rev, epoch: epoch_of(m), value: value.unwrap_or(Value::Null), v });
            Ok((out, true))
        })
    }
}
