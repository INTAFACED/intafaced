//! svc-ledger's environment: `serviceEnvSchema` (base, postgres, redis, nats, otel,
//! http), `internalServiceEnvSchema`, `authEnvSchema` and `s2sEnvSchema` from `@intafaced/config`, merged with the
//! ledger's own fields and loaded by `loadEnv` (which first refuses development material in production posture); then
//! what `env.ts` reads after it: the reconciliation rails' statement and open-items addresses, the clock-skew bound and
//! the idempotency conflict mode. Same defaults, same refusals, every problem of the schema listed at once in its order.
//!
//! The loaded values are kept as the TypeScript's `env` object (`LedgerEnv::json`, in its key order).

use std::collections::BTreeMap;

use service_kit::env::{
    EnvError, Fields, REQUIRED_STRING, ServiceName, coerce_int, min_len, one_of,
};
use service_kit::json::Json;
use service_kit::schema::js_trim;

pub const DEFAULT_PORT: i64 = 4001;

pub const RECONCILE_STATEMENT_TIMEOUT_MS: (i64, i64, i64) = (600_000, 1_000, 3_600_000);
pub const RECONCILE_MAX_STALE_HOURS: (i64, i64, i64) = (24, 1, 24 * 30);
pub const RECONCILE_MAX_CONSECUTIVE_INCOMPLETE: (i64, i64, i64) = (3, 1, 1_000);
pub const RECON_EVALUATION_SETTLE_SECONDS: (i64, i64, i64) = (
    crate::ops_reads::RECONCILIATION_EVALUATION_SETTLE_SECONDS,
    1,
    3_600,
);
pub const RECON_EVALUATION_SETTLE_PRODUCTION_REFUSE_CODE: &str =
    "ledger.recon_evaluation_settle_override_in_production_posture";

#[derive(Debug, Clone, PartialEq)]
pub struct LedgerEnv {
    pub json: Json,
    pub clock_skew_bound_ms: Option<i64>,
    pub idempotency_conflict_mode: &'static str,
    pub production_posture: bool,
    pub reconciliation_evaluation_settle_seconds: i64,
    pub rail_statement_urls: BTreeMap<String, String>,
    pub open_items_urls: BTreeMap<String, String>,
    pub report_urls: BTreeMap<String, String>,
}

impl LedgerEnv {
    pub fn get(&self, key: &str) -> Option<&Json> {
        self.json.get(key)
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(Json::String(s)) => Some(s),
            _ => None,
        }
    }

    pub fn int(&self, key: &str) -> Option<i64> {
        match self.get(key) {
            Some(Json::Number(n)) => format!("{n}").parse().ok(),
            _ => None,
        }
    }

    pub fn flag(&self, key: &str) -> bool {
        matches!(self.get(key), Some(Json::Bool(true)))
    }
}

fn url_value(raw: &str) -> Result<String, String> {
    let t = js_trim(raw);
    match url::Url::parse(t) {
        Ok(_) => Ok(t.replace(['\t', '\n', '\r'], "")),
        Err(_) => Err("Invalid URL".to_owned()),
    }
}

fn is_outside_snapshot_url(value: &str) -> Option<bool> {
    let url = url::Url::parse(value).ok()?;
    Some(
        url.scheme() == "https"
            || (url.scheme() == "http"
                && url
                    .host_str()
                    .is_some_and(|h| ["127.0.0.1", "localhost", "[::1]"].contains(&h))),
    )
}

const SNAPSHOT_URL_MESSAGE: &str = "must be https (plain http only for a loopback host)";

struct Out<'a, 'b> {
    f: &'b mut Fields<'a>,
    json: Vec<(String, Json)>,
}

impl Out<'_, '_> {
    fn set(&mut self, key: &str, v: Json) {
        self.json.push((key.to_owned(), v));
    }

    fn issue(&mut self, key: &str, message: &str) {
        self.f.issues.push(format!("{key}: {message}"));
    }

