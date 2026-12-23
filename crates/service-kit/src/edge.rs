use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::json::{self, Json};
use crate::time::{self, Instant};

pub const MIN_SECRET_LENGTH: usize = 32;

#[derive(Debug, Clone, PartialEq)]
pub struct Principal {
    pub user_id: String,
    pub scopes: Vec<String>,
    pub tier: String,
    pub mfa: bool,
    pub kid: Option<String>,
    pub sub_account: Option<String>,
    pub sid: String,
    pub fam: Option<String>,
    pub dev: Option<String>,
}

pub fn sign(raw: &str, secret: &str, region: &str) -> Result<String, String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|e| e.to_string())?;
    mac.update(format!("{raw}\nregion={region}").as_bytes());
    Ok(mac
        .finalize()
        .into_bytes()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

fn hex_bytes(s: &str) -> Option<Vec<u8>> {
    let b = s.as_bytes();
    if !b.len().is_multiple_of(2) {
        return None;
    }
    b.chunks(2)
        .map(|pair| match pair {
            [h, l] => Some(nibble(*h)? << 4 | nibble(*l)?),
            _ => None,
        })
        .collect()
}

fn nibble(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    }
}

fn signature_matches(raw: &str, signature: &str, secret: &str, region: &str) -> bool {
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    if signature.len() != 64 {
        return false;
    }
    let Some(given) = hex_bytes(signature) else {
        return false;
    };
    mac.update(format!("{raw}\nregion={region}").as_bytes());
    mac.verify_slice(&given).is_ok()
}

fn is_guid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| {
            if [8, 13, 18, 23].contains(&i) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

const STAFF_AREAS: [&str; 11] = [
    "staff",
    "accounts",
    "ledger",
    "payments",
    "cards",
    "trading",
    "documents",
    "flags",
    "tokens",
    "settings",
    "authentication",
];
const STAFF_VERBS: [&str; 8] = [
    "read", "write", "create", "update", "delete", "approve", "apply", "skip",
];

fn is_staff_area_verb(s: &str) -> bool {
    s.split_once(':')
        .is_some_and(|(a, v)| STAFF_AREAS.contains(&a) && STAFF_VERBS.contains(&v))
}

fn strings(v: &Json) -> Option<Vec<&str>> {
    match v {
        Json::Array(items) => items
            .iter()
            .map(|i| match i {
                Json::String(s) => Some(s.as_str()),
                _ => None,
            })
            .collect(),
        _ => None,
    }
}

fn parse_principal(v: &Json) -> Option<(Principal, Instant, Option<i64>)> {
    let Json::Object(_) = v else { return None };
    let guid = |key: &str, required: bool| match v.get(key) {
        None => !required,
        Some(Json::String(s)) => is_guid(s),
        Some(_) => false,
    };
    let opt_str = |key: &str| matches!(v.get(key), None | Some(Json::String(_)));
    let opt_bool = |key: &str| matches!(v.get(key), None | Some(Json::Bool(_)));
    let opt_enum = |key: &str, allowed: &[&str]| match v.get(key) {
        None => true,
        Some(Json::String(s)) => allowed.contains(&s.as_str()),
        Some(_) => false,
    };
    let scopes = v.get("scopes").and_then(strings)?;
    let shaped = guid("sub", true)
        && opt_str("kid")
        && guid("sub_account", false)
        && opt_enum("key_env", &["live", "sandbox"])
        && opt_enum("tier", &["none", "basic", "full", "institutional"])
        && opt_bool("trd")
        && opt_bool("mfa")
        && guid("sid", true)
        && guid("fam", false)
        && guid("dev", false)
        && v.get("stp").is_none_or(|s| strings(s).is_some())
        && v.get("staffPermissions").is_none_or(|s| {
            strings(s).is_some_and(|list| {
                list.len() <= STAFF_AREAS.len() * STAFF_VERBS.len()
                    && list.iter().all(|p| is_staff_area_verb(p))
                    && list
                        .iter()
                        .enumerate()
                        .all(|(i, p)| !list.iter().take(i).any(|q| q == p))
            })
        })
        && opt_enum("staffEnv", &["local", "staging", "production"])
        && guid("userId", true)
        && match v.get("iat") {
            None => true,
            Some(Json::Number(n)) => {
                n.is_finite() && n.fract() == 0.0 && *n > 0.0 && *n <= 9_007_199_254_740_991.0
            }
            Some(_) => false,
        };
    if !shaped {
        return None;
    }
    let Some(Json::String(expires)) = v.get("expiresAt") else {
        return None;
    };
    let expires_at = time::zod_datetime(expires, false)?;
    let Some(Json::String(user_id)) = v.get("userId") else {
        return None;
    };
    let tier = match v.get("tier") {
        Some(Json::String(t)) => t.clone(),
        _ => "none".to_owned(),
    };
    let iat = match v.get("iat") {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a positive whole number below 2^53, checked above"
        )]
        Some(Json::Number(n)) => Some(*n as i64),
        _ => None,
    };
    Some((
        Principal {
            user_id: user_id.clone(),
            scopes: scopes.into_iter().map(str::to_owned).collect(),
            tier,
            mfa: matches!(v.get("mfa"), Some(Json::Bool(true))),
            kid: match v.get("kid") {
                Some(Json::String(k)) => Some(k.clone()),
                _ => None,
            },
            sub_account: match v.get("sub_account") {
                Some(Json::String(k)) => Some(k.clone()),
                _ => None,
            },
            sid: match v.get("sid") {
                Some(Json::String(k)) => k.clone(),
                _ => String::new(),
            },
            fam: match v.get("fam") {
                Some(Json::String(k)) => Some(k.clone()),
                _ => None,
            },
            dev: match v.get("dev") {
                Some(Json::String(k)) => Some(k.clone()),
                _ => None,
            },
        },
        expires_at,
        iat,
    ))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub max_lifetime_seconds: i64,
    pub clock_skew_seconds: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdgeKey {
    pub public_key: [u8; 32],
    pub limits: Limits,
}

