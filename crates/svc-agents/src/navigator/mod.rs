pub mod onchain;
pub mod ports;
pub mod research;
pub mod run;
pub mod slice;
pub mod tools;

pub struct Navigator {
    pub trade_url: Option<String>,
    pub trade_data: Option<Box<dyn ports::TradeData>>,
    pub identity_session: Option<Box<dyn ports::IdentitySession>>,
    pub onchain: onchain::OnchainDeps,
    pub research: research::Research,
}

impl Navigator {
    pub fn unwired() -> Navigator {
        Navigator {
            trade_url: None,
            trade_data: None,
            identity_session: None,
            onchain: onchain::OnchainDeps::unwired(),
            research: research::Research::unwired(),
        }
    }
}
