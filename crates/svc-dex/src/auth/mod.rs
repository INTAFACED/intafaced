//! The wallet-signed order session (`auth/order-session.ts`, `auth/settings.ts`, `auth/router.ts`; D-limit-dca-01,
//! ENGINE SIG-1..SIG-3). `challenge` seals an EIP-712 `OrderSession` with an HMAC of the owner's secret and stores
//! nothing; `verify` checks the seal, the expiry and the signer, spends the nonce once, then issues an access and a
//! refresh token carrying one session id. The secret, both lifetimes and the cap schedule have no default: blank refuses
//! by name. Externally owned wallets only.

pub mod store;

use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use service_kit::json::{self, Json};
use service_kit::money::js_trim;
use service_kit::time::Instant;
use sha2::Sha256;

use crate::error::Refusal;
use crate::order::signature::{OrderSession, checksum, order_session_digest, recover};
use store::Store;

pub const CHALLENGE_TTL_MS: i64 = 5 * 60 * 1000;
pub const SECRET_MIN: usize = 32;
pub const SCOPE: &str = "Place, change and cancel orders from this wallet\u{2019}s order vault, within the cap below. It moves no funds and grants nothing on chain.";
pub const DOMAIN_NAME: &str = "INTAFACED order session";

/// One row of the cap schedule (`DexOrderCap`), as the wire carries it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cap {
    pub token: String,
    pub symbol: String,
    pub max: String,
}

impl Cap {
    fn json(&self) -> Json {
        Json::obj([
            ("token", Json::str(&self.token)),
            ("symbol", Json::str(&self.symbol)),
            ("max", Json::str(&self.max)),
        ])
    }
}

/// `OrderSessionSetting`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Setting {
    pub secret: Option<String>,
    pub access_ttl_s: Option<i64>,
    pub refresh_ttl_s: Option<i64>,
    pub cap: Option<Vec<Cap>>,
}

fn is_decimal(s: &str) -> bool {
    let (int, frac) = s.split_once('.').map_or((s, None), |(a, b)| (a, Some(b)));
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    digits(int) && frac.is_none_or(digits)
}

fn is_address(s: &str) -> bool {
    s.len() == 42 && s.starts_with("0x") && s.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
}

/// `dexOrderCapSchema.parse(row)`.
fn cap_row(v: &Json) -> Option<Cap> {
    let text = |k: &str| match v.get(k) {
        Some(Json::String(s)) => Some(s.clone()),
        _ => None,
    };
    let Json::Object(_) = v else { return None };
    let (token, symbol, max) = (text("token")?, text("symbol")?, text("max")?);
    (is_address(&token) && !symbol.is_empty() && is_decimal(&max)).then_some(Cap {
        token,
        symbol,
        max,
    })
}

/// `parseCapSchedule`.
pub fn parse_cap_schedule(raw: &str) -> Result<Vec<Cap>, String> {
    let parsed = json::parse(raw).map_err(|_| "DEX_ORDER_CAP_SCHEDULE is not JSON".to_owned())?;
    let rows = match parsed {
        Json::Array(rows) if !rows.is_empty() => rows,
        _ => return Err("DEX_ORDER_CAP_SCHEDULE must be a non-empty JSON array".to_owned()),
    };
    let mut out: Vec<Cap> = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        let mut cap = cap_row(row).ok_or_else(|| {
            format!(
                "DEX_ORDER_CAP_SCHEDULE[{i}] must be {{ token, symbol, max }} with a decimal max"
            )
        })?;
        cap.token = cap.token.to_lowercase();
        if out.iter().any(|c| c.token == cap.token) {
            return Err(format!("DEX_ORDER_CAP_SCHEDULE names {} twice", cap.token));
        }
        out.push(cap);
    }
    Ok(out)
}

