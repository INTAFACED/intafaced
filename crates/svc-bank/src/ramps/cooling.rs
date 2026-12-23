use service_kit::time::Instant;

use super::refs::js_trim;

const MS_PER_HOUR: i64 = 60 * 60 * 1000;

fn digits(raw: Option<&str>) -> Option<&str> {
    let t = js_trim(raw.unwrap_or_default());
    (!t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())).then_some(t)
}

fn hours_of(t: &str) -> i64 {
    t.parse::<i64>().unwrap_or(i64::MAX)
}

pub fn read_hours(raw: Option<&str>) -> Option<i64> {
    digits(raw).map(hours_of)
}

pub fn ends_at(hours: i64, updated_at: Instant) -> Option<Instant> {
    const MAX_DATE_MS: i64 = 8_640_000_000_000_000;
    let end = hours
        .checked_mul(MS_PER_HOUR)
        .and_then(|w| updated_at.0.checked_add(w))?;
    (end.abs() <= MAX_DATE_MS).then_some(Instant(end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_is_read_as_the_typescript_reads_it() {
        assert_eq!(read_hours(Some(" -1 ")), None);
        assert_eq!(read_hours(Some(" 24 ")), Some(24));
        assert_eq!(read_hours(Some("1.5")), None);
        assert_eq!(ends_at(1, Instant(0)), Some(Instant(MS_PER_HOUR)));
        assert_eq!(ends_at(i64::MAX, Instant(0)), None);
    }
}
