//! A bill or a received invoice paid now from somebody's own wallet. Only how it is written down: every step after that is `wallet.rs`, as at a shop. One
//! with a day to come, or every month, still goes from Spending.
use super::wait::Terms;
use super::{Bank, CENT, Deps, Json, RETRY_MS, Refusal, field, invalid, pg, unavailable, with};
use crate::automations::bank::{invoice_day_valid, invoice_reads, note_invoice, same_again, text};
use crate::{door::Ctx, spaces::space::in_tx};
use service_kit::{money::Amount, time::Instant};

/// What they don't sign in this time never goes.
const SIGNS_S: u32 = 300;
pub(super) const SIGNS_MS: i64 = 600_000;

/// What the account gets, as the person reads it. Whole units where that money has no smaller ones.
fn sum(currency: &str, minor: i64) -> String {
    if currency == "IDR" {
        return crate::automations::bank::rail::rupiah(minor);
    }
    format!("{currency} {}.{:02}", minor / 100, minor % 100)
}

/// What they read, checked against what the bank says now.
struct Read {
    partner: String,
    per_dollar: String,
    name: String,
    country: String,
    tail: String,
    /// So large to somebody new, or for a larger sum than they know: it has to wait a day.
    waits: bool,
}
fn read(
    bank: &Bank,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
    (id, debit): (&str, i64),
) -> Result<Read, Refusal> {
    let v = |k| text(&ctx.input, k);
    let only_now = ("new", "once", "1", "now");
    let (reference, day) = (v("reference"), v("invoiceDueDay"));
    if (v("source"), v("cadence"), v("times"), v("firstMs")) != only_now
        || ["billLabel", "timeZone", "nextMs", "back", "warned"]
            .iter()
            .any(|k| !v(k).is_empty())
        || !invoice_reads(reference, v("previousInvoice"))
        || (!day.is_empty() && (reference.is_empty() || !invoice_day_valid(day)))
    {
        return Err(invalid());
    }
    if d.w.spends.is_none() {
        return Err(unavailable());
    }
    let price = bank.price(d, user, v("payee"), v("minor"), Some(id), "")?;
    let preview = price.get("preview").ok_or_else(unavailable)?;
    if field(&price, "debit")? != v("debit")
        || field(&price, "currency")? != v("currency")
        || field(&price, "fee")? != v("fee")
    {
        return Err(invalid());
    }
    crate::partner::door::fits_a_day("USDC", Amount::from_scaled(i128::from(debit) * CENT))?;
    let (name, country, tail) = with(d.store(), |c| {
        c.query_one(
            "SELECT name,country,tail FROM bank.test_payees WHERE id=$1::text::uuid AND user_id=$2 AND NOT shop",
            &[&v("payee"), &user],
        )
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .map_err(|e| pg(&e))
    })?;
    Ok(Read {
        partner: field(preview, "wallet")?.to_owned(),
        per_dollar: field(preview, "perDollar")?.to_owned(),
        name,
        country,
        tail,
        waits: preview.get("leavesMs").is_some(),
    })
}
/// The sum and the account that a bill waits for, and that its one payment has to be for.
fn terms<'a>(
    user: &'a str,
    ctx: &'a Ctx<'_>,
    (id, minor, debit): (&'a str, i64, i64),
) -> Terms<'a> {
    Terms {
        id,
        user,
        payee: text(&ctx.input, "payee"),
        reference: text(&ctx.input, "reference"),
        minor,
        debit,
    }
}
/// Too large to go at once, so its owner is told of it now and signs it after its day.
pub(super) fn announce(
    bank: &Bank,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
    of: (&str, i64, i64),
) -> Result<Json, Refusal> {
    let is = read(bank, d, user, ctx, (of.0, of.2))?;
    if !is.waits
        || !text(&ctx.input, "waited").is_empty()
        || !text(&ctx.input, "shopCode").is_empty()
    {
        return Err(invalid());
    }
    super::wait::announce(
        d,
        &terms(user, ctx, of),
        &is.name,
        text(&ctx.input, "invoiceDueDay"),
    )
}

pub(super) fn write_down(
    bank: &Bank,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
    (id, minor, debit): (&str, i64, i64),
) -> Result<(), Refusal> {
    let v = |k| text(&ctx.input, k);
    let (reference, day, waited) = (v("reference"), v("invoiceDueDay"), v("waited"));
    let Read {
        partner,
        per_dollar,
        name,
        country,
        tail,
        waits,
    } = read(bank, d, user, ctx, (id, debit))?;
    // A signature can't wait. One that has to was announced before (`wait.rs`).
    if waits && waited.is_empty() {
        return Err(invalid());
    }
    let now = d.now().0;
    let cents = super::wallet::dollars(debit);
    let agreed = Json::obj([
        ("to", Json::str(&name)),
        ("country", Json::str(country)),
        ("account", Json::str(tail)),
        ("reference", Json::str(reference)),
        ("currency", Json::str(v("currency"))),
        ("minor", Json::str(minor.to_string())),
        ("perDollar", Json::str(per_dollar)),
        ("debit", Json::str(debit.to_string())),
    ]);
    let paid = sum(v("currency"), minor);
    let title = if reference.is_empty() {
        paid
    } else {
        format!("{paid}, {reference}")
    };
    let offer = Json::obj([
        ("id", Json::str(id)),
        ("userId", Json::str(user)),
        ("way", Json::str("bill")),
        ("payee", Json::str(&name)),
        ("title", Json::str(title)),
        ("partner", Json::str(partner)),
        ("amount", Json::str(cents)),
        ("ours", Json::str("0")),
        ("agreed", Json::str(agreed.compact())),
        ("signWithin", Json::int(SIGNS_S.into())),
        ("signBefore", Json::str(Instant(now + SIGNS_MS).iso())),
    ])
    .compact();
    let pauses = d.t.w.lock.pauses(user, now)?;
    in_tx(d.store(), |tx| {
        if !waited.is_empty() {
            super::wait::claim(
                tx,
                waited,
                &terms(user, ctx, (id, minor, debit)),
                &pauses,
                now,
            )?;
        }
        tx.execute(
            "INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,cadence,times,first_ms,source) VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5,'once',1,0,'new')",
            &[&id, &user, &v("payee"), &minor, &debit],
        )
        .map_err(|e| pg(&e))?;
        if !reference.is_empty() {
            note_invoice(
                tx,
                (id, user, v("payee")),
                (reference, v("previousInvoice"), day),
            )?;
        }
        let bill = (user, v("payee"), minor, now);
        let prior = same_again(tx, bill, v("previousPayment"), false)?;
        tx.execute(
            "INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,wallet,offer,repeated_from) VALUES($1::text::uuid,$1::text::uuid,0,$2,$3,true,$4,$5::text::uuid)",
            &[&id, &now, &now.saturating_add(RETRY_MS), &offer, &prior],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}
