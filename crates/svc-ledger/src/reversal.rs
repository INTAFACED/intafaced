use postgres::{GenericClient, IsolationLevel};
use service_kit::json::Json;
use service_kit::money::{js_trim, parse_amount};
use service_kit::schema::{Outcome as Parsed, Value};
use service_kit::time::Instant;

use crate::db::{Store, StoreError};
use crate::errors::{self, Failure};
use crate::posting::Posting;
use crate::posting::rules::{AccountRef, Direction, Entry, PostRequest};

pub const MODULE: &str = "ops";
pub const REASON: &str = "operator.reversal";
pub const ALREADY_REVERSED: &str = "ledger.reversal_already_reversed";
pub const TX_NOT_FOUND: &str = "ledger.tx_not_found";

fn invalid(message: &str) -> Failure {
    Failure::ledger(errors::INVALID_ENTRY, message)
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

fn is_ordinal(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=19).contains(&b.len())
        && matches!(b.first(), Some(b'1'..=b'9'))
        && b.iter().all(u8::is_ascii_digit)
}

pub fn reversal_key(original_tx_id: &str, ordinal: &str) -> Result<String, Failure> {
    if !is_uuid(original_tx_id) {
        return Err(invalid(
            "A reversal names the original transaction by its id (a UUID)",
        ));
    }
    if !is_ordinal(ordinal) {
        return Err(invalid(
            "A reversal ordinal is a whole number from one, as a decimal string",
        ));
    }
    Ok(format!(
        "ops:reversal:{}:{ordinal}",
        original_tx_id.to_ascii_lowercase()
    ))
}

pub fn operator_reverse(
    original_tx_id: &str,
    entries: &[Entry],
    ordinal: &str,
    why: &str,
    case_ref: &str,
) -> Result<PostRequest, Failure> {
    let idempotency_key = reversal_key(original_tx_id, ordinal)?;
    let why = js_trim(why);
    if why.is_empty() {
        return Err(invalid(
            "A reversal needs the reason the operators approved",
        ));
    }
    let case_ref = js_trim(case_ref);
    if case_ref.is_empty() {
        return Err(invalid(
            "A reversal needs the case reference of its approval",
        ));
    }
    if entries.is_empty() {
        return Err(invalid("A reversal needs the original transaction legs"));
    }
    if entries.iter().any(|e| e.account.is_customer_balance()) {
        return Err(invalid(
            "A reversal touches only INTAFACED's own records; the original moves a customer's balance",
        ));
    }
    Ok(PostRequest {
        idempotency_key,
        module: MODULE.to_owned(),
        reason: REASON.to_owned(),
        entries: entries
            .iter()
            .map(|e| Entry {
                account: e.account.clone(),
                direction: match e.direction {
                    Direction::Debit => Direction::Credit,
                    Direction::Credit => Direction::Debit,
                },
                amount: e.amount,
            })
            .collect(),
        meta: Some(vec![
            (
                "reverses".to_owned(),
                Json::str(original_tx_id.to_ascii_lowercase()),
            ),
            ("caseRef".to_owned(), Json::str(case_ref)),
            ("why".to_owned(), Json::str(why)),
        ]),
        correlation_id: None,
        signed_at_s: None,
    })
}

pub fn reversed_by(
    c: &mut impl GenericClient,
    original: &str,
) -> Result<Option<(String, String)>, StoreError> {
    let rows = c.query(
        "SELECT id::text, idempotency_key FROM ledger.ledger_tx
          WHERE module = 'ops' AND reason = 'operator.reversal' AND meta->>'reverses' = $1",
        &[&original],
    )?;
    match rows.first() {
        Some(r) => Ok(Some((r.try_get(0)?, r.try_get(1)?))),
        None => Ok(None),
    }
}

/// The reversal that keeps this booking out of the books now. None: the booking stands. A reversal made by mistake is taken back by reversing it,
/// and each transaction is reversed once (`ledger_tx_one_operator_reversal_idx`), so the links are one line without a fork: after one of them the
/// booking is out, after two it is in again, once.
pub fn taken_back_by(
    c: &mut impl GenericClient,
    booked: &str,
) -> Result<Option<String>, StoreError> {
    let mut out = None;
    let mut last = booked.to_owned();
    while let Some((next, _)) = reversed_by(c, &last)? {
        out = match out {
            None => Some(next.clone()),
            Some(_) => None,
        };
        last = next;
    }
    Ok(out)
}

fn exists(c: &mut impl GenericClient, tx: &str) -> Result<bool, StoreError> {
    let rows = c.query(
        "SELECT 1 FROM ledger.ledger_tx WHERE id = $1::text::uuid",
        &[&tx],
    )?;
    Ok(!rows.is_empty())
}

pub fn original_legs(
    c: &mut impl GenericClient,
    original: &str,
) -> Result<Option<Vec<Entry>>, StoreError> {
    if !exists(c, original)? {
        return Ok(None);
    }
    let rows = c.query(
        "SELECT a.owner_type::text, a.owner_id, a.asset_id, a.kind::text, a.purpose, e.direction::text, e.amount::text
           FROM ledger.ledger_entries e JOIN ledger.accounts a ON a.id = e.account_id
          WHERE e.tx_id = $1::text::uuid ORDER BY e.id ASC",
        &[&original],
    )?;
    let mut legs = Vec::with_capacity(rows.len());
    for r in &rows {
        let purpose: String = r.try_get(4)?;
        let direction: String = r.try_get(5)?;
        let amount: String = r.try_get(6)?;
        legs.push(Entry {
            account: AccountRef {
                owner_type: r.try_get(0)?,
                owner_id: r.try_get(1)?,
                asset_id: r.try_get(2)?,
                kind: r.try_get(3)?,
                purpose: (!purpose.is_empty()).then_some(purpose),
            },
            direction: match direction.as_str() {
                "debit" => Direction::Debit,
                "credit" => Direction::Credit,
                other => {
                    return Err(StoreError::new(
                        format!("ledger_entries.direction {other} is not a direction"),
                        None,
                    ));
                }
            },
            amount: parse_amount(&amount)
                .map_err(|e| StoreError::new(format!("ledger_entries.amount: {e}"), None))?,
        });
    }
    Ok(Some(legs))
}

