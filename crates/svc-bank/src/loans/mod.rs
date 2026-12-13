pub mod adjustments;
pub mod apply;
pub mod book;
pub mod locks;
pub mod model;
pub mod ports;
pub mod prices;
pub mod reads;
pub mod risk;
pub mod router;
pub mod service;
pub mod sweep;

pub struct Wiring {
    pub settings: ports::Settings,
    pub prices: Box<dyn prices::PriceSource>,
    pub venue: Box<dyn ports::Venue>,
    pub affiliates: Box<dyn ports::Affiliates>,
    pub publish_margin_calls: bool,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            settings: ports::Settings::default(),
            prices: Box::new(prices::FixedPriceSource::empty()),
            venue: Box::new(ports::MarketMaker),
            affiliates: Box::new(ports::NoAffiliates),
            publish_margin_calls: false,
        }
    }
}
