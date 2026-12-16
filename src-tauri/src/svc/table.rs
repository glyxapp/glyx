//! Tables (docs/data-tables.md): a declared state whose entries are rows of typed fields. Pure:
//! what a batch of rows makes of a table (checked row by row against its fields), and queries.
//! The value of a table is a map `{ "<id>": { field: value } }`; the id is not inside the row.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::ops::Bound;
use std::sync::{Arc, Mutex};

use serde_json::{json, Map, Value};

use crate::error::{CallError, CallResult, Code};
use crate::schema;

/// A row holds at most this much (JSON).
pub const ROW_BYTES: usize = 32 * 1024;
/// A batch of `db.put` writes at most this many rows.
/// How many times a table write is worked out again when the rows changed under it (`PatchAt`).
pub const RETRIES: u32 = 5;

pub const MAX_BATCH: usize = 1000;
/// `db.query` gives at most this many rows unless asked for more (up to `MAX_LIMIT`).
pub const DEFAULT_LIMIT: usize = 1000;
pub const MAX_LIMIT: usize = 10_000;

/// Whether `id` may name a row: 1–64 of A–Z a–z 0–9 _ - . :
pub fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':'))
}

/// How a batch of rows goes into a table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// New rows; an id already there is a CONFLICT.
    Insert,
    /// A shallow Merge Patch onto rows already there (null removes a field); a missing id is a CONFLICT.
    Update,
    /// Update when the row is there, insert when not.
    Upsert,
    /// The whole row, there or not.
    Replace,
}

impl Mode {
    pub fn parse(s: Option<&str>) -> CallResult<Mode> {
        Ok(match s {
            None | Some("upsert") => Mode::Upsert,
            Some("insert") => Mode::Insert,
            Some("update") => Mode::Update,
            Some("replace") => Mode::Replace,
            Some(m) => return Err(CallError::bad_args(format!("mode must be insert, update, upsert or replace (got \"{m}\")"))),
        })
    }
}

/// The rows of a table's value, by id, in the order they were added.
pub fn rows(value: &Value) -> Vec<(&str, &Map<String, Value>)> {
    value.as_object().map(|o| o.iter().filter_map(|(id, r)| Some((id.as_str(), r.as_object()?))).collect()).unwrap_or_default()
}

/// A row as the API gives it: with its id.
pub fn with_id(id: &str, row: &Map<String, Value>) -> Value {
    let mut out = Map::with_capacity(row.len() + 1);
    out.insert("id".into(), json!(id));
    out.extend(row.iter().map(|(k, v)| (k.clone(), v.clone())));
    Value::Object(out)
}

fn bad(i: usize, why: impl std::fmt::Display) -> CallError {
    CallError::bad_args(format!("rows[{i}].{why}"))
}

/// Checks a whole value of a table (a `state.set` or `state.cas`, a migrated value): each entry an
/// object with a good id, each row of its fields.
pub fn check_value(fields: &Map<String, Value>, value: &Value) -> CallResult<()> {
    let Some(o) = value.as_object() else {
        return Err(CallError::bad_args("a table's value is an object of rows by id"));
    };
    for (id, row) in o {
        if !valid_id(id) {
            return Err(CallError::bad_args(format!("row \"{id}\": an id is 1–64 of A–Z, a–z, 0–9, _ - . :")));
        }
        let row = row.as_object().ok_or_else(|| CallError::bad_args(format!("row \"{id}\": must be an object")))?;
        schema::check_row(fields, row).map_err(|e| CallError::bad_args(format!("row \"{id}\".{e}")))?;
        if crate::files::json_len(&Value::Object(row.clone())) > ROW_BYTES {
            return Err(CallError::new(Code::TooLarge, format!("row \"{id}\": a row is limited to 32 KB")));
        }
    }
    Ok(())
}

