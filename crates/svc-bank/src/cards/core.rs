use postgres::GenericClient;
use service_kit::edge::Principal;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::Value;

use super::{
    CARD_COLS, Card, Deps, StatusChange, card, card_or_none, note_card_status, note_status_event,
    own, update_status,
};
use super::{purpose::Purpose, step_up as gate};
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{in_tx, owner_list_limit, pg, with};

pub fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

pub fn opt_text<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).as_str()
}

pub fn bool_of(v: &Value, key: &str) -> bool {
    matches!(v.get(key), Value::Bool(true))
}

pub fn amount_of(s: &str) -> Result<Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

pub fn programme_json(d: &Deps<'_>) -> Json {
    let p = d.issuer().programme();
    Json::obj([
        ("id", Json::str(p.id)),
        ("simulated", Json::Bool(p.simulated)),
        ("displayName", Json::str(p.display_name)),
    ])
}

// Read every open approval on the displayed cards, including approvals
// older than the page of recent notices. Only a completed ask is a yes.
fn listed_cards(c: &mut impl GenericClient, user: &str, page: i64) -> Result<Json, Refusal> {
    let cards = cards_page(c, user, page)?;
    let mut open: std::collections::BTreeMap<String, Vec<Json>> = std::collections::BTreeMap::new();
    for r in c
        .query(
            "SELECT a.card_id::text,a.seq::text,a.body::jsonb#>>'{shop,name}',s.held,a.at_ms
        FROM bank.cards c JOIN bank.purchase_status s ON s.card_id=c.id
        JOIN bank.card_notices a ON a.card_id=c.id AND a.event_id=s.purchase
        WHERE c.user_id=$1 AND s.held>0 AND a.notice='ask' AND a.done AND a.hold>0
        ORDER BY a.seq DESC",
            &[&user],
        )
        .map_err(|e| pg(&e))?
    {
        let minor: i64 = r.get(3);
        open.entry(r.get(0)).or_default().push(Json::obj([
            ("id", Json::str(r.get::<_, String>(1))),
            (
                "to",
                Json::str(
                    r.get::<_, Option<String>>(2)
                        .unwrap_or_else(|| "Card purchase".to_owned()),
                ),
            ),
            (
                "amount",
                Json::str(format!("{}.{:02}", minor / 100, minor % 100)),
            ),
            (
                "since",
                Json::str(service_kit::time::Instant(r.get(4)).iso()),
            ),
        ]));
    }
    Ok(Json::Array(
        cards
            .iter()
            .map(|card| {
                let mut entry = card.view();
                if let Json::Object(fields) = &mut entry {
                    fields.push((
                        "approved".to_owned(),
                        Json::Array(open.remove(&card.id).unwrap_or_default()),
                    ));
                }
                entry
            })
            .collect(),
    ))
}

pub fn cards_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(limit, "bank.cards_list_limit_unset", "cards.list")
}

pub fn cards_page(
    c: &mut impl GenericClient,
    user_id: &str,
    page: i64,
) -> Result<Vec<Card>, Refusal> {
    c.query(
        &format!("SELECT {CARD_COLS} FROM bank.cards WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2"),
        &[&user_id, &page],
    )
    .map_err(|e| pg(&e))?
    .iter()
    .map(Card::from_row)
    .collect()
}

