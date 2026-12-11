//! The spaces slice (`PORT.md`): a person's own spaces and pots (`space`), pots shared with other people (`shared`), the
//! account home and the owner's tables (`home`), the reads they make of svc-ledger and svc-identity (`ports`), and the
//! calls (`router`).

pub mod home;
pub mod ports;
pub mod router;
pub mod shared;
pub mod space;

use ports::{Directory, Ledger, Lookups, NoDirectory, NoLedger};
use shared::Terms;
use space::Rules;

#[derive(Debug, Clone, Default)]
pub struct Tables {
    pub account_terms: Option<String>,
    pub currencies: Option<String>,
    pub plans: Option<String>,
    pub fees: Option<String>,
    pub dormancy: Option<String>,
}

pub struct Wiring {
    pub ledger: Box<dyn Ledger>,
    pub directory: Box<dyn Directory>,
    pub lookups: Lookups,
    pub rules: Rules,
    pub terms: Terms,
    pub tables: Tables,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            ledger: Box::new(NoLedger),
            directory: Box::new(NoDirectory),
            lookups: Lookups::default(),
            rules: Rules::default(),
            terms: Terms::default(),
            tables: Tables::default(),
        }
    }
}
