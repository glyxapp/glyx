//! The order of a list as data of its items (docs/sync.md §7.9). A list's value is an array, and
//! its order was nobody's: when two computers changed one list, the order of the computer that
//! merged stayed, and what the other had moved was lost without a word.
//!
//! Each item has a **place**: a text that sorts where the item stands, made so that another can
//! always be made between two (`between`), and the time the item was last put there. They are
//! kept by key with the revision (`@meta.pos[<key>] = { id: [place, time] }`, disk.rs `BY_KEY`).
//! A write gives a place to the items it put in or moved, and leaves the others theirs
//! (`assign`); a merge takes, for each item, the place set later, and the list is its items in
//! the order of their places (`merged`).

use std::collections::HashMap;

use serde_json::{json, Map, Value};

const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/// A place starts with a number of this many digits, so a list grown at its end gets places of
/// one length; what is made between two neighbours gets a tail after it.
const HEAD: usize = 6;
/// The distance between the places a list is first given, and of one added at its end.
const STEP: u64 = 62 * 62;

fn digit(c: u8) -> u64 {
    DIGITS.iter().position(|d| *d == c).unwrap_or(0) as u64
}

fn head(n: u64) -> String {
    let mut n = n.min(62u64.pow(HEAD as u32) - 1);
    let mut out = [b'0'; HEAD];
    for slot in out.iter_mut().rev() {
        *slot = DIGITS[(n % 62) as usize];
        n /= 62;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parts(place: &str) -> (u64, &str) {
    // A place is digits and letters of ASCII. One that is not (a file edited by hand, another
    // computer's) is no place: cut by bytes as the others are, it was cut inside a character,
    // which stops the program, and in a release build that ends Glyx at each write to the list.
    let place = if place.is_ascii() { place } else { "" };
    let (h, tail) = place.split_at(place.len().min(HEAD));
    (h.bytes().fold(0, |n, c| n * 62 + digit(c)), tail)
}

/// A tail after `lo` and, when given, before `hi`; never one that ends in the lowest digit, after
/// which nothing could be put.
fn tail_between(lo: &str, hi: Option<&str>) -> String {
    let Some(hi) = hi else { return format!("{lo}V") };
    let (l, h) = (lo.as_bytes(), hi.as_bytes());
    let same = l.iter().zip(h).take_while(|(a, b)| a == b).count();
    if same == l.len() {
        // `lo` is the start of `hi`: zeros as far as `hi` has them, then a digit under its next.
        let rest = &h[same..];
        let zeros = rest.iter().take_while(|c| **c == b'0').count();
        let next = rest.get(zeros).map_or(1, |c| digit(*c));
        let fill = "0".repeat(zeros);
        return if next >= 2 { format!("{lo}{fill}{}", DIGITS[(next / 2) as usize] as char) } else { format!("{lo}{fill}0V") };
    }
    // `hi` is the start of `lo`, or the same: not after it, as places written by another
    // computer can be (two at one place). One after `lo`, rather than reading past `hi`'s end.
    if same == h.len() {
        return format!("{lo}V");
    }
    let (a, b) = (digit(l[same]), digit(h[same]));
    if b > a + 1 {
        return format!("{}{}", &lo[..same], DIGITS[((a + b) / 2) as usize] as char);
    }
    format!("{lo}V")
}

/// A place after `a` and before `b` (None: the start, the end).
pub fn between(a: Option<&str>, b: Option<&str>) -> String {
    match (a.map(parts), b.map(parts)) {
        (None, None) => head(STEP),
        (Some((ha, _)), None) => head(ha + STEP),
        (None, Some((hb, tb))) => {
            if hb >= 2 {
                head(hb / 2)
            } else if hb == 1 {
                format!("{}V", head(0))
            } else {
                format!("{}{}", head(0), tail_between("", Some(tb)))
            }
        }
        (Some((ha, ta)), Some((hb, tb))) => {
            if hb > ha + 1 {
                head((ha + hb) / 2)
            } else if hb == ha + 1 {
                format!("{}{}", head(ha), tail_between(ta, None))
            } else {
                format!("{}{}", head(ha), tail_between(ta, Some(tb)))
            }
        }
    }
}

/// The places of the items of list `key` (`@meta.pos[<key>]`); none for a list written before
/// places were kept, or by a Glyx from before them.
pub fn pos_of(m: &Map<String, Value>, key: &str) -> Map<String, Value> {
    m.get(super::META).and_then(|meta| meta.get("pos")).and_then(|p| p.get(key)).and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Keeps `pos` as the places of list `key`; None: the key keeps none (it is no list, or is gone).
pub fn put_pos(m: &mut Map<String, Value>, key: &str, pos: Option<Map<String, Value>>) {
    let meta = super::write::meta(m);
    match pos.filter(|p| !p.is_empty()) {
        Some(pos) => {
            let all = meta.entry("pos").or_insert(Value::Null);
            if !all.is_object() {
                *all = json!({});
            }
            all[key] = Value::Object(pos);
        }
        None => {
            let none_left = meta.get_mut("pos").and_then(Value::as_object_mut).is_some_and(|all| {
                all.shift_remove(key);
                all.is_empty()
            });
            if none_left {
                meta.shift_remove("pos");
            }
        }
    }
}

/// The ids of a list's items, in its order.
pub fn ids_of(list: &Value) -> Vec<String> {
    list.as_array().into_iter().flatten().filter_map(|x| x.get("id").and_then(Value::as_str).map(String::from)).collect()
}

fn place_of(pos: &Map<String, Value>, id: &str) -> Option<(String, u64)> {
    let p = pos.get(id)?;
    Some((p.get(0)?.as_str()?.to_string(), p.get(1).and_then(Value::as_u64).unwrap_or(0)))
}

/// The places of `ids`, a list in its order, given those it had (`old`): an item that still
/// stands in order among the others keeps its place and its time; one put in or moved gets a
/// place between its neighbours, at `now`. A list with no places yet gets them all, at time 0:
/// two computers that give places to the same list give the same ones, and a move made on
/// either is later than both.
pub fn assign(ids: &[String], old: &Map<String, Value>, now: u64) -> Map<String, Value> {
    let had: Vec<Option<(String, u64)>> = ids.iter().map(|id| place_of(old, id)).collect();
    if had.iter().all(Option::is_none) {
        return ids.iter().enumerate().map(|(i, id)| (id.clone(), json!([head((i as u64 + 1) * STEP), 0]))).collect();
    }
    // The longest run of items whose places are already in order: those stay; the fewest move.
    let mut tails: Vec<usize> = Vec::new();
    let mut prev: Vec<Option<usize>> = vec![None; ids.len()];
    for (i, h) in had.iter().enumerate() {
        let Some((p, _)) = h else { continue };
        let at = tails.partition_point(|t| had[*t].as_ref().is_some_and(|(q, _)| q < p));
        prev[i] = at.checked_sub(1).map(|a| tails[a]);
        if at == tails.len() {
            tails.push(i);
        } else {
            tails[at] = i;
        }
    }
    let mut keeps = vec![false; ids.len()];
    let mut walk = tails.last().copied();
    while let Some(i) = walk {
        keeps[i] = true;
        walk = prev[i];
    }
    // For each item, the place of the next one that keeps its own.
    let mut next_kept: Vec<Option<&str>> = vec![None; ids.len()];
    let mut seen: Option<&str> = None;
    for i in (0..ids.len()).rev() {
        next_kept[i] = seen;
        if keeps[i] {
            seen = had[i].as_ref().map(|(p, _)| p.as_str());
        }
    }
    let mut out = Map::new();
    let mut last: Option<String> = None;
    for (i, id) in ids.iter().enumerate() {
        let (place, t) = match (&had[i], keeps[i]) {
            (Some((p, t)), true) => (p.clone(), *t),
            _ => (between(last.as_deref(), next_kept[i]), now),
        };
        out.insert(id.clone(), json!([place, t]));
        last = Some(place);
    }
    out
}

/// The place and id of the last placed item at or before one of a list; None before the first.
type Anchor = Option<(String, String)>;

/// A list that two computers changed, in one order: each item at the place set later of the two
/// it has (the larger place when both were set at once, so both computers choose the same), the
/// items sorted by place, then by id. Returns the places, and whether the order is not `list`'s.
pub fn merged(list: &mut [Value], mine: &Map<String, Value>, theirs: &Map<String, Value>, now: u64) -> (Map<String, Value>, bool) {
    let id_of = |x: &Value| x.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let before: Vec<String> = list.iter().map(id_of).collect();
    let mut chosen: HashMap<String, (String, u64)> = HashMap::new();
    for id in &before {
        let pick = match (place_of(mine, id), place_of(theirs, id)) {
            (Some(a), Some(b)) => Some(if (b.1, &b.0) > (a.1, &a.0) { b } else { a }),
            (a, b) => a.or(b),
        };
        if let Some(p) = pick {
            chosen.insert(id.clone(), p);
        }
    }
    // An item with no place on either computer stays after the placed one before it (`anchor`),
    // in the order it had; one before any placed item stays at the start. It is given a place of
    // its own by `assign`, between its neighbours, rather than a made-up one that sorts where it
    // does not stand ("~" after the last digit took the first item to the end).
    let mut anchor: Option<(String, String)> = None;
    let mut nth = 0usize;
    let mut keyed: Vec<(Anchor, usize, String, Value)> = Vec::with_capacity(list.len());
    for (x, id) in list.iter().zip(&before) {
        if let Some((p, _)) = chosen.get(id) {
            anchor = Some((p.clone(), id.clone()));
            nth = 0;
        } else {
            nth += 1;
        }
        keyed.push((anchor.clone(), nth, id.clone(), x.clone()));
    }
    keyed.sort_by(|a, b| (&a.0, a.1).cmp(&(&b.0, b.1)));
    let after: Vec<String> = keyed.iter().map(|k| k.2.clone()).collect();
    for (slot, k) in list.iter_mut().zip(&keyed) {
        *slot = k.3.clone();
    }
    // Two items at one place (each computer added one at the end) are told apart from now on.
    let stored: Map<String, Value> = chosen.iter().map(|(id, (p, t))| (id.clone(), json!([p, t]))).collect();
    (assign(&after, &stored, now), after != before)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn places(pos: &Map<String, Value>, ids: &[&str]) -> Vec<String> {
        ids.iter().map(|id| place_of(pos, id).unwrap().0).collect()
    }

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_place_that_is_no_place_is_read_as_none_and_stops_nothing() {
        // As a hand-edited file or another computer may have it: not ASCII, cut anywhere.
        for odd in ["đầu", "0000é", "é", "00000V日本", "\u{1F600}"] {
            assert_eq!(parts(odd), (0, ""));
            for other in [None, Some("000100"), Some(odd)] {
                assert!(between(Some(odd), other).is_ascii());
                assert!(between(other, Some(odd)).is_ascii());
            }
        }
    }

    #[test]
    fn a_place_can_always_be_made_between_two() {
        // Halved again and again at one spot, at the start, at the end: always strictly between,
        // and never a place nothing could be put before.
        let (mut lo, mut hi) = (between(None, None), between(Some(&between(None, None)), None));
        assert!(lo < hi);
        for i in 0..200 {
            let mid = between(Some(&lo), Some(&hi));
            assert!(lo < mid && mid < hi, "{lo} < {mid} < {hi}");
            assert!(!mid.ends_with('0') || mid.len() == HEAD, "{mid}");
            if i % 2 == 0 { hi = mid } else { lo = mid }
        }
        let mut first = between(None, None);
        for _ in 0..60 {
            let before = between(None, Some(&first));
            assert!(before < first, "{before} < {first}");
            first = before;
        }
        let mut last = between(None, None);
        for _ in 0..500 {
            let after = between(Some(&last), None);
            assert!(after > last && after.len() == HEAD);
            last = after;
        }
    }

    /// Places another computer wrote out of order (one at the start of the other, two the same):
    /// a place after the lower one, never a read past the end of the other.
    #[test]
    fn places_out_of_order_make_no_panic() {
        assert_eq!(tail_between("V1", Some("V")), "V1V");
        assert_eq!(tail_between("V", Some("V")), "V0V");
        assert!(between(Some("000100V1"), Some("000100V")).as_str() > "000100V1");
    }

    /// An item neither computer gave a place (added by a Glyx from before places, say) stays
    /// where it stood among the others: at the start too, not taken to the end.
    #[test]
    fn an_item_with_no_place_stays_where_it_stood() {
        let pos = assign(&ids(&["a", "b"]), &Map::new(), 0);
        let item = |id: &str| json!({ "id": id });
        let mut list: Vec<Value> = ["n", "a", "m", "b"].iter().map(|i| item(i)).collect();
        let (placed, _) = merged(&mut list, &pos, &Map::new(), 50);
        let order: Vec<&str> = list.iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(order, ["n", "a", "m", "b"]);
        let p = places(&placed, &["n", "a", "m", "b"]);
        assert!(p.windows(2).all(|w| w[0] < w[1]), "{p:?}");
        assert_eq!((placed["n"][1].as_u64(), placed["a"][1].as_u64()), (Some(50), Some(0)));
    }

    #[test]
    fn a_write_moves_only_what_moved() {
        let list = ids(&["a", "b", "c", "d"]);
        let first = assign(&list, &Map::new(), 100);
        // Given at once, at time 0, in order; the same on any computer.
        let p = places(&first, &["a", "b", "c", "d"]);
        assert!(p.windows(2).all(|w| w[0] < w[1]));
        assert!(first.values().all(|v| v[1] == 0));
        assert_eq!(assign(&list, &Map::new(), 999), first);
        // Nothing moved: nothing changes.
        assert_eq!(assign(&list, &first, 200), first);
        // d dragged to the top: d alone has a new place and a time.
        let moved = assign(&ids(&["d", "a", "b", "c"]), &first, 200);
        assert_eq!(places(&moved, &["a", "b", "c"]), places(&first, &["a", "b", "c"]));
        assert!(places(&moved, &["d"])[0] < places(&moved, &["a"])[0]);
        assert_eq!((moved["d"][1].as_u64(), moved["a"][1].as_u64()), (Some(200), Some(0)));
        // One put in the middle, one at the end, one taken out.
        let next = assign(&ids(&["d", "a", "x", "b", "y"]), &moved, 300);
        let order = places(&next, &["d", "a", "x", "b", "y"]);
        assert!(order.windows(2).all(|w| w[0] < w[1]), "{order:?}");
        assert!(next.get("c").is_none() && next["x"][1] == 300 && next["b"][1] == 0);
    }

    #[test]
    fn two_computers_reorder_and_add_and_both_stand() {
        let base = assign(&ids(&["a", "b", "c"]), &Map::new(), 0);
        // A drags c to the top; B adds d at the end. Each has the other's items by the merge.
        let a = assign(&ids(&["c", "a", "b"]), &base, 10);
        let b = assign(&ids(&["a", "b", "c", "d"]), &base, 20);
        let item = |id: &str| json!({ "id": id });
        // As B merges A's: B's list with nothing new from A, the places of both.
        let mut at_b: Vec<Value> = ["a", "b", "c", "d"].iter().map(|i| item(i)).collect();
        let (pos_b, changed) = merged(&mut at_b, &b, &a, 30);
        assert!(changed);
        let order = |l: &[Value]| l.iter().map(|x| x["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(order(&at_b), ["c", "a", "b", "d"]);
        // As A merges B's: the same order, and the same places.
        let mut at_a: Vec<Value> = ["c", "a", "b", "d"].iter().map(|i| item(i)).collect();
        let (pos_a, changed) = merged(&mut at_a, &a, &b, 30);
        assert!(!changed);
        assert_eq!((order(&at_a), &pos_a), (order(&at_b), &pos_b));
        // Each added one at the end, at the same place: told apart by id, the same on both.
        let (x, y) = (assign(&ids(&["a", "b", "c", "x"]), &base, 40), assign(&ids(&["a", "b", "c", "y"]), &base, 41));
        assert_eq!(x["x"][0], y["y"][0]);
        let mut one: Vec<Value> = ["a", "b", "c", "x", "y"].iter().map(|i| item(i)).collect();
        let mut other: Vec<Value> = ["a", "b", "c", "y", "x"].iter().map(|i| item(i)).collect();
        let (p1, _) = merged(&mut one, &x, &y, 50);
        let (p2, _) = merged(&mut other, &y, &x, 50);
        assert_eq!((order(&one), order(&other)), (ids(&["a", "b", "c", "x", "y"]), ids(&["a", "b", "c", "x", "y"])));
        assert_eq!(p1, p2);
        assert!(place_of(&p1, "x").unwrap().0 < place_of(&p1, "y").unwrap().0);
    }
}
