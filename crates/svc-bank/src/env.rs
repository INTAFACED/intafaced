use std::collections::BTreeMap;

use service_kit::env::{
    EnvError, Fields, REQUIRED_STRING, ServiceName, coerce_int, one_of, url_field,
};
use service_kit::json::Json;
use service_kit::schema::js_trim;

pub const DEFAULT_PORT: i64 = 4009;

#[derive(Debug, Clone, PartialEq)]
pub struct BankEnv {
    pub json: Json,
    pub raw: BTreeMap<String, String>,
}

impl BankEnv {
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

const OFF_WORDS: [&str; 4] = ["0", "false", "off", "no"];
const ON_WORDS: [&str; 4] = ["1", "true", "on", "yes"];

const CARD_ISSUER: [&str; 2] = ["none", "card-sim"];
const RAMP: [&str; 2] = ["none", "crypto-ledger"];
const OFF_TEST: [&str; 2] = ["off", "test"];
const ONRAMP_RATES: [&str; 2] = ["none", "ramp-sim"];
const PAYOUT: [&str; 2] = ["none", "payout-sim"];
const PAYROLL: [&str; 2] = ["none", "payroll-sim"];
const ONRAMP: [&str; 2] = ["none", "payin-sim"];
const STEP_UP: [&str; 2] = ["off", "required"];
const BILL_READER: [&str; 2] = ["off", "test-lines"];
const GLOBAL: [&str; 2] = ["none", "global-sim"];
const DD_SCHEME: [&str; 2] = ["none", "dd-sim"];

fn step_up_money_out(raw: Option<&str>, raw_app_env: Option<&str>) -> Result<String, String> {
    let dev_or_test = matches!(raw_app_env, Some("dev" | "test"));
    match raw {
        Some(v) => {
            let mode = one_of(v, &STEP_UP)?;
            if mode == "off" && !dev_or_test {
                return Err(
                    "BANK_STEP_UP_MONEY_OUT=off is only allowed when APP_ENV is \"dev\" or \"test\"; set BANK_STEP_UP_MONEY_OUT=required"
                        .to_owned(),
                );
            }
            Ok(mode)
        }
        None if dev_or_test => Ok("off".to_owned()),
        None => Err(
            "BANK_STEP_UP_MONEY_OUT must be \"required\" outside APP_ENV \"dev\" or \"test\"; unset is not allowed"
                .to_owned(),
        ),
    }
}

fn digits_in_range(raw: &str, min: u64, max: u64) -> Option<u64> {
    let t = js_trim(raw);
    if t.is_empty() || !t.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    t.parse::<u64>().ok().filter(|v| (min..=max).contains(v))
}

fn stranger_hold_days(raw: &str) -> bool {
    let t = js_trim(raw);
    (1..=3).contains(&t.len())
        && t.bytes().all(|b| b.is_ascii_digit())
        && t.parse::<u16>().is_ok_and(|d| (1..=365).contains(&d))
}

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

    fn url(&mut self, key: &str, default: Option<&str>) {
        match self.f.get(key) {
            None => {
                if let Some(d) = default {
                    self.set(key, Json::str(d));
                }
            }
            Some(raw) => {
                let v = url_field(raw)
                    .map(|_| Json::String(js_trim(raw).replace(['\t', '\n', '\r'], "")));
                self.checked(key, v);
            }
        }
    }

    fn choice(&mut self, key: &str, options: &[&str], default: &str) {
        let v = self
            .f
            .get(key)
            .map_or(Ok(default.to_owned()), |raw| one_of(raw, options))
            .map(Json::String);
        self.checked(key, v);
    }

    fn switch(&mut self, key: &str, on: bool) {
        let v = self.f.get(key).map_or(on, |raw| {
            let word = raw.to_lowercase();
            if on {
                !OFF_WORDS.contains(&word.as_str())
            } else {
                ON_WORDS.contains(&word.as_str())
            }
        });
        self.set(key, Json::Bool(v));
    }

