use service_kit::time::Instant;

use crate::errors::Refusal;

pub const ONRAMP_METHODS: [&str; 4] = ["card", "bank_transfer", "pay_by_bank", "wallet_pay"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteAsk {
    pub asset_id: String,
    pub amount: String,
    pub method: String,
    pub country: String,
}

/// `OnrampQuoteTerms`: the source's own decimals, checked by the quote before anything is kept. `expires_at` is
/// `None` for an expiry that is no date.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuoteTerms {
    pub pay_amount: String,
    pub fee: String,
    pub rate: String,
    pub pay_currency: Option<String>,
    pub expires_at: Option<Instant>,
    pub delivery_estimate: Option<String>,
}

pub trait QuoteSource: Send + Sync {
    fn quote(&self, ask: &QuoteAsk, now: Instant) -> Result<Option<QuoteTerms>, Refusal>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenAsk {
    pub onramp_id: String,
    pub quote_id: String,
    pub method: String,
    pub user_id: String,
    pub asset_id: String,
    pub amount: String,
    pub wallet_address: Option<String>,
    pub quote_expires_at: Option<Instant>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BankInstruction {
    pub reference: Option<String>,
    pub account_name: Option<String>,
    pub account_ref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Instruction {
    pub partner_rail: Option<String>,
    pub hosted_url: Option<String>,
    pub bank: Option<BankInstruction>,
}

pub trait PaymentPort: Send + Sync {
    fn loopback_pages(&self) -> bool {
        false
    }
    fn open(&self, ask: &OpenAsk, now: Instant) -> Result<Option<Instruction>, Refusal>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeeAsk {
    pub asset_id: String,
    pub amount: String,
    pub destination_ref: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeeTerms {
    pub fee: String,
    pub net_amount: String,
    pub expires_at: Option<Instant>,
}

pub trait FeeSource: Send + Sync {
    fn quote(&self, ask: &FeeAsk, now: Instant) -> Result<Option<FeeTerms>, Refusal>;
}
