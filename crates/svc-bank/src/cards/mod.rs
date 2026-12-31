mod controls;
pub mod core;
pub mod issuer;
pub mod moves;
pub mod network;
mod purpose;
pub mod reads;
pub(crate) mod room;
pub mod router;
pub mod step_up;
pub mod terms;

use postgres::Row;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use self::issuer::Issuer;
use self::terms::CashbackRates;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::pg;

pub trait RankTier: Send + Sync {
    fn card_tier_of(&self, user_id: &str) -> Result<String, Refusal>;
}

pub struct NoRankTier;

impl RankTier for NoRankTier {
    fn card_tier_of(&self, _: &str) -> Result<String, Refusal> {
        Err(refuse(
            "bank.rank_unavailable",
            "IDENTITY_URL is unset, so the bank cannot read which card tier a rank gives",
        ))
    }
}

#[derive(Debug, Clone)]
pub struct Settings {
    pub module_enabled: bool,
    pub virtual_card_limit: Option<i64>,
    pub cashback_rates: Option<CashbackRates>,
    pub spend_assets: Option<Vec<String>>,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            module_enabled: true,
            virtual_card_limit: None,
            cashback_rates: None,
            spend_assets: None,
        }
    }
}

pub struct Wiring {
    pub issuer: Issuer,
    pub rank: Box<dyn RankTier>,
    pub holds: std::sync::Mutex<reads::CardHoldBook>,
    pub settings: Settings,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            issuer: Issuer::None,
            rank: Box::new(NoRankTier),
            holds: Default::default(),
            settings: Settings::default(),
        }
    }
}

pub struct Deps<'a> {
    pub t: &'a crate::transfers::Deps<'a>,
    pub w: &'a Wiring,
}

