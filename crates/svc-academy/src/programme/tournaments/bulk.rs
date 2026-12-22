use service_kit::s2s::js_length;
use service_kit::schema::js_trim;

use super::calendar::assert_score_window_open;
use super::ladder::{SeasonRecord, SeasonStatus, assert_may_write_score, assert_score};

#[derive(Debug, Clone, PartialEq)]
pub struct ScorePatch {
    pub user_id: String,
    pub score: f64,
}

impl ScorePatch {
    pub fn new(user_id: &str, score: f64) -> ScorePatch {
        ScorePatch {
            user_id: user_id.to_owned(),
            score,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefuseReason {
    SeasonNotLive,
    Empty,
    InvalidRow,
    DuplicateUser,
}

impl RefuseReason {
    pub fn as_str(self) -> &'static str {
        match self {
            RefuseReason::SeasonNotLive => "season_not_live",
            RefuseReason::Empty => "empty",
            RefuseReason::InvalidRow => "invalid_row",
            RefuseReason::DuplicateUser => "duplicate_user",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum BulkScoreResult {
    Ok {
        patches: Vec<ScorePatch>,
    },
    Refuse {
        reason: RefuseReason,
        message: String,
        bad_user_id: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct BulkInput<'a> {
    pub season_status: SeasonStatus,
    pub season_id: &'a str,
    pub patches: &'a [ScorePatch],
    pub starts_at: Option<i64>,
    pub ends_at: Option<i64>,
    pub now: i64,
}

impl<'a> BulkInput<'a> {
    pub fn status_only(
        season_status: SeasonStatus,
        season_id: &'a str,
        patches: &'a [ScorePatch],
    ) -> BulkInput<'a> {
        BulkInput {
            season_status,
            season_id,
            patches,
            starts_at: None,
            ends_at: None,
            now: 0,
        }
    }
}

fn refuse(
    reason: RefuseReason,
    message: impl Into<String>,
    bad: Option<String>,
) -> BulkScoreResult {
    BulkScoreResult::Refuse {
        reason,
        message: message.into(),
        bad_user_id: bad,
    }
}

pub fn validate_bulk_score_write(input: &BulkInput<'_>) -> BulkScoreResult {
    if let Err(e) = assert_may_write_score(input.season_status) {
        return refuse(RefuseReason::SeasonNotLive, e.message, None);
    }
    if let Some(starts_at) = input.starts_at {
        let season = SeasonRecord {
            id: input.season_id.to_owned(),
            slug: "bulk-gate".to_owned(),
            title: "bulk-gate".to_owned(),
            status: input.season_status,
            rules_summary: String::new(),
            starts_at,
            ends_at: input.ends_at,
            extra: Vec::new(),
        };
        if let Err(e) = assert_score_window_open(&season, input.now) {
            return refuse(RefuseReason::SeasonNotLive, e.message, None);
        }
    }
    if input.patches.is_empty() {
        return refuse(
            RefuseReason::Empty,
            "No score patches — refuse invent empty bulk write",
            None,
        );
    }
    let mut seen: Vec<&str> = Vec::new();
    let mut out = Vec::new();
    for p in input.patches {
        let user_id = js_trim(&p.user_id);
        if user_id.is_empty() || js_length(user_id) > 64 {
            return refuse(
                RefuseReason::InvalidRow,
                "userId required (1–64)",
                Some(p.user_id.clone()),
            );
        }
        if seen.contains(&user_id) {
            return refuse(
                RefuseReason::DuplicateUser,
                format!("Duplicate userId {user_id}"),
                Some(user_id.to_owned()),
            );
        }
        if let Err(e) = assert_score(p.score) {
            return refuse(
                RefuseReason::InvalidRow,
                e.message,
                Some(user_id.to_owned()),
            );
        }
        seen.push(user_id);
        out.push(ScorePatch::new(user_id, p.score));
    }
    BulkScoreResult::Ok { patches: out }
}

pub fn is_bulk_score_ok(r: &BulkScoreResult) -> bool {
    matches!(r, BulkScoreResult::Ok { .. })
}

pub fn bulk_accepted_count(r: &BulkScoreResult) -> usize {
    match r {
        BulkScoreResult::Ok { patches } => patches.len(),
        BulkScoreResult::Refuse { .. } => 0,
    }
}

pub fn bulk_refuse_reason(r: &BulkScoreResult) -> Option<&'static str> {
    match r {
        BulkScoreResult::Ok { .. } => None,
        BulkScoreResult::Refuse { reason, .. } => Some(reason.as_str()),
    }
}

pub fn is_bulk_score_refused(r: &BulkScoreResult) -> bool {
    !is_bulk_score_ok(r)
}

pub fn bulk_accepted_count_label(r: &BulkScoreResult) -> String {
    bulk_accepted_count(r).to_string()
}

pub fn bulk_refuse_reason_label(r: &BulkScoreResult) -> String {
    bulk_refuse_reason(r).unwrap_or_default().to_owned()
}

pub fn is_bulk_score_empty_ok(r: &BulkScoreResult) -> bool {
    is_bulk_score_ok(r) && bulk_accepted_count(r) == 0
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BulkBoardCard {
    pub ok: bool,
    pub accepted: usize,
    pub refused: bool,
    pub reason: Option<&'static str>,
    pub empty_ok: bool,
    pub accepted_label: String,
    pub reason_label: String,
}

pub fn bulk_score_board_card(r: &BulkScoreResult) -> BulkBoardCard {
    BulkBoardCard {
        ok: is_bulk_score_ok(r),
        accepted: bulk_accepted_count(r),
        refused: is_bulk_score_refused(r),
        reason: bulk_refuse_reason(r),
        empty_ok: is_bulk_score_empty_ok(r),
        accepted_label: bulk_accepted_count_label(r),
        reason_label: bulk_refuse_reason_label(r),
    }
}

pub fn bulk_score_status_line(r: &BulkScoreResult) -> String {
    let c = bulk_score_board_card(r);
    format!(
        "ok={} accepted={} refused={}",
        if c.ok { "1" } else { "0" },
        c.accepted,
        if c.refused { "1" } else { "0" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::time::js_date;

    fn t(s: &str) -> i64 {
        js_date(s).unwrap().0
    }

    fn one(user: &str, score: f64) -> Vec<ScorePatch> {
        vec![ScorePatch::new(user, score)]
    }

    fn refused_not_live() -> BulkScoreResult {
        BulkScoreResult::Refuse {
            reason: RefuseReason::SeasonNotLive,
            message: "x".to_owned(),
            bad_user_id: None,
        }
    }

    #[test]
    fn refuses_non_live_season_and_empty_patches() {
        let p = one("u", 1.0);
        assert!(is_bulk_score_refused(&validate_bulk_score_write(
            &BulkInput::status_only(SeasonStatus::Frozen, "s1", &p)
        )));
        assert!(is_bulk_score_refused(&validate_bulk_score_write(
            &BulkInput::status_only(SeasonStatus::Live, "s1", &[])
        )));
    }

    #[test]
    fn refuses_live_season_after_ends_at_when_calendar_bounds_given() {
        let p = one("u", 10.0);
        let gate = |now: &str| {
            validate_bulk_score_write(&BulkInput {
                season_status: SeasonStatus::Live,
                season_id: "s1",
                patches: &p,
                starts_at: Some(t("2026-08-01T00:00:00.000Z")),
                ends_at: Some(t("2026-08-31T00:00:00.000Z")),
                now: t(now),
            })
        };
        let BulkScoreResult::Refuse {
            reason, message, ..
        } = gate("2026-09-01T00:00:00.000Z")
        else {
            panic!("expected a refusal");
        };
        assert_eq!(reason, RefuseReason::SeasonNotLive);
        assert!(message.to_lowercase().contains("calendar window"));
        assert!(is_bulk_score_ok(&gate("2026-08-15T00:00:00.000Z")));
    }

    #[test]
    fn refuses_duplicate_user_and_bad_score() {
        let dup = vec![ScorePatch::new("u1", 1.0), ScorePatch::new("u1", 2.0)];
        let r = validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &dup));
        assert_eq!(bulk_refuse_reason(&r), Some("duplicate_user"));
        let bad = one("u1", -1.0);
        let r = validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &bad));
        assert_eq!(bulk_refuse_reason(&r), Some("invalid_row"));
    }

    #[test]
    fn applies_validated_patches_without_invent_scores() {
        let p = vec![ScorePatch::new("a", 10.0), ScorePatch::new("b", 20.0)];
        let v = validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &p));
        let BulkScoreResult::Ok { patches } = &v else {
            panic!("expected ok");
        };
        assert_eq!(patches, &p);
        assert!(is_bulk_score_ok(&v));
        let u = one("u", 1.0);
        let refused =
            validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Frozen, "s1", &u));
        assert!(!is_bulk_score_ok(&refused));
    }

    #[test]
    fn accepted_count_and_refuse_reason_without_invent() {
        let a = one("a", 1.0);
        let bad =
            validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Frozen, "s1", &a));
        assert_eq!(bulk_accepted_count(&bad), 0);
        assert!(bulk_refuse_reason(&bad).is_some());
        let p = vec![ScorePatch::new("a", 1.0), ScorePatch::new("b", 2.0)];
        let ok = validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &p));
        assert_eq!(bulk_accepted_count(&ok), 2);
        assert_eq!(bulk_refuse_reason(&ok), None);
    }

    #[test]
    fn wave35_labels_and_empty_ok() {
        let refused = refused_not_live();
        assert!(is_bulk_score_refused(&refused));
        assert_eq!(bulk_refuse_reason_label(&refused), "season_not_live");
        assert_eq!(bulk_accepted_count_label(&refused), "0");
        let empty_ok = BulkScoreResult::Ok { patches: vec![] };
        assert!(is_bulk_score_empty_ok(&empty_ok));
        assert!(!is_bulk_score_refused(&empty_ok));
    }

    #[test]
    fn wave43_board_and_export_parse() {
        let refused = refused_not_live();
        let card = bulk_score_board_card(&refused);
        assert!(!card.ok);
        assert_eq!(card.reason, Some("season_not_live"));
    }

    #[test]
    fn wave47_status_and_round_trip_on_ok() {
        let p = one("u1", 10.0);
        let ok = validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &p));
        assert!(is_bulk_score_ok(&ok));
        let line = bulk_score_status_line(&ok);
        assert!(line.starts_with("ok=1 accepted=") && line.ends_with(" refused=0"));
    }

    #[test]
    fn wave47_empty_refuse_status() {
        let refused =
            validate_bulk_score_write(&BulkInput::status_only(SeasonStatus::Live, "s1", &[]));
        assert!(is_bulk_score_refused(&refused));
        assert!(bulk_score_status_line(&refused).contains("refused=1"));
    }
}