    fn verdict<T>(&mut self, key: &str, v: Result<T, String>, json: impl FnOnce(T) -> Json) {
        match v {
            Ok(v) => self.set(key, json(v)),
            Err(m) => self.issue(key, &m),
        }
    }

    fn int(&mut self, key: &str, (default, min, max): (i64, Option<i64>, Option<i64>)) {
        let v = self.f.get(key).map_or(Ok(default), |raw| {
            coerce_int(raw, min.map(|m| (m, false)), max)
        });
        self.verdict(key, v, Json::int);
    }

    fn blank_int(&mut self, key: &str, default: Option<i64>, min: i64, max: Option<i64>) {
        let v = match (self.f.blank(key), default) {
            (None, Some(d)) => Ok(d),
            (None, None) => Err("Invalid input: expected number, received NaN".to_owned()),
            (Some(raw), _) => coerce_int(raw, Some((min, false)), max),
        };
        self.verdict(key, v, Json::int);
    }

    fn string(&mut self, key: &str, default: &str) {
        let v = self.f.get(key).unwrap_or(default).to_owned();
        self.set(key, Json::String(v));
    }
}

pub fn load(source: &BTreeMap<String, String>) -> Result<LedgerEnv, EnvError> {
    service_kit::posture::assert_production_posture(source)?;
    service_kit::posture::assert_no_local_test_fixtures(source)?;
    let thrown = |message: String| EnvError {
        message,
        issues: Vec::new(),
    };
    let reconciliation_evaluation_settle_seconds =
        parse_recon_evaluation_settle_seconds(source).map_err(thrown)?;
    let mut f = Fields::new(source);
    let base = service_kit::env::base(&mut f, ServiceName::Own("svc-ledger"));
    let pg = service_kit::env::postgres(&mut f);
    let redis = service_kit::env::redis(&mut f);
    let nats = service_kit::env::nats(&mut f);
    let otel = service_kit::env::otel(&mut f);
    let host = f.get("HTTP_HOST").unwrap_or("0.0.0.0").to_owned();
    let early: Vec<(String, Json)> = vec![
        ("NODE_ENV".into(), Json::str(base.node_env)),
        ("APP_ENV".into(), Json::str(base.app_env)),
        ("LOG_LEVEL".into(), Json::str(base.log_level)),
        ("SERVICE_NAME".into(), Json::str(base.service_name)),
        ("LAUNCH_DROP".into(), Json::str(base.launch_drop)),
        ("DATABASE_URL".into(), Json::str(pg.url)),
        ("DATABASE_POOL_MAX".into(), Json::int(pg.pool_max)),
        ("DATABASE_SSL".into(), Json::Bool(pg.ssl)),
        ("REDIS_URL".into(), Json::str(redis)),
        ("NATS_URL".into(), Json::str(nats.url)),
        ("NATS_STREAM_PREFIX".into(), Json::str(nats.stream_prefix)),
        (
            "OTEL_EXPORTER_OTLP_ENDPOINT".into(),
            Json::str(otel.endpoint),
        ),
        ("OTEL_ENABLED".into(), Json::Bool(otel.enabled)),
        ("HTTP_HOST".into(), Json::str(host)),
    ];
    let mut o = Out {
        f: &mut f,
        json: early,
    };
    o.int("HTTP_PORT", (DEFAULT_PORT, None, None));
    let internal = service_kit::env::internal_service(o.f);
    o.set("INTERNAL_SERVICE_SECRET", Json::str(internal.secret));
    o.set("INTERNAL_SERVICE_BODY_BIND", Json::str(internal.body_bind));

    let secret =
        o.f.get("JWT_ACCESS_SECRET")
            .map_or(Err(REQUIRED_STRING.to_owned()), |v| min_len(v, 32));
    o.verdict("JWT_ACCESS_SECRET", secret, Json::String);
    o.int("JWT_ACCESS_TTL_SECONDS", (900, Some(60), Some(3600)));
    o.int(
        "JWT_REFRESH_TTL_SECONDS",
        (60 * 60 * 24 * 30, Some(3600), Some(60 * 60 * 24 * 90)),
    );
    o.string("JWT_ISSUER", "intafaced");
    o.string("JWT_AUDIENCE", "intafaced.api");

    let s2s = service_kit::env::s2s(o.f);
    o.set("S2S_AUTH_MODE", Json::str(s2s.mode));
    for (k, v) in [
        ("S2S_KEYRING", s2s.keyring),
        ("S2S_SIGNING_KID", s2s.signing_kid),
        ("S2S_SIGNING_KEY", s2s.signing_key),
    ] {
        if let Some(v) = v {
            o.set(k, Json::str(v));
        }
    }

    let mode =
        o.f.get("LEDGER_IDEMPOTENCY_CONFLICT_MODE")
            .map_or(Ok("detect".to_owned()), |v| {
                one_of(v, &["detect", "refuse"])
            });
    o.verdict("LEDGER_IDEMPOTENCY_CONFLICT_MODE", mode, Json::String);
    o.blank_int("RECONCILE_CRON_MINUTES", None, 1, None);
    for (key, (default, min, max)) in [
        (
            "LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS",
            RECONCILE_STATEMENT_TIMEOUT_MS,
        ),
        (
            "LEDGER_RECONCILE_MAX_STALE_HOURS",
            RECONCILE_MAX_STALE_HOURS,
        ),
        (
            "RECONCILE_MAX_CONSECUTIVE_INCOMPLETE",
            RECONCILE_MAX_CONSECUTIVE_INCOMPLETE,
        ),
    ] {
        o.blank_int(key, Some(default), min, Some(max));
    }
    let posting = o
        .f
        .get("LEDGER_POSTING_ENABLED")
        .is_none_or(|v| ["true", "yes", "on", "1"].contains(&js_trim(v).to_lowercase().as_str()));
    o.set("LEDGER_POSTING_ENABLED", Json::Bool(posting));
    if let Some(v) = o.f.get("LEDGER_CLOCK_SKEW_BOUND_MS") {
        o.set("LEDGER_CLOCK_SKEW_BOUND_MS", Json::str(v));
    }
    if let Some(v) = o.f.get("IDENTITY_URL") {
        o.verdict("IDENTITY_URL", url_value(v), Json::String);
    }
    if let Some(v) =
        o.f.get("LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL")
            .filter(|v| !v.is_empty())
    {
        let checked = url_value(v).and_then(|u| {
            if is_outside_snapshot_url(&u) == Some(true) {
                Ok(u)
            } else {
                Err(SNAPSHOT_URL_MESSAGE.to_owned())
            }
        });
        o.verdict(
            "LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL",
            checked,
            Json::String,
        );
    }
    let json = Json::Object(std::mem::take(&mut o.json));
    f.finish()?;

    let rail_statement_urls = rail_urls(source, "LEDGER_RECONCILE_RAIL_").map_err(thrown)?;
    let open_items_urls = rail_urls(source, "LEDGER_RECONCILE_OPEN_ITEMS_").map_err(thrown)?;
    let report_urls = report_urls(source).map_err(thrown)?;
    let clock_skew_bound_ms =
        parse_clock_skew_bound_ms(source.get("LEDGER_CLOCK_SKEW_BOUND_MS").map(String::as_str))
            .map_err(thrown)?;
    let configured = if mode_of(&json) == "refuse" {
        "refuse"
    } else {
        "detect"
    };
    let production_posture = service_kit::posture::is_production_posture(source);
    let idempotency_conflict_mode = if production_posture {
        "refuse"
    } else {
        configured
    };
    Ok(LedgerEnv {
        json,
        clock_skew_bound_ms,
        idempotency_conflict_mode,
        production_posture,
        reconciliation_evaluation_settle_seconds,
        rail_statement_urls,
        open_items_urls,
        report_urls,
    })
}

