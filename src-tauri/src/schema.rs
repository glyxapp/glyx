//! Checks a widget's `config` against its plugin's manifest schema (docs/settings.md §4–5).

use serde_json::{Map, Value};

use crate::config::parse_duration;

/// What is wrong with one widget's config. `errors` stop the widget (status "invalid"),
/// `missing` required fields stop it until filled in (status "setup"), `warnings` do not.
#[derive(Debug, Default, PartialEq)]
pub struct Report {
    pub errors: Vec<String>,
    pub missing: Vec<String>,
    pub warnings: Vec<String>,
}

const TYPES: [&str; 14] =
    ["string", "number", "boolean", "enum", "enum[]", "string[]", "url", "url[]", "duration", "color", "timezone", "secret", "list", "date"];

/// The types a field of a table may have (docs/data-tables.md §4): no secret (Settings keeps
/// those) and no list (a table does not hold tables).
const FIELD_TYPES: [&str; 11] = ["string", "number", "boolean", "enum", "enum[]", "string[]", "url", "duration", "color", "timezone", "date"];
/// A text field of a table without `maxLength` holds at most this many characters.
const FIELD_TEXT_MAX: u64 = 4000;
/// A table declares at most this many fields.
pub const MAX_FIELDS: usize = 64;

/// Problems in the schema itself, reported once per plugin when it is discovered.
pub fn check_schema(schema: &Map<String, Value>) -> Vec<String> {
    let mut out = Vec::new();
    check_schema_at(schema, "config", &mut out);
    out
}

fn check_schema_at(schema: &Map<String, Value>, at: &str, out: &mut Vec<String>) {
    for (key, spec) in schema {
        let path = format!("{at}.{key}");
        let ty = spec.get("type").and_then(Value::as_str).unwrap_or("");
        if !TYPES.contains(&ty) {
            out.push(format!("{path}: unknown type \"{ty}\""));
            continue;
        }
        // Secrets are stored per widget and field, or per row of a top-level list by reference
        // (svc::secret), so not deeper than that.
        if ty == "secret" && at != "config" && !(at.starts_with("config.") && at.ends_with("[]") && !at[7..at.len() - 2].contains(['.', '['])) {
            out.push(format!("{path}: secret is only allowed as a top-level option or a field of a top-level list"));
        }
        if ty.starts_with("enum") && !spec.get("values").is_some_and(Value::is_array) {
            out.push(format!("{path}: {ty} needs \"values\""));
        }
        if ty == "list" {
            match spec.get("item").and_then(Value::as_object) {
                Some(item) => check_schema_at(item, &format!("{path}[]"), out),
                None => out.push(format!("{path}: list needs \"item\"")),
            }
        }
        if let Some(d) = spec.get("default") {
            if let Err(e) = check_value(spec, d) {
                out.push(format!("{path}: default {e}"));
            }
        }
    }
}

/// Checks the user's values (before defaults are applied).
pub fn check(schema: &Map<String, Value>, user: &Value) -> Report {
    let mut r = Report::default();
    match user {
        Value::Null => check_map(schema, &Map::new(), "config", &mut r),
        Value::Object(map) => check_map(schema, map, "config", &mut r),
        _ => r.errors.push("config must be a map of options".into()),
    }
    r
}

fn check_map(schema: &Map<String, Value>, user: &Map<String, Value>, at: &str, r: &mut Report) {
    for key in user.keys().filter(|k| !schema.contains_key(*k)) {
        r.warnings.push(format!("{at}.{key}: unknown option, ignored by this plugin"));
    }
    for (key, spec) in schema {
        let path = format!("{at}.{key}");
        let value = user.get(key).filter(|v| !v.is_null());
        let required = spec.get("required").and_then(Value::as_bool).unwrap_or(false);
        let Some(value) = value else {
            if required && spec.get("default").is_none_or(is_empty) {
                r.missing.push(path);
            }
            continue;
        };
        if let Err(e) = check_value(spec, value) {
            r.errors.push(format!("{path}: {e}"));
            continue;
        }
        if required && is_empty(value) {
            r.missing.push(path.clone());
        }
        if spec.get("type").and_then(Value::as_str) == Some("list") {
            if let (Some(item), Some(rows)) = (spec.get("item").and_then(Value::as_object), value.as_array()) {
                for (i, row) in rows.iter().enumerate() {
                    match row.as_object() {
                        Some(row) => check_map(item, row, &format!("{path}[{i}]"), r),
                        None => r.errors.push(format!("{path}[{i}]: must be a map")),
                    }
                }
            }
        }
    }
}

