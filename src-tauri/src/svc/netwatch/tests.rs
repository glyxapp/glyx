//! The network watch's reading of made-up readings (track.rs) and its file (mod.rs `load`); the
//! readings themselves need a network and are not tested here.

use super::track::*;
use super::*;

const T0: u64 = 1_764_400_000_000 - 1_764_400_000_000 % HOUR_MS;
const MIN: u64 = 60_000;

fn ok(t: u64) -> Sample {
    Sample { t, online: true, gw: Probe::Ok(1), dom: Probe::Ok(8), intl: Probe::Ok(46) }
}

fn with(t: u64, gw: Probe, dom: Probe, intl: Probe) -> Sample {
    Sample { t, online: true, gw, dom, intl }
}

#[test]
fn where_the_line_broke_is_told_by_what_still_answers() {
    use Probe::{Absent, Lost, Ok as Up};
    assert_eq!(level_of(&ok(T0)), None);
    assert_eq!(level_of(&with(T0, Lost, Lost, Lost)), Some(Level::Local), "the router first");
    assert_eq!(level_of(&with(T0, Up(1), Lost, Lost)), Some(Level::Isp));
    assert_eq!(level_of(&with(T0, Up(1), Absent, Lost)), Some(Level::Isp), "no mark in the country: abroad alone");
    assert_eq!(level_of(&with(T0, Up(1), Up(8), Lost)), Some(Level::Intl));
    // A router that drops the echo while the line works is no outage; abroad still counts.
    assert_eq!(level_of(&with(T0, Lost, Up(8), Up(40))), None, "the router keeps its echo, the line is up");
    assert_eq!(level_of(&with(T0, Lost, Up(8), Lost)), Some(Level::Intl));
    assert_eq!(level_of(&with(T0, Up(1), Lost, Up(46))), None, "the mark in the country alone is that server's trouble");
    assert_eq!(level_of(&with(T0, Absent, Up(8), Up(46))), None, "a route with no router (a VPN)");
    let off = Sample { t: T0, online: false, gw: Absent, dom: Absent, intl: Absent };
    assert_eq!(level_of(&off), None, "off the network is not an outage");
}

#[test]
fn an_outage_is_two_failures_in_a_row_from_the_first_and_ends_with_the_first_answer() {
    let mut tr = Tracker::default();
    tr.push(ok(T0), MIN);
    let lost = |t| with(t, Probe::Ok(1), Probe::Lost, Probe::Lost);
    assert_eq!(tr.push(lost(T0 + MIN), MIN), Change::default(), "once is not yet");
    assert!(tr.fast(T0 + MIN), "read every few seconds while it waits");
    assert_eq!(tr.push(lost(T0 + MIN + 5_000), MIN), Change { opened: true, closed: false });
    assert_eq!(tr.open(), Some(&Outage { from: T0 + MIN, to: None, level: Level::Isp }));
    // The router going too: the outage is the router's from then on, still one.
    tr.push(with(T0 + MIN + 10_000, Probe::Lost, Probe::Lost, Probe::Lost), MIN);
    assert_eq!(tr.open().unwrap().level, Level::Local);
    assert_eq!(tr.push(ok(T0 + MIN + 15_000), MIN), Change { opened: false, closed: true });
    assert_eq!(tr.events, vec![Outage { from: T0 + MIN, to: Some(T0 + MIN + 15_000), level: Level::Local }]);
    assert!(!tr.fast(T0 + MIN + 15_000));
}

#[test]
fn a_single_failure_is_no_outage() {
    let mut tr = Tracker::default();
    tr.push(ok(T0), MIN);
    tr.push(with(T0 + MIN, Probe::Ok(1), Probe::Ok(8), Probe::Lost), MIN);
    tr.push(ok(T0 + MIN + 5_000), MIN);
    assert!(tr.events.is_empty());
    assert!(!tr.fast(T0 + MIN + 5_000));
}

#[test]
fn a_sleep_closes_an_outage_where_it_was_last_seen_and_is_not_counted() {
    let mut tr = Tracker::default();
    let lost = |t| with(t, Probe::Ok(1), Probe::Ok(8), Probe::Lost);
    tr.push(lost(T0), MIN);
    tr.push(lost(T0 + 5_000), MIN);
    assert!(tr.open().is_some());
    // Two hours later, still failing: a new outage from now, the old one ended at the last reading.
    let change = tr.push(lost(T0 + 2 * HOUR_MS), MIN);
    assert!(change.closed);
    assert_eq!(tr.events[0].to, Some(T0 + 5_000));
    assert!(tr.open().is_none(), "the failure after the sleep waits for a second one");
}

