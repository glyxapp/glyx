//! Letters and the note bubble's layout and placement (toys.md §7-§9 MSG-*, NOTE-1..6, NOTE-14;
//! draw.md NOTE-1..9). Drawing pixels is render/note.rs. Owner: task TOYS.

use super::super::events::PetEvent;
use super::super::scene::{NoteDraw, NoteFont, TextMeasure, ToyKind};
use super::clips;
use super::input;
use super::state::{js_round, Action, Note, NoteItem, NoteLayout, NotePlace, World};
use super::toys;

// User-visible strings (Vietnamese, as the page outside Glyx-widget mode).

/// Header when a toast has no app name (NOTE-3.1).
const APP_TOAST: &str = "Thông báo";
/// Header when any other message has no app name (NOTE-3.1).
const APP_MESSAGE: &str = "Tin nhắn";
/// Separator of an `app · title` title prefix (NOTE-3.2).
const TITLE_SEP: &str = " · ";
/// Appended to a cut last line (NOTE-2).
const ELLIPSIS: char = '…';
/// The test letter (MSG-11).
const TEST_TITLE: &str = "Thư thử";
const TEST_TEXT: &str = "Cún mang thư đến đây. Bấm vào thư hoặc khung này để đóng.";

// Event levels and kinds (MSG-2, MSG-3, MSG-11, NOTE-3.1).
const LEVEL_GOOD: &str = "good";
const LEVEL_BAD: &str = "bad";
const KIND_NOTE: &str = "note";
const KIND_TOAST: &str = "toast";
const KIND_TEST: &str = "test";

/// Message field cuts, in chars (MSG-3, Q8).
const APP_MAX: usize = 60;
const TITLE_MAX: usize = 80;
const TEXT_MAX: usize = 400;

/// The note's constants (NOTE-1).
pub const NOTE_W: f64 = 270.0;
pub const NOTE_PAD: f64 = 12.0;
pub const NOTE_R: f64 = 12.0;
pub const NOTE_TAIL: f64 = 9.0;

/// JS `Math.max(lo, Math.min(hi, v))` (`lo` wins when the range is empty).
fn jclamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.min(hi).max(lo)
}

