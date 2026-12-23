use std::collections::BTreeMap;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::CallSigner;

use crate::errors::Refusal;
use crate::partner::refuse;

const FETCH_MS: u64 = 3_000;

pub const CAPABILITIES: [&str; 5] = [
    "custody_crypto",
    "custody_fiat",
    "transfer_crypto",
    "transfer_fiat",
    "trade_crypto",
];

const FIAT_CODES: &[&str] = &[
    "AED", "AFN", "ALL", "AMD", "ANG", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT",
    "BGN", "BHD", "BND", "BOB", "BRL", "BSD", "BWP", "BZD", "CAD", "CDF", "CHF", "CLP", "CNY",
    "COP", "CRC", "CZK", "DKK", "DOP", "DZD", "EGP", "ETB", "EUR", "FJD", "GBP", "GEL", "GHS",
    "GMD", "GTQ", "GYD", "HKD", "HNL", "HRK", "HUF", "IDR", "ILS", "INR", "IQD", "ISK", "JMD",
    "JOD", "JPY", "KES", "KGS", "KHR", "KRW", "KWD", "KZT", "LAK", "LBP", "LKR", "LRD", "LSL",
    "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MUR", "MVR", "MWK", "MXN", "MYR", "MZN",
    "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "OMR", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN",
    "PYG", "QAR", "RON", "RSD", "RWF", "SAR", "SEK", "SGD", "SLE", "SRD", "SZL", "THB", "TND",
    "TRY", "TTD", "TWD", "TZS", "UAH", "UGX", "USD", "UYU", "UZS", "VND", "XAF", "XCD", "XOF",
    "XPF", "ZAR", "ZMW",
];

pub fn transfer_capability_for_asset(asset_id: &str) -> &'static str {
    let code = asset_id.trim().to_ascii_uppercase();
    if FIAT_CODES.binary_search(&code.as_str()).is_ok() {
        "transfer_fiat"
    } else {
        "transfer_crypto"
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KycCapabilityState {
    Unrequested,
    Pending,
    Active,
    Inactive,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KycGatesState {
    pub mapped: bool,
    pub capabilities: BTreeMap<String, KycCapabilityState>,
}

pub trait KycGates: Send + Sync {
    fn read(&self, user_id: &str) -> Result<KycGatesState, Refusal>;
}

pub fn assert_capability_active(
    gates: Option<&dyn KycGates>,
    user_id: &str,
    capability: &str,
    action: &str,
) -> Result<(), Refusal> {
    let Some(gates) = gates else {
        return Ok(());
    };
    let state = gates.read(user_id)?;
    match state.capabilities.get(capability) {
        Some(KycCapabilityState::Active) => Ok(()),
        Some(KycCapabilityState::Inactive) => Err(refuse(
            "bank.capability_inactive",
            format!(
                "Your {capability} capability was switched off by compliance, so {action} is refused"
            ),
        )),
        _ => Err(refuse(
            "bank.capability_required",
            format!("Your {capability} capability is not active, so {action} is refused"),
        )),
    }
}

pub struct UnconfiguredKycGates;

impl KycGates for UnconfiguredKycGates {
    fn read(&self, _user_id: &str) -> Result<KycGatesState, Refusal> {
        Err(refuse(
            "bank.kyc_gates_unset",
            "IDENTITY_URL is unset, so svc-bank cannot check KYC capabilities",
        ))
    }
}

pub struct IdentityKycGates {
    base_url: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

impl IdentityKycGates {
    pub fn new(base_url: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_owned(),
            signer,
            fetch,
        }
    }
}

fn unavailable(message: &str) -> Refusal {
    refuse("bank.kyc_gates_unavailable", message)
}

fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn parse_reply(body: &Json, expected_user: &str) -> Option<KycGatesState> {
    let data = body.get("result")?.get("data")?;
    let user_id = match data.get("userId")? {
        Json::String(s) => s.as_str(),
        _ => return None,
    };
    if !user_id.eq_ignore_ascii_case(expected_user) {
        return None;
    }
    let mapped = match data.get("mapped")? {
        Json::Bool(b) => *b,
        _ => return None,
    };
    let rows = match data.get("capabilities")? {
        Json::Array(a) if a.len() == CAPABILITIES.len() => a,
        _ => return None,
    };
    let mut capabilities = BTreeMap::new();
    for row in rows {
        let cap = match row.get("capability")? {
            Json::String(s) if CAPABILITIES.contains(&s.as_str()) => s.clone(),
            _ => return None,
        };
        let state = match row.get("state")? {
            Json::String(s) => match s.as_str() {
                "unrequested" => KycCapabilityState::Unrequested,
                "pending" => KycCapabilityState::Pending,
                "active" => KycCapabilityState::Active,
                "inactive" => KycCapabilityState::Inactive,
                _ => return None,
            },
            _ => return None,
        };
        if capabilities.insert(cap, state).is_some() {
            return None;
        }
    }
    if capabilities.len() != CAPABILITIES.len() {
        return None;
    }
    Some(KycGatesState {
        mapped,
        capabilities,
    })
}

impl KycGates for IdentityKycGates {
    fn read(&self, user_id: &str) -> Result<KycGatesState, Refusal> {
        let input = Json::obj([("userId", Json::str(user_id))]).compact();
        let route = format!("/trpc/kyc.gates.read?input={}", encode(&input));
        let headers = self
            .signer
            .sign("", "GET", &route, "")
            .map_err(|_| unavailable("identity could not sign kyc.gates.read"))?;
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}{route}", self.base_url),
                headers,
                body: None,
                timeout_ms: Some(FETCH_MS),
                refuse_redirect: false,
            })
            .map_err(|_| unavailable("identity did not answer kyc.gates.read"))?;
        if !res.ok() {
            return Err(unavailable(&format!(
                "identity refused kyc.gates.read ({})",
                res.status
            )));
        }
        let body = json::parse(&res.body)
            .map_err(|_| unavailable("identity answered kyc.gates.read with unreadable JSON"))?;
        parse_reply(&body, user_id).ok_or_else(|| {
            unavailable("identity answered kyc.gates.read off its published contract")
        })
    }
}
