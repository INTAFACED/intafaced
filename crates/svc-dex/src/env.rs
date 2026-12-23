use std::collections::BTreeMap;

use service_kit::env::{EnvError, Fields, ServiceName, coerce_int, url_field};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, js_trim, parse_amount};

use crate::auth::{self, Cap};
use crate::order::settings::{self, Domain};
use crate::quote::venue::{ExternalConfig, Kind, Pool};

#[derive(Debug, Clone, PartialEq)]
pub struct DexEnv {
    pub node_env: String,
    pub app_env: String,
    pub log_level: String,
    pub service_name: String,
    pub otel_endpoint: String,
    pub otel_enabled: bool,
    pub http_host: String,
    pub http_port: i64,
    pub edge_secret: Option<String>,
    pub edge_public_key: Option<String>,
    pub edge_max_lifetime_seconds: Option<i64>,
    pub edge_clock_skew_seconds: Option<i64>,
    pub indexer_url: String,
    pub ops_url: Option<String>,
    pub quote_max_age_ms: Option<i64>,
    pub dex_quote_depth: Option<i64>,
    pub clob_fee_bps: Option<i64>,
    pub clob_settlement_cost: Option<String>,
    pub external_venues: Vec<ExternalConfig>,
    pub order_min_size: Option<i128>,
    pub order_restricted_tokens: Option<Vec<String>>,
    pub order_warn_tokens: Option<Vec<String>>,
    pub order_slippage_bps: Option<i64>,
    pub order_oracle_max_age_ms: Option<i64>,
    pub order_keeper_interval_ms: Option<i64>,
    pub order_domain: Option<Domain>,
    pub auth_secret: Option<String>,
    pub auth_access_ttl_s: Option<i64>,
    pub auth_refresh_ttl_s: Option<i64>,
    pub order_cap_schedule: Option<Vec<Cap>>,
    pub order_store_dir: Option<String>,
    pub raw: BTreeMap<String, String>,
}

fn optional_int(f: &mut Fields<'_>, name: &str, lo: i64, hi: i64) -> Option<i64> {
    let v = f
        .blank(name)
        .map(|v| coerce_int(v, Some((lo, false)), Some(hi)))
        .transpose();
    f.field(name, v, None)
}

fn transform<T>(
    f: &mut Fields<'_>,
    name: &str,
    parse: impl FnOnce(&str) -> Result<T, String>,
) -> Option<T> {
    let v = f.blank(name).map(parse).transpose();
    f.field(name, v, None)
}

fn decimal_18(s: &str) -> bool {
    crate::inputs::is_decimal_18(s)
}

fn external_row(row: &Json, i: usize) -> Result<ExternalConfig, Vec<String>> {
    let mut issues = Vec::new();
    let Json::Object(_) = row else {
        return Err(vec![format!(
            "{i}: Invalid input: expected object, received {}",
            type_name(row)
        )]);
    };
    let text = |k: &str| match row.get(k) {
        Some(Json::String(s)) => Some(s.clone()),
        _ => None,
    };
    let id = text("id").unwrap_or_default();
    if id.is_empty() || id.encode_utf16().count() > 64 {
        issues.push(format!("{i}.id: id must be 1 to 64 characters"));
    }
    let kind = match row.get("kind") {
        None => Kind::ExternalCex,
        Some(Json::String(k)) => match Kind::parse(k) {
            Some(k @ (Kind::ExternalCex | Kind::ExternalDex | Kind::Amm | Kind::Otc)) => k,
            _ => {
                issues.push(format!("{i}.kind: Invalid option"));
                Kind::ExternalCex
            }
        },
        Some(_) => {
            issues.push(format!("{i}.kind: Invalid option"));
            Kind::ExternalCex
        }
    };
    let depth_url = text("depthUrl").unwrap_or_default();
    if url_field(&depth_url).is_err() {
        issues.push(format!("{i}.depthUrl: Invalid URL"));
    }
    let fee_bps = match row.get("feeBps") {
        #[expect(clippy::cast_possible_truncation, reason = "an integer from 0 to 9999")]
        Some(Json::Number(n)) if n.fract() == 0.0 && (0.0..=9_999.0).contains(n) => *n as i64,
        _ => {
            issues.push(format!(
                "{i}.feeBps: feeBps must be an integer from 0 to 9999"
            ));
            0
        }
    };
    let cost = text("settlementCost");
    if let Some(c) = &cost
        && !decimal_18(c)
    {
        issues.push(format!(
            "{i}.settlementCost: settlement cost is a decimal string with at most 18 decimal places"
        ));
    }
    let protocol = matches!(kind, Kind::ExternalDex | Kind::Amm);
    if protocol && cost.as_deref().is_none_or(str::is_empty) {
        issues.push(format!("{i}: {id}: protocol venue settlementCost must be set from the venue — unset gas is not zero"));
    }
    let pool = match row.get("pool") {
        None => None,
        Some(p) => {
            let chain = match p.get("chainId") {
                #[expect(clippy::cast_possible_truncation, reason = "a positive safe integer")]
                Some(Json::Number(n))
                    if n.fract() == 0.0 && *n > 0.0 && *n <= 9_007_199_254_740_991.0 =>
                {
                    Some(*n as i64)
                }
                _ => None,
            };
            let address = match p.get("address") {
                Some(Json::String(a)) if crate::inputs::is_address(a) => Some(a.clone()),
                _ => None,
            };
            let strict = matches!(p, Json::Object(f) if f.iter().all(|(k, _)| k == "chainId" || k == "address"));
            match (chain, address, strict) {
                (Some(chain_id), Some(address), true) => Some(Pool { chain_id, address }),
                _ => {
                    issues.push(format!("{i}.pool: pool is {{ chainId, address }}"));
                    None
                }
            }
        }
    };
    if !issues.is_empty() {
        return Err(issues);
    }
    Ok(ExternalConfig {
        id,
        kind,
        depth_url,
        fee_bps,
        settlement_cost: cost
            .as_deref()
            .and_then(|c| parse_amount(c).ok())
            .unwrap_or(Amount::ZERO),
        book_path: text("bookPath"),
        bids_field: text("bidsField"),
        asks_field: text("asksField"),
        sequence_path: text("sequencePath"),
        pool,
    })
}

