use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::time::{civil_from_days, days_from_civil, days_in_month};

use super::{ASOF_INVALID, ControlError, MARGIN_UNSET};

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;
const SCALE: i128 = Amount::ONE.scaled();
const MS_DIVISOR: i128 = SCALE / 1000;
const MAX_MARGIN_SECONDS: i128 = 366 * 24 * 60 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Schedule {
    Hourly {
        minute: i64,
    },
    Daily {
        hour: i64,
        minute: i64,
    },
    Weekly {
        iso_weekday: i64,
        hour: i64,
        minute: i64,
    },
    Monthly {
        day: i64,
        hour: i64,
        minute: i64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Period {
    Hour,
    Day,
    IsoWeek,
    Month,
}

impl Period {
    pub fn as_str(self) -> &'static str {
        match self {
            Period::Hour => "hour",
            Period::Day => "day",
            Period::IsoWeek => "iso_week",
            Period::Month => "month",
        }
    }

    pub fn from_word(word: &str) -> Option<Period> {
        Some(match word {
            "hour" => Period::Hour,
            "day" => Period::Day,
            "iso_week" => Period::IsoWeek,
            "month" => Period::Month,
            _ => return None,
        })
    }
}

impl Schedule {
    pub fn from_parsed(j: &Json) -> Option<Schedule> {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "the schema holds each field to a small whole number"
        )]
        let n = |k: &str| match j.get(k) {
            Some(Json::Number(v)) => Some(*v as i64),
            _ => None,
        };
        Some(match j.get("cadence") {
            Some(Json::String(c)) if c == "hourly" => Schedule::Hourly {
                minute: n("minute")?,
            },
            Some(Json::String(c)) if c == "daily" => Schedule::Daily {
                hour: n("hour")?,
                minute: n("minute")?,
            },
            Some(Json::String(c)) if c == "weekly" => Schedule::Weekly {
                iso_weekday: n("isoWeekday")?,
                hour: n("hour")?,
                minute: n("minute")?,
            },
            Some(Json::String(c)) if c == "monthly" => Schedule::Monthly {
                day: n("day")?,
                hour: n("hour")?,
                minute: n("minute")?,
            },
            _ => return None,
        })
    }

    pub fn period(self) -> Period {
        match self {
            Schedule::Hourly { .. } => Period::Hour,
            Schedule::Daily { .. } => Period::Day,
            Schedule::Weekly { .. } => Period::IsoWeek,
            Schedule::Monthly { .. } => Period::Month,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bounds {
    pub start: i64,
    pub end: i64,
}

fn day_of(at: i64) -> (i64, i64) {
    (at.div_euclid(DAY_MS), at.rem_euclid(DAY_MS))
}

pub fn iso_week_start(at: i64) -> i64 {
    let (days, _) = day_of(at);
    let weekday = (days + 3).rem_euclid(7) + 1;
    (days - (weekday - 1)) * DAY_MS
}

pub fn period_bounds(period: Period, at: i64) -> Bounds {
    let (days, into) = day_of(at);
    match period {
        Period::Hour => {
            let start = days * DAY_MS + into.div_euclid(HOUR_MS) * HOUR_MS;
            Bounds {
                start,
                end: start + HOUR_MS,
            }
        }
        Period::Day => Bounds {
            start: days * DAY_MS,
            end: (days + 1) * DAY_MS,
        },
        Period::IsoWeek => {
            let start = iso_week_start(at);
            Bounds {
                start,
                end: start + 7 * DAY_MS,
            }
        }
        Period::Month => {
            let (year, month, _) = civil_from_days(days);
            let (next_year, next_month) = if month == 12 {
                (year + 1, 1)
            } else {
                (year, month + 1)
            };
            Bounds {
                start: days_from_civil(year, month, 1) * DAY_MS,
                end: days_from_civil(next_year, next_month, 1) * DAY_MS,
            }
        }
    }
}

pub fn due_instant(schedule: Schedule, period_start: i64) -> Option<i64> {
    let minutes = |m: i64| m * 60_000;
    match schedule {
        Schedule::Hourly { minute } => Some(period_start + minutes(minute)),
        Schedule::Daily { hour, minute } => Some(period_start + hour * HOUR_MS + minutes(minute)),
        Schedule::Weekly {
            iso_weekday,
            hour,
            minute,
        } => Some(period_start + (iso_weekday - 1) * DAY_MS + hour * HOUR_MS + minutes(minute)),
        Schedule::Monthly { day, hour, minute } => {
            let (year, month, _) = civil_from_days(period_start.div_euclid(DAY_MS));
            if day > days_in_month(year, month) {
                return None;
            }
            Some(days_from_civil(year, month, day) * DAY_MS + hour * HOUR_MS + minutes(minute))
        }
    }
}

pub fn margin_millis(margin: &str) -> Result<i64, ControlError> {
    let unset = || ControlError::code(MARGIN_UNSET);
    let t = service_kit::schema::js_trim(margin);
    if t.is_empty() {
        return Err(unset());
    }
    let scaled = parse_amount(t).map_err(|_| unset())?.scaled();
    if scaled < 0 || scaled / SCALE > MAX_MARGIN_SECONDS {
        return Err(unset());
    }
    i64::try_from(scaled / MS_DIVISOR).map_err(|_| unset())
}

pub fn read_instant(as_of: i64, margin: &str) -> Result<i64, ControlError> {
    Ok(as_of - margin_millis(margin)?)
}

pub fn assert_not_future(as_of: i64, now: i64) -> Result<(), ControlError> {
    if as_of > now {
        return Err(ControlError::code(ASOF_INVALID));
    }
    Ok(())
}