fn body(message: &str, code: &str) -> Vec<(String, Json)> {
    vec![
        ("message".to_owned(), Json::str(message)),
        ("code".to_owned(), Json::str(code)),
    ]
}

fn already_reversed(original: &str, first: &str) -> (u16, Json) {
    let mut o = body(
        &format!("Transaction {original} is already reversed by {first}; it is reversed once"),
        ALREADY_REVERSED,
    );
    o.push(("reversedBy".to_owned(), Json::str(first)));
    (409, Json::Object(o))
}

fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).as_str().unwrap_or("")
}

pub fn answer(
    store: &Store,
    posting: &Posting,
    input: &Value,
    signed_at_s: Option<i64>,
) -> (u16, Json) {
    let original = text(input, "originalTxId").to_ascii_lowercase();
    let ordinal = text(input, "ordinal");
    let key = match reversal_key(&original, ordinal) {
        Ok(k) => k,
        Err(f) => return errors::http_error(&f),
    };
    let read = store.begin(IsolationLevel::RepeatableRead, true, |c| {
        Ok((original_legs(c, &original)?, reversed_by(c, &original)?))
    });
    let (legs, first) = match read {
        Ok(r) => r,
        Err(_) => return errors::http_error(&Failure::Fault),
    };
    let Some(legs) = legs else {
        return (
            404,
            Json::Object(body(&format!("no transaction {original}"), TX_NOT_FOUND)),
        );
    };
    if let Some((first, first_key)) = first
        && first_key != key
    {
        return already_reversed(&original, &first);
    }
    let post = match operator_reverse(
        &original,
        &legs,
        ordinal,
        text(input, "reason"),
        text(input, "caseRef"),
    ) {
        Ok(p) => PostRequest { signed_at_s, ..p },
        Err(Failure::Ledger { code, message }) if code == errors::INVALID_ENTRY => {
            return (400, Json::Object(body(&message, &code)));
        }
        Err(f) => return errors::http_error(&f),
    };
    match crate::posting::book(store, posting, &post) {
        Ok(tx) => {
            let reply = Json::obj([
                ("txId", Json::str(tx.id.clone())),
                ("idempotencyKey", Json::str(tx.idempotency_key.clone())),
                ("postedAt", Json::str(Instant(tx.posted_at_ms).iso())),
                ("reverses", Json::str(original.clone())),
            ]);
            match crate::door::parse("operatorReverseReply", Value::from_json(&reply)) {
                Ok(Parsed::Ok(checked)) => (200, checked.to_json().unwrap_or(reply)),
                _ => errors::http_error(&Failure::Fault),
            }
        }
        Err(failure) => {
            let winner = store
                .pool()
                .and_then(|p| crate::db::with_client(p, |c| reversed_by(c, &original)));
            match winner {
                Ok(Some((first, first_key))) if first_key != key => {
                    already_reversed(&original, &first)
                }
                _ => errors::http_error(&failure),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        clippy::indexing_slicing,
        reason = "a test: a failure is the point"
    )]
    use super::*;

    const ORIGINAL: &str = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    fn available(owner_type: &str, owner_id: &str, asset: &str) -> AccountRef {
        AccountRef {
            owner_type: owner_type.to_owned(),
            owner_id: owner_id.to_owned(),
            asset_id: asset.to_owned(),
            kind: "available".to_owned(),
            purpose: None,
        }
    }

    fn leg(account: AccountRef, direction: Direction, amount: &str) -> Entry {
        Entry {
            account,
            direction,
            amount: parse_amount(amount).unwrap(),
        }
    }

    fn legs() -> Vec<Entry> {
        vec![
            leg(
                available("treasury", "rail:local-test", "USDT"),
                Direction::Credit,
                "10.5",
            ),
            leg(
                available("house", "fees:trade", "USDT"),
                Direction::Debit,
                "10.5",
            ),
            leg(
                available("treasury", "rail:local-test", "BTC"),
                Direction::Credit,
                "0.000000000000000001",
            ),
            leg(
                available("module", "bank:loan-reserve", "BTC"),
                Direction::Debit,
                "0.000000000000000001",
            ),
        ]
    }

    fn reverse(ordinal: &str, why: &str, case_ref: &str) -> Result<PostRequest, Failure> {
        operator_reverse(ORIGINAL, &legs(), ordinal, why, case_ref)
    }

    fn message(r: Result<PostRequest, Failure>) -> String {
        match r {
            Err(Failure::Ledger { code, message }) if code == errors::INVALID_ENTRY => message,
            other => panic!("not an invalid entry: {other:?}"),
        }
    }

    #[test]
    fn refuses_an_ordinal_that_is_not_a_whole_number_from_one() {
        for ordinal in [
            "0",
            "-1",
            "1.5",
            "01",
            "",
            " 1",
            "1e3",
            "12345678901234567890",
        ] {
            assert_eq!(
                message(reverse(ordinal, "w", "c")),
                "A reversal ordinal is a whole number from one, as a decimal string",
                "{ordinal}"
            );
        }
        assert!(
            reverse("1234567890123456789", "w", "c")
                .unwrap()
                .idempotency_key
                .ends_with(":1234567890123456789")
        );
    }
}