fn type_name(v: &Json) -> &'static str {
    match v {
        Json::Null => "null",
        Json::Bool(_) => "boolean",
        Json::Number(_) => "number",
        Json::String(_) => "string",
        Json::Array(_) => "array",
        Json::Object(_) => "object",
    }
}

fn external_venues(raw: &str) -> Result<Vec<ExternalConfig>, String> {
    let parsed = json::parse(raw)
        .map_err(|e| format!("DEX_EXTERNAL_VENUES is not valid JSON: {}", e.message))?;
    let Json::Array(rows) = parsed else {
        return Err(format!(
            "DEX_EXTERNAL_VENUES is malformed: : Invalid input: expected array, received {}",
            type_name(&parsed)
        ));
    };
    let mut out = Vec::new();
    let mut issues = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        match external_row(row, i) {
            Ok(c) => out.push(c),
            Err(mut e) => issues.append(&mut e),
        }
    }
    if issues.is_empty() {
        Ok(out)
    } else {
        Err(format!(
            "DEX_EXTERNAL_VENUES is malformed: {}",
            issues.join("; ")
        ))
    }
}

pub fn load(source: &BTreeMap<String, String>) -> Result<DexEnv, EnvError> {
    service_kit::posture::assert_production_posture(source)?;
    service_kit::posture::assert_no_local_test_fixtures(source)?;
    let mut f = Fields::new(source);
    let base = service_kit::env::base(&mut f, ServiceName::Own("svc-dex"));
    let http = service_kit::env::http(&mut f, 4010);
    let otel = service_kit::env::otel(&mut f);
    let edge = service_kit::env::edge(&mut f);
    let url = |f: &mut Fields<'_>, name: &str, default: &str| {
        let v = f.get(name).map_or(Ok(default.to_owned()), url_field);
        f.field(name, v, String::new())
    };
    let indexer_url = url(&mut f, "INDEXER_URL", "http://localhost:4013");
    let v = f.blank("OPS_URL").map(url_field).transpose();
    let ops_url = f.field("OPS_URL", v, None);
    let quote_max_age_ms = optional_int(&mut f, "QUOTE_MAX_AGE_MS", 100, 30_000);
    let dex_quote_depth = optional_int(&mut f, "DEX_QUOTE_DEPTH", 1, 200);
    let clob_fee_bps = optional_int(&mut f, "DEX_CLOB_FEE_BPS", 0, 9_999);
    let clob_settlement_cost = match f.get("DEX_CLOB_SETTLEMENT_COST").filter(|v| !v.is_empty()) {
        None => None,
        Some(v) if decimal_18(v) => Some(v.to_owned()),
        Some(_) => {
            let e = Err(
                "settlement cost is a decimal string with at most 18 decimal places".to_owned(),
            );
            f.field("DEX_CLOB_SETTLEMENT_COST", e, None)
        }
    };
    let v = external_venues(f.get("DEX_EXTERNAL_VENUES").unwrap_or("[]"));
    let external_venues = f.field("DEX_EXTERNAL_VENUES", v, Vec::new());
    let order_min_size = transform(&mut f, "DEX_ORDER_MIN_SIZE", settings::min_size);
    let order_restricted_tokens = transform(&mut f, "DEX_ORDER_RESTRICTED_TOKENS", |r| {
        settings::address_list(r, "DEX_ORDER_RESTRICTED_TOKENS")
    });
    let order_warn_tokens = transform(&mut f, "DEX_ORDER_WARN_TOKENS", |r| {
        settings::address_list(r, "DEX_ORDER_WARN_TOKENS")
    });
    let order_slippage_bps = transform(&mut f, "DEX_ORDER_SLIPPAGE_BPS", |r| {
        settings::bps(r, "DEX_ORDER_SLIPPAGE_BPS")
    });
    let order_oracle_max_age_ms = transform(&mut f, "DEX_ORDER_ORACLE_MAX_AGE_MS", |r| {
        settings::positive_int(r, "DEX_ORDER_ORACLE_MAX_AGE_MS")
    });
    let order_keeper_interval_ms = transform(&mut f, "DEX_ORDER_KEEPER_INTERVAL_MS", |r| {
        settings::positive_int(r, "DEX_ORDER_KEEPER_INTERVAL_MS")
    });
    let order_domain = transform(&mut f, "DEX_ORDER_DOMAIN", settings::domain);
    let auth_secret = transform(&mut f, "DEX_AUTH_SECRET", |r| Ok(js_trim(r).to_owned()));
    let auth_access_ttl_s = transform(&mut f, "DEX_AUTH_ACCESS_TTL_SECONDS", |r| {
        auth::parse_ttl(r, "DEX_AUTH_ACCESS_TTL_SECONDS")
    });
    let auth_refresh_ttl_s = transform(&mut f, "DEX_AUTH_REFRESH_TTL_SECONDS", |r| {
        auth::parse_ttl(r, "DEX_AUTH_REFRESH_TTL_SECONDS")
    });
    let order_cap_schedule = transform(&mut f, "DEX_ORDER_CAP_SCHEDULE", auth::parse_cap_schedule);
    let order_store_dir = f.blank("DEX_ORDER_STORE_DIR").map(str::to_owned);
    if clob_fee_bps.is_none() && clob_settlement_cost.is_some() {
        f.issues.push(
            "DEX_CLOB_FEE_BPS: DEX_CLOB_FEE_BPS is blank while DEX_CLOB_SETTLEMENT_COST is set. Refusing to publish a 0 bps schedule."
                .to_owned(),
        );
    }
    f.finish()?;
    Ok(DexEnv {
        node_env: base.node_env,
        app_env: base.app_env,
        log_level: base.log_level,
        service_name: base.service_name,
        otel_endpoint: otel.endpoint,
        otel_enabled: otel.enabled,
        http_host: http.host,
        http_port: http.port,
        edge_secret: edge.secret,
        edge_public_key: edge.public_key,
        edge_max_lifetime_seconds: edge.max_lifetime_seconds,
        edge_clock_skew_seconds: edge.clock_skew_seconds,
        indexer_url,
        ops_url,
        quote_max_age_ms,
        dex_quote_depth,
        clob_fee_bps,
        clob_settlement_cost,
        external_venues,
        order_min_size,
        order_restricted_tokens,
        order_warn_tokens,
        order_slippage_bps,
        order_oracle_max_age_ms,
        order_keeper_interval_ms,
        order_domain,
        auth_secret,
        auth_access_ttl_s,
        auth_refresh_ttl_s,
        order_cap_schedule,
        order_store_dir,
        raw: source.clone(),
    })
}

pub fn clob_costs(env: &DexEnv) -> Result<Option<(i64, Amount)>, String> {
    let cost = env
        .clob_settlement_cost
        .as_deref()
        .filter(|c| !c.is_empty());
    match (env.clob_fee_bps, cost) {
        (None, None) => Ok(None),
        (Some(fee), Some(cost)) => Ok(Some((fee, parse_amount(cost)?))),
        _ => Err("dex.clob_fee_unconfigured — DEX_CLOB_FEE_BPS and DEX_CLOB_SETTLEMENT_COST must be set together (from the venue), or omitted together. A lone default 0 understates cost.".to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Catches: removing assert_no_local_test_fixtures from svc-dex::env::load lets staging/prod boot on a ZZ stand-in sanctions list or screening fail-closed off.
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
                        .contains(service_kit::posture::LOCAL_TEST_FIXTURE_REFUSE_CODE),
                    "APP_ENV={app_env:?} {}={}: {}",
                    stand_in.0,
                    stand_in.1,
                    err.message
                );
            }
        }
    }
}