    fn batch(&mut self, key: &str, min: i64, max: i64, required: bool) {
        let v = match self.f.blank(key) {
            Some(raw) => coerce_int(raw, Some((min, false)), Some(max)),
            None if required => Err("Invalid input: expected number, received NaN".to_owned()),
            None => return,
        };
        let v = v.map(Json::int).map_err(infinity(self.f.get(key)));
        self.checked(key, v);
    }

    fn recovery(&mut self, key: &str, default: i64, min: u64, max: u64, message: &str) {
        let v = match self.f.get(key) {
            None => Ok(Json::int(default)),
            Some(raw) if js_trim(raw).is_empty() => Ok(Json::Null),
            Some(raw) => digits_in_range(raw, min, max)
                .and_then(|v| i64::try_from(v).ok())
                .map(Json::int)
                .ok_or_else(|| message.to_owned()),
        };
        self.checked(key, v);
    }

    fn statement_jobs(&mut self, key: &str, min: u64, max: u64) {
        let v = match self.f.blank(key) {
            None => Ok(Json::Null),
            Some(raw) => digits_in_range(raw, min, max)
                .and_then(|v| i64::try_from(v).ok())
                .map(Json::int)
                .ok_or_else(|| {
                    format!("{key} must be an integer {min}–{max}, or empty to leave background exports off")
                }),
        };
        self.checked(key, v);
    }
}

fn infinity(raw: Option<&str>) -> impl FnOnce(String) -> String {
    let shown = raw.and_then(service_kit::env::js_number).and_then(|n| {
        if n == f64::INFINITY {
            Some("Infinity")
        } else if n == f64::NEG_INFINITY {
            Some("-Infinity")
        } else {
            None
        }
    });
    move |m| match shown {
        Some(s) => format!("Invalid input: expected number, received {s}"),
        None => m,
    }
}

