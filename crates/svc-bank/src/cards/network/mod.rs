//! Test issuer callbacks. Reserve only committed Spending at the test partner.
//! A stored plan survives interruption between partner moves. No provider is enabled by default.
pub(crate) mod backing;
pub(crate) mod bill;
mod client;
mod journal;
mod life;
mod sale;
mod wire;

pub(crate) use journal::recover;
pub(crate) use sale::Shop as SalesLine;
pub(crate) use wire::Receiver;
// The caller has already checked ownership. Keep the owner join here too.
// The issuer's raw payload and partner references never leave the bank.
pub(crate) fn timeline(
    d: &super::Deps<'_>,
    card: &super::Card,
    limit: i64,
) -> Result<service_kit::json::Json, crate::errors::Refusal> {
    use crate::spaces::space::{pg, with};
    use service_kit::json::Json;
    with(d.store(), |c| {
        let rows=c.query("SELECT n.event_id,n.purchase,n.notice,n.at_ms::text,
            CASE WHEN n.notice='advice' AND n.body::jsonb->>'approved'='false'
                 THEN coalesce(n.reason,a.reason) ELSE n.reason END,
            CASE WHEN n.done AND n.notice IN ('refund','won') THEN n.refund::text
                 WHEN n.done AND n.notice='released' THEN n.release::text
                 WHEN n.done AND n.notice='cleared' THEN n.capture::text
                 ELSE n.body::jsonb->>'minor' END,coalesce(s.held,0)::text,coalesce(s.charged,0)::text,coalesce(s.returned,0)::text,
            CASE WHEN n.done THEN n.review::text ELSE '0' END,
            coalesce(s.disputed,0)::text,coalesce(s.deadline,0)::text,n.done,
            CASE WHEN n.notice='ask' AND n.done THEN n.hold>0 WHEN n.notice='advice' THEN (n.body::jsonb->>'approved')::boolean END,
            COALESCE(a.body::jsonb#>>'{shop,name}',n.body::jsonb#>>'{shop,name}')
            FROM bank.card_notices n JOIN bank.cards c ON c.id=n.card_id
            LEFT JOIN bank.purchase_status s ON s.card_id=n.card_id AND s.purchase=n.purchase
            LEFT JOIN bank.card_notices a ON a.card_id=n.card_id AND a.event_id=n.purchase AND a.notice='ask'
            WHERE n.card_id=$1::text::uuid AND c.user_id=$2 ORDER BY n.seq DESC LIMIT $3",
            &[&card.id,&card.user_id,&limit]).map_err(|e|pg(&e))?;
        Ok(Json::Array(
            rows.iter()
                .map(|r| {
                    let text = |i: usize| Json::str(r.get::<_, String>(i));
                    let optional =
                        |i: usize| r.get::<_, Option<String>>(i).map_or(Json::Null, Json::str);
                    Json::obj([
                        ("id", text(0)),
                        ("purchase", text(1)),
                        ("kind", text(2)),
                        ("at", text(3)),
                        ("reason", optional(4)),
                        ("minor", text(5)),
                        ("held", text(6)),
                        ("charged", text(7)),
                        ("returned", text(8)),
                        ("review", text(9)),
                        ("disputed", text(10)),
                        ("deadline", text(11)),
                        ("received", Json::Bool(r.get(12))),
                        (
                            "approved",
                            r.get::<_, Option<bool>>(13).map_or(Json::Null, Json::Bool),
                        ),
                        ("merchant", optional(14)),
                    ])
                })
                .collect(),
        ))
    })
}
