use postgres::types::{FromSql, ToSql};
use postgres::{GenericClient, IsolationLevel, Row, Transaction};

use service_kit::time::Instant;

use crate::db::{self, SERIALIZATION_FAILURE};

pub type Pool = crate::db::Store;
use crate::errors::Refusal;

pub type P<'a> = &'a (dyn ToSql + Sync);

pub const DEADLOCK_DETECTED: &str = "40P01";

pub fn ms(column: &str) -> String {
    format!("floor(extract(epoch from {column}) * 1000)::int8")
}

pub fn iso(at: i64) -> String {
    Instant(at).iso()
}

pub fn q(c: &mut impl GenericClient, sql: &str, params: &[P<'_>]) -> Result<Vec<Row>, Refusal> {
    c.query(sql, params).map_err(|e| db::refusal(&e))
}

pub fn first(
    c: &mut impl GenericClient,
    sql: &str,
    params: &[P<'_>],
) -> Result<Option<Row>, Refusal> {
    Ok(q(c, sql, params)?.into_iter().next())
}

pub fn exec(c: &mut impl GenericClient, sql: &str, params: &[P<'_>]) -> Result<u64, Refusal> {
    c.execute(sql, params).map_err(|e| db::refusal(&e))
}

pub fn cell<'a, T: FromSql<'a>>(row: &'a Row, i: usize) -> Result<T, Refusal> {
    row.try_get(i).map_err(|e| db::refusal(&e))
}

pub fn column<T: for<'a> FromSql<'a>>(rows: &[Row]) -> Result<Vec<T>, Refusal> {
    rows.iter().map(|r| cell(r, 0)).collect()
}

pub fn on_pool<T>(
    pool: &Pool,
    f: impl FnOnce(&mut postgres::Client) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    db::with_client(pool.pool()?, f)
}

pub fn begin<T>(
    pool: &Pool,
    f: impl FnOnce(&mut Transaction<'_>) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    db::transaction(pool.pool()?, IsolationLevel::ReadCommitted, f)
}

pub fn begin_repeatable_read_only<T>(
    pool: &Pool,
    f: impl FnOnce(&mut Transaction<'_>) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let mut conn = pool.pool()?.get().map_err(db::pool_refusal)?;
    let client = conn.client().map_err(db::pool_refusal)?;
    let mut tx = client
        .build_transaction()
        .isolation_level(IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .map_err(|e| db::refusal(&e))?;
    let out = f(&mut tx)?;
    tx.commit().map_err(|e| db::refusal(&e))?;
    Ok(out)
}

fn retried(r: &Refusal) -> bool {
    matches!(r, Refusal::Internal { code: Some(code), .. } if code == SERIALIZATION_FAILURE || code == DEADLOCK_DETECTED)
}

pub fn serializable<T>(
    pool: &Pool,
    mut f: impl FnMut(&mut Transaction<'_>) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let pool = pool.pool()?;
    let mut attempt: u32 = 1;
    loop {
        match db::transaction(pool, IsolationLevel::Serializable, &mut f) {
            Err(r) if retried(&r) && attempt < 5 => {
                let nanos = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |d| u64::from(d.subsec_nanos()));
                let ceiling = (5u64 << attempt).max(1);
                std::thread::sleep(std::time::Duration::from_millis(nanos % ceiling));
                attempt += 1;
            }
            other => return other,
        }
    }
}

pub fn has_code(r: &Refusal, sqlstate: &str) -> bool {
    matches!(r, Refusal::Internal { code: Some(code), .. } if code == sqlstate)
}
