use postgres::types::{FromSql, ToSql};
use postgres::{GenericClient, Row};
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::spaces::space::pg;

pub(crate) fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

pub(crate) fn get<'a, T: FromSql<'a>>(r: &'a Row, i: usize) -> Result<T, Refusal> {
    r.try_get(i).map_err(|e| pg(&e))
}

pub(crate) fn get_s(r: &Row, i: usize) -> Result<String, Refusal> {
    get(r, i)
}

pub(crate) fn get_t(r: &Row, i: usize) -> Result<Option<Instant>, Refusal> {
    Ok(get::<Option<i64>>(r, i)?.map(Instant))
}

pub(crate) fn amount(s: &str) -> Result<Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

pub(crate) fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// One SQL statement on a client, its database error made the service's refusal.
pub(crate) trait Sql {
    fn rows(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal>;
    fn exec(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal>;
}

impl<C: GenericClient> Sql for C {
    fn rows(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal> {
        self.query(sql, p).map_err(|e| pg(&e))
    }

    fn exec(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal> {
        self.execute(sql, p).map_err(|e| pg(&e))
    }
}
