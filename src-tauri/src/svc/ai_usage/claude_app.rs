//! The plan limits the Claude desktop app writes down for itself: `plan-usage-history.json` in its
//! folder, a sample every quarter of an hour or so while it runs. Read with no sign-in and no
//! request, so the quota stays known while Claude Code's sign-in is expired or there is none
//! (docs/ai-usage.md). It says how much was used, not when a limit starts over.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

const FILE: &str = "plan-usage-history.json";
/// An exact reading (the usage API, the status line) is better than the app's until it is this much
/// older: it also knows the reset times, and its percentages are not rounded.
const PREFER_EXACT: i64 = 15 * 60;
/// Key in a sample's `u`, key of `rate_limits`, length of the window in seconds.
const WINDOWS: [(&str, &str, i64); 2] = [("fh", "five_hour", 5 * 3600), ("sd", "seven_day", 7 * 86_400)];

/// The newest reading of the app, as `(taken at, rate_limits)`. `org`: the organization Claude Code
/// is signed in to; samples of another account's are not this quota.
pub fn latest(org: Option<&str>) -> Option<(i64, Value)> {
    files().iter().filter_map(|f| parse(&std::fs::read(f).ok()?, org)).max_by_key(|(at, _)| *at)
}

/// `%APPDATA%\Claude`, and `%LOCALAPPDATA%\Claude-Data\<edition>` of the app's other editions.
fn files() -> Vec<PathBuf> {
    let dir = |v: &str| std::env::var_os(v).map(PathBuf::from);
    let editions = dir("LOCALAPPDATA").and_then(|d| std::fs::read_dir(d.join("Claude-Data")).ok());
    let editions = editions.into_iter().flatten().flatten().map(|e| e.path());
    dir("APPDATA").map(|d| d.join("Claude")).into_iter().chain(editions).map(|d| d.join(FILE)).filter(|f| f.is_file()).collect()
}

/// `{ samples: [{ t: ms, org, u: { fh: %, sd: % } }] }`; None for anything else.
fn parse(bytes: &[u8], org: Option<&str>) -> Option<(i64, Value)> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let ours = |s: &&Value| match (org, s.get("org").and_then(Value::as_str)) {
        (Some(a), Some(b)) => a == b,
        _ => true,
    };
    let samples = v.get("samples")?.as_array()?.iter().filter(ours);
    let (at, used) = samples.filter_map(|s| Some((s.get("t")?.as_i64()? / 1000, s.get("u")?.as_object()?))).max_by_key(|(at, _)| *at)?;
    let mut limits = Map::new();
    for (key, name, _) in WINDOWS {
        if let Some(n) = used.get(key).and_then(Value::as_f64) {
            limits.insert(name.into(), json!({ "utilization": n.clamp(0.0, 100.0) }));
        }
    }
    (!limits.is_empty()).then_some((at, Value::Object(limits)))
}

/// The reading to show: the exact one, unless the app's is `PREFER_EXACT` newer. That one then gets
/// each reset time the exact one knew and that was still ahead when the app wrote, since it is the
/// same window; a limit whose whole length has passed since, with no such time, is left out:
/// it started over at some point, and what was used of it then is not known.
pub fn merge(exact: Option<(i64, Value)>, app: Option<(i64, Value)>, now: i64) -> Option<(i64, Value)> {
    let Some((at, mut limits)) = app else { return exact };
    if exact.as_ref().is_some_and(|(t, _)| at - t < PREFER_EXACT) {
        return exact;
    }
    let out = limits.as_object_mut()?;
    for (_, name, length) in WINDOWS {
        let Some(w) = out.get_mut(name) else { continue };
        let known = exact.as_ref().and_then(|(_, rl)| rl.get(name)?.get("resets_at")).filter(|r| super::epoch_of(r).is_some_and(|r| r > at));
        match known {
            Some(r) => w["resets_at"] = r.clone(),
            None if now - at >= length => {
                out.remove(name);
            }
            None => {}
        }
    }
    if out.is_empty() {
        return exact;
    }
    Some((at, limits))
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &[u8] = br#"{"version":2,"samples":[{"t":100000000,"org":"a","u":{"fh":9,"sd":28}},{"t":101000000,"org":"a","u":{"fh":12,"sd":29}},{"t":102000000,"org":"b","u":{"sd":70}}]}"#;

    #[test]
    fn reads_the_newest_sample_of_the_account() {
        assert_eq!(parse(APP, Some("a")), Some((101_000, json!({ "five_hour": { "utilization": 12.0 }, "seven_day": { "utilization": 29.0 } }))));
        // Not known which account Claude Code uses: the newest one.
        assert_eq!(parse(APP, None).unwrap().0, 102_000);
        assert_eq!(parse(APP, Some("c")), None);
        for bad in ["", "[]", "{}", r#"{"samples":[]}"#, r#"{"samples":[{"t":1,"u":{}}]}"#, r#"{"samples":[{"t":"x","u":{"sd":1}}]}"#] {
            assert_eq!(parse(bad.as_bytes(), None), None, "{bad}");
        }
    }

    #[test]
    fn an_exact_reading_wins_until_it_is_old() {
        let app = |at: i64| Some((at, json!({ "seven_day": { "utilization": 40.0 } })));
        let exact = Some((10_000, json!({ "seven_day": { "utilization": 38.4, "resets_at": 50_000 } })));
        assert_eq!(merge(exact.clone(), None, 10_000), exact);
        assert_eq!(merge(exact.clone(), app(10_000 + PREFER_EXACT - 1), 12_000), exact);
        // Newer: its number, with the reset time of the same window.
        let (at, rl) = merge(exact.clone(), app(20_000), 21_000).unwrap();
        assert_eq!((at, &rl["seven_day"]), (20_000, &json!({ "utilization": 40.0, "resets_at": 50_000 })));
        // Written after that reset: another window, whose reset nobody told.
        assert_eq!(merge(exact, app(60_000), 61_000).unwrap().1["seven_day"], json!({ "utilization": 40.0 }));
    }

    #[test]
    fn a_limit_that_must_have_started_over_is_left_out() {
        let app = Some((0, json!({ "five_hour": { "utilization": 90.0 }, "seven_day": { "utilization": 40.0 } })));
        let rl = merge(None, app.clone(), 5 * 3600).unwrap().1;
        assert!(rl.get("five_hour").is_none() && rl.get("seven_day").is_some());
        assert_eq!(merge(None, app, 7 * 86_400), None);
    }
}
