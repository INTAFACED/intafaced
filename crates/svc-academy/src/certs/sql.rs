use postgres::GenericClient;
use postgres::types::{FromSql, ToSql};

use service_kit::time::Instant;

use crate::db;
use crate::errors::Refusal;

pub type Params<'a> = &'a [&'a (dyn ToSql + Sync)];

pub fn ms(column: &str) -> String {
    format!("floor(extract(epoch from {column}) * 1000)::int8")
}

pub fn iso(at: i64) -> String {
    Instant(at).iso()
}

pub fn q<C: GenericClient>(
    c: &mut C,
    sql: &str,
    params: Params<'_>,
) -> Result<Vec<postgres::Row>, Refusal> {
    c.query(sql, params).map_err(|e| db::refusal(&e))
}

pub fn exec<C: GenericClient>(c: &mut C, sql: &str, params: Params<'_>) -> Result<u64, Refusal> {
    c.execute(sql, params).map_err(|e| db::refusal(&e))
}

pub fn cell<'a, T: FromSql<'a>>(row: &'a postgres::Row, i: usize) -> Result<T, Refusal> {
    row.try_get(i).map_err(|e| db::refusal(&e))
}

pub fn lock_extended<C: GenericClient>(c: &mut C, key: &str) -> Result<(), Refusal> {
    q(
        c,
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        &[&key],
    )
    .map(|_| ())
}

pub fn lock<C: GenericClient>(c: &mut C, key: &str) -> Result<(), Refusal> {
    q(c, "SELECT pg_advisory_xact_lock(hashtext($1))", &[&key]).map(|_| ())
}

pub fn int(v: i32) -> i64 {
    i64::from(v)
}