impl Deps<'_> {
    /// Read the remote decisions before taking a card slot. Inside it the
    /// partner reads only this owner's short-lived answers, including on retry.
    fn with_card_lock<T>(
        &self,
        card: &Card,
        mut f: impl FnMut(&Deps<'_>) -> Result<T, Refusal>,
    ) -> Result<T, Refusal> {
        let started = std::time::Instant::now();
        loop {
            let observed = self.t.custody.observe(&card.user_id);
            let custody = self.t.custody.observed(&observed);
            let transfers = crate::transfers::Deps {
                custody: &custody,
                ..*self.t
            };
            let local = Deps {
                t: &transfers,
                w: self.w,
            };
            let result = crate::locks::with_lock(self.store(), "card-notice", &card.id, || {
                if !observed.current() {
                    return Err(crate::partner::partner_down());
                }
                f(&local)
            });
            // Both callers have durable, uniquely keyed instructions. A long queue
            // can require fresh readings even to finish returning a late hold.
            if result.is_ok()
                || observed.current()
                || started.elapsed() >= std::time::Duration::from_secs(8)
            {
                return result;
            }
        }
    }

    pub fn store(&self) -> &crate::db::Store {
        self.t.store
    }

    pub fn now(&self) -> Instant {
        self.t.now
    }

    pub fn issuer(&self) -> &Issuer {
        &self.w.issuer
    }

    pub fn settings(&self) -> &Settings {
        &self.w.settings
    }

    pub fn assert_module_enabled(&self) -> Result<(), Refusal> {
        if self.w.settings.module_enabled {
            return Ok(());
        }
        Err(refuse(
            "bank.cards_disabled",
            "Cards module is disabled (BANK_CARDS_ENABLED / bank.cards)",
        ))
    }

    pub fn assert_issuer_may_mutate(&self) -> Result<(), Refusal> {
        match self.w.issuer.mutation_refuse() {
            None => Ok(()),
            Some(code) => Err(refuse(
                code,
                "card-sim is not a live issuer \u{2014} this deployment will not issue or authorise as if a BIN exists",
            )),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Address {
    pub name: String,
    pub line1: String,
    pub line2: Option<String>,
    pub city: String,
    pub region: Option<String>,
    pub postal_code: String,
    pub country: String,
}

impl Address {
    pub fn json(&self) -> Json {
        let opt = |v: &Option<String>| v.clone().map_or(Json::Null, Json::str);
        Json::obj([
            ("name", Json::str(self.name.clone())),
            ("line1", Json::str(self.line1.clone())),
            ("line2", opt(&self.line2)),
            ("city", Json::str(self.city.clone())),
            ("region", opt(&self.region)),
            ("postalCode", Json::str(self.postal_code.clone())),
            ("country", Json::str(self.country.clone())),
        ])
    }

    pub fn from_json(v: &Json) -> Option<Address> {
        let s = |k: &str| match v.get(k) {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        };
        Some(Address {
            name: s("name")?,
            line1: s("line1")?,
            line2: s("line2"),
            city: s("city")?,
            region: s("region"),
            postal_code: s("postalCode")?,
            country: s("country")?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Card {
    pub id: String,
    pub user_id: String,
    pub asset_id: String,
    pub settlement_asset_id: String,
    pub issuer: String,
    pub simulated: bool,
    pub issuer_ref: String,
    pub pan_tail: String,
    pub status: String,
    pub cashback_bps: i64,
    pub per_authorization_limit: Amount,
    pub daily_limit: Option<Amount>,
    pub monthly_limit: Option<Amount>,
    pub cash_limit: Option<Amount>,
    pub online: bool,
    pub contactless: bool,
    pub atm: bool,
    pub abroad: bool,
    pub card_type: String,
    pub shipping_address: Option<Address>,
    pub replaces_card_id: Option<String>,
    pub replaced_by_card_id: Option<String>,
    pub replace_reason: Option<String>,
    pub frozen_by: Option<String>,
    pub activated_at: Option<Instant>,
    pub uses_allowed: Option<i64>,
    pub design_id: Option<String>,
    pub delivery_speed: Option<String>,
    pub residence_country: Option<String>,
    pub purpose: Option<String>,
    pub only_merchant: Option<String>,
    pub only_category: Option<String>,
}

pub const CARD_COLS: &str = "id::text, user_id, asset_id, settlement_asset_id, issuer, simulated, issuer_ref, pan_tail, \
     status::text, cashback_bps::int8, per_authorization_limit::text, daily_limit::text, monthly_limit::text, \
     cash_limit::text, channel_online, channel_contactless, channel_atm, channel_abroad, card_type, \
     shipping_address::text, replaces_card_id::text, replaced_by_card_id::text, replace_reason, frozen_by, \
     floor(extract(epoch from activated_at) * 1000)::int8, uses_allowed::int8, design_id, delivery_speed, \
     residence_country, purpose, only_merchant, only_category";

fn amount_at(r: &Row, i: usize) -> Result<Amount, Refusal> {
    parse_amount(&r.try_get::<_, String>(i).map_err(|e| pg(&e))?).map_err(Refusal::Other)
}

fn opt_amount_at(r: &Row, i: usize) -> Result<Option<Amount>, Refusal> {
    r.try_get::<_, Option<String>>(i)
        .map_err(|e| pg(&e))?
        .map(|s| parse_amount(&s).map_err(Refusal::Other))
        .transpose()
}

impl Card {
    pub fn from_row(r: &Row) -> Result<Card, Refusal> {
        let g = |i: usize| -> Result<String, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
        let o = |i: usize| -> Result<Option<String>, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
        let b = |i: usize| -> Result<bool, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
        let card_type = g(18)?;
        let replace_reason = o(22)?.filter(|v| matches!(v.as_str(), "lost" | "stolen" | "damaged"));
        let frozen_by = o(23)?.filter(|v| matches!(v.as_str(), "owner" | "holder" | "operator"));
        Ok(Card {
            id: g(0)?,
            user_id: g(1)?,
            asset_id: g(2)?,
            settlement_asset_id: g(3)?,
            issuer: g(4)?,
            simulated: b(5)?,
            issuer_ref: g(6)?,
            pan_tail: g(7)?,
            status: g(8)?,
            cashback_bps: r.try_get(9).map_err(|e| pg(&e))?,
            per_authorization_limit: amount_at(r, 10)?,
            daily_limit: opt_amount_at(r, 11)?,
            monthly_limit: opt_amount_at(r, 12)?,
            cash_limit: opt_amount_at(r, 13)?,
            online: b(14)?,
            contactless: b(15)?,
            atm: b(16)?,
            abroad: b(17)?,
            card_type: if card_type == "physical" {
                card_type
            } else {
                "virtual".to_owned()
            },
            shipping_address: o(19)?
                .and_then(|t| json::parse(&t).ok())
                .and_then(|j| Address::from_json(&j)),
            replaces_card_id: o(20)?,
            replaced_by_card_id: o(21)?,
            replace_reason,
            frozen_by,
            activated_at: r
                .try_get::<_, Option<i64>>(24)
                .map_err(|e| pg(&e))?
                .map(Instant),
            uses_allowed: r.try_get(25).map_err(|e| pg(&e))?,
            design_id: o(26)?,
            delivery_speed: o(27)?,
            residence_country: o(28)?,
            purpose: o(29)?,
            only_merchant: o(30)?,
            only_category: o(31)?,
        })
    }

    pub fn inactive(&self) -> bool {
        self.activated_at.is_none()
    }

    pub fn shown_status(&self) -> &str {
        if self.status == "active" && self.inactive() {
            "inactive"
        } else {
            &self.status
        }
    }

    pub fn view(&self) -> Json {
        let amt = |a: Option<Amount>| a.map_or(Json::Null, |a| Json::str(format_amount(a)));
        let opt = |v: &Option<String>| v.clone().map_or(Json::Null, Json::str);
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            (
                "settlementAssetId",
                Json::str(self.settlement_asset_id.clone()),
            ),
            ("issuer", Json::str(self.issuer.clone())),
            ("simulated", Json::Bool(self.simulated)),
            ("panTail", Json::str(self.pan_tail.clone())),
            ("status", Json::str(self.shown_status())),
            ("cashbackBps", Json::int(self.cashback_bps)),
            (
                "perAuthorizationLimit",
                Json::str(format_amount(self.per_authorization_limit)),
            ),
            ("dailyLimit", amt(self.daily_limit)),
            ("monthlyLimit", amt(self.monthly_limit)),
            ("cashLimit", amt(self.cash_limit)),
            ("online", Json::Bool(self.online)),
            ("contactless", Json::Bool(self.contactless)),
            ("atm", Json::Bool(self.atm)),
            ("abroad", Json::Bool(self.abroad)),
            ("cardType", Json::str(self.card_type.clone())),
            (
                "shippingAddress",
                self.shipping_address
                    .as_ref()
                    .map_or(Json::Null, Address::json),
            ),
            (
                "usesAllowed",
                self.uses_allowed.map_or(Json::Null, Json::int),
            ),
            ("designId", opt(&self.design_id)),
            ("purpose", opt(&self.purpose)),
            ("onlyMerchant", opt(&self.only_merchant)),
            ("onlyCategory", opt(&self.only_category)),
            ("deliverySpeed", opt(&self.delivery_speed)),
            ("replacesCardId", opt(&self.replaces_card_id)),
            ("replacedByCardId", opt(&self.replaced_by_card_id)),
        ])
    }
}

pub fn card_not_found(card_id: &str) -> Refusal {
    refuse("bank.card_not_found", format!("Card {card_id} not found"))
}

pub fn card_or_none(
    c: &mut impl postgres::GenericClient,
    card_id: &str,
) -> Result<Option<Card>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {CARD_COLS} FROM bank.cards WHERE id = $1::text::uuid"),
            &[&card_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(Card::from_row).transpose()
}

pub fn card(c: &mut impl postgres::GenericClient, card_id: &str) -> Result<Card, Refusal> {
    card_or_none(c, card_id)?.ok_or_else(|| card_not_found(card_id))
}

pub fn read_card(d: &Deps<'_>, card_id: &str) -> Result<Card, Refusal> {
    crate::spaces::space::with(d.store(), |c| card(c, card_id))
}

pub fn own(d: &Deps<'_>, user_id: &str, card_id: &str) -> Result<Card, Refusal> {
    let card = read_card(d, card_id)?;
    crate::transfers::schedules::assert_self(user_id, &card.user_id)?;
    Ok(card)
}

pub fn note_status_event(
    tx: &mut postgres::Transaction<'_>,
    card_id: &str,
    status: &str,
    actor: &str,
) -> Result<(), Refusal> {
    tx.execute(
        "INSERT INTO bank.card_status_events (card_id, status, actor) VALUES ($1::text::uuid, $2, $3)",
        &[&card_id, &status, &actor],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn update_status(
    tx: &mut postgres::Transaction<'_>,
    card_id: &str,
    set: &str,
    params: &[&(dyn postgres::types::ToSql + Sync)],
    status: &str,
) -> Result<bool, Refusal> {
    if status != "closed" {
        let locked = tx
            .query_opt(
                "SELECT status::text FROM bank.cards WHERE id = $1::text::uuid FOR UPDATE",
                &[&card_id],
            )
            .map_err(|e| pg(&e))?;
        if locked.is_some_and(|r| r.get::<_, String>(0) == "closed") {
            return Err(refuse(
                "bank.card_not_active",
                "A closed card cannot be reopened",
            ));
        }
    }
    let mut all: Vec<&(dyn postgres::types::ToSql + Sync)> = vec![&card_id];
    all.extend_from_slice(params);
    let rows = tx
        .query(
            &format!(
                "UPDATE bank.cards c SET {set}, updated_at = now() \
                   FROM (SELECT id, status FROM bank.cards WHERE id = $1::text::uuid FOR UPDATE) o \
                  WHERE c.id = o.id RETURNING o.status::text"
            ),
            &all,
        )
        .map_err(|e| pg(&e))?;
    Ok(rows
        .first()
        .is_some_and(|r| r.get::<_, String>(0) != status))
}

pub struct StatusChange<'a> {
    pub card_id: &'a str,
    pub owner_user_id: &'a str,
    pub actor: Option<&'a str>,
    pub status: &'a str,
}

pub fn note_card_status(
    tx: &mut postgres::Transaction<'_>,
    change: &StatusChange<'_>,
) -> Result<(), Refusal> {
    use crate::spaces::shared::BANK_ACTOR;
    let link: Option<String> = tx
        .query(
            "SELECT space_id::text FROM bank.shared_pot_cards WHERE card_id = $1::text::uuid",
            &[&change.card_id],
        )
        .map_err(|e| pg(&e))?
        .first()
        .map(|r| r.get(0));
    let actor = change.actor.unwrap_or(BANK_ACTOR);
    if actor != BANK_ACTOR && actor != change.owner_user_id {
        let Some(space) = link.as_deref() else {
            return Err(refuse(
                "bank.card_not_found",
                "No card is linked to this pot",
            ));
        };
        if crate::spaces::shared::role_of(tx, space, actor)?.as_deref() != Some("contributor") {
            return Err(refuse(
                "bank.space_forbidden",
                "Only the owner and contributors of a shared pot can freeze its card",
            ));
        }
    }
    let Some(space) = link else {
        return Ok(());
    };
    let log = |tx: &mut postgres::Transaction<'_>, kind: &str, card: &str| -> Result<(), Refusal> {
        tx.execute(
            "INSERT INTO bank.shared_pot_activity (space_id, actor_user_id, kind, card_id) \
             VALUES ($1::text::uuid, $2, $3, $4::text::uuid)",
            &[&space, &actor, &kind, &card],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    };
    if change.status != "closed" {
        let kind = if change.status == "frozen" {
            "card_frozen"
        } else {
            "card_unfrozen"
        };
        return log(tx, kind, change.card_id);
    }
    log(tx, "card_unlinked", change.card_id)?;
    tx.execute(
        "DELETE FROM bank.shared_pot_cards WHERE card_id = $1::text::uuid",
        &[&change.card_id],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}
