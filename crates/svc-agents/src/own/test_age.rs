//! `POST /internal/test/age` (the service kit's TEST age door, `packages/service-kit/src/test-age.ts`, as svc-bank's
//! `test_age` answers it): a TEST stack's door that makes one of svc-agents' own records older, as if it had been made
//! `ms` earlier, so a journey sees what a person sees once time has passed. It moves no clock: only that record's own
//! times move back, all by the same amount. Closed unless `TEST_AGE_DOOR=on`, which refuses to start outside dev or test.
//!
//! A signed service call only (svc-edge's signature is not one), its body bound; then the door's switch (403), the body
//! (400), the subject (400) and the record (404 when none). Subject: `schedule`, an own agent's schedule (id: its id):
//! its stored next due time (when it has one), its made and changed times, and every occurrence's due, made and changed
//! times. J-agents-07 #4 ages a cancelled schedule past when its next occurrence would have been due.

use postgres::IsolationLevel;
use service_kit::json::{self, Json};
use service_kit::server::{Request, Response};

use crate::db::{self, StoreError};
use crate::door::AgentsDoor;

pub const PATH: &str = "/internal/test/age";
pub const ENV: &str = "TEST_AGE_DOOR";
/// The longest a record is aged at once (`TEST_AGE_MAX_MS`): a day.
pub const MAX_MS: i64 = 86_400_000;
pub const SUBJECTS: [&str; 1] = ["schedule"];

/// `testAgeDoorOpen`: unset or `off` is closed; `on` only in an explicit dev or test process.
pub fn open(
    raw: Option<&str>,
    app_env: Option<&str>,
    node_env: Option<&str>,
) -> Result<bool, String> {
    let v = raw
        .map(|r| service_kit::money::js_trim(r).to_lowercase())
        .unwrap_or_default();
    if v.is_empty() || v == "off" {
        return Ok(false);
    }
    if v != "on" {
        return Err(format!("{ENV} must be unset, off or on"));
    }
    let node_prod =
        node_env.is_some_and(|n| service_kit::money::js_trim(n).to_lowercase() == "production");
    if !matches!(app_env, Some("dev" | "test")) || node_prod {
        let q = |v: Option<&str>| v.map_or_else(|| "null".to_owned(), |s| Json::str(s).compact());
        return Err(format!(
            "{ENV}=on is a TEST stack's door and is refused unless APP_ENV is exactly dev or test and NODE_ENV is not production (got APP_ENV {}, NODE_ENV {})",
            q(app_env),
            q(node_env)
        ));
    }
    Ok(true)
}

fn reply(status: u16, body: Json) -> Response {
    Response {
        status,
        body: body.compact(),
    }
}

fn refusal(status: u16, code: &str, message: &str) -> Response {
    reply(
        status,
        Json::obj([("error", Json::str(code)), ("message", Json::str(message))]),
    )
}

fn is_uuid(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// The body: `{ subject: string, id: string (trimmed, 1 to 200), ms: integer 1..=MAX_MS }`, nothing else.
fn parse(body: &str) -> Result<(String, String, i64), String> {
    let doc = json::parse(body).map_err(|_| "body: Expected object".to_owned())?;
    let Json::Object(fields) = &doc else {
        return Err("body: Expected object".to_owned());
    };
    if let Some((k, _)) = fields
        .iter()
        .find(|(k, _)| !matches!(k.as_str(), "subject" | "id" | "ms"))
    {
        return Err(format!("{k}: Unrecognized key"));
    }
    let Some(Json::String(subject)) = doc.get("subject") else {
        return Err("subject: Expected string".to_owned());
    };
    let Some(Json::String(id)) = doc.get("id") else {
        return Err("id: Expected string".to_owned());
    };
    let id = service_kit::money::js_trim(id).to_owned();
    if id.is_empty() || id.chars().count() > 200 {
        return Err("id: must hold 1 to 200 characters".to_owned());
    }
    let Some(Json::Number(ms)) = doc.get("ms") else {
        return Err("ms: Expected number".to_owned());
    };
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        reason = "checked whole and within a day first"
    )]
    if ms.fract() != 0.0 || *ms < 1.0 || *ms > MAX_MS as f64 {
        return Err(format!("ms: must be a whole number from 1 to {MAX_MS}"));
    }
    #[allow(
        clippy::cast_possible_truncation,
        reason = "a whole number within a day"
    )]
    Ok((subject.clone(), id, *ms as i64))
}

