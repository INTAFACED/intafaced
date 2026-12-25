use postgres::{GenericClient, IsolationLevel};
use service_kit::json::Json;
use service_kit::schema::{Outcome as Parsed, Value};
use service_kit::time::{Instant, zod_datetime};

use crate::controls::{ControlError, RunRow, run_columns, to_run};
use crate::db::{Store, StoreError, transaction};
use crate::door;
use crate::errors::{self, Failure};

pub const RECONCILIATION_EVALUATION_SETTLE_SECONDS: i64 = 30;

fn iso(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

fn store(e: StoreError) -> Failure {
    match e.code {
        Some(code) if code.starts_with("ledger.") => Failure::Ledger {
            code,
            message: e.message,
        },
        _ => Failure::Fault,
    }
}

impl From<StoreError> for Failure {
    fn from(e: StoreError) -> Failure {
        store(e)
    }
}

impl From<postgres::Error> for Failure {
    fn from(_: postgres::Error) -> Failure {
        Failure::Fault
    }
}

fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).as_str().unwrap_or("")
}

fn contract(name: &str, value: &Json) -> Result<Json, Failure> {
    match door::parse(name, Value::from_json(value)) {
        Ok(Parsed::Ok(out)) => out.to_json().ok_or(Failure::Fault),
        _ => Err(Failure::Fault),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Watermark {
    pub position: String,
    pub integrity: Option<String>,
    pub last_write_at: Option<String>,
}

pub fn restore_as_of(body: Option<&Json>) -> Result<Option<String>, Failure> {
    let refused = || {
        Failure::ledger(
            errors::RESTORE_ASOF_INVALID,
            "restore watermark: send {} or { asOf } with one instant and its offset",
        )
    };
    match body {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Object(fields)) if fields.is_empty() => Ok(None),
        Some(object @ Json::Object(_)) => {
            match door::parse("restoreWatermark", Value::from_json(object)) {
                Ok(Parsed::Ok(input)) => Ok(Some(text(&input, "asOf").to_owned())),
                _ => Err(refused()),
            }
        }
        Some(_) => Err(refused()),
    }
}

fn uninitialised() -> Failure {
    Failure::ledger(
        "ledger.uninitialised",
        "chain_tip is missing: the ledger is not initialised",
    )
}

pub fn restore_watermark(c: &mut impl GenericClient) -> Result<Watermark, Failure> {
    let tips = c.query(
        "SELECT seq::text AS seq, hash FROM chain_tip WHERE id = true",
        &[],
    )?;
    let tip = tips.first().ok_or_else(uninitialised)?;
    let last = c.query_one(
        &format!("SELECT {} FROM ledger_tx", iso("MAX(posted_at)")),
        &[],
    )?;
    Ok(Watermark {
        position: tip.try_get(0)?,
        integrity: tip.try_get(1)?,
        last_write_at: last.try_get(0)?,
    })
}

pub fn restore_watermark_as_of(
    store: &Store,
    as_of: Instant,
    bound_ms: Option<i64>,
) -> Result<Watermark, Failure> {
    let Some(bound) = bound_ms else {
        return Err(Failure::ledger(
            errors::SKEW_BOUND_UNSET,
            "the clock skew bound is unset, so no position can be fixed as of an instant",
        ));
    };
    let pool = store.pool()?;
    let now: Option<i64> = transaction(pool, IsolationLevel::ReadCommitted, |tx| {
        let rows = tx.query(
            "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::int8 AS now FROM chain_tip WHERE id = true FOR SHARE",
            &[],
        )?;
        rows.first()
            .map(|r| r.try_get(0))
            .transpose()
            .map_err(StoreError::from)
    })?;
    let now = now.ok_or_else(uninitialised)?;
    if now - as_of.0 <= bound {
        return Err(Failure::ledger(
            errors::RESTORE_ASOF_UNANSWERABLE,
            format!(
                "the cut-off is not yet more than the clock skew bound ({bound} ms) in the past, so a post could still land at it"
            ),
        ));
    }
    let at = read(store, |c| {
        Ok(c.query_one(
            &format!(
                "WITH cut AS (
                   SELECT COALESCE(
                            (SELECT MAX(seq) FROM ledger_tx
                              WHERE seq < COALESCE((SELECT MIN(seq) FROM ledger_tx WHERE posted_at > $1::text::timestamptz),
                                                   9223372036854775807)),
                            0
                          ) AS seq
                 )
                 SELECT cut.seq::text AS seq,
                        (SELECT hash FROM ledger_tx WHERE ledger_tx.seq = cut.seq) AS hash,
                        (SELECT {} FROM ledger_tx) AS last
                   FROM cut",
                iso("MAX(posted_at)")
            ),
            &[&as_of.iso()],
        )?)
    })?;
    let position: Option<String> = at.try_get(0)?;
    Ok(Watermark {
        position: position.unwrap_or_else(|| "0".to_owned()),
        integrity: at.try_get(1)?,
        last_write_at: at.try_get(2)?,
    })
}

pub fn restore_reply(at: &Watermark, read_at: Instant, as_of: Option<&str>) -> Json {
    let mut o = vec![
        ("service".to_owned(), Json::str("ledger")),
        ("kind".to_owned(), Json::str("chain_tip.seq")),
        ("position".to_owned(), Json::str(at.position.clone())),
        (
            "integrity".to_owned(),
            at.integrity.clone().map_or(Json::Null, Json::String),
        ),
        (
            "lastWriteAt".to_owned(),
            at.last_write_at.clone().map_or(Json::Null, Json::String),
        ),
        ("readAt".to_owned(), Json::str(read_at.iso())),
    ];
    if let Some(a) = as_of {
        o.push(("asOf".to_owned(), Json::str(a)));
    }
    Json::Object(o)
}

