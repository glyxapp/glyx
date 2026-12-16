//! What a plugin declares of its states (manifest `state`): scope, kind and shape, the keys a
//! declaration covers, and the writes and list operations a page asks for.

use super::*;

/// Who shares a state: every widget of the plugin, or one widget (`@w/<id>/<key>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Widget,
    Plugin,
}

/// How much a state is worth (docs/widget-data.md §3.3): made by the user, a mark of where the
/// UI was, or rebuilt from elsewhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    User,
    State,
    Cache,
}

/// What a state's value looks like, which decides how writes merge (docs/widget-data.md §4.4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    Value,
    Map,
    Set,
    List,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Widget => "widget",
            Scope::Plugin => "plugin",
        }
    }
}

impl Shape {
    pub fn as_str(self) -> &'static str {
        match self {
            Shape::Value => "value",
            Shape::Map => "map",
            Shape::Set => "set",
            Shape::List => "list",
        }
    }

    /// Map, set and list keep a time per item, by which `maxAge` and `max` cut them.
    pub(crate) fn has_items(self) -> bool {
        self != Shape::Value
    }
}

/// One entry of `manifest.state`, checked by plugins.rs (docs/widget-data.md §4.7, §4.8).
#[derive(Debug, Clone, PartialEq)]
pub struct Decl {
    pub name: String,
    pub scope: Scope,
    pub kind: Kind,
    pub shape: Shape,
    /// Pattern of its keys ("known:*", at most one "*"); none: the key is the name.
    pub key: Option<String>,
    pub version: u32,
    pub max_age: Option<Duration>,
    pub max: Option<usize>,
    /// Of a map: of two writes to one entry, the one with the larger value of this field stays.
    pub keep_max: Option<String>,
    pub label: Option<Value>,
    pub count: Option<Value>,
    /// Of a table (`"shape": "table"`, docs/data-tables.md): the fields of a row, as schema.rs
    /// reads them. Its shape is `Map` (stored and merged as one); every write is checked by row.
    pub fields: Option<Map<String, Value>>,
    /// The declaration as written, kept in `@meta.decl` so Settings can show it after the
    /// plugin is gone.
    pub raw: Value,
    /// The version of the plugin that declares it (manifest `version`), kept in `@meta.plugin` by
    /// each write (§8.1); empty when not known (a declaration read back from `@meta.decl`).
    pub plugin: String,
}

impl Decl {
    /// Whether `key`, as the plugin computed it (before `@w/<id>/`), is one of this state's.
    pub fn matches(&self, key: &str) -> bool {
        key_matches(self.key.as_deref().unwrap_or(&self.name), key)
    }

    /// The key when the plugin gives none: the name, or a pattern without "*".
    pub fn fixed_key(&self) -> Option<&str> {
        match self.key.as_deref() {
            None => Some(&self.name),
            Some(p) if !p.contains('*') => Some(p),
            Some(_) => None,
        }
    }

    /// Whether it is a table: a map whose entries are rows of declared fields.
    pub fn is_table(&self) -> bool {
        self.fields.is_some()
    }

    /// A cache of one widget needs no permission, like host.cache; anything shared or kept does.
    pub fn needs_storage(&self) -> bool {
        self.kind != Kind::Cache || self.scope == Scope::Plugin
    }
}

/// Whether `key` fits `pattern`: equal, or with "*" standing for at least one character.
pub fn key_matches(pattern: &str, key: &str) -> bool {
    match pattern.split_once('*') {
        None => key == pattern,
        Some((pre, suf)) => key.len() > pre.len() + suf.len() && key.starts_with(pre) && key.ends_with(suf),
    }
}

/// What the "*" of `pattern` stands for in `key` ("history:*" and "history:https://a" give
/// "https://a"); none when the pattern has no "*" or the key is not one of it.
pub(super) fn star_of<'a>(pattern: &str, key: &'a str) -> Option<&'a str> {
    let (pre, suf) = pattern.split_once('*')?;
    key_matches(pattern, key).then(|| &key[pre.len()..key.len() - suf.len()])
}

/// A write to a declared state (docs/widget-data.md §4.4.1). `default` is the page's value for
/// a key that has nothing stored yet, which a patch or ops then start from.
pub enum Write {
    Set(Value),
    Patch { patch: Value, default: Option<Value> },
    /// `Patch` only while the revision is still `rev`: one worked out from the value as read
    /// (a table's rows checked and merged against it) is not laid over a value changed since.
    PatchAt { rev: u64, patch: Value, default: Option<Value> },
    Ops { ops: Vec<Op>, default: Option<Value> },
    /// Replaces the value only while its revision is still this one.
    Cas(u64, Value),
    /// `Cas` of a value a page brought to its data version (`migrate`, or one read as it is):
    /// when it raises the version, each item that stays keeps its time, since reshaping it is no
    /// edit, and an import's item times (§9.4) and `maxAge` still count from when it was made.
    Upgrade(u64, Value),
    /// Back to the page's default; the revision still goes up.
    Delete,
}