/// What a batch makes of the table `current`: the Merge Patch for the state (`{ id: whole row,
/// with null for each field it no longer has }`), and the ids in the order of `batch`. Every row
/// is checked; one wrong and nothing is written.
pub fn put(fields: &Map<String, Value>, current: &Value, batch: &[Value], mode: Mode) -> CallResult<(Map<String, Value>, Vec<String>)> {
    if batch.is_empty() || batch.len() > MAX_BATCH {
        return Err(CallError::bad_args(format!("rows must be a list of 1–{MAX_BATCH} rows")));
    }
    let have = current.as_object();
    let mut patch = Map::new();
    let mut ids = Vec::with_capacity(batch.len());
    for (i, row) in batch.iter().enumerate() {
        let mut row = row.as_object().cloned().ok_or_else(|| bad(i, "must be an object"))?;
        let id = match row.remove("id") {
            Some(Value::String(id)) if valid_id(&id) => id,
            _ => return Err(CallError::bad_args(format!("rows[{i}]: \"id\" must be 1–64 of A–Z, a–z, 0–9, _ - . :"))),
        };
        if patch.contains_key(&id) {
            return Err(CallError::bad_args(format!("rows[{i}]: id \"{id}\" is twice in this batch")));
        }
        // What is there now, written earlier in this batch included.
        let old = have.and_then(|o| o.get(&id)).and_then(Value::as_object);
        let next = match (mode, old) {
            (Mode::Insert, Some(_)) => return Err(CallError::new(Code::Conflict, format!("rows[{i}]: id \"{id}\" is in the table already"))),
            (Mode::Update, None) => return Err(CallError::new(Code::Conflict, format!("rows[{i}]: no row \"{id}\" in the table"))),
            (Mode::Update | Mode::Upsert, Some(old)) => {
                let mut next = old.clone();
                for (k, v) in row {
                    if v.is_null() {
                        next.remove(&k);
                    } else {
                        next.insert(k, v);
                    }
                }
                next
            }
            (Mode::Insert | Mode::Upsert | Mode::Replace, _) => {
                row.retain(|_, v| !v.is_null());
                if old.is_none() {
                    schema::with_defaults(fields, &mut row);
                }
                row
            }
        };
        schema::check_row(fields, &next).map_err(|e| bad(i, e))?;
        if crate::files::json_len(&Value::Object(next.clone())) > ROW_BYTES {
            return Err(CallError::new(Code::TooLarge, format!("rows[{i}]: a row is limited to 32 KB")));
        }
        // A Merge Patch that leaves exactly `next`: the fields it dropped are null.
        let mut entry = next;
        if let Some(old) = old {
            for k in old.keys() {
                entry.entry(k.clone()).or_insert(Value::Null);
            }
        }
        patch.insert(id.clone(), Value::Object(entry));
        ids.push(id);
    }
    Ok((patch, ids))
}

// ---- Queries (docs/data-tables.md §7) ----

#[derive(Debug, Clone, PartialEq)]
enum Cond {
    Eq(Value),
    Ne(Value),
    Gt(Value),
    Gte(Value),
    Lt(Value),
    Lte(Value),
    In(Vec<Value>),
    Prefix(String),
    Contains(String),
}

/// A query: AND of conditions per field, an order, a window; with `group`, totals per group.
#[derive(Debug, Clone, PartialEq)]
pub struct Query {
    filters: Vec<(String, Vec<Cond>)>,
    order: Vec<(String, bool)>,
    pub limit: usize,
    pub offset: usize,
    pub group: Option<Group>,
}

/// A group as it is made: its key (the `by` fields' values) and its rows.
type GroupRows<'a> = (Vec<Option<Value>>, Vec<(&'a str, &'a Map<String, Value>)>);
/// A table's indexes by table, with the epoch and revision they were made from.
type KeptIndexes = HashMap<String, (String, u64, Arc<Built>)>;

/// Totals of the rows that match, per value of the `by` fields (docs/data-tables.md §7.1): how
/// many, and the sum, least, most and mean of the fields named.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Group {
    by: Vec<String>,
    sum: Vec<String>,
    min: Vec<String>,
    max: Vec<String>,
    avg: Vec<String>,
}

