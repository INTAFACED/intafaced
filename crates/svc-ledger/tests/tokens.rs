#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::type_complexity,
    reason = "a test: a failure is the point"
)]

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use service_kit::json::Json;
use service_kit::s2s::system_seconds;
use service_kit::tokens::{TokenConfig, VerifyKey, verify_access_token};
use sha2::Sha256;

const SECRET: &str = "placeholder-ledger-shell-access-secret-long";
const OLD_SECRET: &str = "placeholder-older-ledger-shell-secret-long";
const SUB: &str = "11111111-1111-4111-8111-111111111111";
const SID: &str = "33333333-3333-4333-8333-333333333333";
const EXP: i64 = 4_102_444_800;

/// One pinned TypeScript-signed HS256 JWT vector (matching `@intafaced/auth`) to lock cross-language parity.
const PINNED_TS_JWT: &str = concat!(
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.",
    "eyJzdWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEiLCJzY29wZXMiOlsiYWRtaW46dHJlYXN1cnkiXSwidGllciI6ImJhc2ljIiwibWZhIjp0cnVlLCJzaWQiOiIzMzMzMzMzMy0zMzMzLTQzMzMtODMzMy0zMzMzMzMzMzMzMzMiLCJpc3MiOiJpbnRhZmFjZWQiLCJhdWQiOiJpbnRhZmFjZWQuYXBpIiwiaWF0IjoxMDAwMDAwMDAwLCJleHAiOjQxMDI0NDQ4MDB9.",
    "IJYHcxaNNkhXgXJmQL74f06uBU8p6TSnYgxkuf1u5s8"
);

fn b64(s: &str) -> String {
    URL_SAFE_NO_PAD.encode(s.as_bytes())
}

