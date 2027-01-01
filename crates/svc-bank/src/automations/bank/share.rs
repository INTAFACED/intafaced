//! What is ours of a payment at a shop has its own line in our one book, svc-ledger. This only carries it there, once for each thing that happened:
//! earned with the payment, given back with a refund, and earned in rupiah on a new guest's first bill. `bank.shop_parts` says what each was made of.
use super::{Deps, Json, Refusal, orders, pg, rail, unavailable, with};
use crate::spaces::ports::LedgerAccount;
use service_kit::money::{Amount, format_amount};

/// Our dollars of a payment from somebody's own wallet wait in the contract until nothing of it can be refunded, so only the others are booked.
/// Those stay at the bank that holds Spending, because the shops' partner is only sent its own price. Our rupiah lie at that partner.
const PLACES: [(&str, &str, i128); 2] = [
    ("USDC", "spending-bank", orders::CENT),
    ("IDR", "shop-partner", 100 * orders::CENT),
];
const MODULE: &str = "bank";
const DUE: &str = "SELECT x.what,x.ref::text,x.paid::text,CASE WHEN x.ours_minor<>0 THEN 'IDR' ELSE 'USDC' END,CASE WHEN x.ours_minor<>0 THEN x.ours_minor ELSE x.ours END
  FROM bank.shop_parts x JOIN bank.bank_orders o ON o.id=x.paid WHERE (NOT o.wallet OR x.ours_minor<>0) AND (x.ours<>0 OR x.ours_minor<>0) AND NOT EXISTS(SELECT 1 FROM bank.shop_booked b WHERE b.what=x.what AND b.ref=x.ref)
  ORDER BY x.what<>'sale',x.at_ms,x.ref LIMIT 64";

fn place(asset: &str) -> Result<(&'static str, i128), Refusal> {
    PLACES
        .iter()
        .find(|(name, _, _)| *name == asset)
        .map(|(_, at, unit)| (*at, *unit))
        .ok_or_else(unavailable)
}

/// Books what isn't in the ledger yet. Its key is the payment or refund itself, so a lost answer or a crash books nothing twice.
pub(super) fn book(d: &Deps<'_>) -> Result<(), Refusal> {
    let due = with(d.store(), |c| c.query(DUE, &[]).map_err(|e| pg(&e)))?;
    let (mut all, mut failed) = (Ok(()), 0);
    for row in due {
        let said = one(
            d,
            (row.get(0), row.get(1), row.get(2)),
            row.get(3),
            row.get(4),
        );
        failed = if said.is_ok() { 0 } else { failed + 1 };
        all = all.and(said);
        // A ledger that is away holds up no payment. The next round asks again.
        if failed == 3 {
            break;
        }
    }
    all
}