impl EdgeKey {
    pub fn from_env(
        service: &str,
        public_key: &str,
        max_lifetime_seconds: Option<i64>,
        clock_skew_seconds: Option<i64>,
    ) -> Result<EdgeKey, String> {
        let Some(key) = crate::s2s::canonical_key(public_key) else {
            return Err(format!(
                "{service}: EDGE_PRINCIPAL_PUBLIC_KEY must be a raw 32-byte Ed25519 public key, base64url."
            ));
        };
        let (Some(max), Some(skew)) = (max_lifetime_seconds, clock_skew_seconds) else {
            return Err(format!(
                "{service}: Forwarded-principal maxLifetimeSeconds and clockSkewSeconds are required configuration and have no default."
            ));
        };
        if max <= 0 || skew <= 0 {
            return Err(format!(
                "{service}: Forwarded-principal maxLifetimeSeconds and clockSkewSeconds must be positive integers (seconds)."
            ));
        }
        Ok(EdgeKey {
            public_key: key,
            limits: Limits {
                max_lifetime_seconds: max,
                clock_skew_seconds: skew,
            },
        })
    }
}

fn ed25519_matches(raw: &str, signature: &str, key: &[u8; 32], region: &str) -> bool {
    use base64::Engine as _;
    let Some(body) = signature.strip_prefix("ed25519:") else {
        return false;
    };
    if body.len() != 86
        || !body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return false;
    }
    let Ok(sig) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body) else {
        return false;
    };
    let Ok(sig) = ed25519_dalek::Signature::from_slice(&sig) else {
        return false;
    };
    let Ok(vk) = ed25519_dalek::VerifyingKey::from_bytes(key) else {
        return false;
    };
    vk.verify_strict(
        format!("intafaced-principal-v2\n{raw}\nregion={region}").as_bytes(),
        &sig,
    )
    .is_ok()
}

pub fn verify(
    raw: Option<&str>,
    signature: Option<&str>,
    secret: &str,
    now: Instant,
    region: &str,
) -> Option<Principal> {
    verify_with(raw, signature, secret, None, now, region)
}