impl Query {
    /// Reads `{ where, orderBy, limit, offset }`; fields must be the table's (or "id").
    pub fn parse(fields: &Map<String, Value>, q: &Value) -> CallResult<Query> {
        let known = |f: &str| f == "id" || fields.contains_key(f);
        let mut filters = Vec::new();
        match q.get("where") {
            None | Some(Value::Null) => {}
            Some(Value::Object(w)) => {
                for (field, c) in w {
                    if !known(field) {
                        return Err(CallError::bad_args(format!("where: \"{field}\" is not a field of this table")));
                    }
                    filters.push((field.clone(), conds(field, c)?));
                }
            }
            Some(_) => return Err(CallError::bad_args("where must be an object of { field: value or { op: value } }")),
        }
        let order_list: Vec<String> = match q.get("orderBy") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::String(s)) => vec![s.clone()],
            Some(Value::Array(a)) if a.iter().all(Value::is_string) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
            Some(_) => return Err(CallError::bad_args("orderBy is a field, \"-field\" for descending, or a list of them")),
        };
        let mut order = Vec::new();
        for o in order_list {
            let (field, desc) = match o.strip_prefix('-') {
                Some(f) => (f.to_string(), true),
                None => (o.clone(), false),
            };
            if !known(&field) {
                return Err(CallError::bad_args(format!("orderBy: \"{field}\" is not a field of this table")));
            }
            order.push((field, desc));
        }
        let n = |k: &str, max: usize, default: usize| -> CallResult<usize> {
            match q.get(k) {
                None | Some(Value::Null) => Ok(default),
                Some(v) => v.as_u64().filter(|n| *n as usize <= max).map(|n| n as usize).ok_or_else(|| CallError::bad_args(format!("{k} must be a whole number up to {max}"))),
            }
        };
        let limit = n("limit", MAX_LIMIT, DEFAULT_LIMIT)?;
        if limit == 0 {
            return Err(CallError::bad_args(format!("limit must be from 1 to {MAX_LIMIT}")));
        }
        let group = match q.get("group") {
            None | Some(Value::Null) => None,
            Some(Value::Object(g)) => Some(Group::parse(fields, g)?),
            Some(_) => return Err(CallError::bad_args("group must be an object: { by, sum, min, max, avg }")),
        };
        Ok(Query { filters, order, limit, offset: n("offset", usize::MAX, 0)?, group })
    }

    fn matches(&self, id: &str, row: &Map<String, Value>) -> bool {
        self.filters.iter().all(|(field, cs)| {
            let v = field_of(id, row, field);
            cs.iter().all(|c| cond_holds(c, v.as_ref()))
        })
    }

    /// The rows that match, in order, within the window, and how many matched in all.
    #[cfg(test)]
    pub fn run(&self, value: &Value) -> (Vec<Value>, usize) {
        self.run_with(value, None)
    }

    /// The rows that match (as `run`), each with its place in the table: an index of one of the
    /// fields the query compares narrows the rows looked at, and gives the same rows.
    fn hits<'a>(&self, value: &'a Value, index: Option<&Built>) -> Vec<(usize, &'a str, &'a Map<String, Value>)> {
        let all = rows(value);
        if let Some(ids) = index.and_then(|b| self.candidates(b)) {
            let by_id: HashMap<&str, (usize, &'a str, &'a Map<String, Value>)> = all.iter().enumerate().map(|(i, (id, r))| (*id, (i, *id, *r))).collect();
            let mut out: Vec<_> = ids.iter().filter_map(|id| by_id.get(id.as_str()).copied()).filter(|(_, id, r)| self.matches(id, r)).collect();
            out.sort_by_key(|h| h.0);
            out.dedup_by_key(|h| h.0);
            return out;
        }
        all.into_iter().enumerate().filter(|(_, (id, r))| self.matches(id, r)).map(|(i, (id, r))| (i, id, r)).collect()
    }

    /// The ids an index gives for the first condition it can answer: equal, one of, or a range.
    fn candidates(&self, b: &Built) -> Option<Vec<String>> {
        for (field, cs) in &self.filters {
            let Some(map) = b.fields.get(field) else { continue };
            for c in cs {
                let ids = |range: (Bound<Key>, Bound<Key>)| map.range(range).flat_map(|(_, ids)| ids.iter().cloned()).collect::<Vec<_>>();
                let got = match c {
                    Cond::Eq(v) => key_of(v).map(|k| map.get(&k).cloned().unwrap_or_default()),
                    Cond::In(list) if list.iter().all(|v| key_of(v).is_some()) => Some(list.iter().filter_map(key_of).flat_map(|k| map.get(&k).cloned().unwrap_or_default()).collect()),
                    Cond::Gt(v) | Cond::Gte(v) | Cond::Lt(v) | Cond::Lte(v) => key_of(v).map(|k| {
                        // Within the values of the same kind: other kinds do not compare.
                        let (lo, hi) = k.kind_bounds();
                        ids(match c {
                            Cond::Gt(_) => (Bound::Excluded(k), hi),
                            Cond::Gte(_) => (Bound::Included(k), hi),
                            Cond::Lt(_) => (lo, Bound::Excluded(k)),
                            _ => (lo, Bound::Included(k)),
                        })
                    }),
                    _ => None,
                };
                if got.is_some() {
                    return got;
                }
            }
        }
        None
    }

    /// `run`, with an index of the table when there is one (db.query).
    pub fn run_with(&self, value: &Value, index: Option<&Built>) -> (Vec<Value>, usize) {
        let mut hits = self.hits(value, index);
        if !self.order.is_empty() {
            hits.sort_by(|a, b| {
                for (field, desc) in &self.order {
                    let (x, y) = (field_of(a.1, a.2, field), field_of(b.1, b.2, field));
                    // A value that is missing goes last both ways.
                    let o = match (&x, &y) {
                        (None, None) => Ordering::Equal,
                        (None, Some(_)) => Ordering::Greater,
                        (Some(_), None) => Ordering::Less,
                        (Some(x), Some(y)) => {
                            let o = compare(x, y).unwrap_or(Ordering::Equal);
                            if *desc { o.reverse() } else { o }
                        }
                    };
                    if o != Ordering::Equal {
                        return o;
                    }
                }
                a.0.cmp(&b.0)
            });
        }
        let total = hits.len();
        let out = hits.into_iter().skip(self.offset).take(self.limit).map(|(_, id, r)| with_id(id, r)).collect();
        (out, total)
    }
}

