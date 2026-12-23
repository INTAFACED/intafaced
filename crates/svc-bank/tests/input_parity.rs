#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeSet;

use service_kit::json::{self, Json};
use service_kit::schema::{Refiner, Schema, Value};
use svc_bank::door::inputs::{self, Refused, SCHEMAS_JSON};
use svc_bank::refines::BankRefines;

#[test]
fn every_input_bearing_call_and_door_has_a_live_schema_that_refuses_wrong_types() {
    let doc = json::parse(SCHEMAS_JSON).unwrap();
    Schema::from_json(&doc).expect("schemas.json parses cleanly");
    let Some(Json::Object(entries)) = doc.get("inputs") else {
        panic!("schemas.json missing inputs map");
    };
    let schema_paths: BTreeSet<String> = entries.iter().map(|(k, _)| k.clone()).collect();

    let mut want = BTreeSet::new();
    for call in svc_bank::door::calls::CALLS {
        if call.has_input {
            want.insert(call.path.to_owned());
        }
    }
    for door in svc_bank::door::rest::DOORS
        .iter()
        .filter(|d| d.body == svc_bank::door::rest::BodyCheck::Schema)
    {
        want.insert(door.name());
    }
    assert_eq!(
        schema_paths, want,
        "every call with has_input and every schema-checked REST door must match schemas.json inputs"
    );

    let wrong = Json::Number(42.0);
    for path in &want {
        let parsed = inputs::parse(path, Some(&wrong)).unwrap();
        assert!(
            matches!(parsed, Err(Refused::Issues(_))),
            "{path} must refuse a bare number input, got {parsed:?}"
        );
    }
}

fn parse_json(raw: &str) -> Json {
    json::parse(raw).unwrap_or_else(|e| panic!("valid test json {raw}: {e:?}"))
}

fn with_field(base: &Json, key: &str, replacement: Option<&str>) -> Json {
    let Json::Object(pairs) = base else {
        panic!("base must be object");
    };
    let mut next: Vec<(String, Json)> = pairs.iter().filter(|(k, _)| k != key).cloned().collect();
    if let Some(val) = replacement {
        next.push((key.to_owned(), Json::String(val.to_owned())));
    }
    Json::Object(next)
}

