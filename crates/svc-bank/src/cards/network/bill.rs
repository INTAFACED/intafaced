//! A bill is a capability to see the shop and amount. Its code contains no account details.
//! A new attempt is possible only after an unambiguous refusal of the last one.
mod worker;
use super::Receiver;
use crate::{
    cards::{Deps, core::text, own},
    door::Ctx,
    errors::Refusal,
    partner::refuse,
    spaces::space::{pg, with},
};
use service_kit::json::Json;
pub(crate) use worker::run;

fn unavailable() -> Refusal {
    refuse(
        "bank.partner_unset",
        "This checkout isn’t available. No new payment was sent.",
    )
}
struct Bill {
    id: String,
    shop: String,
    category: String,
    minor: String,
    expired: bool,
    started: bool,
    mine: bool,
    seller: bool,
    card: Option<String>,
    state: String,
    held: i64,
    attempt: Option<String>,
}

impl Bill {
    fn read(d: &Deps<'_>, id: &str, user: &str) -> Result<Self, Refusal> {
        with(d.store(), |c| {
            let row=c.query_opt("SELECT id::text,shop,category,minor::text,expired,payer_id IS NOT NULL,coalesce(payer_id=$2,false),owner_id=$2,
                CASE WHEN payer_id=$2 THEN card_id::text END,CASE WHEN (open_hold>0 AND state='expired') OR
                    (state='paid' AND EXISTS(SELECT 1 FROM bank.test_bills b WHERE b.id=s.id AND b.pass_return))
                    THEN 'checking' ELSE state END,attempt::text,open_hold
                FROM bank.till_status s WHERE id=$1::text::uuid
                AND (payer_id=$2 OR owner_id=$2 OR state IN ('open','declined'))",
                &[&id,&user]).map_err(|e|pg(&e))?.ok_or_else(unavailable)?;
            Ok(Self {
                id: row.get(0),
                shop: row.get(1),
                category: row.get(2),
                minor: row.get(3),
                expired: row.get(4),
                started: row.get(5),
                mine: row.get(6),
                seller: row.get(7),
                card: row.get(8),
                state: row.get(9),
                attempt: row.get(10),
                held: row.get(11),
            })
        })
    }
    fn view(&self) -> Json {
        Json::obj([
            ("id", Json::str(&self.id)),
            ("shop", Json::str(&self.shop)),
            ("category", Json::str(&self.category)),
            ("minor", Json::str(&self.minor)),
            (
                "state",
                Json::str(if self.state == "declined" && !self.mine && !self.seller {
                    "open"
                } else {
                    &self.state
                }),
            ),
            (
                "heldMinor",
                Json::str(if self.mine { self.held } else { 0 }.to_string()),
            ),
            ("mine", Json::Bool(self.mine)),
            ("seller", Json::Bool(self.seller)),
            ("cardId", self.card.clone().map_or(Json::Null, Json::str)),
        ])
    }
}

