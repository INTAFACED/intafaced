use std::collections::BTreeMap;

use service_kit::env::{EnvError, Fields, REQUIRED_STRING, ServiceName, js_number, one_of};
use service_kit::json::{self, Json};
use service_kit::jsregex::Regex;
use service_kit::s2s::js_length;
use service_kit::schema::js_trim;

pub const DEFAULT_PORT: i64 = 4008;

#[derive(Debug, Clone, PartialEq)]
pub struct AgentsEnv {
    pub json: Json,
    pub raw: BTreeMap<String, String>,
}

impl AgentsEnv {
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

    pub fn flag(&self, key: &str) -> Option<bool> {
        match self.get(key) {
            Some(Json::Bool(b)) => Some(*b),
            _ => None,
        }
    }
}

const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
const MIN_SAFE: f64 = -9_007_199_254_740_991.0;

fn int_issues(raw: &str, min: i64, max: i64) -> (Option<i64>, Vec<String>, bool) {
    let Some(n) = js_number(raw) else {
        return (
            None,
            vec!["Invalid input: expected number, received NaN".to_owned()],
            true,
        );
    };
    if n.is_infinite() {
        let shown = if n > 0.0 { "Infinity" } else { "-Infinity" };
        return (
            None,
            vec![format!("Invalid input: expected number, received {shown}")],
            true,
        );
    }
    if n.fract() != 0.0 {
        return (
            None,
            vec!["Invalid input: expected int, received number".to_owned()],
            true,
        );
    }
    let mut issues = Vec::new();
    if n > MAX_SAFE {
        issues.push("Too big: expected int to be <=9007199254740991".to_owned());
    } else if n < MIN_SAFE {
        issues.push("Too small: expected int to be >=-9007199254740991".to_owned());
    }
    #[expect(clippy::cast_precision_loss, reason = "the bounds are below 2^53")]
    let (lo, hi) = (min as f64, max as f64);
    if n < lo {
        issues.push(format!("Too small: expected number to be >={min}"));
    }
    if n > hi {
        issues.push(format!("Too big: expected number to be <={max}"));
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "an integer; one past the safe range is refused above"
    )]
    (Some(n as i64), issues, false)
}

fn url_value(raw: &str) -> Result<String, String> {
    let t = js_trim(raw);
    match url::Url::parse(t) {
        Ok(_) => Ok(t.replace(['\t', '\n', '\r'], "")),
        Err(_) => Err("Invalid URL".to_owned()),
    }
}

fn json_record(label: &str, raw: &str) -> Result<Json, String> {
    let fail = |why: &str| format!("{label} must be a JSON object of string values: {why}");
    if js_trim(raw).is_empty() {
        return Err(fail("Unexpected end of JSON input"));
    }
    let parsed = json::parse(raw).map_err(|e| fail(&e.message))?;
    let Json::Object(fields) = parsed else {
        return Err(fail("not an object"));
    };
    let fields = json::js_key_order(fields);
    for (k, v) in &fields {
        if !matches!(v, Json::String(_)) {
            return Err(fail(&format!("value for \"{k}\" is not a string")));
        }
    }
    Ok(Json::Object(fields))
}