#[test]
fn reading_fast_lasts_two_minutes_into_an_outage() {
    let mut tr = Tracker::default();
    let lost = |t| with(t, Probe::Lost, Probe::Lost, Probe::Lost);
    tr.push(lost(T0), MIN);
    tr.push(lost(T0 + 5_000), MIN);
    assert!(tr.fast(T0 + 60_000));
    assert!(!tr.fast(T0 + FAST_FOR_MS + 1), "past 2 minutes, every minute again while it lasts");
}

#[test]
fn readings_go_to_their_hour_and_lost_ones_count_apart() {
    let mut tr = Tracker::default();
    tr.push(with(T0, Probe::Ok(2), Probe::Ok(10), Probe::Ok(40)), MIN);
    tr.push(with(T0 + MIN, Probe::Ok(4), Probe::Ok(6), Probe::Lost), MIN);
    tr.push(with(T0 + HOUR_MS, Probe::Ok(1), Probe::Absent, Probe::Ok(50)), MIN);
    assert_eq!(tr.hours.len(), 2);
    let h = tr.hours[0];
    assert_eq!(h.h, T0);
    assert_eq!(h.gw, Agg(2, 0, 6, 2));
    assert_eq!(h.dom.mean(), Some(8.0));
    assert_eq!(h.intl, Agg(2, 1, 40, 40));
    assert_eq!(tr.hours[1].dom, Agg::default(), "no mark: nothing counted");
    // Off the network: no hour is made.
    tr.push(Sample { t: T0 + 2 * HOUR_MS, online: false, gw: Probe::Absent, dom: Probe::Absent, intl: Probe::Absent }, MIN);
    assert_eq!(tr.hours.len(), 2);
}

#[test]
fn what_is_older_than_30_days_goes() {
    let old = T0 - KEEP_MS - HOUR_MS;
    let mut tr = Tracker::new(vec![Outage { from: old, to: Some(old + MIN), level: Level::Isp }], vec![Hour { h: old, ..Default::default() }]);
    tr.push(ok(T0), MIN);
    assert!(tr.events.is_empty());
    assert_eq!(tr.hours.iter().map(|h| h.h).collect::<Vec<_>>(), vec![T0]);
}

#[test]
fn this_weeks_outages_are_counted_up_to_now() {
    let tr = Tracker::new(
        vec![
            Outage { from: T0 - 8 * 24 * HOUR_MS, to: Some(T0 - 8 * 24 * HOUR_MS + MIN), level: Level::Isp },
            Outage { from: T0 - HOUR_MS, to: Some(T0 - HOUR_MS + 9 * MIN), level: Level::Local },
            Outage { from: T0 - 2 * MIN, to: None, level: Level::Intl },
        ],
        vec![],
    );
    assert_eq!(tr.since(T0, 7 * 24 * HOUR_MS), (2, 11 * MIN));
}

