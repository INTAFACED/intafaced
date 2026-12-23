use service_kit::s2s::{Mode, SERVICE_HEADER, SERVICE_SIGNATURE_HEADER, SERVICE_TIMESTAMP_HEADER};
use service_kit::s2s_verify::{BodyBind, Incoming, verify_request};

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
