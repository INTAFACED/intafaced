use postgres::{GenericClient, IsolationLevel};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::Value;

use crate::balances::{Entry, Tx, tx_by_id, tx_by_key};
use crate::db::{Store, StoreError, with_client};
use crate::errors::Failure;

pub const DESK_PAGE_SIZE: usize = 50;

pub const LOOKUP_UNRECORDED: &str = "ledger.lookup_unrecorded";
pub const TX_NOT_FOUND: &str = "ledger.tx_not_found";
pub const BOOKING_RECORD_MISSING: &str = "ledger.booking_record_missing";
pub const TRACE_INCONSISTENT: &str = "ledger.trace_inconsistent";

fn iso(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

fn ledger(code: &str, message: impl Into<String>) -> StoreError {
    StoreError::new(message, Some(code))
}

fn stored(text: &str) -> Result<Amount, StoreError> {
    parse_amount(text).map_err(|m| ledger("ledger.invalid_entry", m))
}

fn nullable(s: Option<String>) -> Json {
    s.map_or(Json::Null, Json::String)
}

fn obj(fields: Vec<(&str, Json)>) -> Json {
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

fn text<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).as_str()
}

#[derive(Debug, Clone, Copy)]
pub struct Actor<'a> {
    pub actor_id: &'a str,
    pub request_id: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadError {
    Unrecorded(StoreError),
    Read(StoreError),
}

impl From<StoreError> for ReadError {
    fn from(e: StoreError) -> ReadError {
        ReadError::Read(e)
    }
}

pub fn record_lookup(
    store: &Store,
    actor: Actor<'_>,
    owner_type: &str,
    owner_id: &str,
    action: &str,
) -> Result<(), ReadError> {
    let pool = store.pool().map_err(ReadError::Unrecorded)?;
    with_client(pool, |c| {
        c.execute(
            "INSERT INTO operator_access_log (actor_id, action, target_owner_type, target_owner_id, request_id)
             VALUES ($1, $2, $3, $4, $5)",
            &[&actor.actor_id, &action, &owner_type, &owner_id, &actor.request_id],
        )?;
        Ok(())
    })
    .map_err(ReadError::Unrecorded)
}