fn is_empty(v: &Value) -> bool {
    match v {
        Value::Null => true,
        Value::String(s) => s.trim().is_empty(),
        Value::Array(a) => a.is_empty(),
        _ => false,
    }
}

/// Checks one value against its field spec; list items are checked by the caller.
fn check_value(spec: &Value, v: &Value) -> Result<(), String> {
    let ty = spec.get("type").and_then(Value::as_str).unwrap_or("");
    let values = || spec.get("values").and_then(Value::as_array).cloned().unwrap_or_default();
    match ty {
        "string" | "timezone" | "secret" => {
            let s = v.as_str().ok_or("must be text")?;
            if let Some(max) = spec.get("maxLength").and_then(Value::as_u64) {
                if s.chars().count() as u64 > max {
                    return Err(format!("must be at most {max} characters"));
                }
            }
            Ok(())
        }
        "number" => {
            let n = v.as_f64().ok_or("must be a number")?;
            if let Some(min) = spec.get("min").and_then(Value::as_f64).filter(|m| n < *m) {
                return Err(format!("must be at least {min}"));
            }
            if let Some(max) = spec.get("max").and_then(Value::as_f64).filter(|m| n > *m) {
                return Err(format!("must be at most {max}"));
            }
            Ok(())
        }
        "boolean" => v.as_bool().map(|_| ()).ok_or_else(|| "must be true or false".into()),
        "enum" => one_of(&values(), v),
        "enum[]" => each(v, |item| one_of(&values(), item)),
        "string[]" => each(v, |item| item.as_str().map(|_| ()).ok_or_else(|| "must be text".into())),
        "url" => check_url(spec, v),
        "url[]" => each(v, |item| check_url(spec, item)),
        "duration" => {
            let s = v.as_str().ok_or("must be a duration such as 30s, 5m or 1h")?;
            parse_duration(s).map(|_| ()).ok_or_else(|| format!("invalid duration \"{s}\" (use e.g. 30s, 5m, 1h)"))
        }
        "color" => {
            let s = v.as_str().unwrap_or("");
            let hex = s.strip_prefix('#').unwrap_or("");
            if matches!(hex.len(), 3 | 6) && hex.chars().all(|c| c.is_ascii_hexdigit()) {
                Ok(())
            } else {
                Err("must be a color like #7aa2f7".into())
            }
        }
        "list" => v.as_array().map(|_| ()).ok_or_else(|| "must be a list".into()),
        "date" => {
            let s = v.as_str().filter(|s| is_date(s)).ok_or("must be a date as YYYY-MM-DD")?;
            if let Some(min) = spec.get("min").and_then(Value::as_str).filter(|m| s < *m) {
                return Err(format!("must be {min} or later"));
            }
            if let Some(max) = spec.get("max").and_then(Value::as_str).filter(|m| s > *m) {
                return Err(format!("must be {max} or earlier"));
            }
            Ok(())
        }
        // Unknown types are reported against the manifest, not the user's config.
        _ => Ok(()),
    }
}

/// A day that exists, as YYYY-MM-DD.
pub fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let (y, m, d) = (s[0..4].parse::<u32>().unwrap_or(0), s[5..7].parse::<u32>().unwrap_or(0), s[8..10].parse::<u32>().unwrap_or(0));
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    y >= 1 && (1..=days).contains(&d)
}