pub fn verify_with(
    raw: Option<&str>,
    signature: Option<&str>,
    secret: &str,
    edge_key: Option<&EdgeKey>,
    now: Instant,
    region: &str,
) -> Option<Principal> {
    verify_with_opt(raw, signature, Some(secret), edge_key, now, region)
}

/// `verifyForwardedPrincipal` with an optional shared secret and optional edge public key.
/// With `secret: None` only `ed25519:` principals signed by `edge_key` are accepted.
pub fn verify_with_opt(
    raw: Option<&str>,
    signature: Option<&str>,
    secret: Option<&str>,
    edge_key: Option<&EdgeKey>,
    now: Instant,
    region: &str,
) -> Option<Principal> {
    let signature = signature.filter(|s| !s.is_empty())?;
    verify_reason(raw, Some(signature), secret, edge_key, now, region).ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rejected {
    Absent,
    BadSignature,
    Malformed,
    Expired,
}

impl Rejected {
    pub fn word(self) -> Option<&'static str> {
        match self {
            Rejected::Absent => None,
            Rejected::BadSignature => Some("bad-signature"),
            Rejected::Malformed => Some("malformed"),
            Rejected::Expired => Some("expired"),
        }
    }
}

pub fn verify_reason(
    raw: Option<&str>,
    signature: Option<&str>,
    secret: Option<&str>,
    edge_key: Option<&EdgeKey>,
    now: Instant,
    region: &str,
) -> Result<Principal, Rejected> {
    let raw = raw.filter(|r| !r.is_empty()).ok_or(Rejected::Absent)?;
    let signature = signature
        .filter(|s| !s.is_empty())
        .ok_or(Rejected::BadSignature)?;
    let asymmetric = signature.starts_with("ed25519:");
    if asymmetric {
        let key = edge_key.ok_or(Rejected::BadSignature)?;
        if !ed25519_matches(raw, signature, &key.public_key, region) {
            return Err(Rejected::BadSignature);
        }
    } else if !secret.is_some_and(|s| signature_matches(raw, signature, s, region)) {
        return Err(Rejected::BadSignature);
    }
    let parsed = json::parse(raw).map_err(|_| Rejected::Malformed)?;
    let (principal, expires_at, iat) = parse_principal(&parsed).ok_or(Rejected::Malformed)?;
    if expires_at <= now {
        return Err(Rejected::Expired);
    }
    if let (true, Some(key)) = (asymmetric, edge_key) {
        let iat_ms = iat
            .and_then(|i| i.checked_mul(1000))
            .ok_or(Rejected::Malformed)?;
        if iat_ms
            > now
                .0
                .saturating_add(key.limits.clock_skew_seconds.saturating_mul(1000))
        {
            return Err(Rejected::Malformed);
        }
        if expires_at.0.saturating_sub(iat_ms)
            > key.limits.max_lifetime_seconds.saturating_mul(1000)
        {
            return Err(Rejected::Expired);
        }
    }
    Ok(principal)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "a-tax-wire-replay-edge-secret-long-enough";
    const RAW: &str = r#"{"sub":"11111111-1111-4111-8111-111111111111","scopes":["tax:read"],"tier":"none","mfa":false,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2099-01-01T00:00:00.000Z"}"#;

    #[test]
    fn believes_only_a_signed_unexpired_principal_for_its_region() {
        let now = Instant(1_795_046_400_000);
        let sig = sign(RAW, SECRET, "DE").unwrap();
        assert!(verify(Some(RAW), Some(&sig), SECRET, now, "DE").is_some());
        assert!(
            verify(Some(RAW), Some(&sig), SECRET, now, "US").is_none(),
            "the region is signed"
        );
        assert!(
            verify(Some(RAW), Some(&sig.to_uppercase()), SECRET, now, "DE").is_none(),
            "lower-case hex only"
        );
        assert!(
            verify(
                Some(RAW),
                Some(&sig),
                "another-secret-that-is-long-enough-x",
                now,
                "DE"
            )
            .is_none()
        );
        assert!(
            verify(
                Some(RAW),
                Some(&sig),
                SECRET,
                Instant(4_070_908_800_000),
                "DE"
            )
            .is_none(),
            "expired"
        );
        let null_tier = RAW.replace(r#""tier":"none""#, r#""tier":null"#);
        let sig2 = sign(&null_tier, SECRET, "DE").unwrap();
        assert!(
            verify(Some(&null_tier), Some(&sig2), SECRET, now, "DE").is_none(),
            "a null field is not absent"
        );
    }

    // Catches: a Rust receiver holding only the edge public key accepting a shared-secret principal with no issue time; the signature check is runtime, no type separates the two forms
    #[test]
    fn public_key_only_receiver_refuses_bare_hex_hmac_with_no_iat() {
        let now = Instant(1_795_046_400_000);
        let sig = sign(RAW, SECRET, "DE").unwrap();
        let key = EdgeKey {
            public_key: [7u8; 32],
            limits: Limits {
                max_lifetime_seconds: 30,
                clock_skew_seconds: 5,
            },
        };
        assert_eq!(
            verify_reason(Some(RAW), Some(&sig), None, Some(&key), now, "DE"),
            Err(Rejected::BadSignature)
        );
        assert!(verify_with_opt(Some(RAW), Some(&sig), None, Some(&key), now, "DE").is_none());
    }

    // Catches: ed25519_matches accepting a wrong edge key, missing public key, or over-long principal lifetime; runtime crypto/expiry check missed by types and HMAC-only tests.
    #[test]
    fn ed25519_principal_checks_key_and_lifetime_limits() {
        let secret = "placeholder-edge-principal-secret-32-chars";
        let now = Instant(1_795_046_400_000);
        let pub_key = "A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg";
        let uid = "11111111-1111-4111-8111-111111111111";
        let raw_2m = r#"{"sub":"11111111-1111-4111-8111-111111111111","scopes":["trade:read"],"tier":"basic","mfa":false,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2026-11-19T00:02:00.000Z","iat":1795046400}"#;
        let raw_5m = r#"{"sub":"11111111-1111-4111-8111-111111111111","scopes":["trade:read"],"tier":"basic","mfa":false,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2026-11-19T00:05:00.000Z","iat":1795046400}"#;
        let raw_hmac = r#"{"sub":"11111111-1111-4111-8111-111111111111","scopes":["trade:read"],"tier":"basic","mfa":false,"sid":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","expiresAt":"2026-11-19T00:10:00.000Z"}"#;
        let valid_sig = "ed25519:gzSx-qH4jmd8NStWM53kDoKJhbWRox1VJYJAnp2siwhn7IhiJ0P9RibwWHLu7Lq_Fmp0UsQfFOii4uis8cs2Ag";
        let other_key_sig = "ed25519:_8GXEPF2SZA-oUFh0HRvCAwvZ8HkMdtPnU0lGE93YZjpEMsFuRUQKEzutjVp0fC3XgCYe_J6vQc9pGyIlK_1Bw";
        let over_lifetime_sig = "ed25519:CqdhvHuTZ5vpWhTMCDWSAXIKEVc-BwKf_QcYcSv_71THe4YJtwzec4vYO2gI9g2flYJ66_8-T5XDKYAFkZupAg";
        let hmac_sig = "c74d56267c196ef5c2b6bd2dacb936967ea5f1d05c8a5706020d8a13be158ce5";
        let key = EdgeKey::from_env("svc-tax", pub_key, Some(120), Some(10)).unwrap();

        let cases = [
            (
                "right key and limits",
                Some(&key),
                raw_2m,
                valid_sig,
                Some(uid),
            ),
            ("public key unset", None, raw_2m, valid_sig, None),
            ("another key", Some(&key), raw_2m, other_key_sig, None),
            (
                "lifetime over max",
                Some(&key),
                raw_5m,
                over_lifetime_sig,
                None,
            ),
            (
                "shared-secret form",
                Some(&key),
                raw_hmac,
                hmac_sig,
                Some(uid),
            ),
        ];
        for (name, k, raw, sig, want) in cases {
            let got = verify_with(Some(raw), Some(sig), secret, k, now, "DE").map(|p| p.user_id);
            assert_eq!(got.as_deref(), want, "{name}");
        }
    }
}
