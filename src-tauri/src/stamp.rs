//! Times written into file names and files, in UTC: `20261028-123456` for backups and
//! snapshots, `2026-10-28T12:34:56Z` in JSON.

use std::time::{SystemTime, UNIX_EPOCH};

/// `YYYYMMDD-HHMMSS` in UTC.
pub(crate) fn utc_stamp(t: SystemTime) -> String {
    let (y, mo, d, h, mi, s) = civil(t);
    format!("{y:04}{mo:02}{d:02}-{h:02}{mi:02}{s:02}")
}

/// `2026-11-01T09:12:00Z`.
pub(crate) fn iso_utc(t: SystemTime) -> String {
    let (y, mo, d, h, mi, s) = civil(t);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
}

/// Year, month, day, hour, minute and second in UTC.
fn civil(t: SystemTime) -> (i64, i64, i64, u64, u64, u64) {
    let secs = t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day, rem / 3600, rem % 3600 / 60, rem % 60)
}

/// The seconds since 1970 a stamp names (`YYYYMMDD-HHMMSS`, with or without `-<n>`); none for a
/// text that is no stamp or names no real time of day.
pub(crate) fn stamp_secs(stamp: &str) -> Option<u64> {
    let b = stamp.as_bytes();
    if b.len() < 15 || b[8] != b'-' {
        return None;
    }
    let n = |r: std::ops::Range<usize>| stamp.get(r)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (n(0..4)?, n(4..6)?, n(6..8)?, n(9..11)?, n(11..13)?, n(13..15)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 59 {
        return None;
    }
    // Days since 1970-01-01 from a civil date (Howard Hinnant's algorithm, the other way).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(days * 86_400 + h * 3600 + mi * 60 + s).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamp() {
        assert_eq!(utc_stamp(UNIX_EPOCH), "19700101-000000");
        assert_eq!(utc_stamp(UNIX_EPOCH + std::time::Duration::from_secs(1_793_190_896)), "20261028-123456");
        assert_eq!(iso_utc(UNIX_EPOCH + std::time::Duration::from_secs(1_793_190_896)), "2026-10-28T12:34:56Z");
        assert_eq!(crate::backup::stamp_of("glyx-20261028-123456-2.yml").as_deref(), Some("20261028-123456-2"));
        assert_eq!(crate::backup::stamp_of("glyx.yml.before-grid"), None);
        assert_eq!(stamp_secs("20261028-123456"), Some(1_793_190_896));
        assert_eq!(stamp_secs("20261028-123456-2"), Some(1_793_190_896));
        assert_eq!(stamp_secs("19700101-000000"), Some(0));
        assert_eq!((stamp_secs("20261328-123456"), stamp_secs("glyx"), stamp_secs("20261028-246060")), (None, None, None));
    }
}