fn assert_under_count(
    c: &mut impl GenericClient,
    user_id: &str,
    limit: Option<i64>,
) -> Result<(), Refusal> {
    let Some(limit) = limit else { return Ok(()) };
    let held: i64 = c
        .query_one(
            "SELECT count(*)::int8 FROM bank.cards WHERE user_id = $1 AND card_type = 'virtual' AND status <> 'closed'",
            &[&user_id],
        )
        .map_err(|e| pg(&e))?
        .get(0);
    if held >= limit {
        return Err(refuse(
            "bank.card_count_limit",
            format!(
                "You already hold {held} virtual card{}; the limit is {limit}.",
                if held == 1 { "" } else { "s" }
            ),
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Default)]
pub struct IssueAsk {
    pub card_id: String,
    pub user_id: String,
    pub asset_id: String,
    pub per_authorization_limit: Amount,
}

fn by_issuer_ref(
    c: &mut impl GenericClient,
    issuer: &str,
    issuer_ref: &str,
) -> Result<Option<Card>, Refusal> {
    c.query(
        &format!("SELECT {CARD_COLS} FROM bank.cards WHERE issuer = $1 AND issuer_ref = $2"),
        &[&issuer, &issuer_ref],
    )
    .map_err(|e| pg(&e))?
    .first()
    .map(Card::from_row)
    .transpose()
}

pub fn issue(d: &Deps<'_>, ask: &IssueAsk) -> Result<Card, Refusal> {
    issue_purpose(d, ask, &Purpose::default())
}

fn issue_purpose(d: &Deps<'_>, ask: &IssueAsk, p: &Purpose<'_>) -> Result<Card, Refusal> {
    d.assert_module_enabled()?;
    d.assert_issuer_may_mutate()?;
    if ask.per_authorization_limit <= Amount::ZERO {
        return Err(refuse(
            "bank.card_limit_exceeded",
            "A card needs a positive per-authorisation limit",
        ));
    }
    // This starter preset is the sign-in flow. A later change to its name
    // or ceiling must not make a second device create another starter card.
    let starter = d.issuer().sim_partner().is_some()
        && ask.asset_id == "USDC"
        && p.name == Some("Everyday")
        && p.design == Some("dragon")
        && p.merchant.is_none()
        && p.category.is_none()
        && p.replaces.is_none()
        && format_amount(ask.per_authorization_limit) == "100";
    let limit = d.settings().virtual_card_limit;
    with(d.store(), |c| {
        if !starter && p.replaces.is_none() && card_or_none(c, &ask.card_id)?.is_none() {
            assert_under_count(c, &ask.user_id, limit)?;
        }
        Ok(())
    })?;
    // The simulated issuer is local. Only the owner check goes outside.
    crate::locks::with_fresh_lock(
        d.store(),
        "card-count",
        &ask.user_id,
        || d.t.custody.observe(&ask.user_id),
        |observed| {
            crate::transfers::ports::assert_security_lock_open(
                &observed,
                &ask.user_id,
                "a new card",
            )?;
            issue_checked(d, ask, p, starter, limit)
        },
    )
}

fn issue_checked(
    d: &Deps<'_>,
    ask: &IssueAsk,
    p: &Purpose<'_>,
    starter: bool,
    limit: Option<i64>,
) -> Result<Card, Refusal> {
    let handle = d.issuer().issue(&ask.card_id)?;
    let programme = d.issuer().programme();
    let per = format_amount(ask.per_authorization_limit);
    let now = d.now().0;
    let inserted = in_tx(d.store(), |tx| {
        let lock = format!("card-count:{}", ask.user_id);
        // An older process can still own the old transaction lock.
        if !tx
            .query_one("SELECT pg_try_advisory_xact_lock(hashtext($1))", &[&lock])
            .map_err(|e| pg(&e))?
            .get::<_, bool>(0)
        {
            return Err(crate::partner::partner_down());
        }
        if starter && let Some(existing)=tx.query_opt(&format!(
            "SELECT {CARD_COLS} FROM bank.cards WHERE user_id=$1 AND issuer='card-sim' AND simulated
            AND card_type='virtual' AND asset_id='USDC' ORDER BY (status='closed'),created_at,id LIMIT 1"
        ),&[&ask.user_id]).map_err(|e|pg(&e))? {
            let current=Card::from_row(&existing)?;
            if current.status=="closed" {return Err(super::card_not_found(&ask.card_id))}
            return Ok(Some(current));
        }
        if card_or_none(tx, &ask.card_id)?.is_none() {
            if let Some(old) = p.replaces {
                // A replacement always follows a deliberate closure by the owner.
                // Lock the predecessor before linking it, including simultaneous requests.
                let ok=tx.query_opt("SELECT 1 FROM bank.cards WHERE id=$1::text::uuid AND user_id=$2 AND status='closed' AND simulated AND card_type='virtual' AND replaced_by_card_id IS NULL AND asset_id=$3 FOR UPDATE NOWAIT",&[&old,&ask.user_id,&ask.asset_id]).map_err(|e|pg(&e))?;
                if ok.is_none() || !programme.simulated {
                    return Err(super::card_not_found(old));
                }
            }
            assert_under_count(tx, &ask.user_id, limit)?;
        }
        let created=tx.query(
            &format!(
                "INSERT INTO bank.cards (id, user_id, asset_id, settlement_asset_id, issuer, simulated, issuer_ref, pan_tail, \
                   per_authorization_limit, card_type, activated_at,purpose,only_merchant,only_category,design_id,replaces_card_id) \
                 VALUES ($1::text::uuid, $2, $3, $3, $4, $5, $6, $7, $8::text::numeric, 'virtual', \
                   to_timestamp($9::int8 / 1000.0),$10,$11,$12,$13,$14::text::uuid) \
                 ON CONFLICT (issuer, issuer_ref) DO NOTHING RETURNING {CARD_COLS}"
            ),
            &[
                &ask.card_id,
                &ask.user_id,
                &ask.asset_id,
                &programme.id,
                &programme.simulated,
                &handle.issuer_ref,
                &handle.pan_tail,
                &per,
                &now, &p.name,&p.merchant,&p.category,&p.design,&p.replaces,
            ],
        )
        .map_err(|e| pg(&e))?
        .first()
        .map(Card::from_row)
        .transpose()?;
        if let (Some(old), Some(new)) = (p.replaces, created.as_ref()) {
            tx.execute("UPDATE bank.cards SET replaced_by_card_id=$2::text::uuid,replace_reason='lost' WHERE id=$1::text::uuid",&[&old,&new.id]).map_err(|e|pg(&e))?;
        }
        Ok(created)
    })?;
    match inserted {
        Some(card) => Ok(card),
        None => with(d.store(), |c| {
            by_issuer_ref(c, programme.id, &handle.issuer_ref)
        })?
        .filter(|card| {
            card.user_id == ask.user_id
                && card.asset_id == ask.asset_id
                && card.per_authorization_limit == ask.per_authorization_limit
                && card.purpose.as_deref() == p.name
                && card.only_category.as_deref() == p.category
                && card.only_merchant.as_deref() == p.merchant
                && card.design_id.as_deref() == p.design
                && card.replaces_card_id.as_deref() == p.replaces
        })
        .ok_or_else(|| refuse("bank.card_not_found", "Card could not be issued")),
    }
}

pub fn set_status(
    d: &Deps<'_>,
    card_id: &str,
    status: &str,
    actor: Option<&str>,
) -> Result<Card, Refusal> {
    let before = with(d.store(), |c| card(c, card_id))?;
    if status != "active" {
        return crate::locks::with_lock(d.store(), "card-notice", &before.id, || {
            set_locked(d, &before.id, status, actor)
        });
    }
    crate::locks::with_fresh_lock(
        d.store(),
        "card-notice",
        &before.id,
        || d.t.custody.observe(&before.user_id),
        |observed| {
            crate::transfers::ports::assert_security_lock_open(
                &observed,
                &before.user_id,
                "unfreezing a card",
            )?;
            set_locked(d, &before.id, status, actor)
        },
    )
}

fn set_locked(
    d: &Deps<'_>,
    card_id: &str,
    status: &str,
    actor: Option<&str>,
) -> Result<Card, Refusal> {
    let card = with(d.store(), |c| card(c, card_id))?;
    if card.status == "closed" && status != "closed" {
        return Err(refuse(
            "bank.card_not_active",
            "A closed card cannot be reopened",
        ));
    }
    let operator_frozen = card.frozen_by.as_deref() == Some("operator");
    if operator_frozen && status == "active" {
        return Err(refuse(
            "bank.card_operator_frozen",
            "An operator froze this card. The owner cannot lift that freeze (bank.card_operator_frozen)",
        ));
    }
    if operator_frozen && status == "frozen" {
        return Ok(card);
    }
    d.issuer().set_status()?;
    let actor = actor.unwrap_or(&card.user_id);
    let by_owner = actor == card.user_id;
    let frozen_by: Option<&str> =
        (status == "frozen").then_some(if by_owner { "owner" } else { "holder" });
    in_tx(d.store(), |tx| {
        let changed = update_status(
            tx,
            card_id,
            "status = $2::text::bank.card_status, frozen_by = $3",
            &[&status, &frozen_by],
            status,
        )?;
        if changed {
            note_status_event(
                tx,
                card_id,
                status,
                if by_owner { "owner" } else { "holder" },
            )?;
            note_card_status(
                tx,
                &StatusChange {
                    card_id,
                    owner_user_id: &card.user_id,
                    actor: Some(actor),
                    status,
                },
            )?;
        }
        Ok(())
    })?;
    with(d.store(), |c| super::card(c, card_id))
}

pub fn freeze_for_holder(d: &Deps<'_>, card_id: &str, user_id: &str) -> Result<Json, Refusal> {
    let frozen = set_status(d, card_id, "frozen", Some(user_id))?;
    Ok(Json::obj([
        ("cardId", Json::str(frozen.id.clone())),
        ("panTail", Json::str(frozen.pan_tail.clone())),
        ("status", Json::str(frozen.status.clone())),
        (
            "frozenBy",
            frozen.frozen_by.clone().map_or(Json::Null, Json::str),
        ),
    ]))
}

fn principal<'a>(ctx: &'a Ctx<'_>) -> Result<&'a Principal, Refusal> {
    ctx.principal.ok_or_else(|| {
        Refusal::Other("a scoped call reached the slice with no principal".to_owned())
    })
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let input = &ctx.input;
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let card_id = text(input, "cardId");
    Some(match ctx.call.path {
        "cards.programme" => Ok(programme_json(d)),
        "cards.list" => cards_list_limit(input.get("limit").as_number())
            .and_then(|page| with(d.store(), |c| listed_cards(c, user, page))),
        "cards.changeLimits" => super::controls::change(d, ctx),
        "cards.issue" => (|| {
            let p = principal(ctx)?;
            let asset_id = text(input, "assetId");
            let per_text = text(input, "perAuthorizationLimit");
            let purpose = Purpose::read(input)?;
            let mut binding = gate::issue(user, card_id, asset_id, per_text);
            purpose.bind(&mut binding.fields);
            if gate::enforced(d) {
                gate::require(d, p, &binding, opt_text(input, "stepUpApprovalId"), true)?;
            }
            let card = issue_purpose(
                d,
                &IssueAsk {
                    card_id: card_id.to_owned(),
                    user_id: user.to_owned(),
                    asset_id: asset_id.to_owned(),
                    per_authorization_limit: amount_of(per_text)?,
                },
                &purpose,
            )?;
            Ok(card.view())
        })(),
        "cards.setStatus" => (|| {
            let card = own(d, user, card_id)?;
            let status = text(input, "status");
            if gate::enforced(d) && status == "active" && card.status != "active" {
                gate::require(
                    d,
                    principal(ctx)?,
                    &gate::unfreeze(user, card_id, &card.status),
                    opt_text(input, "stepUpApprovalId"),
                    false,
                )?;
            }
            let updated = set_status(d, card_id, status, Some(user))?;
            Ok(Json::obj([
                ("id", Json::str(updated.id)),
                ("status", Json::str(updated.status)),
            ]))
        })(),
        _ => return None,
    })
}