fn snapshot<T>(
    store: &Store,
    f: impl FnOnce(&mut postgres::Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, StoreError> {
    store.begin(IsolationLevel::RepeatableRead, true, f)
}

pub fn tx_list_target(input: &Value) -> String {
    let part = |k: &str| text(input, k).unwrap_or("*").to_owned();
    format!(
        "asset={} from={} to={} before={}",
        part("assetId"),
        part("from"),
        part("to"),
        part("before")
    )
}

pub fn operator_tx_list(store: &Store, actor: Actor<'_>, input: &Value) -> Result<Json, ReadError> {
    record_lookup(
        store,
        actor,
        "transactions",
        &tx_list_target(input),
        "transactions.list",
    )?;
    Ok(list_transactions(store, input)?)
}

pub fn list_transactions(store: &Store, input: &Value) -> Result<Json, StoreError> {
    let asset = text(input, "assetId");
    let instant = |k: &str| {
        text(input, k)
            .map(|t| service_kit::time::js_date(t).map(service_kit::time::Instant::iso))
            .map(|d| {
                d.ok_or_else(|| ledger("ledger.operator_request_failed", "Invalid time value"))
            })
            .transpose()
    };
    let (from, to) = (instant("from")?, instant("to")?);
    let before = text(input, "before");
    snapshot(store, |tx| {
        let filters = "($1::text IS NULL OR EXISTS (SELECT 1 FROM ledger_entries m WHERE m.tx_id = t.id AND m.asset_id = $1))
              AND ($2::text IS NULL OR t.posted_at >= $2::text::timestamptz)
              AND ($3::text IS NULL OR t.posted_at < $3::text::timestamptz)";
        let total = if before.is_none() {
            let row = tx.query_one(
                &format!("SELECT count(*)::text FROM ledger_tx t WHERE {filters}"),
                &[&asset, &from, &to],
            )?;
            Json::String(row.try_get(0)?)
        } else {
            Json::Null
        };
        let limit = i64::try_from(DESK_PAGE_SIZE + 1).unwrap_or(i64::MAX);
        let rows = tx.query(
            &format!(
                "SELECT t.id::text, t.seq::text, t.idempotency_key, t.module, t.reason, {},
                        (SELECT array_agg(DISTINCT e.asset_id ORDER BY e.asset_id) FROM ledger_entries e WHERE e.tx_id = t.id),
                        (SELECT count(*)::text FROM ledger_entries e WHERE e.tx_id = t.id)
                   FROM ledger_tx t
                  WHERE {filters} AND ($4::text IS NULL OR t.seq < $4::text::bigint)
                  ORDER BY t.seq DESC
                  LIMIT $5",
                iso("t.posted_at")
            ),
            &[&asset, &from, &to, &before, &limit],
        )?;
        let page = rows
            .get(..DESK_PAGE_SIZE.min(rows.len()))
            .unwrap_or_default();
        let mut out = Vec::with_capacity(page.len());
        for r in page {
            let postings: String = r.try_get(7)?;
            if postings == "0" {
                return Err(ledger(
                    "ledger.invalid_entry",
                    "a listed transaction has no postings",
                ));
            }
            let assets: Option<Vec<String>> = r.try_get(6)?;
            out.push(obj(vec![
                ("txId", Json::String(r.try_get(0)?)),
                ("seq", Json::String(r.try_get(1)?)),
                ("businessKey", Json::String(r.try_get(2)?)),
                ("module", Json::String(r.try_get(3)?)),
                ("reason", Json::String(r.try_get(4)?)),
                ("postedAt", Json::String(r.try_get(5)?)),
                (
                    "assets",
                    Json::Array(
                        assets
                            .unwrap_or_default()
                            .into_iter()
                            .map(Json::String)
                            .collect(),
                    ),
                ),
                ("postings", Json::String(postings)),
            ]));
        }
        let next = if rows.len() > DESK_PAGE_SIZE {
            page.last()
                .map(|r| r.try_get::<_, String>(1))
                .transpose()?
                .map_or(Json::Null, Json::String)
        } else {
            Json::Null
        };
        Ok(obj(vec![
            ("total", total),
            ("rows", Json::Array(out)),
            ("nextCursor", next),
        ]))
    })
}

fn book(r: Result<Option<Tx>, Failure>) -> Result<Option<Tx>, StoreError> {
    r.map_err(|f| match f {
        Failure::Ledger { code, message } => StoreError::new(message, Some(&code)),
        _ => StoreError::new("Ledger request failed", None),
    })
}

pub fn read_booking_record(
    c: &mut impl GenericClient,
    tx_id: &str,
) -> Result<Option<Json>, StoreError> {
    let rows = c.query(
        &format!(
            "SELECT t.seq::text, o.id::text, o.correlation_id, {}, {}
               FROM ledger_tx t LEFT JOIN ledger_tx_outbox o ON o.tx_id = t.id
              WHERE t.id = $1::text::uuid",
            iso("o.created_at"),
            iso("o.published_at")
        ),
        &[&tx_id],
    )?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let outbox: Option<String> = row.try_get(1)?;
    let created: Option<String> = row.try_get(3)?;
    let published: Option<String> = row.try_get(4)?;
    let event = match (outbox, &created) {
        (Some(id), Some(at)) => obj(vec![
            ("id", Json::String(id)),
            ("subject", Json::str("intafaced.ledger.tx.posted")),
            ("recordedAt", Json::str(at.clone())),
            ("publishedAt", nullable(published)),
        ]),
        _ => Json::Null,
    };
    Ok(Some(obj(vec![
        ("seq", Json::String(row.try_get(0)?)),
        ("bookedAt", nullable(created)),
        ("reference", nullable(row.try_get(2)?)),
        ("event", event),
    ])))
}

fn desk_posting(e: &Entry) -> Json {
    let debit = e.direction == "debit";
    let delta = if debit { e.amount } else { -e.amount };
    obj(vec![
        ("entryId", Json::str(e.id.clone())),
        ("accountId", Json::str(e.account_id.clone())),
        ("assetId", Json::str(e.asset_id.clone())),
        ("direction", Json::str(e.direction.clone())),
        (
            "side",
            Json::str(if debit { "destination" } else { "source" }),
        ),
        ("amount", Json::str(format_amount(e.amount))),
        (
            "balanceBefore",
            Json::str(format_amount(e.balance_after - delta)),
        ),
        ("balanceAfter", Json::str(format_amount(e.balance_after))),
    ])
}

fn tx_body(tx: &Tx, booking: Json) -> Vec<(&'static str, Json)> {
    vec![
        ("module", Json::str(tx.module.clone())),
        ("reason", Json::str(tx.reason.clone())),
        ("postedAt", Json::str(tx.posted_at.clone())),
        ("hash", Json::str(tx.hash.clone())),
        ("previousHash", nullable(tx.previous_hash.clone())),
        ("booking", booking),
        (
            "postings",
            Json::Array(tx.entries.iter().map(desk_posting).collect()),
        ),
    ]
}

fn booking_of(c: &mut impl GenericClient, tx: &Tx) -> Result<Json, StoreError> {
    read_booking_record(c, &tx.id)?.ok_or_else(|| {
        ledger(
            BOOKING_RECORD_MISSING,
            format!("transaction {} has no row in the ledger log", tx.id),
        )
    })
}

fn reversal_links(
    c: &mut impl GenericClient,
    tx: &Tx,
) -> Result<(Option<String>, Option<String>), StoreError> {
    let reversed_by = crate::reversal::reversed_by(c, &tx.id)?.map(|(id, _)| id);
    let reverses = if tx.module == crate::reversal::MODULE && tx.reason == crate::reversal::REASON {
        c.query_one(
            "SELECT meta->>'reverses' FROM ledger_tx WHERE id = $1::text::uuid",
            &[&tx.id],
        )?
        .try_get(0)?
    } else {
        None
    };
    Ok((reversed_by, reverses))
}

pub fn operator_tx_get(store: &Store, actor: Actor<'_>, tx_id: &str) -> Result<Json, ReadError> {
    record_lookup(store, actor, "transaction", tx_id, "transaction.read")?;
    let pool = store.pool()?;
    Ok(with_client(pool, |c| {
        let tx = book(tx_by_id(c, tx_id))?
            .ok_or_else(|| ledger(TX_NOT_FOUND, format!("no transaction {tx_id}")))?;
        let booking = booking_of(c, &tx)?;
        let (reversed_by, reverses) = reversal_links(c, &tx)?;
        let mut body = vec![
            ("txId", Json::str(tx.id.clone())),
            ("businessKey", Json::str(tx.idempotency_key.clone())),
        ];
        body.extend(tx_body(&tx, booking));
        body.push(("reversedBy", nullable(reversed_by)));
        body.push(("reverses", nullable(reverses)));
        Ok(obj(body))
    })?)
}

pub fn operator_trace(store: &Store, actor: Actor<'_>, key: &str) -> Result<Json, ReadError> {
    record_lookup(store, actor, "business_key", key, "trace.read")?;
    let pool = store.pool()?;
    Ok(with_client(pool, |c| {
        let Some(tx) = book(tx_by_key(c, key))? else {
            return Ok(obj(vec![
                ("found", Json::Bool(false)),
                ("businessKey", Json::str(key)),
            ]));
        };
        if tx.idempotency_key != key {
            return Err(ledger(
                TRACE_INCONSISTENT,
                format!(
                    "ledger answered tx {} for key {key}, but it was booked under another key",
                    tx.id
                ),
            ));
        }
        let booking = booking_of(c, &tx)?;
        let mut body = vec![
            ("found", Json::Bool(true)),
            ("businessKey", Json::str(key)),
            ("txId", Json::str(tx.id.clone())),
        ];
        body.extend(tx_body(&tx, booking));
        Ok(obj(body))
    })?)
}

fn like_prefix(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 1);
    for c in text.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

pub fn operator_account_search(
    store: &Store,
    actor: Actor<'_>,
    input: &Value,
) -> Result<Json, ReadError> {
    let prefix = text(input, "prefix").unwrap_or_default();
    record_lookup(store, actor, "address_prefix", prefix, "accounts.search")?;
    Ok(search_accounts(store, input)?)
}

pub fn search_accounts(store: &Store, input: &Value) -> Result<Json, StoreError> {
    let prefix = text(input, "prefix").unwrap_or_default();
    let after = text(input, "after");
    let (owner_type, owner_id) = prefix.split_once(':').unwrap_or((prefix, ""));
    let limit = i64::try_from(DESK_PAGE_SIZE + 1).unwrap_or(i64::MAX);
    let pool = store.pool()?;
    let rows = with_client(pool, |c| {
        Ok(c.query(
            "WITH page AS (
               SELECT a.id, a.owner_type::text AS owner_type, a.owner_id, a.asset_id, a.kind::text AS kind, a.purpose
                 FROM accounts a
                WHERE a.owner_type = $1::text::owner_type
                  AND a.owner_id LIKE $2
                  AND ($3::text IS NULL OR (a.owner_id, a.id) > (SELECT c.owner_id, c.id FROM accounts c WHERE c.id = $3::text::uuid))
                ORDER BY a.owner_id, a.id
                LIMIT $4
             )
             SELECT p.id::text, p.owner_type, p.owner_id, p.asset_id, p.kind, p.purpose,
                    COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'debit'), 0)::text,
                    COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'credit'), 0)::text,
                    count(e.id)::text
               FROM page p LEFT JOIN ledger_entries e ON e.account_id = p.id
              GROUP BY p.id, p.owner_type, p.owner_id, p.asset_id, p.kind, p.purpose
              ORDER BY p.owner_id, p.id",
            &[&owner_type, &like_prefix(owner_id), &after, &limit],
        )?)
    })?;
    let page = rows
        .get(..DESK_PAGE_SIZE.min(rows.len()))
        .unwrap_or_default();
    let mut accounts = Vec::with_capacity(page.len());
    for r in page {
        let (owner_type, owner_id): (String, String) = (r.try_get(1)?, r.try_get(2)?);
        let debits = stored(&r.try_get::<_, String>(6)?)?;
        let credits = stored(&r.try_get::<_, String>(7)?)?;
        accounts.push(obj(vec![
            ("accountId", Json::String(r.try_get(0)?)),
            ("address", Json::str(format!("{owner_type}:{owner_id}"))),
            ("ownerType", Json::String(owner_type)),
            ("ownerId", Json::String(owner_id)),
            ("assetId", Json::String(r.try_get(3)?)),
            ("kind", Json::String(r.try_get(4)?)),
            ("purpose", Json::String(r.try_get(5)?)),
            ("debits", Json::str(format_amount(debits))),
            ("credits", Json::str(format_amount(credits))),
            ("balance", Json::str(format_amount(debits - credits))),
            ("postings", Json::String(r.try_get(8)?)),
        ]));
    }
    let next = if rows.len() > DESK_PAGE_SIZE {
        page.last()
            .map(|r| r.try_get::<_, String>(0))
            .transpose()?
            .map_or(Json::Null, Json::String)
    } else {
        Json::Null
    };
    Ok(obj(vec![
        ("prefix", Json::str(prefix)),
        ("accounts", Json::Array(accounts)),
        ("nextCursor", next),
    ]))
}