pub const REPORTERS: [&str; 2] = ["venue", "partner"];

fn report_urls(source: &BTreeMap<String, String>) -> Result<BTreeMap<String, String>, String> {
    let urls = rail_urls(source, "LEDGER_RECONCILE_REPORT_")?;
    if let Some(other) = urls.keys().find(|k| !REPORTERS.contains(&k.as_str())) {
        return Err(format!(
            "LEDGER_RECONCILE_REPORT_{}_URL: not a reporter (venue or partner)",
            other.to_uppercase().replace('-', "_")
        ));
    }
    Ok(urls)
}

fn mode_of(json: &Json) -> &str {
    match json.get("LEDGER_IDEMPOTENCY_CONFLICT_MODE") {
        Some(Json::String(s)) => s,
        _ => "detect",
    }
}

pub fn parse_clock_skew_bound_ms(raw: Option<&str>) -> Result<Option<i64>, String> {
    let Some(raw) = raw else { return Ok(None) };
    let t = js_trim(raw);
    if t.is_empty() {
        return Ok(None);
    }
    let digits = t.bytes().all(|b| b.is_ascii_digit()) && (t == "0" || !t.starts_with('0'));
    if !digits {
        return Err(
            "LEDGER_CLOCK_SKEW_BOUND_MS must be a non-negative integer string or blank".to_owned(),
        );
    }
    match t.parse::<i64>() {
        Ok(n) if n <= 9_007_199_254_740_991 => Ok(Some(n)),
        _ => Err("LEDGER_CLOCK_SKEW_BOUND_MS is outside the safe integer range".to_owned()),
    }
}

