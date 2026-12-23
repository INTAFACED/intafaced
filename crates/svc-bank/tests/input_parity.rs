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