pub fn read_stats(store: &Store) -> Result<Json, StoreError> {
    snapshot(store, |tx| {
        let r = tx.query_one(
            &format!(
                "SELECT (SELECT count(*) FROM ledger_tx)::text,
                        (SELECT count(*) FROM ledger_entries)::text,
                        (SELECT count(*) FROM accounts)::text,
                        (SELECT count(DISTINCT asset_id) FROM accounts)::text,
                        (SELECT max(seq) FROM ledger_tx)::text,
                        (SELECT {} FROM ledger_tx ORDER BY seq DESC LIMIT 1),
                        {}",
                iso("posted_at"),
                iso("clock_timestamp()")
            ),
            &[],
        )?;
        Ok(obj(vec![
            ("transactions", Json::String(r.try_get(0)?)),
            ("postings", Json::String(r.try_get(1)?)),
            ("accounts", Json::String(r.try_get(2)?)),
            ("assets", Json::String(r.try_get(3)?)),
            ("lastSeq", nullable(r.try_get(4)?)),
            ("lastPostedAt", nullable(r.try_get(5)?)),
            ("asOf", Json::String(r.try_get(6)?)),
        ]))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_prefix_is_taken_literally() {
        assert_eq!(like_prefix("rail_desk%"), "rail\\_desk\\%%");
        assert_eq!(like_prefix("a\\b"), "a\\\\b%");
    }

    #[test]
    fn the_list_names_its_filters_in_a_fixed_order() {
        let v = Value::from_json(&Json::obj([
            ("before", Json::str("42")),
            ("assetId", Json::str("USDC")),
        ]));
        assert_eq!(tx_list_target(&v), "asset=USDC from=* to=* before=42");
    }
}
