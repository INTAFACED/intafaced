//! What happened to somebody's Spending outside their own places: each card payment, each bill or bank transfer, each payment that
//! came in by bank, and each sale in their own shop, once, whichever table keeps it. It decides nothing and holds nothing: every row is read where it lives.
use service_kit::json::Json;

use super::Deps;
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::spaces::space::{pg, with};

/// The newest so many. `more` says that there are older ones.
const MOST: i64 = 500;

/// `cents`: what it is about. `gone`: how much of it left Spending. `waits`: how much of it is held or set aside there. That is still the
/// owner's money and stands in their total (`spaces.list`).
/// What came in and is asked for back stays in Spending for as long as nothing was taken (`review` in `bank/incoming.rs`).
/// A bank payment that is being called off or handed over goes by the book too: it may have left already, and calling it off then is the bank's to answer.
/// A sale goes by the book's own moves (`shop_key` in `cards/network/sale.rs`): what isn't in it yet hasn't come, and hasn't gone back.
/// `ours`: how much of `cents` stays with us when a shop was paid. Nothing: none of it.
/// `first_back`: what a shop gave them for their first bill there. None of ours is in that.
/// `undone`: why a payment at a shop came back although the shop gave nothing back.
/// A purchase that was only ever refused moved nothing, and neither did a bill whose day hasn't come: they aren't here.
const SQL: &str = "
SELECT id, kind, floor(extract(epoch from at)*1000)::int8::text, name, asset, cents::text, gone::text, waits::text, stage, reference, floor(extract(epoch from due)*1000)::int8::text, currency, minor::text, ours::text, first_back::text, undone FROM (
  SELECT 'card:'||s.card_id||':'||s.purchase AS id, 'card' AS kind, s.started_at AS at,
    (SELECT n.body::jsonb#>>'{shop,name}' FROM bank.card_notices n
      WHERE n.card_id=s.card_id AND n.purchase=s.purchase AND n.body::jsonb#>>'{shop,name}' IS NOT NULL ORDER BY n.seq LIMIT 1) AS name,
    c.asset_id AS asset,
    CASE WHEN s.held+s.charged>0 THEN s.held+s.charged
      ELSE (SELECT max(n.hold) FROM bank.card_notices n WHERE n.card_id=s.card_id AND n.purchase=s.purchase AND n.done) END AS cents,
    s.charged-s.returned AS gone, s.held AS waits,
    CASE WHEN s.excess+s.standby+s.disputed>0 THEN 'review' WHEN s.charged>0 AND s.returned=s.charged AND s.held=0 THEN 'returned'
      WHEN s.charged>0 AND s.returned>0 THEN 'partly_returned' WHEN s.held>0 THEN 'held' WHEN s.charged>0 THEN 'paid' ELSE 'released' END AS stage,
    NULL::text AS reference, NULL::timestamptz AS due, NULL::text AS currency, NULL::bigint AS minor, NULL::bigint AS ours, NULL::bigint AS first_back, NULL::text AS undone
  FROM bank.purchase_status s JOIN bank.cards c ON c.id=s.card_id
  WHERE c.user_id=$1 AND EXISTS (SELECT 1 FROM bank.card_notices n
    WHERE n.card_id=s.card_id AND n.purchase=s.purchase AND n.done AND n.hold+n.capture>0)
  UNION ALL
  SELECT 'bill:'||b.id, CASE WHEN t.shop THEN 'shop' WHEN b.bank_routed THEN 'bank' ELSE 'bill' END, coalesce(b.sent_at,b.set_up_at), b.label, 'USDC',
    (b.amount*100)::int8,
    CASE WHEN n.stage IN ('returned','stopped','cancelled','reserved') THEN 0 ELSE (b.amount*100)::int8-r.cents END,
    CASE WHEN n.stage='reserved' THEN (b.amount*100)::int8 ELSE 0 END,
    CASE n.stage WHEN 'reserved' THEN 'set_aside' WHEN 'cancelled' THEN 'cancelled'
      WHEN 'stopped' THEN 'released' WHEN 'arrived' THEN CASE r.cents WHEN 0 THEN 'paid' WHEN (b.amount*100)::int8 THEN 'returned' ELSE 'partly_returned' END WHEN 'paid' THEN 'paid' WHEN 'returned' THEN 'returned'
      WHEN 'review' THEN 'review' ELSE 'on_way' END,
    (SELECT i.reference FROM bank.received_invoices i WHERE i.plan=o.plan), b.due_at, t.currency, p.minor,
    (SELECT nullif(s.ours,0) FROM bank.shop_payments s WHERE s.plan=o.plan),
    (SELECT f.cents FROM bank.shop_refunds f WHERE f.paid=b.id AND f.new_guest AND f.back_ms IS NOT NULL),
    CASE WHEN NOT t.shop THEN NULL WHEN n.stage='returned' THEN 'unpaid' WHEN EXISTS(SELECT 1 FROM bank.shop_payments s WHERE s.plan=o.plan AND s.back_ms IS NOT NULL) THEN 'elsewhere' END
  FROM bank.dated_bills b LEFT JOIN bank.bank_orders o ON o.id=b.id
    LEFT JOIN bank.bank_plans p ON p.id=o.plan AND p.user_id=b.user_id
    LEFT JOIN bank.test_payees t ON t.id=p.payee AND t.user_id=p.user_id
    CROSS JOIN LATERAL (SELECT CASE
      WHEN coalesce(o.stage,b.stage) NOT IN ('cancelling','submitting') THEN coalesce(o.stage,b.stage)
      WHEN EXISTS (SELECT 1 FROM bank.partner_moves m WHERE m.key='dated-bill:'||b.id||':pay')
        THEN CASE coalesce(o.stage,b.stage) WHEN 'cancelling' THEN 'review' ELSE 'submitting' END
      WHEN EXISTS (SELECT 1 FROM bank.partner_moves m WHERE m.key='dated-bill:'||b.id||':reserve') THEN 'reserved'
      ELSE 'waiting' END AS stage) n
    CROSS JOIN LATERAL (SELECT CASE WHEN EXISTS(SELECT 1 FROM bank.shop_payments s WHERE s.plan=o.plan AND s.back_ms IS NOT NULL) THEN (b.amount*100)::int8
      ELSE (SELECT COALESCE(sum(f.cents),0)::int8 FROM bank.shop_refunds f WHERE f.paid=b.id AND f.back_ms IS NOT NULL) END AS cents) r
  WHERE b.user_id=$1 AND n.stage NOT IN ('waiting','announced','signed') AND (n.stage<>'cancelled' OR EXISTS (
    SELECT 1 FROM bank.partner_moves m WHERE m.to_user=$1 AND m.to_space IN ('bill:'||b.id,'bank-pay:'||b.id)))
  UNION ALL
  SELECT 'arrival:'||a.bank_id, 'arrival', a.seen_at, NULL, 'USDC', a.cents, CASE WHEN a.stage IN ('credited','review') THEN -a.cents ELSE 0 END, 0,
    CASE a.stage WHEN 'credited' THEN 'paid' WHEN 'recalled' THEN 'returned' ELSE 'review' END, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM bank.arrivals a WHERE a.user_id=$1
  UNION ALL
  SELECT 'sale:'||s.id, 'sale', to_timestamp(got.moved_at_ms/1000.0), b.shop, 'USDC', s.minor,
    CASE WHEN back.key IS NULL THEN -s.minor ELSE 0 END, CASE WHEN back.key IS NULL AND kept.key IS NOT NULL THEN s.minor ELSE 0 END,
    CASE WHEN back.key IS NOT NULL THEN 'returned' WHEN kept.key IS NOT NULL THEN 'held' ELSE 'paid' END, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM bank.sale_attempts s JOIN bank.partner_moves got ON got.key='shop:'||s.id||':credit'
    LEFT JOIN bank.partner_moves kept ON kept.key='card.partner.notice:shop-return-'||s.id||':shop-return-'||s.id||':card_hold'
    LEFT JOIN bank.partner_moves back ON back.key='card.partner.notice:shop-return-'||s.id||':take:card_capture'
    LEFT JOIN bank.test_bills b ON b.id=s.id
  WHERE s.seller=$1
) all_of_it ORDER BY at DESC, id LIMIT $2";

fn list(d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
    let rows = with(d.store(), |c| {
        c.query(SQL, &[&user, &(MOST + 1)]).map_err(|e| pg(&e))
    })?;
    let most = usize::try_from(MOST).unwrap_or(usize::MAX);
    let mut all = Vec::new();
    for r in rows.iter().take(most) {
        let text = |i: usize| -> Result<Json, Refusal> {
            Ok(r.try_get::<_, Option<String>>(i)
                .map_err(|e| pg(&e))?
                .map_or(Json::Null, Json::str))
        };
        all.push(Json::obj([
            ("id", text(0)?),
            ("kind", text(1)?),
            ("atMs", text(2)?),
            ("name", text(3)?),
            ("asset", text(4)?),
            ("cents", text(5)?),
            ("gone", text(6)?),
            ("waits", text(7)?),
            ("stage", text(8)?),
            ("reference", text(9)?),
            ("dueMs", text(10)?),
            ("currency", text(11)?),
            ("minor", text(12)?),
            ("ours", text(13)?),
            ("firstBack", text(14)?),
            ("undone", text(15)?),
        ]));
    }
    Ok(Json::obj([
        ("rows", Json::Array(all)),
        ("more", Json::Bool(rows.len() > most)),
    ]))
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    (ctx.call.path == "spending.list").then(|| list(d, user))
}