pub(crate) fn answer(
    d: &Deps<'_>,
    ctx: &Ctx<'_>,
    issuer: Option<&Receiver>,
) -> Result<Json, Refusal> {
    d.assert_module_enabled()?;
    let p = ctx.principal.ok_or_else(unavailable)?;
    let user = &p.user_id;
    let field = |name| text(&ctx.input, name);
    // The buyer and shop keep their receipt, even after the issuer has gone.
    if ctx.call.path == "cards.bill" {
        let bill = Bill::read(d, field("id"), user)?;
        if !bill.mine && !bill.seller && issuer.is_none() {
            return Err(unavailable());
        }
        return Ok(bill.view());
    }
    d.assert_issuer_may_mutate()?;
    let offline = || {
        refuse(
            "bank.partner_unset",
            "The card company isn’t answering. Try again when it’s back.",
        )
    };
    let issuer = issuer.filter(|r| r.1.is_some()).ok_or_else(offline)?;
    if ctx.call.path == "cards.sale" {
        return super::sale::answer(d, issuer, ctx, user);
    }
    if ctx.call.path == "cards.sample" {
        if !issuer.ready() {
            return Err(offline());
        }
        let action = field("action");
        let proof = field("proof");
        if action.starts_with("metal") {
            return collection(d, issuer, user, field("cardId"), action, proof);
        }
        if !proof.is_empty() {
            return Err(unavailable());
        }
        return sample(d, issuer, user, field("cardId"), action);
    }
    let id = field("id");
    if with(d.store(), |c| {
        c.query_opt(
            "SELECT 1 FROM bank.sale_attempts WHERE id=$1::text::uuid",
            &[&id],
        )
        .map_err(|e| pg(&e))
    })?
    .is_some()
    {
        return Err(unavailable());
    }
    let shop = field("shop");
    let category = field("category");
    let minor = field("minor");
    if ctx.call.path == "cards.openBill" {
        if !issuer.ready() {
            return Err(offline());
        }
        let cents = minor.parse::<i64>().map_err(|_| unavailable())?;
        if !(1..=999_999_999_999).contains(&cents)
            || minor != cents.to_string()
            || shop.trim() != shop
            || shop.is_empty()
            || shop.chars().any(char::is_control)
            || shop.chars().count() > 64
            || category.len() != 4
            || !category.bytes().all(|c| c.is_ascii_digit())
        {
            return Err(unavailable());
        }
        with(d.store(), |c| {
            // Renew an expired sample after a refusal or an attempt with no
            // bank notice. Keep its old attempt id so the next one is fresh.
            c.execute("INSERT INTO bank.test_bills AS b(id,owner_id,shop,category,minor) VALUES ($1::text::uuid,$2,$3,$4,$5)
                ON CONFLICT (id) DO UPDATE SET expires_at=now()+interval '5 minutes',payer_id=NULL,card_id=NULL,next_try=NULL
                WHERE b.owner_id=excluded.owner_id AND b.shop=excluded.shop AND b.category=excluded.category AND b.minor=excluded.minor
                  AND ((b.shop='Corner Cafe' AND b.category='5812' AND b.minor=450)
                    OR (b.shop='Station Books' AND b.category='5942' AND b.minor=1265)) AND b.expires_at<=now()
                  AND (b.payer_id IS NULL OR (b.payer_id=b.owner_id AND (NOT EXISTS (
                    SELECT 1 FROM bank.card_notices n WHERE n.card_id=b.card_id AND n.purchase='bill-'||b.attempt::text)
                    OR EXISTS (
                    SELECT 1 FROM bank.purchase_status s WHERE s.card_id=b.card_id AND s.purchase='bill-'||b.attempt::text
                    AND s.closed AND s.deadline=0 AND s.held=0 AND s.charged=0 AND s.excess=0 AND s.standby=0
                    AND NOT EXISTS (SELECT 1 FROM bank.card_notices n WHERE n.card_id=s.card_id AND n.purchase=s.purchase AND NOT n.done)))))",
                &[&id,user,&shop,&category,&cents]).map(|_|()).map_err(|e|pg(&e))
        })?;
    }
    let bill = Bill::read(d, id, user)?;
    if bill.shop != shop || bill.minor != minor || bill.category != category {
        return Err(unavailable());
    }
    if ctx.call.path == "cards.openBill" {
        return if bill.seller {
            Ok(bill.view())
        } else {
            Err(unavailable())
        };
    }
    if ctx.call.path != "cards.payBill" {
        return Err(unavailable());
    }
    if crate::cards::step_up::enforced(d) {
        return Err(refuse(
            "bank.step_up_required",
            "Paying a bill by card needs a fresh confirmation, and that can't be asked for here yet. Nothing was paid.",
        ));
    }
    let card = own(d, user, field("cardId"))?;
    if !card.simulated
        || card.issuer != "card-sim"
        || card.asset_id != "USDC"
        || card.id != field("cardId")
    {
        return Err(unavailable());
    }
    let books = bill.shop == "Station Books" && bill.category == "5942" && bill.minor == "1265";
    if books && (!bill.seller || !matches!(field("medium"), "pass" | "passReturn")) {
        return Err(unavailable());
    }
    if field("medium") == "passReturn" {
        if !books
            || !bill.mine
            || bill.card.as_deref() != Some(&card.id)
            || !matches!(bill.state.as_str(), "paid" | "refunded")
        {
            return Err(unavailable());
        }
        let attempt = bill.attempt.as_deref().ok_or_else(unavailable)?;
        if bill.state == "paid" {
            // Wake the same worker. A callback must never wait behind its own request.
            with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.test_bills SET pass_return=true,next_try=now()
                    WHERE id=$1::text::uuid AND attempt=$2::text::uuid AND medium='pass'
                    AND owner_id=$3 AND payer_id=$3 AND card_id=$4::text::uuid AND NOT pass_return",
                    &[&id, &attempt, user, &card.id],
                )
                .map(|_| ())
                .map_err(|e| pg(&e))
            })?;
        }
        return Ok(Bill::read(d, id, user)?.view());
    }
    if bill.started && bill.state != "declined" {
        if !bill.mine || bill.card.as_deref() != Some(&card.id) {
            return Err(unavailable());
        }
        return Ok(bill.view());
    }
    if !issuer.ready() {
        return Err(offline());
    }
    if bill.expired || d.t.custody.bank_for(user).is_none() || card.status != "active" {
        return Err(unavailable());
    }
    let medium = match field("medium") {
        "" => "virtual",
        "pass" if books => "pass",
        "metal"
            if collection(d, issuer, user, &card.id, "metalRead", "")?.get("state")
                == Some(&Json::str("active")) =>
        {
            "metal"
        }
        _ => return Err(unavailable()),
    };
    let attempt = if bill.attempt.is_some() {
        service_kit::approvals::random_uuid().map_err(|_| unavailable())?
    } else {
        id.to_owned()
    };
    let won = with(d.store(), |c| {
        c.execute("UPDATE bank.test_bills b SET payer_id=$2,card_id=$3::text::uuid,attempt=$4::text::uuid,medium=$6,next_try=now()
         FROM bank.till_status s WHERE b.id=$1::text::uuid AND s.id=b.id AND s.state IN ('open','declined')
          AND b.attempt IS NOT DISTINCT FROM $5::text::uuid AND now()<b.expires_at",
      &[&id,user,&card.id,&attempt,&bill.attempt,&medium]).map_err(|e|pg(&e))
    })?;
    let latest = Bill::read(d, id, user)?;
    if won == 0 && (!latest.mine || latest.card.as_deref() != Some(&card.id)) {
        return Err(unavailable());
    }
    Ok(latest.view())
}