pub fn load(source: &BTreeMap<String, String>) -> Result<BankEnv, EnvError> {
    service_kit::posture::assert_production_posture(source)?;
    service_kit::posture::assert_no_local_test_fixtures(source)?;
    let mut f = Fields::new(source);
    let base = service_kit::env::base(&mut f, ServiceName::Own("svc-bank"));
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
    match f.get("HTTP_PORT") {
        None => early.push(("HTTP_PORT".into(), Json::int(DEFAULT_PORT))),
        Some(raw) => match coerce_int(raw, None, None) {
            Ok(v) => early.push(("HTTP_PORT".into(), Json::int(v))),
            Err(m) => f.issues.push(format!("HTTP_PORT: {m}")),
        },
    }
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
    o.url("LEDGER_URL", Some("http://localhost:4001"));
    o.url("IDENTITY_URL", None);
    o.url("PAY_URL", None);
    o.string("TOKEN_ASSET_ID", "IFC");
    o.switch("SCHEDULED_TRANSFERS_ENABLED", true);
    o.switch("BANK_DD_COLLECTIONS_ENABLED", true);
    o.switch("INTEREST_ACCRUAL_ENABLED", true);
    o.batch("TRANSFER_BATCH_SIZE", 1, 10_000, true);
    o.url("TRADE_URL", Some("http://localhost:4004"));
    match o.f.get("LOAN_QUOTE_ASSET_ID") {
        None => o.issue("LOAN_QUOTE_ASSET_ID", REQUIRED_STRING),
        Some(raw) if js_trim(raw).is_empty() => o.issue(
            "LOAN_QUOTE_ASSET_ID",
            "Too small: expected string to have >=1 characters",
        ),
        Some(raw) => o.set("LOAN_QUOTE_ASSET_ID", Json::str(js_trim(raw))),
    }
    o.switch("LOAN_ACCRUAL_ENABLED", true);
    o.switch("BANK_LOANS_ENABLED", true);
    o.switch("LOAN_RISK_SWEEP_ENABLED", false);
    o.batch("LOAN_SWEEP_BATCH_SIZE", 1, 10_000, true);
    o.choice("BANK_CARD_ISSUER", &CARD_ISSUER, "none");
    o.switch("BANK_CARDS_ENABLED", true);
    o.choice("BANK_RAMP_MODE", &RAMP, "none");
    o.choice("BANK_TEST_PARTNER", &OFF_TEST, "off");
    o.opt_string("BANK_TEST_PARTNER_LABEL");
    o.choice("BANK_TAX_EFFECTS", &OFF_TEST, "off");
    let custody = match o.f.get("LEDGER_CUSTODY_LAYER") {
        None => Ok("off".to_owned()),
        Some(raw) => match js_trim(raw).to_lowercase().as_str() {
            "" | "off" => Ok("off".to_owned()),
            "on" => Ok("on".to_owned()),
            _ => Err(format!(
                "LEDGER_CUSTODY_LAYER must be \"on\" or \"off\", got \"{raw}\""
            )),
        },
    };
    o.checked("LEDGER_CUSTODY_LAYER", custody.map(Json::String));
    o.choice("BANK_ONRAMP_RATES", &ONRAMP_RATES, "none");
    o.opt_string("BANK_ONRAMP_SIM_JSON");
    o.choice("BANK_PAYOUT_PARTNER", &PAYOUT, "none");
    o.opt_string("BANK_PAYOUT_SIM_JSON");
    o.opt_string("BANK_PAYOUT_SIM_RECORDS_DIR");
    o.choice("BANK_PAYROLL_PARTNER", &PAYROLL, "none");
    for k in [
        "BANK_PAYROLL_SIM_RECORDS_DIR",
        "BANK_DIRECT_DEPOSIT_REVERSAL_DAYS",
        "BANK_TEST_CASH_LEG_RATES",
        "BANK_TEST_CASH_LEG_VENUE_URL",
        "BANK_TEST_PAY_IN_RPC_URL",
        "BANK_TEST_PAY_IN_CHAIN_ID",
        "BANK_TEST_PAY_IN_TOKEN",
    ] {
        o.opt_string(k);
    }
    o.choice("BANK_ONRAMP_PARTNER", &ONRAMP, "none");
    for k in [
        "BANK_PAYIN_SIM_JSON",
        "BANK_PAYIN_SIM_PAGE_URL",
        "BANK_PAYIN_SIM_RETURN_URL",
        "BANK_PAYIN_SIM_DELIVER_URL",
    ] {
        o.opt_string(k);
    }
    let raw_app_env = source.get("APP_ENV").map(String::as_str);
    let step_up = step_up_money_out(o.f.get("BANK_STEP_UP_MONEY_OUT"), raw_app_env);
    o.checked("BANK_STEP_UP_MONEY_OUT", step_up.map(Json::String));
    o.opt_string("BANK_PERSONAL_SEND_REVIEW_JSON");
    o.opt_string("BANK_REQUEST_REMIND_POLICY_JSON");
    if let Some(raw) = o.f.get("BANK_STRANGER_HOLD_DAYS") {
        if js_trim(raw).is_empty() || stranger_hold_days(raw) {
            o.set("BANK_STRANGER_HOLD_DAYS", Json::str(raw));
        } else {
            o.issue(
                "BANK_STRANGER_HOLD_DAYS",
                "BANK_STRANGER_HOLD_DAYS must be a whole number of days from 1 to 365, or blank",
            );
        }
    }
    let custody_on =
        o.f.get("LEDGER_CUSTODY_LAYER")
            .is_some_and(|raw| js_trim(raw).eq_ignore_ascii_case("on"));
    match o.f.blank("BANK_MARGIN_WARNING_LTV_BPS") {
        None => o.set("BANK_MARGIN_WARNING_LTV_BPS", Json::Null),
        Some(_) if !custody_on => o.issue(
            "BANK_MARGIN_WARNING_LTV_BPS",
            "BANK_MARGIN_WARNING_LTV_BPS must stay blank: Home lists a loan nearing its margin call only with the \
             custodial layer on (LEDGER_CUSTODY_LAYER on, J-home-ia-01 #7, Later)",
        ),
        Some(raw) => {
            let v = coerce_int(raw, Some((1, false)), Some(9_999))
                .map(Json::int)
                .map_err(|_| {
                    "BANK_MARGIN_WARNING_LTV_BPS must be a whole number of basis points from 1 to 9999, or blank"
                        .to_owned()
                });
            o.checked("BANK_MARGIN_WARNING_LTV_BPS", v);
        }
    }
    for k in [
        "BANK_OFFRAMP_COOLING_HOURS",
        "BANK_PAYEE_COOLING_HOURS",
        "BANK_SCHEDULE_EDIT_CUTOFF_MINUTES",
        "BANK_GLOBAL_HOLD_CANCEL_HOURS",
        "BANK_GLOBAL_REFUND_FEE",
        "BANK_LOAN_PAYOFF_FEE",
        "BANK_LOAN_ORIGINATION_FEE_BPS",
        "BANK_LOAN_PAYOFF_WINDOW_MINUTES",
        "BANK_ADDRESS_BOOK_CAP",
        "BANK_DESTINATION_SANCTIONS",
        "BANK_DEPOSIT_ADDRESS_CAP",
        "BANK_DEPOSIT_ADDRESS_EXPIRY_DAYS",
        "BANK_WALLET_PROOF_WINDOW_MINUTES",
        "BANK_ADDRESS_APPROVAL_LINK_MINUTES",
        "BANK_WALLET_PROOF_VALID_DAYS",
        "BANK_ACCOUNT_DETAILS_CURRENCIES",
        "BANK_ELIGIBILITY_JSON",
        "BANK_ACCOUNT_TERMS_JSON",
        "BANK_PLANS_JSON",
        "BANK_DORMANCY_RULES_JSON",
        "BANK_FEE_SCHEDULE_JSON",
        "BANK_CARD_PROGRAMME_JSON",
        "BANK_CARD_CASHBACK_RATES_JSON",
    ] {
        o.opt_string(k);
    }
    o.choice("BANK_CARD_SIM_CASHBACK", &OFF_TEST, "off");
    for k in [
        "BANK_CARD_SIM_PARTNER_JSON",
        "BANK_CARD_SPEND_ASSETS",
        "BANK_CARD_PIN_TRY_LIMIT",
        "BANK_CARD_3DS_TRY_LIMIT",
        "BANK_CARD_DISPUTE_CAP_JSON",
        "BANK_CARDHOLDER_SANCTIONS",
        "BANK_EARN_RISK_WORDING_JSON",
        "BANK_BLOCKED_REGION_NOTICE",
        "BANK_ONBOARDING_REQUIREMENTS_JSON",
        "BANK_INFO_REQUEST_UPLOAD_JSON",
        "BANK_REOPEN_WINDOW_DAYS",
        "BANK_ACCOUNT_CURRENCIES",
        "BANK_SPACE_LIMIT",
        "BANK_SPACE_UNLOCK_WAIT_HOURS",
        "BANK_INCOME_SORTER_MIN_CREDIT",
        "BANK_SHARED_POT_INVITE_MINUTES",
        "BANK_BUSINESS_INVITE_MINUTES",
    ] {
        o.opt_string(k);
    }
    o.choice("BANK_BILL_READER", &BILL_READER, "off");
    o.opt_string("BANK_SHARED_POT_PEOPLE_CAP");
    o.opt_string("BANK_SEND_FIELD_RULES_JSON");
    o.choice("BANK_GLOBAL_PARTNER", &GLOBAL, "none");
    o.opt_string("BANK_GLOBAL_SIM_JSON");
    o.choice("BANK_DD_SCHEME", &DD_SCHEME, "none");
    for k in [
        "BANK_DD_SIM_JSON",
        "BANK_PAYEE_CONTROLS_JSON",
        "BANK_PROOF_LIMITS_JSON",
        "BANK_EXCHANGE_ALLOWANCE_JSON",
    ] {
        o.opt_string(k);
    }
    o.switch("AUTO_INVEST_ENABLED", true);
    o.batch("CONVERT_MARKETS_LIMIT", 1, 500, false);
    o.recovery(
        "BANK_RECOVERY_JOBS_INTERVAL_MS",
        60_000,
        5_000,
        3_600_000,
        "BANK_RECOVERY_JOBS_INTERVAL_MS must be an integer 5000–3600000, or empty to disable",
    );
    o.recovery(
        "BANK_RECOVERY_JOBS_BATCH_LIMIT",
        50,
        1,
        1_000,
        "BANK_RECOVERY_JOBS_BATCH_LIMIT must be an integer 1–1000, or empty to disable",
    );
    o.statement_jobs("BANK_STATEMENT_JOBS_INTERVAL_MS", 500, 3_600_000);
    o.statement_jobs("BANK_STATEMENT_JOBS_LEASE_MS", 1_000, 3_600_000);
    o.opt_string("BANK_STATEMENT_JOBS_TEST_RENDER_HOLD_MS");
    o.opt_string("BANK_ACTIVITY_TEST_FAULT");
    let json = Json::Object(std::mem::take(&mut o.json));
    f.finish()?;
    Ok(BankEnv {
        json,
        raw: source.clone(),
    })
}