impl Query {
    /// The totals per group of the rows that match (`group`), ordered by their key, within the
    /// window, and how many groups there are.
    pub fn groups(&self, value: &Value, index: Option<&Built>) -> (Vec<Value>, usize) {
        let g = self.group.clone().unwrap_or_default();
        let mut out: Vec<GroupRows> = Vec::new();
        for (_, id, row) in self.hits(value, index) {
            let key: Vec<Option<Value>> = g.by.iter().map(|f| field_of(id, row, f)).collect();
            match out.iter_mut().find(|(k, _)| *k == key) {
                Some((_, rows)) => rows.push((id, row)),
                None => out.push((key, vec![(id, row)])),
            }
        }
        out.sort_by(|(a, _), (b, _)| {
            for (x, y) in a.iter().zip(b) {
                let o = match (x, y) {
                    (None, None) => Ordering::Equal,
                    (None, Some(_)) => Ordering::Greater,
                    (Some(_), None) => Ordering::Less,
                    (Some(x), Some(y)) => compare(x, y).unwrap_or(Ordering::Equal),
                };
                if o != Ordering::Equal {
                    return o;
                }
            }
            Ordering::Equal
        });
        let total = out.len();
        let made = out.into_iter().skip(self.offset).take(self.limit).map(|(key, rows)| {
            let mut o = Map::new();
            o.insert("key".into(), Value::Object(g.by.iter().zip(key).map(|(f, v)| (f.clone(), v.unwrap_or(Value::Null))).collect()));
            o.insert("count".into(), json!(rows.len()));
            let nums = |f: &str| rows.iter().filter_map(|(id, r)| field_of(id, r, f)?.as_f64()).collect::<Vec<f64>>();
            let pick = |f: &str, want: Ordering| rows.iter().filter_map(|(id, r)| field_of(id, r, f)).reduce(|a, b| if compare(&b, &a) == Some(want) { b } else { a });
            let mut put = |name: &str, fs: &[String], each: &dyn Fn(&str) -> Value| {
                if !fs.is_empty() {
                    o.insert(name.into(), Value::Object(fs.iter().map(|f| (f.clone(), each(f))).collect()));
                }
            };
            put("sum", &g.sum, &|f| number(nums(f).iter().sum::<f64>()));
            put("min", &g.min, &|f| pick(f, Ordering::Less).unwrap_or(Value::Null));
            put("max", &g.max, &|f| pick(f, Ordering::Greater).unwrap_or(Value::Null));
            put("avg", &g.avg, &|f| {
                let n = nums(f);
                if n.is_empty() { Value::Null } else { number(n.iter().sum::<f64>() / n.len() as f64) }
            });
            Value::Object(o)
        }).collect();
        (made, total)
    }
}

/// A total as JSON: a whole one as an integer, as a page's JavaScript writes it (150, not 150.0).
fn number(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 9.0e15 { json!(f as i64) } else { json!(f) }
}

impl Group {
    fn parse(fields: &Map<String, Value>, g: &Map<String, Value>) -> CallResult<Group> {
        if let Some(k) = g.keys().find(|k| !matches!(k.as_str(), "by" | "sum" | "min" | "max" | "avg")) {
            return Err(CallError::bad_args(format!("group: unknown \"{k}\" (by, sum, min, max, avg)")));
        }
        let list = |k: &str| -> CallResult<Vec<String>> {
            let names: Vec<String> = match g.get(k) {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::String(s)) => vec![s.clone()],
                Some(Value::Array(a)) if a.iter().all(Value::is_string) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
                Some(_) => return Err(CallError::bad_args(format!("group.{k} is a field or a list of fields"))),
            };
            for f in &names {
                if f != "id" && !fields.contains_key(f) {
                    return Err(CallError::bad_args(format!("group.{k}: \"{f}\" is not a field of this table")));
                }
                if matches!(k, "sum" | "avg") && fields.get(f).and_then(|s| s.get("type")).and_then(Value::as_str) != Some("number") {
                    return Err(CallError::bad_args(format!("group.{k}: \"{f}\" is not a number field")));
                }
            }
            Ok(names)
        };
        Ok(Group { by: list("by")?, sum: list("sum")?, min: list("min")?, max: list("max")?, avg: list("avg")? })
    }
}