#[test]
fn abroad_and_the_country_are_told_apart_only_when_far_enough_apart() {
    let hours = |dom: u64, intl: u64| vec![Hour { h: T0, gw: Agg(20, 0, 20, 1), dom: Agg(20, 0, dom * 20, 1), intl: Agg(20, 0, intl * 20, 1) }];
    assert_eq!(Tracker::new(vec![], hours(8, 46)).split(T0 + MIN, 24), Some(true));
    assert_eq!(Tracker::new(vec![], hours(27, 35)).split(T0 + MIN, 24), Some(false), "a VPN, or odd routes");
    let few = vec![Hour { h: T0, dom: Agg(3, 0, 24, 8), intl: Agg(3, 0, 138, 46), ..Default::default() }];
    assert_eq!(Tracker::new(vec![], few).split(T0 + MIN, 24), None);
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("glyx-netwatch-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn the_file_keeps_the_last_line_of_each_hour_and_outage_and_closes_one_left_open() {
    let dir = temp_dir("load");
    let path = dir.join(FILE);
    let o = Outage { from: T0 + MIN, to: None, level: Level::Isp };
    let text = [
        line(&Line::Hour(Hour { h: T0, gw: Agg(15, 0, 15, 1), ..Default::default() })),
        line(&Line::Outage { o }),
        line(&Line::Hour(Hour { h: T0, gw: Agg(60, 1, 59, 1), ..Default::default() })),
        "not json\n".into(),
        line(&Line::Hour(Hour { h: T0 - KEEP_MS - HOUR_MS, ..Default::default() })),
    ]
    .concat();
    std::fs::write(&path, text).unwrap();
    let (events, hours) = load(&path, T0 + 3 * HOUR_MS);
    assert_eq!(hours.len(), 1, "the old hour is gone");
    assert_eq!(hours[0].gw, Agg(60, 1, 59, 1), "the last line of the hour wins");
    assert_eq!(events, vec![Outage { from: T0 + MIN, to: Some(T0 + HOUR_MS), level: Level::Isp }], "left open: ends with the last hour read");
    assert_eq!(load(&dir.join("none.jsonl"), T0), (vec![], vec![]));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A reading of this computer's network as it is: `cargo test --bin glyx live_reading -- --ignored --nocapture`.
#[test]
#[ignore = "needs a network"]
fn live_reading() {
    let mut marks = Marks::default();
    let s = read(&mut marks);
    println!("{s:?}\nmarks: {marks:?}\nthrifty: {:?}", probe::thrifty());
    assert!(s.online);
}

/// This computer's ports and devices as they are: `cargo test --bin glyx live_lan -- --ignored --nocapture`.
#[test]
#[ignore = "needs a network"]
fn live_lan() {
    let own = lan::own_ip();
    let router = probe::route().flatten();
    for p in lan::ports().iter().filter(|p| !p.system) {
        println!("{:>5} {:<16} {:<22} pid {:<6} lan {} | {} | {}", p.port, p.addr, p.process, p.pid, p.lan, p.cwd, p.cmd.chars().take(140).collect::<String>());
    }
    println!("system ports: {}", lan::ports().iter().filter(|p| p.system).count());
    let mut list = lan::devices(own, router);
    lan::name_devices(&mut list);
    for d in list {
        println!("{:<15} {:<17} {:?} {:?} {:?}", d.ip, d.mac, d.role, d.vendor, d.name);
    }
    println!("link: {:?}", link::link());
    assert!(own.is_some());
}

#[test]
fn makers_are_told_by_the_mac_and_made_up_macs_have_none() {
    assert_eq!(lan::vendor("B8:27:EB:12:34:56"), Some("Raspberry Pi"));
    assert_eq!(lan::vendor("b8:27:eb:12:34:56"), Some("Raspberry Pi"));
    assert_eq!(lan::vendor("12:34:56:78:9A:BC"), None);
    assert!(lan::random_mac("DA:A1:19:00:00:01"), "the second-lowest bit of the first byte");
    assert!(!lan::random_mac("B8:27:EB:12:34:56"));
}

#[test]
fn a_speed_is_megabits_a_second_and_a_ping_the_middle_answer() {
    assert_eq!(speed::rate(12_500_000, 1.0), 100.0);
    assert_eq!(speed::rate(1_000_000, 0.0), 0.0);
    assert_eq!(speed::ping_of(&[10.0, 30.0, 12.0, 11.0, 50.0]), (12.0, 19.5));
    assert_eq!(speed::server_ms("cfRequestDuration;dur=12.5"), Some(12.5));
    assert_eq!(speed::server_ms("cache, cfRequestDuration;dur=3"), Some(3.0));
    assert_eq!(speed::server_ms("nothing"), None);
}

#[test]
fn a_wifi_channel_tells_its_band() {
    assert_eq!(link::band(6), Some("2.4"));
    assert_eq!(link::band(36), Some("5"));
    assert_eq!(link::band(149), Some("5"));
    assert_eq!(link::band(0), None);
}

#[test]
fn a_reading_costs_the_bytes_of_the_marks_it_reads() {
    assert_eq!(wire_bytes(&ok(0)), 148 + 148 + 186);
    assert_eq!(wire_bytes(&with(0, Probe::Absent, Probe::Ok(3), Probe::Lost)), 148 + 186);
}