const METERING_TRUE: [&str; 4] = ["1", "true", "yes", "on"];
const METERING_FALSE: [&str; 4] = ["0", "false", "no", "off"];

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

    fn issues(&mut self, key: &str, messages: Vec<String>) {
        for m in messages {
            self.issue(key, &m);
        }
    }

    fn checked(&mut self, key: &str, v: Result<Json, String>) {
        match v {
            Ok(v) => self.set(key, v),
            Err(m) => self.issue(key, &m),
        }
    }

    fn string(&mut self, key: &str, default: &str) {
        let v = self.f.get(key).unwrap_or(default).to_owned();
        self.set(key, Json::String(v));
    }

    fn opt_string(&mut self, key: &str) {
        if let Some(v) = self.f.get(key) {
            self.set(key, Json::str(v));
        }
    }

    fn opt_nonempty(&mut self, key: &str, trim: bool) {
        let Some(raw) = self.f.get(key) else {
            return;
        };
        let v = if trim { js_trim(raw) } else { raw };
        if v.is_empty() {
            self.issue(key, "Too small: expected string to have >=1 characters");
        } else {
            self.set(key, Json::str(v));
        }
    }

    fn url(&mut self, key: &str) {
        match self.f.get(key) {
            None => self.issue(key, REQUIRED_STRING),
            Some(raw) => {
                let v = url_value(raw).map(Json::String);
                self.checked(key, v);
            }
        }
    }

    fn opt_url(&mut self, key: &str) {
        if let Some(raw) = self.f.get(key) {
            let v = url_value(raw).map(Json::String);
            self.checked(key, v);
        }
    }

    fn blank_url(&mut self, key: &str) {
        if let Some(raw) = self.f.blank(key) {
            let v = url_value(raw).map(Json::String);
            self.checked(key, v);
        }
    }

    fn blank_string(&mut self, key: &str, trim: bool, max: Option<usize>) {
        let Some(raw) = self.f.blank(key) else {
            return;
        };
        let v = if trim { js_trim(raw) } else { raw };
        if let Some(max) = max
            && js_length(v) > max
        {
            self.issue(
                key,
                &format!("Too big: expected string to have <={max} characters"),
            );
            return;
        }
        self.set(key, Json::str(v));
    }

    fn blank_pattern(&mut self, key: &str, pattern: &str, message: &str) {
        let Some(raw) = self.f.blank(key) else {
            return;
        };
        let v = js_trim(raw);
        if Regex::new(pattern).is_ok_and(|re| re.test(v)) {
            self.set(key, Json::str(v));
        } else {
            self.issue(key, message);
        }
    }

    fn int(&mut self, key: &str, min: i64, max: i64, default: Option<i64>) {
        match self.f.get(key) {
            None => {
                if let Some(d) = default {
                    self.set(key, Json::int(d));
                }
            }
            Some(raw) => match int_issues(raw, min, max) {
                (Some(v), issues, _) if issues.is_empty() => self.set(key, Json::int(v)),
                (_, issues, _) => self.issues(key, issues),
            },
        }
    }

    fn blank_int(&mut self, key: &str, min: i64, max: i64) {
        let Some(raw) = self.f.blank(key) else {
            return;
        };
        match int_issues(raw, min, max) {
            (Some(v), issues, _) if issues.is_empty() => self.set(key, Json::int(v)),
            (_, issues, _) => self.issues(key, issues),
        }
    }

    fn record(&mut self, key: &str) {
        let v = json_record(key, self.f.get(key).unwrap_or("{}"));
        self.checked(key, v);
    }
}