/// `dexAuthTtlField`'s parse.
pub fn parse_ttl(raw: &str, name: &str) -> Result<i64, String> {
    let t = js_trim(raw);
    if t.is_empty() || !t.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("{name} must be a whole number of seconds"));
    }
    // A number past i64 is past the boot bound below as well.
    Ok(t.parse::<i64>().unwrap_or(i64::MAX))
}

/// `checkOrderSessionSetting`: a short secret, a TEST secret outside raw `APP_ENV` dev or test, or a lifetime outside
/// 60 s..30 days refuses to boot.
pub fn check_setting(setting: Setting, raw_app_env: Option<&str>) -> Result<Setting, String> {
    let secret = setting
        .secret
        .as_deref()
        .map(|s| js_trim(s).to_owned())
        .filter(|s| !s.is_empty());
    if let Some(s) = &secret {
        if s.encode_utf16().count() < SECRET_MIN {
            return Err(format!(
                "DEX_AUTH_SECRET must be at least {SECRET_MIN} characters. Refusing to boot."
            ));
        }
        let test = s.get(..4).is_some_and(|p| p.eq_ignore_ascii_case("test"));
        if test && !matches!(raw_app_env, Some("dev" | "test")) {
            return Err(format!(
                "DEX_AUTH_SECRET is a TEST secret but APP_ENV={} is not dev or test. Refusing to boot.",
                raw_app_env.unwrap_or("(unset)")
            ));
        }
    }
    for (name, ttl) in [
        ("DEX_AUTH_ACCESS_TTL_SECONDS", setting.access_ttl_s),
        ("DEX_AUTH_REFRESH_TTL_SECONDS", setting.refresh_ttl_s),
    ] {
        if ttl.is_some_and(|t| !(60..=30 * 86_400).contains(&t)) {
            return Err(format!(
                "{name} must be a whole number of seconds from 60 to 2592000. Refusing to boot."
            ));
        }
    }
    Ok(Setting { secret, ..setting })
}

fn status(code: &str) -> &'static str {
    match code {
        "dex.auth.unauthenticated" | "dex.auth.signature_not_owner" => "UNAUTHORIZED",
        "dex.auth.forbidden" => "FORBIDDEN",
        "dex.auth.challenge_replayed" => "CONFLICT",
        "dex.auth.challenge_invalid" => "BAD_REQUEST",
        _ => "PRECONDITION_FAILED",
    }
}

fn refuse<T>(code: &str, message: &str) -> Result<T, Refusal> {
    Err(Refusal::new(status(code), code, message))
}

struct Ready<'a> {
    secret: &'a str,
    access_ttl_s: i64,
    refresh_ttl_s: i64,
    cap: &'a [Cap],
}

fn ready(s: &Setting) -> Result<Ready<'_>, Refusal> {
    let Some(secret) = s.secret.as_deref().filter(|v| !v.is_empty()) else {
        return refuse(
            "dex.auth.session_unset",
            "Order sessions are not configured (secret unset), so no order can be placed.",
        );
    };
    let (Some(access_ttl_s), Some(refresh_ttl_s)) = (s.access_ttl_s, s.refresh_ttl_s) else {
        return refuse(
            "dex.auth.lifetime_unset",
            "The order session lifetime is not published, so no session is written.",
        );
    };
    let Some(cap) = s.cap.as_deref().filter(|c| !c.is_empty()) else {
        return refuse(
            "dex.order.cap_unset",
            "The order cap schedule is not published, so no session is written.",
        );
    };
    Ok(Ready {
        secret,
        access_ttl_s,
        refresh_ttl_s,
        cap,
    })
}

type HmacSha256 = Hmac<Sha256>;

fn hmac(key: &[u8], data: &[u8]) -> [u8; 32] {
    // HMAC takes a key of any length, so the error arm is never taken.
    match HmacSha256::new_from_slice(key) {
        Ok(mut m) => {
            m.update(data);
            m.finalize().into_bytes().into()
        }
        Err(_) => [0; 32],
    }
}

