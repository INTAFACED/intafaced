pub mod coach_run;
pub mod drafts;
pub mod grounding;
pub mod journal;
pub mod portfolio;
pub mod slice;
pub mod text;

use drafts::Warehouse;
use grounding::{Curriculum, NoCurriculum};
use journal::JournalReader;
use portfolio::{HoldingsLedger, Prices};

pub struct Advisors {
    pub curriculum: Box<dyn Curriculum>,
    pub portfolio_killed: bool,
    pub holdings: Option<(Box<dyn HoldingsLedger>, Box<dyn Prices>)>,
    pub warehouse: Warehouse,
    pub journal: Option<Box<dyn JournalReader>>,
}

impl Advisors {
    pub fn unwired() -> Advisors {
        Advisors {
            curriculum: Box::new(NoCurriculum),
            portfolio_killed: true,
            holdings: None,
            warehouse: Warehouse::default(),
            journal: None,
        }
    }
}
