use service_kit::json::Json;
use service_kit::money::format_amount;
use service_kit::schema::Value;
use service_kit::server::Response;

use super::{AccountRef, Move, TestPartner, label};

pub const BASE: &str = "/test-partner";
pub const RECORD_ID: &str = "test-partner-bank";
pub const ROUTES: [(&str, &str); 4] = [
    ("GET", "/venue"),
    ("POST", "/balances"),
    ("POST", "/accounts"),
    ("POST", "/moves"),
];

pub fn on_loopback(peer: &str) -> bool {
    matches!(peer, "127.0.0.1" | "::1" | "::ffff:127.0.0.1")
}

fn r(a: &AccountRef) -> Json {
    Json::obj([
        ("owner", Json::str(&a.user_id)),
        ("assetId", Json::str(&a.asset_id)),
        (
            "spaceId",
            a.space_id.as_deref().map_or(Json::Null, Json::str),
        ),
    ])
}

fn move_line(m: &Move) -> Json {
    let mut fields = vec![
        ("id".to_owned(), Json::str(&m.id)),
        ("key".to_owned(), Json::str(&m.key)),
        ("from".to_owned(), r(&m.from)),
        ("to".to_owned(), r(&m.to)),
        ("amount".to_owned(), Json::str(format_amount(m.amount))),
        ("movedAt".to_owned(), Json::str(m.moved_at.iso())),
    ];
    if let Some(t) = &m.sent_to {
        fields.push((
            "sentTo".to_owned(),
            Json::obj([
                ("networkId", Json::str(&t.network_id)),
                ("address", Json::str(&t.address)),
            ]),
        ));
    }
    Json::Object(fields)
}

fn answer_json(status: u16, body: Json) -> (u16, Json) {
    (status, body)
}

fn error(status: u16, message: &str) -> (u16, Json) {
    answer_json(status, Json::obj([("error", Json::str(message))]))
}

fn test(value: Json) -> (u16, Json) {
    answer_json(
        200,
        Json::obj([("label", Json::str("TEST")), ("value", value)]),
    )
}

pub fn answer(partner: &TestPartner, method: &str, path: &str, body: &Value) -> (u16, Json) {
    match path {
        "/venue" => {
            if method != "GET" {
                return error(405, "GET only");
            }
            return answer_json(
                200,
                Json::obj([
                    ("label", Json::str("TEST")),
                    (
                        "venue",
                        Json::obj([
                            ("id", Json::str(RECORD_ID)),
                            ("displayName", Json::str(label())),
                        ]),
                    ),
                ]),
            );
        }
        "/balances" | "/accounts" | "/moves" => {}
        _ => return error(404, "no such path"),
    }
    if method != "POST" {
        return error(405, "POST only");
    }
    let account = body.get("account");
    if account.get("venueId").as_str() != Some(RECORD_ID) {
        return error(400, &format!("account.venueId must be {RECORD_ID}"));
    }
    let Some(owner) = account.get("owner").as_str().filter(|o| !o.is_empty()) else {
        return error(400, "account.owner (a user id) is required");
    };
    if !matches!(account.get("subAccount"), Value::Null | Value::Undefined) {
        return error(400, "the partner keeps no sub-accounts");
    }
    let state = partner.lock();
    let book = state.record(owner);
    if path == "/accounts" {
        return test(Json::Array(
            book.accounts
                .iter()
                .map(|(a, amount)| {
                    Json::obj([
                        ("asset", Json::str(&a.asset_id)),
                        (
                            "spaceId",
                            a.space_id.as_deref().map_or(Json::Null, Json::str),
                        ),
                        ("amount", Json::str(format_amount(*amount))),
                    ])
                })
                .collect(),
        ));
    }
    if path == "/moves" {
        return test(Json::Array(book.moves.iter().map(move_line).collect()));
    }
    test(Json::Array(
        book.accounts
            .iter()
            .filter(|(a, _)| a.space_id.is_none())
            .map(|(a, amount)| {
                Json::obj([
                    ("asset", Json::str(&a.asset_id)),
                    ("free", Json::str(format_amount(*amount))),
                    ("locked", Json::str("0")),
                    ("total", Json::str(format_amount(*amount))),
                ])
            })
            .collect(),
    ))
}