fn one(
    d: &Deps<'_>,
    (what, number, paid): (&str, &str, &str),
    asset: &str,
    units: i64,
) -> Result<(), Refusal> {
    let (partner, unit) = place(asset)?;
    let amount = Amount::from_scaled(i128::from(units.abs()) * unit);
    let mut input = vec![
        ("partnerId", Json::str(partner)),
        ("module", Json::str(MODULE)),
        ("assetId", Json::str(asset)),
        ("amount", Json::str(format_amount(amount))),
    ];
    let recipe = if units > 0 {
        input.push(("paymentId", Json::str(number)));
        "partnerShareEarn"
    } else {
        // A payment that came back whole has no refund of its own number.
        let refund = if number == paid {
            format!("{paid}.{what}")
        } else {
            number.to_owned()
        };
        input.push(("paymentId", Json::str(paid)));
        input.push(("refundId", Json::str(refund)));
        "partnerShareReturn"
    };
    let fields = input.into_iter().map(|(k, v)| (k.to_owned(), v));
    let tx =
        d.t.ledger
            .post_recipe(recipe, Json::Object(fields.collect()))
            .map_err(Refusal::Other)?;
    // Only what the ledger says back counts as booked.
    if tx.entries.len() != 2
        || tx
            .entries
            .iter()
            .any(|e| e.asset_id != asset || e.amount != amount)
    {
        return Err(unavailable());
    }
    with(d.store(), |c| {
        c.execute(
            "INSERT INTO bank.shop_booked(what,ref,paid,asset,units,tx,booked_ms)
             VALUES($1,$2::text::uuid,$3::text::uuid,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
            &[&what, &number, &paid, &asset, &units, &tx.id, &d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}

fn dollars(cents: i64) -> String {
    let cents = cents.unsigned_abs();
    format!("${}.{:02}", cents / 100, cents % 100)
}
/// What is written as unexplained: about what, the words, and how many rupiah.
type Gap = (String, String, i64);

/// Every payment with a line on this day, or something of it moved then, added up over everything that ever happened to it. None: one of them still has a step
/// under way, so the day can't close yet.
pub(super) fn unexplained(
    tx: &mut postgres::Transaction<'_>,
    day: &str,
    (since, until): (i64, i64),
    young: i64,
) -> Result<Vec<Option<Gap>>, Refusal> {
    let rows = tx
        .query(
            "SELECT u.paid::text,CASE WHEN o.wallet THEN 0 ELSE u.cents END,u.minor,u.waits FROM bank.shop_unexplained(ARRAY(
               SELECT o.id FROM bank.shop_lines l JOIN bank.bank_orders o ON o.id::text=l.ref WHERE l.day=$1::text::date AND l.kind='paid'
               UNION SELECT f.paid FROM bank.shop_lines l JOIN bank.shop_refunds f ON f.ref::text=l.ref WHERE l.day=$1::text::date AND l.kind='refund'
               UNION SELECT o.id FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan WHERE s.back_ms>=$2 AND s.back_ms<$3
               UNION SELECT paid FROM bank.shop_booked WHERE booked_ms>=$2 AND booked_ms<$3),$4) u JOIN bank.bank_orders o ON o.id=u.paid WHERE u.cents<>0 AND NOT o.wallet OR u.minor<>0 ORDER BY 1",
            &[&day, &since, &until, &young],
        )
        .map_err(|e| pg(&e))?;
    Ok(rows
        .iter()
        .map(|r| {
            let (paid, cents, minor): (String, i64, i64) = (r.get(0), r.get(1), r.get(2));
            if r.get(3) {
                return None;
            }
            let mut off = Vec::new();
            if cents != 0 {
                off.push(dollars(cents));
            }
            if minor != 0 {
                off.push(rail::rupiah(minor.abs()));
            }
            let says = format!(
                "Payment {paid}: what came in, what the shop’s partner has and what is ours don’t add up. {} unexplained.",
                off.join(" and ")
            );
            Some((format!("parts:{paid}"), says, minor.abs().max(1)))
        })
        .collect())
}

/// The ledger's own balance beside everything it has answered. Only where all of it is booked, and only where it says one: otherwise nobody knows.
pub(super) fn compare(d: &Deps<'_>) -> Result<(), Refusal> {
    let open = with(d.store(), |c| {
        c.query(DUE, &[]).map(|r| !r.is_empty()).map_err(|e| pg(&e))
    })?;
    if open {
        return Ok(());
    }
    for (asset, partner, unit) in PLACES {
        let units: i64 = with(d.store(), |c| {
            c.query_one(
                "SELECT COALESCE(sum(units),0)::int8 FROM bank.shop_booked WHERE asset=$1",
                &[&asset],
            )
            .map(|r| r.get(0))
            .map_err(|e| pg(&e))
        })?;
        let account = LedgerAccount {
            owner_type: "treasury",
            owner_id: format!("partner-fee-receivable:{partner}"),
            asset_id: asset.to_owned(),
            kind: "available",
            purpose: None,
        };
        let Ok(has) = d.t.ledger.balance(&account) else {
            continue;
        };
        let booked = Amount::from_scaled(i128::from(units) * unit);
        // What a partner holds for us stands below zero there.
        let says = (has.scaled() != -booked.scaled()).then(|| {
            format!(
                "Our part of shop payments in {asset}: the ledger has {}, and we had its answer for {}.",
                format_amount(Amount::from_scaled(-has.scaled())),
                format_amount(booked)
            )
        });
        rail::alarm(d, "our_part", asset, says.as_deref())?;
    }
    Ok(())
}