/// One key per purpose, so a challenge is never a token and an access token is never a refresh token.
fn key(secret: &str, purpose: &str) -> [u8; 32] {
    hmac(
        secret.as_bytes(),
        format!("intafaced.dex.order-{purpose}.v1").as_bytes(),
    )
}

fn seal(secret: &str, purpose: &str, payload: &Json) -> String {
    let body = URL_SAFE_NO_PAD.encode(payload.compact());
    let mac = URL_SAFE_NO_PAD.encode(hmac(&key(secret, purpose), body.as_bytes()));
    format!("v1.{body}.{mac}")
}

/// Node's lenient base64url read: both alphabets, whitespace skipped, stopping at `=` or any other character.
fn node_b64(text: &str) -> Vec<u8> {
    let mut bits: u32 = 0;
    let mut n = 0u32;
    let mut out = Vec::new();
    for c in text.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b' ' | b'\t' | b'\n' | b'\r' => continue,
            _ => break,
        };
        bits = (bits << 6) | u32::from(v);
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push(u8::try_from((bits >> n) & 0xff).unwrap_or(0));
        }
    }
    out
}

/// The payload when the seal checks out, else `None`. Never fails on caller input.
fn unseal(secret: &str, purpose: &str, token: &str) -> Option<Vec<(String, Json)>> {
    let parts: Vec<&str> = token.split('.').collect();
    let [v, body, mac] = parts.as_slice() else {
        return None;
    };
    if *v != "v1" {
        return None;
    }
    let expected = hmac(&key(secret, purpose), body.as_bytes());
    let given = node_b64(mac);
    // Constant time over equal lengths.
    if given.len() != expected.len()
        || given
            .iter()
            .zip(expected)
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            != 0
    {
        return None;
    }
    let text = String::from_utf8_lossy(&node_b64(body)).into_owned();
    match json::parse(&text).ok()? {
        Json::Object(f) => Some(f),
        _ => None,
    }
}

fn field<'a>(f: &'a [(String, Json)], k: &str) -> Option<&'a Json> {
    f.iter().find(|(key, _)| key == k).map(|(_, v)| v)
}

fn num(f: &[(String, Json)], k: &str) -> Option<f64> {
    match field(f, k) {
        Some(Json::Number(n)) => Some(*n),
        _ => None,
    }
}

fn text<'a>(f: &'a [(String, Json)], k: &str) -> Option<&'a str> {
    match field(f, k) {
        Some(Json::String(s)) => Some(s),
        _ => None,
    }
}

fn iso(ms: i64) -> String {
    Instant(ms).iso()
}

/// A sealed millisecond count: written by this service, so integral.
fn whole(n: f64) -> Option<i64> {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "checked integral and inside the safe range"
    )]
    ((-9_007_199_254_740_991.0..=9_007_199_254_740_991.0).contains(&n) && n.fract() == 0.0)
        .then_some(n as i64)
}

#[expect(clippy::cast_precision_loss, reason = "a safe integer, exact in f64")]
fn f(n: i64) -> f64 {
    n as f64
}

fn random_hex(bytes: usize) -> Result<String, Refusal> {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).map_err(|e| Refusal::internal(e.to_string()))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The words a wallet shows for the cap (`capWords`).
pub fn cap_words(cap: &[Json]) -> String {
    let word = |row: &Json, k: &str| match row.get(k) {
        Some(Json::String(s)) => s.clone(),
        Some(other) => other.compact(),
        None => "undefined".to_owned(),
    };
    cap.iter()
        .map(|r| format!("{} {} open at once", word(r, "max"), word(r, "symbol")))
        .collect::<Vec<_>>()
        .join("; ")
}

/// The sealed fields of a challenge (`ChallengeFields`).
struct Fields {
    wallet: String,
    chain_id: f64,
    nonce: String,
    session_expires_at: i64,
    cap: Vec<Json>,
}