pub fn door(
    partner: &TestPartner,
    method: &str,
    path: &str,
    peer: &str,
    service: impl FnOnce() -> Option<String>,
    body: impl FnOnce() -> Result<Value, Response>,
) -> Option<Response> {
    let below = path.strip_prefix(BASE)?;
    if !ROUTES.iter().any(|(m, p)| *m == method && *p == below) {
        return None;
    }
    if !on_loopback(peer) {
        return Some(Response {
            status: 403,
            body: Json::obj([("error", Json::str("loopback only"))]).compact(),
        });
    }
    if below != "/venue" && !matches!(service(), Some(s) if s != "svc-edge") {
        return Some(Response {
            status: 401,
            body: Json::obj([("error", Json::str("test_partner.unauthenticated"))]).compact(),
        });
    }
    let body = match body() {
        Ok(Value::Undefined) => Value::Null,
        Ok(b) => b,
        Err(res) => return Some(res),
    };
    let (status, out) = answer(partner, method, below, &body);
    Some(Response {
        status,
        body: out.compact(),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use crate::partner::{Funding, MoveRequest};
    use service_kit::json;
    use service_kit::money::parse_amount;
    use service_kit::time::Instant;

    const ADA: &str = "11111111-1111-4111-8111-111111111111";
    const BOB: &str = "22222222-2222-4222-8222-222222222222";
    const NOW: Instant = Instant(1_800_000_000_000);

    fn ask(p: &TestPartner, method: &str, path: &str, body: &str) -> (u16, String) {
        let body = Value::from_json(&json::parse(body).unwrap());
        let (status, out) = answer(p, method, path, &body);
        (status, out.compact())
    }

    fn account(owner: &str) -> String {
        format!(r#"{{"account":{{"venueId":"{RECORD_ID}","owner":"{owner}","subAccount":null}}}}"#)
    }

    fn fund(p: &TestPartner, owner: &str, asset: &str, amount: &str) {
        let f = Funding {
            fund_id: "f1".to_owned(),
            asset_id: asset.to_owned(),
            amount: parse_amount(amount).unwrap(),
        };
        p.lock().fund(owner, &f, NOW).unwrap();
    }

    #[test]
    fn answers_every_account_it_holds_for_one_person_main_balances_and_spaces_and_a_currency_it_opened_once()
     {
        let p = TestPartner::new().unwrap();
        fund(&p, ADA, "USDT", "50");
        p.lock().open_currency(ADA, "USDC", NOW).unwrap();
        p.lock().open_currency(ADA, "USDC", NOW).unwrap();
        let space = AccountRef {
            user_id: ADA.to_owned(),
            asset_id: "USDT".to_owned(),
            space_id: Some("space-1".to_owned()),
        };
        p.lock()
            .move_raw(
                &MoveRequest {
                    key: "k-space".to_owned(),
                    from: AccountRef::main(ADA, "USDT"),
                    to: space,
                    amount: parse_amount("20").unwrap(),
                    payees: None,
                },
                NOW,
            )
            .unwrap();
        fund(&p, BOB, "USDT", "7");
        assert_eq!(
            ask(&p, "POST", "/accounts", &account(ADA)),
            (
                200,
                r#"{"label":"TEST","value":[{"asset":"USDT","spaceId":null,"amount":"30"},{"asset":"USDC","spaceId":null,"amount":"0"},{"asset":"USDT","spaceId":"space-1","amount":"20"}]}"#.to_owned()
            )
        );
    }

    fn set(p: &TestPartner, owner: &str, change: &str) {
        let mut state = p.lock();
        let next = state
            .board
            .get(owner)
            .with(&Value::from_json(&json::parse(change).unwrap()));
        state.board.set(owner, next);
    }

    #[test]
    fn opens_no_currency_account_while_it_is_down() {
        let p = TestPartner::new().unwrap();
        set(&p, ADA, r#"{"down":true}"#);
        let refused = p.lock().open_currency(ADA, "USDC", NOW);
        assert!(
            matches!(refused, Err(crate::errors::Refusal::Bank(e)) if e.row.code == "bank.partner_unavailable")
        );
        set(&p, ADA, r#"{"down":false}"#);
        assert_eq!(
            ask(&p, "POST", "/accounts", &account(ADA)).1,
            r#"{"label":"TEST","value":[]}"#
        );
    }
}
