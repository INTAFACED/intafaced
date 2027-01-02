pub mod auto_invest;
pub mod bank;
mod bill_wait;
mod dated;
pub(crate) mod new_payee;
pub mod own_moves;
pub mod pay_yourself;
pub mod router;
mod spent;

pub struct Wiring {
    pub auto_invest: auto_invest::Wiring,
    pub pay_yourself: pay_yourself::Wiring,
    pub own_moves: own_moves::Wiring,
    /// Who keeps the payments out of people's own wallets. None: a shop is paid from Spending only.
    pub spends: Option<bank::Spends>,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            auto_invest: auto_invest::Wiring::none(),
            pay_yourself: pay_yourself::Wiring::none(),
            own_moves: own_moves::Wiring::none(),
            spends: None,
        }
    }
}

pub struct Deps<'a> {
    pub monthly_bills: bool,
    pub transfer_bank_available: bool,
    pub t: &'a crate::transfers::Deps<'a>,
    pub w: &'a Wiring,
    pub transfer_bank: Option<&'a bank::Bank>,
    /// Whoever takes dollars for a shop's own wallet. None: there is no till in dollars here.
    pub(crate) counter: Option<&'a crate::cards::network::SalesLine>,
}

impl Deps<'_> {
    /// A person can still skip a month locally while the transfer bank is offline.
    pub(crate) fn can_pay_monthly(&self) -> bool {
        self.monthly_bills && self.transfer_bank_available
    }

    pub fn store(&self) -> &crate::db::Store {
        self.t.store
    }

    pub fn now(&self) -> service_kit::time::Instant {
        self.t.now
    }
}