/// `orderSessionTypedData`.
fn typed_data(fl: &Fields) -> Json {
    let pair = |n: &str, t: &str| Json::obj([("name", Json::str(n)), ("type", Json::str(t))]);
    Json::obj([
        (
            "types",
            Json::obj([
                (
                    "EIP712Domain",
                    Json::Array(vec![
                        pair("name", "string"),
                        pair("version", "string"),
                        pair("chainId", "uint256"),
                    ]),
                ),
                (
                    "OrderSession",
                    Json::Array(vec![
                        pair("wallet", "address"),
                        pair("scope", "string"),
                        pair("cap", "string"),
                        pair("expiresAt", "uint256"),
                        pair("nonce", "bytes32"),
                    ]),
                ),
            ]),
        ),
        ("primaryType", Json::str("OrderSession")),
        (
            "domain",
            Json::obj([
                ("name", Json::str(DOMAIN_NAME)),
                ("version", Json::str("1")),
                ("chainId", Json::Number(fl.chain_id)),
            ]),
        ),
        (
            "message",
            Json::obj([
                ("wallet", Json::str(&fl.wallet)),
                ("scope", Json::str(SCOPE)),
                ("cap", Json::str(cap_words(&fl.cap))),
                (
                    "expiresAt",
                    Json::str(fl.session_expires_at.div_euclid(1000).to_string()),
                ),
                ("nonce", Json::str(&fl.nonce)),
            ]),
        ),
    ])
}

/// The digest the wallet signed, or `None` where viem would throw.
fn digest(fl: &Fields) -> Option<[u8; 32]> {
    let chain_id = whole(fl.chain_id).filter(|c| *c >= 0)?;
    let expires_at_s = fl.session_expires_at.div_euclid(1000);
    if expires_at_s < 0 {
        return None;
    }
    order_session_digest(
        DOMAIN_NAME,
        &OrderSession {
            chain_id,
            wallet: &fl.wallet,
            scope: SCOPE,
            cap: &cap_words(&fl.cap),
            expires_at_s,
            nonce: &fl.nonce,
        },
    )
}

/// The checked caps of an issued session, in the output schema's shape; `None` fails output validation.
fn caps_out(cap: &[Json]) -> Option<Json> {
    cap.iter()
        .map(|r| cap_row(r).map(|c| c.json()))
        .collect::<Option<Vec<_>>>()
        .map(Json::Array)
}

/// `OrderSessions`.
pub struct Sessions {
    setting: Setting,
    store: Mutex<Box<dyn Store>>,
}

/// What a read token speaks for.
struct Read {
    wallet: String,
    sid: String,
    exp: i64,
    end: i64,
    jti: String,
    cap: Vec<Json>,
}

fn output_failed() -> Refusal {
    Refusal::internal("Output validation failed")
}

impl Sessions {
    pub fn new(setting: Setting, store: Box<dyn Store>) -> Sessions {
        Sessions {
            setting,
            store: Mutex::new(store),
        }
    }

