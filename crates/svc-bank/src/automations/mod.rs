pub mod auto_invest;
pub mod own_moves;
pub mod pay_yourself;
pub mod router;
pub mod rules;
pub mod sorter;

pub struct Wiring {
    pub rules: rules::Wiring,
    pub sorter: sorter::Wiring,
    pub auto_invest: auto_invest::Wiring,
    pub pay_yourself: pay_yourself::Wiring,
    pub own_moves: own_moves::Wiring,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            rules: rules::Wiring::none(),
            sorter: sorter::Wiring::none(),
            auto_invest: auto_invest::Wiring::none(),
            pay_yourself: pay_yourself::Wiring::none(),
            own_moves: own_moves::Wiring::none(),
        }
    }
}

pub struct Deps<'a> {
    pub t: &'a crate::transfers::Deps<'a>,
    pub w: &'a Wiring,
    pub earn: &'a crate::earn::Settings,
}

impl Deps<'_> {
    pub fn store(&self) -> &crate::db::Store {
        self.t.store
    }

    pub fn now(&self) -> service_kit::time::Instant {
        self.t.now
    }
}
