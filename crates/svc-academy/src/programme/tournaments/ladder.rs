use service_kit::schema::{Value, js_trim};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SeasonStatus {
    Scheduled,
    Live,
    Frozen,
    Ended,
}

impl SeasonStatus {
    pub const ALL: [SeasonStatus; 4] = [
        SeasonStatus::Scheduled,
        SeasonStatus::Live,
        SeasonStatus::Frozen,
        SeasonStatus::Ended,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            SeasonStatus::Scheduled => "scheduled",
            SeasonStatus::Live => "live",
            SeasonStatus::Frozen => "frozen",
            SeasonStatus::Ended => "ended",
        }
    }

    pub fn parse(s: &str) -> Option<SeasonStatus> {
        SeasonStatus::ALL.into_iter().find(|v| v.as_str() == s)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SeasonRecord {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub status: SeasonStatus,
    pub rules_summary: String,
    pub starts_at: i64,
    pub ends_at: Option<i64>,
    pub extra: Vec<(String, Value)>,
}

impl SeasonRecord {
    pub fn to_value(&self) -> Value {
        let mut fields = vec![
            ("id".to_owned(), Value::String(self.id.clone())),
            ("slug".to_owned(), Value::String(self.slug.clone())),
            ("title".to_owned(), Value::String(self.title.clone())),
            (
                "status".to_owned(),
                Value::String(self.status.as_str().to_owned()),
            ),
            (
                "rulesSummary".to_owned(),
                Value::String(self.rules_summary.clone()),
            ),
            ("startsAt".to_owned(), Value::Date(Some(self.starts_at))),
            (
                "endsAt".to_owned(),
                self.ends_at.map_or(Value::Null, |ms| Value::Date(Some(ms))),
            ),
        ];
        fields.extend(self.extra.iter().cloned());
        Value::Object(fields)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StandingRecord {
    pub season_id: String,
    pub user_id: String,
    pub score: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RankedStanding {
    pub season_id: String,
    pub user_id: String,
    pub score: i64,
    pub updated_at: i64,
    pub rank: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TournamentError {
    pub message: String,
    pub code: &'static str,
}

impl TournamentError {
    pub fn new(message: impl Into<String>, code: &'static str) -> TournamentError {
        TournamentError {
            message: message.into(),
            code,
        }
    }
}

pub fn rank_standings(rows: &[StandingRecord]) -> Vec<RankedStanding> {
    let mut sorted = rows.to_vec();
    sorted.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.updated_at.cmp(&b.updated_at))
    });
    sorted
        .into_iter()
        .enumerate()
        .map(|(i, r)| RankedStanding {
            season_id: r.season_id,
            user_id: r.user_id,
            score: r.score,
            updated_at: r.updated_at,
            rank: i + 1,
        })
        .collect()
}

pub fn assert_season_slug(slug: &str) -> Result<String, TournamentError> {
    let s = js_trim(slug).to_lowercase();
    let b = s.as_bytes();
    let edge = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let ok = (3..=64).contains(&b.len())
        && b.first().is_some_and(edge)
        && b.last().is_some_and(edge)
        && b.iter().all(|c| edge(c) || *c == b'-');
    if !ok {
        return Err(TournamentError::new(
            "Season slug must be 3–64 chars, lowercase alphanumeric + hyphen",
            "academy.season_invalid",
        ));
    }
    Ok(s)
}

pub fn assert_score(score: f64) -> Result<i64, TournamentError> {
    if score.fract() != 0.0 || !score.is_finite() || !(0.0..=1_000_000_000.0).contains(&score) {
        return Err(TournamentError::new(
            "Score must be an integer 0…1e9",
            "academy.standing_invalid",
        ));
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "an integer in 0..=1e9, checked above"
    )]
    Ok(score as i64)
}

pub fn assert_may_write_score(status: SeasonStatus) -> Result<(), TournamentError> {
    if status != SeasonStatus::Live {
        return Err(TournamentError::new(
            format!(
                "Season is {} — scores only write while live",
                status.as_str()
            ),
            "academy.season_not_live",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::time::js_date;

    fn row(user: &str, score: i64, t: &str) -> StandingRecord {
        StandingRecord {
            season_id: "s".to_owned(),
            user_id: user.to_owned(),
            score,
            updated_at: js_date(t).unwrap().0,
        }
    }

    fn abc3(a: i64, b: i64, c: i64) -> Vec<StandingRecord> {
        vec![
            row("a", a, "2026-08-01T12:00:00Z"),
            row("b", b, "2026-08-01T13:00:00Z"),
            row("c", c, "2026-08-01T11:00:00Z"),
        ]
    }

    fn ids(r: &[RankedStanding]) -> Vec<&str> {
        r.iter().map(|x| x.user_id.as_str()).collect()
    }

    #[test]
    fn rank_standings_orders_by_score_desc_then_earlier_update_first() {
        let ranked = rank_standings(&abc3(10, 20, 20));
        assert_eq!(ids(&ranked), ["c", "b", "a"]);
        assert_eq!(ranked.iter().map(|r| r.rank).collect::<Vec<_>>(), [1, 2, 3]);
    }

    #[test]
    fn validators() {
        assert_eq!(assert_season_slug("Summer-2026").unwrap(), "summer-2026");
        assert!(assert_season_slug("x").is_err());
        assert!(assert_score(-1.0).is_err());
        assert!(assert_may_write_score(SeasonStatus::Frozen).is_err());
        assert!(assert_may_write_score(SeasonStatus::Live).is_ok());
    }
}
