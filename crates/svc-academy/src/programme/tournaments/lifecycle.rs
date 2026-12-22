use service_kit::schema::{Value, js_trim};

use super::ladder::{
    RankedStanding, SeasonRecord, SeasonStatus, StandingRecord, TournamentError, rank_standings,
};
use super::prize::assert_no_prize_attachment;

pub fn allowed_next_statuses(status: SeasonStatus) -> &'static [SeasonStatus] {
    match status {
        SeasonStatus::Scheduled => &[SeasonStatus::Live, SeasonStatus::Ended],
        SeasonStatus::Live => &[SeasonStatus::Frozen, SeasonStatus::Ended],
        SeasonStatus::Frozen => &[SeasonStatus::Ended],
        SeasonStatus::Ended => &[],
    }
}

pub fn transition_season(
    season: &SeasonRecord,
    next: SeasonStatus,
) -> Result<SeasonRecord, TournamentError> {
    assert_no_prize_attachment(&season.to_value())?;
    if !allowed_next_statuses(season.status).contains(&next) {
        return Err(TournamentError::new(
            format!(
                "Cannot move season from {} to {}",
                season.status.as_str(),
                next.as_str()
            ),
            "academy.season_invalid",
        ));
    }
    Ok(SeasonRecord {
        status: next,
        ..season.clone()
    })
}

