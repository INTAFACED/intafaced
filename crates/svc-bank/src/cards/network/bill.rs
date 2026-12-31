//! A bill is a capability to see the shop and amount. Its code contains no account details.
//! The seller and paying card are fixed before the first request leaves the bank.
use super::Receiver;
use crate::{
    cards::{Deps, core::text, own},
    door::Ctx,
    errors::Refusal,
    partner::refuse,
    spaces::space::{pg, with},
};
use service_kit::json::Json;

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
}

impl Bill {
    fn read(d: &Deps<'_>, id: &str, user: &str) -> Result<Self, Refusal> {
        with(d.store(), |c| {
            let row=c.query_opt("SELECT b.id::text,b.shop,b.category,b.minor::text,
                now()>=b.expires_at,b.payer_id IS NOT NULL,coalesce(b.payer_id=$2,false),b.owner_id=$2,
                CASE WHEN b.payer_id=$2 THEN b.card_id::text END,
                CASE
                  WHEN p.done AND p.capture=b.minor AND p.review=0 THEN 'paid'
                  WHEN p.done THEN 'review'
                  WHEN a.done AND a.body::jsonb->>'approved'='false' THEN 'declined'
                  WHEN b.payer_id IS NOT NULL THEN 'checking'
                  WHEN now()>=b.expires_at THEN 'expired' ELSE 'open' END
                FROM bank.test_bills b
                LEFT JOIN bank.card_notices a ON a.card_id=b.card_id AND a.event_id='advice:bill-'||b.id::text AND a.notice='advice'
                LEFT JOIN bank.card_notices p ON p.card_id=b.card_id AND p.event_id='paid-'||b.id::text AND p.notice='cleared'
                WHERE b.id=$1::text::uuid",&[&id,&user]).map_err(|e|pg(&e))?.ok_or_else(unavailable)?;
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
            })
        })
    }
    fn view(&self) -> Json {
        Json::obj([
            ("id", Json::str(&self.id)),
            ("shop", Json::str(&self.shop)),
            ("category", Json::str(&self.category)),
            ("minor", Json::str(&self.minor)),
            ("state", Json::str(&self.state)),
            ("mine", Json::Bool(self.mine)),
            ("seller", Json::Bool(self.seller)),
            ("cardId", self.card.clone().map_or(Json::Null, Json::str)),
        ])
    }
    fn ask(&self, issuer: &Receiver, card: &str) {
        let key = format!("bill-{}", self.id);
        let answer = issuer.send(Json::obj([
            ("is", Json::str("ask")),
            ("id", Json::str(&key)),
            ("card", Json::str(card)),
            ("minor", Json::str(&self.minor)),
            ("currency", Json::str("USD")),
            (
                "shop",
                Json::obj([
                    ("name", Json::str(&self.shop)),
                    ("category", Json::str(&self.category)),
                    ("country", Json::str("US")),
                    ("online", Json::Bool(true)),
                ]),
            ),
        ]));
        if answer.as_ref().and_then(|v| v.get("approved")) == Some(&Json::Bool(true)) {
            issuer.send(Json::obj([
                ("is", Json::str("cleared")),
                ("id", Json::str(format!("paid-{}", self.id))),
                ("ask", Json::str(key)),
                ("card", Json::str(card)),
                ("minor", Json::str(&self.minor)),
                ("currency", Json::str("USD")),
                ("last", Json::Bool(true)),
            ]));
        }
    }
}

pub(crate) fn answer(
    d: &Deps<'_>,
    ctx: &Ctx<'_>,
    issuer: Option<&Receiver>,
) -> Result<Json, Refusal> {
    let issuer = issuer.filter(|r| r.1.is_some()).ok_or_else(unavailable)?;
    d.assert_module_enabled()?;
    d.assert_issuer_may_mutate()?;
    let p = ctx
        .principal
        .filter(|p| p.kid.is_none() && p.sub_account.is_none())
        .ok_or_else(unavailable)?;
    let user = &p.user_id;
    let field = |name| text(&ctx.input, name);
    if ctx.call.path == "cards.sample" {
        return sample(d, issuer, user, field("cardId"), field("action"));
    }
    let id = field("id");
    let shop = field("shop");
    let category = field("category");
    let minor = field("minor");
    if ctx.call.path == "cards.openBill" {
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
            c.execute("INSERT INTO bank.test_bills(id,owner_id,shop,category,minor) VALUES ($1::text::uuid,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING",&[&id,user,&shop,&category,&cents]).map(|_|()).map_err(|e|pg(&e))
        })?;
    }
    let bill = Bill::read(d, id, user)?;
    if ctx.call.path == "cards.bill" {
        return Ok(bill.view());
    }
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
    if ctx.call.path != "cards.payBill" || crate::cards::step_up::enforced(d) {
        return Err(unavailable());
    }
    let card = own(d, user, field("cardId"))?;
    if !card.simulated
        || card.issuer != "card-sim"
        || card.asset_id != "USDC"
        || card.id != field("cardId")
    {
        return Err(unavailable());
    }
    if bill.started {
        if !bill.mine || bill.card.as_deref() != Some(&card.id) {
            return Err(unavailable());
        }
        if bill.state != "checking" {
            return Ok(bill.view());
        }
    } else {
        if bill.expired {
            return Ok(bill.view());
        }
        let won = with(d.store(), |c| {
            c.execute("UPDATE bank.test_bills SET payer_id=$2,card_id=$3::text::uuid WHERE id=$1::text::uuid AND payer_id IS NULL AND now()<expires_at",&[&id,user,&card.id]).map_err(|e|pg(&e))
        })?;
        if won == 0 {
            return Ok(Bill::read(d, id, user)?.view());
        }
    }
    bill.ask(issuer, &card.id);
    Ok(Bill::read(d, id, user)?.view())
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
    if !matches!(action, "read" | "order" | "send" | "receive" | "activate")
        || crate::cards::step_up::enforced(d)
    {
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
