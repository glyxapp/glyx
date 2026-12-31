//! Which pills are out of reach of the mouse: hidden from their own menu, letting clicks through on
//! their own, or all of them letting clicks through (the tray's switch), each remembered until the
//! tray's Show pills; and the tray, told of each change (PillsState). Part of the overlay thread's
//! module (mod.rs `imp`), whose state it reads.

use std::sync::OnceLock;

use super::{post_refresh, save_prefs, Global, Shared, GLOBAL};
use crate::overlay::PillsState;

/// Tray "Show overlay": undoes "Hide overlay" and click-through, the two states that
/// leave the pills unreachable with the mouse.
pub fn reveal() {
    let Some(g) = GLOBAL.get() else { return };
    {
        let mut s = g.shared.lock().unwrap();
        s.prefs.hidden.clear();
        s.prefs.click_through = false;
        s.prefs.through.clear();
        save_prefs(g, &s.prefs);
    }
    changed(false);
    post_refresh(g);
}

/// Told when a pill is hidden or lets clicks through, from its menu or the tray, so the
/// tray's Pills menu says how things are.
static ON_CHANGE: OnceLock<Box<dyn Fn(PillsState) + Send + Sync>> = OnceLock::new();

pub fn on_change(cb: impl Fn(PillsState) + Send + Sync + 'static) {
    let _ = ON_CHANGE.set(Box::new(cb));
}

/// How the pills stand now (PillsState), the ones no longer configured left out.
pub fn state() -> PillsState {
    let Some(g) = GLOBAL.get() else { return PillsState::default() };
    let s = g.shared.lock().unwrap();
    let away = s.pills.iter().filter(|p| s.prefs.hidden.contains(&p.name) || s.prefs.through.contains(&p.name)).count();
    PillsState { all_through: s.prefs.click_through, away, just_through: false }
}

pub(super) fn changed(just_through: bool) {
    if let Some(cb) = ON_CHANGE.get() {
        cb(PillsState { just_through, ..state() });
    }
}

/// A pill's menu › Let clicks through this pill: remembered.
pub(super) fn let_through(g: &Global, name: String) {
    {
        let mut s = g.shared.lock().unwrap();
        s.prefs.through.insert(name);
        save_prefs(g, &s.prefs);
    }
    changed(true);
    post_refresh(g);
}

/// A pill's menu › Hide this pill: remembered.
pub(super) fn hide(g: &Global, name: String) {
    {
        let mut s = g.shared.lock().unwrap();
        s.prefs.hidden.insert(name);
        save_prefs(g, &s.prefs);
    }
    changed(false);
    post_refresh(g);
}

/// Whether pill `name` lets clicks through: all of them do, or it does on its own.
pub(super) fn through(s: &Shared, name: &str) -> bool {
    s.prefs.click_through || s.prefs.through.contains(name)
}

/// Whether every pill lets the mouse through to the windows under it.
pub fn click_through() -> bool {
    GLOBAL.get().is_some_and(|g| g.shared.lock().unwrap().prefs.click_through)
}

/// The tray's "Click-through" for every pill: sets it, remembers it, and redraws the pills.
pub fn set_click_through(on: bool) {
    let Some(g) = GLOBAL.get() else { return };
    {
        let mut s = g.shared.lock().unwrap();
        s.prefs.click_through = on;
        save_prefs(g, &s.prefs);
    }
    changed(on);
    post_refresh(g);
}
