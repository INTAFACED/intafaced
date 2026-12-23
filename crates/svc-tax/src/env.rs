use std::collections::BTreeMap;

pub use service_kit::env::EnvError;
use service_kit::env::{Fields, ServiceName, coerce_int, one_of, url_field};

pub const TAX_DATABASE_POOL_MAX_UNSET: &str = "tax.database_pool_max_unset";

#[derive(Debug, Clone, PartialEq)]
pub struct TaxEnv {
    pub node_env: String,
    pub app_env: String,
    pub log_level: String,
    pub service_name: String,
    pub launch_drop: String,
    pub otel_endpoint: String,
    pub otel_enabled: bool,
    pub http_host: String,
    pub http_port: i64,
    pub edge_secret: Option<String>,
    pub edge_public_key: Option<String>,
    pub edge_max_lifetime_seconds: Option<i64>,
    pub edge_clock_skew_seconds: Option<i64>,
    pub internal_secret: String,
    pub internal_body_bind: String,
    pub s2s_mode: String,
    pub s2s_keyring: Option<String>,
    pub s2s_signing_kid: Option<String>,
    pub s2s_signing_key: Option<String>,
    pub ledger_url: String,
    pub tax_jurisdiction_map_json: String,
    pub tax_history_years: Option<i64>,
    pub data_lake_url: Option<String>,
    pub indexer_url: Option<String>,
    pub trade_url: Option<String>,
    pub bank_url: Option<String>,
    pub tax_deposit_basis: Option<String>,
    pub database_url: Option<String>,
    pub database_pool_max: Option<i64>,
    pub raw: BTreeMap<String, String>,
}

pub fn load(source: &BTreeMap<String, String>) -> Result<TaxEnv, EnvError> {
    crate::posture::assert_production_posture(source)?;
    crate::posture::assert_no_local_test_fixtures(source)?;
    let mut f = Fields::new(source);
    let base = service_kit::env::base(&mut f, ServiceName::Own("svc-tax"));
    let otel = service_kit::env::otel(&mut f);
    let http = service_kit::env::http(&mut f, 4020);
    let edge = service_kit::env::edge(&mut f);
    let internal = service_kit::env::internal_service(&mut f);
    let s2s = service_kit::env::s2s(&mut f);
    let v = f
        .get("LEDGER_URL")
        .map_or(Ok("http://localhost:4001".to_owned()), url_field);
    let ledger_url = f.field("LEDGER_URL", v, String::new());
    let tax_jurisdiction_map_json = f.get("TAX_JURISDICTION_MAP_JSON").unwrap_or("").to_owned();
    let v = f
        .blank("TAX_HISTORY_YEARS")
        .map(|v| coerce_int(v, Some((1, false)), Some(100)))
        .transpose();
    let tax_history_years = f.field("TAX_HISTORY_YEARS", v, None);
    let mut optional_url = |k: &str| {
        let v = f.blank(k).map(url_field).transpose();
        f.field(k, v, None)
    };
    let data_lake_url = optional_url("CONNECT_DATA_LAKE_TSDB_URL");
    let indexer_url = optional_url("INDEXER_URL");
    let trade_url = optional_url("TRADE_URL");
    let bank_url = optional_url("BANK_URL");
    let v = f
        .blank("TAX_DEPOSIT_BASIS")
        .map(|v| one_of(v, &["market", "customer"]))
        .transpose();
    let tax_deposit_basis = f.field("TAX_DEPOSIT_BASIS", v, None);
    let v = f.blank("DATABASE_URL").map(url_field).transpose();
    let database_url = f.field("DATABASE_URL", v, None);

    // The superRefine runs once every field parsed: a set DATABASE_URL needs the shared schema's DATABASE_POOL_MAX.
    let mut database_pool_max = None;
    if f.issues.is_empty() && database_url.is_some() {
        match f.blank("DATABASE_POOL_MAX") {
            None => f
                .issues
                .push(format!("DATABASE_POOL_MAX: {TAX_DATABASE_POOL_MAX_UNSET}")),
            Some(v) => match coerce_int(v, Some((1, false)), Some(200)) {
                Ok(n) => database_pool_max = Some(n),
                Err(m) => f.issues.push(format!("DATABASE_POOL_MAX: {m}")),
            },
        }
    }

    f.finish()?;
    Ok(TaxEnv {
        node_env: base.node_env,
        app_env: base.app_env,
        log_level: base.log_level,
        service_name: base.service_name,
        launch_drop: base.launch_drop,
        otel_endpoint: otel.endpoint,
        otel_enabled: otel.enabled,
        http_host: http.host,
        http_port: http.port,
        edge_secret: edge.secret,
        edge_public_key: edge.public_key,
        edge_max_lifetime_seconds: edge.max_lifetime_seconds,
        edge_clock_skew_seconds: edge.clock_skew_seconds,
        internal_secret: internal.secret,
        internal_body_bind: internal.body_bind,
        s2s_mode: s2s.mode,
        s2s_keyring: s2s.keyring,
        s2s_signing_kid: s2s.signing_kid,
        s2s_signing_key: s2s.signing_key,
        ledger_url,
        tax_jurisdiction_map_json,
        tax_history_years,
        data_lake_url,
        indexer_url,
        trade_url,
        bank_url,
        tax_deposit_basis,
        database_url,
        database_pool_max,
        raw: source.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Catches: removing assert_no_local_test_fixtures from svc-tax::env::load lets staging/prod boot on a ZZ stand-in sanctions list or screening fail-closed off.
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
                        .contains(crate::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE)
                );
            }
        }
    }
}
