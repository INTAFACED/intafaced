pub mod ambassadors;
pub mod paper;
pub mod tournaments;

use crate::db::Store;
use crate::door::Ctx;
use crate::errors::Refusal;

pub fn method(ctx: &Ctx<'_>) -> Result<(), Refusal> {
    match ctx.store {
        Store::Refuses(r) => Err(r.clone()),
        Store::Pool(_) | Store::Down(_) => Ok(()),
    }
}
