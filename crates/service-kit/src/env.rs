use std::collections::BTreeMap;

use crate::money::js_trim;
use crate::s2s::js_length;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvError {
    pub message: String,
    pub issues: Vec<String>,
}

pub fn js_number(text: &str) -> Option<f64> {
    let t = js_trim(text);
    if t.is_empty() {
        return Some(0.0);
    }
    let radix = |p: &str, r: u32| {
        t.get(2..)
            .filter(|_| t.len() > 2 && t.get(..2).is_some_and(|x| x.eq_ignore_ascii_case(p)))
            .map(|digits| {
                digits.chars().try_fold(0.0_f64, |acc, c| {
                    #[expect(
                        clippy::float_arithmetic,
                        reason = "Number('0x..') is a float in JavaScript too"
                    )]
                    c.to_digit(r).map(|d| acc * f64::from(r) + f64::from(d))
                })
            })
    };
    for (p, r) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if let Some(v) = radix(p, r) {
            return v;
        }
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    if body == "Infinity" {
        return Some(if t.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        });
    }
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(i) => (body.get(..i)?, Some(body.get(i + 1..)?)),
        None => (body, None),
    };
    let (whole, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(frac) || (whole.is_empty() && frac.is_empty()) {
        return None;
    }
    if let Some(e) = exponent {
        let e = e.strip_prefix(['+', '-']).unwrap_or(e);
        if e.is_empty() || !digits(e) {
            return None;
        }
    }
    t.parse::<f64>().ok()
}

pub type Check<T> = Result<T, String>;

const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

pub fn coerce_int(raw: &str, min: Option<(i64, bool)>, max: Option<i64>) -> Check<i64> {
    let n = js_number(raw).ok_or("Invalid input: expected number, received NaN")?;
    if !n.is_finite() || n.fract() != 0.0 || n.abs() > MAX_SAFE {
        return Err("Invalid input: expected int, received number".to_owned());
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a safe integer, checked above"
    )]
    let v = n as i64;
    if let Some((lo, exclusive)) = min {
        if exclusive && v <= lo {
            return Err(format!("Too small: expected number to be >{lo}"));
        }
        if !exclusive && v < lo {
            return Err(format!("Too small: expected number to be >={lo}"));
        }
    }
    if let Some(hi) = max.filter(|hi| v > *hi) {
        return Err(format!("Too big: expected number to be <={hi}"));
    }
    Ok(v)
}

pub fn one_of(raw: &str, options: &[&str]) -> Check<String> {
    if options.contains(&raw) {
        Ok(raw.to_owned())
    } else {
        Err(format!(
            "Invalid option: expected one of {}",
            options
                .iter()
                .map(|o| format!("\"{o}\""))
                .collect::<Vec<_>>()
                .join("|")
        ))
    }
}

pub fn min_len(raw: &str, min: usize) -> Check<String> {
    if js_length(raw) < min {
        Err(format!(
            "Too small: expected string to have >={min} characters"
        ))
    } else {
        Ok(raw.to_owned())
    }
}

fn is_url(raw: &str) -> bool {
    url::Url::parse(raw).is_ok()
}

pub fn url_field(raw: &str) -> Check<String> {
    let trimmed = js_trim(raw);
    if is_url(trimmed) {
        Ok(trimmed.replace(['\t', '\n', '\r'], ""))
    } else {
        Err("Invalid URL".to_owned())
    }
}

pub const REQUIRED_STRING: &str = "Invalid input: expected string, received undefined";

pub fn truthy(raw: &str) -> bool {
    ["1", "true", "yes", "on"].contains(&raw.to_lowercase().as_str())
}

pub struct Fields<'a> {
    source: &'a BTreeMap<String, String>,
    pub issues: Vec<String>,
}

impl<'a> Fields<'a> {
    pub fn new(source: &'a BTreeMap<String, String>) -> Fields<'a> {
        Fields {
            source,
            issues: Vec::new(),
        }
    }

    pub fn get(&self, key: &str) -> Option<&'a str> {
        self.source.get(key).map(String::as_str)
    }

