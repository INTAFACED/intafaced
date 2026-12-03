//! KYC capability gates (`kyc.gates.read`, I-kyc-compliance-07), asked of svc-identity per money-moving action.
//!
//! Service-signed `GET /trpc/kyc.gates.read?input={"userId":"..."}`. Any transport, status, off-contract or
//! wrong-user failure is `bank.kyc_gates_unavailable`; no `IDENTITY_URL` is `bank.kyc_gates_unset`. A capability
//! compliance switched off (`inactive`) refuses `bank.capability_inactive`; one not yet `active` refuses
//! `bank.capability_required`. Nothing is cached or copied.

use std::collections::BTreeMap;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::CallSigner;

use crate::errors::Refusal;
use crate::partner::refuse;

const FETCH_MS: u64 = 3_000;

/// The five capabilities declared by `packages/contracts/src/identity-kyc-capabilities.ts`.
pub const CAPABILITIES: [&str; 5] = [
    "custody_crypto",
    "custody_fiat",
    "transfer_crypto",
    "transfer_fiat",
    "trade_crypto",
];

/// ISO-4217 fiat codes matching `packages/config/src/fiat.ts`.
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

/// Whether moving `asset_id` requires `transfer_fiat` (ISO-4217 fiat) or `transfer_crypto`.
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
    /// The person's live capabilities now, or `bank.kyc_gates_unavailable` / `bank.kyc_gates_unset`.
    fn read(&self, user_id: &str) -> Result<KycGatesState, Refusal>;
}

/// Checks `capability` via `kyc.gates.read`. `None` is a test-only unwired seam; production always wires
/// `IdentityKycGates` or `UnconfiguredKycGates`.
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

/// No `IDENTITY_URL`: every ask refuses fail-closed.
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

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::http::{FetchError, HttpResponse};
    use std::sync::{Arc, Mutex};

    const USER: &str = "11111111-1111-4111-8111-111111116536";
    const SECRET: &str = "a-bank-kyc-gates-test-secret-32chars";

    struct StubFetch {
        seen: Arc<Mutex<Vec<String>>>,
        reply: Box<dyn Fn() -> Result<HttpResponse, FetchError> + Send + Sync>,
    }

    impl Fetch for StubFetch {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            self.seen.lock().unwrap().push(req.url.clone());
            (self.reply)()
        }
    }

    fn payload(user_id: &str, override_cap: Option<(&str, &str)>) -> String {
        let rows: Vec<Json> = CAPABILITIES
            .iter()
            .map(|c| {
                let state = match override_cap {
                    Some((cap, st)) if cap == *c => st,
                    _ => "active",
                };
                Json::obj([
                    ("capability", Json::str(*c)),
                    ("state", Json::str(state)),
                    ("grantedAt", Json::str("full")),
                    ("reasonCode", Json::Null),
                    ("reasonText", Json::Null),
                    ("changedAt", Json::Null),
                ])
            })
            .collect();
        Json::obj([(
            "result",
            Json::obj([(
                "data",
                Json::obj([
                    ("userId", Json::str(user_id)),
                    ("mapped", Json::Bool(true)),
                    ("capabilities", Json::Array(rows)),
                ]),
            )]),
        )])
        .compact()
    }

    fn client(
        reply: impl Fn() -> Result<HttpResponse, FetchError> + Send + Sync + 'static,
    ) -> (IdentityKycGates, Arc<Mutex<Vec<String>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let c = IdentityKycGates::new(
            "http://identity.test/",
            CallSigner::new("svc-bank", "svc-identity", SECRET, None),
            Box::new(StubFetch {
                seen: seen.clone(),
                reply: Box::new(reply),
            }),
        );
        (c, seen)
    }

    #[test]
    fn reads_trpc_kyc_gates_and_enforces_active_inactive_and_required() {
        let (c, seen) = client(|| {
            Ok(HttpResponse {
                status: 200,
                body: payload(USER, Some(("transfer_fiat", "inactive"))),
            })
        });
        assert_capability_active(Some(&c), USER, "transfer_crypto", "a withdrawal").unwrap();
        assert!(seen.lock().unwrap()[0].contains("/trpc/kyc.gates.read?input="));

        let Err(Refusal::Bank(err)) =
            assert_capability_active(Some(&c), USER, "transfer_fiat", "a cash-out")
        else {
            panic!("expected bank refusal");
        };
        assert_eq!(err.row.code, "bank.capability_inactive");

        let (pending, _) = client(|| {
            Ok(HttpResponse {
                status: 200,
                body: payload(USER, Some(("transfer_crypto", "pending"))),
            })
        });
        let Err(Refusal::Bank(err)) =
            assert_capability_active(Some(&pending), USER, "transfer_crypto", "a send")
        else {
            panic!("expected bank refusal");
        };
        assert_eq!(err.row.code, "bank.capability_required");
    }

    #[test]
    fn fails_closed_on_wrong_user_status_or_unconfigured() {
        let (wrong_user, _) = client(|| {
            Ok(HttpResponse {
                status: 200,
                body: payload("22222222-2222-4222-8222-222222222222", None),
            })
        });
        let Err(Refusal::Bank(err)) =
            assert_capability_active(Some(&wrong_user), USER, "transfer_fiat", "a cash-out")
        else {
            panic!("expected unavailable");
        };
        assert_eq!(err.row.code, "bank.kyc_gates_unavailable");

        let (not_found, _) = client(|| {
            Ok(HttpResponse {
                status: 404,
                body: "{}".to_owned(),
            })
        });
        let Err(Refusal::Bank(err)) =
            assert_capability_active(Some(&not_found), USER, "transfer_fiat", "a cash-out")
        else {
            panic!("expected unavailable");
        };
        assert_eq!(err.row.code, "bank.kyc_gates_unavailable");

        let Err(Refusal::Bank(err)) = assert_capability_active(
            Some(&UnconfiguredKycGates),
            USER,
            "transfer_fiat",
            "a cash-out",
        ) else {
            panic!("expected unset");
        };
        assert_eq!(err.row.code, "bank.kyc_gates_unset");
    }

    #[test]
    fn classifies_fiat_and_crypto_assets() {
        assert_eq!(transfer_capability_for_asset("EUR"), "transfer_fiat");
        assert_eq!(transfer_capability_for_asset("usd"), "transfer_fiat");
        assert_eq!(transfer_capability_for_asset("GBP"), "transfer_fiat");
        assert_eq!(transfer_capability_for_asset("USDC"), "transfer_crypto");
        assert_eq!(transfer_capability_for_asset("USDT"), "transfer_crypto");
        assert_eq!(transfer_capability_for_asset("BTC"), "transfer_crypto");
    }
}