#[cfg(test)]
pub(crate) fn test_env(extra: &[(&str, &str)]) -> BankEnv {
    let mut source: BTreeMap<String, String> = [
        (
            "EDGE_PRINCIPAL_SECRET",
            "placeholder-bank-env-parity-edge-secret-long",
        ),
        (
            "INTERNAL_SERVICE_SECRET",
            "placeholder-bank-env-parity-internal-secret",
        ),
        ("APP_ENV", "test"),
        (
            "DATABASE_URL",
            "postgres://bank:bank@localhost:5432/bank_test",
        ),
        ("DATABASE_POOL_MAX", "4"),
        ("TRANSFER_BATCH_SIZE", "200"),
        ("LOAN_QUOTE_ASSET_ID", "USDC"),
        ("LOAN_SWEEP_BATCH_SIZE", "100"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in extra {
        source.insert((*k).to_owned(), (*v).to_owned());
    }
    load(&source).map_err(|e| e.message).unwrap()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE;

    fn prod_source(extra: &[(&str, &str)]) -> BTreeMap<String, String> {
        let mut source: BTreeMap<String, String> = [
            (
                "EDGE_PRINCIPAL_PUBLIC_KEY",
                "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
            ),
            ("EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS", "30"),
            ("EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS", "5"),
            (
                "INTERNAL_SERVICE_SECRET",
                "a-non-placeholder-prod-internal-service-secret-0123456789",
            ),
            ("INTERNAL_SERVICE_BODY_BIND", "require"),
            (
                "DATABASE_URL",
                "postgres://svc_bank:u9K2mP7xQ4vL8nR1zW6cJ3fB5hT0yD@db.internal:5432/intafaced",
            ),
            ("DATABASE_POOL_MAX", "4"),
            ("TRANSFER_BATCH_SIZE", "200"),
            ("LOAN_QUOTE_ASSET_ID", "USDC"),
            ("LOAN_SWEEP_BATCH_SIZE", "100"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        for (k, v) in extra {
            source.insert((*k).to_owned(), (*v).to_owned());
        }
        source
    }

    #[test]
    fn step_up_money_out_is_never_silently_off_outside_explicit_dev_or_test() {
        for app_env in [
            None,
            Some("prod"),
            Some("staging"),
            Some(""),
            Some(" "),
            Some("production"),
            Some("DEV"),
            Some("Test"),
            Some("development"),
            Some("local"),
        ] {
            for mode in [None, Some("off")] {
                let mut env = prod_source(&[]);
                if let Some(a) = app_env {
                    env.insert("APP_ENV".to_owned(), a.to_owned());
                }
                if let Some(m) = mode {
                    env.insert("BANK_STEP_UP_MONEY_OUT".to_owned(), m.to_owned());
                }
                let err = load(&env).expect_err(&format!(
                    "expected boot refusal for APP_ENV={app_env:?}, BANK_STEP_UP_MONEY_OUT={mode:?}"
                ));
                assert!(
                    err.message.contains("BANK_STEP_UP_MONEY_OUT"),
                    "unexpected error for APP_ENV={app_env:?}, mode={mode:?}: {}",
                    err.message
                );
            }
        }
    }

    #[test]
    fn step_up_money_out_required_boots_in_every_environment() {
        for (app_env, node_env) in [
            (None, None),
            (Some("prod"), Some("production")),
            (Some("staging"), Some("production")),
            (Some("dev"), None),
            (Some("test"), Some("test")),
            (Some("dev"), Some("production")),
        ] {
            let mut env = prod_source(&[("BANK_STEP_UP_MONEY_OUT", "required")]);
            if let Some(a) = app_env {
                env.insert("APP_ENV".to_owned(), a.to_owned());
            }
            if let Some(n) = node_env {
                env.insert("NODE_ENV".to_owned(), n.to_owned());
            }
            let loaded = load(&env).unwrap_or_else(|e| {
                panic!(
                    "expected boot for APP_ENV={app_env:?}, NODE_ENV={node_env:?}: {}",
                    e.message
                )
            });
            assert_eq!(loaded.str("BANK_STEP_UP_MONEY_OUT"), Some("required"));
        }
    }

    #[test]
    fn step_up_money_out_allows_unset_or_off_only_in_explicit_dev_or_test() {
        for (app_env, node_env) in [
            ("dev", None),
            ("test", Some("test")),
            ("dev", Some("production")),
        ] {
            let mut unset_env = prod_source(&[("APP_ENV", app_env)]);
            if let Some(n) = node_env {
                unset_env.insert("NODE_ENV".to_owned(), n.to_owned());
            }
            let unset = load(&unset_env).unwrap();
            assert_eq!(unset.str("BANK_STEP_UP_MONEY_OUT"), Some("off"));
            unset_env.insert("BANK_STEP_UP_MONEY_OUT".to_owned(), "off".to_owned());
            let off = load(&unset_env).unwrap();
            assert_eq!(off.str("BANK_STEP_UP_MONEY_OUT"), Some("off"));
        }
    }

    #[test]
    fn step_up_money_out_refuses_invalid_values_everywhere() {
        for app_env in [None, Some("production"), Some("dev"), Some("test")] {
            for bad in ["", "on", "Required", "OFF", " off"] {
                let mut env = prod_source(&[("BANK_STEP_UP_MONEY_OUT", bad)]);
                if let Some(a) = app_env {
                    env.insert("APP_ENV".to_owned(), a.to_owned());
                }
                let err = load(&env).expect_err(&format!(
                    "expected invalid-option refusal for APP_ENV={app_env:?}, bad={bad:?}"
                ));
                assert!(
                    err.message
                        .contains("BANK_STEP_UP_MONEY_OUT: Invalid option"),
                    "unexpected error: {}",
                    err.message
                );
            }
        }
    }

    #[test]
    fn a_money_switch_stops_on_every_word_for_off_and_the_loan_sweep_runs_only_on_a_yes() {
        let flag = |key: &str, word: Option<&str>| {
            let mut extra = vec![("BANK_STEP_UP_MONEY_OUT", "required")];
            extra.extend(word.map(|w| (key, w)));
            load(&prod_source(&extra)).unwrap().get(key).cloned()
        };
        for key in [
            "SCHEDULED_TRANSFERS_ENABLED",
            "BANK_DD_COLLECTIONS_ENABLED",
            "INTEREST_ACCRUAL_ENABLED",
            "LOAN_ACCRUAL_ENABLED",
            "BANK_LOANS_ENABLED",
            "BANK_CARDS_ENABLED",
            "AUTO_INVEST_ENABLED",
        ] {
            assert_eq!(flag(key, None), Some(Json::Bool(true)), "{key}");
            assert_eq!(flag(key, Some("true")), Some(Json::Bool(true)), "{key}");
            for off in ["false", "FALSE", "0", "Off", "no"] {
                assert_eq!(flag(key, Some(off)), Some(Json::Bool(false)), "{key} {off}");
            }
        }
        for (word, on) in [
            (None, false),
            (Some("maybe"), false),
            (Some("YES"), true),
            (Some("1"), true),
        ] {
            assert_eq!(
                flag("LOAN_RISK_SWEEP_ENABLED", word),
                Some(Json::Bool(on)),
                "{word:?}"
            );
        }
    }

    #[test]
    fn a_partner_or_custody_word_the_bank_does_not_know_refuses_the_start() {
        let refused = |key: &str, word: &str| {
            load(&prod_source(&[
                ("BANK_STEP_UP_MONEY_OUT", "required"),
                (key, word),
            ]))
            .unwrap_err()
            .message
        };
        for key in [
            "LEDGER_CUSTODY_LAYER",
            "BANK_RAMP_MODE",
            "BANK_CARD_ISSUER",
            "BANK_PAYOUT_PARTNER",
            "BANK_PAYROLL_PARTNER",
            "BANK_ONRAMP_PARTNER",
            "BANK_GLOBAL_PARTNER",
            "BANK_DD_SCHEME",
            "BANK_TEST_PARTNER",
        ] {
            assert!(refused(key, "true").contains(key), "{key}");
        }
        assert!(refused("BANK_STRANGER_HOLD_DAYS", "0").contains("from 1 to 365"));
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

    // Catches: a margin warning level taken with the custodial layer off (Home warning about loans launch never makes) or a
    // fraction or out-of-range number loaded as basis points; the env parity golden holds only one refused case, and the
    // type of the setting (Option<i64>) cannot say which layer may set it.
    #[test]
    fn a_margin_warning_level_loads_only_with_the_custodial_layer_on_and_only_as_basis_points() {
        let level = |extra: &[(&str, &str)]| {
            load(&prod_source(
                &[&[("BANK_STEP_UP_MONEY_OUT", "required")], extra].concat(),
            ))
            .map(|e| e.int("BANK_MARGIN_WARNING_LTV_BPS"))
        };
        assert_eq!(level(&[]).unwrap(), None);
        assert_eq!(
            level(&[
                ("LEDGER_CUSTODY_LAYER", "on"),
                ("BANK_MARGIN_WARNING_LTV_BPS", " 7000 ")
            ])
            .unwrap(),
            Some(7000)
        );
        for raw in ["0", "10000", "70.5", "abc"] {
            let err = level(&[
                ("LEDGER_CUSTODY_LAYER", "on"),
                ("BANK_MARGIN_WARNING_LTV_BPS", raw),
            ])
            .unwrap_err();
            assert!(
                err.message.contains("from 1 to 9999"),
                "{raw}: {}",
                err.message
            );
        }
        for custody in [None, Some("off")] {
            let mut extra = vec![("BANK_MARGIN_WARNING_LTV_BPS", "7000")];
            extra.extend(custody.map(|c| ("LEDGER_CUSTODY_LAYER", c)));
            assert!(
                level(&extra)
                    .unwrap_err()
                    .message
                    .contains("custodial layer on")
            );
        }
    }
}
