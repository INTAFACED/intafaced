//! `require_scope` treats only a non-empty `kid` as an API key, as `isApiKeyPrincipal` in
//! `packages/auth/src/guards.ts` does (#10215).

use service_kit::access::require_scope;
use service_kit::edge::{Principal, sign, verify};
use service_kit::time::Instant;

#[test]
fn empty_kid_claim_is_not_treated_as_api_key() {
    let secret = "an-edge-test-secret-at-least-32-chars-long";
    let raw = r#"{"sub":"11111111-1111-4111-8111-111111111111","kid":"","scopes":["admin:read"],"tier":"full","mfa":true,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2099-01-01T00:00:00.000Z"}"#;
    let now = Instant(1_795_046_400_000);
    let sig = sign(raw, secret, "DE").unwrap();
    let principal = verify(Some(raw), Some(&sig), secret, now, "DE").unwrap();
    assert_eq!(principal.kid.as_deref(), Some(""));
    assert_eq!(require_scope(&principal, "admin:read"), Ok(()));
    let key = Principal {
        kid: Some("k_1".to_owned()),
        ..principal
    };
    assert_eq!(
        require_scope(&key, "admin:read").unwrap_err().code,
        "scope.interactive_only"
    );
}