/// Whether `name` may name a field of a table: a–z, then letters, digits or _, up to 32, not "id".
pub fn field_name_ok(name: &str) -> bool {
    name != "id" && name.len() <= 32 && name.starts_with(|c: char| c.is_ascii_lowercase()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Problems in the fields of a table (manifest `state.<name>.fields`, docs/data-tables.md §4).
pub fn check_fields(fields: &Map<String, Value>, at: &str) -> Vec<String> {
    let mut out = Vec::new();
    if fields.is_empty() || fields.len() > MAX_FIELDS {
        out.push(format!("{at}: a table has 1–{MAX_FIELDS} fields"));
    }
    for (name, spec) in fields {
        let path = format!("{at}.{name}");
        if !field_name_ok(name) {
            out.push(format!("{path}: a field's name is a letter a–z, then up to 31 letters, digits or _, and not \"id\""));
        }
        let ty = spec.get("type").and_then(Value::as_str).unwrap_or("");
        if !FIELD_TYPES.contains(&ty) {
            out.push(format!("{path}: type \"{ty}\" cannot be a field of a table (use one of {})", FIELD_TYPES.join(", ")));
            continue;
        }
        if ty.starts_with("enum") && !spec.get("values").is_some_and(Value::is_array) {
            out.push(format!("{path}: {ty} needs \"values\""));
        }
        if ty == "date" {
            for k in ["min", "max"] {
                if spec.get(k).is_some_and(|v| !v.as_str().is_some_and(is_date)) {
                    out.push(format!("{path}: {k} of a date is a date as YYYY-MM-DD"));
                }
            }
        }
        if spec.get("index").is_some_and(|v| !v.is_boolean()) {
            out.push(format!("{path}: index must be true or false"));
        }
        if let Some(d) = spec.get("default") {
            if let Err(e) = check_value(spec, d) {
                out.push(format!("{path}: default {e}"));
            }
        }
    }
    out
}

/// Checks one row of a table (without its id) against its fields: no field it does not declare,
/// each value of its type, the required ones there. The first problem, as "<field>: <why>".
pub fn check_row(fields: &Map<String, Value>, row: &Map<String, Value>) -> Result<(), String> {
    if let Some(k) = row.keys().find(|k| !fields.contains_key(*k)) {
        return Err(format!("{k}: not a field of this table"));
    }
    for (name, spec) in fields {
        let value = row.get(name).filter(|v| !v.is_null());
        let required = spec.get("required").and_then(Value::as_bool).unwrap_or(false);
        let Some(value) = value else {
            if required {
                return Err(format!("{name}: is required"));
            }
            continue;
        };
        check_value(spec, value).map_err(|e| format!("{name}: {e}"))?;
        if required && is_empty(value) {
            return Err(format!("{name}: is required"));
        }
        let text_max = spec.get("maxLength").and_then(Value::as_u64).unwrap_or(FIELD_TEXT_MAX);
        let long = |s: &str| s.chars().count() as u64 > text_max;
        let too_long = match value {
            Value::String(s) => long(s),
            Value::Array(a) => a.iter().any(|x| x.as_str().is_some_and(long)),
            _ => false,
        };
        if too_long {
            return Err(format!("{name}: must be at most {text_max} characters"));
        }
    }
    Ok(())
}

/// A new row with the defaults of the fields it does not give.
pub fn with_defaults(fields: &Map<String, Value>, row: &mut Map<String, Value>) {
    for (name, spec) in fields {
        if row.get(name).is_none_or(Value::is_null) {
            if let Some(d) = spec.get("default") {
                row.insert(name.clone(), d.clone());
            }
        }
    }
}

fn each(v: &Value, f: impl Fn(&Value) -> Result<(), String>) -> Result<(), String> {
    let items = v.as_array().ok_or("must be a list")?;
    for (i, item) in items.iter().enumerate() {
        f(item).map_err(|e| format!("item {}: {e}", i + 1))?;
    }
    Ok(())
}

fn one_of(values: &[Value], v: &Value) -> Result<(), String> {
    if values.contains(v) {
        return Ok(());
    }
    let list: Vec<String> = values.iter().map(|x| x.as_str().map_or_else(|| x.to_string(), str::to_string)).collect();
    Err(format!("must be one of {}", list.join(", ")))
}

fn check_url(spec: &Value, v: &Value) -> Result<(), String> {
    let s = v.as_str().ok_or("must be a URL")?;
    let url = url::Url::parse(s).map_err(|_| format!("\"{s}\" is not a valid URL"))?;
    let schemes: Vec<&str> = spec
        .get("schemes")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_else(|| vec!["https", "http"]);
    if schemes.contains(&url.scheme()) {
        Ok(())
    } else {
        Err(format!("\"{s}\" must start with {}", schemes.iter().map(|s| format!("{s}://")).collect::<Vec<_>>().join(" or ")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schema() -> Map<String, Value> {
        json!({
            "limit": { "type": "number", "default": 10, "min": 1, "max": 50 },
            "layout": { "type": "enum", "values": ["list", "grid"], "default": "list" },
            "feeds": { "type": "url[]", "default": [] },
            "targets": {
                "type": "list", "required": true,
                "item": { "name": { "type": "string" }, "url": { "type": "url", "required": true } }
            }
        })
        .as_object()
        .unwrap()
        .clone()
    }

    #[test]
    fn valid_config_has_no_issues() {
        let r = check(&schema(), &json!({ "limit": 12, "targets": [{ "name": "a", "url": "https://a.dev" }] }));
        assert_eq!(r, Report::default());
    }

    #[test]
    fn errors_and_warnings() {
        let r = check(&schema(), &json!({
            "limit": 500, "layout": "table", "feeds": ["ftp://x.org"], "colour": 1,
            "targets": [{ "url": "nope" }]
        }));
        assert_eq!(r.errors.len(), 4, "{:?}", r.errors);
        assert!(r.errors[0].starts_with("config.limit: must be at most 50"));
        assert_eq!(r.warnings, ["config.colour: unknown option, ignored by this plugin"]);
        assert!(check(&schema(), &json!("x")).errors.len() == 1);
    }

    #[test]
    fn missing_required() {
        assert_eq!(check(&schema(), &Value::Null).missing, ["config.targets"]);
        assert_eq!(check(&schema(), &json!({ "targets": [] })).missing, ["config.targets"]);
        assert_eq!(check(&schema(), &json!({ "targets": [{ "name": "a" }] })).missing, ["config.targets[0].url"]);
    }

    #[test]
    fn schema_problems() {
        let bad = json!({
            "a": { "type": "text" },
            "b": { "type": "enum" },
            "c": { "type": "list" },
            "d": { "type": "number", "default": "ten" },
            "e": { "type": "list", "item": { "rows": { "type": "list", "item": { "key": { "type": "secret" } } } } }
        });
        assert_eq!(check_schema(bad.as_object().unwrap()).len(), 5);
        // A secret in a row of a top-level list is kept by reference (svc::secret).
        let rows = json!({ "calendars": { "type": "list", "item": { "url": { "type": "secret" } } } });
        assert!(check_schema(rows.as_object().unwrap()).is_empty());
        assert!(check_schema(&schema()).is_empty());
    }

    #[test]
    fn dates() {
        assert!(is_date("2026-11-28") && is_date("2024-02-29"));
        assert!(!is_date("2026-02-29") && !is_date("2026-13-01") && !is_date("2026-1-01") && !is_date("26-11-28x") && !is_date("2026-11-00"));
        let spec = json!({ "type": "date", "min": "2020-01-01" });
        assert!(check_value(&spec, &json!("2026-11-28")).is_ok());
        assert_eq!(check_value(&spec, &json!("2019-12-31")).unwrap_err(), "must be 2020-01-01 or later");
        assert_eq!(check_value(&spec, &json!("28/11/2026")).unwrap_err(), "must be a date as YYYY-MM-DD");
    }

    fn fields() -> Map<String, Value> {
        json!({
            "date": { "type": "date" },
            "side": { "type": "enum", "values": ["buy", "sell"], "default": "buy" },
            "symbol": { "type": "string", "required": true, "maxLength": 8 },
            "qty": { "type": "number", "required": true, "min": 0 },
            "tags": { "type": "string[]" }
        })
        .as_object()
        .unwrap()
        .clone()
    }

    #[test]
    fn table_fields_and_rows() {
        assert!(check_fields(&fields(), "state.t.fields").is_empty());
        let bad = json!({ "id": { "type": "string" }, "Big": { "type": "string" }, "key": { "type": "secret" }, "rows": { "type": "list", "item": {} }, "d": { "type": "date", "min": "soon" } });
        assert_eq!(check_fields(bad.as_object().unwrap(), "f").len(), 5);
        assert_eq!(check_fields(&Map::new(), "f").len(), 1);
        let row = |v: Value| v.as_object().unwrap().clone();
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "FPT", "qty": 1, "date": "2026-01-02", "tags": ["a"] }))), Ok(()));
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "FPT" }))).unwrap_err(), "qty: is required");
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": " ", "qty": 1 }))).unwrap_err(), "symbol: is required");
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "FPT", "qty": "1" }))).unwrap_err(), "qty: must be a number");
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "FPT", "qty": 1, "fee": 2 }))).unwrap_err(), "fee: not a field of this table");
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "TOOLONGSYM", "qty": 1 }))).unwrap_err(), "symbol: must be at most 8 characters");
        assert_eq!(check_row(&fields(), &row(json!({ "symbol": "FPT", "qty": -1 }))).unwrap_err(), "qty: must be at least 0");
        let mut r = row(json!({ "symbol": "FPT", "qty": 1, "side": null }));
        with_defaults(&fields(), &mut r);
        assert_eq!(r["side"], json!("buy"));
    }
}