fn set_or_unset(value: Option<String>) -> Json {
    match value {
        Some(v) => Json::obj([("status", Json::str("set")), ("value", Json::String(v))]),
        None => Json::obj([("status", Json::str("unset"))]),
    }
}

fn evaluated_run(r: &postgres::Row) -> Result<Json, Failure> {
    let run = RunRow::read(r)
        .and_then(|row| to_run(&row))
        .map_err(|e| match e {
            ControlError::Store(e) => store(e),
            _ => Failure::Fault,
        })?;
    let Json::Object(fields) = run else {
        return Err(Failure::Fault);
    };
    Ok(Json::Object(
        fields
            .into_iter()
            .filter(|(k, _)| k != "accounts")
            .collect(),
    ))
}

pub fn reconciliation_evaluations(
    c: &mut impl GenericClient,
    input: &Value,
) -> Result<Json, Failure> {
    reconciliation_evaluations_with_settle(c, input, RECONCILIATION_EVALUATION_SETTLE_SECONDS)
}

pub fn reconciliation_evaluations_with_settle(
    c: &mut impl GenericClient,
    input: &Value,
    settle_seconds: i64,
) -> Result<Json, Failure> {
    let settle_seconds = settle_seconds.max(1);
    let after = input.get("after");
    let limit = input.get("limit").as_number().ok_or(Failure::Fault)?;
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the schema holds the limit to a whole number from 1 to 500"
    )]
    let limit = limit as i64;
    let cursor = match after {
        Value::Object(_) => Some((
            text(after, "finishedAt").to_owned(),
            text(after, "id").to_owned(),
        )),
        _ => None,
    };
    let columns = format!(
        "{},
         to_char(r.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS finished_iso,
         c.severity",
        run_columns("r."),
    );
    let head = format!(
        "SELECT {columns}
           FROM reconciliation_control_runs r
           JOIN reconciliation_controls c ON c.id = r.control_id
          WHERE r.status <> 'started'
            AND r.finished_at IS NOT NULL
            AND r.finished_at <= clock_timestamp() - make_interval(secs => {settle_seconds})"
    );
    let tail = "ORDER BY r.finished_at ASC, r.id ASC LIMIT $1";
    let rows = match &cursor {
        Some((finished_at, id)) => c.query(
            &format!(
                "{head} AND (r.finished_at, r.id) > ($2::text::timestamptz, $3::text::uuid) {tail}"
            ),
            &[&limit, finished_at, id],
        )?,
        None => c.query(&format!("{head} {tail}"), &[&limit])?,
    };
    let mut evaluations = Vec::new();
    for r in &rows {
        let severity: Option<String> = r.try_get(14)?;
        evaluations.push(Json::obj([
            ("run", evaluated_run(r)?),
            ("finishedAt", Json::str(r.try_get::<_, String>(13)?)),
            ("severity", set_or_unset(severity)),
        ]));
    }
    let next = match rows.last() {
        Some(last) => Json::obj([
            ("finishedAt", Json::str(last.try_get::<_, String>(13)?)),
            ("id", Json::str(last.try_get::<_, String>(0)?)),
        ]),
        None => after.to_json().unwrap_or(Json::Null),
    };
    contract(
        "evaluationFeed",
        &Json::obj([("evaluations", Json::Array(evaluations)), ("next", next)]),
    )
}

pub fn transactions_exist(c: &mut impl GenericClient, input: &Value) -> Result<Json, Failure> {
    let mut asked: Vec<String> = Vec::new();
    for id in input.get("txIds").as_array().unwrap_or(&[]) {
        let id = id.as_str().unwrap_or("").to_lowercase();
        if !asked.contains(&id) {
            asked.push(id);
        }
    }
    let rows = c.query(
        "SELECT id::text AS id FROM ledger_tx WHERE id = ANY($1::text[]::uuid[])",
        &[&asked],
    )?;
    let booked = rows
        .iter()
        .map(|r| r.try_get::<_, String>(0))
        .collect::<Result<Vec<_>, _>>()?;
    let found = asked
        .into_iter()
        .filter(|id| booked.contains(id))
        .map(Json::String)
        .collect();
    Ok(Json::obj([("found", Json::Array(found))]))
}

fn read<T>(
    store: &Store,
    f: impl FnOnce(&mut postgres::Client) -> Result<T, Failure>,
) -> Result<T, Failure> {
    let pool = store.pool()?;
    let mut conn = pool.get().map_err(StoreError::from)?;
    let client = conn.client().map_err(StoreError::from)?;
    f(client)
}

pub fn answer(
    door: &str,
    store: &Store,
    input: &Value,
    body: Option<&Json>,
    clock_skew_bound_ms: Option<i64>,
    reconciliation_evaluation_settle_seconds: i64,
    now_ms: fn() -> i64,
) -> Result<Json, Failure> {
    match door {
        "restoreWatermark" => {
            let as_of = restore_as_of(body)?;
            let at = match &as_of {
                None => read(store, restore_watermark)?,
                Some(a) => {
                    let instant = zod_datetime(a, true).ok_or(Failure::Fault)?;
                    restore_watermark_as_of(store, instant, clock_skew_bound_ms)?
                }
            };
            Ok(restore_reply(&at, Instant(now_ms()), as_of.as_deref()))
        }
        "reconciliationEvaluations" => read(store, |c| {
            reconciliation_evaluations_with_settle(
                c,
                input,
                reconciliation_evaluation_settle_seconds,
            )
        }),
        "transactionsExist" => read(store, |c| transactions_exist(c, input)),
        _ => Err(Failure::Fault),
    }
}
