use service_kit::json::{self, Json};
use service_kit::time::{Instant, js_date};

pub const CUSTODY_MODES: [&str; 2] = ["partner_holds", "wallet_pull"];
pub const CARD_TIERS: [&str; 4] = ["none", "standard", "metal", "obsidian"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reserve {
    NotRequired,
    Required { amount: String, asset_id: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FiguresAsOf {
    Now,
    At(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PartnerRates {
    pub in_asset: String,
    pub per_unit: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PartnerTerms {
    pub test: bool,
    pub custody_mode: Option<String>,
    pub spend_from: Option<Vec<String>>,
    pub reserve: Option<Reserve>,
    pub balances: Option<Vec<(String, String)>>,
    pub figures_as_of: Option<FiguresAsOf>,
    pub rates: Option<PartnerRates>,
}

impl PartnerTerms {
    pub fn nothing_reported() -> PartnerTerms {
        PartnerTerms {
            test: true,
            custody_mode: None,
            spend_from: None,
            reserve: None,
            balances: None,
            figures_as_of: None,
            rates: None,
        }
    }

    pub fn figures_as_of_at(&self, now: Instant) -> Option<Instant> {
        match &self.figures_as_of {
            None => None,
            Some(FiguresAsOf::Now) => Some(now),
            Some(FiguresAsOf::At(t)) => js_date(t),
        }
    }

    pub fn balance(&self, asset_id: &str) -> Option<&str> {
        self.balances
            .as_ref()?
            .iter()
            .find(|(a, _)| a == asset_id)
            .map(|(_, v)| v.as_str())
    }
}

pub fn is_asset_id(s: &str) -> bool {
    (2..=16).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

pub fn is_decimal(s: &str) -> bool {
    let (whole, frac) = s.split_once('.').map_or((s, None), |(w, f)| (w, Some(f)));
    !whole.is_empty()
        && whole.bytes().all(|b| b.is_ascii_digit())
        && frac.is_none_or(|f| (1..=18).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()))
}

fn above_zero(s: &str) -> bool {
    s.bytes().any(|b| (b'1'..=b'9').contains(&b))
}

pub fn dev_or_test(app_env: Option<&str>, node_env: Option<&str>) -> bool {
    matches!(app_env, Some("dev" | "test")) && node_env != Some("production")
}

fn obj(v: &Json) -> Option<&[(String, Json)]> {
    match v {
        Json::Object(f) => Some(f),
        _ => None,
    }
}

fn strict(fields: &[(String, Json)], known: &[&str]) -> Result<(), String> {
    match fields.iter().find(|(k, _)| !known.contains(&k.as_str())) {
        Some((k, _)) => Err(format!("unrecognized key {k}")),
        None => Ok(()),
    }
}

fn nullable<'a>(v: &'a Json, key: &str) -> Result<Option<&'a Json>, String> {
    match v.get(key) {
        None => Err(format!("{key}: Required")),
        Some(Json::Null) => Ok(None),
        Some(x) => Ok(Some(x)),
    }
}

fn optional<'a>(v: &'a Json, key: &str) -> Option<&'a Json> {
    match v.get(key) {
        None | Some(Json::Null) => None,
        Some(x) => Some(x),
    }
}

fn string_of<'a>(v: &'a Json, key: &str) -> Result<&'a str, String> {
    match v {
        Json::String(s) => Ok(s),
        _ => Err(format!("{key}: Expected string")),
    }
}

fn asset(v: &Json, key: &str) -> Result<String, String> {
    let s = string_of(v, key)?;
    if is_asset_id(s) {
        Ok(s.to_owned())
    } else {
        Err(format!("{key}: Invalid"))
    }
}

fn int_in(v: &Json, key: &str, lo: i64, hi: i64) -> Result<i64, String> {
    match v {
        Json::Number(n) => service_kit::json::whole(*n)
            .filter(|w| (lo..=hi).contains(w))
            .ok_or_else(|| format!("{key}: Invalid")),
        _ => Err(format!("{key}: Invalid")),
    }
}

fn decimal_record(v: &Json, key: &str, positive: bool) -> Result<Vec<(String, String)>, String> {
    let fields = obj(v).ok_or_else(|| format!("{key}: Expected object"))?;
    if fields.len() > 50 {
        return Err(format!("{key}: at most 50 assets"));
    }
    fields
        .iter()
        .map(|(k, x)| {
            if !is_asset_id(k) {
                return Err(format!("{key}.{k}: Invalid key"));
            }
            let s = string_of(x, key)?;
            if !is_decimal(s) || (positive && !above_zero(s)) {
                return Err(format!("{key}.{k}: Invalid"));
            }
            Ok((k.clone(), s.to_owned()))
        })
        .collect()
}