#[test]
fn money_calls_accept_valid_inputs_and_refuse_malformed_amounts_and_ids() {
    let uuid = "22222222-2222-4222-8222-222222222222";
    let uuid3 = "33333333-3333-4333-8333-333333333333";
    let addr = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let sig = format!("0x{}", "ab".repeat(65));

    let transfers_create = format!(
        r#"{{"transferId":"tx-id-123456","fromSpaceId":"{uuid}","toSpaceId":"{uuid3}","amount":"1.50"}}"#
    );
    let transfers_to_user = format!(
        r#"{{"transferId":"tx-id-123456","fromSpaceId":"{uuid}","toUserId":"user-2","amount":"1.50"}}"#
    );
    let transfers_schedule = format!(
        r#"{{"scheduleId":"{uuid}","fromSpaceId":"{uuid}","toSpaceId":"{uuid3}","amount":"1.50","cadence":"daily","startsAt":"2026-01-01T00:00:00Z"}}"#
    );
    let earn_deposit = format!(r#"{{"poolId":"{uuid}","positionId":"{uuid3}","amount":"1.50"}}"#);
    let cards_issue =
        format!(r#"{{"cardId":"{uuid}","assetId":"USDT","perAuthorizationLimit":"1.50"}}"#);
    let partner_send = format!(
        r#"{{"requestId":"{uuid3}","assetId":"USDT","networkId":"base","address":"{addr}","amount":"25","fee":"1"}}"#
    );
    let own_to_wallet = format!(
        r#"{{"moveId":"{uuid}","assetId":"USDT","amount":"1.50","wallet":"{addr}","walletSignature":"{sig}"}}"#
    );
    let ops_card_auth =
        format!(r#"{{"cardId":"{uuid}","authorizationRef":"auth-ref-1234","amount":"1.50"}}"#);
    let ops_card_capture =
        format!(r#"{{"cardId":"{uuid}","authorizationRef":"auth-ref-1234","amount":"1.50"}}"#);
    let test_partner_fund =
        r#"{"fundId":"fund-id-1234","assetId":"BTC","amount":"1.50"}"#.to_owned();
    let pay_yourself_rule = r#"{"weekday":"monday","cap":"1.50"}"#.to_owned();
    let usage_payment = format!(
        r#"{{"action":"collect","userId":"{uuid3}","assetId":"USDC","amount":"1.50","chargeKey":"agent.usage:run-1"}}"#
    );
    let add_money_start = format!(
        r#"{{"requestId":"{uuid}","assetId":"USDT","amount":"10.00","method":"card","country":"US"}}"#
    );

    type AmountCase<'a> = (&'a str, &'a str, &'a str, Option<(&'a str, &'a str)>, bool);
    let amount_cases: &[AmountCase<'_>] = &[
        (
            "transfers.create",
            &transfers_create,
            "amount",
            Some(("transferId", "short")),
            false,
        ),
        (
            "transfers.toUser",
            &transfers_to_user,
            "amount",
            Some(("transferId", "short")),
            false,
        ),
        (
            "transfers.schedule",
            &transfers_schedule,
            "amount",
            Some(("fromSpaceId", "not-a-uuid")),
            false,
        ),
        (
            "earn.deposit",
            &earn_deposit,
            "amount",
            Some(("positionId", "not-a-uuid")),
            false,
        ),
        (
            "cards.issue",
            &cards_issue,
            "perAuthorizationLimit",
            Some(("cardId", "not-a-uuid")),
            false,
        ),
        (
            "ramps.partnerSend.start",
            &partner_send,
            "amount",
            Some(("requestId", "not-a-uuid")),
            false,
        ),
        (
            "ownMoves.toWallet",
            &own_to_wallet,
            "amount",
            Some(("moveId", "not-a-uuid")),
            false,
        ),
        (
            "ops.cardAuthorize",
            &ops_card_auth,
            "amount",
            Some(("authorizationRef", "ab")),
            false,
        ),
        (
            "ops.cardCapture",
            &ops_card_capture,
            "amount",
            Some(("authorizationRef", "ab")),
            false,
        ),
        (
            "testPartner.fund",
            &test_partner_fund,
            "amount",
            Some(("fundId", "short")),
            false,
        ),
        (
            "payYourself.setRule",
            &pay_yourself_rule,
            "cap",
            None,
            false,
        ),
        (
            "POST /internal/agents/usage-payment",
            &usage_payment,
            "amount",
            Some(("chargeKey", "wrong-prefix:1")),
            false,
        ),
        (
            "addMoney.start",
            &add_money_start,
            "amount",
            Some(("requestId", "not-a-uuid")),
            true,
        ),
    ];

    for &(path, valid, amount_key, id_check, refuse_zero) in amount_cases {
        let base = parse_json(valid);
        assert!(
            inputs::parse(path, Some(&base)).unwrap().is_ok(),
            "{path}: valid body must parse"
        );
        for bad_amount in ["-1", "abc", "1.0000000000000000001"] {
            let body = with_field(&base, amount_key, Some(bad_amount));
            assert!(
                matches!(
                    inputs::parse(path, Some(&body)).unwrap(),
                    Err(Refused::Issues(_))
                ),
                "{path}: must refuse {amount_key}={bad_amount:?}"
            );
        }
        if refuse_zero {
            for zero in ["0", "0.00"] {
                let body = with_field(&base, amount_key, Some(zero));
                assert!(
                    matches!(
                        inputs::parse(path, Some(&body)).unwrap(),
                        Err(Refused::Issues(_))
                    ),
                    "{path}: must refuse zero {amount_key}={zero:?} via some_nonzero_digit"
                );
            }
        }
        if let Some((id_key, bad_id)) = id_check {
            let bad = with_field(&base, id_key, Some(bad_id));
            assert!(
                matches!(
                    inputs::parse(path, Some(&bad)).unwrap(),
                    Err(Refused::Issues(_))
                ),
                "{path}: must refuse bad {id_key}={bad_id:?}"
            );
            let missing = with_field(&base, id_key, None);
            assert!(
                matches!(
                    inputs::parse(path, Some(&missing)).unwrap(),
                    Err(Refused::Issues(_))
                ),
                "{path}: must refuse missing {id_key}"
            );
        }
    }

    let ops_set_card_status = parse_json(&format!(
        r#"{{"cardId":"{uuid}","status":"frozen","reason":"fraud","clientRequestId":"req-1"}}"#
    ));
    assert!(
        inputs::parse("ops.setCardStatus", Some(&ops_set_card_status))
            .unwrap()
            .is_ok()
    );
    for (field, bad) in [
        ("cardId", Some("not-a-uuid")),
        ("clientRequestId", Some("")),
        ("clientRequestId", None),
        ("status", Some("unknown")),
    ] {
        let body = with_field(&ops_set_card_status, field, bad);
        assert!(
            matches!(
                inputs::parse("ops.setCardStatus", Some(&body)).unwrap(),
                Err(Refused::Issues(_))
            ),
            "ops.setCardStatus must refuse {field}={bad:?}"
        );
    }

    let partner_send_json = parse_json(&partner_send);
    for bad_fee in ["-1", "abc", "1.0000000000000000001"] {
        let body = with_field(&partner_send_json, "fee", Some(bad_fee));
        assert!(
            matches!(
                inputs::parse("ramps.partnerSend.start", Some(&body)).unwrap(),
                Err(Refused::Issues(_))
            ),
            "ramps.partnerSend.start must refuse fee={bad_fee:?}"
        );
    }
    let bad_note = with_field(&parse_json(&transfers_create), "note", Some("bad\nline"));
    assert!(
        matches!(
            inputs::parse("transfers.create", Some(&bad_note)).unwrap(),
            Err(Refused::Issues(_))
        ),
        "transfers.create must wire no_control_characters refiner on note"
    );
}

#[test]
fn every_bank_refiner_enforces_its_boundaries() {
    let r = BankRefines;
    assert_eq!(
        r.refine("account_profile", &Value::String("personal".to_owned())),
        Ok(true)
    );
    assert_eq!(
        r.refine(
            "account_profile",
            &Value::String("business:11111111-2222-3333-4444-555555555555".to_owned())
        ),
        Ok(true)
    );
    assert_eq!(
        r.refine(
            "account_profile",
            &Value::String("business:AAAAAAAA-2222-3333-4444-555555555555".to_owned())
        ),
        Ok(false)
    );
    assert_eq!(
        r.refine("account_profile", &Value::String("other".to_owned())),
        Ok(false)
    );

    assert_eq!(
        r.refine("no_control_characters", &Value::String("hello".to_owned())),
        Ok(true)
    );
    assert_eq!(
        r.refine(
            "no_control_characters",
            &Value::String("bad\nline".to_owned())
        ),
        Ok(false)
    );
    assert_eq!(
        r.refine(
            "no_control_characters",
            &Value::String("bad\0nul".to_owned())
        ),
        Ok(false)
    );

    assert_eq!(
        r.refine("note_or_report", &Value::Object(vec![])),
        Ok(false)
    );
    assert_eq!(
        r.refine(
            "note_or_report",
            &Value::Object(vec![("text".to_owned(), Value::String("x".to_owned()))])
        ),
        Ok(true)
    );

    assert_eq!(
        r.refine("some_nonzero_digit", &Value::String("0.00".to_owned())),
        Ok(false)
    );
    assert_eq!(
        r.refine("some_nonzero_digit", &Value::String("0.01".to_owned())),
        Ok(true)
    );

    assert_eq!(
        r.refine("calendar_day", &Value::String("2024-02-29".to_owned())),
        Ok(true)
    );
    assert_eq!(
        r.refine("calendar_day", &Value::String("2025-02-29".to_owned())),
        Ok(false)
    );
    assert_eq!(
        r.refine("calendar_day", &Value::String("2025-13-01".to_owned())),
        Ok(false)
    );

    let eight: Vec<_> = (0..8)
        .map(|i| (format!("k{i}"), Value::String("v".to_owned())))
        .collect();
    let mut nine = eight.clone();
    nine.push(("k8".to_owned(), Value::String("v".to_owned())));
    assert_eq!(
        r.refine("at_most_eight_keys", &Value::Object(eight)),
        Ok(true)
    );
    assert_eq!(
        r.refine("at_most_eight_keys", &Value::Object(nine)),
        Ok(false)
    );

    assert_eq!(
        r.refine(
            "two_different_users",
            &Value::Object(vec![
                ("fromUserId".to_owned(), Value::String("u1".to_owned())),
                ("toUserId".to_owned(), Value::String("u1".to_owned())),
            ])
        ),
        Ok(false)
    );
    assert_eq!(
        r.refine(
            "two_different_users",
            &Value::Object(vec![
                ("fromUserId".to_owned(), Value::String("u1".to_owned())),
                ("toUserId".to_owned(), Value::String("u2".to_owned())),
            ])
        ),
        Ok(true)
    );

    assert!(r.refine("unknown_refiner", &Value::Undefined).is_err());
}
