pub mod service;

use service_kit::json::Json;
use service_kit::money::parse_amount;
use service_kit::schema::Value;

use super::Deps;
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;

pub struct Wiring {
    pub enabled: bool,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring { enabled: true }
    }
}

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn amount(v: &Value, key: &str) -> Result<service_kit::money::Amount, Refusal> {
    parse_amount(text(v, key)).map_err(Refusal::Other)
}

fn own_rule(d: &Deps<'_>, user: &str, rule_id: &str) -> Result<service::Rule, Refusal> {
    let rule = service::get(d, rule_id)?;
    if rule.user_id != user {
        return Err(refuse("bank.not_owner", "Not your auto-invest rule"));
    }
    Ok(rule)
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    let path = ctx.call.path;
    Some(match path {
        "autoInvest.policy" => Ok(service::policy(&d.w.auto_invest)),
        "autoInvest.list" => {
            let space = input.get("targetSpaceId").as_str();
            service::list(d, user, input.get("limit").as_number(), space)
                .map(|rules| Json::Array(rules.iter().map(service::Rule::json).collect()))
        }
        "autoInvest.createRoundUp" => (|| {
            crate::spaces::router::offers(d.t.partner, user, "pots")?;
            let granularity = amount(input, "granularity")?;
            service::create_round_up(
                d,
                &service::RoundUpAsk {
                    user_id: user,
                    asset_id: text(input, "assetId"),
                    granularity,
                    target_space_id: text(input, "targetSpaceId"),
                },
            )
            .map(|r| r.json())
        })(),
        "autoInvest.cancel" => (|| {
            let rule = own_rule(d, user, text(input, "ruleId"))?;
            service::cancel(d, &rule.id)?;
            Ok(Json::obj([("ok", Json::Bool(true))]))
        })(),
        _ => return None,
    })
}