const SIM_PARTNER_ENV: &str = "BANK_CARD_SIM_PARTNER_JSON";

pub fn sim_partner_for(
    raw: Option<&str>,
    app_env: Option<&str>,
    node_env: Option<&str>,
) -> Result<PartnerTerms, String> {
    let Some(raw) = raw.filter(|r| !service_kit::money::js_trim(r).is_empty()) else {
        return Ok(PartnerTerms::nothing_reported());
    };
    if !dev_or_test(app_env, node_env) {
        return Err(format!(
            "{SIM_PARTNER_ENV} is the TEST partner card adapter's switches and refuses to start outside APP_ENV=dev or test, or under NODE_ENV=production"
        ));
    }
    let v = json::parse(raw).map_err(|_| format!("{SIM_PARTNER_ENV} is not JSON"))?;
    sim_partner(&v).map_err(|e| format!("{SIM_PARTNER_ENV} is not in shape: {e}"))
}

fn sim_partner(v: &Json) -> Result<PartnerTerms, String> {
    let fields = obj(v).ok_or("Expected object")?;
    strict(
        fields,
        &[
            "custodyMode",
            "spendFrom",
            "reserve",
            "balances",
            "figuresAsOf",
            "rates",
            // No longer read, and still named in settings written before they went.
            "lossLiability",
            "funder",
            "programmeFigures",
            "fundingAssetId",
            "fundingOffers",
            "secrets",
            "disputeRules",
        ],
    )?;
    let custody_mode = nullable(v, "custodyMode")?
        .map(|x| {
            let s = string_of(x, "custodyMode")?;
            if CUSTODY_MODES.contains(&s) {
                Ok(s.to_owned())
            } else {
                Err("custodyMode: Invalid enum value".to_owned())
            }
        })
        .transpose()?;
    let spend_from = nullable(v, "spendFrom")?
        .map(|x| {
            let Json::Array(items) = x else {
                return Err("spendFrom: Expected array".to_owned());
            };
            if items.is_empty() || items.len() > 50 {
                return Err("spendFrom: length".to_owned());
            }
            let list = items
                .iter()
                .map(|i| asset(i, "spendFrom"))
                .collect::<Result<Vec<_>, _>>()?;
            let mut seen = list.clone();
            seen.sort();
            seen.dedup();
            if seen.len() != list.len() {
                return Err("lists an asset twice in spendFrom".to_owned());
            }
            Ok(list)
        })
        .transpose()?;
    let reserve = nullable(v, "reserve")?
        .map(|x| {
            let f = obj(x).ok_or("reserve: Expected object")?;
            match x.get("required") {
                Some(Json::Bool(false)) => {
                    strict(f, &["required"])?;
                    Ok(Reserve::NotRequired)
                }
                Some(Json::Bool(true)) => {
                    strict(f, &["required", "amount", "assetId"])?;
                    let amount = string_of(x.get("amount").unwrap_or(&Json::Null), "amount")?;
                    if !is_decimal(amount) || !above_zero(amount) {
                        return Err("reserve.amount: Invalid".to_owned());
                    }
                    Ok(Reserve::Required {
                        amount: amount.to_owned(),
                        asset_id: asset(x.get("assetId").unwrap_or(&Json::Null), "assetId")?,
                    })
                }
                _ => Err("reserve: Invalid input".to_owned()),
            }
        })
        .transpose()?;
    let balances = nullable(v, "balances")?
        .map(|x| decimal_record(x, "balances", false))
        .transpose()?;
    let figures_as_of = nullable(v, "figuresAsOf")?
        .map(|x| {
            let s = string_of(x, "figuresAsOf")?;
            if s == "now" {
                Ok(FiguresAsOf::Now)
            } else if service_kit::zod::Ctx::new().datetime(s, &[]).is_some() {
                Ok(FiguresAsOf::At(s.to_owned()))
            } else {
                Err("figuresAsOf: Invalid".to_owned())
            }
        })
        .transpose()?;
    let rates = optional(v, "rates")
        .map(|x| {
            let f = obj(x).ok_or("rates: Expected object")?;
            strict(f, &["in", "perUnit"])?;
            Ok::<_, String>(PartnerRates {
                in_asset: asset(x.get("in").unwrap_or(&Json::Null), "in")?,
                per_unit: decimal_record(x.get("perUnit").unwrap_or(&Json::Null), "perUnit", true)?,
            })
        })
        .transpose()?;
    Ok(PartnerTerms {
        test: true,
        custody_mode,
        spend_from,
        reserve,
        balances,
        figures_as_of,
        rates,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CashbackRates {
    pub asset_id: String,
    pub rates: Vec<(String, i64)>,
}

impl CashbackRates {
    pub fn rate(&self, tier: &str) -> Option<i64> {
        self.rates.iter().find(|(t, _)| t == tier).map(|(_, b)| *b)
    }
}

pub fn parse_cashback_rates(raw: Option<&str>) -> Option<CashbackRates> {
    let raw = raw.filter(|r| !service_kit::money::js_trim(r).is_empty())?;
    let v = json::parse(raw).ok()?;
    strict(obj(&v)?, &["assetId", "rates"]).ok()?;
    let asset_id = asset(v.get("assetId")?, "assetId").ok()?;
    let rf = obj(v.get("rates")?)?;
    let rates = rf
        .iter()
        .map(|(k, x)| {
            CARD_TIERS.contains(&k.as_str()).then_some(())?;
            Some((k.clone(), int_in(x, k, 0, 10_000).ok()?))
        })
        .collect::<Option<Vec<_>>>()?;
    if rates.is_empty() {
        return None;
    }
    Some(CashbackRates { asset_id, rates })
}

pub fn parse_spend_assets(raw: Option<&str>) -> Option<Vec<String>> {
    let raw = raw?;
    if service_kit::money::js_trim(raw).is_empty() {
        return None;
    }
    let ids: Vec<String> = raw
        .split(',')
        .map(|s| service_kit::money::js_trim(s).to_owned())
        .collect();
    let mut seen = ids.clone();
    seen.sort();
    seen.dedup();
    if ids.iter().any(|i| !is_asset_id(i)) || seen.len() != ids.len() {
        return None;
    }
    Some(ids)
}

/// How many open virtual cards one person may hold, from the card programme's `limits.virtual`.
pub fn parse_virtual_card_limit(raw: Option<&str>) -> Option<i64> {
    let v = json::parse(raw?).ok()?;
    int_in(v.get("limits")?.get("virtual")?, "virtual", 0, 1000).ok()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn the_virtual_card_limit_is_a_whole_number_from_the_card_programme() {
        let limit = |raw| parse_virtual_card_limit(Some(raw));
        assert_eq!(limit(r#"{"limits":{"virtual":3,"physical":1}}"#), Some(3));
        assert_eq!(limit(r#"{"limits":{"virtual":0}}"#), Some(0));
        for wrong in [
            "",
            "{",
            "{}",
            r#"{"limits":{}}"#,
            r#"{"limits":{"virtual":-1}}"#,
            r#"{"limits":{"virtual":1.5}}"#,
            r#"{"limits":{"virtual":"3"}}"#,
        ] {
            assert_eq!(limit(wrong), None, "{wrong}");
        }
        assert_eq!(parse_virtual_card_limit(None), None);
    }

    #[test]
    fn blank_partner_switches_report_nothing_and_any_switch_outside_dev_or_test_refuses_to_start() {
        assert_eq!(
            sim_partner_for(None, Some("prod"), None).unwrap(),
            PartnerTerms::nothing_reported()
        );
        assert!(sim_partner_for(Some("{}"), Some("staging"), None).is_err());
        assert!(sim_partner_for(Some("{}"), Some("test"), Some("production")).is_err());
        assert!(sim_partner_for(Some("{}"), Some("test"), None).is_err());
    }

    #[test]
    fn a_full_set_of_partner_switches_reads_back_and_a_twice_listed_asset_refuses() {
        let raw = r#"{"custodyMode":"partner_holds","spendFrom":["USDC","BTC"],"reserve":{"required":false},"balances":{"USDC":"10"},"figuresAsOf":"now"}"#;
        let t = sim_partner_for(Some(raw), Some("test"), None).unwrap();
        assert_eq!(t.balance("USDC"), Some("10"));
        assert_eq!(t.reserve, Some(Reserve::NotRequired));
        assert!(
            sim_partner_for(
                Some(&raw.replace("\"BTC\"]", "\"USDC\"]")),
                Some("test"),
                None
            )
            .is_err()
        );
    }

    #[test]
    fn cashback_rates_need_a_tier_and_a_known_one() {
        assert_eq!(
            parse_cashback_rates(Some(r#"{"assetId":"IFC","rates":{"metal":100}}"#))
                .unwrap()
                .rate("metal"),
            Some(100)
        );
        assert!(parse_cashback_rates(Some(r#"{"assetId":"IFC","rates":{}}"#)).is_none());
        assert!(parse_cashback_rates(Some(r#"{"assetId":"IFC","rates":{"gold":1}}"#)).is_none());
    }
}
