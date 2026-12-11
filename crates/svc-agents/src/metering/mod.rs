pub mod meter;
pub mod ports;
pub mod pricing;
pub mod review;
pub mod settle;
pub mod slice;
pub mod spend;

use ports::{Affiliates, Bus, Ledger, LedgerOnly, NoAffiliates, NoBus, NoLedger, UsagePayment};

pub struct Metering {
    pub fee_asset_id: String,
    pub window_minutes: i64,
    pub enabled: bool,
    pub module: String,
    pub producer: String,
    pub ledger: Box<dyn Ledger>,
    pub payment: Box<dyn UsagePayment>,
    pub affiliates: Box<dyn Affiliates>,
    pub bus: Box<dyn Bus>,
}

impl Metering {
    pub fn unwired(fee_asset_id: &str, window_minutes: i64) -> Metering {
        Metering {
            fee_asset_id: fee_asset_id.to_owned(),
            window_minutes,
            enabled: false,
            module: "agents".to_owned(),
            producer: "svc-agents".to_owned(),
            ledger: Box::new(NoLedger),
            payment: Box::new(LedgerOnly),
            affiliates: Box::new(NoAffiliates),
            bus: Box::new(NoBus),
        }
    }
}
