//! The stand-in was taken out of the TEST stack. Finish moves the bank
//! already accepted, then release only each purchase's own unused hold.
//! A temporarily unreachable issuer still has a receiver and never comes here.
use super::{
    Deps, Event, Json, Notice, Refusal, finish, insert, money_held_by, pg, plan, previous, with,
    with_lock,
};

pub(crate) fn run(d: &Deps<'_>) -> Result<(), Refusal> {
    let Some(partner) = d.t.partner.partner.as_ref() else {
        return Ok(());
    };
    if d.issuer().sim_partner().is_none() {
        return Ok(());
    }
    d.assert_module_enabled()?;
    d.assert_issuer_may_mutate()?;
    let rows = with(d.store(), |c| {
        c.execute("UPDATE bank.test_bills SET next_try=NULL,expires_at=least(now(),expires_at) WHERE next_try IS NOT NULL",&[]).map_err(|e|pg(&e))?;
        c.query(
            "SELECT card_id::text,purchase FROM bank.purchase_status WHERE held>0
          UNION SELECT card_id::text,purchase FROM bank.card_notices WHERE NOT done",
            &[],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut result = Ok(());
    for row in rows {
        let card_id: &str = row.get(0);
        let purchase: &str = row.get(1);
        let one = with_lock(d.store(), "card-notice", card_id, || {
            let card = crate::cards::read_card(d, card_id)?;
            if !card.simulated
                || card.issuer != "card-sim"
                || card.asset_id != "USDC"
                || money_held_by(Some(partner), &card.user_id) != "partner"
            {
                return Ok(());
            }
            finish(d, &card, partner, false)?;
            let pending = with(d.store(), |c| {
                c.query_opt("SELECT seq,held FROM bank.purchase_status WHERE card_id=$1::text::uuid AND purchase=$2 AND held>0",&[&card_id,&purchase]).map_err(|e|pg(&e))
            })?;
            let Some(pending) = pending else {
                return Ok(());
            };
            let seq: i64 = pending.get(0);
            let cents: i64 = pending.get(1);
            let id = format!("retired-{seq}");
            let at = d.now().0;
            let raw = Json::obj([
                ("is", Json::str("released")),
                ("minor", Json::str(cents.to_string())),
                ("ask", Json::str(purchase)),
                ("at", Json::int(at)),
            ])
            .compact();
            let e = Event {
                card: card_id,
                id: &id,
                purchase,
                kind: "released",
                event: Notice::Release,
                cents,
                at,
                answer_by: at,
                raw: &raw,
                online: false,
                merchant: None,
                country: None,
                category: None,
            };
            if let Some(p) = plan(previous(d, &e)?, e.event, cents, at)
                && insert(d, &e, p, None)?
            {
                finish(d, &card, partner, false)?;
            }
            Ok(())
        });
        if one.is_err() {
            result = one
        }
    }
    result
}