/// The first `n` chars (MSG-3; the page cuts UTF-16 units, Q8).
fn cut(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `petEvent(ev)` (MSG-1..6): good / bad levels, or a message for the note / a thrown letter.
/// Ignored while `pet.leaving`.
pub fn pet_event(w: &mut World, ev: PetEvent) {
    if w.pet.leaving {
        return;
    }
    // MSG-2
    match ev.level.as_str() {
        LEVEL_GOOD => {
            if matches!(w.pet.action, Action::Home | Action::Look) {
                let a = if w.meta.has_sheet("lift") { Action::Happy } else { Action::Home };
                clips::do_action(w, a, false);
            }
            return;
        }
        LEVEL_BAD => {
            w.sound("whine", 0.5, 1.0, 0.0); // S-3
            clips::do_action(w, Action::Lie, false);
            return;
        }
        _ => {}
    }
    // MSG-3: the renderer decodes and caches the icon by the uncut app (NOTE-16); empty app: none.
    // `at` = now (local time): the window layer stamps shell events, and the brain's clock covers
    // the menu / tray test letter (MSG-11).
    let item = NoteItem {
        app: cut(&ev.app, APP_MAX),
        icon: ev.icon.is_some().then(|| ev.app.clone()).filter(|a| !a.is_empty()),
        title: cut(&ev.title, TITLE_MAX),
        text: cut(&ev.text, TEXT_MAX),
        kind: if ev.kind.is_empty() { KIND_NOTE.to_string() } else { ev.kind },
        at: if ev.at.is_empty() { w.clock.clone() } else { ev.at },
        lay: None,
    };
    // MSG-4
    if let Some(note) = w.note.as_mut() {
        note.items.push(item);
        w.sound("yip", 0.35, 1.05, 0.0); // S-4
        return;
    }
    // MSG-5 (MSG-6 / Q3 faithful: a letter already on its way takes the item later)
    w.pending.push(item);
    if let Some(l) = w.toy_of(ToyKind::Letter) {
        if l.mouth || w.pet.action == Action::Fetch {
            return;
        }
    }
    let sw = w.screen.w;
    let side = if w.pet.x < sw / 2.0 { 1.0 } else { -1.0 };
    let x = jclamp(w.pet.x + side * 420f64.min(sw * 0.3), 80.0, sw - 80.0);
    let home = w.pet.x;
    let r = toys::throw_toy(w, ToyKind::Letter, -side * 40.0, 0.0, Some((x, -60.0)));
    if let Some(t) = w.toy_mut(r) {
        t.home = home;
    }
}

/// Menu "Thử: gửi một lá thư" (MSG-11).
pub fn test_letter(w: &mut World) {
    let ev = PetEvent {
        kind: KIND_TEST.to_string(),
        title: TEST_TITLE.to_string(),
        text: TEST_TEXT.to_string(),
        ..Default::default()
    };
    pet_event(w, ev);
}

/// `showNotes()` (MSG-7, `Step::ShowNotes`).
pub fn show_notes(w: &mut World) {
    if w.pending.is_empty() {
        return;
    }
    let items = std::mem::take(&mut w.pending);
    w.note = Some(Note { items, t0: w.now });
    w.sound("yip", 0.45, 1.03, 0.0); // S-6
}

/// `dismissNotes()` (MSG-9): drops the note, its rect and the letter toy; refreshes the hit state
/// from `w.mouse` (`input::set_hit`), only when no press is in progress (as the page's `!press`).
pub fn dismiss_notes(w: &mut World) {
    w.note = None;
    w.note_place = None;
    w.note_rect = None;
    w.toys.retain(|t| t.kind != ToyKind::Letter);
    if w.press.is_none() {
        let on = input::over_pet(w, w.mouse.x, w.mouse.y);
        input::set_hit(w, on);
    }
}

/// `hitNote(x, y)` (NOTE-14), strict.
pub fn hit_note(w: &World, x: f64, y: f64) -> bool {
    w.note_rect.is_some_and(|r| x > r[0] && x < r[0] + r[2] && y > r[1] && y < r[1] + r[3])
}

/// The header's app name (NOTE-3.1).
fn app_name(it: &NoteItem) -> &str {
    if !it.app.is_empty() {
        &it.app
    } else if it.kind == KIND_TOAST {
        APP_TOAST
    } else {
        APP_MESSAGE
    }
}

/// `noteLayout(item, w)` (NOTE-3 / draw.md NOTE-2/3).
fn note_layout(m: &dyn TextMeasure, it: &NoteItem, w: f64) -> NoteLayout {
    let iw = w - 2.0 * NOTE_PAD;
    let app = app_name(it);
    let mut title = it.title.as_str();
    if !it.app.is_empty() {
        if let Some(rest) = title.strip_prefix(it.app.as_str()).and_then(|r| r.strip_prefix(TITLE_SEP)) {
            title = rest;
        }
    }
    let t = if title.is_empty() { Vec::new() } else { wrap_text(m, NoteFont::Title, title, iw, 2) };
    let bd = if it.text.is_empty() { Vec::new() } else { wrap_text(m, NoteFont::Body, &it.text, iw, 3) };
    let time_w = m.width(NoteFont::Head, &it.at);
    let head = wrap_text(m, NoteFont::Head, app, iw - 60.0 - time_w, 1).into_iter().next().unwrap_or_default();
    NoteLayout { w, title: t, body: bd, head }
}

/// Bubble height (NOTE-4 / draw.md NOTE-5).
fn note_height(lay: &NoteLayout, more: usize) -> f64 {
    let nt = lay.title.len() as f64;
    let nb = lay.body.len() as f64;
    let gap = if !lay.title.is_empty() && !lay.body.is_empty() { 3.0 } else { 0.0 };
    let more_h = if more > 0 { 20.0 } else { 0.0 };
    NOTE_PAD + 16.0 + 6.0 + nt * 18.0 + gap + nb * 17.5 + more_h + NOTE_PAD - 2.0
}

/// Bubble width `min(270, W - 24)` (NOTE-4).
fn note_width(w: &World) -> f64 {
    NOTE_W.min(w.screen.w - 24.0)
}

/// Lays out the last item (cached in `item.lay` per width, NOTE-3) and places the bubble over the
/// pup (NOTE-4/5): sets `w.note_place` and `w.note_rect` (NOTE-6), or clears both. Called by
/// `Brain::tick` after `update`.
pub fn place_note(w: &mut World) {
    let nw = note_width(w);
    let Some(note) = w.note.as_ref() else {
        w.note_place = None;
        w.note_rect = None;
        return;
    };
    let Some(it) = note.items.last() else {
        w.note_place = None;
        w.note_rect = None;
        return;
    };
    let more = note.items.len() - 1;
    let fresh = match &it.lay {
        Some(l) if l.w == nw => None,
        _ => Some(note_layout(&*w.text, it, nw)),
    };
    if let (Some(lay), Some(it)) = (fresh, w.note.as_mut().and_then(|n| n.items.last_mut())) {
        it.lay = Some(lay);
    }
    let Some(lay) = w.note.as_ref().and_then(|n| n.items.last()).and_then(|it| it.lay.as_ref()) else { return };
    let h = note_height(lay, more);
    let p = place(w, nw, h);
    w.note_place = Some(p);
    w.note_rect = Some([p.x, p.y, p.w, p.h + NOTE_TAIL]);
}

/// Box and tail tip (NOTE-5 / draw.md NOTE-6..8). The GLYX side placement never runs natively.
fn place(w: &World, nw: f64, h: f64) -> NotePlace {
    let pet = &w.pet;
    let sw = w.screen.w;
    let head_y = pet.y - pet.hop_y - 265.0 * pet.scale;
    let x = js_round(jclamp(pet.x - nw / 2.0, 12.0, sw - nw - 12.0));
    let y = js_round((head_y - h - NOTE_TAIL - 8.0).max(8.0));
    let edge = NOTE_R + NOTE_TAIL + 4.0;
    let tx = jclamp(pet.x, x + edge, x + nw - edge);
    let ty = y + h + NOTE_TAIL;
    NotePlace { x, y, w: nw, h, tx, ty }
}

/// The note's draw record for `view` (NOTE-7 pop, NOTE-10..11 strings), from `w.note_place`.
/// A last item not laid out yet (a message that joined between ticks) is laid out here, uncached.
pub fn note_view(w: &World) -> Option<NoteDraw> {
    let note = w.note.as_ref()?;
    let it = note.items.last()?;
    let p = w.note_place?;
    let fresh;
    let lay = match &it.lay {
        Some(l) if l.w == p.w => l,
        _ => {
            fresh = note_layout(&*w.text, it, p.w);
            &fresh
        }
    };
    let age = w.now - note.t0;
    let pop = (age / 180.0).clamp(0.0, 1.0);
    // Not `powi(3)`: its product order depends on how LLVM lowers it per target (math.rs).
    let k = 1.0 - pop;
    let e = 1.0 - k * k * k;
    Some(NoteDraw {
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        tx: p.tx,
        ty: p.ty,
        pop: e,
        icon_app: it.icon.clone(),
        head: lay.head.clone(),
        time: it.at.clone(),
        title: lay.title.clone(),
        body: lay.body.clone(),
        more: note.items.len() - 1,
        animating: age < 200.0,
    })
}

/// JS `\s` (whitespace and line terminators), for the collapse in `wrapText`.
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n'
            | '\u{0B}'
            | '\u{0C}'
            | '\r'
            | ' '
            | '\u{A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

/// `wrapText(text, maxW, maxLines)` (NOTE-2 / draw.md NOTE-4), quirks included, stepping by `char`.
pub fn wrap_text(m: &dyn TextMeasure, font: NoteFont, text: &str, max_w: f64, max_lines: usize) -> Vec<String> {
    // Every whitespace run -> one space, trimmed.
    let words: Vec<&str> = text.split(js_space).filter(|s| !s.is_empty()).collect();
    let s: Vec<char> = words.join(" ").chars().collect();
    let n = s.len();
    let line = |a: usize, b: usize| -> String { s[a..b].iter().collect() };
    let fits = |t: &str| m.width(font, t) <= max_w;
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < n && out.len() < max_lines {
        let mut j = i;
        let mut sp: Option<usize> = None;
        // Grow while the line including char j fits (a space at the first char that does not fit
        // is not recorded: the line breaks one word early, kept).
        while j < n && fits(&line(i, j + 1)) {
            if s[j] == ' ' {
                sp = Some(j);
            }
            j += 1;
        }
        if let Some(sp) = sp.filter(|&sp| j < n && sp > i) {
            j = sp;
        }
        let e = j.max(i + 1);
        out.push(line(i, e).trim_matches(' ').to_string());
        i = e;
        while i < n && s[i] == ' ' {
            i += 1;
        }
    }
    if i < n {
        if let Some(last) = out.last_mut() {
            let mut l = last.clone();
            while !l.is_empty() && !fits(&format!("{l}{ELLIPSIS}")) {
                l.pop();
            }
            *last = format!("{}{ELLIPSIS}", l.trim_end_matches(' '));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::*;

    fn world() -> World {
        let meta = Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap();
        let screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };
        let mut w = World::new(Arc::new(meta), screen, Box::new(FixedMeasure), 1);
        w.pet.x = 960.0;
        w.pet.y = 1030.0;
        w
    }

    fn item(app: &str, title: &str, text: &str, kind: &str) -> NoteItem {
        NoteItem {
            app: app.into(),
            icon: None,
            title: title.into(),
            text: text.into(),
            kind: kind.into(),
            at: "09:41".into(),
            lay: None,
        }
    }

    fn open(w: &mut World, items: Vec<NoteItem>) {
        w.note = Some(Note { items, t0: 0.0 });
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    /// FixedMeasure Body: 7.15 px per char; 75 px holds 10 chars, not 11.
    fn wrap(t: &str, lines: usize) -> Vec<String> {
        wrap_text(&FixedMeasure, NoteFont::Body, t, 75.0, lines)
    }

    #[test]
    fn wrap_basic() {
        assert_eq!(wrap("hello world foo", 3), ["hello", "world foo"]);
        assert_eq!(wrap("  a\t\n b  ", 3), ["a b"]);
        assert!(wrap("", 3).is_empty());
        assert!(wrap(" \u{A0}\u{3000} ", 3).is_empty());
        assert!(wrap("abc", 0).is_empty());
    }

    #[test]
    fn wrap_quirk_breaks_one_word_early() {
        // "abcd efghi" fills the line exactly; the space after it (the first char that does not
        // fit) is not recorded, so the break goes back to the space at 4.
        assert_eq!(wrap("abcd efghi jklm", 3), ["abcd", "efghi jklm"]);
        // no space inside: the full line, then the rest
        assert_eq!(wrap("abcdefghij klm", 3), ["abcdefghij", "klm"]);
    }

    #[test]
    fn wrap_long_word_is_cut() {
        assert_eq!(wrap("abcdefghijklmnopqrstuvwxyz", 3), ["abcdefghij", "klmnopqrst", "uvwxyz"]);
        // a line narrower than one char still takes one char
        assert_eq!(wrap_text(&FixedMeasure, NoteFont::Body, "ab", 1.0, 2), ["a", "b"]);
    }

    #[test]
    fn wrap_ellipsis() {
        assert_eq!(wrap("aaaa bbbb cccc dddd eeee ffff", 2), ["aaaa bbbb", "cccc dddd…"]);
        assert_eq!(wrap("abcdefghijklmnopqrstuvwxyz", 1), ["abcdefghi…"]);
        // the break goes back to the space, then the ellipsis
        assert_eq!(wrap("abcdefgh ijklmnop", 1), ["abcdefgh…"]);
        // multi-byte chars step by char
        assert_eq!(wrap("đđđđđđđđđđđđ", 1), ["đđđđđđđđđ…"]);
    }

    #[test]
    fn layout_strings() {
        let m = FixedMeasure;
        let l = note_layout(&m, &item("", "", "", "toast"), 270.0);
        assert_eq!(l.head, APP_TOAST);
        assert!(l.title.is_empty() && l.body.is_empty());
        let l = note_layout(&m, &item("", "x", "", "note"), 270.0);
        assert_eq!(l.head, APP_MESSAGE);
        let l = note_layout(&m, &item("Zalo", "Zalo · Hi there", "yo", "toast"), 270.0);
        assert_eq!(l.head, "Zalo");
        assert_eq!(l.title, ["Hi there"]);
        assert_eq!(l.body, ["yo"]);
        // no app: the prefix stays
        let l = note_layout(&m, &item("", "Zalo · Hi", "", "note"), 270.0);
        assert_eq!(l.title, ["Zalo · Hi"]);
        // the head wraps to iw - 60 - width(time): 246 - 60 - 31.625 = 154.375 px = 24 chars at 6.325
        let long = "A".repeat(40);
        let l = note_layout(&m, &item(&long, "", "", "note"), 270.0);
        assert_eq!(l.head, format!("{}…", "A".repeat(23)));
    }

    #[test]
    fn heights() {
        let lay = |t: usize, b: usize| NoteLayout {
            w: 270.0,
            title: vec![String::new(); t],
            body: vec![String::new(); b],
            head: String::new(),
        };
        assert!(close(note_height(&lay(2, 3), 0), 135.5));
        assert!(close(note_height(&lay(0, 0), 0), 44.0));
        assert!(close(note_height(&lay(1, 0), 0), 62.0));
        assert!(close(note_height(&lay(1, 1), 0), 82.5));
        assert!(close(note_height(&lay(0, 1), 2), 81.5));
        assert!(close(note_height(&lay(2, 3), 1), 155.5));
    }

    #[test]
    fn place_over_the_pup() {
        let mut w = world();
        let title = "word ".repeat(30);
        let text = "body ".repeat(80);
        open(&mut w, vec![item("App", &title, &text, "note")]);
        place_note(&mut w);
        let lay = w.note.as_ref().unwrap().items[0].lay.clone().unwrap();
        assert_eq!((lay.title.len(), lay.body.len()), (2, 3));
        let p = w.note_place.unwrap();
        assert!(close(p.h, 135.5));
        // headY = 1030 - 66.25 = 963.75; y = round(963.75 - 135.5 - 17) = 811
        assert_eq!((p.x, p.y, p.w), (825.0, 811.0, 270.0));
        assert!(close(p.tx, 960.0) && close(p.ty, 955.5));
        assert_eq!(w.note_rect, Some([825.0, 811.0, 270.0, 144.5]));
        // a second item: the last one shows, +20 for "+1"
        w.note.as_mut().unwrap().items.push(item("", "Hi", "", "note"));
        place_note(&mut w);
        assert!(close(w.note_place.unwrap().h, 44.0 + 18.0 + 20.0));
        // closed: both cleared
        w.note = None;
        place_note(&mut w);
        assert!(w.note_place.is_none() && w.note_rect.is_none());
    }

    #[test]
    fn place_clamps() {
        let mut w = world();
        open(&mut w, vec![item("", "Hi", "", "note")]);
        w.pet.x = 10.0;
        place_note(&mut w);
        let p = w.note_place.unwrap();
        assert_eq!(p.x, 12.0);
        assert!(close(p.tx, 37.0));
        w.pet.x = 1915.0;
        place_note(&mut w);
        let p = w.note_place.unwrap();
        assert_eq!(p.x, 1638.0);
        assert!(close(p.tx, 1883.0));
        // top of the screen
        w.pet.x = 960.5;
        w.pet.y = 100.0;
        place_note(&mut w);
        let p = w.note_place.unwrap();
        assert_eq!(p.y, 8.0);
        assert_eq!(p.x, 826.0); // JS round: 825.5 -> 826
        assert!(close(p.ty, 8.0 + 62.0 + 9.0));
        // hops lift it
        w.pet.y = 1030.0;
        w.pet.hop_y = 20.0;
        place_note(&mut w);
        assert_eq!(w.note_place.unwrap().y, js_round(1030.0 - 20.0 - 66.25 - 62.0 - 17.0));
        // a narrow screen: w = W - 24, relaid out for that width
        w.screen.w = 200.0;
        place_note(&mut w);
        let p = w.note_place.unwrap();
        assert_eq!((p.x, p.w), (12.0, 176.0));
        assert_eq!(w.note.as_ref().unwrap().items[0].lay.as_ref().unwrap().w, 176.0);
    }

    #[test]
    fn hit_is_strict() {
        let mut w = world();
        assert!(!hit_note(&w, 10.0, 10.0));
        w.note_rect = Some([100.0, 50.0, 270.0, 71.0]);
        assert!(hit_note(&w, 101.0, 51.0));
        assert!(!hit_note(&w, 100.0, 60.0));
        assert!(!hit_note(&w, 370.0, 60.0));
        assert!(!hit_note(&w, 200.0, 121.0));
        assert!(hit_note(&w, 369.9, 120.9));
    }

    #[test]
    fn view_pops_in() {
        let mut w = world();
        let mut it = item("Zalo", "Hi", "yo", "toast");
        it.icon = Some("Zalo".into());
        open(&mut w, vec![item("", "a", "", "note"), it]);
        w.note.as_mut().unwrap().t0 = 1000.0;
        w.now = 1090.0;
        place_note(&mut w);
        let v = note_view(&w).unwrap();
        assert!(close(v.pop, 0.875));
        assert!(v.animating);
        assert_eq!(v.icon_app.as_deref(), Some("Zalo"));
        assert_eq!((v.head.as_str(), v.time.as_str(), v.more), ("Zalo", "09:41", 1));
        assert_eq!(v.title, ["Hi"]);
        assert_eq!(v.body, ["yo"]);
        w.now = 1200.0;
        let v = note_view(&w).unwrap();
        assert!(close(v.pop, 1.0) && !v.animating);
        // a message joined after the last tick: laid out on the fly
        w.note.as_mut().unwrap().items.push(item("", "", "new", "note"));
        let v = note_view(&w).unwrap();
        assert_eq!((v.head.as_str(), v.more, v.icon_app.clone()), (APP_MESSAGE, 2, None));
        w.note = None;
        assert!(note_view(&w).is_none());
    }

    #[test]
    fn show_notes_moves_pending() {
        let mut w = world();
        show_notes(&mut w);
        assert!(w.note.is_none() && w.out.sounds.is_empty());
        w.pending.push(item("", "a", "", "note"));
        w.now = 5.0;
        show_notes(&mut w);
        let n = w.note.as_ref().unwrap();
        assert_eq!((n.items.len(), n.t0), (1, 5.0));
        assert!(w.pending.is_empty());
        assert_eq!(w.out.sounds[0].name, "yip");
    }

    #[test]
    fn event_joins_an_open_note() {
        let mut w = world();
        open(&mut w, vec![item("", "a", "", "note")]);
        let ev = PetEvent {
            app: "đ".repeat(70),
            icon: Some("rgba;1;1;AAAAAA==".into()),
            title: "t".repeat(90),
            text: "x".repeat(500),
            at: "10:00".into(),
            ..Default::default()
        };
        pet_event(&mut w, ev);
        let n = w.note.as_ref().unwrap();
        assert_eq!(n.items.len(), 2);
        let it = &n.items[1];
        assert_eq!((it.app.chars().count(), it.title.len(), it.text.len()), (60, 80, 400));
        // The icon stays keyed by the uncut app, as the renderer cached it (NOTE-16).
        assert_eq!(it.icon.as_deref(), Some("đ".repeat(70).as_str()));
        assert_eq!((it.kind.as_str(), it.at.as_str()), (KIND_NOTE, "10:00"));
        assert_eq!(w.out.sounds[0].name, "yip");
        assert!(close(w.out.sounds[0].vol, 0.35) && close(w.out.sounds[0].rate, 1.05));
        // an icon with no app: none
        pet_event(&mut w, PetEvent { icon: Some("x".into()), text: "y".into(), ..Default::default() });
        assert!(w.note.as_ref().unwrap().items[2].icon.is_none());
        // leaving: ignored; good outside home / look: dropped
        w.pet.leaving = true;
        pet_event(&mut w, PetEvent::letter("a", "b", "c"));
        w.pet.leaving = false;
        w.pet.action = Action::Walk;
        pet_event(&mut w, PetEvent { level: LEVEL_GOOD.into(), ..Default::default() });
        assert_eq!(w.note.as_ref().unwrap().items.len(), 3);
        assert_eq!(w.out.sounds.len(), 2);
    }

    #[test]
    fn cuts_by_char() {
        assert_eq!(cut("đ".repeat(70).as_str(), APP_MAX).chars().count(), 60);
        assert_eq!(cut("ab", APP_MAX), "ab");
    }
}
