pub use service_kit::server::serve;

use crate::wire::Wire;

pub type App = service_kit::server::App<Wire>;
