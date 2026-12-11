pub mod desk;
pub mod funding;
pub mod holders;
pub mod router;

use postgres::GenericClient;
use service_kit::json::{self, Json};
use service_kit::schema::Value;

use crate::errors::Refusal;
use crate::loans::prices::{Marks, PriceSource};
use crate::partner::refuse;
use crate::spaces::space::pg;

pub struct NoRates;

impl PriceSource for NoRates {
    fn marks(&self, _: &[String], _: &str) -> Marks {
        Marks::new()
    }
}

pub struct Wiring {
    pub sanctions: Option<String>,
    pub simulator_allowed: bool,
    pub export_secret: Option<String>,
    pub rates: Box<dyn PriceSource>,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            sanctions: None,
            simulator_allowed: false,
            export_secret: None,
            rates: Box::new(NoRates),
        }
    }
}

pub struct Deps<'a> {
    pub cards: &'a crate::cards::Deps<'a>,
    pub moves: &'a crate::cards::moves::Moves<'a>,
    pub w: &'a Wiring,
}

impl<'a> Deps<'a> {
    pub fn new(moves: &'a crate::cards::moves::Moves<'a>, w: &'a Wiring) -> Deps<'a> {
        Deps {
            cards: moves.d,
            moves,
            w,
        }
    }
}

impl Deps<'_> {
    pub fn store(&self) -> &crate::db::Store {
        self.cards.store()
    }

    pub fn test(&self) -> bool {
        self.cards.issuer().programme().simulated
    }
}

pub const LIST: i64 = 50;

pub fn is_uuid(s: &str) -> bool {
    let groups: Vec<&str> = s.split('-').collect();
    groups.len() == 5
        && groups
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(g, n)| g.len() == n && g.bytes().all(|b| b.is_ascii_hexdigit()))
}

pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

pub fn assert_may_change(c: &mut impl GenericClient, actor: &str) -> Result<(), Refusal> {
    let role: Option<String> = c
        .query(
            "SELECT role FROM bank.card_programme_staff WHERE user_id = $1",
            &[&actor],
        )
        .map_err(|e| pg(&e))?
        .first()
        .map(|r| r.get(0));
    if role.as_deref() == Some("viewer") {
        return Err(refuse(
            "bank.card_programme_viewer",
            "Your card programme role is Viewer: you can read the programme but not change it (bank.card_programme_viewer)",
        ));
    }
    Ok(())
}

pub fn audit(
    c: &mut impl GenericClient,
    actor: &str,
    action: &str,
    target: &str,
    before: Option<&Json>,
    after: Option<&Json>,
) -> Result<(), Refusal> {
    let before = before.map(Json::compact);
    let after = after.map(Json::compact);
    c.execute(
        "INSERT INTO bank.card_programme_audit (actor, action, target, before, after) \
         VALUES ($1, $2, $3, $4::text::jsonb, $5::text::jsonb)",
        &[&actor, &action, &target, &before, &after],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn jsonb(text: &str) -> Result<Json, Refusal> {
    json::parse(text).map_err(|e| Refusal::Other(e.message))
}

pub fn safe_parse(
    name: &str,
    value: &Json,
) -> Result<Result<Json, Vec<service_kit::schema::Issue>>, Refusal> {
    match crate::door::inputs::parse_named(name, Value::from_json(value)).map_err(Refusal::Other)? {
        Ok(v) => Ok(Ok(v.to_json().unwrap_or(Json::Null))),
        Err(crate::door::inputs::Refused::Issues(i)) => Ok(Err(i)),
        Err(crate::door::inputs::Refused::Thrown(m)) => Err(Refusal::Other(m)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_uuid_is_five_hex_groups_of_any_case() {
        assert!(is_uuid("11111111-1111-4111-8111-11111111111A"));
        assert!(!is_uuid("11111111-1111-4111-8111-1111111111"));
        assert!(!is_uuid("placeholder"));
    }
}