/// One step of `state.ops`: add / remove for a set, by id for a list.
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Add(Vec<Value>),
    Remove(Vec<Value>),
    Insert { item: Value, at: At },
    Update { id: String, patch: Map<String, Value> },
    RemoveIds(Vec<String>),
    Move { id: String, to: At },
}

/// Where a list item goes.
#[derive(Debug, Clone, PartialEq)]
pub enum At {
    Start,
    End,
    Index(usize),
    After(String),
}

impl Op {
    pub fn parse(v: &Value, shape: Shape) -> CallResult<Op> {
        let op = v.get("op").and_then(Value::as_str).unwrap_or("");
        let id = || v.get("id").and_then(Value::as_str).map(str::to_string).ok_or_else(|| CallError::bad_args(format!("{op}: \"id\" must be a string")));
        let values = || -> CallResult<Vec<Value>> {
            let list = v.get("values").and_then(Value::as_array).ok_or_else(|| CallError::bad_args(format!("{op}: \"values\" must be a list")))?;
            if list.iter().any(|x| !x.is_string() && !x.is_number()) {
                return Err(CallError::bad_args("a set holds strings and numbers"));
            }
            Ok(list.clone())
        };
        Ok(match (shape, op) {
            (Shape::Set, "add") => Op::Add(values()?),
            (Shape::Set, "remove") => Op::Remove(values()?),
            (Shape::List, "insert") => {
                let item = v.get("item").filter(|i| i.get("id").is_some_and(Value::is_string));
                let item = item.ok_or_else(|| CallError::bad_args("insert: \"item\" must be an object with a string \"id\""))?;
                Op::Insert { item: item.clone(), at: At::parse(v.get("at"))?.unwrap_or(At::End) }
            }
            (Shape::List, "update") => {
                let patch = v.get("patch").and_then(Value::as_object).ok_or_else(|| CallError::bad_args("update: \"patch\" must be an object"))?;
                Op::Update { id: id()?, patch: patch.clone() }
            }
            (Shape::List, "remove") => {
                let ids = v.get("ids").and_then(Value::as_array).filter(|a| a.iter().all(Value::is_string));
                let ids = ids.ok_or_else(|| CallError::bad_args("remove: \"ids\" must be a list of ids"))?;
                Op::RemoveIds(ids.iter().filter_map(Value::as_str).map(str::to_string).collect())
            }
            (Shape::List, "move") => {
                let to = At::parse(v.get("to"))?.ok_or_else(|| CallError::bad_args("move: \"to\" is required"))?;
                Op::Move { id: id()?, to }
            }
            (s, op) => return Err(CallError::bad_args(format!("op \"{op}\" does not apply to a {}", s.as_str()))),
        })
    }
}

impl At {
    pub(super) fn parse(v: Option<&Value>) -> CallResult<Option<At>> {
        Ok(Some(match v {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::String(s)) if s == "start" => At::Start,
            Some(Value::String(s)) if s == "end" => At::End,
            Some(Value::Number(n)) if n.as_u64().is_some() => At::Index(n.as_u64().unwrap_or(0) as usize),
            Some(v) => match v.get("after").and_then(Value::as_str) {
                Some(id) => At::After(id.to_string()),
                None => return Err(CallError::bad_args("a place in a list is an index, \"start\", \"end\" or { \"after\": id }")),
            },
        }))
    }

    /// The index in `list` (which no longer holds the item being placed); `None` when the item
    /// it should follow is not there.
    pub(super) fn index(&self, list: &[Value]) -> Option<usize> {
        match self {
            At::Start => Some(0),
            At::End => Some(list.len()),
            At::Index(i) => Some((*i).min(list.len())),
            At::After(id) => list.iter().position(|x| x.get("id").and_then(Value::as_str) == Some(id)).map(|i| i + 1),
        }
    }
}

/// A state's value with what a page compares it by (docs/widget-data.md §4.4.1).
#[derive(Debug, Clone, PartialEq)]
pub struct Loaded {
    pub value: Value,
    pub v: u32,
    pub rev: u64,
    pub epoch: String,
    /// An imported value the page brings up to its version and merges (`@import/<key>`, §9.4):
    /// `{ v, value, at, take }`.
    pub held: Option<Value>,
    /// Items this load gave a time, as they had none (data from before states were declared):
    /// the page may tell their real ones (`state_dates`).
    pub stamped: Vec<String>,
}

/// What a write left: the new revision and value (null: back to the default), and the data
/// version the value is at. A page told of a value the host wrote at an older version (an import,
/// a restore, a merged row) brings it to its own with `migrate` before it shows it (§9.4).
#[derive(Debug, Clone, PartialEq)]
pub struct Written {
    pub rev: u64,
    pub epoch: String,
    pub value: Value,
    pub v: u32,
}
