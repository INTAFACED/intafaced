//! `accept_envelope` is `decodeEnvelope` (packages/events/src/envelope.ts) then `acceptEnvelope`'s checks: an envelope
//! the TypeScript schema refuses is refused here too, before any work sees it (#10067).
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use service_kit::nats::accept_envelope;

const SUBJECT: &str = "intafaced.identity.self_freeze.frozen";

fn envelope(occurred_at: Option<&str>) -> Vec<u8> {
    let at = occurred_at.map_or(String::new(), |a| format!(r#""occurredAt": "{a}","#));
    format!(
        r#"{{
            "id": "11111111-1111-4111-8111-111111111111",
            "subject": "{SUBJECT}",
            "version": 1,
            {at}
            "producer": "svc-identity",
            "idempotencyKey": "identity.self_freeze.frozen:22222222-2222-4222-8222-222222222222",
            "payload": {{
                "userId": "33333333-3333-4333-8333-333333333333",
                "freezeId": "22222222-2222-4222-8222-222222222222",
                "since": "2026-11-23T00:00:00Z"
            }}
        }}"#
    )
    .into_bytes()
}

#[test]
fn self_freeze_envelope_requires_occurred_at() {
    let refused = accept_envelope(&envelope(None), SUBJECT, 1);
    assert!(refused.is_err_and(|e| e.contains("occurredAt")));
}

#[test]
fn occurred_at_is_an_iso_datetime_with_an_offset_as_zod_reads_it() {
    for good in [
        "2026-11-23T00:00:00Z",
        "2026-11-23T00:00:00.123Z",
        "2026-11-23T08:00:00+08:00",
        "2026-11-23T08:00:00.5-03:30",
        "2024-02-29T23:59:59Z",
        "2000-02-29T00:00:00Z",
    ] {
        let env = accept_envelope(&envelope(Some(good)), SUBJECT, 1);
        assert!(env.is_ok(), "{good}: {env:?}");
        assert_eq!(env.unwrap().occurred_at, good);
    }
    for bad in [
        "",
        "yesterday",
        "2026-11-23",
        "2026-11-23T00:00:00",
        "2026-11-23 00:00:00Z",
        "2026-13-01T00:00:00Z",
        "2026-02-29T00:00:00Z",
        "2026-11-31T00:00:00Z",
        "2026-11-23T24:00:00Z",
        "2026-11-23T00:60:00Z",
        "2026-11-23T00:00:60Z",
        "2026-11-23T00:00:00.Z",
        "2026-11-23T00:00:00+24:00",
        "2026-11-23T00:00:00+08:60",
        "2026-11-23T00:00:00Zjunk",
        "2026-11-23T00:00:00z",
        "2026-11-23t00:00:00Z",
        "2026-11-23T08:00Z",
        "2026-11-23T08:00:00+0800",
        "2026-11-23T08:00:00+08",
        "1900-02-29T00:00:00Z",
        "26-11-23T00:00:00Z",
    ] {
        let env = accept_envelope(&envelope(Some(bad)), SUBJECT, 1);
        assert!(
            env.is_err_and(|e| e.contains("occurredAt")),
            "{bad} was accepted"
        );
    }
    let not_a_string = br#"{"id":"e","subject":"intafaced.identity.self_freeze.frozen","version":1,"occurredAt":1,"producer":"p","idempotencyKey":"k","payload":{}}"#;
    assert!(accept_envelope(not_a_string, SUBJECT, 1).is_err());
}