pub fn assert_may_freeze(status: SeasonStatus) -> Result<(), TournamentError> {
    if status != SeasonStatus::Live {
        return Err(TournamentError::new(
            format!(
                "Cannot freeze snapshot from status {} — season must be live",
                status.as_str()
            ),
            "academy.season_invalid",
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FreezeStandingsSnapshot {
    pub season_id: String,
    pub frozen_at: i64,
    pub standings: Vec<RankedStanding>,
}

impl FreezeStandingsSnapshot {
    fn to_value(&self) -> Value {
        let rows = self
            .standings
            .iter()
            .map(|r| {
                Value::Object(vec![
                    ("seasonId".to_owned(), Value::String(r.season_id.clone())),
                    ("userId".to_owned(), Value::String(r.user_id.clone())),
                    ("score".to_owned(), Value::Number(num(r.score))),
                    ("updatedAt".to_owned(), Value::Date(Some(r.updated_at))),
                    ("rank".to_owned(), Value::Number(count_f(r.rank))),
                ])
            })
            .collect();
        Value::Object(vec![
            ("seasonId".to_owned(), Value::String(self.season_id.clone())),
            ("frozenAt".to_owned(), Value::Date(Some(self.frozen_at))),
            ("standings".to_owned(), Value::Array(rows)),
        ])
    }
}

#[expect(clippy::cast_precision_loss, reason = "a score is at most 1e9")]
fn num(n: i64) -> f64 {
    n as f64
}

#[expect(clippy::cast_precision_loss, reason = "a count is below 2^53")]
fn count_f(n: usize) -> f64 {
    n as f64
}

#[derive(Debug, Clone, PartialEq)]
pub struct FreezeInput<'a> {
    pub season_id: &'a str,
    pub status: SeasonStatus,
    pub rows: &'a [StandingRecord],
    pub frozen_at: i64,
    pub extra: Vec<(String, Value)>,
}

pub fn snapshot_standings_at_freeze(
    input: &FreezeInput<'_>,
) -> Result<FreezeStandingsSnapshot, TournamentError> {
    assert_may_freeze(input.status)?;
    let mut fields = vec![
        (
            "seasonId".to_owned(),
            Value::String(input.season_id.to_owned()),
        ),
        (
            "status".to_owned(),
            Value::String(input.status.as_str().to_owned()),
        ),
        ("frozenAt".to_owned(), Value::Date(Some(input.frozen_at))),
    ];
    fields.extend(input.extra.iter().cloned());
    assert_no_prize_attachment(&Value::Object(fields))?;
    if js_trim(input.season_id).is_empty() {
        return Err(TournamentError::new(
            "seasonId required for freeze snapshot",
            "academy.season_invalid",
        ));
    }
    let for_season: Vec<StandingRecord> = input
        .rows
        .iter()
        .filter(|r| r.season_id == input.season_id)
        .cloned()
        .collect();
    let snapshot = FreezeStandingsSnapshot {
        season_id: input.season_id.to_owned(),
        frozen_at: input.frozen_at,
        standings: rank_standings(&for_season),
    };
    assert_no_prize_attachment(&snapshot.to_value())?;
    Ok(snapshot)
}

pub fn freeze_season_with_snapshot(
    season: &SeasonRecord,
    rows: &[StandingRecord],
    frozen_at: i64,
) -> Result<(SeasonRecord, FreezeStandingsSnapshot), TournamentError> {
    assert_may_freeze(season.status)?;
    let snapshot = snapshot_standings_at_freeze(&FreezeInput {
        season_id: &season.id,
        status: season.status,
        rows,
        frozen_at,
        extra: Vec::new(),
    })?;
    Ok((transition_season(season, SeasonStatus::Frozen)?, snapshot))
}

#[cfg(test)]
mod tests {
    use super::super::prize::tests::s;
    use super::*;
    use service_kit::time::js_date;

    fn t(v: &str) -> i64 {
        js_date(v).unwrap().0
    }

    fn base(status: SeasonStatus) -> SeasonRecord {
        SeasonRecord {
            id: "s1".to_owned(),
            slug: "summer-26".to_owned(),
            title: "Summer".to_owned(),
            status,
            rules_summary: "Paper scores only".to_owned(),
            starts_at: t("2026-08-01T00:00:00.000Z"),
            ends_at: None,
            extra: Vec::new(),
        }
    }

    fn row(user: &str, score: i64, at: &str) -> StandingRecord {
        StandingRecord {
            season_id: "s1".to_owned(),
            user_id: user.to_owned(),
            score,
            updated_at: t(at),
        }
    }

    use SeasonStatus::{Ended, Frozen, Live, Scheduled};

    #[test]
    fn scheduled_live_frozen_ended() {
        let mut s = base(Scheduled);
        s = transition_season(&s, Live).unwrap();
        assert_eq!(s.status, Live);
        s = transition_season(&s, Frozen).unwrap();
        s = transition_season(&s, Ended).unwrap();
        assert_eq!(s.status, Ended);
    }

    #[test]
    fn refuses_scheduled_to_frozen() {
        let e = transition_season(&base(Scheduled), Frozen).unwrap_err();
        assert_eq!(e.code, "academy.season_invalid");
    }

    #[test]
    fn ended_is_terminal() {
        assert!(transition_season(&base(Ended), Live).is_err());
    }

    #[test]
    fn refuses_frozen_to_live() {
        let e = transition_season(&base(Frozen), Live).unwrap_err();
        assert_eq!(e.code, "academy.season_invalid");
        let m = e.message.to_lowercase();
        assert!(m.find("frozen").unwrap() < m.rfind("live").unwrap());
        assert_eq!(
            transition_season(&base(Frozen), Ended).unwrap().status,
            Ended
        );
    }

    #[test]
    fn wire_lifecycle_edges() {
        let wire = |status| SeasonRecord {
            id: "11111111-1111-1111-1111-111111111111".to_owned(),
            slug: "spring-open".to_owned(),
            title: "Spring Open".to_owned(),
            rules_summary: "Paper ladder only — no prize money on this stage.".to_owned(),
            ..base(status)
        };
        assert!(transition_season(&wire(Ended), Live).is_err());
        assert_eq!(
            transition_season(&wire(Live), Frozen).unwrap().status,
            Frozen
        );
        assert_eq!(
            transition_season(&wire(Frozen), Ended).unwrap().status,
            Ended
        );
        assert_eq!(
            transition_season(&wire(Scheduled), Live).unwrap().status,
            Live
        );
        let mut with_prize = wire(Live);
        with_prize.extra.push(("prizePool".to_owned(), s("1000")));
        assert!(assert_no_prize_attachment(&with_prize.to_value()).is_err());
    }

    #[test]
    fn freeze_snapshot_ranks_standings_with_no_money_fields() {
        let mut rows = vec![
            row("a", 10, "2026-08-01T12:00:00Z"),
            row("b", 50, "2026-08-01T13:00:00Z"),
            row("other-season", 99, "2026-08-01T10:00:00Z"),
        ];
        rows[2].season_id = "other".to_owned();
        let snap = snapshot_standings_at_freeze(&FreezeInput {
            season_id: "s1",
            status: Live,
            rows: &rows,
            frozen_at: t("2026-08-05T00:00:00.000Z"),
            extra: Vec::new(),
        })
        .unwrap();
        let users: Vec<&str> = snap.standings.iter().map(|r| r.user_id.as_str()).collect();
        assert_eq!(users, ["b", "a"]);
        assert_eq!((snap.standings[0].rank, snap.standings[0].score), (1, 50));
        let fields = snap.to_value();
        assert!(!fields.has("prize") && !fields.has("payout"));
        assert!(
            snapshot_standings_at_freeze(&FreezeInput {
                season_id: "s1",
                status: Scheduled,
                rows: &[],
                frozen_at: 0,
                extra: Vec::new(),
            })
            .is_err()
        );
    }

    #[test]
    fn freeze_season_with_snapshot_freezes_and_captures() {
        let (season, snapshot) =
            freeze_season_with_snapshot(&base(Live), &[row("z", 1, "2026-08-01T00:00:00Z")], 0)
                .unwrap();
        assert_eq!(season.status, Frozen);
        assert_eq!(snapshot.standings.len(), 1);
    }

    #[test]
    fn stage3_transition_and_freeze_refuse_prize_attachment() {
        let mut with_prize = base(Live);
        with_prize.extra.push(("prize".to_owned(), s("100.00")));
        assert!(transition_season(&with_prize, Frozen).is_err());
        assert!(
            snapshot_standings_at_freeze(&FreezeInput {
                season_id: "s1",
                status: Live,
                rows: &[],
                frozen_at: 0,
                extra: vec![("prizePool".to_owned(), s("1"))],
            })
            .is_err()
        );
    }

    #[test]
    fn only_the_next_statuses_are_allowed() {
        assert!(allowed_next_statuses(Ended).is_empty());
        assert!(allowed_next_statuses(Live).contains(&Frozen));
        assert!(allowed_next_statuses(Scheduled).contains(&Live));
        assert_eq!(allowed_next_statuses(Frozen), [Ended]);
        assert!(!allowed_next_statuses(Frozen).contains(&Live));
    }

    #[test]
    fn source_does_not_invent_all_length() {
        for src in [
            include_str!("lifecycle.rs"),
            include_str!("ladder.rs"),
            include_str!("mod.rs"),
        ] {
            assert!(!src.contains(&["limit.unwrap_or(all", ".len())"].concat()));
        }
    }
}