// ---- Indexes (docs/data-tables.md §7.2) ----

/// A value an index orders: booleans, then numbers, then text. Arrays and objects are not
/// indexed (a row without the field is not either: `null` is answered by looking at every row).
#[derive(Debug, Clone, PartialEq)]
pub enum Key {
    Bool(bool),
    Num(f64),
    Str(String),
}

impl Eq for Key {}
impl PartialOrd for Key {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Key {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Key::Bool(a), Key::Bool(b)) => a.cmp(b),
            (Key::Num(a), Key::Num(b)) => a.total_cmp(b),
            (Key::Str(a), Key::Str(b)) => a.cmp(b),
            (a, b) => a.rank().cmp(&b.rank()),
        }
    }
}

impl Key {
    fn rank(&self) -> u8 {
        match self {
            Key::Bool(_) => 0,
            Key::Num(_) => 1,
            Key::Str(_) => 2,
        }
    }

    /// The least and most keys of this one's kind, so a range stays within it.
    fn kind_bounds(&self) -> (Bound<Key>, Bound<Key>) {
        match self {
            Key::Bool(_) => (Bound::Included(Key::Bool(false)), Bound::Included(Key::Bool(true))),
            Key::Num(_) => (Bound::Included(Key::Num(f64::NEG_INFINITY)), Bound::Included(Key::Num(f64::INFINITY))),
            Key::Str(_) => (Bound::Included(Key::Str(String::new())), Bound::Unbounded),
        }
    }
}

fn key_of(v: &Value) -> Option<Key> {
    match v {
        Value::Bool(b) => Some(Key::Bool(*b)),
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite()).map(Key::Num),
        Value::String(s) => Some(Key::Str(s.clone())),
        _ => None,
    }
}

/// The fields a table indexes (`"index": true` on a field).
pub fn indexed(fields: &Map<String, Value>) -> Vec<String> {
    fields.iter().filter(|(_, s)| s.get("index").and_then(Value::as_bool) == Some(true)).map(|(f, _)| f.clone()).collect()
}

/// A table's indexes, made from one revision of it: for each indexed field, its values in order,
/// each with the ids of the rows that have it.
#[derive(Debug, Default)]
pub struct Built {
    fields: HashMap<String, BTreeMap<Key, Vec<String>>>,
}

impl Built {
    pub fn new(value: &Value, indexed: &[String]) -> Built {
        let mut fields: HashMap<String, BTreeMap<Key, Vec<String>>> = indexed.iter().map(|f| (f.clone(), BTreeMap::new())).collect();
        for (id, row) in rows(value) {
            for (f, map) in fields.iter_mut() {
                if let Some(k) = row.get(f).and_then(key_of) {
                    map.entry(k).or_default().push(id.to_string());
                }
            }
        }
        Built { fields }
    }
}

/// The indexes of the tables queried lately (AppState.tables), each kept while its table is at
/// the revision it was made from; a write makes the next query build it again.
#[derive(Debug, Default)]
pub struct Indexes(Mutex<KeptIndexes>);

/// Tables whose indexes are kept at once; more and the cache starts again.
const KEPT_INDEXES: usize = 32;

impl Indexes {
    pub fn get(&self, table: &str, epoch: &str, rev: u64, value: &Value, indexed: &[String]) -> Option<Arc<Built>> {
        if indexed.is_empty() {
            return None;
        }
        let mut m = self.0.lock().unwrap();
        if let Some((e, r, b)) = m.get(table) {
            if e == epoch && *r == rev {
                return Some(b.clone());
            }
        }
        if m.len() >= KEPT_INDEXES {
            m.clear();
        }
        let b = Arc::new(Built::new(value, indexed));
        m.insert(table.to_string(), (epoch.to_string(), rev, b.clone()));
        Some(b)
    }
}

fn field_of(id: &str, row: &Map<String, Value>, field: &str) -> Option<Value> {
    if field == "id" {
        return Some(json!(id));
    }
    row.get(field).filter(|v| !v.is_null()).cloned()
}