/// Ages one schedule and its occurrences by `ms`; `None` when there is no such schedule.
fn age_schedule(
    door: &AgentsDoor,
    id: &str,
    ms: i64,
) -> Result<Option<Vec<(&'static str, Json)>>, StoreError> {
    if !is_uuid(id) {
        return Ok(None);
    }
    let secs = format!("{}.{:03}", ms.div_euclid(1000), ms.rem_euclid(1000));
    let pool = door.store().pool()?;
    db::transaction(pool, IsolationLevel::ReadCommitted, |tx| {
        let rows = tx.query(
            "UPDATE agents.own_agent_schedules
                SET next_due_at = next_due_at - make_interval(secs => $2::text::double precision),
                    created_at = created_at - make_interval(secs => $2::text::double precision),
                    updated_at = updated_at - make_interval(secs => $2::text::double precision)
              WHERE id = $1::text::uuid
             RETURNING to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),
                       to_char(next_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
            &[&id, &secs],
        )?;
        let Some(row) = rows.first() else {
            return Ok(None);
        };
        let created: String = row.try_get(0)?;
        let next: Option<String> = row.try_get(1)?;
        let aged = tx.execute(
            "UPDATE agents.own_agent_auto_runs
                SET due_at = due_at - make_interval(secs => $2::text::double precision),
                    created_at = created_at - make_interval(secs => $2::text::double precision),
                    updated_at = updated_at - make_interval(secs => $2::text::double precision)
              WHERE source = 'schedule' AND source_id = $1::text::uuid",
            &[&id, &secs],
        )?;
        Ok(Some(vec![
            ("createdAt", Json::str(created)),
            ("nextDueAt", next.map_or(Json::Null, Json::String)),
            (
                "occurrences",
                Json::int(i64::try_from(aged).unwrap_or(i64::MAX)),
            ),
        ]))
    })
}

/// The door, when the request is for it; `caller` is the service the request is signed as.
pub fn answer(
    door: &AgentsDoor,
    req: &Request<'_>,
    open: bool,
    caller: impl FnOnce() -> Option<String>,
) -> Option<Response> {
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    if req.method != "POST" || path != PATH {
        return None;
    }
    match caller() {
        None => return Some(unauthenticated()),
        Some(s) if s == "svc-edge" => return Some(unauthenticated()),
        Some(_) => {}
    }
    if !open {
        return Some(refusal(
            403,
            "test_age.door_closed",
            &format!("the TEST age door is closed: {ENV} is not on, so no record is aged"),
        ));
    }
    let (subject, id, ms) = match parse(req.body) {
        Ok(p) => p,
        Err(words) => return Some(refusal(400, "test_age.invalid", &words)),
    };
    if !SUBJECTS.contains(&subject.as_str()) {
        return Some(refusal(
            400,
            "test_age.invalid",
            &format!("subject must be one of {}", SUBJECTS.join(", ")),
        ));
    }
    Some(match age_schedule(door, &id, ms) {
        Ok(None) => refusal(
            404,
            "test_age.not_found",
            &format!("no {subject} {id} this door may age"),
        ),
        Ok(Some(fields)) => {
            let mut out = vec![
                ("ok".to_owned(), Json::Bool(true)),
                ("subject".to_owned(), Json::str(&subject)),
                ("id".to_owned(), Json::str(&id)),
                ("agedMs".to_owned(), Json::int(ms)),
            ];
            out.extend(fields.into_iter().map(|(k, v)| (k.to_owned(), v)));
            reply(200, Json::Object(out))
        }
        Err(_) => reply(
            500,
            Json::obj([
                ("statusCode", Json::int(500)),
                ("error", Json::str("Internal Server Error")),
                ("message", Json::str("An internal server error occurred")),
            ]),
        ),
    })
}

fn unauthenticated() -> Response {
    refusal(
        401,
        "test_age.unauthenticated",
        "the TEST age door answers a signed service call only",
    )
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn the_door_is_open_only_on_an_explicit_test_stack() {
        assert!(!open(None, None, None).unwrap());
        assert!(!open(Some(" OFF "), Some("prod"), None).unwrap());
        assert!(open(Some("on"), Some("test"), Some("test")).unwrap());
        assert!(open(Some(" ON "), Some("dev"), None).unwrap());
        assert!(open(Some("on"), Some("prod"), None).is_err());
        assert!(open(Some("on"), None, None).is_err());
        assert!(open(Some("on"), Some("test"), Some(" Production ")).is_err());
        assert!(open(Some("yes"), Some("test"), None).is_err());
    }

    #[test]
    fn the_body_is_a_subject_an_id_and_whole_milliseconds_within_a_day() {
        assert_eq!(
            parse(r#"{"subject":"schedule","id":" a ","ms":70000}"#).unwrap(),
            ("schedule".to_owned(), "a".to_owned(), 70_000)
        );
        for bad in [
            "[]",
            r#"{"subject":"schedule","id":"a","ms":0}"#,
            r#"{"subject":"schedule","id":"a","ms":1.5}"#,
            r#"{"subject":"schedule","id":"a","ms":86400001}"#,
            r#"{"subject":"schedule","id":"  ","ms":1}"#,
            r#"{"subject":"schedule","id":"a","ms":1,"extra":1}"#,
            r#"{"id":"a","ms":1}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
