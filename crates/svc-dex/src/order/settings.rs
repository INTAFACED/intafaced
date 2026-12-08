//! The price-trigger book's owner values (`order/trigger-settings.ts`, `order-signature.ts`'s `parseOrderDomain`). Blank
//! stays blank: each one refuses by name where it is used. A malformed one refuses to boot, with its own message.

use service_kit::json::{self, Json};
use service_kit::money::{js_trim, parse_amount};

/// `OrderDomain`: the EIP-712 domain an order is signed for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Domain {
    pub name: String,
    pub version: String,
    pub chain_id: i64,
    /// Lowercase, 20 bytes.
    pub verifying_contract: String,
}

/// `TriggerSettings`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Settings {
    pub min_size: Option<i128>,
    pub restricted_tokens: Option<Vec<String>>,
    pub warn_tokens: Option<Vec<String>>,
    pub slippage_bps: Option<i64>,
    pub oracle_max_age_ms: Option<i64>,
    pub order_domain: Option<Domain>,
}

const TIMER_MAX: i64 = 2_147_483_647;

/// `parseMinSizeEnv`.
pub fn min_size(raw: &str) -> Result<i128, String> {
    let parsed = parse_amount(js_trim(raw)).map_err(|_| {
        "DEX_ORDER_MIN_SIZE must be a decimal string with at most 18 decimal places".to_owned()
    })?;
    if parsed.is_negative() {
        return Err("DEX_ORDER_MIN_SIZE cannot be negative".to_owned());
    }
    Ok(parsed.scaled())
}

/// `parseAddressListEnv`: a JSON array of 20-byte addresses, lowercased, each once.
pub fn address_list(raw: &str, name: &str) -> Result<Vec<String>, String> {
    let not_list = || format!("{name} is not a JSON array of addresses");
    let parsed = json::parse(raw).map_err(|_| not_list())?;
    let Json::Array(items) = parsed else {
        return Err(not_list());
    };
    let mut out: Vec<String> = Vec::new();
    for item in items {
        match item {
            Json::String(s) if crate::inputs::is_address(&s) => {
                let lower = s.to_lowercase();
                if !out.contains(&lower) {
                    out.push(lower);
                }
            }
            _ => return Err(format!("{name} must be 0x addresses of 20 bytes")),
        }
    }
    Ok(out)
}

fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// `parseBpsEnv`.
pub fn bps(raw: &str, name: &str) -> Result<i64, String> {
    let t = js_trim(raw);
    let bad = || format!("{name} must be an integer from 0 to 10000");
    if !digits(t) {
        return Err(bad());
    }
    let n = t.parse::<i64>().map_err(|_| bad())?;
    if n > 10_000 {
        return Err(bad());
    }
    Ok(n)
}

/// `parsePositiveIntEnv`.
pub fn positive_int(raw: &str, name: &str) -> Result<i64, String> {
    let t = js_trim(raw);
    if !digits(t) {
        return Err(format!(
            "{name} must be a positive integer; blank does not start a timer"
        ));
    }
    match t.parse::<i64>() {
        Ok(n) if (1..=TIMER_MAX).contains(&n) => Ok(n),
        _ => Err(format!(
            "{name} must be a positive integer up to {TIMER_MAX}; blank does not start a timer"
        )),
    }
}

/// `parseOrderDomain`.
pub fn domain(raw: &str) -> Result<Domain, String> {
    let parsed = json::parse(raw).map_err(|_| "DEX_ORDER_DOMAIN is not JSON".to_owned())?;
    let Json::Object(_) = parsed else {
        return Err("DEX_ORDER_DOMAIN must be a JSON object".to_owned());
    };
    let text = |k: &str| match parsed.get(k) {
        Some(Json::String(s)) if !js_trim(s).is_empty() => Some(js_trim(s).to_owned()),
        _ => None,
    };
    let name = text("name").ok_or("DEX_ORDER_DOMAIN name is blank")?;
    let version = text("version").ok_or("DEX_ORDER_DOMAIN version is blank")?;
    let chain_id = match parsed.get("chainId") {
        #[expect(clippy::cast_possible_truncation, reason = "a positive safe integer")]
        Some(Json::Number(n)) if n.fract() == 0.0 && *n > 0.0 && *n <= 9_007_199_254_740_991.0 => {
            *n as i64
        }
        _ => return Err("DEX_ORDER_DOMAIN chainId must be a positive integer".to_owned()),
    };
    let contract = match parsed.get("verifyingContract") {
        Some(Json::String(s)) if !js_trim(s).is_empty() => js_trim(s).to_owned(),
        _ => return Err("DEX_ORDER_DOMAIN verifyingContract is blank".to_owned()),
    };
    if !crate::inputs::is_address(&contract) {
        return Err("DEX_ORDER_DOMAIN verifyingContract must be a 20-byte hex address".to_owned());
    }
    Ok(Domain {
        name,
        version,
        chain_id,
        verifying_contract: contract.to_lowercase(),
    })
}