fn conds(field: &str, c: &Value) -> CallResult<Vec<Cond>> {
    let Some(o) = c.as_object() else { return Ok(vec![Cond::Eq(c.clone())]) };
    let mut out = Vec::new();
    for (op, v) in o {
        let text = || v.as_str().map(str::to_string).ok_or_else(|| CallError::bad_args(format!("where.{field}.{op} must be text")));
        out.push(match op.as_str() {
            "eq" => Cond::Eq(v.clone()),
            "ne" => Cond::Ne(v.clone()),
            "gt" => Cond::Gt(v.clone()),
            "gte" => Cond::Gte(v.clone()),
            "lt" => Cond::Lt(v.clone()),
            "lte" => Cond::Lte(v.clone()),
            "in" => Cond::In(v.as_array().cloned().ok_or_else(|| CallError::bad_args(format!("where.{field}.in must be a list")))?),
            "prefix" => Cond::Prefix(text()?),
            "contains" => Cond::Contains(text()?.to_lowercase()),
            _ => return Err(CallError::bad_args(format!("where.{field}: unknown operator \"{op}\" (eq, ne, gt, gte, lt, lte, in, prefix, contains)"))),
        });
    }
    Ok(out)
}

/// Numbers by number, text by text, false before true; other pairs do not compare.
fn compare(a: &Value, b: &Value) -> Option<Ordering> {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64()?.partial_cmp(&y.as_f64()?),
        (Value::String(x), Value::String(y)) => Some(x.cmp(y)),
        (Value::Bool(x), Value::Bool(y)) => Some(x.cmp(y)),
        _ => None,
    }
}

/// Equal as the API means it: numbers by value (1 and 1.0), the rest as JSON.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