fn parse_recon_evaluation_settle_seconds(source: &BTreeMap<String, String>) -> Result<i64, String> {
    let Some(raw) = source
        .get("LEDGER_RECON_EVALUATION_SETTLE_SECONDS")
        .map(String::as_str)
        .filter(|v| !js_trim(v).is_empty())
    else {
        return Ok(RECON_EVALUATION_SETTLE_SECONDS.0);
    };
    let dev_or_test = !service_kit::posture::is_production_posture(source)
        && matches!(
            source.get("APP_ENV").map(String::as_str),
            Some("dev" | "test")
        )
        && source.get("NODE_ENV").map(String::as_str) != Some("production");
    if !dev_or_test {
        return Err(format!(
            "LEDGER_RECON_EVALUATION_SETTLE_SECONDS ({RECON_EVALUATION_SETTLE_PRODUCTION_REFUSE_CODE}): \
             only allowed when APP_ENV is exactly \"dev\" or \"test\" and NODE_ENV is not \"production\""
        ));
    }
    let (_, min, max) = RECON_EVALUATION_SETTLE_SECONDS;
    coerce_int(raw, Some((min, false)), Some(max))
        .map_err(|m| format!("LEDGER_RECON_EVALUATION_SETTLE_SECONDS: {m}"))
}

