//! A QR and a wallet share one Get paid sale. Only the sale service chooses
//! the seller and awards the sale. The existing issuer journal pays for it.
mod shop;
use super::Receiver;
use crate::{
    cards::{Deps, core::text, own},
    door::Ctx,
    errors::Refusal,
    locks::with_lock,
    partner::{CardStep, custody::Custody, refuse},
    spaces::space::{pg, with},
};
use service_kit::{
    approvals::random_uuid,
    json::Json,
    money::Amount,
    time::{Instant, js_date},
};
use shop::Reply;
pub(crate) use shop::Shop;

fn unavailable() -> Refusal {
    refuse(
        "bank.partner_unset",
        "The shop hasn’t confirmed. Check the sale again.",
    )
}
fn field<'a>(v: &'a Json, k: &str) -> &'a str {
    if let Some(Json::String(value)) = v.get(k) {
        value
    } else {
        ""
    }
}
fn uuid() -> Result<String, Refusal> {
    random_uuid().map_err(|_| unavailable())
}
struct Sale {
    id: String,
    code: String,
    buyer: String,
    card: String,
    minor: i64,
    stage: String,
    seller: Option<String>,
    payment: Option<String>,
    back: String,
}
impl Sale {
    fn amount(&self) -> Amount {
        Amount::from_scaled(i128::from(self.minor) * 10_000_000_000_000_000)
    }
    fn read(d: &Deps<'_>, id: &str) -> Result<Self, Refusal> {
        with(d.store(), |c| {
            let r=c.query_opt("SELECT code,buyer,card::text,minor,stage,seller,payment,give_back::text FROM bank.sale_attempts WHERE id=$1::text::uuid",&[&id]).map_err(|e|pg(&e))?.ok_or_else(unavailable)?;
            Ok(Self {
                id: id.to_owned(),
                code: r.get(0),
                buyer: r.get(1),
                card: r.get(2),
                minor: r.get(3),
                stage: r.get(4),
                seller: r.get(5),
                payment: r.get(6),
                back: r.get(7),
            })
        })
    }
    fn advance(&self, d: &Deps<'_>, stage: &str) -> Result<(), Refusal> {
        with(d.store(), |c| {
            c.execute("UPDATE bank.sale_attempts SET stage=$2,next_try=CASE WHEN $2 IN ('paid','declined','refunded') THEN NULL ELSE now() END WHERE id=$1::text::uuid AND stage=$3",&[&self.id,&stage,&self.stage]).map(|_|()).map_err(|e|pg(&e))
        })
    }
    fn shop_key(&self, step: CardStep) -> String {
        // A seller return is a purchase in the other direction. The partner
        // attributes its capture to the owner of this exact hold, also on replay.
        let purchase = format!("shop-return-{}", self.id);
        match step {
            CardStep::Hold => super::journal::move_key(&purchase, &purchase, "card_hold"),
            CardStep::Capture => super::journal::move_key(&purchase, "take", "card_capture"),
            CardStep::Release => super::journal::move_key(&purchase, "release", "card_release"),
            CardStep::Refund => format!("shop:{}:credit", self.id),
        }
    }
    fn shop_step(
        &self,
        custody: &Custody<'_>,
        step: CardStep,
        now: Instant,
    ) -> Result<(), Refusal> {
        let who = self.seller.as_deref().ok_or_else(unavailable)?;
        let bank = custody.bank_for(who).ok_or_else(unavailable)?;
        bank.card_move(&self.shop_key(step), step, who, "USDC", self.amount(), now)
    }
    fn claim(&self, d: &Deps<'_>, shop: &Shop) -> Result<(), Refusal> {
        let receipt = match shop.send(self, "hold") {
            Reply::No => return self.advance(d, "declined"),
            Reply::Yes(r) if field(&r, "state") == "held" => r,
            _ => return Ok(()),
        };
        let seller = field(&receipt, "seller");
        let shop_name = field(&receipt, "shop").trim();
        let name = if shop_name.is_empty()
            || shop_name.chars().any(char::is_control)
            || shop_name.len() > 64
        {
            "Shop"
        } else {
            shop_name
        };
        let until = js_date(field(&receipt, "until")).map_or(0, |v| v.0);
        let valid = d.t.custody.bank_for(seller).is_some() && until > d.now().0;
        with(d.store(), |c| {
            let mut tx = c.transaction().map_err(|e| pg(&e))?;
            // Another worker may have finished this claim while the shop answered.
            // Check its stage in the same transaction that creates the bill.
            if tx.query_opt("SELECT 1 FROM bank.sale_attempts WHERE id=$1::text::uuid AND stage='claim' FOR UPDATE", &[&self.id]).map_err(|e| pg(&e))?.is_none() {
                return Ok(());
            }
            // Use a new private bill id minted by the bank. Never adopt a bill supplied by a buyer.
            let made=valid&&tx.execute("INSERT INTO bank.test_bills(id,owner_id,shop,category,minor,expires_at,payer_id,card_id,attempt,next_try)
             VALUES ($1::text::uuid,$2,$3,'5999',$4,LEAST(now()+interval '5 minutes',to_timestamp($5::bigint/1000.0)),$6,$7::text::uuid,$1::text::uuid,now()) ON CONFLICT DO NOTHING",
             &[&self.id,&seller,&name,&self.minor,&until,&self.buyer,&self.card]).map_err(|e|pg(&e))?==1;
            let stage = if made { "waiting" } else { "decline" };
            tx.execute("UPDATE bank.sale_attempts SET seller=$2,payment=$3,stage=$4,next_try=now() WHERE id=$1::text::uuid AND stage='claim'",
            &[&self.id,&seller,&field(&receipt,"payment"),&stage]).map_err(|e|pg(&e))?;
            tx.commit().map_err(|e| pg(&e))
        })
    }
    fn work(&self, d: &Deps<'_>, issuer: &Receiver, shop: &Shop) -> Result<(), Refusal> {
        match self.stage.as_str() {
            "claim" => self.claim(d, shop),
            "waiting" => {
                let state = with(d.store(), |c| {
                    c.query_opt("SELECT state,open_hold FROM bank.till_status WHERE id=$1::text::uuid AND attempt=id",&[&self.id]).map_err(|e|pg(&e))
                })?;
                if let Some(r) = state {
                    match r.get::<_, &str>(0) {
                        "paid" => self.advance(d, "pay")?,
                        "expired" | "declined" if r.get::<_, i64>(1) == 0 => {
                            self.advance(d, "decline")?
                        }
                        _ => {}
                    }
                }
                Ok(())
            }
            "pay" | "decline" => {
                let outcome = if self.stage == "pay" {
                    // The buyer's capture funded the network account. Pay out once, before issuing the receipt.
                    self.shop_step(d.t.custody, CardStep::Refund, d.now())?;
                    "paid"
                } else {
                    "declined"
                };
                if let Reply::Yes(v) = shop.send(self, outcome)
                    && field(&v, "state") == outcome
                {
                    self.advance(d, outcome)?;
                }
                Ok(())
            }
            "reserve" => {
                // A crash between the seller's hold and its acknowledgement can only
                // resume a confirmed hold. It must never initiate a withdrawal on replay.
                let held = {
                    let p = d.t.partner.partner.as_ref().ok_or_else(unavailable)?.lock();
                    p.sure()?;
                    p.book.by_key(&self.shop_key(CardStep::Hold)).is_some()
                };
                self.advance(d, if held { "return" } else { "paid" })
            }
            "return" => {
                self.shop_step(d.t.custody, CardStep::Capture, d.now())?;
                issuer.send(Json::obj([
                    ("is", Json::str("refund")),
                    ("id", Json::str(format!("shop-back-{}", self.id))),
                    ("ask", Json::str(format!("bill-{}", self.id))),
                    ("card", Json::str(&self.card)),
                    ("minor", Json::str(self.minor.to_string())),
                    ("currency", Json::str("USD")),
                ]));
                let done=with(d.store(),|c| c.query_opt("SELECT 1 FROM bank.till_status WHERE id=$1::text::uuid AND state='refunded'",&[&self.id]).map_err(|e|pg(&e)))?.is_some();
                if done
                    && let Reply::Yes(v) = shop.send(self, "back")
                    && field(&v, "state") == "paid"
                {
                    self.advance(d, "refunded")?;
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }
}
pub(super) fn run(d: &Deps<'_>, issuer: &Receiver) -> Result<(), Refusal> {
    let Some(shop) = issuer.2.as_ref() else {
        return Ok(());
    };
    let due = with(d.store(), |c| {
        c.query("WITH due AS (SELECT id FROM bank.sale_attempts WHERE next_try<=now() ORDER BY next_try LIMIT 8 FOR UPDATE SKIP LOCKED)
      UPDATE bank.sale_attempts s SET next_try=now()+interval '2 seconds' FROM due WHERE due.id=s.id RETURNING s.id::text",&[]).map_err(|e|pg(&e))
    })?;
    for r in due {
        let id: &str = r.get(0);
        let sale = Sale::read(d, id)?;
        if sale.stage == "reserve" {
            // Only recovery of the seller's local reservation must wait
            // for a concurrent return. Never call the shop under this lock.
            with_lock(d.store(), "shop-sale", id, || {
                let latest = Sale::read(d, id)?;
                if latest.stage == "reserve" {
                    latest.work(d, issuer, shop)?;
                }
                Ok(())
            })?;
        } else {
            // Every shop and issuer request has a stable id. A stale
            // answer cannot overwrite another worker's later stage.
            sale.work(d, issuer, shop)?;
        }
    }
    Ok(())
}

// A slow check on the seller cannot occupy a database slot. Reread the
// sale under its lock and renew a stale observation outside it.
fn request_return(
    d: &Deps<'_>,
    user: &str,
    id: &str,
    code: &str,
    minor: i64,
) -> Result<String, Refusal> {
    for _ in 0..2 {
        let observed = d.t.custody.observe(user);
        let stage = with_lock(d.store(), "shop-sale", id, || {
            let sale = Sale::read(d, id)?;
            if sale.seller.as_deref() != Some(user) || sale.code != code || sale.minor != minor {
                return Err(unavailable());
            }
            if sale.stage == "paid" {
                let can_return = with(d.store(), |c| {
                    c.query_opt("SELECT 1 FROM bank.purchase_status WHERE card_id=$1::text::uuid AND purchase='bill-'||$2::text
                    AND charged=$3 AND returned=0 AND disputed=0 AND excess=0 AND deadline>$4",
                    &[&sale.card,&sale.id,&sale.minor,&d.now().0]).map(|r|r.is_some()).map_err(|e|pg(&e))
                })?;
                if !can_return {
                    return Err(unavailable());
                }
                if !observed.current() {
                    return Ok(None);
                }
                crate::transfers::ports::assert_security_lock_open(
                    &observed,
                    user,
                    "a return to the buyer",
                )?;
                let custody = d.t.custody.observed(&observed);
                sale.advance(d, "reserve")?;
                sale.shop_step(&custody, CardStep::Hold, d.now())?;
                Sale::read(d, id)?.advance(d, "return")?;
            }
            Ok(Some(Sale::read(d, id)?.stage))
        })?;
        if let Some(stage) = stage {
            return Ok(stage);
        }
    }
    Err(unavailable())
}

pub(super) fn answer(
    d: &Deps<'_>,
    issuer: &Receiver,
    ctx: &Ctx<'_>,
    user: &str,
) -> Result<Json, Refusal> {
    if issuer.2.is_none()
        || !issuer.ready()
        || crate::cards::step_up::enforced(d)
        || d.issuer().sim_partner().is_none()
    {
        return Err(unavailable());
    }
    let get = |name| text(&ctx.input, name);
    let code = get("code");
    let id = get("id");
    let minor = get("minor").parse::<i64>().map_err(|_| unavailable())?;
    if !(1..=999_999_999_999).contains(&minor)
        || minor.to_string() != get("minor")
        || !(12..=40).contains(&code.len())
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Err(unavailable());
    }
    let state = match get("action") {
        "pay" | "read" => {
            let card = own(d, user, id)?;
            if !card.simulated
                || card.id != id
                || card.issuer != "card-sim"
                || card.asset_id != "USDC"
            {
                return Err(unavailable());
            }
            if get("action") == "pay" {
                if card.shown_status() != "active" || d.t.custody.bank_for(user).is_none() {
                    return Err(unavailable());
                }
                crate::transfers::ports::assert_security_lock_open(
                    d.t.w.lock.as_ref(),
                    user,
                    "a shop payment",
                )?;
                let attempt = uuid()?;
                let back = uuid()?;
                with(d.store(), |c| {
                    c.execute(
                        "INSERT INTO bank.sale_attempts(id,code,buyer,card,minor,stage,give_back)
                    VALUES($1::text::uuid,$2,$3,$4::text::uuid,$5,'claim',$6::text::uuid)
                    ON CONFLICT(code,buyer,card) DO NOTHING",
                        &[&attempt, &code, &user, &id, &minor, &back],
                    )
                    .map(|_| ())
                    .map_err(|e| pg(&e))
                })?;
            }
            with(d.store(), |c| {
                c.query_opt("SELECT stage FROM bank.sale_attempts WHERE code=$1 AND buyer=$2 AND card=$3::text::uuid AND minor=$4",&[&code,&user,&id,&minor]).map_err(|e|pg(&e))?.map(|r|r.get::<_,String>(0)).ok_or_else(unavailable)
            })?
        }
        "back" => request_return(d, user, id, code, minor)?,
        _ => return Err(unavailable()),
    };
    Ok(Json::obj([(
        "state",
        Json::str(match state.as_str() {
            "paid" | "refunded" | "declined" => &state,
            _ => "checking",
        }),
    )]))
}
