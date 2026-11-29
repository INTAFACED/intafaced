//! An extreme value from outside fails closed with the typed refusal, never panics the request (INTAFACED/intafaced#10214):
//! `overflow-checks = true` turns an overflowing `i64` into a panic in release builds too.

use service_kit::s2s::{Mode, SERVICE_HEADER, SERVICE_SIGNATURE_HEADER, SERVICE_TIMESTAMP_HEADER};
use service_kit::s2s_verify::{BodyBind, Incoming, verify_request};
use service_kit::time::v8_date_parse;

const SECRET: &str = "an-internal-service-secret-long-enough";
const NOW: i64 = 1_795_046_400;

fn signed_at(ts: &str) -> Vec<(String, String)> {
    vec![
        (SERVICE_HEADER.to_owned(), "svc-caller".to_owned()),
        (SERVICE_TIMESTAMP_HEADER.to_owned(), ts.to_owned()),
        (SERVICE_SIGNATURE_HEADER.to_owned(), "0".repeat(64)),
    ]
}

#[test]
fn an_extreme_service_timestamp_is_stale_not_a_panic() {
    for ts in [i64::MIN.to_string(), i64::MAX.to_string()] {
        let headers = signed_at(&ts);
        let req = Incoming {
            method: "POST",
            url: "/trpc/post",
            headers: &headers,
            body: Some(b"{}"),
        };
        let auth = verify_request(&req, None, Some(SECRET), Mode::Dual, BodyBind::Require, NOW);
        assert_eq!(auth.service, None, "{ts}");
        assert_eq!(auth.rejected, Some("stale"), "{ts}");
    }
}

#[test]
fn a_date_past_the_range_is_invalid_not_a_panic() {
    assert_eq!(v8_date_parse("300000000/1/1"), None);
    assert_eq!(v8_date_parse("9223372036854775807/1/1"), None);
    assert_eq!(v8_date_parse("-9223372036854775807-01-01"), None);
    assert_eq!(v8_date_parse("1/1/2000 GMT+9223372036854775:00"), None);
}
