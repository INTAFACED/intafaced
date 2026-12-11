pub mod holds;
pub mod ports;
pub mod refusals;
pub mod router;
pub mod rules;
pub mod send;
pub mod sim;

use postgres::types::{FromSql, ToSql};
use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, js_trim, parse_amount};
use service_kit::time::Instant;

use crate::db::Store;
use crate::errors::Refusal;
use crate::spaces::ports::Ledger;
use crate::spaces::space::{pg, with};

#[derive(Debug, Clone, Default)]
pub struct Settings {
    pub send_field_rules: Option<String>,
    pub payee_controls: Option<String>,
    pub exchange_allowance: Option<String>,
    pub proof_limits: Option<String>,
    pub hold_cancel_hours: Option<String>,
    pub refund_fee: Option<String>,
    pub receipt_secret: Option<String>,
}

pub struct Wiring {
    pub ports: Box<dyn ports::GlobalPorts>,
    pub settings: Settings,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            ports: Box::new(ports::EmptyPorts),
            settings: Settings::default(),
        }
    }
}

pub struct Deps<'a> {
    pub store: &'a Store,
    pub ledger: &'a dyn Ledger,
    pub custody_layer: &'a str,
    pub w: &'a Wiring,
    pub now: Instant,
}

pub(crate) fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

pub(crate) fn get<'a, T: FromSql<'a>>(r: &'a Row, i: usize) -> Result<T, Refusal> {
    r.try_get(i).map_err(|e| pg(&e))
}

pub(crate) fn get_s(r: &Row, i: usize) -> Result<String, Refusal> {
    get(r, i)
}

pub(crate) fn get_o(r: &Row, i: usize) -> Result<Option<String>, Refusal> {
    get(r, i)
}

pub(crate) fn get_t(r: &Row, i: usize) -> Result<Option<Instant>, Refusal> {
    Ok(get::<Option<i64>>(r, i)?.map(Instant))
}

pub(crate) fn amount(s: &str) -> Result<Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

pub(crate) fn iso(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |t| Json::str(t.iso()))
}

pub(crate) fn opt(s: Option<&str>) -> Json {
    s.map_or(Json::Null, Json::str)
}

pub(crate) fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

pub(crate) fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

pub(crate) fn require_text(value: &str, max: usize) -> Result<String, Refusal> {
    let t = js_trim(value);
    if t.is_empty() || units(t) > max {
        return Err(refusals::refuse("bank.personal_pay_request_invalid"));
    }
    Ok(t.to_owned())
}

pub(crate) fn uuid() -> Result<String, Refusal> {
    service_kit::approvals::random_uuid().map_err(Refusal::Other)
}

pub(crate) fn one_line(value: Option<&str>) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in value.unwrap_or("").chars() {
        if c.is_control() || c == '\u{2028}' || c == '\u{2029}' {
            if !gap {
                out.push(' ');
            }
            gap = true;
        } else {
            out.push(c);
            gap = false;
        }
    }
    js_trim(&out).to_owned()
}

/// One SQL statement on a client, its database error made the service's refusal.
pub(crate) trait Sql {
    fn rows(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal>;
    fn exec(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal>;
    fn one(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Row, Refusal>;
}

impl<C: GenericClient> Sql for C {
    fn rows(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal> {
        self.query(sql, p).map_err(|e| pg(&e))
    }

    fn exec(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal> {
        self.execute(sql, p).map_err(|e| pg(&e))
    }

    fn one(&mut self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Row, Refusal> {
        self.query_one(sql, p).map_err(|e| pg(&e))
    }
}

/// The same single statement on a pooled connection, as `with(store, |c| c.exec(..))`.
pub(crate) trait Pooled {
    fn rows(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal>;
    fn exec(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal>;
}

impl Pooled for Store {
    fn rows(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, Refusal> {
        with(self, |c| c.rows(sql, p))
    }

    fn exec(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<u64, Refusal> {
        with(self, |c| c.exec(sql, p))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_line_folds_controls_and_separators_into_one_space() {
        assert_eq!(one_line(Some(" a\r\n\u{2028}b\u{7}c ")), "a b c");
        assert_eq!(one_line(None), "");
        assert_eq!(one_line(Some("\u{85}x")), "x");
    }
}
