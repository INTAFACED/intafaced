//! The HTTP request only claims a bill. The worker calls the issuer without
//! holding a connection, row lock or HTTP worker needed for its callbacks.
use super::{Bill, Deps, Json, Receiver, Refusal, pg, with};

fn eligible(d: &Deps<'_>, id: &str, attempt: &str) -> Result<bool, Refusal> {
    with(d.store(), |c| {
        c.query_opt("SELECT 1 FROM bank.till_status WHERE id=$1::text::uuid AND attempt=$2::text::uuid AND may_present AND NOT expired",&[&id,&attempt]).map(|r|r.is_some()).map_err(|e|pg(&e))
    })
}
impl Bill {
    fn dispatch(
        &self,
        d: &Deps<'_>,
        issuer: &Receiver,
        card: &str,
        attempt: &str,
        medium: &str,
    ) -> Result<(), Refusal> {
        let key = format!("bill-{attempt}");
        let mut ask = Json::obj([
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
                    ("online", Json::Bool(false)),
                ]),
            ),
        ]);
        if matches!(medium, "metal" | "pass")
            && let Json::Object(fields) = &mut ask
        {
            fields.push(("medium".into(), Json::str(medium)));
        }
        let answer = issuer.send(ask);
        if answer.as_ref().and_then(|v| v.get("approved")) == Some(&Json::Bool(true))
            && eligible(d, &self.id, attempt)?
        {
            issuer.send(Json::obj([
                ("is", Json::str("cleared")),
                (
                    "id",
                    Json::str(if medium == "pass" {
                        format!("paid-bill-{attempt}")
                    } else {
                        format!("paid-{attempt}")
                    }),
                ),
                ("ask", Json::str(key)),
                ("card", Json::str(card)),
                ("minor", Json::str(&self.minor)),
                ("currency", Json::str("USD")),
                ("last", Json::Bool(true)),
            ]));
        }
        Ok(())
    }
}
pub(crate) fn run(d: &Deps<'_>, issuer: &Receiver) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query("WITH due AS (
    SELECT id FROM bank.test_bills WHERE next_try<=now() ORDER BY next_try,id LIMIT 16 FOR UPDATE SKIP LOCKED)
    UPDATE bank.test_bills b SET next_try=now()+interval '15 seconds' FROM due WHERE b.id=due.id
    RETURNING b.id::text,b.payer_id,b.card_id::text,b.attempt::text,b.medium,b.pass_return,b.minor::text",&[]).map_err(|e|pg(&e))
    })?;
    for row in rows {
        let id: &str = row.get(0);
        let user: &str = row.get(1);
        let card: &str = row.get(2);
        let attempt: &str = row.get(3);
        if row.get::<_, bool>(5) {
            issuer.send(Json::obj([
                ("is", Json::str("refund")),
                ("ask", Json::str(format!("bill-{attempt}"))),
                ("id", Json::str(format!("return-bill-{attempt}"))),
                ("card", Json::str(card)),
                ("minor", Json::str(row.get::<_, String>(6))),
                ("currency", Json::str("USD")),
            ]));
            with(d.store(), |c| {
                c.execute("UPDATE bank.test_bills b SET next_try=NULL FROM bank.till_status s WHERE s.id=b.id AND b.id=$1::text::uuid AND b.attempt=$2::text::uuid AND s.state IN ('refunded','review','partially_refunded')",&[&id,&attempt]).map_err(|e|pg(&e))
            })?;
            continue;
        }
        // A delayed answer may cross the bill's five-minute window. Release
        // the remaining reservation instead of collecting after that window.
        let expired = with(d.store(), |c| {
            c.query_opt("SELECT minor::text FROM bank.till_status WHERE id=$1::text::uuid AND attempt=$2::text::uuid AND expired AND open_hold>0 AND may_present",&[&id,&attempt]).map_err(|e|pg(&e))
        })?;
        if let Some(r) = expired {
            issuer.send(Json::obj([
                ("is", Json::str("released")),
                (
                    "id",
                    Json::str(if row.get::<_, &str>(4) == "pass" {
                        format!("paid-bill-{attempt}")
                    } else {
                        format!("void-{attempt}")
                    }),
                ),
                ("ask", Json::str(format!("bill-{attempt}"))),
                ("card", Json::str(card)),
                ("minor", Json::str(r.get::<_, String>(0))),
                ("currency", Json::str("USD")),
            ]));
        }
        if eligible(d, id, attempt)? {
            let bill = Bill::read(d, id, user)?;
            if bill.attempt.as_deref() == Some(attempt) && !bill.expired {
                bill.dispatch(d, issuer, card, attempt, row.get(4))?;
            }
        }
        with(d.store(), |c| {
            c.execute("UPDATE bank.test_bills b SET next_try=NULL FROM bank.till_status s WHERE s.id=b.id AND b.id=$1::text::uuid AND b.attempt=$2::text::uuid AND NOT b.pass_return AND ((s.expired AND s.open_hold=0) OR NOT s.may_present)",&[&id,&attempt]).map_err(|e|pg(&e))
        })?;
    }
    super::super::sale::run(d, issuer)
}
