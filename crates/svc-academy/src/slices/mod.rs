pub mod assessment;
pub mod authoring;
pub mod certs;
pub mod community;
pub mod curriculum;
pub mod learner;
pub mod lobbies;
pub mod programme;

use service_kit::json::Json;

use crate::door::{Ctx, Slice};
use crate::errors::Refusal;
use crate::settings;

pub type Answer = Result<Option<Json>, Refusal>;

pub fn handle(ctx: &Ctx<'_>) -> Answer {
    match ctx.call.slice {
        Slice::Door => door(ctx),
        Slice::Curriculum => curriculum::handle(ctx),
        Slice::Lobbies => lobbies::handle(ctx),
        Slice::Authoring => authoring::handle(ctx),
        Slice::Learner => learner::handle(ctx),
        Slice::Assessment => assessment::handle(ctx),
        Slice::Certs => certs::handle(ctx),
        Slice::Community => community::handle(ctx),
        Slice::Programme => programme::handle(ctx),
    }
}

fn door(ctx: &Ctx<'_>) -> Answer {
    match ctx.call.path {
        "health" => Ok(Some(Json::obj([
            ("ok", Json::Bool(true)),
            ("service", Json::str("svc-academy")),
        ]))),
        "admin.settingsStatus" => Ok(Some(settings::status(ctx.settings))),
        _ => not_ported(ctx),
    }
}

pub fn not_ported(ctx: &Ctx<'_>) -> Answer {
    ctx.service()?;
    Err(Refusal::Internal {
        message: format!("svc-academy (Rust): {} is not ported yet", ctx.call.path),
        code: None,
    })
}
