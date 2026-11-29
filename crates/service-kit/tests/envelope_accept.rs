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