/// This is a non-spending sample. Activation changes only the simulated maker's
/// delivery record. A sample can neither unlock the linked card nor start a payment.
fn sample(
    d: &Deps<'_>,
    issuer: &Receiver,
    user: &str,
    id: &str,
    action: &str,
) -> Result<Json, Refusal> {
    if !matches!(action, "read" | "order" | "send" | "receive" | "activate") {
        return Err(unavailable());
    }
    let card = own(d, user, id)?;
    if !card.simulated || card.issuer != "card-sim" || card.asset_id != "USDC" || card.id != id {
        return Err(unavailable());
    }
    crate::locks::with_lock(d.store(), "card-notice", &card.id, || {
        let current = own(d, user, id)?;
        if action != "read" && current.shown_status() != "active" {
            return Err(unavailable());
        }
        let reply = issuer
            .send(Json::obj([
                ("is", Json::str("sample")),
                ("card", Json::str(id)),
                ("action", Json::str(action)),
            ]))
            .ok_or_else(unavailable)?;
        if reply.get("card") != Some(&Json::str(id))
            || reply.get("simulated") != Some(&Json::Bool(true))
        {
            return Err(unavailable());
        }
        let Some(Json::String(state)) = reply.get("state") else {
            return Err(unavailable());
        };
        if !matches!(
            state.as_str(),
            "none" | "ordered" | "sent" | "delivered" | "activated"
        ) {
            return Err(unavailable());
        }
        Ok(Json::obj([
            ("simulated", Json::Bool(true)),
            ("state", Json::str(state)),
        ]))
    })
}

fn collection(
    d: &Deps<'_>,
    issuer: &Receiver,
    user: &str,
    id: &str,
    action: &str,
    proof: &str,
) -> Result<Json, Refusal> {
    if !match action {
        "metalRead" | "metalOrder" => proof.is_empty(),
        "metalActivate" => {
            proof.len() == 12
                && proof
                    .bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase())
        }
        _ => false,
    } {
        return Err(unavailable());
    }
    let card = own(d, user, id)?;
    if !card.simulated || card.issuer != "card-sim" || card.asset_id != "USDC" || card.id != id {
        return Err(unavailable());
    }
    crate::locks::with_lock(d.store(), "card-notice", &card.id, || {
        let current = own(d, user, id)?;
        if current.shown_status() != "active" {
            return Err(unavailable());
        }
        if action != "metalRead" {
            crate::transfers::ports::assert_security_lock_open(
                d.t.w.lock.as_ref(),
                user,
                "the metal card",
            )?;
        }
        let mut fields = vec![
            ("is".into(), Json::str("metal")),
            ("card".into(), Json::str(id)),
            ("action".into(), Json::str(action)),
        ];
        if !proof.is_empty() {
            fields.push(("proof".into(), Json::str(proof)));
        }
        let reply = issuer.send(Json::Object(fields)).ok_or_else(unavailable)?;
        if reply.get("card") != Some(&Json::str(id))
            || reply.get("simulated") != Some(&Json::Bool(true))
        {
            return Err(unavailable());
        }
        let (Some(Json::String(state)), Some(Json::Number(left))) =
            (reply.get("state"), reply.get("left"))
        else {
            return Err(unavailable());
        };
        if !matches!(
            state.as_str(),
            "none" | "making" | "sent" | "delivered" | "active" | "locked"
        ) || ![0., 1., 2., 3.].contains(left)
        {
            return Err(unavailable());
        }
        Ok(Json::obj([
            ("simulated", Json::Bool(true)),
            ("state", Json::str(state)),
            ("left", Json::Number(*left)),
        ]))
    })
}