fn sign_raw(h_b64: &str, p_b64: &str, secret: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(format!("{h_b64}.{p_b64}").as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("{h_b64}.{p_b64}.{sig}")
}

fn sign(header: &str, payload: &str, secret: &str) -> String {
    sign_raw(&b64(header), &b64(payload), secret)
}

fn base_claims() -> Vec<(&'static str, Json)> {
    vec![
        ("sub", Json::str(SUB)),
        ("scopes", Json::Array(vec![Json::str("admin:treasury")])),
        ("tier", Json::str("basic")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str(SID)),
        ("iss", Json::str("intafaced")),
        ("aud", Json::str("intafaced.api")),
        ("iat", Json::int(1_000_000_000)),
        ("exp", Json::int(EXP)),
    ]
}

fn claims_with(edits: &[(&'static str, Option<Json>)]) -> String {
    let mut entries: Vec<(String, Json)> = base_claims()
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v))
        .collect();
    for (k, v) in edits {
        match (entries.iter().position(|(ek, _)| ek == k), v) {
            (Some(i), Some(val)) => entries[i].1 = val.clone(),
            (Some(i), None) => {
                entries.remove(i);
            }
            (None, Some(val)) => entries.push(((*k).to_owned(), val.clone())),
            (None, None) => {}
        }
    }
    Json::Object(entries).compact()
}

fn cfg(secret: &str, key_id: Option<&str>, verify_only: &[(&str, &str)]) -> TokenConfig {
    TokenConfig {
        secret: secret.to_owned(),
        issuer: "intafaced".to_owned(),
        audience: "intafaced.api".to_owned(),
        key_id: key_id.map(str::to_owned),
        verify_only: verify_only
            .iter()
            .map(|(k, s)| VerifyKey {
                key_id: (*k).to_owned(),
                secret: (*s).to_owned(),
            })
            .collect(),
    }
}

#[test]
fn every_token_is_judged_as_the_typescript_judges_it() {
    let now = system_seconds();
    let hdr = r#"{"alg":"HS256","typ":"JWT"}"#;
    let std_cfg = cfg(SECRET, None, &[]);
    let rot_cfg = cfg(SECRET, Some("k2"), &[("k1", OLD_SECRET)]);
    let valid_payload = claims_with(&[]);

    // 1. Pinned cross-language TypeScript vector + valid claim variants.
    assert_eq!(sign(hdr, &valid_payload, SECRET), PINNED_TS_JWT);
    let ok_cases: Vec<(
        &str,
        String,
        &TokenConfig,
        &str,
        bool,
        Option<&str>,
        Option<&str>,
    )> = vec![
        (
            "valid (pinned TS)",
            PINNED_TS_JWT.to_owned(),
            &std_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "valid no-mfa no-tier",
            sign(hdr, &claims_with(&[("tier", None), ("mfa", None)]), SECRET),
            &std_cfg,
            "none",
            false,
            None,
            None,
        ),
        (
            "aud array",
            sign(
                hdr,
                &claims_with(&[(
                    "aud",
                    Some(Json::Array(vec![
                        Json::str("x"),
                        Json::str("intafaced.api"),
                    ])),
                )]),
                SECRET,
            ),
            &std_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "nbf past",
            sign(
                hdr,
                &claims_with(&[("nbf", Some(Json::int(1_000_000_000)))]),
                SECRET,
            ),
            &std_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "api key",
            sign(
                hdr,
                &claims_with(&[
                    ("kid", Some(Json::str("key-1"))),
                    ("key_env", Some(Json::str("live"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            "basic",
            true,
            Some("key-1"),
            None,
        ),
        (
            "sub account",
            sign(
                hdr,
                &claims_with(&[(
                    "sub_account",
                    Some(Json::str("44444444-4444-4444-8444-444444444444")),
                )]),
                SECRET,
            ),
            &std_cfg,
            "basic",
            true,
            None,
            Some("44444444-4444-4444-8444-444444444444"),
        ),
        (
            "staff",
            sign(
                hdr,
                &claims_with(&[
                    (
                        "staffPermissions",
                        Some(Json::Array(vec![Json::str("ledger:read")])),
                    ),
                    ("staffEnv", Some(Json::str("local"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "rotated: signing key",
            sign(
                r#"{"alg":"HS256","typ":"JWT","kid":"k2"}"#,
                &valid_payload,
                SECRET,
            ),
            &rot_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "rotated: verify-only key",
            sign(
                r#"{"alg":"HS256","typ":"JWT","kid":"k1"}"#,
                &valid_payload,
                OLD_SECRET,
            ),
            &rot_cfg,
            "basic",
            true,
            None,
            None,
        ),
        (
            "rotated: no kid, older key",
            sign(hdr, &valid_payload, OLD_SECRET),
            &rot_cfg,
            "basic",
            true,
            None,
            None,
        ),
    ];
    for (name, tok, c, tier, mfa, kid, sub_acc) in ok_cases {
        let v = verify_access_token(&tok, c, now).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(v.principal.user_id, SUB, "{name}");
        assert_eq!(v.principal.scopes, ["admin:treasury"], "{name}");
        assert_eq!(v.principal.tier, tier, "{name}");
        assert_eq!(v.principal.mfa, mfa, "{name}");
        assert_eq!(v.principal.kid.as_deref(), kid, "{name}");
        assert_eq!(v.principal.sub_account.as_deref(), sub_acc, "{name}");
        assert_eq!(v.expires_at, EXP, "{name}");
    }

    // 2. All refusal vectors (crypto, framing, rotation, claims, payload schema).
    let short_cfg = cfg("short-placeholder", None, &[]);
    let inv = ("token.invalid", "Access token could not be verified");
    let clm = ("token.invalid", "Token claims rejected");
    let mal = ("token.malformed", "Access token payload is malformed");
    let refused_cases: Vec<(&str, String, &TokenConfig, (&str, &str))> = vec![
        (
            "wrong secret",
            sign(
                hdr,
                &valid_payload,
                "wrong-secret-placeholder-different-long",
            ),
            &std_cfg,
            inv,
        ),
        (
            "expired",
            sign(
                hdr,
                &claims_with(&[("exp", Some(Json::int(1_000_000_000)))]),
                SECRET,
            ),
            &std_cfg,
            ("token.expired", "Access token expired"),
        ),
        (
            "no exp",
            sign(hdr, &claims_with(&[("exp", None)]), SECRET),
            &std_cfg,
            clm,
        ),
        (
            "exp string",
            sign(
                hdr,
                &claims_with(&[("exp", Some(Json::str("4102444800")))]),
                SECRET,
            ),
            &std_cfg,
            clm,
        ),
        (
            "wrong issuer",
            sign(
                hdr,
                &claims_with(&[("iss", Some(Json::str("someone")))]),
                SECRET,
            ),
            &std_cfg,
            clm,
        ),
        (
            "no issuer",
            sign(hdr, &claims_with(&[("iss", None)]), SECRET),
            &std_cfg,
            clm,
        ),
        (
            "wrong audience",
            sign(
                hdr,
                &claims_with(&[("aud", Some(Json::str("other")))]),
                SECRET,
            ),
            &std_cfg,
            clm,
        ),
        (
            "nbf future",
            sign(
                hdr,
                &claims_with(&[("nbf", Some(Json::int(4_102_444_799)))]),
                SECRET,
            ),
            &std_cfg,
            clm,
        ),
        (
            "iat string",
            sign(
                hdr,
                &claims_with(&[("iat", Some(Json::str("now")))]),
                SECRET,
            ),
            &std_cfg,
            clm,
        ),
        (
            "alg none",
            format!("{}.{}.", b64(r#"{"alg":"none"}"#), b64(&valid_payload)),
            &std_cfg,
            inv,
        ),
        (
            "alg HS512",
            sign(r#"{"alg":"HS512"}"#, &valid_payload, SECRET),
            &std_cfg,
            inv,
        ),
        (
            "two parts",
            format!("{}.{}", b64(hdr), b64(&valid_payload)),
            &std_cfg,
            inv,
        ),
        ("not a token", "not-a-token".to_owned(), &std_cfg, inv),
        (
            "header not json",
            sign_raw("{nope", &b64(&valid_payload), SECRET),
            &std_cfg,
            inv,
        ),
        (
            "header null",
            sign("null", &valid_payload, SECRET),
            &std_cfg,
            inv,
        ),
        ("payload array", sign(hdr, "[1]", SECRET), &std_cfg, inv),
        (
            "sub not a guid",
            sign(
                hdr,
                &claims_with(&[("sub", Some(Json::str("nobody")))]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "no sid",
            sign(hdr, &claims_with(&[("sid", None)]), SECRET),
            &std_cfg,
            mal,
        ),
        (
            "scopes string",
            sign(
                hdr,
                &claims_with(&[("scopes", Some(Json::str("admin:treasury")))]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "mfa string",
            sign(
                hdr,
                &claims_with(&[("mfa", Some(Json::str("yes")))]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "tier unknown",
            sign(
                hdr,
                &claims_with(&[("tier", Some(Json::str("gold")))]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "tier null",
            sign(hdr, &claims_with(&[("tier", Some(Json::Null))]), SECRET),
            &std_cfg,
            mal,
        ),
        (
            "key_env unknown",
            sign(
                hdr,
                &claims_with(&[
                    ("kid", Some(Json::str("key-1"))),
                    ("key_env", Some(Json::str("prod"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "staff without env",
            sign(
                hdr,
                &claims_with(&[(
                    "staffPermissions",
                    Some(Json::Array(vec![Json::str("ledger:read")])),
                )]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "staff twice",
            sign(
                hdr,
                &claims_with(&[
                    (
                        "staffPermissions",
                        Some(Json::Array(vec![
                            Json::str("ledger:read"),
                            Json::str("ledger:read"),
                        ])),
                    ),
                    ("staffEnv", Some(Json::str("local"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "staff unknown",
            sign(
                hdr,
                &claims_with(&[
                    (
                        "staffPermissions",
                        Some(Json::Array(vec![Json::str("vault:open")])),
                    ),
                    ("staffEnv", Some(Json::str("local"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "staff on a key",
            sign(
                hdr,
                &claims_with(&[
                    ("kid", Some(Json::str("k"))),
                    (
                        "staffPermissions",
                        Some(Json::Array(vec![Json::str("ledger:read")])),
                    ),
                    ("staffEnv", Some(Json::str("local"))),
                ]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "env without staff",
            sign(
                hdr,
                &claims_with(&[("staffEnv", Some(Json::str("local")))]),
                SECRET,
            ),
            &std_cfg,
            mal,
        ),
        (
            "rotated: unknown kid",
            sign(
                r#"{"alg":"HS256","typ":"JWT","kid":"k9"}"#,
                &valid_payload,
                SECRET,
            ),
            &rot_cfg,
            inv,
        ),
        (
            "rotated: kid a number",
            sign(
                r#"{"alg":"HS256","typ":"JWT","kid":2}"#,
                &valid_payload,
                SECRET,
            ),
            &rot_cfg,
            inv,
        ),
        (
            "short secret",
            sign(hdr, &valid_payload, "short-placeholder"),
            &short_cfg,
            inv,
        ),
    ];
    for (name, tok, c, (want_code, want_msg)) in refused_cases {
        let e = verify_access_token(&tok, c, now).unwrap_err();
        assert_eq!(
            (e.code, e.message.as_str()),
            (want_code, want_msg),
            "{name}"
        );
    }
}