    fn store(&self) -> Result<std::sync::MutexGuard<'_, Box<dyn Store>>, Refusal> {
        self.store
            .lock()
            .map_err(|_| Refusal::internal("the session store lock is poisoned"))
    }

    /// `challenge`.
    pub fn challenge(&self, address: &str, chain_id: i64, now: Instant) -> Result<Json, Refusal> {
        let s = ready(&self.setting)?;
        let at = now.0;
        let wallet = checksum(address).ok_or_else(output_failed)?;
        let caps: Vec<Json> = s.cap.iter().map(Cap::json).collect();
        let fl = Fields {
            wallet,
            chain_id: f(chain_id),
            nonce: format!("0x{}", random_hex(32)?),
            session_expires_at: at.saturating_add(s.access_ttl_s.saturating_mul(1000)),
            cap: caps.clone(),
        };
        let challenge_expires_at = at.saturating_add(CHALLENGE_TTL_MS);
        let challenge = seal(
            s.secret,
            "challenge",
            &Json::obj([
                ("w", Json::str(&fl.wallet)),
                ("c", Json::Number(fl.chain_id)),
                ("n", Json::str(&fl.nonce)),
                ("s", Json::int(fl.session_expires_at)),
                ("e", Json::int(challenge_expires_at)),
                ("k", Json::Array(caps.clone())),
            ]),
        );
        Ok(Json::obj([
            ("challenge", Json::str(challenge)),
            ("typedData", typed_data(&fl)),
            ("scope", Json::str(SCOPE)),
            ("sessionExpiresAt", Json::str(iso(fl.session_expires_at))),
            ("cap", Json::Array(caps)),
            ("challengeExpiresAt", Json::str(iso(challenge_expires_at))),
        ]))
    }

    /// `verify`.
    pub fn verify(&self, challenge: &str, signature: &str, now: Instant) -> Result<Json, Refusal> {
        let s = ready(&self.setting)?;
        let raw = unseal(s.secret, "challenge", challenge);
        let at = now.0;
        let parsed = raw.as_ref().and_then(|r| {
            let k = match field(r, "k") {
                Some(Json::Array(k)) => k.clone(),
                _ => return None,
            };
            Some((
                text(r, "w")?,
                num(r, "c")?,
                text(r, "n")?,
                whole(num(r, "s")?)?,
                whole(num(r, "e")?)?,
                k,
            ))
        });
        let Some((w, c, n, sx, e, k)) = parsed else {
            return refuse(
                "dex.auth.challenge_invalid",
                "This challenge was not written by this service.",
            );
        };
        if e <= at {
            return refuse(
                "dex.auth.challenge_invalid",
                "This challenge has expired. Ask for a new one.",
            );
        }
        let Some(wallet) = checksum(w) else {
            return Err(Refusal::internal(format!("Address \"{w}\" is invalid.")));
        };
        let fl = Fields {
            wallet,
            chain_id: c,
            nonce: n.to_owned(),
            session_expires_at: sx,
            cap: k,
        };
        let not_owner = || {
            refuse(
                "dex.auth.signature_not_owner",
                "The signature does not recover to this wallet.",
            )
        };
        let Some(d) = digest(&fl) else {
            return not_owner();
        };
        let Some(recovered) = recover(&d, signature) else {
            return not_owner();
        };
        if recovered != fl.wallet.to_lowercase() {
            return not_owner();
        }
        if !self
            .store()?
            .spend_nonce(&fl.nonce, e)
            .map_err(Refusal::internal)?
        {
            return refuse(
                "dex.auth.challenge_replayed",
                "This signed challenge was already used. Sign a new order session.",
            );
        }
        let sid = format!(
            "{}{}",
            fl.nonce.get(2..18).unwrap_or_default(),
            random_hex(8)?
        );
        self.issue(&s, &fl.wallet, &sid, &fl.cap, at, sx)
    }

    /// `refresh`.
    pub fn refresh(&self, refresh_token: &str, now: Instant) -> Result<Json, Refusal> {
        let s = ready(&self.setting)?;
        let p = self.read(&s, "refresh", refresh_token, now)?;
        if !self
            .store()?
            .spend_nonce(&format!("refresh:{}", p.jti), p.exp)
            .map_err(Refusal::internal)?
        {
            return refuse(
                "dex.auth.unauthenticated",
                "This refresh token was already used. Sign a new order session.",
            );
        }
        self.issue(&s, &p.wallet, &p.sid, &p.cap, now.0, p.end)
    }

    /// `logout`: one session's access and refresh tokens both stop.
    pub fn logout(&self, access_token: &str, now: Instant) -> Result<Json, Refusal> {
        let s = ready(&self.setting)?;
        let p = self.read(&s, "access", access_token, now)?;
        let until = p.exp.saturating_add(s.refresh_ttl_s.saturating_mul(1000));
        self.store()?
            .revoke_session(&p.sid, until)
            .map_err(Refusal::internal)?;
        revoked(&p.wallet)
    }

    /// `logoutAll`: every session this wallet opened so far.
    pub fn logout_all(&self, access_token: &str, now: Instant) -> Result<Json, Refusal> {
        let s = ready(&self.setting)?;
        let p = self.read(&s, "access", access_token, now)?;
        self.store()?
            .revoke_wallet_before(&p.wallet, now.0)
            .map_err(Refusal::internal)?;
        revoked(&p.wallet)
    }

    fn issue(
        &self,
        s: &Ready<'_>,
        wallet: &str,
        sid: &str,
        cap: &[Json],
        at: i64,
        end: i64,
    ) -> Result<Json, Refusal> {
        let access_exp = at
            .saturating_add(s.access_ttl_s.saturating_mul(1000))
            .min(end);
        let refresh_exp = at
            .saturating_add(s.refresh_ttl_s.saturating_mul(1000))
            .min(end);
        let base = |exp: i64| {
            vec![
                ("w".to_owned(), Json::str(wallet)),
                ("sid".to_owned(), Json::str(sid)),
                ("k".to_owned(), Json::Array(cap.to_vec())),
                ("iat".to_owned(), Json::int(at)),
                ("end".to_owned(), Json::int(end)),
                ("exp".to_owned(), Json::int(exp)),
            ]
        };
        let access = seal(s.secret, "access", &Json::Object(base(access_exp)));
        let mut refresh = base(refresh_exp);
        refresh.push(("jti".to_owned(), Json::str(random_hex(12)?)));
        let refresh = seal(s.secret, "refresh", &Json::Object(refresh));
        if !is_address(wallet) {
            return Err(output_failed());
        }
        let caps = caps_out(cap).ok_or_else(output_failed)?;
        Ok(Json::obj([
            ("wallet", Json::str(wallet)),
            ("accessToken", Json::str(access)),
            ("accessExpiresAt", Json::str(iso(access_exp))),
            ("refreshToken", Json::str(refresh)),
            ("refreshExpiresAt", Json::str(iso(refresh_exp))),
            ("scope", Json::str(SCOPE)),
            ("cap", caps),
        ]))
    }

    fn read(
        &self,
        s: &Ready<'_>,
        purpose: &str,
        token: &str,
        now: Instant,
    ) -> Result<Read, Refusal> {
        let raw = unseal(s.secret, purpose, token);
        let at = now.0;
        let parsed = raw.as_ref().and_then(|r| {
            let k = match field(r, "k") {
                Some(Json::Array(k)) => k.clone(),
                _ => return None,
            };
            let ms = |key: &str| num(r, key).and_then(whole);
            Some((
                text(r, "w")?,
                text(r, "sid")?,
                ms("exp")?,
                num(r, "iat")?,
                ms("end")?,
                k,
                text(r, "jti"),
            ))
        });
        let Some((w, sid, exp, iat, end, k, jti)) = parsed else {
            return refuse(
                "dex.auth.unauthenticated",
                "This order session token is not valid. Sign a new order session.",
            );
        };
        if exp <= at {
            return refuse(
                "dex.auth.unauthenticated",
                "This order session has ended. Sign a new one.",
            );
        }
        if self.store()?.revoked(sid, w, iat) {
            return refuse(
                "dex.auth.unauthenticated",
                "This order session was signed out.",
            );
        }
        Ok(Read {
            wallet: w.to_owned(),
            sid: sid.to_owned(),
            exp,
            end,
            jti: jti.unwrap_or_default().to_owned(),
            cap: k,
        })
    }
}

fn revoked(wallet: &str) -> Result<Json, Refusal> {
    if !is_address(wallet) {
        return Err(output_failed());
    }
    Ok(Json::obj([
        ("revoked", Json::Bool(true)),
        ("wallet", Json::str(wallet)),
    ]))
}
