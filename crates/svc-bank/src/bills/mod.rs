pub mod pay;
pub mod router;

pub struct Wiring {
    pub pay: pay::Wiring,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            pay: pay::Wiring::none(),
        }
    }
}

pub struct Deps<'a> {
    pub t: &'a crate::transfers::Deps<'a>,
    pub w: &'a Wiring,
}

impl Deps<'_> {
    pub fn store(&self) -> &crate::db::Store {
        self.t.store
    }

    pub fn now(&self) -> service_kit::time::Instant {
        self.t.now
    }
}

pub fn rail_boundary(rail_id: &str, asset_id: &str) -> crate::spaces::ports::LedgerAccount {
    crate::spaces::ports::LedgerAccount {
        owner_type: "treasury",
        owner_id: format!("rail:{rail_id}"),
        asset_id: asset_id.to_owned(),
        kind: "available",
        purpose: None,
    }
}