pub fn load(source: &BTreeMap<String, String>) -> Result<AgentsEnv, EnvError> {
    service_kit::posture::assert_production_posture(source)?;
    service_kit::posture::assert_no_local_test_fixtures(source)?;
    let mut f = Fields::new(source);
    let base = service_kit::env::base(&mut f, ServiceName::Own("svc-agents"));
    let pg = service_kit::env::postgres(&mut f);
    let redis = service_kit::env::redis(&mut f);
    let nats = service_kit::env::nats(&mut f);
    let otel = service_kit::env::otel(&mut f);
    let host = f.get("HTTP_HOST").unwrap_or("0.0.0.0").to_owned();
    let mut early: Vec<(String, Json)> = vec![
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
    let mut out = Out {
        f: &mut f,
        json: Vec::new(),
    };
    out.int("HTTP_PORT", i64::MIN, i64::MAX, Some(DEFAULT_PORT));
    early.append(&mut out.json);
    let edge = service_kit::env::edge(&mut f);
    if let Some(s) = edge.secret {
        early.push(("EDGE_PRINCIPAL_SECRET".into(), Json::str(s)));
    }
    if let Some(k) = edge.public_key {
        early.push(("EDGE_PRINCIPAL_PUBLIC_KEY".into(), Json::str(k)));
    }
    if let Some(n) = edge.max_lifetime_seconds {
        early.push(("EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS".into(), Json::int(n)));
    }
    if let Some(n) = edge.clock_skew_seconds {
        early.push(("EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS".into(), Json::int(n)));
    }
    let internal = service_kit::env::internal_service(&mut f);
    early.push(("INTERNAL_SERVICE_SECRET".into(), Json::str(internal.secret)));
    early.push((
        "INTERNAL_SERVICE_BODY_BIND".into(),
        Json::str(internal.body_bind),
    ));
    let s2s = service_kit::env::s2s(&mut f);
    early.push(("S2S_AUTH_MODE".into(), Json::str(s2s.mode)));
    for (k, v) in [
        ("S2S_KEYRING", s2s.keyring),
        ("S2S_SIGNING_KID", s2s.signing_kid),
        ("S2S_SIGNING_KEY", s2s.signing_key),
    ] {
        if let Some(v) = v {
            early.push((k.into(), Json::str(v)));
        }
    }

    let mut o = Out {
        f: &mut f,
        json: early,
    };
    o.url("LEDGER_URL");
    for k in ["IDENTITY_URL", "SUPPORT_URL", "TRADE_URL"] {
        o.blank_url(k);
    }
    o.blank_string("PORTFOLIO_QUOTE_ASSET", true, Some(32));
    for k in ["PAY_URL", "BANK_URL"] {
        o.blank_url(k);
    }
    if let Some(raw) = o.f.blank("LIVE_TRADE_COPY_LEADER_PLANE_OPEN") {
        let v = if raw == "true" {
            Ok(Json::str("true"))
        } else {
            Err("Invalid input: expected \"true\"".to_owned())
        };
        o.checked("LIVE_TRADE_COPY_LEADER_PLANE_OPEN", v);
    }
    o.blank_string("LIVE_TRADE_COPY_LEADER_IDS", false, None);
    match o.f.get("AGENTS_FEE_ASSET_ID") {
        None => o.issue("AGENTS_FEE_ASSET_ID", REQUIRED_STRING),
        Some(_) => o.opt_nonempty("AGENTS_FEE_ASSET_ID", true),
    }
    o.blank_pattern(
        "AGENTS_OVERAGE_GRACE",
        "/^\\d{1,20}(\\.\\d{1,18})?$/",
        "a decimal amount, such as 0.5",
    );
    let window = o.f.get("AGENTS_USAGE_WINDOW_MINUTES").unwrap_or("NaN");
    match int_issues(window, 1, 1440) {
        (Some(n), mut issues, _) => {
            if n == 0 || 1440 % n != 0 {
                issues.push(
                    "must divide 1440 so a billing window never straddles midnight".to_owned(),
                );
            }
            if issues.is_empty() {
                o.set("AGENTS_USAGE_WINDOW_MINUTES", Json::int(n));
            } else {
                o.issues("AGENTS_USAGE_WINDOW_MINUTES", issues);
            }
        }
        (None, issues, _) => o.issues("AGENTS_USAGE_WINDOW_MINUTES", issues),
    }
    match o.f.blank("AGENTS_METERING_ENABLED") {
        None => o.issue("AGENTS_METERING_ENABLED", "agents.metering_enabled_unset"),
        Some(raw) => {
            let token = js_trim(raw).to_lowercase();
            let v = if METERING_TRUE.contains(&token.as_str()) {
                Ok(Json::Bool(true))
            } else if METERING_FALSE.contains(&token.as_str()) {
                Ok(Json::Bool(false))
            } else {
                Err("Invalid input".to_owned())
            };
            o.checked("AGENTS_METERING_ENABLED", v);
        }
    }
    let provider =
        o.f.get("AGENTS_PROVIDER")
            .map_or(Ok("mock".to_owned()), |v| one_of(v, &["mock", "upstream"]))
            .map(Json::String);
    o.checked("AGENTS_PROVIDER", provider);
    o.int("AGENTS_MOCK_DELAY_MS", 0, 10_000, None);
    o.opt_nonempty("AGENTS_MOCK_HOLD_FILE", true);
    o.opt_url("AGENTS_UPSTREAM_BASE_URL");
    o.opt_nonempty("AGENTS_UPSTREAM_API_KEY", false);
    o.string("AGENTS_UPSTREAM_AUTH_HEADER", "x-api-key");
    o.string("AGENTS_UPSTREAM_AUTH_PREFIX", "");
    o.record("AGENTS_UPSTREAM_HEADERS");
    o.string("AGENTS_UPSTREAM_COMPLETIONS_PATH", "/v1/messages");
    o.opt_string("AGENTS_UPSTREAM_EMBEDDINGS_PATH");
    o.record("AGENTS_UPSTREAM_MODELS");
    o.int("AGENTS_UPSTREAM_TIMEOUT_MS", 1000, 600_000, Some(60_000));
    o.opt_string("AGENTS_ROUTING_TABLE");
    o.opt_string("AGENTS_TIER_LAWS");
    o.blank_string("AGENTS_OWN_TEMPLATES", false, None);
    o.blank_string("AGENTS_POLICY_BASELINE", false, None);
    o.blank_int("AGENTS_OWN_TOKEN_LIFETIME_MINUTES", 1, 525_600);
    o.blank_string("AGENTS_OWN_ASSISTANT_MODEL", false, Some(200));
    o.blank_string("AGENTS_REVIEWER_MODEL", false, Some(200));
    o.blank_int("AGENTS_APPROVAL_TTL_SECONDS", 1, 604_800);
    for k in [
        "AGENTS_RETENTION_ACTION_LOG_DAYS",
        "AGENTS_RETENTION_MEMORY_DAYS",
        "AGENTS_RETENTION_TRANSCRIPTS_DAYS",
        "AGENTS_RETENTION_APPROVALS_DAYS",
        "AGENTS_RETENTION_USAGE_DAYS",
    ] {
        o.blank_int(k, 1, 36_500);
    }
    let address = "/^0x[0-9a-fA-F]{40}$/";
    o.blank_pattern("AGENTS_NAVIGATOR_ONCHAIN_SIGNER", address, "a 0x address");
    o.blank_url("AGENTS_NAVIGATOR_ONCHAIN_RPC_URL");
    o.blank_url("AGENTS_NAVIGATOR_ONCHAIN_SENDER_URL");
    o.blank_string("AGENTS_NAVIGATOR_ONCHAIN_MARKET", false, Some(4000));
    o.blank_string("AGENTS_LOG_READ_REASONS", false, None);
    o.blank_int("AGENTS_OPS_ACTIONS_LIMIT", 1, 500);
    o.blank_int("AGENTS_REGISTRY_LIST_LIMIT", 1, 500);
    o.blank_pattern(
        "AGENTS_SPEND_HOLD_MAX_AGE_SECONDS",
        "/^\\d{1,12}(\\.\\d{1,6})?$/",
        "a non-negative number of seconds, such as 300",
    );
    o.blank_int("AGENTS_BACKGROUND_TEST_STEPS", 1, 10_000);
    o.blank_int("AGENTS_BACKGROUND_STEP_MS", 200, 600_000);
    o.blank_int("AGENTS_SCHEDULE_MIN_INTERVAL_MINUTES", 1, 525_600);
    o.blank_int("AGENTS_SCHEDULE_DAILY_LIMIT", 1, 10_000);
    o.blank_int("AGENTS_SCHEDULE_TICK_MS", 500, 3_600_000);
    o.blank_int("AGENTS_SCHEDULE_WORKERS", 1, 8);
    o.blank_int("AGENTS_SESSION_RUN_MAX_STEPS", 1, 1000);
    o.blank_string("AGENTS_RESEARCH_UNCERTAINTY_SCALE", true, None);
    o.blank_int("AGENTS_TRANSCRIPT_RETENTION_DAYS", 0, 3650);
    o.blank_url("AGENTS_PAYMENT_RPC_URL");
    o.blank_int("AGENTS_PAYMENT_CHAIN_ID", 1, 2_147_483_647);
    o.blank_pattern(
        "AGENTS_PAYMENT_TOKEN_ADDRESS",
        address,
        "a 0x token address",
    );
    o.blank_int("AGENTS_PAYMENT_TOKEN_DECIMALS", 0, 36);
    let json = Json::Object(std::mem::take(&mut o.json));
    f.finish()?;
    Ok(AgentsEnv {
        json,
        raw: source.clone(),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE;

    fn base_env() -> BTreeMap<String, String> {
        [
            ("APP_ENV", "test"),
            ("NODE_ENV", "test"),
            ("SERVICE_NAME", "svc-agents"),
            (
                "DATABASE_URL",
                "postgres://svc_agents:pw@localhost:5432/intafaced",
            ),
            ("DATABASE_POOL_MAX", "10"),
            ("REDIS_URL", "redis://localhost:6379"),
            ("NATS_URL", "nats://localhost:4222"),
            ("LEDGER_URL", "http://svc-ledger:4001"),
            (
                "EDGE_PRINCIPAL_SECRET",
                "edge-secret-at-least-32-characters-long",
            ),
            (
                "INTERNAL_SERVICE_SECRET",
                "internal-secret-at-least-32-characters",
            ),
            ("AGENTS_FEE_ASSET_ID", "IFC"),
            ("AGENTS_USAGE_WINDOW_MINUTES", "60"),
            ("AGENTS_METERING_ENABLED", "false"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect()
    }

    #[test]
    fn spend_hold_max_age_is_blank_as_absent_and_validates_non_negative_seconds() {
        let env = load(&base_env()).unwrap();
        assert_eq!(env.str("AGENTS_SPEND_HOLD_MAX_AGE_SECONDS"), None);

        let mut blank = base_env();
        blank.insert(
            "AGENTS_SPEND_HOLD_MAX_AGE_SECONDS".to_owned(),
            "   ".to_owned(),
        );
        assert_eq!(
            load(&blank)
                .unwrap()
                .str("AGENTS_SPEND_HOLD_MAX_AGE_SECONDS"),
            None
        );

        for good in ["0", "300", "3600", "0.5", " 60 "] {
            let mut m = base_env();
            m.insert(
                "AGENTS_SPEND_HOLD_MAX_AGE_SECONDS".to_owned(),
                good.to_owned(),
            );
            assert_eq!(
                load(&m).unwrap().str("AGENTS_SPEND_HOLD_MAX_AGE_SECONDS"),
                Some(good.trim())
            );
        }

        for bad in ["-1", "nope", "1.2.3", ".5", "5."] {
            let mut m = base_env();
            m.insert(
                "AGENTS_SPEND_HOLD_MAX_AGE_SECONDS".to_owned(),
                bad.to_owned(),
            );
            assert!(
                load(&m).is_err(),
                "expected AGENTS_SPEND_HOLD_MAX_AGE_SECONDS={bad:?} to refuse"
            );
        }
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
                assert!(err.message.contains(LOCAL_TEST_FIXTURE_REFUSE_CODE));
            }
        }
    }

    #[test]
    fn refuses_unset_or_invalid_billing_settings_by_name() {
        let cases: &[(&str, Option<&str>, &str)] = &[
            ("AGENTS_FEE_ASSET_ID", None, "AGENTS_FEE_ASSET_ID"),
            ("AGENTS_FEE_ASSET_ID", Some("   "), "AGENTS_FEE_ASSET_ID"),
            (
                "AGENTS_METERING_ENABLED",
                None,
                "agents.metering_enabled_unset",
            ),
            (
                "AGENTS_METERING_ENABLED",
                Some("   "),
                "agents.metering_enabled_unset",
            ),
            (
                "AGENTS_USAGE_WINDOW_MINUTES",
                Some("7"),
                "AGENTS_USAGE_WINDOW_MINUTES",
            ),
        ];
        for (key, value, want) in cases {
            let mut m = base_env();
            match value {
                None => {
                    m.remove(*key);
                }
                Some(v) => {
                    m.insert((*key).to_owned(), (*v).to_owned());
                }
            }
            let err = load(&m).unwrap_err();
            assert!(
                err.message.contains(want) || err.issues.iter().any(|i| i.contains(want)),
                "expected {key}={value:?} refusal naming {want:?}, got message={:?} issues={:?}",
                err.message,
                err.issues
            );
        }
    }
}