    pub fn blank(&self, key: &str) -> Option<&'a str> {
        self.get(key).filter(|s| !js_trim(s).is_empty())
    }

    pub fn field<T>(&mut self, name: &str, value: Check<T>, default: T) -> T {
        match value {
            Ok(v) => v,
            Err(m) => {
                self.issues.push(format!("{name}: {m}"));
                default
            }
        }
    }

    pub fn finish(self) -> Result<(), EnvError> {
        if self.issues.is_empty() {
            return Ok(());
        }
        Err(EnvError {
            message: format!(
                "Invalid environment for {}:\n  - {}",
                self.get("SERVICE_NAME").unwrap_or("process"),
                self.issues.join("\n  - ")
            ),
            issues: self.issues,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceName {
    Base,
    Own(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaseEnv {
    pub node_env: String,
    pub app_env: String,
    pub log_level: String,
    pub service_name: String,
    pub launch_drop: String,
}

const BETA_SHORTCUT_PREFIX: &str = "INTAFACED_BETA_SHORTCUT_";
const BETA_CONFIRM_ENV: &str = "INTAFACED_BETA_SHORTCUT_CONFIRM";

/// What the beta doesn't ask because it holds TEST money only stops every other start, by its name
/// (`packages/config/src/beta-shortcuts.ts` holds the same rule for the TypeScript services).
fn refuse_beta_shortcuts(f: &mut Fields<'_>) {
    let test_money = match f.get("APP_ENV") {
        Some("dev" | "test") => true,
        Some("staging") => f.get("INTAFACED_BETA_POSTURE") == Some("test-networks"),
        _ => false,
    };
    let source = f.source;
    for (key, value) in source {
        if js_trim(value).is_empty() || !key.to_uppercase().starts_with(BETA_SHORTCUT_PREFIX) {
            continue;
        }
        if !test_money {
            f.issues.push(format!(
                "{key}: config.beta_shortcut_refused: it leaves out a step that real customers take, so it works only on the local test stack and on the beta with test money"
            ));
        } else if key == BETA_CONFIRM_ENV && value != "skip" {
            f.issues.push(format!("{key}: must be exactly skip"));
        }
    }
}

pub fn base(f: &mut Fields<'_>, service_name: ServiceName) -> BaseEnv {
    refuse_beta_shortcuts(f);
    let v = f.get("NODE_ENV").map_or(Ok("development".to_owned()), |v| {
        one_of(v, &["development", "test", "production"])
    });
    let node_env = f.field("NODE_ENV", v, String::new());
    let v = f.get("APP_ENV").map_or(Ok("dev".to_owned()), |v| {
        one_of(v, &["dev", "test", "staging", "prod"])
    });
    let app_env = f.field("APP_ENV", v, String::new());
    let v = f.get("LOG_LEVEL").map_or(Ok("info".to_owned()), |v| {
        one_of(v, &["fatal", "error", "warn", "info", "debug", "trace"])
    });
    let log_level = f.field("LOG_LEVEL", v, String::new());
    let service_name = match service_name {
        ServiceName::Own(default) => f.get("SERVICE_NAME").unwrap_or(default).to_owned(),
        ServiceName::Base => {
            let v = f
                .get("SERVICE_NAME")
                .map_or(Ok("unknown-service".to_owned()), |v| min_len(v, 1));
            f.field("SERVICE_NAME", v, String::new())
        }
    };
    let v = f.get("LAUNCH_DROP").map_or(Ok("0".to_owned()), |v| {
        one_of(v, &["0", "I", "II", "III", "IV", "V"])
    });
    let launch_drop = f.field("LAUNCH_DROP", v, String::new());
    BaseEnv {
        node_env,
        app_env,
        log_level,
        service_name,
        launch_drop,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PostgresEnv {
    pub url: String,
    pub pool_max: i64,
    pub ssl: bool,
}

pub fn postgres(f: &mut Fields<'_>) -> PostgresEnv {
    let v = f
        .get("DATABASE_URL")
        .map_or(Err(REQUIRED_STRING.to_owned()), url_field);
    let url = f.field("DATABASE_URL", v, String::new());
    let v = coerce_int(
        f.blank("DATABASE_POOL_MAX").unwrap_or("NaN"),
        Some((1, false)),
        Some(200),
    );
    let pool_max = f.field("DATABASE_POOL_MAX", v, 0);
    let ssl = f.get("DATABASE_SSL").is_some_and(truthy);
    PostgresEnv { url, pool_max, ssl }
}

pub fn redis(f: &mut Fields<'_>) -> String {
    let v = f
        .get("REDIS_URL")
        .map_or(Ok("redis://localhost:6379".to_owned()), url_field);
    f.field("REDIS_URL", v, String::new())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NatsEnv {
    pub url: String,
    pub stream_prefix: String,
}

pub fn nats(f: &mut Fields<'_>) -> NatsEnv {
    let v = f
        .get("NATS_URL")
        .map_or(Ok("nats://localhost:4222".to_owned()), |v| {
            min_len(js_trim(v), 1)
        });
    let url = f.field("NATS_URL", v, String::new());
    let stream_prefix = f
        .get("NATS_STREAM_PREFIX")
        .unwrap_or("INTAFACED")
        .to_owned();
    NatsEnv { url, stream_prefix }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OtelEnv {
    pub endpoint: String,
    pub enabled: bool,
}

pub fn otel(f: &mut Fields<'_>) -> OtelEnv {
    let v = f
        .get("OTEL_EXPORTER_OTLP_ENDPOINT")
        .map_or(Ok("http://localhost:4318".to_owned()), url_field);
    let endpoint = f.field("OTEL_EXPORTER_OTLP_ENDPOINT", v, String::new());
    let enabled = f.get("OTEL_ENABLED").is_none_or(truthy);
    OtelEnv { endpoint, enabled }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpEnv {
    pub host: String,
    pub port: i64,
}

pub fn http(f: &mut Fields<'_>, default_port: i64) -> HttpEnv {
    let host = f.get("HTTP_HOST").unwrap_or("0.0.0.0").to_owned();
    let v = f
        .get("HTTP_PORT")
        .map_or(Ok(default_port), |v| coerce_int(v, Some((0, true)), None));
    let port = f.field("HTTP_PORT", v, 0);
    HttpEnv { host, port }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdgeEnv {
    pub secret: Option<String>,
    pub public_key: Option<String>,
    pub max_lifetime_seconds: Option<i64>,
    pub clock_skew_seconds: Option<i64>,
}

pub fn edge(f: &mut Fields<'_>) -> EdgeEnv {
    let raw_secret = f.get("EDGE_PRINCIPAL_SECRET");
    let raw_public = f.get("EDGE_PRINCIPAL_PUBLIC_KEY");
    let v = match raw_secret {
        Some(s) => min_len(s, 32).map(Some),
        None if raw_public.is_none() => Err(REQUIRED_STRING.to_owned()),
        None => Ok(None),
    };
    let secret = f.field("EDGE_PRINCIPAL_SECRET", v, None);
    let v = raw_public
        .map(|v| {
            let ok = v.len() == 43
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            if ok {
                Ok(v.to_owned())
            } else {
                Err("must be a raw 32-byte Ed25519 public key, base64url".to_owned())
            }
        })
        .transpose();
    let public_key = f.field("EDGE_PRINCIPAL_PUBLIC_KEY", v, None);
    let v = f
        .get("EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS")
        .map(|v| coerce_int(v, Some((1, false)), Some(300)))
        .transpose();
    let max_lifetime_seconds = f.field("EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS", v, None);
    let v = f
        .get("EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS")
        .map(|v| coerce_int(v, Some((1, false)), Some(60)))
        .transpose();
    let clock_skew_seconds = f.field("EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS", v, None);
    EdgeEnv {
        secret,
        public_key,
        max_lifetime_seconds,
        clock_skew_seconds,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InternalServiceEnv {
    pub secret: String,
    pub body_bind: String,
}

/// Where every service has a key of its own nobody needs the word they used to share, and it stays empty: nothing is signed or opened with it.
pub fn internal_service(f: &mut Fields<'_>) -> InternalServiceEnv {
    let v = match f.blank("INTERNAL_SERVICE_SECRET") {
        None if f.get("S2S_AUTH_MODE") == Some("keypair") => Ok(String::new()),
        None => Err(REQUIRED_STRING.to_owned()),
        Some(v) => min_len(v, 32),
    };
    let secret = f.field("INTERNAL_SERVICE_SECRET", v, String::new());
    let v = f
        .get("INTERNAL_SERVICE_BODY_BIND")
        .map_or(Ok("accept-both".to_owned()), |v| {
            one_of(v, &["accept-both", "require"])
        });
    let body_bind = f.field("INTERNAL_SERVICE_BODY_BIND", v, String::new());
    InternalServiceEnv { secret, body_bind }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S2sEnv {
    pub mode: String,
    pub keyring: Option<String>,
    pub signing_kid: Option<String>,
    pub signing_key: Option<String>,
}

pub fn s2s(f: &mut Fields<'_>) -> S2sEnv {
    let v = f.get("S2S_AUTH_MODE").map_or(Ok("off".to_owned()), |v| {
        one_of(v, &["off", "dual", "keypair"])
    });
    let mode = f.field("S2S_AUTH_MODE", v, String::new());
    let v = f.get("S2S_KEYRING").map(|v| min_len(v, 2)).transpose();
    let keyring = f.field("S2S_KEYRING", v, None);
    let v = f
        .get("S2S_SIGNING_KID")
        .map(|v| {
            let n = js_length(v);
            if n < 3 {
                Err("Too small: expected string to have >=3 characters".to_owned())
            } else if n > 64 {
                Err("Too big: expected string to have <=64 characters".to_owned())
            } else {
                Ok(v.to_owned())
            }
        })
        .transpose();
    let signing_kid = f.field("S2S_SIGNING_KID", v, None);
    let v = f.get("S2S_SIGNING_KEY").map(|v| min_len(v, 40)).transpose();
    let signing_key = f.field("S2S_SIGNING_KEY", v, None);
    S2sEnv {
        mode,
        keyring,
        signing_kid,
        signing_key,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

    use super::*;

    fn started(pairs: &[(&str, &str)]) -> Result<(), EnvError> {
        let source: BTreeMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        let mut f = Fields::new(&source);
        base(&mut f, ServiceName::Base);
        f.finish()
    }

    const SKIP: (&str, &str) = (BETA_CONFIRM_ENV, "skip");

    #[test]
    fn a_beta_shortcut_works_only_where_the_money_is_test_money() {
        for here in [
            vec![("APP_ENV", "dev"), SKIP],
            vec![("APP_ENV", "test"), SKIP],
            vec![
                ("APP_ENV", "staging"),
                ("INTAFACED_BETA_POSTURE", "test-networks"),
                SKIP,
            ],
        ] {
            started(&here).unwrap();
        }
        for real in [
            vec![("APP_ENV", "prod"), SKIP],
            vec![("APP_ENV", "staging"), SKIP],
            vec![SKIP],
            vec![("APP_ENV", "tset"), SKIP],
            vec![
                ("APP_ENV", "prod"),
                ("INTAFACED_BETA_SHORTCUT_ADDED_LATER", "on"),
            ],
        ] {
            let refused = started(&real).unwrap_err();
            assert!(refused.message.contains("config.beta_shortcut_refused"));
        }
        started(&[("APP_ENV", "prod")]).unwrap();
        assert!(started(&[("APP_ENV", "dev"), (BETA_CONFIRM_ENV, "yes")]).is_err());
    }
}
