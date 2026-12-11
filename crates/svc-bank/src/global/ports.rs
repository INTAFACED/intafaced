pub type Live = bool;

pub const SWIFT_CHARGES: [&str; 3] = ["SHA", "OUR", "BEN"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Corridor {
    pub country: String,
    pub currency: String,
    pub delivery_methods: Vec<String>,
    pub min_amount: Option<String>,
    pub max_amount: Option<String>,
    pub cut_off_time: Option<String>,
    pub swift_charges: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BicHit {
    pub bic: String,
    pub bank_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FxQuote {
    pub rate: String,
    pub fee: String,
    pub fee_asset: String,
    pub receive_amount: String,
    pub valid_until: String,
    pub eta: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payout {
    pub send_id: String,
    pub idempotency_key: String,
    pub amount: String,
    pub asset_id: String,
    pub to_currency: String,
    pub recipient_id: String,
    pub quote_id: String,
    pub rate: String,
    pub receive_amount: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PayoutAnswer {
    Refused,
    Accepted {
        provider_ref: String,
        status: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PayoutLookup {
    NotPaid,
    Accepted {
        provider_ref: String,
        status: String,
    },
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StandInPayout {
    pub send_id: String,
    pub quote_id: String,
    pub asset_id: String,
    pub amount: String,
    pub to_currency: String,
    pub rate: String,
    pub receive_amount: String,
    pub conversions: i64,
    pub calls: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TravelRuleDecision {
    pub decided_by: String,
    pub required_fields: Vec<String>,
}

pub trait GlobalPorts: Send + Sync {
    fn stand_in(&self) -> Option<String> {
        None
    }
    fn stand_in_payout(&self, _send_id: &str) -> Option<StandInPayout> {
        None
    }
    fn review_waits(&self, _asset_id: &str, _amount: &str) -> Option<bool> {
        None
    }
    fn corridors_live(&self) -> Live;
    fn corridors(&self) -> Result<Vec<Corridor>, String>;
    fn bic_live(&self) -> Live;
    fn bic_lookup(&self, bic: &str) -> Result<Option<BicHit>, String>;
    fn fx_live(&self) -> Live;
    fn fx_quote(&self, asset: &str, amount: &str, to_currency: &str) -> Result<FxQuote, String>;
    fn payout_live(&self) -> Live;
    fn payout_covers(
        &self,
        _country: &str,
        _currency: &str,
        _delivery_method: &str,
    ) -> Option<Result<bool, String>> {
        None
    }
    fn payout_rail_id(&self) -> Result<String, String>;
    fn payout_submit(&self, payout: &Payout) -> Result<PayoutAnswer, String>;
    fn payout_lookup(
        &self,
        _send_id: &str,
        _idempotency_key: &str,
    ) -> Result<PayoutLookup, String> {
        Ok(PayoutLookup::Unknown)
    }
    fn travel_rule(&self) -> Option<TravelRuleDecision>;
}

pub struct EmptyPorts;

impl GlobalPorts for EmptyPorts {
    fn corridors_live(&self) -> Live {
        false
    }
    fn corridors(&self) -> Result<Vec<Corridor>, String> {
        Err("corridor catalogue is unset".to_owned())
    }
    fn bic_live(&self) -> Live {
        false
    }
    fn bic_lookup(&self, _bic: &str) -> Result<Option<BicHit>, String> {
        Err("BIC directory is unset".to_owned())
    }
    fn fx_live(&self) -> Live {
        false
    }
    fn fx_quote(&self, _: &str, _: &str, _: &str) -> Result<FxQuote, String> {
        Err("FX source is unset".to_owned())
    }
    fn payout_live(&self) -> Live {
        false
    }
    fn payout_rail_id(&self) -> Result<String, String> {
        Err("payout rail is unset".to_owned())
    }
    fn payout_submit(&self, _: &Payout) -> Result<PayoutAnswer, String> {
        Err("payout rail is unset".to_owned())
    }
    fn travel_rule(&self) -> Option<TravelRuleDecision> {
        None
    }
}