fn rail_urls(
    source: &BTreeMap<String, String>,
    prefix: &str,
) -> Result<BTreeMap<String, String>, String> {
    let mut urls = BTreeMap::new();
    for (name, value) in source {
        let upper = name.to_ascii_uppercase();
        let Some(middle) = upper
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix("_URL"))
            .and_then(|_| name.get(prefix.len()..name.len().saturating_sub(4)))
        else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        let rail = middle.to_lowercase().replace('_', "-");
        let named = !middle.is_empty()
            && middle
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_');
        let rail_ok = rail.len() <= 63
            && rail.bytes().next().is_some_and(|b| b.is_ascii_lowercase())
            && rail
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !named || !rail_ok {
            return Err(format!("{name}: not a rail id"));
        }
        if is_outside_snapshot_url(value) != Some(true) {
            return Err(format!("{name}: {SNAPSHOT_URL_MESSAGE}"));
        }
        urls.insert(rail, value.clone());
    }
    Ok(urls)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use super::*;

    fn loaded(vars: &[(&str, &str)]) -> Result<LedgerEnv, EnvError> {
        let secret = "s".repeat(32);
        let mut source: BTreeMap<String, String> = [
            ("NODE_ENV", "test"),
            ("DATABASE_URL", "postgres://u:p@localhost:5432/db"),
            ("DATABASE_POOL_MAX", "10"),
            ("S2S_AUTH_MODE", "keypair"),
            ("JWT_ACCESS_SECRET", secret.as_str()),
            ("RECONCILE_CRON_MINUTES", "60"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect();
        for (k, v) in vars {
            source.insert((*k).to_owned(), (*v).to_owned());
        }
        load(&source)
    }

    fn mode(vars: &[(&str, &str)]) -> &'static str {
        match loaded(vars) {
            Ok(env) => env.idempotency_conflict_mode,
            Err(e) => panic!("{vars:?}: {}", e.message),
        }
    }

    #[test]
    fn posting_stops_on_every_word_that_is_not_a_yes() {
        assert!(loaded(&[]).unwrap().flag("LEDGER_POSTING_ENABLED"));
        for (word, posting) in [
            ("true", true),
            (" YES ", true),
            ("On", true),
            ("1", true),
            ("false", false),
            ("off", false),
            ("0", false),
            ("", false),
            ("maybe", false),
        ] {
            let env = loaded(&[("LEDGER_POSTING_ENABLED", word)]).unwrap();
            assert_eq!(env.flag("LEDGER_POSTING_ENABLED"), posting, "{word:?}");
        }
    }

    #[test]
    fn a_short_or_missing_secret_is_refused() {
        let short = "s".repeat(31);
        for key in ["JWT_ACCESS_SECRET", "INTERNAL_SERVICE_SECRET"] {
            for value in [short.as_str(), ""] {
                let refused = loaded(&[("S2S_AUTH_MODE", "off"), (key, value)]).unwrap_err();
                assert!(refused.message.contains(key), "{key}: {}", refused.message);
            }
        }
    }

    #[test]
    fn with_a_key_of_its_own_it_starts_without_the_word_all_services_shared() {
        let env = loaded(&[("INTERNAL_SERVICE_SECRET", "")]).unwrap();
        assert_eq!(env.str("INTERNAL_SERVICE_SECRET").unwrap_or_default(), "");
    }

    #[test]
    fn a_statement_or_snapshot_is_read_only_over_https_or_from_this_machine() {
        for key in [
            "LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL",
            "LEDGER_RECONCILE_RAIL_ACME_BANK_URL",
            "LEDGER_RECONCILE_OPEN_ITEMS_ACME_BANK_URL",
            "LEDGER_RECONCILE_REPORT_VENUE_URL",
        ] {
            for url in ["https://rail.example/a", "http://127.0.0.1:9/a"] {
                assert!(loaded(&[(key, url)]).is_ok(), "{key} {url}");
            }
            let refused = loaded(&[(key, "http://rail.example/a")]).unwrap_err();
            assert!(
                refused.message.contains(SNAPSHOT_URL_MESSAGE),
                "{key}: {}",
                refused.message
            );
        }
    }

    #[test]
    fn app_env_prod_or_staging_resolves_refuse_for_the_default_and_for_an_explicit_detect() {
        for app_env in ["prod", "staging"] {
            assert_eq!(mode(&[("APP_ENV", app_env)]), "refuse", "{app_env} default");
            assert_eq!(
                mode(&[
                    ("APP_ENV", app_env),
                    ("LEDGER_IDEMPOTENCY_CONFLICT_MODE", "detect")
                ]),
                "refuse",
                "{app_env} detect"
            );
            assert_eq!(
                mode(&[
                    ("APP_ENV", app_env),
                    ("LEDGER_IDEMPOTENCY_CONFLICT_MODE", "refuse")
                ]),
                "refuse",
                "{app_env} refuse"
            );
        }
    }

    #[test]
    fn node_env_production_without_app_env_is_enforced_too() {
        assert_eq!(
            mode(&[
                ("NODE_ENV", "production"),
                ("LEDGER_IDEMPOTENCY_CONFLICT_MODE", "detect")
            ]),
            "refuse"
        );
    }

    #[test]
    fn refuses_local_test_fixtures_for_staging_prod_unset_and_empty_app_env() {
        for app_env in [Some("staging"), Some("prod"), None, Some("")] {
            for stand_in in [
                ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
                ("INTAFACED_SANCTIONS_REGIONS", "ZZ:local-test-stand-in"),
            ] {
                let mut m = BTreeMap::new();
                if let Some(v) = app_env {
                    m.insert("APP_ENV".to_owned(), v.to_owned());
                }
                m.insert(stand_in.0.to_owned(), stand_in.1.to_owned());
                let err = load(&m).unwrap_err();
                assert!(
                    err.message
                        .contains(service_kit::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE)
                );
            }
        }
    }

    #[test]
    fn recon_evaluation_settle_seconds_defaults_to_30_and_refuses_override_outside_dev_or_test() {
        assert_eq!(
            loaded(&[])
                .unwrap()
                .reconciliation_evaluation_settle_seconds,
            crate::ops_reads::RECONCILIATION_EVALUATION_SETTLE_SECONDS
        );
        for app_env in ["dev", "test", "staging", "prod"] {
            assert_eq!(
                loaded(&[("APP_ENV", app_env)])
                    .unwrap()
                    .reconciliation_evaluation_settle_seconds,
                30,
                "{app_env} unset"
            );
            assert_eq!(
                loaded(&[
                    ("APP_ENV", app_env),
                    ("LEDGER_RECON_EVALUATION_SETTLE_SECONDS", "   "),
                ])
                .unwrap()
                .reconciliation_evaluation_settle_seconds,
                30,
                "{app_env} blank"
            );
        }

        for app_env in ["dev", "test"] {
            assert_eq!(
                loaded(&[
                    ("APP_ENV", app_env),
                    ("LEDGER_RECON_EVALUATION_SETTLE_SECONDS", "1"),
                ])
                .unwrap()
                .reconciliation_evaluation_settle_seconds,
                1,
                "{app_env} allows 1s settle"
            );
        }

        for bad in ["0", "-1", "1.5", "3601", "fast"] {
            let err = loaded(&[
                ("APP_ENV", "dev"),
                ("LEDGER_RECON_EVALUATION_SETTLE_SECONDS", bad),
            ])
            .unwrap_err();
            assert!(
                err.message
                    .contains("LEDGER_RECON_EVALUATION_SETTLE_SECONDS"),
                "{bad}: {}",
                err.message
            );
        }

        for value in ["1", "30", "0"] {
            for posture in [
                vec![("APP_ENV", "prod")],
                vec![("APP_ENV", "staging")],
                vec![("APP_ENV", "")],
                vec![],
                vec![("NODE_ENV", "production")],
                vec![("APP_ENV", "dev"), ("NODE_ENV", "production")],
                vec![("APP_ENV", "test"), ("NODE_ENV", "production")],
            ] {
                let mut vars = posture.clone();
                vars.push(("LEDGER_RECON_EVALUATION_SETTLE_SECONDS", value));
                let err = loaded(&vars).unwrap_err();
                assert!(
                    err.message
                        .contains(RECON_EVALUATION_SETTLE_PRODUCTION_REFUSE_CODE),
                    "posture={posture:?} value={value}: {}",
                    err.message
                );
            }
        }
    }
}