fn cond_holds(c: &Cond, v: Option<&Value>) -> bool {
    let ord = |want: &Value, ok: fn(Ordering) -> bool| v.and_then(|v| compare(v, want)).is_some_and(ok);
    match c {
        // null matches a field with no value.
        Cond::Eq(Value::Null) => v.is_none(),
        Cond::Ne(Value::Null) => v.is_some(),
        Cond::Eq(want) => v.is_some_and(|v| same(v, want)),
        Cond::Ne(want) => !v.is_some_and(|v| same(v, want)),
        Cond::Gt(want) => ord(want, |o| o == Ordering::Greater),
        Cond::Gte(want) => ord(want, |o| o != Ordering::Less),
        Cond::Lt(want) => ord(want, |o| o == Ordering::Less),
        Cond::Lte(want) => ord(want, |o| o != Ordering::Greater),
        Cond::In(list) => list.iter().any(|w| match (w, v) {
            (Value::Null, None) => true,
            (w, Some(v)) => same(v, w),
            _ => false,
        }),
        Cond::Prefix(p) => v.and_then(Value::as_str).is_some_and(|s| s.starts_with(p.as_str())),
        Cond::Contains(p) => match v {
            Some(Value::String(s)) => s.to_lowercase().contains(p.as_str()),
            Some(Value::Array(a)) => a.iter().any(|x| x.as_str().is_some_and(|s| s.to_lowercase() == *p)),
            _ => false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields() -> Map<String, Value> {
        json!({
            "date": { "type": "date" },
            "side": { "type": "enum", "values": ["buy", "sell"], "default": "buy" },
            "symbol": { "type": "string", "required": true },
            "qty": { "type": "number", "required": true, "min": 0 },
            "note": { "type": "string" },
            "tags": { "type": "string[]" }
        })
        .as_object()
        .unwrap()
        .clone()
    }

    fn table() -> Value {
        json!({
            "a": { "date": "2026-01-05", "side": "buy", "symbol": "FPT", "qty": 100, "tags": ["Long"] },
            "b": { "date": "2026-02-01", "side": "sell", "symbol": "FPT", "qty": 50 },
            "c": { "date": "2026-01-20", "side": "buy", "symbol": "VNM", "qty": 10.5, "note": "Sữa" },
            "d": { "side": "buy", "symbol": "HPG", "qty": 1 }
        })
    }

    fn ids(q: Value) -> (Vec<String>, usize) {
        let (rows, total) = Query::parse(&fields(), &q).unwrap().run(&table());
        (rows.iter().map(|r| r["id"].as_str().unwrap().to_string()).collect(), total)
    }

    /// The cases the SDK's tableQuery runs too (test/sdk/db.test.mjs): both give the same rows.
    #[test]
    fn queries_as_the_sdk_runs_them() {
        let fx: Value = serde_json::from_str(include_str!("../../../test/sdk/fixtures/table-queries.json")).unwrap();
        let fields = fx["fields"].as_object().unwrap().clone();
        for case in fx["cases"].as_array().unwrap() {
            let (rows, total) = Query::parse(&fields, &case["q"]).unwrap().run(&fx["table"]);
            let ids: Vec<&str> = rows.iter().map(|r| r["id"].as_str().unwrap()).collect();
            let want: Vec<&str> = case["ids"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
            assert_eq!((ids, total), (want, case["total"].as_u64().unwrap() as usize), "{}", case["q"]);
        }
        for bad in fx["bad"].as_array().unwrap() {
            assert!(Query::parse(&fields, bad).is_err(), "{bad}");
        }
    }

    /// The groups of the shared cases, and every case again through an index of each field: the
    /// same rows as looking at every row.
    #[test]
    fn groups_and_indexes_as_the_sdk_runs_them() {
        let fx: Value = serde_json::from_str(include_str!("../../../test/sdk/fixtures/table-queries.json")).unwrap();
        let fields = fx["fields"].as_object().unwrap().clone();
        for case in fx["groups"].as_array().unwrap() {
            let (groups, total) = Query::parse(&fields, &case["q"]).unwrap().groups(&fx["table"], None);
            assert_eq!((Value::Array(groups), total), (case["groups"].clone(), case["total"].as_u64().unwrap() as usize), "{}", case["q"]);
        }
        let all: Vec<String> = fields.keys().cloned().collect();
        let built = Built::new(&fx["table"], &all);
        for case in fx["cases"].as_array().unwrap() {
            let q = Query::parse(&fields, &case["q"]).unwrap();
            assert_eq!(q.run_with(&fx["table"], Some(&built)), q.run(&fx["table"]), "{}", case["q"]);
        }
        for bad in fx["badGroups"].as_array().unwrap() {
            assert!(Query::parse(&fields, bad).is_err(), "{bad}");
        }
        // Kept while the table is at that revision.
        let idx = Indexes::default();
        let a = idx.get("p\0t", "e", 1, &fx["table"], &all).unwrap();
        assert!(Arc::ptr_eq(&a, &idx.get("p\0t", "e", 1, &fx["table"], &all).unwrap()));
        assert!(!Arc::ptr_eq(&a, &idx.get("p\0t", "e", 2, &fx["table"], &all).unwrap()));
        assert!(idx.get("p\0t", "e", 2, &fx["table"], &[]).is_none());
    }

    #[test]
    fn queries() {
        assert_eq!(ids(json!({})), (vec!["a".into(), "b".into(), "c".into(), "d".into()], 4));
        assert_eq!(ids(json!({ "where": { "symbol": "FPT" } })).0, ["a", "b"]);
        assert_eq!(ids(json!({ "where": { "date": { "gte": "2026-01-10", "lt": "2026-03-01" } } })).0, ["b", "c"]);
        assert_eq!(ids(json!({ "where": { "side": { "in": ["sell"] } } })).0, ["b"]);
        assert_eq!(ids(json!({ "where": { "date": null } })).0, ["d"]);
        assert_eq!(ids(json!({ "where": { "date": { "ne": null }, "qty": { "gt": 10 } } })).0, ["a", "b", "c"]);
        assert_eq!(ids(json!({ "where": { "qty": 10.5 } })).0, ["c"]);
        assert_eq!(ids(json!({ "where": { "note": { "contains": "sữ" } } })).0, ["c"]);
        assert_eq!(ids(json!({ "where": { "tags": { "contains": "long" } } })).0, ["a"]);
        assert_eq!(ids(json!({ "where": { "id": { "prefix": "c" } } })).0, ["c"]);
        // Descending by date, the one without a date last; ties in the order added.
        assert_eq!(ids(json!({ "orderBy": "-date" })).0, ["b", "c", "a", "d"]);
        assert_eq!(ids(json!({ "orderBy": ["symbol", "-qty"] })).0, ["a", "b", "d", "c"]);
        assert_eq!(ids(json!({ "orderBy": "date", "limit": 2, "offset": 1 })), (vec!["c".into(), "b".into()], 4));
        for bad in [json!({ "where": { "price": 1 } }), json!({ "orderBy": "-price" }), json!({ "where": { "qty": { "about": 1 } } }), json!({ "limit": 0 }), json!({ "where": [] })] {
            assert!(Query::parse(&fields(), &bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_batch_is_checked_whole() {
        let row = |v: Value| v;
        // Insert: defaults filled in, nulls left out.
        let (p, ids) = put(&fields(), &table(), &[row(json!({ "id": "e", "symbol": "SSI", "qty": 3, "note": null }))], Mode::Insert).unwrap();
        assert_eq!(ids, ["e"]);
        assert_eq!(Value::Object(p), json!({ "e": { "symbol": "SSI", "qty": 3, "side": "buy" } }));
        // Update: a shallow patch; the field it removes is null in the patch.
        let (p, _) = put(&fields(), &table(), &[row(json!({ "id": "c", "qty": 12, "note": null }))], Mode::Update).unwrap();
        assert_eq!(p["c"], json!({ "date": "2026-01-20", "side": "buy", "symbol": "VNM", "qty": 12, "note": null }));
        // Replace: what the row no longer has is null.
        let (p, _) = put(&fields(), &table(), &[row(json!({ "id": "a", "symbol": "FPT", "qty": 1 }))], Mode::Replace).unwrap();
        assert_eq!(p["a"], json!({ "symbol": "FPT", "qty": 1, "date": null, "side": null, "tags": null }));
        // One wrong row: nothing.
        let e = put(&fields(), &table(), &[row(json!({ "id": "f", "symbol": "X", "qty": 1 })), row(json!({ "id": "g", "symbol": "Y", "qty": -1 }))], Mode::Upsert).unwrap_err();
        assert_eq!(e.code, "BAD_ARGS");
        assert_eq!(e.message, "rows[1].qty: must be at least 0");
        assert_eq!(put(&fields(), &table(), &[row(json!({ "id": "a", "symbol": "X", "qty": 1 }))], Mode::Insert).unwrap_err().code, "CONFLICT");
        assert_eq!(put(&fields(), &table(), &[row(json!({ "id": "zz", "qty": 1 }))], Mode::Update).unwrap_err().code, "CONFLICT");
        assert_eq!(put(&fields(), &table(), &[row(json!({ "id": "a b", "symbol": "X", "qty": 1 }))], Mode::Upsert).unwrap_err().code, "BAD_ARGS");
        assert_eq!(put(&fields(), &table(), &[row(json!({ "id": "q", "symbol": "X", "qty": 1 })), row(json!({ "id": "q", "symbol": "X", "qty": 1 }))], Mode::Upsert).unwrap_err().code, "BAD_ARGS");
        assert_eq!(put(&fields(), &table(), &[row(json!({ "id": "h", "symbol": "X", "qty": 1, "price": 2 }))], Mode::Upsert).unwrap_err().message, "rows[0].price: not a field of this table");
        assert!(put(&fields(), &table(), &[], Mode::Upsert).is_err());
    }

    #[test]
    fn a_csv_s_rows_merged_keep_the_fields_it_has_no_column_for() {
        // Settings' CSV import writes with `merge` (settings/table.rs table_write): the rows of a
        // file of fewer columns change only those, a null empties one, a new row gets defaults.
        let rows = [json!({ "id": "a", "qty": 7, "note": null }), json!({ "id": "c", "symbol": "VNM", "qty": 11, "note": null }), json!({ "id": "n", "symbol": "SSI", "qty": 2 })];
        let (p, _) = put(&fields(), &table(), &rows, Mode::Upsert).unwrap();
        assert_eq!(p["a"], json!({ "date": "2026-01-05", "side": "buy", "symbol": "FPT", "qty": 7, "tags": ["Long"] }), "its date, side, symbol and tags stay");
        assert_eq!(p["c"], json!({ "date": "2026-01-20", "side": "buy", "symbol": "VNM", "qty": 11, "note": null }), "its note emptied");
        assert_eq!(p["n"], json!({ "symbol": "SSI", "qty": 2, "side": "buy" }));
        // A required field emptied is refused, as a form's would be.
        let e = put(&fields(), &table(), &[json!({ "id": "a", "symbol": null })], Mode::Upsert).unwrap_err();
        assert_eq!(e.message, "rows[0].symbol: is required");
        // Replace, as a form writes, is refused here: the row it would leave has no symbol.
        assert_eq!(put(&fields(), &table(), &[json!({ "id": "a", "qty": 7 })], Mode::Replace).unwrap_err().message, "rows[0].symbol: is required");
    }

    #[test]
    fn whole_values() {
        assert!(check_value(&fields(), &table()).is_ok());
        assert!(check_value(&fields(), &json!({})).is_ok());
        assert_eq!(check_value(&fields(), &json!({ "x": { "symbol": "A" } })).unwrap_err().message, "row \"x\".qty: is required");
        assert!(check_value(&fields(), &json!([])).is_err());
        assert!(check_value(&fields(), &json!({ "bad id": { "symbol": "A", "qty": 1 } })).is_err());
    }
}
